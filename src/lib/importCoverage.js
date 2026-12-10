/**
 * Import coverage: what is loaded, and which periods are still missing.
 *
 * The rule this file exists to enforce is the one that matters:
 *
 *   Coverage comes from IMPORT EVIDENCE, never from whether records exist.
 *
 * A month is "covered" only when some import says it covered that month. A month with
 * an import and zero transactions is a quiet month, and is never flagged. A month with
 * no import is a gap, even if it happens to hold records, because we cannot know what
 * else that month contained. That is the difference between "nothing happened" and
 * "nothing was uploaded", and it is the whole reason a gap can hide for six months.
 *
 * Nothing here knows about any particular seller's accounts or date ranges.
 */

const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

/** How far back a window is allowed to reach, so an old account cannot flood the screen. */
const MAX_WINDOW_MONTHS = 24;

/** A statement for last month rarely exists on the 1st. Flag it once the month has settled. */
const GRACE_DAYS = 5;

export const monthKey = (value) => {
  if (!value) return null;
  const text = String(value).trim();
  const iso = text.match(/^(\d{4})-(\d{2})/);
  if (iso) return `${iso[1]}-${iso[2]}`;
  const date = new Date(text);
  if (!isNaN(date.getTime())) {
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
  }
  return null;
};

export const monthLabel = (key) => {
  if (!key) return '';
  const [year, month] = key.split('-').map(Number);
  if (!year || !month) return '';
  return `${MONTH_NAMES[month - 1]} ${year}`;
};

export const addMonths = (key, delta) => {
  const [year, month] = key.split('-').map(Number);
  const date = new Date(year, month - 1 + delta, 1);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
};

export const monthsBetween = (from, to) => {
  if (!from || !to || from > to) return [];
  const months = [];
  let cursor = from;
  while (cursor <= to && months.length < 600) {
    months.push(cursor);
    cursor = addMonths(cursor, 1);
  }
  return months;
};

/**
 * The last month a monthly statement could reasonably exist for. The current month is
 * never outstanding, and neither is last month while it is still early in this one.
 */
export const lastCompleteMonth = (today = new Date()) => {
  const currentMonth = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}`;
  const previous = addMonths(currentMonth, -1);
  return today.getDate() <= GRACE_DAYS ? addMonths(previous, -1) : previous;
};

/** Consecutive missing months collapse into one readable range. */
export const groupMonths = (keys) => {
  const sorted = [...new Set(keys)].sort();
  const runs = [];
  for (const key of sorted) {
    const last = runs[runs.length - 1];
    if (last && addMonths(last.to, 1) === key) last.to = key;
    else runs.push({ from: key, to: key });
  }
  return runs.map((run) => ({
    from: run.from,
    to: run.to,
    count: monthsBetween(run.from, run.to).length,
    label: run.from === run.to ? monthLabel(run.from) : `${monthLabel(run.from)} through ${monthLabel(run.to)}`,
  }));
};

export const runsLabel = (runs = []) => {
  if (!runs.length) return '';
  const shown = runs.slice(0, 3).map((run) => run.label);
  const rest = runs.length - shown.length;
  if (rest <= 0) return shown.join(', ');
  return `${shown.join(', ')} and ${rest} more period${rest === 1 ? '' : 's'}`;
};

/**
 * Every surface that takes an upload, and what a hole in it costs the seller.
 *
 * `required` sources anchor their window at the start of the seller's books, because a
 * seller with any activity at all was paying for things then. Optional channels anchor
 * at their own first upload, so a channel she never used is not nagged about.
 *
 * `cadence` is only 'monthly' where the document genuinely is monthly. Anything else is
 * 'unknown', and its gap is stated as a gap without inventing a schedule she never had.
 */
export const IMPORT_SOURCES = {
  expenses: {
    id: 'expenses',
    label: 'Bank and card statements',
    kinds: ['expenses'],
    cadence: 'monthly',
    required: true,
    consequence:
      'Any postage, supplier payments or other card and bank spending from those months is missing from your books, so profit for those months is overstated.',
    action: 'Upload those statements on the Expenses page.',
  },
  statement: {
    id: 'statement',
    label: 'Etsy monthly statements',
    kinds: ['statement'],
    cadence: 'monthly',
    required: true,
    connection: 'etsy',
    syncField: 'last_ledger_sync_at',
    consequence:
      'Order fees, refunds, advertising and payout lines from those months are missing, so revenue, fees and profit for them are incomplete.',
    action: 'Upload those statements on the Etsy import screen.',
  },
  payment_account: {
    id: 'payment_account',
    label: 'Etsy payment account exports',
    kinds: ['payment_account'],
    cadence: 'monthly',
    connection: 'etsy',
    syncField: 'last_ledger_sync_at',
    consequence:
      'The fees Etsy actually charged in those months are missing, so fees there are estimated rather than actual.',
    action: 'Upload the payment account CSV on the Etsy import screen.',
  },
  orders: {
    id: 'orders',
    label: 'Etsy sold orders reports',
    kinds: ['orders'],
    cadence: 'monthly',
    connection: 'etsy',
    syncField: 'last_sync_at',
    consequence:
      'Sales, refunds and buyer details from those months may be missing.',
    action: 'Upload the sold orders report on the Etsy import screen.',
  },
  square: {
    id: 'square',
    label: 'Square transactions',
    kinds: ['square'],
    cadence: 'unknown',
    connection: 'square',
    syncField: 'last_sync_at',
    consequence:
      'In-person and Square-invoiced sales from those months may be missing, so revenue and profit for them are understated if you sold there.',
    action: 'Upload the Square CSV, or connect Square so it syncs on its own.',
  },
  shopify: {
    id: 'shopify',
    label: 'Shopify sales',
    kinds: ['shopify'],
    cadence: 'unknown',
    consequence:
      'Shopify sales from those months may be missing, so revenue and profit for them are understated if you sold there.',
    action: 'Upload the Shopify CSV for those periods.',
  },
  squarespace: {
    id: 'squarespace',
    label: 'Squarespace sales',
    kinds: ['squarespace'],
    cadence: 'unknown',
    consequence:
      'Squarespace sales from those months may be missing, so revenue and profit for them are understated if you sold there.',
    action: 'Upload the Squarespace CSV for those periods.',
  },
};

/**
 * Work out one source's coverage.
 *
 * entries: [{ kind, at, from, to, file, rows, status }] already filtered to this source.
 */
export function evaluateSource(def, { entries = [], anchorMonth, endMonth, connection }) {
  const result = {
    def,
    last: null,
    missing: [],
    runs: [],
    status: 'none',
    coveredMonths: [],
    windowFrom: null,
    windowTo: null,
    syncAt: null,
  };

  const sorted = [...entries].sort((a, b) => new Date(b.at || 0) - new Date(a.at || 0));
  result.last = sorted[0] || null;

  const covered = new Set();
  entries.forEach((entry) => {
    const from = entry.from || entry.to;
    const to = entry.to || entry.from;
    if (!from || !to) return;
    monthsBetween(from < to ? from : to, from < to ? to : from).forEach((month) => covered.add(month));
  });
  result.coveredMonths = [...covered].sort();

  // A live connection means the data arrives on its own, so an "upload" gap is not a
  // real gap. Only a sync that has stopped is worth mentioning, and that is a different
  // problem from a missing file.
  const live = def.connection ? connection : null;
  const syncAt = live && live.status === 'active' ? live[def.syncField || 'last_sync_at'] : null;
  if (syncAt) {
    result.status = 'synced';
    result.syncAt = syncAt;
    return result;
  }

  if (!entries.length) {
    result.status = 'none';
    return result;
  }

  if (!endMonth) {
    result.status = 'current';
    return result;
  }

  // The window starts at the earlier of this source's own first upload and the start of
  // the seller's books, for sources every active seller must have.
  const ownFirst = result.coveredMonths[0] || null;
  let from = def.required
    ? [ownFirst, anchorMonth].filter(Boolean).sort()[0] || ownFirst
    : ownFirst;
  if (!from) {
    result.status = 'current';
    return result;
  }

  const fullWindow = monthsBetween(from, endMonth);
  if (fullWindow.length > MAX_WINDOW_MONTHS) {
    from = fullWindow[fullWindow.length - MAX_WINDOW_MONTHS];
    result.windowCapped = true;
  }

  const window = monthsBetween(from, endMonth);
  const missing = window.filter((month) => !covered.has(month));

  result.windowFrom = from;
  result.windowTo = endMonth;
  result.missing = missing;
  result.runs = groupMonths(missing);
  result.status = missing.length ? 'gap' : 'current';
  return result;
}

/** The plain-language cost of a gap. Says what is missing, and what it does to profit. */
export function gapSentence(result) {
  const runs = result?.runs || [];
  if (!runs.length) return '';
  const list = runsLabel(runs);
  const def = result.def;
  const base = `Nothing is on file for ${list}. ${def.consequence}`;
  if (def.cadence !== 'unknown') return base;
  return `${base} If you export this regularly, load those periods; if you only used it for a one-off backfill, you can ignore this.`;
}

/** Normalise an OrderImportBatch record into a coverage entry. */
export const batchToEntry = (batch) => ({
  kind: batch.channel || 'orders',
  at: batch.imported_at || batch.created_date,
  from: monthKey(batch.covered_from) || monthKey(batch.covered_month),
  to: monthKey(batch.covered_to) || monthKey(batch.covered_month),
  file: batch.source_file_name,
  rows: batch.row_count,
  status: batch.status,
});

/** Normalise an EtsyStatementImport record into a coverage entry. */
export const statementToEntry = (statement) => ({
  kind: statement.source === 'etsy_api_ledger' ? 'ledger' : 'statement',
  at: statement.imported_at || statement.created_date,
  from: monthKey(statement.date_range_start) || monthKey(statement.statement_month),
  to: monthKey(statement.date_range_end) || monthKey(statement.statement_month),
  file: statement.file_name,
  rows: statement.orders_count,
  status: statement.status,
});