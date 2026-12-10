import React, { useMemo, useState } from "react";
import { base44 } from "@/api/base44Client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { aggregateFinancials } from "@/components/shared/financialAggregator";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import RemittanceDialog from "./RemittanceDialog";
import { Plus, Pencil, AlertTriangle } from "lucide-react";

const money = (v) =>
  new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(v || 0);

const yearOptions = () => {
  const now = new Date().getFullYear();
  return Array.from({ length: 5 }, (_, i) => String(now - i));
};

/**
 * Tax collected by month and by jurisdiction, and what has actually been paid to an
 * authority. Tax is never income and never an expense: it is money held on someone
 * else's behalf until it is remitted.
 */
export default function SalesTaxPanel() {
  const queryClient = useQueryClient();
  const [year, setYear] = useState(String(new Date().getFullYear()));
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [defaultMonth, setDefaultMonth] = useState("");

  const { data: me } = useQuery({ queryKey: ["me"], queryFn: () => base44.auth.me() });
  const { data: settings = [] } = useQuery({
    queryKey: ["settings"],
    queryFn: () => base44.entities.Settings.filter({}),
  });
  const { data: etsyOrders = [] } = useQuery({
    queryKey: ["tax-orders", me?.id],
    enabled: !!me,
    queryFn: () => base44.entities.EtsyOrder.filter({ owner_user_id: me.id }, "-sale_date", 3000),
  });
  const { data: customSales = [] } = useQuery({
    queryKey: ["tax-custom", me?.id],
    enabled: !!me,
    queryFn: () => base44.entities.CustomSale.filter({ owner_user_id: me.id }, "-date", 3000),
  });
  const { data: statementLines = [] } = useQuery({
    queryKey: ["tax-lines", me?.id],
    enabled: !!me,
    queryFn: () =>
      base44.entities.EtsyStatementLine.filter({ owner_user_id: me.id }, "-transaction_date", 5000),
  });
  const { data: imports = [] } = useQuery({
    queryKey: ["tax-imports", me?.id],
    enabled: !!me,
    queryFn: () => base44.entities.EtsyStatementImport.filter({ owner_user_id: me.id }),
  });
  const { data: remittances = [] } = useQuery({
    queryKey: ["tax-remit", me?.id],
    enabled: !!me,
    queryFn: () =>
      base44.entities.SalesTaxRemittance.filter({ owner_user_id: me.id }, "-period_month", 500),
  });

  const yearNumber = Number(year);

  const { months, totals, jurisdictions } = useMemo(() => {
    const data = {
      etsyOrders,
      customSales,
      etsyStatementLines: statementLines,
      etsyStatementImports: imports,
      settings,
    };
    const rows = Array.from({ length: 12 }, (_, index) => {
      const start = new Date(yearNumber, index, 1);
      const end = new Date(yearNumber, index + 1, 0);
      const key = `${yearNumber}-${String(index + 1).padStart(2, "0")}`;
      const fd = aggregateFinancials(data, { start, end });
      const directTax = customSales
        .filter((sale) => String(sale.date || "").startsWith(key))
        .reduce((sum, sale) => sum + (Number(sale.sales_tax_collected) || 0), 0);
      const remitted = remittances
        .filter((row) => row.period_month === key)
        .reduce((sum, row) => sum + (Number(row.remitted) || 0), 0);
      return {
        key,
        label: start.toLocaleString("en-US", { month: "long" }),
        collected: fd.salesTaxCollected || 0,
        directTax,
        remitted,
        // Etsy collects and remits its own sales tax, so only tax on sales where she is
        // the merchant of record is hers to pay. Comparing all collected tax against
        // remittances showed a liability she does not owe.
        balance: directTax - remitted,
      };
    });

    const yearFd = aggregateFinancials(data, {
      start: new Date(yearNumber, 0, 1),
      end: new Date(yearNumber, 11, 31),
    });

    return {
      months: rows,
      totals: {
        collected: rows.reduce((sum, row) => sum + row.collected, 0),
        directTax: rows.reduce((sum, row) => sum + row.directTax, 0),
        remitted: rows.reduce((sum, row) => sum + row.remitted, 0),
        balance: rows.reduce((sum, row) => sum + row.balance, 0),
      },
      jurisdictions: yearFd.salesTaxByJurisdiction || [],
    };
  }, [etsyOrders, customSales, statementLines, imports, settings, remittances, yearNumber]);

  const openFor = (monthKey) => {
    const existing = remittances.find((row) => row.period_month === monthKey) || null;
    setEditing(existing);
    setDefaultMonth(monthKey);
    setDialogOpen(true);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Select value={year} onValueChange={setYear}>
          <SelectTrigger className="w-32">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {yearOptions().map((option) => (
              <SelectItem key={option} value={option}>
                {option}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Button
          onClick={() => {
            setEditing(null);
            setDefaultMonth("");
            setDialogOpen(true);
          }}
        >
          <Plus className="w-4 h-4 mr-2" /> Record remittance
        </Button>
      </div>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="Tax collected" value={money(totals.collected)} />
        <Stat label="Yours to remit (direct sales)" value={money(totals.directTax)} />
        <Stat label="Remitted" value={money(totals.remitted)} />
        <Stat
          label="Still outstanding"
          value={money(totals.balance)}
          highlight={totals.balance > 0.005}
        />
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Collected and remitted by month</CardTitle>
          <CardDescription>
            Tax collected is held, not earned. Etsy collects and remits its own sales tax, so what
            is left is what you owe for the sales where you are the merchant of record.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-stone-200 text-left">
                  <th className="py-2 px-2 font-semibold text-stone-700">Month</th>
                  <th className="py-2 px-2 text-right font-semibold text-stone-700">Collected</th>
                  <th className="py-2 px-2 text-right font-semibold text-stone-700">Yours to remit</th>
                  <th className="py-2 px-2 text-right font-semibold text-stone-700">Remitted</th>
                  <th className="py-2 px-2 text-right font-semibold text-stone-700">Balance</th>
                  <th className="py-2 px-2" />
                </tr>
              </thead>
              <tbody>
                {months.map((row) => (
                  <tr key={row.key} className="border-b border-stone-100">
                    <td className="py-2 px-2 text-stone-900">{row.label}</td>
                    <td className="py-2 px-2 text-right tabular-nums">{money(row.collected)}</td>
                    <td className="py-2 px-2 text-right tabular-nums text-stone-600">
                      {money(row.directTax)}
                    </td>
                    <td className="py-2 px-2 text-right tabular-nums">{money(row.remitted)}</td>
                    <td
                      className={`py-2 px-2 text-right tabular-nums ${
                        row.balance > 0.005 ? "text-amber-800" : "text-stone-500"
                      }`}
                    >
                      {money(row.balance)}
                    </td>
                    <td className="py-2 px-2 text-right">
                      <Button variant="ghost" size="sm" onClick={() => openFor(row.key)}>
                        <Pencil className="w-3.5 h-3.5" />
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="border-t-2 border-stone-300 font-semibold">
                  <td className="py-2 px-2">Total</td>
                  <td className="py-2 px-2 text-right tabular-nums">{money(totals.collected)}</td>
                  <td className="py-2 px-2 text-right tabular-nums">{money(totals.directTax)}</td>
                  <td className="py-2 px-2 text-right tabular-nums">{money(totals.remitted)}</td>
                  <td className="py-2 px-2 text-right tabular-nums">{money(totals.balance)}</td>
                  <td />
                </tr>
              </tfoot>
            </table>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">By jurisdiction</CardTitle>
          <CardDescription>
            Taken from the jurisdictions your Etsy statements record. Anything the statement does
            not name stays visible as "Not recorded" so this always adds to the total.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {jurisdictions.length === 0 ? (
            <p className="text-sm text-stone-500">
              No statement rows name a jurisdiction for {year} yet.
            </p>
          ) : (
            <div className="space-y-1">
              {jurisdictions.map((row) => (
                <div key={row.jurisdiction} className="flex justify-between py-1 text-sm">
                  <span className={row.jurisdiction === "Not recorded" ? "text-amber-800" : "text-stone-800"}>
                    {row.jurisdiction}
                  </span>
                  <span className="tabular-nums">{money(row.amount)}</span>
                </div>
              ))}
            </div>
          )}
          {jurisdictions.some((row) => row.jurisdiction === "Not recorded") && (
            <p className="mt-3 flex items-start gap-2 text-xs text-amber-900">
              <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />
              Some tax came from orders whose statement rows do not carry a jurisdiction. It is
              included in the total but cannot be split further without that detail.
            </p>
          )}
        </CardContent>
      </Card>

      <RemittanceDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        record={editing}
        defaultMonth={defaultMonth}
        onSaved={() => queryClient.invalidateQueries({ queryKey: ["tax-remit"] })}
      />
    </div>
  );
}

function Stat({ label, value, highlight }) {
  return (
    <div
      className={`rounded-xl border p-3 ${
        highlight ? "border-amber-300 bg-amber-50" : "border-stone-200 bg-white"
      }`}
    >
      <p className="text-xs text-stone-600">{label}</p>
      <p className={`text-lg font-semibold tabular-nums ${highlight ? "text-amber-900" : "text-stone-900"}`}>
        {value}
      </p>
    </div>
  );
}