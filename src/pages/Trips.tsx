import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { useAuth } from "../lib/auth";
import { useData } from "../lib/hooks";
import { createTrip, deleteTrip, listTrips } from "../lib/services/trips";
import { useConfirm } from "../components/Confirm";
import { useDeleteTransactions } from "../components/useDeleteTransactions";
import { money, timeTag } from "../lib/utils";
import type { Expense } from "../types";
import { errorMessage } from "../lib/errors";
import { categorySpend } from "../lib/services/finance";

export default function Trips() {
  const { user } = useAuth();
  const uid = user!.$id;
  const { categories, expenses, finance, loading } = useData();
  const qc = useQueryClient();
  const confirm = useConfirm();
  const tripsQuery = useQuery({ queryKey: ["trips", uid], queryFn: () => listTrips(uid) });
  const trips = tripsQuery.data ?? [];
  const [selectedId, setSelectedId] = useState("");
  const [newName, setNewName] = useState("");
  const [creating, setCreating] = useState(false);
  const [openCategory, setOpenCategory] = useState("");
  const { requestDelete, dialogs, isDeleting } = useDeleteTransactions();
  const selectedIdResolved = selectedId || trips[0]?.id || "";
  const selected = trips.find((trip) => trip.id === selectedIdResolved);
  const tripExpenses = useMemo(() =>
    selected ? expenses.filter((expense) => selected.expenseIds.includes(expense.$id)) : [],
  [expenses, selected]);

  const createMutation = useMutation({
    mutationFn: () => createTrip(uid, newName),
    onSuccess: (trip) => {
      qc.invalidateQueries({ queryKey: ["trips", uid] });
      setSelectedId(trip.id);
      setNewName("");
      setCreating(false);
      toast.success("Trip created. Pick it when adding a transaction.");
    },
    onError: (error: unknown) => toast.error(errorMessage(error, "Could not create the trip. Please try again.")),
  });

  const categoryTotals = useMemo(() => categories.map((category) => ({
    ...category,
    total: tripExpenses.filter((expense) => expense.categoryId === category.$id)
      .reduce((sum, expense) => sum + categorySpend(expense, finance), 0),
  })).filter((category) => category.total > 0).sort((a, b) => b.total - a.total), [categories, tripExpenses, finance]);
  const total = tripExpenses.reduce((sum, expense) =>
    sum + categorySpend(expense, finance), 0);
  const receivable = tripExpenses.reduce((sum, expense) =>
    sum + finance.loans.filter((loan) => loan.expenseId === expense.$id)
      .reduce((loanSum, loan) => loanSum + Math.max(loan.amount - loan.repaid, 0), 0), 0);

  const when = (expense: Expense) => `${new Date(expense.timestamp).toLocaleDateString("en-IN", { day: "numeric", month: "short" })} · ${timeTag(expense.timestamp)}`;

  const deleteButton = (expense: Expense) => (
    <button type="button" className="grid size-11 shrink-0 place-items-center rounded-xl text-mute transition hover:bg-red-500/10 hover:text-red-300 disabled:opacity-40"
      disabled={isDeleting} aria-label={`Delete ${expense.note || "transaction"}, ${money(expense.amount)}`} title="Delete transaction" onClick={() => requestDelete([expense.$id])}>
      <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5M14 11v5" /></svg>
    </button>
  );

  if (loading || tripsQuery.isLoading) return <p className="text-mute">Loading your trips…</p>;

  return (
    <div className="min-w-0 space-y-4">
      <header className="flex items-center justify-between gap-3">
        <div><h1 className="text-xl font-bold">Trips</h1><p className="text-sm text-mute">Trip expenses are tracked separately from everyday categories.</p></div>
        <button type="button" className="btn-ghost shrink-0" onClick={() => setCreating((value) => !value)}>
          {creating ? "Cancel" : "New trip"}
        </button>
      </header>

      {creating && (
        <form className="flex gap-2 rounded-xl border border-line bg-panel p-3" onSubmit={(event) => {
          event.preventDefault();
          if (newName.trim()) createMutation.mutate();
        }}>
          <input className="input flex-1" value={newName} onChange={(event) => setNewName(event.target.value)}
            placeholder="Trip name, e.g. Goa 2026" aria-label="Trip name" autoFocus />
          <button className="btn shrink-0 disabled:opacity-40" disabled={!newName.trim() || createMutation.isPending}>Create</button>
        </form>
      )}

      {trips.length === 0 ? (
        <section className="rounded-xl border border-line bg-panel p-8 text-center">
          <p className="font-semibold">No trips yet</p>
          <p className="mt-1 text-sm text-mute">Create a trip, then choose it when you add a transaction to see its spending by category.</p>
        </section>
      ) : (
        <>
          <div className="flex gap-2 overflow-x-auto pb-1">
            {trips.map((trip) => (
              <button type="button" key={trip.id} onClick={() => setSelectedId(trip.id)}
                className={`min-h-11 shrink-0 rounded-lg border px-4 text-sm ${selected?.id === trip.id ? "border-accent bg-accent/10 text-accent" : "border-line bg-panel text-mute"}`}>
                {trip.name}
              </button>
            ))}
          </div>

          {selected && (
            <>
              <section className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                <div className="col-span-2 rounded-xl border border-line bg-panel p-4 sm:col-span-1">
                  <p className="text-sm text-mute">Your share</p><p className="mt-1 text-3xl font-bold text-accent">{money(total)}</p>
                </div>
                <div className="rounded-xl border border-line bg-panel p-4">
                  <p className="text-sm text-mute">Expenses</p><p className="mt-1 text-2xl font-bold">{tripExpenses.length}</p>
                </div>
                <div className="rounded-xl border border-line bg-panel p-4">
                  <p className="text-sm text-mute">Receivable</p>
                  <p className="mt-1 truncate text-xl font-bold text-emerald-400">{money(receivable)}</p>
                </div>
              </section>

              <section className="rounded-xl border border-line bg-panel p-4">
                <div className="mb-3 flex items-center justify-between gap-3">
                  <h2 className="min-w-0 truncate font-semibold">{selected.name} by category</h2>
                  <button type="button" className="min-h-11 shrink-0 rounded-lg px-3 text-sm text-mute hover:bg-red-500/10 hover:text-red-300"
                    onClick={async () => {
                      const ok = await confirm({
                        title: `Delete the trip “${selected.name}”?`,
                        message: "The transactions in it are kept. They will count in their normal categories again instead of under Trip.",
                        confirmLabel: "Delete trip", destructive: true,
                      });
                      if (!ok) return;
                      try {
                        await deleteTrip(selected.id);
                        setSelectedId("");
                        qc.invalidateQueries({ queryKey: ["trips"] });
                        toast.success("Trip deleted");
                      } catch (error) { toast.error(errorMessage(error, "Could not delete the trip.")); }
                    }}>Delete trip</button>
                </div>
                {categoryTotals.length === 0 ? <p className="text-sm text-mute">No spending in this trip yet.</p> : (
                  <ul className="space-y-1">{categoryTotals.map((category) => {
                    const pct = total ? (category.total / total) * 100 : 0;
                    const key = `${selected.id}:${category.$id}`;
                    const expanded = openCategory === key;
                    const payments = tripExpenses.filter((expense) => expense.categoryId === category.$id && categorySpend(expense, finance) > 0)
                      .sort((a, b) => b.timestamp.localeCompare(a.timestamp));
                    return (
                      <li key={category.$id} className={`rounded-xl border transition ${expanded ? "border-line bg-black/20" : "border-transparent"}`}>
                        <button type="button" className="block w-full rounded-xl px-2.5 py-2 text-left hover:bg-white/5" aria-expanded={expanded} onClick={() => setOpenCategory(expanded ? "" : key)}>
                          <span className="flex items-center gap-2.5 text-sm">
                            <span className="size-2.5 shrink-0 rounded-full" style={{ background: category.color }} aria-hidden="true" />
                            <span className="min-w-0 flex-1 truncate font-medium">{category.name}</span>
                            <span className="shrink-0 text-xs text-mute">{payments.length} payment{payments.length === 1 ? "" : "s"}</span>
                            <span className="shrink-0 font-semibold num">{money(category.total)}</span>
                            <span aria-hidden="true" className={`shrink-0 text-xs text-mute transition-transform ${expanded ? "rotate-180" : ""}`}>▾</span>
                          </span>
                          <span className="mt-1.5 block h-1.5 overflow-hidden rounded-full bg-white/10"><span className="block h-full rounded-full" style={{ width: `${pct}%`, background: category.color }} /></span>
                        </button>
                        {expanded && (
                          <ul className="expand-in max-h-72 divide-y divide-white/10 overflow-y-auto px-2.5 pb-1">
                            {payments.map((expense) => {
                              const share = categorySpend(expense, finance);
                              return (
                                <li key={expense.$id} className="flex items-center gap-3 py-1 text-xs">
                                  <span className="min-w-0 flex-1"><span className="block truncate text-text">{expense.note.trim() || "No note"}</span>
                                    <span className="block text-mute">{when(expense)}{expense.amount - share > 0.004 ? ` · your share of ${money(expense.amount)}` : ""}</span></span>
                                  <span className="shrink-0 font-medium num">{money(share)}</span>
                                  {deleteButton(expense)}
                                </li>
                              );
                            })}
                          </ul>
                        )}
                      </li>
                    );
                  })}</ul>
                )}
              </section>

              <section className="space-y-2">
                <h2 className="font-semibold">Trip expenses</h2>
                {tripExpenses.length === 0 ? <p className="rounded-xl border border-line bg-panel p-4 text-sm text-mute">Transactions you add to this trip will appear here.</p> :
                  tripExpenses.map((expense) => {
                    const category = categories.find((item) => item.$id === expense.categoryId);
                    return (
                      <article key={expense.$id} className="flex items-center gap-3 rounded-xl border border-line bg-panel py-2 pl-3 pr-1">
                        <span className="size-3 shrink-0 rounded-full" style={{ background: category?.color ?? "#64748b" }} />
                        <div className="min-w-0 flex-1"><p className="truncate text-sm">{expense.note || category?.name || "Expense"}</p>
                          <p className="text-xs text-mute">{category?.name ?? "Unknown"} · {when(expense)}</p></div>
                        <div className="shrink-0 text-right">
                          <p className="font-semibold">{money(categorySpend(expense, finance))}</p>
                          {categorySpend(expense, finance) !== expense.amount && <p className="text-xs text-mute">{money(expense.amount)} total</p>}
                        </div>
                        {deleteButton(expense)}
                      </article>
                    );
                  })}
              </section>
            </>
          )}
        </>
      )}
      {dialogs}
    </div>
  );
}
