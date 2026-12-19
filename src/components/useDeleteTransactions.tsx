import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import Modal from "./Modal";
import RefundDialog from "./RefundDialog";
import { useData } from "../lib/hooks";
import { deleteTransactions, settlementBlock, settlementsAgainst, undoDelete, type SettlementLink } from "../lib/services/transactions";
import { errorMessage } from "../lib/errors";
import { dayLabel, money, timeTag } from "../lib/utils";
import type { Expense } from "../types";

/**
 * The one way to delete transactions from a screen: confirms, offers to remove settlements along with a settled expense,
 * cleans up balances, refunds and trip links, and offers Undo. Render `dialogs` once in the screen that uses it.
 * `onFinished` receives the ids that could not be deleted (empty when everything went).
 */
export function useDeleteTransactions(onFinished?: (failed: string[]) => void) {
  const { uid, categories, expenses, finance } = useData();
  const qc = useQueryClient();
  const [confirmIds, setConfirmIds] = useState<string[] | null>(null);
  const [settledPrompt, setSettledPrompt] = useState<{ ids: string[]; blocked: Expense[]; links: SettlementLink[]; unrecorded: boolean } | null>(null);
  const [refundFor, setRefundFor] = useState<Expense | null>(null);
  const cat = (id: string) => categories.find((category) => category.$id === id);

  const deleteMutation = useMutation({
    mutationFn: ({ ids, acceptUnrecorded }: { ids: string[]; acceptUnrecorded?: boolean }) => deleteTransactions(ids, expenses, { acceptUnrecorded }),
    onSuccess: ({ deleted, failed, undo }) => {
      refresh();
      setSettledPrompt(null);
      onFinished?.(failed);
      if (failed.length) {
        setConfirmIds(failed);
        toast.warning(deleted.length
          ? `${deleted.length} deleted, but ${failed.length} could not be deleted. Review them and try again.`
          : `${failed.length} could not be deleted. Check your connection and try again.`);
        if (!deleted.length) return;
      } else {
        setConfirmIds(null);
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

  const confirmExpenses = confirmIds?.flatMap((id) => {
    const expense = expenses.find((item) => item.$id === id);
    return expense ? [expense] : [];
  }) ?? [];
  const confirmTotal = confirmExpenses.reduce((sum, expense) => sum + expense.amount, 0);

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

  const dialogs = (
    <>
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
      {refundFor && <RefundDialog expense={refundFor} onClose={() => setRefundFor(null)} />}
    </>
  );

  return { requestDelete, dialogs, isDeleting: deleteMutation.isPending };
}
