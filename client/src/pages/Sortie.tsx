import { useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../api.ts";
import { ActionButton, Battery, Card, Icon, Reading } from "../components/ui.tsx";
import { distance, hhmm, num, qrxStatusText, TZ } from "../format.ts";
import { useLive } from "../live.tsx";
import type { ActiveOuting, OutingPlan, OutingRequest, PackItem, Snapshot } from "../types.ts";

/**
 * Outing: plan → verify the pack → start → follow → end.
 * The server decides GO / GO_RESERVES / NO_GO; the page makes the decision and
 * the missing items impossible to miss.
 */

const DURATIONS = [1, 2, 4, 8, 24];
const DISTANCES = [2, 5, 10, 20];

const CATEGORY_LABEL: Record<PackItem["category"], string> = {
  eau: "Eau & hydratation",
  nourriture: "Nourriture",
  communication: "Communication",
  securite: "Sécurité",
  protection: "Protection",
  materiel: "Matériel",
};
const CATEGORY_ORDER: PackItem["category"][] = ["eau", "nourriture", "communication", "securite", "protection", "materiel"];

const DECISION = {
  GO: { title: "Sortie possible", cls: "ok" },
  GO_RESERVES: { title: "Sortie possible avec réserves", cls: "attention" },
  NO_GO: { title: "Sortie déconseillée", cls: "danger" },
} as const;

/** Today's date in Namibia, "YYYY-MM-DD". */
function namibDate(offsetDays = 0): string {
  const d = new Date(Date.now() + offsetDays * 86_400_000);
  return new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
}

type Departure = { kind: "now" } | { kind: "at"; day: 0 | 1; time: string };

function departureIso(dep: Departure): string {
  if (dep.kind === "now") return new Date().toISOString();
  return new Date(`${namibDate(dep.day)}T${dep.time}:00+02:00`).toISOString();
}

export default function Sortie() {
  const { snapshot } = useLive();
  const [plan, setPlan] = useState<OutingPlan | null>(null);

  if (!snapshot) return <div className="loading">Connexion au cockpit…</div>;
  if (snapshot.outing) return <ActiveView s={snapshot} outing={snapshot.outing} onEnded={() => setPlan(null)} />;

  return (
    <div className="sortie">
      <PlanForm onPlan={setPlan} />
      {plan && <PlanView key={plan.id} plan={plan} onPlan={setPlan} />}
    </div>
  );
}

// ---------------------------------------------------------------- form

/** Big − / + control: usable with gloves, no keyboard needed. */
function Stepper({
  value,
  onChange,
  steps,
  unit,
  label,
}: {
  value: number;
  onChange: (v: number) => void;
  steps: number[];
  unit: string;
  label: string;
}) {
  const i = steps.findIndex((s) => s >= value);
  const idx = i === -1 ? steps.length - 1 : i;
  return (
    <div className="stepper" role="group" aria-label={label}>
      <button type="button" onClick={() => onChange(steps[Math.max(0, idx - 1)])} disabled={idx === 0} aria-label={`${label} : moins`}>
        −
      </button>
      <output className="stepper-value" aria-live="polite">
        <span>
          {num(value)}
          <small>{unit}</small>
        </span>
      </output>
      <button
        type="button"
        onClick={() => onChange(steps[Math.min(steps.length - 1, steps[idx] === value ? idx + 1 : idx)])}
        disabled={idx === steps.length - 1 && steps[idx] === value}
        aria-label={`${label} : plus`}
      >
        +
      </button>
    </div>
  );
}

const DURATION_STEPS = [0.5, 1, 1.5, 2, 3, 4, 5, 6, 8, 10, 12, 18, 24, 36, 48, 72, 96];
const DISTANCE_STEPS = [0.5, 1, 2, 3, 4, 5, 6, 8, 10, 12, 15, 20, 25, 30, 40, 50, 75, 100];

function PlanForm({ onPlan }: { onPlan: (p: OutingPlan) => void }) {
  const [durationHours, setDuration] = useState(2);
  const [distanceKm, setDistance] = useState(5);
  const [mode, setMode] = useState<OutingRequest["mode"]>("pied");
  const [dep, setDep] = useState<Departure>({ kind: "now" });

  const submit = async () => {
    onPlan(await api.planOuting({ durationHours, distanceKm, mode, departure: departureIso(dep) }));
  };

  return (
    <Card title="Préparer une sortie" icon="sortie">
      <div className="form-grid">
        <fieldset className="field">
          <legend>Durée</legend>
          <Stepper value={durationHours} onChange={setDuration} steps={DURATION_STEPS} unit="h" label="Durée" />
          <div className="presets">
            {DURATIONS.map((d) => (
              <button key={d} type="button" className={`chip ${durationHours === d ? "chip-on" : ""}`} onClick={() => setDuration(d)}>
                {d} h
              </button>
            ))}
          </div>
        </fieldset>

        <fieldset className="field">
          <legend>Distance aller-retour</legend>
          <Stepper value={distanceKm} onChange={setDistance} steps={DISTANCE_STEPS} unit="km" label="Distance" />
          <div className="presets">
            {DISTANCES.map((d) => (
              <button key={d} type="button" className={`chip ${distanceKm === d ? "chip-on" : ""}`} onClick={() => setDistance(d)}>
                {d} km
              </button>
            ))}
          </div>
        </fieldset>

        <fieldset className="field">
          <legend>Mode</legend>
          <div className="segmented">
            <button type="button" className={mode === "pied" ? "seg-on" : ""} onClick={() => setMode("pied")} aria-pressed={mode === "pied"}>
              À pied
            </button>
            <button type="button" className={mode === "qrx16" ? "seg-on" : ""} onClick={() => setMode("qrx16")} aria-pressed={mode === "qrx16"}>
              <Icon name="robot" size={20} /> Avec QrX16
            </button>
          </div>
        </fieldset>

        <fieldset className="field">
          <legend>Départ (heure du Namib)</legend>
          <div className="segmented">
            <button type="button" className={dep.kind === "now" ? "seg-on" : ""} onClick={() => setDep({ kind: "now" })} aria-pressed={dep.kind === "now"}>
              Maintenant
            </button>
            <button
              type="button"
              className={dep.kind === "at" && dep.day === 0 ? "seg-on" : ""}
              onClick={() => setDep({ kind: "at", day: 0, time: dep.kind === "at" ? dep.time : "17:00" })}
            >
              Aujourd'hui
            </button>
            <button
              type="button"
              className={dep.kind === "at" && dep.day === 1 ? "seg-on" : ""}
              onClick={() => setDep({ kind: "at", day: 1, time: dep.kind === "at" ? dep.time : "06:00" })}
            >
              Demain
            </button>
          </div>
          {dep.kind === "at" && (
            <input
              className="time-input"
              type="time"
              value={dep.time}
              onChange={(e) => setDep({ ...dep, time: e.target.value })}
              aria-label="Heure de départ"
            />
          )}
        </fieldset>
      </div>

      <ActionButton variant="primary" className="wide" onClick={submit}>
        Calculer la sortie
      </ActionButton>
    </Card>
  );
}

// ---------------------------------------------------------------- plan

function PlanView({ plan, onPlan }: { plan: OutingPlan; onPlan: (p: OutingPlan) => void }) {
  const [packed, setPacked] = useState<Set<string>>(() => new Set());
  const d = DECISION[plan.decision];
  const c = plan.conditions;
  const total = plan.items.length;
  const allPacked = packed.size === total;
  const toCharge = plan.items.filter((i) => i.needsCharge);

  const toggle = (id: string) =>
    setPacked((p) => {
      const n = new Set(p);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  const useSuggestion = async () => {
    if (!plan.suggestedDeparture) return;
    onPlan(await api.planOuting({ ...plan.request, departure: plan.suggestedDeparture }));
  };

  return (
    <>
      <section className={`decision decision-${d.cls}`} aria-live="polite">
        <span className="decision-tag">{plan.decision === "GO_RESERVES" ? "GO ⚠" : plan.decision.replace("_", " ")}</span>
        <h2>{d.title}</h2>
        <ul>
          {plan.reasons.map((r) => (
            <li key={r}>{r}</li>
          ))}
        </ul>
        {plan.suggestedDeparture && (
          <div className="suggest">
            <span>
              Créneau conseillé : départ à <b>{hhmm(plan.suggestedDeparture)}</b>
            </span>
            <ActionButton onClick={useSuggestion}>Recalculer pour ce créneau</ActionButton>
          </div>
        )}
      </section>

      <Card title="Conditions pendant la sortie" icon="sun">
        <div className="readings readings-small">
          <Reading label="WBGT max" value={num(c.maxWbgt)} unit="°C" tone={c.maxWbgt >= 33 ? "danger" : c.maxWbgt >= 28 ? "attention" : undefined} />
          <Reading label="Temp. max" value={Math.round(c.maxTemp)} unit="°C" />
          <Reading label="Rafales" value={c.maxGusts} unit="km/h" tone={c.maxGusts > 60 ? "danger" : c.maxGusts > 40 ? "attention" : undefined} />
          <Reading label="Orage" value={c.stormRisk ? "Oui" : "Non"} tone={c.stormRisk ? "danger" : undefined} />
          <Reading label="Retour" value={hhmm(plan.returnAt)} sub={c.afterSunset ? "de nuit" : "de jour"} tone={c.afterSunset ? "attention" : undefined} />
        </div>
        <div className="readings readings-small">
          <Reading label="Eau à emporter" value={num(plan.waterLiters)} unit="L" />
          <Reading label="Nourriture" value={plan.foodKcal} unit="kcal" />
          <Reading
            label="Poids total"
            value={num(plan.totalWeightKg)}
            unit="kg"
            tone={plan.request.mode === "pied" && plan.totalWeightKg > 25 ? "attention" : undefined}
            sub={plan.request.mode === "qrx16" ? "porté par QrX16" : "sur le dos"}
          />
        </div>
      </Card>

      <Card
        title="Paquetage"
        icon="check"
        className="packlist"
        extra={
          <span className={`pack-count ${allPacked ? "tone-ok" : ""}`}>
            {packed.size}/{total} vérifiés
          </span>
        }
      >
        {toCharge.length > 0 && (
          <p className="charge-warn">
            À charger avant de partir : {toCharge.map((i) => i.label).join(", ")}.
          </p>
        )}
        {CATEGORY_ORDER.map((cat) => {
          const items = plan.items.filter((i) => i.category === cat);
          if (!items.length) return null;
          return (
            <div key={cat} className="pack-group">
              <h3>{CATEGORY_LABEL[cat]}</h3>
              {items.map((i) => (
                <label key={i.id} className={`pack-item ${packed.has(i.id) ? "packed" : ""} ${i.needsCharge ? "needs-charge" : ""}`}>
                  <input type="checkbox" checked={packed.has(i.id)} onChange={() => toggle(i.id)} />
                  <span className="pack-main">
                    <span className="pack-label">
                      {i.label}
                      {i.quantity && <b> · {i.quantity}</b>}
                    </span>
                    {i.reason && <span className="muted small">{i.reason}</span>}
                  </span>
                  <span className="pack-side">
                    {i.batteryAtEnd !== undefined && (
                      <span className="pack-battery" title="Batterie prévue au retour">
                        <span className="muted small">au retour</span>
                        <Battery value={Math.max(0, i.batteryAtEnd)} />
                        {i.needsCharge && <span className="tag-charge">À charger</span>}
                      </span>
                    )}
                    <span className="muted small">{num(i.weightKg)} kg</span>
                  </span>
                </label>
              ))}
            </div>
          );
        })}

        <ActionButton
          variant={plan.decision === "NO_GO" ? "default" : "ok"}
          className="wide start"
          disabled={!allPacked || plan.decision === "NO_GO"}
          onClick={() => api.startOuting(plan.id, [...packed])}
        >
          {plan.decision === "NO_GO"
            ? "Sortie bloquée"
            : allPacked
              ? "Démarrer la sortie"
              : `Vérifiez encore ${total - packed.size} élément${total - packed.size > 1 ? "s" : ""}`}
        </ActionButton>
      </Card>
    </>
  );
}

// ---------------------------------------------------------------- active outing

function ActiveView({ s, outing, onEnded }: { s: Snapshot; outing: ActiveOuting; onEnded: () => void }) {
  const [message, setMessage] = useState<string | null>(null);
  const req = outing.plan.request;
  const pct = Math.round(outing.progress * 100);
  const returning = outing.phase === "retour";

  const end = async () => {
    const { result } = await api.endOuting();
    if (result === "terminee") onEnded();
    else setMessage("Demi-tour enregistré : la sortie se terminera à votre arrivée au camp.");
  };

  return (
    <div className="sortie">
      <section className={`outing-live ${s.status.level === "danger" ? "outing-danger" : ""}`}>
        <span className="decision-tag">Sortie en cours</span>
        <h2>{returning ? "Retour vers le camp" : "Aller"}</h2>
        <div className="outing-progress">
          <div className="progress big">
            <div className="progress-fill" style={{ width: `${pct}%` }} />
          </div>
          <span className="outing-pct">{pct} %</span>
        </div>
        <div className="readings readings-small">
          <Reading label="Camp" value={distance(s.explorer.distanceToCampM)} sub={`cap ${s.explorer.bearingToCamp}`} />
          <Reading label="Prévu" value={`${num(req.distanceKm)} km`} sub={`${num(req.durationHours)} h · ${req.mode === "qrx16" ? "avec QrX16" : "à pied"}`} />
          <Reading label="Eau emportée" value={num(outing.plan.waterLiters)} unit="L" />
          <Reading label="Départ" value={hhmm(outing.startedAt)} />
        </div>
        {req.mode === "qrx16" && <p className="small">QrX16 : {qrxStatusText(s)} · batterie {s.qrx16.battery} %</p>}
        {s.status.level !== "ok" && s.status.level !== "info" && (
          <p className="outing-alert">
            <b>{s.status.headline}</b> — {s.status.action}
          </p>
        )}
      </section>

      <div className="btn-stack">
        <ActionButton variant="primary" className="wide" onClick={() => api.drink(0.5)}>
          <Icon name="water" size={22} /> J'ai bu 0,5 L
        </ActionButton>
        <ActionButton className="wide" onClick={end} disabled={returning && s.explorer.distanceToCampM >= 30}>
          {s.explorer.distanceToCampM < 30 ? "Fin de sortie" : returning ? "Retour en cours…" : "Interrompre et rentrer"}
        </ActionButton>
        <ActionButton variant="danger" className="wide sos" onClick={api.returnQrx} disabled={s.qrx16.status === "retour_camp"}>
          <Icon name="home" size={24} /> RETOUR D'URGENCE AVEC QrX16
        </ActionButton>
        <Link to="/carte" className="btn btn-ghost">
          Voir sur la carte
        </Link>
      </div>
      {message && <p className="muted">{message}</p>}
    </div>
  );
}
