import type { Transaction } from "../models.ts";
import { isPlaceholderParty, isStandaloneBankFee, isStandaloneBankFeeRecord, isWithinBankFeeRange, transactionContent, transactionMeaning } from "./transaction-meaning.ts";
export const PROVIDERS = [
  "Dashen Bank",
  "Bank of Abyssinia",
  "Commercial Bank of Ethiopia",
  "Telebirr",
  "Other provider",
];

export const CATEGORIES = [
  "Food and groceries",
  "Transportation",
  "Education",
  "Shopping",
  "Rent and housing",
  "Utilities",
  "Entertainment",
  "Healthcare",
  "Family and friends",
  "Business",
  "Airtime",
  "Data packages",
  "Transfers",
  "Cash withdrawals",
  "Bill payments",
  "Merchant payments",
  "Deposits",
  "Service payments",
  "Bank fees",
  "Transfers between own accounts",
  "Other",
  "Uncategorized",
];

const makeId = () => globalThis.crypto?.randomUUID?.() || `txn-${Date.now()}-${Math.random().toString(36).slice(2)}`;

interface SampleDetails { time?: string; reference?: string; balance?: number; fee?: number; description?: string; phone?: string; account?: string; original?: string; isOwnTransfer?: boolean }

const sample = (id: string, amount: number, type: "in" | "out", provider: string, person: string, category: string, date: string, details: SampleDetails = {}) => ({
  id, amount, type, provider, person, category, date, time: details.time || "",
  reference: details.reference || "", balance: details.balance ?? null, fee: details.fee || 0,
  description: details.description || category, phone: details.phone || "",
  account: details.account || "", original: details.original || "", demo: true,
  isOwnTransfer: details.isOwnTransfer || false,
});

export const DEMO_TRANSACTIONS = [
  sample("demo-1", 1250, "in", "Telebirr", "Abebe Alemu", "Family and friends", "2026-12-16", { time: "09:42", reference: "TB-784219", balance: 8420, phone: "+251 911 234 567", description: "Money received" }),
  sample("demo-2", 480, "out", "Commercial Bank of Ethiopia", "Fresh Corner Market", "Food and groceries", "2026-12-15", { time: "18:16", reference: "FT-528413", balance: 12850, description: "POS purchase" }),
  sample("demo-3", 220, "out", "Telebirr", "Ride Ethiopia", "Transportation", "2026-12-14", { time: "08:05", reference: "TB-784105", balance: 7170, fee: 2, description: "Ride payment" }),
  sample("demo-4", 18500, "in", "Bank of Abyssinia", "Monthly salary", "Business", "2026-12-12", { time: "10:30", reference: "BOA-991274", balance: 38400, description: "Salary deposit" }),
  sample("demo-5", 3200, "out", "Commercial Bank of Ethiopia", "Hana Bekele", "Family and friends", "2026-12-11", { time: "14:25", reference: "FT-528078", balance: 13330, fee: 5, phone: "+251 912 345 678", description: "Transfer sent" }),
  sample("demo-6", 850, "out", "Telebirr", "Ethio Telecom", "Utilities", "2026-12-10", { time: "11:08", reference: "TB-783846", balance: 7392, description: "Mobile top-up" }),
  sample("demo-7", 2400, "in", "Commercial Bank of Ethiopia", "Mekdes Tadesse", "Family and friends", "2026-12-08", { time: "16:54", reference: "FT-527801", balance: 16530, phone: "+251 913 456 789", description: "Transfer received" }),
  sample("demo-8", 1750, "out", "Bank of Abyssinia", "Abebe Alemu", "Transfers between own accounts", "2026-12-06", { time: "12:02", reference: "BOA-991006", balance: 35900, isOwnTransfer: true, description: "Own account transfer" }),
  sample("demo-9", 650, "out", "Telebirr", "Bole Pharmacy", "Healthcare", "2026-12-03", { time: "19:22", reference: "TB-783190", balance: 8242, description: "Pharmacy purchase" }),
  sample("demo-10", 2800, "out", "Commercial Bank of Ethiopia", "Blue Nile Restaurant", "Food and groceries", "2026-12-01", { time: "20:40", reference: "FT-527218", balance: 14660, fee: 3, description: "Card payment" }),
];

const providerParsers = [
  { name: "Dashen Bank", matches: /dashen(?: bank)?|\bdb\b/i },
  {
    name: "Commercial Bank of Ethiopia",
    matches: /commercial bank of ethiopia|\bcbe\b|cbe[-\s]?bank/i,
  },
  { name: "Telebirr", matches: /telebirr|tele\s*birr|ethiotelecom/i },
  { name: "Bank of Abyssinia", matches: /bank of abyssinia|\bboa\b|abyssinia/i },
];

function providerFrom(message: string, senderId = "") {
  const sender = String(senderId).trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (sender === "CBE" || sender === "COMMERCIALBANK" || sender === "COMMERCIALBANKOFETHIOPIA") return "Commercial Bank of Ethiopia";
  if (sender === "TELEBIRR" || sender.replace(/\D/g, "") === "127") return "Telebirr";
  if (sender === "BOA" || sender === "BANKOFABYSSINIA") return "Bank of Abyssinia";
  if (sender === "DASHEN" || sender === "DASHENBANK") return "Dashen Bank";
  return providerParsers.find((parser) => parser.matches.test(message))?.name || "Other provider";
}

function amountValue(value: string) {
  return Number(value.replace(/,/g, ""));
}

function findAmounts(message: string) {
  const amounts = [];
  const currencyFirst = /(?:ETB|Birr|Br)\s*([\d,]+(?:\.\d{1,2})?)/gi;
  const currencyAfter = /([\d,]+(?:\.\d{1,2})?)\s*(?:ETB|Birr|Br)\b/gi;
  for (const expression of [currencyFirst, currencyAfter]) {
    let match;
    while ((match = expression.exec(message))) {
      amounts.push({ value: amountValue(match[1]), index: match.index });
    }
  }
  const labeled = message.match(/(?:amount|received|credited|debited|sent|paid|transferred|withdrawn)\s*(?:(?:of|is|with|for|by)\s*)?(?:ETB|Birr|Br)?\s*([\d,]+(?:\.\d{1,2})?)/i);
  if (labeled) return amountValue(labeled[1]);
  const amount = amounts.sort((a, b) => a.index - b.index)[0];
  return amount?.value || null;
}

function findField(message: string, patterns: RegExp[]) {
  for (const pattern of patterns) {
    const match = message.match(pattern);
    if (match?.[1]) return match[1].trim().replace(/[.,;]+$/, "");
  }
  return "";
}

function findReference(message: string) {
  return findField(message, [
    /\b(?:reference|ref(?:erence)?\.?|transaction\s*(?:id|no\.?|number)|trx(?:\s*id)?)\s*(?:(?:is|no\.?|number)\s*)?[:#-]?\s*([A-Z0-9-]{4,})/i,
  ]);
}

const trustedReceiptHosts = new Set(["mbreciept.cbe.com.et", "transactioninfo.ethiotelecom.et"]);

function findReceiptDetails(message: string) {
  const normalized = message.replace(/https\\:\/\//gi, "https://");
  const candidate = normalized.match(/https:\/\/[^\s<>"']+/i)?.[0]?.replace(/[),.;!?]+$/, "");
  if (!candidate) return { url: "", host: "" };
  try {
    const url = new URL(candidate);
    if (url.protocol !== "https:") return { url: "", host: "" };
    const host = url.hostname.toLowerCase();
    return { url: trustedReceiptHosts.has(host) ? url.toString() : "", host };
  } catch {
    return { url: "", host: "" };
  }
}

export function getReceiptDetails(message: string) {
  const details = findReceiptDetails(String(message || ""));
  if (!details.url) return details;
  const url = new URL(details.url);
  if (url.username || url.password) return { url: "", host: details.host };
  return details;
}

export function redactSmsText(message: string) {
  return String(message || "").replace(/(?<!\d)(?:\d[\s-]*){7,}\d(?!\d)/g, (value) => {
    const digits = value.replace(/\D/g, "");
    return digits.length >= 8 ? `•••• ${digits.slice(-4)}` : value;
  });
}

function findTransferAccounts(message: string) {
  const source = message.match(/\bfrom\s+account\s+([\d*Xx•][\d*Xx• -]{3,})/i)?.[1]?.trim() || "";
  const destination = message.match(/\bto\s+(?:your\s+)?account\s+([\d*Xx•][\d*Xx• -]{3,})/i)?.[1]?.trim() || "";
  return { source, destination };
}

function findTransferRecipient(message: string) {
  return findField(message, [
    /\bto\s+account\s+[\d*Xx-]{4,}\s*\(([^)\r\n]{2,80})\)/i,
  ]);
}

function findTransactionFees(message: string) {
  const labels = /(?:service\s+(?:charge|fee)|transaction\s+fee|\bcommission\b|\bvat(?:\s*\([^)]*\))?(?:\s+on\s+(?:the\s+)?service\s+fee)?|\bdisaster\s+recovery(?:\s*\([^)]*\))?|\bfee\b|\bcharge\b)\s*(?:of|is|:)?\s*(?:(?:ETB|Birr|Br)\s*)?([\d,]+(?:\.\d{1,2})?)/gi;
  let total = 0;
  let match;
  while ((match = labels.exec(message))) {
    if (/\btotal\s+$/i.test(message.slice(Math.max(0, match.index - 12), match.index))) continue;
    total += amountValue(match[1]);
  }
  const totalCharge = message.match(/\btotal\s+charge\s*(?:of|is|:)?\s*(?:(?:ETB|Birr|Br)\s*)?([\d,]+(?:\.\d{1,2})?)/i);
  return Number(Math.max(total, totalCharge ? amountValue(totalCharge[1]) : 0).toFixed(2));
}

export function getTransactionFee(message: string) {
  if (isStandaloneBankFee(message)) return 0;
  const fee = findTransactionFees(message);
  return isWithinBankFeeRange(fee) ? fee : 0;
}

function firstKeywordIndex(message: string, pattern: RegExp) {
  const match = pattern.exec(message);
  return match ? match.index : Infinity;
}

function findFeeBreakdown(message: string, total: number) {
  if (!isWithinBankFeeRange(total)) return { serviceCharge: 0, vat: 0, disasterRecovery: 0, other: 0 };
  const amountAfter = (pattern: RegExp) => {
    const match = message.match(pattern);
    return match ? amountValue(match[1]) : 0;
  };
  const serviceCharge = amountAfter(/\bservice\s+(?:charge|fee)\s*(?:of|is|:)?\s*(?:(?:ETB|Birr|Br)\s*)?([\d,]+(?:\.\d{1,2})?)/i);
  const vat = amountAfter(/\bvat(?:\s*\([^)]*\))?(?:\s+on\s+(?:the\s+)?service\s+fee)?\s*(?:of|is|:)?\s*(?:(?:ETB|Birr|Br)\s*)?([\d,]+(?:\.\d{1,2})?)/i);
  const disasterRecovery = amountAfter(/\bdisaster\s+recovery(?:\s*\([^)]*\))?\s*(?:of|is|:)?\s*(?:(?:ETB|Birr|Br)\s*)?([\d,]+(?:\.\d{1,2})?)/i);
  return {
    serviceCharge,
    vat,
    disasterRecovery,
    other: Number(Math.max(0, total - serviceCharge - vat - disasterRecovery).toFixed(2)),
  };
}

function findTotalAmount(message: string) {
  const match = message.match(/\btotal(?:\s+amount)?\s*(?:of|is|:)?\s*(?:ETB|Birr|Br)\s*([\d,]+(?:\.\d{1,2})?)/i);
  return match ? amountValue(match[1]) : null;
}

function findOwnedAccount(message: string) {
  return message.match(/\b(?:your|my)\s+(?:(?:e-money|mobile money|bank|telebirr)\s+)?(?:account|wallet)\s*(?:(?:no\.?|number|ending)\s*)?(?:is\s*)?[:#-]?\s*([\d*Xx•][\d*Xx• -]{3,})/i)?.[1]?.trim() || "";
}

function findOwnedMobileNumber(message: string) {
  return message.match(/\b(?:your|my)\s+(?:registered\s+)?(?:telebirr\s+)?(?:mobile|phone|telephone|telebirr)\s+(?:account\s+)?(?:number|no\.?)\s*(?:is\s*)?[:#-]?\s*([+\d*Xx•][\d*Xx• + -]{6,})/i)?.[1]?.trim() || "";
}

export function suggestedWalletNumber(item: { original?: string; provider?: string }) {
  if (item.provider !== "Telebirr" || !item.original || !/\b(?:airtime|recharg(?:e|ed)|top.?up)\b/i.test(item.original)) return "";
  const target = item.original.match(/\b(?:airtime|recharge|recharged|top.?up)\b[^.\n]{0,70}?\bfor\s+(?:(?:number|mobile number)\s*)?([+\d*Xx•][\d*Xx• + -]{6,})/i)?.[1] || "";
  return maskAccountNumber(target);
}

export function getOwnedAccountNumber(item: { original?: string; account?: string; type?: string; provider?: string }) {
  if (!item.original) return item.account || "";
  const explicit = findOwnedAccount(item.original) || (item.provider === "Telebirr" ? findOwnedMobileNumber(item.original) : "");
  if (explicit) return explicit;
  // Telebirr transfer and recharge numbers describe the other party or top-up
  // target. A balance alone cannot establish the owner's phone number.
  if (item.provider === "Telebirr") return "";
  const transfer = findTransferAccounts(item.original);
  return item.type === "in" ? transfer.destination : item.type === "out" ? transfer.source : "";
}

// Identify the wallet described by a transaction, using the account on the
// owner's side of the message. A counterparty number is never ownership evidence.
export function hasWalletEvidence(item: { original?: string; account?: string; type?: string; provider?: string }) {
  if (!item.original || !item.provider || item.provider === "Other provider" || !PROVIDERS.includes(item.provider)) return false;
  const explicit = findOwnedAccount(item.original) || (item.provider === "Telebirr" ? findOwnedMobileNumber(item.original) : "");
  const transfer = findTransferAccounts(item.original);
  const owned = explicit || (item.type === "in" ? transfer.destination : item.type === "out" ? transfer.source : "");
  const account = maskAccountNumber(getOwnedAccountNumber(item));
  if (owned) return Boolean(account && account === maskAccountNumber(owned));
  // Some mobile-money messages report only the current balance.
  return !account && /\byour\s+(?:current\s+)?(?:(?:e-money|mobile money)\s+)?(?:(?:wallet|account)\s+)?balance\b/i.test(item.original);
}

export function splitSmsText(value: string) {
  const text = String(value || "").trim();
  if (!text) return [];
  const greetings = text.split(/(?=Dear\s+(?:Mr\.?\s+)?[\p{L}])/u).map(part => part.trim()).filter(Boolean);
  if (greetings.length > 1) return greetings;
  const blocks = text.split(/\r?\n\s*\r?\n+/).map((part) => part.trim()).filter(Boolean);
  if (blocks.length > 1) {
    const parsedBlocks = blocks.filter((block) => parseSms(block));
    if (parsedBlocks.length) return blocks;
    if (parseSms(text)) return [text];
  }
  const lines = text.split(/\r?\n/).map((part) => part.trim()).filter(Boolean);
  const parsedLines = lines.filter((line) => parseSms(line));
  return parsedLines.length > 1 && parsedLines.length >= Math.ceil(lines.length * 0.6) ? parsedLines : [text];
}

function findDate(message: string) {
  const isValidDate = (year: number, month: number, day: number) => {
    if (month < 1 || month > 12 || day < 1 || day > 31) return false;
    const candidate = new Date(Date.UTC(year, month - 1, day));
    return candidate.getUTCFullYear() === year && candidate.getUTCMonth() === month - 1 && candidate.getUTCDate() === day;
  };
  const iso = message.match(/\b(20\d{2})[-/.](\d{1,2})[-/.](\d{1,2})\b/);
  if (iso && isValidDate(Number(iso[1]), Number(iso[2]), Number(iso[3]))) {
    return `${iso[1]}-${iso[2].padStart(2, "0")}-${iso[3].padStart(2, "0")}`;
  }
  const numeric = message.match(/\b(\d{1,2})[-/.](\d{1,2})[-/.](20\d{2})\b/);
  if (numeric && isValidDate(Number(numeric[3]), Number(numeric[2]), Number(numeric[1]))) {
    return `${numeric[3]}-${numeric[2].padStart(2, "0")}-${numeric[1].padStart(2, "0")}`;
  }
  const monthDate = message.match(/\b(\d{1,2})\s+(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\s+(20\d{2})\b/i);
  if (!monthDate) return "";
  const month = new Date(`${monthDate[2]} 1, ${monthDate[3]}`).getMonth() + 1;
  return isValidDate(Number(monthDate[3]), month, Number(monthDate[1]))
    ? `${monthDate[3]}-${String(month).padStart(2, "0")}-${monthDate[1].padStart(2, "0")}`
    : "";
}

function dateFromTimestamp(timestamp: number | string | undefined) {
  const date = new Date(Number(timestamp));
  if (!Number.isFinite(date.getTime())) return "";
  const parts = new Intl.DateTimeFormat("en", {
    timeZone: "Africa/Addis_Ababa",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  return `${values.year}-${values.month}-${values.day}`;
}

function timeFromTimestamp(timestamp: number | string | undefined) {
  const date = new Date(Number(timestamp));
  if (!Number.isFinite(date.getTime())) return "";
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "Africa/Addis_Ababa",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(date);
}

export function isFailedTransactionMessage(message: string) {
  return /\b(?:insufficient\s+(?:account\s+)?(?:balance|funds)|(?:transaction|payment|transfer|withdrawal)\s+(?:has\s+)?(?:failed|declined|rejected|unsuccessful)|(?:failed|declined|rejected|unsuccessful)\s+(?:transaction|payment|transfer|withdrawal))\b/i.test(message);
}

export function parseSms(input: string | { body?: string; text?: string; senderId?: string; address?: string; messageId?: string; id?: string; timestamp?: number | string; date?: number | string }) {
  const sms = typeof input === "string" ? { body: input } : input || {};
  const message = String(sms.body || sms.text || "").replace(/\\\*/g, "*").trim();
  if (!message || isFailedTransactionMessage(message)) return null;
  const amount = findAmounts(message);
  const inboundIndex = firstKeywordIndex(message, /\b(?:received|credited|deposit(?:ed)?|refund(?:ed)?)\b|ገቢ|ተቀበለ/i);
  const outboundIndex = firstKeywordIndex(message, /\b(?:sent|debited|deducted|charged|withdraw(?:n|al)|cash out|paid|purchase(?:d|s)?|payment|transferred|bought|recharged|airtime|data bundle|package)\b|ወጪ|ተከፈለ|ተቀነሰ/i);
  const type: Transaction["type"] | "" = Math.min(inboundIndex, outboundIndex) === Infinity ? "" : inboundIndex < outboundIndex ? "in" : "out";
  if (!amount || !type) return null;

  const content = transactionContent(message);
  const isOwnTransfer = /\b(own account|between my accounts|my other account|self transfer)\b/i.test(message);
  const transferAccounts = findTransferAccounts(message);
  const sender = findField(content, [
    /\bfrom\s+account\s+[\d*Xx-]{4,}\s*\(([\p{L}][\p{L}\p{M} .'-]{1,80})\)/iu,
    /\bfrom\s+([\p{L}][\p{L}\p{M} .'-]{1,48}?)(?=\s*\(|\s+(?:to|on|at|ref(?:erence)?|trx|transaction|with|your|balance)\b|[.,;]|$)/iu,
    /\bsender\s*:\s*([\p{L}][\p{L}\p{M} .'-]{1,48}?)(?=\s*\(|\s+(?:to|on|at|ref(?:erence)?|trx|transaction|with|your|balance)\b|[.,;]|$|[.!?])/iu,
  ]);
  const receiver = findField(content, [
    /\bto\s+([\p{L}][\p{L}\p{M} .'-]{1,48}?)\s*\([\d*Xx-]{4,}\)/iu,
    /\bto\s+([\p{L}][\p{L}\p{M} .'-]{1,48}?)(?=\s+(?:on|at|ref(?:erence)?|trx|transaction|with|your|balance)\b|[.,;]|$)/iu,
    /\bbeneficiary\s*:\s*([\p{L}][\p{L}\p{M} .'-]{1,48}?)(?=\s+(?:on|at|ref(?:erence)?|trx|transaction|with|your|balance)\b|[.,;]|$|[.!?])/iu,
  ]);
  const transferRecipient = findTransferRecipient(content)
    || findField(content, [/\bdebited\s+for\s+(.+?)\s+with\s+(?:ETB|Birr|Br)\b/i]);
  const reference = findReference(message);
  const balanceMatch = message.match(/(?:balance|bal)\s*(?:is|:)?\s*(?:ETB|Birr|Br)?\s*([\d,]+(?:\.\d{1,2})?)/i)
    || message.match(/(?:ETB|Birr|Br)\s*([\d,]+(?:\.\d{1,2})?)\s*(?:is\s+)?(?:your\s+)?balance/i);
  const fee = getTransactionFee(message);
  const feeBreakdown = findFeeBreakdown(message, fee);
  const partyText = type === "in"
    ? content.match(/\bfrom\s+[^.\n]{1,100}/i)?.[0] || ""
    : content.match(/\bto\s+[^.\n]{1,100}/i)?.[0] || "";
  const phone = partyText.match(/(?:\+?251[\s-]?|0)9(?:[\s-]?[\d*Xx]){8}(?![\d*Xx])/)?.[0].replace(/[\s-]/g, "") || "";
  const time = message.match(/\b([01]?\d|2[0-3]):[0-5]\d(?::[0-5]\d)?\s*(?:AM|PM)?\b/i)?.[0] || "";
  const provider = providerFrom(message, sms.senderId || sms.address);
  if (provider === "Other provider") return null;
  const account = getOwnedAccountNumber({ original: message, type, provider });
  const explicitWalletNumber = provider === "Telebirr"
    ? (findOwnedMobileNumber(message) || findOwnedAccount(message)).replace(/[\s-]/g, "")
    : "";
  const walletNumber = /^(?:\+?251|0)9\d{8}$/.test(explicitWalletNumber) ? explicitWalletNumber : "";
  const rechargeTarget = provider === "Telebirr" && /\b(?:airtime|recharg(?:e|ed)|top.?up)\b/i.test(content)
    ? content.match(/\bfor\s+((?:\+?251|0)9\d{8})\b/i)?.[1] || "" : "";
  const accountHolder = findField(message, [/\b(?:account holder|account name|wallet name)\s*[:#-]\s*([A-Za-z][A-Za-z .'-]{1,48}?)(?=[.,;]|$)/i]);
  const ownerNameHint = message.replace(/\\\s*/g, " ")
    .match(/^Dear\s+(?:(?:Mr|Mrs|Ms|Miss)\.?\s+)?([\p{L}][\p{L}\p{M} .'-]{1,65}?)(?=\s+(?:you|your)\b|[,!])/iu)?.[1]?.trim() || "";
  const inferredMeaning = transactionMeaning(content, type, isOwnTransfer, provider);
  const meaning = inferredMeaning.category === "Bank fees" && !isWithinBankFeeRange(amount)
    ? { category: "Uncategorized", description: "Unverified charge" }
    : inferredMeaning;
  const person = (type === "in" ? sender : transferRecipient || receiver) || sender || transferRecipient || receiver;
  const timestamp = sms.timestamp || sms.date;
  const receipt = findReceiptDetails(message);

  return {
    id: makeId(),
    messageId: sms.messageId || sms.id || "",
    amount,
    type,
    sender: type === "in" ? sender : "",
    receiver: type === "out" ? receiver || transferRecipient : "",
    person,
    phone,
    provider,
    account: maskAccountNumber(account),
    walletNumber,
    rechargeTargetNumber: rechargeTarget,
    ownedAccountNumber: /^\d{8,20}$/.test(account.replace(/[\s-]/g, "")) ? account.replace(/[\s-]/g, "") : "",
    sourceAccount: maskAccountNumber(transferAccounts.source || (type === "out" ? account : "")),
    destinationAccount: maskAccountNumber(transferAccounts.destination || (type === "in" ? account : "")),
    accountHolder,
    ownerNameHint,
    reference,
    receiptUrl: receipt.url,
    receiptHost: receipt.host,
    totalAmount: findTotalAmount(message),
    date: findDate(message) || dateFromTimestamp(timestamp),
    time: time || timeFromTimestamp(timestamp),
    timestamp: Number(timestamp) > 0 ? Number(timestamp) : undefined,
    description: meaning.description,
    balance: balanceMatch ? amountValue(balanceMatch[1]) : null,
    fee,
    feeBreakdown,
    category: meaning.category,
    isOwnTransfer,
    original: redactSmsText(message),
    demo: false,
  };
}

export function refreshTransactionMeaning(item: Transaction): Transaction {
  if (item.demo || !item.original) return item;
  const parsed = parseSms({ body: item.original, senderId: item.provider, timestamp: item.timestamp });
  const inferredMeaning = transactionMeaning(item.original, item.type, item.isOwnTransfer, item.provider);
  const meaning = inferredMeaning.category === "Bank fees" && !isWithinBankFeeRange(parsed?.amount ?? item.amount)
    ? { category: "Uncategorized", description: "Unverified charge" }
    : inferredMeaning;
  return {
    ...item, ...meaning,
    ...(parsed ? {
      date: parsed.date || item.date, time: parsed.time || item.time,
      person: parsed.person || "", sender: parsed.sender || "", receiver: parsed.receiver || "",
      phone: parsed.phone || item.phone || "", sourceAccount: parsed.sourceAccount, destinationAccount: parsed.destinationAccount,
      ownerNameHint: parsed.ownerNameHint, account: parsed.account,
      // Fee fields must be recalculated from the original SMS. Older parser
      // versions could persist the transfer principal as its fee.
      fee: parsed.fee, feeBreakdown: parsed.feeBreakdown,
      totalAmount: parsed.totalAmount ?? item.totalAmount,
    } : {
      person: isPlaceholderParty(item.person) ? "" : item.person,
      sender: isPlaceholderParty(item.sender) ? "" : item.sender,
      receiver: isPlaceholderParty(item.receiver) ? "" : item.receiver,
    }),
  };
}

export function parseSmsBatch(messages: Parameters<typeof parseSms>[0][]) {
  return messages.map(parseSms).filter((item): item is NonNullable<ReturnType<typeof parseSms>> => item !== null);
}

export function cashFlowAmount(item: Partial<Transaction>) {
  const amount = Number(item?.amount) || 0;
  if (item?.type !== "out") return amount;
  if (isStandaloneBankFeeRecord(item)) return amount;
  // Legacy rows labeled Bank fees may contain a transfer's full principal in
  // fee/totalAmount. Without the source SMS, count only the transaction amount.
  if (!item.original && item.category === "Bank fees") return amount;
  if (item.totalAmount == null) return Math.round((amount + (Number(item.fee) || 0)) * 100) / 100;
  const reportedTotal = Number(item.totalAmount);
  return Number.isFinite(reportedTotal) && reportedTotal >= amount ? reportedTotal : amount;
}

export function transactionFingerprint(item: Partial<Transaction>) {
  const reference = item.reference || findReference(item.original || "");
  const content = reference
    ? `${item.provider}|${reference.toLowerCase()}`
    : item.messageId
    ? `${item.provider}|sms:${item.messageId}`
    : `${item.provider}|${item.amount}|${item.type}|${item.person || ""}|${item.date || ""}|${(item.original || "").toLowerCase().replace(/\s+/g, " ").trim()}`;
  return content;
}

export function getPeriodBounds(period: string, today = getTodayAddis()) {
  const [year, month, day] = today.split("-").map(Number);
  const end = new Date(Date.UTC(year, month - 1, day));
  let start;
  if (period === "Today") {
    start = new Date(end);
  } else if (period === "This week") {
    start = new Date(end);
    start.setUTCDate(start.getUTCDate() - 6);
  } else if (period === "This quarter") {
    start = new Date(Date.UTC(year, Math.floor((month - 1) / 3) * 3, 1));
  } else if (period === "This year") {
    start = new Date(Date.UTC(year, 0, 1));
  } else {
    start = new Date(Date.UTC(year, month - 1, 1));
  }
  const toDate = (date: Date) => date.toISOString().slice(0, 10);
  return { start: toDate(start), end: toDate(end) };
}

export function filterTransactionsByPeriod<T extends { date?: string }>(transactions: T[], period: string, today = getTodayAddis()) {
  const { start, end } = getPeriodBounds(period, today);
  return transactions.filter((item) => item.date && item.date.slice(0, 10) >= start && item.date.slice(0, 10) <= end);
}

function timeInSeconds(value: string | undefined) {
  const match = String(value || "").match(/\b(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM)?\b/i);
  if (!match) return null;
  let hour = Number(match[1]);
  const minute = Number(match[2]);
  if (minute > 59 || hour > 23) return null;
  if (match[4]) {
    if (hour < 1 || hour > 12) return null;
    hour = (hour % 12) + (match[4].toUpperCase() === "PM" ? 12 : 0);
  }
  return hour * 3600 + minute * 60 + Number(match[3] || 0);
}

export function getAccountBalances(transactions: { id?: string; timestamp?: number; provider?: string; balance?: number | null; date?: string; time?: string; account?: string; original?: string; accountHolder?: string; type?: string }[]) {
  const latest = new Map<string, (typeof transactions)[number]>();
  const identifiedProviders = new Set(transactions.filter(item => item.balance != null && item.provider && maskAccountNumber(getOwnedAccountNumber(item))).map(item => item.provider));
  transactions.forEach((item) => {
    if (item.balance == null || !item.provider || item.provider === "Other provider") return;
    const account = maskAccountNumber(getOwnedAccountNumber(item));
    if (!account && identifiedProviders.has(item.provider)) return;
    const key = `${item.provider}|${account || "unidentified"}`;
    const previous = latest.get(key);
    const currentDate = item.date || "";
    const previousDate = previous?.date || "";
    const currentTime = timeInSeconds(item.time);
    const previousTime = timeInSeconds(previous?.time);
    const laterTimestamp = Boolean(item.timestamp && previous?.timestamp && item.timestamp > previous.timestamp);
    const comparableTimestamps = Boolean(item.timestamp && previous?.timestamp);
    const sameDateIsLater = currentTime != null && previousTime != null
      ? currentTime > previousTime
      : comparableTimestamps ? laterTimestamp
      : currentTime != null && (previousTime == null || currentTime > previousTime);
    if (!previous || currentDate > previousDate || (currentDate === previousDate && sameDateIsLater)) latest.set(key, item);
  });
  const accounts = [...latest.values()].map((item) => ({
    provider: item.provider || "Other provider",
    balance: item.balance ?? 0,
    date: item.date || "",
    account: maskAccountNumber(getOwnedAccountNumber(item)),
    accountHolder: item.accountHolder || "",
    ...(item.id ? { sourceId: item.id } : {}),
  }));
  return { accounts, total: accounts.reduce((sum, account) => sum + account.balance, 0) };
}

export function maskAccountNumber(value: string) {
  const digits = String(value || "").replace(/\D/g, "");
  return digits ? `•••• ${digits.slice(-4)}` : "";
}

export function getTodayAddis() {
  const parts = new Intl.DateTimeFormat("en", {
    timeZone: "Africa/Addis_Ababa",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  const values = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  return `${values.year}-${values.month}-${values.day}`;
}

export function formatBirr(value: number) {
  return `ETB ${Number(value || 0).toLocaleString("en-ET", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function formatDate(value: string, locale = "en-ET") {
  if (!value) return locale.startsWith("am") ? "ቀኑ አልተገኘም" : "Date unavailable";
  const [year, month, day] = value.slice(0, 10).split("-").map(Number);
  const parsed = new Date(Date.UTC(year, month - 1, day, 9));
  if (Number.isNaN(parsed.getTime())) return locale.startsWith("am") ? "ቀኑ አልተገኘም" : "Date unavailable";
  return parsed.toLocaleDateString(locale, { month: "short", day: "numeric", year: "numeric", timeZone: "Africa/Addis_Ababa" });
}
