import { useEffect, useState } from "react";
import { AuthProvider, useAuth } from "./context/AuthContext";
import { Login } from "./pages/Login";
import { Dashboard } from "./pages/Dashboard";

function takeVerificationToken() {
  if (typeof window === "undefined" || !window.location.hash.startsWith("#verify-email=")) return null;
  const token = window.location.hash.slice("#verify-email=".length);
  window.history.replaceState(window.history.state, "", window.location.pathname + window.location.search);
  return token;
}
const initialVerificationToken = takeVerificationToken();

function AppShell() {
  const { token, player, initializing } = useAuth();
  const [verificationToken, setVerificationToken] = useState(initialVerificationToken);
  const [showVerificationLogin, setShowVerificationLogin] = useState(initialVerificationToken !== null);
  useEffect(() => {
    function onHashChange() {
      const newToken = takeVerificationToken();
      if (newToken !== null) {
        setVerificationToken(newToken);
        setShowVerificationLogin(true);
      }
    }
    window.addEventListener("hashchange", onHashChange);
    onHashChange();
    return () => window.removeEventListener("hashchange", onHashChange);
  }, []);
  if (initializing) return null;
  if (showVerificationLogin || !token || !player) {
    return <Login verificationToken={showVerificationLogin ? verificationToken : null} onLogin={() => setShowVerificationLogin(false)}
      existingSession={showVerificationLogin && !!token && !!player}
      onContinueSession={() => setShowVerificationLogin(false)} />;
  }
  return <Dashboard />;
}

function App() {
  return (
    <AuthProvider>
      <AppShell />
    </AuthProvider>
  );
}

export default App;
