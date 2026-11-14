import { useEffect, useMemo, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import Modal from "../Modal";
import AmountInput from "../AmountInput";
import InfoTip from "../InfoTip";
import { useData } from "../../lib/hooks";
import { saveBudget } from "../../lib/services/budgets";
import { saveSalary } from "../../lib/services/finance";
import { errorMessage } from "../../lib/errors";
import { isSystemCategory } from "../../lib/services/categories";
import { evaluateAmount, money, round2 } from "../../lib/utils";

/** Empty means zero; a sum like "5000+2000" is read like a calculator; anything unreadable is NaN. */
const num = (text: string) => (text.trim() === "" ? 0 : (evaluateAmount(text) ?? NaN));
const bad = (text: string) => { const value = num(text); return Number.isNaN(value) || value < 0; };

const Section = ({ title, hint, children }: { title: string; hint?: React.ReactNode; children: React.ReactNode }) => (
  <section className="space-y-2.5">
    <h3 className="flex items-center gap-1.5 text-sm font-semibold">{title}{hint && <InfoTip>{hint}</InfoTip>}</h3>
    {children}
  </section>
);

export default function BudgetForm({ onClose }: { onClose: () => void }) {
  const { uid, mk, categories, budget, finance, loading } = useData(); const qc = useQueryClient();
  const [salary, setSalary] = useState(String(finance.salary || ""));
  const [savings, setSavings] = useState(String(budget?.savings ?? ""));
  const [total, setTotal] = useState(String(budget?.total ?? ""));
  const [limits, setLimits] = useState<Record<string, string>>(Object.fromEntries(Object.entries(budget?.limits ?? {}).map(([k, v]) => [k, String(v)])));
  const [submitted, setSubmitted] = useState(false);
  useEffect(() => {
    if (!loading) {
      setSalary(String(finance.salary || "")); setSavings(String(budget?.savings ?? "")); setTotal(String(budget?.total ?? ""));
      setLimits(Object.fromEntries(Object.entries(budget?.limits ?? {}).map(([k, v]) => [k, String(v)])));
    }
  }, [loading, budget, finance.salary]);
  const monthLabel = new Date(`${mk}-01T00:00:00`).toLocaleDateString("en-US", { month: "long", year: "numeric" });
  const visible = useMemo(() => categories.filter((c) => !isSystemCategory(c)), [categories]);

  const salaryN = num(salary), savingsN = num(savings), totalN = num(total);
  const limitValues = Object.values(limits).map(num).filter((n) => Number.isFinite(n) && n > 0);
  const limitSum = limitValues.reduce((sum, n) => sum + n, 0);
  const errors: Record<string, string> = {};
  if (bad(salary)) errors.salary = "Enter a valid salary.";
  if (bad(savings)) errors.savings = "Enter a valid savings amount.";
  if (bad(total)) errors.total = "Enter a valid spending limit.";
  if (Object.values(limits).some(bad)) errors.limits = "Category limits must be valid amounts.";
  if (salaryN > 0 && savingsN > salaryN) errors.savings = "Savings can't be more than your salary.";

  // Where the salary goes: savings, the spending limit, and whatever has not been given a job yet.
  const unallocated = salaryN - savingsN - totalN;
  const pct = (part: number) => (salaryN > 0 ? Math.max(0, Math.min(100, (part / salaryN) * 100)) : 0);
  const unassignedLimit = totalN - limitSum;
  const emptyCategories = visible.filter((c) => !(num(limits[c.$id] ?? "") > 0));

  const spread = () => {
    if (unassignedLimit <= 0 || emptyCategories.length === 0) return;
    const share = Math.floor((unassignedLimit / emptyCategories.length) * 100) / 100;
    setLimits({ ...limits, ...Object.fromEntries(emptyCategories.map((c) => [c.$id, String(share)])) });
  };

  const m = useMutation({
    mutationFn: async () => {
      await saveBudget(uid, mk, totalN, Object.fromEntries(Object.entries(limits).filter(([, v]) => num(v) > 0).map(([k, v]) => [k, num(v)])), budget?.id ?? null, savingsN, salaryN);
      await saveSalary(salaryN);
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["budget"] }); qc.invalidateQueries({ queryKey: ["finance", uid] }); toast.success("Budget saved"); onClose(); },
    onError: (e: unknown) => toast.error(errorMessage(e, "Couldn't save your budget. Please try again.")),
  });
  if (loading) return <Modal title="Budget & salary" onClose={onClose}><div className="space-y-3 py-2" role="status" aria-label="Loading"><div className="skeleton h-12" /><div className="skeleton h-12" /><div className="skeleton h-12" /></div></Modal>;
  const err = (key: string) => (submitted ? errors[key] : undefined);
  const Err = ({ k }: { k: string }) => err(k) ? <p role="alert" className="text-xs text-red-300">{err(k)}</p> : null;

  return (
    <Modal title="Budget & salary" onClose={onClose} footer={
      <button className="btn w-full disabled:opacity-50" type="submit" form="budget-form" disabled={m.isPending}>{m.isPending ? "Saving…" : "Save budget"}</button>
    }>
      <form id="budget-form" className="space-y-5" noValidate onSubmit={(event) => {
        event.preventDefault(); setSubmitted(true);
        if (Object.keys(errors).length) { toast.error(Object.values(errors)[0]); return; }
        m.mutate();
      }}>
        <Section title="Monthly salary" hint="Used for your remaining salary and savings. Applies from this month onward.">
          <AmountInput value={salary} onChange={setSalary} ariaLabel="Monthly salary" invalid={!!err("salary")} />
          <Err k="salary" />
        </Section>

        <Section title={`Savings, ${monthLabel}`} hint="Money you move to another account this month. It is deducted from your remaining salary straight away. Whatever salary is left at month end is added to your savings automatically.">
          <AmountInput value={savings} onChange={setSavings} ariaLabel="Savings this month" invalid={!!err("savings")} />
          {salaryN > 0 && (
            <div className="flex flex-wrap gap-2">
              {[10, 20, 30].map((p) => <button key={p} type="button" className="chip min-h-9 rounded-full border border-line bg-white/5 px-3 text-xs font-medium text-mute hover:border-accent/50 hover:text-text" onClick={() => setSavings(String(round2(salaryN * p / 100)))}>{p}% of salary</button>)}
            </div>
          )}
          <Err k="savings" />
        </Section>

        <Section title="Spending limit" hint="The most you plan to spend this month on yourself. Budgets track your personal spend, not money you lend or repay.">
          <AmountInput value={total} onChange={setTotal} ariaLabel="Spending limit" invalid={!!err("total")} />
          {salaryN > 0 && salaryN - savingsN > 0 && (
            <div className="flex flex-wrap gap-2">
              <button type="button" className="chip min-h-9 rounded-full border border-line bg-white/5 px-3 text-xs font-medium text-mute hover:border-accent/50 hover:text-text" onClick={() => setTotal(String(round2(salaryN - savingsN)))}>Salary − savings · {money(salaryN - savingsN)}</button>
              {[80, 90].map((p) => <button key={p} type="button" className="chip min-h-9 rounded-full border border-line bg-white/5 px-3 text-xs font-medium text-mute hover:border-accent/50 hover:text-text" onClick={() => setTotal(String(round2((salaryN - savingsN) * p / 100)))}>{p}% of that</button>)}
            </div>
          )}
          <Err k="total" />
        </Section>

        {salaryN > 0 && (
          <div className="rounded-2xl border border-line bg-black/20 p-3" aria-label="How your salary is split">
            <div className="flex h-2.5 overflow-hidden rounded-full bg-white/10">
              <div className="bg-sky-400 transition-[width] duration-500" style={{ width: `${pct(savingsN)}%` }} />
              <div className="bg-accent transition-[width] duration-500" style={{ width: `${pct(totalN)}%` }} />
            </div>
            <dl className="mt-2.5 grid grid-cols-3 gap-2 text-xs">
              <div><dt className="flex items-center gap-1.5 text-mute"><span className="size-2 rounded-full bg-sky-400" />Savings</dt><dd className="mt-0.5 font-semibold num">{money(savingsN || 0)}</dd></div>
              <div><dt className="flex items-center gap-1.5 text-mute"><span className="size-2 rounded-full bg-accent" />Spending</dt><dd className="mt-0.5 font-semibold num">{money(totalN || 0)}</dd></div>
              <div><dt className="text-mute">{unallocated >= 0 ? "Unallocated" : "Over by"}</dt><dd className={`mt-0.5 font-semibold num ${unallocated < 0 ? "text-amber-300" : ""}`}>{money(Math.abs(unallocated || 0))}</dd></div>
            </dl>
            {unallocated < 0 && <p className="expand-in mt-2 text-xs text-amber-200">Savings and spending add up to more than your salary.</p>}
          </div>
        )}

        <Section title="Category limits" hint="Optional. Set a ceiling per category and the dashboard tracks each one.">
          {totalN > 0 && (
            <div className="rounded-2xl border border-line bg-black/20 p-3">
              <div className="flex items-baseline justify-between gap-3 text-xs"><span className="text-mute">Assigned</span><span className="font-semibold num">{money(limitSum)} of {money(totalN)}</span></div>
              <div className="mt-2 h-2 overflow-hidden rounded-full bg-white/10"><div className={`h-full rounded-full transition-[width] duration-500 ${limitSum > totalN ? "bg-amber-400" : "bg-accent"}`} style={{ width: `${Math.min(100, (limitSum / totalN) * 100)}%` }} /></div>
              <div className="mt-2.5 flex flex-wrap items-center gap-2">
                <button type="button" className="chip min-h-9 rounded-full border border-line bg-white/5 px-3 text-xs font-medium text-mute hover:border-accent/50 hover:text-text disabled:opacity-40" disabled={unassignedLimit <= 0 || emptyCategories.length === 0} onClick={spread}>
                  Spread {money(Math.max(unassignedLimit, 0))} over {emptyCategories.length} empty categor{emptyCategories.length === 1 ? "y" : "ies"}</button>
                {limitSum > 0 && <button type="button" className="chip min-h-9 rounded-full px-3 text-xs font-medium text-mute hover:text-text" onClick={() => setLimits({})}>Clear all</button>}
              </div>
              {limitSum > totalN && <p className="expand-in mt-2 text-xs text-amber-200">Category limits add up to {money(limitSum - totalN)} more than your spending limit.</p>}
            </div>
          )}
          <div className="space-y-2">
            {visible.map((c) => (
              <div key={c.$id} className="flex items-center gap-3">
                <span className="size-3 shrink-0 rounded-full" style={{ background: c.color }} aria-hidden="true" />
                <span className="min-w-0 flex-1 truncate text-sm">{c.name}</span>
                <AmountInput className="w-32 shrink-0" value={limits[c.$id] ?? ""} onChange={(value) => setLimits({ ...limits, [c.$id]: value })} ariaLabel={`${c.name} limit`} placeholder="No limit" noPreview />
              </div>
            ))}
          </div>
          <Err k="limits" />
        </Section>
      </form>
    </Modal>
  );
}
