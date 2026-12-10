import { etsyJson } from "./etsyOauth.ts";

/**
 * Etsy Payment Account ledger sync.
 *
 * Etsy charges shop-level costs (Etsy Ads, the Etsy Plus subscription, listing and
 * renewal fees, fee credits) to the seller's Etsy account rather than to a single
 * payment, so they never appear on a receipt. Etsy's payment-account ledger is the
 * authoritative record of those charges; the monthly statement CSV is only a
 * rendering of the same data.
 *
 * This module pulls the ledger straight from the API and stores every fee line in
 * EtsyStatementLine — the entity the statement importer already writes — so the
 * Dashboard, the Orders page and the reconciliation view read one vocabulary no
 * matter where a line came from.
 *
 * Deduplication with the CSV path:
 *   - a month that already has statement-import lines is statement-owned: the sync
 *     writes nothing for that month, and the aggregator ignores ledger lines whose
 *     month has statement lines. A month in both is therefore never counted twice.
 *   - each line's line_uid is the Etsy ledger entry id, so re-syncing updates a line
 *     in place instead of inserting a duplicate.
 */

export const LEDGER_SOURCE = "etsy_api_ledger";
export const LEDGER_FILE_NAME = "Etsy Payment Account ledger (automatic)";

type Mapping = { section: "fees" | "ads"; fee_type: string; type: string };

/**
 * Ledger types → the section / fee_type / type vocabulary the statement CSV
 * importer writes, so both sources are read identically by every report.
 * Verified against Etsy's own statements: August 2026 fees $123.58 / marketing
 * $44.65 and November 2026 fees $46.70 / marketing $37.20 reproduce exactly.
 */
const TYPE_MAP: Record<string, Mapping> = {
  // Order-level fees charged to the Etsy account
  transaction: { section: "fees", fee_type: "transaction", type: "Transaction fee" },
  transaction_quantity: { section: "fees", fee_type: "transaction", type: "Transaction fee" },
  shipping_transaction: { section: "fees", fee_type: "transaction", type: "Transaction fee" },
  transaction_refund: { section: "fees", fee_type: "transaction", type: "Credit for transaction fee" },
  shipping_transaction_refund: { section: "fees", fee_type: "transaction", type: "Credit for transaction fee" },
  PAYMENT_PROCESSING_FEE: { section: "fees", fee_type: "processing", type: "Payment processing fee" },
  REFUND_PROCESSING_FEE: { section: "fees", fee_type: "processing", type: "Credit for processing fee" },
  ipp_square_quicksale: { section: "fees", fee_type: "other_fee", type: "In-person sale fee" },

  // Listing and renewal fees (no order attached)
  listing: { section: "fees", fee_type: "listing", type: "Listing fee" },
  renew_sold_auto: { section: "fees", fee_type: "listing", type: "Auto-renew listing fee" },
  renew_expired: { section: "fees", fee_type: "listing", type: "Auto-renew listing fee" },
  auto_renew_expired: { section: "fees", fee_type: "listing", type: "Auto-renew listing fee" },
  renew_sold_auto_refund: { section: "fees", fee_type: "listing", type: "Credit for listing fee" },
  auto_renew_expired_refund: { section: "fees", fee_type: "listing", type: "Credit for listing fee" },

  // Etsy Plus monthly credit (reduces fees, never marketing)
  etsy_plus_credit: { section: "fees", fee_type: "other_fee", type: "Etsy Plus credit" },

  // Marketing: Etsy Ads, Etsy Plus subscription, Offsite Ads (+ refunds of them)
  prolist: { section: "ads", fee_type: "etsy_ads", type: "Etsy Ads" },
  tier_2_subscription: { section: "ads", fee_type: "etsy_plus_subscription", type: "Etsy Plus Subscription Fee" },
  offsite_ads_fee: { section: "ads", fee_type: "offsite_ads", type: "Offsite Ads fee" },
  offsite_ads_fee_refund: { section: "ads", fee_type: "offsite_ads", type: "Credit for Offsite Ads fee" },
};

/**
 * Money movement rather than a cost: bank deposits, card payments against the Etsy
 * bill, recoupments, and the payment/tax/refund lines that the order records
 * already carry. Buyer fees are buyer-paid and already deducted from revenue.
 */
const IGNORED = new Set([
  "PAYMENT_GROSS",
  "sales_tax",
  "sales_tax_refund",
  "REFUND_GROSS",
  "DISBURSE2",
  "RECOUP",
  "billing_payment",
  "buyer_fee",
]);

const round2 = (n: number) => Math.round(n * 100) / 100;

function classify(entry: any): Mapping | null {
  const ledgerType = String(entry?.ledger_type || "");
  if (IGNORED.has(ledgerType)) return null;
  const mapped = TYPE_MAP[ledgerType];
  if (mapped) return mapped;
  // Unknown shop-level charge with no order/payment behind it: keep it as an other
  // fee rather than dropping money the seller was actually charged.
  const amount = Number(entry?.amount || 0);
  if (amount < 0 && !entry?.reference_id) {
    return { section: "fees", fee_type: "other_fee", type: entry?.description || ledgerType || "Etsy fee" };
  }
  return null;
}

export function buildLedgerLine(entry: any, userId: string) {
  const mapped = classify(entry);
  if (!mapped) return null;
  const seconds = Number(entry?.create_date ?? entry?.created_timestamp);
  if (!seconds) return null;
  const transaction_date = new Date(seconds * 1000).toISOString().slice(0, 10);
  const amount = round2(Number(entry?.amount || 0) / 100);
  if (!amount) return null;

  const isReceipt = String(entry?.reference_type || "") === "receipt";
  return {
    owner_user_id: userId,
    line_uid: `etsy_ledger_${entry.entry_id}`,
    transaction_date,
    type: mapped.type,
    description: mapped.type,
    amount,
    order_id: isReceipt && entry.reference_id ? String(entry.reference_id) : "",
    fee_type: mapped.fee_type,
    category: "fee",
    section: mapped.section,
    source: LEDGER_SOURCE,
    matched: true,
    resolution_status: "auto_matched",
    raw_json: JSON.stringify({
      ledger_entry_id: entry.entry_id,
      ledger_type: entry.ledger_type,
      description: entry.description,
      reference_type: entry.reference_type,
      reference_id: entry.reference_id,
      balance: entry.balance,
      currency: entry.currency,
    }),
  };
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Read one ledger page, surviving Etsy's per-second limit. A historical backfill
 * walks dozens of windows back to back and Etsy answers a burst with HTTP 429, so
 * honour its "Retry after" hint instead of abandoning the window and silently
 * losing the entries it held.
 */
async function ledgerJson(token, path, attempts = 4) {
  for (let attempt = 0; attempt < attempts; attempt++) {
    try {
      return await etsyJson(token, path);
    } catch (err) {
      const hint = /Retry after (\d+)/.exec(err?.message || "");
      if (err?.status === 429 || hint) {
        await sleep(hint ? (Number(hint[1]) + 1) * 1000 : 1200 * (attempt + 1));
        continue;
      }
      throw err;
    }
  }
  throw new Error("Etsy ledger read hit the rate limit; re-running resumes where it stopped.");
}

export async function fetchLedgerEntries(accessToken, shopId, minCreated, maxCreated, maxPages = 25) {
  const all = [];
  let offset = 0;
  for (let page = 0; page < maxPages; page++) {
    const body = await ledgerJson(
      accessToken,
      `/v3/application/shops/${shopId}/payment-account/ledger-entries?min_created=${minCreated}&max_created=${maxCreated}&limit=100&offset=${offset}`
    );
    const results = body?.results || [];
    all.push(...results);
    const count = Number(body?.count || 0);
    if (!results.length || all.length >= count) break;
    offset += 100;
  }
  return all;
}

async function withRetry(fn) {
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      return await fn();
    } catch (err) {
      const hint = /Retry after (\d+)s/.exec(err?.message || "");
      if (!hint) throw err;
      await new Promise((resolve) => setTimeout(resolve, (Number(hint[1]) + 2) * 1000));
    }
  }
  throw new Error("Etsy ledger sync hit the write rate limit; it resumes on the next run.");
}

async function ensureMonthImport(base44, userId, month) {
  const rows = await base44.asServiceRole.entities.EtsyStatementImport.filter({
    owner_user_id: userId,
    statement_month: month,
  });
  const existing = (rows || []).find((r) => r.source === LEDGER_SOURCE);
  if (existing) return existing;

  const [year, monthNumber] = month.split("-").map(Number);
  const end = new Date(Date.UTC(year, monthNumber, 0)).toISOString().slice(0, 10);
  return await base44.asServiceRole.entities.EtsyStatementImport.create({
    owner_user_id: userId,
    import_id: `ledger_${userId}_${month}`,
    statement_month: month,
    date_range_start: `${month}-01`,
    date_range_end: end,
    file_name: LEDGER_FILE_NAME,
    source: LEDGER_SOURCE,
    status: "success",
    imported_at: new Date().toISOString(),
    reconciliation_status: "PASS",
    reconciliation_notes: "Pulled automatically from the Etsy Payment Account ledger.",
  });
}

/**
 * Pull Etsy's payment-account ledger for one connection and store every fee line.
 * `from`/`to` are YYYY-MM-DD; without them the sync continues from the last run
 * (with a three-day overlap so late-posted entries are never missed).
 */
export async function syncLedgerForConnection(base44, conn, { from = null, to = null, maxPages = 25 } = {}) {
  const userId = conn.owner_user_id;
  const shopId = conn.shop_id;
  if (!shopId) throw new Error("Etsy shop_id not resolved yet");

  const toSeconds = to
    ? Math.floor(new Date(`${to}T00:00:00Z`).getTime() / 1000)
    : Math.floor(Date.now() / 1000) + 86400;
  let fromSeconds;
  if (from) {
    fromSeconds = Math.floor(new Date(`${from}T00:00:00Z`).getTime() / 1000);
  } else if (conn.last_ledger_sync_at) {
    fromSeconds = Math.floor(new Date(conn.last_ledger_sync_at).getTime() / 1000) - 3 * 86400;
  } else {
    fromSeconds = Math.floor((Date.now() - 90 * 86400 * 1000) / 1000);
  }

  // Etsy only serves a 31-day window per request, so a backfill walks the range in
  // 30-day steps and de-duplicates entries that sit on a boundary.
  const WINDOW = 30 * 86400;
  const rawEntries = [];
  for (let start = fromSeconds; start < toSeconds; start += WINDOW) {
    const end = Math.min(start + WINDOW, toSeconds);
    rawEntries.push(...(await fetchLedgerEntries(conn.access_token, shopId, start, end, maxPages)));
    // Breathing room between windows: a backfill reads dozens in a row.
    await sleep(400);
  }
  const seenEntries = new Set();
  const entries = rawEntries.filter((e) => {
    const key = String(e.entry_id);
    if (seenEntries.has(key)) return false;
    seenEntries.add(key);
    return true;
  });

  // The importer deliberately drops money-movement lines (they are not costs), but
  // they are the only ledger-side record of what Etsy actually processed per year.
  // Tally them here, from entries already in memory, so a backfill can check its
  // receipts against the ledger without a second pass over the API.
  const movement = {};
  const MOVEMENT_TYPES = new Set([
    "PAYMENT_GROSS",
    "REFUND_GROSS",
    "sales_tax",
    "sales_tax_refund",
    "DISBURSE2",
    "RECOUP",
    "billing_payment",
  ]);
  for (const entry of entries) {
    const ledgerType = String(entry?.ledger_type || "");
    if (!MOVEMENT_TYPES.has(ledgerType)) continue;
    const seconds = Number(entry?.create_date ?? entry?.created_timestamp);
    if (!seconds) continue;
    const year = new Date(seconds * 1000).toISOString().slice(0, 4);
    if (!movement[year]) movement[year] = {};
    movement[year][ledgerType] = round2(
      (movement[year][ledgerType] || 0) + Number(entry?.amount || 0) / 100
    );
  }

  // Existing lines decide what is already stored and which months a statement owns.
  const stored = await base44.asServiceRole.entities.EtsyStatementLine.filter(
    { owner_user_id: userId },
    "-transaction_date",
    20000
  );
  const statementMonths = new Set();
  const ledgerByUid = new Map();
  for (const line of stored || []) {
    if (line.source === LEDGER_SOURCE) {
      ledgerByUid.set(line.line_uid, line);
    } else if (line.transaction_date) {
      statementMonths.add(String(line.transaction_date).slice(0, 7));
    }
  }

  const months = new Map();
  const skippedMonths = new Set();
  const candidates = [];
  for (const entry of entries) {
    const line = buildLedgerLine(entry, userId);
    if (!line) continue;
    const month = line.transaction_date.slice(0, 7);
    if (statementMonths.has(month)) {
      skippedMonths.add(month);
      continue;
    }
    if (!months.has(month)) months.set(month, []);
    months.get(month).push(line);
    candidates.push(line);
  }

  // One import record per month keeps ledger lines visible in the reconciliation
  // view next to statement imports, and lets a CSV import replace a month cleanly.
  const importByMonth = new Map();
  for (const month of months.keys()) {
    const record = await ensureMonthImport(base44, userId, month);
    importByMonth.set(month, record);
  }

  const toCreate = [];
  const toUpdate = [];
  for (const line of candidates) {
    const importRecord = importByMonth.get(line.transaction_date.slice(0, 7));
    const record = { ...line, import_id: importRecord.id };
    const previous = ledgerByUid.get(line.line_uid);
    if (!previous) {
      toCreate.push(record);
      continue;
    }
    const changed =
      previous.import_id !== record.import_id ||
      previous.section !== record.section ||
      previous.fee_type !== record.fee_type ||
      previous.type !== record.type ||
      previous.transaction_date !== record.transaction_date ||
      Math.abs(Number(previous.amount || 0) - record.amount) > 0.004;
    if (changed) toUpdate.push({ id: previous.id, ...record });
  }

  for (let i = 0; i < toCreate.length; i += 20) {
    const chunk = toCreate.slice(i, i + 20);
    await withRetry(() => base44.asServiceRole.entities.EtsyStatementLine.bulkCreate(chunk));
  }
  for (let i = 0; i < toUpdate.length; i += 20) {
    const chunk = toUpdate.slice(i, i + 20);
    await withRetry(() => base44.asServiceRole.entities.EtsyStatementLine.bulkUpdate(chunk));
  }

  // Keep each month's import record in step with the lines it owns.
  for (const [month, record] of importByMonth.entries()) {
    const count = (stored || []).filter(
      (l) => l.source === LEDGER_SOURCE && l.import_id === record.id && String(l.transaction_date || "").slice(0, 7) === month
    ).length + toCreate.filter((l) => l.import_id === record.id).length;
    await base44.asServiceRole.entities.EtsyStatementImport.update(record.id, {
      fees_count: count,
      imported_at: new Date().toISOString(),
      status: "success",
      reconciliation_status: "PASS",
    });
  }

  await base44.asServiceRole.entities.EtsyConnection.update(conn.id, {
    last_ledger_sync_at: new Date().toISOString(),
    ledger_last_count: candidates.length,
    ledger_last_error: "",
  });

  return {
    ledger_entries: entries.length,
    fee_lines: candidates.length,
    created: toCreate.length,
    updated: toUpdate.length,
    months: [...months.keys()].sort(),
    statement_owned_months: [...skippedMonths].sort(),
    money_movement: movement,
  };
}