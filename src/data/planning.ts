import type { Transaction } from "../models.ts";
import { cashFlowAmount } from "./finance.ts";

export type Debt = {
  id: string;
  person: string;
  direction: "lent" | "borrowed";
  amount: number;
  repaid: number;
  dueDate: string;
};
export type SpendingLimits = { daily: number | null; monthly: number | null };
export type PlanningData = { debts: Debt[]; limits: SpendingLimits; notifications: boolean; notified: string[] };
export type PlanningAlert = { key: string; kind: "debt" | "budget"; severity: "soon" | "overdue" | "near" | "exceeded"; message: string };

export const emptyPlanning = (): PlanningData => ({
  debts: [], limits: { daily: null, monthly: null }, notifications: false, notified: [],
});

export function dayOffset(day: string, offset: number) {
  const date = new Date(day + "T12:00:00Z");
  date.setUTCDate(date.getUTCDate() + offset);
  return date.toISOString().slice(0, 10);
}

export function remainingDebt(debt: Debt) {
  return Math.max(0, Math.round((debt.amount - debt.repaid) * 100) / 100);
}

export function spendingProgress(items: Transaction[], limits: SpendingLimits, today: string) {
  const expenses = items.filter(item => !item.demo && item.type === "out" && !item.isOwnTransfer && item.date <= today);
  const sum = (matches: (date: string) => boolean) => Math.round(expenses.filter(item => matches(item.date))
    .reduce((total, item) => total + cashFlowAmount(item), 0) * 100) / 100;
  const dailyWithdrawals = expenses.filter(item => item.category === "Cash withdrawals");
  const dailySpent = Math.round(dailyWithdrawals.filter(item => item.date === today)
    .reduce((total, item) => total + cashFlowAmount(item), 0) * 100) / 100;
  return [
    { period: "daily" as const, spent: dailySpent, limit: limits.daily, key: today },
    { period: "monthly" as const, spent: sum(date => date.slice(0, 7) === today.slice(0, 7)), limit: limits.monthly, key: today.slice(0, 7) },
  ];
}

export function planningAlerts(data: PlanningData, items: Transaction[], today: string): PlanningAlert[] {
  const alerts: PlanningAlert[] = [];
  for (const debt of data.debts) {
    if (!debt.dueDate || !remainingDebt(debt)) continue;
    if (debt.dueDate < today) alerts.push({ key: `debt:${debt.id}:${debt.dueDate}:overdue`, kind: "debt", severity: "overdue", message: `Repayment with ${debt.person} is overdue.` });
    else if (debt.dueDate <= dayOffset(today, 3)) alerts.push({ key: `debt:${debt.id}:${debt.dueDate}:soon`, kind: "debt", severity: "soon", message: `Repayment with ${debt.person} is due ${debt.dueDate}.` });
  }
  for (const row of spendingProgress(items, data.limits, today)) {
    if (!row.limit || row.spent < row.limit * 0.8) continue;
    const severity = row.spent >= row.limit ? "exceeded" : "near";
    alerts.push({ key: `limit:${row.period}:${row.key}:${row.limit}:${severity}`, kind: "budget", severity,
      message: `Your ${row.period} spending limit is ${severity === "near" ? "at least 80% used" : "reached or exceeded"}.` });
  }
  return alerts;
}

export function debtReminderDates(debt: Debt, today: string) {
  if (!debt.dueDate || !remainingDebt(debt)) return [];
  return [
    { stage: "soon" as const, date: dayOffset(debt.dueDate, -3) },
    { stage: "overdue" as const, date: dayOffset(debt.dueDate, 1) },
  ].filter(item => item.date > today);
}
