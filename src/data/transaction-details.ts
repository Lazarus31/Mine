import type { PersonGroup, Transaction } from "../models.ts";
export type TransactionDirection = "in" | "out";

export interface TransactionDetails {
  type: TransactionDirection;
  person?: string;
  sender?: string;
  receiver?: string;
  phone?: string;
  account?: string;
  sourceAccount?: string;
  destinationAccount?: string;
  isOwnTransfer?: boolean;
  category?: string;
  description?: string;
}

export function counterpartyAccount(item: TransactionDetails) {
  const owned = item.account || "";
  const candidate = item.type === "in" ? item.sourceAccount : item.destinationAccount;
  return item.phone || (candidate && candidate !== owned ? candidate : "") || "";
}

export function partyKey(item: TransactionDetails) {
  const name = String(item.person || (item.type === "in" ? item.sender : item.receiver) || "").trim().toLocaleLowerCase().replace(/\s+/g, " ");
  const account = counterpartyAccount(item).replace(/\s+/g, "").toLowerCase();
  return name ? JSON.stringify([name, account]) : "";
}

export function groupTransactionsByPerson(items: Transaction[]): PersonGroup[] {
  const groups = new Map<string, PersonGroup>();
  for (const item of items) {
    const name = String(item.person || (item.type === "in" ? item.sender : item.receiver) || "").trim().replace(/\s+/g, " ");
    if (!name || /^(?:unknown|download|telecom|not identified)$/i.test(name)) continue;
    const nameKey = name.toLocaleLowerCase();
    const key = nameKey;
    const account = counterpartyAccount(item);
    const group = groups.get(key) || { key, name, phone: account, items: [], received: 0, sent: 0 };
    group.items.push(item);
    if (!group.phone && account) group.phone = account;
    if (item.type === "in") group.received += item.amount;
    else group.sent += item.amount;
    groups.set(key, group);
  }
  return [...groups.values()];
}
export function transactionReason(item: TransactionDetails) {
  if (item.isOwnTransfer) return "Transfers between own accounts";
  if (item.category === "Airtime" || item.category === "Data packages") return item.category;
  return item.description || (item.type === "in" ? "Money received" : "Account debit");
}
