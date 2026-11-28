import { useState, type FormEvent } from "react";
import { useAuth } from "../context/AuthContext";
import "./Login.css";

const SAVED_USERNAME_KEY = "space.auth.username";

export function Login() {
  const { login, register, loading, error } = useAuth();
  const [mode, setMode] = useState<"login" | "register">("login");
  const [username, setUsername] = useState(() => localStorage.getItem(SAVED_USERNAME_KEY) ?? "");
  const [password, setPassword] = useState("");
  const [saveUsername, setSaveUsername] = useState(() => localStorage.getItem(SAVED_USERNAME_KEY) !== null);
  const [rememberMe, setRememberMe] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (mode === "login") {
      await login(username, password, rememberMe).then(() => {
        if (saveUsername) localStorage.setItem(SAVED_USERNAME_KEY, username);
        else localStorage.removeItem(SAVED_USERNAME_KEY);
      }).catch(() => {});
    } else {
      await register(username, password).then(() => {
        if (saveUsername) localStorage.setItem(SAVED_USERNAME_KEY, username);
        else localStorage.removeItem(SAVED_USERNAME_KEY);
      }).catch(() => {});
    }
  }

  return (
    <div className="login">
      <form className="login__card" onSubmit={handleSubmit}>
        <div className="login__logo">A</div>
        <h1>Void Fleet Command</h1>
        <p className="login__subtitle">PvP dashboard sign-in</p>

        <label>
          Username
          <input
            autoComplete="username"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            required
          />
        </label>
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

        <button type="submit" disabled={loading}>
          {loading ? "Please wait…" : mode === "login" ? "Log In" : "Create Account"}
        </button>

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
