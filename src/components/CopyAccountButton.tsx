import { useState } from "react";
import { Copy, Check } from "lucide-react";
import { useTranslate } from "../i18n.ts";
import { normalizeWalletNumber } from "../data/wallet-setup.ts";

export default function CopyAccountButton({ number }: { number?: string }) {
  const t = useTranslate();
  const [status, setStatus] = useState<"idle" | "copied" | "failed">("idle");
  const full = normalizeWalletNumber(number || "");
  if (!full) return null;
  const copy = async () => {
    try {
      let written = false;
      if (navigator.clipboard?.writeText) {
        try { await navigator.clipboard.writeText(full); written = true; } catch { /* Try the WebView fallback. */ }
      }
      if (!written) {
        const field = document.createElement("textarea");
        field.value = full; field.style.position = "fixed"; field.style.opacity = "0";
        document.body.appendChild(field); field.select();
        let ok = false;
        try { ok = document.execCommand("copy"); } finally { field.remove(); }
        if (!ok) throw new Error("Copy unavailable");
      }
      setStatus("copied");
    } catch { setStatus("failed"); }
    window.setTimeout(() => setStatus("idle"), 2500);
  };
  const label = t(status === "copied" ? "Copied" : status === "failed" ? "Copy failed" : "Copy");
  return <button type="button" className="copy-account-button" onClick={copy} aria-label={label} title={label}>
    {status === "copied" ? <Check size={18} aria-hidden="true"/> : <Copy size={18} aria-hidden="true"/>}
    <span className="visually-hidden" role="status">{status === "idle" ? "" : label}</span>
  </button>;
}
