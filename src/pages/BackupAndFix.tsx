import { useState } from "react";
import { account, tablesDB, DB, TABLE, Query } from "../lib/appwrite/client";
import type { Models } from "appwrite";

export function BackupAndFix() {
  const [status, setStatus] = useState<string[]>([]);
  const [working, setWorking] = useState(false);

  const log = (msg: string) => setStatus(prev => [...prev, msg]);

  const fetchAllRows = async <T,>(tableId: string): Promise<T[]> => {
    const all: T[] = [];
    let offset = 0;
    while (true) {
      const result = await tablesDB.listRows<Models.Row & T>({
        databaseId: DB,
        tableId,
        queries: [Query.limit(500), Query.offset(offset)]
      });
      all.push(...result.rows.map(row => ({ ...row, id: row.$id } as T)));
      if (result.rows.length < 500) break;
      offset += 500;
    }
    return all;
  };

  const runBackupAndFix = async () => {
    setWorking(true);
    setStatus([]);

    try {
      log("Starting backup...");
      const user = await account.get();
      log(`User: ${user.email}`);

      log("Fetching preferences...");
      const prefs = await account.getPrefs();
      const finance = JSON.parse((prefs as any).finance || "{}");

      log("Fetching loans...");
      const loans = await fetchAllRows(TABLE.loans);
      log(`Found ${loans.length} loans`);

      log("Fetching friend-paid expenses...");
      const friendPaid = await fetchAllRows(TABLE.friendPaid);
      log(`Found ${friendPaid.length} friend-paid`);

      log("Fetching borrowings...");
      const borrowings = await fetchAllRows(TABLE.borrowings);
      log(`Found ${borrowings.length} borrowings`);

      log("Fetching settlements...");
      const settlements = await fetchAllRows(TABLE.settlements);
      log(`Found ${settlements.length} settlements`);

      // Create backup
      const backup = {
        format: "ledgerly-backup-v2",
        exportedAt: new Date().toISOString(),
        user: { id: user.$id, email: user.email, name: user.name },
        prefs,
        tables: { loans, friendPaid, borrowings, settlements },
      };

      // Download backup
      const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `backup-${new Date().toISOString().split('T')[0]}.json`;
      a.click();
      URL.revokeObjectURL(url);
      log("✅ Backup downloaded!");

      // Reconstruct repayments
      log("\n🔧 Reconstructing repayments...");

      const loansMap = new Map(loans.map((l: any) => [l.id, { ...l, repayments: [] }]));
      const friendPaidMap = new Map(friendPaid.map((f: any) => [f.expenseId, { ...f, repayments: [] }]));
      const borrowingsMap = new Map(borrowings.map((b: any) => [b.id, { ...b, repayments: [] }]));

      let repaymentsSource = "settlements";

      // Check if old prefs have repayments
      if (finance.loans?.some((l: any) => l.repayments?.length > 0) ||
          finance.friendPaidExpenses?.some((f: any) => f.repayments?.length > 0) ||
          finance.borrowings?.some((b: any) => b.repayments?.length > 0)) {
        repaymentsSource = "preferences";
        log("✨ Found repayments in old preferences!");

        for (const loan of finance.loans || []) {
          if (loan.repayments?.length > 0 && loansMap.has(loan.id)) {
            loansMap.get(loan.id)!.repayments = loan.repayments;
          }
        }
        for (const fp of finance.friendPaidExpenses || []) {
          if (fp.repayments?.length > 0 && friendPaidMap.has(fp.expenseId)) {
            friendPaidMap.get(fp.expenseId)!.repayments = fp.repayments;
          }
        }
        for (const b of finance.borrowings || []) {
          if (b.repayments?.length > 0 && borrowingsMap.has(b.id)) {
            borrowingsMap.get(b.id)!.repayments = b.repayments;
          }
        }
      } else {
        log("Reconstructing from settlement allocations...");

        for (const settlement of settlements as any[]) {
          const allocations = settlement.allocations || [];
          if (allocations.length === 0) continue;

          for (const allocation of allocations) {
            const repayment = { amount: allocation.amount, timestamp: settlement.timestamp };

            if (settlement.direction === "to_friend") {
              if (friendPaidMap.has(allocation.targetId)) {
                friendPaidMap.get(allocation.targetId)!.repayments.push(repayment);
              } else if (borrowingsMap.has(allocation.targetId)) {
                borrowingsMap.get(allocation.targetId)!.repayments.push(repayment);
              }
            } else {
              if (loansMap.has(allocation.targetId)) {
                loansMap.get(allocation.targetId)!.repayments.push(repayment);
              }
            }
          }
        }
      }

      let totalRepayments = 0;
      let totalRepaymentAmount = 0;
      for (const loan of loansMap.values()) {
        totalRepayments += loan.repayments.length;
        totalRepaymentAmount += loan.repayments.reduce((sum: number, r: any) => sum + r.amount, 0);
      }
      for (const fp of friendPaidMap.values()) {
        totalRepayments += fp.repayments.length;
        totalRepaymentAmount += fp.repayments.reduce((sum: number, r: any) => sum + r.amount, 0);
      }
      for (const b of borrowingsMap.values()) {
        totalRepayments += b.repayments.length;
        totalRepaymentAmount += b.repayments.reduce((sum: number, r: any) => sum + r.amount, 0);
      }

      log(`Found ${totalRepayments} repayments totaling ₹${totalRepaymentAmount.toFixed(2)}`);
      log(`Source: ${repaymentsSource}`);

      // Download reconstructed data
      const reconstructed = {
        format: "ledgerly-reconstructed-repayments-v1",
        reconstructedAt: new Date().toISOString(),
        source: repaymentsSource,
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

      const blob2 = new Blob([JSON.stringify(reconstructed, null, 2)], { type: 'application/json' });
      const url2 = URL.createObjectURL(blob2);
      const a2 = document.createElement('a');
      a2.href = url2;
      a2.download = `reconstructed-repayments-${new Date().toISOString().split('T')[0]}.json`;
      a2.click();
      URL.revokeObjectURL(url2);

      log("\n✅ DONE! 2 files downloaded:");
      log("1. backup-*.json - full current state");
      log("2. reconstructed-repayments-*.json - with repayments restored");
      log("\nNext: I'll update the database to store repayments properly.");

    } catch (error: any) {
      log(`\n❌ Error: ${error.message}`);
      console.error(error);
    } finally {
      setWorking(false);
    }
  };

  return (
    <div style={{ padding: '20px', maxWidth: '900px', margin: '0 auto', fontFamily: 'monospace' }}>
      <h1>Backup & Fix Reconciliation</h1>
      <p>This will:</p>
      <ol>
        <li>Backup all your current data</li>
        <li>Check if old repayments data exists in preferences</li>
        <li>Reconstruct repayments from settlement allocations</li>
        <li>Download 2 JSON files with the results</li>
      </ol>

      <button
        onClick={runBackupAndFix}
        disabled={working}
        style={{
          padding: '12px 24px',
          fontSize: '16px',
          background: working ? '#ccc' : '#10b981',
          color: 'white',
          border: 'none',
          borderRadius: '6px',
          cursor: working ? 'not-allowed' : 'pointer',
          marginBottom: '20px'
        }}
      >
        {working ? 'Working...' : 'Backup & Reconstruct'}
      </button>

      <pre style={{
        background: '#f5f5f5',
        padding: '15px',
        borderRadius: '6px',
        overflow: 'auto',
        maxHeight: '500px',
        whiteSpace: 'pre-wrap'
      }}>
        {status.join('\n')}
      </pre>
    </div>
  );
}
