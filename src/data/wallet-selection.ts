import { getAccountBalances, getOwnedAccountNumber, hasWalletEvidence, suggestedWalletNumber } from "./finance.ts";
import type { AccountDetails, Transaction } from "../models.ts";
import { linkedManualAccount, normalizeWalletNumber } from "./wallet-setup.ts";
import { maskAccountNumber } from "./finance.ts";
import { effectiveWalletBalance, type BalanceOverrides } from "./wallet-balances.ts";

export type WalletDecisions = Record<string, boolean>;

export function walletKey(provider: string, account: string) {
  return provider + "|" + account.replace(/\D/g, "").slice(-4);
}

function linkedTelebirrNumber(provider: string, items: Transaction[], saved: AccountDetails[]) {
  const optedIn = linkedManualAccount(provider, saved);
  if (optedIn) return normalizeWalletNumber(optedIn.accountNumber);
  if (provider !== "Telebirr") return "";
  const ownerNumbers = [...new Set(items
    .filter(item => item.provider === "Telebirr")
    .map(item => item.ownedAccountNumber || getOwnedAccountNumber(item))
    .map(normalizeWalletNumber)
    .filter(Boolean))];
  if (ownerNumbers.length !== 1) return "";
  const telebirrWallets = saved.filter(item => !item.demo && item.provider === "Telebirr" && normalizeWalletNumber(item.accountNumber));
  if (telebirrWallets.length > 1) return "";
  if (telebirrWallets.length === 1 && normalizeWalletNumber(telebirrWallets[0].accountNumber) !== ownerNumbers[0]) return "";
  return ownerNumbers[0];
}
export function selectWallets(transactions: Transaction[], decisions: WalletDecisions, savedAccounts: AccountDetails[] = [], overrides: BalanceOverrides = {}) {
  const real = transactions.filter(item => !item.demo);
  const demo = !real.length && transactions.some(item => item.demo);
  const suggestions: Record<string, string> = {};
  const balanceRecords = real.map(item => {
    const linked = !getOwnedAccountNumber(item) && linkedTelebirrNumber(item.provider, real, savedAccounts);
    return linked ? { ...item, original: undefined, account: maskAccountNumber(linked) } : item;
  });
  const candidates = getAccountBalances(demo ? transactions : balanceRecords).accounts.map(account => {
    const linked = !account.account && linkedTelebirrNumber(account.provider, real, savedAccounts);
    if (linked) return { ...account, account: maskAccountNumber(linked) };
    if (account.provider !== "Telebirr" || account.account) return account;
    const numbers = new Set(real.map(suggestedWalletNumber).filter(Boolean));
    if (numbers.size !== 1) return account;
    const number = [...numbers][0];
    if (decisions[walletKey(account.provider, number)] !== undefined) return { ...account, account: number };
    suggestions[walletKey(account.provider, "")] = number;
    return account;
  });
  const evidenced = new Set(real.filter(item => item.balance != null && hasWalletEvidence(item))
    .map(item => walletKey(item.provider, getOwnedAccountNumber(item))));
  const providerCounts = new Map<string, number>();
  candidates.filter(item => decisions[walletKey(item.provider, item.account)] !== false)
    .forEach(item => providerCounts.set(item.provider, (providerCounts.get(item.provider) || 0) + 1));
  const confirmed = candidates.filter(item => {
    const key = walletKey(item.provider, item.account);
    const manual = savedAccounts.some(saved => !saved.demo && saved.provider === item.provider &&
      walletKey(saved.provider, saved.accountNumber) === key && Boolean(normalizeWalletNumber(saved.accountNumber)));
    return Boolean(item.account) && (decisions[key] ?? (manual || demo || (providerCounts.get(item.provider) === 1 && evidenced.has(key))));
  });
  const pending = candidates.filter(item => {
    const key = walletKey(item.provider, item.account);
    return decisions[key] === undefined && !confirmed.includes(item);
  });
  const excluded = candidates.filter(item => decisions[walletKey(item.provider, item.account)] === false);
  const withDisplayNumbers = confirmed.map(account => {
    const lastFour = account.account.replace(/\D/g, "");
    const manual = savedAccounts.find(item => !item.demo && item.provider === account.provider &&
      walletKey(item.provider, item.accountNumber) === walletKey(account.provider, account.account) &&
      normalizeWalletNumber(item.accountNumber));
    const owned = real.find(item => item.provider === account.provider && item.ownedAccountNumber &&
      walletKey(item.provider, item.ownedAccountNumber) === walletKey(account.provider, account.account));
    const matching = account.provider === "Telebirr" && real.find(item => item.provider === "Telebirr" && item.walletNumber &&
      item.walletNumber.replace(/\D/g, "").length >= 10 &&
      item.walletNumber.replace(/\D/g, "").endsWith(lastFour) &&
      (getOwnedAccountNumber(item).replace(/\D/g, "").endsWith(lastFour) ||
        suggestedWalletNumber(item).replace(/\D/g, "").endsWith(lastFour)));
    const confirmedTarget = account.provider === "Telebirr" && decisions[walletKey(account.provider, account.account)]
      ? real.find(item => item.provider === "Telebirr" && item.rechargeTargetNumber?.replace(/\D/g, "").endsWith(lastFour))?.rechargeTargetNumber : "";
    const source = real.find(item => item.id === account.sourceId);
    const corrected = effectiveWalletBalance(account.balance, overrides[walletKey(account.provider, account.account)], source?.timestamp);
    return { ...account, ...corrected, displayNumber: manual?.accountNumber || owned?.ownedAccountNumber || confirmedTarget ||
      (lastFour && matching ? matching.walletNumber || "" : "") };
  });
  const manualOnly = savedAccounts.filter(saved => !saved.demo && normalizeWalletNumber(saved.accountNumber) &&
    !candidates.some(item => walletKey(item.provider, item.account) === walletKey(saved.provider, saved.accountNumber)));
  const discovered = new Map<string, { provider: string; account: string; displayNumber: string }>();
  for (const item of real) {
    if (!hasWalletEvidence(item)) continue;
    const account = maskAccountNumber(getOwnedAccountNumber(item));
    if (!account) continue;
    const key = walletKey(item.provider, account);
    if (decisions[key] === false || candidates.some(candidate => walletKey(candidate.provider, candidate.account) === key) ||
      manualOnly.some(saved => walletKey(saved.provider, saved.accountNumber) === key)) continue;
    const full = item.ownedAccountNumber || item.walletNumber || "";
    if (!discovered.has(key) || full) discovered.set(key, { provider: item.provider, account, displayNumber: full });
  }
  return { candidates, confirmed: withDisplayNumbers, pending, excluded, suggestions, manualOnly,
    discovered: [...discovered.values()], total: withDisplayNumbers.reduce((sum, item) => sum + item.balance, 0) };
}

export function attachLinkedWallets(items: Transaction[], saved: AccountDetails[], decisions: WalletDecisions = {}) {
  const suggestions = new Map<string, Set<string>>();
  for (const item of items) {
    const number = suggestedWalletNumber(item);
    if (number) {
      const numbers = suggestions.get(item.provider) || new Set<string>();
      numbers.add(number);
      suggestions.set(item.provider, numbers);
    }
  }
  return items.map(item => {
    if (item.demo || getOwnedAccountNumber(item)) return item;
    const linked = linkedTelebirrNumber(item.provider, items, saved);
    const suggested = suggestions.get(item.provider);
    const confirmed = suggested?.size === 1 ? [...suggested][0] : "";
    const number = linked || (confirmed && decisions[walletKey(item.provider, confirmed)] ? confirmed : "");
    if (!number) return item;
    const account = maskAccountNumber(number);
    return { ...item, account, ...(item.type === "in" ? { destinationAccount: account } : { sourceAccount: account }) };
  });
}
