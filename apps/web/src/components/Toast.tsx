import { useEffect } from "react";

export function Toast({ message, clear }: { message?: string; clear(): void }) {
  useEffect(() => {
    if (!message) return;
    const timer = window.setTimeout(clear, 3200);
    return () => window.clearTimeout(timer);
  }, [clear, message]);
  return message ? (
    <div className="toast" role="status">
      {message}
    </div>
  ) : null;
}
