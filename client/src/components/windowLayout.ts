import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
} from "react";

export type WindowId = "planetOperations" | "console" | "stats" | "settings" | "command" | "fleetTools";

export interface WindowLayout {
  left: number;
  top: number;
  width: number;
  height: number;
  opacity: number;
}

export type WindowLayouts = Record<WindowId, WindowLayout>;

export const WINDOW_LABELS: Record<WindowId, string> = {
  planetOperations: "Planet operations",
  console: "Map console",
  stats: "Fleet and status",
  settings: "Settings",
  command: "Command System",
  fleetTools: "Fleet tools",
};

const COMPACT_DEFAULT: WindowLayout = { left: 2, top: 2, width: 60, height: 60, opacity: 100 };
export const DEFAULT_WINDOW_LAYOUTS: WindowLayouts = {
  planetOperations: { ...COMPACT_DEFAULT },
  console: { ...COMPACT_DEFAULT },
  stats: { ...COMPACT_DEFAULT },
  settings: { ...COMPACT_DEFAULT },
  command: { ...COMPACT_DEFAULT },
  fleetTools: { ...COMPACT_DEFAULT },
};

const WINDOW_LAYOUTS_STORAGE_KEY = "galactic-space-game-window-layouts-v2";

export function getDefaultWindowLayouts(): WindowLayouts {
  return DEFAULT_WINDOW_LAYOUTS;
}

export function normalizeWindowLayout(layout: WindowLayout): WindowLayout {
  const width = Math.min(100, Math.max(22, layout.width));
  const height = Math.min(100, Math.max(25, layout.height));
  return {
    left: Math.min(100 - width, Math.max(0, layout.left)),
    top: Math.min(100 - height, Math.max(0, layout.top)),
    width,
    height,
    opacity: Math.min(100, Math.max(30, layout.opacity)),
  };
}

export function loadWindowLayouts(): WindowLayouts {
  const saved = localStorage.getItem(WINDOW_LAYOUTS_STORAGE_KEY);
  const defaults = getDefaultWindowLayouts();
  if (!saved) return defaults;
  try {
    const parsed: unknown = JSON.parse(saved);
    if (!parsed || typeof parsed !== "object") return defaults;
    const result = { ...defaults };
    for (const id of Object.keys(defaults) as WindowId[]) {
      const value = (parsed as Record<string, unknown>)[id];
      if (!value || typeof value !== "object") continue;
      const candidate = value as Record<string, unknown>;
      const defaultLayout = defaults[id];
      const oldSettingsDefault = id === "settings"
        && (parsed as Record<string, unknown>).settingsDefaultAdjusted !== true
        && candidate.left === 0 && candidate.top === 0
        && candidate.width === 100 && candidate.height === 100;
      result[id] = normalizeWindowLayout({
        left: oldSettingsDefault ? defaultLayout.left : typeof candidate.left === "number" ? candidate.left : defaultLayout.left,
        top: oldSettingsDefault ? defaultLayout.top : typeof candidate.top === "number" ? candidate.top : defaultLayout.top,
        width: oldSettingsDefault ? defaultLayout.width : typeof candidate.width === "number" ? candidate.width : defaultLayout.width,
        height: oldSettingsDefault ? defaultLayout.height : typeof candidate.height === "number" ? candidate.height : defaultLayout.height,
        opacity: typeof candidate.opacity === "number" ? candidate.opacity : defaultLayout.opacity,
      });
    }
    return result;
  } catch {
    return defaults;
  }
}

export function saveWindowLayouts(layouts: WindowLayouts) {
  localStorage.setItem(WINDOW_LAYOUTS_STORAGE_KEY, JSON.stringify({
    ...layouts,
    settingsDefaultAdjusted: true,
  }));
}

const PINNED_WINDOWS_STORAGE_KEY = "galactic-space-game-pinned-windows-v1";

function readPinnedWindows(): Record<string, boolean> {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(PINNED_WINDOWS_STORAGE_KEY) ?? "{}");
    return parsed && typeof parsed === "object" ? parsed as Record<string, boolean> : {};
  } catch {
    return {};
  }
}

// A pinned window stays on screen until its own close button is used.
export function usePinnedWindow(id: string): [boolean, () => void] {
  const [pinned, setPinned] = useState(() => readPinnedWindows()[id] === true);
  useEffect(() => {
    localStorage.setItem(PINNED_WINDOWS_STORAGE_KEY, JSON.stringify({ ...readPinnedWindows(), [id]: pinned }));
  }, [id, pinned]);
  return [pinned, () => setPinned((current) => !current)];
}

function fitWindowLayout(
  layout: WindowLayout,
  bounds: { width: number; height: number },
): WindowLayout {
  const width = Math.max(layout.width, Math.min(100, 320 / Math.max(1, bounds.width) * 100));
  const height = Math.max(layout.height, Math.min(100, 240 / Math.max(1, bounds.height) * 100));
  return normalizeWindowLayout({
    ...layout,
    left: Math.min(layout.left, 100 - width),
    top: Math.min(layout.top, 100 - height),
    width,
    height,
  });
}

interface WindowFrame {
  ref: RefObject<HTMLElement | null>;
  style: CSSProperties;
  onMoveStart: (event: ReactPointerEvent<HTMLElement>) => void;
  onResizeStart: (event: ReactPointerEvent<HTMLElement>) => void;
  opacity: number;
  scaleBy: (factor: number) => void;
  setOpacity: (opacity: number) => void;
}

export function useWindowFrame(
  initialLayout: WindowLayout,
  onCommit: (layout: WindowLayout) => void,
  compactSize: { width: number; height: number } = { width: 680, height: 480 },
): WindowFrame {
  const ref = useRef<HTMLElement | null>(null);
  const layoutRef = useRef(initialLayout);
  const cleanupRef = useRef<(() => void) | null>(null);
  const [layout, setLayout] = useState(initialLayout);

  useEffect(() => {
    layoutRef.current = initialLayout;
    setLayout(initialLayout);
  }, [initialLayout]);

  useEffect(() => () => cleanupRef.current?.(), []);

  function startPointerInteraction(event: ReactPointerEvent<HTMLElement>, resize: boolean) {
    if (event.button !== 0 || !ref.current) return;
    if (
      !resize &&
      event.target instanceof Element &&
      event.target.closest("button, input, select, textarea, a") &&
      !event.target.closest("[data-window-drag-handle]")
    ) return;

    event.preventDefault();
    event.stopPropagation();
    cleanupRef.current?.();

    const frame = ref.current;
    const bounds = frame.offsetParent instanceof HTMLElement
      ? frame.offsetParent.getBoundingClientRect()
      : { left: 0, top: 0, width: window.innerWidth, height: window.innerHeight };
    const rect = frame.getBoundingClientRect();
    const start = {
      x: event.clientX,
      y: event.clientY,
      layout: fitWindowLayout({
        ...layoutRef.current,
        left: (rect.left - bounds.left) / Math.max(1, bounds.width) * 100,
        top: (rect.top - bounds.top) / Math.max(1, bounds.height) * 100,
        width: rect.width / Math.max(1, bounds.width) * 100,
        height: rect.height / Math.max(1, bounds.height) * 100,
      }, bounds),
      pointerId: event.pointerId,
    };

    const update = (pointerEvent: PointerEvent) => {
      if (pointerEvent.pointerId !== start.pointerId) return;
      const horizontalDelta = (pointerEvent.clientX - start.x) / Math.max(1, bounds.width) * 100;
      const verticalDelta = (pointerEvent.clientY - start.y) / Math.max(1, bounds.height) * 100;
      const candidate = normalizeWindowLayout(resize
        ? {
          ...start.layout,
          width: start.layout.width + horizontalDelta,
          height: start.layout.height + verticalDelta,
        }
        : {
          ...start.layout,
          left: start.layout.left + horizontalDelta,
          top: start.layout.top + verticalDelta,
        });
      layoutRef.current = candidate;
      setLayout(candidate);
    };

    const cleanup = () => {
      window.removeEventListener("pointermove", update);
      window.removeEventListener("pointerup", finish);
      window.removeEventListener("pointercancel", finish);
      cleanupRef.current = null;
    };
    const finish = (pointerEvent: PointerEvent) => {
      if (pointerEvent.pointerId !== start.pointerId) return;
      cleanup();
      onCommit(layoutRef.current);
    };

    cleanupRef.current = cleanup;
    window.addEventListener("pointermove", update);
    window.addEventListener("pointerup", finish);
    window.addEventListener("pointercancel", finish);
  }

  const parentBounds = ref.current?.offsetParent instanceof HTMLElement
    ? ref.current.offsetParent.getBoundingClientRect()
    : { width: window.innerWidth, height: window.innerHeight };
  const normalizedLayout = fitWindowLayout(normalizeWindowLayout(layout), parentBounds);
  const compact = layout.left === COMPACT_DEFAULT.left && layout.top === COMPACT_DEFAULT.top
    && layout.width === COMPACT_DEFAULT.width && layout.height === COMPACT_DEFAULT.height;
  return {
    ref,
    style: {
      position: "absolute",
      left: compact ? "12px" : `${normalizedLayout.left}%`,
      top: compact ? "12px" : `${normalizedLayout.top}%`,
      right: "auto",
      bottom: "auto",
      width: compact ? `min(${compactSize.width}px, calc(100% - 24px), calc(100vw - 92px))` : `min(${normalizedLayout.width}%, ${100 - normalizedLayout.left}%)`,
      height: compact ? `min(${compactSize.height}px, calc(100% - 24px), calc(100dvh - 80px))` : `min(${normalizedLayout.height}%, ${100 - normalizedLayout.top}%)`,
      maxWidth: "none",
      maxHeight: "none",
      opacity: normalizedLayout.opacity / 100,
    },
    onMoveStart: (event) => startPointerInteraction(event, false),
    onResizeStart: (event) => startPointerInteraction(event, true),
    opacity: normalizedLayout.opacity,
    scaleBy: (factor) => {
      const frame = ref.current;
      const bounds = frame?.offsetParent instanceof HTMLElement
        ? frame.offsetParent.getBoundingClientRect()
        : { left: 0, top: 0, width: window.innerWidth, height: window.innerHeight };
      const rect = frame?.getBoundingClientRect();
      const base = rect ? {
        ...layoutRef.current,
        left: (rect.left - bounds.left) / Math.max(1, bounds.width) * 100,
        top: (rect.top - bounds.top) / Math.max(1, bounds.height) * 100,
        width: rect.width / Math.max(1, bounds.width) * 100,
        height: rect.height / Math.max(1, bounds.height) * 100,
      } : layoutRef.current;
      const next = normalizeWindowLayout({ ...base, width: base.width * factor, height: base.height * factor });
      layoutRef.current = next;
      setLayout(next);
      onCommit(next);
    },
    setOpacity: (opacity) => {
      const next = normalizeWindowLayout({ ...layoutRef.current, opacity });
      layoutRef.current = next;
      setLayout(next);
      onCommit(next);
    },
  };
}
