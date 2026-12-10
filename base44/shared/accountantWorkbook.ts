// ==================== ACCOUNTANT WORKBOOK ====================
// Builds one normalised row per source transaction, then derives every sheet from
// those rows. Nothing is summed twice and every figure on the summary sheets can be
// traced to a row that names the entity and record id it came from.

export type LedgerRow = {
  date: string;
  year: string;
  month: string;
  bucket: 'income' | 'refund' | 'fee' | 'expense';
  group: string;
  category: string;
  description: string;
  gross: number;
  tax: number;
  buyerFee: number;
  amount: number;
  basis: 'actual' | 'estimated';
  sourceEntity: string;
  sourceId: string;
  reference: string;
};

export const toNum = (v: any): number => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

export const parseDate = (value: any): Date | null => {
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

const pad = (n: number) => String(n).padStart(2, '0');
const dayStr = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const monthOf = (value: any): string => String(value || '').slice(0, 7);

// A Square POS sale is an Etsy receipt whose money never passed through Etsy Payments.
export const isSquareInPerson = (order: any): boolean => {
  if (!order) return false;
  const ot = String(order.order_type || '').toLowerCase();
  const pt = String(order.payment_type || '').toLowerCase();
  const pm = String(order.payment_method || '').toLowerCase();
  return (
    ot.includes('inperson') || ot.includes('square') ||
    pt.includes('square') || pt.includes('inperson') ||
    pm === 'other'
  );
};

// Cancelled orders with no refund were never paid, so they are not revenue.
export const isExcludedEtsyOrder = (order: any): boolean => {
  if (toNum(order?.refund_amount) > 0) return false;
  const status = String(order?.status || '').toLowerCase();
  return status === 'cancelled' || status === 'canceled';
};

// order_value is post-discount for API records and pre-discount for CSV imports, so
// the shop discount is applied exactly once. Whatever is left beyond items, shipping,
// tax, handling and discount is a buyer-paid fee (e.g. a state delivery fee), which is
// a pass-through and not revenue.
export const orderBuyerFee = (o: any): number =>
  Math.max(
    0,
    toNum(o.order_total) -
      (toNum(o.order_value) +
        toNum(o.shipping_charged) +
        toNum(o.sales_tax) -
        (o.source === 'etsy_api' ? 0 : toNum(o.discount_amount))) -
      toNum(o.handling_fee)
  );

const advanceByFreq = (date: Date, freq: string): Date => {
  const d = new Date(date);
  switch (freq) {
    case 'Weekly': d.setDate(d.getDate() + 7); break;
    case 'Monthly': d.setMonth(d.getMonth() + 1); break;
    case 'Quarterly': d.setMonth(d.getMonth() + 3); break;
    case 'Annually': d.setFullYear(d.getFullYear() + 1); break;
  }
  return d;
};

const recurringOccurrences = (expense: any, start: Date, end: Date): string[] => {
  const out: string[] = [];
  const first = parseDate(expense.date);
  if (!first || first > end) return out;
  let cur = new Date(first);
  let guard = 0;
  while (cur <= end && guard < 1200) {
    if (cur >= start) out.push(dayStr(cur));
    cur = advanceByFreq(cur, expense.recurring_frequency);
    guard++;
  }
  return out;
};

// Fee labels and which P&L cost line each belongs to.
const FEE_LABEL: Record<string, string> = {
  listing: 'Etsy listing fees',
  transaction: 'Etsy transaction fees',
  processing: 'Etsy payment processing fees',
  other_fee: 'Other Etsy fees',
  share_save_credit: 'Share & Save credits',
  etsy_ads: 'Etsy Ads',
  offsite_ads: 'Offsite Ads',
  etsy_plus_subscription: 'Etsy Plus subscription',
  shipping_label: 'Etsy shipping labels',
  other_postage: 'Other postage',
};

const FEE_GROUP: Record<string, string> = {
  listing: 'fees',
  transaction: 'fees',
  processing: 'fees',
  other_fee: 'fees',
  share_save_credit: 'fees',
  etsy_ads: 'marketing',
  offsite_ads: 'marketing',
  etsy_plus_subscription: 'marketing',
  shipping_label: 'shipping',
  other_postage: 'shipping',
};

const ORDER_FEE_FIELDS: Array<[string, string]> = [
  ['listing_fees', 'listing'],
  ['transaction_fees', 'transaction'],
  ['processing_fees', 'processing'],
  ['other_fees', 'other_fee'],
  ['etsy_ads', 'etsy_ads'],
  ['offsite_ads_fees', 'offsite_ads'],
  ['etsy_shipping', 'shipping_label'],
  ['other_postage_costs', 'other_postage'],
];

const base = (date: string) => ({
  date,
  year: String(date).slice(0, 4),
  month: String(date).slice(0, 7),
});

/**
 * Turn every stored record into a normalised row.
 */
export function buildRows(data: any): LedgerRow[] {
  const rows: LedgerRow[] = [];
  const {
    etsyOrders = [], customSales = [], businessExpenses = [], materialPurchases = [],
    orderFees = [], statementLines = [], statementImports = [], legacyExpenses = [],
  } = data || {};

  const activeImports = new Set(
    statementImports.filter((i: any) => i.status !== 'replaced').map((i: any) => i.id)
  );
  const allLines = statementLines.filter((l: any) => !l.import_id || activeImports.has(l.import_id));

  // Etsy's payment-account ledger and a statement CSV write the same lines for the same
  // month. A month that has a statement row stays statement-owned, so its ledger rows are
  // dropped here and a month present in both is never counted twice.
  const statementMonths = new Set<string>();
  for (const l of allLines) {
    if (l.source !== 'etsy_api_ledger' && l.transaction_date) {
      statementMonths.add(monthOf(l.transaction_date));
    }
  }
  const lines = allLines.filter(
    (l: any) => l.source !== 'etsy_api_ledger' || !statementMonths.has(monthOf(l.transaction_date))
  );

  // ---------- INCOME: Etsy receipts ----------
  const orderById = new Map<string, any>();
  for (const o of etsyOrders) {
    if (o?.order_id) orderById.set(String(o.order_id), o);
    if (o?.receipt_id) orderById.set(String(o.receipt_id), o);
  }

  const seenStatementSales = new Set<string>();
  for (const o of etsyOrders) {
    if (isExcludedEtsyOrder(o)) continue;
    const date = String(o.sale_date || '').slice(0, 10);
    if (!date) continue;
    const gross = toNum(o.order_total);
    const tax = toNum(o.sales_tax);
    const fee = orderBuyerFee(o);
    rows.push({
      ...base(date),
      bucket: 'income',
      group: isSquareInPerson(o) ? 'square' : 'etsy',
      category: isSquareInPerson(o) ? 'Square / in-person sales' : 'Etsy sales',
      description: [o.product_name, o.buyer_full_name].filter(Boolean).join(' - ').slice(0, 120) ||
        `Order ${o.order_id || ''}`,
      gross,
      tax,
      buyerFee: fee,
      amount: gross - tax - fee,
      basis: 'actual',
      sourceEntity: 'EtsyOrder',
      sourceId: o.id,
      reference: String(o.order_id || o.receipt_id || ''),
    });
    if (o.order_id) seenStatementSales.add(String(o.order_id));
  }

  // ---------- INCOME: statement sale rows with no receipt on record ----------
  const taxByOrder = new Map<string, number>();
  for (const l of lines) {
    if (l.category === 'tax' && l.order_id) {
      const k = String(l.order_id);
      taxByOrder.set(k, toNum(taxByOrder.get(k)) + Math.abs(toNum(l.amount)));
    }
  }
  for (const l of lines) {
    if (l.category !== 'sale') continue;
    if (l.source_etsy_order_id) continue;
    if (l.order_id && seenStatementSales.has(String(l.order_id))) continue;
    const date = String(l.transaction_date || '').slice(0, 10);
    if (!date) continue;
    const gross = toNum(l.amount);
    const tax = taxByOrder.get(String(l.order_id || '')) || 0;
    rows.push({
      ...base(date),
      bucket: 'income',
      group: 'etsy',
      category: 'Etsy sales',
      description: String(l.description || 'Etsy sale (statement row)').slice(0, 120),
      gross,
      tax,
      buyerFee: 0,
      amount: gross - tax,
      basis: 'actual',
      sourceEntity: 'EtsyStatementLine',
      sourceId: l.id,
      reference: String(l.order_id || l.line_uid || ''),
    });
  }

  // ---------- INCOME: direct and custom sales ----------
  for (const s of customSales) {
    const date = String(s.date || '').slice(0, 10);
    if (!date) continue;
    const gross = toNum(s.gross_sale);
    const tax = toNum(s.sales_tax_collected);
    const net = toNum(s.pre_tax_amount) || gross - tax;
    rows.push({
      ...base(date),
      bucket: 'income',
      group: 'direct',
      category: 'Direct and custom sales',
      description: [s.description, s.vendor].filter(Boolean).join(' - ').slice(0, 120) ||
        String(s.payment_source || 'Direct sale'),
      gross,
      tax,
      buyerFee: Math.max(0, gross - tax - net),
      amount: net,
      basis: 'actual',
      sourceEntity: 'CustomSale',
      sourceId: s.id,
      reference: String(s.square_payment_id || s.payment_source || ''),
    });
  }

  // ---------- REFUNDS ----------
  for (const o of etsyOrders) {
    const refund = toNum(o.refund_amount);
    if (refund <= 0) continue;
    const date = String(o.sale_date || '').slice(0, 10);
    if (!date) continue;
    rows.push({
      ...base(date),
      bucket: 'refund',
      group: isSquareInPerson(o) ? 'square' : 'etsy',
      category: 'Refunds',
      description: `Refund on order ${o.order_id || ''}`.trim(),
      gross: 0,
      tax: 0,
      buyerFee: 0,
      amount: refund,
      basis: 'actual',
      sourceEntity: 'EtsyOrder',
      sourceId: o.id,
      reference: String(o.order_id || ''),
    });
  }

  // ---------- FEES ----------
  // A month that has statement or ledger lines is owned by those lines. Only a month
  // with no line at all falls back to the per-order fee record, and that row is
  // labelled an estimate so it is never mistaken for an actual charge.
  const coveredMonths = new Set<string>();
  for (const l of lines) {
    if (l.section === 'fees' || l.section === 'ads' || l.section === 'shipping') {
      const m = monthOf(l.transaction_date);
      if (m) coveredMonths.add(m);
    }
  }

  for (const l of lines) {
    const section = String(l.section || '');
    if (section !== 'fees' && section !== 'ads' && section !== 'shipping') continue;
    const date = String(l.transaction_date || '').slice(0, 10);
    if (!date) continue;
    const feeType = String(l.fee_type || '') ||
      (section === 'ads' ? 'etsy_ads' : section === 'shipping' ? 'other_postage' : 'other_fee');
    // The cost line follows the section Etsy filed the row under, which is the same rule
    // the dashboard uses, so the two can never disagree on a fee total.
    const group = section === 'ads' ? 'marketing' : section === 'shipping' ? 'shipping' : 'fees';
    rows.push({
      ...base(date),
      bucket: 'fee',
      group,
      category: FEE_LABEL[feeType] || 'Other Etsy fees',
      description: String(l.description || l.type || '').slice(0, 120),
      gross: 0,
      tax: 0,
      buyerFee: 0,
      amount: -toNum(l.amount),
      basis: 'actual',
      sourceEntity: 'EtsyStatementLine',
      sourceId: l.id,
      reference: String(l.order_id || l.line_uid || ''),
    });
  }

  for (const f of orderFees) {
    const order = orderById.get(String(f.order_id || ''));
    const date = String(order?.sale_date || '').slice(0, 10);
    if (!date) continue;
    const month = date.slice(0, 7);
    if (coveredMonths.has(month)) continue;
    for (const [field, feeType] of ORDER_FEE_FIELDS) {
      const value = toNum(f[field]);
      if (!value) continue;
      rows.push({
        ...base(date),
        bucket: 'fee',
        group: FEE_GROUP[feeType] || 'fees',
        category: FEE_LABEL[feeType] || 'Other Etsy fees',
        description: `Estimated from order ${f.order_id || ''}`.trim(),
        gross: 0,
        tax: 0,
        buyerFee: 0,
        amount: value,
        basis: 'estimated',
        sourceEntity: 'OrderFee',
        sourceId: f.id,
        reference: String(f.order_id || ''),
      });
    }
    const shareSave = toNum(f.share_save_credit);
    if (shareSave) {
      rows.push({
        ...base(date),
        bucket: 'fee',
        group: 'fees',
        category: FEE_LABEL.share_save_credit,
        description: `Share and Save credit on order ${f.order_id || ''}`.trim(),
        gross: 0,
        tax: 0,
        buyerFee: 0,
        amount: -shareSave,
        basis: 'estimated',
        sourceEntity: 'OrderFee',
        sourceId: f.id,
        reference: String(f.order_id || ''),
      });
    }
  }

  // ---------- EXPENSES ----------
  for (const e of businessExpenses) {
    const dates = e.is_recurring && e.recurring_frequency
      ? recurringOccurrences(e, new Date(1900, 0, 1), new Date(2999, 11, 31))
      : [String(e.date || '').slice(0, 10)];
    for (const date of dates) {
      if (!date) continue;
      rows.push({
        ...base(date),
        bucket: 'expense',
        group: e.category_group === 'product_expenses' ? 'product' : 'business',
        category: String(e.category_name || 'Other'),
        description: [e.vendor, e.description].filter(Boolean).join(' - ').slice(0, 120) ||
          String(e.category_name || 'Expense'),
        gross: 0,
        tax: 0,
        buyerFee: 0,
        amount: toNum(e.amount),
        basis: 'actual',
        sourceEntity: 'BusinessExpense',
        sourceId: e.id,
        reference: String(e.payment_source || ''),
      });
    }
  }

  for (const p of materialPurchases) {
    const date = String(p.purchase_date || '').slice(0, 10);
    if (!date) continue;
    rows.push({
      ...base(date),
      bucket: 'expense',
      group: 'product',
      category: 'Materials and supplies',
      description: [p.material_name, p.vendor].filter(Boolean).join(' - ').slice(0, 120),
      gross: 0,
      tax: 0,
      buyerFee: 0,
      amount: toNum(p.total_cost),
      basis: 'actual',
      sourceEntity: 'MaterialPurchase',
      sourceId: p.id,
      reference: String(p.vendor || ''),
    });
  }

  for (const e of legacyExpenses) {
    if (e.type === 'return') continue;
    const date = String(e.date || '').slice(0, 10);
    if (!date) continue;
    rows.push({
      ...base(date),
      bucket: 'expense',
      group: 'business',
      category: String(e.category || 'Other'),
      description: [e.vendor, e.description].filter(Boolean).join(' - ').slice(0, 120) ||
        String(e.category || 'Expense'),
      gross: 0,
      tax: 0,
      buyerFee: 0,
      amount: toNum(e.amount),
      basis: 'actual',
      sourceEntity: 'Expense',
      sourceId: e.id,
      reference: '',
    });
  }

  rows.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  return rows;
}

const r2 = (n: number) => Math.round(n * 100) / 100;

type Totals = {
  gross: number;
  tax: number;
  buyerFee: number;
  refunds: number;
  netRevenue: number;
  fees: number;
  marketing: number;
  shipping: number;
  product: number;
  business: number;
  totalExpenses: number;
  netProfit: number;
  margin: number;
  categories: Map<string, number>;
};

const emptyTotals = (): Totals => ({
  gross: 0, tax: 0, buyerFee: 0, refunds: 0, netRevenue: 0,
  fees: 0, marketing: 0, shipping: 0, product: 0, business: 0,
  totalExpenses: 0, netProfit: 0, margin: 0, categories: new Map(),
});

function tally(rows: LedgerRow[]): Totals {
  const t = emptyTotals();
  for (const row of rows) {
    if (row.bucket === 'income') {
      t.gross += row.gross;
      t.tax += row.tax;
      t.buyerFee += row.buyerFee;
      t.netRevenue += row.amount;
    } else if (row.bucket === 'refund') {
      t.refunds += row.amount;
      t.netRevenue -= row.amount;
    } else if (row.bucket === 'fee') {
      if (row.group === 'marketing') t.marketing += row.amount;
      else if (row.group === 'shipping') t.shipping += row.amount;
      else t.fees += row.amount;
      t.categories.set(row.category, (t.categories.get(row.category) || 0) + row.amount);
    } else if (row.bucket === 'expense') {
      if (row.group === 'product') t.product += row.amount;
      else t.business += row.amount;
      t.categories.set(row.category, (t.categories.get(row.category) || 0) + row.amount);
    }
  }
  t.totalExpenses = t.fees + t.marketing + t.shipping + t.product + t.business;
  t.netProfit = t.netRevenue - t.totalExpenses;
  t.margin = t.netRevenue > 0 ? (t.netProfit / t.netRevenue) * 100 : 0;
  return t;
}

const CATEGORY_ORDER = [
  'Etsy listing fees', 'Etsy transaction fees', 'Etsy payment processing fees',
  'Other Etsy fees', 'Share & Save credits', 'Etsy Ads', 'Offsite Ads',
  'Etsy Plus subscription', 'Etsy shipping labels', 'Other postage',
  'Materials and supplies', 'Packaging materials', 'Tools and equipment',
];

const yearList = (rows: LedgerRow[]) =>
  [...new Set(rows.map((r) => r.year).filter(Boolean))].sort();

const monthList = (rows: LedgerRow[]) =>
  [...new Set(rows.map((r) => r.month).filter(Boolean))].sort();

/**
 * Build every sheet as an array-of-arrays. The caller turns these into a workbook.
 */
export function buildSheets(rows: LedgerRow[], ctx: any) {
  const {
    businessName = 'Business', basisLabel = 'Cash basis', basisRule = '',
    rangeLabel = '', years = [], tax1099k = [], squareConnections = [],
    salesTaxRemittances = [], generatedOn = '',
  } = ctx || {};

  const scoped = rows.filter((r) => years.includes(r.year));
  const all = tally(scoped);
  const byYear = new Map<string, Totals>();
  const byMonth = new Map<string, Totals>();
  for (const y of years) byYear.set(y, emptyTotals());
  for (const m of monthList(scoped)) byMonth.set(m, emptyTotals());
  for (const y of years) {
    byYear.set(y, tally(scoped.filter((r) => r.year === y)));
  }
  for (const m of byMonth.keys()) {
    byMonth.set(m, tally(scoped.filter((r) => r.month === m)));
  }

  const estimated = scoped.filter((r) => r.basis === 'estimated');
  const estimatedTotal = r2(estimated.reduce((s, r) => s + Math.abs(r.amount), 0));
  const estimatedMonths = [...new Set(estimated.map((r) => r.month))].sort();

  const sheets: Record<string, any[][]> = {};

  // ==================== SUMMARY ====================
  const summary: any[][] = [
    ['ACCOUNTANT WORKBOOK'],
    ['Business', businessName],
    ['Period', rangeLabel],
    ['Prepared', generatedOn],
    ['Currency', 'USD'],
    [''],
    ['ACCOUNTING BASIS', basisLabel],
    ['What the basis means', basisRule],
    ['Sales tax', 'Sales tax collected is never income. It is collected on behalf of a tax authority and stays a liability until it is remitted.'],
    ['Gross and refunds', 'Gross sales and refunds are reported as separate lines, never netted, so the gross proceeds on a 1099-K has something to tie to.'],
    [''],
    ['HOW TO READ THIS WORKBOOK'],
    ['P&L by Year', 'One column per year. Every line adds down to net profit.'],
    ['P&L by Month', 'The same figures split by month, so a month can be checked on its own.'],
    ['Transactions', 'Every source record behind every figure above, with the entity and record id it came from.'],
    ['Income', 'One row per sale, showing gross, the tax inside it, and the net that reaches revenue.'],
    ['Fees', 'One row per fee Etsy charged, marked actual or estimated.'],
    ['Expenses by Category', 'Spending grouped by category, by year.'],
    ['Sales Tax', 'Tax collected by month and channel, against remittances recorded.'],
    ['Reconciliation', 'Ties these figures to Etsy, to Square and to the 1099-K, and names every difference that has a known cause.'],
    [''],
    ['TOTALS FOR THE PERIOD'],
    ['Gross sales', r2(all.gross)],
    ['Less sales tax collected', r2(-all.tax)],
    ['Less buyer-paid pass-through fees', r2(-all.buyerFee)],
    ['Less refunds', r2(-all.refunds)],
    ['Net revenue', r2(all.netRevenue)],
    ['Total expenses', r2(all.totalExpenses)],
    ['Net profit', r2(all.netProfit)],
    ['Profit margin %', r2(all.margin)],
    [''],
    ['DATA QUALITY'],
    ['Records behind this workbook', scoped.length],
    ['Estimated figures', estimated.length === 0
      ? 'None. Every fee in this workbook is an actual amount charged by Etsy.'
      : `${estimated.length} fee rows totalling ${estimatedTotal.toFixed(2)} are estimated from rate rather than read from an actual charge. They are marked Estimated on the Fees sheet. Months affected: ${estimatedMonths.join(', ')}.`],
    ['Years with no records', years.filter((y) => (byYear.get(y)?.gross || 0) === 0 && (byYear.get(y)?.totalExpenses || 0) === 0).join(', ') || 'None'],
    ['Completeness', (ctx?.truncatedCount || 0) === 0
      ? 'Every stored record in this period is included.'
      : `${ctx.truncatedCount} record type(s) reached the read ceiling, so this workbook may be missing the oldest records of that type. Split the year range and export again.`],
    [''],
    ['This workbook is a record of what is stored in the app. It is not tax advice.'],
  ];
  sheets.Summary = summary;

  // ==================== P&L BY YEAR ====================
  const lineItems: Array<[string, (t: Totals) => number]> = [
    ['Gross sales', (t) => t.gross],
    ['Less sales tax collected', (t) => -t.tax],
    ['Less buyer-paid pass-through fees', (t) => -t.buyerFee],
    ['Less refunds', (t) => -t.refunds],
    ['NET REVENUE', (t) => t.netRevenue],
    ['', () => 0],
    ['Etsy fees', (t) => t.fees],
    ['Advertising and marketing', (t) => t.marketing],
    ['Shipping and postage', (t) => t.shipping],
    ['Materials and product costs', (t) => t.product],
    ['Business expenses', (t) => t.business],
    ['TOTAL EXPENSES', (t) => t.totalExpenses],
    ['', () => 0],
    ['NET PROFIT', (t) => t.netProfit],
  ];
  const pnlYear: any[][] = [
    ['PROFIT AND LOSS BY YEAR'],
    ['Basis', basisLabel],
    [''],
    ['Line item', ...years, 'Total'],
  ];
  for (const [label, get] of lineItems) {
    if (!label) { pnlYear.push(['']); continue; }
    const values = years.map((y) => r2(get(byYear.get(y)!)));
    pnlYear.push([label, ...values, r2(values.reduce((s, v) => s + v, 0))]);
  }
  pnlYear.push(['Profit margin %', ...years.map((y) => r2(byYear.get(y)!.margin)), r2(all.margin)]);
  pnlYear.push(['']);
  pnlYear.push(['EXPENSE DETAIL BY CATEGORY']);
  pnlYear.push(['Category', ...years, 'Total']);
  const catsInData = new Set<string>();
  for (const t of byYear.values()) for (const k of t.categories.keys()) catsInData.add(k);
  const catList = [
    ...CATEGORY_ORDER.filter((c) => catsInData.has(c)),
    ...[...catsInData].filter((c) => !CATEGORY_ORDER.includes(c)).sort(),
  ];
  for (const cat of catList) {
    const values = years.map((y) => r2(byYear.get(y)!.categories.get(cat) || 0));
    pnlYear.push([cat, ...values, r2(values.reduce((s, v) => s + v, 0))]);
  }
  sheets['P&L by Year'] = pnlYear;

  // ==================== P&L BY MONTH ====================
  const pnlMonth: any[][] = [
    ['PROFIT AND LOSS BY MONTH'],
    ['Basis', basisLabel],
    [''],
    ['Month', 'Gross sales', 'Sales tax', 'Buyer-paid fees', 'Refunds', 'Net revenue',
      'Etsy fees', 'Advertising', 'Shipping', 'Materials', 'Other expenses',
      'Total expenses', 'Net profit', 'Margin %'],
  ];
  for (const m of [...byMonth.keys()].sort()) {
    const t = byMonth.get(m)!;
    pnlMonth.push([
      m, r2(t.gross), r2(t.tax), r2(t.buyerFee), r2(t.refunds), r2(t.netRevenue),
      r2(t.fees), r2(t.marketing), r2(t.shipping), r2(t.product), r2(t.business),
      r2(t.totalExpenses), r2(t.netProfit), r2(t.margin),
    ]);
  }
  pnlMonth.push([
    'TOTAL', r2(all.gross), r2(all.tax), r2(all.buyerFee), r2(all.refunds), r2(all.netRevenue),
    r2(all.fees), r2(all.marketing), r2(all.shipping), r2(all.product), r2(all.business),
    r2(all.totalExpenses), r2(all.netProfit), r2(all.margin),
  ]);
  sheets['P&L by Month'] = pnlMonth;

  // ==================== TRANSACTIONS ====================
  const transactions: any[][] = [
    ['TRANSACTION LOG'],
    ['Every figure in this workbook is built from these rows. Source record is the entity and id it came from.'],
    [''],
    ['Date', 'Year', 'Month', 'Type', 'Group', 'Category', 'Description',
      'Gross', 'Sales tax', 'Buyer-paid fees', 'Net / cost', 'Basis', 'Source record', 'Source id', 'Reference'],
  ];
  for (const r of scoped) {
    transactions.push([
      r.date, r.year, r.month, r.bucket, r.group, r.category, r.description,
      r.bucket === 'income' ? r2(r.gross) : '',
      r.bucket === 'income' ? r2(r.tax) : '',
      r.bucket === 'income' ? r2(r.buyerFee) : '',
      r2(r.amount),
      r.basis, r.sourceEntity, r.sourceId, r.reference,
    ]);
  }
  sheets.Transactions = transactions;

  // ==================== INCOME ====================
  const income: any[][] = [
    ['INCOME'],
    ['Gross is what the buyer paid, tax included. Tax is not income. Net is what reaches revenue.'],
    [''],
    ['Date', 'Channel', 'Description', 'Gross', 'Less sales tax', 'Less buyer-paid fees', 'Net revenue', 'Source record', 'Reference'],
  ];
  for (const r of scoped.filter((x) => x.bucket === 'income')) {
    income.push([
      r.date,
      r.group === 'square' ? 'Square / in-person' : r.group === 'direct' ? 'Direct / custom' : 'Etsy',
      r.description, r2(r.gross), r2(r.tax), r2(r.buyerFee), r2(r.amount), r.sourceEntity, r.reference,
    ]);
  }
  income.push(['']);
  income.push(['Income total', '', '', r2(all.gross), r2(all.tax), r2(all.buyerFee), r2(all.netRevenue)]);
  income.push(['']);
  income.push(['REFUNDS']);
  income.push(['Date', 'Channel', 'Description', 'Refund', 'Source record', 'Reference']);
  for (const r of scoped.filter((x) => x.bucket === 'refund')) {
    income.push([
      r.date,
      r.group === 'square' ? 'Square / in-person' : 'Etsy',
      r.description, r2(r.amount), r.sourceEntity, r.reference,
    ]);
  }
  income.push(['Refund total', '', '', r2(all.refunds)]);
  sheets.Income = income;

  // ==================== FEES ====================
  const fees: any[][] = [
    ['FEES CHARGED BY ETSY'],
    ['Actual means read from Etsy\'s own record of the charge. Estimated means worked out from the fee rate because no charge was on record.'],
    [''],
    ['Date', 'Cost line', 'Category', 'Description', 'Amount', 'Basis', 'Source record', 'Reference'],
  ];
  for (const r of scoped.filter((x) => x.bucket === 'fee')) {
    fees.push([
      r.date,
      r.group === 'marketing' ? 'Advertising' : r.group === 'shipping' ? 'Shipping' : 'Etsy fees',
      r.category, r.description, r2(r.amount), r.basis, r.sourceEntity, r.reference,
    ]);
  }
  fees.push(['']);
  fees.push(['Fees total', '', '', '', r2(all.fees)]);
  fees.push(['Advertising total', '', '', '', r2(all.marketing)]);
  fees.push(['Shipping total', '', '', '', r2(all.shipping)]);
  sheets.Fees = fees;

  // ==================== EXPENSES BY CATEGORY ====================
  const expenseCats = new Set<string>();
  for (const t of byYear.values()) for (const k of t.categories.keys()) expenseCats.add(k);
  const expSheet: any[][] = [
    ['EXPENSES BY CATEGORY'],
    ['Includes Etsy fees and advertising, so this sheet totals the same as total expenses on the P&L.'],
    [''],
    ['Category', 'Type', ...years, 'Total'],
  ];
  const feeCatSet = new Set(Object.values(FEE_LABEL));
  for (const cat of catList) {
    const values = years.map((y) => r2(byYear.get(y)!.categories.get(cat) || 0));
    expSheet.push([
      cat,
      feeCatSet.has(cat) ? 'Etsy charge' : 'Recorded expense',
      ...values,
      r2(values.reduce((s, v) => s + v, 0)),
    ]);
  }
  expSheet.push(['TOTAL EXPENSES', '', ...years.map((y) => r2(byYear.get(y)!.totalExpenses)), r2(all.totalExpenses)]);
  expSheet.push(['']);
  expSheet.push(['SPENDING RECORDED BY THE SELLER ONLY (excluding Etsy charges)']);
  expSheet.push(['Category', 'Type', ...years, 'Total']);
  for (const cat of catList.filter((c) => !feeCatSet.has(c))) {
    const values = years.map((y) => r2(byYear.get(y)!.categories.get(cat) || 0));
    expSheet.push([cat, 'Recorded expense', ...values, r2(values.reduce((s, v) => s + v, 0))]);
  }
  sheets['Expenses by Category'] = expSheet;

  // ==================== SALES TAX ====================
  const taxRows = scoped.filter((r) => r.bucket === 'income' && r.tax !== 0);
  const taxByMonthChannel = new Map<string, { etsy: number; square: number; direct: number }>();
  for (const r of taxRows) {
    if (!taxByMonthChannel.has(r.month)) taxByMonthChannel.set(r.month, { etsy: 0, square: 0, direct: 0 });
    const bucket = taxByMonthChannel.get(r.month)!;
    if (r.group === 'square') bucket.square += r.tax;
    else if (r.group === 'direct') bucket.direct += r.tax;
    else bucket.etsy += r.tax;
  }
  const taxSheet: any[][] = [
    ['SALES TAX COLLECTED AND REMITTED'],
    ['Sales tax is never income. It is held on behalf of a tax authority and is a liability until remitted.'],
    ['Etsy collects and remits sales tax on Etsy-collected orders itself. Direct sales tax is the seller\'s to remit.'],
    [''],
    ['TAX COLLECTED, BY MONTH AND CHANNEL'],
    ['Month', 'Etsy', 'Square / in-person', 'Direct', 'Total collected'],
  ];
  let tEtsy = 0, tSquare = 0, tDirect = 0;
  for (const m of [...taxByMonthChannel.keys()].sort()) {
    const b = taxByMonthChannel.get(m)!;
    tEtsy += b.etsy; tSquare += b.square; tDirect += b.direct;
    taxSheet.push([m, r2(b.etsy), r2(b.square), r2(b.direct), r2(b.etsy + b.square + b.direct)]);
  }
  taxSheet.push(['TOTAL', r2(tEtsy), r2(tSquare), r2(tDirect), r2(tEtsy + tSquare + tDirect)]);
  taxSheet.push(['']);
  taxSheet.push(['REMITTANCES RECORDED']);
  taxSheet.push(['Month', 'Jurisdiction', 'Channel', 'Collected on record', 'Remitted', 'Date remitted', 'Reference', 'Variance']);
  let remittedTotal = 0, remittedCollected = 0;
  const remittances = salesTaxRemittances
    .filter((r: any) => years.includes(String(r.period_month || '').slice(0, 4)))
    .sort((a: any, b: any) => String(a.period_month).localeCompare(String(b.period_month)));
  for (const r of remittances) {
    const collected = toNum(r.collected);
    const remitted = toNum(r.remitted);
    remittedTotal += remitted;
    remittedCollected += collected;
    taxSheet.push([
      r.period_month, r.jurisdiction || '', r.channel || 'direct',
      r2(collected), r2(remitted), r.remitted_date || '', r.reference || '',
      r2(collected - remitted),
    ]);
  }
  if (remittances.length === 0) {
    taxSheet.push(['No remittances have been recorded for this period.']);
  }
  taxSheet.push(['']);
  taxSheet.push(['SUMMARY']);
  taxSheet.push(['Tax collected on sales', r2(tEtsy + tSquare + tDirect)]);
  taxSheet.push(['Tax collected as recorded on remittances', r2(remittedCollected)]);
  taxSheet.push(['Tax remitted', r2(remittedTotal)]);
  taxSheet.push(['Outstanding (collected on remittances less remitted)', r2(remittedCollected - remittedTotal)]);
  taxSheet.push(['']);
  taxSheet.push(['Etsy-collected tax is remitted by Etsy. Only the direct figure is normally the seller\'s to file.']);
  sheets['Sales Tax'] = taxSheet;

  // ==================== RECONCILIATION ====================
  const rec: any[][] = [
    ['RECONCILIATION'],
    ['Every figure in this workbook comes from records. This sheet shows how those records tie to Etsy, to Square and to the 1099-K, and names each difference that has a known cause.'],
    ['A named cause is not an error. A difference with no named cause is the only kind worth chasing.'],
    [''],
  ];

  // 1. Etsy orders against statement sale rows
  rec.push(['1. ETSY: ORDERS ON RECORD AGAINST ETSY STATEMENT SALE ROWS']);
  rec.push(['Year', 'Orders', 'Order gross', 'Statement sale rows', 'Statement gross', 'Difference', 'What the difference is']);
  for (const y of years) {
    const orderRows = scoped.filter((r) => r.bucket === 'income' && r.group === 'etsy' && r.sourceEntity === 'EtsyOrder' && r.year === y);
    const lineRows = scoped.filter((r) => r.bucket === 'income' && r.group === 'etsy' && r.sourceEntity === 'EtsyStatementLine' && r.year === y);
    const orderGross = r2(orderRows.reduce((s, r) => s + r.gross, 0));
    const lineGross = r2(lineRows.reduce((s, r) => s + r.gross, 0));
    const diff = r2(orderGross - lineGross);
    rec.push([
      y, orderRows.length, orderGross, lineRows.length, lineGross, diff,
      lineRows.length === 0
        ? 'No Etsy statement sale rows are stored for this year, so there is nothing to compare line for line. The order figures are complete and are the source for this year.'
        : diff === 0
        ? 'Both records agree.'
        : 'Statement sale rows and receipts disagree. Check for orders imported from a receipt that has no statement row, or the reverse.',
    ]);
  }
  rec.push(['']);

  // 2. Etsy fees: ledger charges against per-order fee records
  rec.push(['2. ETSY FEES: ACTUAL CHARGES AGAINST PER-ORDER FEE RECORDS']);
  rec.push(['Year', 'Actual fee rows', 'Actual fees', 'Per-order fee records', 'Per-order fees', 'Difference', 'What the difference is']);
  for (const y of years) {
    const actual = scoped.filter((r) => r.bucket === 'fee' && r.basis === 'actual' && r.year === y);
    const est = scoped.filter((r) => r.bucket === 'fee' && r.basis === 'estimated' && r.year === y);
    const actualTotal = r2(actual.reduce((s, r) => s + r.amount, 0));
    const estTotal = r2(est.reduce((s, r) => s + r.amount, 0));
    rec.push([
      y, actual.length, actualTotal, est.length, estTotal, r2(actualTotal - estTotal),
      est.length === 0
        ? 'Every fee this year is an actual charge. Nothing is estimated.'
        : 'A positive difference is expected: per-order records only carry fees attached to an order, while the actual figures also include shop-level charges such as listing renewals, advertising and subscription.',
    ]);
  }
  rec.push(['']);

  // 3. Square
  rec.push(['3. SQUARE: ORDERS FLAGGED SQUARE AGAINST SQUARE SALE RECORDS']);
  rec.push(['Year', 'Orders flagged Square', 'Order gross', 'Square sale records', 'Square gross', 'Difference', 'What the difference is']);
  for (const y of years) {
    const squareOrders = scoped.filter((r) => r.bucket === 'income' && r.group === 'square' && r.year === y);
    const squareSales = (ctx.customSales || []).filter(
      (s: any) => String(s.date || '').slice(0, 4) === y && s.square_payment_id && !s.is_square_adjustment
    );
    const orderGross = r2(squareOrders.reduce((s, r) => s + r.gross, 0));
    const saleGross = r2(squareSales.reduce((s: number, x: any) => s + toNum(x.gross_sale), 0));
    const diff = r2(orderGross - saleGross);
    rec.push([
      y, squareOrders.length, orderGross, squareSales.length, saleGross, diff,
      squareOrders.length === 0 && squareSales.length === 0
        ? 'No Square activity this year.'
        : diff === 0
        ? 'Both records agree.'
        : 'Money collected by Square for an Etsy order is recorded once as the order and once as the Square payment. The difference is the part of a Square payment that exceeded the Etsy order total, which is kept as its own sale.',
    ]);
  }
  rec.push(['']);
  const squareConnected = (squareConnections || []).filter((c: any) => c.status === 'active').length;
  rec.push(['Square connections active', squareConnected]);

  // 4. 1099-K
  rec.push(['']);
  rec.push(['4. 1099-K: BOX 1a AGAINST THE GROSS THIS APP RECORDS']);
  rec.push(['Year', 'Processor', 'Box 1a on the form', 'App gross for that channel', 'Difference', 'Status']);
  const forms = (tax1099k || []).filter((f: any) => years.includes(String(f.tax_year || '')));
  for (const f of forms.sort((a: any, b: any) => Number(a.tax_year) - Number(b.tax_year))) {
    const y = String(f.tax_year);
    const processor = String(f.processor || 'other');
    const channelRows = scoped.filter(
      (r) => r.bucket === 'income' && r.year === y &&
        (processor === 'etsy' ? r.group === 'etsy' : processor === 'square' ? r.group === 'square' : r.group === 'direct')
    );
    const appGross = r2(channelRows.reduce((s, r) => s + r.gross, 0));
    const box1a = toNum(f.gross_proceeds);
    const diff = r2(box1a - appGross);
    rec.push([
      y, f.processor_label || processor, r2(box1a), appGross, diff,
      diff === 0
        ? 'The form and the app agree.'
        : 'The form is the authority for what was reported. The difference is the amount the app does not explain from its own records.',
    ]);
  }
  const yearsWithoutForm = years.filter(
    (y) => !forms.some((f: any) => String(f.tax_year) === y)
  );
  if (forms.length === 0) {
    rec.push(['No 1099-K figures have been entered, so there is nothing to compare yet.']);
  } else if (yearsWithoutForm.length > 0) {
    rec.push(['Years with no 1099-K entered', yearsWithoutForm.join(', ')]);
  }
  rec.push(['']);
  rec.push(['Note on the 1099-K comparison: Box 1a is the gross payment amount a processor handled. Compare it to the gross for that processor\'s channel only. Money a seller took by another route never passed through that processor and must not be added in, or the comparison shows a gap that is not real.']);

  // 5. Named timing differences
  rec.push(['']);
  rec.push(['5. NAMED TIMING DIFFERENCES']);
  rec.push(['Year', 'Item', 'Order', 'Date', 'Amount', 'Explanation']);
  let timingCount = 0;
  for (const y of years) {
    const yearEnd = scoped.filter((r) => r.bucket === 'income' && r.date === `${y}-12-31`);
    for (const r of yearEnd) {
      timingCount++;
      rec.push([
        y, 'Order placed on 31 December', r.reference, r.date, r2(r.gross),
        'Placed on the last day of the year and paid in the following year. The sale belongs to one year and the payment posts in the other, so a comparison of the app to a processor payout for this year will differ by exactly this amount.',
      ]);
    }
  }
  if (timingCount === 0) {
    rec.push(['No order falls on 31 December in this period.']);
  }
  rec.push(['']);
  rec.push(['Differences above are listed with the reason they exist. Anything else that does not agree is worth investigating before the workbook is filed.']);
  sheets.Reconciliation = rec;

  return { sheets, totals: all, estimated, estimatedTotal, estimatedMonths };
}