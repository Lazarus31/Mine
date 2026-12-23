import { create } from "zustand";

function readPref(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function savePref(key: string, value: string) {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Preferences are optional when browser storage is unavailable.
  }
}

interface UiState {
  activePage: string;
  pageHistory: string[];
  search: string;
  filter: string;
  personSearch: string;
  selectedTransactionId: string | null;
  selectedThreadKey: string | null;
  importOpen: boolean;
  menuOpen: boolean;
  dateRange: string;
  hideAmounts: boolean;
  darkMode: boolean;
  notice: string;
  walletEditor: { provider?: string; account?: string } | null;
  balanceEditor: { provider: string; account: string } | null;
  planningResetKey: number;

  setActivePage: (page: string) => void;
  goBackPage: () => string;
  setSearch: (search: string) => void;
  setFilter: (filter: string) => void;
  setPersonSearch: (query: string) => void;
  setSelectedTransactionId: (id: string | null) => void;
  setSelectedThreadKey: (key: string | null) => void;
  setImportOpen: (open: boolean) => void;
  setMenuOpen: (open: boolean) => void;
  toggleMenuOpen: () => void;
  setDateRange: (range: string) => void;
  toggleHideAmounts: () => void;
  setDarkMode: (dark: boolean) => void;
  setNotice: (notice: string) => void;
  setWalletEditor: (editor: { provider?: string; account?: string } | null) => void;
  setBalanceEditor: (editor: { provider: string; account: string } | null) => void;
  bumpPlanningResetKey: () => void;
}

export const useUiStore = create<UiState>((set, get) => ({
  activePage: "Dashboard",
  pageHistory: [],
  search: "",
  filter: "All",
  personSearch: "",
  selectedTransactionId: null,
  selectedThreadKey: null,
  importOpen: false,
  menuOpen: false,
  dateRange: "This month",
  hideAmounts: readPref("mine.hideAmounts") === "true",
  darkMode: (() => {
    const saved = readPref("mine.theme");
    return saved ? saved === "dark" : false;
  })(),
  notice: "",
  walletEditor: null,
  balanceEditor: null,
  planningResetKey: 0,

  setActivePage: (page) => {
    const current = get().activePage;
    if (page === current) return;
    set((state) => ({
      activePage: page,
      selectedThreadKey: null,
      pageHistory: page === "Dashboard" ? [] : [...state.pageHistory, current],
    }));
  },
  goBackPage: () => {
    const history = [...get().pageHistory];
    const previous = history.pop() || "Dashboard";
    set({ activePage: previous, pageHistory: history, selectedThreadKey: null });
    return previous;
  },
  setSearch: (search) => set({ search }),
  setFilter: (filter) => set({ filter }),
  setPersonSearch: (personSearch) => set({ personSearch }),
  setSelectedTransactionId: (selectedTransactionId) => set({ selectedTransactionId }),
  setSelectedThreadKey: (selectedThreadKey) => set({ selectedThreadKey }),
  setImportOpen: (importOpen) => set({ importOpen }),
  setMenuOpen: (menuOpen) => set({ menuOpen }),
  toggleMenuOpen: () => set((state) => ({ menuOpen: !state.menuOpen })),
  setDateRange: (dateRange) => set({ dateRange }),
  toggleHideAmounts: () =>
    set((state) => {
      const next = !state.hideAmounts;
      savePref("mine.hideAmounts", String(next));
      return { hideAmounts: next };
    }),
  setDarkMode: (darkMode) => {
    savePref("mine.theme", darkMode ? "dark" : "light");
    set({ darkMode });
  },
  setNotice: (notice) => set({ notice }),
  setWalletEditor: (walletEditor) => set({ walletEditor }),
  setBalanceEditor: (balanceEditor) => set({ balanceEditor }),
  bumpPlanningResetKey: () => set((state) => ({ planningResetKey: state.planningResetKey + 1 })),
}));
