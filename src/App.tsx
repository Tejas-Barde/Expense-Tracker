import { useEffect, useState, type ReactNode } from "react";
import { BrowserRouter, Routes, Route, NavLink, Navigate, Outlet, useLocation, useNavigate } from "react-router-dom";
import { QueryClient, QueryClientProvider, useQueryClient } from "@tanstack/react-query";
import { Toaster, toast } from "sonner";
import EmiForm from "./components/forms/EmiForm";
import SavingsModal from "./components/SavingsModal";
import Emis from "./pages/Emis";
import { BackupAndFix } from "./pages/BackupAndFix";
import { materializeDueEmis } from "./lib/services/emis";
import { money } from "./lib/utils";
import { AuthProvider, useAuth } from "./lib/auth";
import { ConfirmProvider, useConfirm } from "./components/Confirm";
import Modal from "./components/Modal";
import Auth from "./pages/Auth";
import Expenses from "./pages/Expenses";
import Dashboard from "./components/dashboard/Dashboard";
import ExpenseForm, { type ExpenseDraft } from "./components/forms/ExpenseForm";
import BudgetForm from "./components/forms/BudgetForm";
import CategoriesManager from "./components/forms/CategoriesManager";
import Owing from "./pages/Owing";
import Trips from "./pages/Trips";

const Icon = ({ d, extra }: { d: string; extra?: string }) => (
  <svg viewBox="0 0 24 24" className="size-[22px]" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d={d} />{extra && <path d={extra} />}
  </svg>
);
const ICONS = {
  overview: <Icon d="M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z" />,
  activity: <Icon d="M8 6h13M8 12h13M8 18h13" extra="M3.5 6h.01M3.5 12h.01M3.5 18h.01" />,
  balances: <Icon d="M7 7h13l-3.5-3.5M17 17H4l3.5 3.5" />,
  trips: <Icon d="M12 21s7-6.2 7-11a7 7 0 10-14 0c0 4.8 7 11 7 11z" extra="M12 12.5a2.5 2.5 0 100-5 2.5 2.5 0 000 5z" />,
  emi: <Icon d="M3 7h18v12H3zM3 11h18" extra="M7 15h3" />,
  savings: <Icon d="M4 10a8 6 0 0116 0c0 3-1.6 4.6-3 5.4V19h-3v-1.5h-4V19H7v-3.6C5.6 14.6 4 13 4 10z" extra="M15 9.5h.01" />,
  budget: <Icon d="M12 3v18M16.5 7.5c0-1.7-2-3-4.5-3S7.5 5.8 7.5 7.5s2 2.8 4.5 3.5 4.5 1.8 4.5 3.5-2 3-4.5 3-4.5-1.3-4.5-3" />,
  categories: <Icon d="M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4z" extra="M16.5 13v7M13 16.5h7" />,
  more: <Icon d="M5 12h.01M12 12h.01M19 12h.01" />,
};
const NAV = [
  { to: "/", label: "Overview", short: "Overview", end: true, icon: ICONS.overview },
  { to: "/history", label: "Transactions", short: "Activity", icon: ICONS.activity },
  { to: "/owing", label: "Balances", short: "Balances", icon: ICONS.balances },
  { to: "/trips", label: "Trips", short: "Trips", icon: ICONS.trips },
];

type ModalName = "expense" | "budget" | "category" | "more" | "emi" | "savings" | null;

function MenuRow({ icon, title, sub, onClick, danger }: { icon: ReactNode; title: string; sub?: string; onClick: () => void; danger?: boolean }) {
  return (
    <button type="button" onClick={onClick} className={`lift flex min-h-14 w-full items-center gap-3 rounded-2xl border border-line bg-white/[0.04] px-3.5 text-left ${danger ? "text-red-300" : ""}`}>
      <span className={`grid size-9 shrink-0 place-items-center rounded-xl ${danger ? "bg-red-400/10" : "bg-accent/10 text-accent"}`}>{icon}</span>
      <span className="min-w-0"><span className="block text-sm font-semibold">{title}</span>{sub && <span className="block truncate text-xs text-mute">{sub}</span>}</span>
    </button>
  );
}

function Layout() {
  const { user, loading, logout } = useAuth();
  const confirm = useConfirm();
  const location = useLocation();
  const [modal, setModal] = useState<ModalName>(null);
  const [draft, setDraft] = useState<ExpenseDraft | undefined>(undefined);
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const dayKey = new Date().toDateString();
  // EMI payments that have come due since the app was last opened are added as transactions, once each.
  useEffect(() => {
    if (!user) return;
    materializeDueEmis(user.$id).then(({ created }) => {
      if (!created.length) return;
      queryClient.invalidateQueries({ queryKey: ["expenses"] });
      queryClient.invalidateQueries({ queryKey: ["emis"] });
      const total = created.reduce((sum, item) => sum + item.amount, 0);
      toast.info(created.length === 1 ? `EMI payment posted: ${created[0].planName}, ${money(created[0].amount)}` : `${created.length} EMI payments posted, ${money(total)} in total`);
    }).catch(() => { /* retried the next time the app opens */ });
  }, [user?.$id, dayKey, queryClient]);
  if (loading) return <div className="grid min-h-dvh place-items-center" role="status" aria-label="Loading"><div className="flex items-center gap-3 text-sm text-mute"><span className="size-5 animate-spin rounded-full border-2 border-white/15 border-t-accent" />Loading Ledgerly</div></div>;
  if (!user) return <Navigate to="/login" replace />; // auth guard
  const link = ({ isActive }: { isActive: boolean }) => `lift min-h-11 px-3.5 py-2 rounded-xl flex items-center gap-3 text-sm ${isActive ? "bg-accent/12 text-accent font-semibold shadow-[inset_0_0_0_1px_rgba(62,230,161,.25)]" : "text-mute hover:bg-white/5 hover:text-text"}`;
  const mobileLink = ({ isActive }: { isActive: boolean }) => `min-w-0 min-h-14 flex flex-col items-center justify-center gap-0.5 rounded-xl px-0.5 text-[10px] font-medium transition-colors ${isActive ? "text-accent" : "text-mute"}`;
  const displayName = user.name?.trim() || "Your account";
  const initials = displayName.split(/\s+/).map((part) => part[0]).join("").slice(0, 2).toUpperCase();
  const signOut = async () => {
    const ok = await confirm({ title: "Sign out of Ledgerly?", message: "You'll need to sign in again to see your finances.", confirmLabel: "Sign out" });
    if (ok) void logout();
  };
  const open = (next: Exclude<ModalName, null>) => { if (next === "expense") setDraft(undefined); setModal(next); };
  /** Opens the new-transaction form, optionally pre-filled (a category tile, "Add again"). */
  const openExpense = (initial?: ExpenseDraft) => { setDraft(initial); setModal("expense"); };
  const go = (path: string) => { setModal(null); navigate(path); };
  return (
    <div className="min-h-dvh md:flex">
      <aside className="sticky top-0 hidden h-screen w-64 shrink-0 flex-col border-r border-white/[0.07] bg-black/30 p-4 backdrop-blur-xl md:flex">
        <div className="mb-7 flex items-center gap-3 px-2">
          <div className="grid size-10 place-items-center rounded-2xl bg-gradient-to-br from-[#5cf0b4] to-[#1fc983] text-base font-extrabold text-[#03110a] shadow-[0_6px_22px_rgba(62,230,161,.35)]">L</div>
          <div><h1 className="font-bold tracking-tight">Ledgerly</h1><p className="text-xs text-mute">Personal finance</p></div>
        </div>
        <nav className="flex flex-col gap-1" aria-label="Main navigation">
          {NAV.map((item) => <NavLink key={item.to} to={item.to} end={item.end} className={link}>{item.icon}{item.label}</NavLink>)}
          <NavLink to="/emis" className={link}>{ICONS.emi}EMIs</NavLink>
        </nav>
        <div className="mt-5 space-y-1 border-t border-white/[0.07] pt-4">
          <button className={`${link({ isActive: false })} w-full`} onClick={() => open("savings")}>{ICONS.savings}Savings</button>
          <button className={`${link({ isActive: false })} w-full`} onClick={() => open("budget")}>{ICONS.budget}Budget & salary</button>
          <button className={`${link({ isActive: false })} w-full`} onClick={() => open("category")}>{ICONS.categories}Categories</button>
        </div>
        <button className="lift mt-auto flex min-h-14 items-center gap-3 rounded-2xl px-2 text-left hover:bg-white/5" onClick={signOut}>
          <span className="grid size-9 place-items-center rounded-full bg-white/10 text-xs font-bold text-text">{initials}</span>
          <span className="min-w-0"><span className="block truncate text-sm font-medium">{displayName}</span><span className="block text-xs text-mute">Sign out</span></span>
        </button>
      </aside>
      <main className="mx-auto w-full min-w-0 max-w-5xl flex-1 px-4 pt-5 pb-[calc(10rem+env(safe-area-inset-bottom))] md:p-8 md:pb-10">
        <div className="mb-5 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-xs font-medium uppercase tracking-[0.14em] text-mute">This month</p>
            <h2 className="truncate text-2xl font-bold tracking-tight">{new Date().toLocaleDateString("en-US", { month: "long", year: "numeric" })}</h2>
          </div>
          <button className="btn hidden shrink-0 md:block" onClick={() => open("expense")}>New transaction</button>
        </div>
        <div key={location.pathname} className="page-enter"><Outlet context={{ openSavings: () => open("savings"), openExpense }} /></div>
      </main>

      {/* Add button: always in the bottom-right corner, above the tab bar on phones */}
      <button type="button" aria-label="New transaction" onClick={() => open("expense")}
        className="fab fab-pulse fixed right-4 bottom-[calc(5.75rem+env(safe-area-inset-bottom))] z-40 grid size-14 place-items-center rounded-full bg-gradient-to-br from-[#5cf0b4] to-[#1fc983] text-[#03110a] shadow-[0_10px_32px_rgba(62,230,161,.45),inset_0_1px_0_rgba(255,255,255,.4)] transition-transform duration-200 hover:scale-105 active:scale-90 md:bottom-8 md:right-8 md:size-16">
        <svg viewBox="0 0 24 24" className="size-7" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>
      </button>

      <nav aria-label="Main navigation" className="fixed inset-x-3 bottom-[calc(.6rem+env(safe-area-inset-bottom))] z-30 grid grid-cols-5 items-center rounded-3xl border border-white/10 bg-black/55 px-1.5 py-1 shadow-[0_12px_40px_rgba(0,0,0,.55),inset_0_1px_0_rgba(255,255,255,.07)] backdrop-blur-2xl md:hidden">
        {NAV.map((item) => <NavLink key={item.to} to={item.to} end={item.end} className={mobileLink}>{item.icon}{item.short}</NavLink>)}
        <button type="button" className="flex min-h-14 min-w-0 flex-col items-center justify-center gap-0.5 rounded-xl px-0.5 text-[10px] font-medium text-mute" onClick={() => setModal("more")}>
          {ICONS.more}More
        </button>
      </nav>

      {modal === "expense" && <ExpenseForm draft={draft} onClose={() => setModal(null)} onEmi={() => setModal("emi")} />}
      {modal === "emi" && <EmiForm onClose={() => setModal(null)} />}
      {modal === "savings" && <SavingsModal onClose={() => setModal(null)} />}
      {modal === "budget" && <BudgetForm onClose={() => setModal(null)} />}
      {modal === "category" && <CategoriesManager onClose={() => setModal(null)} />}
      {modal === "more" && (
        <Modal title="More" onClose={() => setModal(null)}>
          <div className="stagger space-y-2.5">
            <MenuRow icon={ICONS.emi} title="EMIs" sub="Installment plans and what's due" onClick={() => go("/emis")} />
            <MenuRow icon={ICONS.savings} title="Savings" sub="Total, this month and history" onClick={() => open("savings")} />
            <MenuRow icon={ICONS.budget} title="Budget & salary" sub="Monthly limits and category budgets" onClick={() => open("budget")} />
            <MenuRow icon={ICONS.categories} title="Categories" sub="Rename, merge and add" onClick={() => open("category")} />
            <MenuRow icon={<Icon d="M15 4h4a1 1 0 011 1v14a1 1 0 01-1 1h-4M10 8l-4 4 4 4M6 12h10" />} title="Sign out" sub={displayName} danger onClick={() => { setModal(null); void signOut(); }} />
          </div>
        </Modal>
      )}
    </div>
  );
}
const qc = new QueryClient({ defaultOptions: { queries: { retry: 1 } } });
export default function App() {
  return (
    <QueryClientProvider client={qc}><AuthProvider><ConfirmProvider><BrowserRouter>
      <Routes><Route path="/login" element={<Auth />} />
        <Route element={<Layout />}><Route index element={<Dashboard />} /><Route path="history" element={<Expenses />} /><Route path="expenses" element={<Expenses />} /><Route path="owing" element={<Owing />} /><Route path="trips" element={<Trips />} /><Route path="emis" element={<Emis />} /><Route path="backup-fix" element={<BackupAndFix />} /></Route></Routes>
      <Toaster theme="dark" position="top-center" closeButton duration={4500} gap={10} offset="calc(env(safe-area-inset-top) + 12px)" />
    </BrowserRouter></ConfirmProvider></AuthProvider></QueryClientProvider>
  );
}
