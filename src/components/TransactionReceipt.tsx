import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { ArrowDownLeft, ArrowUpRight, ExternalLink, FileText, X } from "lucide-react";
import { CATEGORIES, formatBirr, formatDate } from "../data/finance.ts";
import { transactionReason } from "../data/transaction-details.ts";
import type { TransactionDialogProps } from "../ui-types.ts";
import { LanguageContext, useTranslate } from "../i18n.ts";
import { useContext } from "react";

export default function TransactionReceipt({ item, onClose, onCategory }: TransactionDialogProps) {
  const t = useTranslate();
  const { language } = useContext(LanguageContext);
  const closeButton = useRef<HTMLButtonElement>(null);
  const sheet = useRef<HTMLElement>(null);
  const closeRef = useRef(onClose);
  useEffect(() => { closeRef.current = onClose; }, [onClose]);
  useEffect(() => {
    const previousFocus = document.activeElement as HTMLElement | null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    closeButton.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") { event.stopPropagation(); closeRef.current(); return; }
      if (event.key !== "Tab") return;
      const controls = Array.from(sheet.current?.querySelectorAll<HTMLElement>("button, a[href], select, input, summary, [tabindex]:not([tabindex='-1'])") || [])
        .filter(element => element.getClientRects().length > 0 && !element.hasAttribute("disabled"));
      const first = controls[0], last = controls[controls.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = previousOverflow;
      previousFocus?.focus();
    };
  }, []);
  const date = item.date ? formatDate(item.date, language === "am" ? "am-ET-u-ca-gregory" : "en-ET") : t("Not provided");
  const party = item.person || (item.type === "in" ? item.sender : item.receiver) || t("Not identified");
  const providerImage = item.provider === "Telebirr" ? "/providers/telebirr.jpg"
    : item.provider === "Commercial Bank of Ethiopia" ? "/providers/cbe.jpg"
      : item.provider === "Bank of Abyssinia" ? "/providers/abyssinia.jpg"
        : item.provider === "Dashen Bank" ? "/providers/dashen-bank.jpg" : "";
  const rows = [
    [t("Reason"), t(transactionReason(item))],
    [t(item.type === "in" ? "From" : "To"), party],
    [t("Wallet"), t(item.provider) + (item.account ? " · " + item.account : "")],
    ...(item.type === "in" && item.sourceAccount ? [[t("From account"), item.sourceAccount]] : []),
    ...(item.type === "out" && item.destinationAccount ? [[t("To account"), item.destinationAccount]] : []),
    [t("Date and time"), date + (item.time ? " · " + item.time : "")],
    ...(item.ownerNameHint ? [[t("Message addressed to"), item.ownerNameHint]] : []),
    ...(item.reference ? [[t("Reference"), item.reference]] : []),
    ...(item.fee ? [[t("Transaction fee"), formatBirr(item.fee)]] : []),
    ...(item.balance != null ? [[t("Balance after transaction"), formatBirr(item.balance)]] : []),
  ];
  return createPortal(<div className="modal-backdrop receipt-backdrop" onClick={event => { event.stopPropagation(); if (event.target === event.currentTarget) onClose(); }}>
    <section ref={sheet} className="modal receipt-sheet" role="dialog" aria-modal="true" aria-labelledby="receipt-title" onClick={event => event.stopPropagation()} onPointerDown={event => event.stopPropagation()}>
      <header className="receipt-header">
        <div><FileText size={19}/><h2 id="receipt-title">{t("Transaction receipt")}</h2></div>
        <button ref={closeButton} className="icon-button receipt-close" onClick={onClose} aria-label={t("Close")}><X size={20}/></button>
      </header>
      <div className="receipt-hero">
        <span className={item.type === "in" ? "receipt-direction in" : "receipt-direction out"}>{item.type === "in" ? <ArrowDownLeft size={19}/> : <ArrowUpRight size={19}/>} {t(item.type === "in" ? "Money in" : "Money out")}</span>
        <strong>{item.type === "in" ? "+" : "−"}{formatBirr(item.amount)}</strong>
        <span className="receipt-provider">{providerImage && <img className="provider-logo provider-logo-image" src={providerImage} alt=""/>}{t(item.provider)}</span>
      </div>
      {item.receiptUrl ? <a className="receipt-open" href={item.receiptUrl} target="_blank" rel="noopener noreferrer"><FileText size={18}/>{t("Open transaction receipt")}<ExternalLink size={16}/></a>
        : <p className="receipt-unavailable">{t("No bank receipt link in this message.")}</p>}
      <div className="receipt-fields">{rows.map(([label, value]) => <div key={label}><span>{label}</span><strong>{value}</strong></div>)}</div>
      <label className="receipt-category">{t("Category")}<select value={item.category || "Uncategorized"} onChange={event => onCategory(item.id, event.target.value)}>{CATEGORIES.map(category => <option key={category} value={category}>{t(category)}</option>)}</select></label>
      <details className="receipt-more"><summary>{t("More details")}</summary>
        {item.original && <div className="original-sms"><span>{t("ORIGINAL MESSAGE")}</span><p>{item.original}</p></div>}
      </details>
    </section>
  </div>, document.querySelector(".app-shell") || document.body);
}
