import React from "react";
import { base44 } from "@/api/base44Client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { BASIS_OPTIONS, PREPARER_NOTE, resolveBasis } from "@/lib/accountingBasis";
import { Check, Info } from "lucide-react";

/**
 * Where the seller declares the basis. Cash is canonical and the default; switching to
 * accrual is allowed and changes which period every financial figure lands in.
 */
export default function AccountingBasisCard({ readOnly = false }) {
  const queryClient = useQueryClient();

  const { data: settings = [], isLoading } = useQuery({
    queryKey: ["settings"],
    queryFn: () => base44.entities.Settings.filter({}),
  });

  const current = resolveBasis(settings);

  const handleSelect = async (value) => {
    const me = await base44.auth.me();
    const record = settings[0];
    if (record) {
      await base44.entities.Settings.update(record.id, { accounting_basis: value });
    } else {
      await base44.entities.Settings.create({
        setting_key: "default",
        owner_user_id: me.id,
        accounting_basis: value,
      });
    }
    queryClient.invalidateQueries({ queryKey: ["settings"] });
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>Accounting basis</CardTitle>
        <CardDescription>
          Which basis every figure in this app is kept on. Cash is the default and the one the
          app declares on screen and in exports.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {BASIS_OPTIONS.map((option) => {
          const active = current === option.value;
          return (
            <div
              key={option.value}
              className={`rounded-lg border p-4 ${active ? "border-emerald-300 bg-emerald-50" : "border-stone-200"}`}
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="text-sm font-semibold text-stone-900 flex items-center gap-2">
                    {option.label}
                    {active && (
                      <span className="inline-flex items-center gap-1 rounded bg-emerald-600 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-white">
                        <Check className="w-3 h-3" /> In use
                      </span>
                    )}
                  </p>
                  <p className="text-xs text-stone-600 mt-1">{option.detail}</p>
                </div>
                {!readOnly && !active && (
                  <Button variant="outline" size="sm" onClick={() => handleSelect(option.value)} disabled={isLoading}>
                    Use this
                  </Button>
                )}
              </div>
            </div>
          );
        })}

        <div className="flex items-start gap-2 rounded-lg bg-amber-50 border border-amber-200 p-3">
          <Info className="w-4 h-4 mt-0.5 shrink-0 text-amber-700" />
          <p className="text-xs text-amber-900">{PREPARER_NOTE}</p>
        </div>
      </CardContent>
    </Card>
  );
}