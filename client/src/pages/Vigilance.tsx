import { useCallback, useEffect, useRef, useState } from "react";
import { CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { api } from "../api.ts";
import { Card, Icon } from "../components/ui.tsx";
import { dayTime, hhmm } from "../format.ts";
import { useLive } from "../live.tsx";
import { PvtEngine, type PvtView, TEST_MS } from "../pvt.ts";
import type { VigilanceResult } from "../types.ts";

/** Vigilance page: the 1-minute reaction test (engine in pvt.ts), result, history. */

type Stage = "intro" | "running" | "sending" | "result";

export default function Vigilance() {
  const [history, setHistory] = useState<VigilanceResult[]>([]);
  const [stage, setStage] = useState<Stage>("intro");
  const [view, setView] = useState<PvtView | null>(null);
  const [result, setResult] = useState<VigilanceResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const engine = useRef<PvtEngine | null>(null);

  const loadHistory = useCallback(async () => {
    try {
      const h = await api.history();
      setHistory(h.vigilance);
    } catch {
      /* chart stays empty; the test still works */
    }
  }, []);
  useEffect(() => {
    void loadHistory();
    return () => engine.current?.stop();
  }, [loadHistory]);

  const start = () => {
    engine.current?.stop();
    setResult(null);
    setError(null);
    setStage("running");
    engine.current = new PvtEngine(setView, async (rts, falseStarts) => {
      setStage("sending");
      try {
        setResult(await api.vigilance(rts, falseStarts));
        await loadHistory();
      } catch (err) {
        setError((err as Error).message);
      }
      setStage("result");
    });
    engine.current.start();
  };

  // Space / Enter while the test runs.
  useEffect(() => {
    if (stage !== "running") return;
    const onKey = (e: KeyboardEvent) => {
      if (e.code === "Space" || e.code === "Enter") {
        e.preventDefault();
        if (!e.repeat) engine.current?.press();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [stage]);

  const real = history.filter((h) => !h.simulated);
  const baseline = result?.baselineMs ?? history[history.length - 1]?.baselineMs ?? 290;

  if ((stage === "running" || stage === "sending") && view) {
    const phase = stage === "sending" ? "sending" : view.phase;
    const feedback = view.feedback;
    const remaining = view.remainingMs;
    const stats = view;
    const counter = view.counter;
    return (
      <div className="pvt-run">
        <div className="pvt-top">
          <span>{Math.ceil(remaining / 1000)} s</span>
          <div className="progress">
            <div className="progress-fill" style={{ width: `${100 - (remaining / TEST_MS) * 100}%` }} />
          </div>
          <span>
            {stats.count} rép. · {stats.falseStarts} faux départ{stats.falseStarts > 1 ? "s" : ""}
          </span>
        </div>
        <button
          type="button"
          className={`pvt-pad pvt-${phase} ${feedback ? `pvt-fb-${feedback.kind}` : ""}`}
          onPointerDown={(e) => {
            e.preventDefault();
            engine.current?.press();
          }}
          aria-live="assertive"
        >
          {phase === "wait" && <span className="pvt-hint">Attendez le signal…</span>}
          {phase === "go" && <span className="pvt-counter">{counter}</span>}
          {phase === "feedback" && feedback && <span className="pvt-feedback">{feedback.text}</span>}
          {phase === "sending" && <span className="pvt-hint">Analyse…</span>}
        </button>
        <p className="muted small center">Touchez la zone (ou Espace) dès que le compteur apparaît.</p>
      </div>
    );
  }

  return (
    <div className="vigilance">
      {stage === "result" && (result ? <ResultCard r={result} /> : <p className="action-error">{error}</p>)}

      <WatchCard />

      <Card title="Test de vigilance" icon="vigilance">
        <p>
          Pendant <b>1 minute</b>, un compteur apparaît à des moments imprévisibles. Touchez l'écran (ou la touche Espace) <b>le plus vite
          possible</b>. N'anticipez pas : toucher avant le signal compte comme un faux départ.
        </p>
        <p className="muted small">
          Votre référence personnelle : <b>{baseline} ms</b>. Le test est jugé dégradé si la médiane dépasse la référence de 20 %, avec 2
          réponses de plus de 500 ms, ou 3 faux départs.
        </p>
        <button type="button" className="btn btn-primary pvt-start" onClick={start}>
          <Icon name="vigilance" size={26} /> {stage === "result" ? "Refaire le test" : "Commencer le test"}
        </button>
      </Card>

      <Card title="Temps de réaction médian (ms)" icon="qg" extra={<span className="muted small">{real.length} tests réels</span>}>
        <VigilanceChart history={history} baseline={baseline} />
        <HistoryTable history={history} />
      </Card>
    </div>
  );
}

// ---------------------------------------------------------------- result

function ResultCard({ r }: { r: VigilanceResult }) {
  const delta = Math.round(((r.medianMs - r.baselineMs) / r.baselineMs) * 100);
  return (
    <section className={`decision decision-${r.degraded ? "attention" : "ok"}`} aria-live="polite">
      <span className="decision-tag">{r.degraded ? "VIGILANCE DÉGRADÉE" : "VIGILANCE NORMALE"}</span>
      <div className="pvt-result">
        <span className="pvt-median">
          {r.medianMs}
          <small> ms</small>
        </span>
        <span>
          médiane · référence {r.baselineMs} ms ({delta >= 0 ? "+" : ""}
          {delta} %)
        </span>
      </div>
      <ul>
        <li>{r.count} réponses, moyenne {r.meanMs} ms</li>
        <li>
          {r.lapses} décrochage{r.lapses > 1 ? "s" : ""} (&gt; 500 ms) · {r.falseStarts} faux départ{r.falseStarts > 1 ? "s" : ""}
        </li>
        <li>
          {r.degraded
            ? "Évitez les décisions risquées et les manipulations délicates. Reposez-vous, buvez, puis refaites le test."
            : "Vous êtes en pleine possession de vos moyens. Résultat envoyé au QG."}
        </li>
      </ul>
    </section>
  );
}

// ---------------------------------------------------------------- chart & table

/** Plot ceiling: one unanswered test (5 000 ms) must not flatten the whole curve. */
const PLOT_CAP_MS = 900;

interface Point {
  at: string;
  label: string;
  median: number;
  plot: number;
  degraded: boolean;
  simulated: boolean;
  lapses: number;
}

/** Degraded results: red diamond (shape + colour); normal: sand dot. */
function Dot(props: { cx?: number; cy?: number; payload?: Point }) {
  const { cx, cy, payload } = props;
  if (cx === undefined || cy === undefined || !payload) return null;
  if (payload.degraded) {
    return (
      <path
        d={`M${cx},${cy - 7} L${cx + 7},${cy} L${cx},${cy + 7} L${cx - 7},${cy} Z`}
        fill={payload.simulated ? "var(--panel)" : "var(--danger)"}
        stroke="var(--danger)"
        strokeWidth={2}
      />
    );
  }
  return <circle cx={cx} cy={cy} r={4.5} fill="var(--accent)" stroke="var(--panel)" strokeWidth={2} />;
}

function ChartTooltip({ active, payload }: { active?: boolean; payload?: { payload: Point }[] }) {
  const p = active ? payload?.[0]?.payload : undefined;
  if (!p) return null;
  return (
    <div className="chart-tip">
      <b>{p.median} ms</b>
      <span>{p.label}</span>
      <span className={p.degraded ? "tone-danger" : "tone-ok"}>
        {p.degraded ? "◆ Dégradé" : "● Normal"} · {p.lapses} décrochage{p.lapses > 1 ? "s" : ""}
      </span>
      {p.simulated && <span className="muted">Injecté par le scénario de démo</span>}
    </div>
  );
}

export function VigilanceChart({ history, baseline }: { history: VigilanceResult[]; baseline: number }) {
  if (history.length < 2) return <p className="muted">Pas encore assez de tests pour une courbe.</p>;
  const data: Point[] = history.map((h) => ({
    at: h.at,
    label: dayTime(h.at),
    median: h.medianMs,
    plot: Math.min(h.medianMs, PLOT_CAP_MS),
    degraded: h.degraded,
    simulated: !!h.simulated,
    lapses: h.lapses,
  }));
  const max = Math.max(...data.map((d) => d.plot), baseline * 1.2);
  const capped = data.some((d) => d.median > PLOT_CAP_MS);
  return (
    <div className="chart" role="img" aria-label="Évolution du temps de réaction médian. Le tableau ci-dessous donne les valeurs.">
      <ResponsiveContainer width="100%" height={220}>
        <LineChart data={data} margin={{ top: 12, right: 16, bottom: 4, left: -12 }}>
          <CartesianGrid stroke="var(--line)" strokeOpacity={0.5} vertical={false} />
          <XAxis dataKey="at" tickFormatter={(v: string) => dayTime(v).replace(/,? dd:dd$/, "")} stroke="var(--muted)" tick={{ fontSize: 12 }} tickLine={false} axisLine={false} minTickGap={24} />
          <YAxis domain={[200, Math.ceil((max + 40) / 50) * 50]} stroke="var(--muted)" tick={{ fontSize: 12 }} tickLine={false} axisLine={false} width={48} />
          <ReferenceLine
            y={Math.round(baseline * 1.2)}
            stroke="var(--attention)"
            strokeDasharray="4 4"
            label={{ value: "seuil +20 %", position: "insideTopRight", fill: "var(--muted)", fontSize: 11 }}
          />
          <ReferenceLine
            y={baseline}
            stroke="var(--muted)"
            strokeDasharray="6 4"
            label={{ value: `référence ${baseline}`, position: "insideBottomRight", fill: "var(--muted)", fontSize: 11 }}
          />
          <Tooltip content={<ChartTooltip />} cursor={{ stroke: "var(--muted)", strokeWidth: 1 }} />
          <Line type="monotone" dataKey="plot" stroke="var(--accent)" strokeWidth={2} dot={<Dot />} activeDot={{ r: 7, fill: "var(--accent)", stroke: "var(--panel)", strokeWidth: 2 }} isAnimationActive={false} />
        </LineChart>
      </ResponsiveContainer>
      {capped && <p className="muted small">Les tests au-delà de {PLOT_CAP_MS} ms sont affichés en haut du graphique (valeur exacte au survol).</p>}
    </div>
  );
}

function HistoryTable({ history }: { history: VigilanceResult[] }) {
  const rows = [...history].reverse().slice(0, 8);
  return (
    <details className="table-view">
      <summary>Voir les derniers résultats (tableau)</summary>
      <table>
        <thead>
          <tr>
            <th>Quand</th>
            <th>Médiane</th>
            <th>Décroch.</th>
            <th>Faux dép.</th>
            <th>État</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((h) => (
            <tr key={h.at}>
              <td>{dayTime(h.at)}</td>
              <td className="mono">{h.medianMs} ms</td>
              <td className="mono">{h.lapses}</td>
              <td className="mono">{h.falseStarts}</td>
              <td className={h.degraded ? "tone-danger" : "tone-ok"}>
                {h.degraded ? "◆ Dégradé" : "● Normal"}
                {h.simulated ? " (démo)" : ""}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </details>
  );
}

/** The mandatory test schedule: every 3 h while awake, escalation when ignored. */
function WatchCard() {
  const { snapshot } = useLive();
  if (!snapshot) return null;
  const w = snapshot.watch;
  const tone = w.stage >= 3 ? "danger" : w.stage === 2 ? "attention" : w.stage === 1 ? "info" : "ok";
  return (
    <section className={`watch watch-${tone}`}>
      <Icon name={w.sleeping ? "moon" : "alert"} size={26} />
      <div>
        <b>
          {w.sleeping
            ? "Mode sommeil : pas de test jusqu'à 6 h"
            : w.stage === 0
              ? `Prochain test obligatoire à ${hhmm(w.dueAt)}`
              : w.stage === 4
                ? "Hélicoptère envoyé : aucune réponse"
                : "Test obligatoire à faire maintenant"}
        </b>
        <span className="muted small">
          {w.sleeping
            ? "La montre surveille le cœur pendant la nuit."
            : w.stage >= 1 && w.stage <= 3
              ? `Sans aucune réponse dans ${w.minutesToDispatch} min, l'hélicoptère sera envoyé.`
              : "Un test toutes les 3 h. Sans réponse pendant 45 min, le QG envoie l'hélicoptère."}
        </span>
      </div>
    </section>
  );
}
