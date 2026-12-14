import { useState, type FormEvent } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { AdminAuthProvider, useAdminAuth } from "../admin/AdminAuth";
import { InstallOfferApp } from "../admin/pages/OfferStudioHeader";
import AdminOfferWorkspace from "../admin/pages/AdminOfferWorkspace";
import "./standalone.css";
import AdminHRWorkspace from "../admin/pages/AdminHRWorkspace";

document.title = "Senzoft Offer Letters";
document.querySelector('meta[name="robots"]')?.setAttribute("content", "noindex, nofollow");

function OfferApp() {
  const { user, loading, login, verify } = useAdminAuth();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [challenge, setChallenge] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function signIn(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      if (challenge) {
        await verify(challenge, code.trim());
      } else {
        const result = await login(email.trim(), password);
        if (result) {
          setChallenge(result.challenge_id);
          setPassword("");
        }
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Sign-in failed.");
    } finally {
      setBusy(false);
    }
  }

  if (loading) return <p role="status">Checking your session…</p>;
  if (user) return <Routes>
    <Route path="/offer-app/workflows/:section/:documentId?" element={<AdminHRWorkspace />} />
    <Route path="/offer-app/:id?" element={<AdminOfferWorkspace />} />
    <Route path="*" element={<Navigate to="/offer-app/" replace />} />
  </Routes>;
  return <main className="offer-signin">
    <img src="/offer-app-192.png" alt="Senzoft" />
    <h1>Senzoft Offer Letters</h1>
    <p>Sign in with your Super Admin account to prepare and issue offers.</p>
    <form onSubmit={signIn}>
      {challenge ? <label>Verification code<input autoComplete="one-time-code" inputMode="numeric" pattern="[0-9]{6}" value={code} onChange={event => setCode(event.target.value)} required /></label> : <>
        <label>Email address<input type="email" autoComplete="username" value={email} onChange={event => setEmail(event.target.value)} required /></label>
        <label>Password<input type="password" autoComplete="current-password" value={password} onChange={event => setPassword(event.target.value)} required /></label>
      </>}
      {error && <p className="offer-error" role="alert">{error}</p>}
      <button className="offer-button" disabled={busy}>{busy ? "Signing in…" : challenge ? "Verify and sign in" : "Sign in"}</button>
      {challenge && <button type="button" className="offer-button secondary" onClick={() => { setChallenge(""); setCode(""); setError(""); }}>Use a different account</button>}
    </form>
    <InstallOfferApp />
  </main>;
}

createRoot(document.getElementById("root")!).render(<BrowserRouter><AdminAuthProvider><OfferApp /></AdminAuthProvider></BrowserRouter>);
