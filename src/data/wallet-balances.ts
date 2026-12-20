export type BalanceOverrides = Record<string, { amount: number; updatedAt: number }>;

export function effectiveWalletBalance(
  balance: number, override: BalanceOverrides[string] | undefined, sourceTimestamp?: number,
) {
  const valid = override && Number.isFinite(override.amount) && override.amount >= 0 &&
    Number.isFinite(override.updatedAt) && override.updatedAt > 0;
  // A newer received SMS supersedes a manual correction when its time is known.
  if (valid && (!sourceTimestamp || sourceTimestamp <= override.updatedAt))
    return { balance: override.amount, manualBalance: true };
  return { balance, manualBalance: false };
}
