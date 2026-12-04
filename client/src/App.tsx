import { useEffect, useState } from "react";
import { NavLink, Route, Routes, useNavigate } from "react-router-dom";
import { EvacBanner, SosButton, SosCountdown } from "./components/Sos.tsx";
import { Icon } from "./components/ui.tsx";
import { hhmmss, LEVEL_LABEL } from "./format.ts";
import { useAuth } from "./auth.tsx";
import { useLive } from "./live.tsx";
import Cockpit from "./pages/Cockpit.tsx";
import MapPage from "./pages/MapPage.tsx";
import Missions from "./pages/Missions.tsx";
import Placeholder from "./pages/Placeholder.tsx";
import Sortie from "./pages/Sortie.tsx";
import Vigilance from "./pages/Vigilance.tsx";
import QG from "./pages/QG.tsx";
import Cyber from "./pages/Cyber.tsx";
import Jeu from "./pages/Jeu.tsx";
import { type ThemeMode, useTheme } from "./theme.ts";

const THEME_NEXT: Record<ThemeMode, ThemeMode> = { auto: "soleil", soleil: "nuit", nuit: "auto" };
const THEME_LABEL: Record<ThemeMode, string> = { auto: "Auto", soleil: "Soleil", nuit: "Nuit" };
const THEME_ICON: Record<ThemeMode, string> = { auto: "auto", soleil: "sun", nuit: "moon" };

const NAV = [
  { to: "/", label: "Cockpit", icon: "cockpit" },
  { to: "/carte", label: "Carte", icon: "carte" },
  { to: "/missions", label: "Missions", icon: "missions" },
  { to: "/sortie", label: "Sortie", icon: "sortie" },
  { to: "/vigilance", label: "Vigilance", icon: "vigilance" },
  { to: "/qg", label: "QG", icon: "qg" },
];

function Clock() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(t);
  }, []);
  return (
    <span className="clock" title="Heure locale du Namib (UTC+2)">
      {hhmmss(now)}
    </span>
  );
}

function ThemeButton() {
  const { snapshot } = useLive();
  const { mode, choose } = useTheme(snapshot?.weather.current.isDay);
  return (
    <span className="theme-switch">
      <button
        type="button"
        aria-pressed="false"
        onClick={() => choose(THEME_NEXT[mode])}
        title={`Affichage : ${THEME_LABEL[mode]} (appuyer pour changer)`}
        aria-label={`Affichage ${THEME_LABEL[mode]}, appuyer pour passer à ${THEME_LABEL[THEME_NEXT[mode]]}`}
      >
        <Icon name={THEME_ICON[mode]} size={18} />
        <span className="ts-label">{THEME_LABEL[mode]}</span>
      </button>
    </span>
  );
}

/** Role switch (no password): the explorer in the field, or Star Command at HQ. */
function AccountButton() {
  const { user, switchRole } = useAuth();
  const navigate = useNavigate();
  if (!user) return null;
  const isQg = user.role === "qg";
  const label = isQg ? "Star Command" : "Explorateur";
  const other = isQg ? "Explorateur" : "Star Command (QG)";
  return (
    <button
      type="button"
      className="account"
      onClick={() => {
        void switchRole(isQg ? "explorateur" : "qg").then(() => navigate(isQg ? "/" : "/qg"));
      }}
      title={`Rôle : ${label}. Appuyer pour passer en ${other}.`}
      aria-label={`Rôle : ${label}. Passer en ${other}`}
    >
      <span className="account-role">{label}</span>
      <span className="account-short" aria-hidden="true">
        {isQg ? "QG" : "EXP"}
      </span>
      <span className="account-out">⇄ {isQg ? "Explorateur" : "QG"}</span>
    </button>
  );
}

function TopBar() {
  const { snapshot, connected } = useLive();
  const level = snapshot?.status.level ?? "ok";
  return (
    <header className="topbar">
      <div className="brand">
        <span className="brand-mark" aria-hidden="true" />
        <span>
          NAMIB<b>COCKPIT</b>
        </span>
      </div>
      <Clock />
      <ThemeButton />
      <span className={`link ${connected ? "link-on" : "link-off"}`} title={connected ? "Liaison active" : "Liaison perdue"}>
        <span className="link-dot" />
        <span className="link-text">{connected ? "Liaison" : "Hors liaison"}</span>
      </span>
      <AccountButton />
      {snapshot && (
        <span className={`pill pill-${level}`} aria-live="polite">
          {LEVEL_LABEL[level]}
        </span>
      )}
    </header>
  );
}

export default function App() {
  const { snapshot } = useLive();
  const dangers = snapshot?.alerts.filter((a) => a.level === "danger" && !a.acknowledged).length ?? 0;
  return (
    <div className="app">
      <TopBar />
      <nav className="nav" aria-label="Navigation principale">
        {NAV.map((n) => (
          <NavLink key={n.to} to={n.to} end={n.to === "/"} className="nav-item">
            <Icon name={n.icon} size={26} />
            <span>{n.label}</span>
            {n.to === "/" && dangers > 0 && (
              <span className="nav-badge" aria-label={`${dangers} alerte(s) danger`}>
                {dangers}
              </span>
            )}
          </NavLink>
        ))}
      </nav>
      <main className="main">
        <EvacBanner />
        <Routes>
          <Route path="/" element={<Cockpit />} />
          <Route path="/carte" element={<MapPage />} />
          <Route path="/missions" element={<Missions />} />
          <Route path="/sortie" element={<Sortie />} />
          <Route path="/vigilance" element={<Vigilance />} />
          <Route path="/qg" element={<QG />} />
          <Route path="/cyber" element={<Cyber />} />
          <Route path="/pause" element={<Jeu />} />
          <Route path="*" element={<Placeholder title="Page introuvable" />} />
        </Routes>
      </main>
      <SosButton />
      <SosCountdown />
    </div>
  );
}
