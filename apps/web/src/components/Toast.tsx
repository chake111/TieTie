import { useCallback } from "react";

export function Toast({ message, clear }: { message?: string; clear(): void }) {
  const scheduleDismiss = useCallback(() => {
    const timer = window.setTimeout(clear, 3200);
    return () => window.clearTimeout(timer);
  }, [clear]);
  return message ? (
    <div key={message} ref={scheduleDismiss} className="toast" role="status">
      {message}
    </div>
  ) : null;
}
