import { useEffect, useMemo, useState } from "react";
import { useOutletContext } from "react-router-dom";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import Modal from "../components/Modal";
import { useData } from "../lib/hooks";
import { deleteTransactions, settlementBlock, settlementsAgainst, undoDelete, type SettlementLink } from "../lib/services/transactions";
import { errorMessage } from "../lib/errors";
import { categorySpend, personalExpenseShare, refundableAmount, refundedTotal } from "../lib/services/finance";
import RefundDialog from "../components/RefundDialog";
import { emiLabels } from "../lib/services/emis";
import { dayLabel, localDate, timeTag, money } from "../lib/utils";
import Dashboard from "../components/dashboard/Dashboard";
import { periodDate } from "../lib/period";
import ExpenseForm from "../components/forms/ExpenseForm";
import { toCsv } from "../lib/csv";
import type { Expense } from "../types";

export default function Expenses() {
  const { uid, categories, expenses, finance, emis } = useData();
  const outlet = useOutletContext<{ openExpense?: (draft?: { amount?: string; categoryId?: string; note?: string }) => void } | undefined>();
  const [menuFor, setMenuFor] = useState<Expense | null>(null);
  const emiLabel = useMemo(() => emiLabels(emis), [emis]);
  const qc = useQueryClient();
  const [q, setQ] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [selectionMode, setSelectionMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [confirmIds, setConfirmIds] = useState<string[] | null>(null);
  const [settledPrompt, setSettledPrompt] = useState<{ ids: string[]; blocked: Expense[]; links: SettlementLink[]; unrecorded: boolean } | null>(null);
  const [editExpense, setEditExpense] = useState<Expense | null>(null);
  const [refundFor, setRefundFor] = useState<Expense | null>(null);
  const [showPreviousMonth, setShowPreviousMonth] = useState(false);
  // "Last month" is the one before the current month, which an early salary moves forward.
  const previousMonth = useMemo(() => {
    const now = periodDate(new Date(), finance.salaryCredits);
    return new Date(now.getFullYear(), now.getMonth() - 1, 1);
  }, [finance.salaryCredits]);
  const previousMonthLabel = previousMonth.toLocaleDateString("en-US", { month: "long", year: "numeric" });
  const cat = (id: string) => categories.find((category) => category.$id === id);
  const personalAmount = (expense: typeof expenses[number]) => {
    return expense.amount;
  };

  const visibleExpenses = useMemo(() => {
    const search = q.trim().toLowerCase();
    return expenses.filter((expense) => {
      const date = localDate(expense.timestamp);
      return (!from || date >= from) && (!to || date <= to)
        && (!search || expense.note.toLowerCase().includes(search) || String(expense.amount).includes(search.replace(/[₹,]/g, ""))
          || cat(expense.categoryId)?.name.toLowerCase().includes(search)
          || dayLabel(expense.timestamp).toLowerCase().includes(search));
    });
  }, [expenses, categories, q, from, to]);

  const groups = useMemo(() => {
    const grouped = new Map<string, typeof expenses>();
    visibleExpenses.forEach((expense) => {
      const day = dayLabel(expense.timestamp);
      grouped.set(day, [...(grouped.get(day) ?? []), expense]);
    });
    return [...grouped];
  }, [visibleExpenses]);

  const deleteMutation = useMutation({
    mutationFn: ({ ids, acceptUnrecorded }: { ids: string[]; acceptUnrecorded?: boolean }) => deleteTransactions(ids, expenses, { acceptUnrecorded }),
    onSuccess: ({ deleted, failed, undo }) => {
      refresh();
      setSettledPrompt(null);
      setSelectedIds(new Set(failed));
      if (failed.length) {
        setConfirmIds(failed);
        toast.warning(deleted.length
          ? `${deleted.length} deleted, but ${failed.length} could not be deleted. Review them and try again.`
          : `${failed.length} could not be deleted. Check your connection and try again.`);
        if (!deleted.length) return;
      } else {
        setConfirmIds(null);
        setSelectionMode(false);
      }
      if (deleted.length && undo) {
        toast.success(deleted.length === 1 ? "Transaction deleted" : `${deleted.length} transactions deleted`, {
          duration: 10000,
          action: {
            label: "Undo",
            onClick: () => {
              undoDelete(uid, undo).then(() => {
                refresh();
                toast.success(deleted.length === 1 ? "Transaction restored" : `${deleted.length} transactions restored`);
              }).catch((error) => toast.error(errorMessage(error, "Couldn't restore the deleted transaction.")));
            },
          },
        });
      }
    },
    onError: (error: unknown) => {
      setConfirmIds(null);
      setSettledPrompt(null);
      toast.error(errorMessage(error, "Couldn't delete the transaction."));
    },
  });
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ["expenses"] });
    qc.invalidateQueries({ queryKey: ["finance", uid] });
    qc.invalidateQueries({ queryKey: ["trips"] });
  };

  const selectedExpenses = expenses.filter((expense) => selectedIds.has(expense.$id));
  const selectedTotal = selectedExpenses.reduce((sum, expense) => sum + personalAmount(expense), 0);
  const visibleSelectedCount = visibleExpenses.filter((expense) => selectedIds.has(expense.$id)).length;
  const allVisibleSelected = visibleExpenses.length > 0 && visibleSelectedCount === visibleExpenses.length;
  const confirmExpenses = confirmIds?.flatMap((id) => {
    const expense = expenses.find((item) => item.$id === id);
    return expense ? [expense] : [];
  }) ?? [];
  const confirmTotal = confirmExpenses.reduce((sum, expense) => sum + personalAmount(expense), 0);

  /**
   * Deleting something with settled payments would leave those payments pointing at nothing, so instead of refusing,
   * find the settlements and offer to remove them together (the usual reason: a cancelled booking that was refunded).
   */
  function requestDelete(ids: string[]) {
    const targets = ids.flatMap((id) => expenses.filter((expense) => expense.$id === id));
    const blocked = targets.filter((expense) => settlementBlock(expense, finance, targets));
    if (!blocked.length) { setConfirmIds(ids); return; }
    const found = blocked.map((expense) => settlementsAgainst(expense, finance, expenses));
    const unique = new Map<string, SettlementLink>();
    found.flatMap((item) => item.links).forEach((link) => { if (!unique.has(link.settlement.$id) && !ids.includes(link.settlement.$id)) unique.set(link.settlement.$id, link); });
    setSettledPrompt({ ids, blocked, links: [...unique.values()], unrecorded: found.some((item) => item.unrecorded) });
  }

  // The floating add button would cover the delete bar while transactions are being selected.
  useEffect(() => {
    document.body.toggleAttribute("data-selecting", selectionMode);
    return () => document.body.removeAttribute("data-selecting");
  }, [selectionMode]);

  function exportCsv() {
    const rows = visibleExpenses.map((expense) => {
      const at = new Date(expense.timestamp);
      return {
        date: localDate(expense.timestamp), time: `${String(at.getHours()).padStart(2, "0")}:${String(at.getMinutes()).padStart(2, "0")}`,
        category: cat(expense.categoryId)?.name ?? "", note: expense.note, amount: expense.amount, yourShare: categorySpend(expense, finance),
      };
    });
    const url = URL.createObjectURL(new Blob(["﻿" + toCsv(rows)], { type: "text/csv;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url; link.download = `transactions-${localDate(new Date().toISOString())}.csv`;
    document.body.appendChild(link); link.click(); link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    toast.success(`${rows.length} transaction${rows.length === 1 ? "" : "s"} exported`);
  }

  function clearSelection() {
    setSelectedIds(new Set());
    setSelectionMode(false);
  }

  function resetFilters() {
    setQ("");
    setFrom("");
    setTo("");
    clearSelection();
  }

  function toggleSelected(id: string) {
    setSelectedIds((current) => {
      const updated = new Set(current);
      if (updated.has(id)) updated.delete(id);
      else updated.add(id);
      return updated;
    });
  }

  function toggleVisibleSelection() {
    setSelectedIds((current) => {
      const updated = new Set(current);
      if (allVisibleSelected) visibleExpenses.forEach((expense) => updated.delete(expense.$id));
      else visibleExpenses.forEach((expense) => updated.add(expense.$id));
      return updated;
    });
  }

  return (
    <div className="min-w-0 space-y-4">
      <header className="flex items-center justify-between gap-3">
        <div><h2 className="text-xl font-bold">Transactions</h2><p className="text-sm text-mute">Search, filter and manage your transactions.</p></div>
        <div className="flex shrink-0 gap-2">
          {!selectionMode && <button type="button" className="btn-ghost !px-3 text-sm disabled:opacity-40" disabled={visibleExpenses.length === 0} onClick={exportCsv}
            aria-label="Export shown transactions as CSV">Export</button>}
          <button type="button" className="btn-ghost !px-3 text-sm" aria-pressed={selectionMode}
            onClick={() => selectionMode ? clearSelection() : setSelectionMode(true)}>
            {selectionMode ? "Done" : "Select"}
          </button>
        </div>
      </header>
      <section className="overflow-hidden rounded-xl border border-line bg-panel">
        <button type="button" className="flex min-h-14 w-full items-center justify-between gap-3 px-4 text-left"
          aria-expanded={showPreviousMonth} onClick={() => setShowPreviousMonth((visible) => !visible)}>
          <div>
            <h2 className="font-semibold">{previousMonthLabel} overview</h2>
            <p className="text-xs text-mute">Last month at a glance</p>
          </div>
          <span className="text-mute">{showPreviousMonth ? "Hide" : "Show"}</span>
        </button>
        {showPreviousMonth && (
          <div className="border-t border-line p-3 sm:p-4">
            <Dashboard month={previousMonth} />
          </div>
        )}
      </section>
      <div className="grid gap-2 sm:grid-cols-3">
        <datalist id="history-search-suggestions">
          {[...new Set([
            ...expenses.map((expense) => expense.note.trim()).filter(Boolean),
            ...categories.map((category) => category.name),
          ])].map((suggestion) => <option key={suggestion} value={suggestion} />)}
        </datalist>
        <input className="input" list="history-search-suggestions" placeholder="Search by note, category, amount or date" value={q}
          onChange={(event) => { setQ(event.target.value); clearSelection(); }} />
        <div className="grid grid-cols-2 gap-2 sm:contents">
          <label className="min-w-0 text-xs text-mute sm:text-[0px]">From
            <input className="input mt-1 sm:mt-0" type="date" value={from} aria-label="From date"
              onChange={(event) => { setFrom(event.target.value); clearSelection(); }} /></label>
          <label className="min-w-0 text-xs text-mute sm:text-[0px]">To
            <input className="input mt-1 sm:mt-0" type="date" value={to} aria-label="To date"
              onChange={(event) => { setTo(event.target.value); clearSelection(); }} /></label>
        </div>
      </div>
      {selectionMode && visibleExpenses.length > 0 && (
        <div className="flex min-h-12 items-center justify-between gap-3 rounded-xl border border-line bg-panel px-3 py-2">
          <label className="flex min-h-11 min-w-0 flex-1 cursor-pointer items-center gap-3 text-sm">
            <input className="size-5 shrink-0 accent-[var(--color-accent)]" type="checkbox"
              checked={allVisibleSelected} onChange={toggleVisibleSelection} />
            <span>{allVisibleSelected ? "Deselect visible" : "Select visible"}</span>
          </label>
          <span className="shrink-0 text-xs text-mute">{visibleExpenses.length} shown</span>
        </div>
      )}
      {groups.length === 0 && (
        <section className="rounded-xl border border-line bg-panel p-5 text-center">
          <p className="text-mute">{q || from || to ? "No transactions match these filters." : "No transactions yet."}</p>
          {(q || from || to) && <button type="button" className="mt-3 min-h-11 px-3 text-sm text-accent" onClick={resetFilters}>Clear filters</button>}
        </section>
      )}
      {groups.map(([day, items]) => (
        <section key={day} className="min-w-0">
          <h3 className="mb-2 flex items-baseline justify-between gap-3 px-1 text-xs font-medium uppercase tracking-wide text-mute">
            <span>{day}</span>
            <span className="normal-case tracking-normal">Personal spend {money(items.reduce((sum, expense) => sum + categorySpend(expense, finance), 0))}</span>
          </h3>
          <div className="space-y-2">{items.map((expense) => {
            const category = cat(expense.categoryId);
            const label = expense.note || category?.name || "Transaction";
            const friendPaid = finance.friendPaidExpenses?.find((item) => item.expenseId === expense.$id);
            const borrowing = finance.borrowings?.find((item) => item.expenseId === expense.$id);
            const sharedLoans = finance.loans.filter((loan) => loan.expenseId === expense.$id);
            const friendsOwedAmount = sharedLoans.reduce((sum, loan) => sum + Math.max(loan.amount - loan.repaid, 0), 0);
            const settlement = /^Settlement (paid to|received from) /i.test(expense.note);
            const emiTag = emiLabel.get(expense.$id);
            const received = /^Settlement received from /i.test(expense.note);
            const refunded = refundedTotal(expense.$id, finance);
            const fullyRefunded = refunded > 0 && refundableAmount(expense, finance) <= 0.005;
            return (
              <article key={expense.$id} className={`flex min-w-0 items-center gap-2 rounded-xl border bg-panel py-2 pl-3 pr-1 ${selectedIds.has(expense.$id) ? "border-accent" : "border-line"}`}>
                {selectionMode && <label className="grid min-h-11 min-w-11 shrink-0 cursor-pointer place-items-center" aria-label={`Select ${label}`}>
                  <input className="size-5 accent-[var(--color-accent)]" type="checkbox" checked={selectedIds.has(expense.$id)}
                    onChange={() => toggleSelected(expense.$id)} />
                </label>}
                <span className="size-2.5 shrink-0 rounded-full" style={{ background: category?.color ?? "#64748b" }} aria-hidden="true" />
                <div className="min-w-0 flex-1">
                  <div className="flex items-baseline justify-between gap-3">
                    <p className="truncate text-sm font-medium">{expense.note || <span className="text-mute">{category?.name ?? "No note"}</span>}</p>
                    <p className={`shrink-0 whitespace-nowrap text-sm font-semibold ${received ? "text-emerald-400" : ""} ${fullyRefunded ? "text-mute line-through decoration-white/30" : ""}`}>{received ? "+" : ""}{money(expense.amount)}</p>
                  </div>
                  <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-mute">
                    <span>{category?.name ?? "Uncategorised"}</span><span aria-hidden="true">·</span><span>{timeTag(expense.timestamp)}</span>
                    {friendPaid && <span className="rounded-full bg-red-400/10 px-2 py-0.5 text-red-300">
                      Paid by {friendPaid.friend || "someone else"} · payable {money(Math.max(friendPaid.amount - (friendPaid.repaid ?? 0), 0))}
                    </span>}
                    {sharedLoans.length > 0 && <span className="rounded-full bg-emerald-400/10 px-2 py-0.5 text-emerald-300">
                      Your share {money(personalExpenseShare(expense.$id, expense.amount, finance))} · {money(friendsOwedAmount)} receivable
                    </span>}
                    {borrowing && <span className="rounded-full bg-violet-400/10 px-2 py-0.5 text-violet-300">Borrowed from {borrowing.lender}</span>}
                    {emiTag && <span className="rounded-full bg-sky-400/10 px-2 py-0.5 text-sky-300">{emiTag}</span>}
                    {refunded > 0 && <span className="rounded-full bg-emerald-400/10 px-2 py-0.5 text-emerald-300">{fullyRefunded ? "Refunded" : "Part refunded"} · {money(refunded)}</span>}
                    {settlement && <span className="rounded-full bg-amber-400/10 px-2 py-0.5 text-amber-300">{received ? "Receipt" : "Payment"}</span>}
                  </p>
                </div>
                {!selectionMode && (
                  <button type="button" className="grid size-11 shrink-0 place-items-center rounded-xl text-xl leading-none text-mute hover:bg-white/5 hover:text-text"
                    aria-label={`Actions for ${label}`} aria-haspopup="dialog" onClick={() => setMenuFor(expense)}>⋯</button>
                )}
              </article>
            );
          })}</div>
        </section>
      ))}

      {selectionMode && selectedIds.size > 0 && (
        <div className="fixed inset-x-3 bottom-[calc(5.25rem+env(safe-area-inset-bottom))] z-30 mx-auto flex max-w-xl items-center justify-between gap-3 rounded-2xl border border-line bg-panel p-3 shadow-xl md:bottom-4">
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold">{selectedIds.size} selected</p>
            <p className="truncate text-xs text-mute">{money(selectedTotal)} total</p>
          </div>
          <button type="button" className="min-h-11 shrink-0 rounded-lg bg-red-500 px-4 font-semibold text-white hover:bg-red-600 disabled:opacity-50"
            disabled={deleteMutation.isPending} onClick={() => requestDelete(selectedExpenses.map((expense) => expense.$id))}>
            Delete selected
          </button>
        </div>
      )}

      {confirmIds && <Modal title={confirmIds.length === 1 ? "Delete transaction?" : `Delete ${confirmIds.length} transactions?`}
        onClose={() => { if (!deleteMutation.isPending) setConfirmIds(null); }}>
        <div className="space-y-4">
          <div className="rounded-xl border border-line bg-black/30 p-4">
            <p className="text-sm text-mute">{confirmIds.length === 1 ? "This transaction will be deleted." : "These transactions will be deleted."}</p>
            <p className="mt-1 text-2xl font-bold">{confirmIds.length} {confirmIds.length === 1 ? "transaction" : "transactions"}</p>
            <p className="text-sm text-mute">Total: {money(confirmTotal)}</p>
            {confirmExpenses.length > 0 && <ul className="mt-3 max-h-32 space-y-1 overflow-y-auto border-t border-line pt-2 text-sm">
              {confirmExpenses.slice(0, 5).map((expense) => (
                <li key={expense.$id} className="flex justify-between gap-3">
                  <span className="min-w-0 truncate">{expense.note || cat(expense.categoryId)?.name || "Transaction"}</span>
                  <span className="shrink-0">{money(expense.amount)}</span>
                </li>
              ))}
              {confirmExpenses.length > 5 && <li className="text-xs text-mute">and {confirmExpenses.length - 5} more…</li>}
            </ul>}
          </div>
          <p className="text-sm text-mute">Linked balances, receivables and trip entries are removed with it. You can undo this straight afterwards.</p>
          <div className="grid grid-cols-2 gap-3">
            <button type="button" className="btn-ghost w-full" disabled={deleteMutation.isPending} onClick={() => setConfirmIds(null)}>Cancel</button>
            <button type="button" className="min-h-11 rounded-lg bg-red-500 px-4 font-semibold text-white hover:bg-red-600 disabled:opacity-50"
              disabled={deleteMutation.isPending || confirmIds.length === 0}
              onClick={() => deleteMutation.mutate({ ids: confirmIds })}>
              {deleteMutation.isPending ? "Deleting…" : "Delete"}
            </button>
          </div>
        </div>
      </Modal>}
      {settledPrompt && (() => {
        const { ids, blocked, links, unrecorded } = settledPrompt;
        const removing = links.length;
        const covered = links.flatMap((link) => link.alsoCovers);
        const heading = blocked.length === 1 ? `“${blocked[0].note || "This transaction"}” has settled payments` : `${blocked.length} transactions have settled payments`;
        return (
          <Modal title="Settled payments found" onClose={() => { if (!deleteMutation.isPending) setSettledPrompt(null); }} footer={
            <div className="grid grid-cols-2 gap-3">
              <button type="button" className="btn-ghost w-full" disabled={deleteMutation.isPending} onClick={() => setSettledPrompt(null)}>Cancel</button>
              <button type="button" className="min-h-11 rounded-xl bg-red-500 px-4 text-sm font-semibold text-white transition hover:bg-red-600 disabled:opacity-50" disabled={deleteMutation.isPending}
                onClick={() => deleteMutation.mutate({ ids: [...new Set([...ids, ...links.map((link) => link.settlement.$id)])], acceptUnrecorded: true })}>
                {deleteMutation.isPending ? "Deleting…" : removing ? "Delete both" : "Delete anyway"}
              </button>
            </div>
          }>
            <div className="space-y-4">
              <p className="text-sm font-semibold">{heading}</p>
              <p className="text-sm leading-relaxed text-mute">
                {removing
                  ? "If the purchase was cancelled or the money was refunded to you, delete the expense together with its settlement. The payment and the refund cancel out, and the expense disappears from your spending and from its trip."
                  : "These payments were marked as repaid before settlements were recorded, so there is no settlement entry to remove. Deleting the expense also removes its repayment record."}
              </p>
              {removing && (
                <div>
                  <p className="mb-1.5 text-xs font-medium uppercase tracking-wide text-mute">Will also be deleted</p>
                  <ul className="divide-y divide-white/10 overflow-hidden rounded-2xl border border-line bg-black/30 text-sm">
                    {links.map((link) => (
                      <li key={link.settlement.$id} className="flex items-center justify-between gap-3 px-3 py-2.5">
                        <span className="min-w-0"><span className="block truncate">{link.settlement.note}</span><span className="block text-xs text-mute">{dayLabel(link.settlement.timestamp)} · {timeTag(link.settlement.timestamp)}</span></span>
                        <span className="shrink-0 font-semibold">{money(link.settlement.amount)}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {covered.length > 0 && (
                <div role="alert" className="rounded-2xl border border-amber-400/30 bg-amber-400/10 p-3 text-xs leading-relaxed text-amber-100">
                  This payment also settled {covered.map((item) => `${item.label} (${money(item.amount)})`).join(", ")}. Removing it makes {covered.length === 1 ? "that balance" : "those balances"} payable again.
                </div>
              )}
              {unrecorded && removing && <p className="text-xs text-mute">Part of what was settled was marked repaid before settlements were recorded. That part is removed with the expense.</p>}
              {blocked.length === 1 && (
                <button type="button" className="min-h-11 w-full rounded-xl border border-accent/40 bg-accent/10 px-3 text-sm font-semibold text-accent transition hover:bg-accent/15"
                  onClick={() => { setSettledPrompt(null); setRefundFor(blocked[0]); }}>Keep it on record: record a refund instead</button>
              )}
              <p className="text-xs text-mute">You can undo this straight afterwards.</p>
            </div>
          </Modal>
        );
      })()}
      {menuFor && (() => {
        const target = menuFor;
        const isSettlement = /^Settlement (paid to|received from) /i.test(target.note);
        const refundedAlready = refundedTotal(target.$id, finance) > 0;
        const close = () => setMenuFor(null);
        const Action = ({ label, sub, danger, onClick }: { label: string; sub?: string; danger?: boolean; onClick: () => void }) => (
          <button type="button" onClick={() => { close(); onClick(); }}
            className={`lift flex min-h-14 w-full flex-col justify-center rounded-2xl border border-line bg-white/[0.04] px-4 text-left ${danger ? "text-red-300" : ""}`}>
            <span className="text-sm font-semibold">{label}</span>{sub && <span className="text-xs text-mute">{sub}</span>}
          </button>
        );
        return (
          <Modal title={target.note || cat(target.categoryId)?.name || "Transaction"} onClose={close}>
            <p className="-mt-1 mb-3 text-sm text-mute">{money(target.amount)} · {cat(target.categoryId)?.name ?? "Uncategorised"} · {dayLabel(target.timestamp)}</p>
            <div className="space-y-2.5">
              {!isSettlement && outlet?.openExpense && <Action label="Add again" sub="Same amount, category and note, dated now" onClick={() => outlet.openExpense?.({ amount: String(target.amount), categoryId: target.categoryId, note: target.note })} />}
              {!isSettlement && <Action label="Edit" onClick={() => setEditExpense(target)} />}
              {!isSettlement && <Action label={refundedAlready ? "Manage refund" : "Record a refund"} sub="Money that came back for this" onClick={() => setRefundFor(target)} />}
              <Action label="Delete" danger onClick={() => requestDelete([target.$id])} />
            </div>
          </Modal>
        );
      })()}
      {refundFor && <RefundDialog expense={refundFor} onClose={() => setRefundFor(null)} />}
      {editExpense && <ExpenseForm expense={editExpense} onClose={() => setEditExpense(null)} />}
    </div>
  );
}
