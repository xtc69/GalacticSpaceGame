import { createContext, useCallback, useContext, useEffect, useRef, type ReactNode } from "react";

type Entry = { priority: number; close: () => void };
type Register = (entry: Entry) => () => void;

const EscapeWindowsContext = createContext<Register | null>(null);

export function EscapeWindowsProvider({ children }: { children: ReactNode }) {
  const entries = useRef<Entry[]>([]);
  const register = useCallback((entry: Entry) => {
    entries.current.push(entry);
    return () => {
      entries.current = entries.current.filter((item) => item !== entry);
    };
  }, []);

  useEffect(() => {
    function handleEscape(event: KeyboardEvent) {
      if (event.key !== "Escape" || event.repeat) return;
      const top = entries.current.reduce<Entry | null>(
        (current, entry) => !current || entry.priority >= current.priority ? entry : current,
        null,
      );
      if (!top) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      top.close();
    }
    window.addEventListener("keydown", handleEscape, true);
    return () => window.removeEventListener("keydown", handleEscape, true);
  }, []);

  return <EscapeWindowsContext.Provider value={register}>{children}</EscapeWindowsContext.Provider>;
}

export function useEscapeWindow(enabled: boolean, priority: number, close: () => void) {
  const register = useContext(EscapeWindowsContext);
  const closeRef = useRef(close);
  closeRef.current = close;

  useEffect(() => {
    if (!enabled || !register) return;
    return register({ priority, close: () => closeRef.current() });
  }, [enabled, priority, register]);
}
