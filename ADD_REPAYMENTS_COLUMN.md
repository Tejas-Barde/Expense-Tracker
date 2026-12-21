# Add Repayments Column to Database Tables

## Problem Fixed

The database migration lost the `repayments[]` arrays, causing ₹12k reconciliation mismatch. This fix restores repayment tracking.

## Step 1: Add Columns to Appwrite Tables

Go to your Appwrite Console → Database → Tables and add a `repayments` column to each table:

### Table: `loans`
- **Key:** `repayments`
- **Type:** String
- **Size:** 10000
- **Required:** No
- **Default:** `[]`

### Table: `friendPaidExpenses` 
- **Key:** `repayments`
- **Type:** String  
- **Size:** 10000
- **Required:** No
- **Default:** `[]`

### Table: `borrowings`
- **Key:** `repayments`
- **Type:** String
- **Size:** 10000
- **Required:** No
- **Default:** `[]`

### Table: `settlements`
- **Key:** `allocations`
- **Type:** String
- **Size:** 5000
- **Required:** No
- **Default:** `[]`

## Step 2: Code Already Updated

I've already updated `src/lib/services/finance.ts` to:
- ✅ Store repayments as JSON strings in the database
- ✅ Parse repayments when fetching data
- ✅ Track repayments on every settlement/repayment
- ✅ Store settlement allocations

## Step 3: Verify

After adding the columns:
1. Restart dev server: `npm run dev`
2. Try creating a new loan
3. Record a settlement
4. Check that the reconciliation works

## What This Fixes

**Before:** Only `repaid` amount stored, monthly reconciliation broken
```json
{
  "id": "abc123",
  "amount": 1000,
  "repaid": 600
  // No way to know WHEN the 600 was repaid!
}
```

**After:** Full repayment history stored
```json
{
  "id": "abc123",
  "amount": 1000,
  "repaid": 600,
  "repayments": "[{\"amount\":300,\"timestamp\":\"2026-10-15T10:30:00Z\"},{\"amount\":300,\"timestamp\":\"2026-11-20T14:20:00Z\"}]"
}
```

Now the app can calculate:
- Which month each repayment belongs to
- Monthly cash flow correctly
- Fix the ₹12k reconciliation mismatch

## Note on Existing Data

Existing loans/borrowings/debts in your database still have no repayments arrays. They'll work but won't have historical repayment data. Only new settlements going forward will be properly tracked.

If you need to recover old repayments, run the backup script after adding the columns (it will reconstruct from settlement allocations if the old preferences data still exists).
