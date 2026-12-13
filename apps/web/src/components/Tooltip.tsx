import { useEffect, useRef } from "react";

// One overlay for the entire app, including controls inside clipped panels.
export function Tooltip() {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const tip = ref.current!;
    let anchor: HTMLElement | undefined;
    function hide() {
      anchor = undefined;
      tip.hidePopover();
    }
    function show(event: Event) {
      const target = event.target;
      const next =
        target instanceof Element
          ? (target.closest<HTMLElement>("button[data-tip],a[data-tip]") ??
            target.closest<HTMLElement>("[data-tip]"))
          : null;
      if (
        !next ||
        next.matches(':disabled,[aria-expanded="true"]') ||
        next.closest(".tool-slot:has(.tool-palette)") ||
        (event.type === "focusin" && !next.matches(":focus-visible"))
      )
        return hide();
      if (anchor === next) return;
      hide();
      anchor = next;
      tip.textContent = next.dataset.tip ?? "";
      tip.showPopover();
      const rect = next.getBoundingClientRect();
      const { offsetWidth: w, offsetHeight: h } = tip;
      const x = rect.left + (rect.width - w) / 2;
      const y =
        rect.bottom + h + 18 <= window.innerHeight
          ? rect.bottom + 10
          : rect.top - h - 10;
      tip.style.left =
        Math.max(8, Math.min(window.innerWidth - w - 8, x)) + "px";
      tip.style.top = Math.max(8, y) + "px";
    }
    function leave(e: MouseEvent) {
      if (!(
        e.relatedTarget instanceof Node && anchor?.contains(e.relatedTarget)
      ))
        hide();
    }
    const events = new AbortController();
    const options = { signal: events.signal, capture: true };
    document.addEventListener("pointerover", show, options);
    document.addEventListener("pointerout", leave, options);
    document.addEventListener("focusin", show, options);
    for (const event of ["focusout", "pointerdown", "keydown", "scroll"])
      document.addEventListener(event, hide, options);
    window.addEventListener("resize", hide, options);
    window.addEventListener("blur", hide, options);
    return () => events.abort();
  }, []);
  return (
    <div ref={ref} className="app-tooltip" role="tooltip" popover="manual" />
  );
}
