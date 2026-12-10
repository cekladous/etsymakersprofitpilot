/**
 * SINGLE SOURCE OF TRUTH FOR ALL FINANCIAL DATA
 * Implements plain-English rules matching the spreadsheet
 * Used by Dashboard, Monthly Summary, Orders, and all drill-downs
 */

import { isSquareInPersonOrder } from "@/components/shared/channelUtils";
import { orderNetSales, orderBuyerFee } from "@/components/shared/orderRevenue";
import { parseLocalDate } from "@/components/shared/periodHelpers";
import {
  BASIS_LABEL,
  buildPostingDates,
  jurisdictionFromStatementLine,
  orderRecognitionDate,
  resolveBasis,
} from "@/lib/accountingBasis";

/**
 * Safely convert any value to a number, defaulting to 0
 */
const toNumber = (v) => {
  const num = Number(v);
  return Number.isFinite(num) ? num : 0;
};

/**
 * Orders Etsy cancelled, or refunded in full, stay in the database (and show as
 * cancelled/refunded in the Sales tab) but are not revenue. Partially refunded
 * orders remain revenue and are netted against their refund when summed.
 */
export function isExcludedEtsyOrder(order) {
  const status = String(order?.status || "").toLowerCase();
  if (status === "cancelled" || status === "canceled") return true;
  const total = Number(order?.order_total) || 0;
  const tax = Number(order?.sales_tax) || 0;
  const refund = Number(order?.refund_amount) || 0;
  return refund > 0 && refund >= total - tax - 0.01;
}

export function aggregateFinancials(data, dateRange, options = {}) {
  const { start, end } = dateRange || {};
  // ONE basis, resolved once, applied to every figure in this function. Cash is the
  // canonical default: revenue when the buyer's payment posts, fees when charged,
  // refunds when they post, expenses when paid.
  const basis = options.basis || resolveBasis(data?.settings);
  const postingDates = buildPostingDates(data?.etsyStatementLines);
  
  if (!start || !end) {
    return {
      basis,
      basisLabel: BASIS_LABEL[basis],
      grossSales: 0,
      grossSalesByChannel: { etsy: 0, squareInPerson: 0, custom: 0 },
      refundsGross: 0,
      salesTaxCollected: 0,
      salesTaxByJurisdiction: [],
      dataQuality: [],
      revenue: { total: 0, etsyRefunds: 0, netEtsySales: 0 },
      sellingExpenses: { total: 0, shareSaveRefunds: 0 },
      productExpenses: { total: 0, materialsSupplies: 0 },
      businessExpenses: { total: 0 },
      totalRevenue: 0,
      totalExpenses: 0,
      netProfit: 0,
      profitMargin: 0,
      cashflow: { etsyDeposits: 0, ownerTransfers: 0 },
      unmatchedLedgerEntries: [],
      unmatchedStatementLines: [],
      unmatchedNetImpact: 0,
      deduplicationWarnings: [],
      _rawData: { etsyOrders: [], customSales: [], businessExpenses: [], transfers: [], materialPurchases: [], etsyLedgerEntries: [], expenses: [], fees: [] }
    };
  }
  
  const filterByDate = (items, dateField) => {
    return (items || []).filter(item => {
      const d = parseLocalDate(item[dateField]);
      return d >= start && d <= end;
    });
  };

  // Advance a date by the recurring frequency
  const advanceByFrequency = (date, freq) => {
    const d = new Date(date);
    switch (freq) {
      case "Weekly": d.setDate(d.getDate() + 7); break;
      case "Monthly": d.setMonth(d.getMonth() + 1); break;
      case "Quarterly": d.setMonth(d.getMonth() + 3); break;
      case "Annually": d.setFullYear(d.getFullYear() + 1); break;
    }
    return d;
  };

  // Generate occurrence dates for a recurring expense within the period
  const getRecurringOccurrences = (expense, periodStart, periodEnd) => {
    const occurrences = [];
    const expenseDate = parseLocalDate(expense.date);
    if (expenseDate > periodEnd) return occurrences;

    let current = new Date(expenseDate);
    let iterations = 0;
    while (current <= periodEnd && iterations < 1000) {
      if (current >= periodStart) {
        occurrences.push(current.toISOString().split("T")[0]);
      }
      current = advanceByFrequency(current, expense.recurring_frequency);
      iterations++;
    }
    return occurrences;
  };

  // Filter all data by date range
  // Which period an order belongs to. On cash basis it is the date the buyer's payment
  // posted (the statement's sale row), falling back to the sale date only when no
  // posting row exists. The sale date stays the operational view, never the books.
  const allEtsyOrders = Array.isArray(data.etsyOrders) ? data.etsyOrders : [];
  const periodEtsyOrders = allEtsyOrders.filter((order) => {
    const date = parseLocalDate(orderRecognitionDate(order, basis, postingDates));
    return date >= start && date <= end;
  });
  const periodCustomSales = filterByDate(Array.isArray(data.customSales) ? data.customSales : [], "date");
  // Business expenses: include date-filtered entries PLUS expanded recurring expenses
  // Recurring expenses are auto-included in every period they apply to (no re-entry needed)
  const periodBusinessExpenses = (() => {
    const result = [];
    (Array.isArray(data.businessExpenses) ? data.businessExpenses : []).forEach(e => {
      if (e.is_recurring && e.recurring_frequency) {
        const occurrences = getRecurringOccurrences(e, start, end);
        occurrences.forEach(occDate => {
          result.push({ ...e, date: occDate });
        });
      } else {
        const d = parseLocalDate(e.date);
        if (d >= start && d <= end) {
          result.push(e);
        }
      }
    });
    return result;
  })();
  const periodTransfers = filterByDate(Array.isArray(data.transfers) ? data.transfers : [], "date");
  const periodMaterialPurchases = filterByDate(Array.isArray(data.materialPurchases) ? data.materialPurchases : [], "purchase_date");
  
  // CRITICAL: Exclude replaced imports when reading ledger entries
  const periodLedgerEntries = filterByDate(Array.isArray(data.etsyLedgerEntries) ? data.etsyLedgerEntries : [], "entry_date");
  
  // Filter out fees from replaced imports
  const periodFees = filterByDate(Array.isArray(data.fees) ? data.fees : [], "transaction_date")
    .filter(fee => {
      // Only include fees from active imports (not replaced)
      if (!fee.import_id) return true; // Keep fees without import tracking
      const feeImport = (data.etsyStatementImports || []).find(imp => imp.id === fee.import_id);
      return !feeImport || feeImport.status !== 'replaced';
    });
  
  // CRITICAL: Include legacy Expense entity (only reviewed ones, include both old and new category names)
  const periodLegacyExpenses = filterByDate(Array.isArray(data.expenses) ? data.expenses : [], "date")
    .filter(e => e.type !== "return");

  // ==================== DEDUPLICATION LOGIC ====================
  // CRITICAL: Prevent double-counting Etsy transactions
  // Rule: EtsyStatementLine is CANONICAL source (from Monthly Statement CSV)
  //       If EtsyStatementLine has source_etsy_order_id, EXCLUDE that EtsyOrder from calculations
  // Every statement line from an import that has not been replaced, BEFORE the period
  // filter. The period set drives the figures; this set is also what decides whether a
  // statement owns a refund, and a refund owned in one month is owned in all of them.
  const validStatementLines = (Array.isArray(data.etsyStatementLines) ? data.etsyStatementLines : [])
    .filter(line => {
      if (!line.import_id) return false;
      const lineImport = (data.etsyStatementImports || []).find(imp => imp.id === line.import_id);
      return lineImport && lineImport.status !== 'replaced';
    });
  const periodStatementLines = filterByDate(validStatementLines, "transaction_date");

  // A month that has a statement CSV is owned by the statement: the Etsy API ledger's
  // copy of that month is dropped, never added. Every figure below that reads statement
  // lines uses this filtered set, so the two import routes can never double count a
  // sale line, a refund, a tax credit or a fee.
  const statementOwnedMonths = new Set(
    periodStatementLines
      .filter(l => l.source !== 'etsy_api_ledger' && l.transaction_date)
      .map(l => String(l.transaction_date).slice(0, 7))
  );
  const feeLines = periodStatementLines.filter(
    l => l.source !== 'etsy_api_ledger' || !statementOwnedMonths.has(String(l.transaction_date || '').slice(0, 7))
  );

  // All Etsy orders in period — no deduplication. The EtsyOrder entity is the single
  // source of truth for order-level revenue (matches the Etsy Sales tab exactly).
  // Statement lines are only used for fees and for unlinked sales (no matching order).
  const deduplicationWarnings = [];
  // CSV/statement rows replaced by an API sync stay in the database for history
  // but must not be counted a second time.
  // Cancelled / fully refunded orders are kept on record but never count as revenue.
  // Fully refunded orders are NOT dropped. Gross and refund are both reported, so
  // gross sales, refunds and net each exist and a 1099-K reconciliation has a gross
  // figure to tie to. A cancelled order with no refund recorded was never paid, so it
  // is not revenue; it is named in data quality instead of vanishing silently.
  const activeEtsyOrders = periodEtsyOrders.filter(o => !o.superseded);
  const dedupedEtsyOrders = activeEtsyOrders.filter(o => {
    if (toNumber(o.refund_amount) > 0) return true;
    const status = String(o.status || "").toLowerCase();
    return status !== "cancelled" && status !== "canceled";
  });
  const unpaidCancelledOrders = activeEtsyOrders.filter(o => {
    if (toNumber(o.refund_amount) > 0) return false;
    const status = String(o.status || "").toLowerCase();
    return status === "cancelled" || status === "canceled";
  });

  // Split: Etsy online orders vs Square in-person orders.
  // Etsy's Activity Summary never includes Square sales — keep them separate so
  // Etsy-only KPIs are accurate. Square revenue is still counted in totalRevenue.
  const etsyOnlineOrders = dedupedEtsyOrders.filter(o => !isSquareInPersonOrder(o));
  const squareInPersonOrders = dedupedEtsyOrders.filter(o => isSquareInPersonOrder(o));

  // ==================== STATEMENT-LINE-BASED FEES ====================
  // EtsyStatementLine is the authoritative source for fees, whether it came from an
  // uploaded statement CSV or from the Etsy payment-account ledger pulled by the API
  // sync. A month that has a statement import stays statement-owned; ledger lines for
  // that month are ignored, so a month present in both is never counted twice.
  // feeLines is that statement-owned set, built above. Sales, refunds and tax credits
  // read it too, so neither import route can be counted twice.

  // Exclude "Buyer Fee" type lines (e.g. Colorado Retail Delivery Fee) from seller fees —
  // these are buyer-paid fees already captured as sales deductions in the revenue calc
  // (coFee = order_total - item_value - shipping - sales_tax). Counting them as fees
  // would double-count the deduction.
  const stmtFeeLines = feeLines.filter(l => l.section === 'fees' && l.type !== 'Buyer Fee');
  const stmtAdsLines = feeLines.filter(l => l.section === 'ads');
  const stmtShippingLines = feeLines.filter(l => l.section === 'shipping');
  const hasStatementFees = stmtFeeLines.length > 0 || stmtAdsLines.length > 0;
  const hasFeeRecords = periodFees.length > 0;

  // OrderFee entity: per-order fee breakdown (authoritative split of listing/transaction/processing)
  // EtsyStatementLine may have combined lines that lump all fees into one "transaction" entry.
  const allPeriodOrderIds = new Set(etsyOnlineOrders.map(o => o.order_id));
  const periodOrderFees = (Array.isArray(data.orderFees) ? data.orderFees : [])
    .filter(f => allPeriodOrderIds.has(f.order_id));
  // Source per month: Etsy's ledger lines are actual amounts and own the months they
  // cover. Every other month keeps the previous priority (per-order estimate, then
  // statement lines, then Fee records), so a month already reconciled to a statement
  // never moves, and any range is simply the sum of its months.
  const monthOfDate = (value) => String(value || '').slice(0, 7);
  const ledgerFeeLines = feeLines.filter(l => l.source === 'etsy_api_ledger');
  const ledgerMonths = new Set(ledgerFeeLines.map(l => monthOfDate(l.transaction_date)));
  const orderMonthById = new Map(etsyOnlineOrders.map(o => [o.order_id, monthOfDate(o.sale_date)]));
  const estimatedOrderFees = periodOrderFees.filter(f => !ledgerMonths.has(orderMonthById.get(f.order_id)));
  const hasOrderFees = estimatedOrderFees.length > 0;

  // ==================== A) REVENUE ====================
  // The ladder is the same for every channel: buyer payments, then the sales tax and
  // buyer-paid fees that are never income, then refunds as their own line, then net.
  // Gross, refunds and net all survive as separate figures, which is what a 1099-K
  // reconciliation needs to tie to.

  // 1) Etsy online orders
  const etsyBuyerPayments = etsyOnlineOrders.reduce((sum, o) => sum + toNumber(o.order_total), 0);
  const taxCollectedByEtsy = etsyOnlineOrders.reduce((sum, o) => sum + toNumber(o.sales_tax), 0);
  const etsyBuyerPaidFees = etsyOnlineOrders.reduce((sum, o) => sum + orderBuyerFee(o), 0);
  const etsySalesFromOrders = toNumber(etsyBuyerPayments - taxCollectedByEtsy - etsyBuyerPaidFees);

  // 2) Square in-person, same ladder, kept out of the Etsy figures
  const squareBuyerPayments = squareInPersonOrders.reduce((sum, o) => sum + toNumber(o.order_total), 0);
  const squareTaxCollected = squareInPersonOrders.reduce((sum, o) => sum + toNumber(o.sales_tax), 0);
  const squareBuyerPaidFees = squareInPersonOrders.reduce((sum, o) => sum + orderBuyerFee(o), 0);
  const squareInPersonRevenue = toNumber(squareBuyerPayments - squareTaxCollected - squareBuyerPaidFees);
  const squareInPersonRefunds = squareInPersonOrders.reduce((sum, o) => sum + toNumber(o.refund_amount), 0);

  // 3) Statement sale rows with no order record. ONE stated rule: the row is the
  // buyer's payment for that order and carries the tax, so the tax lines Etsy recorded
  // against the same order are taken out of it. Tax can never become revenue here, and
  // the tax taken out is added to the tax collected figure instead of being lost.
  const statementSaleLines = feeLines.filter(
    line => line.category === 'sale' && line.type === 'Sale' && !line.source_etsy_order_id
  );
  const statementTaxByOrder = new Map();
  feeLines
    .filter(line => line.category === 'tax' && line.order_id)
    .forEach(line => {
      const key = String(line.order_id);
      statementTaxByOrder.set(key, toNumber(statementTaxByOrder.get(key)) + Math.abs(toNumber(line.amount)));
    });
  const taxRemovedFromStatementSales = statementSaleLines.reduce(
    (sum, line) => sum + (statementTaxByOrder.get(String(line.order_id || '')) || 0), 0
  );
  const etsySalesFromStatementLines = toNumber(
    statementSaleLines.reduce((sum, line) => sum + toNumber(line.amount), 0) - taxRemovedFromStatementSales
  );

  const etsySales = toNumber(etsySalesFromOrders + etsySalesFromStatementLines);

  // CO Retail Delivery Fee (government-mandated, excluded from net sales). Only what
  // Etsy actually charged as a buyer-paid fee — its own "Buyer Fee" statement lines.
  const coRetailDeliveryFee = feeLines
    .filter(l => String(l.type || "").toLowerCase() === "buyer fee")
    .reduce((sum, l) => sum + Math.abs(toNumber(l.amount)), 0);

  // 4) Refunds, recognised when they post. A statement refund row carries its own
  // date. A refund that exists only on the order has no posting date, so it is dated
  // by the last change to that order (when it was recorded), never by the sale date,
  // which is what used to move refunds into the wrong year.
  const refundsFromOrders = etsyOnlineOrders.reduce((sum, o) => sum + toNumber(o.refund_amount || 0), 0);

  const refundsFromStatementLines = feeLines
    .filter(l => l.section === 'refunds' && l.type === 'Refund')
    .reduce((sum, l) => sum + Math.abs(toNumber(l.amount)), 0);

  // Tax refunded to the buyer is neither the seller's income nor their expense: it
  // reduces the tax they collected, so it is kept out of revenue entirely.
  const salesTaxCreditFromRefunds = feeLines
    .filter(l => l.section === 'refunds' && l.type === 'Tax' && toNumber(l.amount) > 0)
    .reduce((sum, l) => sum + toNumber(l.amount), 0);

  const etsyRefundsFromLedger = periodLedgerEntries
    .filter(e => {
      const title = (e.title || "").toLowerCase();
      const type = (e.type || "").toLowerCase();
      return e.matched_category === "etsy_refunds" ||
             type.includes("refund") ||
             title.includes("refund to buyer for sales tax") ||
             title.includes("refund to buyer for vat");
    })
    .reduce((sum, e) => sum + Math.abs(toNumber(e.net)), 0);

  // Any statement, in any month, that records a refund for this order owns that refund.
  // Restricting this to the period's lines made an order whose refund posted in a
  // different month look like it had no statement row, so its refund was counted twice.
  const refundOrderIdsOnStatement = new Set(
    validStatementLines.filter(l => l.section === 'refunds' && l.order_id).map(l => String(l.order_id))
  );
  const orderRefundsWithoutStatement = allEtsyOrders.filter(o =>
    !o.superseded &&
    toNumber(o.refund_amount) > 0 &&
    !refundOrderIdsOnStatement.has(String(o.order_id))
  );
  // A refund that exists only on the order has no posting date of its own, so it is
  // dated by the order's sale date, which never moves. It must never be dated by
  // updated_date: every sync, backfill or edit rewrites that field, so it drags years
  // of old refunds into whichever month happened to be written last. That is what put
  // $2,380.84 of 2023-2025 refunds into December 2026 and turned the month negative.
  const orderRefundsDatedBySale = orderRefundsWithoutStatement
    .filter(o => {
      const d = parseLocalDate(o.sale_date);
      return d >= start && d <= end;
    })
    .reduce((sum, o) => sum + toNumber(o.refund_amount), 0);

  const etsyRefunds = toNumber(refundsFromStatementLines + orderRefundsDatedBySale);

  const refundDifference = Math.abs(refundsFromOrders - etsyRefundsFromLedger);
  const refundDifferencePercent = refundsFromOrders > 0 ? (refundDifference / refundsFromOrders) * 100 : 0;
  if (refundDifference > 0.01 && refundDifferencePercent > 5) {
    deduplicationWarnings.push(
      `Refund discrepancy detected: Orders show $${refundsFromOrders.toFixed(2)}, ` +
      `Ledger shows $${etsyRefundsFromLedger.toFixed(2)}. Statement refunds are used where they exist.`
    );
  }

  // 5) Custom Sales / Direct Revenue — the pre-tax amount is income, tax is not
  const customSales = periodCustomSales
    .reduce((sum, s) => sum + toNumber(s.pre_tax_amount || s.gross_sale), 0);
  const customGrossSales = periodCustomSales
    .reduce((sum, s) => sum + toNumber(s.gross_sale), 0);

  // Sales tax collected on Custom Sales: hers to remit, never income
  const customSalesTaxCollected = periodCustomSales.reduce((sum, s) =>
    sum + toNumber(s.sales_tax_collected), 0);

  // 6) Gross sales, refunds and net income, all three kept
  const grossSalesByChannel = {
    etsy: toNumber(etsyBuyerPayments + etsySalesFromStatementLines + taxRemovedFromStatementSales),
    squareInPerson: toNumber(squareBuyerPayments),
    custom: toNumber(customGrossSales),
  };
  const grossSales = toNumber(
    grossSalesByChannel.etsy + grossSalesByChannel.squareInPerson + grossSalesByChannel.custom
  );
  const totalEtsySales = toNumber(grossSalesByChannel.etsy);
  const refundsGross = toNumber(etsyRefunds + squareInPersonRefunds);

  const totalRevenue = toNumber(
    (etsySales - etsyRefunds) + (squareInPersonRevenue - squareInPersonRefunds) + customSales
  );

  // 7) Sales tax collected, net of tax refunded. Excluded from every income figure.
  const salesTaxCollected = toNumber(
    taxCollectedByEtsy + squareTaxCollected + customSalesTaxCollected +
    taxRemovedFromStatementSales - salesTaxCreditFromRefunds
  );

  // Tax by jurisdiction where the statement records one. Whatever the statement does
  // not name stays visible as "Not recorded", so the split always adds to the total.
  const taxByJurisdiction = new Map();
  feeLines
    .filter(l => l.category === 'tax')
    .forEach(line => {
      const jurisdiction = jurisdictionFromStatementLine(line);
      if (!jurisdiction) return;
      taxByJurisdiction.set(
        jurisdiction,
        toNumber(taxByJurisdiction.get(jurisdiction)) + Math.abs(toNumber(line.amount))
      );
    });
  const salesTaxByJurisdiction = [...taxByJurisdiction.entries()]
    .map(([jurisdiction, amount]) => ({ jurisdiction, amount }))
    .sort((a, b) => b.amount - a.amount);
  const taxWithoutJurisdiction = toNumber(
    salesTaxCollected - salesTaxByJurisdiction.reduce((sum, row) => sum + row.amount, 0)
  );
  if (taxWithoutJurisdiction > 0.005) {
    salesTaxByJurisdiction.push({ jurisdiction: "Not recorded", amount: taxWithoutJurisdiction });
  }

  // 8) Data quality: what could not be placed, named rather than silently dropped
  const dataQuality = [];
  if (unpaidCancelledOrders.length > 0) {
    dataQuality.push(
      `${unpaidCancelledOrders.length} cancelled order${unpaidCancelledOrders.length === 1 ? "" : "s"} with no refund recorded ${unpaidCancelledOrders.length === 1 ? "was" : "were"} left out of revenue, because nothing was ever paid.`
    );
  }
  if (orderRefundsWithoutStatement.length > 0) {
    dataQuality.push(
      `${orderRefundsWithoutStatement.length} refund${orderRefundsWithoutStatement.length === 1 ? "" : "s"} had no statement row, so ${orderRefundsWithoutStatement.length === 1 ? "it is" : "they are"} dated by the order's sale date, because no posting date was ever recorded for them.`
    );
  }
  if (statementSaleLines.length > 0) {
    dataQuality.push(
      `${statementSaleLines.length} statement sale row${statementSaleLines.length === 1 ? "" : "s"} had no matching order record; $${taxRemovedFromStatementSales.toFixed(2)} of tax was taken out so tax is not counted as revenue.`
    );
  }

  // 7) Revenue by Source breakdown (Etsy + Square in-person + each Custom Sales source)
  const SOURCE_KEYS = ["Squarespace", "Square", "In-Person/Cash", "Website", "Instagram", "Other"];
  const customRevenueBySource = {};
  SOURCE_KEYS.forEach(key => { customRevenueBySource[key] = 0; });
  periodCustomSales.forEach(s => {
    // `payment_source` is what every writer sets (Square sync, CSV imports, dialogs);
    // `sales_source` only exists on older rows — read it as a fallback so nothing
    // falls into "Other" just because of the field name.
    const sourceKey = s.payment_source || s.sales_source;
    const source = SOURCE_KEYS.includes(sourceKey) ? sourceKey : "Other";
    customRevenueBySource[source] += toNumber(s.pre_tax_amount || s.gross_sale);
  });
  const revenueBySource = {
    Etsy: etsySales - etsyRefunds,
    "In-Person (Square)": squareInPersonRevenue,
    ...customRevenueBySource,
  };

  // ==================== B) SELLING EXPENSES ====================

  /**
   * Calculate confidence score for ledger matching (0-100)
   * Prevents false positives from overly broad keyword matches
   */
  const calculateMatchConfidence = (entry, keywords) => {
    const title = (entry.title || "").toLowerCase();
    const type = (entry.type || "").toLowerCase();
    const info = (entry.info || "").toLowerCase();
    const combined = `${type} ${title} ${info}`;

    // Find matching keyword and its specificity
    let bestScore = 0;
    for (const kw of keywords) {
      const pattern = kw.toLowerCase().replace("*", "");
      if (!combined.includes(pattern)) continue;

      // Confidence scoring:
      // - Exact match in type field: 100%
      // - Exact match in title field: 90%
      // - Exact match in info field: 70%
      // - Longer keywords = higher confidence (less broad)
      const typeMatch = type.includes(pattern);
      const titleMatch = title.includes(pattern);
      const infoMatch = info.includes(pattern);

      let score = 0;
      if (typeMatch) score = Math.max(score, 100);
      else if (titleMatch) score = Math.max(score, 90);
      else if (infoMatch) score = Math.max(score, 70);

      // Boost confidence for longer, more specific keywords
      const lengthBoost = Math.min(pattern.length / 30 * 10, 10);
      score = Math.min(100, score + lengthBoost);

      bestScore = Math.max(bestScore, score);
    }

    return bestScore;
  };

  /**
   * Helper to match ledger rows by keywords with confidence threshold
   * Returns entries with confidence >= 80% by default
   */
  const matchLedgerRows = (keywords, minConfidence = 80) => {
    return periodLedgerEntries.filter(e => {
      const confidence = calculateMatchConfidence(e, keywords);
      return confidence >= minConfidence;
    });
  };

  /**
   * Sum ledger rows as expenses (normalize: fees add, credits reduce)
   */
  const sumLedgerExpense = (rows) => {
    return rows.reduce((sum, e) => {
      const net = toNumber(e.net);
      const title = (e.title || "").toLowerCase();
      const isCredit = title.includes("credit") || title.includes("refund") || net > 0;
      
      // If it's a credit/refund, it reduces expenses
      // If it's a fee charge (negative net), it increases expenses
      return sum + (isCredit ? -Math.abs(net) : Math.abs(net));
    }, 0);
  };

  // Helper: sum gross fees (negative amounts only) for a fee_type from Fee entity
  const sumGrossFees = (feeType) => periodFees
    .filter(f => f.fee_type === feeType && toNumber(f.amount) < 0)
    .reduce((sum, f) => sum + Math.abs(toNumber(f.amount)), 0);

  // Helper: sum credits (positive amounts) for a fee_type from Fee entity
  const sumFeeCredits = (feeType) => periodFees
    .filter(f => f.fee_type === feeType && toNumber(f.amount) > 0)
    .reduce((sum, f) => sum + toNumber(f.amount), 0);

  // Actual Etsy ledger charges for one fee type (its own months only).
  const ledgerCharges = (feeType) => ledgerFeeLines
    .filter(l => l.section === 'fees' && l.fee_type === feeType && toNumber(l.amount) < 0)
    .reduce((sum, l) => sum + Math.abs(toNumber(l.amount)), 0);

  // Statement charges for the months the ledger does not cover.
  const statementCharges = (feeType) => stmtFeeLines
    .filter(l => l.fee_type === feeType && toNumber(l.amount) < 0 && !ledgerMonths.has(monthOfDate(l.transaction_date)))
    .reduce((sum, l) => sum + Math.abs(toNumber(l.amount)), 0);

  const orderFeeSum = (field) => estimatedOrderFees.reduce((sum, f) => sum + toNumber(f[field]), 0);

  // Charges for one fee category across the period: ledger actuals plus whichever
  // source the remaining months used before the ledger existed.
  // CRITICAL: only NEGATIVE amounts count here; credits are handled by feeCredits.
  const feeCharges = (feeType, orderFeeField, legacyFallback) =>
    ledgerCharges(feeType) + (hasOrderFees
      ? orderFeeSum(orderFeeField)
      : hasStatementFees
        ? statementCharges(feeType)
        : hasFeeRecords ? sumGrossFees(feeType) : legacyFallback());

  // 1) Etsy Listing Fees — ledger actuals, else OrderFee split, else statement/Fee/legacy
  const etsyListingFees = feeCharges('listing', 'listing_fees', () => {
    const listingFeeRows = matchLedgerRows(["listing fee*", "credit for listing fee*", "tax: auto-renew", "tax: listing"]);
    const legacyListingFees = periodLegacyExpenses.filter(e => ["etsy_listing_fees"].includes(e.category)).reduce((sum, e) => sum + toNumber(e.amount), 0);
    return toNumber(toNumber(sumLedgerExpense(listingFeeRows)) + legacyListingFees);
  });

  // 2) Etsy Transaction Fees
  const etsyTransactionFees = feeCharges('transaction', 'transaction_fees', () => {
    const transactionFeeRows = matchLedgerRows(["transaction fee*", "credit for transaction fee*", "tax: transaction*"]);
    const legacyTransactionFees = periodLegacyExpenses.filter(e => ["etsy_transaction_fees"].includes(e.category)).reduce((sum, e) => sum + toNumber(e.amount), 0);
    return toNumber(toNumber(sumLedgerExpense(transactionFeeRows)) + legacyTransactionFees);
  });

  // 3) Etsy Processing Fees
  const etsyProcessingFees = feeCharges('processing', 'processing_fees', () => {
    const processingFeeRows = matchLedgerRows(["processing fee*", "credit for processing fee*", "tax: processing fee*"]);
    const legacyProcessingFees = periodLegacyExpenses.filter(e => ["etsy_processing_fees"].includes(e.category)).reduce((sum, e) => sum + toNumber(e.amount), 0);
    return toNumber(toNumber(sumLedgerExpense(processingFeeRows)) + legacyProcessingFees);
  });

  // 4) Fee Credits (all positive amounts — credit for listing fee, credit for Etsy Ads fee, etc.)
  // Shown as a separate line that reduces total fees (matches Etsy statement format)
  // Credits Etsy posts in the fees section (credit for listing/transaction/processing
  // fee, Etsy Plus credit, ...). Ads-section credits are already netted inside marketing
  // above, so counting them here would subtract them twice.
  // EXCLUDE share_save_credit lines — those are already counted as shareSaveRefunds (below)
  // so they are not double-subtracted from total fees.
  const feeCredits = hasStatementFees
    ? stmtFeeLines.filter(l => toNumber(l.amount) > 0 && l.fee_type !== 'share_save_credit').reduce((sum, l) => sum + toNumber(l.amount), 0)
    : hasFeeRecords
      ? periodFees.filter(f => toNumber(f.amount) > 0 && f.fee_type !== 'share_save_credit').reduce((sum, f) => sum + toNumber(f.amount), 0)
      : 0;

  // 5) Share & Save Credits (negative — reduces fees). Etsy's ledger does not itemise
  // these, so the per-order record stays the source whenever one exists.
  const shareSaveRefunds = periodOrderFees.length > 0
    ? -periodOrderFees.reduce((sum, f) => sum + toNumber(f.share_save_credit), 0)
    : hasStatementFees
    ? stmtFeeLines.filter(l => l.fee_type === 'share_save_credit').reduce((sum, l) => sum - Math.abs(toNumber(l.amount)), 0)
    : (hasFeeRecords
        ? -sumFeeCredits('share_save_credit')
        : (() => {
            const shareSaveRows = matchLedgerRows(["share & save refund*", "etsy miscellaneous credit*"]);
            const legacyShareSave = periodLegacyExpenses.filter(e => ["share_save_refunds_credits"].includes(e.category)).reduce((sum, e) => sum - toNumber(e.amount), 0);
            return toNumber(toNumber(sumLedgerExpense(shareSaveRows)) + legacyShareSave);
          })());

  // 6) Other Fees (in-person Square fees, regulatory operating fees, ...)
  // CRITICAL: Only count negative amounts. Misc credits (positive) are handled by feeCredits.
  const otherFees = feeCharges('other_fee', 'other_fees', () => {
    const otherFeeRows = matchLedgerRows(["buyer fee*", "regulatory operating fee*", "tax: regulatory operating fee*"]);
    const legacyOtherFees = periodLegacyExpenses.filter(e => ["other_fees"].includes(e.category)).reduce((sum, e) => sum + toNumber(e.amount), 0);
    return toNumber(toNumber(sumLedgerExpense(otherFeeRows)) + legacyOtherFees);
  });

  // Ads section amounts are signed: charges negative, credits positive (an Offsite Ads
  // refund, for example). Netting them keeps marketing equal to what Etsy charged.
  const netAdsSection = (feeType) => stmtAdsLines
    .filter(l => l.fee_type === feeType)
    .reduce((sum, l) => sum - toNumber(l.amount), 0);

  // 7) Etsy Ads — net of ads-section credits. Credits Etsy posts in the fees section
  // (e.g. "Credit for Etsy Ads fee") are captured by feeCredits instead.
  const etsyAds = hasStatementFees
    ? netAdsSection('etsy_ads')
    : (hasFeeRecords
        ? sumGrossFees('etsy_ads')
        : (() => {
            const adsFeesFromFees = periodFees.filter(f => f.fee_type === 'etsy_ads').reduce((sum, f) => sum + Math.abs(toNumber(f.amount)), 0);
            const adsRows = matchLedgerRows(["etsy ads", "refund for invalid etsy ads clicks", "etsy plus subscription fee*", "sales tax on etsy plus subscription fee*", "credit for etsy ads fee*"]);
            const legacyAds = periodLegacyExpenses.filter(e => ["etsy_ads"].includes(e.category)).reduce((sum, e) => sum + toNumber(e.amount), 0);
            return toNumber(adsFeesFromFees || (toNumber(sumLedgerExpense(adsRows)) + legacyAds));
          })());

  // 7b) Etsy Plus Subscription — from EtsyStatementLine ads section (not in Fee entity)
  const etsyPlusSubscription = netAdsSection('etsy_plus_subscription');

  // 8) Etsy Offsite Ads
  const etsyOffsiteAds = hasStatementFees
    ? netAdsSection('offsite_ads')
    : (hasFeeRecords
        ? sumGrossFees('offsite_ads')
        : (() => {
            const offsiteAdsFeesFromFees = periodFees.filter(f => f.fee_type === 'offsite_ads').reduce((sum, f) => sum + Math.abs(toNumber(f.amount)), 0);
            const offsiteAdsRows = matchLedgerRows(["offsite ads"]);
            const legacyOffsiteAds = periodLegacyExpenses.filter(e => ["etsy_offsite_ads_fees"].includes(e.category)).reduce((sum, e) => sum + toNumber(e.amount), 0);
            return toNumber(offsiteAdsFeesFromFees || (toNumber(sumLedgerExpense(offsiteAdsRows)) + legacyOffsiteAds));
          })());

  // 9) Total Etsy Fees — fees section only (listing + transaction + processing + other + share&save - credits)
  const totalEtsyFees = toNumber(
    etsyListingFees + etsyTransactionFees + etsyProcessingFees +
    shareSaveRefunds + otherFees - feeCredits
  );

  // 9b) Total Marketing — Etsy Ads + Offsite Ads + Etsy Plus subscription
  const totalMarketing = toNumber(etsyAds + etsyOffsiteAds + etsyPlusSubscription);

  // 9) Etsy Shipping (shipping labels) — only negative amounts (charges, not refunds)
  const etsyShipping = hasStatementFees
    ? stmtShippingLines.filter(l => l.fee_type === 'shipping_label' && toNumber(l.amount) < 0).reduce((sum, l) => sum + Math.abs(toNumber(l.amount)), 0)
    : (() => {
        const shippingFeesFromFees = periodFees.filter(f => f.fee_type === 'shipping_label').reduce((sum, f) => sum + Math.abs(toNumber(f.amount)), 0);
        const shippingRows = matchLedgerRows(["shipping label", "postage", "etsy shipping"]).filter(e => { const type = (e.type || "").toLowerCase(); return type.includes("shipping"); });
        const legacyShipping = periodLegacyExpenses.filter(e => ["etsy_shipping"].includes(e.category)).reduce((sum, e) => sum + toNumber(e.amount), 0);
        return toNumber(shippingFeesFromFees || (toNumber(sumLedgerExpense(shippingRows)) + legacyShipping));
      })();

  // 10) Other Postage Costs (from manual entries) — only negative amounts
  const otherPostage = hasStatementFees
    ? stmtShippingLines.filter(l => l.fee_type === 'other_postage' && toNumber(l.amount) < 0).reduce((sum, l) => sum + Math.abs(toNumber(l.amount)), 0)
    : (() => {
        const otherPostageFromBE = periodBusinessExpenses.filter(e => e.category_name === "other_postage_costs").reduce((sum, e) => sum + toNumber(e.amount), 0);
        const legacyOtherPostage = periodLegacyExpenses.filter(e => ["other_postage_costs"].includes(e.category)).reduce((sum, e) => sum + toNumber(e.amount), 0);
        return toNumber(otherPostageFromBE + legacyOtherPostage);
      })();

  // ==================== C) PRODUCT EXPENSES ====================
  
  // 1) Materials & Supplies
  const materialsCost = periodMaterialPurchases.reduce((sum, p) => 
    sum + toNumber(p.total_cost), 0);
  
  const materialsExpense = periodBusinessExpenses
    .filter(e => e.category_name === "materials_supplies")
    .reduce((sum, e) => sum + toNumber(e.amount), 0);
  
  // CRITICAL: Include legacy Expense entity materials (both old and new category names)
  const legacyMaterials = periodLegacyExpenses
    .filter(e => ["materials", "packaging", "materials_supplies"].includes(e.category))
    .reduce((sum, e) => sum + toNumber(e.amount), 0);
  
  const totalMaterialsSupplies = toNumber(materialsCost + materialsExpense + legacyMaterials);
  
  // 2) Tools & Equipment
  const toolsEquipmentFromBE = periodBusinessExpenses
    .filter(e => e.category_name === "tools_equipment")
    .reduce((sum, e) => sum + toNumber(e.amount), 0);
  
  const legacyTools = periodLegacyExpenses
    .filter(e => ["tools", "equipment", "tools_equipment"].includes(e.category))
    .reduce((sum, e) => sum + toNumber(e.amount), 0);
  
  const toolsEquipment = toNumber(toolsEquipmentFromBE + legacyTools);

  // ==================== D) BUSINESS EXPENSES ====================
  
  const advertisingMarketingFromBE = periodBusinessExpenses
    .filter(e => e.category_name === "advertising_marketing")
    .reduce((sum, e) => sum + toNumber(e.amount), 0);
  
  const legacyAdvertising = periodLegacyExpenses
    .filter(e => ["advertising", "software", "advertising_marketing"].includes(e.category))
    .reduce((sum, e) => sum + toNumber(e.amount), 0);
  
  const advertisingMarketing = toNumber(advertisingMarketingFromBE + legacyAdvertising);
  
  const officeExpensesFromBE = periodBusinessExpenses
    .filter(e => e.category_name === "office_general_expenses")
    .reduce((sum, e) => sum + toNumber(e.amount), 0);
  
  const legacyOffice = periodLegacyExpenses
    .filter(e => ["utilities", "office_general_expenses", "office_expenses"].includes(e.category))
    .reduce((sum, e) => sum + toNumber(e.amount), 0);
  
  const officeExpenses = toNumber(officeExpensesFromBE + legacyOffice);
  
  const gasMileageFromBE = periodBusinessExpenses
    .filter(e => e.category_name === "gas_mileage")
    .reduce((sum, e) => sum + toNumber(e.amount), 0);
  
  const utilitiesCellPhoneFromBE = periodBusinessExpenses
    .filter(e => e.category_name === "utilities_cell_phone")
    .reduce((sum, e) => sum + toNumber(e.amount), 0);
  
  const professionalServicesFromBE = periodBusinessExpenses
    .filter(e => e.category_name === "professional_services")
    .reduce((sum, e) => sum + toNumber(e.amount), 0);
  
  const legacyProfessional = periodLegacyExpenses
    .filter(e => ["professional_services"].includes(e.category))
    .reduce((sum, e) => sum + toNumber(e.amount), 0);
  
  const professionalServices = toNumber(professionalServicesFromBE + legacyProfessional);
  
  const otherBusinessExpensesFromBE = periodBusinessExpenses
    .filter(e => e.category_name === "other")
    .reduce((sum, e) => sum + toNumber(e.amount), 0);
  
  const legacyOther = periodLegacyExpenses
    .filter(e => ["other", "maintenance", "shipping"].includes(e.category))
    .reduce((sum, e) => sum + toNumber(e.amount), 0);
  
  const otherBusinessExpenses = toNumber(otherBusinessExpensesFromBE + legacyOther);
  
  const miscellaneousExpensesFromBE = periodBusinessExpenses
    .filter(e => e.category_name === "miscellaneous_expenses")
    .reduce((sum, e) => sum + toNumber(e.amount), 0);
  
  const legacyMisc = periodLegacyExpenses
    .filter(e => ["miscellaneous_expenses"].includes(e.category))
    .reduce((sum, e) => sum + toNumber(e.amount), 0);
  
  const miscellaneousExpenses = toNumber(miscellaneousExpensesFromBE + legacyMisc);
  
  // Additional BusinessExpense categories not previously included in totals
  const shippingPostageFromBE = periodBusinessExpenses
    .filter(e => e.category_name === "shipping_postage")
    .reduce((sum, e) => sum + toNumber(e.amount), 0);
  const legacyShippingPostage = periodLegacyExpenses
    .filter(e => ["shipping", "shipping_postage"].includes(e.category))
    .reduce((sum, e) => sum + toNumber(e.amount), 0);
  const shippingPostage = toNumber(shippingPostageFromBE + legacyShippingPostage);
  
  const softwareSubscriptionsFromBE = periodBusinessExpenses
    .filter(e => e.category_name === "software_subscriptions")
    .reduce((sum, e) => sum + toNumber(e.amount), 0);
  const legacySoftware = periodLegacyExpenses
    .filter(e => ["software", "software_subscriptions"].includes(e.category))
    .reduce((sum, e) => sum + toNumber(e.amount), 0);
  const softwareSubscriptions = toNumber(softwareSubscriptionsFromBE + legacySoftware);
  
  const etsyFeesFromBE = periodBusinessExpenses
    .filter(e => e.category_name === "other_fees")
    .reduce((sum, e) => sum + toNumber(e.amount), 0);
  const legacyOtherFeesBE = periodLegacyExpenses
    .filter(e => ["other_fees"].includes(e.category))
    .reduce((sum, e) => sum + toNumber(e.amount), 0);
  const etsyFeesFromBusinessExpenses = toNumber(etsyFeesFromBE + legacyOtherFeesBE);
  
  const packagingMaterialsFromBE = periodBusinessExpenses
    .filter(e => e.category_name === "packaging_materials")
    .reduce((sum, e) => sum + toNumber(e.amount), 0);
  const legacyPackaging = periodLegacyExpenses
    .filter(e => ["packaging", "packaging_materials"].includes(e.category))
    .reduce((sum, e) => sum + toNumber(e.amount), 0);
  const packagingMaterials = toNumber(packagingMaterialsFromBE + legacyPackaging);
  
  const insuranceFromBE = periodBusinessExpenses
    .filter(e => e.category_name === "insurance")
    .reduce((sum, e) => sum + toNumber(e.amount), 0);
  const rentFromBE = periodBusinessExpenses
    .filter(e => e.category_name === "rent")
    .reduce((sum, e) => sum + toNumber(e.amount), 0);
  const paymentProcessingFeesFromBE = periodBusinessExpenses
    .filter(e => e.category_name === "payment_processing_fees")
    .reduce((sum, e) => sum + toNumber(e.amount), 0);

  // ==================== E) TOTALS ====================
  
  // 1) Total Expenses (Order Fees + Business Expenses - Fee Credits)
  const totalSellingExpenses = toNumber(totalEtsyFees + totalMarketing + etsyShipping + otherPostage);
  // Product expenses include packaging materials (cost of goods)
  const totalProductExpenses = toNumber(totalMaterialsSupplies + toolsEquipment + packagingMaterials);
  // Business expenses: include ALL non-product categories so the total matches the Expenses page
  const totalBusinessExpenses = toNumber(
    advertisingMarketing + officeExpenses + gasMileageFromBE + 
    utilitiesCellPhoneFromBE + professionalServices + 
    otherBusinessExpenses + miscellaneousExpenses +
    shippingPostage + softwareSubscriptions + etsyFeesFromBusinessExpenses +
    insuranceFromBE + rentFromBE + paymentProcessingFeesFromBE
  );
  
  // CRITICAL: Total Expenses = Fees + Product + Business
  // This MUST match Expenses page total for same date range
  const totalExpenses = toNumber(totalSellingExpenses + totalProductExpenses + totalBusinessExpenses);
  
  // 2) Net Profit (tax collected excluded from profit)
  const netProfit = toNumber(totalRevenue - totalExpenses);
  
  // 3) Deposits from Etsy (cashflow, not revenue)
  const etsyDeposits = periodTransfers
    .filter(t => t.type === "etsy_deposit")
    .reduce((sum, t) => sum + toNumber(t.amount), 0);
  
  // 4) Owner Transfers / Take Home Pay
  const ownerTransfers = periodTransfers
    .filter(t => t.type === "owner_transfer")
    .reduce((sum, t) => sum + toNumber(t.amount), 0);

  // ==================== F) UNMATCHED ====================
  
  // CRITICAL: Unmatched entries are EXCLUDED from profit calculations
  // They represent unknown fees/credits that could significantly impact actual profit
  // Force user to reconcile before finalizing monthly numbers
  
  const unmatchedLedgerEntries = periodLedgerEntries.filter(e => {
    // Flag as unmatched if explicitly unmatched OR if auto-matched with low confidence
    if (e.status === "Unmatched" || !e.matched_category) return true;
    
    // Check if entry was auto-matched but has low confidence
    if (e.matched_category) {
      // Re-evaluate with confidence scoring to flag uncertain matches
      const categoryKeywordMap = {
        'etsy_listing_fees': ["listing fee", "credit for listing fee", "tax: auto-renew", "tax: listing"],
        'etsy_transaction_fees': ["transaction fee", "credit for transaction fee", "tax: transaction"],
        'etsy_processing_fees': ["processing fee", "credit for processing fee", "tax: processing fee"],
        'share_save_refunds_credits': ["share & save refund", "etsy miscellaneous credit"],
        'other_fees': ["buyer fee", "regulatory operating fee", "tax: regulatory operating fee"],
        'etsy_ads': ["etsy ads", "refund for invalid etsy ads clicks", "etsy plus subscription fee", "credit for etsy ads fee"],
        'etsy_offsite_ads_fees': ["offsite ads"],
        'etsy_shipping': ["shipping label", "postage", "etsy shipping"]
      };
      
      const keywords = categoryKeywordMap[e.matched_category] || [];
      const confidence = calculateMatchConfidence(e, keywords);
      return confidence < 80; // Flag low-confidence matches for review
    }
    
    return false;
  });
  
  // Calculate NET IMPACT of unmatched ledger entries (expenses reduce profit, credits increase it)
  const unmatchedLedgerNetImpact = unmatchedLedgerEntries.reduce((sum, e) => 
    sum + toNumber(e.net), 0);
  
  // Also check for unmatched statement lines (from new imports)
  const unmatchedStatementLines = filterByDate(Array.isArray(data.etsyStatementLines) ? data.etsyStatementLines : [], "transaction_date")
    .filter(line => {
      // Only include lines from active imports (not replaced)
      if (!line.import_id) return false;
      const lineImport = (data.etsyStatementImports || []).find(imp => imp.id === line.import_id);
      if (!lineImport || lineImport.status === 'replaced') return false;
      return !line.matched || line.category === 'unmatched';
    });
  
  const unmatchedStatementNetImpact = unmatchedStatementLines.reduce((sum, l) => 
    sum + toNumber(l.amount), 0);
  
  // TOTAL unmatched net impact (if positive/negative, it affects actual profit)
  const unmatchedNetImpact = unmatchedLedgerNetImpact + unmatchedStatementNetImpact;

  return {
    // Revenue breakdown
    revenue: {
      etsySales,
      taxCollectedByEtsy,
      coRetailDeliveryFee,
      salesTaxCreditFromRefunds, // Sales tax credited back from refunds (e.g., "Refund to buyer for sales tax")
      totalEtsySales,
      etsyRefunds,
      netEtsySales: etsySales - etsyRefunds, // Net after refunds; tax excluded and never added back as revenue
      etsyBuyerPayments,
      etsyBuyerPaidFees,
      refundsGross,
      salesTaxCollected,
      squareInPersonRevenue, // Square in-person sales (excluded from Etsy figures)
      squareInPersonRefunds,
      squareInPersonOrderCount: squareInPersonOrders.length,
      customSales,
      customSalesTaxCollected,
      customRevenueTotal: customSales, // Total custom/direct revenue (non-Etsy)
      total: totalRevenue,
      bySource: revenueBySource, // NEW: Revenue broken down by sales source
    },
    
    // Selling expenses breakdown
    sellingExpenses: {
      etsyListingFees,
      etsyTransactionFees,
      etsyProcessingFees,
      feeCredits, // All credits (credit for listing fee, credit for Etsy Ads fee, etc.)
      shareSaveRefunds, // NOTE: Negative value (credit)
      otherFees,
      etsyAds,
      etsyOffsiteAds,
      etsyPlusSubscription, // Etsy Plus subscription from statement (separate from Etsy Ads)
      totalEtsyFees, // Fees section subtotal (listing + transaction + processing + other - credits)
      totalMarketing, // Marketing section subtotal (Etsy Ads + Offsite Ads + Etsy Plus)
      etsyShipping,
      otherPostage,
      total: totalSellingExpenses,
    },
    
    // Product expenses breakdown
    productExpenses: {
      materialsSupplies: totalMaterialsSupplies,
      toolsEquipment,
      total: totalProductExpenses,
    },
    
    // Business expenses breakdown
    businessExpenses: {
      advertisingMarketing,
      officeExpenses,
      gasMileage: gasMileageFromBE,
      utilitiesCellPhone: utilitiesCellPhoneFromBE,
      professionalServices,
      other: otherBusinessExpenses,
      miscellaneous: miscellaneousExpenses,
      shippingPostage,
      softwareSubscriptions,
      etsyFees: etsyFeesFromBusinessExpenses,
      insurance: insuranceFromBE,
      rent: rentFromBE,
      paymentProcessingFees: paymentProcessingFeesFromBE,
      total: totalBusinessExpenses,
    },
    
    // The basis every figure above was kept on, stated so no screen has to guess
    basis,
    basisLabel: BASIS_LABEL[basis],

    // Gross and refunds kept separate from net, for the 1099-K reconciliation
    grossSales,
    grossSalesByChannel,
    refundsGross,
    salesTaxCollected,
    salesTaxByJurisdiction,
    dataQuality,

    // Grand totals
    totalRevenue,
    totalExpenses,
    netProfit,
    profitMargin: totalRevenue > 0 ? (netProfit / totalRevenue) * 100 : null,
    
    // Cashflow (not revenue)
    cashflow: {
      etsyDeposits,
      ownerTransfers,
    },
    
    // Alerts: CRITICAL - Unmatched entries are EXCLUDED from profit
    // User MUST reconcile these before financial numbers are reliable
    unmatchedLedgerEntriesCount: unmatchedLedgerEntries.length,
    unmatchedStatementLinesCount: unmatchedStatementLines.length,
    unmatchedNetImpact, // Total $ impact of unmatched entries (affects actual profit)
    hasUnmatchedEntries: unmatchedLedgerEntries.length > 0 || unmatchedStatementLines.length > 0,
    
    // Deduplication warnings
    deduplicationWarnings,
    
    // Raw filtered data for drill-downs
    _rawData: {
      etsyOrders: etsyOnlineOrders, // Etsy-only (excludes Square in-person)
      squareInPersonOrders, // Square in-person orders (separate from Etsy)
      customSales: periodCustomSales,
      businessExpenses: periodBusinessExpenses,
      transfers: periodTransfers,
      materialPurchases: periodMaterialPurchases,
      etsyLedgerEntries: periodLedgerEntries,
      expenses: periodLegacyExpenses,
      fees: periodFees,
      statementLines: periodStatementLines,
      orderFees: periodOrderFees,
    },
  };
}

/**
 * Auto-classify Etsy Payment Ledger rows (enhanced for new rules)
 */
export function classifyEtsyLedgerEntry(entry) {
  const type = (entry.type || "").toLowerCase();
  const title = (entry.title || "").toLowerCase();
  const info = (entry.info || "").toLowerCase();
  const combined = `${type} ${title} ${info}`;

  // Deposits (cashflow, not revenue)
  if (type.includes("deposit") || type.includes("payment") || combined.includes("deposit")) {
    return { category: "etsy_deposit", status: "Matched" };
  }

  // Sales
  if (type.includes("sale") || title.includes("sale") || combined.includes("order #")) {
    return { category: "etsy_sales", status: "Matched" };
  }

  // Refunds (three types)
  if (combined.includes("refund to buyer for sales tax")) {
    return { category: "etsy_refunds", status: "Matched" };
  }
  if (combined.includes("refund to buyer for vat")) {
    return { category: "etsy_refunds", status: "Matched" };
  }
  if (type.includes("refund") || combined.includes("refund")) {
    return { category: "etsy_refunds", status: "Matched" };
  }

  // Listing fees
  if (combined.includes("listing fee") || combined.includes("credit for listing fee") ||
      combined.includes("tax: auto-renew") || combined.includes("tax: listing")) {
    return { category: "etsy_listing_fees", status: "Matched" };
  }

  // Transaction fees
  if (combined.includes("transaction fee") || combined.includes("credit for transaction fee") ||
      combined.includes("tax: transaction")) {
    return { category: "etsy_transaction_fees", status: "Matched" };
  }

  // Processing fees
  if (combined.includes("processing fee") || combined.includes("credit for processing fee") ||
      combined.includes("tax: processing fee")) {
    return { category: "etsy_processing_fees", status: "Matched" };
  }

  // Share & Save / Misc Credits
  if (combined.includes("share & save refund") || combined.includes("etsy miscellaneous credit")) {
    return { category: "share_save_refunds_credits", status: "Matched" };
  }

  // Other Fees
  if (combined.includes("buyer fee") || combined.includes("regulatory operating fee") ||
      combined.includes("tax: regulatory operating fee")) {
    return { category: "other_fees", status: "Matched" };
  }

  // Ads
  if (combined.includes("etsy ads") || combined.includes("refund for invalid etsy ads clicks") ||
      combined.includes("etsy plus subscription fee") || 
      combined.includes("sales tax on etsy plus subscription fee") ||
      combined.includes("credit for etsy ads fee")) {
    return { category: "etsy_ads", status: "Matched" };
  }

  // Offsite ads
  if (combined.includes("offsite ad")) {
    return { category: "etsy_offsite_ads_fees", status: "Matched" };
  }

  // Shipping
  if ((type.includes("shipping") || combined.includes("shipping label") || 
       combined.includes("postage") || combined.includes("etsy shipping")) &&
      !combined.includes("refund")) {
    return { category: "etsy_shipping", status: "Matched" };
  }

  // Default: unmatched
  return { category: null, status: "Unmatched" };
}

/**
 * Extract Etsy order ID from ledger entry
 */
export function extractEtsyOrderId(entry) {
  const combined = `${entry.title || ""} ${entry.info || ""}`;
  const match = combined.match(/order[#\s]*(\d+)/i) || combined.match(/#(\d+)/);
  return match ? match[1] : null;
}