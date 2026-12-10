import React from "react";
import { base44 } from "@/api/base44Client";
import { useQuery } from "@tanstack/react-query";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import BasisBanner from "@/components/tax/BasisBanner";
import SalesTaxPanel from "@/components/tax/SalesTaxPanel";
import NineNineKPanel from "@/components/tax/NineNineKPanel";
import { BASIS_LABEL, resolveBasis } from "@/lib/accountingBasis";

export default function Taxes() {
  const { data: settings = [] } = useQuery({
    queryKey: ["settings"],
    queryFn: () => base44.entities.Settings.filter({}),
  });
  const basis = resolveBasis(settings);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-stone-900">Taxes</h1>
        <p className="text-sm text-stone-600 mt-1">
          Sales tax you collected and what is still yours to remit, and the 1099-K reconciliation a
          preparer will ask for first.
        </p>
      </div>

      <BasisBanner basis={basis} basisLabel={BASIS_LABEL[basis]} />

      <Tabs defaultValue="sales-tax">
        <TabsList className="grid w-full max-w-md grid-cols-2">
          <TabsTrigger value="sales-tax">Sales tax</TabsTrigger>
          <TabsTrigger value="1099k">1099-K</TabsTrigger>
        </TabsList>
        <TabsContent value="sales-tax" className="mt-6">
          <SalesTaxPanel />
        </TabsContent>
        <TabsContent value="1099k" className="mt-6">
          <NineNineKPanel />
        </TabsContent>
      </Tabs>
    </div>
  );
}