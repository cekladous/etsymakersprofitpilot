import React from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Check, X, AlertCircle } from 'lucide-react';
import { format } from 'date-fns';
import { useFeatureAccess } from '@/components/shared/useFeatureAccess';

const PLAN_CONFIG = {
  free: { name: 'Free', price: 0, monthly_imports: 1, reconciliation: false, month_close: false, csv_exports: false, locked_months: false, max_users: 1 },
  maker_plus: { name: 'Maker Plus', price: 9, monthly_imports: -1, reconciliation: true, month_close: true, csv_exports: true, locked_months: false, max_users: 1 },
  maker_pro: { name: 'Maker Pro', price: 14, monthly_imports: -1, reconciliation: true, month_close: true, csv_exports: true, locked_months: true, max_users: 2 }
};

const formatRenewalDate = (dateString) => {
  if (!dateString) return 'Not set';
  try {
    return format(new Date(dateString), 'MMM d, yyyy');
  } catch {
    return dateString;
  }
};

export default function SubscriptionStatus({ subscription }) {
  const { quotesUsedThisMonth, quotesPerMonth, importsThisMonth } = useFeatureAccess();

  if (!subscription) return null;

  const planConfig = PLAN_CONFIG[subscription.plan_id];
  const isExpired = subscription.status === 'expired';
  const isGracePeriod = subscription.status === 'payment_failed';

  return (
    <div className="space-y-4">
      {/* Current Plan Card */}
      <Card className="bg-stone-50 border-stone-200">
        <CardHeader className="pb-3">
          <div className="flex items-center justify-between">
            <CardTitle className="text-lg">Your Plan</CardTitle>
            <Badge className={
              isExpired ? 'bg-red-100 text-red-800' :
              isGracePeriod ? 'bg-amber-100 text-amber-800' :
              subscription.plan_id === 'free' ? 'bg-stone-100 text-stone-800' :
              'bg-emerald-100 text-emerald-800'
            }>
              {isExpired ? 'Expired' : isGracePeriod ? 'Payment Failed' : subscription.plan_id === 'free' ? 'Free' : 'Active'}
            </Badge>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid md:grid-cols-3 gap-4">
            <div>
              <p className="text-xs text-stone-500 uppercase tracking-wide">Plan</p>
              <p className="text-lg font-bold text-stone-900">{planConfig?.name}</p>
              {subscription.founders_pricing && (
                <p className="text-xs text-emerald-600 font-medium mt-1">Founders Pricing</p>
              )}
            </div>
            <div>
              <p className="text-xs text-stone-500 uppercase tracking-wide">Price</p>
              <p className="text-lg font-bold text-stone-900">${planConfig?.price}/mo</p>
            </div>
            <div>
              <p className="text-xs text-stone-500 uppercase tracking-wide">Renewal Date</p>
              <p className="text-lg font-bold text-stone-900">{formatRenewalDate(subscription.current_period_end)}</p>
            </div>
          </div>

          {isGracePeriod && (
            <div className="bg-amber-50 border border-amber-200 rounded-lg p-3 flex items-start gap-2">
              <AlertCircle className="w-4 h-4 text-amber-600 mt-0.5 flex-shrink-0" />
              <div className="text-sm text-amber-700">
                <p className="font-semibold mb-1">Payment Failed</p>
                <p>Please update your payment method. You have until {formatRenewalDate(subscription.grace_period_end)} before access is limited.</p>
              </div>
            </div>
          )}

          {isExpired && (
            <div className="bg-red-50 border border-red-200 rounded-lg p-3 flex items-start gap-2">
              <AlertCircle className="w-4 h-4 text-red-600 mt-0.5 flex-shrink-0" />
              <div className="text-sm text-red-700">
                <p className="font-semibold mb-1">Subscription Expired</p>
                <p>Your data is safe, but you're in read-only mode. Renew your subscription to continue.</p>
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Usage This Month */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-sm">Usage This Month</CardTitle>
        </CardHeader>
        <CardContent className="space-y-2">
          <div className="flex items-center justify-between text-sm">
            <span className="text-stone-600">Quotes used this month</span>
            <span className="font-medium text-stone-800">{quotesPerMonth === -1 ? `${quotesUsedThisMonth} / Unlimited` : `${quotesUsedThisMonth} / ${quotesPerMonth}`}</span>
          </div>
          <div className="flex items-center justify-between text-sm">
            <span className="text-stone-600">Imports used this month</span>
            <span className="font-medium text-stone-800">{planConfig?.monthly_imports === -1 ? `${importsThisMonth} / Unlimited` : `${importsThisMonth} / ${planConfig?.monthly_imports}`}</span>
          </div>
        </CardContent>
      </Card>

      {/* Features List */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-sm">Included Features</CardTitle>
        </CardHeader>
        <CardContent>
          {/*
            A feature the plan does not include is marked with an X, never by fading
            the row. At opacity-50 the label composited to #A5A5A5 on white (2.46)
            and the icon to #ECEAE7 (1.20), which is what read as light-on-light.
          */}
          <div className="grid md:grid-cols-2 gap-3">
            {[
              { label: 'Full Reconciliation', included: !!planConfig?.reconciliation },
              { label: 'Month Close & Audit', included: !!planConfig?.month_close },
              {
                label: `${planConfig?.monthly_imports === -1 ? 'Unlimited' : planConfig?.monthly_imports} Etsy Imports`,
                included: planConfig?.monthly_imports === -1,
              },
              { label: 'CSV Exports', included: !!planConfig?.csv_exports },
              {
                label: `${planConfig?.max_users} User${planConfig?.max_users > 1 ? 's' : ''}`,
                included: planConfig?.max_users > 1,
              },
              { label: 'Locked Months', included: !!planConfig?.locked_months },
            ].map((feature) => (
              <div key={feature.label} className="flex items-start gap-2">
                {feature.included ? (
                  <Check className="w-4 h-4 mt-0.5 flex-shrink-0 text-emerald-600" />
                ) : (
                  <X className="w-4 h-4 mt-0.5 flex-shrink-0 text-stone-400" />
                )}
                <span className={`text-sm ${feature.included ? 'text-stone-700' : 'text-stone-500'}`}>
                  {feature.label}
                </span>
              </div>
            ))}
          </div>
        </CardContent>
      </Card>

      {/* Pricing Message */}
      {subscription.founders_pricing && subscription.plan_id !== 'free' && (
        <Card className="bg-accent border-emerald-200">
          <CardContent className="pt-6">
            <p className="text-sm text-foreground text-center">
              <span className="font-semibold">Founders Pricing</span> — Prices will increase as we add features. Early makers keep this rate locked in forever. 🎯
            </p>
          </CardContent>
        </Card>
      )}
    </div>
  );
}