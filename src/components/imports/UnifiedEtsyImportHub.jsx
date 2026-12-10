import React, { useState } from "react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import UnifiedEtsyStatementImport from "./UnifiedEtsyStatementImport";
import EtsySoldOrdersImport from "./EtsySoldOrdersImport";
import EtsyPaymentDepositsImport from "./EtsyPaymentDepositsImport";
import EtsyPaymentAccountImport from "./EtsyPaymentAccountImport";
import EtsyImportTabHelp from "./EtsyImportTabHelp";
import ImportHistoryPanel from "./ImportHistoryPanel";
import ImportCoveragePanel from "./ImportCoveragePanel";
import UpgradeCTA from "@/components/subscriptions/UpgradeCTA";
import { useFeatureAccess } from "@/components/shared/useFeatureAccess";

export default function UnifiedEtsyImportHub({ open, onOpenChange }) {
  const [activeTab, setActiveTab] = useState("statement");
  const { canImportEtsy, planConfig } = useFeatureAccess();
  const isFree = (planConfig?.name || 'Free') === 'Free';

  if (!canImportEtsy()) {
    return (
      <>
        <UpgradeCTA
          open={open}
          onOpenChange={onOpenChange}
          feature="etsy_import"
          currentPlan={planConfig?.name || 'Free'}
        />
      </>
    );
  }

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="max-w-3xl max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Import Etsy Data</DialogTitle>
            <DialogDescription>
              Start with your Monthly Statement — it includes all orders, fees, and deposits. The other reports are optional and supplement your data.
            </DialogDescription>
          <p className="text-xs text-muted-foreground mt-2">
            <span className="font-medium">Note for Square users:</span> If you process payments through Square on Etsy, your Etsy statement already includes those sales. Don't also import a Square CSV for the same orders — it will cause duplicates.
          </p>
          </DialogHeader>

          <ImportCoveragePanel
            sources={["statement", "payment_account", "orders"]}
            className="mt-4"
            compact
          />

          <ImportHistoryPanel className="mt-4" />

          <Tabs value={activeTab} onValueChange={setActiveTab} className="mt-4">
            <TabsList className="grid w-full grid-cols-4">
              <TabsTrigger value="statement">Monthly Statement</TabsTrigger>
              <TabsTrigger value="orders">Sold Orders Report</TabsTrigger>
              <TabsTrigger value="deposits">Payment Deposits</TabsTrigger>
              <TabsTrigger value="payment_account">Payment Account</TabsTrigger>
            </TabsList>

            <TabsContent value="statement" className="mt-4 space-y-4">
              <EtsyImportTabHelp
                title="Get your Monthly Statement:"
                steps={[
                  <>In Etsy, go to <strong>Shop Manager → Finances → Monthly statements</strong>.</>,
                  <>Select <strong>View all monthly statements</strong>, then the year and month you need.</>,
                  <>Select <strong>Generate CSV</strong> — Etsy emails you the file when it's ready.</>,
                  <>Open that email, select <strong>Download CSV</strong>, then upload the file here.</>,
                ]}
                note="One statement covers the whole month: orders, fees, ads and deposits."
              />
              <UnifiedEtsyStatementImport
                open={true}
                onOpenChange={() => {}}
                embedded={true}
              />
            </TabsContent>

            <TabsContent value="orders" className="mt-4 space-y-4">
              <EtsyImportTabHelp
                title="Get your Sold Orders Report:"
                steps={[
                  <>In Etsy, go to <strong>Shop Manager → Settings → Options</strong>.</>,
                  <>Open <strong>Download data</strong> and find the <strong>Orders</strong> section.</>,
                  <>Choose the month or date range, then select <strong>Download CSV</strong>.</>,
                  <>Upload that file here.</>,
                ]}
                note="Optional: buyer names now fill in automatically from your connected Etsy shop, so this report is only needed for item details and shipping addresses."
              />
          {isFree ? (
            <UpgradeCTA inline feature="pro_reports" currentPlan="Free" />
          ) : (
            <EtsySoldOrdersImport open={true} onOpenChange={() => {}} embedded={true} />
          )}
            </TabsContent>

            <TabsContent value="deposits" className="mt-4 space-y-4">
              <EtsyImportTabHelp
                title="Get your deposit history:"
                steps={[
                  <>In Etsy, go to <strong>Shop Manager → Finances → Payment account</strong>.</>,
                  <>Choose the date range you need (Etsy keeps the last 60 days available there).</>,
                  <>Select <strong>Download CSV</strong> and upload it here.</>,
                ]}
                note="The file needs Date, Amount, Currency and Type columns. Deposits older than 60 days are already covered by your Monthly Statement CSV."
              />
          {isFree ? (
            <UpgradeCTA inline feature="pro_reports" currentPlan="Free" />
          ) : (
            <EtsyPaymentDepositsImport open={true} onOpenChange={() => {}} embedded={true} />
          )}
            </TabsContent>

            <TabsContent value="payment_account" className="mt-4 space-y-4">
              <EtsyImportTabHelp
                title="Get your Payment Account CSV:"
                steps={[
                  <>In Etsy, go to <strong>Shop Manager → Finances → Payment account</strong>.</>,
                  <>Choose the date range (Etsy shows the last 60 days), then select <strong>Download CSV</strong>.</>,
                  <>Upload that file here.</>,
                ]}
                note="This refines refunds and sales channel per order. Anything older than 60 days comes from the Monthly Statement CSV instead."
              />
          {isFree ? (
            <UpgradeCTA inline feature="pro_reports" currentPlan="Free" />
          ) : (
            <EtsyPaymentAccountImport open={true} onOpenChange={() => {}} embedded={true} />
          )}
            </TabsContent>
          </Tabs>
        </DialogContent>
      </Dialog>
    </>
  );
}