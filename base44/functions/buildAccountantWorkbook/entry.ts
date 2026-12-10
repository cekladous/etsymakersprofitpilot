import { createClientFromRequest } from 'npm:@base44/sdk@0.8.31';
import { requireUser } from '../../shared/authGate.ts';
import { getEntitlements, reportRangeStart } from '../../shared/subscriptionGuard.ts';
import { buildRows, buildSheets } from '../../shared/accountantWorkbook.ts';

const toBase64 = (bytes: Uint8Array) => {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk) as any);
  }
  return btoa(binary);
};

// Reads every record for the seller in one bounded call, the same shape the app's
// ledger sync uses. If a seller ever exceeds the ceiling the workbook says so on
// the summary sheet rather than quietly reporting a partial figure.
const MAX_ROWS = 20000;

async function fetchAll(entity: any, query: any, sort: string) {
  const res: any = await entity.filter(query, sort, MAX_ROWS);
  const items = Array.isArray(res) ? res : res?.items || [];
  return { items, truncated: items.length >= MAX_ROWS };
}

Deno.serve(async (req) => {
  try {
    const base44 = createClientFromRequest(req);
    const { user, response } = await requireUser(base44);
    if (response) return response;

    const payload = await req.json().catch(() => ({}));
    const startYear = Number(payload.startYear);
    const endYear = Number(payload.endYear);
    const asJson = payload.encoding === 'base64';

    if (!Number.isFinite(startYear) || !Number.isFinite(endYear) || startYear > endYear) {
      return Response.json({ error: 'Choose a valid year range.' }, { status: 400 });
    }

    // Same entitlement rules as the existing report export.
    const { features } = await getEntitlements(base44, user);
    const earliest = reportRangeStart(features);
    if (earliest && new Date(startYear, 0, 1) < earliest) {
      return Response.json({
        error: `Your plan includes the last ${features.reportMonths} months of reports. Upgrade to export older periods.`,
        code: 'report_range_limit',
      }, { status: 403 });
    }
    if (!features.reportCsvExport) {
      return Response.json({
        error: 'The accountant workbook requires the Maker Pro plan.',
        code: 'csv_export_not_entitled',
      }, { status: 403 });
    }

    const owner = { owner_user_id: user.id };
    const fetched = await Promise.all([
      fetchAll(base44.entities.EtsyOrder, owner, '-sale_date'),
      fetchAll(base44.entities.CustomSale, owner, '-date'),
      fetchAll(base44.entities.BusinessExpense, owner, '-date'),
      fetchAll(base44.entities.MaterialPurchase, owner, '-purchase_date'),
      fetchAll(base44.entities.OrderFee, owner, '-created_date'),
      fetchAll(base44.entities.EtsyStatementLine, owner, '-transaction_date'),
      fetchAll(base44.entities.EtsyStatementImport, owner, '-created_date'),
      fetchAll(base44.entities.Expense, owner, '-date'),
      fetchAll(base44.entities.Tax1099K, owner, '-tax_year'),
      fetchAll(base44.entities.SquareConnection, owner, '-created_date'),
      fetchAll(base44.entities.SalesTaxRemittance, owner, '-period_month'),
    ]);
    const [
      etsyOrders, customSales, businessExpenses, materialPurchases, orderFees,
      statementLines, statementImports, legacyExpenses, tax1099k,
      squareConnections, salesTaxRemittances,
    ] = fetched.map((r) => r.items);
    const truncatedCount = fetched.filter((r) => r.truncated).length;
    const userSettings = await base44.entities.Settings.filter({ owner_user_id: user.id });

    const settings = userSettings[0] || {};
    const basis = settings.accounting_basis === 'accrual' ? 'accrual' : 'cash';

    const rows = buildRows({
      etsyOrders, customSales, businessExpenses, materialPurchases, orderFees,
      statementLines, statementImports, legacyExpenses,
    });

    const years: string[] = [];
    for (let y = startYear; y <= endYear; y++) years.push(String(y));



    const { sheets } = buildSheets(rows, {
      businessName: settings.business_name || 'My business',
      basisLabel: basis === 'accrual' ? 'Accrual basis' : 'Cash basis',
      basisRule: basis === 'accrual'
        ? 'Revenue is recognised on the date of sale. Fees and refunds are matched to the sale they belong to, and expenses are recognised on the date recorded.'
        : 'Revenue is recognised when the buyer payment posts, fees when Etsy charges them, refunds when they post, and expenses when they are paid.',
      rangeLabel: startYear === endYear ? String(startYear) : `${startYear} to ${endYear}`,
      years,
      tax1099k,
      squareConnections,
      customSales,
      salesTaxRemittances,
      truncatedCount,
      generatedOn: new Date().toISOString().slice(0, 10),
    });

    const { utils, write } = await import('npm:@e965/xlsx@0.20.3');

    const book: Record<string, any> = {};
    const names: string[] = [];
    for (const [name, aoa] of Object.entries(sheets)) {
      book[name] = utils.aoa_to_sheet(aoa as any);
      names.push(name);
    }

    // Column widths so the file opens readable rather than as a wall of ####.
    for (const name of names) {
      const aoa = (sheets as any)[name] as any[][];
      const widths: number[] = [];
      for (const row of aoa.slice(0, 400)) {
        row.forEach((cell, i) => {
          const len = String(cell ?? '').length;
          widths[i] = Math.max(widths[i] || 10, Math.min(60, len + 2));
        });
      }
      book[name]['!cols'] = widths.map((w) => ({ wch: w }));
    }

    const workbook = { Sheets: book, SheetNames: names };
    const buffer = write(workbook, { bookType: 'xlsx', type: 'array' });
    const mime = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
    const filename = `accountant-workbook-${startYear}-${endYear}.xlsx`;

    if (asJson) {
      return Response.json({
        filename,
        mime,
        base64: toBase64(new Uint8Array(buffer)),
        sheets: names,
      });
    }

    return new Response(buffer, {
      status: 200,
      headers: {
        'Content-Type': mime,
        'Content-Disposition': `attachment; filename="${filename}"`,
      },
    });
  } catch (error) {
    console.error('Workbook error:', error);
    return Response.json({ error: error.message }, { status: 500 });
  }
});