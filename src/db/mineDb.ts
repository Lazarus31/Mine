import Dexie, { type Table } from "dexie";
import type { AccountDetails, Transaction } from "../models.ts";
import { DEMO_TRANSACTIONS, getOwnedAccountNumber, getReceiptDetails, isFailedTransactionMessage, maskAccountNumber, redactSmsText, refreshTransactionMeaning, transactionFingerprint } from "../data/finance.ts";
import { groupTransactionsByPerson, normalizeContactName } from "../data/transaction-details.ts";
import { isPlaceholderParty, isWithinBankFeeRange } from "../data/transaction-meaning.ts";
import { normalizeWalletNumber } from "../data/wallet-setup.ts";
import type { WalletDecisions } from "../data/wallet-selection.ts";
import type { BalanceOverrides } from "../data/wallet-balances.ts";

export interface StoredMessageRow {
  id: string;
  scope: string;
  fingerprint: string;
  normalizedName: string;
  date: string;
  data: Transaction;
}

export interface StoredThreadRow {
  id: string;
  scope: string;
  normalizedName: string;
  displayName: string;
  rawNames: string[];
  aliasNames: string[];
  phone: string;
  received: number;
  sent: number;
  messageCount: number;
  latestDate: string;
  latestTime: string;
  latestSnippet: string;
}

export interface StoredKvRow {
  key: string;
  scope: string;
  name: string;
  value: unknown;
}

export class MineDatabase extends Dexie {
  messages!: Table<StoredMessageRow, string>;
  threads!: Table<StoredThreadRow, string>;
  kv!: Table<StoredKvRow, string>;

  constructor(name = "mine-finance-db") {
    super(name);
    this.version(1).stores({
      messages: "id, scope, fingerprint, normalizedName, date, [scope+fingerprint], [scope+normalizedName], [scope+date]",
      threads: "id, scope, normalizedName, latestDate, [scope+normalizedName]",
      kv: "key, scope, name",
    });
  }
}

export const mineDb = new MineDatabase();

function scopePrefix(userId?: string) {
  return userId ? `user:${userId}` : "guest";
}

function legacyKey(base: string, userId?: string) {
  if (userId) return `mine:user:${userId}:${base}`;
  if (base === "transactions") return "finora.transactions";
  if (base === "categoryRules") return "finora.categoryRules";
  return `mine.${base}`;
}

function safeReadJson<T>(key: string, fallback: T): T {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function categoryRuleKey(item: Transaction) {
  const party = isPlaceholderParty(item.person) ? "" : normalizeContactName(item.person);
  return party ? JSON.stringify([party, (item.description || "").toLowerCase()]) : `transaction:${item.id}`;
}

function sanitizeTransaction(item: Transaction, rules: Record<string, string>): Transaction {
  const original = item.original ? redactSmsText(item.original) : "";
  const receipt = getReceiptDetails(original || item.receiptUrl || "");
  const repaired = refreshTransactionMeaning({ ...item, original });
  const legacyPartyKey = !isPlaceholderParty(repaired.person) ? normalizeContactName(repaired.person) : "";
  const category =
    rules[categoryRuleKey(repaired)] ||
    (legacyPartyKey && rules[legacyPartyKey] === item.category ? item.category : repaired.category);
  return {
    ...repaired,
    category,
    ...(item.original ? { original } : {}),
    account: maskAccountNumber(item.original ? getOwnedAccountNumber(item) : item.account || ""),
    sourceAccount: repaired.sourceAccount ? maskAccountNumber(repaired.sourceAccount) : "",
    destinationAccount: repaired.destinationAccount ? maskAccountNumber(repaired.destinationAccount) : "",
    receiptUrl: receipt.url,
    receiptHost: receipt.host,
  };
}

function toMessageRow(scope: string, tx: Transaction): StoredMessageRow {
  const rawName = tx.person || (tx.type === "in" ? tx.sender : tx.receiver) || "";
  return {
    id: tx.id,
    scope,
    fingerprint: transactionFingerprint(tx),
    normalizedName: normalizeContactName(rawName),
    date: tx.date || "",
    data: tx,
  };
}

/**
 * Rebuild strictly consolidated threads in IndexedDB for a given scope so any
 * previously split or duplicate name threads merge into one single thread.
 */
export async function rebuildScopeThreads(scope: string, db: MineDatabase = mineDb) {
  const rows = await db.messages.where("scope").equals(scope).toArray();
  const transactions = rows.map((row) => row.data);
  const consolidated = groupTransactionsByPerson(transactions);
  const threadRows: StoredThreadRow[] = consolidated.map((group) => ({
    id: `${scope}:${group.key}`,
    scope,
    normalizedName: group.key,
    displayName: group.name,
    rawNames: group.rawNames || [group.name],
    aliasNames: group.aliasNames || [],
    phone: group.phone,
    received: group.received,
    sent: group.sent,
    messageCount: group.items.length,
    latestDate: group.latestDate || "",
    latestTime: group.latestTime || "",
    latestSnippet: group.latestSnippet || "",
  }));

  await db.transaction("rw", db.threads, async () => {
    await db.threads.where("scope").equals(scope).delete();
    if (threadRows.length) await db.threads.bulkPut(threadRows);
  });
}

/**
 * One-time startup migration from legacy localStorage keys into IndexedDB via Dexie.
 * Deduplicates messages deterministically by fingerprint and consolidates threads
 * strictly by normalized contact name.
 */
export async function migrateScopeFromLocalStorage(userId?: string, db: MineDatabase = mineDb) {
  const scope = scopePrefix(userId);
  const markerKey = `${scope}:migrated:v1`;
  const existingMarker = await db.kv.get(markerKey);
  if (existingMarker) return;

  const rules = safeReadJson<Record<string, string>>(legacyKey("categoryRules", userId), {});
  const rawAccounts = safeReadJson<unknown>(legacyKey("accountDetails", userId), []);
  const accountDetails: AccountDetails[] = Array.isArray(rawAccounts)
    ? rawAccounts
        .filter((item): item is AccountDetails => Boolean(item && typeof item === "object" && !Array.isArray(item)))
        .map((item) => ({
          ...item,
          accountNumber: normalizeWalletNumber(String(item.accountNumber || "")) || maskAccountNumber(item.accountNumber),
        }))
    : [];
  const walletDecisions = safeReadJson<WalletDecisions>(legacyKey("walletDecisions", userId), {});
  const balanceOverrides = safeReadJson<BalanceOverrides>(legacyKey("balanceOverrides", userId), {});

  const rawTx = safeReadJson<unknown>(legacyKey("transactions", userId), null);
  const sourceTx: Transaction[] = Array.isArray(rawTx)
    ? rawTx
        .filter((item): item is Transaction => Boolean(item && typeof item === "object" && !Array.isArray(item)))
        .map((item) => sanitizeTransaction(item, rules))
    : userId
      ? []
      : DEMO_TRANSACTIONS;

  // Deduplicate deterministically by transaction fingerprint.
  const seen = new Set<string>();
  const dedupedRows: StoredMessageRow[] = [];
  for (const tx of sourceTx) {
    const row = toMessageRow(scope, tx);
    if (seen.has(row.fingerprint)) continue;
    seen.add(row.fingerprint);
    dedupedRows.push(row);
  }

  await db.transaction("rw", db.messages, db.kv, async () => {
    const existingCount = await db.messages.where("scope").equals(scope).count();
    if (existingCount === 0 && dedupedRows.length) {
      await db.messages.bulkPut(dedupedRows);
    }
    await db.kv.bulkPut([
      { key: `${scope}:categoryRules`, scope, name: "categoryRules", value: rules },
      { key: `${scope}:accountDetails`, scope, name: "accountDetails", value: accountDetails },
      { key: `${scope}:walletDecisions`, scope, name: "walletDecisions", value: walletDecisions },
      { key: `${scope}:balanceOverrides`, scope, name: "balanceOverrides", value: balanceOverrides },
      { key: markerKey, scope, name: "migrated:v1", value: { at: Date.now() } },
    ]);
  });

  await rebuildScopeThreads(scope, db);
}

/**
 * Replace all messages for a scope (deduplicated by deterministic fingerprint)
 * and rebuild consolidated name threads.
 */
export async function replaceScopeTransactions(userId: string | undefined, next: Transaction[], db: MineDatabase = mineDb) {
  const scope = scopePrefix(userId);
  const seen = new Set<string>();
  const rows: StoredMessageRow[] = [];
  for (const tx of next) {
    const row = toMessageRow(scope, tx);
    if (seen.has(row.fingerprint)) continue;
    seen.add(row.fingerprint);
    rows.push(row);
  }

  await db.transaction("rw", db.messages, async () => {
    await db.messages.where("scope").equals(scope).delete();
    if (rows.length) await db.messages.bulkPut(rows);
  });
  await rebuildScopeThreads(scope, db);
}

// Repair records written by older parsers once per scope. Keep user categories
// and identifiers while correcting dates from the original message.
export async function repairScopeTransactions(userId?: string, db: MineDatabase = mineDb) {
  const scope = scopePrefix(userId);
  const key = `${scope}:parserRepair:v5`;
  await db.transaction("rw", db.messages, db.kv, async () => {
    if (await db.kv.get(key)) return;
    const rows = await db.messages.where("scope").equals(scope).toArray();
    for (const row of rows) {
      if (!row.data.demo && isFailedTransactionMessage(row.data.original || "")) {
        await db.messages.delete(row.id);
        continue;
      }
      const repaired = refreshTransactionMeaning(row.data);
      // Older fee parsing saved the transfer principal as a "Bank fee" row.
      // Reclassify those stale labels from the original message while keeping
      // all other categories the user may have edited.
      const invalidFeeAmount = row.data.category === "Bank fees" && !isWithinBankFeeRange(row.data.amount);
      const staleFeeLabel = row.data.category === "Bank fees" &&
        (invalidFeeAmount || (repaired.category !== "Bank fees" && repaired.category !== "Uncategorized"));
      const repairedCategory = invalidFeeAmount && repaired.category === "Bank fees" ? "Uncategorized"
        : staleFeeLabel ? repaired.category : row.data.category;
      await db.messages.put(toMessageRow(scope, { ...repaired, category: repairedCategory }));
    }
    await db.kv.put({ key, scope, name: "parserRepair:v5", value: true });
  });
  const threadVersion = `${scope}:threadsSchema:v3`;
  if (!(await db.kv.get(threadVersion))) {
    await rebuildScopeThreads(scope, db);
    await db.kv.put({ key: threadVersion, scope, name: "threadsSchema:v3", value: true });
  }
}

// Add inbox results without overwriting edits made while the scan was running.
export async function appendScopeTransactions(userId: string | undefined, incoming: Transaction[], db: MineDatabase = mineDb) {
  const scope = scopePrefix(userId);
  let added = 0;
  let updated = 0;
  await db.transaction("rw", db.messages, async () => {
    const existing = await db.messages.where("scope").equals(scope).toArray();
    const fingerprints = new Set(existing.filter(row => !row.data.demo).map(row => row.fingerprint));
    const ids = new Set(existing.map(row => row.data.messageId).filter(Boolean));
    const bodyKey = (item: Transaction) => `${item.provider}|${(item.original || "").toLowerCase().replace(/\s+/g, " ").trim()}|${item.date || ""}`;
    const legacyBodies = new Set(existing.filter(row => !row.data.demo && !row.data.messageId && row.data.original).map(row => bodyKey(row.data)));
    for (const item of incoming) {
      const row = toMessageRow(scope, item);
      if (fingerprints.has(row.fingerprint) || (item.messageId && ids.has(item.messageId)) ||
          (item.original && legacyBodies.has(bodyKey(item)))) {
        const match = existing.find(old => !old.data.demo && (old.fingerprint === row.fingerprint ||
          (item.messageId && old.data.messageId === item.messageId) ||
          (!old.data.messageId && item.original && bodyKey(old.data) === bodyKey(item))));
        if (match && item.timestamp && (match.data.timestamp !== item.timestamp || match.data.date !== item.date)) {
          const repaired = { ...match.data, date: item.date || match.data.date, time: item.time || match.data.time,
            timestamp: item.timestamp, messageId: match.data.messageId || item.messageId };
          await db.messages.put(toMessageRow(scope, repaired));
          updated += 1;
        }
        continue;
      }
      fingerprints.add(row.fingerprint);
      if (item.messageId) ids.add(item.messageId);
      await db.messages.put(row);
      added += 1;
    }
    if (added) await db.messages.bulkDelete(existing.filter(row => row.data.demo).map(row => row.id));
  });
  if (added || updated) await rebuildScopeThreads(scope, db);
  return { added, updated };
}

/**
 * Save a scoped key/value setting in IndexedDB (and keep legacy storage untouched).
 */
export async function putScopeKv<T>(userId: string | undefined, name: string, value: T, db: MineDatabase = mineDb) {
  const scope = scopePrefix(userId);
  await db.kv.put({ key: `${scope}:${name}`, scope, name, value });
}

export async function getScopeKv<T>(userId: string | undefined, name: string, fallback: T, db: MineDatabase = mineDb): Promise<T> {
  const scope = scopePrefix(userId);
  const row = await db.kv.get(`${scope}:${name}`);
  return (row?.value as T | undefined) ?? fallback;
}

export async function clearScopeDatabase(userId?: string, db: MineDatabase = mineDb) {
  const scope = scopePrefix(userId);
  await db.transaction("rw", db.messages, db.threads, db.kv, async () => {
    await db.messages.where("scope").equals(scope).delete();
    await db.threads.where("scope").equals(scope).delete();
    await db.kv.where("scope").equals(scope).delete();
    await db.kv.put({ key: `${scope}:migrated:v1`, scope, name: "migrated:v1", value: { at: Date.now() } });
  });
}

export function getScopeKey(userId?: string) {
  return scopePrefix(userId);
}
