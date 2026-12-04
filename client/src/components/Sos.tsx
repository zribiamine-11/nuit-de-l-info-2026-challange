import { type CSSProperties, type ReactNode, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../api.ts";
import { useLive } from "../live.tsx";
import { evacActive, OPEN_SOS_EVENT, PHASE_LABEL } from "../evac.ts";
import type { EvacReason } from "../types.ts";
import { ActionButton, Icon } from "./ui.tsx";

/**
 * Emergency helicopter: SOS button (hold 3 s), 60 s false-alarm countdown,
 * and the banner that follows the helicopter on every page.
 */

const HOLD_MS = 3000;

/** Re-render every `ms` (countdowns). */
function useNow(ms: number) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), ms);
    return () => window.clearInterval(t);
  }, [ms]);
  return now;
}

/** Press and hold for HOLD_MS to confirm: no SOS from a phone bumping in a bag. */
function HoldButton({ onDone, children, className = "" }: { onDone: () => Promise<unknown>; children: ReactNode; className?: string }) {
  const [progress, setProgress] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const start = useRef<number | null>(null);
  const raf = useRef(0);

  const stop = () => {
    cancelAnimationFrame(raf.current);
    start.current = null;
    setProgress(0);
  };
  const tick = () => {
    if (start.current === null) return;
    const p = (performance.now() - start.current) / HOLD_MS;
    if (p < 1) {
      setProgress(p);
      raf.current = requestAnimationFrame(tick);
      return;
    }
    stop();
    setBusy(true);
    onDone()
      .catch((err: Error) => setError(err.message))
      .finally(() => setBusy(false));
  };
  const begin = () => {
    if (start.current !== null || busy) return;
    setError(null);
    start.current = performance.now();
    if ("vibrate" in navigator) navigator.vibrate(40);
    raf.current = requestAnimationFrame(tick);
  };
  useEffect(() => () => cancelAnimationFrame(raf.current), []);

  return (
    <span className="action">
      <button
        type="button"
        className={`hold ${className}`}
        style={{ "--p": progress } as CSSProperties}
        disabled={busy}
        onPointerDown={begin}
        onPointerUp={stop}
        onPointerLeave={stop}
        onPointerCancel={stop}
        onContextMenu={(e) => e.preventDefault()}
        onKeyDown={(e) => {
          if ((e.key === " " || e.key === "Enter") && !e.repeat) {
            e.preventDefault();
            begin();
          }
        }}
        onKeyUp={stop}
      >
        <span className="hold-fill" aria-hidden="true" />
        <span className="hold-text">{children}</span>
      </button>
      {error && (
        <span className="action-error" role="alert">
          {error}
        </span>
      )}
    </span>
  );
}

function SosSheet({ onClose }: { onClose: () => void }) {
  const call = (reason: EvacReason) => async () => {
    await api.sos(reason);
    onClose();
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <section className="sheet sos-sheet" role="dialog" aria-modal="true" aria-label="Appel d'urgence" onClick={(e) => e.stopPropagation()}>
        <header className="sheet-head">
          <h2>
            <Icon name="heli" size={26} /> Appel d'urgence
          </h2>
          <button type="button" className="sheet-close" onClick={onClose} aria-label="Fermer">
            ✕
          </button>
        </header>
        <p className="sheet-intro">
          Un hélicoptère part de <b>Windhoek</b> et vous emmène à l'hôpital. <b>Maintenez le bouton 3 secondes.</b> Vous aurez ensuite 60 s pour annuler une
          fausse alerte.
        </p>
        <HoldButton onDone={call("sos")} className="hold-sos">
          <Icon name="heli" size={30} /> SOS — HÉLICOPTÈRE
        </HoldButton>
        <HoldButton onDone={call("morsure")} className="hold-bite">
          J'ai été mordu par un serpent
        </HoldButton>
        <p className="muted small">La balise PLB est activée et votre position GPS est transmise au QG.</p>
      </section>
    </div>
  );
}

/** Floating SOS button, on every page, hidden while an evacuation is under way. */
export function SosButton() {
  const { snapshot } = useLive();
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const onOpen = () => setOpen(true);
    window.addEventListener(OPEN_SOS_EVENT, onOpen);
    return () => window.removeEventListener(OPEN_SOS_EVENT, onOpen);
  }, []);
  if (!snapshot || evacActive(snapshot.evacuation)) return null;
  return (
    <>
      <button type="button" className="sos-fab" onClick={() => setOpen(true)} aria-label="SOS : appeler l'hélicoptère">
        SOS
      </button>
      {open && <SosSheet onClose={() => setOpen(false)} />}
    </>
  );
}

/** Full-screen 60 s countdown: last chance to cancel a false alarm. */
export function SosCountdown() {
  const { snapshot } = useLive();
  const now = useNow(250);
  const e = snapshot?.evacuation;
  if (!e || e.phase !== "annulable" || !e.cancelableUntil) return null;
  const left = Math.max(0, Math.ceil((new Date(e.cancelableUntil).getTime() - now) / 1000));
  return (
    <div className="sos-countdown" role="alertdialog" aria-modal="true" aria-live="assertive" aria-label="Annulation de l'appel d'urgence">
      <Icon name="heli" size={56} />
      <p className="sos-cd-title">{e.reason === "morsure" ? "Morsure de serpent" : "SOS envoyé"}</p>
      <p className="sos-cd-num">{left}</p>
      <p className="sos-cd-text">secondes avant le départ de l'hélicoptère</p>
      <ActionButton className="sos-cancel" onClick={api.cancelEvacuation}>
        ANNULER — fausse alerte
      </ActionButton>
    </div>
  );
}

/** Follows the helicopter on every page. */
export function EvacBanner() {
  const { snapshot } = useLive();
  const e = snapshot?.evacuation;
  if (!e || e.phase === "annulable") return null;
  const eta = e.etaMin === null ? (e.weatherHold ?? "En attente météo") : e.phase === "terminee" ? e.hospital.name : `≈ ${e.etaMin} min`;
  const where = e.phase === "retour_ville" || e.phase === "terminee" ? "Hôpital" : e.pickupKind === "helisurface" ? "Hélisurface" : "Votre position";
  return (
    <div className={`evac-banner evac-${e.phase}`} role="status">
      <Icon name="heli" size={24} />
      <span className="evac-text">
        <b>{PHASE_LABEL[e.phase]}</b>
        <span>
          {where} · {eta}
          {e.phase === "en_vol" || e.phase === "retour_ville" ? ` · ${e.distanceKm.toLocaleString("fr-FR")} km` : ""}
        </span>
      </span>
      {e.cancelable && e.reason === "sans_reponse" && (
        <ActionButton variant="ghost" className="mini" onClick={api.cancelEvacuation}>
          Annuler : je vais bien
        </ActionButton>
      )}
      <Link to="/carte" className="evac-link">
        Carte
      </Link>
    </div>
  );
}
