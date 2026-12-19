import { useState } from "react";
import { PieChart, Pie, Cell, Tooltip, ResponsiveContainer } from "recharts";
import { money } from "../../lib/utils";
import type { Expense } from "../../types";

export interface SpendRow { $id: string; name: string; color: string; spent: number }
interface Props {
  rows: SpendRow[];
  total: number;
  items: Record<string, { expense: Expense; share: number }[]>;
  categoryName: (id: string) => string;
  tooltip: object;
  onAdd?: (categoryId: string) => void;
}

const TOP = 6;
const day = (iso: string) => new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "short" });

/** Where the money went: a donut with the total, then one full-width row per category that opens to its transactions. */
export default function CategorySpend({ rows, total, items, categoryName, tooltip, onAdd }: Props) {
  const [open, setOpen] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  if (rows.length === 0) return <p className="py-8 text-center text-sm text-mute">Your spending by category will appear here.</p>;
  // Hair-thin slices are unreadable, so everything under 3% is drawn as one.
  const big = rows.filter((row) => row.spent / (total || 1) >= 0.03);
  const rest = rows.reduce((sum, row) => sum + row.spent, 0) - big.reduce((sum, row) => sum + row.spent, 0);
  const slices = rest > 0.004 ? [...big, { $id: "__rest__", name: "Smaller categories", color: "#5b6b63", spent: rest }] : big;
  const shown = all || rows.length <= TOP + 1 ? rows : rows.slice(0, TOP);

  return (
    <div className="min-w-0">
      <div className="relative mx-auto h-48 max-w-xs">
        <ResponsiveContainer width="100%" height="100%"><PieChart>
          <Pie data={slices} dataKey="spent" nameKey="name" innerRadius={66} outerRadius={90} paddingAngle={slices.length > 1 ? 2 : 0} cornerRadius={4} stroke="none">
            {slices.map((slice) => <Cell key={slice.$id} fill={slice.color} />)}</Pie>
          <Tooltip {...tooltip} wrapperStyle={{ zIndex: 5 }} formatter={(value: number) => [money(value), "Spent"]} />
        </PieChart></ResponsiveContainer>
        <div className="pointer-events-none absolute inset-0 grid place-content-center text-center">
          <p className="text-lg font-bold num">{money(total)}</p>
          <p className="text-[11px] text-mute">{rows.length} categor{rows.length === 1 ? "y" : "ies"}</p>
        </div>
      </div>

      <ul className="mt-3 space-y-1">
        {shown.map((row) => {
          const share = (row.spent / (total || 1)) * 100;
          const expanded = open === row.$id;
          return (
            <li key={row.$id} className={`min-w-0 rounded-xl border transition ${expanded ? "border-line bg-black/20" : "border-transparent"}`}>
              <button type="button" className="block w-full rounded-xl px-2.5 py-2 text-left hover:bg-white/5" aria-expanded={expanded} onClick={() => setOpen(expanded ? null : row.$id)}>
                <span className="flex items-center gap-2.5 text-sm">
                  <span className="size-2.5 shrink-0 rounded-full" style={{ background: row.color }} aria-hidden="true" />
                  <span className="min-w-0 flex-1 truncate font-medium">{row.name}</span>
                  <span className="shrink-0 font-semibold num">{money(row.spent)}</span>
                  <span className="w-9 shrink-0 text-right text-xs text-mute num">{share < 1 ? "<1" : share.toFixed(0)}%</span>
                  <span aria-hidden="true" className={`shrink-0 text-xs text-mute transition-transform ${expanded ? "rotate-180" : ""}`}>▾</span>
                </span>
                <span role="progressbar" aria-label={`${row.name} share of spend`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(share)} className="mt-1.5 block h-1.5 overflow-hidden rounded-full bg-white/10">
                  <span className="block h-full rounded-full transition-[width] duration-700" style={{ width: `${Math.min(share, 100)}%`, background: row.color }} />
                </span>
              </button>
              {expanded && (
                <div className="expand-in px-2.5 pb-2">
                  <ul className="max-h-64 divide-y divide-white/10 overflow-y-auto">
                    {(items[row.$id] ?? []).map(({ expense, share: mine }) => (
                      <li key={expense.$id} className="flex items-baseline justify-between gap-3 py-2 text-xs">
                        <span className="min-w-0"><span className="block truncate text-text">{expense.note.trim() || "No note"}</span>
                          <span className="block text-mute">{day(expense.timestamp)}{row.$id === "__trip__" ? ` · ${categoryName(expense.categoryId)}` : ""}{expense.amount - mine > 0.004 ? ` · your share of ${money(expense.amount)}` : ""}</span></span>
                        <span className="shrink-0 font-medium num">{money(mine)}</span>
                      </li>
                    ))}
                  </ul>
                  {onAdd && row.$id !== "__trip__" && <button type="button" className="mt-1 min-h-10 w-full rounded-xl border border-dashed border-white/15 text-xs font-semibold text-accent hover:border-accent/60" onClick={() => onAdd(row.$id)}>+ Add to {row.name}</button>}
                </div>
              )}
            </li>
          );
        })}
      </ul>
      {rows.length > TOP + 1 && (
        <button type="button" className="mt-2 min-h-10 w-full rounded-full text-xs font-semibold text-accent hover:bg-accent/10" aria-expanded={all} onClick={() => setAll((value) => !value)}>
          {all ? "Show fewer" : `Show all ${rows.length} categories`}
        </button>
      )}
    </div>
  );
}
