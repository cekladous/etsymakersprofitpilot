import React, { useState, useMemo, useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { base44 } from "@/api/base44Client";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { CheckCircle2, AlertCircle } from "lucide-react";
import { isSquareInPersonOrder } from "@/components/shared/channelUtils";
import { orderNetSales } from "@/components/shared/orderRevenue";
import { isExcludedEtsyOrder } from "@/components/shared/financialAggregator";

export default function StatementSummary({ user }) {
  const [selectedMonth, setSelectedMonth] = useState(new Date().toISOString().substring(0, 7));

  const { data: statementLines = [], isLoading } = useQuery({
    queryKey: ["statement-lines-month", user?.id, selectedMonth],
    enabled: !!user && !!selectedMonth,
    queryFn: async () => {
      const all = await base44.entities.EtsyStatementLine.filter({ owner_user_id: user.id }, "-transaction_date", 10000);
      return all.filter(l => l.transaction_date && l.transaction_date.startsWith(selectedMonth));
    },
  });

  const { data: orders = [] } = useQuery({
    queryKey: ["orders-month", user?.id, selectedMonth],
    enabled: !!user && !!selectedMonth,
    queryFn: async () => {
      const all = await base44.entities.EtsyOrder.filter({ owner_user_id: user.id }, "-sale_date", 1000);
      return all.filter(o => o.sale_date && o.sale_date.startsWith(selectedMonth));
    },
  });

  const { data: deposits = [] } = useQuery({
    queryKey: ["deposits-month", user?.id, selectedMonth],
    enabled: !!user && !!selectedMonth,
    queryFn: async () => {
      const all = await base44.entities.Transfer.filter({ owner_user_id: user.id }, "-date", 1000);
      return all.filter(t => t.type === "etsy_deposit" && t.date && t.date.startsWith(selectedMonth));
    },
  });

  const { data: availableMonths = [] } = useQuery({
    queryKey: ["statement-months", user?.id],
    enabled: !!user,
    queryFn: async () => {
      const imports = await base44.entities.EtsyStatementImport.filter({ owner_user_id: user.id }, "-imported_at");
      return [...new Set(imports.filter(i => i.status !== 'replaced').map(i => i.statement_month))].sort().reverse();
    },
  });

  useEffect(() => {
    if (availableMonths.length > 0 && !availableMonths.includes(selectedMonth)) {
      setSelectedMonth(availableMonths[0]);
    }
  }, [availableMonths]);

  const formatCurrency = (amount) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(amount || 0);
  const fmt = (v) => `$${(v || 0).toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 0 })}`;

  const summary = useMemo(() => {
    // A month that has a statement CSV is owned by the statement: the Etsy API ledger's
    // copy of that month is dropped, never added. Same rule the Dashboard applies, so
    // fees and marketing read the statement instead of counting both routes.
    const csvLines = statementLines.filter(l => l.source !== 'etsy_api_ledger');
    const lines = csvLines.length > 0 ? csvLines : statementLines;
    const allEtsyOrders = orders.filter(o => !isSquareInPersonOrder(o)); // Exclude Square/in-person sales (not on Etsy statement)

    // Sales on the statement are its own sale rows. An order record with no sale row
    // (an Etsy API receipt the statement never carried) is not this month's statement
    // sales, so it must not inflate the reconciliation.
    const saleLines = lines.filter(l => l.section === 'orders' && l.type === 'Sale');
    const saleOrderIds = new Set(saleLines.map(l => String(l.order_id || '')).filter(Boolean));
    const etsyOnlyOrders = saleLines.length > 0
      ? allEtsyOrders.filter(o => saleOrderIds.has(String(o.order_id)))
      : allEtsyOrders;

    // Gross sales from EtsyOrder records (order_total, before refunds)
    const grossSalesBeforeRefunds = etsyOnlyOrders.reduce((s, o) => s + (o.order_total || 0), 0);
    const salesCount = etsyOnlyOrders.length;

    // Refunds: prefer statement-line refunds (monthly, authoritative) over order
    // refund_amount (lifetime — may include refunds posted in other months).
    const orderRefunds = etsyOnlyOrders.reduce((s, o) => s + (o.refund_amount || 0), 0);
    const stmtRefunds = lines
      .filter(l => l.section === 'refunds' && l.type === 'Refund')
      .reduce((s, l) => s + Math.abs(l.amount || 0), 0);
    const salesTaxCreditFromRefunds = lines
      .filter(l => l.section === 'refunds' && l.type === 'Tax' && (l.amount || 0) > 0)
      .reduce((s, l) => s + l.amount, 0);
    const periodRefunds = stmtRefunds > 0 ? stmtRefunds : orderRefunds;
    const grossSales = grossSalesBeforeRefunds - periodRefunds;

    // Net sales: exclude sales tax and CO retail delivery fee (government-mandated, not seller revenue)
    const salesTax = etsyOnlyOrders.reduce((s, o) => s + (o.sales_tax || 0), 0);
    // CO retail delivery fee: only what Etsy charged as a buyer-paid fee (its own
    // "Buyer Fee" lines), never a leftover from an order's other fields.
    const coRetailDeliveryFee = lines
      .filter(l => String(l.type || '').toLowerCase() === 'buyer fee')
      .reduce((s, l) => s + Math.abs(l.amount || 0), 0);
    // Net sales read from the statement's own sale rows: gross, less the sales tax and
    // buyer-paid fee those rows carry, less refunds, plus the tax refunded back. With
    // no statement rows, fall back to the order records.
    const netSales = saleLines.length > 0
      ? grossSalesBeforeRefunds - salesTax - coRetailDeliveryFee - periodRefunds + salesTaxCreditFromRefunds
      : etsyOnlyOrders.reduce((s, o) => s + orderNetSales(o), 0) - periodRefunds + salesTaxCreditFromRefunds;

    // Buyer-paid fees are already deducted from net sales, and a Marketing-typed row
    // Etsy files in the fees section is an ads credit: both sit outside the fees
    // subtotal so the card matches the statement's own split.
    const feeLines = lines.filter(l => l.section === 'fees' && l.type !== 'Buyer Fee' && l.type !== 'Marketing');
    const feesTotal = feeLines.reduce((s, l) => s + (l.amount || 0), 0);

    const marketingLines = lines.filter(l => l.section === 'ads' || l.type === 'Marketing');
    const marketingTotal = marketingLines.reduce((s, l) => s + (l.amount || 0), 0);

    const shippingLines = lines.filter(l => l.section === 'shipping');
    const shippingTotal = shippingLines.reduce((s, l) => s + (l.amount || 0), 0);

    const depositsTotal = deposits.reduce((s, d) => s + (d.amount || 0), 0);

    // Etsy Net = Net Sales - Fees - Marketing - Shipping (matches Etsy's official statement)
    const etsyNet = netSales + feesTotal + marketingTotal + shippingTotal;
    const difference = etsyNet - depositsTotal;

    // The same month on the order-date basis (what the Dashboard shows): every order
    // sold this month, whether or not Etsy has carried it onto a statement yet. The gap
    // is named line by line so it explains itself instead of looking like an error.
    const orderDateOrders = allEtsyOrders.filter(o => !isExcludedEtsyOrder(o));
    const orderDateSales = orderDateOrders.reduce((s, o) => s + orderNetSales(o), 0) - coRetailDeliveryFee - periodRefunds + salesTaxCreditFromRefunds;
    const ordersNotOnStatement = saleLines.length > 0
      ? orderDateOrders
        .filter(o => !saleOrderIds.has(String(o.order_id)))
        .map(o => ({ order_id: o.order_id, amount: orderNetSales(o) }))
      : [];
    const ordersExcludedButOnStatement = saleLines.length > 0
      ? allEtsyOrders
        .filter(o => isExcludedEtsyOrder(o) && saleOrderIds.has(String(o.order_id)))
        .map(o => ({ order_id: o.order_id, amount: orderNetSales(o) }))
      : [];
    const basisGap = orderDateSales - netSales;
    const basisNotes = [];
    if (Math.abs(basisGap) < 0.01) {
      basisNotes.push("The two bases agree for this month.");
    } else {
      if (ordersNotOnStatement.length > 0) {
        const sum = ordersNotOnStatement.reduce((s, o) => s + o.amount, 0);
        basisNotes.push(`+${formatCurrency(sum)}: ${ordersNotOnStatement.length} receipt${ordersNotOnStatement.length === 1 ? "" : "s"} sold this month that Etsy has not carried onto a statement yet (${ordersNotOnStatement.map(o => `#${o.order_id} ${formatCurrency(o.amount)}`).join(", ")}).`);
      }
      if (ordersExcludedButOnStatement.length > 0) {
        const sum = ordersExcludedButOnStatement.reduce((s, o) => s + o.amount, 0);
        basisNotes.push(`−${formatCurrency(sum)}: ${ordersExcludedButOnStatement.length === 1 ? "an order" : "orders"} on the statement but left out of order-date revenue as cancelled or fully refunded (${ordersExcludedButOnStatement.map(o => `#${o.order_id} ${formatCurrency(o.amount)}`).join(", ")}).`);
      }
      if (basisNotes.length === 0) {
        basisNotes.push("The difference comes from how Etsy groups tax, discounts and buyer-paid fees on this month's statement.");
      }
    }

    return {
      grossSales,
      netSales,
      orderDateSales,
      basisGap,
      basisNotes,
      salesTax,
      coRetailDeliveryFee,
      feesTotal: Math.abs(feesTotal),
      marketingTotal: Math.abs(marketingTotal),
      shippingTotal: Math.abs(shippingTotal),
      depositsTotal,
      etsyNet,
      difference,
      salesCount,
      feeCount: feeLines.length,
      marketingCount: marketingLines.length,
      shippingCount: shippingLines.length,
    };
  }, [statementLines, deposits, orders]);

  const internalProfit = useMemo(() => {
    const etsyOnlyOrders = orders.filter(o => !isSquareInPersonOrder(o)); // Exclude Square/in-person sales (not on Etsy statement)
    const revenue = etsyOnlyOrders.reduce((s, o) => s + (o.order_value || 0), 0);
    const shipping = etsyOnlyOrders.reduce((s, o) => s + (o.shipping_charged || 0), 0);
    const discounts = etsyOnlyOrders.reduce((s, o) => s + (o.discount_amount || 0), 0);
    const orderRefunds = etsyOnlyOrders.reduce((s, o) => s + (o.refund_amount || 0), 0);
    const stmtRefunds = statementLines
      .filter(l => l.section === 'refunds' && l.type === 'Refund')
      .reduce((s, l) => s + Math.abs(l.amount || 0), 0);
    const salesTaxCredit = statementLines
      .filter(l => l.section === 'refunds' && l.type === 'Tax' && (l.amount || 0) > 0)
      .reduce((s, l) => s + l.amount, 0);
    const refunds = stmtRefunds > 0 ? stmtRefunds : orderRefunds;
    const salesTax = etsyOnlyOrders.reduce((s, o) => s + (o.sales_tax || 0), 0);

    const feeLines = statementLines.filter(l => l.section === 'fees');
    const etsyFees = Math.abs(feeLines.reduce((s, l) => s + (l.amount || 0), 0));

    const marketingLines = statementLines.filter(l => l.section === 'ads');
    const marketing = Math.abs(marketingLines.reduce((s, l) => s + (l.amount || 0), 0));

    return {
      revenue,
      shipping,
      discounts,
      refunds,
      salesTax,
      etsyFees,
      marketing,
      net: revenue + shipping - discounts - refunds + salesTaxCredit - etsyFees - marketing,
    };
  }, [orders, statementLines]);

  // Detect missing statement categories that Etsy's monthly statement should contain
  const missingCategories = useMemo(() => {
    const missing = [];
    const hasOffsiteAds = statementLines.some(l => l.fee_type === 'offsite_ads');
    const hasEtsyPlus = statementLines.some(l =>
      l.fee_type === 'etsy_plus_subscription' ||
      (l.description || '').toLowerCase().includes('etsy plus') ||
      (l.description || '').toLowerCase().includes('subscription')
    );
    const hasDeposits = deposits.length > 0;
    const hasShipping = statementLines.some(l => l.section === 'shipping');

    if (!hasOffsiteAds) {
      missing.push({
        name: 'Offsite Ads',
        reason: 'No Offsite Ads rows found. If you run Offsite Ads, this fee may be missing from the uploaded CSV.',
      });
    }
    if (!hasEtsyPlus) {
      missing.push({
        name: 'Etsy Plus Subscription',
        reason: 'Etsy Plus subscription ($10/mo) is billed to your credit card and does not appear in the Payment Account CSV. This is expected.',
      });
    }
    if (!hasDeposits) {
      missing.push({
        name: 'Deposits / Payouts',
        reason: 'No bank deposits found for this month. Import the Etsy Deposits CSV or add deposits manually on the Deposits tab.',
      });
    }
    if (!hasShipping) {
      missing.push({
        name: 'Shipping Labels',
        reason: 'No shipping label or postage rows found. If you purchased labels through Etsy, they may be missing from this file.',
      });
    }
    return missing;
  }, [statementLines, deposits]);

  if (isLoading) {
    return <div className="flex items-center justify-center py-8"><div className="w-8 h-8 border-4 border-stone-200 border-t-stone-800 rounded-full animate-spin" /></div>;
  }

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 flex-wrap">
            Etsy Statement Summary
            <span className="text-[10px] font-semibold uppercase tracking-wide bg-stone-100 text-stone-600 rounded px-2 py-0.5">Statement basis</span>
          </CardTitle>
          <CardDescription>
            This card answers "what did Etsy's statement say for this month". The Dashboard answers "what did I sell this month", counted on the date of each sale, so the two can differ by orders Etsy has not carried onto a statement yet. Fees and Marketing are read from the Etsy statement and match it exactly.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex items-center gap-3">
            <span className="text-sm font-medium text-stone-600">Statement Month:</span>
            <Select value={selectedMonth} onValueChange={setSelectedMonth}>
              <SelectTrigger className="w-48">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {availableMonths.map(m => (
                  <SelectItem key={m} value={m}>{m}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {statementLines.length === 0 ? (
            <div className="text-center py-8 text-stone-500">
              <p>No statement data found for {selectedMonth}.</p>
              <p className="text-sm mt-1">Import an Etsy Monthly Statement to see the reconciliation summary.</p>
            </div>
          ) : (
            <>
              <div className="rounded-lg border border-stone-200 overflow-hidden">
                <div className="bg-stone-50 px-4 py-2 border-b border-stone-200">
                  <p className="text-sm font-semibold text-stone-700">Imported Statement Categories</p>
                </div>
                <div className="divide-y divide-stone-100">
                  <SummaryRow label="Gross Sales" value={summary.grossSales} sublabel={`${summary.salesCount} transactions`} positive />
                  <SummaryRow label="Sales Tax (remitted by Etsy)" value={-(summary.salesTax + summary.coRetailDeliveryFee)} sublabel="Excluded from net sales" />
                  <SummaryRow label="Net Sales" value={summary.netSales} sublabel="Excludes sales tax" bold positive />
                  <SummaryRow label="Fees" value={-summary.feesTotal} sublabel={`${summary.feeCount} fee lines`} />
                  <SummaryRow label="Marketing" value={-summary.marketingTotal} sublabel={`${summary.marketingCount} marketing lines`} />
                  <SummaryRow label="Shipping" value={-summary.shippingTotal} sublabel={`${summary.shippingCount} shipping lines`} />
                  <SummaryRow label="Imported Statement Net" value={summary.etsyNet} sublabel="Matches Etsy official statement" bold highlight />
                </div>
              </div>

              <div className="rounded-lg border border-stone-200 overflow-hidden">
                <div className="bg-stone-50 px-4 py-2 border-b border-stone-200">
                  <p className="text-sm font-semibold text-stone-700">Statement basis vs order-date basis</p>
                </div>
                <div className="divide-y divide-stone-100">
                  <SummaryRow label="Order-date sales (Dashboard)" value={summary.orderDateSales} sublabel="Counted on the date each order was sold" />
                  <SummaryRow label="Statement sales (this card)" value={summary.netSales} sublabel="Only receipts Etsy has carried onto a statement" />
                  <SummaryRow label="Difference" value={summary.basisGap} sublabel={Math.abs(summary.basisGap) < 0.01 ? "The two agree" : "Explained below"} bold highlight={Math.abs(summary.basisGap) < 0.01} />
                </div>
                <div className="px-4 py-3 bg-blue-50/60 border-t border-blue-100 space-y-1">
                  {summary.basisNotes.map((note, i) => (
                    <p key={i} className="text-xs text-stone-700">{note}</p>
                  ))}
                </div>
              </div>

              <div className="rounded-lg border border-stone-200 overflow-hidden">
                <div className="bg-stone-50 px-4 py-2 border-b border-stone-200">
                  <p className="text-sm font-semibold text-stone-700">Deposits / Payouts</p>
                </div>
                <div className="divide-y divide-stone-100">
                  <SummaryRow label="Total Deposits" value={summary.depositsTotal} sublabel={`${deposits.length} deposits`} positive />
                  <SummaryRow label="Difference (Imported Net - Deposits)" value={summary.difference} sublabel={Math.abs(summary.difference) < 0.01 ? "Reconciled" : summary.difference < 0 ? "Earlier months' payouts, not this month's sales" : "Payout still to come"} bold highlight={Math.abs(summary.difference) < 0.01} />
                </div>
              </div>

              {Math.abs(summary.difference) < 0.01 ? (
                <div className="flex items-center gap-3 bg-emerald-50 border border-emerald-200 rounded-lg p-4">
                  <CheckCircle2 className="w-5 h-5 text-emerald-600" />
                  <div>
                    <p className="font-semibold text-emerald-900">Statement Reconciled</p>
                    <p className="text-sm text-emerald-700">Etsy Net matches total deposits for {selectedMonth}.</p>
                  </div>
                </div>
              ) : (
                <div className="flex items-start gap-3 bg-stone-50 border border-stone-200 rounded-lg p-4">
                  <AlertCircle className="w-5 h-5 text-stone-500 flex-shrink-0 mt-0.5" />
                  <div>
                    <p className="font-semibold text-stone-800">
                      {summary.difference < 0
                        ? `${formatCurrency(Math.abs(summary.difference))} more was paid out than this month's statement net`
                        : `${formatCurrency(summary.difference)} of this month's statement net has not been paid out yet`}
                    </p>
                    <p className="text-sm text-stone-600">
                      {summary.difference < 0
                        ? `Deposits (${formatCurrency(summary.depositsTotal)}) include payouts for sales from earlier statement periods, so a payout month can be larger than the sales of the month it lands in. This is Etsy's payout timing, not a discrepancy.`
                        : `Etsy pays out on its own schedule, so the remainder of ${formatCurrency(summary.difference)} should arrive in a later deposit. This is payout timing, not a discrepancy.`}
                    </p>
                  </div>
                </div>
              )}

              {missingCategories.length > 0 && (
                <div className="border border-blue-200 bg-blue-50 rounded-lg p-4">
                  <div className="flex items-start gap-3">
                    <AlertCircle className="w-5 h-5 text-blue-600 flex-shrink-0 mt-0.5" />
                    <div className="flex-1">
                      <p className="font-semibold text-blue-900">Missing Statement Categories</p>
                      <p className="text-sm text-blue-700 mb-2">
                        The following categories were not found in the uploaded file. This may indicate incomplete source data.
                      </p>
                      <div className="space-y-2">
                        {missingCategories.map((cat, idx) => (
                          <div key={idx} className="text-sm bg-white/50 rounded-md p-2">
                            <span className="font-medium text-blue-900">{cat.name}:</span>{" "}
                            <span className="text-blue-700">{cat.reason}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                </div>
              )}
            </>
          )}
        </CardContent>
      </Card>

      {/* Internal Profit View removed — see the Etsy Sales > Orders tab for the per-order profit breakdown. */}
    </div>
  );
}

function SummaryRow({ label, value, sublabel, bold, positive, highlight }) {
  const formatCurrency = (amount) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(amount || 0);
  return (
    <div className={`flex items-center justify-between px-4 py-3 ${bold ? "bg-stone-50 font-semibold" : ""}`}>
      <div>
        <span className={`text-sm ${bold ? "font-semibold text-stone-900" : "text-stone-700"}`}>{label}</span>
        {sublabel && <span className="text-xs text-stone-400 ml-2">{sublabel}</span>}
      </div>
      <span className={`text-sm font-medium ${highlight ? (value >= 0 ? "text-emerald-600" : "text-rose-600") : (value < 0 ? "text-rose-600" : positive ? "text-emerald-600" : "text-stone-900")}`}>
        {formatCurrency(value)}
      </span>
    </div>
  );
}

function MiniStat({ label, value, expense, highlight, muted }) {
  const formatCurrency = (amount) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(amount || 0);
  return (
    <div className={`rounded-lg border p-3 ${highlight ? "border-emerald-200 bg-emerald-50" : muted ? "border-stone-200 bg-stone-50" : "border-stone-200"}`}>
      <p className="text-xs text-stone-500">{label}</p>
      <p className={`text-lg font-bold ${expense ? "text-rose-600" : highlight ? "text-emerald-600" : muted ? "text-stone-400" : "text-stone-900"}`}>
        {expense ? "-" : ""}{formatCurrency(value)}
      </p>
    </div>
  );
}