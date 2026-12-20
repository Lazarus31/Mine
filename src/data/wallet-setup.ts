import type { AccountDetails } from "../models.ts";

export function normalizeWalletNumber(value: string) {
  const input = value.trim();
  if (!/^\+?[\d\s-]+$/.test(input)) return "";
  const digits = input.replace(/\D/g, "");
  return digits.length >= 8 && digits.length <= 20 ? digits : "";
}

export function linkedManualAccount(provider: string, accounts: AccountDetails[]) {
  const matches = accounts.filter(item => !item.demo && item.provider === provider &&
    item.useUnidentifiedBalance && normalizeWalletNumber(item.accountNumber));
  return matches.length === 1 ? matches[0] : undefined;
}
