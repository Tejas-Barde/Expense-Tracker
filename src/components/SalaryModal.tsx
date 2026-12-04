import { useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import Modal from "./Modal";
import AmountInput from "./AmountInput";
import { useData } from "../lib/hooks";
import { fundedMonth, shiftMonth } from "../lib/period";
import { recordSalary, removeSalaryCredit, undoSalary } from "../lib/services/salary";
import { summarizeMonth } from "../lib/summary";
import { errorMessage } from "../lib/errors";
import { evaluateAmount, money, monthKey, toLocalInput } from "../lib/utils";

const monthName = (month: string) => new Date(`${month}-01T00:00:00`).toLocaleDateString("en-US", { month: "long", year: "numeric" });
const when = (iso: string) => new Date(iso).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

/** "Salary received": starts the month that this salary pays for and shows what moves to savings. */
export default function SalaryModal({ onClose }: { onClose: () => void }) {
  const { expenses, finance, trips, budgets } = useData();
  const qc = useQueryClient();
  const [amount, setAmount] = useState(String(finance.salary || ""));
  const [dt, setDt] = useState(() => toLocalInput(new Date()));
  const [busy, setBusy] = useState(false);
  const value = evaluateAmount(amount);
  const date = new Date(dt);
  const valid = Number.isFinite(date.getTime());
  const month = valid ? fundedMonth(date) : monthKey();
  const previous = shiftMonth(month, -1);
  const startsEarly = valid && month !== monthKey(date);
  const credits = finance.salaryCredits ?? [];
  const existing = credits.find((item) => item.month === month);
  const leftover = useMemo(() => {
    if (!startsEarly || !(value && value > 0)) return null;
    const salary = budgets[previous]?.salary || finance.salary;
    if (!(salary > 0)) return null;
    const next = { ...finance, salaryCredits: [...credits.filter((item) => item.month !== month), { month, amount: value, timestamp: date.toISOString() }] };
    return salary - summarizeMonth(expenses, next, trips, previous).cashSpent - Math.max(budgets[previous]?.savings ?? 0, 0);
  }, [startsEarly, value, budgets, previous, month, finance, expenses, trips, dt]);

  const refresh = () => { qc.invalidateQueries({ queryKey: ["finance"] }); qc.invalidateQueries({ queryKey: ["budget"] }); };
  const save = async () => {
    setBusy(true);
    try {
      const undo = await recordSalary(value ?? NaN, valid ? date.toISOString() : "");
      refresh();
      toast.success(`Salary for ${monthName(month)} recorded`, {
        duration: 8000,
        action: { label: "Undo", onClick: () => { undoSalary(undo).then(() => { refresh(); toast.success("Salary entry removed"); }).catch((error) => toast.error(errorMessage(error, "Couldn't undo that."))); } },
      });
      onClose();
    } catch (error) { toast.error(errorMessage(error, "Couldn't record the salary. Please try again.")); }
    finally { setBusy(false); }
  };
  const remove = async (target: string) => {
    setBusy(true);
    try { await removeSalaryCredit(target); refresh(); toast.success("Salary entry removed"); }
    catch (error) { toast.error(errorMessage(error, "Couldn't remove it. Please try again.")); }
    finally { setBusy(false); }
  };

  return (
    <Modal title="Salary received" onClose={onClose} footer={
      <button type="button" className="btn w-full disabled:opacity-50" disabled={busy || !(value && value > 0) || !valid} onClick={() => void save()}>{existing ? "Replace salary entry" : "Record salary"}</button>
    }>
      <div className="space-y-4">
        <div><p className="mb-1.5 text-sm font-medium">Amount</p><AmountInput size="lg" value={amount} onChange={setAmount} ariaLabel="Salary amount" /></div>
        <label className="block text-sm font-medium">Credited on
          <input className="input mt-1.5" type="datetime-local" value={dt} max={toLocalInput(new Date())} onChange={(event) => setDt(event.target.value)} /></label>
        {valid && (
          <div className="rounded-2xl border border-line bg-black/20 p-3 text-xs leading-relaxed text-mute">
            {startsEarly
              ? <p><span className="font-semibold text-text">{monthName(month)} starts from this time.</span> Payments and settlements dated after it come out of this salary. Anything earlier stays in {monthName(previous)}.</p>
              : <p>This is the salary for <span className="font-semibold text-text">{monthName(month)}</span>.</p>}
            {leftover !== null && <p className="mt-1.5">{leftover >= 0 ? "Moves to savings" : "Taken from savings (overspent)"}: <span className={`font-semibold num ${leftover < 0 ? "text-red-300" : "text-accent"}`}>{money(Math.abs(leftover))}</span></p>}
          </div>
        )}
        {credits.length > 0 && (
          <ul className="divide-y divide-white/10 rounded-2xl border border-line bg-black/20">
            {[...credits].sort((a, b) => b.month.localeCompare(a.month)).slice(0, 4).map((item) => (
              <li key={item.month} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
                <span><span className="block font-medium">{monthName(item.month)} · <span className="num">{money(item.amount)}</span></span><span className="block text-xs text-mute">Credited {when(item.timestamp)}</span></span>
                <button type="button" className="min-h-10 rounded-full px-3 text-xs text-mute hover:text-red-300 disabled:opacity-40" disabled={busy} onClick={() => void remove(item.month)}>Remove</button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Modal>
  );
}
