import { useMemo } from "react";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis, type TooltipContentProps } from "recharts";
import type { NameType, ValueType } from "recharts/types/component/DefaultTooltipContent";
import type { Job } from "@/types";

/**
 * Single-series bar chart: openings first discovered per day (last 14 days).
 * One series → no legend; the card title names it. Thin bars, 4px rounded
 * data-ends, recessive grid, hover tooltip.
 */
export function DiscoveryChart({ jobs }: { jobs: Job[] }) {
  const data = useMemo(() => {
    const days = 14;
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const buckets = Array.from({ length: days }, (_, i) => {
      const d = new Date(today);
      d.setDate(d.getDate() - (days - 1 - i));
      return { date: d, label: d.toLocaleDateString("en-IN", { day: "numeric", month: "short" }), count: 0 };
    });
    for (const j of jobs) {
      const d = new Date(j.firstDiscoveredAt);
      d.setHours(0, 0, 0, 0);
      const idx = Math.round((d.getTime() - buckets[0].date.getTime()) / 864e5);
      if (idx >= 0 && idx < days) buckets[idx].count++;
    }
    return buckets.map(({ label, count }) => ({ label, count }));
  }, [jobs]);

  const total = data.reduce((s, d) => s + d.count, 0);

  return (
    <div>
      <p className="text-3xl font-semibold tracking-tight text-ink-950 tabular-nums">{total}</p>
      <p className="text-[12.5px] text-ink-500">openings discovered in the last 14 days</p>
      <div className="mt-4 h-40" role="img" aria-label={`Bar chart: ${total} openings discovered over the last 14 days`}>
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={data} margin={{ top: 4, right: 0, bottom: 0, left: -28 }} barCategoryGap="28%">
            <CartesianGrid vertical={false} stroke="var(--color-ink-100)" />
            <XAxis
              dataKey="label"
              tickLine={false}
              axisLine={{ stroke: "var(--color-ink-200)" }}
              tick={{ fontSize: 10.5, fill: "var(--color-ink-400)" }}
              interval={3}
            />
            <YAxis allowDecimals={false} tickLine={false} axisLine={false} tick={{ fontSize: 10.5, fill: "var(--color-ink-400)" }} />
            <Tooltip cursor={{ fill: "var(--color-ink-50)" }} content={ChartTooltip} />
            <Bar dataKey="count" fill="var(--color-signal-600)" radius={[4, 4, 0, 0]} maxBarSize={14} activeBar={{ fill: "var(--color-signal-700)" }} />
          </BarChart>
        </ResponsiveContainer>
      </div>
      {/* table view for screen readers */}
      <table className="sr-only">
        <caption>Openings discovered per day</caption>
        <tbody>
          {data.map((d) => (
            <tr key={d.label}>
              <th>{d.label}</th>
              <td>{d.count}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function ChartTooltip({ active, payload, label }: TooltipContentProps<ValueType, NameType>) {
  if (!active || !payload?.length) return null;
  const v = Number(payload[0].value);
  return (
    <div className="rounded-lg border border-ink-200 bg-white px-3 py-2 text-[12px] shadow-lift">
      <p className="font-medium text-ink-900">{label}</p>
      <p className="text-ink-600">
        <span className="font-semibold text-ink-950 tabular-nums">{v}</span> {v === 1 ? "opening" : "openings"} discovered
      </p>
    </div>
  );
}
