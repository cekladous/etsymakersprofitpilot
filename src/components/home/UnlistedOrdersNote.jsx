import React from "react";
import { Link } from "react-router-dom";
import { createPageUrl } from "@/utils";

const money = (value) =>
  `$${(Number(value) || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const shortDate = (iso) => {
  if (!iso) return "No date";
  const date = new Date(`${String(iso).slice(0, 10)}T00:00:00`);
  if (Number.isNaN(date.getTime())) return String(iso).slice(0, 10);
  return date.toLocaleDateString("en-US", { month: "short", day: "numeric" });
};

/**
 * Orders that came in from a statement with no ship-by date and no item name.
 * They are not work the app can schedule, so they stay out of To do, but they
 * are listed here rather than dropped, so a real unshipped order cannot vanish.
 */
export default function UnlistedOrdersNote({ unlisted }) {
  if (!unlisted || !unlisted.count) return null;

  return (
    <div className="mt-3 rounded-xl border border-dashed border-stone-200 bg-stone-50/70 px-4 py-3">
      <p className="text-xs font-medium text-stone-600">
        Not counted above · {unlisted.count} statement orders with no ship-by date · {money(unlisted.total)}
      </p>
      <p className="mt-1 text-xs leading-relaxed text-stone-500">
        These arrived from a statement import, so the app cannot tell whether they shipped. They are left out of To
        do, not hidden.
      </p>
      <ul className="mt-2 divide-y divide-stone-200/70 border-t border-stone-200/70">
        {unlisted.rows.map((row) => (
          <li key={row.id} className="flex items-center justify-between gap-3 py-1.5 text-xs">
            <span className="truncate text-stone-600">
              Order #{row.orderId} · {shortDate(row.saleDate)}
            </span>
            <span className="shrink-0 font-medium tabular-nums text-stone-700">{money(row.total)}</span>
          </li>
        ))}
      </ul>
      <Link
        to={createPageUrl("Orders")}
        className="mt-2 inline-block text-xs font-medium text-emerald-700 hover:underline"
      >
        Open Etsy Sales
      </Link>
    </div>
  );
}