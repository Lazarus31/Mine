import type { FormEvent } from "react";
import type { AuthMode, AuthCredentials } from "../models.ts";
import { errorMessage, errorCode as getErrorCode } from "../lib/errors.ts";
import { useState } from "react";
import { ArrowRight, LockKeyhole, X } from "lucide-react";
import { GoogleLogin } from "@react-oauth/google";
import { useTranslate } from "../i18n.ts";

interface AuthDialogProps {
  initialMode: AuthMode; resetToken?: string; googleSignInEnabled?: boolean;
  onGoogleSignIn: (credential: string) => Promise<void>; onClose: () => void;
  onSubmit: (mode: AuthMode, credentials: AuthCredentials) => Promise<{ message: string }>;
  onModeChange: (mode: AuthMode) => void;
}
export default function AuthDialog({ initialMode, resetToken = "", googleSignInEnabled = false, onGoogleSignIn, onClose, onSubmit, onModeChange }: AuthDialogProps) {
  const t = useTranslate();
  const [mode, setMode] = useState(initialMode);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [error, setError] = useState("");
  const [errorCode, setErrorCode] = useState("");
  const [success, setSuccess] = useState("");
  const [busy, setBusy] = useState(false);

  const changeMode = (next: AuthMode) => {
    setMode(next);
    onModeChange(next);
    setError("");
    setErrorCode("");
    setSuccess("");
  };

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError("");
    setErrorCode("");
    setSuccess("");
    if ((mode === "signup" || mode === "reset-confirm") && password !== confirmPassword) {
      setError(t("Passwords do not match."));
      setErrorCode("");
      return;
    }
    setBusy(true);
    try {
      const result = await onSubmit(mode, { email, password, token: resetToken });
      if (mode === "signup") setSuccess(t(result.message));
      if (mode === "resend-verification" || mode === "reset-request") setSuccess(t(result.message));
      if (mode === "reset-confirm") {
        setMode("signin");
        onModeChange("signin");
        setSuccess(t(result.message));
      }
    } catch (requestError) {
      setError(t(errorMessage(requestError)));
      setErrorCode(getErrorCode(requestError));
    } finally {
      setBusy(false);
    }
  };

  const submitGoogle = async (credential?: string) => {
    if (!credential) {
      setError(t("Google did not return a sign-in credential."));
      setErrorCode("INVALID_GOOGLE_CREDENTIAL");
      return;
    }
    setBusy(true);
    setError("");
    setErrorCode("");
    setSuccess("");
    try {
      await onGoogleSignIn(credential);
    } catch (requestError) {
      setError(t(errorMessage(requestError)));
      setErrorCode(getErrorCode(requestError));
    } finally {
      setBusy(false);
    }
  };

  const title = mode === "signup" ? "Create your Mine account"
    : mode === "signin" ? "Welcome back"
      : mode === "reset-request" ? "Reset password"
        : mode === "reset-confirm" ? "Choose a new password"
          : "Verify email";
  const submitLabel = mode === "signup" ? "Create account"
    : mode === "signin" ? "Sign in"
      : mode === "reset-request" ? "Send reset link"
        : mode === "reset-confirm" ? "Save new password"
          : "Resend verification email";

  return (
    <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <section className="modal auth-modal" role="dialog" aria-modal="true" aria-labelledby="auth-title">
        <div className="modal-heading">
          <div>
            <span className="modal-icon"><LockKeyhole size={19} /></span>
            <div><h2 id="auth-title">{t(title)}</h2><p>{t(googleSignInEnabled ? "Use Google or your email to access your private Mine account." : "Use your email to access your private Mine account.")}</p></div>
          </div>
          <button className="icon-button" onClick={onClose} aria-label={t("Close")}><X size={18} /></button>
        </div>
        <p className="auth-intro">{t(mode === "signup" ? "Create an account to protect sign-in and email recovery. Your financial records remain on this device." : mode === "signin" ? "Sign in to manage your Mine account. Your financial records remain on this device." : "Use the email on your Mine account to continue securely.")}</p>
        {googleSignInEnabled && (mode === "signup" || mode === "signin") && <div className="google-login"><GoogleLogin onSuccess={({ credential }) => submitGoogle(credential)} onError={() => setError(t("Google sign-in failed. Try again."))} theme="outline" size="large" text="continue_with" shape="rectangular" width="260" /><span>{t("Or use your email")}</span></div>}
        <form className="auth-form" onSubmit={submit}>
          {mode !== "reset-confirm" && <label>{t("Email address")}<input type="email" autoComplete="email" required maxLength={254} value={email} onChange={(event) => setEmail(event.target.value)} placeholder="you@example.com" /></label>}
          {(mode === "signup" || mode === "signin" || mode === "reset-confirm") && <label>{t("Password")}<input type="password" autoComplete={mode === "signup" || mode === "reset-confirm" ? "new-password" : "current-password"} required minLength={mode === "signin" ? 1 : 12} maxLength={256} value={password} onChange={(event) => setPassword(event.target.value)} placeholder={mode === "signin" ? t("Your password") : t("At least 12 characters")} /></label>}
          {(mode === "signup" || mode === "reset-confirm") && <label>{t("Confirm password")}<input type="password" autoComplete="new-password" required minLength={12} maxLength={256} value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} /></label>}
          {error && <p className="form-error" role="alert">{error}</p>}
          {success && <p className="auth-success" role="status">{success}</p>}
          <button className="button button-primary auth-submit" disabled={busy}>{busy ? t("Please wait…") : t(submitLabel)} <ArrowRight size={15} /></button>
        </form>
        <p className="auth-disclaimer">{t("Your transactions stay on this device.")}</p>
        {mode === "signup" && success && <button className="auth-mode-toggle" disabled={busy} onClick={async () => { setBusy(true); setError(""); setErrorCode(""); try { const result = await onSubmit("resend-verification", { email }); setSuccess(t(result.message)); } catch (requestError) { setError(t(errorMessage(requestError))); setErrorCode(getErrorCode(requestError)); } finally { setBusy(false); } }}>{t("Resend verification email")}</button>}
        {mode === "signin" && <button className="auth-mode-toggle" onClick={() => changeMode("reset-request")}>{t("Forgot password?")}</button>}
        {mode === "signin" && errorCode === "EMAIL_VERIFICATION_REQUIRED" && <button className="auth-mode-toggle" disabled={busy} onClick={async () => { setBusy(true); setErrorCode(""); try { const result = await onSubmit("resend-verification", { email }); setSuccess(t(result.message)); setError(""); } catch (requestError) { setError(t(errorMessage(requestError))); setErrorCode(getErrorCode(requestError)); } finally { setBusy(false); } }}>{t("Resend verification email")}</button>}
        {mode === "signup" && <button className="auth-mode-toggle" onClick={() => changeMode("signin")}>{t("Already registered? Sign in")}</button>}
        {mode === "signin" && <button className="auth-mode-toggle" onClick={() => changeMode("signup")}>{t("New to Mine? Create an account")}</button>}
        {(mode === "reset-request" || mode === "reset-confirm") && <button className="auth-mode-toggle" onClick={() => changeMode("signin")}>{t("Back to sign in")}</button>}
      </section>
    </div>
  );
}
