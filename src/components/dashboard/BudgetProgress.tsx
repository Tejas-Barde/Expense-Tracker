import { barColor, money } from "../../lib/utils";

export interface BudgetRow { $id: string; name: string; color: string; spent: number; budget: number }

/** How each category with a limit is doing, closest to (or furthest past) its limit first. */
export default function BudgetProgress({ rows, totalSpent }: { rows: BudgetRow[]; totalSpent: number }) {
  const limited = rows.filter((row) => row.budget > 0).sort((a, b) => b.spent / b.budget - a.spent / a.budget);
  if (limited.length === 0) return <p className="py-8 text-center text-sm text-mute">Set category limits under <span className="text-accent">Budget & salary</span> to track them here.</p>;
  const budget = limited.reduce((sum, row) => sum + row.budget, 0);
  const spent = limited.reduce((sum, row) => sum + row.spent, 0);
  const over = limited.filter((row) => row.spent > row.budget + 0.004).length;
  const outside = totalSpent - spent;
  return (
    <div>
      <div className="grid grid-cols-3 gap-2 rounded-xl border border-line bg-black/20 p-3 text-xs">
        <div><p className="text-mute">Limits</p><p className="mt-0.5 text-sm font-semibold num">{money(budget)}</p></div>
        <div><p className="text-mute">Spent</p><p className="mt-0.5 text-sm font-semibold num">{money(spent)}</p></div>
        <div><p className="text-mute">{over ? "Over limit" : "Left"}</p><p className={`mt-0.5 text-sm font-semibold num ${over ? "text-red-300" : "text-accent"}`}>{over ? `${over} categor${over === 1 ? "y" : "ies"}` : money(budget - spent)}</p></div>
      </div>
      <ul className="mt-4 space-y-4">
        {limited.map((row) => {
          const used = (row.spent / row.budget) * 100;
          const left = row.budget - row.spent;
          return (
            <li key={row.$id}>
              <div className="flex items-center gap-2.5 text-sm">
                <span className="size-2.5 shrink-0 rounded-full" style={{ background: row.color }} aria-hidden="true" />
                <span className="min-w-0 flex-1 truncate font-medium">{row.name}</span>
                <span className="shrink-0 text-xs text-mute num"><span className="text-sm font-semibold text-text">{money(row.spent)}</span> of {money(row.budget)}</span>
              </div>
              <div role="progressbar" aria-label={`${row.name} limit used`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.min(100, Math.round(used))} className="mt-2 h-2 overflow-hidden rounded-full bg-white/10">
                <div className={`h-full rounded-full transition-[width] duration-700 ${barColor(used)}`} style={{ width: `${Math.min(used, 100)}%` }} />
              </div>
              <p className={`mt-1 flex justify-between text-[11px] num ${left < -0.004 ? "text-red-300" : "text-mute"}`}><span>{used.toFixed(0)}% used</span><span>{left < -0.004 ? `${money(-left)} over` : `${money(left)} left`}</span></p>
            </li>
          );
        })}
      </ul>
      {outside > 0.5 && <p className="mt-4 border-t border-white/10 pt-3 text-xs text-mute">Plus <span className="font-semibold text-text num">{money(outside)}</span> spent where no limit is set.</p>}
    </div>
  );
}
