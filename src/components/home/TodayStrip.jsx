import React from "react";
import { Truck, Clock, Wallet, ChevronRight } from "lucide-react";

const money = (value) =>
  `$${(Number(value) || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const ICON_TONES = {
  rose: "bg-rose-50 text-rose-600",
  amber: "bg-amber-50 text-amber-600",
  plain: "bg-stone-100 text-stone-500",
  calm: "bg-stone-100 text-stone-400",
};

const VALUE_TONES = {
  rose: "text-rose-700",
  amber: "text-amber-800",
  plain: "text-stone-900",
  calm: "text-stone-500 font-medium",
};

function Chip({ icon: Icon, label, value, tone, onClick }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex w-full items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-stone-50"
    >
      <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${ICON_TONES[tone] || ICON_TONES.calm}`}>
        <Icon className="h-4 w-4" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-[11px] uppercase tracking-wide text-stone-400">{label}</span>
        <span className={`block truncate text-sm font-semibold ${VALUE_TONES[tone] || "text-stone-900"}`}>{value}</span>
      </span>
      <ChevronRight className="h-4 w-4 shrink-0 text-stone-300" />
    </button>
  );
}

/**
 * The only three things that are genuinely about today, as one quiet strip
 * rather than cards. Each one opens the filtered view of the list below.
 */
export default function TodayStrip({ nextDue, overdue, owedTotal, loading, onSelect }) {
  // While the records are still loading the strip must not claim anything is
  // clear: an empty load and a settled account look identical until it lands.
  const pending = loading ? "Loading…" : null;

  return (
    <div className="mt-5 grid grid-cols-1 divide-y divide-stone-100 overflow-hidden rounded-xl border border-stone-200 bg-white shadow-sm sm:grid-cols-3 sm:divide-x sm:divide-y-0">
      <Chip
        icon={Truck}
        label="Next due"
        value={pending || (nextDue ? `${nextDue.when} · ${nextDue.title}` : "Nothing due")}
        tone={
          loading
            ? "calm"
            : nextDue
              ? nextDue.state === "overdue"
                ? "rose"
                : nextDue.state === "today"
                  ? "amber"
                  : "plain"
              : "calm"
        }
        onClick={() => onSelect(nextDue ? nextDue.state : "todo")}
      />
      <Chip
        icon={Clock}
        label="Overdue"
        value={pending || (overdue > 0 ? `${overdue} ${overdue === 1 ? "item" : "items"}` : "Nothing overdue")}
        tone={!loading && overdue > 0 ? "rose" : "calm"}
        onClick={() => onSelect("overdue")}
      />
      <Chip
        icon={Wallet}
        label="Money outstanding"
        value={pending || (owedTotal > 0 ? money(owedTotal) : "All settled")}
        tone={!loading && owedTotal > 0 ? "amber" : "calm"}
        onClick={() => onSelect("owed")}
      />
    </div>
  );
}