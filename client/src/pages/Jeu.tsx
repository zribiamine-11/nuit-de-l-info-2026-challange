import { useEffect, useRef } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Icon } from "../components/ui.tsx";
import { useLive } from "../live.tsx";

/**
 * Relaxation break: the "Escape the Form" mini-game (third-party static page in
 * public/jeu/). It runs in a sandboxed iframe (scripts only, opaque origin): it
 * cannot read the session cookie, call the API or touch the cockpit page.
 * The cockpit stays alive around it (top bar, alerts, sound, SOS button), and
 * playing does NOT count as a sign of life for the mandatory vigilance test.
 */
export default function Jeu() {
  const { snapshot: s } = useLive();
  const navigate = useNavigate();
  const frame = useRef<HTMLIFrameElement>(null);
  const danger = s?.status.level === "danger";

  // Keyboard goes to the game right away (arrows, space).
  useEffect(() => {
    frame.current?.focus();
  }, []);

  return (
    <div className="jeu">
      <header className="jeu-head">
        <div>
          <span className="eyebrow">Pause détente</span>
          <h1>Escape the Form</h1>
        </div>
        <button type="button" className="btn btn-ghost jeu-quit" onClick={() => navigate("/")}>
          <Icon name="cockpit" size={20} /> Quitter le jeu
        </button>
      </header>

      {danger && s && (
        <div className="jeu-alert" role="alert">
          <Icon name="alert" size={26} />
          <div>
            <b>{s.status.headline}</b>
            <span>{s.status.action}</span>
          </div>
          <Link to="/" className="btn btn-danger">
            Retour au cockpit
          </Link>
        </div>
      )}

      <p className="muted small jeu-note">
        ← → pour bouger, Espace pour sauter. Le jeu ne compte pas comme signe de vie : le test de vigilance obligatoire reste à faire.
      </p>

      <iframe
        ref={frame}
        className="jeu-frame"
        src="/jeu/index.html"
        title="Mini-jeu Escape the Form"
        sandbox="allow-scripts"
        referrerPolicy="no-referrer"
      />
    </div>
  );
}
