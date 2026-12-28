import type { RefObject } from "react";
import type { LucideIcon } from "lucide-react";
import type { Transaction, AccountDetails, MineUser, PersonGroup } from "./models.ts";
import type { getAccountBalances, parseSms } from "./data/finance.ts";
export type Balances = ReturnType<typeof getAccountBalances>;
export type SelectTransaction = (item: Transaction) => void;
export type Navigate = (page: string) => void;
export type SetString = (value: string) => void;
export type SmsMessage = Parameters<typeof parseSms>[0];
export interface DashboardProps {
  transactions: Transaction[]; balances: Balances; dateRange: string;
  setDateRange: SetString; onNavigate: Navigate; onSelect: SelectTransaction; onImport: () => void;
  hidden: boolean; onToggleHidden: () => void;
}
export interface MetricProps { label: string; value: string; trend: string; icon: LucideIcon; tone: string }
export interface TransactionsProps {
  items: Transaction[]; search: string; setSearch: SetString; filter: string;
  setFilter: SetString; onSelect: SelectTransaction; onImport: () => void;
  people: PersonGroup[]; onOpenPerson: (person: PersonGroup) => void;
  onRefresh?: () => void; refreshing?: boolean;
}
export interface PeopleProps { items: Transaction[]; query: string; setQuery: SetString; onSelect: SelectTransaction;
  person: PersonGroup | null; setPerson: (person: PersonGroup | null) => void;
  returnLabel?: string;
  onAssignPerson: (ids: string[], name: string, separate?: boolean, merge?: boolean, preserveManualGroup?: boolean) => void;
}
export interface CalendarProps {
  items: Transaction[]; month: Date; setMonth: (month: Date) => void;
  selectedDay: string; setSelectedDay: SetString; onSelect: SelectTransaction;
}
export interface AnalyticsProps { items: Transaction[]; dateRange: string; setDateRange: SetString;
  people: PersonGroup[]; onOpenPerson: (person: PersonGroup) => void;
  onRefresh?: () => void; refreshing?: boolean;
}
export interface WalletProps {
  balances: Balances; selection: ReturnType<typeof import("./data/wallet-selection.ts").selectWallets>; savedAccounts: AccountDetails[];
  onDecision: (provider: string, account: string, accepted: boolean) => void; hidden: boolean; onToggleHidden: () => void;
  onAddAccount: (provider?: string, account?: string) => void; onRemoveAccount: (id: string) => void;
  missingProviders: string[];
  onReviewBalance: (provider: string, account: string) => void;
}
export interface SettingsProps {
  darkMode: boolean; setDarkMode: (value: boolean) => void; authUser: MineUser | null; privacyBusy: boolean;
  onPrivacyChange: (preference: string, enabled: boolean) => void; onClear: () => void; onReset: () => void;
}
export interface ImportProps {
  smsText: string; setSmsText: SetString; onClose: () => void;
  onImport: (messages: SmsMessage[]) => void; fileRef: RefObject<HTMLInputElement | null>;
  authUser: MineUser | null; onReport: (description: string) => Promise<void>;
}
export interface TransactionDialogProps { item: Transaction; onClose: () => void; onCategory: (id: string, category: string) => void }
export interface TransactionListProps {
  items: Transaction[]; onSelect: SelectTransaction;
  personFor?: (item: Transaction) => PersonGroup | undefined;
  onOpenPerson?: (person: PersonGroup) => void;
}
export interface EmptyProps { title: string; detail: string; action?: () => void }
