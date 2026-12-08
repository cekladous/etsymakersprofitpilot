import React from "react";
import { useQuery } from "@tanstack/react-query";
import { base44 } from "@/api/base44Client";
import { useAuth } from "@/components/auth/AuthProvider";
import { CreditCard, Info } from "lucide-react";
import { isSquareInPersonOrder } from "@/components/shared/channelUtils";

const round2 = (value) => Math.round((Number(value) || 0) * 100) / 100;
const money = (value) =>
  `$${(Number(value) || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/**
 * Shows what Square actually charged for card processing on this seller's
 * in-person sales against the handling fees Square itself recorded.
 *
 * Nothing here is a rate the app applies: the handling amount always comes from
 * the Square order's service charges, or from a manual entry on a direct sale.
 */
export default function HandlingFeeSettings({ inpersonPercent, inpersonFixed }) {
  const { user } = useAuth();

  const { data: orders = [] } = useQuery({
    queryKey: ["handling-fee-orders", user?.id],
    enabled: !!user,
    queryFn: async () => {
      const page = await base44.entities.EtsyOrder.filter(
        { owner_user_id: user.id },
        { sort: "-sale_date", limit: 1000 }
      );
      return page?.items || [];
    },
  });

  const rate = (Number.isFinite(Number(inpersonPercent)) ? Number(inpersonPercent) : 2.6) / 100;
  const fixed = Number.isFinite(Number(inpersonFixed)) ? Number(inpersonFixed) : 0.15;

  const stats = orders
    .filter((o) => !o.superseded && isSquareInPersonOrder(o))
    .reduce(
      (acc, order) => {
        const total = round2(order.order_total);
        if (total <= 0) return acc;
        const paid = round2(order.square_payment_amount);
        // A split payment (deposit + balance) is two Square transactions, so the
        // fixed fee lands twice. Mirror that instead of assuming one charge.
        const transactions = paid > 0 && paid < total - 0.005 ? [paid, total - paid] : [total];
        const cost = transactions.reduce((sum, amount) => sum + round2(amount * rate + fixed), 0);
        acc.collected = round2(acc.collected + total);
        acc.cost = round2(acc.cost + cost);
        acc.handling = round2(acc.handling + round2(order.handling_fee));
        acc.count += 1;
        return acc;
      },
      { collected: 0, cost: 0, handling: 0, count: 0 }
    );

  const effectiveRate = stats.collected > 0 ? (stats.cost / stats.collected) * 100 : 0;
  const gap = round2(stats.handling - stats.cost);

  return (
    <div className="bg-gradient-to-br from-emerald-50 to-white p-4 rounded-lg border border-emerald-100 space-y-4">
      <div>
        <h4 className="font-semibold text-stone-900 flex items-center gap-2">
          <CreditCard className="w-4 h-4 text-emerald-600" />
          Handling Fees vs Square Processing Cost
        </h4>
        <p className="text-xs text-stone-600 mt-1">
          Handling fees are never calculated here. When Square imports a payment, the fee Square
          recorded on that order is stored as-is and counts as revenue; when Square shows no such
          line, no fee is stored. A direct sale can carry one typed in by hand.
        </p>
      </div>

      <div className="rounded-lg border border-stone-200 bg-white p-3">
        {stats.count === 0 ? (
          <p className="text-xs text-stone-500">
            No in-person Square sales yet. Once you have some, this panel compares what Square
            charged you against the handling fees Square recorded.
          </p>
        ) : (
          <div className="space-y-1.5 text-sm">
            <div className="text-xs font-medium text-stone-500 uppercase tracking-wide">
              Across {stats.count} in-person Square order{stats.count === 1 ? "" : "s"}
            </div>
            <div className="flex justify-between">
              <span className="text-stone-600">Collected</span>
              <span className="font-semibold text-stone-900">{money(stats.collected)}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-stone-600">Square processing cost</span>
              <span className="font-semibold text-rose-600">{money(stats.cost)}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-stone-600">Handling fees recorded in Square</span>
              <span className="font-semibold text-emerald-700">{money(stats.handling)}</span>
            </div>
            <div className="flex justify-between pt-1.5 border-t border-stone-100">
              <span className="text-stone-600">Difference</span>
              <span className={`font-semibold ${gap >= 0 ? "text-emerald-700" : "text-rose-600"}`}>
                {gap >= 0 ? "+" : "−"}
                {money(Math.abs(gap))}
              </span>
            </div>
            <p className="text-[11px] text-stone-500 pt-1">
              Your real Square cost is {effectiveRate.toFixed(2)}% of what you collect, not{" "}
              {Number(inpersonPercent ?? 2.6).toFixed(2)}%, because the fixed fee is charged on every
              transaction, including each part of a split payment.
            </p>
          </div>
        )}
      </div>

      <div className="flex items-start gap-2 text-[11px] text-stone-600">
        <Info className="w-3.5 h-3.5 mt-0.5 flex-shrink-0" />
        <span>
          A handling fee is stored on the order inside its total, excluded from the Etsy fee base,
          and protected from being cleared by the hourly Etsy resync.
        </span>
      </div>
    </div>
  );
}