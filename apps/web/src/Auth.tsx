import { useState } from "react";
import type { FormEvent } from "react";
import { Command } from "lucide-react";
import { login, register } from "./auth";
import type { AuthUser } from "./auth";

type Mode = "login" | "register";

export default function Auth({ onAuthenticated }: { onAuthenticated: (user: AuthUser) => void }) {
  const [mode, setMode] = useState<Mode>("login");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  function switchMode(next: Mode) {
    if (next === mode) return;
    setMode(next);
    setError("");
    setPassword("");
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const result = mode === "login" ? await login(email, password) : await register(name, email, password);
      onAuthenticated(result.user);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="auth-shell">
      <form className="auth-card" onSubmit={submit}>
        <div className="auth-brand">
          <div className="brand-mark"><Command size={18}/></div>
          <span className="brand-name">stuzha</span>
          <span className="brand-label">IDE</span>
        </div>

        <p className="auth-lead">
          {mode === "login"
            ? "Sign in to reach your workspace, terminal and execution."
            : "Create an account for this workspace."}
        </p>

        <div className="auth-tabs">
          <button type="button" className={mode === "login" ? "active" : ""} onClick={() => switchMode("login")}>Sign in</button>
          <button type="button" className={mode === "register" ? "active" : ""} onClick={() => switchMode("register")}>Create account</button>
        </div>

        {mode === "register" && (
          <label className="auth-field">
            <span>Name</span>
            <input value={name} onChange={e => setName(e.target.value)} autoComplete="name" maxLength={80} required />
          </label>
        )}

        <label className="auth-field">
          <span>Email</span>
          <input type="email" value={email} onChange={e => setEmail(e.target.value)} autoComplete="email" autoFocus required />
        </label>

        <label className="auth-field">
          <span>Password</span>
          <input
            type="password"
            value={password}
            onChange={e => setPassword(e.target.value)}
            autoComplete={mode === "login" ? "current-password" : "new-password"}
            minLength={mode === "register" ? 8 : undefined}
            maxLength={72}
            required
          />
        </label>

        {error && <p className="auth-error">{error}</p>}

        <button className="auth-submit" type="submit" disabled={busy}>
          {busy ? "Working…" : mode === "login" ? "Sign in" : "Create account"}
        </button>

        <p className="auth-foot">
          {mode === "register"
            ? "Passwords are hashed with bcrypt. You stay signed in for 7 days."
            : "Sessions are stored in PostgreSQL as hashed tokens."}
        </p>
      </form>
    </div>
  );
}
