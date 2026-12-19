# Ledgerly (expense-tracker): project memory for Claude

Read this file before touching code. It records the money rules and the app map, so you don't have to scan the whole repo.
Verified against the code and `src/lib/consistency.test.ts` on 2026-12-02. If code and this file disagree, the code and tests win. Then fix this file.

## 1. What it is

A personal expense tracker (INR, India) with: transactions, budgets and salary, savings tracking, friends' balances (lending, borrowing, split bills, settlements), refunds, trips, EMI plans, and category management. UI is a black and green glass theme, mobile-first, with a bottom tab bar.

**Stack:** React 18, Vite 8, TypeScript, Tailwind 4, TanStack Query 5, react-router 7, recharts, sonner (toasts), Appwrite 28 (auth + one database table), vitest.
**Commands:** `npm run dev`, `npm run build` (tsc -b, then vite build), `npm test` (vitest run; the TZ is forced to Asia/Kolkata, because date bugs only show when local time is ahead of UTC).
**Env:** `.env` needs `VITE_APPWRITE_ENDPOINT`, `VITE_APPWRITE_PROJECT_ID`, `VITE_APPWRITE_DATABASE_ID`, `VITE_TABLE_EXPENSES`. See `.env.example` and `Appwrite_Setup.md`. `expense.txt` is a gitignored scratch file of raw amounts, not part of the app.

## 2. Where data lives (important)

| Data | Storage | Service file |
|---|---|---|
| Expense rows `{ $id, userId, amount, categoryId, note, timestamp }` | Appwrite table `expenses` (the only real table). Rows are owner-permissioned. | `services/expenses.ts` |
| categories | Appwrite **account prefs**, key `categories` (JSON string) | `services/categories.ts` |
| budgets, keyed `YYYY-MM` -> `{ total, limits{catId:amt}, savings?, salary? }` | prefs `budgets` | `services/budgets.ts` |
| finance: `{ salary, salaryCredits, loans, friendPaidExpenses, borrowings, settlements, refunds }` | prefs `finance` | `services/finance.ts` |
| trips `[{ id, name, timestamp, expenseIds[] }]` | prefs `trips` | `services/trips.ts` |
| EMI plans | prefs `emis` | `services/emis.ts` |
| savings settings `{ opening, startMonth }` | prefs `savings` | `services/savings.ts` |

- Every prefs write goes through `prefs.ts`. `mutateJSON(key, fn, fallback)` reads, applies `fn` and writes inside one in-process promise queue. Always use it for read-modify-write. The queue serialises writes within one browser tab only, not across tabs or devices.
- `src/types.ts` holds all shared types. `src/lib/hooks.ts` `useData(month?)` is the single React Query bundle used by every screen. Query keys: `categories`, `expenses`, `budget`+month, `budget`+`all`, `finance`+uid, `trips`+uid, `savings`+uid, `emis`+uid. After a mutation, invalidate the matching keys.
- All amounts are floats in rupees. Round with `round2` (utils). `savings.ts` and `emiSchedule.ts` do their maths in integer paise to avoid drift.
- **Month = the user's local month, moved forward by an early salary** (`periodKey(iso, finance.salaryCredits)` in `lib/period.ts`; see section 10a). Use `periodKey` for anything money-related; `monthKey` alone is the plain calendar month. Never use the UTC date part of an ISO string (`localDate` exists for this). EMI dates are plain `yyyy-mm-dd` strings, with arithmetic that is not timezone-dependent.

## 3. Core model: three numbers per transaction

For an expense row `E` (settlement rows are special, see section 6), with `finance` data:

- **personalShare(E)** (`personalExpenseShare`): your own share.
  - If a `friendPaidExpense` exists for E: its `personalShare`.
  - Otherwise: `E.amount − Σ(loans where loan.expenseId = E)`, clamped at 0.
- **cash out (E)** (`actualCashOut`): money that left your bank account.
  - 0 if E has a `friendPaidExpense` (someone else paid) or a linked `borrowing` (paid with borrowed money).
  - Otherwise the full `E.amount`.
- **category spend (E)** (`categorySpend`): `max(0, personalShare − refundedTotal(E))`. It is 0 for settlement rows.

**Per-month summary** (`summary.ts` `summarizeMonth`; the dashboard, savings and trips all use it, so don't recompute these elsewhere):
- `cashSpent` = Σ `accountCashFlow(E)` over the month's expenses + `standaloneCashFlow`.
  - `accountCashFlow`: a "Settlement received from X" row gives `−amount` (cash in). Anything else gives `actualCashOut`. A "Settlement paid to X" row gives `+amount`.
  - `standaloneCashFlow` = standalone loans lent − standalone borrowings received + *unrecorded* repayments paid − *unrecorded* repayments received − refunds received that month. "Standalone" means `!expenseId && !opening`.
- `categorizedSpent` = Σ categorySpend, split into `byCategory[categoryId]` (non-trip) and `tripSpent` (expenses whose id is in any trip's `expenseIds`). The dashboard shows trip spend as its own "Trips" row, so there is no double counting.
- Identity that must hold (the tests fuzz it): `categorizedSpent = cashSpent − netChange + refundsReceived − refundsOfMonthExpenses`, so `mismatch = 0`. Here `netChange = (receivableAdded − receivableCollected) − (payableAdded − payableSettled)`.
  - `receivableAdded` = non-opening loans created in the month. `receivableCollected` = all loan repayments in the month.
  - `payableAdded` = friend-paid debts created in the month + non-opening borrowings created in the month. `payableSettled` = all repayments on debts and borrowings in the month.
  - Opening balances are never new money in or out of any month.
- **Dashboard labels:** "Personal spend" = `categorizedSpent`. It drives categories, budget and pace. "Cash outflow" = `cashSpent`. "Remaining salary" = `salary − cashSpent − setAside`.

## 4. Payment modes (ExpenseForm: `src/components/forms/ExpenseForm.tsx`)

Every mode creates an expense row, then `replaceExpenseFinanceData(expenseId, friendPaid, loans[], borrowing)`.

| Mode | Amount field means | Records created | Bank | Category/trip |
|---|---|---|---|---|
| **I paid** (`self`) | full amount | none | −amount | full amount |
| **Paid for me** (`friend_paid`) | **your share only** | one `friendPaidExpense {friend, amount = originalAmount = personalShare = entered}` (you owe the payer all of it) | unchanged until you settle | your share |
| **Split** (`paid_for_friend`) | **total you paid** | one `loan` per friend with `expenseId` (their share) | −total | total − friends' shares |
| **Borrowed** | full amount | one `borrowing {lender, amount, expenseId}` | unchanged until you repay | full amount |

Rules:
- Amount accepts a calculator expression such as `250+120`, `3*80`, `900/3` (`evaluateAmount`: a plain recursive parser, never `eval`; `5 5` is rejected; result rounded to 2 dp; must be > 0).
- Split: at least one person; unique names (case-insensitive key, `friendNameKey`); equal split = `round2(total/(n+1))` per friend (your share takes the rounding remainder); exact split = each share > 0 and Σ ≤ total. Duplicate names are merged by key.
- Name suggestions are ordered by `friendsByUse(finance)`: most dealings first, then most recent.
- Names are normalised by `normalizeFriendName` (trimmed, single spaces, Title Case). Match people by `friendNameKey` (lower-cased).
- A remembered **note → category** is applied unless you already chose a category. Trip selection is optional. Typing a new trip name that already exists reuses it. A new expense can be added to one trip only.
- "Save and add another" keeps who paid, the trip and the date, and clears the rest.
- The default timestamp is now. A datetime-local value is converted to ISO.
- On a failed save after the row was created, the form rolls back (deletes the row and finance/trip links, or restores the old state when editing).
- Toasts offer **Undo** for add and edit (`undoCreate`, `undoEdit`).

**Editing an expense** (`replaceExpenseFinanceData` keeps history):
- Existing debt, loan and borrowing records keep their ids, `repaid` and `repayments`. This matters because settlement allocations point at those ids. Loans are matched to the old ones by friend key.
- Blocked, with an explanatory error: changing who paid (mode or person) when money is already settled against it; lowering the amount below what is already settled; lowering your share below what is already refunded.
- Settlement rows have no edit button.

## 5. Balances: loans, borrowings, opening balances (`pages/Owing.tsx`, `forms/LendingForm.tsx`, `services/finance.ts`)

- **Loan** (`Loan`): you lent. **Borrowing**: you borrowed. **FriendPaidExpense**: someone paid for you. Each has `amount`, `repaid`, `repayments[{amount,timestamp}]`.
- Standalone entries come from LendingForm ("I lent" / "I borrowed"). A standalone loan is cash out, and a standalone borrowing is cash in (unless `opening`).
- **`opening: true`** means it existed before you started using the app. It is tracked as a balance only and never counts as cash or spending. Repaying it is real cash in or out, but not spending.
- A loan or borrowing with an `expenseId` belongs to a transaction. It **cannot** be deleted from the Balances page (error tells you to edit or delete the transaction). A standalone one can be deleted only if `repaid == 0`.
- `friendBalances`: per person (by key), `theyOweYou = Σ(loan.amount − repaid)`, `youOweThem = Σ(debt outstanding) + Σ(borrowing outstanding)`, `net = theyOweYou − youOweThem`. `netPosition` is the sum of nets. Loans, shared expenses and borrowings from the same person net together.
- **Settling** (`recordFriendSettlement`, called from Owing with an amount ≤ |net|):
  - UI creates an expense row first, under the auto-created category **"Settlements"**, with the exact note `Settlement paid to <Name>` (direction `to_friend`, you pay) or `Settlement received from <Name>` (`from_friend`). The note format is parsed by regex in several places, so don't change it.
  - Then it records a `Settlement {expenseId, friend, direction, amount, timestamp, allocations[{targetId, amount}]}`. If recording fails, the expense row is deleted.
  - `to_friend` pays down that person's friend-paid debts first (in list order), then their borrowings. Allocation `targetId` is the debt's `expenseId`, or the borrowing's `id`.
  - `from_friend` pays down that person's loans (`targetId` = loan id).
  - The amount cannot exceed what is due for that direction (0.01 tolerance). Each repayment is stamped with the settlement's timestamp; that stamp links the repayment to the settlement.
  - Paid settlement = cash out, not spending. Received settlement = cash in. Neither touches category spend.
- Settlement rows can't be refunded or edited. They can only be deleted. Deleting one reverses its allocations (see section 7).

## 6. Refunds (`RefundDialog`, `addRefund` / `removeRefund`)

- A refund `{id, expenseId, amount, timestamp, note?}` cancels that much of **your own share** of the expense, whoever sent the money back. It lowers category and trip spend in the **expense's** month.
- It counts as cash received in the **refund's** month (via `standaloneCashFlow`). So a refund arriving next month fixes last month's spending and shows as inflow next month.
- Max refundable = `personalShare − already refunded` (0.005 tolerance). On a split bill, only your own share can be refunded.
- The refund doesn't touch debts, loans or settlements. For a borrowed-money expense it brings cash in without changing what you owe.
- Settlement rows cannot be refunded.
- Fully refunded expenses stay on record, struck through and tagged "Refunded" or "Part refunded". Removing a refund puts the spending back. Deleting an expense deletes its refunds (undo restores both).
- The refund date can be today, yesterday, or custom.
- The delete flow offers "record a refund instead" when an expense has settled payments.

## 7. Deleting, undo, and settlement guards (`services/transactions.ts`)

- `deleteTransactions(ids, expenses, {acceptUnrecorded})`:
  1. Captures state (`finance` + `trips`).
  2. Runs `settlementBlock` per expense. It returns an error if the expense has money settled against it (repaid > 0 on its debt, loan or borrowing) and the matching settlement rows are not part of the same batch.
  3. Deletes the rows (`Promise.allSettled`; partial failures are reported and their records stay).
  4. Calls `removeExpenseFinanceData`: removes linked debts, loans, borrowings and refunds, reverses any deleted settlement, and removes the trip links.
  5. Returns an `UndoToken {before, after, expenses}`.
- UI (`pages/Expenses.tsx` `requestDelete`): if blocked, it finds the settlement rows (`settlementsAgainst`) and offers **"Delete both"** (expense plus its settlement). If one payment also settled other balances, it warns that those balances become payable again. "Unrecorded" repayments (old data with no settlement row) need `acceptUnrecorded` and are dropped with the expense.
- Reversing a settlement: use its `allocations` to subtract `repaid` from each target and remove the matching `repayments` entries (match on timestamp and amount). If the settlement record is missing, parse the `Settlement paid to / received from …` note and reverse greedily by friend.
- **Undo** (`undoDelete`, `undoEdit`) first calls `assertUnchanged`: the current `finance` + `trips` must JSON-equal the token's `after`, otherwise "can no longer be undone". Then it re-creates rows under their **original ids** (`restoreExpense`) and restores the finance and trips snapshots. If row restore fails, it deletes what it re-created.
- Selecting several transactions and deleting them in bulk goes through the same path.
- Screens delete through the shared hook `components/useDeleteTransactions.tsx` (confirm, settled-payments dialog, refund alternative, Undo). Used by Transactions and Trips; use it for any new delete button.

## 8. Trips (`services/trips.ts`, `pages/Trips.tsx`)

- A trip is `{id, name, timestamp, expenseIds[]}`. An expense belongs to at most one trip (`moveExpenseToTrip`; `''` removes it). Names are unique case-insensitively.
- Trip spend uses personal share (after refunds). On the dashboard, trip expenses are excluded from category rows and shown as one "Trips" row. The trip page splits its total by category (`summarizeTrip`).
- Deleting a trip keeps its transactions, which go back to their categories. Deleting an expense removes it from trips.

## 9. Categories (`services/categories.ts`, `forms/CategoriesManager.tsx`)

- Seeded on first login: the 10 "core" defaults (Food & Dining, Groceries, Transport, Shopping, Health & Personal Care, Bills & Utilities, Rent & Housing, Entertainment, Subscriptions, Other). Education and Gifts & Donations are suggestions only.
- `Settlements` is a **system category**: it is created on demand, hidden from the form chips and dashboard rows, and can't be renamed, deleted or merged. Names are unique case-insensitively, and the reserved name can't be used. "Other" is the catch-all and is kept even when unused.
- Colours are kept distinct (`nextCategoryColor`).
- Delete: refused if any transaction uses the category, or an unfinished EMI plan uses it (merge instead). Deleting removes that category's budget limits.
- Merge: re-points all transactions (batches of 10, rolled back if any fail), sums the budget limits, re-points EMI plans, then removes the sources. It returns an undo token (`undoMerge`).
- `findSimilarCategories` and `suggestedCategories` use a synonym table. They only suggest. Nothing is merged automatically.

## 10. Budget, salary, daily limit (`forms/BudgetForm.tsx`, `services/budgets.ts`, `utils.ts`)

- Budget per month: `total` (spending limit), per-category `limits`, `savings` (set aside), `salary` (a snapshot saved with the month, so later salary changes don't rewrite old months). Saving the budget also saves `finance.salary`.
- Validation: numbers valid; `savings ≤ salary` when salary > 0. Category limits are optional; unassigned limit is shown.
- Past-month salary = that month's `budget.salary`, else `finance.salary`.
- **Daily limit** (`suggestedDailyLimit`): `min(budgetLeft, accountLeft) / daysLeftInMonthIncludingToday`, clamped at 0. `budgetLeft = total − personalSpend − emiDueLaterThisMonth` (null if no budget). `accountLeft = (salary − cashOutflow − setAside) − emiDueLaterThisMonth` (null if no salary). Null if both are unknown.
- **Pace** label: "Over Budget" if spent > total. "Near Limit" if ≥ 90% or ahead of the day-of-month fraction + 10%. Otherwise "On Track". "No budget" if total is 0. A toast warns once above 90% usage.

## 10a. Salary credits and the balance limit

- "+ Salary received" (dashboard salary card, `SalaryModal`, `services/salary.ts`) stores `{month, amount, timestamp}` in `finance.salaryCredits`. `fundedMonth`: credited on day >= 20 pays for the next month, else the same month. One entry per month (recording again replaces it). Future dates are rejected. Undo and Remove exist.
- An early credit starts the next month **at its timestamp**: expenses, settlements, loans, repayments and refunds from then on count in the new month. The old month completes, so its leftover joins savings. Earlier-dated entries stay in the old month.
- It also sets `finance.salary`, saves that month's `budget.salary`, and snapshots the old salary on the month that ended.
- For day-by-day maths (daily limit, pace, trend chart), `periodDate` treats a post-credit payment as the 1st of the new month. EMIs still post on their calendar due date; `emiDueLaterThisMonth(plans, now, month)` takes the current period.
- **Balance limit** (`lib/balance.ts` `overBalance`): a self-paid or split expense, or a "paid to friend" settlement, cannot take more than `salary − cashSpent − setAside` of the **current** month. Not applied to friend-paid or borrowed entries, past months, EMI postings, standalone loans, undo, or when salary is 0. An edit may always keep or lower its cost.

## 11. Savings (`savings.ts`, `savingsView.ts`, `SavingsModal.tsx`)

- **Set aside** (`budget.savings`) leaves the salary immediately (moved to another account). "Add to savings" increments it. The modal can set an exact value, and undo restores the old value.
- **Month-end leftover** = `salary − outflow − setAside`. It is a projection for the current month, and joins savings once the month is complete. It is negative when overspent, which draws savings down. With no salary, leftover = 0, so only what was set aside counts.
- **Total savings** = `opening + Σ(completed months: setAside + leftover) + this month's setAside`. `projectedTotal` adds this month's leftover.
- Start month and opening balance are stored in prefs `savings`. If unset, tracking starts this month and that is remembered. A future start month is treated as the current month. Negative set-asides are ignored.
- Each month's salary: its own saved salary, else the most recent earlier one, else today's.
- Outflow per month always comes from `summarizeMonth(...).cashSpent`.

## 12. EMI plans (`emiSchedule.ts` pure maths, `services/emis.ts`, `forms/EmiForm.tsx`, `pages/Emis.tsx`)

- Create from either a known monthly amount (`mode:"emi"`) or a price + annual rate (`mode:"price"`). Months must be a whole number from 1 to 60. Down payment ≥ 0, fee ≥ 0. In price mode: price > 0, rate 0–100, down payment < price. The first EMI date can't be before the purchase date. Dates must be real `yyyy-mm-dd`. Hand-edited amounts must be > 0.
- Maths (integer paise): rate 0 = no-cost EMI, with the principal split evenly and leftover paise on the last installment. Otherwise reducing-balance EMI `P·r·(1+r)^n / ((1+r)^n − 1)`, rounded to paise. Installment dates fall on the same day each month, clamped to month end (31st -> 30th/28th, then back to the 31st). `upfront` = down payment + fee, paid on the purchase date. Interest = installments total − principal (null when price is unknown).
- **Materialisation:** `materializeDueEmis(uid)` runs on app load (`App.tsx`) and after creating a plan. It turns every due (`due ≤ today`), not-cancelled, not-yet-created payment into a normal expense.
  - Row ids are **deterministic**: `emi<planId>n<n>` and `emi<planId>u`. Timestamp = 12:00 local on the due date. Note = `"<plan name> · EMI n of N"` or `"… · down payment"`. Category = the plan's category.
  - Idempotent: a module-level `running` promise dedupes concurrent calls. A 409 ("already exists") counts as success and is adopted. One failing payment doesn't block the others and is retried next run.
  - The plan keeps `expenseId` on each installment once created. So **deleting the transaction does not bring it back**, and undoing the delete restores the same id.
- `stopEmi` cancels every not-yet-due payment (flag `cancelled`, plan `stopped`). Created payments stay. `deleteEmi(planId, expenses, withTransactions)` can keep or delete the already-created transactions (no undo for that bulk delete).
- `emiDueLaterThisMonth` feeds the daily limit. `emiLabels` tags rows "EMI 2 of 3" in the transaction list. `plansUsingCategories` blocks category deletion.
- EMI payments are ordinary self-paid expenses, so they follow every rule in sections 3 to 8.

## 13. UI map

- `src/App.tsx`: router and layout (bottom tab bar on mobile; sidebar on wide screens), modals for expense, budget, categories, EMI and savings. Routes: `/login`, `/` (Dashboard), `/history` (Transactions), `/owing` (Balances), `/trips`, EMI page. Triggers `materializeDueEmis` on load.
- Dashboard "Spend by category" rows expand to list that category's (or Trips') transactions with your share. It lives in `dashboard/CategorySpend.tsx` (top 6, then "Show all"; "+ Add" is inside the open row). The Trips page's "by category" rows open the same way. `dashboard/BudgetProgress.tsx` is the "Budget vs actual" list of limited categories.
- `components/dashboard/Dashboard.tsx`: the summary cards, the "bridge" explaining cash outflow vs personal spend (receivables, payables, refunds, unrecorded repayments), daily limit, trend chart, category donut, limit progress list, savings card. It can render a past month (`month` prop). `pages/Expenses.tsx` embeds last month's overview.
- `pages/Expenses.tsx`: search, date filter, day groups ("Personal spend" per day = Σ categorySpend), selection mode and bulk delete, per-row refund / edit / delete.
- Shared pieces: `Modal`, `Confirm` (`useConfirm`), `AmountInput` (calculator input with on-screen + − × ÷ = keys, because phone number pads have none), `InfoTip`, `CountUp`.
- **Fast entry** (`lib/quickEntry.ts`, pure and tested): `splitAmountAndNote` ("67 petrol" typed in the amount field becomes amount 67 + note "petrol"), `frequentEntries` (Quick picks chips: notes used 2+ times, latest category and amount; skips settlements, EMI postings and split or friend-paid rows), `lastAmountByNote` (a remembered note fills an empty amount), `categoriesByUse`.
- `ExpenseForm` takes an optional `draft {amount, categoryId, note}`. `App.tsx` exposes `openExpense(draft?)` to pages through the router outlet context. Used by the dashboard "Quick add" category tiles, the "+" on each category row, and "Add again" in the transaction actions sheet.
- `pages/Expenses.tsx`: each row has one "⋯" button that opens an actions sheet (Add again, Edit, Refund, Delete). Search also matches amounts. "Export" downloads the shown rows as CSV (`lib/csv.ts`, which defuses spreadsheet formulas). While selecting, `body[data-selecting]` hides the floating add button so it doesn't cover the delete bar.
- Mobile: `index.html` viewport uses `interactive-widget=resizes-content` so the keyboard doesn't cover a sheet's footer. `main` bottom padding is 10rem so the floating add button never hides the last row.
- `lib/errors.ts` `errorMessage()`: converts thrown values into user-safe sentences. Use it in every `onError`.
- Money display: `money()` (en-IN, whole rupees when whole, else paise).

## 14. Testing

`src/lib/consistency.test.ts` (about 1,260 lines) runs the real services against an in-memory fake of Appwrite (`vi.hoisted` store with `prefs` and `rows`). It covers every rule above, including a fuzz test that checks the reconciliation identity after each step of 40 random sequences. Other tests: `savings.test.ts`, `emiSchedule.test.ts`, `utils.test.ts`. When changing money logic, add or extend a test there and run `npm test`. Test helper `addTx` mirrors what ExpenseForm does when saving.

## 15. Known quirks (observed, not necessarily intended)

1. **Single-blob storage:** categories, budgets, finance, trips, EMIs and savings each live as one JSON string in the Appwrite user prefs. The write queue only protects against races within one tab. Two devices or tabs can overwrite each other (last write wins), and prefs have a size limit that heavy history could eventually hit.
2. **Legacy repayment helpers:** `updateLoanRepaid` and `updateFriendPaidRepaid` in `finance.ts` mark repayments without a settlement row. The UI no longer calls them. The code still handles such old data as "unrecorded repayments" (`unrecordedRepayments`: matched by timestamp equality with settlements).
3. **Unused option:** `recordFriendSettlement(…, paidAt)` supports back-dated payments (tested), but the Balances page never passes it, so UI settlements are always stamped "now".
4. **Settlement scope:** settling `to_friend` only pays debts and borrowings, and `from_friend` only pays loans. They are not netted against each other, even though the Balances screen shows a net figure.
5. **Refund cash:** a refund always counts as cash in, even on an expense that was friend-paid or borrowed (where cash never left). That is by design in the tests, but it can look odd.
6. **Fragile note parsing:** settlement rows are recognised by their note text (`/^Settlement (paid to|received from) /i`) and the "Settlements" category name. Renaming those strings breaks detection and the delete-fallback.
7. **Compare-by-JSON undo:** `assertUnchanged` compares the full state with `JSON.stringify`. Any unrelated change in between (for example an EMI auto-creating a payment) disables undo.
8. Duplicate `/history` and `/expenses` routes exist in `App.tsx`. `personalAmount()` in `Expenses.tsx` just returns `expense.amount`. Delete/bulk totals therefore show gross amounts, not personal share.

## 16. Working rules for changes

- Route all spending, cash, category and savings figures through `summarizeMonth`, `categorySpend`, `accountCashFlow` and `personalExpenseShare`. Don't add new ad-hoc sums.
- Any code that creates or deletes an expense must also keep `finance`, `trips` and refunds consistent (use `deleteTransactions` and `replaceExpenseFinanceData`, not raw `deleteExpense`). Exception: `undoCreate` and the form's rollback do the cleanup themselves.
- Use `mutateJSON` for read-modify-write on prefs. Keep ids stable when rewriting finance records.
- Keep user-facing errors as short sentences via `errorMessage`, and keep destructive actions undoable (toast with Undo) where the existing flows do.
