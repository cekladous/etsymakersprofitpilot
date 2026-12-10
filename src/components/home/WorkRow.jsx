import React from "react";
import { Package, Receipt, FileText, Layers, Truck, Check } from "lucide-react";
import { Button } from "@/components/ui/button";

const ICONS = {
  order: Package,
  invoice: Receipt,
  quote: FileText,
  material: Layers,
  shipped: Truck,
};

const BADGE_TONES = {
  rose: "bg-rose-100 text-rose-700",
  amber: "bg-amber-100 text-amber-800",
  emerald: "bg-emerald-100 text-emerald-700",
  stone: "bg-stone-100 text-stone-600",
};

// Only a date that has actually passed, or one that lands today, raises its voice.
const DATE_TONES = {
  overdue: "text-rose-600 font-medium",
  today: "text-amber-700 font-medium",
};

const money = (value) =>
  `$${(Number(value) || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/**
 * One line of the work list: what it is, who it is for, when it is due in plain
 * words, what it is worth, and its state. The row opens the record; the one
 * obvious action (mark shipped) sits inline without opening anything.
 */
export default function WorkRow({ item, onOpen, onShip, shipping = false }) {
  const Icon = ICONS[item.kind] || Package;
  const urgent = item.badgeTone === "rose";

  const open = () => onOpen(item);
  const onKeyDown = (event) => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      open();
    }
  };

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={open}
      onKeyDown={onKeyDown}
      className="w-full cursor-pointer px-4 py-3.5 text-left transition-colors hover:bg-stone-50 focus:outline-none focus-visible:bg-stone-50"
    >
      <div className="flex items-start gap-3">
        <span
          className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${
            urgent ? "bg-rose-50 text-rose-600" : "bg-stone-100 text-stone-500"
          }`}
        >
          <Icon className="h-4 w-4" />
        </span>

        <div className="min-w-0 flex-1">
          <div className="flex items-baseline justify-between gap-3">
            <p className="truncate text-sm font-medium text-stone-900">{item.title}</p>
            {item.value != null && (
              <span className="shrink-0 text-sm font-medium tabular-nums text-stone-700">
                {money(item.value)}
              </span>
            )}
          </div>

          <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1.5">
            <span className="truncate text-xs text-stone-500">{item.who}</span>
            <span className="text-xs text-stone-300">·</span>
            <span className={`text-xs ${DATE_TONES[item.state] || "text-stone-500"}`}>{item.dateText}</span>

            <span
              className={`ml-auto rounded-full px-2 py-0.5 text-[11px] font-medium ${
                BADGE_TONES[item.badgeTone] || BADGE_TONES.stone
              }`}
            >
              {item.badgeLabel}
            </span>

            {item.action === "ship" && (
              <Button
                size="sm"
                variant="outline"
                disabled={shipping}
                onClick={(event) => {
                  event.stopPropagation();
                  onShip(item);
                }}
                className="h-7 gap-1 rounded-full border-stone-200 px-2.5 text-xs text-stone-600 hover:text-stone-900"
              >
                <Check className="h-3.5 w-3.5" />
                Shipped
              </Button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}