import React, { useEffect } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { base44 } from '@/api/base44Client';
import { format } from 'date-fns';
import { CalendarRange, AlertTriangle, CheckCircle2, RefreshCw, Upload } from 'lucide-react';
import {
  IMPORT_SOURCES,
  batchToEntry,
  evaluateSource,
  gapSentence,
  lastCompleteMonth,
  monthKey,
  monthLabel,
  runsLabel,
  statementToEntry,
} from '@/lib/importCoverage';

/**
 * "Where have I got to, and what is still missing" for every import surface.
 *
 * It reads the import log (both entities that record imports) and answers three things
 * per source: what was last loaded, which period that covered, and which months between
 * the start of the books and now have no import at all. Months that were imported and
 * simply had no transactions are never reported as missing.
 */

const earliestDate = async (entityName, field) => {
  const page = await base44.entities[entityName].list({ sort: field, limit: 1 });
  const first = page?.items?.[0] || (Array.isArray(page) ? page[0] : null);
  return first?.[field] || null;
};

/**
 * These lookups only enrich the answer. If one of them fails, the panel must still say
 * what it does know rather than sit on a spinner, so each is allowed to come back empty.
 */
const optional = (promise, fallback = null) => promise.catch(() => fallback);

const loadCoverage = async () => {
  const [batches, statements, etsyConnections, squareConnections, firstExpense, firstOrder, firstSale] =
    await Promise.all([
      optional(base44.entities.OrderImportBatch.list('-created_date'), []),
      optional(base44.entities.EtsyStatementImport.list('-created_date'), []),
      optional(base44.entities.EtsyConnection.list(), []),
      optional(base44.entities.SquareConnection.list(), []),
      optional(earliestDate('BusinessExpense', 'date')),
      optional(earliestDate('EtsyOrder', 'sale_date')),
      optional(earliestDate('CustomSale', 'date')),
    ]);

  const entries = [
    ...(batches || []).map(batchToEntry),
    ...(statements || []).map(statementToEntry),
  ].filter((entry) => entry.at);

  return {
    entries,
    connections: {
      etsy: (etsyConnections || [])[0] || null,
      square: (squareConnections || [])[0] || null,
    },
    anchorMonth:
      [firstExpense, firstOrder, firstSale, ...entries.map((e) => e.from)]
        .map(monthKey)
        .filter(Boolean)
        .sort()[0] || null,
    endMonth: lastCompleteMonth(new Date()),
  };
};

const periodLabel = (entry) => {
  if (!entry) return '';
  const from = entry.from || entry.to;
  const to = entry.to || entry.from;
  if (!from) return 'a period the file did not record';
  if (from === to) return monthLabel(from);
  return `${monthLabel(from)} through ${monthLabel(to)}`;
};

const STATUS = {
  gap: { label: 'Months missing', className: 'bg-amber-100 text-amber-900 border-amber-200', Icon: AlertTriangle },
  current: { label: 'Up to date', className: 'bg-emerald-100 text-emerald-800 border-emerald-200', Icon: CheckCircle2 },
  synced: { label: 'Syncing', className: 'bg-blue-100 text-blue-800 border-blue-200', Icon: RefreshCw },
  none: { label: 'Not started', className: 'bg-stone-100 text-stone-700 border-stone-200', Icon: Upload },
};

function SourceRow({ result, compact }) {
  const { def, last, status } = result;
  const tone = STATUS[status] || STATUS.none;
  const { Icon } = tone;

  return (
    <div className={compact ? 'px-3 py-2.5' : 'px-4 py-3'}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-sm font-medium text-stone-900">{def.label}</p>
          {last ? (
            <p className="text-xs text-stone-600 mt-0.5">
              Last loaded {last.file ? <span className="font-medium">{last.file}</span> : 'a file'} on{' '}
              {format(new Date(last.at), 'MMM d, yyyy')}, covering {periodLabel(last)}
            </p>
          ) : (
            <p className="text-xs text-stone-600 mt-0.5">
              {status === 'synced' ? 'No file uploaded, and none needed.' : 'Nothing uploaded yet.'}
            </p>
          )}
          {status === 'synced' && result.syncAt && (
            <p className="text-xs text-stone-600 mt-0.5">
              Connected and loading on its own. Last sync {format(new Date(result.syncAt), 'MMM d, yyyy')}.
            </p>
          )}
        </div>
        <span
          className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium whitespace-nowrap flex-shrink-0 ${tone.className}`}
        >
          <Icon className="w-3 h-3" />
          {tone.label}
        </span>
      </div>

      {status === 'gap' && (
        <div className="mt-2 rounded-lg border border-amber-200 bg-amber-50 p-3">
          <p className="text-xs font-semibold text-amber-900">
            Missing {runsLabel(result.runs)}
            {result.missing.length > 1 ? ` (${result.missing.length} months)` : ''}
          </p>
          <p className="text-xs text-amber-900 mt-1">{gapSentence(result)}</p>
          <p className="text-xs text-amber-800 mt-1.5">{def.action}</p>
        </div>
      )}

      {status === 'none' && def.required && (
        <p className="text-xs text-stone-600 mt-1.5">{def.action}</p>
      )}
    </div>
  );
}

export default function ImportCoveragePanel({ sources = ['expenses'], className = '', compact = false }) {
  const queryClient = useQueryClient();

  const { data } = useQuery({
    queryKey: ['import-coverage'],
    queryFn: loadCoverage,
    staleTime: 30 * 1000,
  });

  // A finished import must update this panel without the seller reloading the page.
  useEffect(() => {
    const refresh = () => queryClient.invalidateQueries({ queryKey: ['import-coverage'] });
    const unsubscribers = [
      base44.entities.OrderImportBatch.subscribe(refresh),
      base44.entities.EtsyStatementImport.subscribe(refresh),
    ];
    return () => unsubscribers.forEach((unsubscribe) => unsubscribe && unsubscribe());
  }, [queryClient]);

  if (!data) {
    return <div className={`h-16 rounded-xl border border-stone-200 bg-stone-100 animate-pulse ${className}`} />;
  }

  const defs = sources.map((id) => IMPORT_SOURCES[id]).filter(Boolean);
  const results = defs.map((def) =>
    evaluateSource(def, {
      entries: data.entries.filter((entry) => def.kinds.includes(entry.kind)),
      anchorMonth: data.anchorMonth,
      endMonth: data.endMonth,
      connection: def.connection ? data.connections[def.connection] : null,
    })
  );

  if (!results.length) return null;

  const gapCount = results.filter((result) => result.status === 'gap').length;

  return (
    <div className={`rounded-xl border border-stone-200 bg-white overflow-hidden ${className}`}>
      <div className="px-4 py-3 border-b border-stone-200 bg-stone-50 flex items-center gap-2">
        <CalendarRange className="w-4 h-4 text-stone-600 flex-shrink-0" />
        <p className="text-sm font-semibold text-stone-900">
          What you have loaded, and what is missing
        </p>
        {gapCount > 0 && (
          <span className="ml-auto text-[11px] font-medium text-amber-900 bg-amber-100 border border-amber-200 rounded-full px-2 py-0.5 whitespace-nowrap">
            {gapCount} with gaps
          </span>
        )}
      </div>

      <div className="divide-y divide-stone-100">
        {results.map((result) => (
          <SourceRow key={result.def.id} result={result} compact={compact} />
        ))}
      </div>

      <p className="px-4 py-2 text-[11px] leading-relaxed text-stone-500 border-t border-stone-200 bg-stone-50">
        Months are only counted as missing when no import covered them. A month that was
        imported and simply had no activity is not flagged, because nothing is actually absent
        from it. A month nobody uploaded looks identical to a quiet one, which is how a gap
        goes unnoticed.
      </p>
    </div>
  );
}