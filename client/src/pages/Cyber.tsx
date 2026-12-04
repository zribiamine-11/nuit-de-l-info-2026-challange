import { type FormEvent, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../api.ts";
import { ActionButton, Card, Icon } from "../components/ui.tsx";
import { distance } from "../format.ts";
import { useAuth } from "../auth.tsx";
import { useLive } from "../live.tsx";
import type { CyberIncident } from "../types.ts";

/**
 * Star Command's cyber response: QrX16 has been hijacked. The team solves the
 * incident file (Cyber Escape Challenge, embedded) and sends the recovery code.
 */

function mmss(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
}

function useNow(ms: number) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), ms);
    return () => window.clearInterval(t);
  }, [ms]);
  return now;
}

function Status({ c, now }: { c: CyberIncident | null; now: number }) {
  if (!c) {
    return (
      <section className="cyber-status cyber-idle">
        <Icon name="ok" size={30} />
        <div>
          <b>Aucun incident : QrX16 est sous contrôle</b>
          <span>Le dossier ci-dessous fonctionne en mode entraînement. Pour la démo : QG → scénario « Piratage QrX16 ».</span>
        </div>
      </section>
    );
  }
  if (c.resolvedAt) {
    return (
      <section className="cyber-status cyber-done">
        <Icon name="ok" size={30} />
        <div>
          <b>Contrôle de QrX16 rétabli en {mmss(new Date(c.resolvedAt).getTime() - new Date(c.startedAt).getTime())}</b>
          <span>
            Le robot rentre seul au camp. {c.failedAttempts} code(s) refusé(s) avant le bon.
          </span>
        </div>
      </section>
    );
  }
  const left = new Date(c.deadlineAt).getTime() - now;
  return (
    <section className="cyber-status cyber-live" role="alert">
      <div className="cyber-clock">
        <span className="cyber-clock-label">{c.beaconLost ? "Balise perdue" : "Balise DUNE"}</span>
        <b>{c.beaconLost ? "--:--" : mmss(left)}</b>
      </div>
      <div>
        <b>QrX16 piraté depuis {mmss(now - new Date(c.startedAt).getTime())}</b>
        <span>
          {c.beaconLost
            ? `Plus de position. Dernière position connue à ${distance(c.distanceFromCampM)} du camp.`
            : `Le robot s'éloigne du camp (${distance(c.distanceFromCampM)}). Reprenez le contrôle avant que la balise le perde.`}
        </span>
        <Link to="/carte" className="cyber-map-link">
          Voir sa fuite sur la carte
        </Link>
      </div>
    </section>
  );
}

/** Direct entry of the recovery code (if the team solved the file elsewhere). */
function CodeForm({ disabled }: { disabled: boolean }) {
  const [code, setCode] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const send = async () => {
    setMsg(null);
    try {
      await api.recoverQrx(code);
      setMsg({ ok: true, text: "Code accepté : QrX16 rentre au camp." });
      setCode("");
    } catch (err) {
      setMsg({ ok: false, text: (err as Error).message });
    }
  };
  return (
    <form
      className="cyber-form"
      onSubmit={(e: FormEvent) => {
        e.preventDefault();
        void send();
      }}
    >
      <label>
        <span className="muted small">Code de reprise QrX16 (réponse de l'étape 3)</span>
        <input
          type="text"
          value={code}
          maxLength={32}
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
          placeholder="Ex. : ABCDEF12"
          onChange={(e) => setCode(e.target.value)}
          disabled={disabled}
        />
      </label>
      <ActionButton variant="danger" onClick={send} disabled={disabled || !code.trim()}>
        Envoyer à QrX16
      </ActionButton>
      {msg && (
        <p className={msg.ok ? "tone-ok" : "tone-danger"} role="status">
          {msg.text}
        </p>
      )}
    </form>
  );
}

export default function Cyber() {
  const { snapshot } = useLive();
  const now = useNow(1000);
  const frame = useRef<HTMLIFrameElement>(null);
  const [height, setHeight] = useState(900);

  // The embedded challenge reports its height (no inner scrollbar on phones).
  useEffect(() => {
    const onMsg = (e: MessageEvent) => {
      if (e.origin !== window.location.origin || e.source !== frame.current?.contentWindow) return;
      const d = e.data as { type?: string; height?: number };
      if (d?.type === "namib:cyber-height" && typeof d.height === "number") setHeight(Math.min(4000, Math.max(400, d.height + 8)));
    };
    window.addEventListener("message", onMsg);
    return () => window.removeEventListener("message", onMsg);
  }, []);

  const { user } = useAuth();
  const c = snapshot?.cyber ?? null;
  const active = !!c && !c.resolvedAt;
  const isQg = user?.role === "qg";

  return (
    <div className="cyber">
      <Status c={c} now={now} />

      <Card title="Dossier d'incident : Cyber Escape Challenge" icon="qg" className="cyber-frame-card">
        <p className="muted small">
          Trois étapes : cryptographie, sécurité web, analyse de logs. La réponse de chaque étape sert à la suivante. À la fin, le code de reprise est
          envoyé automatiquement à QrX16.
        </p>
        <iframe
          ref={frame}
          className="cyber-frame"
          src="/ctf/index.html"
          title="Cyber Escape Challenge : dossier d'incident QrX16"
          style={{ height }}
        />
      </Card>

      <Card title="Envoyer le code de reprise" icon="robot">
        <CodeForm disabled={!active || !isQg} />
        {!isQg ? (
          <p className="muted small">Réservé à Star Command : passez en rôle QG (bouton en haut à droite).</p>
        ) : (
          !active && <p className="muted small">Disponible pendant un piratage.</p>
        )}
      </Card>
    </div>
  );
}
