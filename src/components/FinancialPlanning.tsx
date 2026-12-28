import { useEffect, useMemo, useState } from "react";
import { Bell, ChevronRight, HandCoins, Plus, SlidersHorizontal, X } from "lucide-react";
import type { Transaction } from "../models.ts";
import { formatBirr, getTodayAddis } from "../data/finance.ts";
import { emptyPlanning, planningAlerts, remainingDebt, spendingProgress, type Debt, type PlanningData } from "../data/planning.ts";
import { deliverPlanningAlert, enablePlanningNotifications, syncDebtReminders } from "../lib/planning-notifications.ts";
import { useTranslate } from "../i18n.ts";

function readPlanning(key: string): PlanningData {
  try {
    const saved = JSON.parse(localStorage.getItem(key) || "null") as PlanningData | null;
    if (!saved || !Array.isArray(saved.debts)) return emptyPlanning();
    return { ...emptyPlanning(), ...saved, limits: { daily: saved.limits?.daily ?? null, monthly: null } };
  } catch { return emptyPlanning(); }
}

export default function FinancialPlanning({ active, transactions, scope, onOpenLimits }: {
  active: boolean; transactions: Transaction[]; scope: string; onOpenLimits: () => void;
}) {
  const storageKey = scope === "guest" ? "mine.planning" : `mine:user:${scope}:planning`;
  const [data, setData] = useState(() => readPlanning(storageKey));
  const [today, setToday] = useState(getTodayAddis);
  const [editing, setEditing] = useState<Debt | "lent" | "borrowed" | null>(null);
  const [person, setPerson] = useState("");
  const [amount, setAmount] = useState("");
  const [repaid, setRepaid] = useState("");
  const [due, setDue] = useState("");
  const [daily, setDaily] = useState(String(data.limits.daily ?? ""));
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [dismissedReminder, setDismissedReminder] = useState("");
  const alerts = useMemo(() => planningAlerts(data, transactions, today), [data, transactions, today]);
  const withdrawals = spendingProgress(transactions, data.limits, today).find(row => row.period === "daily");
  const spentToday = withdrawals?.spent || 0;
  const dailyLimit = withdrawals?.limit || null;
  const limitExceeded = dailyLimit !== null && spentToday > dailyLimit;
  const limitPercent = dailyLimit ? Math.min(100, (spentToday / dailyLimit) * 100) : 0;
  const reminderStatus = dailyLimit && spentToday >= dailyLimit
    ? spentToday > dailyLimit ? "passed" : "reached"
    : dailyLimit && spentToday >= dailyLimit * 0.8 ? "near" : "";
  const reminderKey = reminderStatus ? `${today}:${dailyLimit}:${reminderStatus}` : "";

  useEffect(() => {
    try { localStorage.setItem(storageKey, JSON.stringify(data)); } catch { /* Storage may be unavailable. */ }
  }, [data, storageKey]);
  useEffect(() => {
    const timer = window.setInterval(() => setToday(getTodayAddis()), 60000);
    return () => window.clearInterval(timer);
  }, []);
  useEffect(() => {
    // Keep alarms alive when the user leaves this screen. syncDebtReminders
    // replaces old alarms when the debt list or notification setting changes.
    void syncDebtReminders(data.debts, data.notifications, today, scope).catch(() => {});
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

  const openDebt = (debt: Debt | "lent" | "borrowed") => {
    setEditing(debt); setError("");
    setPerson(debt === "lent" || debt === "borrowed" ? "" : debt.person);
    setAmount(debt === "lent" || debt === "borrowed" ? "" : String(debt.amount));
    setRepaid(debt === "lent" || debt === "borrowed" ? "0" : String(debt.repaid));
    setDue(debt === "lent" || debt === "borrowed" ? "" : debt.dueDate || "");
  };
  const saveDebt = (event: React.FormEvent) => {
    event.preventDefault();
    const total = Number(amount), paid = Number(repaid || 0);
    if (!person.trim() || !Number.isFinite(total) || total <= 0 || !Number.isFinite(paid) || paid < 0 || paid > total) {
      setError("Enter a person and a valid amount."); return;
    }
    const direction = editing === "lent" || editing === "borrowed" ? editing : editing?.direction || "lent";
    const debt: Debt = {
      id: editing && editing !== "lent" && editing !== "borrowed" ? editing.id : globalThis.crypto?.randomUUID?.() || `debt-${Date.now()}-${Math.random().toString(36).slice(2)}`,
      person: person.trim(), direction, amount: Math.round(total * 100) / 100,
      repaid: Math.round(paid * 100) / 100, dueDate: due,
    };
    setData(current => ({ ...current, debts: [...current.debts.filter(item => item.id !== debt.id), debt] }));
    setEditing(null); setError(""); setNotice("Saved.");
  };
  const saveDailyLimit = (event: React.FormEvent) => {
    event.preventDefault();
    const limit = daily.trim() ? Number(daily) : null;
    if (limit !== null && (!Number.isFinite(limit) || limit <= 0)) {
      setError("Enter a positive daily limit or leave it blank."); return;
    }
    setData(current => ({ ...current, limits: { daily: limit, monthly: null } }));
    setError(""); setNotice("Daily limit saved.");
  };
  const toggleNotifications = async () => {
    if (data.notifications) { setData(current => ({ ...current, notifications: false })); return; }
    try {
      const granted = await enablePlanningNotifications();
      if (!granted) { setNotice("Notification permission was not granted. Reminders remain visible here."); return; }
      setData(current => ({ ...current, notifications: true })); setNotice("Repayment reminders enabled.");
    } catch { setNotice("Notifications are unavailable on this device."); }
  };
  if (!active) return reminderStatus && dismissedReminder !== reminderKey
    ? <DailyLimitReminder status={reminderStatus} spent={spentToday} limit={dailyLimit!}
      onOpen={() => { setDismissedReminder(reminderKey); onOpenLimits(); }}
      onDismiss={() => setDismissedReminder(reminderKey)} />
    : null;
  return <div className="planning-page">
    {notice && <p className="planning-notice" role="status">{notice}</p>}
    <section className="planning-section">
      <div className="planning-heading"><div><span className="planning-icon"><HandCoins size={20}/></span><h2>Money between people</h2></div>
        <button className="button button-secondary" onClick={() => void toggleNotifications()}><Bell size={16}/>{data.notifications ? "Alerts on" : "Turn on alerts"}</button></div>
      <p>Keep a simple record of money you lent or borrowed. Alerts cover repayment reminders and daily limit warnings.</p>
      <div className="planning-actions planning-choice-row">
        <button className="button button-primary" onClick={() => openDebt("lent")}><Plus size={16}/>Someone owes me</button>
        <button className="button button-secondary" onClick={() => openDebt("borrowed")}><Plus size={16}/>I owe someone</button>
      </div>
      {editing && <form className="planning-form" onSubmit={saveDebt}>
        <label>Person<input required value={person} onChange={event => setPerson(event.target.value)} maxLength={80}/></label>
        <label>Amount (ETB)<input required type="number" min="0.01" step="0.01" value={amount} onChange={event => setAmount(event.target.value)}/></label>
        {editing !== "lent" && editing !== "borrowed" && <label>Amount repaid (ETB)<input type="number" min="0" step="0.01" value={repaid} onChange={event => setRepaid(event.target.value)}/></label>}
        <label>Repayment date (optional)<input type="date" value={due} onChange={event => setDue(event.target.value)}/></label>
        {error && <p role="alert" className="form-error">{error}</p>}
        <div className="planning-actions"><button className="button button-primary">Save</button><button type="button" className="button button-secondary" onClick={() => { setEditing(null); setError(""); }}>Cancel</button></div>
      </form>}
      {!data.debts.length && !editing && <p className="planning-muted">No money records yet.</p>}
      {data.debts.map(debt => <article className="planning-debt" key={debt.id}>
        <div><strong>{debt.person}</strong><span>{debt.direction === "lent" ? "Owes you" : "You owe"}{debt.dueDate ? ` · Due ${debt.dueDate}` : ""}</span></div>
        <div><strong>{formatBirr(remainingDebt(debt))}</strong><span>{remainingDebt(debt) ? "Remaining" : "Paid"}</span></div>
        <div className="planning-actions"><button onClick={() => openDebt(debt)}>Edit / record repayment</button>
          <button onClick={() => { if (window.confirm("Delete this record?")) setData(current => ({ ...current, debts: current.debts.filter(item => item.id !== debt.id) })); }}>Delete</button></div>
      </article>)}
      {alerts.filter(alert => alert.kind === "debt").length > 0 && <ul className="planning-alerts">{alerts.filter(alert => alert.kind === "debt").map(alert => <li key={alert.key} className={alert.severity}>{alert.message}</li>)}</ul>}
    </section>
    <section className={`planning-section planning-limit-section${limitExceeded ? " is-over-limit" : ""}`}>
      <div className="planning-heading planning-limit-heading"><div><span className="planning-icon"><SlidersHorizontal size={19}/></span><h2>Daily outgoing limit</h2></div></div>
      <p className="planning-limit-intro">Set the most you want to send or withdraw in one day. Transfers and cash withdrawals count.</p>
      <div className={`planning-progress${limitExceeded ? " is-over-limit" : ""}`}>
        <div className="planning-progress-summary"><strong>Sent or withdrawn today</strong><span>{formatBirr(spentToday)}{dailyLimit ? ` / ${formatBirr(dailyLimit)}` : ""}</span></div>
        {dailyLimit && <div className="planning-progress-track" role="progressbar" aria-label="Daily amount sent or withdrawn"
          aria-valuemin={0} aria-valuemax={dailyLimit} aria-valuenow={Math.min(spentToday, dailyLimit)}
          aria-valuetext={`${formatBirr(spentToday)} of ${formatBirr(dailyLimit)}`}>
          <span style={{ width: `${limitPercent}%` }}/>
        </div>}
        {limitExceeded && <span className="planning-overage">Over today’s limit by {formatBirr(spentToday - dailyLimit)}</span>}
      </div>
      {alerts.filter(alert => alert.kind === "budget").map(alert => <p className={`planning-notice planning-limit-alert ${alert.severity}`} role="status" key={alert.key}>{alert.message}</p>)}
      <form className="planning-form planning-limit-form" onSubmit={saveDailyLimit}>
        <label>Maximum to send or withdraw per day (ETB)<input type="number" min="0.01" step="0.01" placeholder="No daily limit" value={daily} onChange={event => setDaily(event.target.value)}/></label>
        {error && !editing && <p role="alert" className="form-error">{error}</p>}
        <button className="button button-primary">Save daily limit</button>
      </form>
      <p className="planning-muted">Recorded outgoing transfers and withdrawals count. Transfers between your own wallets and demo items do not.</p>
    </section>
  </div>;
}

function DailyLimitReminder({ status, spent, limit, onOpen, onDismiss }: {
  status: string; spent: number; limit: number; onOpen: () => void; onDismiss: () => void;
}) {
  const t = useTranslate();
  const title = status === "near" ? t("Approaching your daily limit")
    : status === "reached" ? t("Daily limit reached") : t("Daily limit passed");
  const detail = status === "near"
    ? `${formatBirr(limit - spent)} ${t("left today")}`
    : status === "reached" ? `${formatBirr(spent)} ${t("used today")}`
      : `${formatBirr(spent - limit)} ${t("over today’s limit")}`;
  return <aside className={`daily-limit-reminder ${status}`} role="status" aria-live="polite">
    <span className="daily-limit-reminder-icon"><Bell size={17}/></span>
    <span className="daily-limit-reminder-copy"><strong>{title}</strong><small>{detail}</small></span>
    <button type="button" className="daily-limit-reminder-open" onClick={onOpen}>{t("View limit")} <ChevronRight size={15}/></button>
    <button type="button" className="daily-limit-reminder-dismiss" aria-label={t("Dismiss reminder")} onClick={onDismiss}><X size={16}/></button>
  </aside>;
}
