import { createClientFromRequest } from 'npm:@base44/sdk@0.8.31';
import { requireUser } from "../../shared/authGate.ts";
import { getEntitlements, reportRangeStart } from '../../shared/subscriptionGuard.ts';

// ==================== SERVER-SIDE FINANCIAL COMPUTATION ====================
// SECURITY: All financial figures are computed from the database — never trusted
// from the client request body. This prevents fabrication of report data.

const toNum = (v) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

// Parse a yyyy-MM-dd date string as a local calendar date at midnight
// (avoids UTC timezone shift that causes month-boundary errors)
const parseDate = (value) => {
  if (!value) return null;
  if (value instanceof Date) return value;
  const str = String(value);
  if (/^\d{4}-\d{2}-\d{2}$/.test(str)) {
    const [y, m, d] = str.split('-').map(Number);
    return new Date(y, m - 1, d);
  }
  const parsed = new Date(str);
  return isNaN(parsed.getTime()) ? null : parsed;
};

const isSquareInPerson = (order) => {
  if (!order) return false;
  const ot = String(order.order_type || '').toLowerCase();
  const pt = String(order.payment_type || '').toLowerCase();
  return ot.includes('inperson') || ot.includes('square') ||
         pt.includes('square') || pt.includes('inperson');
};

// Cancelled or fully refunded orders stay on record but are not revenue.
const isExcludedEtsyOrder = (order) => {
  const status = String(order?.status || '').toLowerCase();
  if (status === 'cancelled' || status === 'canceled') return true;
  const total = toNum(order?.order_total);
  const tax = toNum(order?.sales_tax);
  const refund = toNum(order?.refund_amount);
  return refund > 0 && refund >= total - tax - 0.01;
};

const filterByDate = (items, dateField, start, end) => {
  return (items || []).filter(item => {
    const d = parseDate(item[dateField]);
    if (!d) return false;
    return d >= start && d <= end;
  });
};

// Advance a date by a recurring frequency
const advanceByFreq = (date, freq) => {
  const d = new Date(date);
  switch (freq) {
    case 'Weekly': d.setDate(d.getDate() + 7); break;
    case 'Monthly': d.setMonth(d.getMonth() + 1); break;
    case 'Quarterly': d.setMonth(d.getMonth() + 3); break;
    case 'Annually': d.setFullYear(d.getFullYear() + 1); break;
  }
  return d;
};

// Expand recurring expenses into occurrence dates within the period
const getRecurringOccurrences = (expense, periodStart, periodEnd) => {
  const occurrences = [];
  const expenseDate = parseDate(expense.date);
  if (!expenseDate || expenseDate > periodEnd) return occurrences;
  let current = new Date(expenseDate);
  let iterations = 0;
  while (current <= periodEnd && iterations < 1000) {
    if (current >= periodStart) {
      occurrences.push(current.toISOString().split('T')[0]);
    }
    current = advanceByFreq(current, expense.recurring_frequency);
    iterations++;
  }
  return occurrences;
};

/**
 * Compute all financial metrics server-side from database records.
 * Mirrors the logic in src/components/shared/financialAggregator.jsx
 * but only computes the fields needed for report rendering.
 */
async function computeFinancialData(base44, userId, start, end, settings) {
  // ONE basis, the same one the dashboard uses. Cash: revenue when the buyer's payment
  // posts, fees when charged, refunds when they post, expenses when paid.
  const basis = settings?.accounting_basis === 'accrual' ? 'accrual' : 'cash';
  const basisLabel = basis === 'accrual' ? 'Accrual basis' : 'Cash basis';
  // Fetch all user-owned entities (RLS scopes these automatically, but we
  // pass owner_user_id explicitly for clarity)
  const [
    etsyOrders, customSales, businessExpenses, materialPurchases,
    orderFees, etsyStatementLines, etsyStatementImports,
    fees, etsyLedgerEntries, legacyExpenses
  ] = await Promise.all([
    base44.entities.EtsyOrder.filter({ owner_user_id: userId }, '-sale_date', 1000),
    base44.entities.CustomSale.filter({ owner_user_id: userId }, '-date', 1000),
    base44.entities.BusinessExpense.filter({ owner_user_id: userId }, '-date', 1000),
    base44.entities.MaterialPurchase.filter({ owner_user_id: userId }, '-purchase_date', 1000),
    base44.entities.OrderFee.filter({ owner_user_id: userId }),
    base44.entities.EtsyStatementLine.filter({ owner_user_id: userId }, '-transaction_date', 5000),
    base44.entities.EtsyStatementImport.filter({ owner_user_id: userId }),
    base44.entities.Fee.filter({ owner_user_id: userId }, '-transaction_date', 5000),
    base44.entities.EtsyLedgerEntry.filter({ owner_user_id: userId }, '-entry_date', 5000),
    base44.entities.Expense.filter({ owner_user_id: userId }, '-date', 5000),
  ]);

  // ==================== DATE FILTER ====================
  // A statement sale row carries the date the buyer's payment posted. Built from every
  // statement line, so an order sold at month end and posted the next month is recognised
  // where it posted, exactly as the dashboard does it.
  const postingDates = new Map();
  for (const line of etsyStatementLines) {
    if (!line.order_id || line.category !== 'sale' || !line.transaction_date) continue;
    const key = String(line.order_id);
    if (!postingDates.has(key)) postingDates.set(key, line.transaction_date);
  }
  const periodEtsyOrders = etsyOrders.filter((order) => {
    const raw = basis === 'accrual'
      ? order.sale_date
      : (postingDates.get(String(order.order_id)) || order.sale_date);
    const d = parseDate(raw);
    return d && d >= start && d <= end;
  });
  const periodCustomSales = filterByDate(customSales, 'date', start, end);
  const periodMaterialPurchases = filterByDate(materialPurchases, 'purchase_date', start, end);
  const periodLegacyExpenses = filterByDate(legacyExpenses, 'date', start, end)
    .filter(e => e.type !== 'return');

  // Business expenses: include date-filtered + expanded recurring
  const periodBusinessExpenses = [];
  for (const e of businessExpenses) {
    if (e.is_recurring && e.recurring_frequency) {
      const occurrences = getRecurringOccurrences(e, start, end);
      for (const occDate of occurrences) {
        periodBusinessExpenses.push({ ...e, date: occDate });
      }
    } else {
      const d = parseDate(e.date);
      if (d && d >= start && d <= end) {
        periodBusinessExpenses.push(e);
      }
    }
  }

  // Statement lines: filter by date + exclude replaced imports
  const activeImportIds = new Set(
    etsyStatementImports.filter(imp => imp.status !== 'replaced').map(imp => imp.id)
  );
  const periodStatementLines = filterByDate(etsyStatementLines, 'transaction_date', start, end)
    .filter(line => line.import_id && activeImportIds.has(line.import_id));

  // Etsy's payment-account ledger (API) and the statement CSV write the same lines.
  // A month that has a statement import stays statement-owned; ledger lines for that
  // month are ignored so a month present in both is never counted twice.
  const statementOwnedMonths = new Set(
    periodStatementLines
      .filter(l => l.source !== 'etsy_api_ledger' && l.transaction_date)
      .map(l => String(l.transaction_date).slice(0, 7))
  );
  const feeSourceLines = periodStatementLines.filter(
    l => l.source !== 'etsy_api_ledger' || !statementOwnedMonths.has(String(l.transaction_date || '').slice(0, 7))
  );

  const periodFees = filterByDate(fees, 'transaction_date', start, end)
    .filter(fee => !fee.import_id || activeImportIds.has(fee.import_id));

  const periodLedgerEntries = filterByDate(etsyLedgerEntries, 'entry_date', start, end);

  // ==================== CHANNEL SPLIT ====================
  // Cancelled and fully refunded orders stay on record but are not revenue.
  // Fully refunded orders stay: gross and refund are reported separately, so the gross
  // proceeds a 1099-K reports has something to tie to. A cancelled order with no refund
  // was never paid and is not revenue.
  const revenueEtsyOrders = periodEtsyOrders.filter((o) => {
    if (toNum(o.refund_amount) > 0) return true;
    const status = String(o.status || '').toLowerCase();
    return status !== 'cancelled' && status !== 'canceled';
  });
  const etsyOnlineOrders = revenueEtsyOrders.filter(o => !isSquareInPerson(o));
  const squareInPersonOrders = revenueEtsyOrders.filter(o => isSquareInPerson(o));

  // ==================== REVENUE ====================
  // order_value is post-discount for Etsy API records and pre-discount for CSV
  // imports (the same rule as shared/etsyFeeMath.ts feeBase), so the shop discount
  // is applied exactly once. Whatever remains beyond items, shipping, tax, handling
  // and discount is a genuine buyer-paid fee (e.g. Colorado retail delivery), never
  // a discount leftover.
  const orderBuyerFee = (o: any) =>
    Math.max(
      0,
      toNum(o.order_total) -
        (toNum(o.order_value) +
          toNum(o.shipping_charged) +
          toNum(o.sales_tax) -
          (o.source === "etsy_api" ? 0 : toNum(o.discount_amount))) -
        toNum(o.handling_fee)
    );
  const orderNetSales = (o: any) => toNum(o.order_total) - toNum(o.sales_tax) - orderBuyerFee(o);

  // Etsy online sales: order_total - sales_tax - buyer-paid fee
  const etsySalesFromOrders = etsyOnlineOrders.reduce((sum, o) => sum + orderNetSales(o), 0);

  // Square in-person revenue
  const squareInPersonRevenue = squareInPersonOrders.reduce(
    (sum, o) => sum + orderNetSales(o) - toNum(o.refund_amount),
    0
  );

  // Statement sale rows with no order record. ONE stated rule: the row is the buyer's
  // payment for that order and carries the tax, so the tax lines Etsy recorded against the
  // same order are taken out. Tax can never become revenue through this path.
  const statementTaxByOrder = new Map();
  periodStatementLines
    .filter(line => line.category === 'tax' && line.order_id)
    .forEach(line => {
      const key = String(line.order_id);
      statementTaxByOrder.set(key, toNum(statementTaxByOrder.get(key)) + Math.abs(toNum(line.amount)));
    });
  const statementSaleLines = periodStatementLines
    .filter(line => line.category === 'sale' && !line.source_etsy_order_id);
  const taxRemovedFromStatementSales = statementSaleLines.reduce(
    (sum, line) => sum + (statementTaxByOrder.get(String(line.order_id || '')) || 0), 0
  );
  const etsySalesFromStmtLines =
    statementSaleLines.reduce((sum, line) => sum + toNum(line.amount), 0) - taxRemovedFromStatementSales;

  const etsySales = etsySalesFromOrders + etsySalesFromStmtLines;
  const etsyRefunds = etsyOnlineOrders.reduce((sum, o) => sum + toNum(o.refund_amount), 0);

  // Custom and direct sales: the pre-tax amount is income, the tax is not. Every sale is
  // counted, with no sale-type split to fall into.
  const customSalesRevenue = periodCustomSales
    .reduce((sum, s) => sum + toNum(s.pre_tax_amount || s.gross_sale), 0);
  const customGrossSales = periodCustomSales
    .reduce((sum, s) => sum + toNum(s.gross_sale), 0);
  const customSalesTaxCollected = periodCustomSales.reduce((sum, s) =>
    sum + toNum(s.sales_tax_collected), 0);

  const squareRefunds = squareInPersonOrders.reduce((sum, o) => sum + toNum(o.refund_amount), 0);
  const grossSalesByChannel = {
    etsy: etsyOnlineOrders.reduce((sum, o) => sum + toNum(o.order_total), 0) +
      etsySalesFromStmtLines + taxRemovedFromStatementSales,
    squareInPerson: squareInPersonOrders.reduce((sum, o) => sum + toNum(o.order_total), 0),
    custom: customGrossSales,
  };
  const grossSales = toNum(
    grossSalesByChannel.etsy + grossSalesByChannel.squareInPerson + grossSalesByChannel.custom
  );
  const refundsGross = toNum(etsyRefunds + squareRefunds);
  const salesTaxCollected = toNum(
    etsyOnlineOrders.reduce((sum, o) => sum + toNum(o.sales_tax), 0) +
    squareInPersonOrders.reduce((sum, o) => sum + toNum(o.sales_tax), 0) +
    customSalesTaxCollected + taxRemovedFromStatementSales
  );

  const totalRevenue = (etsySales - etsyRefunds) + squareInPersonRevenue + customSalesRevenue;

  // ==================== SELLING EXPENSES ====================
  const allPeriodOrderIds = new Set(etsyOnlineOrders.map(o => o.order_id));
  const periodOrderFees = orderFees.filter(f => allPeriodOrderIds.has(f.order_id));

  const stmtFeeLines = feeSourceLines.filter(l => l.section === 'fees');
  const stmtAdsLines = feeSourceLines.filter(l => l.section === 'ads');
  const hasStatementFees = stmtFeeLines.length > 0 || stmtAdsLines.length > 0;
  const hasFeeRecords = periodFees.length > 0;

  const sumGrossFees = (feeType) => periodFees
    .filter(f => f.fee_type === feeType && toNum(f.amount) < 0)
    .reduce((sum, f) => sum + Math.abs(toNum(f.amount)), 0);

  const sumFeeCredits = (feeType) => periodFees
    .filter(f => f.fee_type === feeType && toNum(f.amount) > 0)
    .reduce((sum, f) => sum + toNum(f.amount), 0);

  // Etsy's ledger lines are actual amounts and own the months they cover; every other
  // month keeps the previous priority (per-order estimate, then statement lines, then
  // Fee records), so any exported range is the sum of its months.
  const monthOf = (value) => String(value || '').slice(0, 7);
  const ledgerMonths = new Set(
    feeSourceLines.filter(l => l.source === 'etsy_api_ledger').map(l => monthOf(l.transaction_date))
  );
  const orderMonthById = new Map(etsyOnlineOrders.map((o) => [o.order_id, monthOf(o.sale_date)]));
  const estimatedOrderFees = periodOrderFees.filter(f => !ledgerMonths.has(orderMonthById.get(f.order_id)));
  const hasOrderFees = estimatedOrderFees.length > 0;

  const ledgerFeeTotal = (feeType) => feeSourceLines
    .filter(l => l.section === 'fees' && l.fee_type === feeType && l.source === 'etsy_api_ledger')
    .reduce((sum, l) => sum + Math.abs(toNum(l.amount)), 0);

  const statementFeeTotal = (feeType) => feeSourceLines
    .filter(l => l.section === 'fees' && l.fee_type === feeType && l.source !== 'etsy_api_ledger')
    .reduce((sum, l) => sum + Math.abs(toNum(l.amount)), 0);

  const feeCategory = (feeType, orderFeeField) =>
    ledgerFeeTotal(feeType) + (hasOrderFees
      ? estimatedOrderFees.reduce((sum, f) => sum + toNum(f[orderFeeField]), 0)
      : hasStatementFees ? statementFeeTotal(feeType) : hasFeeRecords ? sumGrossFees(feeType) : 0);

  // 1) Listing fees
  const etsyListingFees = feeCategory('listing', 'listing_fees');

  // 2) Transaction fees
  const etsyTransactionFees = feeCategory('transaction', 'transaction_fees');

  // 3) Processing fees
  const etsyProcessingFees = feeCategory('processing', 'processing_fees');

  // 4) Other fees
  const otherFees = feeCategory('other_fee', 'other_fees');

  // 5) Share & Save credits (negative — reduces fees). The ledger does not itemise
  // these, so the per-order record stays the source whenever one exists.
  const shareSaveRefunds = periodOrderFees.length > 0
    ? -periodOrderFees.reduce((sum, f) => sum + toNum(f.share_save_credit), 0)
    : hasStatementFees
    ? stmtFeeLines.filter(l => l.fee_type === 'share_save_credit').reduce((sum, l) => sum - Math.abs(toNum(l.amount)), 0)
    : hasFeeRecords ? -sumFeeCredits('share_save_credit') : 0;

  // 6) Fee credits (positive amounts in the fees section, excluding share_save_credit).
  // Ads-section credits are netted inside marketing below, so counting them here would
  // subtract them twice.
  const feeCredits = hasStatementFees
    ? stmtFeeLines.filter(l => toNum(l.amount) > 0 && l.fee_type !== 'share_save_credit')
      .reduce((sum, l) => sum + toNum(l.amount), 0)
    : hasFeeRecords
    ? periodFees.filter(f => toNum(f.amount) > 0 && f.fee_type !== 'share_save_credit')
      .reduce((sum, f) => sum + toNum(f.amount), 0)
    : 0;

  // Ads-section amounts are signed (charges negative, credits positive); netting them
  // keeps marketing equal to what Etsy actually charged.
  const netAdsSection = (feeType) =>
    stmtAdsLines.filter(l => l.fee_type === feeType).reduce((sum, l) => sum - toNum(l.amount), 0);

  // 7) Etsy Ads
  const etsyAds = hasStatementFees
    ? netAdsSection('etsy_ads')
    : hasFeeRecords ? sumGrossFees('etsy_ads') : 0;

  // 8) Offsite Ads
  const etsyOffsiteAds = hasStatementFees
    ? netAdsSection('offsite_ads')
    : hasFeeRecords ? sumGrossFees('offsite_ads') : 0;

  // 9) Etsy Plus Subscription
  const etsyPlusSubscription = netAdsSection('etsy_plus_subscription');

  // 10) Etsy Shipping (labels)
  const stmtShippingLines = periodStatementLines.filter(l => l.section === 'shipping');
  const etsyShipping = hasStatementFees
    ? stmtShippingLines.filter(l => l.fee_type === 'shipping_label').reduce((sum, l) => sum + Math.abs(toNum(l.amount)), 0)
    : hasFeeRecords ? sumGrossFees('shipping_label') : 0;

  // 11) Other postage
  const otherPostage = hasStatementFees
    ? stmtShippingLines.filter(l => l.fee_type === 'other_postage').reduce((sum, l) => sum + Math.abs(toNum(l.amount)), 0)
    : periodBusinessExpenses.filter(e => e.category_name === 'other_postage_costs')
      .reduce((sum, e) => sum + toNum(e.amount), 0);

  const totalEtsyFees = toNum(etsyListingFees + etsyTransactionFees + etsyProcessingFees + shareSaveRefunds + otherFees - feeCredits);
  const totalMarketing = toNum(etsyAds + etsyOffsiteAds + etsyPlusSubscription);
  const totalSellingExpenses = toNum(totalEtsyFees + totalMarketing + etsyShipping + otherPostage);

  // ==================== PRODUCT EXPENSES ====================
  const materialsCost = periodMaterialPurchases.reduce((sum, p) => sum + toNum(p.total_cost), 0);
  const materialsExpense = periodBusinessExpenses
    .filter(e => e.category_name === 'materials_supplies')
    .reduce((sum, e) => sum + toNum(e.amount), 0);
  const legacyMaterials = periodLegacyExpenses
    .filter(e => ['materials', 'packaging', 'materials_supplies'].includes(e.category))
    .reduce((sum, e) => sum + toNum(e.amount), 0);
  const totalMaterialsSupplies = toNum(materialsCost + materialsExpense + legacyMaterials);

  const toolsEquipmentFromBE = periodBusinessExpenses
    .filter(e => e.category_name === 'tools_equipment')
    .reduce((sum, e) => sum + toNum(e.amount), 0);
  const legacyTools = periodLegacyExpenses
    .filter(e => ['tools', 'equipment', 'tools_equipment'].includes(e.category))
    .reduce((sum, e) => sum + toNum(e.amount), 0);
  const toolsEquipment = toNum(toolsEquipmentFromBE + legacyTools);

  const packagingMaterialsFromBE = periodBusinessExpenses
    .filter(e => e.category_name === 'packaging_materials')
    .reduce((sum, e) => sum + toNum(e.amount), 0);
  const legacyPackaging = periodLegacyExpenses
    .filter(e => ['packaging', 'packaging_materials'].includes(e.category))
    .reduce((sum, e) => sum + toNum(e.amount), 0);
  const packagingMaterials = toNum(packagingMaterialsFromBE + legacyPackaging);

  const totalProductExpenses = toNum(totalMaterialsSupplies + toolsEquipment + packagingMaterials);

  // ==================== BUSINESS EXPENSES ====================
  const advertisingMarketing = toNum(
    periodBusinessExpenses.filter(e => e.category_name === 'advertising_marketing').reduce((sum, e) => sum + toNum(e.amount), 0) +
    periodLegacyExpenses.filter(e => ['advertising', 'software', 'advertising_marketing'].includes(e.category)).reduce((sum, e) => sum + toNum(e.amount), 0)
  );
  const officeExpenses = toNum(
    periodBusinessExpenses.filter(e => e.category_name === 'office_general_expenses').reduce((sum, e) => sum + toNum(e.amount), 0) +
    periodLegacyExpenses.filter(e => ['utilities', 'office_general_expenses', 'office_expenses'].includes(e.category)).reduce((sum, e) => sum + toNum(e.amount), 0)
  );
  const gasMileage = toNum(
    periodBusinessExpenses.filter(e => e.category_name === 'gas_mileage').reduce((sum, e) => sum + toNum(e.amount), 0)
  );
  const utilitiesCellPhone = toNum(
    periodBusinessExpenses.filter(e => e.category_name === 'utilities_cell_phone').reduce((sum, e) => sum + toNum(e.amount), 0)
  );
  const professionalServices = toNum(
    periodBusinessExpenses.filter(e => e.category_name === 'professional_services').reduce((sum, e) => sum + toNum(e.amount), 0) +
    periodLegacyExpenses.filter(e => ['professional_services'].includes(e.category)).reduce((sum, e) => sum + toNum(e.amount), 0)
  );
  const otherBusinessExpenses = toNum(
    periodBusinessExpenses.filter(e => e.category_name === 'other').reduce((sum, e) => sum + toNum(e.amount), 0) +
    periodLegacyExpenses.filter(e => ['other', 'maintenance', 'shipping'].includes(e.category)).reduce((sum, e) => sum + toNum(e.amount), 0)
  );
  const miscellaneousExpenses = toNum(
    periodBusinessExpenses.filter(e => e.category_name === 'miscellaneous_expenses').reduce((sum, e) => sum + toNum(e.amount), 0) +
    periodLegacyExpenses.filter(e => ['miscellaneous_expenses'].includes(e.category)).reduce((sum, e) => sum + toNum(e.amount), 0)
  );
  const shippingPostage = toNum(
    periodBusinessExpenses.filter(e => e.category_name === 'shipping_postage').reduce((sum, e) => sum + toNum(e.amount), 0) +
    periodLegacyExpenses.filter(e => ['shipping', 'shipping_postage'].includes(e.category)).reduce((sum, e) => sum + toNum(e.amount), 0)
  );
  const softwareSubscriptions = toNum(
    periodBusinessExpenses.filter(e => e.category_name === 'software_subscriptions').reduce((sum, e) => sum + toNum(e.amount), 0) +
    periodLegacyExpenses.filter(e => ['software', 'software_subscriptions'].includes(e.category)).reduce((sum, e) => sum + toNum(e.amount), 0)
  );
  const etsyFeesFromBE = toNum(
    periodBusinessExpenses.filter(e => e.category_name === 'other_fees').reduce((sum, e) => sum + toNum(e.amount), 0) +
    periodLegacyExpenses.filter(e => ['other_fees'].includes(e.category)).reduce((sum, e) => sum + toNum(e.amount), 0)
  );
  const insurance = toNum(periodBusinessExpenses.filter(e => e.category_name === 'insurance').reduce((sum, e) => sum + toNum(e.amount), 0));
  const rent = toNum(periodBusinessExpenses.filter(e => e.category_name === 'rent').reduce((sum, e) => sum + toNum(e.amount), 0));
  const paymentProcessingFees = toNum(periodBusinessExpenses.filter(e => e.category_name === 'payment_processing_fees').reduce((sum, e) => sum + toNum(e.amount), 0));

  const totalBusinessExpenses = toNum(
    advertisingMarketing + officeExpenses + gasMileage + utilitiesCellPhone +
    professionalServices + otherBusinessExpenses + miscellaneousExpenses +
    shippingPostage + softwareSubscriptions + etsyFeesFromBE +
    insurance + rent + paymentProcessingFees
  );

  // ==================== TOTALS ====================
  const totalExpenses = toNum(totalSellingExpenses + totalProductExpenses + totalBusinessExpenses);
  const netProfit = toNum(totalRevenue - totalExpenses);
  const profitMargin = totalRevenue > 0 ? (netProfit / totalRevenue) * 100 : 0;

  return {
    basis,
    basisLabel,
    totalRevenue,
    totalExpenses,
    netProfit,
    profitMargin,
    grossSales,
    grossSalesByChannel,
    refundsGross,
    salesTaxCollected,
    revenue: {
      netEtsySales: etsySales - etsyRefunds,
      etsyRefunds,
      squareInPersonRevenue,
      squareInPersonRefunds: squareRefunds,
      customSalesRevenue,
      customSalesTaxCollected,
    },
    sellingExpenses: {
      total: totalSellingExpenses,
      etsyListingFees,
      etsyTransactionFees,
      etsyProcessingFees,
      etsyAds,
    },
    productExpenses: {
      total: totalProductExpenses,
      materialsSupplies: totalMaterialsSupplies,
      toolsEquipment,
    },
    businessExpenses: {
      total: totalBusinessExpenses,
      advertisingMarketing,
      officeExpenses,
      gasMileage,
      utilitiesCellPhone,
      professionalServices,
    },
  };
}

// Encode a generated file for JSON delivery to the app (browser downloads
// through functions.invoke, which cannot carry a raw binary body).
const toBase64 = (bytes) => {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
};

Deno.serve(async (req) => {
  try {
    const base44 = createClientFromRequest(req);
    const { user, response } = await requireUser(base44);
    if (response) return response;

    const payload = await req.json();
    // SECURITY: Only accept the date range and format from the client.
    // All financial figures are computed server-side from the database.
    const { format: exportFormat = 'pdf', periodStart, periodEnd, periodLabel, encoding } = payload;
    const asJson = encoding === 'base64';

    if (!periodStart || !periodEnd) {
      return Response.json({ error: 'Missing required date range (periodStart, periodEnd)' }, { status: 400 });
    }

    const start = parseDate(periodStart);
    const end = parseDate(periodEnd);
    if (!start || !end) {
      return Response.json({ error: 'Invalid date format for periodStart or periodEnd' }, { status: 400 });
    }

    // SECURITY: enforce the plan's report limits server-side — client checks alone
    // are bypassable by calling this function directly.
    const { features } = await getEntitlements(base44, user);
    const earliest = reportRangeStart(features);
    if (earliest && start < earliest) {
      return Response.json({
        error: `Your plan includes the last ${features.reportMonths} months of reports. Upgrade to export older periods.`,
        code: 'report_range_limit',
      }, { status: 403 });
    }
    if ((exportFormat === 'csv' || exportFormat === 'xlsx') && !features.reportCsvExport) {
      return Response.json({
        error: 'CSV/Excel export requires the Maker Pro plan.',
        code: 'csv_export_not_entitled',
      }, { status: 403 });
    }

    // Fetch settings from the database (prevents business_name spoofing)
    const userSettings = await base44.entities.Settings.filter({
      owner_user_id: user.id
    });
    const settings = userSettings[0] || { business_name: '' };

    // Compute all financial data server-side — never trust client-supplied figures
    const financialData = await computeFinancialData(base44, user.id, start, end, settings);

    if (exportFormat === 'pdf') {
      const { jsPDF } = await import('npm:jspdf@4.2.1');
      const doc = new jsPDF();
      
      const pageWidth = doc.internal.pageSize.getWidth();
      const pageHeight = doc.internal.pageSize.getHeight();
      const margin = 15;
      let yPos = margin;

      // Helper to add section
      const addSection = (title) => {
        if (yPos > pageHeight - 30) {
          doc.addPage();
          yPos = margin;
        }
        doc.setFontSize(14);
        doc.setTextColor(20, 20, 20);
        doc.text(title, margin, yPos);
        yPos += 8;
        doc.setDrawColor(200, 200, 200);
        doc.line(margin, yPos - 2, pageWidth - margin, yPos - 2);
        yPos += 4;
      };

      const addText = (label, value, bold = false) => {
        if (yPos > pageHeight - 10) {
          doc.addPage();
          yPos = margin;
        }
        if (bold) doc.setFont(undefined, 'bold');
        doc.setFontSize(10);
        doc.setTextColor(40, 40, 40);
        doc.text(`${label}:`, margin, yPos);
        doc.setFont(undefined, 'normal');
        doc.text(String(value), pageWidth - margin - 50, yPos, { align: 'right' });
        yPos += 6;
      };

      // Header
      doc.setFontSize(16);
      doc.setTextColor(10, 10, 10);
      doc.text(`${settings.business_name || 'Business'} - Financial Report`, margin, yPos);
      yPos += 8;

      doc.setFontSize(9);
      doc.setTextColor(100, 100, 100);
      doc.text(`Period: ${periodLabel} | Generated: ${new Date().toLocaleDateString()}`, margin, yPos);
      yPos += 10;

      // KPI Section
      addSection('Key Performance Indicators');
      
      const totalRevenue = financialData.totalRevenue || 0;
      const totalExpenses = financialData.totalExpenses || 0;
      const netProfit = financialData.netProfit || 0;
      const profitMargin = financialData.profitMargin || 0;

      addText('Total Revenue', `$${totalRevenue.toFixed(2)}`, true);
      addText('Total Expenses', `$${totalExpenses.toFixed(2)}`);
      addText('Net Profit', `$${netProfit.toFixed(2)}`, true);
      addText('Profit Margin', `${profitMargin.toFixed(1)}%`);

      // Revenue Breakdown
      addSection('Revenue Breakdown');
      addText('Etsy Sales (Net)', `$${(financialData.revenue?.netEtsySales || 0).toFixed(2)}`);
      if (financialData.revenue?.etsyRefunds > 0) {
        addText('Etsy Refunds', `−$${financialData.revenue.etsyRefunds.toFixed(2)}`);
      }
      addText('Square In-Person', `$${(financialData.revenue?.squareInPersonRevenue || 0).toFixed(2)}`);
      addText('Custom and Direct Sales', `$${(financialData.revenue?.customSalesRevenue || 0).toFixed(2)}`);
      addText('Gross Sales (buyer payments, tax included)', `$${(financialData.grossSales || 0).toFixed(2)}`);
      addText('Accounting Basis', financialData.basisLabel || 'Cash basis');
      if (financialData.revenue?.customSalesTaxCollected > 0) {
        addText('Sales Tax Collected', `$${financialData.revenue.customSalesTaxCollected.toFixed(2)}`);
      }

      // Expense Breakdown
      addSection('Expense Breakdown');
      
      // Selling Expenses
      if (financialData.sellingExpenses?.total > 0) {
        doc.setFont(undefined, 'bold');
        addText('Selling Expenses', `$${financialData.sellingExpenses.total.toFixed(2)}`);
        doc.setFont(undefined, 'normal');
        doc.setFontSize(9);
        if (financialData.sellingExpenses.etsyListingFees > 0) {
          addText('  • Listing Fees', `$${financialData.sellingExpenses.etsyListingFees.toFixed(2)}`);
        }
        if (financialData.sellingExpenses.etsyTransactionFees > 0) {
          addText('  • Transaction Fees', `$${financialData.sellingExpenses.etsyTransactionFees.toFixed(2)}`);
        }
        if (financialData.sellingExpenses.etsyProcessingFees > 0) {
          addText('  • Processing Fees', `$${financialData.sellingExpenses.etsyProcessingFees.toFixed(2)}`);
        }
        if (financialData.sellingExpenses.etsyAds > 0) {
          addText('  • Etsy Ads', `$${financialData.sellingExpenses.etsyAds.toFixed(2)}`);
        }
      }

      // Product Expenses
      if (financialData.productExpenses?.total > 0) {
        doc.setFont(undefined, 'bold');
        addText('Product Expenses', `$${financialData.productExpenses.total.toFixed(2)}`);
        doc.setFont(undefined, 'normal');
        doc.setFontSize(9);
        if (financialData.productExpenses.materialsSupplies > 0) {
          addText('  • Materials & Supplies', `$${financialData.productExpenses.materialsSupplies.toFixed(2)}`);
        }
        if (financialData.productExpenses.toolsEquipment > 0) {
          addText('  • Tools & Equipment', `$${financialData.productExpenses.toolsEquipment.toFixed(2)}`);
        }
      }

      // Business Expenses
      if (financialData.businessExpenses?.total > 0) {
        doc.setFont(undefined, 'bold');
        addText('Business Expenses', `$${financialData.businessExpenses.total.toFixed(2)}`);
        doc.setFont(undefined, 'normal');
        doc.setFontSize(9);
        if (financialData.businessExpenses.advertisingMarketing > 0) {
          addText('  • Advertising & Marketing', `$${financialData.businessExpenses.advertisingMarketing.toFixed(2)}`);
        }
        if (financialData.businessExpenses.officeExpenses > 0) {
          addText('  • Office Expenses', `$${financialData.businessExpenses.officeExpenses.toFixed(2)}`);
        }
        if (financialData.businessExpenses.gasMileage > 0) {
          addText('  • Gas / Mileage', `$${financialData.businessExpenses.gasMileage.toFixed(2)}`);
        }
        if (financialData.businessExpenses.utilitiesCellPhone > 0) {
          addText('  • Utilities / Cell Phone', `$${financialData.businessExpenses.utilitiesCellPhone.toFixed(2)}`);
        }
        if (financialData.businessExpenses.professionalServices > 0) {
          addText('  • Professional Services', `$${financialData.businessExpenses.professionalServices.toFixed(2)}`);
        }
      }

      // Summary
      if (yPos > pageHeight - 40) {
        doc.addPage();
        yPos = margin;
      }
      addSection('Summary');
      doc.setFont(undefined, 'bold');
      addText('Total Revenue', `$${totalRevenue.toFixed(2)}`, true);
      doc.setFont(undefined, 'normal');
      addText('Total Expenses', `$${totalExpenses.toFixed(2)}`);
      doc.setFont(undefined, 'bold');
      addText('Net Profit', `$${netProfit.toFixed(2)}`, true);
      addText('Profit Margin', `${profitMargin.toFixed(1)}%`);

      const pdfBytes = doc.output('arraybuffer');
      const pdfName = `report_${periodLabel.replace(/\s+/g, '_')}.pdf`;
      if (asJson) {
        return Response.json({
          filename: pdfName,
          mime: 'application/pdf',
          base64: toBase64(new Uint8Array(pdfBytes)),
        });
      }
      return new Response(pdfBytes, {
        status: 200,
        headers: {
          'Content-Type': 'application/pdf',
          'Content-Disposition': `attachment; filename="${pdfName}"`
        }
      });
    } else if (exportFormat === 'xlsx') {
      const { utils, write } = await import('npm:@e965/xlsx@0.20.3');

      const sheets = {};

      // Summary sheet
      const summaryData = [
        ['Financial Report', '', '', ''],
        ['Business', settings.business_name || 'N/A'],
        ['Period', periodLabel],
        ['Generated', new Date().toLocaleDateString()],
        ['', '', '', ''],
        ['ACCOUNTING BASIS', financialData.basisLabel || 'Cash basis', '', ''],
        ['Basis rule', financialData.basis === 'accrual'
          ? 'Revenue on the date of sale, fees and refunds matched to the sale, expenses on the date recorded.'
          : 'Revenue when the payment posts, fees when charged, refunds when they post, expenses when paid.', '', ''],
        ['', '', '', ''],
        ['KEY METRICS', '', '', ''],
        ['Gross sales (buyer payments, tax included)', financialData.grossSales || 0],
        ['Refunds', -(financialData.refundsGross || 0)],
        ['Sales tax collected (not income)', financialData.salesTaxCollected || 0],
        ['Total Revenue', financialData.totalRevenue || 0],
        ['Total Expenses', financialData.totalExpenses || 0],
        ['Net Profit', financialData.netProfit || 0],
        ['Profit Margin %', financialData.profitMargin || 0],
      ];
      sheets.Summary = utils.aoa_to_sheet(summaryData);

      // Revenue sheet
      const revenueData = [
        ['Revenue Breakdown'],
        ['Category', 'Amount'],
        ['Gross sales — Etsy', financialData.grossSalesByChannel?.etsy || 0],
        ['Gross sales — Square in-person', financialData.grossSalesByChannel?.squareInPerson || 0],
        ['Gross sales — Custom and direct', financialData.grossSalesByChannel?.custom || 0],
        ['GROSS SALES', financialData.grossSales || 0],
        ['Less sales tax collected (not income)', -(financialData.salesTaxCollected || 0)],
        ['Less refunds', -(financialData.refundsGross || 0)],
        ['Etsy Sales (Net)', financialData.revenue?.netEtsySales || 0],
        ['Square In-Person (Net)', financialData.revenue?.squareInPersonRevenue || 0],
        ['Custom Sales', financialData.revenue?.customSalesRevenue || 0],
        ['TOTAL REVENUE', financialData.totalRevenue || 0],
      ];
      sheets.Revenue = utils.aoa_to_sheet(revenueData);

      // Expenses sheet
      const expenseData = [
        ['Expense Breakdown'],
        ['Category', 'Amount'],
      ];

      if (financialData.sellingExpenses?.total > 0) {
        expenseData.push(['SELLING EXPENSES', financialData.sellingExpenses.total]);
        if (financialData.sellingExpenses.etsyListingFees > 0) {
          expenseData.push(['  Listing Fees', financialData.sellingExpenses.etsyListingFees]);
        }
        if (financialData.sellingExpenses.etsyTransactionFees > 0) {
          expenseData.push(['  Transaction Fees', financialData.sellingExpenses.etsyTransactionFees]);
        }
        if (financialData.sellingExpenses.etsyProcessingFees > 0) {
          expenseData.push(['  Processing Fees', financialData.sellingExpenses.etsyProcessingFees]);
        }
        if (financialData.sellingExpenses.etsyAds > 0) {
          expenseData.push(['  Etsy Ads', financialData.sellingExpenses.etsyAds]);
        }
      }

      if (financialData.productExpenses?.total > 0) {
        expenseData.push(['PRODUCT EXPENSES', financialData.productExpenses.total]);
        if (financialData.productExpenses.materialsSupplies > 0) {
          expenseData.push(['  Materials & Supplies', financialData.productExpenses.materialsSupplies]);
        }
        if (financialData.productExpenses.toolsEquipment > 0) {
          expenseData.push(['  Tools & Equipment', financialData.productExpenses.toolsEquipment]);
        }
      }

      if (financialData.businessExpenses?.total > 0) {
        expenseData.push(['BUSINESS EXPENSES', financialData.businessExpenses.total]);
        if (financialData.businessExpenses.advertisingMarketing > 0) {
          expenseData.push(['  Advertising & Marketing', financialData.businessExpenses.advertisingMarketing]);
        }
        if (financialData.businessExpenses.officeExpenses > 0) {
          expenseData.push(['  Office Expenses', financialData.businessExpenses.officeExpenses]);
        }
        if (financialData.businessExpenses.gasMileage > 0) {
          expenseData.push(['  Gas / Mileage', financialData.businessExpenses.gasMileage]);
        }
        if (financialData.businessExpenses.utilitiesCellPhone > 0) {
          expenseData.push(['  Utilities / Cell Phone', financialData.businessExpenses.utilitiesCellPhone]);
        }
        if (financialData.businessExpenses.professionalServices > 0) {
          expenseData.push(['  Professional Services', financialData.businessExpenses.professionalServices]);
        }
      }

      expenseData.push(['TOTAL EXPENSES', financialData.totalExpenses || 0]);
      sheets.Expenses = utils.aoa_to_sheet(expenseData);

      const workbook = { Sheets: sheets, SheetNames: ['Summary', 'Revenue', 'Expenses'] };
      const buffer = write(workbook, { bookType: 'xlsx', type: 'array' });
      const xlsxName = `report_${periodLabel.replace(/\s+/g, '_')}.xlsx`;
      const xlsxMime = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

      if (asJson) {
        return Response.json({
          filename: xlsxName,
          mime: xlsxMime,
          base64: toBase64(new Uint8Array(buffer)),
        });
      }

      return new Response(buffer, {
        status: 200,
        headers: {
          'Content-Type': xlsxMime,
          'Content-Disposition': `attachment; filename="${xlsxName}"`
        }
      });
    }

    return Response.json({ error: 'Invalid format' }, { status: 400 });
  } catch (error) {
    console.error('Export error:', error);
    return Response.json({ error: error.message }, { status: 500 });
  }
});