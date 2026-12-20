import type { DashboardProps, MetricProps, TransactionsProps, PeopleProps, CalendarProps, AnalyticsProps, WalletProps, AccountDialogProps, SettingsProps, ImportProps, TransactionDialogProps, TransactionListProps, EmptyProps, SmsMessage } from "./ui-types.ts";
import { useContext, useEffect, useMemo, useRef, useState } from "react";
import type { Transaction, AccountDetails, MineUser, PersonGroup, AuthMode, AuthCredentials } from "./models.ts";
import { errorMessage } from "./lib/errors.ts";
import { Capacitor, registerPlugin } from "@capacitor/core";
import {
  ArrowDownLeft, ArrowLeftRight, ArrowRight, ArrowUpRight, BarChart3,
  Bell, CalendarDays, Check, Eye, EyeOff, ChevronDown, ChevronLeft, ChevronRight,
  CircleHelp, CloudUpload, CreditCard, Download, FileText, Filter,
  LayoutDashboard, LockKeyhole, Menu, MoreHorizontal, Moon, Plus, Search,
  Settings, Shield, ShieldCheck, Sun, Users, Wallet, X,
} from "lucide-react";
import {
  CATEGORIES, DEMO_TRANSACTIONS, PROVIDERS, formatBirr, formatDate, maskAccountNumber,
  cashFlowAmount, filterTransactionsByPeriod, getAccountBalances, getOwnedAccountNumber, getReceiptDetails, getTodayAddis, parseSmsBatch, redactSmsText, splitSmsText, transactionFingerprint,
} from "./data/finance.ts";
import { counterpartyAccount, partyKey, transactionReason } from "./data/transaction-details.ts";
import { financeApi } from "./lib/api.ts";
import AuthDialog from "./components/AuthDialog.tsx";
import OwnerConsole from "./components/OwnerConsole.tsx";
import { LanguageContext, useTranslate } from "./i18n.ts";
import "./App.css";

const SmsInbox = registerPlugin<{ scan: () => Promise<{ messages: SmsMessage[] }> }>("SmsInbox");

const navigation = [
  { label: "Overview", items: [{ name: "Dashboard", icon: LayoutDashboard }, { name: "Transactions", icon: ArrowLeftRight }] },
  { label: "Your finances", items: [{ name: "People", icon: Users }, { name: "Calendar", icon: CalendarDays }, { name: "Analytics", icon: BarChart3 }, { name: "All accounts", icon: Wallet }] },
];

const mobileNavigation = [
  { name: "Dashboard", label: "Home", icon: LayoutDashboard },
  { name: "Transactions", label: "Transactions", icon: ArrowLeftRight },
  { name: "People", label: "People", icon: Users },
  { name: "Calendar", label: "Calendar", icon: CalendarDays },
  { name: "All accounts", label: "Wallets", icon: Wallet },
];

const money = (value: number) => formatBirr(value);
const prettyDate = (value: string, language = "en") => formatDate(value, language === "am" ? "am-ET-u-ca-gregory" : "en-ET");
const titleMap: Record<string, string[]> = {
  Dashboard: ["Dashboard", "A clear view of your money, all in one place."],
  Transactions: ["Transactions", "Your complete financial history, all in one place."],
  People: ["People", "The people connected to your money."],
  Calendar: ["Financial calendar", "Your money, day by day."],
  Analytics: ["Analytics", "Understand where your money goes."],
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

function clearLocalAccountData(userId: string | undefined) {
  const keys = userId
    ? ["transactions", "categoryRules", "accountDetails"].map((base) => scopedStorageKey(base, userId))
    : ["finora.transactions", "finora.categoryRules", "mine.accountDetails"];
  try {
    keys.forEach((key) => window.localStorage.removeItem(key));
    if (userId && readLocalPreference("mine.lastUserId") === userId) window.localStorage.removeItem("mine.lastUserId");
  } catch {
    // Storage can be unavailable in private browsing; in-memory state is still cleared.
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
    const cleaned = parsed.filter((item) => item && typeof item === "object" && !Array.isArray(item)).map((item) => {
      const original = item.original ? redactSmsText(item.original) : "";
      const receipt = getReceiptDetails(original || item.receiptUrl);
      return {
        ...item,
        ...(item.original ? { original } : {}),
        account: maskAccountNumber(item.original ? getOwnedAccountNumber(item) : item.account),
        sourceAccount: item.sourceAccount ? maskAccountNumber(item.sourceAccount) : "",
        destinationAccount: item.destinationAccount ? maskAccountNumber(item.destinationAccount) : "",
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

function readAccountDetails(userId?: string): AccountDetails[] {
  try {
    const key = userId ? scopedStorageKey("accountDetails", userId) : "mine.accountDetails";
    const saved = window.localStorage.getItem(key) || "[]";
    const parsed = JSON.parse(saved);
    if (!Array.isArray(parsed)) return [];
    const cleaned = parsed.filter((item) => item && typeof item === "object" && !Array.isArray(item)).map((item) => ({
      ...item,
      accountNumber: maskAccountNumber(item.accountNumber),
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
  return (item.person || item.description || "").trim().toLowerCase();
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
  const [transactions, setTransactions] = useState(() => readStoredTransactions());
  const [accountDetails, setAccountDetails] = useState(() => readAccountDetails());
  const [activePage, setActivePage] = useState("Dashboard");
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState("All");
  const [selected, setSelected] = useState<Transaction | null>(null);
  const [month, setMonth] = useState(() => {
    const [year, monthNumber] = getTodayAddis().split("-").map(Number);
    return new Date(Date.UTC(year, monthNumber - 1, 15));
  });
  const [selectedDay, setSelectedDay] = useState(getTodayAddis);
  const [dateRange, setDateRange] = useState("This month");
  const [hideAmounts, setHideAmounts] = useState(() => readLocalPreference("mine.hideAmounts") === "true");
  useEffect(() => { saveLocalPreference("mine.hideAmounts", String(hideAmounts)); }, [hideAmounts]);
  const [darkMode, setDarkMode] = useState(() => {
    const saved = readLocalPreference("mine.theme");
    return saved ? saved === "dark" : true;
  });
  const [menuOpen, setMenuOpen] = useState(false);
  const [notice, setNotice] = useState("");
  const [smsText, setSmsText] = useState("");
  const [smsOnboardingStep, setSmsOnboardingStep] = useState(1);
  const [smsOnboardingOpen, setSmsOnboardingOpen] = useState(() =>
    Capacitor.isNativePlatform() && readLocalPreference("mine.smsOnboarding") !== "done",
  );
  const [smsOnboardingError, setSmsOnboardingError] = useState("");
  const [smsOnboardingBusy, setSmsOnboardingBusy] = useState(false);

  useEffect(() => {
    if (!menuOpen) return undefined;
    const closeOnEscape = (event: KeyboardEvent) => { if (event.key === "Escape") setMenuOpen(false); };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [menuOpen]);

  useEffect(() => {
    saveLocalPreference("mine.theme", darkMode ? "dark" : "light");
  }, [darkMode]);
  const [importOpen, setImportOpen] = useState(false);
  const [personSearch, setPersonSearch] = useState("");
  const [authUser, setAuthUser] = useState<MineUser | null>(null);
  const [verificationToken] = useState(() => new URLSearchParams(window.location.search).get("verify") || "");
  const [resetToken] = useState(() => new URLSearchParams(window.location.search).get("reset") || "");
  const [authDialog, setAuthDialog] = useState(() => Boolean(resetToken));
  const [authLoading, setAuthLoading] = useState(true);
  const [authMode, setAuthMode] = useState<AuthMode>(() => resetToken ? "reset-confirm" : "signup");
  const [privacyBusy, setPrivacyBusy] = useState(false);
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
      })
      .catch(() => {
        if (!active) return;
        const lastUserId = readLocalPreference("mine.lastUserId");
        if (lastUserId) {
          setAuthUser({ id: lastUserId, email: "Offline account", role: "user", offline: true });
          setTransactions(readStoredTransactions(lastUserId));
          setAccountDetails(readAccountDetails(lastUserId));
        } else {
          setAuthUser(null);
          setTransactions(readStoredTransactions());
          setAccountDetails(readAccountDetails());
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
  };

  const persistAccountDetails = (next: AccountDetails[]) => {
    setAccountDetails(next);
    try {
      const key = authUser?.id ? scopedStorageKey("accountDetails", authUser.id) : "mine.accountDetails";
      window.localStorage.setItem(key, JSON.stringify(next));
    } catch {
      notify("Account details could not be saved in this browser.");
    }
  };
  const realTransactions = transactions.filter((item) => !item.demo);
  const relevantTransactions = transactions.filter((item) => !item.isOwnTransfer);
  const metrics = {
    income: relevantTransactions.filter((item) => item.type === "in").reduce((sum, item) => sum + cashFlowAmount(item), 0),
    expense: relevantTransactions.filter((item) => item.type === "out").reduce((sum, item) => sum + cashFlowAmount(item), 0),
    fees: transactions.reduce((sum, item) => sum + (item.fee || 0), 0),
    count: transactions.length,
    balances: getAccountBalances(transactions),
  };
  const sharedAccountSummaries = useMemo(() => {
    const savedAccounts = accountDetails.filter((item) => !item.demo);
    const summaries = new Map();
    getAccountBalances(transactions.filter((item) => !item.demo)).accounts.forEach((account) => {
      const digits = String(account.account || "").replace(/\D/g, "");
      const matchingAccounts = savedAccounts.filter((item) => item.provider === account.provider);
      const detail = savedAccounts.find((item) => item.provider === account.provider
        && item.accountNumber.replace(/\D/g, "") === digits)
        || (matchingAccounts.length === 1 ? matchingAccounts[0] : null);
      const key = `${account.provider}|${digits}`;
      summaries.set(key, {
        provider: account.provider,
        label: detail?.accountName || `${account.provider} account`,
        lastFour: digits.slice(-4),
        balance: account.balance,
        balanceDate: account.date || "",
      });
    });
    savedAccounts.forEach((account) => {
      const digits = account.accountNumber.replace(/\D/g, "");
      const key = `${account.provider}|${digits}`;
      if (!summaries.has(key)) {
        summaries.set(key, {
          provider: account.provider,
          label: account.accountName || `${account.provider} account`,
          lastFour: digits.slice(-4),
          balance: null,
          balanceDate: "",
        });
      }
    });
    return [...summaries.values()];
  }, [accountDetails, transactions]);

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
    if (!authUser?.shareAccountSummaries || authUser.offline || !sharedAccountSummaries.length) return;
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
      notify("No supported transaction messages found. Check the SMS text and try again.");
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
    notify(`${unique.length} transaction${unique.length === 1 ? "" : "s"} imported. Your data stays in this browser.`);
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
    try {
      if (authUser?.offline !== true) await financeApi("/api/auth/logout", { method: "POST" });
    } catch (error) {
      serverSignedOut = false;
      console.warn("Mine could not invalidate the server session during sign-out.", error);
    } finally {
      if (serverSignedOut) clearLocalPreference("mine.pendingLogout");
      else saveLocalPreference("mine.pendingLogout", "true");
      clearLocalAccountData(userId);
      setAuthUser(null);
      setTransactions(readStoredTransactions());
      setAccountDetails(readAccountDetails());
      setActivePage("Dashboard");
      notify(serverSignedOut ? "You are signed out." : "Signed out on this device. Connect to the internet to end the server session.");
    }
  };

  const saveAccountDetails = (details: Omit<AccountDetails, "id">) => {
    const lastFour = maskAccountNumber(details.accountNumber);
    const entry = {
      id: `${details.provider}|${lastFour.replace(/\D/g, "")}`,
      provider: details.provider,
      accountNumber: lastFour,
      accountName: details.accountName.trim(),
      holderName: details.holderName.trim(),
      demo: false,
    };
    const next = [...accountDetails.filter((item) => item.id !== entry.id), entry];
    persistAccountDetails(next);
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

  const filteredTransactions = transactions.filter((item) => {
    const term = search.trim().toLowerCase();
    const matchesSearch = !term || [item.person, item.sender, item.receiver, item.phone, item.sourceAccount, item.destinationAccount, item.account, item.reference, item.provider, item.description, item.category]
      .filter((value): value is string => Boolean(value)).some((value) => value.toLowerCase().includes(term));
    const matchesFilter = filter === "All" || (filter === "Money in" && item.type === "in") || (filter === "Money out" && item.type === "out");
    return matchesSearch && matchesFilter;
  });

  if (authLoading) {
    return <div className="auth-loading-screen"><img src="/icons/mine-logo.png" alt="" /><strong>Mine</strong><span>Loading your workspace…</span></div>;
  }

  return (
    <div className={`app-shell${darkMode ? " dark" : ""}${hideAmounts ? " amounts-hidden" : ""}`}>
      <aside className={`sidebar${menuOpen ? " sidebar-open" : ""}`}>
        <div className="brand">
          <div className="brand-mark"><img src="/icons/mine-logo.png" alt="" /></div>
          <span>Mine<span className="brand-period">.</span></span>
          <button className="icon-button mobile-close" onClick={() => setMenuOpen(false)} aria-label="Close menu"><X size={18} /></button>
        </div>
        <button className="profile-switcher">
          <div className="avatar avatar-user">{authUser ? authUser.email.slice(0, 1).toUpperCase() : "M"}</div>
          <span className="profile-copy"><strong>{authUser?.email || "Guest profile"}</strong><small>{authUser?.role === "owner" ? "Mine owner" : authUser ? "Email account" : "Demo account"}</small></span>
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
          <button className="icon-button mobile-menu" onClick={() => setMenuOpen((open) => !open)} aria-label={t(menuOpen ? "Close navigation menu" : "Open menu")} aria-expanded={menuOpen}><Menu size={20} /></button>
          <div className="mobile-brand-row"><div className="avatar avatar-user">{authUser ? authUser.email.slice(0, 1).toUpperCase() : "M"}</div><span><strong>{authUser?.email?.split("@")[0] || "Mine"}</strong><small>{authUser?.offline ? t("Offline account") : authUser ? t("Personal account") : t("Local demo")}</small></span></div>
            <div className="breadcrumbs"><span>Mine</span><span className="crumb-slash">/</span><strong>{t(activePage)}</strong></div>
          <div className="top-actions">
            <button className="icon-button privacy-toggle" onClick={() => setHideAmounts(v => !v)} aria-label={t(hideAmounts ? "Show balances" : "Hide balances")} aria-pressed={hideAmounts}>{hideAmounts ? <EyeOff size={20}/> : <Eye size={20}/>}</button>
            <button className="icon-button mobile-settings" onClick={() => setActivePage("Settings")} aria-label={t("Settings")}><Settings size={20}/></button>
            <label className="language-control"><span className="visually-hidden">{t("Language")}</span><select aria-label={t("Language")} value={language} onChange={(event) => setLanguage(event.target.value)}><option value="en">English</option><option value="am">አማርኛ</option></select></label>
            <div className="local-badge"><span /> {authUser?.offline ? t("Offline account") : authUser ? t("Email account") : t("Local demo")}</div>
            <button className="icon-button" aria-label={t("Notifications")} onClick={() => notify("You're all caught up.")}><Bell size={18} /></button>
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
            <button className="button button-primary" onClick={() => setImportOpen(true)}><Plus size={17} /> {t("Import SMS")}</button>
          </div>
          {transactions.some((item) => item.demo) && <div className="demo-banner"><span className="demo-dot" /><strong>{t("Demo data")}</strong><span>{t("Sample transactions are shown to help you explore. Import your SMS to see your own financial picture.")}</span><button onClick={() => setActivePage("Settings")}>{t("Learn more")} <ArrowRight size={13} /></button></div>}

          {activePage === "Dashboard" && <Dashboard transactions={transactions} balances={metrics.balances} dateRange={dateRange} setDateRange={setDateRange} onNavigate={setActivePage} onSelect={setSelected} onImport={() => setImportOpen(true)} />}
          {activePage === "Transactions" && <TransactionsPage items={filteredTransactions} search={search} setSearch={setSearch} filter={filter} setFilter={setFilter} onSelect={setSelected} onImport={() => setImportOpen(true)} />}
          {activePage === "People" && <PeoplePage items={transactions} query={personSearch} setQuery={setPersonSearch} onSelect={setSelected} />}
          {activePage === "Calendar" && <CalendarPage items={transactions} month={month} setMonth={setMonth} selectedDay={selectedDay} setSelectedDay={setSelectedDay} onSelect={setSelected} />}
          {activePage === "Analytics" && <AnalyticsPage items={transactions} dateRange={dateRange} setDateRange={setDateRange} />}
          {activePage === "All accounts" && <WalletsPage items={transactions} balances={metrics.balances} savedAccounts={accountDetails} onSaveAccount={saveAccountDetails} />}
          {activePage === "Owner console" && authUser?.role === "owner" && <OwnerConsole />}
          {activePage === "Owner console" && authUser?.role !== "owner" && <EmptyPanel title="Owner sign-in required" detail="Sign in with the configured owner email to open the management console." />}
          {activePage === "Settings" && <SettingsPage darkMode={darkMode} setDarkMode={setDarkMode} authUser={authUser} privacyBusy={privacyBusy} onPrivacyChange={updatePrivacySettings} onClear={() => { clearLocalAccountData(authUser?.id); persist([]); persistAccountDetails([]); notify("Transaction history, account details, and category rules deleted from this browser."); }} onReset={() => { if (!window.confirm(t("Replace current history with sample demo transactions?"))) return; persist(DEMO_TRANSACTIONS); persistAccountDetails([]); notify("Demo data restored."); }} />}
        </div>
      </main>

      <nav className="mobile-tab-bar" aria-label={t("Primary navigation")}>
        {mobileNavigation.map(({ name, label, icon: Icon }) => (
          <button key={name} className={`mobile-tab${activePage === name ? " active" : ""}`} aria-current={activePage === name ? "page" : undefined} onClick={() => setActivePage(name)}>
            <Icon size={21} strokeWidth={1.8} /><span>{t(label)}</span>
          </button>
        ))}
      </nav>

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
      {selected && <TransactionDialog item={selected} onClose={() => setSelected(null)} onCategory={updateCategory} />}
      {notice && <div className="toast"><Check size={17} />{t(notice)}<button onClick={() => setNotice("")} aria-label={t("Dismiss")}><X size={15} /></button></div>}
      <input ref={fileRef} type="file" accept=".txt,.csv,text/plain,text/csv" className="visually-hidden" onChange={(event) => importFile(event.target.files?.[0])} />
    </div>
  );
}

function Dashboard({ transactions, balances, dateRange, setDateRange, onNavigate, onSelect, onImport }: DashboardProps) {
  const t = useTranslate();
  const [mobileRange, setMobileRange] = useState("This week");
  const mobilePeriodTransactions = filterTransactionsByPeriod(transactions, mobileRange);
  const mobileIncome = mobilePeriodTransactions.filter((item) => item.type === "in" && !item.isOwnTransfer).reduce((sum, item) => sum + cashFlowAmount(item), 0);
  const mobileExpense = mobilePeriodTransactions.filter((item) => item.type === "out" && !item.isOwnTransfer).reduce((sum, item) => sum + cashFlowAmount(item), 0);
  const mobileCategories = mobilePeriodTransactions.filter((item) => item.type === "out" && !item.isOwnTransfer).reduce((result, item) => {
    result[item.category || "Other"] = (result[item.category || "Other"] || 0) + item.amount;
    return result;
  }, {} as Record<string, number>);
  const [topIdentifiedCategory] = numericEntries(mobileCategories).filter(([name]) => name !== "Other").sort((a, b) => b[1] - a[1]);
  const mobileTopCategory = topIdentifiedCategory && topIdentifiedCategory[1] > (mobileCategories.Other || 0) ? topIdentifiedCategory : null;
  const mobileRangeLabel = t(mobileRange === "Today" ? "Day" : mobileRange === "This week" ? "Week" : mobileRange === "This month" ? "Month" : mobileRange === "This quarter" ? "Quarter" : "Year");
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
    result[item.category || "Other"] = (result[item.category || "Other"] || 0) + item.amount;
    return result;
  }, {} as Record<string, number>);
  const topCategories = numericEntries(categories).sort((a, b) => b[1] - a[1]).slice(0, 4);
  return <>
    <section className="mobile-overview" aria-label={t("Financial overview")}>
      <article className="mobile-wallet-summary">
        <div className="mobile-wallet-heading"><div><span>{t("Total balances")}</span><strong>{balances.accounts.length ? money(balances.total) : t("Not available")}</strong></div><button onClick={() => onNavigate("All accounts")}>{t("Wallets")} <ChevronRight size={16} /></button></div>
        {balances.accounts.length ? <><div className="mobile-wallet-chart" aria-hidden="true">{balances.accounts.map((account, index) => <span key={index} style={{flex: Math.max(account.balance, 0), background: account.provider === "Telebirr" ? "#76955e" : account.provider === "Commercial Bank of Ethiopia" ? "#a46c9f" : "#6d8eb5"}}/>)}</div><div className="mobile-wallet-list">{balances.accounts.slice(0, 3).map((account) => <div className="mobile-wallet-row" key={`${account.provider}-${account.account || "account"}`}><span className="mobile-wallet-dot" style={{background: account.provider === "Telebirr" ? "#76955e" : account.provider === "Commercial Bank of Ethiopia" ? "#a46c9f" : "#6d8eb5"}} /><span className="mobile-wallet-name">{t(account.provider)} <small>{account.account || t("No account number")}</small></span><strong>{money(account.balance)}</strong></div>)}</div></> : <p className="mobile-wallet-empty">{t("Import a balance SMS to see your wallets here.")}</p>}
      </article>

      <button className="mobile-import-button" onClick={onImport}><CloudUpload size={18}/>{t("Import SMS")}</button><article className="mobile-period-card">
        <div className="mobile-section-heading"><h2>{t("Current periods")}</h2><span>{mobilePeriodTransactions.length} {t("transactions")}</span></div>
        <div className="mobile-period-tabs" role="tablist" aria-label={t("Reporting period")}>
          {["Today", "This week", "This month", "This quarter", "This year"].map((period) => <button key={period} role="tab" aria-selected={mobileRange === period} className={mobileRange === period ? "active" : ""} onClick={() => setMobileRange(period)}>{t(period === "Today" ? "Day" : period === "This week" ? "Week" : period === "This month" ? "Month" : period === "This quarter" ? "Quarter" : "Year")}</button>)}
        </div>
        <div className="mobile-period-net"><span>{t("Net")}</span><strong className={mobileIncome - mobileExpense >= 0 ? "positive-text" : "negative-text"}>{money(mobileIncome - mobileExpense)}</strong></div>
        <div className="mobile-period-flow"><div><span><ArrowDownLeft size={17} /> {t("Money in")}</span><strong>{money(mobileIncome)}</strong></div><div><span><ArrowUpRight size={17} /> {t("Money out")}</span><strong>{money(mobileExpense)}</strong></div></div>
      </article>

      {mobileTopCategory && <button className="mobile-insight-card" onClick={() => onNavigate("Analytics")}><span className="mobile-insight-icon"><BarChart3 size={19} /></span><span><small>{t("Top spending category")} · {mobileRangeLabel}</small><strong>{t(mobileTopCategory[0])}</strong><em>{money(mobileTopCategory[1])} · {Math.round(mobileTopCategory[1] / Math.max(mobileExpense, 1) * 100)}% {t("of spending")}</em></span><ChevronRight size={18} /></button>}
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
        <div className="panel-heading"><div><h2>{t("Cash flow")}</h2><p>{t("Income and expenses across your activity")}</p></div><select className="select-button period-selector" aria-label={t("Reporting period")} value={dateRange} onChange={(event) => setDateRange(event.target.value)}><option value="This week">{t("This week")}</option><option value="This month">{t("This month")}</option><option value="This year">{t("This year")}</option></select></div>
        <div className="cashflow-totals"><div><span className="legend-dot income-dot" />{t("Money in")} <strong>{money(income)}</strong></div><div><span className="legend-dot expense-dot" />{t("Money out")} <strong>{money(expense)}</strong></div></div>
        <div className="cashflow-bars" aria-label={t("Income and expense comparison")}>
          {[{ name: "Income", value: income, tone: "income" }, { name: "Expenses", value: expense, tone: "expense" }].map((item) => <div className="bar-row" key={item.name}><span>{t(item.name)}</span><div className="bar-track"><div className={`bar-fill ${item.tone}`} style={{ width: `${Math.max((item.value / max) * 100, item.value ? 8 : 0)}%` }} /></div><strong>{Math.round(item.value / max * 100)}%</strong></div>)}
        </div>
        <div className="cashflow-note"><span className="note-icon"><ArrowRight size={14} /></span><span>{t("Your net cash flow is")} <strong>{money(income - expense)}</strong> {t("across the records shown.")}</span></div>
      </div>
      <div className="panel spending-panel">
        <div className="panel-heading"><div><h2>{t("Spending breakdown")}</h2><p>{t("By category")}</p></div><button className="icon-button small-icon" onClick={() => onNavigate("Analytics")} aria-label={t("See analytics")}><ArrowRight size={17} /></button></div>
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

function MetricCard({ label, value, trend, icon: Icon, tone }: MetricProps) {
  const t = useTranslate();
  const trendText = trend.endsWith(" transactions")
    ? `${trend.slice(0, -" transactions".length)} ${t("transactions")}`
    : t(trend);
  return <div className={`metric-card${label === "Total balances" ? " balance-card" : ""}`}><div className="metric-top"><span className="metric-label">{t(label)}</span><span className={`metric-icon ${tone}`}><Icon size={17} /></span></div><div className="metric-value">{value}</div><div className="metric-foot"><span>{trendText}</span><span className={`metric-indicator ${tone}`}><span /></span></div></div>;
}

function TransactionsPage({ items, search, setSearch, filter, setFilter, onSelect, onImport }: TransactionsProps) {
  const t = useTranslate();
  const [provider, setProvider] = useState("All providers");
  const [sort, setSort] = useState({ field: "date", direction: "desc" });
  const [showFilters, setShowFilters] = useState(false);
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [amountFrom, setAmountFrom] = useState("");
  const [amountTo, setAmountTo] = useState("");
  const [period, setPeriod] = useState<ViewPeriod>("Month");
  const [anchor, setAnchor] = useState(() => items.map(item => item.date?.slice(0,10)).filter((date): date is string => Boolean(date && /^\d{4}-\d{2}-\d{2}$/.test(date))).sort().at(-1) || getTodayAddis());
  const [selectedDay, setSelectedDay] = useState("");
  const bounds = periodBounds(anchor, period);
  const movePeriod = (step: number) => {
    const d = new Date(anchor + "T12:00:00Z");
    if (period === "Week") d.setUTCDate(d.getUTCDate() + step * 7);
    else { d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() + step * (period === "Year" ? 12 : period === "Quarter" ? 3 : 1)); }
    setAnchor(d.toISOString().slice(0,10)); setSelectedDay("");
  };
  const selectDay = (day: string) => {
    if (day.length === 7) { setAnchor(day + "-01"); setPeriod("Month"); setSelectedDay(""); }
    else setSelectedDay(day);
  };
  const results = items.filter((item) => (
    (period === "All" || (item.date >= bounds.start && item.date <= bounds.end))
    && (!selectedDay || item.date.slice(0,10) === selectedDay) &&
    (provider === "All providers" || item.provider === provider)
    && (!dateFrom || (item.date || "") >= dateFrom)
    && (!dateTo || (item.date || "") <= dateTo)
    && (!amountFrom || item.amount >= Number(amountFrom))
    && (!amountTo || item.amount <= Number(amountTo))
  )).sort((a, b) => {
    const left = sort.field === "amount" ? a.amount : a.date || "";
    const right = sort.field === "amount" ? b.amount : b.date || "";
    const comparison = left > right ? 1 : left < right ? -1 : 0;
    return sort.direction === "desc" ? -comparison : comparison;
  });
  const toggleSort = (field: "date" | "amount") => setSort((current) => ({ field, direction: current.field === field && current.direction === "desc" ? "asc" : "desc" }));
  return <section className="panel full-panel transaction-page">
    <TransactionPeriodOverview items={items} period={period} anchor={anchor} selectedDay={selectedDay}
      onPeriod={p => { setPeriod(p); setSelectedDay(""); }} onMove={movePeriod} onDay={selectDay}/>
    <div className="table-toolbar"><div className="search-field"><Search size={16} /><input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t("Search name, phone or reference...")} aria-label={t("Search transactions")} />{search && <button onClick={() => setSearch("")} aria-label={t("Clear search")}><X size={15} /></button>}</div>
      <div className="toolbar-filters"><select aria-label={t("Filter by transaction type")} value={filter} onChange={(e) => setFilter(e.target.value)}><option value="All">{t("All")}</option><option value="Money in">{t("Money in")}</option><option value="Money out">{t("Money out")}</option></select><select aria-label={t("Filter by provider")} value={provider} onChange={(e) => setProvider(e.target.value)}><option value="All providers">{t("All providers")}</option>{PROVIDERS.map((name) => <option key={name}>{name}</option>)}</select><button className="button button-secondary" onClick={() => setShowFilters(!showFilters)}><Filter size={15} /> {t("Filters")}</button><button className="button button-secondary" onClick={onImport}><CloudUpload size={16} /> {t("Import")}</button></div>
    </div>
    {showFilters && <div className="advanced-filters"><label>{t("From date")}<input type="date" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} /></label><label>{t("To date")}<input type="date" value={dateTo} onChange={(e) => setDateTo(e.target.value)} /></label><label>{t("Min amount")}<input type="number" min="0" value={amountFrom} onChange={(e) => setAmountFrom(e.target.value)} placeholder="0.00" /></label><label>{t("Max amount")}<input type="number" min="0" value={amountTo} onChange={(e) => setAmountTo(e.target.value)} placeholder={t("Any")} /></label></div>}
    <div className="table-summary"><span><strong>{results.length}</strong> {t("transactions")}</span><span className="table-sort"><Filter size={14} /> {t("Sort by")} <button onClick={() => toggleSort("date")}>{t("date")}</button><button onClick={() => toggleSort("amount")}>{t("amount")}</button></span></div>
    {results.length ? <><div className="transaction-mobile-list"><TransactionRows items={results} onSelect={onSelect}/></div><div className="transaction-desktop-table"><TransactionTable items={results} onSelect={onSelect} /></div></> : <EmptyState title="No transactions found" detail={search ? "Try a different search or filter." : "Import a bank SMS to start organizing your money."} action={onImport} />}
  </section>;
}

function PeoplePage({ items, query, setQuery, onSelect }: PeopleProps) {
  const t = useTranslate();
  const people = useMemo(() => {
    const map = new Map();
    items.forEach((item) => {
      const name = item.person || item.sender || item.receiver;
      if (!name || name === "Unknown") return;
      const key = partyKey(item);
      if (!key) return;
      if (!map.has(key)) map.set(key, { key, name, items: [], received: 0, sent: 0, phone: counterpartyAccount(item) });
      const person = map.get(key);
      person.items.push(item);
      if (item.type === "in") person.received += item.amount;
      else person.sent += item.amount;
    });
    return [...map.values()].filter((person) => person.name.toLowerCase().includes(query.toLowerCase()) || (person.phone || "").includes(query)).sort((a, b) => (b.received + b.sent) - (a.received + a.sent));
  }, [items, query]);
  const [person, setPerson] = useState<PersonGroup | null>(null);
  return <>
    <div className="people-toolbar"><div className="search-field"><Search size={16} /><input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t("Search people or phone numbers...")} aria-label={t("Search people or phone numbers...")} /><span className="visually-hidden">{t("Search people or phone numbers...")}</span></div><span className="muted-copy">{people.length} {t("people found")}</span></div>
    {person ? <section className="panel person-detail"><button className="back-link" onClick={() => setPerson(null)}><ChevronLeft size={16} /> {t("All people")}</button><div className="person-profile"><div className="avatar person-avatar">{person.name.split(" ").map((part: string) => part[0]).slice(0, 2).join("")}</div><div><h2>{person.name}</h2><p>{person.phone || t("No phone number in messages")} · {person.items.length} {t("transactions")}</p></div></div><div className="person-totals"><div><span>{t("Money received")}</span><strong className="positive-text">{money(person.received)}</strong></div><div><span>{t("Money sent")}</span><strong>{money(person.sent)}</strong></div></div><TransactionRows items={person.items} onSelect={onSelect} /></section>
      : people.length ? <section className="people-grid">{people.map((entry) => <button className="panel person-card" key={entry.key} onClick={() => setPerson(entry)}><div className="person-card-top"><div className="avatar person-avatar">{entry.name.split(" ").map((part: string) => part[0]).slice(0, 2).join("")}</div><ArrowRight size={16} /></div><h3>{entry.name}</h3><p>{entry.phone || `${entry.items.length} ${t("transactions")}`}</p><div className="person-card-stats"><span>{t("Received")} <strong>{money(entry.received)}</strong></span><span>{t("Sent")} <strong>{money(entry.sent)}</strong></span></div></button>)}</section> : <EmptyPanel title="No people found" detail="People identified in imported messages will appear here." />}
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
  const changeMonth = (step: number) => setMonth(new Date(Date.UTC(year, monthIndex + step, 15)));
  return <div className="calendar-layout"><section className="panel calendar-panel">
    <div className="calendar-heading"><div><h2>{month.toLocaleDateString(dateLocale, { month: "long", year: "numeric", timeZone: "UTC" })}</h2><p>{t("Income and expenses by day")}</p></div><div className="calendar-controls"><button className="button button-secondary today-button" onClick={() => { const todayDate = getTodayAddis(); const [todayYear, todayMonth] = todayDate.split("-").map(Number); setMonth(new Date(Date.UTC(todayYear, todayMonth - 1, 15))); setSelectedDay(todayDate); }}>{t("Today")}</button><button className="icon-button" onClick={() => changeMonth(-1)} aria-label={t("Previous month")}><ChevronLeft size={17} /></button><button className="icon-button" onClick={() => changeMonth(1)} aria-label={t("Next month")}><ChevronRight size={17} /></button></div></div>
    <div className="calendar-grid weekdays">{["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((day) => <div key={day}>{t(day)}</div>)}</div>
    <div className="calendar-grid">{cells.map((day, index) => {
      const date = day ? `${year}-${String(monthIndex + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}` : "";
      const stat = dayStats[date];
      return <button key={`${date}-${index}`} disabled={!day} onClick={() => setSelectedDay(date)} className={`calendar-cell${selectedDay === date ? " selected" : ""}${today === date ? " today" : ""}${stat ? " has-activity" : ""}`}>
        {day && <><span className="calendar-day-number">{day}</span>{stat && <span className="day-activity"><span className="day-in">+{shortMoney(stat.income)}</span><span className="day-out">−{shortMoney(stat.expense)}</span></span>}</>}
      </button>;
    })}</div>
  </section><aside className="panel day-detail"><p className="eyebrow">{t("DAILY ACTIVITY")}</p><h2>{new Date(`${selectedDay}T12:00:00Z`).toLocaleDateString(dateLocale, { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" })}</h2>{dayStats[selectedDay] ? <><div className="day-summary"><div><span>{t("Money in")}</span><strong className="positive-text">{money(dayStats[selectedDay].income)}</strong></div><div><span>{t("Money out")}</span><strong>{money(dayStats[selectedDay].expense)}</strong></div><div><span>{t("Net flow")}</span><strong>{money(dayStats[selectedDay].income - dayStats[selectedDay].expense)}</strong></div></div><p className="day-count">{dayStats[selectedDay].count} {t("transactions")}</p><TransactionRows items={selectedItems} onSelect={onSelect} /></> : <EmptyState title="A quiet day" detail="No activity recorded for this date." />}</aside></div>;
}

function AnalyticsPage({ items, dateRange, setDateRange }: AnalyticsProps) {
  const t = useTranslate();
  const { language } = useContext(LanguageContext);
  const now = new Date(`${getTodayAddis()}T12:00:00+03:00`);
  const filtered = filterTransactionsByPeriod(items, dateRange);
  const totals = filtered.filter((item) => !item.isOwnTransfer).reduce((sum, item) => {
    sum[item.type] += cashFlowAmount(item);
    return sum;
  }, { in: 0, out: 0 });
  const days = Array.from({ length: 7 }, (_, index) => {
    const date = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 6 + index, 12);
    const label = date.toLocaleDateString(language === "am" ? "am-ET-u-ca-gregory" : "en-ET", { weekday: "short" });
    const dateKey = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
    const dayItems = items.filter((item) => item.date?.slice(0, 10) === dateKey && !item.isOwnTransfer);
    return { label, income: dayItems.filter((item) => item.type === "in").reduce((sum, item) => sum + cashFlowAmount(item), 0), expense: dayItems.filter((item) => item.type === "out").reduce((sum, item) => sum + cashFlowAmount(item), 0) };
  });
  const max = Math.max(...days.flatMap((day) => [day.income, day.expense]), 1);
  const fees = filtered.reduce((sum, item) => sum + (item.fee || 0), 0);
  const categories = filtered.filter((item) => item.type === "out" && !item.isOwnTransfer).reduce((sum, item) => { const category = item.category || "Other"; sum[category] = (sum[category] || 0) + item.amount; return sum; }, {} as Record<string, number>);
  return <>
    <section className="analytics-toolbar"><div><strong>{t("Reporting period")}</strong><span>{t("All figures calculated from transaction records")}</span></div><select value={dateRange} onChange={(e) => setDateRange(e.target.value)}><option>This week</option><option>This month</option><option>This year</option></select></section>
    <section className="analytics-metrics"><MetricCard label="Total income" value={money(totals.in)} trend={dateRange} icon={ArrowDownLeft} tone="green" /><MetricCard label="Total expenses" value={money(totals.out)} trend={dateRange} icon={ArrowUpRight} tone="orange" /><MetricCard label="Net cash flow" value={money(totals.in - totals.out)} trend="Income minus expenses" icon={BarChart3} tone="purple" /><MetricCard label="Transaction fees" value={money(fees)} trend={`${filtered.length} transactions`} icon={CreditCard} tone="blue" /></section>
    <div className="analytics-grid"><section className="panel weekly-chart"><div className="panel-heading"><div><h2>{t("Daily activity")}</h2><p>{t("Last 7 days · ETB")}</p></div><div className="chart-legend"><span><i className="income-dot" />{t("Money in")}</span><span><i className="expense-dot" />{t("Money out")}</span></div></div><div className="column-chart">{days.map((day) => <div className="chart-column-group" key={day.label}><div className="chart-columns"><div className="chart-column income-column" style={{ height: `${Math.max(day.income / max * 100, day.income ? 8 : 2)}%` }} title={`${t("Income")} ${money(day.income)}`} /><div className="chart-column expense-column" style={{ height: `${Math.max(day.expense / max * 100, day.expense ? 8 : 2)}%` }} title={`${t("Expenses")} ${money(day.expense)}`} /></div><span>{day.label}</span></div>)}</div></section>
      <section className="panel analytics-categories"><div className="panel-heading"><div><h2>{t("Spending categories")}</h2><p>{t(dateRange)}</p></div></div>{Object.keys(categories).length ? numericEntries(categories).sort((a, b) => b[1] - a[1]).slice(0, 6).map(([name, value]) => <div className="analytic-category" key={name}><div><span>{t(name)}</span><strong>{money(value)}</strong></div><div className="progress-track"><span style={{ width: `${value / Math.max(totals.out, 1) * 100}%` }} /></div></div>) : <EmptyState title="No spending data" detail="Expenses will be categorized here." />}</section></div>
    <div className="insight-card"><span className="insight-icon"><CircleHelp size={18} /></span><div><strong>{t("Own-account transfers are excluded")}</strong><p>{t("Moving money between your own accounts won’t be counted as income or spending.")} {t("Categories come from SMS details; unclear transactions stay in Other. Cash flow uses a total only when the bank message states one.")}</p></div></div>
  </>;
}

function WalletsPage({ items, balances, savedAccounts, onSaveAccount }: WalletProps) {
  const { language } = useContext(LanguageContext);
  const t = useTranslate();
  const [addingAccount, setAddingAccount] = useState(false);
  const providers = [...new Set([...PROVIDERS, ...items.map((item) => item.provider)])];
  const accounts: { provider: string; balance: number | null; date: string; account: string; accountHolder: string; id: string; accountName: string; holderName: string; accountNumber: string; verified: boolean }[] = balances.accounts.map((account) => {
    const digits = String(account.account || "").replace(/\D/g, "");
    const exact = savedAccounts.find((item) => item.provider === account.provider && item.accountNumber.replace(/\D/g, "") === digits);
    const providerAccounts = savedAccounts.filter((item) => item.provider === account.provider);
    const detail = exact || (providerAccounts.length === 1 ? providerAccounts[0] : null);
    return {
      ...account,
      id: `${account.provider}|${digits}`,
      accountName: detail?.accountName || `${account.provider} account`,
      holderName: detail?.holderName || account.accountHolder || "",
      accountNumber: detail?.accountNumber || account.account || "",
      verified: true,
    };
  });
  savedAccounts.forEach((detail) => {
    const digits = detail.accountNumber.replace(/\D/g, "");
    if (!accounts.some((account) => account.provider === detail.provider && account.accountNumber.replace(/\D/g, "") === digits)) {
      accounts.push({ ...detail, id: detail.id, account: detail.accountNumber, accountHolder: detail.holderName, balance: null, date: "", verified: false });
    }
  });
  return <>
    <section className="wallet-summary panel"><div className="wallet-summary-icon"><Wallet size={19} /></div><div><p>{t("Total verified balances")}</p><h2>{money(balances.total)}</h2><span>{t("Only account balances reported in transaction SMS are included.")}</span></div><span className="verified-tag"><ShieldCheck size={14} /> {t("SMS verified")}</span></section>
    <div className="accounts-heading"><div><h2>{t("All accounts")} <span>{accounts.length}</span></h2><p>{t("Account numbers are masked. Add a name to recognize each wallet.")}</p></div><button className="button button-primary" onClick={() => setAddingAccount(true)}><Plus size={16} /> {t("Add account details")}</button></div>
    <section className="wallet-grid">{accounts.map((account, index) => <article className={`wallet-card account-card account-card-${index % 3}`} key={account.id}><div className="account-card-top"><ProviderLogo name={account.provider} /><span className="wallet-provider">{account.provider}</span><strong className="account-balance">{account.balance == null ? "—" : money(account.balance)}</strong></div><p className="account-number">{account.accountNumber || t("Account number not provided")}{account.accountNumber && <span>{t("Last four digits only")}</span>}</p><h3>{account.holderName || t("Account holder not provided")}</h3><div className="wallet-card-bottom"><span>{account.accountName || `${account.provider} ${t("account")}`}</span><span>{account.verified ? `SMS · ${prettyDate(account.date, language)}` : t("Add a balance SMS")}</span></div><span className={`account-status${account.verified ? " confirmed" : ""}`}>{account.verified ? <><ShieldCheck size={12} /> {t("Verified balance")}</> : t("Waiting for SMS balance")}</span></article>)}
      {!accounts.length && <div className="panel wallet-empty"><Wallet size={26} /><h3>{t("No accounts yet")}</h3><p>{t("Add account details, then import a transaction SMS to verify its balance.")}</p></div>}
      <button className="panel add-wallet" onClick={() => setAddingAccount(true)}><span><Plus size={20} /></span><strong>{t("Add another account")}</strong><small>{t("Store a name and only the last four digits")}</small></button>
    </section>
    <section className="provider-note"><ShieldCheck size={17} /><span>{t("Only account names and masked last-four digits are saved from this form. Balances come from SMS; Mine never asks for bank passwords, PINs, or direct account access.")}</span></section>
    <p className="supported-providers">{t("Supported providers:")} {providers.join(" · ")}</p>
    {addingAccount && <AccountDetailsDialog onClose={() => setAddingAccount(false)} onSave={(details) => { onSaveAccount(details); setAddingAccount(false); }} />}
  </>;
}

function AccountDetailsDialog({ onClose, onSave }: AccountDialogProps) {
  const t = useTranslate();
  const [provider, setProvider] = useState(PROVIDERS[0]);
  const [accountName, setAccountName] = useState("");
  const [holderName, setHolderName] = useState("");
  const [accountNumber, setAccountNumber] = useState("");
  const [error, setError] = useState("");
  const save = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (accountNumber.replace(/\D/g, "").length < 4) {
      setError(t("Enter at least four account-number digits so the last four can be saved."));
      return;
    }
    if (!accountName.trim() || !holderName.trim()) {
      setError(t("Enter an account name and account-holder name."));
      return;
    }
    onSave({ provider, accountName, holderName, accountNumber });
  };
  return <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}><section className="modal account-modal" role="dialog" aria-modal="true" aria-labelledby="account-modal-title">
    <div className="modal-heading"><div><span className="modal-icon"><Wallet size={19} /></span><div><h2 id="account-modal-title">{t("Add account details")}</h2><p>{t("Only the last four account digits are saved.")}</p></div></div><button className="icon-button" onClick={onClose} aria-label={t("Close")}><X size={18} /></button></div>
    <form className="auth-form" onSubmit={save}>
      <label>{t("Bank or wallet")}<select value={provider} onChange={(event) => setProvider(event.target.value)}>{PROVIDERS.map((name) => <option key={name}>{name}</option>)}</select></label>
      <label>{t("Account name")}<input required maxLength={60} value={accountName} onChange={(event) => setAccountName(event.target.value)} placeholder={t("Everyday CBE")} /></label>
      <label>{t("Account holder")}<input required maxLength={80} value={holderName} onChange={(event) => setHolderName(event.target.value)} placeholder={t("Name on the account")} /></label>
      <label>{t("Account number")}<input required inputMode="numeric" autoComplete="off" maxLength={40} value={accountNumber} onChange={(event) => setAccountNumber(event.target.value)} placeholder={t("Enter number to save its last four digits")} /></label>
      <p className="account-mask-note"><ShieldCheck size={14} /> {t("The full number is discarded when you save; only its last four digits are kept on this device.")}</p>
      {error && <p className="form-error" role="alert">{error}</p>}
      <div className="modal-actions"><button type="button" className="button button-secondary" onClick={onClose}>{t("Cancel")}</button><button className="button button-primary">{t("Save account")}</button></div>
    </form>
  </section></div>;
}

function SettingsPage({ darkMode, setDarkMode, authUser, privacyBusy, onPrivacyChange, onClear, onReset }: SettingsProps) {
  const t = useTranslate();
  const usageSharing = authUser?.shareUsage === true;
  const accountSharing = authUser?.shareAccountSummaries === true;
  return <div className="settings-layout">
    <section className="panel settings-panel">
      <div className="settings-section-head"><div className="settings-icon"><Sun size={18} /></div><div><h2>{t("Appearance")}</h2><p>{t("Make Mine feel like yours.")}</p></div></div>
      <div className="setting-row"><div><strong>{t("Dark mode")}</strong><span>{t("Use a darker color theme.")}</span></div><button role="switch" aria-label={t("Dark mode")} aria-checked={darkMode} className={`switch${darkMode ? " on" : ""}`} onClick={() => setDarkMode(!darkMode)}><span /></button></div>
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
  const previews = useMemo(() => parseSmsBatch(splitSmsText(previewText)), [previewText]);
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
  return <div className="modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}><section className="modal import-modal" role="dialog" aria-modal="true" aria-labelledby="import-title">
    <div className="modal-heading"><div><span className="modal-icon"><CloudUpload size={19} /></span><div><h2 id="import-title">{t("Import transactions")}</h2><p>{t("Private by design. Your messages stay on this device.")}</p></div></div><button className="icon-button" onClick={onClose} aria-label={t("Close")}><X size={18} /></button></div>
    <div className="import-tabs"><button className="import-tab active"><FileText size={15} /> {t("Paste SMS")}</button><button className="import-tab" onClick={() => fileRef.current?.click()}><Download size={15} /> {t("Upload file")}</button></div>
    <label className="field-label" htmlFor="sms-message">{t("Bank or mobile money message")}</label><textarea id="sms-message" rows={5} value={smsText} onChange={(e) => setSmsText(e.target.value)} placeholder={t("Paste a transaction SMS here, for example:")} />
    {smsText.trim() && (preview?.amount
      ? <><div className="parse-preview parsed"><Check size={16} /><div><strong>{previews.length > 1 ? `${previews.length} ${t("transactions detected")}` : `${preview.provider} · ${t(preview.type === "in" ? "Money in" : "Money out")}`}</strong><span>{previews.length > 1 ? t("Messages are separated and checked before import.") : `${money(preview.amount)}${preview.person ? ` · ${preview.person}` : ""}${preview.reference ? ` · ${t("Ref")} ${preview.reference}` : ""}`}</span></div><strong>{previews.length > 1 ? money(previews.reduce((sum, item) => sum + item.amount, 0)) : money(preview.amount)}</strong></div>{previews.length > 1 && <div className="import-detected-list" aria-label={t("Detected transactions")}>{previews.slice(0, 8).map((item, index) => <div className="import-detected-row" key={`${item.reference || item.messageId || item.date}-${index}`}><span><strong>{item.person || t(item.description || "")}</strong><small>{item.provider} · {item.type === "in" ? t("Money in") : t("Money out")}{item.reference ? ` · ${item.reference}` : ""}</small></span><b className={item.type === "in" ? "positive-text" : ""}>{item.type === "in" ? "+" : "−"}{money(item.amount)}</b>{item.receiptUrl && <FileText size={14} aria-label={t("Receipt available")} />}</div>)}{previews.length > 8 && <p>{previews.length - 8} {t("more transactions")}</p>}</div>}</>
      : <div className="parse-preview"><CircleHelp size={16} /><div><strong>{t("Message not recognized yet")}</strong><span>{t("We couldn’t confidently identify a transaction amount and direction.")}</span></div></div>)}
    {smsText.trim() && !preview?.amount && <div className="parser-feedback"><button className="auth-mode-toggle" onClick={() => setReportOpen(!reportOpen)}>{t(reportOpen ? "Close parser feedback" : "Report a parsing problem")}</button>{reportOpen && (authUser ? <div className="report-form"><p>{t("Describe what failed without including the SMS text, account number, or PIN.")}</p><textarea value={reportText} onChange={(event) => setReportText(event.target.value)} maxLength={1000} placeholder={t("For example: Telebirr transfer-out messages are not detected.")} /><button className="button button-secondary" disabled={reportBusy || reportText.trim().length < 8} onClick={sendReport}>{reportBusy ? t("Sending…") : t("Send redacted feedback")}</button>{reportError && <p className="form-error" role="alert">{reportError}</p>}</div> : <p className="report-login-note">{t("Sign in to send parser feedback. The original SMS is never sent with a report.")}</p>)}</div>}
    <div className="import-hint"><LockKeyhole size={14} /><span>{Capacitor.isNativePlatform() ? t("Mine requests SMS access only after you tap scan. Matching bank messages are filtered and parsed on this device; SMS content is not uploaded.") : t("SMS permission isn’t available in a web browser. This import is processed locally and never uploaded.")}</span></div>
    {Capacitor.isNativePlatform() && <div className="android-scan"><button className="button button-secondary" disabled={scanBusy} onClick={scanInbox}>{scanBusy ? t("Scanning messages…") : t("Scan inbox on this Android device")}</button>{scanError && <p className="form-error" role="alert">{scanError}</p>}</div>}
    <div className="modal-actions"><button className="button button-secondary" onClick={() => fileRef.current?.click()}><CloudUpload size={16} /> {t("Choose .txt or .csv file")}</button><button className="button button-primary" disabled={!preview?.amount} onClick={() => onImport(splitSmsText(smsText))}>{t(previews.length > 1 ? "Import transactions" : "Import message")} <ArrowRight size={15} /></button></div>
  </section></div>;
}

function TransactionDialog({ item, onClose, onCategory }: TransactionDialogProps) {
  const { language } = useContext(LanguageContext);
  const t = useTranslate();
  const rows = [
    [t("Transaction name"), t(item.description || "") || t(item.type === "in" ? "Money received" : "Money sent")],
    [t("Transaction type"), t(item.type === "in" ? "Money in" : "Money out")],
    [t("Provider"), item.provider],
    [t("Person"), item.person || t("Not identified")],
    [t("Phone number"), item.phone || "—"],
    [t("From account"), item.sourceAccount || item.account || "—"],
    [t("To account"), item.destinationAccount || "—"],
    [t("Reference"), item.reference || "—"],
    [t("Receipt link"), item.receiptUrl ? t("Receipt available") : item.receiptHost ? t("Untrusted receipt link") : t("Not included in message")],
    ...(item.receiptHost ? [[t("Receipt domain"), item.receiptHost]] : []),
    [t("Date and time"), item.date ? `${prettyDate(item.date, language)}${item.time ? ` · ${item.time} EAT` : ""}` : t("Not provided")],
    [t("Transaction fee"), item.fee ? money(item.fee || 0) : "—"],
    ...(item.feeBreakdown?.serviceCharge ? [[t("Service charge"), money(item.feeBreakdown.serviceCharge)]] : []),
    ...(item.feeBreakdown?.vat ? [[t("VAT"), money(item.feeBreakdown.vat)]] : []),
    ...(item.feeBreakdown?.disasterRecovery ? [[t("Disaster recovery"), money(item.feeBreakdown.disasterRecovery)]] : []),
    ...(item.feeBreakdown?.other ? [[t("Other fees"), money(item.feeBreakdown.other)]] : []),
    ...(item.type === "out" && (item.totalAmount != null || item.fee) ? [[t("Total debit"), money(item.totalAmount ?? (item.amount + (item.fee || 0)))]] : []),
    [t("Balance after transaction"), item.balance != null ? money(item.balance) : t("Not provided")],
  ];
  const flowFrom = item.type === "in" ? (item.person || item.sender || t("Sender not identified")) : t("Mine wallet");
  const flowTo = item.type === "in" ? t("Mine wallet") : (item.person || item.receiver || t("Recipient not identified"));
  return <div className="modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}><section className="modal detail-modal" role="dialog" aria-modal="true" aria-labelledby="transaction-title"><div className="modal-heading"><div><span className={`transaction-modal-icon ${item.type === "in" ? "income" : "expense"}`}>{item.type === "in" ? <ArrowDownLeft size={19} /> : <ArrowUpRight size={19} />}</span><div><h2 id="transaction-title">{item.person || t(item.description || "") || t("Transaction")}</h2><p>{prettyDate(item.date, language)}{item.time ? ` · ${item.time} EAT` : ""}</p></div></div><button className="icon-button" onClick={onClose} aria-label={t("Close")}><X size={18} /></button></div><div className={`detail-amount ${item.type === "in" ? "positive-text" : ""}`}>{item.type === "in" ? "+" : "−"}{money(item.amount)}</div><div className="detail-flow"><span>{flowFrom}</span><ArrowRight size={16} /><strong>{flowTo}</strong></div><div className="detail-provider-line">{item.provider}{item.account ? ` · ${item.account}` : ""}</div><div className="detail-grid">{rows.map(([label, value]) => <div className="detail-row" key={label}><span>{label}</span><strong>{value}</strong></div>)}<div className="detail-row category-edit"><span>{t("Category")}</span><select value={item.category || "Other"} onChange={(e) => onCategory(item.id, e.target.value)}>{CATEGORIES.map((category) => <option key={category} value={category}>{t(category)}</option>)}</select></div></div>{item.receiptUrl && <a className="receipt-link" href={item.receiptUrl} target="_blank" rel="noopener noreferrer"><FileText size={16} /> {t("Open transaction receipt")} <ArrowRight size={15} /></a>}{item.original && <div className="original-sms"><span>{t("ORIGINAL MESSAGE")}</span><p>{item.original}</p></div>}</section></div>;
}

function TransactionRows({ items, onSelect }: TransactionListProps) {
  const { language } = useContext(LanguageContext);
  const t = useTranslate();
  return <div className="transaction-rows">{items.map((item) => {
    const party = item.person || (item.type === "in" ? item.sender : item.receiver) || t("Name not identified");
    const wallet = [providerInitials(item.provider), item.account].filter(Boolean).join(" · ");
    const reason = transactionReason(item);
    return <button className="transaction-row transaction-card" key={item.id} onClick={() => onSelect(item)}>
      <span className="transaction-card-head">
        <span className="transaction-provider-mark">
          <ProviderLogo name={item.provider} />
          <span className={`direction-badge ${item.type === "in" ? "income" : "expense"}`}>{item.type === "in" ? <ArrowDownLeft size={12} /> : <ArrowUpRight size={12} />}</span>
        </span>
        <span className="transaction-card-title"><strong>{t(reason)}</strong><small>{prettyDate(item.date, language)}{item.time ? " · " + item.time : ""}</small></span>
        <span className="transaction-card-money"><strong className={item.type === "in" ? "positive-text" : "negative-text"}>{item.type === "in" ? "+" : "−"}{money(item.amount)}</strong>
          {item.balance != null && <small>{t("Balance")} {money(item.balance)}</small>}
        </span>
      </span>
      <span className="transaction-card-flow">
        {item.type === "in" ? <><span>{party}</span><ArrowRight size={14} /><span className="wallet-chip">{wallet}</span></> :
          <><span className="wallet-chip">{wallet}</span><ArrowRight size={14} /><span>{party}</span></>}
      </span>
      <span className="transaction-card-category">{t(item.category || "Other")}</span>
    </button>;
  })}</div>;
}

function TransactionTable({ items, onSelect }: TransactionListProps) {
  const { language } = useContext(LanguageContext);
  const t = useTranslate();
  return <div className="table-scroll"><table><thead><tr><th>{t("TRANSACTION")}</th><th>{t("PROVIDER")}</th><th>{t("DATE")}</th><th>{t("REFERENCE")}</th><th>{t("AMOUNT")}</th><th /></tr></thead><tbody>{items.map((item) => <tr key={item.id} onClick={() => onSelect(item)} tabIndex={0} onKeyDown={(e) => e.key === "Enter" && onSelect(item)}><td><span className={`table-transaction-icon ${item.type === "in" ? "income" : "expense"}`}>{item.type === "in" ? <ArrowDownLeft size={15} /> : <ArrowUpRight size={15} />}</span><span className="table-person"><strong>{item.person || (item.type === "in" ? item.sender : item.receiver) || t(transactionReason(item))}</strong><small>{t(item.type === "in" ? "From" : "To")} · {t(transactionReason(item))}{counterpartyAccount(item) ? " · " + counterpartyAccount(item) : ""}</small></span></td><td><span className="table-provider"><ProviderLogo name={item.provider}/>{item.provider}</span></td><td>{prettyDate(item.date, language)}{item.time && <small className="table-time">{item.time} EAT</small>}</td><td className="reference-cell">{item.reference || "—"}</td><td className={`table-amount ${item.type === "in" ? "positive-text" : ""}`}>{item.type === "in" ? "+" : "−"}{money(item.amount)}</td><td><ChevronRight size={15} className="table-chevron" /></td></tr>)}</tbody></table></div>;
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

function TransactionPeriodOverview({ items, period, anchor, selectedDay, onPeriod, onMove, onDay }: {
  items: Transaction[]; period: ViewPeriod; anchor: string; selectedDay: string;
  onPeriod: (p: ViewPeriod) => void; onMove: (step: number) => void; onDay: (day: string) => void;
}) {
  const t = useTranslate();
  const { language } = useContext(LanguageContext);
  const locale = language === "am" ? "am-ET-u-ca-gregory" : "en-ET";
  const { start, end } = periodBounds(anchor, period);
  const visible = items.filter(item => !item.isOwnTransfer && (period === "All" || (item.date >= start && item.date <= end)));
  const income = visible.filter(item => item.type === "in").reduce((n,item) => n + cashFlowAmount(item),0);
  const expense = visible.filter(item => item.type === "out").reduce((n,item) => n + cashFlowAmount(item),0);
  const first = new Date(start + "T00:00:00Z");
  const days = Math.round((Date.parse(end) - Date.parse(start)) / 86400000) + 1;
  const monthly = period === "Quarter" || period === "Year";
  const cells = monthly ? Array.from({length: period === "Year" ? 12 : 3}, (_,i) => {
    const d = new Date(first); d.setUTCMonth(d.getUTCMonth() + i);
    const key = d.toISOString().slice(0,7);
    const net = visible.filter(item => item.date.startsWith(key)).reduce((n,item) => n + (item.type === "in" ? 1 : -1) * cashFlowAmount(item),0);
    return { key, label: d.toLocaleDateString(locale,{ month:"short", timeZone:"UTC" }), net };
  }) : Array.from({length: days}, (_,i) => {
    const d = new Date(first); d.setUTCDate(d.getUTCDate() + i);
    const key = d.toISOString().slice(0,10);
    const net = visible.filter(item => item.date.slice(0,10) === key).reduce((n,item) => n + (item.type === "in" ? 1 : -1) * cashFlowAmount(item),0);
    return { key, label: String(d.getUTCDate()), net };
  });
  const offset = monthly ? 0 : (first.getUTCDay() + 6) % 7;
  return <section className="period-overview">
    <div className="period-toolbar">
      <div className="period-tabs">{(["Week","Month","Quarter","Year","All"] as ViewPeriod[]).map(p =>
        <button key={p} className={period === p ? "active" : ""} onClick={() => onPeriod(p)}>{t(p)}</button>)}</div>
      {period !== "All" && <div className="period-move"><button onClick={() => onMove(-1)} aria-label={t("Previous month")}><ChevronLeft size={17}/></button><button onClick={() => onMove(1)} aria-label={t("Next month")}><ChevronRight size={17}/></button></div>}
    </div>
    <div className="period-heading"><strong>{t("Net")} · {period === "All" ? t("All") : first.toLocaleDateString(locale,{month:"long",year:"numeric",timeZone:"UTC"})}</strong>
      <span><b className="positive-text">↓ {money(income)}</b> <b className="negative-text">↑ {money(expense)}</b> <b>{money(income-expense)}</b></span></div>
    {period !== "All" && <div className={monthly ? "period-heatmap months" : "period-heatmap"}>
      {!monthly && ["M","T","W","T","F","S","S"].map((d,i) => <small key={"weekday"+i}>{d}</small>)}
      {Array.from({length:offset},(_,i) => <span key={"blank"+i}/>)}
      {cells.map(cell => <button key={cell.key}  className={(cell.net > 0 ? "positive" : cell.net < 0 ? "negative" : "") + (selectedDay === cell.key ? " selected" : "")}
        onClick={() => onDay(selectedDay === cell.key ? "" : cell.key)}>
        <span>{cell.label}</span>{cell.net !== 0 && <small>{cell.net > 0 ? "+" : "−"}{shortMoney(Math.abs(cell.net))}</small>}
      </button>)}
    </div>}
  </section>;
}
