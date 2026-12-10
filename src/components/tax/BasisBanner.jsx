import React from "react";
import { Info } from "lucide-react";
import { BASIS_RULE, OPERATIONAL_VIEW_NOTE } from "@/lib/accountingBasis";

/**
 * The basis, stated plainly wherever a financial figure is shown, so nobody has to
 * guess which basis a number is kept on.
 */
export default function BasisBanner({ basis = "cash", basisLabel }) {
  return (
    <div className="rounded-xl border border-stone-200 bg-stone-50 px-4 py-3">
      <div className="flex items-start gap-2">
        <Info className="w-4 h-4 mt-0.5 shrink-0 text-stone-500" />
        <div>
          <p className="text-sm font-semibold text-stone-900">
            {basisLabel || "Cash basis"} · the basis these books are kept on
          </p>
          <p className="text-xs text-stone-700 mt-0.5">{BASIS_RULE[basis] || BASIS_RULE.cash}</p>
          <p className="text-xs text-stone-500 mt-1">{OPERATIONAL_VIEW_NOTE}</p>
        </div>
      </div>
    </div>
  );
}