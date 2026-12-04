import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import Modal from "../Modal";
import AmountInput from "../AmountInput";
import InfoTip from "../InfoTip";
import { useData } from "../../lib/hooks";
import { addExpense, deleteExpense, updateExpense } from "../../lib/services/expenses";
import { friendNameKey, friendsByUse, normalizeFriendName, refundedTotal, removeExpenseFinanceData, replaceExpenseFinanceData, restoreFinanceData } from "../../lib/services/finance";
import { addExpenseToTrip, createTrip, listTrips, moveExpenseToTrip, removeExpensesFromTrips } from "../../lib/services/trips";
import { captureState, undoCreate, undoEdit } from "../../lib/services/transactions";
import { errorMessage } from "../../lib/errors";
import { isCatchAll, isSystemCategory } from "../../lib/services/categories";
import type { Expense, Trip } from "../../types";
import { evaluateAmount, localDate, money, round2, toLocalInput } from "../../lib/utils";
import { frequentEntries, lastAmountByNote, splitAmountAndNote } from "../../lib/quickEntry";
import { isSettlementNote } from "../../lib/services/finance";
import { overBalance } from "../../lib/balance";

/** Starting values for a new transaction, e.g. from a category tile or "Add again". */
export interface ExpenseDraft { amount?: string; categoryId?: string; note?: string }

type PaymentMode = "self" | "friend_paid" | "paid_for_friend" | "borrowed";
const NEW_TRIP = "__new__";
const MODES: { value: PaymentMode; label: string; sub: string; info: string }[] = [
  { value: "self", label: "I paid", sub: "From my account", info: "Paid from your own account. Your balance and the category both go down by the full amount." },
  { value: "friend_paid", label: "Paid for me", sub: "Someone else paid", info: "Enter only your share as the amount. It counts in your category spending and is added to what you owe them. Your account balance does not change until you settle." },
  { value: "paid_for_friend", label: "Split", sub: "I paid for others", info: "Enter the total you paid. Your account goes down by that amount, but only your own share counts in the category. The rest is recorded as owed to you." },
  { value: "borrowed", label: "Borrowed", sub: "Used borrowed money", info: "Spent with money borrowed from someone. It counts in the category, and the amount is recorded as payable to the lender. Your account does not change until you repay." },
];

const Field = ({ label, error, hint, children }: { label: string; error?: string; hint?: string; children: React.ReactNode }) => (
  <label className="block">
    <span className="mb-1 block text-sm font-medium text-text">{label}</span>
    {children}
    {error ? <span role="alert" className="mt-1 block text-xs text-red-300">{error}</span>
      : hint ? <span className="mt-1 block text-xs text-mute">{hint}</span> : null}
  </label>
);

const sameName = (a: string, b: string) => a.trim().toLocaleLowerCase() === b.trim().toLocaleLowerCase();

export default function ExpenseForm({ onClose, expense, onEmi, draft }: { onClose: () => void; expense?: Expense; onEmi?: () => void; draft?: ExpenseDraft }) {
  const { uid, categories, expenses, finance, budget, trips: savedTrips } = useData(); const qc = useQueryClient();
  const [amount, setAmount] = useState(draft?.amount ?? ""); const [categoryId, setCat] = useState(draft?.categoryId ?? ""); const [note, setNote] = useState(draft?.note ?? ""); const [dt, setDt] = useState("");
  const [paymentMode, setPaymentMode] = useState<PaymentMode>("self");
  const [friendName, setFriendName] = useState("");
  const [borrowedFrom, setBorrowedFrom] = useState("");
  const [trips, setTrips] = useState<Trip[]>([]);
  const [tripId, setTripId] = useState("");
  const [newTripName, setNewTripName] = useState("");
  const [submitted, setSubmitted] = useState(false);
  const [splitMode, setSplitMode] = useState<"equal" | "exact">("equal");
  const [splitFriends, setSplitFriends] = useState<{ name: string; share: string }[]>([]);
  const categoryTouched = useRef(!!draft?.categoryId);
  const loadedFor = useRef<string | null>(null);
  const tripLoadedFor = useRef<string | null>(null);
  const againRef = useRef(false);
  const amountRef = useRef<HTMLInputElement>(null);

  useEffect(() => { listTrips(uid).then(setTrips).catch(() => setTrips([])); }, [uid]);

  // Fill the form once per edited transaction. Later background refreshes must not overwrite what is being typed.
  useEffect(() => {
    if (!expense || loadedFor.current === expense.$id) return;
    loadedFor.current = expense.$id;
    setAmount(String(expense.amount));
    setCat(expense.categoryId);
    categoryTouched.current = true;
    setNote(expense.note ?? "");
    setDt(toLocalInput(new Date(expense.timestamp)));
    const friendPaid = finance.friendPaidExpenses?.find((item) => item.expenseId === expense.$id);
    const sharedLoans = finance.loans.filter((loan) => loan.expenseId === expense.$id);
    const linkedBorrowing = finance.borrowings?.find((item) => item.expenseId === expense.$id);
    if (friendPaid) {
      setPaymentMode("friend_paid"); setFriendName(friendPaid.friend); setSplitFriends([]);
    } else if (sharedLoans.length) {
      setPaymentMode("paid_for_friend"); setSplitMode("exact");
      setSplitFriends(sharedLoans.map((loan) => ({ name: loan.friend, share: String(loan.amount) })));
    } else if (linkedBorrowing) {
      setPaymentMode("borrowed"); setBorrowedFrom(linkedBorrowing.lender);
    }
  }, [expense, finance.friendPaidExpenses, finance.loans, finance.borrowings]);
  useEffect(() => {
    if (!expense || trips.length === 0 || tripLoadedFor.current === expense.$id) return;
    tripLoadedFor.current = expense.$id;
    const existingTrip = trips.find((trip) => trip.expenseIds.includes(expense.$id));
    setTripId(existingTrip?.id ?? "");
  }, [expense, trips]);

  // ---- Derived values ---------------------------------------------------------------------------------
  const parsedAmount = evaluateAmount(amount);
  const expenseAmount = parsedAmount ?? NaN;
  const isFormula = /[+\-*/x×÷]/i.test(amount.replace(/^\s*-/, ""));
  const exactShares = splitFriends.reduce((sum, person) => sum + (parseFloat(person.share) || 0), 0);
  const friendKeys = splitFriends.map((person) => friendNameKey(person.name)).filter(Boolean);

  const visibleCategories = categories.filter((category) => !isSystemCategory(category) || category.$id === categoryId);
  const counts = useMemo(() => {
    const result: Record<string, number> = {};
    expenses.forEach((item) => { result[item.categoryId] = (result[item.categoryId] ?? 0) + 1; });
    return result;
  }, [expenses]);
  // Most-used categories first, so the one you want is usually the first or second chip. "Other" stays last.
  const orderedCategories = [...visibleCategories].sort((a, b) =>
    Number(isCatchAll(a)) - Number(isCatchAll(b)) || (counts[b.$id] ?? 0) - (counts[a.$id] ?? 0) || a.name.localeCompare(b.name));
  // Rows that make poor templates: payments between people, EMI postings, and anything split or paid by someone else.
  const notATemplate = useMemo(() => {
    const linked = new Set([
      ...(finance.friendPaidExpenses ?? []).map((item) => item.expenseId),
      ...finance.loans.map((loan) => loan.expenseId ?? ""),
      ...(finance.borrowings ?? []).map((item) => item.expenseId ?? ""),
    ]);
    return (item: Expense) => isSettlementNote(item.note) || item.$id.startsWith("emi") || linked.has(item.$id);
  }, [finance]);
  const quickPicks = useMemo(() => expense ? [] : frequentEntries(expenses, notATemplate)
    .filter((pick) => categories.some((category) => category.$id === pick.categoryId && !isSystemCategory(category))), [expense, expenses, categories, notATemplate]);
  const lastAmounts = useMemo(() => lastAmountByNote(expenses, notATemplate), [expenses, notATemplate]);
  const noteCategory = useMemo(() => {
    const known = new Map<string, string>();
    [...expenses].reverse().forEach((item) => { if (item.note.trim()) known.set(item.note.trim().toLocaleLowerCase(), item.categoryId); });
    return known; // the most recent use of each note wins
  }, [expenses]);

  const errors: Record<string, string> = {};
  if (amount.trim() === "" || parsedAmount === null) errors.amount = amount.trim() === "" ? "Enter an amount." : "Enter an amount like 250, or a sum like 250+120.";
  else if (!(parsedAmount > 0)) errors.amount = "Enter an amount greater than zero.";
  if (!categoryId) errors.category = "Choose a category.";
  if (dt && !Number.isFinite(new Date(dt).getTime())) errors.date = "Enter a valid date and time.";
  if (tripId === NEW_TRIP && !newTripName.trim()) errors.trip = "Name the new trip, or choose None.";
  if (paymentMode === "friend_paid" && !normalizeFriendName(friendName)) errors.payer = "Enter the name of the person who paid.";
  if (paymentMode === "borrowed" && !normalizeFriendName(borrowedFrom)) errors.lender = "Enter the name of the person you borrowed from.";
  if (paymentMode === "paid_for_friend") {
    if (splitFriends.length === 0) errors.split = "Add at least one person you paid for.";
    else if (splitFriends.some((person) => !normalizeFriendName(person.name))) errors.split = "Every person needs a name.";
    else if (new Set(friendKeys).size !== friendKeys.length) errors.split = "Each person can only be added once.";
    else if (splitMode === "exact" && splitFriends.some((person) => !(parseFloat(person.share) > 0))) errors.split = "Enter an amount greater than zero for each person.";
    else if (splitMode === "exact" && exactShares > expenseAmount + 0.001) errors.split = `The amounts add up to ${money(exactShares)}, which is more than the total of ${money(expenseAmount)}.`;
  }
  // A payment from your own account cannot be larger than what is left of this month's salary. Paid-for-me and
  // borrowed entries take nothing from the account.
  const cashNeeded = (paymentMode === "self" || paymentMode === "paid_for_friend") && expenseAmount > 0 ? expenseAmount : 0;
  const shortfall = errors.amount || errors.date ? null
    : overBalance({ expenses, finance, trips: savedTrips, setAside: budget?.savings ?? 0 }, cashNeeded, dt ? new Date(dt).toISOString() : new Date().toISOString(), expense);
  if (shortfall) errors.amount = shortfall;
  const valid = Object.keys(errors).length === 0;
  const show = (key: string) => (submitted ? errors[key] : undefined);

  // ---- Saving -----------------------------------------------------------------------------------------
  const m = useMutation({
    mutationFn: async () => {
      const timestamp = dt ? new Date(dt).toISOString() : new Date().toISOString();
      if (!Number.isFinite(expenseAmount) || expenseAmount <= 0) throw new Error("Enter an amount greater than zero.");

      if (expense) {
        // Money already settled against this transaction cannot be silently dropped by changing who paid.
        const debt = finance.friendPaidExpenses?.find((item) => item.expenseId === expense.$id);
        const loans = finance.loans.filter((loan) => loan.expenseId === expense.$id);
        const borrowing = finance.borrowings?.find((item) => item.expenseId === expense.$id);
        const locked = (debt && (debt.repaid ?? 0) > 0 && (paymentMode !== "friend_paid" || friendNameKey(friendName) !== friendNameKey(debt.friend)))
          || (loans.some((loan) => loan.repaid > 0 && (paymentMode !== "paid_for_friend" || !friendKeys.includes(friendNameKey(loan.friend)))))
          || (borrowing && borrowing.repaid > 0 && paymentMode !== "borrowed");
        if (locked) throw new Error("Payments have already been settled against this transaction, so who paid can't be changed. You can still edit the amount, category or note. To cancel the transaction instead, delete it from the list and you will be offered to remove its settlement too.");
      }

      const before = expense ? await captureState() : null;
      const created = expense
        ? await updateExpense(expense.$id, { amount: expenseAmount, categoryId, note: note.trim(), timestamp })
        : await addExpense(uid, { amount: expenseAmount, categoryId, note: note.trim(), timestamp });
      const expenseId = expense?.$id ?? created.$id;
      try {
        let selectedTripId = tripId === NEW_TRIP ? "" : tripId;
        const wantedTrip = tripId === NEW_TRIP ? newTripName.trim() : "";
        if (wantedTrip) {
          // Typing the name of a trip that already exists simply uses that trip.
          const existing = (await listTrips(uid)).find((trip) => sameName(trip.name, wantedTrip));
          const trip = existing ?? await createTrip(uid, wantedTrip);
          selectedTripId = trip.id;
          setTrips((current) => current.some((item) => item.id === trip.id) ? current : [...current, trip]);
        }
        const uniqueFriends = new Map<string, number>();
        let friendPaid: { expenseId: string; friend: string; amount: number; originalAmount: number; personalShare: number; timestamp: string } | null = null;
        if (paymentMode === "friend_paid") {
          // The amount entered is the user's own share; the payer is owed all of it.
          friendPaid = { expenseId, friend: normalizeFriendName(friendName), amount: expenseAmount, originalAmount: expenseAmount, personalShare: expenseAmount, timestamp };
        }
        if (paymentMode === "paid_for_friend") {
          splitFriends.forEach((person) => {
            const name = normalizeFriendName(person.name);
            if (!name) return;
            const key = friendNameKey(name);
            // Round each friend's share to the paisa; your own share is whatever remains, so the parts always add up.
            const share = splitMode === "equal" ? round2(expenseAmount / (splitFriends.length + 1)) : round2(parseFloat(person.share || "0"));
            uniqueFriends.set(key, (uniqueFriends.get(key) ?? 0) + share);
          });
        }
        const borrowing = paymentMode === "borrowed" && normalizeFriendName(borrowedFrom)
          ? { lender: normalizeFriendName(borrowedFrom), amount: expenseAmount, note: note.trim() || "Paid with borrowed money", timestamp }
          : null;
        if (expense) {
          // The amount cannot drop below what has already been settled, or the settlement would be left pointing at nothing.
          const debt = finance.friendPaidExpenses?.find((item) => item.expenseId === expense.$id);
          const tooLow = debt && (debt.repaid ?? 0) > 0 && paymentMode === "friend_paid" && expenseAmount + 0.005 < (debt.repaid ?? 0)
            ? { who: debt.friend, settled: debt.repaid ?? 0, now: expenseAmount } : finance.loans.filter((loan) => loan.expenseId === expense.$id && loan.repaid > 0)
              .map((loan) => ({ who: loan.friend, settled: loan.repaid, now: uniqueFriends.get(friendNameKey(loan.friend)) ?? 0 })).find((item) => item.now + 0.005 < item.settled);
          if (tooLow) throw new Error(`${money(tooLow.settled)} is already settled with ${tooLow.who}, which is more than the new ${money(tooLow.now)}. Delete the transaction instead and you will be offered to remove its settlement too.`);
          // Nor below what has already been refunded.
          const refunded = refundedTotal(expense.$id, finance);
          const myShare = paymentMode === "paid_for_friend" ? expenseAmount - [...uniqueFriends.values()].reduce((sum, value) => sum + value, 0) : expenseAmount;
          if (refunded > myShare + 0.005) throw new Error(`${money(refunded)} of this transaction was already refunded, which is more than your new share of ${money(Math.max(myShare, 0))}. Remove or reduce the refund first.`);
        }
        await replaceExpenseFinanceData(
          expenseId,
          friendPaid,
          [...uniqueFriends].map(([key, share]) => {
            const person = splitFriends.find((item) => friendNameKey(item.name) === key);
            return { friend: person ? normalizeFriendName(person.name) : key, amount: share, note: note.trim() || "Paid through an expense", timestamp, expenseId };
          }),
          borrowing,
        );
        if (expense) await moveExpenseToTrip(expenseId, selectedTripId);
        else if (selectedTripId) await addExpenseToTrip(selectedTripId, expenseId);
      } catch (error) {
        if (!expense) {
          await Promise.allSettled([deleteExpense(expenseId), removeExpenseFinanceData([expenseId]), removeExpensesFromTrips([expenseId])]);
        } else {
          await Promise.allSettled([
            updateExpense(expense.$id, { amount: expense.amount, categoryId: expense.categoryId, note: expense.note, timestamp: expense.timestamp }),
            moveExpenseToTrip(expense.$id, trips.find((trip) => trip.expenseIds.includes(expense.$id))?.id ?? ""),
            restoreFinanceData(finance),
          ]);
        }
        throw error;
      }
      const after = before ? await captureState() : null;
      return { expenseId, undo: before && after ? { before, after, expenses: [] } : null };
    },
    onSuccess: ({ expenseId, undo }) => {
      const refresh = () => {
        qc.invalidateQueries({ queryKey: ["expenses"] });
        qc.invalidateQueries({ queryKey: ["finance"] });
        qc.invalidateQueries({ queryKey: ["trips"] });
      };
      refresh();
      const another = againRef.current && !expense;
      againRef.current = false;
      toast.success(expense ? "Transaction updated" : `${money(expenseAmount)} added`, {
        duration: 8000,
        action: {
          label: "Undo",
          onClick: () => {
            const run = expense && undo ? undoEdit(expense, undo) : undoCreate(expenseId);
            run.then(() => { refresh(); toast.success(expense ? "Changes reverted" : "Transaction removed"); })
              .catch((error) => toast.error(errorMessage(error, "Couldn't undo that change.")));
          },
        },
      });
      if (!another) { onClose(); return; }
      // Ready for the next one: keep who paid, the trip and the date; clear what is specific to this purchase.
      setAmount(""); setNote(""); setCat(""); categoryTouched.current = false; setSubmitted(false);
      setSplitFriends([]); setFriendName(""); setBorrowedFrom(""); setNewTripName("");
      requestAnimationFrame(() => amountRef.current?.focus());
    },
    onError: (e: unknown) => { againRef.current = false; toast.error(errorMessage(e, "Couldn't save the transaction. Please try again.")); },
  });

  const submit = (another: boolean) => {
    setSubmitted(true);
    if (!valid) {
      toast.error(Object.values(errors)[0]);
      return;
    }
    if (m.isPending) return;
    againRef.current = another;
    m.mutate();
  };

  const friendSuggestions = friendsByUse(finance);
  const noteSuggestions = [...new Set(expenses.map((item) => item.note.trim()).filter(Boolean))].slice(0, 30);
  const mode = MODES.find((item) => item.value === paymentMode)!;
  const yourShare = Math.max(expenseAmount - (splitMode === "equal"
    ? round2(expenseAmount / (splitFriends.length + 1)) * splitFriends.length : exactShares), 0);
  const yesterday = new Date(); yesterday.setDate(yesterday.getDate() - 1);
  const yesterdayInput = toLocalInput(yesterday);
  const dateChoice = !dt ? "now" : localDate(new Date(dt).toISOString()) === localDate(yesterday.toISOString()) ? "yesterday" : "custom";

  const onNoteChange = (value: string, fillAmount = true) => {
    setNote(value);
    // A note you have used before brings its category with it, unless you already picked one yourself.
    const key = value.trim().toLocaleLowerCase();
    const remembered = noteCategory.get(key);
    if (!categoryTouched.current && remembered && categories.some((category) => category.$id === remembered)) setCat(remembered);
    // ...and its usual amount, when no amount has been typed yet.
    const usual = lastAmounts.get(key);
    if (fillAmount && !expense && usual && amount.trim() === "") setAmount(String(usual));
  };
  // "67 petrol" typed into the amount field becomes an amount of 67 and a note of "petrol".
  const onAmountChange = (value: string) => {
    const parts = !expense && !note.trim() ? splitAmountAndNote(value) : null;
    if (parts) { setAmount(parts.amount); onNoteChange(parts.note, false); return; }
    setAmount(value);
  };
  const usePick = (pick: { note: string; categoryId: string; amount: number }) => {
    setAmount(String(pick.amount)); setNote(pick.note); setCat(pick.categoryId); categoryTouched.current = true;
    requestAnimationFrame(() => amountRef.current?.focus());
  };

  const amountLabel = paymentMode === "friend_paid" ? "Your share" : paymentMode === "paid_for_friend" ? "Total paid" : "Amount";
  const recentPeople = friendSuggestions.filter((name) => !splitFriends.some((person) => sameName(person.name, name))).slice(0, 6);
  const addPerson = (name = "") => setSplitFriends([...splitFriends, { name, share: "" }]);
  const others = Math.max(expenseAmount - yourShare, 0);
  const sharePct = (part: number) => (expenseAmount > 0 ? Math.max(0, Math.min(100, (part / expenseAmount) * 100)) : 0);
  const equalShare = splitFriends.length > 0 && expenseAmount > 0 ? round2(expenseAmount / (splitFriends.length + 1)) : 0;
  const chipBase = "chip min-h-10 rounded-full border px-3 text-sm";
  const chipOn = "border-accent/70 bg-accent/10 font-medium text-text";
  const chipOff = "border-line bg-white/5 text-mute hover:border-white/25 hover:text-text";

  return (
    <Modal title={expense ? "Edit transaction" : "New transaction"} onClose={onClose} footer={
      <div className={expense ? "" : "grid grid-cols-[1.15fr_1fr] gap-2"}>
        <button className="btn w-full disabled:opacity-40" type="submit" form="expense-form" disabled={m.isPending}>
          {m.isPending ? "Saving…" : expense ? "Save changes" : "Add"}
        </button>
        {!expense && <button type="button" className="btn-ghost w-full text-sm disabled:opacity-40" disabled={m.isPending} onClick={() => submit(true)}>Add &amp; next</button>}
      </div>
    }>
      <form id="expense-form" className="space-y-5" noValidate onSubmit={(event) => { event.preventDefault(); submit(false); }}>
        <datalist id="expense-note-suggestions">{noteSuggestions.map((suggestion) => <option key={suggestion} value={suggestion} />)}</datalist>
        <datalist id="friend-name-suggestions">{friendSuggestions.map((suggestion) => <option key={suggestion} value={suggestion} />)}</datalist>

        <section>
          <div className="mb-1.5 flex items-center justify-between gap-3">
            <span className="text-sm font-medium">{amountLabel}</span>
            {!expense && onEmi && <button type="button" className="min-h-9 rounded-full px-2.5 text-xs font-semibold text-accent transition hover:bg-accent/10" onClick={onEmi}>Buying on EMI?</button>}
          </div>
          <AmountInput size="lg" inputRef={amountRef} value={amount} onChange={onAmountChange} invalid={!!(shortfall || show("amount"))} autoFocus={!expense} ariaLabel={amountLabel} quick={[100, 500, 1000]} />
          {(shortfall || show("amount")) && <p role="alert" className="mt-1.5 text-xs text-red-300">{shortfall || show("amount")}</p>}
        </section>

        {quickPicks.length > 0 && (
          <section aria-label="Quick picks">
            <p className="mb-1.5 text-xs font-medium uppercase tracking-wide text-mute">Quick picks</p>
            <div className="-mx-5 flex gap-2 overflow-x-auto px-5 pb-1 [scrollbar-width:none]">
              {quickPicks.map((pick) => {
                const category = categories.find((item) => item.$id === pick.categoryId);
                return (
                  <button key={pick.note} type="button" className={`${chipBase} ${chipOff} flex shrink-0 items-center gap-2`} onClick={() => usePick(pick)}>
                    <span className="size-2.5 shrink-0 rounded-full" style={{ background: category?.color ?? "#64748b" }} aria-hidden="true" />
                    <span className="max-w-[9rem] truncate">{pick.note}</span><span className="num text-xs text-text">{money(pick.amount)}</span>
                  </button>
                );
              })}
            </div>
          </section>
        )}

        <fieldset>
          <legend className="mb-1.5 flex items-center gap-1.5 text-sm font-medium">Payment
            <InfoTip>{mode.info}</InfoTip></legend>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4" role="radiogroup" aria-label="Payment">
            {MODES.map((item) => (
              <button key={item.value} type="button" role="radio" aria-checked={paymentMode === item.value} onClick={() => setPaymentMode(item.value)}
                className={`chip min-h-14 rounded-2xl border px-2 py-2 text-left ${paymentMode === item.value ? chipOn : chipOff}`}>
                <span className="block text-sm font-semibold leading-tight">{item.label}</span>
                <span className="block text-[11px] leading-tight text-mute">{item.sub}</span>
              </button>
            ))}
          </div>
        </fieldset>

        {paymentMode === "friend_paid" && (
          <section className="expand-in space-y-2.5 rounded-2xl border border-line bg-black/20 p-3">
            <label className="block text-sm font-medium">Paid by
              <input className="input mt-1.5" list="friend-name-suggestions" value={friendName} autoComplete="off" placeholder="Name" aria-invalid={!!show("payer")} onChange={(e) => setFriendName(e.target.value)} /></label>
            {friendSuggestions.length > 0 && <div className="flex flex-wrap gap-2">{friendSuggestions.slice(0, 6).map((name) => <button key={name} type="button" className={`${chipBase} ${sameName(friendName, name) ? chipOn : chipOff}`} onClick={() => setFriendName(name)}>{name}</button>)}</div>}
            {show("payer") && <p role="alert" className="text-xs text-red-300">{show("payer")}</p>}
          </section>
        )}

        {paymentMode === "borrowed" && (
          <section className="expand-in space-y-2.5 rounded-2xl border border-line bg-black/20 p-3">
            <label className="block text-sm font-medium">Borrowed from
              <input className="input mt-1.5" list="friend-name-suggestions" value={borrowedFrom} autoComplete="off" placeholder="Name" aria-invalid={!!show("lender")} onChange={(e) => setBorrowedFrom(e.target.value)} /></label>
            {friendSuggestions.length > 0 && <div className="flex flex-wrap gap-2">{friendSuggestions.slice(0, 6).map((name) => <button key={name} type="button" className={`${chipBase} ${sameName(borrowedFrom, name) ? chipOn : chipOff}`} onClick={() => setBorrowedFrom(name)}>{name}</button>)}</div>}
            {show("lender") && <p role="alert" className="text-xs text-red-300">{show("lender")}</p>}
          </section>
        )}

        {paymentMode === "paid_for_friend" && (
          <section className="expand-in space-y-3 rounded-2xl border border-line bg-black/20 p-3">
            <div className="flex items-center justify-between gap-3">
              <p className="text-sm font-medium">Split with</p>
              <div role="radiogroup" aria-label="Split method" className="inline-flex rounded-full border border-line bg-black/30 p-0.5 text-xs font-medium">
                {([["equal", "Equally"], ["exact", "Custom"]] as const).map(([value, label]) => (
                  <button key={value} type="button" role="radio" aria-checked={splitMode === value} onClick={() => setSplitMode(value)}
                    className={`min-h-8 rounded-full px-3.5 transition ${splitMode === value ? "bg-accent text-[#03110a]" : "text-mute hover:text-text"}`}>{label}</button>
                ))}
              </div>
            </div>
            {recentPeople.length > 0 && (
              <div className="flex flex-wrap gap-2" aria-label="Recent people">
                {recentPeople.map((name) => <button key={name} type="button" className={`${chipBase} ${chipOff}`} onClick={() => addPerson(name)}>+ {name}</button>)}
              </div>
            )}
            <div className="space-y-2">
              {splitFriends.map((person, index) => (
                <div key={index} className="expand-in grid grid-cols-[1fr_auto] gap-2">
                  <input className="input" list="friend-name-suggestions" value={person.name} placeholder="Name" autoComplete="off" aria-label={`Person ${index + 1}`} autoFocus={!person.name && index === splitFriends.length - 1}
                    onChange={(event) => setSplitFriends(splitFriends.map((item, itemIndex) => itemIndex === index ? { ...item, name: event.target.value } : item))} />
                  <button type="button" className="grid min-h-11 min-w-11 place-items-center rounded-xl text-mute transition hover:bg-white/5 hover:text-red-300" aria-label={`Remove ${person.name || `person ${index + 1}`}`}
                    onClick={() => setSplitFriends(splitFriends.filter((_, itemIndex) => itemIndex !== index))}>✕</button>
                  {splitMode === "exact"
                    ? <AmountInput className="col-span-2" value={person.share} ariaLabel={`Amount ${person.name || `person ${index + 1}`} owes you`} placeholder="Their share" noPreview
                        onChange={(value) => setSplitFriends(splitFriends.map((item, itemIndex) => itemIndex === index ? { ...item, share: value } : item))} />
                    : equalShare > 0 && <p className="col-span-2 -mt-1 text-xs text-mute num">Owes you {money(equalShare)}</p>}
                </div>
              ))}
              <button type="button" className="chip min-h-10 rounded-full border border-dashed border-white/20 px-4 text-sm font-medium text-accent hover:border-accent/60" onClick={() => addPerson()}>+ Add person</button>
              {splitMode === "exact" && splitFriends.length > 1 && expenseAmount > 0 && (
                <button type="button" className="chip ml-2 min-h-10 rounded-full border border-line bg-white/5 px-3 text-sm text-mute hover:text-text"
                  onClick={() => setSplitFriends(splitFriends.map((item) => ({ ...item, share: String(equalShare) })))}>Fill equally</button>
              )}
            </div>
            {splitFriends.length > 0 && expenseAmount > 0 && (
              <div className="rounded-xl border border-line bg-black/20 p-3">
                <div className="flex h-2 overflow-hidden rounded-full bg-white/10" aria-hidden="true">
                  <div className="bg-accent transition-[width] duration-500" style={{ width: `${sharePct(yourShare)}%` }} />
                  <div className="bg-sky-400 transition-[width] duration-500" style={{ width: `${sharePct(others)}%` }} />
                </div>
                <p className="mt-2 flex justify-between gap-3 text-xs"><span><span className="text-mute">Your share </span><span className="font-semibold num">{money(yourShare)}</span></span><span><span className="text-mute">Owed to you </span><span className="font-semibold num">{money(others)}</span></span></p>
              </div>
            )}
            {show("split") && <p role="alert" className="text-xs text-red-300">{show("split")}</p>}
          </section>
        )}

        <fieldset>
          <legend className="mb-1.5 text-sm font-medium">Category</legend>
          <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Category">
            {orderedCategories.map((category) => {
              const active = categoryId === category.$id;
              return (
                <button type="button" role="radio" aria-checked={active} key={category.$id} className={`${chipBase} flex items-center gap-2 ${active ? chipOn : chipOff}`}
                  onClick={() => { categoryTouched.current = true; setCat(category.$id); }}>
                  <span className="size-2.5 shrink-0 rounded-full" style={{ background: category.color }} aria-hidden="true" />{category.name}
                </button>
              );
            })}
          </div>
          {show("category") && <p role="alert" className="mt-1.5 text-xs text-red-300">{show("category")}</p>}
        </fieldset>

        <Field label="Note">
          <input className="input" list="expense-note-suggestions" placeholder="Optional" value={note} maxLength={120} onChange={(e) => onNoteChange(e.target.value)} />
        </Field>

        <fieldset>
          <legend className="mb-1.5 text-sm font-medium">Date</legend>
          <div className="flex flex-wrap gap-2">
            {([["now", "Today"], ["yesterday", "Yesterday"], ["custom", "Pick a date"]] as const).map(([value, label]) => (
              <button key={value} type="button" aria-pressed={dateChoice === value} className={`${chipBase} ${dateChoice === value ? chipOn : chipOff}`}
                onClick={() => setDt(value === "now" ? "" : value === "yesterday" ? yesterdayInput : (dt || toLocalInput(new Date())))}>{label}</button>
            ))}
          </div>
          {dateChoice !== "now" && <input className="input expand-in mt-2" type="datetime-local" aria-label="Date and time" value={dt} onChange={(e) => setDt(e.target.value)} />}
          {show("date") && <p role="alert" className="mt-1.5 text-xs text-red-300">{show("date")}</p>}
        </fieldset>

        <fieldset>
          <legend className="mb-1.5 text-sm font-medium">Trip</legend>
          <select className="input" aria-label="Trip" value={tripId} onChange={(event) => setTripId(event.target.value)}>
            <option value="">None</option>
            {trips.map((trip) => <option key={trip.id} value={trip.id}>{trip.name}</option>)}
            <option value={NEW_TRIP}>New trip…</option>
          </select>
          {tripId === NEW_TRIP && <input className="input expand-in mt-2" value={newTripName} placeholder="Trip name, e.g. Goa 2026" aria-label="New trip name" autoFocus onChange={(event) => setNewTripName(event.target.value)} />}
          {show("trip") && <p role="alert" className="mt-1.5 text-xs text-red-300">{show("trip")}</p>}
        </fieldset>
      </form>
    </Modal>
  );
}
