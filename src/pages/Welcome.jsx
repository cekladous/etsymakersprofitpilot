import React, { useEffect, useState } from "react";
import { useAuth } from "@/components/auth/AuthProvider";
import { base44 } from "@/api/base44Client";
import { Link } from "react-router-dom";
import { createPageUrl } from "../utils";
import { useQuery } from "@tanstack/react-query";
import {
  Users,
  FileText,
  Calculator,
  Sparkles,
  MessageCircle,
  Truck,
  Wallet,
  Layers,
} from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import HomeActionCard from "@/components/home/HomeActionCard";
import {
  shippingWork,
  moneyOwed,
  quotesWaiting,
  materialBlocks,
} from "@/components/home/homeSignals";

const formatMoney = (value) =>
  `$${(Number(value) || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const formatDay = (iso) => {
  if (!iso) return "";
  const date = new Date(`${String(iso).slice(0, 10)}T00:00:00`);
  return Number.isNaN(date.getTime())
    ? ""
    : date.toLocaleDateString("en-US", { month: "short", day: "numeric" });
};

export default function Welcome() {
  const { user, loading } = useAuth();
  const [greeting, setGreeting] = useState("Good evening");

  useEffect(() => {
    const hour = new Date().getHours();
    if (hour < 12) setGreeting("Good morning");
    else if (hour < 18) setGreeting("Good afternoon");
    else setGreeting("Good evening");
  }, []);

  const { data: etsyOrders = [] } = useQuery({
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

  const getFirstName = () => {
    const userName = settings[0]?.user_name;
    if (userName) return userName;
    if (!user?.full_name) return "Maker";
    return user.full_name.split(" ")[0];
  };

  const userName = getFirstName();

  const ship = shippingWork(etsyOrders);
  const owed = moneyOwed(etsyOrders, invoices);
  const waiting = quotesWaiting(quotes);
  const materials = materialBlocks({ materialTypes, inventoryItems, jobs, products, quotes });

  const shipLines = [];
  if (ship.count > 0) {
    if (ship.overdue > 0) shipLines.push({ text: `${ship.overdue} past Etsy's ship-by date`, tone: "rose" });
    if (ship.dueSoon > 0) shipLines.push({ text: `${ship.dueSoon} due within the next 2 days`, tone: "amber" });
    if (ship.overdue === 0 && ship.dueSoon === 0) shipLines.push({ text: "All inside their ship-by date", tone: "emerald" });
    if (ship.oldest) {
      shipLines.push({
        text: `Earliest ship-by ${formatDay(ship.oldest.shipBy)} · order #${ship.oldest.order_id}`,
        tone: "stone",
      });
    }
    if (ship.undated > 0) shipLines.push({ text: `${ship.undated} without an Etsy ship-by date`, tone: "stone" });
  }

  const owedLines = [];
  if (owed.orders.length > 0) {
    owedLines.push({
      text: `${owed.orders.length} order${owed.orders.length === 1 ? "" : "s"} with a partial payment · ${formatMoney(owed.orders.reduce((s, r) => s + r.amount, 0))}`,
      tone: "amber",
    });
  }
  if (owed.invoices.length > 0) {
    owedLines.push({
      text: `${owed.invoices.length} unpaid invoice${owed.invoices.length === 1 ? "" : "s"} · ${formatMoney(owed.invoices.reduce((s, r) => s + r.amount, 0))}`,
      tone: "amber",
    });
  }
  if (owed.pastDue > 0) owedLines.push({ text: `${formatMoney(owed.pastDue)} past its due date`, tone: "rose" });
  if (owed.rows[0]) {
    owedLines.push({
      text: `Largest: #${owed.rows[0].label}${owed.rows[0].name ? ` for ${owed.rows[0].name}` : ""} · ${formatMoney(owed.rows[0].amount)}`,
      tone: "stone",
    });
  }

  const waitingLines = [];
  if (waiting.oldest) {
    waitingLines.push({
      text: `Oldest waiting ${waiting.oldest.age} day${waiting.oldest.age === 1 ? "" : "s"} · ${waiting.oldest.quote_number}`,
      tone: waiting.oldest.age >= 7 ? "rose" : "amber",
    });
    if (waiting.oldest.customer_name) {
      waitingLines.push({ text: waiting.oldest.customer_name, tone: "stone" });
    }
  }

  const materialLines = [];
  for (const item of materials.blocking.slice(0, 3)) {
    materialLines.push({ text: `${item.name} is below its reorder point`, tone: "rose" });
  }
  if (materials.lowCount > 0) {
    materialLines.push({
      text: `${materials.lowCount} item${materials.lowCount === 1 ? "" : "s"} below their reorder point in inventory`,
      tone: "stone",
    });
  }

  const quickActions = [
    {
      icon: Users,
      label: "New Customer",
      description: "Add customer details",
      color: "bg-blue-50",
      iconColor: "text-blue-600",
      page: "Customers",
    },
    {
      icon: FileText,
      label: "Create Quote",
      description: "Generate professional quote",
      color: "bg-purple-50",
      iconColor: "text-purple-600",
      page: "Quotes",
    },
    {
      icon: Calculator,
      label: "Profit Calculator",
      description: "Estimate product costs",
      color: "bg-emerald-50",
      iconColor: "text-emerald-600",
      page: "Tools",
    },
  ];

  const encouragingQuotes = [
    "Your creativity is your superpower. Keep making magic!",
    "Every masterpiece starts with a single cut. You've got this!",
    "Success is the sum of small efforts, repeated day in and day out.",
    "The only way to do great work is to love what you do.",
    "Your passion is your profit. Keep creating with purpose!",
    "Dream big, work hard, stay focused. Your vision matters!",
    "Today's challenges are tomorrow's success stories.",
    "Innovation distinguishes between a leader and a follower.",
    "Quality is not an act, it's a habit. Keep crafting excellence!",
    "Your next breakthrough is just one project away.",
    "Believe in your craft. Your hands create what your heart imagines.",
    "Progress over perfection. Every cut brings you closer!",
    "The best time to start was yesterday. The next best time is now.",
    "Your unique perspective is what makes your work irreplaceable.",
    "Stay curious, stay creative, stay committed to your craft.",
  ];

  const quoteOfTheDay = encouragingQuotes[new Date().getDate() % encouragingQuotes.length];

  if (loading) {
    return (
      <div className="min-h-screen bg-stone-50 flex items-center justify-center">
        <div className="text-stone-400">Loading...</div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-gradient-to-br from-stone-50 to-stone-100">
      <div className="max-w-5xl mx-auto px-6 py-8">
        <div className="text-center mb-8">
          <div className="inline-block px-4 py-1.5 bg-white rounded-full shadow-sm border border-stone-200 mb-4">
            <span className="text-xs font-medium text-stone-600 uppercase tracking-wide">Welcome Home</span>
          </div>
          <h1 className="text-4xl md:text-5xl font-bold text-stone-900 mb-3">
            {greeting}, {userName}!
          </h1>
          <p className="text-stone-600 text-lg">Here's what needs doing today.</p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-8">
          <HomeActionCard
            to={`${createPageUrl("Orders")}?filter=unshipped`}
            icon={Truck}
            tone={ship.overdue > 0 ? "rose" : "emerald"}
            title="Orders to ship"
            value={ship.count > 0 ? ship.count : null}
            calmText="Nothing waiting to ship today."
            suffix="open orders not yet shipped"
            lines={shipLines}
            className="md:col-span-2"
          />

          <HomeActionCard
            to={`${createPageUrl("Orders")}?filter=owed`}
            icon={Wallet}
            tone={owed.pastDue > 0 ? "rose" : "amber"}
            title="Money owed to you"
            value={owed.total > 0 ? formatMoney(owed.total) : null}
            calmText="Nothing outstanding. Every order and invoice is settled."
            suffix={owed.total > 0 ? "total minus payments received" : ""}
            lines={owedLines}
          />

          <HomeActionCard
            to={`${createPageUrl("Inventory")}?filter=low`}
            icon={Layers}
            tone={materials.blocking.length > 0 ? "rose" : "emerald"}
            title="Materials blocking work"
            value={materials.blocking.length > 0 ? materials.blocking.length : null}
            calmText="No material shortage is blocking open work."
            suffix={materials.blocking.length > 0 ? "needed by work already on the bench" : ""}
            lines={materialLines}
          />

          {waiting.count > 0 && (
            <HomeActionCard
              to={`${createPageUrl("Quotes")}?filter=sent`}
              icon={FileText}
              tone="purple"
              title="Quotes waiting on the customer"
              value={waiting.count}
              suffix="sent, no answer yet"
              lines={waitingLines}
              className="md:col-span-2"
            />
          )}
        </div>

        <div className="grid md:grid-cols-3 gap-6 mb-8">
          {quickActions.map((action) => (
            <Link key={action.label} to={createPageUrl(action.page)}>
              <Card className="bg-white/80 backdrop-blur border-stone-200 hover:shadow-xl hover:scale-105 transition-all duration-300 cursor-pointer group">
                <CardContent className="p-6 text-center">
                  <div
                    className={`w-14 h-14 ${action.color} rounded-2xl flex items-center justify-center mx-auto mb-4 group-hover:scale-110 transition-transform`}
                  >
                    <action.icon className={`w-7 h-7 ${action.iconColor}`} />
                  </div>
                  <h3 className="font-semibold text-stone-900 mb-1">{action.label}</h3>
                  <p className="text-sm text-stone-500">{action.description}</p>
                </CardContent>
              </Card>
            </Link>
          ))}
        </div>

        <Card className="bg-gradient-to-br from-stone-800 to-stone-900 border-none shadow-xl">
          <CardContent className="bg-gray-700 p-8 text-center">
            <div className="flex items-center justify-center gap-2 mb-4">
              <Sparkles className="w-5 h-5 text-amber-400" />
              <span className="text-sm font-medium text-amber-400 uppercase tracking-wide">Quote of the Day</span>
            </div>
            <blockquote className="text-2xl md:text-3xl text-stone-100 font-light italic mb-4">
              "{quoteOfTheDay}"
            </blockquote>
            <p className="text-xs text-stone-400 uppercase tracking-widest">
              {new Date().toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" })}
            </p>
          </CardContent>
        </Card>

        <div className="mt-8 flex justify-center gap-3">
          <Link to={createPageUrl("Dashboard")}>
            <Button variant="outline" className="gap-2">
              Go to Dashboard
            </Button>
          </Link>
          <a
            href={base44.agents.getWhatsAppConnectURL("onboarding_assistant")}
            target="_blank"
            rel="noopener noreferrer"
          >
            <Button className="gap-2 bg-emerald-600 hover:bg-emerald-700">
              <MessageCircle className="w-4 h-4" />
              Chat with Assistant
            </Button>
          </a>
        </div>
      </div>
    </div>
  );
}