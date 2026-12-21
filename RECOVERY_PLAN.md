# Recovery Plan for Lost Repayments Data

## The Problem

The database migration (commit `c9cf8b2`) lost the `repayments[]` arrays from loans, borrowings, and friend-paid expenses, causing a **₹12,000 reconciliation mismatch**.

### What Was Lost

Each loan/borrowing/debt had a structure like:
```json
{
  "id": "abc123",
  "amount": 1000,
  "repaid": 600,
  "repayments": [
    { "amount": 300, "timestamp": "2026-10-15T10:30:00Z" },
    { "amount": 300, "timestamp": "2026-11-20T14:20:00Z" }
  ]
}
```

The migration kept `repaid: 600` but **lost the `repayments[]` array**.

### Why This Breaks Everything

The app's reconciliation formula (from CLAUDE.md section 3):
```
categorizedSpent = cashSpent − netChange + refundsReceived − refundsOfMonthExpenses
```

Where `netChange` requires knowing **when** repayments happened:
- `receivableCollected` = loan repayments **in this month**
- `payableSettled` = debt/borrowing repayments **in this month**

Without the timestamps, monthly reconciliation is impossible.

## Recovery Options

### Option 1: Check if Old Data Still Exists ✅ (Try This First)

The migration may not have cleaned up the old preferences data yet.

**Steps:**
1. Open `check-old-data.html` in your browser while logged in
2. Click "1. Check Current Preferences"
3. If it shows "OLD DATA FOUND!" with repayments arrays:
   - **DO NOT run step 5 "Cleanup Old Prefs" from migrate-to-tables.html**
   - Click "2. Download Backup" immediately
   - Proceed to Option 2 (Reconstruction)

**Status:** Run this now to find out!

### Option 2: Reconstruct from Settlement Allocations (Partial Recovery)

If the old data still exists OR if settlements have intact `allocations[]`, we can rebuild most repayments.

**What Can Be Recovered:**
- ✅ All repayments that were part of settlements (have allocations)
- ❌ "Unrecorded repayments" (old manual repayments without settlement transactions)

**Accuracy:** 80-95% depending on how many settlements vs manual repayments you had.

**Steps:**
1. Extract all settlement `allocations[]` from the database
2. For each allocation with `{targetId, amount}`:
   - Find the loan/borrowing/debt with that ID
   - Add a repayment `{amount, timestamp: settlement.timestamp}` to it
3. Verify: `sum(repayments)` should equal `repaid` for each record
4. Store repayments in a new database table or JSON column

**Tool:** `reconstruct-repayments.html` (to be created)

### Option 3: Rollback to Before Migration (Full Recovery, Requires Backup)

If you have a backup from before commit `c9cf8b2`:

**Steps:**
1. Restore from backup
2. Design a proper migration that preserves repayments:
   - Either: Add a JSON column `repayments` to each table
   - Or: Create a separate `repayments` table with foreign keys
3. Run the corrected migration

**Status:** Only possible if a backup exists.

### Option 4: Accept Data Loss and Reset (Nuclear Option)

If reconstruction fails and no backup exists:

**Steps:**
1. Delete all settlement transactions
2. Reset all `repaid` amounts to 0
3. Keep the outstanding balances (amount - repaid becomes the new amount)
4. Start fresh from today
5. Mark old months as "historical data - not reconciled"

**Impact:** 
- Lose all historical repayment tracking
- Current balances preserved
- Monthly reconciliation only works from today forward

## Recommended Approach

1. **Now:** Run `check-old-data.html` to see if old data exists
2. **If found:** Download backup immediately
3. **Next:** Run `diagnose-missing-repayments.html` to quantify the damage
4. **Then:** 
   - If settlements have allocations → Option 2 (reconstruct)
   - If no allocations → Option 4 (reset)
5. **Future:** Add `repayments` storage to prevent this again

## Technical Details: Why the Migration Failed

### What Was Migrated
```javascript
// migrate-to-tables.html lines 159-177
{
  friend: loan.friend,
  amount: loan.amount,
  repaid: loan.repaid,        // ✅ Migrated
  note: loan.note || '',
  timestamp: loan.timestamp,
  expenseId: loan.expenseId || null,
  opening: loan.opening || false
  // repayments: ???           // ❌ NEVER MIGRATED
}
```

### Database Schema Issues

The database tables were created **without** a `repayments` column:
- `loans` table: friend, amount, repaid, note, timestamp, expenseId, opening
- `friendPaidExpenses` table: expenseId, friend, amount, originalAmount, personalShare, repaid, timestamp
- `borrowings` table: lender, amount, repaid, note, timestamp, expenseId, opening

**Missing:** No JSON column or separate table for repayments history.

### Code Changes That Lost Functionality

**Before (b842093):**
```javascript
export async function updateLoanRepaid(id: string, repaid: number) {
  const finance = await getFinance();
  const loan = finance.loans.find((item) => item.id === id);
  const previous = loan.repaid;
  const received = Math.max(0, repaid - previous);
  const repayments = [
    ...(loan.repayments ?? []),
    ...(received > 0 ? [{ amount: received, timestamp: new Date().toISOString() }] : []),
  ];
  await saveFinance({
    ...finance,
    loans: finance.loans.map((item) => item.id === id ? { ...item, repaid, repayments } : item),
  });
}
```

**After (c9cf8b2):**
```javascript
export async function updateLoanRepaid(id: string, repaid: number) {
  const finance = await getFinance();
  const loan = finance.loans.find((item) => item.id === id);
  if (repaid < 0 || repaid > loan.amount) throw new Error("Repayment must be between zero and the amount lent.");
  
  await tablesDB.updateRow({
    databaseId: DB,
    tableId: TABLE.loans,
    rowId: id,
    data: { repaid },  // ❌ Only updates the total, not the history
  });
}
```

The repayments tracking was **completely removed**.

## Next Steps

1. Run `check-old-data.html` **immediately**
2. Report back what you find
3. I'll create the reconstruction tool based on what's available
