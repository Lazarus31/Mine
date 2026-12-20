import { errorMessage } from "../lib/errors.ts";
import { useCallback, useContext, useEffect, useState } from "react";
import { AlertTriangle, Check, RefreshCw, Shield, Trash2, Users, Wallet } from "lucide-react";
import { financeApi } from "../lib/api.ts";
import { formatBirr, formatDate } from "../data/finance.ts";
import { LanguageContext, useTranslate } from "../i18n.ts";

interface OwnerOverview {
  users: number; activeUsers: number; totalImports: number; totalPageViews: number;
  usageSharingUsers: number; accountSummarySharingUsers: number; openReports: number;
  recentUsers: OwnerUser[]; reports: OwnerReport[]; errors: { id: string; method: string; path: string; time: string }[];
}
interface OwnerUser {
  id: string; email: string; createdAt: string; active: boolean; shareUsage: boolean;
  shareAccountSummaries: boolean; lastActiveAt?: string;
  usage: { imports: number; pageViews: Record<string, number> };
  accountSummaries: { provider: string; label: string; lastFour: string; balance: number | null; balanceDate?: string }[];
}
interface OwnerReport { id: string; provider: string; email: string; createdAt: string; description: string; status: "open" | "resolved" }
export default function OwnerConsole() {
  const { language } = useContext(LanguageContext);
  const t = useTranslate();
  const dateLocale = language === "am" ? "am-ET-u-ca-gregory" : "en-ET";
  const [overview, setOverview] = useState<OwnerOverview | null>(null);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");

  const refresh = useCallback(async () => {
    setBusy(true);
    setError("");
    try {
      setOverview(await financeApi("/api/admin/overview"));
    } catch (requestError) {
      setError(t(errorMessage(requestError)));
    } finally {
      setBusy(false);
    }
  }, [t]);

  useEffect(() => {
    let active = true;
    financeApi("/api/admin/overview")
      .then((data) => { if (active) setOverview(data); })
      .catch((requestError) => { if (active) setError(t(errorMessage(requestError))); })
      .finally(() => { if (active) setBusy(false); });
    return () => { active = false; };
  }, [t]);

  const updateUser = async (user: OwnerUser, active: boolean) => {
    try {
      await financeApi(`/api/admin/users/${encodeURIComponent(user.id)}`, {
        method: "PATCH",
        body: JSON.stringify({ active }),
      });
      await refresh();
    } catch (requestError) {
      setError(t(errorMessage(requestError)));
    }
  };

  const deleteUser = async (user: OwnerUser) => {
    if (!window.confirm(`${t("Permanently remove the Mine account for")} ${user.email}?`)) return;
    try {
      await financeApi(`/api/admin/users/${encodeURIComponent(user.id)}`, { method: "DELETE" });
      await refresh();
    } catch (requestError) {
      setError(t(errorMessage(requestError)));
    }
  };

  const resolveReport = async (report: OwnerReport, status: OwnerReport["status"]) => {
    try {
      await financeApi(`/api/admin/reports/${encodeURIComponent(report.id)}`, {
        method: "PATCH",
        body: JSON.stringify({ status }),
      });
      await refresh();
    } catch (requestError) {
      setError(t(errorMessage(requestError)));
    }
  };

  if (!overview && busy) return <div className="panel owner-loading">{t("Loading owner overview…")}</div>;
  if (!overview && error) return <div className="panel owner-loading"><AlertTriangle size={18} /><p>{error}</p><button className="button button-secondary" onClick={refresh}>{t("Try again")}</button></div>;
  if (!overview) return null;

  return (
    <div className="owner-console">
      <div className="owner-toolbar"><div><span className="owner-badge"><Shield size={14} /> {t("Owner access")}</span><p>{t("Manage sign-ins and support. Account summaries are visible only when users opt in; SMS and transaction history are never stored here.")}</p></div><button className="button button-secondary" onClick={refresh} disabled={busy}><RefreshCw size={14} /> {t("Refresh")}</button></div>
      {error && <div className="owner-error"><AlertTriangle size={15} />{error}</div>}
      <section className="owner-metrics">
        <div className="panel owner-metric"><span>{t("Registered users")}</span><strong>{overview.users}</strong><small>{t("Active")}: {overview.activeUsers}</small></div>
        <div className="panel owner-metric"><span>{t("Usage (opt-in)")}</span><strong>{overview.totalImports}</strong><small>{overview.totalImports} {t("imports")} · {overview.totalPageViews} {t("page views")} · {overview.usageSharingUsers} {t("sharing")}</small></div>
        <div className="panel owner-metric"><span>{t("Account summaries (opt-in)")}</span><strong>{overview.accountSummarySharingUsers}</strong><small>{t("Users sharing masked account summaries")}</small></div>
        <div className="panel owner-metric"><span>{t("Open reports")}</span><strong>{overview.openReports}</strong><small>{t("Parser feedback & API errors")}</small></div>
      </section>
      <section className="panel owner-panel"><div className="panel-heading"><div><h2><Users size={15} /> {t("User accounts")}</h2><p>{t("Disable access or remove an account and its support reports.")}</p></div></div>
        {overview.recentUsers.length ? <div className="owner-user-list">{overview.recentUsers.map((user) => <article className="owner-user-card" key={user.id}>
          <div className="owner-user-row"><span className={`owner-user-avatar${user.active ? "" : " inactive"}`}>{user.email.slice(0, 1).toUpperCase()}</span><div className="owner-user-copy"><strong>{user.email}</strong><small>{t("Joined")} {formatDate(user.createdAt, dateLocale)} · {user.active ? t("Active") : t("Disabled")}</small></div><button className="button button-secondary" onClick={() => updateUser(user, !user.active)}>{user.active ? t("Disable") : t("Enable")}</button><button className="icon-button owner-delete" onClick={() => deleteUser(user)} aria-label={`${t("Delete")} ${user.email}`}><Trash2 size={15} /></button></div>
          <div className="owner-user-insights">
            <div><strong>{t("Usage metrics")}</strong>{user.shareUsage ? <><small>{t("Last active")} {user.lastActiveAt ? new Date(user.lastActiveAt).toLocaleString(dateLocale) : t("not recorded yet")} · {user.usage.imports} {t("imports")}</small><small>{t("Pages")}: {Object.entries(user.usage.pageViews).map(([page, count]) => `${t(page)} ${count}`).join(" · ") || t("No sections visited yet")}</small></> : <small>{t("Not shared")}</small>}</div>
            <div><strong>{t("Account summaries")}</strong>{user.shareAccountSummaries ? <small>{t("Sharing enabled")} · {user.accountSummaries.length} {t("account summaries")}</small> : <small>{t("Not shared")}</small>}</div>
          </div>
          {user.shareAccountSummaries && user.accountSummaries.length > 0 && <div className="owner-shared-accounts">{user.accountSummaries.map((account, index) => <div className="owner-shared-account" key={`${account.provider}-${account.lastFour}-${index}`}><Wallet size={14} /><span><strong>{account.provider} · {account.label}</strong><small>{account.lastFour ? `•••• ${account.lastFour}` : t("No account number")} · {account.balance == null ? t("No confirmed balance") : formatBirr(account.balance)}{account.balanceDate ? ` · ${formatDate(account.balanceDate, dateLocale)}` : ""}</small></span></div>)}</div>}
        </article>)}</div> : <p className="owner-empty">{t("No registered users yet.")}</p>}
      </section>
      <section className="panel owner-panel"><div className="panel-heading"><div><h2><AlertTriangle size={15} /> {t("Reports and server errors")}</h2><p>{t("Reports are redacted; submitted SMS text is never included.")}</p></div></div>
        {overview.reports.length ? <div className="owner-report-list">{overview.reports.map((report) => <article className="owner-report" key={report.id}><div className="owner-report-head"><strong>{report.provider} · {report.email}</strong><span>{formatDate(report.createdAt, dateLocale)}</span></div><p>{report.description}</p><div className="owner-report-actions"><span className={`report-status ${report.status}`}>{t(report.status)}</span><button className="button button-secondary" onClick={() => resolveReport(report, report.status === "open" ? "resolved" : "open")}>{report.status === "open" ? <><Check size={13} /> {t("Resolve")}</> : t("Reopen")}</button></div></article>)}</div> : <p className="owner-empty">{t("No user reports.")}</p>}
        {overview.errors.length > 0 && <div className="server-error-list"><h3>{t("Recent API errors")}</h3>{overview.errors.map((item) => <div className="server-error-row" key={item.id}><AlertTriangle size={13} /><span><strong>{item.method} {item.path}</strong><small>{new Date(item.time).toLocaleString(dateLocale)}</small></span></div>)}</div>}
      </section>
    </div>
  );
}
