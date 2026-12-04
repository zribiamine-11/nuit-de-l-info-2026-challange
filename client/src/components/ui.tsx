import { useState, type ReactNode } from "react";

/** Small shared UI pieces: icons, cards, meters, async buttons. */

const ICONS: Record<string, ReactNode> = {
  cockpit: (
    <>
      <path d="M4 15a8 8 0 0 1 16 0" />
      <path d="M12 15l4-5" />
      <circle cx="12" cy="15" r="1.4" />
      <path d="M3 19h18" />
    </>
  ),
  carte: (
    <>
      <path d="M12 21s-6-5.5-6-11a6 6 0 0 1 12 0c0 5.5-6 11-6 11z" />
      <circle cx="12" cy="10" r="2.2" />
    </>
  ),
  missions: (
    <>
      <path d="M9 6h11M9 12h11M9 18h11" />
      <path d="M3.5 6l1.2 1.2L7 5M3.5 12l1.2 1.2L7 11M3.5 18l1.2 1.2L7 17" />
    </>
  ),
  sortie: (
    <>
      <path d="M7 8V6a5 5 0 0 1 10 0v2" />
      <rect x="5" y="8" width="14" height="13" rx="3" />
      <path d="M9 14h6" />
    </>
  ),
  vigilance: (
    <>
      <path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6S2 12 2 12z" />
      <circle cx="12" cy="12" r="2.8" />
    </>
  ),
  qg: (
    <>
      <path d="M5 19a10 10 0 0 1 0-14M19 5a10 10 0 0 1 0 14" />
      <path d="M8.5 15.5a5 5 0 0 1 0-7M15.5 8.5a5 5 0 0 1 0 7" />
      <circle cx="12" cy="12" r="1.5" />
    </>
  ),
  water: <path d="M12 3s6 6.5 6 11a6 6 0 0 1-12 0c0-4.5 6-11 6-11z" />,
  heart: <path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z" />,
  check: <path d="M5 12.5l4.5 4.5L19 7.5" />,
  home: (
    <>
      <path d="M4 11l8-7 8 7" />
      <path d="M6 10v10h12V10" />
    </>
  ),
  robot: (
    <>
      <rect x="4" y="9" width="16" height="8" rx="2" />
      <circle cx="8" cy="19" r="1.6" />
      <circle cx="16" cy="19" r="1.6" />
      <path d="M8 9V6h8v3" />
    </>
  ),
  moon: <path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z" />,
  auto: (
    <>
      <circle cx="12" cy="12" r="8" />
      <path d="M12 4v16" />
      <path d="M12 4a8 8 0 0 1 0 16z" fill="currentColor" stroke="none" />
    </>
  ),
  alert: (
    <>
      <path d="M12 3.5 2.8 19.5h18.4z" />
      <path d="M12 10v4.5M12 17.2v.3" />
    </>
  ),
  ok: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M7.5 12.5l3 3 6-6.5" />
    </>
  ),
  heli: (
    <>
      <path d="M3 4.5h16M11 4.5v3" />
      <path d="M5 11.5a4 4 0 0 1 4-4h4.5a4.5 4.5 0 0 1 4.5 4.5v.5a2.5 2.5 0 0 1-2.5 2.5H9a4 4 0 0 1-4-3.5z" />
      <path d="M18 11h3.5M21.5 9v4" />
      <path d="M7 19h10M9.5 15v4M14.5 15v4" />
    </>
  ),
  play: <path d="M8 5.5v13l10.5-6.5z" />,
  bolt: <path d="M13 2.5 4.5 13.5H11l-1 8 8.5-11H12z" />,
  sun: (
    <>
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2v2M12 20v2M2 12h2M20 12h2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
    </>
  ),
};

export function Icon({ name, size = 24 }: { name: keyof typeof ICONS | string; size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {ICONS[name]}
    </svg>
  );
}

export function Card({
  title,
  icon,
  extra,
  children,
  className = "",
}: {
  title: string;
  icon?: string;
  extra?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={`card ${className}`}>
      <header className="card-head">
        <h2>
          {icon && <Icon name={icon} size={18} />} {title}
        </h2>
        {extra}
      </header>
      {children}
    </section>
  );
}

/** A big reading: label, value, unit, optional tone. */
export function Reading({
  label,
  value,
  unit,
  tone,
  sub,
}: {
  label: string;
  value: ReactNode;
  unit?: string;
  tone?: "ok" | "info" | "attention" | "danger";
  sub?: ReactNode;
}) {
  return (
    <div className={`reading ${tone ? `tone-${tone}` : ""}`}>
      <span className="reading-label">{label}</span>
      <span className="reading-value">
        {value}
        {unit && <small>{unit}</small>}
      </span>
      {sub && <span className="reading-sub">{sub}</span>}
    </div>
  );
}

/** Horizontal bar with threshold ticks. */
export function Meter({
  value,
  max,
  tone,
  ticks = [],
  label,
}: {
  value: number;
  max: number;
  tone: "ok" | "attention" | "danger";
  ticks?: number[];
  label: string;
}) {
  const pct = Math.max(0, Math.min(100, (value / max) * 100));
  return (
    <div className="meter" role="meter" aria-valuemin={0} aria-valuemax={max} aria-valuenow={value} aria-label={label}>
      <div className={`meter-fill tone-bg-${tone}`} style={{ width: `${pct}%` }} />
      {ticks.map((t) => (
        <span key={t} className="meter-tick" style={{ left: `${(t / max) * 100}%` }} />
      ))}
    </div>
  );
}

export function Battery({ value }: { value: number }) {
  const tone = value < 20 ? "danger" : value < 40 ? "attention" : "ok";
  return (
    <span className={`battery tone-${tone}`} aria-label={`Batterie ${value} %`}>
      <span className="battery-body">
        <span className={`battery-fill tone-bg-${tone}`} style={{ width: `${value}%` }} />
      </span>
      <span className="battery-num">{value} %</span>
    </span>
  );
}

/** Button running an async action: disabled while busy, shows the server's error. */
export function ActionButton({
  onClick,
  children,
  variant = "default",
  className = "",
  disabled,
  title,
}: {
  onClick: () => Promise<unknown>;
  children: ReactNode;
  variant?: "default" | "primary" | "danger" | "ok" | "ghost";
  className?: string;
  disabled?: boolean;
  title?: string;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async () => {
    setBusy(true);
    setError(null);
    try {
      await onClick();
    } catch (err) {
      setError((err as Error).message);
      window.setTimeout(() => setError(null), 5000);
    } finally {
      setBusy(false);
    }
  };
  return (
    <span className={`action ${className}`}>
      <button type="button" className={`btn btn-${variant}`} onClick={run} disabled={busy || disabled} title={title}>
        {children}
      </button>
      {error && (
        <span className="action-error" role="alert">
          {error}
        </span>
      )}
    </span>
  );
}
