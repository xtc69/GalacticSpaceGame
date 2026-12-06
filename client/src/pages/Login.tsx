import { useState, type FormEvent } from "react";
import { useAuth } from "../context/AuthContext";
import "./Login.css";

const SAVED_USERNAME_KEY = "space.auth.username";

export function Login({ verificationToken = null, onLogin, existingSession = false, onContinueSession }: {
  verificationToken?: string | null;
  onLogin?: () => void;
  existingSession?: boolean;
  onContinueSession?: () => void;
}) {
  const { login, register, loading, error } = useAuth();
  const [mode, setMode] = useState<"login" | "register">("login");
  const [username, setUsername] = useState(() => localStorage.getItem(SAVED_USERNAME_KEY) ?? "");
  const [password, setPassword] = useState("");
  const [email, setEmail] = useState("");
  const [saveUsername, setSaveUsername] = useState(() => localStorage.getItem(SAVED_USERNAME_KEY) !== null);
  const [rememberMe, setRememberMe] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (mode === "login") {
      await login(username, password, rememberMe).then(() => {
        if (saveUsername) localStorage.setItem(SAVED_USERNAME_KEY, username);
        else localStorage.removeItem(SAVED_USERNAME_KEY);
        onLogin?.();
      }).catch(() => {});
    } else {
      await register(username, password, email).then(() => {
        if (saveUsername) localStorage.setItem(SAVED_USERNAME_KEY, username);
        else localStorage.removeItem(SAVED_USERNAME_KEY);
        onLogin?.();
      }).catch(() => {});
    }
  }

  return (
    <div className="login">
      <form className="login__card" onSubmit={handleSubmit}>
        <div className="app-logo login__logo" aria-hidden="true">⚔</div>
        <h1>Galactic Frontier</h1>

        <label>
          Username
          <input
            autoComplete="username"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            required
          />
        </label>
        {mode === "register" && (
          <label>
            Email
            <input type="email" autoComplete="email" value={email} maxLength={254}
              onChange={(e) => setEmail(e.target.value)} required />
          </label>
        )}
        <label>
          Password
          <input
            autoComplete={mode === "login" ? "current-password" : "new-password"}
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
            minLength={8}
            maxLength={72}
          />
        </label>

        <label className="login__option">
          <input
            type="checkbox"
            checked={saveUsername}
            onChange={(event) => setSaveUsername(event.target.checked)}
          />
          Save username on this browser
        </label>
        {mode === "login" && (
          <label className="login__option">
            <input
              type="checkbox"
              checked={rememberMe}
              onChange={(event) => setRememberMe(event.target.checked)}
            />
            Remember me for 30 days on this browser
          </label>
        )}

        {error && <div className="login__error">{error}</div>}
        {verificationToken !== null && <div className="login__message" role="status">Email verification is no longer required. You can log in.</div>}

        <button type="submit" disabled={loading}>
          {loading ? "Please wait…" : mode === "login" ? "Log In" : "Create Account"}
        </button>

        <a className="login__discord" href="https://discord.gg/cPr7bAXds" target="_blank" rel="noopener noreferrer">
          {/* Discord icon from Simple Icons (CC0 1.0); Discord is a trademark of Discord Inc. */}
          <svg aria-hidden="true" viewBox="0 0 24 24">
            <path fill="currentColor" d="M20.317 4.3698a19.7913 19.7913 0 00-4.8851-1.5152.0741.0741 0 00-.0785.0371c-.211.3753-.4447.8648-.6083 1.2495-1.8447-.2762-3.68-.2762-5.4868 0-.1636-.3933-.4058-.8742-.6177-1.2495a.077.077 0 00-.0785-.037 19.7363 19.7363 0 00-4.8852 1.515.0699.0699 0 00-.0321.0277C.5334 9.0458-.319 13.5799.0992 18.0578a.0824.0824 0 00.0312.0561c2.0528 1.5076 4.0413 2.4228 5.9929 3.0294a.0777.0777 0 00.0842-.0276c.4616-.6304.8731-1.2952 1.226-1.9942a.076.076 0 00-.0416-.1057c-.6528-.2476-1.2743-.5495-1.8722-.8923a.077.077 0 01-.0076-.1277c.1258-.0943.2517-.1923.3718-.2914a.0743.0743 0 01.0776-.0105c3.9278 1.7933 8.18 1.7933 12.0614 0a.0739.0739 0 01.0785.0095c.1202.099.246.1981.3728.2924a.077.077 0 01-.0066.1276 12.2986 12.2986 0 01-1.873.8914.0766.0766 0 00-.0407.1067c.3604.698.7719 1.3628 1.225 1.9932a.076.076 0 00.0842.0286c1.961-.6067 3.9495-1.5219 6.0023-3.0294a.077.077 0 00.0313-.0552c.5004-5.177-.8382-9.6739-3.5485-13.6604a.061.061 0 00-.0312-.0286zM8.02 15.3312c-1.1825 0-2.1569-1.0857-2.1569-2.419 0-1.3332.9555-2.4189 2.157-2.4189 1.2108 0 2.1757 1.0952 2.1568 2.419 0 1.3332-.9555 2.4189-2.1569 2.4189zm7.9748 0c-1.1825 0-2.1569-1.0857-2.1569-2.419 0-1.3332.9554-2.4189 2.1569-2.4189 1.2108 0 2.1757 1.0952 2.1568 2.419 0 1.3332-.946 2.4189-2.1568 2.4189Z" />
          </svg>
          Join our Discord
        </a>

        {existingSession && (
          <button type="button" className="login__toggle" onClick={onContinueSession}>
            Continue current session
          </button>
        )}
        <button
          type="button"
          className="login__toggle"
          onClick={() => setMode(mode === "login" ? "register" : "login")}
        >
          {mode === "login" ? "Need an account? Register" : "Have an account? Log in"}
        </button>
      </form>
    </div>
  );
}
