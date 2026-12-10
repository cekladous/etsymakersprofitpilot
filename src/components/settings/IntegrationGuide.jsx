import React from 'react';
import { ChevronRight } from 'lucide-react';

/**
 * The plain-language explanation that sits at the point of use for every
 * connection: what it does, what the seller gets, and exactly what will happen
 * when they click connect. Written for someone who has never opened a developer
 * console, so no API, scope or token language.
 */
export default function IntegrationGuide({ summary, gives = [], steps = [], trouble, note, className = '' }) {
  return (
    <div className={`rounded-lg border border-stone-200 bg-stone-50 p-3 space-y-3 ${className}`}>
      <div>
        <p className="text-[11px] font-semibold uppercase tracking-wide text-stone-500">What this does</p>
        <p className="text-sm text-stone-700 mt-1 leading-relaxed">{summary}</p>
      </div>

      {gives.length > 0 && (
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-wide text-stone-500">What you get</p>
          <ul className="mt-1 space-y-1">
            {gives.map((item, i) => (
              <li key={i} className="flex items-start gap-1.5 text-sm text-stone-700">
                <ChevronRight className="w-3.5 h-3.5 mt-0.5 flex-shrink-0 text-stone-400" />
                <span>{item}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {steps.length > 0 && (
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-wide text-stone-500">How to connect</p>
          <ol className="mt-1 space-y-1.5">
            {steps.map((step, i) => (
              <li key={i} className="flex items-start gap-2 text-sm text-stone-700">
                <span className="mt-0.5 w-4 h-4 flex-shrink-0 rounded-full bg-stone-200 text-stone-700 text-[11px] font-semibold flex items-center justify-center">
                  {i + 1}
                </span>
                <span>{step}</span>
              </li>
            ))}
          </ol>
        </div>
      )}

      {note && <p className="text-xs text-stone-600">{note}</p>}

      {trouble && (
        <details className="group">
          <summary className="cursor-pointer text-xs font-semibold text-stone-700 hover:text-stone-900">
            If something goes wrong
          </summary>
          <div className="mt-2 space-y-2 text-xs text-stone-600">{trouble}</div>
        </details>
      )}
    </div>
  );
}