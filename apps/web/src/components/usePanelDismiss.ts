import { useEffectEvent, useLayoutEffect, useRef } from "react";

export function usePanelDismiss(
  open: boolean,
  dismiss: (escape?: KeyboardEvent) => void,
) {
  const root = useRef<HTMLDivElement>(null);
  const close = useEffectEvent(dismiss);
  useLayoutEffect(() => {
    if (!open) return;
    function outside(event: Event) {
      if (event.target instanceof Node && !root.current?.contains(event.target))
        close();
    }
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") close(event);
    }
    const events = new AbortController();
    const options = { capture: true, signal: events.signal };
    document.addEventListener("pointerdown", outside, options);
    document.addEventListener("focusin", outside, options);
    document.addEventListener("keydown", onKey, options);
    return () => events.abort();
  }, [open]);
  return root;
}
