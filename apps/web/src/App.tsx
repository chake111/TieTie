import { useCallback, useLayoutEffect, useState, type MouseEvent } from "react";
import { Tooltip } from "./components/Tooltip";
import { HomePage } from "./pages/HomePage";
import { NotFoundPage } from "./pages/NotFoundPage";
import { RoomPage } from "./pages/RoomPage";
import { roomIdFromPath } from "./pages/room-links";

function canLeaveBoard(): boolean {
  return (
    window.dispatchEvent(new Event("beforeunload", { cancelable: true })) ||
    window.confirm("当前页面有未同步的改动。要离开白板吗？")
  );
}

export function App() {
  const [path, setPath] = useState(() => window.location.pathname);
  const navigate = useCallback(
    (next: string) => {
      if (next === path || !canLeaveBoard()) return;
      window.history.pushState(null, "", next);
      setPath(next);
    },
    [path],
  );
  useLayoutEffect(() => {
    function onPopState(): void {
      const next = window.location.pathname;
      if (next === path) return;
      if (canLeaveBoard()) setPath(next);
      else window.history.pushState(null, "", path);
    }
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, [path]);

  function onLinkClick(event: MouseEvent<HTMLDivElement>): void {
    if (
      event.defaultPrevented ||
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.altKey ||
      event.shiftKey ||
      !(event.target instanceof Element)
    )
      return;
    const link = event.target.closest("a");
    if (
      !link ||
      (link.target && link.target !== "_self") ||
      link.hasAttribute("download") ||
      link.origin !== window.location.origin ||
      link.search ||
      link.hash ||
      !link.hasAttribute("href")
    )
      return;
    if (link.pathname !== "/" && !roomIdFromPath(link.pathname)) return;
    event.preventDefault();
    navigate(link.pathname);
  }

  const roomId = roomIdFromPath(path);
  return (
    <div onClick={onLinkClick}>
      <Tooltip key={path} />
      {path === "/" ? (
        <HomePage navigate={navigate} />
      ) : roomId ? (
        <RoomPage key={roomId} roomId={roomId} navigate={navigate} />
      ) : (
        <NotFoundPage navigate={navigate} />
      )}
    </div>
  );
}
