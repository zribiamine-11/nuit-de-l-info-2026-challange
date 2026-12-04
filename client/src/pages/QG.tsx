import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { api, type History } from "../api.ts";
import { ActionButton, Card } from "../components/ui.tsx";
import { ACTIVITY_LABEL, ago, dayTime, distance, hhmm, LEVEL_LABEL, num } from "../format.ts";
import { useAuth } from "../auth.tsx";
import { useLive } from "../live.tsx";
import type { ScenarioName, Snapshot, VitalsSample } from "../types.ts";
import { PHASE_LABEL } from "../evac.ts";
import { VigilanceChart } from "./Vigilance.tsx";

/**
 * QG / Star Command: what headquarters sees, far from the desert.
 * Remote follow-up of the explorer (vitals trends, vigilance, alerts, events)
 * and the scenario panel used to drive the jury demo.
 */

const SCENARIOS: { name: ScenarioName; label: string; desc: string }[] = [
  { name: "normal", label: "Normal", desc: "Retour au calme, conditions réelles" },
  { name: "canicule", label: "Canicule", desc: "46 °C, UV 12 : stress thermique extrême" },
  { name: "serpent", label: "Serpent", desc: "CH2019 détecte un cobra à 30 m du camp" },
  { name: "epuisement", label: "Épuisement", desc: "Fatigue, déshydratation, test de vigilance dégradé" },
  { name: "immobile", label: "Immobile", desc: "Plus aucun mouvement : alerte d'inactivité" },
  { name: "tempete", label: "Tempête", desc: "Orage, rafales à 95 km/h, vent de sable" },
  { name: "piratage", label: "Piratage QrX16", desc: "Un pirate prend le robot : le QG a 20 min pour le reprendre" },
  { name: "sans_reponse", label: "Ne répond plus", desc: "Test obligatoire ignoré : escalade, hélicoptère en 90 s" },
];

interface Metric {
  key: keyof Omit<VitalsSample, "at">;
  label: string;
  unit: string;
  digits: number;
  thresholds: { value: number; label: string; level: "attention" | "danger" }[];
  min: number;
}

const METRICS: Metric[] = [
  { key: "heartRate", label: "Fréquence cardiaque", unit: "bpm", digits: 0, min: 50, thresholds: [{ value: 160, label: "160", level: "attention" }] },
  {
    key: "coreTemp", label: "Température interne", unit: "°C", digits: 1, min: 36.5,
    thresholds: [{ value: 38.5, label: "38,5", level: "attention" }, { value: 39.5, label: "39,5", level: "danger" }],
  },
  {
    key: "dehydration", label: "Déshydratation", unit: "%", digits: 1, min: 0,
    thresholds: [{ value: 2, label: "2 %", level: "attention" }, { value: 4, label: "4 %", level: "danger" }],
  },
  {
    key: "fatigue", label: "Fatigue", unit: "/100", digits: 0, min: 0,
    thresholds: [{ value: 70, label: "70", level: "attention" }, { value: 85, label: "85", level: "danger" }],
  },
  {
    key: "wbgt", label: "Stress thermique (WBGT)", unit: "°C", digits: 1, min: 15,
    thresholds: [{ value: 31, label: "31", level: "attention" }, { value: 33, label: "33", level: "danger" }],
  },
];

export default function QG() {
  const { snapshot: s, connected, lastUpdate } = useLive();
  const { user } = useAuth();
  const [history, setHistory] = useState<History | null>(null);

  const load = useCallback(async () => {
    try {
      setHistory(await api.history());
    } catch {
      /* keep the previous data */
    }
  }, []);
  useEffect(() => {
    void load();
    const t = window.setInterval(load, 10_000);
    return () => window.clearInterval(t);
  }, [load]);

  if (!s) return <div className="loading">Connexion à l'explorateur…</div>;

  return (
    <div className="qg">
      {user?.role === "qg" && user.scenarios && <ScenarioPanel s={s} onChanged={load} />}
      <CyberCard s={s} />
      <Summary s={s} connected={connected} lastUpdate={lastUpdate} />

      <section className="qg-charts" aria-label="Constantes de l'explorateur">
        {METRICS.map((m) => (
          <MetricChart key={m.key} metric={m} data={history?.vitals ?? []} current={currentValue(s, m.key)} />
        ))}
        <article className="metric metric-note">
          <h3>Lecture des courbes</h3>
          <p>
            <b>Pointillés orange</b> : seuil d'attention. <b>Pointillés rouges</b> : seuil de danger. Le cadre d'une courbe prend la couleur du
            seuil franchi.
          </p>
          <p>Un point toutes les 10 s, 2 h d'historique. Survolez une courbe pour la valeur exacte.</p>
        </article>
      </section>

      <div className="qg-grid">
        <Card title="Vigilance — temps de réaction médian" icon="vigilance">
          <VigilanceChart
            history={history?.vigilance ?? []}
            baseline={history?.vigilance[history.vigilance.length - 1]?.baselineMs ?? 290}
          />
        </Card>
        <AlertHistory s={s} history={history} />
      </div>

      <Card title="Journal des événements" icon="missions" extra={<span className="muted small">{history?.events.length ?? 0} événements</span>}>
        <ul className="log events">
          {(history?.events ?? []).slice(0, 40).map((e, i) => (
            <li key={`${e.at}-${i}`}>
              <span className="log-time">{hhmm(e.at)}</span>
              <span>{e.message}</span>
              <span className="muted small">{ago(e.at, new Date(s.serverTime).getTime())}</span>
            </li>
          ))}
        </ul>
      </Card>
    </div>
  );
}

function currentValue(s: Snapshot, key: Metric["key"]): number {
  return key === "wbgt" ? s.heat.wbgt : s.vitals[key];
}

// ---------------------------------------------------------------- scenario panel

function ScenarioPanel({ s, onChanged }: { s: Snapshot; onChanged: () => Promise<void> }) {
  return (
    <section className="scenarios" aria-label="Scénarios de démonstration">
      <header>
        <h2>Scénarios de démonstration</h2>
        <span className="muted small">Simule une situation pour voir le cockpit réagir</span>
      </header>
      <div className="scenario-grid">
        {SCENARIOS.map((sc) => (
          <ActionButton
            key={sc.name}
            className={`scenario ${s.scenario === sc.name ? "scenario-on" : ""}`}
            variant={s.scenario === sc.name ? "primary" : "default"}
            onClick={async () => {
              await api.scenario(sc.name);
              await onChanged();
            }}
          >
            <span className="scenario-text">
              <b>{sc.label}</b>
              <span>{sc.desc}</span>
            </span>
          </ActionButton>
        ))}
      </div>
    </section>
  );
}

/** Star Command's cyber response entry point. */
function CyberCard({ s }: { s: Snapshot }) {
  const c = s.cyber;
  const live = !!c && !c.resolvedAt;
  return (
    <Link to="/cyber" className={`cyber-card ${live ? "cyber-card-live" : ""}`}>
      <span className="cyber-card-icon" aria-hidden="true">
        {live ? "⚠" : "🛡"}
      </span>
      <span>
        <b>{live ? "Incident cyber en cours : QrX16 piraté" : "Cybersécurité de la flotte"}</b>
        <span>
          {live
            ? "Ouvrez le dossier d'incident et reprenez le contrôle du robot."
            : c?.resolvedAt
              ? "Dernier incident résolu. Dossier d'incident disponible en entraînement."
              : "Aucun incident. Dossier d'incident disponible en entraînement."}
        </span>
      </span>
      <span className="cyber-card-go">Ouvrir →</span>
    </Link>
  );
}

// ---------------------------------------------------------------- summary

function Summary({ s, connected, lastUpdate }: { s: Snapshot; connected: boolean; lastUpdate: number }) {
  const v = s.vitals;
  const now = new Date(s.serverTime).getTime();
  const lv = s.lastVigilance;
  return (
    <section className={`qg-summary summary-level-${s.status.level}`}>
      <div className="qg-headline">
        <span className={`pill pill-${s.status.level}`}>{LEVEL_LABEL[s.status.level]}</span>
        <div>
          <h1>{s.status.headline}</h1>
          <p className="muted">{s.status.action}</p>
        </div>
      </div>
      <dl className="facts">
        <div>
          <dt>Liaison</dt>
          <dd className={connected ? "tone-ok" : "tone-danger"}>
            {connected ? "Active" : "Perdue"} · {lastUpdate ? hhmm(new Date(lastUpdate)) : "—"}
          </dd>
        </div>
        <div>
          <dt>Position</dt>
          <dd>
            {s.explorer.onOuting ? "En sortie" : "Au camp"} · {distance(s.explorer.distanceToCampM)}
          </dd>
        </div>
        <div>
          <dt>Activité</dt>
          <dd>
            {ACTIVITY_LABEL[v.activity]} · {v.steps.toLocaleString("fr-FR")} pas
          </dd>
        </div>
        <div>
          <dt>Dernière interaction</dt>
          <dd className={v.inactiveMin >= 45 ? "tone-danger" : undefined}>{ago(v.lastInteractionAt, now)}</dd>
        </div>
        <div>
          <dt>Vigilance</dt>
          <dd className={lv?.degraded ? "tone-attention" : undefined}>
            {lv ? `${lv.medianMs} ms ${lv.degraded ? "(dégradée)" : "(normale)"}` : "—"}
          </dd>
        </div>
        <div>
          <dt>Test obligatoire</dt>
          <dd className={s.watch.stage >= 3 ? "tone-danger" : s.watch.stage === 2 ? "tone-attention" : undefined}>
            {s.watch.sleeping
              ? "Mode sommeil (22 h – 6 h)"
              : s.watch.stage === 0
                ? `Prochain à ${hhmm(s.watch.dueAt)}`
                : s.watch.stage === 4
                  ? "Sans réponse : hélicoptère envoyé"
                  : `En retard · ${s.watch.overdueMin} min sans réponse`}
          </dd>
        </div>
        <div>
          <dt>Évacuation</dt>
          <dd className={s.evacuation && s.evacuation.phase !== "terminee" ? "tone-danger" : undefined}>
            {s.evacuation
              ? `${PHASE_LABEL[s.evacuation.phase]}${s.evacuation.etaMin ? ` · ≈ ${s.evacuation.etaMin} min` : ""}`
              : "Aucune"}
          </dd>
        </div>
        <div>
          <dt>Cybersécurité</dt>
          <dd className={s.cyber && !s.cyber.resolvedAt ? "tone-danger" : undefined}>
            {!s.cyber ? "Aucun incident" : s.cyber.resolvedAt ? "QrX16 récupéré" : s.cyber.beaconLost ? "QrX16 piraté · balise perdue" : "QrX16 piraté"}
          </dd>
        </div>
        <div>
          <dt>Protocoles à jour</dt>
          <dd className={s.missions.overdue ? "tone-attention" : undefined}>
            {s.missions.compliance} % · {s.missions.overdue} en retard
          </dd>
        </div>
        <div>
          <dt>Eau du camp</dt>
          <dd className={s.camp.waterReserveL < 20 ? "tone-danger" : undefined}>{s.camp.waterReserveL} L</dd>
        </div>
        <div>
          <dt>Données vitales</dt>
          <dd>{v.source === "replay" ? "PhysioNet (rejouées)" : "Simulées"}</dd>
        </div>
      </dl>
    </section>
  );
}

// ---------------------------------------------------------------- charts

function MetricTooltip({ active, payload, metric }: { active?: boolean; payload?: { payload: VitalsSample }[]; metric: Metric }) {
  const p = active ? payload?.[0]?.payload : undefined;
  if (!p) return null;
  return (
    <div className="chart-tip">
      <b>
        {num(p[metric.key], metric.digits)} {metric.unit}
      </b>
      <span>{dayTime(p.at)}</span>
    </div>
  );
}

/** One measure per chart (no dual axes): small multiples with alert thresholds. */
function MetricChart({ metric, data, current }: { metric: Metric; data: VitalsSample[]; current: number }) {
  const worst = metric.thresholds.filter((t) => current >= t.value).pop();
  const values = data.map((d) => d[metric.key]);
  const top = Math.max(...values, ...metric.thresholds.map((t) => t.value), current);
  const bottom = Math.min(metric.min, ...values);
  const pad = (top - bottom) * 0.08 || 1;
  return (
    <article className={`metric ${worst ? `metric-${worst.level}` : ""}`}>
      <header>
        <h3>{metric.label}</h3>
        <span className="metric-now">
          {num(current, metric.digits)}
          <small> {metric.unit}</small>
        </span>
      </header>
      {data.length < 2 ? (
        <p className="muted small metric-empty">Collecte en cours (un point toutes les 10 s)…</p>
      ) : (
        <div className="chart-sm" role="img" aria-label={`${metric.label} : valeur actuelle ${num(current, metric.digits)} ${metric.unit}`}>
          <ResponsiveContainer width="100%" height={130}>
            <LineChart data={data} margin={{ top: 10, right: 8, bottom: 0, left: -6 }}>
              <CartesianGrid stroke="var(--line)" strokeOpacity={0.5} vertical={false} />
              <XAxis dataKey="at" tickFormatter={(v: string) => hhmm(v)} stroke="var(--muted)" tick={{ fontSize: 11 }} tickLine={false} axisLine={false} minTickGap={40} />
              <YAxis
                domain={[metric.min === 0 ? 0 : Math.floor((bottom - pad) * 10) / 10, Math.ceil((top + pad) * 10) / 10]}
                stroke="var(--muted)"
                tick={{ fontSize: 11 }}
                tickLine={false}
                axisLine={false}
                width={44}
                tickFormatter={(v: number) => num(v, metric.digits)}
              />
              {metric.thresholds.map((t) => (
                <ReferenceLine
                  key={t.value}
                  y={t.value}
                  stroke={t.level === "danger" ? "var(--danger)" : "var(--attention)"}
                  strokeDasharray="4 4"
                  label={{ value: t.label, position: t.level === "danger" ? "insideTopLeft" : "insideBottomLeft", fill: "var(--muted)", fontSize: 10 }}
                />
              ))}
              <Tooltip content={<MetricTooltip metric={metric} />} cursor={{ stroke: "var(--muted)", strokeWidth: 1 }} />
              <Line type="monotone" dataKey={metric.key} stroke="var(--accent)" strokeWidth={2} dot={false} activeDot={{ r: 5, fill: "var(--accent)", stroke: "var(--panel)", strokeWidth: 2 }} isAnimationActive={false} />
            </LineChart>
          </ResponsiveContainer>
        </div>
      )}
    </article>
  );
}

// ---------------------------------------------------------------- alerts

function AlertHistory({ s, history }: { s: Snapshot; history: History | null }) {
  const rows = [
    ...s.alerts.map((a) => ({ ...a, active: true })),
    ...(history?.alerts ?? []).map((a) => ({ ...a, active: false })),
  ].slice(0, 25);
  return (
    <Card title="Historique des alertes" icon="qg" extra={<span className="muted small">{s.alerts.length} active(s)</span>}>
      {rows.length ? (
        <div className="table-scroll">
          <table className="alert-table">
            <thead>
              <tr>
                <th>Début</th>
                <th>Niveau</th>
                <th>Alerte</th>
                <th>Fin</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((a) => (
                <tr key={`${a.id}-${a.createdAt}`} className={a.active ? "row-active" : ""}>
                  <td className="mono">{hhmm(a.createdAt)}</td>
                  <td>
                    <span className={`level-tag level-${a.level}`}>{LEVEL_LABEL[a.level]}</span>
                  </td>
                  <td>
                    {a.title}
                    {a.acknowledged && <span className="muted small"> · acquittée</span>}
                  </td>
                  <td className="mono">{a.active ? <b className="tone-attention">en cours</b> : a.resolvedAt ? hhmm(a.resolvedAt) : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="muted">Aucune alerte depuis le démarrage.</p>
      )}
    </Card>
  );
}
