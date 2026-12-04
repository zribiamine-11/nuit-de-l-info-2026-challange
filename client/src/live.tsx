import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { useAlarm } from "./alarm.ts";
import { UNAUTHORIZED_EVENT } from "./auth.tsx";
import type { Snapshot } from "./types.ts";

/**
 * One shared EventSource on /api/stream for the whole app.
 * The browser reconnects by itself; if the stream is closed for good we
 * recreate it after a few seconds. "connected" drives the top-bar indicator.
 */

interface Live {
  snapshot: Snapshot | null;
  connected: boolean;
  /** Time of the last snapshot received (ms), to show staleness. */
  lastUpdate: number;
}

const LiveContext = createContext<Live>({ snapshot: null, connected: false, lastUpdate: 0 });

export function LiveProvider({ children }: { children: ReactNode }) {
  const [live, setLive] = useState<Live>({ snapshot: null, connected: false, lastUpdate: 0 });
  const retry = useRef<number | undefined>(undefined);

  useEffect(() => {
    let es: EventSource | null = null;
    let disposed = false;

    const open = () => {
      es = new EventSource("/api/stream");
      es.onopen = () => setLive((l) => ({ ...l, connected: true }));
      es.onmessage = (e) => {
        try {
          const snapshot = JSON.parse(e.data as string) as Snapshot;
          setLive({ snapshot, connected: true, lastUpdate: Date.now() });
        } catch {
          /* ignore a malformed frame */
        }
      };
      es.onerror = () => {
        setLive((l) => ({ ...l, connected: false }));
        if (es?.readyState === EventSource.CLOSED && !disposed) {
          es.close();
          // Refused stream: maybe the session expired. The auth layer checks.
          window.dispatchEvent(new Event(UNAUTHORIZED_EVENT));
          retry.current = window.setTimeout(open, 3000);
        }
      };
    };
    open();
    return () => {
      disposed = true;
      window.clearTimeout(retry.current);
      es?.close();
    };
  }, []);

  useAlarm(live.snapshot?.alerts);

  return <LiveContext.Provider value={live}>{children}</LiveContext.Provider>;
}

export const useLive = () => useContext(LiveContext);
