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
  personOverride?: string;
  personGroupId?: string;
}

/**
 * Normalize a contact/person name strictly for thread merging:
 * trim, Unicode NFD decompose + strip combining diacritics, collapse internal
 * whitespace, and lowercase.
 */
export function normalizeContactName(value?: string): string {
  return String(value || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLocaleLowerCase();
}

export function contactSpellingKey(value?: string): string {
  return String(value || "").normalize("NFC").replace(/\s+/g, " ").trim().toLowerCase();
}

// Ethiopian names commonly use a first name and father's name. A third name
// may be present in one bank's message and absent in another's.
export function contactGroupKey(value?: string): string {
  return contactSpellingKey(value).split(" ").slice(0, 2).join(" ");
}

function rawPartyName(item: TransactionDetails): string {
  return String(item.personOverride || item.person || (item.type === "in" ? item.sender : item.receiver) || "")
    .replace(/\s+/g, " ")
    .trim();
}

function chronologicalCompare(a: Transaction, b: Transaction): number {
  const dateA = a.date || "";
  const dateB = b.date || "";
  if (dateA !== dateB) return dateA.localeCompare(dateB);
  const timeA = a.time || "";
  const timeB = b.time || "";
  if (timeA !== timeB) return timeA.localeCompare(timeB);
  return (a.timestamp || 0) - (b.timestamp || 0);
}

export function counterpartyAccount(item: TransactionDetails) {
  const owned = item.account || "";
  const candidate = item.type === "in" ? item.sourceAccount : item.destinationAccount;
  return item.phone || (candidate && candidate !== owned ? candidate : "") || "";
}

export function partyKey(item: TransactionDetails) {
  const normalized = normalizeContactName(rawPartyName(item));
  const account = counterpartyAccount(item).replace(/\s+/g, "").toLowerCase();
  return normalized ? JSON.stringify([normalized, account]) : "";
}

export function transactionReason(item: TransactionDetails) {
  if (item.isOwnTransfer) return "Transfers between own accounts";
  if (item.category === "Airtime" || item.category === "Data packages") return item.category;
  return item.description || (item.type === "in" ? "Money received" : "Account debit");
}

function latestSnippetFor(item: Transaction): string {
  const sign = item.type === "in" ? "+" : "−";
  const amount = `ETB ${Number(item.amount || 0).toLocaleString("en-ET", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  return `${sign}${amount} · ${transactionReason(item)}`;
}

/**
 * Group by first and father's name across providers. Resolve a single extra
 * character in the father's name only when there is one unambiguous match.
 */
export function groupTransactionsByPerson(items: Transaction[]): PersonGroup[] {
  const groups = new Map<string, PersonGroup & { _rawSet: Set<string> }>();
  const keys = new Set(items.map(item => contactGroupKey(rawPartyName(item))).filter(Boolean));
  const resolveKey = (name: string) => {
    const key = contactGroupKey(name);
    const [first, father] = key.split(" ");
    if (!father || father.length < 7) return key;
    const candidates = new Set<string>();
    for (let i = 0; i < father.length; i++) {
      const shorter = `${first} ${father.slice(0, i)}${father.slice(i + 1)}`;
      if (keys.has(shorter)) candidates.add(shorter);
    }
    return candidates.size === 1 ? [...candidates][0] : key;
  };
  for (const item of items) {
    const rawName = rawPartyName(item);
    if (!rawName || /^(?:unknown|download|telecom|not identified)$/i.test(rawName)) continue;
    const key = item.personGroupId ? `manual:${item.personGroupId}` : resolveKey(rawName);
    if (!key) continue;
    const account = counterpartyAccount(item);
    let group = groups.get(key);
    if (!group) {
      group = {
        key,
        name: rawName,
        phone: account,
        items: [],
        received: 0,
        sent: 0,
        aliasNames: [],
        rawNames: [],
        latestDate: "",
        latestTime: "",
        latestSnippet: "",
        _rawSet: new Set<string>(),
      };
      groups.set(key, group);
    }
    group._rawSet.add(rawName);
    group.items.push(item);
    if (!group.phone && account) group.phone = account;
    if (item.type === "in") group.received += item.amount;
    else group.sent += item.amount;
  }

  return [...groups.values()].map(({ _rawSet, ...group }) => {
    const sortedItems = [...group.items].sort(chronologicalCompare);
    const rawNames = [..._rawSet];
    const aliasNames = rawNames.filter((n) => n !== group.name);
    const newest = sortedItems[sortedItems.length - 1];
    return {
      ...group,
      items: sortedItems,
      rawNames,
      aliasNames,
      latestDate: newest?.date || "",
      latestTime: newest?.time || "",
      latestSnippet: newest ? latestSnippetFor(newest) : "",
    };
  });
}

/**
 * Unified search across consolidated name threads. Always returns at most one
 * consolidated thread per normalized name with matchCount and latestSnippet.
 */
export function searchConsolidatedPeople(
  items: Transaction[],
  query: string,
  extraLabels?: (item: Transaction) => string[],
): PersonGroup[] {
  const normalizedQuery = normalizeContactName(query);
  const rawLower = query.trim().toLocaleLowerCase();
  const threads = groupTransactionsByPerson(items);
  if (!normalizedQuery && !rawLower) {
    return threads.map((thread) => ({ ...thread, matchCount: thread.items.length }));
  }

  const results: PersonGroup[] = [];
  for (const thread of threads) {
    const nameMatches =
      thread.key.includes(normalizedQuery) ||
      (thread.rawNames || []).some((raw) => normalizeContactName(raw).includes(normalizedQuery));
    const phoneMatches = Boolean(rawLower && (thread.phone || "").toLocaleLowerCase().includes(rawLower));
    const matchingItems = thread.items.filter((item) => {
      const fields = [
        item.person,
        item.sender,
        item.receiver,
        item.phone,
        item.sourceAccount,
        item.destinationAccount,
        item.account,
        item.reference,
        item.provider,
        item.description,
        item.category,
        ...(extraLabels ? extraLabels(item) : []),
      ];
      return fields.some((field) => {
        if (!field) return false;
        const text = String(field);
        return (
          text.toLocaleLowerCase().includes(rawLower) ||
          (normalizedQuery ? normalizeContactName(text).includes(normalizedQuery) : false)
        );
      });
    });

    if (nameMatches || phoneMatches || matchingItems.length > 0) {
      results.push({
        ...thread,
        matchCount: nameMatches || phoneMatches ? thread.items.length : matchingItems.length,
      });
    }
  }
  return results;
}
