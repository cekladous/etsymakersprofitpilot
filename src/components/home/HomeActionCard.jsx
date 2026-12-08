import React from "react";
import { Link } from "react-router-dom";
import { Card, CardContent } from "@/components/ui/card";
import { ChevronRight } from "lucide-react";

const TONES = {
  emerald: { chip: "bg-emerald-50", icon: "text-emerald-600" },
  amber: { chip: "bg-amber-50", icon: "text-amber-600" },
  rose: { chip: "bg-rose-50", icon: "text-rose-600" },
  blue: { chip: "bg-blue-50", icon: "text-blue-600" },
  purple: { chip: "bg-purple-50", icon: "text-purple-600" },
};

const LINE_TONES = {
  rose: "text-rose-600",
  amber: "text-amber-700",
  emerald: "text-emerald-700",
  stone: "text-stone-500",
};

/**
 * One "what needs doing today" card. A count of zero never renders as a dead
 * zero: it shows calmText instead, and the card still links to its list.
 */
export default function HomeActionCard({
  to,
  icon: Icon,
  tone = "stone",
  title,
  value = null,
  suffix = "",
  calmText = "",
  lines = [],
  className = "",
}) {
  const palette = TONES[tone] || TONES.blue;
  const hasValue = value !== null && value !== undefined;

  return (
    <Link to={to} className={`group block h-full ${className}`}>
      <Card className="h-full bg-white/80 backdrop-blur border-stone-200 hover:shadow-lg hover:scale-[1.01] transition-all duration-300">
        <CardContent className="p-5">
          <div className="flex items-start gap-3">
            <div className={`p-2.5 rounded-lg shrink-0 ${palette.chip}`}>
              <Icon className={`w-5 h-5 ${palette.icon}`} />
            </div>
            <div className="min-w-0 flex-1">
              <div className="text-xs text-stone-500 uppercase tracking-wide">{title}</div>
              {hasValue ? (
                <div className="text-3xl font-bold text-stone-900 leading-tight">{value}</div>
              ) : (
                <div className="text-base font-medium text-stone-700 leading-snug mt-0.5">{calmText}</div>
              )}
              {suffix && <div className="text-xs text-stone-500 mt-0.5">{suffix}</div>}
            </div>
            <ChevronRight className="w-4 h-4 text-stone-300 group-hover:text-stone-500 mt-1 shrink-0" />
          </div>

          {lines.length > 0 && (
            <div className="mt-4 space-y-1.5 border-t border-stone-100 pt-3">
              {lines.map((line, index) => (
                <div
                  key={index}
                  className={`text-sm flex items-baseline gap-1.5 ${LINE_TONES[line.tone] || LINE_TONES.stone}`}
                >
                  <span className="w-1 h-1 rounded-full bg-current opacity-60 shrink-0 translate-y-[-2px]" />
                  <span>{line.text}</span>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </Link>
  );
}