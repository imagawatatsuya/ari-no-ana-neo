import { useEffect, useState, type ReactNode } from 'react';

// Only informational text belongs here. Never delay a mask, error or form guard.
export function DelayedNotice({children, pending = true, fallback = null}: {
  children: ReactNode;
  pending?: boolean;
  fallback?: ReactNode;
}) {
  // Once shown, keep the same DOM (including a focused retry button) across
  // tab switches until the operation ends and its notice unmounts.
  const [ready,setReady] = useState(!pending);
  useEffect(() => {
    if (ready || !pending) return;
    let timer: number;
    const restart = () => {
      clearTimeout(timer);
      if (!document.hidden) timer = window.setTimeout(() => setReady(true), 300);
    };
    restart();
    document.addEventListener('visibilitychange', restart);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', restart);
    };
  }, [pending, ready]);
  return <>{!pending || ready ? children : fallback}</>;
}
