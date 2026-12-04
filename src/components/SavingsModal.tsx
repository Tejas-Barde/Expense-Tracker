import { useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import Modal from "./Modal";
import AmountInput from "./AmountInput";
import InfoTip from "./InfoTip";
import { useData } from "../lib/hooks";
import { buildSavings } from "../lib/savingsView";
import { addToSavings, setMonthSavings } from "../lib/services/budgets";
import { saveSavingsSettings } from "../lib/services/savings";
import { periodKey } from "../lib/period";
import { errorMessage } from "../lib/errors";
import { evaluateAmount, money, round2 } from "../lib/utils";

const monthName = (month: string) => new Date(`${month}-01T00:00:00`).toLocaleDateString("en-US", { month: "short", year: "numeric" });

/** Add to this month's savings, see the running total and the month-by-month history, and set the opening balance. */
export default function SavingsModal({ onClose }: { onClose: () => void }) {
  const { expenses, finance, trips, budgets, savingsSettings } = useData();
  const qc = useQueryClient();
  const currentMonth = periodKey(new Date(), finance.salaryCredits);
  const savings = useMemo(() => buildSavings({ expenses, finance, trips, budgets, settings: savingsSettings, currentMonth }), [expenses, finance, trips, budgets, savingsSettings, currentMonth]);
  const [amount, setAmount] = useState("");
  const [opening, setOpening] = useState(String(savingsSettings.opening || ""));
  const [start, setStart] = useState(savingsSettings.startMonth);
  const [busy, setBusy] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const value = amount.trim() === "" ? 0 : (evaluateAmount(amount) ?? NaN);
  const salary = finance.salary;
  const remainingAfter = savings.thisMonth.leftover - (Number.isFinite(value) ? value : 0);
  const refresh = () => { qc.invalidateQueries({ queryKey: ["budget"] }); qc.invalidateQueries({ queryKey: ["savings"] }); };

  const add = async () => {
    if (!(value > 0)) { toast.error("Enter an amount greater than zero."); return; }
    setBusy(true);
    const before = savings.thisMonth.setAside;
    try {
      await addToSavings(currentMonth, value); refresh(); setAmount("");
      toast.success(`${money(value)} added to savings`, {
        duration: 8000,
        action: { label: "Undo", onClick: () => { setMonthSavings(currentMonth, before).then(() => { refresh(); toast.success("Savings restored"); }).catch((error) => toast.error(errorMessage(error, "Couldn't undo that."))); } },
      });
    }
    catch (error) { toast.error(errorMessage(error, "Couldn't add to savings. Please try again.")); }
    finally { setBusy(false); }
  };
  const saveSettings = async () => {
    const parsed = opening.trim() === "" ? 0 : evaluateAmount(opening);
    if (parsed === null || parsed < 0) { toast.error("Enter a valid opening balance."); return; }
    setBusy(true);
    try { await saveSavingsSettings({ opening: parsed, startMonth: start }); refresh(); toast.success("Savings settings saved"); setShowSettings(false); }
    catch (error) { toast.error(errorMessage(error, "Couldn't save the settings.")); }
    finally { setBusy(false); }
  };

  return (
    <Modal title="Savings" onClose={onClose}>
      <div className="space-y-5">
        <section className="grid grid-cols-2 gap-3">
          <div className="glow-card rounded-2xl border border-line bg-panel p-4">
            <p className="flex items-center gap-1.5 text-xs text-mute">Total savings
              <InfoTip>Opening balance, plus everything you set aside, plus the unspent salary left at the end of each completed month.</InfoTip></p>
            <p className="mt-1 text-2xl font-bold text-accent num">{money(savings.total)}</p>
            <p className="mt-0.5 text-[11px] text-mute">{money(savings.projectedTotal)} projected at month end</p>
          </div>
          <div className="rounded-2xl border border-line bg-panel p-4">
            <p className="flex items-center gap-1.5 text-xs text-mute">This month
              <InfoTip align="right">Money you set aside this month. It is deducted from your remaining salary straight away, because it sits in another account.</InfoTip></p>
            <p className="mt-1 text-2xl font-bold num">{money(savings.thisMonth.setAside)}</p>
            <p className="mt-0.5 text-[11px] text-mute">+ {money(Math.max(savings.thisMonth.leftover, 0))} unspent so far</p>
          </div>
        </section>

        <section className="space-y-3">
          <h3 className="text-sm font-semibold">Add to savings</h3>
          <AmountInput value={amount} onChange={setAmount} ariaLabel="Amount to add to savings" quick={[1000, 5000, 10000]} />
          {salary > 0 && (
            <div className="flex flex-wrap gap-2">
              {[10, 20, 30].map((pct) => (
                <button key={pct} type="button" className="chip min-h-9 rounded-full border border-line bg-white/5 px-3 text-xs font-medium text-mute hover:border-accent/50 hover:text-text" onClick={() => setAmount(String(round2(salary * pct / 100)))}>{pct}% of salary</button>
              ))}
            </div>
          )}
          {value > 0 && Number.isFinite(value) && salary > 0 && (
            <p className="expand-in rounded-xl border border-line bg-black/20 p-3 text-xs text-mute">
              Remaining salary after this: <span className={`font-semibold num ${remainingAfter < 0 ? "text-red-300" : "text-text"}`}>{remainingAfter < 0 ? "−" : ""}{money(Math.abs(remainingAfter))}</span>
              {remainingAfter < 0 && <span className="text-red-300"> · more than you have left this month</span>}
            </p>
          )}
          <button type="button" className="btn w-full disabled:opacity-50" disabled={busy || !(value > 0)} onClick={() => void add()}>Add to savings</button>
        </section>

        <section>
          <h3 className="mb-2 text-sm font-semibold">History</h3>
          <ul className="divide-y divide-white/10 overflow-hidden rounded-2xl border border-line bg-black/20">
            {[...savings.months].reverse().map((entry) => (
              <li key={entry.month} className="flex items-center justify-between gap-3 px-3 py-2.5 text-sm">
                <span className="min-w-0"><span className="block font-medium">{monthName(entry.month)}</span>
                  <span className="block text-xs text-mute">Set aside {money(entry.setAside)} · {entry.leftover >= 0 ? "unspent" : "overspent"} {money(Math.abs(entry.leftover))}</span></span>
                <span className="shrink-0 text-right"><span className={`block font-semibold num ${entry.completed && entry.setAside + entry.leftover < 0 ? "text-red-300" : ""}`}>{money(entry.completed ? entry.setAside + entry.leftover : entry.setAside)}</span>
                  <span className="block text-[11px] text-mute">{entry.completed ? "Added to total" : "In progress"}</span></span>
              </li>
            ))}
            {savings.months.length === 1 && <li className="px-3 py-2.5 text-xs text-mute">Earlier months appear here once tracking has run for more than a month.</li>}
          </ul>
        </section>

        <section>
          <button type="button" className="flex min-h-11 w-full items-center justify-between text-sm font-semibold" aria-expanded={showSettings} onClick={() => setShowSettings((v) => !v)}>
            Opening balance and start month <span className="text-mute">{showSettings ? "Hide" : "Edit"}</span>
          </button>
          {showSettings && (
            <div className="expand-in mt-2 space-y-3 rounded-2xl border border-line bg-black/20 p-3">
              <label className="block text-xs text-mute">Savings you already had before tracking
                <div className="mt-1"><AmountInput value={opening} onChange={setOpening} ariaLabel="Opening savings balance" /></div></label>
              <label className="block text-xs text-mute">Track from
                <input className="input mt-1" type="month" value={start} onChange={(event) => setStart(event.target.value)} /></label>
              <p className="text-[11px] leading-relaxed text-mute">Each month from this one onward adds its set-aside and unspent salary to your total. Unspent salary uses the salary saved with that month's budget.</p>
              <button type="button" className="btn-ghost w-full disabled:opacity-50" disabled={busy} onClick={() => void saveSettings()}>Save</button>
            </div>
          )}
        </section>
      </div>
    </Modal>
  );
}
