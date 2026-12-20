import { useState } from "react";
import { X } from "lucide-react";
import type { AccountDetails } from "../models.ts";
import { PROVIDERS } from "../data/finance.ts";
import { normalizeWalletNumber } from "../data/wallet-setup.ts";
import { walletKey } from "../data/wallet-selection.ts";
import { useTranslate } from "../i18n.ts";

type WalletInput = Omit<AccountDetails, "id">;
interface Props {
  provider?: string; account?: string; saved: AccountDetails[]; unidentifiedProviders: string[];
  onClose: () => void; onSave: (value: WalletInput) => void;
}

export default function WalletSetupDialog({ provider = "", account = "", saved, unidentifiedProviders, onClose, onSave }: Props) {
  const t = useTranslate();
  const existing = saved.find(item => item.provider === provider && account &&
    walletKey(item.provider, item.accountNumber) === walletKey(provider, account));
  const known = PROVIDERS.filter(name => name !== "Other provider");
  const [chosen, setChosen] = useState(provider && !known.includes(provider) ? "Other" : provider);
  const [custom, setCustom] = useState(provider && !known.includes(provider) ? provider : "");
  const [number, setNumber] = useState(existing && normalizeWalletNumber(existing.accountNumber) ? existing.accountNumber : normalizeWalletNumber(account));
  const [label, setLabel] = useState(existing?.accountName || "");
  const [link, setLink] = useState(existing?.useUnidentifiedBalance || false);
  const [error, setError] = useState("");
  const selectedProvider = chosen === "Other" ? custom.trim() : chosen;
  const expected = account.replace(/\D/g, "").slice(-4);
  const canLink = unidentifiedProviders.includes(selectedProvider) || Boolean(existing?.useUnidentifiedBalance && selectedProvider === existing.provider);
  const submit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const digits = normalizeWalletNumber(number);
    if (!selectedProvider || !digits) { setError("Enter a provider and a complete account number."); return; }
    if (expected && !digits.endsWith(expected)) { setError("The number must end with the displayed four digits."); return; }
    const duplicate = saved.find(item => !item.demo && item.provider === selectedProvider &&
      walletKey(item.provider, item.accountNumber) === walletKey(selectedProvider, digits));
    const previous = duplicate && normalizeWalletNumber(duplicate.accountNumber);
    if (previous && previous !== digits) { setError("Another saved account has the same last four digits."); return; }
    onSave({ provider: selectedProvider, accountNumber: digits, accountName: label.trim() || selectedProvider,
      holderName: existing?.holderName || "", useUnidentifiedBalance: canLink && link });
  };
  return <div className="modal-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}>
    <section className="modal wallet-setup-dialog" role="dialog" aria-modal="true" aria-labelledby="wallet-setup-title">
      <header className="receipt-header"><h2 id="wallet-setup-title">{t(existing || account ? "Complete account details" : "Add an account")}</h2>
        <button className="icon-button" onClick={onClose} aria-label={t("Close")}><X size={20}/></button></header>
      <p>{t("Add only accounts that belong to you. Account numbers stay on this device.")}</p>
      <form onSubmit={submit}>
        <label>{t("Provider")}<select value={chosen} onChange={e => { setChosen(e.target.value); setLink(false); }}>
          <option value="">{t("Choose a provider")}</option>{known.map(name => <option key={name} value={name}>{name}</option>)}
          <option value="Other">{t("Other bank or wallet")}</option>
        </select></label>
        {chosen === "Other" && <label>{t("Provider name")}<input value={custom} maxLength={60} onChange={e => setCustom(e.target.value)}/></label>}
        <label>{t("Full account number")}<input value={number} inputMode="numeric" autoComplete="off" onChange={e => setNumber(e.target.value)} placeholder={expected ? "•••• " + expected : ""}/></label>
        <label>{t("Account label (optional)")}<input value={label} maxLength={50} onChange={e => setLabel(e.target.value)}/></label>
        {canLink && <label className="wallet-link-option"><input type="checkbox" checked={link} onChange={e => setLink(e.target.checked)}/>{t("Use the latest unidentified balance for this account")}</label>}
        {error && <p className="form-error" role="alert">{t(error)}</p>}
        <button className="button button-primary" type="submit">{t("Save account")}</button>
      </form>
    </section>
  </div>;
}
