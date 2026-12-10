import React, { useEffect, useState } from 'react';
import { base44 } from '@/api/base44Client';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { History, ChevronDown, ChevronUp, AlertTriangle } from 'lucide-react';
import { format } from 'date-fns';

/**
 * Import history for every import screen.
 *
 * Two entities record imports: EtsyStatementImport (statements, deposits, the API
 * ledger) and OrderImportBatch (every other importer). This panel merges them into
 * one timeline so a seller can see what was last uploaded, when, and which month it
 * covered, then open the full history instead of only the most recent row.
 */

const KIND_LABEL = {
  statement: 'Monthly statement',
  orders: 'Sold orders report',
  deposits: 'Payment deposits',
  payment_account: 'Payment account',
  platform_sales: 'Platform sales',
  expenses: 'Expense statement',
  inventory: 'Inventory',
  products: 'Products',
  ledger: 'Etsy ledger',
  square: 'Square transactions',
  shopify: 'Shopify sales',
  squarespace: 'Squarespace sales',
};

const monthKey = (d) => {
  if (!d) return null;
  const s = String(d);
  if (/^\d{4}-\d{2}$/.test(s)) return s;
  const dt = new Date(s);
  if (isNaN(dt)) return null;
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}`;
};

const monthLabel = (key) => {
  if (!key) return 'Month not recorded';
  const [y, m] = key.split('-').map(Number);
  return format(new Date(y, m - 1, 1), 'MMMM yyyy');
};

const statusTone = (status) => {
  if (status === 'failed') return 'bg-red-100 text-red-800';
  if (status === 'partial') return 'bg-amber-100 text-amber-900';
  if (status === 'replaced') return 'bg-stone-100 text-stone-800';
  return 'bg-emerald-100 text-emerald-800';
};

export default function ImportHistoryPanel({ kinds = null, className = '' }) {
  const [entries, setEntries] = useState(null);
  const [expanded, setExpanded] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const [statementRows, batchRows] = await Promise.all([
          base44.entities.EtsyStatementImport.list('-created_date'),
          base44.entities.OrderImportBatch.list('-created_date'),
        ]);
        const statements = (statementRows || []).slice(0, 200);
        const batches = (batchRows || []).slice(0, 200);
        if (!alive) return;

        const fromStatements = (statements || []).map((s) => ({
          id: s.id,
          kind: s.source === 'etsy_api_ledger' ? 'ledger' : 'statement',
          month: monthKey(s.statement_month) || monthKey(s.imported_at) || monthKey(s.created_date),
          at: s.imported_at || s.created_date,
          file: s.file_name,
          detail: [s.orders_count ? `${s.orders_count} orders` : null, s.fees_count ? `${s.fees_count} fee lines` : null]
            .filter(Boolean)
            .join(' · '),
          status: s.status,
        }));

        const fromBatches = (batches || []).map((b) => ({
          id: b.id,
          kind: b.channel || 'orders',
          month: monthKey(b.covered_month) || monthKey(b.imported_at) || monthKey(b.created_date),
          at: b.imported_at || b.created_date,
          file: b.source_file_name,
          detail: b.row_count != null ? `${b.row_count} ${b.row_count === 1 ? 'row' : 'rows'}` : '',
          status: b.status,
        }));

        let all = [...fromStatements, ...fromBatches].filter((e) => e.at);
        if (kinds) all = all.filter((e) => kinds.includes(e.kind));
        all.sort((a, b) => new Date(b.at) - new Date(a.at));
        setEntries(all);
      } catch (e) {
        if (alive) setError('Could not load your import history.');
      }
    })();
    return () => { alive = false; };
  }, []);

  if (error) return <p className={`text-xs text-red-600 ${className}`}>{error}</p>;
  if (!entries) return <div className={`h-10 rounded-lg bg-stone-100 animate-pulse ${className}`} />;
  if (!entries.length) return null;

  const last = entries[0];
  const months = [...new Set(entries.map((e) => e.month).filter(Boolean))].sort().reverse();

  return (
    <div className={`rounded-lg border border-stone-200 bg-stone-50 p-3 ${className}`}>
      <div className="flex items-start gap-2">
        <History className="w-4 h-4 mt-0.5 text-stone-500 flex-shrink-0" />
        <div className="min-w-0 flex-1">
          <p className="text-sm text-stone-900">
            <span className="font-semibold">Last import:</span>{' '}
            {KIND_LABEL[last.kind] || last.kind} for {monthLabel(last.month)}
          </p>
          <p className="text-xs text-stone-600 mt-0.5">
            {format(new Date(last.at), 'MMM d, yyyy · h:mm a')}
            {last.file ? ` · ${last.file}` : ''}
            {last.detail ? ` · ${last.detail}` : ''}
          </p>
          {months.length > 0 && (
            <p className="text-xs text-stone-600 mt-1">
              Months on file: {months.slice(0, 12).map((m) => monthLabel(m)).join(', ')}
            </p>
          )}
        </div>
        {entries.length > 1 && (
          <Button variant="ghost" size="sm" className="flex-shrink-0" onClick={() => setExpanded((v) => !v)}>
            {expanded ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
            <span className="ml-1 text-xs">{expanded ? 'Hide' : `All ${entries.length}`}</span>
          </Button>
        )}
      </div>

      {expanded && (
        <div className="mt-3 border-t border-stone-200 pt-2 max-h-56 overflow-y-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="text-stone-500 text-left">
                <th className="font-medium py-1 pr-2">Imported</th>
                <th className="font-medium py-1 pr-2">Month covered</th>
                <th className="font-medium py-1 pr-2">What</th>
                <th className="font-medium py-1">File</th>
              </tr>
            </thead>
            <tbody>
              {entries.map((e) => (
                <tr key={`${e.kind}-${e.id}`} className="border-t border-stone-200 align-top">
                  <td className="py-1.5 pr-2 text-stone-700 whitespace-nowrap">
                    {format(new Date(e.at), 'MMM d, yyyy')}
                    <span className="block text-stone-500">{format(new Date(e.at), 'h:mm a')}</span>
                  </td>
                  <td className="py-1.5 pr-2 text-stone-700 whitespace-nowrap">{monthLabel(e.month)}</td>
                  <td className="py-1.5 pr-2 text-stone-700">
                    <span className="inline-flex items-center gap-1.5">
                      {KIND_LABEL[e.kind] || e.kind}
                      {e.status && e.status !== 'success' && (
                        <Badge className={`${statusTone(e.status)} text-[10px] px-1.5 py-0`}>
                          {e.status === 'partial' && <AlertTriangle className="w-2.5 h-2.5 mr-0.5" />}
                          {e.status}
                        </Badge>
                      )}
                    </span>
                    {e.detail && <span className="block text-stone-500">{e.detail}</span>}
                  </td>
                  <td className="py-1.5 text-stone-600 break-all">{e.file || '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}