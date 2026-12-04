import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api, type MissionsResponse } from "../api.ts";
import { ActionButton, Battery, Card, Icon } from "../components/ui.tsx";
import { ago, hhmm } from "../format.ts";
import { useLive } from "../live.tsx";
import type { ChargeTask, MissionTaskView, Snapshot } from "../types.ts";

/** Mission protocols: what is due, how to do it, proof it was done. */

const CATEGORY: Record<MissionTaskView["category"], string> = {
  sante: "Santé",
  energie: "Énergie",
  robots: "Robots",
  camp: "Camp",
  communication: "Communication",
  survie: "Survie",
};

const STATUS: Record<MissionTaskView["status"], string> = {
  en_retard: "En retard",
  bientot: "Bientôt",
  ok: "À jour",
};

function duration(ms: number): string {
  const min = Math.round(Math.abs(ms) / 60_000);
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  if (h < 48) return `${h} h${min % 60 ? ` ${String(min % 60).padStart(2, "0")}` : ""}`;
  return `${Math.round(h / 24)} j`;
}

function dueText(t: MissionTaskView, now: number): string {
  const ms = new Date(t.dueAt).getTime() - now;
  return ms < 0 ? `En retard de ${duration(ms)}` : `À faire dans ${duration(ms)}`;
}

export default function Missions() {
  const [data, setData] = useState<MissionsResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const { snapshot } = useLive();
  const overdueLive = snapshot?.missions.overdue;

  const load = useCallback(async () => {
    try {
      setData(await api.missions());
      setError(null);
    } catch (err) {
      setError((err as Error).message);
    }
  }, []);

  // Reload on mount, every 30 s, and when the live overdue count changes.
  useEffect(() => {
    void load();
    const t = window.setInterval(load, 30_000);
    return () => window.clearInterval(t);
  }, [load]);
  useEffect(() => {
    if (overdueLive !== undefined) void load();
  }, [overdueLive, load]);

  if (!data) return <div className="loading">{error ?? "Chargement des missions…"}</div>;

  const now = snapshot ? new Date(snapshot.serverTime).getTime() : new Date(data.tasks[0]?.dueAt ?? 0).getTime();
  const charge = snapshot?.charge ?? [];
  const late = data.tasks.filter((t) => t.status === "en_retard").length + charge.filter((c) => c.status === "en_retard").length;
  const soon = data.tasks.filter((t) => t.status === "bientot").length + charge.filter((c) => c.status === "bientot").length;
  const recurringOk = data.tasks.filter((t) => t.status === "ok").length;
  const tone = data.compliance >= 90 ? "ok" : data.compliance >= 70 ? "attention" : "danger";

  return (
    <div className="missions">
      <section className={`mission-summary summary-${tone}`}>
        <div className="compliance">
          <span className="compliance-value">{data.compliance}%</span>
          <span className="compliance-label">protocoles à jour</span>
        </div>
        <div className="summary-counts">
          <span className="count count-late">
            <b>{late}</b> en retard
          </span>
          <span className="count count-soon">
            <b>{soon}</b> bientôt
          </span>
          <span className="count">
            <b>{recurringOk}</b> à jour
          </span>
        </div>
      </section>

      {snapshot && <ChargeSection snapshot={snapshot} tasks={charge} />}

      <section className="task-list" aria-label="Tâches de la mission">
        {data.tasks.map((t) => (
          <TaskCard
            key={t.id}
            task={t}
            now={now}
            expanded={open === t.id}
            onToggle={() => setOpen(open === t.id ? null : t.id)}
            onDone={async (note) => {
              await api.completeMission(t.id, note);
              setOpen(null);
              await load();
            }}
          />
        ))}
      </section>

      <Card title="Journal des tâches" icon="missions" className="task-log">
        {data.log.length ? (
          <ul className="log">
            {data.log.slice(0, 15).map((e) => (
              <li key={`${e.taskId}-${e.doneAt}`}>
                <span className="log-time">{hhmm(e.doneAt)}</span>
                <span>
                  {e.title}
                  {e.note && <span className="muted"> — {e.note}</span>}
                </span>
                <span className="muted small">{ago(e.doneAt, now)}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="muted">Aucune tâche validée depuis le début de l'enregistrement.</p>
        )}
      </Card>
    </div>
  );
}

function TaskCard({
  task: t,
  now,
  expanded,
  onToggle,
  onDone,
}: {
  task: MissionTaskView;
  now: number;
  expanded: boolean;
  onToggle: () => void;
  onDone: (note?: string) => Promise<void>;
}) {
  const [checked, setChecked] = useState<boolean[]>(() => t.protocol.map(() => false));
  const [note, setNote] = useState("");
  const allChecked = checked.every(Boolean);
  const doneSteps = checked.filter(Boolean).length;

  return (
    <article className={`task task-${t.status} ${expanded ? "task-open" : ""}`}>
      <button type="button" className="task-head" onClick={onToggle} aria-expanded={expanded}>
        <span className={`badge badge-${t.status}`}>{STATUS[t.status]}</span>
        <span className="task-title">{t.title}</span>
        <span className="task-meta">
          <b>{dueText(t, now)}</b>
          <span className="muted">
            {CATEGORY[t.category]} · toutes les {t.intervalHours} h · {t.durationMin} min · fait {ago(t.lastDoneAt, now)}
          </span>
        </span>
        <span className="chevron" aria-hidden="true">
          {expanded ? "▴" : "▾"}
        </span>
      </button>

      {expanded && (
        <div className="task-body">
          <ol className="protocol">
            {t.protocol.map((step, i) => (
              <li key={step}>
                <label className={checked[i] ? "step-done" : ""}>
                  <input
                    type="checkbox"
                    checked={checked[i]}
                    onChange={() => setChecked((c) => c.map((x, j) => (j === i ? !x : x)))}
                  />
                  <span>{step}</span>
                </label>
              </li>
            ))}
          </ol>
          {t.id === "test-vigilance" && (
            <Link to="/vigilance" className="btn btn-ghost">
              Ouvrir le test de vigilance
            </Link>
          )}
          <label className="note">
            <span className="muted small">Note (facultatif)</span>
            <input
              type="text"
              maxLength={500}
              value={note}
              placeholder="Ex. : RAS, pale fissurée, 12 L ajoutés…"
              onChange={(e) => setNote(e.target.value)}
            />
          </label>
          <div className="task-actions">
            <span className="muted small">
              {doneSteps}/{t.protocol.length} étapes cochées
            </span>
            <ActionButton
              variant={allChecked ? "ok" : "primary"}
              onClick={() => onDone(note.trim() || undefined)}
              title={allChecked ? undefined : "Vous pouvez valider même si toutes les étapes ne sont pas cochées"}
            >
              <Icon name="check" size={22} /> Fait
            </ActionButton>
          </div>
        </div>
      )}
    </article>
  );
}

const CHARGE_STATUS: Record<ChargeTask["status"], string> = {
  en_retard: "Urgent",
  bientot: "À charger",
  en_charge: "En charge",
};

/** Simulated minutes → "45 min" / "2 h 10". */
function eta(min: number): string {
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  return `${h} h${min % 60 ? ` ${String(min % 60).padStart(2, "0")}` : ""}`;
}

/** Live "charge this device" tasks: generated by the server from battery levels. */
function ChargeSection({ snapshot: s, tasks }: { snapshot: Snapshot; tasks: ChargeTask[] }) {
  const away = s.explorer.onOuting;
  const waiting = tasks.filter((t) => t.status !== "en_charge").length;
  const night = s.camp.solarOutputW <= 300;
  return (
    <section className="charge" aria-label="Recharge des équipements">
      <header className="charge-head">
        <h2>
          <Icon name="bolt" size={20} /> Recharge des équipements
        </h2>
        {waiting > 1 && !away && (
          <ActionButton variant="primary" onClick={api.chargeAll}>
            <Icon name="bolt" size={20} /> Tout mettre en charge
          </ActionButton>
        )}
      </header>
      {tasks.length === 0 ? (
        <p className="charge-empty">
          <Icon name="ok" size={20} /> Tous les équipements sont chargés à plus de 50 %.
        </p>
      ) : (
        <>
          <p className="muted small">
            {away
              ? "En sortie : branchez l'appareil sur la batterie externe, ou rentrez au camp pour le charger."
              : night
                ? "Nuit : charge lente sur la batterie du camp (éolienne). Plus rapide au soleil."
                : "Soleil : charge rapide sur les panneaux solaires."}
          </p>
          <ul className="charge-list">
            {tasks.map((t) => (
              <li key={t.deviceId} className={`charge-item task-${t.status === "en_charge" ? "ok" : t.status}`}>
                <span className={`badge badge-${t.status === "en_charge" ? "charging" : t.status}`}>{CHARGE_STATUS[t.status]}</span>
                <span className="charge-name">
                  Charger : {t.name}
                  {t.critical && <span className="crit">vital</span>}
                  <span className="muted small">
                    {t.status === "en_charge" ? `Pleine dans ≈ ${eta(t.etaMin)}` : t.status === "en_retard" ? "Batterie presque vide" : "Batterie sous 50 %"}
                  </span>
                </span>
                <Battery value={t.battery} />
                {t.status === "en_charge" ? (
                  <ActionButton variant="ghost" onClick={() => api.unplugDevice(t.deviceId)}>
                    Débrancher
                  </ActionButton>
                ) : (
                  <ActionButton variant={t.status === "en_retard" ? "danger" : "primary"} disabled={away} onClick={() => api.chargeDevice(t.deviceId)}>
                    <Icon name="bolt" size={20} /> Mettre en charge
                  </ActionButton>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
