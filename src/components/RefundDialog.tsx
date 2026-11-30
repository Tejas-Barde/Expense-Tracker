import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import Modal from "./Modal";
import AmountInput from "./AmountInput";
import InfoTip from "./InfoTip";
import { useData } from "../lib/hooks";
import { addRefund, refundableAmount, removeRefund, refundedTotal } from "../lib/services/finance";
import { errorMessage } from "../lib/errors";
import { dayLabel, evaluateAmount, money, toLocalInput } from "../lib/utils";
import type { Expense } from "../types";

/**
 * Record money that came back for a transaction (a cancelled booking, a returned item). The refunded amount stops counting
 * as spending in the category and trip, whoever it came from. It is shown as money received on the date you choose.
 */
export default function RefundDialog({ expense, onClose }: { expense: Expense; onClose: () => void }) {
  const { finance, categories } = useData();
  const qc = useQueryClient();
  const room = refundableAmount(expense, finance);
  const already = refundedTotal(expense.$id, finance);
  const past = (finance.refunds ?? []).filter((item) => item.expenseId === expense.$id);
  const [amount, setAmount] = useState(room > 0 ? String(room) : "");
  const [when, setWhen] = useState<"today" | "yesterday" | "custom">("today");
  const [custom, setCustom] = useState(toLocalInput(new Date()));
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const category = categories.find((item) => item.$id === expense.categoryId);
  const value = amount.trim() === "" ? NaN : (evaluateAmount(amount) ?? NaN);
  const yesterday = new Date(); yesterday.setDate(yesterday.getDate() - 1);
  const timestamp = when === "today" ? new Date().toISOString() : when === "yesterday" ? yesterday.toISOString() : new Date(custom).toISOString();
  const error = !(value > 0) ? "Enter the amount that came back." : value > room + 0.005 ? `You can refund up to ${money(room)}.` : !Number.isFinite(new Date(timestamp).getTime()) ? "Choose a valid date." : "";
  const refresh = () => ["finance", "expenses", "trips"].forEach((key) => qc.invalidateQueries({ queryKey: [key] }));

  const save = async () => {
    setSubmitted(true);
    if (error) return;
    setBusy(true);
    try {
      const refund = await addRefund(expense, value, timestamp, note);
      refresh();
      toast.success(`${money(refund.amount)} refund recorded`, {
        duration: 9000,
        action: { label: "Undo", onClick: () => { removeRefund(refund.id).then(() => { refresh(); toast.success("Refund removed"); }).catch((e) => toast.error(errorMessage(e, "Couldn't undo the refund."))); } },
      });
      onClose();
    } catch (e) { toast.error(errorMessage(e, "Couldn't record the refund. Please try again.")); }
    finally { setBusy(false); }
  };
  const remove = async (id: string) => {
    setBusy(true);
    try { await removeRefund(id); refresh(); toast.success("Refund removed"); if (past.length === 1) onClose(); }
    catch (e) { toast.error(errorMessage(e, "Couldn't remove the refund.")); }
    finally { setBusy(false); }
  };
  const chip = (active: boolean) => `chip min-h-10 rounded-full border px-3 text-sm ${active ? "border-accent/70 bg-accent/10 font-medium text-text" : "border-line bg-white/5 text-mute hover:border-white/25 hover:text-text"}`;

  return (
    <Modal title="Record a refund" onClose={() => { if (!busy) onClose(); }} footer={
      room > 0 ? <button type="button" className="btn w-full disabled:opacity-50" disabled={busy} onClick={() => void save()}>{busy ? "Saving…" : "Record refund"}</button> : undefined
    }>
      <div className="space-y-5">
        <div className="flex items-center justify-between gap-3 rounded-2xl border border-line bg-black/30 p-3">
          <div className="min-w-0"><p className="truncate text-sm font-semibold">{expense.note || category?.name || "Transaction"}</p><p className="text-xs text-mute">{category?.name ?? "Uncategorised"} · {dayLabel(expense.timestamp)}</p></div>
          <p className="shrink-0 text-right"><span className="block font-semibold num">{money(expense.amount)}</span>{already > 0 && <span className="block text-xs text-emerald-300">{money(already)} refunded</span>}</p>
        </div>

        {past.length > 0 && (
          <section>
            <h3 className="mb-1.5 text-sm font-semibold">Refunds so far</h3>
            <ul className="divide-y divide-white/10 overflow-hidden rounded-2xl border border-line bg-black/20 text-sm">
              {past.map((item) => (
                <li key={item.id} className="flex items-center justify-between gap-3 px-3 py-2">
                  <span className="min-w-0"><span className="block font-medium num">{money(item.amount)}</span><span className="block truncate text-xs text-mute">{dayLabel(item.timestamp)}{item.note ? ` · ${item.note}` : ""}</span></span>
                  <button type="button" className="min-h-10 rounded-lg px-3 text-xs font-semibold text-red-300 transition hover:bg-red-500/10 disabled:opacity-50" disabled={busy} onClick={() => void remove(item.id)}>Remove</button>
                </li>
              ))}
            </ul>
          </section>
        )}

        {room > 0 ? (
          <>
            <section className="space-y-2.5">
              <h3 className="flex items-center gap-1.5 text-sm font-semibold">Amount refunded
                <InfoTip>The refunded amount stops counting as spending in the category and the trip, whoever sent it. It is recorded as money received on the date below. Balances with people don't change. The most you can refund is your own share.</InfoTip></h3>
              <AmountInput value={amount} onChange={setAmount} ariaLabel="Amount refunded" invalid={submitted && !!error} />
              <div className="flex flex-wrap gap-2">
                <button type="button" className={chip(value === room)} onClick={() => setAmount(String(room))}>{already > 0 ? "Everything left" : "Full amount"} · {money(room)}</button>
              </div>
              {submitted && error && <p role="alert" className="text-xs text-red-300">{error}</p>}
            </section>
            <fieldset>
              <legend className="mb-1.5 text-sm font-semibold">Date received</legend>
              <div className="flex flex-wrap gap-2">
                {([["today", "Today"], ["yesterday", "Yesterday"], ["custom", "Pick a date"]] as const).map(([key, label]) => <button key={key} type="button" aria-pressed={when === key} className={chip(when === key)} onClick={() => setWhen(key)}>{label}</button>)}
              </div>
              {when === "custom" && <input className="input expand-in mt-2" type="datetime-local" aria-label="Date and time received" value={custom} onChange={(event) => setCustom(event.target.value)} />}
            </fieldset>
            <label className="block text-sm font-semibold">Note
              <input className="input mt-1.5 font-normal" value={note} maxLength={120} placeholder="Optional, e.g. Booking cancelled" onChange={(event) => setNote(event.target.value)} /></label>
          </>
        ) : <p className="rounded-2xl border border-line bg-black/20 p-3 text-sm text-mute">This transaction has been refunded in full, so it no longer counts as spending.</p>}
      </div>
    </Modal>
  );
}
