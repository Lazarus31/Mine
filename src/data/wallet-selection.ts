import { getAccountBalances } from "./finance.ts";
import type { Transaction } from "../models.ts";

export type WalletDecisions = Record<string, boolean>;

export function walletKey(provider: string, account: string) {
  return provider + "|" + account.replace(/\D/g, "").slice(-4);
}

export function selectWallets(transactions: Transaction[], decisions: WalletDecisions) {
  const real = transactions.filter(item => !item.demo);
  const demo = !real.length && transactions.some(item => item.demo);
  const candidates = getAccountBalances(demo ? transactions : real).accounts;
  const confirmed = candidates.filter(item => {
    const key = walletKey(item.provider, item.account);
    return decisions[key] ?? demo;
  });
  const pending = candidates.filter(item => {
    const key = walletKey(item.provider, item.account);
    return decisions[key] === undefined && !confirmed.includes(item);
  });
  const excluded = candidates.filter(item => decisions[walletKey(item.provider, item.account)] === false);
  return { candidates, confirmed, pending, excluded, total: confirmed.reduce((sum, item) => sum + item.balance, 0) };
}
