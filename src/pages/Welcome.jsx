import React, { useEffect, useMemo, useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "react-router-dom";
import { base44 } from "@/api/base44Client";
import { useAuth } from "@/components/auth/AuthProvider";
import { createPageUrl } from "../utils";
import { useToast } from "@/components/ui/use-toast";
import { Button } from "@/components/ui/button";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Users, FileText, Calculator, Inbox } from "lucide-react";
import TodayStrip from "@/components/home/TodayStrip";
import GettingStarted from "@/components/home/GettingStarted";
import WorkRow from "@/components/home/WorkRow";
import OrderDetailSheet from "@/components/orders/OrderDetailSheet";
import { findOrderFee } from "@/components/shared/netEarnings";
import { todayISO } from "@/components/home/homeSignals";
import { buildWorkList, groupOpen, sortItems, summaryFor, STATE_LABEL } from "@/components/home/workList";

const TABS = [
  { key: "todo", label: "To do" },
  { key: "overdue", label: "Overdue" },
  { key: "today", label: "Due today" },
  { key: "week", label: "This week" },
  { key: "in_progress", label: "In progress" },
  { key: "unconfirmed", label: "No ship-by date" },
  { key: "owed", label: "Owed" },
  { key: "completed", label: "Completed" },
];

const EMPTY = {
  todo: { title: "Nothing is waiting on you", text: "Orders, quotes and invoices are all clear." },
  overdue: { title: "Nothing overdue", text: "Every ship-by and due date is still ahead of you." },
  today: { title: "Nothing due today", text: "The next deadline is further out." },
  week: { title: "Nothing due this week", text: "No ship-by or due dates in the next seven days." },
  in_progress: { title: "Nothing in progress", text: "No order waiting to go out and no quote waiting on a customer." },
  unconfirmed: { title: "Nothing to confirm", text: "Every statement order without an Etsy ship-by date has been marked shipped." },
  owed: { title: "Nothing outstanding", text: "Every order and invoice is settled." },
  completed: { title: "Nothing shipped recently", text: "Orders you mark shipped stay here for a week." },
};

const QUICK_ACTIONS = [
  { icon: Users, label: "New customer", page: "Customers" },
  { icon: FileText, label: "Create quote", page: "Quotes" },
  { icon: Calculator, label: "Profit calculator", page: "Tools" },
];

export default function Welcome() {
  const { user, loading } = useAuth();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [greeting, setGreeting] = useState("Good evening");
  const [tab, setTab] = useState("todo");
  const [openOrder, setOpenOrder] = useState(null);
  const [confirmShip, setConfirmShip] = useState(null);

  useEffect(() => {
    const hour = new Date().getHours();
    if (hour < 12) setGreeting("Good morning");
    else if (hour < 18) setGreeting("Good afternoon");
    else setGreeting("Good evening");
  }, []);

  const { data: etsyOrders = [], isLoading: ordersLoading } = useQuery({
    queryKey: ["home-etsy-orders", user?.id],
    enabled: !!user,
    queryFn: async () => {
      const page = await base44.entities.EtsyOrder.filter(
        { owner_user_id: user.id },
        { sort: "-sale_date", limit: 500 }
      );
      return page.items || [];
    },
  });

  const { data: invoices = [] } = useQuery({
    queryKey: ["invoices", user?.id],
    enabled: !!user,
    queryFn: () => base44.entities.Invoice.filter({ owner_user_id: user.id }, "-created_date"),
  });

  const { data: quotes = [] } = useQuery({
    queryKey: ["quotes", user?.id],
    enabled: !!user,
    queryFn: () => base44.entities.Quote.filter({ owner_user_id: user.id }, "-created_date"),
  });

  const { data: jobs = [] } = useQuery({
    queryKey: ["jobs", user?.id],
    enabled: !!user,
    queryFn: () => base44.entities.Job.filter({ owner_user_id: user.id }),
  });

  const { data: products = [] } = useQuery({
    queryKey: ["products", user?.id],
    enabled: !!user,
    queryFn: () => base44.entities.Product.filter({ owner_user_id: user.id }),
  });

  const { data: materialTypes = [] } = useQuery({
    queryKey: ["materialTypes", user?.id],
    enabled: !!user,
    queryFn: () => base44.entities.MaterialType.filter({ owner_user_id: user.id }),
  });

  const { data: inventoryItems = [] } = useQuery({
    queryKey: ["inventory-items", user?.id],
    enabled: !!user,
    queryFn: () => base44.entities.InventoryItem.filter({ owner_user_id: user.id }),
  });

  const { data: settings = [] } = useQuery({
    queryKey: ["settings", user?.id],
    enabled: !!user,
    staleTime: 0,
    queryFn: () => base44.entities.Settings.filter({ owner_user_id: user.id }),
  });

  const { data: orderFees = [] } = useQuery({
    queryKey: ["order-fees", user?.id],
    enabled: !!user,
    queryFn: () => base44.entities.OrderFee.filter({ owner_user_id: user.id }, "-created_date", 1000),
  });

  const markShipped = useMutation({
    mutationFn: (item) => base44.entities.EtsyOrder.update(item.recordId, { shipped_at: todayISO() }),
    onSuccess: (_data, item) => {
      queryClient.invalidateQueries({ queryKey: ["home-etsy-orders"] });
      queryClient.invalidateQueries({ queryKey: ["etsy-orders"] });
      toast({ title: "Marked as shipped", description: `${item.title} · ${item.who}` });
    },
    onError: (error) => {
      toast({
        title: "Could not mark as shipped",
        description: error?.message || String(error),
        variant: "destructive",
      });
    },
  });

  const list = useMemo(
    () => buildWorkList({ orders: etsyOrders, invoices, quotes, jobs, products, materialTypes, inventoryItems }),
    [etsyOrders, invoices, quotes, jobs, products, materialTypes, inventoryItems]
  );

  const groups = useMemo(() => groupOpen(list.open), [list]);

  const rows = useMemo(() => {
    if (tab === "owed") return sortItems(list.owedItems);
    if (tab === "completed") {
      return [...list.items.filter((item) => item.state === "completed")].sort((a, b) =>
        a.sortDate < b.sortDate ? 1 : -1
      );
    }
    return sortItems(list.open.filter((item) => item.state === tab));
  }, [tab, list]);

  const settingsRecord = settings[0] || null;
  const userName = settingsRecord?.user_name || user?.full_name?.split(" ")[0] || "Maker";
  const summary = summaryFor(list.counts);

  const openItem = (item) => {
    if (item.kind === "order" || item.kind === "shipped") {
      const record = etsyOrders.find((order) => order.id === item.recordId);
      if (record) setOpenOrder(record);
      return;
    }
    if (item.kind === "invoice") navigate(createPageUrl("Invoices"));
    else if (item.kind === "quote") navigate(createPageUrl("Quotes"));
    else if (item.kind === "material") navigate(`${createPageUrl("Inventory")}?filter=low`);
  };

  const renderRow = (item) => (
    <WorkRow
      key={item.key}
      item={item}
      onOpen={openItem}
      onShip={(target) => setConfirmShip(target)}
      shipping={markShipped.isPending}
    />
  );

  if (loading) {
    return (
      <div className="flex min-h-[60vh] items-center justify-center">
        <div className="h-8 w-8 animate-spin rounded-full border-4 border-stone-200 border-t-stone-800" />
      </div>
    );
  }

  const empty = EMPTY[tab] || EMPTY.todo;

  return (
    <div className="mx-auto max-w-4xl">
      <header>
        <p className="text-[11px] font-medium uppercase tracking-wider text-emerald-700">
          {new Date().toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" })}
        </p>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight text-stone-900 sm:text-[28px]">
          {greeting}, {userName}
        </h1>
        <p className="mt-1 text-sm text-stone-500">{summary}</p>
      </header>

      <GettingStarted />

      <TodayStrip
        nextDue={list.nextDue}
        overdue={list.counts.overdue}
        owedTotal={list.owedTotal}
        loading={ordersLoading}
        onSelect={setTab}
      />

      <div className="mt-6 flex gap-1 overflow-x-auto pb-1">
        {TABS.map((item) => {
          const active = tab === item.key;
          return (
            <button
              key={item.key}
              type="button"
              onClick={() => setTab(item.key)}
              className={`flex shrink-0 items-center gap-1.5 rounded-lg px-3 py-2 text-sm transition-colors ${
                active
                  ? "bg-stone-900 font-medium text-white"
                  : "text-stone-500 hover:bg-stone-100 hover:text-stone-800"
              }`}
            >
              {item.label}
              <span
                className={`rounded-full px-1.5 py-0.5 text-[11px] font-medium tabular-nums ${
                  active ? "bg-white/20 text-white" : "bg-stone-100 text-stone-500"
                }`}
              >
                {list.counts[item.key]}
              </span>
            </button>
          );
        })}
      </div>

      <div className="mt-3 overflow-hidden rounded-2xl border border-stone-200 bg-white shadow-sm">
        {ordersLoading ? (
          <div className="py-16 text-center text-sm text-stone-400">Loading your work…</div>
        ) : tab === "todo" ? (
          groups.length === 0 ? (
            <EmptyGroup {...empty} />
          ) : (
            groups.map((group) => (
              <section key={group.state}>
                <div className="flex items-baseline justify-between border-b border-stone-100 bg-stone-50/60 px-4 py-2">
                  <h2 className="text-[11px] font-semibold uppercase tracking-wider text-stone-400">
                    {STATE_LABEL[group.state]}
                  </h2>
                  <span className="text-[11px] tabular-nums text-stone-400">{group.items.length}</span>
                </div>
                <div className="divide-y divide-stone-100">{group.items.map(renderRow)}</div>
              </section>
            ))
          )
        ) : rows.length === 0 ? (
          <EmptyGroup {...empty} />
        ) : (
          <div className="divide-y divide-stone-100">{rows.map(renderRow)}</div>
        )}
      </div>

      <div className="mt-6 flex flex-wrap items-center gap-2">
        {QUICK_ACTIONS.map((action) => (
          <Link key={action.label} to={createPageUrl(action.page)}>
            <Button
              variant="outline"
              size="sm"
              className="gap-2 rounded-full border-stone-200 bg-white text-stone-600 hover:text-stone-900"
            >
              <action.icon className="h-4 w-4" />
              {action.label}
            </Button>
          </Link>
        ))}
      </div>

      <AlertDialog open={!!confirmShip} onOpenChange={(open) => !open && setConfirmShip(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Mark as shipped?</AlertDialogTitle>
            <AlertDialogDescription>
              {confirmShip
                ? `${confirmShip.title} for ${confirmShip.who}. This records the shipment here only, nothing is sent to Etsy.`
                : ""}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="bg-emerald-600 hover:bg-emerald-700"
              onClick={() => {
                if (confirmShip) markShipped.mutate(confirmShip);
                setConfirmShip(null);
              }}
            >
              Mark shipped
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <OrderDetailSheet
        order={openOrder}
        orderFees={findOrderFee(orderFees, openOrder?.order_id)}
        settings={settingsRecord}
        open={!!openOrder}
        onOpenChange={(open) => !open && setOpenOrder(null)}
      />
    </div>
  );
}

function EmptyGroup({ title, text }) {
  return (
    <div className="flex flex-col items-center justify-center px-6 py-16 text-center">
      <div className="flex h-12 w-12 items-center justify-center rounded-full bg-stone-100">
        <Inbox className="h-5 w-5 text-stone-400" />
      </div>
      <p className="mt-4 text-sm font-medium text-stone-700">{title}</p>
      <p className="mt-1 max-w-xs text-sm text-stone-500">{text}</p>
    </div>
  );
}