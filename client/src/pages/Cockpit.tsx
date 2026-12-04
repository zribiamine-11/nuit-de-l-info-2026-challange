import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { api } from "../api.ts";
import { openSos } from "../evac.ts";
import { ActionButton, Battery, Card, Icon, Reading } from "../components/ui.tsx";
import { ACTIVITY_LABEL, ago, CH_STATUS_LABEL, distance, hhmm, LEVEL_LABEL, localDay, localHHMM, num, qrxStatusText } from "../format.ts";
import { useAuth } from "../auth.tsx";
import { useLive } from "../live.tsx";
import type { Alert, Snapshot } from "../types.ts";

/**
 * The cockpit, ordered for an exhausted reader:
 * 1. one status, one sentence, one button (hero);
 * 2. five instruments, each with a state word;
 * 3. the actions used every hour;
 * 4. the other alerts, one line each;
 * 5. details (weather, body, robots, equipment).
 */

type Tone = "ok" | "attention" | "danger";

export default function Cockpit() {
  const { snapshot: s } = useLive();
  const { user } = useAuth();
  if (!s) return <div className="loading">Connexion au cockpit…</div>;
  const [top, ...others] = s.alerts;
  return (
    <div className="cockpit">
      <Hero s={s} top={top} />
      <Instruments s={s} />
      <QuickActions s={s} />
      {others.length > 0 && <AlertList alerts={others} />}
      <div className="cockpit-cols">
        <WeatherCard s={s} />
        <BodyCard s={s} />
        <RobotsCard s={s} />
        <EquipmentCard s={s} />
      </div>
      {user?.role === "explorateur" && <PlayCard s={s} />}
    </div>
  );
}

// ---------------------------------------------------------------- relaxation

/** A short game break. Not during an emergency: the cockpit must come first. */
function PlayCard({ s }: { s: Snapshot }) {
  const busy = s.status.level === "danger" || !!s.evacuation;
  return (
    <section className="card play-card" aria-label="Pause détente">
      <div>
        <span className="eyebrow">Pause détente</span>
        <p>
          <b>Escape the Form</b> : un petit jeu de plateforme pour souffler quelques minutes.
        </p>
        {busy && <p className="tone-danger small">Pas maintenant : une alerte danger est en cours.</p>}
      </div>
      {busy ? (
        <button type="button" className="btn btn-primary" disabled>
          <Icon name="play" size={22} /> Jouer
        </button>
      ) : (
        <Link to="/pause" className="btn btn-primary">
          <Icon name="play" size={22} /> Jouer
        </Link>
      )}
    </section>
  );
}

// ---------------------------------------------------------------- hero

const HERO_ICON: Record<string, string> = { ok: "ok", info: "ok", attention: "alert", danger: "alert" };
const OUTING_RISKS = new Set(["coup-de-chaleur", "chaleur", "fatigue", "frequence-cardiaque", "orage", "vent-sable", "rafales", "deshydratation"]);

/** The one action that answers the top alert. */
function heroActions(top: Alert | undefined, s: Snapshot): ReactNode[] {
  if (!top) return [];
  const out: ReactNode[] = [];
  const link = (to: string, label: string) => (
    <span className="action" key={to}>
      <Link to={to} className="btn btn-hero">
        {label}
      </Link>
    </span>
  );
  if (top.id === "evacuation") {
    const e = s.evacuation;
    if (e?.phase === "annulable") {
      out.push(
        <ActionButton key="cancel" onClick={api.cancelEvacuation}>
          ANNULER — fausse alerte
        </ActionButton>,
      );
    } else {
      out.push(link("/carte", "Suivre l'hélicoptère sur la carte"));
      if (e?.cancelable && e.reason === "sans_reponse")
        out.push(
          <ActionButton key="cancel" className="ghost" onClick={api.cancelEvacuation}>
            Annuler : je vais bien
          </ActionButton>,
        );
    }
    return out;
  }
  if (top.id === "piratage-qrx16") {
    out.push(link("/cyber", "Ouvrir le dossier d'incident (QG)"));
    out.push(link("/carte", "Voir QrX16 sur la carte"));
  }
  if (top.id === "evacuation-recommandee") {
    out.push(
      <span className="action" key="sos">
        <button type="button" className="btn btn-hero" onClick={openSos}>
          <Icon name="heli" size={24} /> SOS — appeler l'hélicoptère
        </button>
      </span>,
    );
  }
  if (top.id === "vigilance-obligatoire") {
    out.push(link("/vigilance", "Faire le test (1 min)"));
    out.push(
      <ActionButton key="ok" className={top.level === "danger" ? "iamok" : "ghost"} onClick={api.checkin}>
        {top.level === "danger" ? (
          <span className="btn-giant-inner">
            <Icon name="check" size={34} /> JE VAIS BIEN
          </span>
        ) : (
          "Je vais bien"
        )}
      </ActionButton>,
    );
    return out;
  }
  if (top.id === "inactivite") {
    out.push(
      <ActionButton key="ok" className="iamok" onClick={api.checkin}>
        <span className="btn-giant-inner">
          <Icon name="check" size={34} /> JE VAIS BIEN
        </span>
      </ActionButton>,
    );
    return out;
  }
  if (top.id === "deshydratation") {
    out.push(
      <ActionButton key="drink" onClick={() => api.drink(0.5)}>
        <Icon name="water" size={22} /> J'ai bu 0,5 L
      </ActionButton>,
    );
  } else if (top.id === "serpent") {
    out.push(link("/carte", "Voir le serpent sur la carte"));
    out.push(
      <span className="action" key="bite">
        <button type="button" className="btn btn-hero-ghost" onClick={openSos}>
          J'ai été mordu
        </button>
      </span>,
    );
  }
  else if (top.id === "vigilance") out.push(link("/vigilance", "Refaire le test"));
  else if (top.id === "missions-retard") out.push(link("/missions", "Voir les tâches"));
  else if (top.id.startsWith("batterie-") && top.id !== "batterie-qrx16" && !s.explorer.onOuting) {
    const id = top.id.slice("batterie-".length);
    if (!s.devices.find((d) => d.id === id)?.charging)
      out.push(
        <ActionButton key="charge" onClick={() => api.chargeDevice(id)}>
          <Icon name="bolt" size={22} /> Mettre en charge
        </ActionButton>,
      );
  }
  if (s.explorer.onOuting && OUTING_RISKS.has(top.id)) {
    out.push(
      <ActionButton key="back" onClick={api.returnQrx} disabled={s.qrx16.status === "retour_camp"}>
        <Icon name="home" size={22} /> Rentrer avec QrX16
      </ActionButton>,
    );
  }
  if (top.level !== "info" && !top.acknowledged) {
    out.push(
      <ActionButton key="ack" className="ghost" onClick={() => api.ack(top.id)}>
        Acquitter
      </ActionButton>,
    );
  }
  return out;
}

function Hero({ s, top }: { s: Snapshot; top: Alert | undefined }) {
  const level = s.status.level;
  const inactive = top?.id === "inactivite";
  const actions = heroActions(top, s);
  return (
    <section className={`hero hero-${level} ${inactive ? "hero-pulse" : ""}`} aria-live="assertive">
      <div className="hero-top">
        <span className="hero-level">
          <Icon name={HERO_ICON[level]} size={20} /> {LEVEL_LABEL[level]}
        </span>
        {s.scenario !== "normal" && <span className="hero-demo">Démo : {s.scenario}</span>}
      </div>
      <h1 className="hero-headline">{s.status.headline}</h1>
      <p className="hero-action">{s.status.action}</p>
      {actions.length > 0 && <div className={`hero-buttons ${inactive ? "hero-giant" : ""}`}>{actions}</div>}
      {s.outing && (
        <div className="hero-outing">
          <span>
            Sortie en cours · {s.outing.phase === "aller" ? "aller" : "retour"} · {distance(s.explorer.distanceToCampM)} du camp
          </span>
          <div className="progress">
            <div className="progress-fill" style={{ width: `${Math.round(s.outing.progress * 100)}%` }} />
          </div>
        </div>
      )}
    </section>
  );
}

// ---------------------------------------------------------------- instruments

function Instrument({ label, value, unit, tone, state }: { label: string; value: ReactNode; unit?: string; tone: Tone; state: string }) {
  return (
    <div className={`inst inst-${tone}`} role="group" aria-label={`${label} : ${value} ${unit ?? ""}, ${state}`}>
      <span className="inst-label">{label}</span>
      <span className="inst-value">
        {value}
        {unit && <small>{unit}</small>}
      </span>
      <span className="inst-state">{state}</span>
    </div>
  );
}

function Instruments({ s }: { s: Snapshot }) {
  const v = s.vitals;
  const hr: [Tone, string] = v.heartRate > 180 ? ["danger", "Très élevé"] : v.heartRate > 160 ? ["attention", "Élevé"] : ["ok", ACTIVITY_LABEL[v.activity]];
  const core: [Tone, string] = v.coreTemp >= 39.5 ? ["danger", "Coup de chaleur"] : v.coreTemp >= 38.5 ? ["attention", "Élevée"] : ["ok", "Normale"];
  const dehyd: [Tone, string] = v.dehydration >= 4 ? ["danger", "Sévère"] : v.dehydration >= 2 ? ["attention", "Buvez"] : ["ok", "Hydraté"];
  const fat: [Tone, string] = v.fatigue >= 85 ? ["danger", "Épuisement"] : v.fatigue >= 70 ? ["attention", "Importante"] : ["ok", "En forme"];
  const heat: Tone = s.heat.level >= 4 ? "danger" : s.heat.level >= 3 ? "attention" : "ok";
  return (
    <section className="instruments" aria-label="Instruments">
      <Instrument label="Cœur" value={v.heartRate} unit="bpm" tone={hr[0]} state={hr[1]} />
      <Instrument label="Temp. interne" value={num(v.coreTemp)} unit="°C" tone={core[0]} state={core[1]} />
      <Instrument label="Déshydratation" value={num(v.dehydration)} unit="%" tone={dehyd[0]} state={dehyd[1]} />
      <Instrument label="Fatigue" value={v.fatigue} unit="/100" tone={fat[0]} state={fat[1]} />
      <Instrument label="Chaleur (WBGT)" value={num(s.heat.wbgt)} unit="°C" tone={heat} state={s.heat.label} />
    </section>
  );
}

function QuickActions({ s }: { s: Snapshot }) {
  const q = s.qrx16;
  return (
    <section className="quick" aria-label="Actions rapides">
      <ActionButton variant="primary" onClick={() => api.drink(0.5)}>
        <Icon name="water" size={24} /> J'ai bu 0,5 L
      </ActionButton>
      <ActionButton onClick={api.recallQrx} disabled={q.status === "en_route_explorateur" || q.status === "pirate"}>
        <Icon name="robot" size={22} /> QrX16, viens
      </ActionButton>
      <ActionButton variant="danger" onClick={api.returnQrx} disabled={q.status === "retour_camp" || q.status === "pirate" || (!s.explorer.onOuting && s.explorer.distanceToCampM < 30)}>
        <Icon name="home" size={22} /> Retour au camp
      </ActionButton>
    </section>
  );
}

function AlertList({ alerts }: { alerts: Alert[] }) {
  return (
    <section className="alerts" aria-label="Autres alertes">
      {alerts.map((a) => (
        <article key={a.id} className={`alert-row alert-${a.level} ${a.acknowledged ? "alert-ack" : ""}`}>
          <div className="alert-main">
            <span className="alert-title">
              <span className={`level-tag level-${a.level}`}>{LEVEL_LABEL[a.level]}</span>
              {a.title}
            </span>
            <span className="alert-what">{a.action}</span>
          </div>
          {!a.acknowledged && a.level !== "info" && (
            <ActionButton variant="ghost" onClick={() => api.ack(a.id)}>
              Acquitter
            </ActionButton>
          )}
        </article>
      ))}
    </section>
  );
}

// ---------------------------------------------------------------- weather

const WMO = (code: number) =>
  code === 0 ? "Ciel dégagé" : code <= 3 ? "Partiellement nuageux" : code <= 48 ? "Brume" : code <= 67 ? "Pluie" : code <= 82 ? "Averses" : "Orage";

/** Semicircle WBGT gauge with the heat-stress zones 25 / 28 / 31 / 33 °C. */
function WbgtGauge({ wbgt, level }: { wbgt: number; level: number }) {
  const min = 15;
  const max = 38;
  const angle = (x: number) => Math.PI * (1 - (Math.min(max, Math.max(min, x)) - min) / (max - min));
  const pt = (x: number, r: number) => [60 + r * Math.cos(angle(x)), 62 - r * Math.sin(angle(x))];
  const arc = (from: number, to: number) => {
    const [x1, y1] = pt(from, 48);
    const [x2, y2] = pt(to, 48);
    return `M${x1},${y1} A48,48 0 0 1 ${x2},${y2}`;
  };
  const zones: [number, number, string][] = [
    [15, 25, "var(--ok)"],
    [25, 28, "var(--lvl1)"],
    [28, 31, "var(--attention)"],
    [31, 33, "var(--lvl3)"],
    [33, 38, "var(--danger)"],
  ];
  const [nx, ny] = pt(wbgt, 40);
  return (
    <svg viewBox="0 0 120 74" className="wbgt-gauge" role="img" aria-label={`WBGT ${wbgt} degrés, niveau ${level} sur 4`}>
      {zones.map(([a, b, c]) => (
        <path key={a} d={arc(a, b)} stroke={c} strokeWidth="9" fill="none" />
      ))}
      <line x1="60" y1="62" x2={nx} y2={ny} stroke="var(--text)" strokeWidth="3" strokeLinecap="round" />
      <circle cx="60" cy="62" r="4" fill="var(--text)" />
    </svg>
  );
}

function WeatherCard({ s }: { s: Snapshot }) {
  const c = s.weather.current;
  const today = s.weather.daily[0];
  return (
    <Card
      title="Météo & chaleur"
      icon="sun"
      extra={
        <span className="muted small">
          {s.weather.source === "open-meteo" ? "Météo : Open-Meteo" : "Modèle hors-ligne"} · {hhmm(s.weather.fetchedAt)}
        </span>
      }
    >
      <div className="weather-top">
        <div className="weather-now">
          <span className="big-temp">{Math.round(c.temperature)}°</span>
          <span className="muted">{WMO(c.weatherCode)}</span>
        </div>
        <div className="wbgt">
          <WbgtGauge wbgt={s.heat.wbgt} level={s.heat.level} />
          <div className="wbgt-text">
            <b className={`heat-${s.heat.level}`}>WBGT {num(s.heat.wbgt)} °C</b>
            <span>Stress {s.heat.label.toLowerCase()}</span>
          </div>
        </div>
      </div>
      <p className="heat-advice">{s.heat.advice}</p>

      <div className="readings readings-small">
        <Reading label="Humidité" value={Math.round(c.humidity)} unit="%" />
        <Reading label="Vent" value={Math.round(c.windSpeed)} unit="km/h" sub={`Rafales ${Math.round(c.windGusts)}`} tone={c.windGusts > 50 ? "attention" : undefined} />
        <Reading label="UV" value={Math.round(c.uvIndex)} tone={c.uvIndex >= 11 ? "danger" : c.uvIndex >= 8 ? "attention" : undefined} />
        <Reading label="Ressenti" value={Math.round(s.heat.heatIndex)} unit="°C" sub="à l'ombre" />
      </div>

      {today && (
        <p className="sun-times">
          <span>
            Lever <b>{localHHMM(today.sunrise)}</b>
          </span>
          <span>
            Coucher <b>{localHHMM(today.sunset)}</b>
          </span>
        </p>
      )}

      <div className="forecast">
        {s.weather.daily.slice(0, 3).map((d) => (
          <div key={d.date} className="forecast-day">
            <span className="forecast-name">{localDay(d.date)}</span>
            <span className="forecast-temp">
              <b>{Math.round(d.tMax)}°</b> / {Math.round(d.tMin)}°
            </span>
            <span className="muted small">UV {Math.round(d.uvMax)} · {Math.round(d.windMax)} km/h</span>
          </div>
        ))}
      </div>

      <div className="windows">
        <h3>Créneaux sûrs pour marcher</h3>
        {s.safeWindows.length ? (
          <ul>
            {s.safeWindows.slice(0, 3).map((w) => (
              <li key={w.start}>
                <span>{localDay(w.start.slice(0, 10))}</span>
                <b>
                  {localHHMM(w.start)} → {localHHMM(w.end)}
                </b>
              </li>
            ))}
          </ul>
        ) : (
          <p className="tone-attention">Aucun créneau sûr dans les 24 h.</p>
        )}
      </div>
    </Card>
  );
}

// ---------------------------------------------------------------- body, robots, equipment

function BodyCard({ s }: { s: Snapshot }) {
  const v = s.vitals;
  const lv = s.lastVigilance;
  return (
    <Card title="Mon corps" icon="heart" extra={<span className="muted small">{v.source === "replay" ? "PhysioNet (rejouées)" : "Montre (simulée)"}</span>}>
      <div className="readings readings-small">
        <Reading label="SpO₂" value={v.spo2} unit="%" tone={v.spo2 < 92 ? "danger" : v.spo2 < 95 ? "attention" : undefined} />
        <Reading label="Respiration" value={v.respiration} unit="/min" />
        <Reading label="Peau" value={num(v.skinTemp)} unit="°C" />
        <Reading label="Pas" value={v.steps.toLocaleString("fr-FR")} sub={v.inactiveMin > 10 ? `Immobile ${v.inactiveMin} min` : ACTIVITY_LABEL[v.activity]} />
      </div>
      <p className="small">
        {lv ? (
          <>
            Vigilance : <b className={lv.degraded ? "tone-attention" : "tone-ok"}>{lv.degraded ? "dégradée" : "normale"}</b> ({lv.medianMs} ms,{" "}
            {ago(lv.at)}) · <Link to="/vigilance">refaire le test</Link>
          </>
        ) : (
          <Link to="/vigilance">Faire un test de vigilance</Link>
        )}
      </p>
    </Card>
  );
}

function RobotsCard({ s }: { s: Snapshot }) {
  const q = s.qrx16;
  const ch = s.ch2019;
  const d = ch.lastDetection;
  return (
    <Card title="Robots" icon="robot">
      <div className="robot">
        <div className="robot-head">
          <b>QrX16</b> <span className="muted">mule 4x4</span>
          {q.status === "pirate" ? <span className="no-data">batterie : —</span> : <Battery value={q.battery} />}
        </div>
        <p className={`robot-status ${q.status === "pirate" ? "tone-danger" : ""}`}>{qrxStatusText(s)}</p>
        {q.status === "pirate" && (
          <p className="small">
            Aucune télémétrie. <Link to="/cyber">Le QG reprend le contrôle →</Link>
          </p>
        )}
      </div>
      <div className="robot">
        <div className="robot-head">
          <b>CH2019</b> <span className="muted">sentinelle du camp</span>
          <Battery value={ch.battery} />
        </div>
        <p className={`robot-status ${ch.status === "alerte" ? "tone-danger" : ""}`}>{CH_STATUS_LABEL[ch.status]}</p>
        {d ? (
          <p className="small">
            Dernière détection {ago(d.detectedAt)} : <b>{d.species.commonName}</b> <i>({d.species.scientificName})</i>, {d.distanceFromCampM} m{" "}
            {d.bearingFromCamp} du camp.
          </p>
        ) : (
          <p className="muted small">Aucun serpent détecté.</p>
        )}
      </div>
    </Card>
  );
}

function EquipmentCard({ s }: { s: Snapshot }) {
  return (
    <Card title="Matériel & camp" icon="sortie" extra={<span className="muted small">Protocoles à jour : {s.missions.compliance} %</span>}>
      <ul className="devices">
        {s.devices.map((d) => (
          <li key={d.id}>
            <span>
              {d.name}
              {d.critical && <span className="crit">vital</span>}
              {d.charging && (
                <span className="charging-tag">
                  <Icon name="bolt" size={14} /> en charge
                </span>
              )}
            </span>
            <span className="device-right">
              {!d.charging && d.battery < 50 && !s.explorer.onOuting && (
                <ActionButton className="mini" onClick={() => api.chargeDevice(d.id)}>
                  <Icon name="bolt" size={16} /> Charger
                </ActionButton>
              )}
              <Battery value={d.battery} />
            </span>
          </li>
        ))}
      </ul>
      {s.missions.toCharge > 0 && (
        <Link to="/missions" className="charge-link">
          <Icon name="bolt" size={16} /> {s.missions.toCharge} équipement{s.missions.toCharge > 1 ? "s" : ""} à recharger
        </Link>
      )}
      <div className="readings readings-small">
        <Reading label="Eau au camp" value={s.camp.waterReserveL} unit="L" tone={s.camp.waterReserveL < 20 ? "danger" : undefined} />
        <Reading label="Solaire" value={s.camp.solarOutputW} unit="W" />
        <Reading label="En retard" value={s.missions.overdue} unit="tâche(s)" tone={s.missions.overdue ? "attention" : undefined} />
      </div>
    </Card>
  );
}
