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
  type Group = PersonGroup & { nameKey: string };
  const groups = new Map<string, Group>();
  const unlinked: { item: Transaction; name: string; nameKey: string }[] = [];
  for (const item of items) {
    const name = String(item.person || (item.type === "in" ? item.sender : item.receiver) || "").trim().replace(/\s+/g, " ");
    if (!name || /^(?:unknown|download|telecom|not identified)$/i.test(name)) continue;
    const nameKey = name.toLocaleLowerCase();
    const account = counterpartyAccount(item);
    const digits = account.replace(/\D/g, "");
    const normalizedDigits = digits.startsWith("0") ? `251${digits.slice(1)}` : digits;
    const accountKey = normalizedDigits || account.trim().toLocaleLowerCase();
    if (!accountKey) { unlinked.push({ item, name, nameKey }); continue; }
    const key = JSON.stringify([nameKey, accountKey]);
    const group = groups.get(key) || { key, name, phone: account, items: [], received: 0, sent: 0, nameKey };
    group.items.push(item);
    if (!group.phone && account) group.phone = account;
    if (item.type === "in") group.received += item.amount;
    else group.sent += item.amount;
    groups.set(key, group);
  }
  const accountGroupsByName = new Map<string, Group[]>();
  for (const group of groups.values()) {
    const matches = accountGroupsByName.get(group.nameKey) || [];
    matches.push(group);
    accountGroupsByName.set(group.nameKey, matches);
  }
  for (const { item, name, nameKey } of unlinked) {
    const matches = accountGroupsByName.get(nameKey) || [];
    const group = matches.length === 1 ? matches[0] : (() => {
      const key = JSON.stringify([nameKey, ""]);
      const existing = groups.get(key);
      if (existing) return existing;
      const created: Group = { key, name, phone: "", items: [], received: 0, sent: 0, nameKey };
      groups.set(key, created);
      return created;
    })();
    group.items.push(item);
    if (item.type === "in") group.received += item.amount;
    else group.sent += item.amount;
  }
  return [...groups.values()].map(({ nameKey: _nameKey, ...group }) => group);
}
export function transactionReason(item: TransactionDetails) {
  if (item.isOwnTransfer) return "Transfers between own accounts";
  if (item.category === "Airtime" || item.category === "Data packages") return item.category;
  return item.description || (item.type === "in" ? "Money received" : "Account debit");
}
