import { useEffect, type RefObject } from "react";

export function useOutsidePointerDown(
  ref: RefObject<HTMLElement | null>,
  enabled: boolean,
  onOutside: () => void,
  ignoreSelector?: string,
) {
  useEffect(() => {
    if (!enabled) return;

    function handlePointerDown(event: PointerEvent) {
      const panel = ref.current;
      const target = event.target;
      if (event.button !== 0 || !panel || !(target instanceof Node) || panel.contains(target)) return;
      if (ignoreSelector && target instanceof Element && target.closest(ignoreSelector)) return;
      onOutside();
    }

    document.addEventListener("pointerdown", handlePointerDown, true);
    return () => document.removeEventListener("pointerdown", handlePointerDown, true);
  }, [ref, enabled, onOutside, ignoreSelector]);
}
