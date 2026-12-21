import { ID, account, tablesDB, DB, TABLE, Query, ownerPerms } from "../appwrite/client";
import type { FinanceData, FriendPaidExpense, Loan, Refund, Borrowing, Settlement } from "../../types";
import type { Models } from "appwrite";
import { money } from "../utils";
import { mutateJSON, getJSON } from "./prefs";

const PREF_KEY = "finance";
const emptyFinance: FinanceData = {
  salary: 0,
  salaryCredits: [],
  loans: [],
  friendPaidExpenses: [],
  settlements: [],
  borrowings: [],
  refunds: [],
};

// Fetch all records from a table (handles pagination)
// Row-level security ensures users only see their own data
async function fetchAllRows<T>(tableId: string): Promise<T[]> {
  const all: T[] = [];
  let offset = 0;
  const limit = 500;

  while (true) {
    const result = await tablesDB.listRows<Models.Row & T>({
      databaseId: DB,
      tableId,
      queries: [Query.limit(limit), Query.offset(offset)]
    });

    all.push(...result.rows.map(row => {
      const data: any = { ...row, id: row.$id };
      // Parse repayments if stored as JSON string
      if (data.repayments && typeof data.repayments === 'string') {
        try {
          data.repayments = JSON.parse(data.repayments);
        } catch {
          data.repayments = [];
        }
      }
      if (!Array.isArray(data.repayments)) {
        data.repayments = [];
      }
      return data as T;
    }));

    if (result.rows.length < limit) break;
    offset += limit;
  }

  return all;
}

export async function getFinance(): Promise<FinanceData> {
  try {
    // Get salary, salaryCredits, and refunds from prefs (small data)
    const prefs = await getJSON<Partial<FinanceData>>(PREF_KEY, {});

    // Fetch loans, friendPaidExpenses, borrowings, settlements from tables (large data)
    const [loans, friendPaidExpenses, borrowings, settlements] = await Promise.all([
      fetchAllRows<Loan>(TABLE.loans),
      fetchAllRows<FriendPaidExpense>(TABLE.friendPaid),
      fetchAllRows<Borrowing>(TABLE.borrowings),
      fetchAllRows<Settlement>(TABLE.settlements),
    ]);

    return {
      salary: typeof prefs.salary === "number" && prefs.salary >= 0 ? prefs.salary : 0,
      salaryCredits: Array.isArray(prefs.salaryCredits) ? prefs.salaryCredits : [],
      refunds: Array.isArray(prefs.refunds) ? prefs.refunds.filter((item) => item && typeof item.expenseId === "string" && Number.isFinite(item.amount)) : [],
      loans,
      friendPaidExpenses,
      borrowings,
      settlements,
    };
  } catch (error) {
    console.error('Error fetching finance data:', error);
    return emptyFinance;
  }
}

// Save only prefs data (salary, salaryCredits, refunds)
async function savePrefsData(data: { salary?: number; salaryCredits?: any[]; refunds?: Refund[] }) {
  await mutateJSON<Partial<FinanceData>>(PREF_KEY, (current) => ({
    ...current,
    ...(data.salary !== undefined && { salary: data.salary }),
    ...(data.salaryCredits && { salaryCredits: data.salaryCredits }),
    ...(data.refunds && { refunds: data.refunds }),
  }), {});
}

export async function saveSalary(salary: number) {
  if (!Number.isFinite(salary) || salary < 0) throw new Error("Salary must be zero or greater.");
  await savePrefsData({ salary });
}

export async function restoreFinanceData(finance: FinanceData) {
  // This is called during undo operations - need to restore both prefs and tables
  const user = await account.get();
  const userId = user.$id;

  // Restore prefs data
  await savePrefsData({
    salary: finance.salary,
    salaryCredits: finance.salaryCredits,
    refunds: finance.refunds,
  });

  // Note: Table data (loans, friendPaidExpenses, etc.) is restored by the undo mechanism
  // which re-creates the actual database rows with their original IDs
}

export async function addLoan(loan: Omit<Loan, "id" | "repaid">) {
  if (!Number.isFinite(loan.amount) || loan.amount <= 0) throw new Error("Enter an amount greater than zero.");
  if (!normalizeFriendName(loan.friend)) throw new Error("Enter a friend name.");

  const user = await account.get();
  const userId = user.$id;
  const loanId = ID.unique();

  await tablesDB.createRow({
    databaseId: DB,
    tableId: TABLE.loans,
    rowId: loanId,
    data: {
      friend: normalizeFriendName(loan.friend),
      amount: loan.amount,
      repaid: 0,
      repayments: JSON.stringify([]),
      note: loan.note || '',
      timestamp: loan.timestamp,
      expenseId: loan.expenseId || null,
      opening: loan.opening || false,
    },
    permissions: ownerPerms(userId),
  });
}

export async function deleteLoan(id: string) {
  const finance = await getFinance();
  const loan = finance.loans.find((item) => item.id === id);
  if (loan?.expenseId) throw new Error("This loan belongs to a transaction. Edit or delete that transaction instead.");
  if (loan && loan.repaid > 0) throw new Error("This loan has repayment activity and cannot be deleted. Delete the settlement transaction instead.");

  await tablesDB.deleteRow({
    databaseId: DB,
    tableId: TABLE.loans,
    rowId: id,
  });
}

export async function addBorrowing(borrowing: { lender: string; amount: number; note: string; timestamp: string; opening?: boolean }) {
  if (!Number.isFinite(borrowing.amount) || borrowing.amount <= 0) throw new Error("Enter an amount greater than zero.");
  if (!normalizeFriendName(borrowing.lender)) throw new Error("Enter a lender name.");

  const user = await account.get();
  const userId = user.$id;
  const borrowingId = ID.unique();

  await tablesDB.createRow({
    databaseId: DB,
    tableId: TABLE.borrowings,
    rowId: borrowingId,
    data: {
      lender: normalizeFriendName(borrowing.lender),
      amount: borrowing.amount,
      repaid: 0,
      repayments: JSON.stringify([]),
      note: borrowing.note || '',
      timestamp: borrowing.timestamp,
      expenseId: null,
      opening: borrowing.opening || false,
    },
    permissions: ownerPerms(userId),
  });
}

export async function deleteBorrowing(id: string) {
  const finance = await getFinance();
  const borrowing = (finance.borrowings ?? []).find((item) => item.id === id);
  if (borrowing?.expenseId) throw new Error("This borrowing belongs to a transaction. Edit or delete that transaction instead.");
  if (borrowing && borrowing.repaid > 0) throw new Error("This borrowing has repayment activity and cannot be deleted. Delete the settlement transaction instead.");

  await tablesDB.deleteRow({
    databaseId: DB,
    tableId: TABLE.borrowings,
    rowId: id,
  });
}

export async function updateLoanRepaid(id: string, repaid: number) {
  const finance = await getFinance();
  const loan = finance.loans.find((item) => item.id === id);
  if (!loan) throw new Error("Lending entry could not be found.");
  if (repaid < 0 || repaid > loan.amount) throw new Error("Repayment must be between zero and the amount lent.");

  const previous = loan.repaid;
  const received = Math.max(0, repaid - previous);
  const repayments = [
    ...(loan.repayments ?? []),
    ...(received > 0 ? [{ amount: received, timestamp: new Date().toISOString() }] : []),
  ];

  await tablesDB.updateRow({
    databaseId: DB,
    tableId: TABLE.loans,
    rowId: id,
    data: {
      repaid,
      repayments: JSON.stringify(repayments),
    },
  });
}

export async function addFriendPaidExpense(expense: FriendPaidExpense) {
  if (!Number.isFinite(expense.amount) || expense.amount <= 0) throw new Error("The amount owed to the payer must be greater than zero.");
  if (!normalizeFriendName(expense.friend)) throw new Error("Enter a friend name.");

  const user = await account.get();
  const userId = user.$id;

  await tablesDB.createRow({
    databaseId: DB,
    tableId: TABLE.friendPaid,
    rowId: ID.unique(),
    data: {
      expenseId: expense.expenseId,
      friend: normalizeFriendName(expense.friend),
      amount: expense.amount,
      originalAmount: expense.originalAmount || null,
      personalShare: expense.personalShare || null,
      timestamp: expense.timestamp,
      repaid: 0,
      repayments: JSON.stringify([]),
    },
    permissions: ownerPerms(userId),
  });
}

export async function updateFriendPaidRepaid(expenseId: string, repaid: number) {
  const finance = await getFinance();
  const debt = finance.friendPaidExpenses?.find((item) => item.expenseId === expenseId);
  if (!debt) throw new Error("Debt could not be found.");
  if (repaid < 0 || repaid > debt.amount) throw new Error("Payment must be between zero and the amount owed.");

  const previous = debt.repaid ?? 0;
  const paid = Math.max(0, repaid - previous);
  const repayments = [
    ...(debt.repayments ?? []),
    ...(paid > 0 ? [{ amount: paid, timestamp: new Date().toISOString() }] : []),
  ];

  // Find the row ID by expenseId
  const result = await tablesDB.listRows({
    databaseId: DB,
    tableId: TABLE.friendPaid,
    queries: [Query.equal("expenseId", expenseId), Query.limit(1)]
  });

  if (result.rows.length === 0) throw new Error("Debt could not be found.");

  await tablesDB.updateRow({
    databaseId: DB,
    tableId: TABLE.friendPaid,
    rowId: result.rows[0].$id,
    data: {
      repaid,
      repayments: JSON.stringify(repayments),
    },
  });
}

export async function recordFriendSettlement(
  friendName: string,
  direction: "to_friend" | "from_friend",
  amount: number,
  expenseId?: string,
  /** When the payment actually happened. Defaults to now; set it when recording a past payment. */
  paidAt?: string,
) {
  if (!Number.isFinite(amount) || amount <= 0) throw new Error("Enter an amount greater than zero.");

  const user = await account.get();
  const userId = user.$id;
  const key = friendNameKey(friendName);
  const timestamp = paidAt ?? new Date().toISOString();
  const finance = await getFinance();

  // Calculate total due
  const totalDue = direction === "to_friend"
    ? (finance.friendPaidExpenses ?? []).reduce((sum, debt) =>
      friendNameKey(debt.friend) === key ? sum + Math.max(debt.amount - (debt.repaid ?? 0), 0) : sum, 0)
      + (finance.borrowings ?? []).reduce((sum, borrowing) =>
        friendNameKey(borrowing.lender) === key ? sum + Math.max(borrowing.amount - borrowing.repaid, 0) : sum, 0)
    : finance.loans.reduce((sum, loan) =>
      friendNameKey(loan.friend) === key ? sum + Math.max(loan.amount - loan.repaid, 0) : sum, 0);

  if (amount > totalDue + 0.01) {
    throw new Error(`Settlement cannot exceed the amount due (${amount.toFixed(2)} requested; ${totalDue.toFixed(2)} due).`);
  }

  let remaining = amount;
  const allocations: { targetId: string; amount: number }[] = [];

  // Apply settlement to debts/loans and update database
  if (direction === "to_friend") {
    // Pay down friend-paid debts
    for (const debt of finance.friendPaidExpenses ?? []) {
      if (!remaining || friendNameKey(debt.friend) !== key) continue;
      const due = Math.max(debt.amount - (debt.repaid ?? 0), 0);
      const applied = Math.min(due, remaining);
      if (applied <= 0) continue;

      remaining -= applied;
      const newRepaid = (debt.repaid ?? 0) + applied;
      const repayments = [...(debt.repayments ?? []), { amount: applied, timestamp }];
      allocations.push({ targetId: debt.expenseId, amount: applied });

      await tablesDB.updateRow({
        databaseId: DB,
        tableId: TABLE.friendPaid,
        rowId: debt.id,
        data: {
          repaid: newRepaid,
          repayments: JSON.stringify(repayments),
        },
      });
    }

    // Pay down borrowings
    for (const borrowing of finance.borrowings ?? []) {
      if (!remaining || friendNameKey(borrowing.lender) !== key) continue;
      const due = Math.max(borrowing.amount - borrowing.repaid, 0);
      const applied = Math.min(due, remaining);
      if (applied <= 0) continue;

      remaining -= applied;
      const newRepaid = borrowing.repaid + applied;
      const repayments = [...(borrowing.repayments ?? []), { amount: applied, timestamp }];
      allocations.push({ targetId: borrowing.id, amount: applied });

      await tablesDB.updateRow({
        databaseId: DB,
        tableId: TABLE.borrowings,
        rowId: borrowing.id,
        data: {
          repaid: newRepaid,
          repayments: JSON.stringify(repayments),
        },
      });
    }
  } else {
    // Collect from loans
    for (const loan of finance.loans) {
      if (!remaining || friendNameKey(loan.friend) !== key) continue;
      const due = Math.max(loan.amount - loan.repaid, 0);
      const applied = Math.min(due, remaining);
      if (applied <= 0) continue;

      remaining -= applied;
      const newRepaid = loan.repaid + applied;
      const repayments = [...(loan.repayments ?? []), { amount: applied, timestamp }];
      allocations.push({ targetId: loan.id, amount: applied });

      await tablesDB.updateRow({
        databaseId: DB,
        tableId: TABLE.loans,
        rowId: loan.id,
        data: {
          repaid: newRepaid,
          repayments: JSON.stringify(repayments),
        },
      });
    }
  }

  // Create settlement record
  await tablesDB.createRow({
    databaseId: DB,
    tableId: TABLE.settlements,
    rowId: ID.unique(),
    data: {
      expenseId: expenseId || null,
      friend: normalizeFriendName(friendName),
      direction,
      amount,
      timestamp,
      allocations: JSON.stringify(allocations),
    },
    permissions: ownerPerms(userId),
  });
}

export async function removeExpenseFinanceData(
  expenseIds: string[],
  removedExpenses: { id: string; amount: number; note: string }[] = [],
) {
  const removed = new Set(expenseIds);
  const finance = await getFinance();

  // Delete friend-paid expenses linked to these expense IDs
  const linkedDebts = (finance.friendPaidExpenses ?? []).filter((item) => removed.has(item.expenseId));
  for (const debt of linkedDebts) {
    await tablesDB.deleteRow({ databaseId: DB, tableId: TABLE.friendPaid, rowId: debt.id });
  }

  // Delete loans linked to these expense IDs
  const linkedLoans = finance.loans.filter((loan) => loan.expenseId && removed.has(loan.expenseId));
  for (const loan of linkedLoans) {
    await tablesDB.deleteRow({ databaseId: DB, tableId: TABLE.loans, rowId: loan.id });
  }

  // Delete borrowings linked to these expense IDs
  const linkedBorrowings = (finance.borrowings ?? []).filter((borrowing) => borrowing.expenseId && removed.has(borrowing.expenseId));
  for (const borrowing of linkedBorrowings) {
    await tablesDB.deleteRow({ databaseId: DB, tableId: TABLE.borrowings, rowId: borrowing.id });
  }

  // Delete settlements linked to these expense IDs
  const linkedSettlements = (finance.settlements ?? []).filter((item) => item.expenseId && removed.has(item.expenseId));
  for (const settlement of linkedSettlements) {
    await tablesDB.deleteRow({ databaseId: DB, tableId: TABLE.settlements, rowId: settlement.id });

    // Reverse settlement: subtract repaid amounts
    if (settlement.direction === "to_friend") {
      for (const debt of finance.friendPaidExpenses ?? []) {
        if (friendNameKey(debt.friend) === friendNameKey(settlement.friend) && (debt.repaid ?? 0) > 0) {
          const reversed = Math.min(debt.repaid ?? 0, settlement.amount);
          await tablesDB.updateRow({
            databaseId: DB,
            tableId: TABLE.friendPaid,
            rowId: debt.id,
            data: { repaid: Math.max(0, (debt.repaid ?? 0) - reversed) },
          });
        }
      }
    } else {
      for (const loan of finance.loans) {
        if (friendNameKey(loan.friend) === friendNameKey(settlement.friend) && loan.repaid > 0) {
          const reversed = Math.min(loan.repaid, settlement.amount);
          await tablesDB.updateRow({
            databaseId: DB,
            tableId: TABLE.loans,
            rowId: loan.id,
            data: { repaid: Math.max(0, loan.repaid - reversed) },
          });
        }
      }
    }
  }

  // Delete refunds from prefs (they're still in prefs)
  await mutateJSON<Partial<FinanceData>>(PREF_KEY, (prefs) => ({
    ...prefs,
    refunds: (prefs.refunds ?? []).filter((item) => !removed.has(item.expenseId)),
  }), {});
}

export async function replaceExpenseFinanceData(
  expenseId: string,
  friendPaid: Omit<FriendPaidExpense, "id" | "repaid"> | null,
  loans: Array<Omit<Loan, "id" | "repaid">>,
  borrowing: { lender: string; amount: number; note: string; timestamp: string } | null = null,
) {
  // Editing a transaction must not erase settlements already applied to it, so repayment history and
  // record ids (which settlement allocations point to) are carried over to the rewritten entries.
  const user = await account.get();
  const userId = user.$id;
  const finance = await getFinance();

  const previousDebt = (finance.friendPaidExpenses ?? []).find((item) => item.expenseId === expenseId);
  const previousLoans = finance.loans.filter((loan) => loan.expenseId === expenseId);
  const previousBorrowing = (finance.borrowings ?? []).find((item) => item.expenseId === expenseId);

  // Delete old friend-paid expense if exists
  if (previousDebt) {
    await tablesDB.deleteRow({ databaseId: DB, tableId: TABLE.friendPaid, rowId: previousDebt.id });
  }

  // Create new friend-paid expense if needed
  if (friendPaid) {
    const repaid = previousDebt && friendNameKey(previousDebt.friend) === friendNameKey(friendPaid.friend)
      ? Math.min(previousDebt.repaid ?? 0, friendPaid.amount) : 0;

    await tablesDB.createRow({
      databaseId: DB,
      tableId: TABLE.friendPaid,
      rowId: ID.unique(),
      data: {
        expenseId,
        friend: normalizeFriendName(friendPaid.friend),
        amount: friendPaid.amount,
        originalAmount: friendPaid.originalAmount || null,
        personalShare: friendPaid.personalShare || null,
        timestamp: friendPaid.timestamp,
        repaid,
      },
      permissions: ownerPerms(userId),
    });
  }

  // Delete old loans
  for (const oldLoan of previousLoans) {
    await tablesDB.deleteRow({ databaseId: DB, tableId: TABLE.loans, rowId: oldLoan.id });
  }

  // Create new loans
  for (const loan of loans) {
    const previous = previousLoans.find((item) => friendNameKey(item.friend) === friendNameKey(loan.friend));
    const loanId = previous?.id ?? ID.unique();
    const repaid = Math.min(previous?.repaid ?? 0, loan.amount);

    await tablesDB.createRow({
      databaseId: DB,
      tableId: TABLE.loans,
      rowId: loanId,
      data: {
        friend: normalizeFriendName(loan.friend),
        amount: loan.amount,
        repaid,
        note: loan.note || '',
        timestamp: loan.timestamp,
        expenseId,
        opening: false,
      },
      permissions: ownerPerms(userId),
    });
  }

  // Delete old borrowing if exists
  if (previousBorrowing) {
    await tablesDB.deleteRow({ databaseId: DB, tableId: TABLE.borrowings, rowId: previousBorrowing.id });
  }

  // Create new borrowing if needed
  if (borrowing) {
    const borrowingId = previousBorrowing?.id ?? ID.unique();
    const repaid = Math.min(previousBorrowing?.repaid ?? 0, borrowing.amount);

    await tablesDB.createRow({
      databaseId: DB,
      tableId: TABLE.borrowings,
      rowId: borrowingId,
      data: {
        lender: normalizeFriendName(borrowing.lender),
        amount: borrowing.amount,
        repaid,
        note: borrowing.note || '',
        timestamp: borrowing.timestamp,
        expenseId,
        opening: false,
      },
      permissions: ownerPerms(userId),
    });
  }
}

export function normalizeFriendName(name: string) {
  return name.trim().replace(/\s+/g, " ")
    .replace(/\b\w/g, (letter) => letter.toUpperCase());
}

/** Everyone you have dealt with, the people you deal with most first (latest dealing breaks a tie). */
export function friendsByUse(finance: FinanceData): string[] {
  const people = new Map<string, { name: string; count: number; last: string }>();
  const entries = [
    ...finance.loans.map((item) => [item.friend, item.timestamp]),
    ...(finance.friendPaidExpenses ?? []).map((item) => [item.friend, item.timestamp]),
    ...(finance.borrowings ?? []).map((item) => [item.lender, item.timestamp]),
    ...(finance.settlements ?? []).map((item) => [item.friend, item.timestamp]),
  ];
  for (const [raw, timestamp] of entries) {
    const name = normalizeFriendName(raw);
    if (!name) continue;
    const key = name.toLocaleLowerCase();
    const person = people.get(key) ?? { name, count: 0, last: "" };
    person.count += 1;
    if (timestamp > person.last) person.last = timestamp;
    people.set(key, person);
  }
  return [...people.values()].sort((a, b) => b.count - a.count || b.last.localeCompare(a.last) || a.name.localeCompare(b.name)).map((person) => person.name);
}

export function friendNameKey(name: string) {
  return normalizeFriendName(name).toLocaleLowerCase();
}

export function personalExpenseShare(expenseId: string, grossAmount: number, finance: FinanceData) {
  const friendPaid = (finance.friendPaidExpenses ?? []).find((item) => item.expenseId === expenseId);
  if (friendPaid) return Math.max(0, typeof friendPaid.personalShare === "number"
    ? friendPaid.personalShare
    : friendPaid.originalAmount
      ? Math.max(0, friendPaid.originalAmount - friendPaid.amount)
      : grossAmount - friendPaid.amount);
  const friendShares = finance.loans
    .filter((loan) => loan.expenseId === expenseId)
    .reduce((sum, loan) => sum + loan.amount, 0);
  return Math.max(0, grossAmount - friendShares);
}

export function actualCashOut(expenseId: string, grossAmount: number, finance: FinanceData) {
  if ((finance.friendPaidExpenses ?? []).some((item) => item.expenseId === expenseId)) return 0;
  if ((finance.borrowings ?? []).some((item) => item.expenseId === expenseId)) return 0;
  return grossAmount;
}

export interface FriendBalance { key: string; name: string; theyOweYou: number; youOweThem: number; net: number }

/**
 * Per-person position. Everything you owe a person counts against what they owe you:
 * shared expenses they paid for you, money you borrowed from them, and loans you made to them.
 * `net > 0` means they owe you; `net < 0` means you owe them.
 */
export function friendBalances(finance: FinanceData): FriendBalance[] {
  const map = new Map<string, FriendBalance>();
  const entry = (rawName: string) => {
    const name = normalizeFriendName(rawName);
    if (!name) return null;
    const key = friendNameKey(name);
    const current = map.get(key) ?? { key, name, theyOweYou: 0, youOweThem: 0, net: 0 };
    map.set(key, current);
    return current;
  };
  for (const loan of finance.loans) {
    const row = entry(loan.friend);
    if (row) row.theyOweYou += Math.max(loan.amount - loan.repaid, 0);
  }
  for (const debt of finance.friendPaidExpenses ?? []) {
    const row = entry(debt.friend);
    if (row) row.youOweThem += Math.max(debt.amount - (debt.repaid ?? 0), 0);
  }
  for (const borrowing of finance.borrowings ?? []) {
    const row = entry(borrowing.lender);
    if (row) row.youOweThem += Math.max(borrowing.amount - borrowing.repaid, 0);
  }
  const cents = (value: number) => Math.round(value * 100) / 100;
  return [...map.values()].map((row) => {
    const theyOweYou = cents(row.theyOweYou), youOweThem = cents(row.youOweThem);
    return { ...row, theyOweYou, youOweThem, net: cents(theyOweYou - youOweThem) };
  });
}

export const netPosition = (finance: FinanceData) => friendBalances(finance).reduce((sum, row) => sum + row.net, 0);

export const isSettlementNote =(note: string) => /^Settlement (paid to|received from) /i.test(note);

/** Net movement of the real bank balance: money received from a friend is an inflow (negative). */
export function accountCashFlow(expense: { $id: string; amount: number; note: string }, finance: FinanceData) {
  if (/^Settlement received from /i.test(expense.note)) return -expense.amount;
  return actualCashOut(expense.$id, expense.amount, finance);
}

/** What the expense counts as in category/trip spending: only the user's own share. */
export function categorySpend(expense: { $id: string; amount: number; note: string }, finance: FinanceData) {
  if (isSettlementNote(expense.note)) return 0;
  return Math.max(0, Math.round((personalExpenseShare(expense.$id, expense.amount, finance) - refundedTotal(expense.$id, finance)) * 100) / 100);
}

// ---- Refunds ---------------------------------------------------------------------------------------------------------
export const refundedTotal = (expenseId: string, finance: FinanceData) =>
  Math.round((finance.refunds ?? []).filter((item) => item.expenseId === expenseId).reduce((sum, item) => sum + item.amount, 0) * 100) / 100;

/** How much of the user's own share has been cancelled by refunds. */
export function refundEffect(expense: { $id: string; amount: number; note: string }, finance: FinanceData) {
  if (isSettlementNote(expense.note)) return 0;
  return Math.round((personalExpenseShare(expense.$id, expense.amount, finance) - categorySpend(expense, finance)) * 100) / 100;
}

/** The most that can still be refunded: the user's own share, less refunds already recorded. */
export function refundableAmount(expense: { $id: string; amount: number; note: string }, finance: FinanceData) {
  if (isSettlementNote(expense.note)) return 0;
  return Math.max(0, Math.round((personalExpenseShare(expense.$id, expense.amount, finance) - refundedTotal(expense.$id, finance)) * 100) / 100);
}

export async function addRefund(expense: { $id: string; amount: number; note: string }, amount: number, timestamp = new Date().toISOString(), note = "") {
  if (!Number.isFinite(amount) || amount <= 0) throw new Error("Enter an amount greater than zero.");
  if (!Number.isFinite(new Date(timestamp).getTime())) throw new Error("Enter a valid refund date.");
  if (isSettlementNote(expense.note)) throw new Error("Payments between people can't be refunded. Delete the payment instead.");

  const finance = await getFinance();
  const room = refundableAmount(expense, finance);
  if (amount > room + 0.005) {
    throw new Error(room > 0
      ? `You can refund up to ${money(room)} of this expense. The rest belongs to the people you split it with.`
      : "This expense has already been refunded in full.");
  }

  const created: Refund = { id: ID.unique(), expenseId: expense.$id, amount: Math.round(amount * 100) / 100, timestamp, ...(note.trim() ? { note: note.trim() } : {}) };

  await mutateJSON<Partial<FinanceData>>(PREF_KEY, (prefs) => ({
    ...prefs,
    refunds: [...(prefs.refunds ?? []), created],
  }), {});

  return created;
}

export async function removeRefund(refundId: string) {
  await mutateJSON<Partial<FinanceData>>(PREF_KEY, (prefs) => ({
    ...prefs,
    refunds: (prefs.refunds ?? []).filter((item) => item.id !== refundId),
  }), {});
}
