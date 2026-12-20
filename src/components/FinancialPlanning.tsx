import { useEffect, useMemo, useState } from "react";
import { Bell, HandCoins, Plus, SlidersHorizontal } from "lucide-react";
import type { Transaction } from "../models.ts";
import { formatBirr, getTodayAddis } from "../data/finance.ts";
import { emptyPlanning, planningAlerts, remainingDebt, spendingProgress, type Debt, type PlanningData } from "../data/planning.ts";
import { deliverPlanningAlert, enablePlanningNotifications, syncDebtReminders } from "../lib/planning-notifications.ts";

function readPlanning(key: string): PlanningData {
  try {
    const saved = JSON.parse(localStorage.getItem(key) || "null") as PlanningData | null;
    if (!saved || !Array.isArray(saved.debts)) return emptyPlanning();
    return { ...emptyPlanning(), ...saved, limits: { ...emptyPlanning().limits, ...saved.limits } };
  } catch { return emptyPlanning(); }
}

export default function FinancialPlanning({ active, transactions, scope }: {
  active: boolean; transactions: Transaction[]; scope: string;
}) {
  const storageKey = scope === "guest" ? "mine.planning" : `mine:user:${scope}:planning`;
  const [data, setData] = useState(() => readPlanning(storageKey));
  const [today, setToday] = useState(getTodayAddis);
  const [editing, setEditing] = useState<Debt | "new" | null>(null);
  const [person, setPerson] = useState("");
  const [direction, setDirection] = useState<Debt["direction"]>("lent");
  const [amount, setAmount] = useState("");
  const [repaid, setRepaid] = useState("");
  const [due, setDue] = useState("");
  const [daily, setDaily] = useState(String(data.limits.daily ?? ""));
  const [monthly, setMonthly] = useState(String(data.limits.monthly ?? ""));
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const alerts = useMemo(() => planningAlerts(data, transactions, today), [data, transactions, today]);
  const progress = spendingProgress(transactions, data.limits, today);

  useEffect(() => {
    try { localStorage.setItem(storageKey, JSON.stringify(data)); } catch { /* Storage may be unavailable. */ }
  }, [data, storageKey]);
  useEffect(() => {
    const timer = window.setInterval(() => setToday(getTodayAddis()), 60000);
    return () => window.clearInterval(timer);
  }, []);
  useEffect(() => {
    void syncDebtReminders(data.debts, data.notifications, today, scope).catch(() => {});
    return () => { void syncDebtReminders([], false, today, scope).catch(() => {}); };
  }, [data.debts, data.notifications, today, scope]);
  useEffect(() => {
    if (!data.notifications) return;
    const pending = alerts.filter(alert => !data.notified.includes(alert.key));
    if (!pending.length) return;
    let cancelled = false;
    void (async () => {
      const delivered: string[] = [];
      for (const alert of pending) {
        if (cancelled) break;
        try { await deliverPlanningAlert(alert.kind, alert.severity, scope + ":" + alert.key); delivered.push(alert.key); }
        catch { break; }
      }
      if (delivered.length && !cancelled) setData(current => ({ ...current, notified: [...new Set([...current.notified, ...delivered])] }));
    })();
    return () => { cancelled = true; };
  }, [alerts, data.notifications, data.notified, scope]);

  const openDebt = (debt: Debt | "new") => {
    setEditing(debt); setError("");
    setPerson(debt === "new" ? "" : debt.person);
    setDirection(debt === "new" ? "lent" : debt.direction);
    setAmount(debt === "new" ? "" : String(debt.amount));
    setRepaid(debt === "new" ? "" : String(debt.repaid));
    setDue(debt === "new" ? "" : debt.dueDate);
  };
  const saveDebt = (event: React.FormEvent) => {
    event.preventDefault();
    const total = Number(amount), paid = Number(repaid || 0);
    if (!person.trim() || !due || !Number.isFinite(total) || total <= 0 || !Number.isFinite(paid) || paid < 0 || paid > total) {
      setError("Enter a name, amount, repayment date and valid repaid amount."); return;
    }
    const debt: Debt = { id: editing && editing !== "new" ? editing.id : globalThis.crypto?.randomUUID?.() || `debt-${Date.now()}-${Math.random().toString(36).slice(2)}`,
      person: person.trim(), direction, amount: Math.round(total * 100) / 100, repaid: Math.round(paid * 100) / 100, dueDate: due };
    setData(current => ({ ...current, debts: [...current.debts.filter(item => item.id !== debt.id), debt] }));
    setEditing(null); setError(""); setNotice("Repayment saved.");
  };
  const saveLimits = (event: React.FormEvent) => {
    event.preventDefault();
    const parse = (value: string) => value.trim() ? Number(value) : null;
    const limits = { daily: parse(daily), monthly: parse(monthly) };
    if (Object.values(limits).some(value => value !== null && (!Number.isFinite(value) || value <= 0))) {
      setError("Enter positive limits or leave them blank."); return;
    }
    setData(current => ({ ...current, limits })); setError(""); setNotice("Spending limits saved.");
  };
  const toggleNotifications = async () => {
    if (data.notifications) { setData(current => ({ ...current, notifications: false })); return; }
    try {
      const granted = await enablePlanningNotifications();
      if (!granted) { setNotice("Notification permission was not granted. Alerts remain visible here."); return; }
      setData(current => ({ ...current, notifications: true })); setNotice("Notifications enabled.");
    } catch { setNotice("Notifications are unavailable on this device. Alerts remain visible here."); }
  };
  if (!active) return null;
  return <div className="planning-page">
    {notice && <p className="planning-notice" role="status">{notice}</p>}
    <section className="planning-section">
      <div className="planning-heading"><div><span className="planning-icon"><Bell size={19}/></span><h2>Reminders</h2></div>
        <button className="button button-secondary" onClick={() => void toggleNotifications()}>{data.notifications ? "Turn off notifications" : "Enable notifications"}</button></div>
      <p>Repayment reminders arrive three days before the due date and again when overdue. Spending alerts update when expenses are imported or changed.</p>
      {alerts.length ? <ul className="planning-alerts">{alerts.map(alert => <li key={alert.key} className={alert.severity}>{alert.message}</li>)}</ul>
        : <p className="planning-muted">No upcoming or overdue alerts.</p>}
    </section>
    <section className="planning-section">
      <div className="planning-heading"><div><span className="planning-icon"><HandCoins size={20}/></span><h2>Personal debts</h2></div>
        <button className="button button-primary" onClick={() => openDebt("new")}><Plus size={17}/> Add debt</button></div>
      {editing && <form className="planning-form" onSubmit={saveDebt}>
        <label>Type<select value={direction} onChange={e => setDirection(e.target.value as Debt["direction"])}><option value="lent">I lent money</option><option value="borrowed">I borrowed money</option></select></label>
        <label>Person<input required value={person} onChange={e => setPerson(e.target.value)} maxLength={80}/></label>
        <label>Amount (ETB)<input required type="number" min="0.01" step="0.01" value={amount} onChange={e => setAmount(e.target.value)}/></label>
        <label>Already repaid (ETB)<input type="number" min="0" step="0.01" value={repaid} onChange={e => setRepaid(e.target.value)}/></label>
        <label>Expected repayment date<input required type="date" value={due} onChange={e => setDue(e.target.value)}/></label>
        {error && <p role="alert" className="form-error">{error}</p>}
        <div className="planning-actions"><button className="button button-primary">Save debt</button><button type="button" className="button button-secondary" onClick={() => { setEditing(null); setError(""); }}>Cancel</button></div>
      </form>}
      {!data.debts.length && !editing && <p className="planning-muted">Record money you lend or borrow to track repayments.</p>}
      {data.debts.map(debt => <article className="planning-debt" key={debt.id}>
        <div><strong>{debt.person}</strong><span>{debt.direction === "lent" ? "You lent" : "You borrowed"} · Due {debt.dueDate}</span></div>
        <div><strong>{formatBirr(remainingDebt(debt))}</strong><span>{remainingDebt(debt) ? "Remaining" : "Paid in full"}</span></div>
        <div className="planning-actions"><button onClick={() => openDebt(debt)}>Edit / record repayment</button>
          <button onClick={() => { if (window.confirm("Delete this debt record?")) setData(current => ({ ...current, debts: current.debts.filter(item => item.id !== debt.id) })); }}>Delete</button></div>
      </article>)}
    </section>
    <section className="planning-section">
      <div className="planning-heading"><div><span className="planning-icon"><SlidersHorizontal size={19}/></span><h2>Spending limits</h2></div></div>
      {progress.map(row => <div className="planning-progress" key={row.period}>
        <div><strong>{row.period === "daily" ? "Today" : "This month"}</strong><span>{formatBirr(row.spent)}{row.limit ? " / " + formatBirr(row.limit) : ""}</span></div>
        {row.limit && <progress max={row.limit} value={Math.min(row.spent, row.limit)} aria-label={row.period + " spending"}/>}
      </div>)}
      <form className="planning-form" onSubmit={saveLimits}>
        <label>Daily limit (ETB)<input type="number" min="0.01" step="0.01" placeholder="No limit" value={daily} onChange={e => setDaily(e.target.value)}/></label>
        <label>Monthly limit (ETB)<input type="number" min="0.01" step="0.01" placeholder="No limit" value={monthly} onChange={e => setMonthly(e.target.value)}/></label>
        {error && !editing && <p role="alert" className="form-error">{error}</p>}
        <button className="button button-primary">Save limits</button>
      </form>
      <p className="planning-muted">Alerts appear at 80% and 100% of each limit. Transfers between your own accounts and demo transactions are excluded.</p>
    </section>
  </div>;
}
