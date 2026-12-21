#!/usr/bin/env node
// Backs up current data and reconstructs missing repayments from settlement allocations
import { readFileSync, writeFileSync } from "node:fs";
import { Client, Account, TablesDB, Query } from "appwrite";

const env = Object.fromEntries(readFileSync(new URL("../.env", import.meta.url), "utf8").split(/\r?\n/)
  .filter((line) => line.includes("=") && !line.startsWith("#")).map((line) => [line.slice(0, line.indexOf("=")).trim(), line.slice(line.indexOf("=") + 1).trim()]));
const need = (name) => { const value = process.env[name]; if (!value) { console.error(`Set ${name}.`); process.exit(2); } return value; };
const email = need("BACKUP_EMAIL"), password = need("BACKUP_PASSWORD");

// In-memory localStorage for Node
const memory = new Map();
globalThis.window = { localStorage: { getItem: (k) => memory.get(k) ?? null, setItem: (k, v) => void memory.set(k, v), removeItem: (k) => void memory.delete(k) }, location: { href: "http://localhost/", host: "localhost" }, console: { warn() {} } };
globalThis.localStorage = globalThis.window.localStorage;

const endpoint = env.VITE_APPWRITE_ENDPOINT.replace(/\/v1$/, '');  // Remove trailing /v1 if present
const client = new Client().setEndpoint(endpoint).setProject(env.VITE_APPWRITE_PROJECT_ID);
const account = new Account(client), tables = new TablesDB(client);

console.log(`Connecting to ${endpoint}`);
console.log("Logging in...");
await account.createEmailPasswordSession(email, password);
const user = await account.get();
console.log(`Logged in as ${user.email}`);

// Fetch all expenses
console.log("Fetching expenses...");
const expenses = [];
for (;;) {
  const queries = [Query.equal("userId", user.$id), Query.orderDesc("timestamp"), Query.limit(500)];
  if (expenses.length) queries.push(Query.cursorAfter(expenses[expenses.length - 1].$id));
  const page = await tables.listRows({ databaseId: env.VITE_APPWRITE_DATABASE_ID, tableId: env.VITE_TABLE_EXPENSES, queries });
  expenses.push(...page.rows);
  if (page.rows.length < 500) break;
}
console.log(`Found ${expenses.length} expenses`);

// Fetch preferences (may contain old repayments data)
console.log("Fetching preferences...");
const prefs = await account.getPrefs();
const financePrefs = prefs.finance ? JSON.parse(prefs.finance) : {};

// Fetch all table data
console.log("Fetching loans...");
const fetchAll = async (tableId) => {
  const all = [];
  let offset = 0;
  while (true) {
    const result = await tables.listRows({ databaseId: env.VITE_APPWRITE_DATABASE_ID, tableId, queries: [Query.limit(500), Query.offset(offset)] });
    all.push(...result.rows);
    if (result.rows.length < 500) break;
    offset += 500;
  }
  return all;
};

const loans = await fetchAll(env.VITE_TABLE_LOANS);
console.log(`Found ${loans.length} loans`);

console.log("Fetching friend-paid expenses...");
const friendPaid = await fetchAll(env.VITE_TABLE_FRIEND_PAID);
console.log(`Found ${friendPaid.length} friend-paid expenses`);

console.log("Fetching borrowings...");
const borrowings = await fetchAll(env.VITE_TABLE_BORROWINGS);
console.log(`Found ${borrowings.length} borrowings`);

console.log("Fetching settlements...");
const settlements = await fetchAll(env.VITE_TABLE_SETTLEMENTS);
console.log(`Found ${settlements.length} settlements`);

// Create backup
const backup = {
  format: "ledgerly-backup-v2",
  exportedAt: new Date().toISOString(),
  user: { id: user.$id, email: user.email, name: user.name },
  expenses: expenses.map(r => ({ id: r.$id, amount: r.amount, categoryId: r.categoryId, note: r.note ?? "", timestamp: r.timestamp })),
  prefs: prefs,
  tables: {
    loans: loans.map(r => ({ ...r, id: r.$id })),
    friendPaid: friendPaid.map(r => ({ ...r, id: r.$id })),
    borrowings: borrowings.map(r => ({ ...r, id: r.$id })),
    settlements: settlements.map(r => ({ ...r, id: r.$id })),
  },
};

const backupFile = `backup-${new Date().toISOString().split('T')[0]}-${Date.now()}.json`;
writeFileSync(backupFile, JSON.stringify(backup, null, 2));
console.log(`\n✅ BACKUP SAVED: ${backupFile}`);
console.log(`   ${expenses.length} expenses, ${loans.length} loans, ${friendPaid.length} friend-paid, ${borrowings.length} borrowings, ${settlements.length} settlements`);

// Now reconstruct repayments
console.log("\n🔧 Reconstructing repayments from settlements...");

const loansMap = new Map(loans.map(l => [l.$id, { ...l, repayments: [] }]));
const friendPaidMap = new Map(friendPaid.map(f => [f.expenseId, { ...f, repayments: [] }]));
const borrowingsMap = new Map(borrowings.map(b => [b.$id, { ...b, repayments: [] }]));

// Check if old prefs have repayments (best case)
let repaymentsSource = "settlements";
if (financePrefs.loans?.some(l => l.repayments?.length > 0) ||
    financePrefs.friendPaidExpenses?.some(f => f.repayments?.length > 0) ||
    financePrefs.borrowings?.some(b => b.repayments?.length > 0)) {
  repaymentsSource = "preferences";
  console.log("✨ Found repayments in old preferences! Using that data...");

  // Use old prefs data
  for (const loan of financePrefs.loans || []) {
    if (loan.repayments?.length > 0 && loansMap.has(loan.id)) {
      loansMap.get(loan.id).repayments = loan.repayments;
    }
  }
  for (const fp of financePrefs.friendPaidExpenses || []) {
    if (fp.repayments?.length > 0 && friendPaidMap.has(fp.expenseId)) {
      friendPaidMap.get(fp.expenseId).repayments = fp.repayments;
    }
  }
  for (const b of financePrefs.borrowings || []) {
    if (b.repayments?.length > 0 && borrowingsMap.has(b.id)) {
      borrowingsMap.get(b.id).repayments = b.repayments;
    }
  }
} else {
  console.log("Reconstructing from settlement allocations...");

  // Reconstruct from settlements
  for (const settlement of settlements) {
    const allocations = settlement.allocations || [];
    if (allocations.length === 0) continue;

    for (const allocation of allocations) {
      const repayment = { amount: allocation.amount, timestamp: settlement.timestamp };

      if (settlement.direction === "to_friend") {
        // Payment to friend: could be debt or borrowing
        if (friendPaidMap.has(allocation.targetId)) {
          friendPaidMap.get(allocation.targetId).repayments.push(repayment);
        } else if (borrowingsMap.has(allocation.targetId)) {
          borrowingsMap.get(allocation.targetId).repayments.push(repayment);
        }
      } else {
        // from_friend: loan repayment
        if (loansMap.has(allocation.targetId)) {
          loansMap.get(allocation.targetId).repayments.push(repayment);
        }
      }
    }
  }
}

// Calculate stats
let totalRepayments = 0;
let totalRepaymentAmount = 0;
for (const loan of loansMap.values()) {
  totalRepayments += loan.repayments.length;
  totalRepaymentAmount += loan.repayments.reduce((sum, r) => sum + r.amount, 0);
}
for (const fp of friendPaidMap.values()) {
  totalRepayments += fp.repayments.length;
  totalRepaymentAmount += fp.repayments.reduce((sum, r) => sum + r.amount, 0);
}
for (const b of borrowingsMap.values()) {
  totalRepayments += b.repayments.length;
  totalRepaymentAmount += b.repayments.reduce((sum, r) => sum + r.amount, 0);
}

console.log(`Found ${totalRepayments} repayments totaling ₹${totalRepaymentAmount.toFixed(2)}`);
console.log(`Source: ${repaymentsSource}`);

// Save reconstructed data
const reconstructed = {
  format: "ledgerly-reconstructed-repayments-v1",
  reconstructedAt: new Date().toISOString(),
  source: repaymentsSource,
  user: { id: user.$id, email: user.email },
  loans: Array.from(loansMap.values()),
  friendPaid: Array.from(friendPaidMap.values()),
  borrowings: Array.from(borrowingsMap.values()),
  stats: {
    totalRepayments,
    totalRepaymentAmount,
    loansWithRepayments: Array.from(loansMap.values()).filter(l => l.repayments.length > 0).length,
    friendPaidWithRepayments: Array.from(friendPaidMap.values()).filter(f => f.repayments.length > 0).length,
    borrowingsWithRepayments: Array.from(borrowingsMap.values()).filter(b => b.repayments.length > 0).length,
  }
};

const reconstructedFile = `reconstructed-repayments-${new Date().toISOString().split('T')[0]}-${Date.now()}.json`;
writeFileSync(reconstructedFile, JSON.stringify(reconstructed, null, 2));
console.log(`\n✅ RECONSTRUCTED DATA SAVED: ${reconstructedFile}`);

await account.deleteSession("current");
console.log("\n✅ Done! Next step: apply the reconstructed data to the database.");
