import React, { useState, useEffect } from "react";
import { useAuth } from "@/components/auth/AuthProvider";
import { base44 } from "@/api/base44Client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { ShoppingBag, CheckCircle2, Link2, Loader2, ShieldCheck, RefreshCw, Unlink } from "lucide-react";
import { useToast } from "@/components/ui/use-toast";
import EtsyTrademarkNotice from "@/components/EtsyTrademarkNotice";
import IntegrationGuide from "@/components/settings/IntegrationGuide";

export default function EtsyConnectCard() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [connecting, setConnecting] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);

  const { data: connection, isLoading } = useQuery({
    queryKey: ["etsy-connection", user?.id],
    enabled: !!user,
    queryFn: async () => {
      const conns = await base44.entities.EtsyConnection.filter({
        owner_user_id: user.id,
        status: "active",
      });
      return conns && conns[0];
    },
  });

  // Handle the redirect-back query params set by the EtsyCallback page.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const connected = params.get("etsy_connected");
    const error = params.get("etsy_error");
    if (connected) {
      queryClient.invalidateQueries({ queryKey: ["etsy-connection"] });
      toast({ title: "Etsy connected", description: "Your shop is now linked. Orders will import hourly." });
    }
    if (error) {
      toast({ title: "Etsy connection failed", description: error, variant: "destructive" });
    }
    if (connected || error) {
      params.delete("etsy_connected");
      params.delete("etsy_error");
      const qs = params.toString();
      window.history.replaceState({}, "", `${window.location.pathname}${qs ? "?" + qs : ""}`);
    }
  }, []);

  const handleConnect = async () => {
    setConnecting(true);
    try {
      const res = await base44.functions.invoke("etsyOAuthStart", {});
      const data = res.data || res;
      if (data.already_connected) {
        toast({ title: "Already connected", description: "Your Etsy shop is already linked." });
        queryClient.invalidateQueries({ queryKey: ["etsy-connection"] });
        return;
      }
      if (!data.url) throw new Error("No authorization URL returned");
      window.location.href = data.url;
    } catch (err) {
      toast({
        title: "Could not start Etsy connection",
        description: err?.message || String(err),
        variant: "destructive",
      });
      setConnecting(false);
    }
  };

  const handleSyncNow = async () => {
    setSyncing(true);
    try {
      const res = await base44.functions.invoke("importEtsyOrders", { owner_user_id: user.id });
      const data = res.data || res;
      const count = data?.syncs?.[0]?.imported ?? 0;
      queryClient.invalidateQueries({ queryKey: ["etsy-connection"] });
      toast({ title: "Etsy sync complete", description: `${count} new order(s) imported.` });
    } catch (err) {
      toast({ title: "Etsy sync failed", description: err?.message || String(err), variant: "destructive" });
    } finally {
      setSyncing(false);
    }
  };

  const handleDisconnect = async () => {
    if (!confirm("Disconnect your Etsy shop? Hourly auto-import stops until you reconnect.")) return;
    setDisconnecting(true);
    try {
      await base44.functions.invoke("etsyDisconnect", {});
      queryClient.invalidateQueries({ queryKey: ["etsy-connection"] });
      toast({ title: "Etsy disconnected", description: "Your shop is no longer linked." });
    } catch (err) {
      toast({ title: "Disconnect failed", description: err?.message || String(err), variant: "destructive" });
    } finally {
      setDisconnecting(false);
    }
  };

  const connected = !!connection;
  const lastSync = connection?.last_sync_at
    ? new Date(connection.last_sync_at).toLocaleString()
    : null;
  const lastLedgerSync = connection?.last_ledger_sync_at
    ? new Date(connection.last_ledger_sync_at).toLocaleString()
    : null;

  return (
    <Card className="border-stone-200">
      <CardHeader className="pb-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            <ShoppingBag className="w-6 h-6 text-orange-600" />
            <CardTitle className="text-lg">Etsy Shop</CardTitle>
          </div>
          {connected ? (
            <Badge className="bg-emerald-100 text-emerald-800">
              <CheckCircle2 className="w-3 h-3 mr-1" /> Connected
            </Badge>
          ) : (
            <Badge className="bg-stone-100 text-stone-500">Not Connected</Badge>
          )}
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        {isLoading ? (
          <div className="flex items-center justify-center py-6">
            <Loader2 className="w-5 h-5 animate-spin text-stone-400" />
          </div>
        ) : connected ? (
          <>
            <div className="flex items-start gap-2 bg-emerald-50 border border-emerald-200 rounded-lg p-3">
              <ShieldCheck className="w-4 h-4 text-emerald-600 mt-0.5 shrink-0" />
              <p className="text-sm text-emerald-800">
                Linked to <strong>{connection.shop_name || connection.shop_id || "your Etsy shop"}</strong>.
                New orders import automatically every hour.
              </p>
            </div>
            <div className="text-xs text-stone-600 space-y-1">
              {lastSync && (
                <p>Last sync: <span className="font-medium">{lastSync}</span> — {connection.last_imported_count ?? 0} new order(s).</p>
              )}
              {lastLedgerSync && (
                <p>
                  Fees &amp; marketing: <span className="font-medium">{lastLedgerSync}</span> — {connection.ledger_last_count ?? 0} ledger line(s)
                  from Etsy Ads, Etsy Plus, listing fees and credits.
                </p>
              )}
              {connection.last_error && (
                <p className="text-red-600">Last error: {connection.last_error}</p>
              )}
              {connection.ledger_last_error && (
                <p className="text-red-600">Ledger error: {connection.ledger_last_error}</p>
              )}
            </div>
            <div className="flex gap-2">
              <Button variant="outline" className="flex-1" onClick={handleSyncNow} disabled={syncing}>
                {syncing ? (
                  <><Loader2 className="w-4 h-4 mr-2 animate-spin" /> Syncing…</>
                ) : (
                  <><RefreshCw className="w-4 h-4 mr-2" /> Sync now</>
                )}
              </Button>
              <Button variant="outline" className="flex-1 text-red-600 hover:text-red-700" onClick={handleDisconnect} disabled={disconnecting}>
                {disconnecting ? "Disconnecting…" : (<><Unlink className="w-4 h-4 mr-2" /> Disconnect</>)}
              </Button>
            </div>
          </>
        ) : (
          <>
            <IntegrationGuide
              summary="Connecting your own Etsy shop lets Profit Pilot read your orders and your Etsy payment records by itself, so you stop uploading monthly CSV files."
              gives={[
                'New orders arrive on their own every hour, with buyer names filled in.',
                'Etsy Ads, the Etsy Plus subscription, listing and renewal fees and fee credits are read from your Etsy payment record.',
                'Monthly statements become optional, and are only needed for months before you connected.',
              ]}
              steps={[
                <>Click <strong>Connect Etsy</strong> below.</>,
                <>Etsy opens its own sign-in page. Sign in with the account that owns the shop. A buyer-only account cannot approve this.</>,
                <>Etsy shows a page listing what Profit Pilot is asking for: your shop name, your orders, and read access to your shop finances. It cannot change your listings, prices, messages or refunds, and nothing is charged.</>,
                <>Click <strong>Allow access</strong> on that Etsy page.</>,
                <>You come back here with a green Connected badge. Orders import within the hour, or press <strong>Sync now</strong> to pull them immediately.</>,
              ]}
              trouble={
                <>
                  <p>
                    <strong>&ldquo;Application is not recognised&rdquo;</strong> on Etsy&rsquo;s page. This happens when the
                    approval link is opened while signed in to a different Etsy account, or inside an app&rsquo;s
                    built-in browser.
                  </p>
                  <ol className="list-decimal list-inside space-y-1">
                    <li>Sign out of Etsy in this browser, then sign in to the account that owns the shop.</li>
                    <li>Come back to this page and click Connect Etsy again, rather than reopening an old tab or a saved link.</li>
                    <li>If you opened this from Instagram, Facebook or an email preview, paste the address into Chrome or Safari and try again.</li>
                    <li>If you use two-factor sign-in on Etsy, finish that prompt first and then approve.</li>
                  </ol>
                  <p>If it still appears after all of that, send us the exact wording and the email address you were signed in with, and we will check the app&rsquo;s Etsy access.</p>
                </>
              }
              note="You can disconnect whenever you like. Hourly imports stop and everything already imported stays."
            />
            <Button
              className="w-full bg-orange-700 hover:bg-orange-800 text-white"
              onClick={handleConnect}
              disabled={connecting}
            >
              {connecting ? (
                <><Loader2 className="w-4 h-4 mr-2 animate-spin" /> Redirecting to Etsy…</>
              ) : (
                <><Link2 className="w-4 h-4 mr-2" /> Connect Etsy</>
              )}
            </Button>
            <EtsyTrademarkNotice className="text-stone-500 text-center" />
          </>
        )}
      </CardContent>
    </Card>
  );
}