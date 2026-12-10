import React from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { base44 } from '@/api/base44Client';
import { useAuth } from '@/components/auth/AuthProvider';
import { ShoppingBag, Square, Mail, ArrowRight, CheckCircle2 } from 'lucide-react';

/**
 * The first thing a new seller sees: which channels to connect and what each one
 * saves them, so they are not left staring at an empty dashboard wondering where
 * the data comes from. Disappears once a channel is connected and orders exist.
 */
const CHANNELS = [
  {
    key: 'etsy',
    name: 'Etsy shop',
    icon: ShoppingBag,
    line: 'Reads your orders, buyer names and Etsy fees every hour, so you stop uploading monthly statements.',
  },
  {
    key: 'square',
    name: 'Square',
    icon: Square,
    line: 'Brings card and invoice payments in, and matches each one to the right order.',
  },
  {
    key: 'email',
    name: 'Email receipts',
    icon: Mail,
    line: 'Turns supplier receipts into purchases and updates your material costs.',
  },
];

export default function GettingStarted() {
  const { user } = useAuth();

  const { data: etsy } = useQuery({
    queryKey: ['getting-started-etsy', user?.id],
    enabled: !!user,
    queryFn: () => base44.entities.EtsyConnection.filter({ owner_user_id: user.id, status: 'active' }),
  });
  const { data: square } = useQuery({
    queryKey: ['getting-started-square', user?.id],
    enabled: !!user,
    queryFn: () => base44.entities.SquareConnection.filter({ owner_user_id: user.id, status: 'active' }),
  });
  const { data: mail } = useQuery({
    queryKey: ['getting-started-mail', user?.id],
    enabled: !!user,
    queryFn: () => base44.entities.EmailSyncState.filter({ owner_user_id: user.id }),
  });
  const { data: orderCount } = useQuery({
    queryKey: ['getting-started-orders', user?.id],
    enabled: !!user,
    queryFn: () => base44.entities.EtsyOrder.filter({ owner_user_id: user.id }, '-created_date', 1),
  });

  const connected = {
    etsy: (etsy || []).length > 0,
    square: (square || []).length > 0,
    email: (mail || []).length > 0,
  };
  const anyConnected = Object.values(connected).some(Boolean);
  const hasData = (orderCount || []).length > 0;

  // Once a channel is live and orders have arrived, the dashboard explains itself.
  if (anyConnected && hasData) return null;

  return (
    <section className="mb-6 rounded-2xl border border-stone-200 bg-white p-5 shadow-sm">
      <h2 className="text-lg font-semibold text-stone-900">Get set up</h2>
      <p className="mt-1 text-sm text-stone-600">
        Nothing is connected yet, so there is no data to show. Connect your sales channels once and the
        dashboard fills itself in from then on.
      </p>

      <div className="mt-4 grid gap-3 sm:grid-cols-3">
        {CHANNELS.map((channel) => {
          const isOn = connected[channel.key];
          return (
            <div key={channel.key} className="rounded-xl border border-stone-200 bg-stone-50 p-4">
              <div className="flex items-center gap-2">
                <channel.icon className="h-4 w-4 text-stone-600" />
                <span className="text-sm font-semibold text-stone-800">{channel.name}</span>
                {isOn && (
                  <span className="ml-auto inline-flex items-center gap-1 text-[11px] text-emerald-800">
                    <CheckCircle2 className="h-3 w-3" /> Connected
                  </span>
                )}
              </div>
              <p className="mt-1.5 text-xs leading-relaxed text-stone-600">{channel.line}</p>
            </div>
          );
        })}
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-3">
        <Link
          to="/Settings?tab=integrations"
          className="inline-flex items-center gap-2 rounded-lg bg-stone-900 px-4 py-2 text-sm font-medium text-white hover:bg-stone-800"
        >
          Set up my connections
          <ArrowRight className="h-4 w-4" />
        </Link>
        <span className="text-xs text-stone-500">
          Each one walks you through it, and you can disconnect at any time.
        </span>
      </div>
    </section>
  );
}