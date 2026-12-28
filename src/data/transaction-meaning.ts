import type { TransactionDirection } from "./transaction-details.ts";

export const MAX_BANK_FEE_ETB = 25;

export function isWithinBankFeeRange(amount: number) {
  return Number.isFinite(amount) && amount > 0 && amount <= MAX_BANK_FEE_ETB;
}

// Bank messages often append a download link or support instructions.
// Those instructions do not describe the transaction or its counterparty.
export function transactionContent(message: string) {
  return String(message || "")
    .split(/\b(?:to download (?:your )?(?:payment|transaction|receipt)|thank(?:s| you) for (?:using|banking)|for any support|for feedback)\b/i)[0]
    .replace(/https?\\?:\/\/\S+/gi, " ").trim();
}

export function isPlaceholderParty(value?: string) {
  return !value?.trim() || /^(?:unknown|download|download your.*|your payment information.*|telecom|not identified)$/i.test(value.trim());
}

export function isStandaloneBankFee(message: string) {
  const content = transactionContent(message);
  const feeLabel = /\b(?:bank\s+(?:fees?|charges?|commission)|account\s+(?:maintenance|service)\s+(?:fee|charge)|(?:transaction|service|withdrawal|transfer)\s+(?:fee|charge)|commission)\b/i.test(content);
  // CBE debit notices commonly put the principal amount before the purpose or
  // recipient ("debited ETB 6,024.15 to ... for a transfer"). Treat that whole
  // movement as the transaction even when a fee is mentioned later in the SMS.
  const debitHasPrincipal = /\b(?:debited|deducted)\b[\s\S]{0,100}?\b(?:ETB|Birr|Br)\s*[\d,]+(?:\.\d{1,2})?[\s\S]{0,100}?\b(?:for|to)\s+(?!(?:a\s+)?(?:(?:bank|service|transaction|transfer|withdrawal)\s+)?(?:fees?|charges?|commissions?)\b)[\p{L}\d][^.!?;]{0,80}/iu.test(content);
  const principalMovement = /\b(?:transferred|sent|received|recharged|withdrawn|deposited)\b/i.test(content) ||
    /\b(?:transfer|payment|purchase|withdrawal|recharge|deposit)\s+(?:of\s+)?(?:ETB|Birr|Br)\s*[\d,]+(?:\.\d{1,2})?/i.test(content) ||
    /\bdebited\s+for\b[\s\S]{0,120}\b(?:transfer|payment|purchase|withdrawal|recharge|bill|merchant)\b/i.test(content) ||
    debitHasPrincipal;
  return !principalMovement && feeLabel &&
    /\b(?:debited|deducted|charged|paid|fee\s+of|charge\s+of|commission\s+of|fee\s+charged)\b/i.test(content) &&
    !/\b(?:you\s+(?:have\s+)?(?:transferred|sent|paid|withdrawn|recharged|received)|(?:have|has)\s+successfully\s+(?:transferred|paid|withdrawn)|successfully\s+(?:transferred|paid|withdrawn))\b/i.test(content);
}

export function isStandaloneBankFeeRecord(item: { original?: string; category?: string; description?: string; amount?: number }) {
  if (item.amount !== undefined && !isWithinBankFeeRange(Number(item.amount))) return false;
  if (item.original) return isStandaloneBankFee(item.original);
  // Without the source message, a short label such as "Bank fee" cannot
  // distinguish a charge from a miscategorized transfer principal.
  return false;
}

export function transactionMeaning(message: string, type: TransactionDirection, own = false, provider = "") {
  const content = transactionContent(message);
  const deposit = /\b(?:cash deposit|bank deposit|deposit(?:ed)?|deposit of)\b/i.test(content);
  const transfer = /\b(?:transfer(?:red)?|sent|send)\b/i.test(content) ||
    (!deposit && /\breceived\b[\s\S]{0,180}?\bfrom\b/i.test(content));
  const purpose = content.match(/\bdebited\s+for\s+(.+?)\s+with\s+(?:ETB|Birr|Br)\b/i)?.[1]?.trim() ||
    (transfer ? content.match(/\bfor\s+([^.;\n]{2,80}?)(?=\s+(?:on|with|your|the service)\b|[.;\n]|$)/i)?.[1]?.trim() : "");
  // Names and account details are not evidence of a spending purpose.
  const text = transfer ? (purpose || "") : content;
  if (own) return { category: "Transfers between own accounts", description: "Own-account transfer" };
  if (isStandaloneBankFee(content)) return { category: "Bank fees", description: "Bank fee" };
  if (/\b(?:data\s+(?:bundle|package|plan|purchase|subscription)|internet\s+(?:bundle|package|plan)|mobile\s+data|bought\s+data|activated\s+data)\b/i.test(text))
    return { category: "Data packages", description: "Data package purchase" };
  if (/\b(?:data\s+(?:package|bundle|plan|purchase)|internet\s+(?:package|bundle|plan)|mobile data|(?:\d+(?:\.\d+)?)\s*(?:gb|mb))\b/i.test(text) ||
      /\b(?:purchased|bought|recharged|activated)\b[^;\n]{0,80}\b(?:data|internet|bundle)\b/i.test(text))
    return { category: "Data packages", description: "Data package purchase" };
  if (/\b(?:airtime|mobile credit|airtime recharge|airtime top.?up)\b/i.test(text))
    return { category: "Airtime", description: "Airtime recharge" };
  if (/\b(?:cash withdrawal|withdraw(?:n|al)?|withdrew|atm withdrawal)\b/i.test(text))
    return { category: "Cash withdrawals", description: "Cash withdrawal" };
  const rules: [string, RegExp][] = [
    ["Bill payments", /\b(?:bill payment|paid (?:a |the )?bill|bills? paid|biller|payment for (?:a |the )?bill)\b/i],
    ["Merchant payments", /\b(?:merchant payment|paid (?:to )?merchant|payment to (?:a )?merchant|merchant pay|pay merchant)\b/i],
    ["Deposits", /\b(?:cash deposit|bank deposit|deposited|deposit received|deposit of)\b/i],
    ["Service payments", /\b(?:service payment|paid for (?:a )?service|payment for services|service fee payment)\b/i],
    ["Food and groceries", /\b(?:restaurant|cafe|coffee|grocery|groceries|market|food|bakery|supermarket)\b|ቡና|ምግብ/i],
    ["Transportation", /\b(?:taxi|ride|transport|fuel|petrol|bus|parking)\b/i],
    ["Education", /\b(?:school|tuition|univers(?:ity|tyd|ty)|education|college)\b/i],
    ["Rent and housing", /\b(?:rent|rental|housing|landlord)\b/i],
    ["Utilities", /\b(?:electricity|electric bill|water bill|utility bill|utilities)\b/i],
    ["Entertainment", /\b(?:movie|cinema|music|streaming|game)\b/i],
    ["Healthcare", /\b(?:pharmacy|hospital|clinic|medical|healthcare)\b/i],
    ["Shopping", /\b(?:shop|store|pos purchase|retail)\b/i],
    ["Business", /\b(?:salary|payroll|business|invoice|client)\b/i],
  ];
  const category = rules.find(([, pattern]) => pattern.test(text))?.[0];
  const description = transfer ? (provider === "Telebirr" ? "Money transfer" : "Bank transfer")
    : /\b(?:pos purchase|card payment)\b/i.test(text) ? "Card payment"
    : /\b(?:salary|payroll)\b/i.test(text) ? "Salary deposit"
    : /\b(?:paid|payment|purchase(?:d|s)?)\b/i.test(text) ? "Payment"
    : type === "in" ? "Money received" : "Account debit";
  return { category: category || (transfer ? "Transfers" : "Uncategorized"), description: purpose || description };
}

export function exactAmountMatches(amount: number, query: string) {
  const value = query.trim();
  if (!value) return true;
  if (!/^\d+(?:\.\d{1,2})?$/.test(value.replace(/,/g, ""))) return false;
  return Math.round(amount * 100) === Math.round(Number(value.replace(/,/g, "")) * 100);
}

export type TransactionSort = "date-desc" | "date-asc" | "amount-desc" | "amount-asc";

export function sortTransactions<T extends { amount: number; date?: string; time?: string }>(items: T[], sort: TransactionSort): T[] {
  const timestamp = (item: T) => {
    const time = item.time?.match(/(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM)?/i);
    let hour = Number(time?.[1] || 0);
    if (time?.[4]) hour = hour % 12 + (time[4].toUpperCase() === "PM" ? 12 : 0);
    return (item.date || "") + "T" + String(hour).padStart(2, "0") + ":" +
      (time?.[2] || "00") + ":" + (time?.[3] || "00");
  };
  return [...items].sort((a, b) => {
    const date = timestamp(a).localeCompare(timestamp(b));
    if (sort === "date-desc") return -date;
    if (sort === "date-asc") return date;
    const amount = a.amount - b.amount;
    return (sort === "amount-desc" ? -amount : amount) || -date;
  });
}

export function matchesTransactionSearch(item: {
  amount: number; person?: string; sender?: string; receiver?: string; phone?: string;
  sourceAccount?: string; destinationAccount?: string; account?: string; reference?: string;
  provider?: string; description?: string; category?: string;
}, query: string, localizedLabels: string[] = []) {
  const term = query.trim().toLocaleLowerCase();
  if (!term) return true;
  const amount = term.match(/^(?:etb|birr|br)?\s*(\d[\d,]*(?:\.\d{1,2})?)$/i)?.[1];
  return Boolean(amount && exactAmountMatches(item.amount, amount)) ||
    [item.person, item.sender, item.receiver, item.phone, item.sourceAccount, item.destinationAccount,
      item.account, item.reference, item.provider, item.description, item.category, ...localizedLabels]
      .some(value => value?.toLocaleLowerCase().includes(term));
}
