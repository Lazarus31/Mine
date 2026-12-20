export function counterpartyAccount(item) {
  const owned = item.account || "";
  const candidate = item.type === "in" ? item.sourceAccount : item.destinationAccount;
  return item.phone || (candidate && candidate !== owned ? candidate : "") || "";
}

export function partyKey(item) {
  const name = String(item.person || (item.type === "in" ? item.sender : item.receiver) || "").trim().toLocaleLowerCase().replace(/\s+/g, " ");
  const account = counterpartyAccount(item).replace(/\s+/g, "").toLowerCase();
  return name ? JSON.stringify([name, account]) : "";
}

export function transactionReason(item) {
  if (item.isOwnTransfer) return "Transfers between own accounts";
  if (item.category && item.category !== "Other") return item.category;
  return item.description || "Bank transfer";
}
