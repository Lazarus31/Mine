import { useState, type FormEvent } from "react";
import { X } from "lucide-react";
import { useTranslate } from "../i18n.ts";
import { formatBirr } from "../data/finance.ts";

interface Props {
  provider: string; account: string; balance: number; manual: boolean; hasCorrection: boolean;
  hasSource: boolean; onClose: () => void; onSave: (amount: number) => void; onReset: () => void; onSource: () => void;
}
export default function WalletBalanceDialog({ provider, account, balance, manual, hasCorrection, hasSource, onClose, onSave, onReset, onSource }: Props) {
  const t = useTranslate();
  const [value, setValue] = useState(String(balance));
  const [error, setError] = useState(false);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!/^\d+(?:\.\d{1,2})?$/.test(value.trim()) || !Number.isFinite(Number(value))) { setError(true); return; }
    onSave(Number(value));
  };
  return <div className="modal-backdrop" onMouseDown={e => { if (e.target === e.currentTarget) onClose(); }}>
    <section className="modal wallet-setup-dialog" role="dialog" aria-modal="true" aria-labelledby="balance-edit-title">
      <header className="receipt-header"><h2 id="balance-edit-title">{t("Review balance")}</h2><button className="icon-button" onClick={onClose} aria-label={t("Close")}><X size={20}/></button></header>
      <p>{t(provider)} {account && " · " + account}</p>
      <p>{t(manual ? "Manually corrected balance" : "Latest reported SMS balance")}: <strong>{formatBirr(balance)}</strong></p>
      {hasSource && <button className="button button-secondary" onClick={onSource}>{t("View source transaction")}</button>}
      <form onSubmit={submit}>
        <label>{t("Correct balance")}<input inputMode="decimal" value={value} onChange={e => { setValue(e.target.value); setError(false); }}/></label>
        <p>{t("A newer SMS with a known time will update this balance automatically.")}</p>
        {error && <p className="form-error" role="alert">{t("Enter a valid balance with up to two decimal places.")}</p>}
        <button className="button button-primary" type="submit">{t("Save balance")}</button>
        {hasCorrection && <button className="button button-secondary" type="button" onClick={onReset}>{t("Use SMS balance")}</button>}
      </form>
    </section>
  </div>;
}
