import type { DashboardProps, MetricProps, TransactionsProps, PeopleProps, CalendarProps, AnalyticsProps, WalletProps, SettingsProps, ImportProps, TransactionListProps, EmptyProps, SmsMessage, SetString } from "./ui-types.ts";
import { useCallback, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { Transaction, AccountDetails, MineUser, PersonGroup, AuthMode, AuthCredentials } from "./models.ts";
import { errorMessage } from "./lib/errors.ts";
import { Capacitor, registerPlugin } from "@capacitor/core";
import {
  ArrowDownLeft, ArrowLeftRight, ArrowRight, ArrowUpRight, BarChart3,
  Bell, CalendarDays, Check, Eye, EyeOff, ChevronDown, ChevronLeft, ChevronRight,
  CircleHelp, CloudUpload, CreditCard, Download, FileText, Filter,
  HandCoins, LayoutDashboard, LockKeyhole, Menu, MoreHorizontal, Moon, Plus, Search,
  RefreshCw, Settings, Shield, ShieldCheck, Sun, Users, Wallet, X,
} from "lucide-react";
import {
  CATEGORIES, DEMO_TRANSACTIONS, PROVIDERS, formatBirr, formatDate, maskAccountNumber,
  cashFlowAmount, filterTransactionsByPeriod, getOwnedAccountNumber, getReceiptDetails, getTodayAddis, hasWalletEvidence, parseSmsBatch, redactSmsText, refreshTransactionMeaning, splitSmsText, transactionFingerprint,
} from "./data/finance.ts";
import { exactAmountMatches, isPlaceholderParty, isStandaloneBankFee, matchesTransactionSearch, sortTransactions, type TransactionSort } from "./data/transaction-meaning.ts";
import { attachLinkedWallets, selectWallets, walletKey, type WalletDecisions } from "./data/wallet-selection.ts";
import { normalizeWalletNumber } from "./data/wallet-setup.ts";
import type { BalanceOverrides } from "./data/wallet-balances.ts";
import { useLiveQuery } from "dexie-react-hooks";
import { contactGroupKey, contactSpellingKey, counterpartyAccount, groupTransactionsByPerson, searchConsolidatedPeople, transactionReason } from "./data/transaction-details.ts";
import { appendScopeTransactions, clearScopeDatabase, getScopeKey, migrateScopeFromLocalStorage, mineDb, putScopeKv, repairScopeTransactions, replaceScopeTransactions } from "./db/mineDb.ts";
import { useUiStore } from "./store/uiStore.ts";
import { transitionListPage } from "./data/list-pagination.ts";
import { buildAnalytics, type CategoryGroup } from "./data/analytics.ts";
import { financeApi } from "./lib/api.ts";
import { syncDebtReminders } from "./lib/planning-notifications.ts";
import TransactionDialog from "./components/TransactionReceipt.tsx";
import PersonAssignment from "./components/PersonAssignment.tsx";
import FinancialPlanning from "./components/FinancialPlanning.tsx";
import WalletSetupDialog from "./components/WalletSetupDialog.tsx";
import CopyAccountButton from "./components/CopyAccountButton.tsx";
import WalletBalanceDialog from "./components/WalletBalanceDialog.tsx";
import AuthDialog from "./components/AuthDialog.tsx";
import OwnerConsole from "./components/OwnerConsole.tsx";
import { LanguageContext, useTranslate } from "./i18n.ts";
import "./App.css";
import "./mobile-polish.css";
import "./planning.css";
import "./design-system.css";

const SmsInbox = registerPlugin<{ scan: () => Promise<{ messages: SmsMessage[] }>; scanGranted: (options?: { since: number }) => Promise<{ messages: SmsMessage[]; permissionGranted: boolean }> }>("SmsInbox");

const navigation = [
  { label: "Overview", items: [{ name: "Dashboard", icon: LayoutDashboard }, { name: "Transactions", icon: ArrowLeftRight }] },
  { label: "Your finances", items: [{ name: "People", icon: Users }, { name: "Calendar", icon: CalendarDays }, { name: "Analytics", icon: BarChart3 }, { name: "Debts & limits", icon: HandCoins }, { name: "All accounts", icon: Wallet }] },
];

const mobileNavigation = [
  { name: "Dashboard", label: "Home", icon: LayoutDashboard },
  { name: "Transactions", label: "History", icon: ArrowLeftRight },
  { name: "People", label: "People", icon: Users },
  { name: "Calendar", label: "Calendar", icon: CalendarDays },
  { name: "Analytics", label: "Analytics", icon: BarChart3 },
];

const money = (value: number) => formatBirr(value);
const prettyDate = (value: string, language = "en") => formatDate(value, language === "am" ? "am-ET-u-ca-gregory" : "en-ET");
const titleMap: Record<string, string[]> = {
  Dashboard: ["Dashboard", "A clear view of your money, all in one place."],
  Transactions: ["Transactions", "Your complete financial history, all in one place."],
  People: ["People", "The people connected to your money."],
  Calendar: ["Financial calendar", "Your money, day by day."],
  Analytics: ["Analytics", "Understand where your money goes."],
  "Debts & limits": ["Debts & limits", "Track repayments and keep spending within your limits."],
  "All accounts": ["All accounts", "Your accounts, balances, and account details."],
  Settings: ["Settings", "Your preferences and privacy controls."],
  "Owner console": ["Owner console", "Manage access, opt-in usage insights, and shared account summaries."],
};

function storageScope(userId: string | undefined) {
  return userId ? `user:${userId}` : "guest";
}

function scopedStorageKey(base: string, userId: string | undefined) {
  return userId ? `mine:${storageScope(userId)}:${base}` : base;
}

async function unseenSmsMessages(messages: SmsMessage[], scope: string) {
  const rows = await mineDb.messages.where("scope").equals(scope).toArray();
  const knownIds = new Map(rows.filter(row => row.data.messageId).map(row => [row.data.messageId, row.data.timestamp]));
  return messages.filter(message => typeof message === "string" || !message.messageId || !knownIds.has(message.messageId) ||
    (Number(message.timestamp) > 0 && knownIds.get(message.messageId) !== Number(message.timestamp)));
}

function clearLocalAccountData(userId: string | undefined, keepLastUser = false) {
  const keys = userId
    ? ["transactions", "categoryRules", "accountDetails", "walletDecisions", "balanceOverrides", "planning"].map((base) => scopedStorageKey(base, userId))
    : ["finora.transactions", "finora.categoryRules", "mine.accountDetails", "mine.walletDecisions", "mine.balanceOverrides", "mine.planning"];
  try {
    keys.forEach((key) => window.localStorage.removeItem(key));
    if (!keepLastUser && userId && readLocalPreference("mine.lastUserId") === userId) window.localStorage.removeItem("mine.lastUserId");
    return true;
  } catch {
    // Storage can be unavailable in private browsing; in-memory state is still cleared.
    return false;
  }
}

function readLocalPreference(key: string) {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function saveLocalPreference(key: string, value: string) {
  try {
    window.localStorage.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}

function clearLocalPreference(key: string) {
  try {
    window.localStorage.removeItem(key);
  } catch {
    // Preferences are optional when browser storage is unavailable.
  }
}

function readStoredTransactions(userId?: string): Transaction[] {
  try {
    const legacyGuestKey = "finora.transactions";
    const key = userId ? scopedStorageKey("transactions", userId) : legacyGuestKey;
    const saved = window.localStorage.getItem(key);
    if (!saved) return userId ? [] : DEMO_TRANSACTIONS;
    const parsed = JSON.parse(saved);
    if (!Array.isArray(parsed)) return userId ? [] : DEMO_TRANSACTIONS;
    const rules = readCategoryRules(userId) as Record<string, string>;
    const cleaned = parsed.filter((item) => item && typeof item === "object" && !Array.isArray(item)).map((item) => {
      const original = item.original ? redactSmsText(item.original) : "";
      const receipt = getReceiptDetails(original || item.receiptUrl);
      const repaired = refreshTransactionMeaning({ ...item, original });
      const legacyKey = !isPlaceholderParty(repaired.person) ? String(repaired.person).trim().toLowerCase() : "";
      const category = rules[categoryRuleKey(repaired)] ||
        (legacyKey && rules[legacyKey] === item.category ? item.category : repaired.category);
      return {
        ...repaired, category,
        ...(item.original ? { original } : {}),
        account: maskAccountNumber(item.original ? getOwnedAccountNumber(item) : item.account),
        sourceAccount: repaired.sourceAccount ? maskAccountNumber(repaired.sourceAccount) : "",
        destinationAccount: repaired.destinationAccount ? maskAccountNumber(repaired.destinationAccount) : "",
        receiptUrl: receipt.url,
        receiptHost: receipt.host,
      };
    });
    if (JSON.stringify(cleaned) !== saved) {
      try {
        window.localStorage.setItem(key, JSON.stringify(cleaned));
      } catch {
        // Use the redacted in-memory copy if storage cannot be updated.
      }
    }
    return cleaned;
  } catch {
    return userId ? [] : DEMO_TRANSACTIONS;
  }
}

function readCategoryRules(userId?: string) {
  try {
    const key = userId ? scopedStorageKey("categoryRules", userId) : "finora.categoryRules";
    return JSON.parse(window.localStorage.getItem(key) || "{}");
  } catch {
    return {};
  }
}

function readWalletDecisions(userId?: string): WalletDecisions {
  try {
    const value = JSON.parse(window.localStorage.getItem(userId ? scopedStorageKey("walletDecisions", userId) : "mine.walletDecisions") || "{}");
    return value && typeof value === "object" && !Array.isArray(value) ? value : {};
  } catch { return {}; }
}

function readBalanceOverrides(userId?: string): BalanceOverrides {
  try {
    const value = JSON.parse(window.localStorage.getItem(userId ? scopedStorageKey("balanceOverrides", userId) : "mine.balanceOverrides") || "{}");
    return value && typeof value === "object" && !Array.isArray(value) ? value : {};
  } catch { return {}; }
}

function readAccountDetails(userId?: string): AccountDetails[] {
  try {
    const key = userId ? scopedStorageKey("accountDetails", userId) : "mine.accountDetails";
    const saved = window.localStorage.getItem(key) || "[]";
    const parsed = JSON.parse(saved);
    if (!Array.isArray(parsed)) return [];
    const cleaned = parsed.filter((item) => item && typeof item === "object" && !Array.isArray(item)).map((item) => ({
      ...item,
      accountNumber: normalizeWalletNumber(String(item.accountNumber || "")) || maskAccountNumber(item.accountNumber),
    }));
    if (JSON.stringify(cleaned) !== saved) {
      try {
        window.localStorage.setItem(key, JSON.stringify(cleaned));
      } catch {
        // Keep the masked in-memory account details if storage is full.
      }
    }
    return cleaned;
  } catch {
    return [];
  }
}

function categoryRuleKey(item: Transaction) {
  const party = isPlaceholderParty(item.person) ? "" : String(item.person).trim().toLowerCase();
  return party ? JSON.stringify([party, (item.description || "").toLowerCase()]) : "transaction:" + item.id;
}

function readLanguage() {
  try {
    return window.localStorage.getItem("mine.language") === "am" ? "am" : "en";
  } catch {
    return "en";
  }
}

function App() {
  const [language, setLanguage] = useState(readLanguage);
  useEffect(() => {
    document.documentElement.lang = language;
    try {
      window.localStorage.setItem("mine.language", language);
    } catch (error) {
      console.error("Mine could not save the language preference.", error);
    }
  }, [language]);

  return <LanguageContext.Provider value={{ language, setLanguage }}><MineApp /></LanguageContext.Provider>;
}

function MineApp() {
  const { language, setLanguage } = useContext(LanguageContext);
  const t = useTranslate();
  const activePage = useUiStore((s) => s.activePage);
  const setActivePageStore = useUiStore((s) => s.setActivePage);
  const goBackPageStore = useUiStore((s) => s.goBackPage);
  const search = useUiStore((s) => s.search);
  const setSearch = useUiStore((s) => s.setSearch);
  const filter = useUiStore((s) => s.filter);
  const setFilter = useUiStore((s) => s.setFilter);
  const personSearch = useUiStore((s) => s.personSearch);
  const setPersonSearch = useUiStore((s) => s.setPersonSearch);
  const dateRange = useUiStore((s) => s.dateRange);
  const setDateRange = useUiStore((s) => s.setDateRange);
  const hideAmounts = useUiStore((s) => s.hideAmounts);
  const toggleHideAmounts = useUiStore((s) => s.toggleHideAmounts);
  const darkMode = useUiStore((s) => s.darkMode);
  const setDarkMode = useUiStore((s) => s.setDarkMode);
  useEffect(() => {
    document.documentElement.style.colorScheme = darkMode ? "dark" : "light";
    document.querySelector('meta[name="theme-color"]')?.setAttribute("content", darkMode ? "#111715" : "#f4f7f3");
  }, [darkMode]);
  const menuOpen = useUiStore((s) => s.menuOpen);
  const setMenuOpen = useUiStore((s) => s.setMenuOpen);
  const toggleMenuOpen = useUiStore((s) => s.toggleMenuOpen);
  const notice = useUiStore((s) => s.notice);
  const setNotice = useUiStore((s) => s.setNotice);
  const importOpen = useUiStore((s) => s.importOpen);
  const setImportOpen = useUiStore((s) => s.setImportOpen);
  const walletEditor = useUiStore((s) => s.walletEditor);
  const setWalletEditor = useUiStore((s) => s.setWalletEditor);
  const balanceEditor = useUiStore((s) => s.balanceEditor);
  const setBalanceEditor = useUiStore((s) => s.setBalanceEditor);
  const planningResetKey = useUiStore((s) => s.planningResetKey);
  const bumpPlanningResetKey = useUiStore((s) => s.bumpPlanningResetKey);

  const [personDetail, setPersonDetail] = useState<PersonGroup | null>(null);
  const personReturn = useRef<{ page: string; scrollY: number } | null>(null);
  const currentPage = useRef(activePage);
  useEffect(() => { currentPage.current = activePage; }, [activePage]);
  const setActivePage = useCallback((page: string) => {
    personReturn.current = null;
    setPersonDetail(null);
    currentPage.current = page;
    setActivePageStore(page);
  }, [setActivePageStore]);
  const [selected, setSelected] = useState<Transaction | null>(null);
  const openPerson = useCallback((person: PersonGroup, returnPage: string) => {
    setSelected(null);
    personReturn.current = { page: returnPage, scrollY: window.scrollY };
    setPersonDetail(person);
    currentPage.current = "People";
    setActivePageStore("People");
  }, [setActivePageStore]);
  const closePersonDetail = useCallback((person: PersonGroup | null) => {
    setPersonDetail(person);
    if (person) return;
    const destination = personReturn.current;
    if (destination) {
      currentPage.current = destination.page;
      setActivePageStore(destination.page);
    }
  }, [setActivePageStore]);
  const closeSelected = useCallback(() => setSelected(null), []);
  useLayoutEffect(() => {
    const destination = personReturn.current;
    if (destination?.page === activePage) {
      window.scrollTo(0, destination.scrollY);
      personReturn.current = null;
    } else window.scrollTo(0, 0);
  }, [activePage]);
  const [month, setMonth] = useState(() => {
    const [year, monthNumber] = getTodayAddis().split("-").map(Number);
    return new Date(Date.UTC(year, monthNumber - 1, 15));
  });
  const [selectedDay, setSelectedDay] = useState(getTodayAddis);
  const [smsText, setSmsText] = useState("");
  const [smsOnboardingStep, setSmsOnboardingStep] = useState(1);
  const [smsOnboardingOpen, setSmsOnboardingOpen] = useState(() =>
    Capacitor.isNativePlatform() && readLocalPreference("mine.smsOnboarding") !== "done",
  );
  const [smsOnboardingError, setSmsOnboardingError] = useState("");
  const [smsOnboardingBusy, setSmsOnboardingBusy] = useState(false);
  const [refreshingSms, setRefreshingSms] = useState(false);

  useEffect(() => {
    if (!menuOpen) return undefined;
    const closeOnEscape = (event: KeyboardEvent) => { if (event.key === "Escape") setMenuOpen(false); };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [menuOpen, setMenuOpen]);

  const [authUser, setAuthUser] = useState<MineUser | null>(null);
  const scopeKey = getScopeKey(authUser?.id);
  const smsSyncState = useRef(new Map<string, { busy: boolean; lastScan: number }>());
  const [readyScope, setReadyScope] = useState("");
  const [failedScope, setFailedScope] = useState("");

  // Hydrate transactions and scoped settings from IndexedDB via Dexie useLiveQuery.
  const liveMessages = useLiveQuery(
    async () => ({ scope: scopeKey, rows: await mineDb.messages.where("scope").equals(scopeKey).toArray() }),
    [scopeKey],
  );
  const liveAccountDetails = useLiveQuery(
    async () => ({ scope: scopeKey, value: (await mineDb.kv.get(`${scopeKey}:accountDetails`))?.value as AccountDetails[] | undefined }),
    [scopeKey],
  );
  const liveWalletDecisions = useLiveQuery(
    async () => ({ scope: scopeKey, value: (await mineDb.kv.get(`${scopeKey}:walletDecisions`))?.value as WalletDecisions | undefined }),
    [scopeKey],
  );
  const liveBalanceOverrides = useLiveQuery(
    async () => ({ scope: scopeKey, value: (await mineDb.kv.get(`${scopeKey}:balanceOverrides`))?.value as BalanceOverrides | undefined }),
    [scopeKey],
  );

  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [accountDetails, setAccountDetails] = useState<AccountDetails[]>(() => readAccountDetails());
  const [walletDecisions, setWalletDecisions] = useState<WalletDecisions>(() => readWalletDecisions());
  const [balanceOverrides, setBalanceOverrides] = useState<BalanceOverrides>(() => readBalanceOverrides());

  useEffect(() => {
    let active = true;
    setReadyScope("");
    setFailedScope("");
    void migrateScopeFromLocalStorage(authUser?.id).then(() => repairScopeTransactions(authUser?.id)).then(() => {
      if (active) setReadyScope(scopeKey);
    }).catch((error) => {
      if (active) {
        console.warn("Mine could not migrate legacy data to IndexedDB.", error);
        setTransactions(readStoredTransactions(authUser?.id));
        setFailedScope(scopeKey);
      }
    });
    return () => { active = false; };
  }, [authUser?.id, scopeKey]);

  const transactionPageOpen = activePage === "Transactions";
  useEffect(() => {
    if (!Capacitor.isNativePlatform() || readyScope !== scopeKey) return;
    let active = true;
    let state = smsSyncState.current.get(scopeKey);
    if (!state) {
      state = { busy: false, lastScan: 0 };
      smsSyncState.current.set(scopeKey, state);
    }
    const syncInbox = async () => {
      if (!active || state.busy || Date.now() - state.lastScan < 45000 || readLocalPreference("mine.autoSmsPaused") === "yes") return;
      state.busy = true;
      state.lastScan = Date.now();
      try {
        const scanStarted = Date.now();
        const scanKey = `mine.smsScanSince.${scopeKey}`;
        const lastScanTime = Number(readLocalPreference(scanKey)) || 0;
        const { messages, permissionGranted } = await SmsInbox.scanGranted({ since: Math.max(0, lastScanTime - 86400000) });
        if (!active || readLocalPreference("mine.autoSmsPaused") === "yes") return;
        const unseen = await unseenSmsMessages(messages, scopeKey);
        if (!active || readLocalPreference("mine.autoSmsPaused") === "yes") return;
        const rules = readCategoryRules(authUser?.id);
        const incoming = parseSmsBatch(unseen).map(item => ({ ...item, category: rules[categoryRuleKey(item)] || item.category }));
        if (incoming.length) {
          const result = await appendScopeTransactions(authUser?.id, incoming);
          const count = result.added + result.updated;
          if (active && count) {
            const parts = [
              result.added && `${result.added} new transaction${result.added === 1 ? "" : "s"} imported`,
              result.updated && `${result.updated} existing transaction${result.updated === 1 ? "" : "s"} updated`,
            ].filter(Boolean);
            const message = `${parts.join(" · ")} from SMS.`;
            setNotice(message);
            window.setTimeout(() => { if (useUiStore.getState().notice === message) setNotice(""); }, 5000);
          }
        }
        if (permissionGranted) saveLocalPreference(scanKey, String(scanStarted));
      } catch (error) {
        console.warn("Automatic SMS sync could not finish.", error);
      } finally { state.busy = false; }
    };
    const onVisible = () => { if (document.visibilityState === "visible") void syncInbox(); };
    const startup = window.setTimeout(() => { if (transactionPageOpen || document.visibilityState === "visible") void syncInbox(); }, 800);
    const interval = window.setInterval(onVisible, 60000);
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", onVisible);
    return () => { active = false; window.clearTimeout(startup); window.clearInterval(interval); document.removeEventListener("visibilitychange", onVisible); window.removeEventListener("focus", onVisible); };
  }, [readyScope, scopeKey, authUser?.id, setNotice, transactionPageOpen]);

  useEffect(() => {
    if (readyScope === scopeKey && liveMessages?.scope === scopeKey) setTransactions(liveMessages.rows.map((row) => row.data));
  }, [liveMessages, readyScope, scopeKey]);
  useEffect(() => {
    if (readyScope === scopeKey && liveAccountDetails?.scope === scopeKey && liveAccountDetails.value) setAccountDetails(liveAccountDetails.value);
  }, [liveAccountDetails, readyScope, scopeKey]);
  useEffect(() => {
    if (readyScope === scopeKey && liveWalletDecisions?.scope === scopeKey && liveWalletDecisions.value) setWalletDecisions(liveWalletDecisions.value);
  }, [liveWalletDecisions, readyScope, scopeKey]);
  useEffect(() => {
    if (readyScope === scopeKey && liveBalanceOverrides?.scope === scopeKey && liveBalanceOverrides.value) setBalanceOverrides(liveBalanceOverrides.value);
  }, [liveBalanceOverrides, readyScope, scopeKey]);
  const [verificationToken] = useState(() => new URLSearchParams(window.location.search).get("verify") || "");
  const [resetToken] = useState(() => new URLSearchParams(window.location.search).get("reset") || "");
  const [authDialog, setAuthDialog] = useState(() => Boolean(resetToken));
  const [authLoading, setAuthLoading] = useState(true);
  const [authMode, setAuthMode] = useState<AuthMode>(() => resetToken ? "reset-confirm" : "signup");
  const [privacyBusy, setPrivacyBusy] = useState(false);
  useEffect(() => {
    const handleBack = (event: Event) => {
      if (balanceEditor) { event.preventDefault(); setBalanceEditor(null); return; }
      if (walletEditor) { event.preventDefault(); setWalletEditor(null); return; }
      if (selected) { event.preventDefault(); setSelected(null); return; }
      if (personDetail) { event.preventDefault(); closePersonDetail(null); return; }
      if (authDialog) {
        event.preventDefault(); setAuthDialog(false);
        if (resetToken) window.history.replaceState({}, "", window.location.pathname);
        return;
      }
      if (importOpen) { event.preventDefault(); setImportOpen(false); return; }
      if (smsOnboardingOpen) {
        event.preventDefault();
        if (!smsOnboardingBusy) {
          saveLocalPreference("mine.smsOnboarding", "done");
          setSmsOnboardingOpen(false);
        }
        return;
      }
      if (menuOpen) { event.preventDefault(); setMenuOpen(false); return; }
      if (currentPage.current !== "Dashboard") {
        event.preventDefault();
        const previous = goBackPageStore();
        currentPage.current = previous;
      }
    };
    window.addEventListener("mine-back", handleBack);
    return () => window.removeEventListener("mine-back", handleBack);
  }, [balanceEditor, walletEditor, selected, personDetail, closePersonDetail, authDialog, resetToken, importOpen, smsOnboardingOpen, smsOnboardingBusy, menuOpen, goBackPageStore, setBalanceEditor, setWalletEditor, setImportOpen, setMenuOpen]);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const trackedPageView = useRef("");

  useEffect(() => {
    if (verificationToken) return undefined;
    let active = true;
    const pendingLogout = readLocalPreference("mine.pendingLogout") === "true";
    const sessionRequest = pendingLogout
      ? financeApi("/api/auth/logout", { method: "POST" }).then(() => {
        clearLocalPreference("mine.pendingLogout");
        return { user: null };
      })
      : financeApi("/api/auth/session");
    sessionRequest
      .then(({ user }) => {
        if (!active) return;
        if (user?.id) saveLocalPreference("mine.lastUserId", user.id);
        setAuthUser(user);
        setTransactions(readStoredTransactions(user?.id));
        setAccountDetails(readAccountDetails(user?.id));
      setWalletDecisions(readWalletDecisions(user?.id));
      setBalanceOverrides(readBalanceOverrides(user?.id));
      })
      .catch(() => {
        if (!active) return;
        const lastUserId = readLocalPreference("mine.lastUserId");
        if (lastUserId) {
          setAuthUser({ id: lastUserId, email: "Offline account", role: "user", offline: true });
          setTransactions(readStoredTransactions(lastUserId));
          setAccountDetails(readAccountDetails(lastUserId));
      setWalletDecisions(readWalletDecisions(lastUserId));
      setBalanceOverrides(readBalanceOverrides(lastUserId));
        } else {
          setAuthUser(null);
          setTransactions(readStoredTransactions());
          setAccountDetails(readAccountDetails());
      setWalletDecisions(readWalletDecisions());
      setBalanceOverrides(readBalanceOverrides());
        }
      })
      .finally(() => { if (active) setAuthLoading(false); });
    return () => { active = false; };
  }, [verificationToken]);

  useEffect(() => {
    if (!verificationToken) return undefined;
    let active = true;
    financeApi("/api/auth/verify-email", {
      method: "POST",
      body: JSON.stringify({ token: verificationToken }),
    }).then(({ user }) => {
      if (!active) return;
      clearLocalPreference("mine.pendingLogout");
      if (user?.id) saveLocalPreference("mine.lastUserId", user.id);
      setAuthUser(user);
      setTransactions(readStoredTransactions(user?.id));
      setAccountDetails(readAccountDetails(user?.id));
      setWalletDecisions(readWalletDecisions(user?.id));
      setBalanceOverrides(readBalanceOverrides(user?.id));
      setActivePage("Dashboard");
      setNotice("Email verified. You are signed in.");
      window.history.replaceState({}, "", window.location.pathname);
    }).catch((error) => {
      if (!active) return;
      setAuthMode("signin");
      setAuthDialog(true);
      setNotice(errorMessage(error));
      window.history.replaceState({}, "", window.location.pathname);
    }).finally(() => {
      if (active) setAuthLoading(false);
    });
    return () => { active = false; };
  }, [verificationToken]);

  const persist = (next: Transaction[]) => {
    setTransactions(next);
    try {
      const key = authUser?.id ? scopedStorageKey("transactions", authUser.id) : "finora.transactions";
      window.localStorage.setItem(key, JSON.stringify(next));
    } catch {
      setNotice("Could not save your transactions in this browser.");
    }
    void replaceScopeTransactions(authUser?.id, next).catch((error) => {
      console.warn("Mine could not sync transactions to IndexedDB.", error);
    });
  };

  const persistAccountDetails = (next: AccountDetails[]) => {
    setAccountDetails(next);
    try {
      const key = authUser?.id ? scopedStorageKey("accountDetails", authUser.id) : "mine.accountDetails";
      window.localStorage.setItem(key, JSON.stringify(next));
    } catch {
      notify("Account details could not be saved in this browser.");
    }
    void putScopeKv(authUser?.id, "accountDetails", next).catch((error) => {
      console.warn("Mine could not sync account details to IndexedDB.", error);
    });
  };
  const walletSelection = useMemo(() => selectWallets(transactions, walletDecisions, accountDetails, balanceOverrides), [transactions, walletDecisions, accountDetails, balanceOverrides]);
  const displayTransactions = useMemo(() => attachLinkedWallets(transactions, accountDetails, walletDecisions), [transactions, accountDetails, walletDecisions]);
  const personGroups = useMemo(() => groupTransactionsByPerson(displayTransactions), [displayTransactions]);
  const editingBalance = balanceEditor && walletSelection.confirmed.find(item =>
    walletKey(item.provider, item.account) === walletKey(balanceEditor.provider, balanceEditor.account));
  const updateBalanceOverride = (provider: string, account: string, amount: number | null) => {
    const next = { ...balanceOverrides };
    const key = walletKey(provider, account);
    if (amount === null) delete next[key];
    else next[key] = { amount, updatedAt: Date.now() };
    try {
      window.localStorage.setItem(authUser?.id ? scopedStorageKey("balanceOverrides", authUser.id) : "mine.balanceOverrides", JSON.stringify(next));
      setBalanceOverrides(next); setBalanceEditor(null);
    } catch { notify("Balance correction could not be saved."); }
    void putScopeKv(authUser?.id, "balanceOverrides", next).catch(() => {});
  };
  const decideWallet = (provider: string, account: string, accepted: boolean) => {
    const next = { ...walletDecisions, [walletKey(provider, account)]: accepted };
    const key = authUser?.id ? scopedStorageKey("walletDecisions", authUser.id) : "mine.walletDecisions";
    try { window.localStorage.setItem(key, JSON.stringify(next)); setWalletDecisions(next); }
    catch { notify("Wallet preferences could not be saved."); }
    void putScopeKv(authUser?.id, "walletDecisions", next).catch(() => {});
  };
  const saveManualWallet = (value: Omit<AccountDetails, "id">) => {
    const existing = accountDetails.find(item => item.provider === value.provider &&
      walletKey(item.provider, item.accountNumber) === walletKey(value.provider, value.accountNumber));
    const next = accountDetails.filter(item => item.id !== existing?.id).map(item =>
      value.useUnidentifiedBalance && item.provider === value.provider ? { ...item, useUnidentifiedBalance: false } : item);
    next.push({ ...value, id: existing?.id || globalThis.crypto?.randomUUID?.() || "wallet-" + Date.now() });
    persistAccountDetails(next);
    decideWallet(value.provider, value.accountNumber, true);
    setWalletEditor(null);
    notify("Account saved on this device.");
  };
  const realTransactions = transactions.filter((item) => !item.demo);
  const missingProviders = [...new Set(realTransactions.map(item => item.provider))]
    .filter(provider => PROVIDERS.includes(provider) && provider !== "Other provider" &&
      !walletSelection.candidates.some(item => item.provider === provider) &&
      !walletSelection.discovered.some(item => item.provider === provider) &&
      !realTransactions.some(item => item.provider === provider && hasWalletEvidence(item) && Boolean(getOwnedAccountNumber(item))) &&
      !accountDetails.some(item => !item.demo && item.provider === provider));
  const metrics = useMemo(() => {
    const relevantTransactions = transactions.filter(item => !item.isOwnTransfer);
    return {
      income: relevantTransactions.filter(item => item.type === "in").reduce((sum, item) => sum + cashFlowAmount(item), 0),
      expense: relevantTransactions.filter(item => item.type === "out").reduce((sum, item) => sum + cashFlowAmount(item), 0),
      fees: transactions.reduce((sum, item) => sum + (item.fee || 0), 0),
      count: transactions.length,
      balances: { accounts: walletSelection.confirmed, total: walletSelection.total },
    };
  }, [transactions, walletSelection]);
  const sharedAccountSummaries = useMemo(() => walletSelection.confirmed.filter(() => transactions.some(t => !t.demo)).map(account => ({
    provider: account.provider, label: accountDetails.find(item => walletKey(item.provider, item.accountNumber) === walletKey(account.provider, account.account))?.accountName || account.provider + " account",
    lastFour: account.account.replace(/\D/g, ""), balance: account.balance, balanceDate: account.date || "",
  })), [walletSelection, accountDetails, transactions]);

  useEffect(() => {
    if (!authUser?.shareUsage) {
      trackedPageView.current = "";
      return;
    }
    if (activePage === "Owner console") return;
    const viewKey = `${authUser.id}|${activePage}`;
    if (trackedPageView.current === viewKey) return;
    trackedPageView.current = viewKey;
    financeApi("/api/usage", {
      method: "POST",
      body: JSON.stringify({ event: "page_view", page: activePage }),
    }).catch((error) => setNotice(`Usage sharing could not sync: ${errorMessage(error)}`));
  }, [activePage, authUser?.id, authUser?.shareUsage]);

  useEffect(() => {
    if (!authUser?.shareAccountSummaries || authUser.offline) return;
    financeApi("/api/account/summaries", {
      method: "PUT",
      body: JSON.stringify({ accounts: sharedAccountSummaries }),
    }).catch((error) => setNotice(`Account summaries could not sync: ${errorMessage(error)}`));
  }, [authUser?.id, authUser?.offline, authUser?.shareAccountSummaries, sharedAccountSummaries]);

  const notify = (message: string) => {
    setNotice(message);
    window.setTimeout(() => setNotice(""), 3800);
  };

  const importMessages = (messages: SmsMessage[]) => {
    const rules = readCategoryRules(authUser?.id);
    const separatedMessages = messages.flatMap<SmsMessage>((message) => typeof message === "string" ? splitSmsText(message) : [message]);
    const parsed = parseSmsBatch(separatedMessages).map((item) => ({
      ...item,
      category: rules[categoryRuleKey(item)] || item.category,
    }));
    if (!parsed.length) {
      notify(separatedMessages.length > 1
        ? `None of these ${separatedMessages.length} messages matched a supported bank or wallet transaction.`
        : "No supported transaction message found. Check the SMS text and try again.");
      return;
    }
    const baseTransactions = transactions.filter((item) => !item.demo);
    const existing = new Set(baseTransactions.map(transactionFingerprint));
    const unique = parsed.filter((item) => {
      const fingerprint = transactionFingerprint(item);
      if (existing.has(fingerprint)) return false;
      existing.add(fingerprint);
      return true;
    });
    if (!unique.length) {
      notify("Those messages are already in your transaction history.");
      return;
    }
    persist([...unique, ...baseTransactions]);
    if (authUser?.shareUsage) {
      financeApi("/api/usage", {
        method: "POST",
        body: JSON.stringify({ event: "sms_import", count: unique.length }),
      }).catch((error) => notify(`Imported locally, but usage sharing could not sync: ${errorMessage(error)}`));
    }
    if (transactions.some((item) => item.demo)) {
      persistAccountDetails(accountDetails.filter((item) => !item.demo));
    }
    setSmsText("");
    setImportOpen(false);
    const skipped = separatedMessages.length - parsed.length;
    const duplicates = parsed.length - unique.length;
    const details = [skipped && `${skipped} unrecognized message${skipped === 1 ? "" : "s"} skipped`, duplicates && `${duplicates} duplicate${duplicates === 1 ? "" : "s"} skipped`].filter(Boolean).join("; ");
    notify(`${unique.length} transaction${unique.length === 1 ? "" : "s"} imported${details ? ` · ${details}` : ""}. Your data stays in this browser.`);
  };

  const finishSmsOnboarding = (skipped = false) => {
    saveLocalPreference("mine.smsOnboarding", "done");
    setSmsOnboardingOpen(false);
    setSmsOnboardingError("");
    if (skipped) notify("SMS import is available later from Import SMS.");
  };

  const allowSmsImport = async () => {
    setSmsOnboardingBusy(true);
    setSmsOnboardingError("");
    try {
      const result = await SmsInbox.scan();
      saveLocalPreference("mine.autoSmsPaused", "no");
      const messages = result.messages || [];
      if (messages.length) importMessages(messages);
      else notify("No supported bank or mobile-money messages were found.");
      finishSmsOnboarding();
    } catch {
      setSmsOnboardingError(t("SMS permission was denied. You can enable it later in Android settings."));
    } finally {
      setSmsOnboardingBusy(false);
    }
  };

  const refreshSmsHistory = async () => {
    if (refreshingSms) return;
    setRefreshingSms(true);
    try {
      const { messages } = await SmsInbox.scan();
      saveLocalPreference("mine.autoSmsPaused", "no");
      const rules = readCategoryRules(authUser?.id);
      const unseen = await unseenSmsMessages(messages, scopeKey);
      const incoming = parseSmsBatch(unseen).map(item => ({ ...item, category: rules[categoryRuleKey(item)] || item.category }));
      const result = await appendScopeTransactions(authUser?.id, incoming);
      const parts = [
        result.added && `${result.added} new transaction${result.added === 1 ? "" : "s"} imported`,
        result.updated && `${result.updated} existing transaction${result.updated === 1 ? "" : "s"} updated`,
      ].filter(Boolean);
      notify(parts.length ? `${parts.join(" · ")} from SMS.` : "SMS history is up to date.");
    } catch (error) {
      notify(errorMessage(error) || "Could not refresh the SMS inbox.");
    } finally { setRefreshingSms(false); }
  };

  const completeAuth = async (mode: AuthMode, credentials: AuthCredentials) => {
    const endpoints: Record<string, string> = {
      signup: "/api/auth/signup",
      signin: "/api/auth/login",
      "resend-verification": "/api/auth/resend-verification",
      "reset-request": "/api/auth/password-reset/request",
      "reset-confirm": "/api/auth/password-reset/confirm",
    };
    const result = await financeApi(endpoints[mode], {
      method: "POST",
      body: JSON.stringify(credentials),
    });
    if (mode === "signin") {
      clearLocalPreference("mine.pendingLogout");
      saveLocalPreference("mine.lastUserId", result.user?.id || "");
      setAuthUser(result.user);
      setTransactions(readStoredTransactions(result.user?.id));
      setAccountDetails(readAccountDetails(result.user?.id));
      setWalletDecisions(readWalletDecisions(result.user?.id));
      setBalanceOverrides(readBalanceOverrides(result.user?.id));
      setAuthDialog(false);
      setActivePage("Dashboard");
      notify("Welcome back.");
    }
    if (mode === "reset-confirm") {
      window.history.replaceState({}, "", window.location.pathname);
    }
    return result;
  };

  const completeGoogleAuth = async (credential: string) => {
    const result = await financeApi("/api/auth/google", {
      method: "POST",
      body: JSON.stringify({ credential }),
    });
    clearLocalPreference("mine.pendingLogout");
    saveLocalPreference("mine.lastUserId", result.user?.id || "");
    setAuthUser(result.user);
    setTransactions(readStoredTransactions(result.user?.id));
    setAccountDetails(readAccountDetails(result.user?.id));
      setWalletDecisions(readWalletDecisions(result.user?.id));
      setBalanceOverrides(readBalanceOverrides(result.user?.id));
    setAuthDialog(false);
    setActivePage("Dashboard");
    notify("Welcome back.");
  };

  const closeAuthDialog = () => {
    setAuthDialog(false);
    if (resetToken) window.history.replaceState({}, "", window.location.pathname);
  };

  const updatePrivacySettings = async (preference: string, enabled: boolean) => {
    if (!authUser || privacyBusy) return;
    if (enabled && preference === "shareUsage" && !window.confirm(t("Share only your last active time, pages visited, and number of successful imports with Mine? SMS text, transactions, balances, and account numbers are not included."))) return;
    if (enabled && preference === "shareAccountSummaries" && !window.confirm(t("Share account providers, your account labels, last four digits, and latest SMS-confirmed balances with Mine? SMS text, transactions, account-holder names, and full account numbers are never shared."))) return;
    const next = {
      shareUsage: authUser.shareUsage === true,
      shareAccountSummaries: authUser.shareAccountSummaries === true,
      [preference]: enabled,
    };
    setPrivacyBusy(true);
    try {
      const result = await financeApi("/api/account/privacy", {
        method: "PATCH",
        body: JSON.stringify(next),
      });
      setAuthUser(result.user);
      notify(enabled ? "Your sharing preference was saved." : "Sharing is off and the related server data was removed.");
    } catch (error) {
      notify(errorMessage(error));
    } finally {
      setPrivacyBusy(false);
    }
  };

  const signOut = async () => {
    const userId = authUser?.id;
    let serverSignedOut = authUser?.offline !== true;
    let localDataCleared = true;
    try {
      if (authUser?.offline !== true) await financeApi("/api/auth/logout", { method: "POST" });
    } catch (error) {
      serverSignedOut = false;
      console.warn("Mine could not invalidate the server session during sign-out.", error);
    } finally {
      if (serverSignedOut) clearLocalPreference("mine.pendingLogout");
      else saveLocalPreference("mine.pendingLogout", "true");
      localDataCleared = clearLocalAccountData(userId);
      if (userId) {
        try {
          await clearScopeDatabase(userId);
        } catch (error) {
          localDataCleared = false;
          console.warn("Mine could not clear the signed-out account from IndexedDB.", error);
        }
      }
      await syncDebtReminders([], false, getTodayAddis(), userId || "guest").catch((error) => {
        console.warn("Mine could not cancel scheduled reminders during sign-out.", error);
      });
      setAuthUser(null);
      setTransactions(readStoredTransactions());
      setAccountDetails(readAccountDetails());
      setWalletDecisions(readWalletDecisions());
      setBalanceOverrides(readBalanceOverrides());
      setActivePage("Dashboard");
      const message = serverSignedOut
        ? "You are signed out."
        : "Signed out on this device. Connect to the internet to end the server session.";
      notify(localDataCleared ? message : `${message} Some local account data could not be cleared.`);
    }
  };

  const submitParserReport = async (description: string) => {
    await financeApi("/api/reports", {
      method: "POST",
      body: JSON.stringify({ provider: "SMS parser", description }),
    });
    notify("Parser feedback sent. The original SMS was not included.");
  };

  const importFile = async (file?: File) => {
    if (!file) return;
    if (file.size > 1024 * 1024) {
      notify("Files must be 1 MB or smaller.");
      if (fileRef.current) fileRef.current.value = "";
      return;
    }
    try {
      const contents = await file.text();
      const messages = file.name.toLowerCase().endsWith(".csv")
        ? readSmsCsv(contents)
        : splitSmsText(contents);
      importMessages(messages);
    } catch {
      notify("The file could not be read. Try a plain-text or CSV export.");
    } finally {
      if (fileRef.current) fileRef.current.value = "";
    }
  };

  const updateCategory = (id: string, category: string) => {
    const changed = transactions.find((item) => item.id === id);
    if (changed) {
      const rules = readCategoryRules(authUser?.id);
      rules[categoryRuleKey(changed)] = category;
      try {
        const key = authUser?.id ? scopedStorageKey("categoryRules", authUser.id) : "finora.categoryRules";
        window.localStorage.setItem(key, JSON.stringify(rules));
      } catch {
        setNotice("The category correction could not be saved.");
      }
    }
    persist(transactions.map((item) => item.id === id || (changed && categoryRuleKey(item) === categoryRuleKey(changed)) ? { ...item, category } : item));
    if (selected?.id === id) setSelected({ ...selected, category });
  };

  const filteredTransactions = useMemo(() => displayTransactions.filter((item) => {
    const term = search.trim().toLowerCase();
    const matchesSearch = matchesTransactionSearch(item, term, [t(item.category || "Other"), t(transactionReason(item)), t(item.provider)]);
    const matchesFilter = filter === "All" || (filter === "Money in" && item.type === "in") || (filter === "Money out" && item.type === "out");
    return matchesSearch && matchesFilter;
  }), [displayTransactions, search, filter, t]);

  if (authLoading || (readyScope !== scopeKey && failedScope !== scopeKey)) {
    return <div className="auth-loading-screen"><img src="/icons/mine-logo.png" alt="" /><strong>Mine</strong><span>{t("Loading your workspace…")}</span></div>;
  }

  return (
    <div className={`app-shell${darkMode ? " dark" : ""}${hideAmounts ? " wallet-private" : ""}`}>
      <aside className={`sidebar${menuOpen ? " sidebar-open" : ""}`}>
        <div className="brand">
          <div className="brand-mark"><img src="/icons/mine-logo.png" alt="" /></div>
          <span>Mine<span className="brand-period">.</span></span>
          <button className="icon-button mobile-close" onClick={() => setMenuOpen(false)} aria-label={t("Close menu")}><X size={18} /></button>
        </div>
        <button className="profile-switcher" onClick={() => { setMenuOpen(false); if (authUser) setActivePage("Settings"); else { setAuthMode("signin"); setAuthDialog(true); } }}>
          <div className="avatar avatar-user">{authUser ? authUser.email.slice(0, 1).toUpperCase() : "M"}</div>
          <span className="profile-copy"><strong>{authUser?.email || t("Guest profile")}</strong><small>{t(authUser?.role === "owner" ? "Mine owner" : authUser ? "Email account" : "Demo account")}</small></span>
          <ChevronDown size={16} className="muted-icon" />
        </button>
        <div className="nav-groups">
          {navigation.map((group) => (
            <div className="nav-group" key={group.label}>
              <p className="nav-label">{t(group.label)}</p>
              {group.items.map(({ name, icon: Icon }) => (
                <button key={name} onClick={() => { setActivePage(name); setMenuOpen(false); }} className={`nav-link${activePage === name ? " active" : ""}`}>
                  <Icon size={18} strokeWidth={1.8} /><span>{t(name)}</span>
                  {name === "Transactions" && realTransactions.length > 0 && <span className="nav-count">{realTransactions.length}</span>}
                </button>
              ))}
            </div>
          ))}
              {authUser?.role === "owner" && <div className="nav-group owner-nav"><p className="nav-label">{t("Administration")}</p><button className={`nav-link${activePage === "Owner console" ? " active" : ""}`} onClick={() => { setActivePage("Owner console"); setMenuOpen(false); }}><Shield size={18} /><span>{t("Owner console")}</span></button></div>}
        </div>
        <div className="sidebar-bottom">
          <div className="privacy-chip"><ShieldCheck size={16} /><span>{t("Transactions stay on this device")}</span></div>
          <button className={`nav-link${activePage === "Settings" ? " active" : ""}`} onClick={() => { setActivePage("Settings"); setMenuOpen(false); }}><Settings size={18} /><span>{t("Settings")}</span></button>
          <div className="sidebar-footer"><div className="avatar avatar-user">{authUser ? authUser.email.slice(0, 1).toUpperCase() : "M"}</div><div><strong>{authUser?.email || "Mine"}</strong><small>{authUser?.offline ? t("Offline account") : authUser?.role === "owner" ? t("Owner") : authUser ? t("Personal account") : t("Local demo")}</small></div>{authUser ? <button className="signout-button" onClick={signOut}>{t("Sign out")}</button> : <MoreHorizontal size={19} />}</div>
        </div>
      </aside>
      {menuOpen && <button className="sidebar-backdrop" aria-label={t("Close navigation menu")} onClick={() => setMenuOpen(false)} />}

      <main className="main-area">
        <header className="topbar">
          <button className="icon-button mobile-menu" onClick={toggleMenuOpen} aria-label={t(menuOpen ? "Close navigation menu" : "Open menu")} aria-expanded={menuOpen}><Menu size={20} /></button>
          <div className="mobile-brand-row"><div className="mobile-brand-mark"><img src="/icons/mine-logo.png" alt="" /></div><span><strong>Mine</strong><small>{authUser?.offline ? t("Offline account") : authUser ? t("Personal account") : t("Local demo")}</small></span></div>
            <div className="breadcrumbs"><span>Mine</span><span className="crumb-slash">/</span><strong>{t(activePage)}</strong></div>
          <div className="top-actions">
            <button className="icon-button mobile-settings" onClick={() => setActivePage("Settings")} aria-label={t("Settings")}><Settings size={20}/></button>
            <label className="language-control"><span className="visually-hidden">{t("Language")}</span><select aria-label={t("Language")} value={language} onChange={(event) => setLanguage(event.target.value)}><option value="en">English</option><option value="am">አማርኛ</option></select></label>
            <div className="local-badge"><span /> {authUser?.offline ? t("Offline account") : authUser ? t("Email account") : t("Local demo")}</div>
            <button className="icon-button notification-button" aria-label={t("Notifications")} onClick={() => notify("You're all caught up.")}><Bell size={18} /></button>
            <button className="icon-button theme-toggle" aria-label={t("Toggle theme")} onClick={() => setDarkMode(!darkMode)}>{darkMode ? <Sun size={18} /> : <Moon size={18} />}</button>
            <button className="auth-button" onClick={() => authUser ? signOut() : (setAuthMode("signup"), setAuthDialog(true))}>{authLoading ? "…" : authUser ? t("Sign out") : t("Create account")}</button>
          </div>
        </header>

        <div className="page-content" data-page={activePage}>
          <div className="page-heading">
            <div>
              <p className="eyebrow">{t("YOUR FINANCES")}</p>
              <h1>{t(titleMap[activePage]?.[0] || activePage)}</h1>
              <p className="page-subtitle">{t(titleMap[activePage]?.[1] || "")}</p>
            </div>
            {(activePage === "Dashboard" || activePage === "Transactions") && <button className="button button-primary" onClick={() => setImportOpen(true)}><Plus size={17} /> {t("Import SMS")}</button>}
          </div>
          {transactions.some((item) => item.demo) && <div className="demo-banner"><span className="demo-dot" /><strong>{t("Demo data")}</strong><span>{t("Sample transactions are shown to help you explore. Import your SMS to see your own financial picture.")}</span><button onClick={() => setActivePage("Settings")}>{t("Learn more")} <ArrowRight size={13} /></button></div>}

          {activePage === "Dashboard" && <Dashboard transactions={displayTransactions} balances={metrics.balances} dateRange={dateRange} setDateRange={setDateRange} onNavigate={setActivePage} onSelect={setSelected} onImport={() => setImportOpen(true)} hidden={hideAmounts} onToggleHidden={toggleHideAmounts} />}
          {activePage === "Dashboard" && <button className="planning-shortcut" onClick={() => setActivePage("Debts & limits")}><HandCoins size={20}/><span><strong>Debts & spending limits</strong><small>Repayments, reminders and spending alerts</small></span><ChevronRight size={19}/></button>}
          {activePage === "Dashboard" && walletSelection.pending.length > 0 && <button className="wallet-review-link" onClick={() => setActivePage("All accounts")}><Wallet size={18}/><span>{t("Review detected wallets")} · {walletSelection.pending.length}</span><ChevronRight size={17}/></button>}
          {activePage === "Dashboard" && (missingProviders.length > 0 || walletSelection.discovered.some(item => !item.displayNumber) || (realTransactions.length > 0 && walletSelection.confirmed.some(item => !item.displayNumber))) &&
            <button className="wallet-review-link" onClick={() => setActivePage("All accounts")}><Wallet size={18}/><span>{t("Add missing account numbers")}</span><ChevronRight size={17}/></button>}
          {activePage === "Transactions" && <TransactionsPage items={filteredTransactions} people={personGroups} onOpenPerson={person => openPerson(person, "Transactions")} search={search} setSearch={setSearch} filter={filter} setFilter={setFilter} onSelect={setSelected} onImport={() => setImportOpen(true)} onRefresh={Capacitor.isNativePlatform() ? refreshSmsHistory : undefined} refreshing={refreshingSms} />}
          {activePage === "People" && <PeoplePage items={displayTransactions} query={personSearch} setQuery={setPersonSearch} onSelect={setSelected} person={personDetail} setPerson={closePersonDetail} returnLabel={personReturn.current?.page || "People"} onAssignPerson={(ids, name, separate, merge, preserveManualGroup) => {
            const selectedIds = new Set(ids);
            const groupId = separate ? globalThis.crypto?.randomUUID?.() || `group-${Date.now()}-${Math.random()}` : undefined;
            persist(transactions.map(item => selectedIds.has(item.id) ? { ...item, personOverride: name || undefined, personGroupId: separate ? groupId : merge ? undefined : preserveManualGroup ? item.personGroupId : undefined } : item));
            closePersonDetail(null);
            notify("People grouping updated.");
          }} />}
          {activePage === "Calendar" && <CalendarPage items={displayTransactions} month={month} setMonth={setMonth} selectedDay={selectedDay} setSelectedDay={setSelectedDay} onSelect={setSelected} />}
          {activePage === "Analytics" && <AnalyticsPage items={displayTransactions} people={personGroups} onOpenPerson={person => openPerson(person, "Analytics")} dateRange={dateRange} setDateRange={setDateRange} onRefresh={Capacitor.isNativePlatform() ? refreshSmsHistory : undefined} refreshing={refreshingSms} />}
          <FinancialPlanning key={`${authUser?.id || "guest"}:${planningResetKey}`} scope={authUser?.id || "guest"} active={activePage === "Debts & limits"} transactions={displayTransactions} onOpenLimits={() => setActivePage("Debts & limits")} />
          {activePage === "All accounts" && <WalletsPage balances={metrics.balances} selection={walletSelection} savedAccounts={accountDetails} onDecision={decideWallet} hidden={hideAmounts} onToggleHidden={toggleHideAmounts} onAddAccount={(provider, account) => setWalletEditor({ provider, account })} onRemoveAccount={id => persistAccountDetails(accountDetails.filter(item => item.id !== id))} missingProviders={missingProviders} onReviewBalance={(provider, account) => setBalanceEditor({ provider, account })} />}
          {activePage === "Owner console" && authUser?.role === "owner" && <OwnerConsole />}
          {activePage === "Owner console" && authUser?.role !== "owner" && <EmptyPanel title="Owner sign-in required" detail="Sign in with the configured owner email to open the management console." />}
          {activePage === "Settings" && <SettingsPage darkMode={darkMode} setDarkMode={setDarkMode} authUser={authUser} privacyBusy={privacyBusy} onPrivacyChange={updatePrivacySettings} onClear={() => { saveLocalPreference("mine.autoSmsPaused", "yes"); clearLocalAccountData(authUser?.id, Boolean(authUser?.id)); void clearScopeDatabase(authUser?.id).catch(() => {}); setTransactions([]); setAccountDetails([]); setWalletDecisions({}); setBalanceOverrides({}); bumpPlanningResetKey(); void syncDebtReminders([], false, getTodayAddis(), authUser?.id || "guest").catch(() => {}); notify("Transaction history, account details, and category rules deleted from this browser."); }} onReset={() => { if (!window.confirm(t("Replace current history with sample demo transactions?"))) return; saveLocalPreference("mine.autoSmsPaused", "yes"); persist(DEMO_TRANSACTIONS); setBalanceOverrides({}); persistAccountDetails([]); notify("Demo data restored."); }} />}
        </div>
      </main>

      <nav className="mobile-tab-bar" aria-label={t("Primary navigation")}>
        {mobileNavigation.map(({ name, label, icon: Icon }) => (
          <button key={name} className={`mobile-tab${activePage === name ? " active" : ""}`} aria-current={activePage === name ? "page" : undefined} onClick={() => setActivePage(name)}>
            <Icon size={21} strokeWidth={1.8} /><span>{t(label)}</span>
          </button>
        ))}
      </nav>

      {balanceEditor && editingBalance && <WalletBalanceDialog provider={editingBalance.provider} account={editingBalance.account} balance={editingBalance.balance}
        manual={editingBalance.manualBalance} hasCorrection={Boolean(balanceOverrides[walletKey(balanceEditor.provider, balanceEditor.account)])}
        hasSource={Boolean(editingBalance.sourceId && transactions.some(item => item.id === editingBalance.sourceId))}
        onClose={() => setBalanceEditor(null)} onSave={amount => updateBalanceOverride(balanceEditor.provider, balanceEditor.account, amount)}
        onReset={() => updateBalanceOverride(balanceEditor.provider, balanceEditor.account, null)}
        onSource={() => { const item = transactions.find(tx => tx.id === editingBalance.sourceId); if (item) { setBalanceEditor(null); setSelected(item); } }} />}
      {walletEditor && <WalletSetupDialog provider={walletEditor.provider} account={walletEditor.account} saved={accountDetails}
        unidentifiedProviders={[...walletSelection.candidates.filter(item => !item.account).map(item => item.provider),
          ...accountDetails.filter(item => item.useUnidentifiedBalance).map(item => item.provider)]}
        onClose={() => setWalletEditor(null)} onSave={saveManualWallet} />}
      {importOpen && <ImportDialog smsText={smsText} setSmsText={setSmsText} onClose={() => setImportOpen(false)} onImport={importMessages} fileRef={fileRef} authUser={authUser} onReport={submitParserReport} />}
      {authDialog && <AuthDialog initialMode={authMode} resetToken={resetToken} googleSignInEnabled={Boolean(import.meta.env.VITE_GOOGLE_CLIENT_ID) && !Capacitor.isNativePlatform()} onGoogleSignIn={completeGoogleAuth} onClose={closeAuthDialog} onSubmit={completeAuth} onModeChange={setAuthMode} />}
      {smsOnboardingOpen && <div className="modal-backdrop sms-onboarding-backdrop">
        <section className="modal sms-onboarding" role="dialog" aria-modal="true" aria-labelledby="sms-onboarding-title">
          {smsOnboardingStep === 1 ? <>
            <div className="sms-onboarding-logo"><img src="/icons/mine-logo.png" alt="" /></div>
            <p className="sms-onboarding-eyebrow">{t("Welcome to Mine")}</p>
            <h2 id="sms-onboarding-title">{t("One clear view of your money")}</h2>
            <p>{t("Mine turns financial SMS from Ethiopian banks and mobile-money services into a private, searchable transaction history. You stay in control of what is imported.")}</p>
            <div className="sms-onboarding-benefits">
              <span><Check size={16} />{t("Automatically organize bank messages")}</span>
              <span><Check size={16} />{t("Track money in, money out, and balances")}</span>
              <span><ShieldCheck size={16} />{t("SMS stays on this device and is never uploaded")}</span>
            </div>
            <button className="button button-primary sms-onboarding-primary" onClick={() => setSmsOnboardingStep(2)}>{t("Continue")} <ArrowRight size={16} /></button>
          </> : <>
            <div className="sms-onboarding-icon"><CloudUpload size={26} /></div>
            <p className="sms-onboarding-eyebrow">{t("Optional import permission")}</p>
            <h2 id="sms-onboarding-title">{t("Let Mine read financial SMS?")}</h2>
            <p>{t("Allow SMS access so Mine can find CBE, Telebirr, Abyssinia, and supported bank messages already on this phone. Mine filters and parses them on the device; message content is not sent to the server.")}</p>
            <div className="sms-onboarding-note"><LockKeyhole size={18} /><span>{t("You can deny this and continue with manual paste or file import. Android may ask for permission again in system settings.")}</span></div>
            {smsOnboardingError && <p className="form-error" role="alert">{smsOnboardingError}</p>}
            <button className="button button-primary sms-onboarding-primary" disabled={smsOnboardingBusy} onClick={allowSmsImport}>{smsOnboardingBusy ? t("Reading SMS…") : t("Allow SMS import")} <ArrowRight size={16} /></button>
            <button className="sms-onboarding-later" disabled={smsOnboardingBusy} onClick={() => finishSmsOnboarding(true)}>{t("Not now")}</button>
          </>}
        </section>
      </div>}
      {selected && <TransactionDialog item={selected} onClose={closeSelected} onCategory={updateCategory} />}
      {notice && <div className="toast"><Check size={17} />{t(notice)}<button onClick={() => setNotice("")} aria-label={t("Dismiss")}><X size={15} /></button></div>}
      <input ref={fileRef} type="file" accept=".txt,.csv,text/plain,text/csv" className="visually-hidden" onChange={(event) => importFile(event.target.files?.[0])} />
    </div>
  );
}

function Dashboard({ transactions, balances, dateRange, setDateRange, onNavigate, onSelect, onImport, hidden, onToggleHidden }: DashboardProps) {
  const t = useTranslate();
  const mobilePeriodTransactions = filterTransactionsByPeriod(transactions, dateRange);
  const mobileIncome = mobilePeriodTransactions.filter((item) => item.type === "in" && !item.isOwnTransfer).reduce((sum, item) => sum + cashFlowAmount(item), 0);
  const mobileExpense = mobilePeriodTransactions.filter((item) => item.type === "out" && !item.isOwnTransfer).reduce((sum, item) => sum + cashFlowAmount(item), 0);
  const periodTransactions = filterTransactionsByPeriod(transactions, dateRange);
  const periodFinancialTransactions = periodTransactions.filter((item) => !item.isOwnTransfer);
  const income = periodFinancialTransactions.filter((item) => item.type === "in").reduce((sum, item) => sum + cashFlowAmount(item), 0);
  const expense = periodFinancialTransactions.filter((item) => item.type === "out").reduce((sum, item) => sum + cashFlowAmount(item), 0);
  const max = Math.max(income, expense, 1);
  const recent = [...transactions].sort((a, b) => {
    const dateOrder = String(b.date || "").localeCompare(String(a.date || ""));
    return dateOrder || String(b.time || "").localeCompare(String(a.time || ""));
  }).slice(0, 5);
  const categories = periodTransactions.filter((item) => item.type === "out" && !item.isOwnTransfer).reduce((result, item) => {
    result[item.category || "Other"] = (result[item.category || "Other"] || 0) + cashFlowAmount(item);
    return result;
  }, {} as Record<string, number>);
  const topCategories = numericEntries(categories).sort((a, b) => b[1] - a[1]).slice(0, 4);
  return <>
    <section className="mobile-overview" aria-label={t("Financial overview")}>
      <div className="mobile-home-heading"><div><p>{t("YOUR FINANCES")}</p><h1>{t("Dashboard")}</h1></div></div>
      <article className="mobile-wallet-summary">
        <div className="mobile-card-top">
          <span className="mobile-card-brand"><Wallet size={18}/> {t("Total balances")}</span>
          <button className="mobile-card-eye" onClick={onToggleHidden} aria-label={t(hidden ? "Show balances" : "Hide balances")} aria-pressed={hidden}>{hidden ? <EyeOff size={20}/> : <Eye size={20}/>}</button>
        </div>
        <div className="mobile-wallet-heading"><div><strong>{balances.accounts.length ? money(balances.total) : t("Not available")}</strong></div></div>
        <div className="mobile-hero-footer"><span>{balances.accounts.length} · {t("Wallets")}</span><button onClick={() => onNavigate("All accounts")}>{t("Wallets")} <ChevronRight size={16}/></button></div>
      </article>
      <div className="mobile-quick-actions">
        <button onClick={onImport}><CloudUpload size={19}/>{t("Import SMS")}</button>
        <button onClick={() => onNavigate("Analytics")}><BarChart3 size={19}/>{t("Analytics")}</button>
      </div>
      <section className="mobile-period-card">
        <div className="mobile-section-heading"><h2>{t("Cash flow")}</h2>
          <ReportingPeriodPicker dateRange={dateRange} setDateRange={setDateRange} className="mobile-period-picker" />
        </div>
        <div className="mobile-period-flow">
          <div><span><ArrowDownLeft size={17}/>{t("Money in")}</span><strong>{money(mobileIncome)}</strong></div>
          <div><span><ArrowUpRight size={17}/>{t("Money out")}</span><strong>{money(mobileExpense)}</strong></div>
        </div>
        <div className="mobile-period-net"><span>{t("Net")}</span><strong className={mobileIncome - mobileExpense >= 0 ? "positive-text" : "negative-text"}>{money(mobileIncome - mobileExpense)}</strong></div>
      </section>
      <section className="mobile-recent">
        <div className="mobile-section-heading"><h2>{t("Recent transactions")}</h2><button onClick={() => onNavigate("Transactions")}>{t("View all")} <ChevronRight size={16}/></button></div>
        {recent.length ? <TransactionRows items={recent} onSelect={onSelect}/> : <EmptyState title="Nothing here yet" detail="Import SMS to start your history." action={onImport}/>}
      </section>
    </section>
    <section className="dashboard-balance-hero" aria-label={t("Total balances")}>
      <div className="hero-content">
        <div className="hero-label"><span className="hero-wallet-icon"><Wallet size={18} /></span>{t("Total balances")}</div>
        <strong className="hero-balance">{balances.accounts.length ? money(balances.total) : t("Not available")}</strong>
        <p>{t(balances.accounts.length ? "Latest SMS-confirmed balances" : "Import a balance SMS")}</p>
      </div>
      <button className="hero-wallet-button" onClick={() => onNavigate("All accounts")}>{t("All accounts")} <ArrowRight size={16} /></button>
    </section>
    <section className="metric-grid dashboard-metrics">
      <MetricCard label="Money in" value={money(income)} trend={dateRange} icon={ArrowDownLeft} tone="green" />
      <MetricCard label="Money out" value={money(expense)} trend={dateRange} icon={ArrowUpRight} tone="orange" />
      <MetricCard label="Net cash flow" value={money(income - expense)} trend={`${periodTransactions.length} transactions`} icon={BarChart3} tone="purple" />
    </section>
    <section className="dashboard-grid">
      <div className="panel cashflow-panel">
        <div className="panel-heading"><div><h2>{t("Cash flow")}</h2><p>{t("Income and expenses across your activity")}</p></div><ReportingPeriodPicker dateRange={dateRange} setDateRange={setDateRange} className="desktop-period-picker" /></div>
        <div className="cashflow-totals"><div><span className="legend-dot income-dot" />{t("Money in")} <strong>{money(income)}</strong></div><div><span className="legend-dot expense-dot" />{t("Money out")} <strong>{money(expense)}</strong></div></div>
        <div className="cashflow-bars" aria-label={t("Income and expense comparison")}>
          {[{ name: "Income", value: income, tone: "income" }, { name: "Expenses", value: expense, tone: "expense" }].map((item) => <div className="bar-row" key={item.name}><span>{t(item.name)}</span><div className="bar-track"><div className={`bar-fill ${item.tone}`} style={{ width: `${Math.max((item.value / max) * 100, item.value ? 8 : 0)}%` }} /></div><strong>{Math.round(item.value / max * 100)}%</strong></div>)}
        </div>
        <div className="cashflow-note"><span className="note-icon"><ArrowRight size={14} /></span><span>{t("Your net cash flow is")} <strong>{money(income - expense)}</strong> {t("across the records shown.")}</span></div>
      </div>
      <div className="panel spending-panel">
        <div className="panel-heading"><div><h2>{t("Money out by category")}</h2><p>{t("By category")}</p></div><button className="icon-button small-icon" onClick={() => onNavigate("Analytics")} aria-label={t("See analytics")}><ArrowRight size={17} /></button></div>
        {topCategories.length ? <div className="category-list">{topCategories.map(([name, value], index) => <div className="category-row" key={name}><span className={`category-icon category-${index}`}><CategoryIcon name={name} /></span><span className="category-name">{t(name)}<small>{Math.round(value / Math.max(expense, 1) * 100)}% {t("of spending")}</small></span><strong>{money(value)}</strong></div>)}</div> : <EmptyState title="No spending yet" detail="Imported expenses will appear here." />}
        <button className="panel-link" onClick={() => onNavigate("Analytics")}>{t("View full analytics")} <ArrowRight size={14} /></button>
      </div>
      <div className="panel recent-panel">
        <div className="panel-heading"><div><h2>{t("Recent transactions")}</h2><p>{t("Your latest money movements")}</p></div><button className="panel-link inline-link" onClick={() => onNavigate("Transactions")}>{t("View all")} <ArrowRight size={14} /></button></div>
        {recent.length ? <TransactionRows items={recent} onSelect={onSelect} /> : <EmptyState title="Nothing here yet" detail="Import SMS to start your history." />}
      </div>
    </section>
  </>;
}

function ReportingPeriodPicker({ dateRange, setDateRange, className = "" }: { dateRange: string; setDateRange: SetString; className?: string }) {
  const t = useTranslate();
  const id = useId();
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const periods = ["Today", "This week", "This month", "This quarter", "This year"];

  useEffect(() => {
    if (!open) return undefined;
    const closeOutside = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setOpen(false);
      triggerRef.current?.focus();
    };
    document.addEventListener("pointerdown", closeOutside);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("pointerdown", closeOutside);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [open]);

  return <div className={`reporting-period-picker${open ? " is-open" : ""} ${className}`} ref={rootRef}>
    <button ref={triggerRef} type="button" className="select-button period-selector period-picker-trigger"
      aria-label={`${t("Reporting period")}: ${t(dateRange)}`} aria-expanded={open} aria-controls={id} onClick={() => setOpen(value => !value)}>
      <span>{t(dateRange)}</span><ChevronDown size={15} aria-hidden="true" />
    </button>
    {open && <div className="period-picker-options" id={id} role="group" aria-label={t("Reporting period")}>
      {periods.map(period => <button type="button" key={period} aria-pressed={dateRange === period}
        onClick={() => { setDateRange(period); setOpen(false); triggerRef.current?.focus(); }}>
        <span>{t(period)}</span>{dateRange === period && <Check size={16} aria-hidden="true" />}
      </button>)}
    </div>}
  </div>;
}

function MetricCard({ label, value, trend, icon: Icon, tone }: MetricProps) {
  const t = useTranslate();
  const trendText = trend.endsWith(" transactions")
    ? `${trend.slice(0, -" transactions".length)} ${t("transactions")}`
    : t(trend);
  return <div className={`metric-card${label === "Total balances" ? " balance-card" : ""}`}><div className="metric-top"><span className="metric-label">{t(label)}</span><span className={`metric-icon ${tone}`}><Icon size={17} /></span></div><div className="metric-value">{value}</div><div className="metric-foot"><span>{trendText}</span><span className={`metric-indicator ${tone}`}><span /></span></div></div>;
}

function readDisplayNumber(key: string, fallback: number) {
  try {
    const value = Number(window.localStorage.getItem(key));
    return Number.isSafeInteger(value) && value > 0 ? value : fallback;
  } catch { return fallback; }
}

function useListPaging(total: number, query: string, key: string, initialSize: number, enabled = true) {
  const sizeKey = `mine.display.${key}.size`;
  const pageKey = `mine.display.${key}.page`;
  const restoreKey = `mine.display.${key}.restore`;
  const [pageSize, setPageSize] = useState(() => enabled ? readDisplayNumber(sizeKey, initialSize) : initialSize);
  const [page, setPage] = useState(() => enabled ? readDisplayNumber(pageKey, 1) - 1 : 0);
  const previousQuery = useRef(query);
  const restorePage = useRef(readDisplayNumber(restoreKey, page + 1) - 1);
  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  useEffect(() => {
    if (!enabled) return;
    try { window.localStorage.setItem(sizeKey, String(pageSize)); } catch { /* Display preferences are optional. */ }
  }, [enabled, pageSize, sizeKey]);
  useEffect(() => {
    if (!enabled) return;
    try { window.localStorage.setItem(pageKey, String(page + 1)); } catch { /* Display preferences are optional. */ }
  }, [enabled, page, pageKey]);
  useEffect(() => {
    if (!enabled) return;
    const transition = transitionListPage(previousQuery.current, query, page, restorePage.current, pageCount);
    restorePage.current = transition.restorePage;
    try { window.localStorage.setItem(restoreKey, String(transition.restorePage + 1)); } catch { /* Display preferences are optional. */ }
    if (transition.page !== page) setPage(transition.page);
    previousQuery.current = query;
  }, [enabled, query, page, pageCount, restoreKey]);
  return { page, setPage, pageSize, setPageSize, pageCount };
}

function RecordPagination({ total, page, pageCount, pageSize, onPage, onPageSize }: {
  total: number; page: number; pageCount: number; pageSize: number;
  onPage: (page: number) => void; onPageSize: (size: number) => void;
}) {
  const t = useTranslate();
  const [draft, setDraft] = useState(String(pageSize));
  useEffect(() => setDraft(String(pageSize)), [pageSize]);
  const commitSize = () => {
    const next = Number(draft);
    if (Number.isSafeInteger(next) && next > 0) onPageSize(next);
    else setDraft(String(pageSize));
  };
  const first = total ? page * pageSize + 1 : 0;
  const last = Math.min(total, (page + 1) * pageSize);
  return <div className="record-pagination">
    <label>{t("Records per page")}<input type="number" min="1" step="1" value={draft} aria-label={t("Records per page")}
      onChange={event => setDraft(event.target.value)} onBlur={commitSize}
      onKeyDown={event => { if (event.key === "Enter") { commitSize(); event.currentTarget.blur(); } }}/></label>
    <span className="record-range">{t("Showing")} {first}–{last} {t("of")} {total}</span>
    <div className="record-page-actions">
      <button type="button" className="button button-secondary" disabled={page <= 0} onClick={() => onPage(page - 1)}>{t("Previous")}</button>
      <span>{t("Page")} {page + 1} {t("of")} {pageCount}</span>
      <button type="button" className="button button-secondary" disabled={page + 1 >= pageCount} onClick={() => onPage(page + 1)}>{t("Next")}</button>
    </div>
  </div>;
}
function TransactionsPage({ items, people, onOpenPerson, search, setSearch, filter, setFilter, onSelect, onImport, onRefresh, refreshing }: TransactionsProps) {
  const t = useTranslate();
  const [mobile, setMobile] = useState(() => window.matchMedia("(max-width:760px)").matches);
  useEffect(() => {
    const media = window.matchMedia("(max-width:760px)");
    const update = () => setMobile(media.matches);
    media.addEventListener("change", update);
    update();
    return () => media.removeEventListener("change", update);
  }, []);
  const { language } = useContext(LanguageContext);
  const [provider, setProvider] = useState("All providers");
  const [sort, setSort] = useState<TransactionSort>("date-desc");
  const [exactAmount, setExactAmount] = useState("");
  const [showFilters, setShowFilters] = useState(false);
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [period, setPeriod] = useState<ViewPeriod>("All");
  const [anchor, setAnchor] = useState(() => items.map(item => item.date?.slice(0,10)).filter((date): date is string => Boolean(date && /^\d{4}-\d{2}-\d{2}$/.test(date))).sort().at(-1) || getTodayAddis());
  const resetFilters = () => { setSearch(""); setFilter("All"); setProvider("All providers"); setSort("date-desc"); setExactAmount(""); setDateFrom(""); setDateTo(""); setPeriod("All"); };
  const hasFilters = Boolean(search || filter !== "All" || provider !== "All providers" || sort !== "date-desc" || exactAmount || dateFrom || dateTo || period !== "All");
  const bounds = periodBounds(anchor, period);
  const movePeriod = (step: number) => {
    const d = new Date(anchor + "T12:00:00Z");
    if (period === "Week") d.setUTCDate(d.getUTCDate() + step * 7);
    else { d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() + step * (period === "Year" ? 12 : period === "Quarter" ? 3 : 1)); }
    setAnchor(d.toISOString().slice(0,10));
  };
  const results = useMemo(() => sortTransactions(items.filter((item) => (
    (period === "All" || (item.date >= bounds.start && item.date <= bounds.end))
    && (provider === "All providers" || item.provider === provider)
    && (!dateFrom || (item.date || "") >= dateFrom)
    && (!dateTo || (item.date || "") <= dateTo)
    && exactAmountMatches(item.amount, exactAmount)
  )), sort), [items, period, bounds.start, bounds.end, provider, dateFrom, dateTo, exactAmount, sort]);
  const peopleByTransactionId = useMemo(() => new Map(people.flatMap(group => group.items.map(item => [item.id, group] as const))), [people]);
  const peopleByName = useMemo(() => {
    const index = new Map<string, PersonGroup | null>();
    for (const group of people) {
      const names = new Set([group.name, ...(group.aliasNames || []), ...group.items.map(item => item.person || (item.type === "in" ? item.sender : item.receiver) || "")]);
      for (const name of names) {
        const key = contactGroupKey(name);
        if (!key) continue;
        if (!index.has(key)) index.set(key, group);
        else {
          const existing = index.get(key);
          if (!existing || existing.key !== group.key) index.set(key, null);
        }
      }
    }
    return index;
  }, [people]);
  const personFor = (item: Transaction) => {
    const exact = peopleByTransactionId.get(item.id);
    if (exact) return exact;
    const name = item.personOverride || item.person || (item.type === "in" ? item.sender : item.receiver) || "";
    return peopleByName.get(contactGroupKey(name)) || undefined;
  };
  if (showFilters) return <section className="figma-filter-screen" aria-label={t("Filter transactions")}>
    <header className="figma-screen-top"><button className="figma-back" onClick={() => setShowFilters(false)}><ChevronLeft size={18}/>{t("Transactions")}</button><button className="figma-reset" onClick={() => { setFilter("All"); setProvider("All providers"); setSort("date-desc"); setExactAmount(""); setDateFrom(""); setDateTo(""); setPeriod("All"); }}>{t("Reset filters")}</button></header>
    <p className="figma-eyebrow">{t("MONEY HISTORY")}</p><h2>{t("Filters")}</h2><p className="figma-screen-subtitle">{t("Choose a provider, period, or amount to narrow your transactions.")}</p>
    <div className="figma-filter-card"><div className="figma-filter-fields">
      <label>{t("Transaction type")}<select value={filter} onChange={e => setFilter(e.target.value)}><option value="All">{t("All")}</option><option value="Money in">{t("Money in")}</option><option value="Money out">{t("Money out")}</option></select></label>
      <label>{t("Provider")}<select value={provider} onChange={e => setProvider(e.target.value)}><option value="All providers">{t("All providers")}</option>{PROVIDERS.map(name => <option key={name} value={name}>{t(name)}</option>)}</select></label>
      <label>{t("Period")}<select value={period} onChange={e => setPeriod(e.target.value as ViewPeriod)}>{(["All","Week","Month","Quarter","Year"] as ViewPeriod[]).map(p => <option key={p} value={p}>{t(p)}</option>)}</select></label>
      <label>{t("Sort by")}<select value={sort} onChange={e => setSort(e.target.value as TransactionSort)}><option value="date-desc">{t("Newest first")}</option><option value="date-asc">{t("Oldest first")}</option><option value="amount-desc">{t("Highest amount")}</option><option value="amount-asc">{t("Lowest amount")}</option></select></label>
      <label>{t("Exact amount")}<input inputMode="decimal" value={exactAmount} onChange={e => setExactAmount(e.target.value)} placeholder="ETB 0.00"/></label>
      <label>{t("From date")}<input type="date" value={dateFrom} onChange={e => setDateFrom(e.target.value)}/></label>
      <label>{t("To date")}<input type="date" value={dateTo} onChange={e => setDateTo(e.target.value)}/></label>
    </div>{period !== "All" && <div className="filter-period"><button onClick={() => movePeriod(-1)} aria-label={t("Previous period")}><ChevronLeft size={17}/></button><span>{prettyDate(bounds.start, language)} – {prettyDate(bounds.end, language)}</span><button onClick={() => movePeriod(1)} aria-label={t("Next period")}><ChevronRight size={17}/></button></div>}</div>
    <button className="button button-primary figma-filter-done" onClick={() => setShowFilters(false)}>{t("Show")} {results.length} {t("transactions")}</button>
  </section>;
  return <section className="panel full-panel transaction-page" id="transaction-history-start">
    <div className="transaction-tools">
      <div className="transaction-tool-row"><div className="search-field"><Search size={17}/><input value={search} onChange={e => setSearch(e.target.value)} placeholder={t("Search name, amount or reason")} aria-label={t("Search transactions")}/>{search && <button onClick={() => setSearch("")} aria-label={t("Clear search")}><X size={16}/></button>}</div>
        <button className={"filter-button" + (showFilters ? " active" : "")} aria-expanded={showFilters} onClick={() => setShowFilters(!showFilters)}><Filter size={17}/>{t("Filters")}</button></div>
      {showFilters && <div className="transaction-filter-panel">
        <div className="filter-panel-heading"><strong>{t("Filter and sort")}</strong><button onClick={() => { setFilter("All"); setProvider("All providers"); setSort("date-desc"); setExactAmount(""); setDateFrom(""); setDateTo(""); setPeriod("All"); }}>{t("Reset filters")}</button></div>
        <div className="filter-fields">
          <label>{t("Sort by")}<select value={sort} onChange={e => setSort(e.target.value as TransactionSort)}><option value="date-desc">{t("Newest first")}</option><option value="date-asc">{t("Oldest first")}</option><option value="amount-desc">{t("Highest amount")}</option><option value="amount-asc">{t("Lowest amount")}</option></select></label>
          <label>{t("Transaction type")}<select value={filter} onChange={e => setFilter(e.target.value)}><option value="All">{t("All")}</option><option value="Money in">{t("Money in")}</option><option value="Money out">{t("Money out")}</option></select></label>
          <label>{t("Provider")}<select value={provider} onChange={e => setProvider(e.target.value)}><option value="All providers">{t("All providers")}</option>{PROVIDERS.map(name => <option key={name} value={name}>{t(name)}</option>)}</select></label>
          <label>{t("Exact amount")}<input inputMode="decimal" value={exactAmount} onChange={e => setExactAmount(e.target.value)} placeholder="ETB 0.00"/></label>
          <label>{t("Period")}<select value={period} onChange={e => setPeriod(e.target.value as ViewPeriod)}>{(["All","Week","Month","Quarter","Year"] as ViewPeriod[]).map(p => <option key={p} value={p}>{t(p)}</option>)}</select></label>
          <label>{t("From date")}<input type="date" value={dateFrom} onChange={e => setDateFrom(e.target.value)}/></label>
          <label>{t("To date")}<input type="date" value={dateTo} onChange={e => setDateTo(e.target.value)}/></label>
        </div>
        {period !== "All" && <div className="filter-period"><button onClick={() => movePeriod(-1)} aria-label={t("Previous period")}><ChevronLeft size={17}/></button><span>{prettyDate(bounds.start, language)} – {prettyDate(bounds.end, language)}</span><button onClick={() => movePeriod(1)} aria-label={t("Next period")}><ChevronRight size={17}/></button></div>}
        <button className="button button-primary" onClick={() => setShowFilters(false)}>{t("Done")}</button>
      </div>}
    </div>
    <div className="table-summary"><span><strong>{results.length}</strong> {t("transactions")}</span><div className="transaction-summary-actions">{hasFilters && <button className="transaction-refresh" onClick={resetFilters}>{t("Clear filters")}</button>}{onRefresh && <button className="transaction-refresh" disabled={refreshing} onClick={() => { resetFilters(); onRefresh(); }}><RefreshCw size={15}/>{refreshing ? t("Refreshing…") : t("Refresh SMS")}</button>}</div></div>
    {results.length ? mobile ? <TransactionRows items={results} onSelect={onSelect} search={search} pageKey="transactions" groupByDate personFor={personFor} onOpenPerson={onOpenPerson}/> : <TransactionTable items={results} onSelect={onSelect} search={search} pageKey="transactions" personFor={personFor} onOpenPerson={onOpenPerson}/> : <EmptyState title="No transactions found" detail={search ? "Try a different search or filter." : "Import a bank SMS to start organizing your money."} action={onImport} />}
  </section>;
}

function PeoplePage({ items, query, setQuery, onSelect, person, setPerson, returnLabel = "People", onAssignPerson }: PeopleProps) {
  const t = useTranslate();
  const { language } = useContext(LanguageContext);
  const [isDesktop, setIsDesktop] = useState(() => window.matchMedia("(min-width:960px)").matches);
  useEffect(() => {
    const media = window.matchMedia("(min-width:960px)");
    const update = () => setIsDesktop(media.matches);
    media.addEventListener("change", update);
    update();
    return () => media.removeEventListener("change", update);
  }, []);
  const people = useMemo(() => {
    const collator = new Intl.Collator(language === "am" ? "am-ET" : "en-ET", { sensitivity: "base", numeric: true });
    return searchConsolidatedPeople(items, query, (item) => [t(item.category || "Other"), t(transactionReason(item)), t(item.provider)])
      .sort((a, b) => collator.compare(a.name, b.name));
  }, [items, query, language, t]);
  const allPeople = useMemo(() => {
    const collator = new Intl.Collator(language === "am" ? "am-ET" : "en-ET", { sensitivity: "base", numeric: true });
    return searchConsolidatedPeople(items, "").sort((a, b) => collator.compare(a.name, b.name));
  }, [items, language]);
  const pagePeople = people;
  const selectedPerson = person ? people.find(entry => entry.key === person.key) || person : null;
  const readableAliases = (entry: PersonGroup) => [...new Set((entry.aliasNames || []).filter((alias) => contactSpellingKey(alias) !== contactSpellingKey(entry.name)))];
  const readableIdentifiers = (entry: PersonGroup) => [...new Set((entry.identifiers?.length ? entry.identifiers : entry.phone ? [entry.phone] : []).filter(Boolean))];
  useEffect(() => {
    if (!selectedPerson) return undefined;
    const onKeyDown = (event: KeyboardEvent) => { if (event.key === "Escape") setPerson(null); };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [selectedPerson, setPerson]);
  if (selectedPerson && !isDesktop) return <section className="figma-person-screen" aria-label={selectedPerson.name}>
    <header className="figma-screen-top"><button className="figma-back" onClick={() => setPerson(null)}><ChevronLeft size={18}/>{t(returnLabel)}</button><span className="figma-eyebrow">{t("PERSON HISTORY")}</span></header>
    <div className="figma-person-heading"><div className="figma-person-avatar">{selectedPerson.name.split(" ").map(part => part[0]).slice(0, 2).join("")}</div><div><h2>{selectedPerson.name}</h2><p>{selectedPerson.items.length} {t("transactions")} · {t("Across your wallets")}</p></div></div>
    {readableIdentifiers(selectedPerson).length > 0 && <p className="person-identifiers"><strong>{t("Numbers found in messages")}</strong><span>{readableIdentifiers(selectedPerson).join(" · ")}</span></p>}
    {readableAliases(selectedPerson).length > 0 && <p className="figma-person-alias">{t("Also known as")}: {readableAliases(selectedPerson).join(", ")}</p>}
    <PersonAssignment key={selectedPerson.key} group={selectedPerson} mergeTargets={allPeople} onAssign={onAssignPerson}/>
    <div className="figma-person-totals"><article><span>{t("Money received")}</span><strong className="positive-text">{money(selectedPerson.received)}</strong></article><article><span>{t("Money sent")}</span><strong className="negative-text">{money(selectedPerson.sent)}</strong></article></div>
    <section className="figma-person-identities"><div><strong>{t("Matched identities")}</strong><span>{t("Transactions with this name across providers")}</span></div><div className="figma-provider-matches">{[...new Set(selectedPerson.items.map(item => item.provider))].map(provider => <span className="figma-provider-match" key={provider}><ProviderLogo name={provider}/><span>{t(provider)}</span><small>{selectedPerson.items.filter(item => item.provider === provider).length}</small></span>)}</div></section>
    <section className="figma-person-activity"><div className="figma-section-head"><h3>{t("Transactions")}</h3><span>{selectedPerson.items.length}</span></div><TransactionRows items={selectedPerson.items} onSelect={onSelect} pageKey={`person-${selectedPerson.key}`}/></section>
  </section>;
  const threadContent = selectedPerson && (
    <>
      <header className="receipt-header">
        <div>
          <h2>{selectedPerson.name}</h2>
          {readableAliases(selectedPerson).length > 0 && (
            <div className="person-name-variants">
              <span>{t("Other name spellings")}</span>
              <div className="thread-aliases" aria-label={t("Other name spellings")}>
                {readableAliases(selectedPerson).map((alias) => <span className="thread-alias-badge" key={alias}>{alias}</span>)}
              </div>
            </div>
          )}
        </div>
        <button className="icon-button" onClick={() => setPerson(null)} aria-label={t("Close")}><X size={20}/></button>
      </header>
      <p className="muted-copy">{selectedPerson.items.length} {t("transactions")} · {t("Across your wallets")}</p>
      {readableIdentifiers(selectedPerson).length > 0 && <p className="person-identifiers"><strong>{t("Numbers found in messages")}</strong><span>{readableIdentifiers(selectedPerson).join(" · ")}</span></p>}
      <PersonAssignment key={selectedPerson.key} group={selectedPerson} mergeTargets={allPeople} onAssign={onAssignPerson}/>
      <div className="person-totals"><div><span>{t("Money received")}</span><strong className="positive-text">{money(selectedPerson.received)}</strong></div><div><span>{t("Money sent")}</span><strong>{money(selectedPerson.sent)}</strong></div></div>
      <TransactionRows items={selectedPerson.items} onSelect={onSelect}/>
    </>
  );
  return <>
    <div className="people-toolbar"><div className="search-field"><Search size={16} /><input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t("Search people or phone numbers...")} aria-label={t("Search people or phone numbers...")} />{query && <button type="button" onClick={() => setQuery("")} aria-label={t("Clear search")}><X size={15}/></button>}</div><span className="muted-copy">{people.length} {t("people found")}</span><p className="people-grouping-note">{t("Each person appears once. Counts include their transactions across banks and wallets.")}</p></div>
    <div className={`people-split-layout${selectedPerson && isDesktop ? " has-selection" : ""}`}>
      <div>
        {people.length ? <section className="people-grid">{pagePeople.map(entry => <button className={`panel person-card${selectedPerson?.key === entry.key ? " active-thread" : ""}`} key={entry.key} onClick={() => setPerson(entry)}>
          <div className="person-card-top">
            <div className="avatar person-avatar">{entry.name.split(" ").map((part: string) => part[0]).slice(0, 2).join("")}</div>
            <div className="person-card-identity">
              <h3>{entry.name}</h3>
              {entry.phone && <p>{entry.phone}</p>}
              <span className="thread-count-badge">{entry.items.length} {t("transactions")}</span>
            </div>
          </div>
          <div className="person-card-stats"><span>{t("Received")} <strong>{money(entry.received)}</strong></span><span>{t("Sent")} <strong>{money(entry.sent)}</strong></span></div>
        </button>)}</section> : <EmptyPanel title="No people found" detail="People identified in imported messages will appear here."/>}
      </div>
      {selectedPerson && isDesktop && <aside className="people-thread-pane" aria-label={selectedPerson.name}>{threadContent}</aside>}
    </div>
    {selectedPerson && !isDesktop && <div className="modal-backdrop" onMouseDown={e => { if (e.target === e.currentTarget) setPerson(null); }}><section className="modal person-detail" role="dialog" aria-modal="true" aria-label={selectedPerson.name}>{threadContent}</section></div>}
  </>;
}
function CalendarPage({ items, month, setMonth, selectedDay, setSelectedDay, onSelect }: CalendarProps) {
  const t = useTranslate();
  const { language } = useContext(LanguageContext);
  const dateLocale = language === "am" ? "am-ET-u-ca-gregory" : "en-ET";
  const year = month.getUTCFullYear();
  const monthIndex = month.getUTCMonth();
  const firstDay = new Date(Date.UTC(year, monthIndex, 1)).getUTCDay();
  const daysInMonth = new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate();
  const dayStats = useMemo(() => items.reduce((result, item) => {
    if (!item.date) return result;
    const date = item.date.slice(0, 10);
    if (!result[date]) result[date] = { income: 0, expense: 0, count: 0 };
    if (!item.isOwnTransfer) result[date][item.type === "in" ? "income" : "expense"] += cashFlowAmount(item);
    result[date].count += 1;
    return result;
  }, {} as Record<string, { income: number; expense: number; count: number }>), [items]);
  const cells = [...Array(firstDay).fill(null), ...Array.from({ length: daysInMonth }, (_, i) => i + 1)];
  while (cells.length % 7) cells.push(null);
  const selectedItems = items.filter((item) => item.date?.slice(0, 10) === selectedDay);
  const today = getTodayAddis();
  const changeMonth = (step: number) => {
    const next = new Date(Date.UTC(year, monthIndex + step, 15));
    const last = new Date(Date.UTC(next.getUTCFullYear(), next.getUTCMonth() + 1, 0)).getUTCDate();
    const day = Math.min(Number(selectedDay.slice(-2)) || 1, last);
    setMonth(next);
    setSelectedDay(next.toISOString().slice(0, 7) + "-" + String(day).padStart(2, "0"));
  };
  return <div className="calendar-layout"><section className="panel calendar-panel">
    <div className="calendar-heading"><div><h2>{month.toLocaleDateString(dateLocale, { month: "long", year: "numeric", timeZone: "UTC" })}</h2><p>{t("Income and expenses by day")}</p></div><div className="calendar-controls"><button className="button button-secondary today-button" onClick={() => { const todayDate = getTodayAddis(); const [todayYear, todayMonth] = todayDate.split("-").map(Number); setMonth(new Date(Date.UTC(todayYear, todayMonth - 1, 15))); setSelectedDay(todayDate); }}>{t("Today")}</button><button className="icon-button" onClick={() => changeMonth(-1)} aria-label={t("Previous month")}><ChevronLeft size={17} /></button><button className="icon-button" onClick={() => changeMonth(1)} aria-label={t("Next month")}><ChevronRight size={17} /></button></div></div>
    <div className="calendar-grid weekdays">{["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((day) => <div key={day}>{t(day)}</div>)}</div>
    <div className="calendar-grid">{cells.map((day, index) => {
      const date = day ? `${year}-${String(monthIndex + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}` : "";
      const stat = dayStats[date];
      return <button key={`${date}-${index}`} disabled={!day} aria-pressed={selectedDay === date} aria-label={date || undefined} onClick={() => setSelectedDay(date)} className={`calendar-cell${selectedDay === date ? " selected" : ""}${today === date ? " today" : ""}${stat ? " has-activity" : ""}`}>
        {day && <><span className="calendar-day-number">{day}</span>{stat && <span className="day-activity">{stat.income > 0 && <span className="day-in">+{shortMoney(stat.income)}</span>}{stat.expense > 0 && <span className="day-out">−{shortMoney(stat.expense)}</span>}</span>}</>}
      </button>;
    })}</div>
  </section><aside className="panel day-detail"><p className="eyebrow">{t("DAILY ACTIVITY")}</p><h2>{new Date(`${selectedDay}T12:00:00Z`).toLocaleDateString(dateLocale, { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" })}</h2>{dayStats[selectedDay] ? <><div className="day-summary"><div><span>{t("Money in")}</span><strong className="positive-text">{money(dayStats[selectedDay].income)}</strong></div><div><span>{t("Money out")}</span><strong>{money(dayStats[selectedDay].expense)}</strong></div><div><span>{t("Net flow")}</span><strong>{money(dayStats[selectedDay].income - dayStats[selectedDay].expense)}</strong></div></div><p className="day-count">{dayStats[selectedDay].count} {t("transactions")}</p><TransactionRows items={selectedItems} onSelect={onSelect} /></> : <EmptyState title="A quiet day" detail="No activity recorded for this date." />}</aside></div>;
}

function AnalyticsCategory({ group, index, totalOut, personFor, onOpenPerson }: { group: CategoryGroup; index: number; totalOut: number;
  personFor: (item: Transaction) => PersonGroup | undefined; onOpenPerson: (person: PersonGroup) => void }) {
  const t = useTranslate();
  const [open, setOpen] = useState(false);
  return <details className="analytic-category category-breakdown-row" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary><div className="category-breakdown-values"><span className="category-breakdown-name"><i className={"category-swatch swatch-" + index % 6}/>{t(group.name)}</span><strong>{group.incoming > 0 && <span className="positive-text">+{money(group.incoming)}</span>}{group.outgoing > 0 && <span className="negative-text">−{money(group.outgoing)}</span>}</strong></div>
      {group.outgoing > 0 && <div className="progress-track"><span style={{ width: group.outgoing / Math.max(totalOut, 1) * 100 + "%", background: "var(--swatch-" + index % 6 + ")" }} /></div>}
      <small>{group.entries.length} {t("transactions")}</small>
    </summary>
    {open && group.entries.map(({ item, amount }) => {
      const person = personFor(item);
      const party = item.person || item.receiver || item.sender || t(item.description || "Transaction");
      return <div className="analytics-category-item" key={item.id}><span>{person
        ? <button type="button" className="transaction-party-link analytics-party-link" onClick={() => onOpenPerson(person)}>{party}</button>
        : party}<small>{t(item.provider)} · {item.date}{group.name === "Bank fees" && !isStandaloneBankFee(item.original || "") ? " · " + t("Fee") : ""}</small></span><strong className={item.type === "in" ? "positive-text" : ""}>{item.type === "in" ? "+" : "−"}{money(amount)}</strong></div>;
    })}
  </details>;
}

function AnalyticsPage({ items, people, onOpenPerson, dateRange, setDateRange, onRefresh, refreshing }: AnalyticsProps) {
  const t = useTranslate();
  const { language } = useContext(LanguageContext);
  const today = getTodayAddis();
  const analytics = useMemo(() => buildAnalytics(items, dateRange, today), [items, dateRange, today]);
  const peopleByTransaction = useMemo(() => new Map(people.flatMap(person => person.items.map(item => [item.id, person] as const))), [people]);
  const personFor = (item: Transaction) => peopleByTransaction.get(item.id);
  const { totals, fees, feeTransactionCount, days, groups } = analytics;
  const max = Math.max(...days.flatMap(day => [day.income, day.expense]), 1);
  let ringPosition = 0;
  const ringStops = groups.filter(group => group.outgoing > 0).map((group, index) => {
    const start = ringPosition;
    ringPosition += group.outgoing / Math.max(totals.out, 1) * 100;
    return "var(--swatch-" + index % 6 + ") " + start + "% " + ringPosition + "%";
  });
  const refresh = () => { onRefresh?.(); };
  const dayLabel = (date: string) => new Intl.DateTimeFormat(language === "am" ? "am-ET-u-ca-gregory" : "en-ET", { weekday: "short", timeZone: "UTC" }).format(new Date(date + "T12:00:00Z"));
  return <>
    <section className="analytics-toolbar analytics-controls">
      <div className="analytics-control-heading"><strong>{t("Reporting period")}</strong><span>{t("Figures from your transactions")}</span></div>
      <div className="analytics-period" role="group" aria-label={t("Reporting period")}>
        {["Today", "This week", "This month", "This year"].map(period => <button key={period} aria-pressed={dateRange === period} onClick={() => setDateRange(period)}>{t(period)}</button>)}
      </div>
      {onRefresh && <button className="transaction-refresh analytics-refresh-button" disabled={refreshing} onClick={refresh}><RefreshCw size={15}/>{refreshing ? t("Refreshing…") : t("Refresh")}</button>}
    </section>
    <section className="analytics-metrics"><MetricCard label="Total income" value={money(totals.in)} trend={dateRange} icon={ArrowDownLeft} tone="green" /><MetricCard label="Total expenses" value={money(totals.out)} trend={dateRange} icon={ArrowUpRight} tone="orange" /><MetricCard label="Net cash flow" value={money(totals.in - totals.out)} trend="Income minus expenses" icon={BarChart3} tone="purple" /><MetricCard label="Transaction fees" value={money(fees)} trend={feeTransactionCount + " transactions"} icon={CreditCard} tone="blue" /></section>
    <div className="analytics-grid">
      <section className="panel weekly-chart"><div className="panel-heading"><div><h2>{t("Daily activity")}</h2><p>{t("Last 7 days · ETB")}</p></div><div className="chart-legend"><span><i className="income-dot" />{t("Money in")}</span><span><i className="expense-dot" />{t("Money out")}</span></div></div>
        <div className="column-chart">{days.map(day => <div className="chart-column-group" key={day.date}><div className="chart-columns"><div className="chart-column income-column" style={{ height: (day.income ? Math.max(day.income / max * 100, 8) : 0) + "%" }} title={t("Income") + " " + money(day.income)} /><div className="chart-column expense-column" style={{ height: (day.expense ? Math.max(day.expense / max * 100, 8) : 0) + "%" }} title={t("Expenses") + " " + money(day.expense)} /></div><span>{dayLabel(day.date)}</span></div>)}</div>
      </section>
      <section className="panel analytics-categories"><div className="panel-heading"><div><h2>{t("Transactions by category")}</h2><p>{t(dateRange)} · {t("Excludes own-account transfers")}</p></div></div>
        {totals.out > 0 && <div className="category-ring" style={{ background: "conic-gradient(" + ringStops.join(",") + ")" }} aria-hidden="true"><div><small>{t("Money out")}</small><strong>{money(totals.out)}</strong></div></div>}
        {!groups.length && <p className="analytics-empty">{t("No category activity for this period.")}</p>}
        {groups.map((group, index) => <AnalyticsCategory key={group.name} group={group} index={index} totalOut={totals.out} personFor={personFor} onOpenPerson={onOpenPerson}/>)}
      </section>
    </div>
    <div className="insight-card"><span className="insight-icon"><CircleHelp size={18}/></span><div><strong>{t("Own-account transfers are excluded")}</strong><p>{t("Recorded charges appear under Bank fees. Unclear transactions stay in Uncategorized.")}</p></div></div>
  </>;
}

function WalletsPage({ balances, selection, savedAccounts, onDecision, hidden, onToggleHidden, onAddAccount, onRemoveAccount, missingProviders, onReviewBalance }: WalletProps) {
  const t = useTranslate();
  const { language } = useContext(LanguageContext);
  const name = (provider: string) => provider === "Commercial Bank of Ethiopia" ? "CBE" : provider;
  return <>
    <section className="wallet-summary panel" aria-label={t("Total balances")}>
      <div className="wallet-summary-top">
        <div className="wallet-summary-heading">
          <div className="wallet-summary-icon"><Wallet size={20}/></div>
          <div><p>{t("Total balances")}</p><span>{balances.accounts.length} {t(balances.accounts.length === 1 ? "wallet" : "wallets")}</span></div>
        </div>
        <button className="icon-button wallet-visibility" onClick={onToggleHidden} aria-label={t(hidden ? "Show balances" : "Hide balances")} aria-pressed={hidden}>{hidden ? <EyeOff size={19}/> : <Eye size={19}/>}</button>
      </div>
      <h2 className="wallet-summary-total">{balances.accounts.length ? money(balances.total) : t("Not available")}</h2>
      <div className="wallet-summary-footer"><span className="wallet-summary-status-dot"/><span>{t(balances.accounts.length ? "Combined across your accounts" : "Import a balance SMS")}</span></div>
    </section>
    <div className="accounts-heading"><div><h2>{t("Wallets")}</h2><p>{t("Wallets are identified from your transaction messages. Review unclear accounts.")}</p></div><button className="button button-primary wallet-add-button" onClick={() => onAddAccount()}><Plus size={17}/>{t("Add account")}</button></div>
    <section className="wallet-grid">{balances.accounts.map(account => {
      const detail = savedAccounts.find(item => walletKey(item.provider, item.accountNumber) === walletKey(account.provider, account.account));
      const confirmed = selection.confirmed.find(item => walletKey(item.provider, item.account) === walletKey(account.provider, account.account));
      return <article className={`wallet-card account-card account-card-${providerSlug(account.provider)}`} key={walletKey(account.provider, account.account)}>
        <div className="account-card-top"><div className="account-card-brand"><ProviderLogo name={account.provider}/><span className="wallet-provider">{t(name(account.provider))}</span></div><span className="account-card-mark" aria-hidden="true">M</span></div>
        <div className="account-card-balance-label">{t("Available balance")}</div>
        <strong className="account-balance">{money(account.balance)}</strong>
        <div className="account-number-line"><p className="account-number">{confirmed?.displayNumber || account.account || t("Account number not provided")}</p><CopyAccountButton number={confirmed?.displayNumber}/></div>
        {confirmed?.manualBalance && <small className="balance-source-label">{t("Manually corrected balance")}</small>}
        {detail?.holderName && <h3>{detail.holderName}</h3>}
        <div className="wallet-card-bottom"><span>{account.date ? prettyDate(account.date, language) : t("Date not provided")}</span>
          <button onClick={() => onReviewBalance(account.provider, account.account)}>{t("Review balance")}</button>
          {!selection.confirmed.find(item => walletKey(item.provider, item.account) === walletKey(account.provider, account.account))?.displayNumber &&
            <button onClick={() => onAddAccount(account.provider, account.account)}>{t("Add full number")}</button>}
          {detail && <button onClick={() => onAddAccount(detail.provider, detail.accountNumber)}>{t("Edit account")}</button>}
          <button onClick={() => { onDecision(account.provider, account.account, false); if (detail) onRemoveAccount(detail.id); }}>{t("Remove from wallets")}</button></div>
      </article>;
    })}
    {selection.discovered.map(account => <article className={`wallet-card account-card account-card-${providerSlug(account.provider)}`} key={walletKey(account.provider, account.account)}>
      <div className="account-card-top"><div className="account-card-brand"><ProviderLogo name={account.provider}/><span className="wallet-provider">{t(name(account.provider))}</span></div><span className="account-card-mark" aria-hidden="true">M</span></div>
      <div className="account-card-balance-label">{t("Balance not available")}</div>
      <div className="account-number-line"><p className="account-number">{account.displayNumber || account.account}</p><CopyAccountButton number={account.displayNumber}/></div><p className="wallet-no-balance">{t("Balance not available")}</p>
      <div className="wallet-card-bottom">
        {!account.displayNumber && <button onClick={() => onAddAccount(account.provider, account.account)}>{t("Add full number")}</button>}
        <button onClick={() => onDecision(account.provider, account.account, false)}>{t("Remove from wallets")}</button>
      </div>
    </article>)}
    {selection.manualOnly.map(account => <article className={`wallet-card account-card account-card-${providerSlug(account.provider)}`} key={account.id}>
      <div className="account-card-top"><div className="account-card-brand"><ProviderLogo name={account.provider}/><span className="wallet-provider">{t(name(account.provider))}</span></div><span className="account-card-mark" aria-hidden="true">M</span></div>
      <div className="account-card-balance-label">{t("Balance not available")}</div>
      <div className="account-number-line"><p className="account-number">{account.accountNumber}</p><CopyAccountButton number={account.accountNumber}/></div><h3>{account.accountName}</h3>
      <p className="wallet-no-balance">{t("Balance not available")}</p>
      <div className="wallet-card-bottom"><button onClick={() => onAddAccount(account.provider, account.accountNumber)}>{t("Edit account")}</button>
        <button onClick={() => onRemoveAccount(account.id)}>{t("Remove from wallets")}</button></div>
    </article>)}</section>
    {Object.entries(selection.suggestions).map(([key, number]) => <section className="wallet-review panel" key={key}>
      <h2>{t("Check your Telebirr number")}</h2>
      <p>{t("This number appeared in an airtime recharge. Confirm it only if it belongs to you.")}</p>
      <div className="wallet-number-suggestion"><strong>{number}</strong><button className="button button-primary" onClick={() => onDecision("Telebirr", number, true)}>{t("Use this number")}</button></div>
    </section>)}
    {missingProviders.map(provider => <section className="wallet-review panel" key={provider}>
      <h2>{t(name(provider))}</h2><p>{t("Add your account number to identify this wallet.")}</p>
      <button className="button button-secondary" onClick={() => onAddAccount(provider)}>{t("Add account")}</button>
    </section>)}
    {selection.pending.length > 0 && <section className="wallet-review panel"><h2>{t("Review detected wallets")}</h2><p>{t("Choose which accounts belong to you. Unconfirmed wallets are excluded from totals.")}</p>
      {selection.pending.map(account => <div className="wallet-review-row" key={walletKey(account.provider, account.account)}>
        <ProviderLogo name={account.provider}/><div><strong>{t(name(account.provider))}</strong><small>{account.account || t("Account number not provided")}</small></div>
        <div className="wallet-review-actions"><button className="button button-secondary" onClick={() => onDecision(account.provider, account.account, false)}>{t("Exclude")}</button><button className="button button-primary" onClick={() => account.account ? onDecision(account.provider, account.account, true) : onAddAccount(account.provider)}>{t(account.account ? "Confirm wallet" : "Add account number")}</button></div>
      </div>)}
    </section>}
    {!balances.accounts.length && !selection.pending.length && !selection.manualOnly.length && !selection.discovered.length && !missingProviders.length && <EmptyPanel title="No wallets yet" detail="Import a balance SMS to find wallets for review."/>}
    {selection.excluded.length > 0 && <details className="wallet-review panel"><summary>{t("Excluded wallets")} ({selection.excluded.length})</summary>
      {selection.excluded.map(account => <div className="wallet-review-row" key={walletKey(account.provider, account.account)}><div><strong>{t(name(account.provider))}</strong><small>{account.account || t("Account number not provided")}</small></div><button className="button button-secondary" onClick={() => onDecision(account.provider, account.account, true)}>{t("Confirm wallet")}</button></div>)}
    </details>}
  </>;
}


function SettingsPage({ darkMode, setDarkMode, authUser, privacyBusy, onPrivacyChange, onClear, onReset }: SettingsProps) {
  const t = useTranslate();
  const { language, setLanguage } = useContext(LanguageContext);
  const usageSharing = authUser?.shareUsage === true;
  const accountSharing = authUser?.shareAccountSummaries === true;
  return <div className="settings-layout">
    <section className="panel settings-panel">
      <div className="settings-section-head"><div className="settings-icon"><Sun size={18} /></div><div><h2>{t("Appearance")}</h2><p>{t("Make Mine feel like yours.")}</p></div></div>
      <div className="setting-row"><div><strong>{t("Dark mode")}</strong><span>{t("Use a darker color theme.")}</span></div><button role="switch" aria-label={t("Dark mode")} aria-checked={darkMode} className={`switch${darkMode ? " on" : ""}`} onClick={() => setDarkMode(!darkMode)}><span /></button></div>
      <div className="setting-row setting-language-row"><div><strong>{t("Language")}</strong></div><div className="setting-language-options" role="group" aria-label={t("Language")}>
        <button type="button" className="setting-language-option" aria-pressed={language === "en"} onClick={() => setLanguage("en")}>English</button>
        <button type="button" className="setting-language-option" aria-pressed={language === "am"} onClick={() => setLanguage("am")}>አማርኛ</button>
      </div></div>
      <div className="setting-row"><div><strong>{t("Currency")}</strong><span>{t("Default currency for your transactions.")}</span></div><span className="setting-value">ETB · {t("Ethiopian Birr")}</span></div>
      <div className="setting-row"><div><strong>{t("Timezone")}</strong><span>{t("Used to display transaction dates and times.")}</span></div><span className="setting-value">Africa / Addis Ababa</span></div>
      <div className="setting-row"><div><strong>{t("Calendar")}</strong><span>{t("Calendar display preference.")}</span></div><span className="setting-value">{t("Gregorian")}</span></div>
    </section>
    <section className="panel settings-panel">
      <div className="settings-section-head"><div className="settings-icon"><ShieldCheck size={18} /></div><div><h2>{t("Sharing & owner visibility")}</h2><p>{t("Both sharing options are off until you choose to enable them.")}</p></div></div>
      {!authUser && <p className="owner-empty">{t("Sign in to manage optional data sharing. Your financial information remains on this device.")}</p>}
      <div className="setting-row"><div><strong>{t("Share usage metrics")}</strong><span>{t("Last active, pages visited, and successful import count only. No SMS, transactions, balances, or account numbers.")}</span></div><button role="switch" aria-label={t("Share usage metrics")} aria-checked={usageSharing} disabled={!authUser || privacyBusy} className={`switch${usageSharing ? " on" : ""}`} onClick={() => onPrivacyChange("shareUsage", !usageSharing)}><span /></button></div>
      <div className="setting-row"><div><strong>{t("Share account summaries")}</strong><span>{t("Provider, account label, last four digits, and latest SMS-confirmed balance. No SMS text or transaction history.")}</span></div><button role="switch" aria-label={t("Share account summaries")} aria-checked={accountSharing} disabled={!authUser || privacyBusy} className={`switch${accountSharing ? " on" : ""}`} onClick={() => onPrivacyChange("shareAccountSummaries", !accountSharing)}><span /></button></div>
      <div className="privacy-explainer"><LockKeyhole size={17} /><p>{t("You can turn sharing off at any time. Turning it off deletes the related metrics or account summaries from the Mine server.")}</p></div>
    </section>
    <section className="panel settings-panel">
      <div className="settings-section-head"><div className="settings-icon"><LockKeyhole size={18} /></div><div><h2>{t("Privacy & data")}</h2><p>{t("Your financial data is personal.")}</p></div></div>
      <div className="privacy-explainer"><ShieldCheck size={18} /><p>{t("Imported messages and transaction records stay on this device. Mine does not upload SMS or transaction contents. Android can scan supported bank messages after permission is granted; browsers use manual import.")}</p></div>
      <div className="setting-row"><div><strong>{t("Data storage")}</strong><span>{t("Stored locally on this device. Not encrypted at rest.")}</span></div><span className="setting-value local-setting">{t("Local only")}</span></div>
      <div className="setting-row"><div><strong>{t("Delete transaction history")}</strong><span>{t("Remove imported records from this browser.")}</span></div><button className="button button-danger" onClick={() => { if (window.confirm(t("Delete all imported transaction records from this browser?"))) onClear(); }}>{t("Delete data")}</button></div>
      <div className="setting-row"><div><strong>{t("Restore sample data")}</strong><span>{t("Replace the current history with labeled demo transactions.")}</span></div><button className="button button-secondary" onClick={onReset}>{t("Restore demo")}</button></div>
    </section>
    <div className="settings-footnote"><ShieldCheck size={16} /><span>{t("No bank passwords or PINs are stored. Android requests inbox permission only after you tap scan; SMS is filtered locally.")}</span></div>
  </div>;
}

function ImportDialog({ smsText, setSmsText, onClose, onImport, fileRef, authUser, onReport }: ImportProps) {
  const t = useTranslate();
  const [previewText, setPreviewText] = useState(smsText);
  useEffect(() => {
    const timer = window.setTimeout(() => setPreviewText(smsText), 100);
    return () => window.clearTimeout(timer);
  }, [smsText]);
  const separated = useMemo(() => splitSmsText(previewText), [previewText]);
  const previews = useMemo(() => parseSmsBatch(separated), [separated]);
  const unrecognized = Math.max(0, separated.length - previews.length);
  const preview = previews[0] || null;
  const [reportOpen, setReportOpen] = useState(false);
  const [reportText, setReportText] = useState("");
  const [reportBusy, setReportBusy] = useState(false);
  const [reportError, setReportError] = useState("");
  const [scanBusy, setScanBusy] = useState(false);
  const [scanError, setScanError] = useState("");
  const scanInbox = async () => {
    setScanBusy(true);
    setScanError("");
    try {
      const result = await SmsInbox.scan();
      const messages = result.messages || [];
      saveLocalPreference("mine.autoSmsPaused", "no");
      if (!messages.length) {
        setScanError(t("No supported bank or mobile-money messages were found."));
        return;
      }
      onImport(messages);
    } catch (error) {
      setScanError(errorMessage(error)?.toLowerCase().includes("denied")
        ? t("SMS permission was denied. You can still paste or import a file.")
        : errorMessage(error) || t("Could not scan the SMS inbox."));
    } finally {
      setScanBusy(false);
    }
  };
  const sendReport = async () => {
    setReportBusy(true);
    setReportError("");
    try {
      await onReport(reportText);
      setReportOpen(false);
      setReportText("");
    } catch (error) {
      setReportError(t(errorMessage(error)));
    } finally {
      setReportBusy(false);
    }
  };
  return <div className="modal-backdrop figma-import-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}><section className="modal import-modal figma-import-screen" role="dialog" aria-modal="true" aria-labelledby="import-title">
    <header className="figma-screen-top"><button className="figma-back" onClick={onClose}><ChevronLeft size={18}/>{t("Home")}</button><button className="icon-button" onClick={onClose} aria-label={t("Close")}><X size={18} /></button></header>
    <p className="figma-eyebrow">{t("ADD TRANSACTIONS")}</p><h2 id="import-title">{t("Import SMS")}</h2><p className="figma-screen-subtitle">{t("Turn bank and mobile-money alerts into transactions.")}</p>
    <div className="figma-privacy-card"><LockKeyhole size={17}/><span><strong>{t("Nothing leaves this device")}</strong>{t("Mine processes SMS and stores your history here. Your messages are never uploaded.")}</span></div>
    <h3 className="figma-import-section-title">{t("Choose how to import")}</h3>
    <div className="figma-import-methods"><button onClick={() => document.getElementById("sms-message")?.focus()}><FileText size={18}/><span><strong>{t("Paste messages")}</strong><small>{t("Copy one or more alerts from your SMS app.")}</small></span><ChevronRight size={17}/></button><button onClick={() => fileRef.current?.click()}><Download size={18}/><span><strong>{t("Upload a file")}</strong><small>{t("Import a .txt or .csv file.")}</small></span><ChevronRight size={17}/></button>{Capacitor.isNativePlatform() && <button disabled={scanBusy} onClick={scanInbox}><CloudUpload size={18}/><span><strong>{scanBusy ? t("Scanning messages…") : t("Scan SMS inbox")}</strong><small>{t("Android only. Requires your permission.")}</small></span><ChevronRight size={17}/></button>}</div>
    <div className="figma-import-paste-heading"><h3>{t("Paste messages")}</h3><span>{t("Supported providers")}: {PROVIDERS.map(t).join(" · ")}</span></div>
    <label className="field-label" htmlFor="sms-message">{t("Bank or mobile money message")}</label><textarea id="sms-message" rows={5} value={smsText} onChange={(e) => setSmsText(e.target.value)} placeholder={t("Paste a transaction SMS here, for example:")} />
    {smsText.trim() && (preview?.amount
      ? <><div className="parse-preview parsed"><Check size={16} /><div><strong>{previews.length > 1 ? `${previews.length} ${t("transactions detected")}` : `${t(preview.provider)} · ${t(preview.type === "in" ? "Money in" : "Money out")}`}</strong><span>{previews.length > 1 ? t("Messages are separated and checked before import.") : `${money(preview.amount)}${preview.person ? ` · ${preview.person}` : ""}${preview.reference ? ` · ${t("Ref")} ${preview.reference}` : ""}`}</span></div><strong>{previews.length > 1 ? money(previews.reduce((sum, item) => sum + item.amount, 0)) : money(preview.amount)}</strong></div>{previews.length > 1 && <div className="import-detected-list" aria-label={t("Detected transactions")}>{previews.slice(0, 8).map((item, index) => <div className="import-detected-row" key={`${item.reference || item.messageId || item.date}-${index}`}><span><strong>{item.person || t(item.description || "")}</strong><small>{t(item.provider)} · {item.type === "in" ? t("Money in") : t("Money out")}{item.reference ? ` · ${item.reference}` : ""}</small></span><b className={item.type === "in" ? "positive-text" : ""}>{item.type === "in" ? "+" : "−"}{money(item.amount)}</b>{item.receiptUrl && <FileText size={14} aria-label={t("Receipt available")} />}</div>)}{previews.length > 8 && <p>{previews.length - 8} {t("more transactions")}</p>}</div>}</>
      : <div className="parse-preview"><CircleHelp size={16} /><div><strong>{t("Message not recognized yet")}</strong><span>{t("We couldn’t confidently identify a transaction amount and direction.")}</span></div></div>)}
    {smsText.trim() && preview?.amount && unrecognized > 0 && <p className="parser-unrecognized" role="status">{unrecognized} {t("message(s) could not be recognized as a supported bank or wallet transaction and will not be saved.")}</p>}
    {smsText.trim() && !preview?.amount && <div className="parser-feedback"><button className="auth-mode-toggle" onClick={() => setReportOpen(!reportOpen)}>{t(reportOpen ? "Close parser feedback" : "Report a parsing problem")}</button>{reportOpen && (authUser ? <div className="report-form"><p>{t("Describe what failed without including the SMS text, account number, or PIN.")}</p><textarea value={reportText} onChange={(event) => setReportText(event.target.value)} maxLength={1000} placeholder={t("For example: Telebirr transfer-out messages are not detected.")} /><button className="button button-secondary" disabled={reportBusy || reportText.trim().length < 8} onClick={sendReport}>{reportBusy ? t("Sending…") : t("Send redacted feedback")}</button>{reportError && <p className="form-error" role="alert">{reportError}</p>}</div> : <p className="report-login-note">{t("Sign in to send parser feedback. The original SMS is never sent with a report.")}</p>)}</div>}
    {!Capacitor.isNativePlatform() && <div className="import-hint"><LockKeyhole size={14} /><span>{t("SMS permission isn’t available in a web browser. This import is processed locally and never uploaded.")}</span></div>}
    {scanError && <p className="form-error" role="alert">{scanError}</p>}
    <div className="modal-actions"><button className="button button-primary" disabled={!preview?.amount} onClick={() => onImport(splitSmsText(smsText))}>{t(previews.length > 1 ? "Review and import" : "Review message")} <ArrowRight size={15} /></button></div>
  </section></div>;
}

function useTransactionWindow(items: Transaction[], search: string, pageKey: string) {
  const continuous = pageKey === "transactions";
  const paging = useListPaging(items.length, search, pageKey, 50, !continuous);
  const limitKey = `mine.display.${pageKey}.window`;
  const [limit, setLimit] = useState(() => readDisplayNumber(limitKey, 50));
  useEffect(() => {
    try { window.localStorage.setItem(limitKey, String(limit)); } catch { /* Display preferences are optional. */ }
  }, [limit, limitKey]);
  const visible = continuous ? items.slice(0, limit) : items.slice(paging.page * paging.pageSize, (paging.page + 1) * paging.pageSize);
  return { continuous, paging, limit, setLimit, visible };
}

function TransactionWindowControls({ total, windowState }: { total: number; windowState: ReturnType<typeof useTransactionWindow> }) {
  const t = useTranslate();
  const { continuous, paging, limit, setLimit } = windowState;
  const [draft, setDraft] = useState(String(limit));
  useEffect(() => setDraft(String(limit)), [limit]);
  const commitLimit = () => {
    const next = Number(draft);
    if (Number.isSafeInteger(next) && next > 0) setLimit(next);
    else setDraft(String(limit));
  };
  if (continuous) return <div className="transaction-load-controls">
    <span>{t("Showing")} {Math.min(limit, total)} {t("of")} {total}</span>
    <label className="transaction-window-size">{t("Show")}
      <input type="number" min="1" step="1" value={draft} aria-label={t("Transactions to show")}
        onChange={event => setDraft(event.target.value)} onBlur={commitLimit}
        onKeyDown={event => { if (event.key === "Enter") { commitLimit(); event.currentTarget.blur(); } }}/>
    </label>
    {limit < total && <button className="button button-secondary" onClick={() => setLimit(current => current + 50)}>{t("Load more")}</button>}
    {limit > 50 && <button className="transaction-latest" onClick={() => document.getElementById("transaction-history-start")?.scrollIntoView({ behavior: "smooth" })}>{t("Back to top")}</button>}
  </div>;
  return <RecordPagination total={total} page={paging.page} pageCount={paging.pageCount} pageSize={paging.pageSize} onPage={paging.setPage} onPageSize={size => { paging.setPageSize(size); paging.setPage(Math.min(paging.page, Math.max(0, Math.ceil(total / size) - 1))); }}/>;
}

function TransactionRows({ items, onSelect, search = "", pageKey = "transaction-rows", groupByDate = false, personFor, onOpenPerson }: TransactionListProps & { search?: string; pageKey?: string; groupByDate?: boolean }) {
  const { language } = useContext(LanguageContext);
  const t = useTranslate();
  const windowState = useTransactionWindow(items, search, pageKey);
  const { visible } = windowState;
  const groups = visible.reduce<Array<{ date: string; items: Transaction[] }>>((result, item) => {
    const date = item.date || "";
    const current = result[result.length - 1];
    if (current && current.date === date) current.items.push(item);
    else result.push({ date, items: [item] });
    return result;
  }, []);
  const groupLabel = (date: string) => date ? new Intl.DateTimeFormat(language === "am" ? "am-ET-u-ca-gregory" : "en-ET", { weekday: "short", day: "numeric", month: "short" }).format(new Date(`${date.slice(0, 10)}T12:00:00Z`)) : t("Date not provided");
  return <div className={`transaction-rows${groupByDate ? " grouped-transaction-rows" : ""}`}>{groups.map(group => <section className="transaction-date-group" key={group.items[0]?.id}>{groupByDate && <div className="transaction-date-heading"><strong>{groupLabel(group.date)}</strong><span>{group.items.length} {t("transactions")}</span></div>}{group.items.map(item => {
    const reason = t(transactionReason(item));
    const person = personFor?.(item);
    const party = person?.name || item.person || (item.type === "in" ? item.sender : item.receiver) || reason;
    const wallet = [providerInitials(item.provider), item.account].filter(Boolean).join(" · ");
    return <article className="transaction-row transaction-card" key={item.id} onClick={event => {
      if (event.target instanceof Element && event.target.closest("[data-person-history]")) return;
      onSelect(item);
    }}>
      <span className="transaction-card-head">
        <span className="transaction-provider-mark"><ProviderLogo name={item.provider}/>
          <span className={"direction-badge " + (item.type === "in" ? "income" : "expense")}>
            {item.type === "in" ? <ArrowDownLeft size={12}/> : <ArrowUpRight size={12}/>}
          </span>
        </span>
        <span className="transaction-card-title">{person && onOpenPerson
          ? <button type="button" className="transaction-party-link" data-person-history onClick={event => { event.stopPropagation(); onOpenPerson(person); }}>{item.demo ? t(party) : party}</button>
          : <strong>{item.demo ? t(party) : party}</strong>}
          <small>{party !== reason ? reason + " · " : ""}{prettyDate(item.date, language)}</small>
        </span>
        <span className="transaction-card-money">
          <strong className={item.type === "in" ? "positive-text" : "negative-text"}>{item.type === "in" ? "+" : "−"}{money(item.amount)}</strong>
          {item.balance != null && <small>{t("Balance")} {money(item.balance)}</small>}
        </span>
      </span>
      <span className="transaction-card-flow"><span className={"wallet-chip wallet-chip-" + providerSlug(item.provider)}>{wallet}</span><span className="transaction-card-category">{t(item.category || "Other")}</span>
        {item.receiptUrl && <FileText size={14} aria-label={t("Receipt available")}/>}
      </span>
    </article>;
  })}</section>)}{(pageKey === "transactions" || items.length > windowState.paging.pageSize) && <TransactionWindowControls total={items.length} windowState={windowState}/>}</div>;
}

function TransactionTable({ items, onSelect, search = "", pageKey = "transactions", personFor, onOpenPerson }: TransactionListProps & { search?: string; pageKey?: string }) {
  const { language } = useContext(LanguageContext);
  const t = useTranslate();
  const windowState = useTransactionWindow(items, search, pageKey);
  const { visible } = windowState;
  return <><div className="table-scroll"><table>
    <thead><tr><th>{t("TRANSACTION")}</th><th>{t("PROVIDER")}</th><th>{t("DATE")}</th><th>{t("REFERENCE")}</th><th>{t("AMOUNT")}</th><th /></tr></thead>
    <tbody>{visible.map(item => {
      const person = personFor?.(item);
      const party = person?.name || item.person || (item.type === "in" ? item.sender : item.receiver) || t(transactionReason(item));
      return <tr key={item.id} onClick={() => onSelect(item)} tabIndex={0} onKeyDown={event => event.key === "Enter" && event.target === event.currentTarget && onSelect(item)}>
        <td><span className={"table-transaction-icon " + (item.type === "in" ? "income" : "expense")}>{item.type === "in" ? <ArrowDownLeft size={15} /> : <ArrowUpRight size={15} />}</span>
          <span className="table-person">{person && onOpenPerson
            ? <button type="button" className="transaction-party-link" onClick={event => { event.stopPropagation(); onOpenPerson(person); }}>{party}</button>
            : <strong>{party}</strong>}<small>{t(item.type === "in" ? "From" : "To")} · {t(transactionReason(item))}{counterpartyAccount(item) ? " · " + counterpartyAccount(item) : ""}</small>
          </span>
        </td>
        <td><span className="table-provider"><ProviderLogo name={item.provider}/>{t(item.provider)}</span></td>
        <td>{prettyDate(item.date, language)}{item.time && <small className="table-time">{item.time} EAT</small>}</td>
        <td className="reference-cell">{item.reference || "—"}</td>
        <td className={"table-amount " + (item.type === "in" ? "positive-text" : "")}>{item.type === "in" ? "+" : "−"}{money(item.amount)}</td>
        <td><ChevronRight size={15} className="table-chevron" /></td>
      </tr>;
    })}</tbody>
  </table></div><TransactionWindowControls total={items.length} windowState={windowState}/></>;
}
function CategoryIcon({ name }: { name: string }) {
  const Icon = name === "Transfers between own accounts" ? ArrowLeftRight : name === "Transportation" ? ArrowRight : name === "Food and groceries" ? CreditCard : name === "Utilities" ? Sun : name === "Shopping" ? Wallet : CircleHelp;
  return <Icon size={16} />;
}

function EmptyState({ title, detail, action = undefined }: EmptyProps) {
  const t = useTranslate();
  return <div className="empty-state"><span className="empty-icon"><FileText size={20} /></span><strong>{t(title)}</strong><p>{t(detail)}</p>{action && <button className="button button-primary" onClick={action}><Plus size={15} /> {t("Import SMS")}</button>}</div>;
}
function EmptyPanel({ title, detail }: EmptyProps) { return <section className="panel"><EmptyState title={title} detail={detail} /></section>; }
function shortMoney(value: number) { return value ? `${value >= 1000 ? `${(value / 1000).toFixed(value >= 10000 ? 0 : 1)}k` : Math.round(value)}` : "0"; }
function providerSlug(name = "") { return name.toLowerCase().replace(/[^a-z]/g, ""); }
function providerInitials(name = "") { return name === "Commercial Bank of Ethiopia" ? "CBE" : name === "Bank of Abyssinia" ? "BOA" : name === "Telebirr" ? "T" : name.slice(0, 2).toUpperCase(); }
function ProviderLogo({ name }: { name: string }) {
  const image = name === "Telebirr" ? "/providers/telebirr.jpg"
    : name === "Commercial Bank of Ethiopia" ? "/providers/cbe.jpg"
      : name === "Dashen Bank" ? "/providers/dashen-bank.jpg"
        : name === "Bank of Abyssinia" ? "/providers/abyssinia.jpg" : "";
  if (image) return <img className={"provider-logo provider-logo-image provider-" + providerSlug(name)} src={image} alt={`${name} logo`} />;
  return <div className={`provider-logo provider-${providerSlug(name)}`} role="img" aria-label={`${name} logo`}>{providerInitials(name)}</div>;
}

function readSmsCsv(contents: string) {
  const rows = [];
  let row = [];
  let field = "";
  let quoted = false;
  for (let index = 0; index < contents.length; index += 1) {
    const character = contents[index];
    if (character === '"' && quoted && contents[index + 1] === '"') {
      field += '"';
      index += 1;
    } else if (character === '"') {
      quoted = !quoted;
    } else if (character === "," && !quoted) {
      row.push(field);
      field = "";
    } else if ((character === "\n" || character === "\r") && !quoted) {
      if (character === "\r" && contents[index + 1] === "\n") index += 1;
      row.push(field);
      if (row.some((cell) => cell.trim())) rows.push(row);
      row = [];
      field = "";
    } else {
      field += character;
    }
  }
  if (field || row.length) {
    row.push(field);
    rows.push(row);
  }
  if (!rows.length) return [];
  const header = rows[0].map((cell) => cell.trim().toLowerCase());
  const pickColumn = (...names: string[]) => header.findIndex((cell) => names.includes(cell));
  const messageColumn = pickColumn("sms", "message", "body", "text", "content");
  const senderColumn = pickColumn("sender", "from", "address", "phone", "number");
  const dateColumn = pickColumn("date", "datetime", "timestamp", "received");
  const data = messageColumn >= 0 ? rows.slice(1) : rows;
  return data.map((cells) => {
    const body = cells[messageColumn >= 0 ? messageColumn : 0]?.trim();
    if (!body) return null;
    const rawDate = dateColumn >= 0 ? cells[dateColumn]?.trim() : "";
    const numericDate = Number(rawDate);
    const parsedDate = rawDate
      ? /^\d{10,13}$/.test(rawDate)
        ? (numericDate < 1e12 ? numericDate * 1000 : numericDate)
        : Date.parse(rawDate)
      : NaN;
    return {
      body,
      senderId: senderColumn >= 0 ? cells[senderColumn]?.trim() : "",
      ...(Number.isFinite(parsedDate) ? { timestamp: parsedDate } : {}),
    };
  }).filter((item): item is NonNullable<typeof item> => item !== null);
}

export default App;

function numericEntries(values: Record<string, number>): [string, number][] {
  return Object.entries(values) as [string, number][];
}

type ViewPeriod = "Week" | "Month" | "Quarter" | "Year" | "All";

function periodBounds(anchor: string, period: ViewPeriod) {
  const date = new Date(anchor + "T12:00:00Z");
  const year = date.getUTCFullYear(), month = date.getUTCMonth();
  let start = new Date(Date.UTC(year, month, 1)), end = new Date(Date.UTC(year, month + 1, 0));
  if (period === "Week") {
    start = new Date(date); start.setUTCDate(start.getUTCDate() - (start.getUTCDay() + 6) % 7);
    end = new Date(start); end.setUTCDate(end.getUTCDate() + 6);
  } else if (period === "Quarter") {
    const quarter = Math.floor(month / 3) * 3;
    start = new Date(Date.UTC(year, quarter, 1)); end = new Date(Date.UTC(year, quarter + 3, 0));
  } else if (period === "Year") {
    start = new Date(Date.UTC(year, 0, 1)); end = new Date(Date.UTC(year, 11, 31));
  }
  return { start: start.toISOString().slice(0,10), end: end.toISOString().slice(0,10) };
}
