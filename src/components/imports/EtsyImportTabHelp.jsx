import React from "react";

// Short, exact "where to get this file on Etsy" block shown above each tab of
// the Import Etsy Data dialog.
export default function EtsyImportTabHelp({ title, steps, note }) {
  return (
    <div className="rounded-lg border border-stone-200 bg-stone-50 p-3 text-xs text-stone-600">
      <p className="font-semibold text-stone-700">{title}</p>
      <ol className="list-decimal list-inside space-y-1 mt-1.5">
        {steps.map((step, i) => (
          <li key={i}>{step}</li>
        ))}
      </ol>
      {note && <p className="mt-2 text-stone-500">{note}</p>}
    </div>
  );
}