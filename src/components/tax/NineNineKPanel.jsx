import React, { useMemo, useState } from "react";
import { base44 } from "@/api/base44Client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { aggregateFinancials } from "@/components/shared/financialAggregator";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import Form1099Dialog from "./Form1099Dialog";
import { Plus, Pencil, CheckCircle2, AlertTriangle, Eye, FileText } from "lucide-react";

const money = (v) =>
  new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(v || 0);

const PROCESSOR_LABEL = { etsy: "Etsy", square: "Square", paypal: "PayPal", other: "Other" };

/**
 * The first thing a preparer does: tie the books to the gross proceeds on each 1099-K.
 *
 * The form figure is typed in or read off an uploaded PDF and confirmed, never calculated.
 * Every year and every processor sits side by side, including years the app holds no
 * transactions for: those forms are still kept and still shown, because a 1099-K is worth
 * having in one place whether or not there is anything to reconcile it against.
 */
export default function NineNineKPanel() {
  const queryClient = useQueryClient();
  const [year, setYear] = useState("all");
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [fileError, setFileError] = useState("");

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

  const formsSorted = useMemo(
    () =>
      [...forms].sort(
        (a, b) =>
          Number(b.tax_year) - Number(a.tax_year) ||
          String(a.processor).localeCompare(String(b.processor))
      ),
    [forms]
  );

  const yearChoices = useMemo(() => {
    const now = new Date().getFullYear();
    const set = new Set(Array.from({ length: 5 }, (_, i) => String(now - i)));
    forms.forEach((form) => {
      if (form.tax_year) set.add(String(Number(form.tax_year)));
    });
    return [...set].sort((a, b) => Number(b) - Number(a));
  }, [forms]);

  const visibleForms = useMemo(
    () =>
      year === "all"
        ? formsSorted
        : formsSorted.filter((form) => String(form.tax_year) === year),
    [formsSorted, year]
  );

  /** Which years the app actually holds transactions for, so a form is never called wrong. */
  const yearsWithData = useMemo(() => {
    const set = new Set();
    const add = (value) => {
      const parsed = Number(String(value || "").slice(0, 4));
      if (parsed) set.add(parsed);
    };
    etsyOrders.forEach((order) => add(order.sale_date));
    customSales.forEach((sale) => add(sale.date));
    statementLines.forEach((line) => add(line.transaction_date));
    imports.forEach((entry) => add(entry.statement_month));
    return set;
  }, [etsyOrders, customSales, statementLines, imports]);

  const appByYear = useMemo(() => {
    const years = [...new Set(visibleForms.map((form) => Number(form.tax_year)))].filter(Boolean);
    const data = {
      etsyOrders,
      customSales,
      etsyStatementLines: statementLines,
      etsyStatementImports: imports,
      settings,
    };
    const map = {};
    years.forEach((y) => {
      const fd = aggregateFinancials(data, {
        start: new Date(y, 0, 1),
        end: new Date(y, 11, 31),
      });
      const customSquareGross = customSales
        .filter(
          (sale) =>
            String(sale.payment_source || "").toLowerCase() === "square" &&
            String(sale.date || "").startsWith(String(y))
        )
        .reduce((sum, sale) => sum + (Number(sale.gross_sale) || 0), 0);

      map[y] = {
        etsy: fd.grossSalesByChannel?.etsy || 0,
        square: (fd.grossSalesByChannel?.squareInPerson || 0) + customSquareGross,
        etsyRefunds: fd.revenue?.etsyRefunds || 0,
        squareRefunds: fd.revenue?.squareInPersonRefunds || 0,
        total: fd.grossSales || 0,
        taxCollected: fd.salesTaxCollected || 0,
        basisLabel: fd.basisLabel,
      };
    });
    return map;
  }, [visibleForms, etsyOrders, customSales, statementLines, imports, settings]);

  const rows = visibleForms.map((form) => {
    const formYear = Number(form.tax_year);
    const app = appByYear[formYear];
    const hasData = yearsWithData.has(formYear);
    const tracked = form.processor === "etsy" || form.processor === "square";
    // A year with no transactions is not a discrepancy, it is simply not comparable.
    const appGross = tracked && hasData && app ? (form.processor === "etsy" ? app.etsy : app.square) : null;
    const refunds =
      tracked && hasData && app
        ? form.processor === "etsy"
          ? app.etsyRefunds
          : app.squareRefunds
        : 0;
    const formGross = Number(form.gross_proceeds) || 0;
    const difference = appGross === null ? null : formGross - appGross;
    return {
      form,
      formYear,
      hasData,
      tracked,
      appGross,
      formGross,
      refunds,
      difference,
      unexplained: difference === null ? null : difference + refunds,
    };
  });

  const comparable = rows.filter((row) => row.appGross !== null);
  const formTotal = rows.reduce((sum, row) => sum + row.formGross, 0);
  const appTotal = comparable.reduce((sum, row) => sum + row.appGross, 0);
  const differenceTotal = comparable.reduce((sum, row) => sum + row.difference, 0);
  const unexplainedTotal = comparable.reduce((sum, row) => sum + (row.unexplained || 0), 0);
  const noDataYears = [...new Set(rows.filter((row) => !row.hasData).map((row) => row.formYear))].sort();
  const taxCollected = [...new Set(rows.filter((row) => row.hasData).map((row) => row.formYear))].reduce(
    (sum, y) => sum + (appByYear[y]?.taxCollected || 0),
    0
  );
  const basisLabel =
    (year === "all" ? comparable[0] && appByYear[comparable[0].formYear] : appByYear[Number(year)])
      ?.basisLabel || "cash basis";

  const openForm = async (formRecord) => {
    setFileError("");
    try {
      const { signed_url } = await base44.integrations.Core.CreateFileSignedUrl({
        file_uri: formRecord.form_file_uri,
      });
      window.open(signed_url, "_blank", "noopener,noreferrer");
    } catch (err) {
      setFileError(`Could not open ${formRecord.form_file_name || "the form"}: ${err.message}`);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Select value={year} onValueChange={setYear}>
          <SelectTrigger className="w-36">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All years</SelectItem>
            {yearChoices.map((option) => (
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
          <CardTitle className="text-base">Every form on file, by year and processor</CardTitle>
          <CardDescription>
            Etsy does not release 1099-K forms through its API, so each one is uploaded or typed
            here. Download a year from Shop Manager, then Finances, then Legal and tax
            information. Our gross is what buyers paid that processor, including sales tax, before
            fees and refunds, which is how a 1099-K reports it too.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {fileError && (
            <p className="mb-3 rounded-lg bg-amber-50 p-2 text-xs text-amber-900">{fileError}</p>
          )}
          {rows.length === 0 ? (
            <p className="text-sm text-stone-500">
              No 1099-K entered for {year === "all" ? "any year" : year}. Add each processor's form
              to keep it here, including years before the app held any transactions.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-stone-200 text-left">
                    {year === "all" && (
                      <th className="py-2 px-2 font-semibold text-stone-700">Year</th>
                    )}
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
                      {year === "all" && (
                        <td className="py-2 px-2 tabular-nums text-stone-700">{row.formYear}</td>
                      )}
                      <td className="py-2 px-2 text-stone-900">
                        {PROCESSOR_LABEL[row.form.processor] || row.form.processor}
                        {row.form.processor_label ? ` · ${row.form.processor_label}` : ""}
                        {!row.form.received && (
                          <span className="ml-2 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-amber-900">
                            Provisional
                          </span>
                        )}
                        {row.form.gross_proceeds_source === "extracted" && (
                          <span className="ml-2 inline-flex items-center gap-1 rounded bg-blue-100 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-blue-900">
                            <FileText className="w-2.5 h-2.5" /> From PDF
                          </span>
                        )}
                      </td>
                      <td className="py-2 px-2 text-right tabular-nums">{money(row.formGross)}</td>
                      <td className="py-2 px-2 text-right tabular-nums">
                        {row.appGross !== null ? (
                          money(row.appGross)
                        ) : row.tracked ? (
                          <span className="text-stone-500">no app data</span>
                        ) : (
                          <span className="text-stone-500">not tracked</span>
                        )}
                      </td>
                      <td className="py-2 px-2 text-right tabular-nums">
                        {row.difference === null ? "—" : money(row.difference)}
                      </td>
                      <td className="py-2 px-2 text-right tabular-nums text-stone-600">
                        {row.appGross === null ? "—" : money(row.refunds)}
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
                      <td className="py-2 px-2 text-right whitespace-nowrap">
                        {row.form.form_file_uri && (
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => openForm(row.form)}
                            aria-label="View form"
                          >
                            <Eye className="w-3.5 h-3.5" />
                          </Button>
                        )}
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => {
                            setEditing(row.form);
                            setDialogOpen(true);
                          }}
                          aria-label="Edit form"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="border-t-2 border-stone-300 font-semibold">
                    <td className="py-2 px-2" colSpan={year === "all" ? 2 : 1}>
                      Total
                    </td>
                    <td className="py-2 px-2 text-right tabular-nums">{money(formTotal)}</td>
                    <td className="py-2 px-2 text-right tabular-nums">
                      {comparable.length ? money(appTotal) : "—"}
                    </td>
                    <td className="py-2 px-2 text-right tabular-nums">
                      {comparable.length ? money(differenceTotal) : "—"}
                    </td>
                    <td />
                    <td className="py-2 px-2 text-right tabular-nums">
                      {comparable.length ? money(unexplainedTotal) : "—"}
                    </td>
                    <td />
                  </tr>
                </tfoot>
              </table>
            </div>
          )}
          {comparable.length > 0 && comparable.length < rows.length && (
            <p className="pt-2 text-xs text-stone-500">
              Totals of our gross and the differences cover only the {comparable.length} form
              {comparable.length === 1 ? "" : "s"} the app has transactions for.
            </p>
          )}
        </CardContent>
      </Card>

      {rows.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">What explains a difference</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-sm text-stone-700">
            {comparable.length === 0 ? (
              <p className="flex items-start gap-2 text-stone-700">
                <CheckCircle2 className="w-4 h-4 mt-0.5 shrink-0 text-stone-500" />
                These forms are kept as a record. The app holds no transactions for{" "}
                {noDataYears.length ? noDataYears.join(", ") : "these years"}, so there is nothing
                to reconcile them against, and nothing is wrong. The figures are still here for
                your preparer.
              </p>
            ) : Math.abs(unexplainedTotal) <= 0.5 ? (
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

            {comparable.length > 0 && (
              <>
                <ul className="list-disc pl-6 space-y-1">
                  <li>
                    Refunds the form has already netted off. Shown per processor above; this is the
                    first thing to check.
                  </li>
                  <li>
                    Sales tax. Ours includes the {money(taxCollected)} collected in the year
                    {comparable.length === 1 ? "" : "s"} shown. If a form excludes sales tax, the
                    difference will equal that figure.
                  </li>
                  <li>
                    Payments posted either side of the year end. Ours are counted when they posted
                    to the payment account, so a payment on 31 December that posts on 2 January sits
                    in the next year.
                  </li>
                  <li>
                    Sales the app never saw. A processor that is not imported cannot appear in our
                    gross, and will show as a difference against its form.
                  </li>
                </ul>
                {noDataYears.length > 0 && (
                  <p className="text-xs text-stone-600">
                    Forms for {noDataYears.join(", ")} are excluded from this comparison, because
                    the app holds no transactions for those years. They are kept as a record only.
                  </p>
                )}
                <p className="text-xs text-stone-500 pt-1">
                  These figures are on {basisLabel}. Nothing here is calculated from a form; each
                  form figure is exactly what you typed or confirmed from the PDF.
                </p>
              </>
            )}
          </CardContent>
        </Card>
      )}

      <Form1099Dialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        record={editing}
        defaultYear={year === "all" ? new Date().getFullYear() : Number(year)}
        existingForms={forms}
        onSaved={() => queryClient.invalidateQueries({ queryKey: ["forms-1099k"] })}
      />
    </div>
  );
}