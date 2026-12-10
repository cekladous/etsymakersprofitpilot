import React, { useMemo, useState } from "react";
import { base44 } from "@/api/base44Client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { aggregateFinancials } from "@/components/shared/financialAggregator";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import Form1099Dialog from "./Form1099Dialog";
import { Plus, Pencil, CheckCircle2, AlertTriangle } from "lucide-react";

const money = (v) =>
  new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(v || 0);

const yearOptions = () => {
  const now = new Date().getFullYear();
  return Array.from({ length: 5 }, (_, i) => String(now - i));
};

const PROCESSOR_LABEL = { etsy: "Etsy", square: "Square", paypal: "PayPal", other: "Other" };

/**
 * The first thing a preparer does: tie the books to the gross proceeds on each 1099-K.
 * The form figure is typed in, never calculated, and the difference is shown with the
 * items that explain it named, and what is left over named as unexplained.
 */
export default function NineNineKPanel() {
  const queryClient = useQueryClient();
  const [year, setYear] = useState(String(new Date().getFullYear()));
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState(null);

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
  const { data: forms = [] } = useQuery({
    queryKey: ["forms-1099k", me?.id],
    enabled: !!me,
    queryFn: () => base44.entities.Tax1099K.filter({ owner_user_id: me.id }, "-tax_year", 200),
  });

  const yearNumber = Number(year);

  const app = useMemo(() => {
    const data = {
      etsyOrders,
      customSales,
      etsyStatementLines: statementLines,
      etsyStatementImports: imports,
      settings,
    };
    const fd = aggregateFinancials(data, {
      start: new Date(yearNumber, 0, 1),
      end: new Date(yearNumber, 11, 31),
    });
    const customSquareGross = customSales
      .filter(
        (sale) =>
          String(sale.payment_source || "").toLowerCase() === "square" &&
          String(sale.date || "").startsWith(String(yearNumber))
      )
      .reduce((sum, sale) => sum + (Number(sale.gross_sale) || 0), 0);

    return {
      etsy: fd.grossSalesByChannel?.etsy || 0,
      square: (fd.grossSalesByChannel?.squareInPerson || 0) + customSquareGross,
      etsyRefunds: fd.revenue?.etsyRefunds || 0,
      squareRefunds: fd.revenue?.squareInPersonRefunds || 0,
      total: fd.grossSales || 0,
      taxCollected: fd.salesTaxCollected || 0,
      basisLabel: fd.basisLabel,
    };
  }, [etsyOrders, customSales, statementLines, imports, settings, yearNumber]);

  const yearForms = forms.filter((form) => Number(form.tax_year) === yearNumber);

  const rows = yearForms.map((form) => {
    const appGross =
      form.processor === "etsy" ? app.etsy : form.processor === "square" ? app.square : null;
    const refunds =
      form.processor === "etsy" ? app.etsyRefunds : form.processor === "square" ? app.squareRefunds : 0;
    const formGross = Number(form.gross_proceeds) || 0;
    const difference = appGross === null ? null : formGross - appGross;
    return {
      form,
      appGross,
      formGross,
      refunds,
      difference,
      unexplained: difference === null ? null : difference + refunds,
    };
  });

  const formTotal = rows.reduce((sum, row) => sum + row.formGross, 0);
  const unexplainedTotal = rows.reduce((sum, row) => sum + (row.unexplained || 0), 0);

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
            setDialogOpen(true);
          }}
        >
          <Plus className="w-4 h-4 mr-2" /> Add a 1099-K
        </Button>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Tie the books to each form</CardTitle>
          <CardDescription>
            Our gross is what buyers paid each processor, including sales tax, before fees and
            before refunds. A 1099-K reports gross proceeds the same way, so the two should meet
            once refunds are allowed for.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {rows.length === 0 ? (
            <p className="text-sm text-stone-500">
              No 1099-K entered for {year}. Add each processor's form to see the difference against
              your own gross.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-stone-200 text-left">
                    <th className="py-2 px-2 font-semibold text-stone-700">Processor</th>
                    <th className="py-2 px-2 text-right font-semibold text-stone-700">Form gross</th>
                    <th className="py-2 px-2 text-right font-semibold text-stone-700">Our gross</th>
                    <th className="py-2 px-2 text-right font-semibold text-stone-700">Difference</th>
                    <th className="py-2 px-2 text-right font-semibold text-stone-700">Refunds in year</th>
                    <th className="py-2 px-2 text-right font-semibold text-stone-700">Not explained</th>
                    <th className="py-2 px-2" />
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => (
                    <tr key={row.form.id} className="border-b border-stone-100">
                      <td className="py-2 px-2 text-stone-900">
                        {PROCESSOR_LABEL[row.form.processor] || row.form.processor}
                        {row.form.processor_label ? ` · ${row.form.processor_label}` : ""}
                        {!row.form.received && (
                          <span className="ml-2 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-amber-900">
                            Provisional
                          </span>
                        )}
                      </td>
                      <td className="py-2 px-2 text-right tabular-nums">{money(row.formGross)}</td>
                      <td className="py-2 px-2 text-right tabular-nums">
                        {row.appGross === null ? "not tracked" : money(row.appGross)}
                      </td>
                      <td className="py-2 px-2 text-right tabular-nums">
                        {row.difference === null ? "—" : money(row.difference)}
                      </td>
                      <td className="py-2 px-2 text-right tabular-nums text-stone-600">
                        {money(row.refunds)}
                      </td>
                      <td
                        className={`py-2 px-2 text-right tabular-nums ${
                          row.unexplained !== null && Math.abs(row.unexplained) > 0.5
                            ? "text-amber-800 font-medium"
                            : "text-emerald-700"
                        }`}
                      >
                        {row.unexplained === null ? "—" : money(row.unexplained)}
                      </td>
                      <td className="py-2 px-2 text-right">
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => {
                            setEditing(row.form);
                            setDialogOpen(true);
                          }}
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="border-t-2 border-stone-300 font-semibold">
                    <td className="py-2 px-2">Total</td>
                    <td className="py-2 px-2 text-right tabular-nums">{money(formTotal)}</td>
                    <td className="py-2 px-2 text-right tabular-nums">{money(app.total)}</td>
                    <td className="py-2 px-2 text-right tabular-nums">{money(formTotal - app.total)}</td>
                    <td />
                    <td className="py-2 px-2 text-right tabular-nums">{money(unexplainedTotal)}</td>
                    <td />
                  </tr>
                </tfoot>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      {rows.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">What explains a difference</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-sm text-stone-700">
            {Math.abs(unexplainedTotal) <= 0.5 ? (
              <p className="flex items-center gap-2 text-emerald-800">
                <CheckCircle2 className="w-4 h-4" /> Every form ties to the books once refunds are
                allowed for.
              </p>
            ) : (
              <p className="flex items-start gap-2 text-amber-900">
                <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />
                {money(unexplainedTotal)} is not explained by refunds. These are the usual causes,
                in order of likelihood:
              </p>
            )}
            <ul className="list-disc pl-6 space-y-1">
              <li>
                Refunds the form has already netted off. Shown per processor above; this is the
                first thing to check.
              </li>
              <li>
                Sales tax. Ours includes the {money(app.taxCollected)} collected in {year}. If a
                form excludes sales tax, the difference will equal that figure.
              </li>
              <li>
                Payments posted either side of the year end. Ours are counted when they posted to
                the payment account, so a payment on 31 December that posts on 2 January sits in the
                next year.
              </li>
              <li>
                Sales the app never saw. A processor that is not imported cannot appear in our gross,
                and will show as a difference against its form.
              </li>
            </ul>
            <p className="text-xs text-stone-500 pt-1">
              These figures are on {app.basisLabel || "cash basis"}. Nothing here is calculated from
              the form; the form figure is exactly what you typed.
            </p>
          </CardContent>
        </Card>
      )}

      <Form1099Dialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        record={editing}
        defaultYear={yearNumber}
        onSaved={() => queryClient.invalidateQueries({ queryKey: ["forms-1099k"] })}
      />
    </div>
  );
}