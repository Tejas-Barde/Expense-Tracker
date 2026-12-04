import { useQuery } from "@tanstack/react-query";
import { useAuth } from "./auth";
import { listCategories } from "./services/categories";
import { listExpenses } from "./services/expenses";
import { getBudget, listBudgets } from "./services/budgets";
import { getSavingsSettings } from "./services/savings";
import { getFinance } from "./services/finance";
import { listTrips } from "./services/trips";
import { listEmis } from "./services/emis";
import { monthKey } from "./utils";
import { periodKey } from "./period";
export function useData(month?: Date) {
  const uid = useAuth().user!.$id;
  const f = useQuery({ queryKey: ["finance", uid], queryFn: getFinance });
  // "This month" moves on early once next month's salary has arrived.
  const mk = month ? monthKey(month) : periodKey(new Date(), f.data?.salaryCredits);
  const c = useQuery({ queryKey: ["categories"], queryFn: () => listCategories(uid) });
  const e = useQuery({ queryKey: ["expenses"], queryFn: () => listExpenses(uid) });
  const b = useQuery({ queryKey: ["budget", mk], queryFn: () => getBudget(uid, mk) });
  const t = useQuery({ queryKey: ["trips", uid], queryFn: () => listTrips(uid) });
  const ba = useQuery({ queryKey: ["budget", "all"], queryFn: listBudgets });
  const sv = useQuery({ queryKey: ["savings", uid], queryFn: () => getSavingsSettings(monthKey()) });
  const em = useQuery({ queryKey: ["emis", uid], queryFn: listEmis });
  return { uid, mk, categories: c.data ?? [], expenses: e.data ?? [], budget: b.data ?? null,
    finance: f.data ?? { salary: 0, loans: [], friendPaidExpenses: [], borrowings: [], settlements: [] },
    trips: t.data ?? [], emis: em.data ?? [], budgets: ba.data ?? {}, savingsSettings: sv.data ?? { opening: 0, startMonth: monthKey() }, loading: c.isLoading || e.isLoading || b.isLoading || f.isLoading || t.isLoading || em.isLoading || ba.isLoading || sv.isLoading };
}
