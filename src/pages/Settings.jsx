import React, { useState } from "react";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Settings as SettingsIcon, Zap, Plug, Cpu, Scale } from "lucide-react";
import PageHeader from "@/components/ui/PageHeader";
import { useFeatureAccess } from "@/components/shared/useFeatureAccess";

import SettingsTool from "@/components/tools/SettingsTool";
import MachineCatalogAdmin from "@/components/settings/MachineCatalogAdmin";
import AccountingBasisCard from "@/components/settings/AccountingBasisCard";
import IntegrationsTool from "@/components/settings/IntegrationsTool";
import EmailReceiptSync from "@/components/inventory/EmailReceiptSync";
import SubscriptionStatus from "@/components/subscriptions/SubscriptionStatus";
import PricingPlans from "@/components/subscriptions/PricingPlans";

export default function Settings() {
  // Deep links from the getting-started panel land on the tab they name.
  const requestedTab = new URLSearchParams(window.location.search).get("tab");
  const [activeTab, setActiveTab] = useState(
    ["business", "integrations", "subscription", "machines", "accounting"].includes(requestedTab) ? requestedTab : "business"
  );
  const { subscription } = useFeatureAccess();

  const handleSelectPlan = (planId) => {
    console.log('Selected plan:', planId);
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Settings"
        description="Business configuration, data integrations, and subscription"
      />

      <Tabs value={activeTab} onValueChange={setActiveTab} className="w-full">
        <TabsList className="grid w-full max-w-4xl grid-cols-5">
          <TabsTrigger value="business" className="flex items-center gap-2">
            <SettingsIcon className="w-4 h-4" />
            <span className="hidden sm:inline">Business</span>
          </TabsTrigger>
          <TabsTrigger value="integrations" className="flex items-center gap-2">
            <Plug className="w-4 h-4" />
            <span className="hidden sm:inline">Integrations</span>
          </TabsTrigger>
          <TabsTrigger value="subscription" className="flex items-center gap-2">
            <Zap className="w-4 h-4" />
            <span className="hidden sm:inline">Subscription</span>
          </TabsTrigger>
          <TabsTrigger value="machines" className="flex items-center gap-2">
            <Cpu className="w-4 h-4" />
            <span className="hidden sm:inline">Machines</span>
          </TabsTrigger>
          <TabsTrigger value="accounting" className="flex items-center gap-2">
            <Scale className="w-4 h-4" />
            <span className="hidden sm:inline">Accounting</span>
          </TabsTrigger>
        </TabsList>

        <TabsContent value="business" className="mt-6">
          <SettingsTool />
        </TabsContent>

        <TabsContent value="integrations" className="mt-6 space-y-6">
          <EmailReceiptSync />
          <IntegrationsTool />
        </TabsContent>

        <TabsContent value="subscription" className="mt-6 space-y-8">
          {subscription && <SubscriptionStatus subscription={subscription} />}
          <div className="border-t border-stone-200 pt-8">
            <PricingPlans currentPlan={subscription} onSelectPlan={handleSelectPlan} />
          </div>
        </TabsContent>

        <TabsContent value="machines" className="mt-6">
          <MachineCatalogAdmin />
        </TabsContent>

        <TabsContent value="accounting" className="mt-6">
          <AccountingBasisCard />
        </TabsContent>
      </Tabs>
    </div>
  );
}