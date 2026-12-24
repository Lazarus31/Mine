import type { TransactionDetails } from "./data/transaction-details.ts";
export interface Transaction extends TransactionDetails {
  id: string; amount: number; provider: string; date: string;
  time?: string; timestamp?: number; reference?: string; balance?: number | null; fee?: number;
  totalAmount?: number | null; messageId?: string; original?: string; demo?: boolean;
  walletNumber?: string; rechargeTargetNumber?: string; ownedAccountNumber?: string; receiptUrl?: string; receiptHost?: string; accountHolder?: string; ownerNameHint?: string;
  feeBreakdown?: { serviceCharge: number; vat: number; disasterRecovery: number; other: number };
}
export interface AccountDetails {
  id: string; provider: string; accountNumber: string; accountName: string; holderName: string; demo?: boolean;
  useUnidentifiedBalance?: boolean;
}
export interface MineUser {
  id: string; email: string; role: string; offline?: boolean; shareUsage?: boolean; shareAccountSummaries?: boolean;
}
export interface PersonGroup {
  key: string; name: string; phone: string; items: Transaction[]; received: number; sent: number;
  identifiers?: string[]; aliasNames?: string[]; rawNames?: string[]; latestDate?: string; latestTime?: string; latestSnippet?: string;
  matchCount?: number;
}

export type AuthMode = "signup" | "signin" | "resend-verification" | "reset-request" | "reset-confirm";
export type AuthCredentials = { email: string; password?: string; token?: string };
