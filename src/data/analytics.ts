import type { Transaction } from "../models.ts";
import { cashFlowAmount, filterTransactionsByPeriod } from "./finance.ts";
import { isStandaloneBankFee, transactionMeaning } from "./transaction-meaning.ts";

export interface CategoryEntry { item: Transaction; amount: number }
export interface CategoryGroup { name: string; incoming: number; outgoing: number; entries: CategoryEntry[] }

export function buildAnalytics(items: Transaction[], period: string, today: string) {
  const filtered = filterTransactionsByPeriod(items, period, today);
  const totals = { in: 0, out: 0 };
  const groups = new Map<string, CategoryGroup>();
  let fees = 0;
  let feeTransactionCount = 0;
  const add = (name: string, item: Transaction, amount: number) => {
    if (amount <= 0) return;
    const group = groups.get(name) || { name, incoming: 0, outgoing: 0, entries: [] };
    group[item.type === "in" ? "incoming" : "outgoing"] += amount;
    group.entries.push({ item, amount });
    groups.set(name, group);
  };
  for (const item of filtered) {
    if (item.isOwnTransfer) continue;
    const standaloneFee = item.type === "out" && (isStandaloneBankFee(item.original || "") || (!item.original && item.category === "Bank fees"));
    const total = standaloneFee ? item.amount : cashFlowAmount(item);
    totals[item.type] += total;
    if (standaloneFee) { fees += total; feeTransactionCount += 1; add("Bank fees", item, total); continue; }
    const inferred = transactionMeaning(item.original || item.description || "", item.type, item.isOwnTransfer, item.provider).category;
    const category = item.category === "Bank fees" ? inferred : item.category || inferred || "Uncategorized";
    const charge = item.type === "out" ? Math.max(0, Number(item.fee || 0)) : 0;
    add(category, item, item.amount);
    if (charge) { fees += charge; feeTransactionCount += 1; add("Bank fees", item, charge); }
  }
  const days = Array.from({ length: 7 }, (_, index) => {
    const date = new Date(`${today}T12:00:00Z`);
    date.setUTCDate(date.getUTCDate() - 6 + index);
    return { date: date.toISOString().slice(0, 10), income: 0, expense: 0 };
  });
  const dayMap = new Map(days.map(day => [day.date, day]));
  for (const item of items) {
    const day = dayMap.get(item.date?.slice(0, 10));
    if (day && !item.isOwnTransfer) day[item.type === "in" ? "income" : "expense"] += cashFlowAmount(item);
  }
  return { totals, fees, feeTransactionCount, filteredCount: filtered.length, days,
    groups: [...groups.values()].sort((a, b) => b.incoming + b.outgoing - a.incoming - a.outgoing || a.name.localeCompare(b.name)) };
}
