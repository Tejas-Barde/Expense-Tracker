import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Link, useOutletContext } from "react-router-dom";
import { toast } from "sonner";
import { PieChart, Pie, Cell, Tooltip, ResponsiveContainer, BarChart, Bar, XAxis, YAxis, Legend, LineChart, Line, CartesianGrid } from "recharts";
import { useData } from "../../lib/hooks";
import { money, monthKey, suggestedDailyLimit, pace, barColor } from "../../lib/utils";
import { accountCashFlow, categorySpend, friendBalances } from "../../lib/services/finance";
import { isSystemCategory } from "../../lib/services/categories";
import { standaloneCashFlow, summarizeMonth } from "../../lib/summary";
import { emiDueLaterThisMonth } from "../../lib/services/emis";
import { buildSavings } from "../../lib/savingsView";
import { categoriesByUse } from "../../lib/quickEntry";
import CountUp from "../CountUp";
import InfoTip from "../InfoTip";
import SalaryModal from "../SalaryModal";
import { periodDate, periodKey } from "../../lib/period";
import type { Expense } from "../../types";

const Card = ({ title, tip: info, children, className = "", glow = false }: { title: ReactNode; tip?: ReactNode; children: ReactNode; className?: string; glow?: boolean }) => (
  <section className={`lift min-w-0 rounded-2xl border border-line bg-panel p-4 ${glow ? "glow-card" : ""} ${className}`}>
    <h3 className="mb-2 flex items-center gap-1.5 text-[13px] text-mute"><span className="truncate">{title}</span>{info && <InfoTip>{info}</InfoTip>}</h3>
    <div className="relative">{children}</div>
  </section>
);
const GREEN = "#3ee6a1", GRID = "rgba(255,255,255,0.08)", AXIS = "#8ea499";
const tooltip = { contentStyle: { background: "rgba(8,17,13,.92)", color: "#eaf4ee", border: "1px solid rgba(255,255,255,.12)", borderRadius: 12, backdropFilter: "blur(12px)" }, itemStyle: { color: "#eaf4ee" }, labelStyle: { color: "#eaf4ee" } };
const signed = (n: number) => `${n < 0 ? "−" : ""}${money(Math.abs(n))}`;

export default function Dashboard({ month }: { month?: Date }) {
  const { categories, expenses, budget, budgets, savingsSettings, finance, trips, emis, loading } = useData(month);
  const outlet = useOutletContext<{ openSavings?: () => void; openExpense?: (draft?: { categoryId?: string }) => void } | undefined>();
  const dayKey = new Date().toDateString();
  // Stable between renders (so the numbers below are only recomputed when something changes), but still rolls over at midnight.
  // After an early salary, today counts as the 1st of the new month.
  const credits = finance.salaryCredits;
  const now = useMemo(() => month ?? periodDate(new Date(), credits), [month, dayKey, credits]);
  const mk = monthKey(now), warned = useRef(false);
  const isPastMonth = !!month && mk !== periodKey(new Date(), credits);
  const [openRow, setOpenRow] = useState<string | null>(null);
  const [showSalary, setShowSalary] = useState(false);
  const credit = credits?.find((item) => item.month === mk);
  const daysInMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();

  const d = useMemo(() => {
    const summary = summarizeMonth(expenses, finance, trips, mk);
    const monthExpenses = summary.expensesInMonth;
    const { byCategory: byCat, tripSpent, categorizedSpent: personal, cashSpent: outflow, reconciliation, mismatch, unrecorded, refunds } = summary;
    const sameDay = (iso: string) => new Date(iso).toDateString() === new Date().toDateString();
    const todayPersonal = monthExpenses.filter((expense) => sameDay(expense.timestamp)).reduce((sum, expense) => sum + categorySpend(expense, finance), 0);
    const rows = [
      ...categories.filter((c) => !isSystemCategory(c)).map((c) => ({ ...c, spent: byCat[c.$id] ?? 0, budget: budget?.limits[c.$id] ?? 0 })),
      { $id: "__trip__", userId: "", name: "Trips", color: "#a78bfa", isDefault: false, spent: tripSpent, budget: 0 },
    ];
    // The transactions behind each category row, newest first.
    const tripIds = new Set(trips.flatMap((trip) => trip.expenseIds));
    const items: Record<string, { expense: Expense; share: number }[]> = {};
    for (const expense of [...monthExpenses].sort((a, b) => b.timestamp.localeCompare(a.timestamp))) {
      const share = categorySpend(expense, finance);
      if (share > 0) (items[tripIds.has(expense.$id) ? "__trip__" : expense.categoryId] ??= []).push({ expense, share });
    }
    const balances = friendBalances(finance);
    const receivable = balances.reduce((sum, row) => sum + row.theyOweYou, 0);
    const payable = balances.reduce((sum, row) => sum + row.youOweThem, 0);
    let cashCum = 0, personalCum = 0;
    const trend = Array.from({ length: isPastMonth ? daysInMonth : now.getDate() }, (_, i) => {
      const dayOf = (iso: string) => periodDate(new Date(iso), finance.salaryCredits).getDate();
      const day = monthExpenses.filter((e) => dayOf(e.timestamp) === i + 1);
      cashCum += day.reduce((s, e) => s + accountCashFlow(e, finance), 0)
        + standaloneCashFlow(finance, (iso) => periodKey(iso, finance.salaryCredits) === mk && dayOf(iso) === i + 1);
      personalCum += day.reduce((s, e) => s + categorySpend(e, finance), 0);
      return { day: i + 1, personal: Math.round(personalCum * 100) / 100, outflow: Math.round(cashCum * 100) / 100 };
    });
    return { items, outflow, personal, tripSpent, reconciliation, mismatch, unrecorded, refunds, todayPersonal, rows, receivable, payable, net: receivable - payable, trend,
      top: [...rows].sort((a, b) => b.spent - a.spent)[0] };
  }, [expenses, categories, budget, finance, trips, mk, isPastMonth, daysInMonth, now]);

  const savings = useMemo(() => buildSavings({ expenses, finance, trips, budgets, settings: savingsSettings, currentMonth: periodKey(new Date(), finance.salaryCredits) }), [expenses, finance, trips, budgets, savingsSettings]);
  const monthEnd = month ? new Date(month.getFullYear(), month.getMonth() + 1, 0) : now;
  const total = budget?.total ?? 0;
  const setAside = Math.max(budget?.savings ?? 0, 0);
  const salary = isPastMonth ? (budget?.salary ?? finance.salary) : finance.salary;
  // Remaining salary follows the bank balance: salary, minus cash outflow, minus what has been moved to the savings account.
  const remaining = salary - d.outflow - setAside;
  const emiLater = isPastMonth ? { total: 0, count: 0 } : emiDueLaterThisMonth(emis, new Date(), mk);
  const limit = isPastMonth ? null : suggestedDailyLimit({
    budgetLeft: total > 0 ? total - d.personal - emiLater.total : null,
    accountLeft: finance.salary > 0 ? remaining - emiLater.total : null,
  }, now);
  const p = pace(total, d.personal, monthEnd);
  const pct = total ? (d.personal / total) * 100 : 0;
  const shares = d.rows.filter((r) => r.spent > 0).sort((a, b) => b.spent - a.spent);
  const rec = d.reconciliation;
  // Most-used categories first, so the one you want is rarely more than a tap away.
  const tiles = useMemo(() => categoriesByUse(categories.filter((c) => !isSystemCategory(c)), expenses), [categories, expenses]);
  const bridge = [
    { label: "Receivables created", sign: "−", value: rec.receivableAdded, tip: "Money you lent, or the shares of costs you paid for others. It left your account but isn't your spending." },
    { label: "Receivables collected", sign: "+", value: rec.receivableCollected, tip: "Money others paid back to you." },
    { label: "Payables created", sign: "+", value: rec.payableAdded, tip: "Your spending that someone else paid for, or that you paid with borrowed money. It didn't leave your account." },
    { label: "Payables settled", sign: "−", value: rec.payableSettled, tip: "Repayments you made. Cash out, but not new spending." },
    { label: "Refunds received", sign: "+", value: d.refunds.received, tip: "Money that came back this month. It lowered cash outflow, but it isn't negative spending this month." },
    { label: "Refunded expenses", sign: "−", value: d.refunds.ofMonthExpenses, tip: "Part of this month's expenses that was refunded, then or later. It no longer counts as spending." },
  ].filter((row) => row.value > 0.004);
  useEffect(() => { if (!isPastMonth && pct > 90 && !warned.current) { warned.current = true; toast.warning(`You've used ${pct.toFixed(0)}% of this month's budget`); } }, [pct, isPastMonth]);
  if (loading) return <div className="space-y-4" role="status" aria-label="Loading"><div className="grid gap-3 sm:grid-cols-2"><div className="skeleton h-44" /><div className="skeleton h-44" /></div><div className="skeleton h-48" /><div className="grid grid-cols-2 gap-3 lg:grid-cols-5"><div className="skeleton h-28" /><div className="skeleton h-28" /><div className="skeleton h-28" /><div className="skeleton h-28" /><div className="skeleton h-28 col-span-2 lg:col-span-1" /></div></div>;

  const pastLeftover = salary > 0 ? salary - d.outflow - setAside : 0;

  return (
    <div className="stagger min-w-0 space-y-4">
      <section className="grid gap-3 sm:grid-cols-2" aria-label="Spending summary">
        <Card glow title={isPastMonth ? "Personal spend" : "Personal spend this month"} className="p-5"
          tip="Your own share of everything: what you'd have spent had you paid for it all yourself. Categories, budgets and the daily limit all use this figure.">
          <p className="text-4xl font-bold tracking-tight text-accent"><CountUp value={d.personal} /></p>
          {total > 0 ? <>
            <div className="mt-4 h-2 overflow-hidden rounded-full bg-white/10"><div className={`h-full rounded-full transition-[width] duration-700 ${barColor(pct)}`} style={{ width: `${Math.min(Math.max(pct, 0), 100)}%` }} /></div>
            <p className="mt-2 flex justify-between gap-3 text-xs text-mute"><span className="num">{money(d.personal)} of {money(total)} budget</span><span className={p.cls}>{p.label}</span></p>
          </> : <p className="mt-3 text-xs text-mute">No spending limit set. <span className="text-accent">Budget & salary</span> lets you add one.</p>}
        </Card>
        <Card title={isPastMonth ? "Cash outflow" : "Cash outflow this month"} className="p-5"
          tip="Money that actually left your bank account, including loans and repayments, minus money that came in. It can differ from personal spend when you split costs or settle with people.">
          <p className="text-4xl font-bold tracking-tight"><CountUp value={d.outflow} /></p>
          <div className="mt-4 space-y-1.5 border-t border-white/10 pt-3 text-sm">
            <p className="flex items-baseline justify-between gap-3"><span className="flex items-center gap-1.5 text-mute">Remaining salary
              <InfoTip align="right">Salary minus cash outflow minus the money you've set aside for savings. Setting aside savings reduces it immediately.</InfoTip></span>
              <span className={`text-lg font-bold ${remaining < 0 ? "text-red-300" : "text-text"}`}>{salary > 0 ? <CountUp value={remaining} format={signed} /> : "—"}</span></p>
            {salary > 0 && <p className="text-[11px] leading-relaxed text-mute num">{money(salary)} salary − {money(d.outflow)} outflow − {money(setAside)} savings</p>}
            {salary <= 0 && <p className="text-[11px] text-mute">Add your salary under Budget & salary.</p>}
          </div>
        </Card>
      </section>

      {!isPastMonth && outlet?.openExpense && tiles.length > 0 && (
        <Card title="Quick add" tip="Tap a category to add a transaction straight into it.">
          <div className="grid grid-cols-3 gap-2 sm:grid-cols-4 lg:grid-cols-6">
            {tiles.map((category) => (
              <button key={category.$id} type="button" onClick={() => outlet.openExpense?.({ categoryId: category.$id })}
                className="chip flex min-h-14 min-w-0 flex-col items-center justify-center gap-1 rounded-2xl border border-line bg-white/5 px-1.5 py-2 text-center hover:border-accent/50"
                aria-label={`Add a ${category.name} transaction`}>
                <span className="size-2.5 rounded-full" style={{ background: category.color }} aria-hidden="true" />
                <span className="w-full truncate text-xs font-medium">{category.name}</span>
              </button>
            ))}
          </div>
        </Card>
      )}

      <Card title="Reconciliation" tip="How cash outflow becomes personal spend: remove what you lent or paid for others, add what others paid for you, and ignore repayments. The totals always tie out.">
        <dl className="space-y-2 text-sm">
          <div className="flex items-baseline justify-between gap-3"><dt>Cash outflow</dt><dd className="font-medium num">{money(d.outflow)}</dd></div>
          {bridge.map((row) => (
            <div key={row.label} className="flex items-baseline justify-between gap-3">
              <dt className="flex items-center gap-1.5 text-mute">{row.label}<InfoTip>{row.tip}</InfoTip></dt>
              <dd className={`shrink-0 font-medium num ${row.sign === "+" ? "text-emerald-300" : "text-red-300"}`}>{row.sign} {money(row.value)}</dd>
            </div>
          ))}
          <div className="flex items-baseline justify-between gap-3 border-t border-white/10 pt-2.5 font-semibold"><dt>Personal spend</dt><dd className="text-accent num">{money(d.personal)}</dd></div>
        </dl>
        {bridge.length === 0 && <p className="mt-3 text-xs text-mute">Nothing was split, lent or borrowed, so both figures match.</p>}
        {(d.unrecorded.paid > 0.004 || d.unrecorded.received > 0.004) && (
          <p className="mt-3 rounded-xl border border-line bg-black/20 p-2.5 text-xs leading-relaxed text-mute">
            {[d.unrecorded.paid > 0.004 ? `${money(d.unrecorded.paid)} repaid` : "", d.unrecorded.received > 0.004 ? `${money(d.unrecorded.received)} received` : ""].filter(Boolean).join(" and ")} without a settlement entry. Counted as cash movement.
          </p>
        )}
        {Math.abs(d.mismatch) > 0.5 && (
          <p role="status" className="mt-3 rounded-xl border border-amber-400/30 bg-amber-400/10 p-2.5 text-xs text-amber-200">A difference of {money(Math.abs(d.mismatch))} couldn't be reconciled. Some older records may be incomplete.</p>
        )}
      </Card>

      <section className="grid grid-cols-2 gap-3 lg:grid-cols-5" aria-label="Key figures">
        <Card title="Monthly salary"><p className="text-xl font-bold"><CountUp value={salary} /></p>
          <p className="mt-0.5 text-xs text-mute">{credit ? `Received ${new Date(credit.timestamp).toLocaleDateString("en-IN", { day: "numeric", month: "short" })}` : salary > 0 ? "Per month" : "Not set"}</p>
          {!isPastMonth && <button type="button" className="mt-1 min-h-8 rounded-full text-xs font-semibold text-accent transition hover:underline" onClick={() => setShowSalary(true)}>+ Salary received</button>}
        </Card>
        <Card title={isPastMonth ? "Average per day" : "Daily limit"} tip={isPastMonth ? undefined : "The lower of your remaining budget and your remaining salary, divided by the days left this month. EMIs still due this month are set aside first."}>
          <p className="text-xl font-bold">{isPastMonth ? <CountUp value={d.personal / daysInMonth} format={(n) => money(Math.round(n))} /> : limit ? <CountUp value={limit.perDay} format={(n) => money(Math.round(n))} /> : "—"}</p>
          <p className={`mt-0.5 text-xs ${!isPastMonth && limit && d.todayPersonal > limit.perDay ? "text-red-300" : "text-mute"}`}>
            {isPastMonth ? `${daysInMonth} days` : limit ? `Today ${money(d.todayPersonal)} · ${limit.limitedBy === "account" ? "by remaining salary" : "by budget"}${emiLater.count ? ` · ${money(emiLater.total)} EMIs due` : ""}` : "Set a budget or salary"}</p>
        </Card>
        {isPastMonth ? (
          <>
            <Card title="Savings set aside"><p className="text-xl font-bold text-accent"><CountUp value={setAside} /></p><p className="mt-0.5 text-xs text-mute">That month</p></Card>
            <Card title="Month-end leftover" tip="Salary not spent that month. It joined your savings when the month closed."><p className={`text-xl font-bold ${pastLeftover < 0 ? "text-red-300" : ""}`}><CountUp value={pastLeftover} format={signed} /></p><p className="mt-0.5 text-xs text-mute">{pastLeftover < 0 ? "Overspent" : "Added to savings"}</p></Card>
          </>
        ) : (
          <>
            <Card glow title="Total savings" tip="Opening balance, plus everything you've set aside, plus the unspent salary left at the end of each completed month.">
              <button type="button" className="block w-full text-left" onClick={() => outlet?.openSavings?.()} aria-label="Open savings">
                <p className="text-xl font-bold text-accent"><CountUp value={savings.total} /></p>
                <p className="mt-0.5 text-xs text-mute num">{money(savings.projectedTotal)} by month end</p>
              </button>
            </Card>
            <Card title="Saved this month" tip="Money set aside this month. It's deducted from remaining salary straight away. Salary still unspent at month end is added to your total savings automatically.">
              <p className="text-xl font-bold"><CountUp value={setAside} /></p>
              <button type="button" className="mt-1 min-h-8 rounded-full text-xs font-semibold text-accent transition hover:underline" onClick={() => outlet?.openSavings?.()}>+ Add to savings</button>
            </Card>
          </>
        )}
        <Card title="Trip spend" className="col-span-2 lg:col-span-1"><p className="text-xl font-bold text-violet-300"><CountUp value={d.tripSpent} /></p><p className="mt-0.5 text-xs text-mute">{d.top?.spent ? `Top category: ${d.top.name}` : "No spending yet"}</p></Card>
      </section>

      <Card title="Receivables & payables" tip="Across all time, grouped by person. Net is what others owe you minus what you owe.">
        <div className="grid grid-cols-3 gap-3">
          <div><p className="text-xs text-mute">Receivable</p><p className="text-lg font-bold text-emerald-400"><CountUp value={d.receivable} /></p></div>
          <div><p className="text-xs text-mute">Payable</p><p className="text-lg font-bold text-red-300"><CountUp value={d.payable} /></p></div>
          <div><p className="text-xs text-mute">Net</p><p className={`text-lg font-bold ${d.net < 0 ? "text-red-300" : "text-emerald-400"}`}><CountUp value={d.net} format={signed} /></p></div>
        </div>
        <p className="mt-2 text-xs text-mute"><Link to="/owing" className="font-semibold text-accent hover:underline">View balances by person</Link></p>
      </Card>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Spend by category">
          {shares.length === 0 ? <p className="py-8 text-center text-sm text-mute">Your spending by category will appear here.</p> : (
            <div className="grid min-w-0 items-start gap-4 md:grid-cols-2">
              <div className="hidden min-w-0 md:block">
                <ResponsiveContainer width="100%" height={220}><PieChart>
                  <Pie data={shares} dataKey="spent" nameKey="name" innerRadius={58} outerRadius={86} paddingAngle={2} stroke="none">
                    {shares.map((r) => <Cell key={r.$id} fill={r.color} />)}</Pie>
                  <Tooltip {...tooltip} formatter={(v: number) => [money(v), "Spent"]} />
                </PieChart></ResponsiveContainer>
              </div>
              <div className={`min-w-0 space-y-3 md:overflow-y-auto md:overscroll-contain md:pr-2 ${openRow ? "md:max-h-[420px]" : "md:max-h-[220px]"}`}>
                {shares.map((r) => {
                  const share = (r.spent / (d.personal || 1)) * 100;
                  return (
                    <div key={r.$id} className="min-w-0">
                      <div className="flex min-w-0 items-center justify-between gap-3 text-sm">
                        <span className="flex min-w-0 items-center gap-1"><button type="button" className="flex min-h-8 min-w-0 items-center gap-2 text-left" aria-expanded={openRow === r.$id} onClick={() => setOpenRow(openRow === r.$id ? null : r.$id)}><span className="size-2.5 shrink-0 rounded-full" style={{ background: r.color }} /><span className="truncate">{r.name}</span><span aria-hidden="true" className={`shrink-0 text-mute transition-transform ${openRow === r.$id ? "rotate-180" : ""}`}>▾</span></button>{!isPastMonth && outlet?.openExpense && r.$id !== "__trip__" && <button type="button" className="grid size-8 shrink-0 place-items-center rounded-full text-accent hover:bg-accent/10" aria-label={`Add to ${r.name}`} onClick={() => outlet.openExpense?.({ categoryId: r.$id })}>+</button>}</span>
                        <span className="shrink-0 text-right num"><span className="font-medium">{money(r.spent)}</span><span className="ml-2 text-xs text-mute">{share.toFixed(0)}%</span></span>
                      </div>
                      <div role="progressbar" aria-label={`${r.name} share of spend`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(share)} className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-white/10">
                        <div className="h-full rounded-full transition-[width] duration-700" style={{ width: `${Math.min(share, 100)}%`, background: r.color }} />
                      </div>
                      {openRow === r.$id && (
                        <ul className="expand-in mt-2 divide-y divide-white/10 rounded-xl border border-line bg-black/20">
                          {(d.items[r.$id] ?? []).map(({ expense, share: mine }) => (
                            <li key={expense.$id} className="flex items-baseline justify-between gap-3 px-3 py-2 text-xs">
                              <span className="min-w-0"><span className="block truncate text-text">{expense.note.trim() || "No note"}</span>
                                <span className="block text-mute">{new Date(expense.timestamp).toLocaleDateString("en-IN", { day: "numeric", month: "short" })}{r.$id === "__trip__" ? ` · ${categories.find((c) => c.$id === expense.categoryId)?.name ?? "Uncategorised"}` : ""}{expense.amount - mine > 0.004 ? ` · your share of ${money(expense.amount)}` : ""}</span></span>
                              <span className="shrink-0 font-medium num">{money(mine)}</span>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </Card>
        <Card title="Budget vs actual">
          <ResponsiveContainer width="100%" height={260}><BarChart data={d.rows.filter((r) => r.spent > 0 || r.budget > 0)}>
            <XAxis dataKey="name" tick={{ fill: AXIS, fontSize: 11 }} tickFormatter={(name: string) => name.length > 9 ? `${name.slice(0, 8)}…` : name} interval="preserveStartEnd" stroke={GRID} />
            <YAxis width={48} tick={{ fill: AXIS, fontSize: 10 }} stroke={GRID} />
            <Tooltip {...tooltip} cursor={{ fill: "rgba(255,255,255,.04)" }} formatter={(v: number) => money(v)} /><Legend />
            <Bar dataKey="budget" fill="rgba(255,255,255,.2)" name="Budget" radius={[6, 6, 0, 0]} /><Bar dataKey="spent" fill={GREEN} name="Spent" radius={[6, 6, 0, 0]} /></BarChart></ResponsiveContainer></Card>
        <div className="lg:col-span-2"><Card title="Cumulative spend">
          <ResponsiveContainer width="100%" height={240}><LineChart data={d.trend}>
            <CartesianGrid stroke={GRID} /><XAxis dataKey="day" tick={{ fill: AXIS, fontSize: 11 }} stroke={GRID} /><YAxis tick={{ fill: AXIS, fontSize: 11 }} stroke={GRID} />
            <Tooltip {...tooltip} formatter={(v: number) => money(v)} labelFormatter={(l) => `Day ${l}`} /><Legend />
            <Line dataKey="personal" name="Personal spend" stroke={GREEN} strokeWidth={2.5} dot={false} />
            <Line dataKey="outflow" name="Cash outflow" stroke={AXIS} strokeWidth={2} strokeDasharray="5 4" dot={false} /></LineChart></ResponsiveContainer></Card></div>
      </div>
      <Card title="Category budgets"><div className="space-y-3">
        {d.rows.filter((r) => r.budget > 0).map((r) => { const x = (r.spent / r.budget) * 100; return (
          <div key={r.$id}><div className="flex justify-between text-sm"><span>{r.name}</span><span className="text-mute num">{money(r.spent)} / {money(r.budget)}</span></div>
            <div className="mt-1 h-2 overflow-hidden rounded-full bg-white/10"><div className={`h-2 rounded-full transition-[width] duration-700 ${barColor(x)}`} style={{ width: `${Math.min(x, 100)}%` }} /></div></div>); })}
        {!d.rows.some((r) => r.budget > 0) && <p className="text-sm text-mute">Set category limits under Budget & salary to track them here.</p>}</div></Card>
      {showSalary && <SalaryModal onClose={() => setShowSalary(false)} />}
    </div>
  );
}
