import express, { type NextFunction, type Request, type Response } from "express";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { attachAlerts, type AlertBook } from "./alerts.js";
import { PORT, TICK_MS } from "./config.js";
import { viewTasks } from "./missions.js";
import { PlanRegistry, planOuting } from "./outing.js";
import {
  Auth,
  clientIp,
  only,
  RateLimiter,
  rateLimit,
  readCookie,
  requireAuth,
  sameOrigin,
  securityHeaders,
  SESSION_COOKIE,
  SESSION_TTL_MS,
  sessionCookie,
  sessionOf,
} from "./security.js";
import { CyberError, Simulation } from "./simulation.js";
import { NAMIB_SNAKES } from "./snakes.js";
import { Store } from "./store.js";
import type { OutingRequest, ScenarioName } from "./types.js";
import { scoreVigilance } from "./vigilance.js";

/** HTTP API + Server-Sent Events for the NAMIB Cockpit. */

const SCENARIOS: ScenarioName[] = ["normal", "canicule", "serpent", "epuisement", "immobile", "tempete", "sans_reponse", "piratage"];

class BadRequest extends Error {}

// ---- minimal input validation (no dependency)
function num(body: Record<string, unknown>, key: string, min: number, max: number): number {
  const v = body[key];
  if (typeof v !== "number" || !Number.isFinite(v) || v < min || v > max) {
    throw new BadRequest(`« ${key} » doit être un nombre entre ${min} et ${max}.`);
  }
  return v;
}
function str(body: Record<string, unknown>, key: string, maxLen: number, optional = false): string | undefined {
  const v = body[key];
  if (v === undefined && optional) return undefined;
  if (typeof v !== "string" || v.length === 0 || v.length > maxLen) {
    throw new BadRequest(`« ${key} » doit être un texte de 1 à ${maxLen} caractères.`);
  }
  return v;
}
function bodyOf(req: Request): Record<string, unknown> {
  const b: unknown = req.body;
  return typeof b === "object" && b !== null && !Array.isArray(b) ? (b as Record<string, unknown>) : {};
}

export interface AppOptions {
  auth?: Auth;
  production?: boolean;
  /** Demo scenario panel (QG only). Disable in production with DEMO_SCENARIOS=off. */
  scenarios?: boolean;
}

export function createApp(sim: Simulation, alerts: AlertBook, opts: AppOptions = {}) {
  const app = express();
  const plans = new PlanRegistry();
  const store = sim.store;
  const production = opts.production ?? process.env.NODE_ENV === "production";
  const auth = opts.auth ?? new Auth();
  const scenariosOn = opts.scenarios ?? process.env.DEMO_SCENARIOS !== "off";
  const E = only("explorateur");
  const Q = only("qg");
  const EQ = only("explorateur", "qg");

  app.disable("x-powered-by");
  // Behind a reverse proxy (Render...), trust it for the client IP and HTTPS.
  if (process.env.TRUST_PROXY) app.set("trust proxy", Number(process.env.TRUST_PROXY) || 1);
  app.use(securityHeaders(production));
  // No CORS: the API is only for our own pages (same origin, through the Vite proxy in dev).
  app.use("/api", rateLimit(new RateLimiter(300, 60_000)));
  app.use("/api", sameOrigin());
  app.use(express.json({ limit: "20kb" }));

  // ---------------------------------------------------------------- authentication
  // No password (team decision): choosing a role opens a session for that role.
  app.post("/api/login", (req, res) => {
    const b = bodyOf(req);
    const result = auth.login(typeof b.username === "string" ? b.username.slice(0, 32) : "");
    if (!result) return res.status(400).json({ error: "Rôle inconnu : « explorateur » ou « qg »." });
    sim.log(`Session : ${result.session.role === "qg" ? "Star Command (QG)" : "explorateur"}`);
    res.set("Set-Cookie", sessionCookie(result.token, SESSION_TTL_MS, production));
    res.json({ username: result.session.username, role: result.session.role, scenarios: scenariosOn });
  });

  app.post("/api/logout", (req, res) => {
    auth.logout(readCookie(req, SESSION_COOKIE));
    res.set("Set-Cookie", sessionCookie("", 0, production));
    res.json({ ok: true });
  });

  // Everything else under /api needs a session (unknown routes too: no route discovery).
  app.use("/api", requireAuth(auth));

  app.get("/api/me", (_req, res) => {
    const s = sessionOf(res);
    res.json({ username: s.username, role: s.role, scenarios: scenariosOn });
  });

  // Only the explorer's own actions prove he is conscious (not Star Command's).
  app.use((req, res, next) => {
    if (req.method === "POST" && sessionOf(res).role === "explorateur") sim.touch();
    next();
  });

  // ---------------------------------------------------------------- read
  app.get("/api/state", (_req, res) => {
    res.json(sim.snapshot());
  });

  const streams = new Map<string, number>();
  app.get("/api/stream", (req, res) => {
    const token = readCookie(req, SESSION_COOKIE) ?? "";
    const total = [...streams.values()].reduce((a, b) => a + b, 0);
    if ((streams.get(token) ?? 0) >= 4 || total >= 200) return res.status(429).json({ error: "Trop de flux ouverts." });
    streams.set(token, (streams.get(token) ?? 0) + 1);
    res.set({
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    });
    res.flushHeaders();
    let timer: NodeJS.Timeout | undefined;
    const send = () => {
      // Session expired or logged out: close the stream.
      if (!auth.get(token)) {
        clearInterval(timer);
        res.end();
        return;
      }
      res.write(`data: ${JSON.stringify(sim.snapshot())}\n\n`);
    };
    send();
    timer = setInterval(send, TICK_MS);
    req.on("close", () => {
      clearInterval(timer);
      const n = (streams.get(token) ?? 1) - 1;
      if (n > 0) streams.set(token, n);
      else streams.delete(token);
    });
  });

  app.get("/api/history", (_req, res) => {
    res.json({
      vitals: sim.vitalsHistory,
      alerts: sim.alertHistory,
      events: sim.events,
      vigilance: store.vigilance,
      drinks: store.drinkLog.slice(0, 50),
    });
  });

  app.get("/api/missions", (_req, res) => {
    const now = new Date();
    res.json({ tasks: viewTasks(store.tasks, now), log: store.taskLog.slice(0, 50), compliance: sim.snapshot(now).missions.compliance });
  });

  app.get("/api/snakes", (_req, res) => {
    res.json(NAMIB_SNAKES);
  });

  // ---------------------------------------------------------------- explorer
  app.post("/api/alerts/:id/ack", EQ, (req, res) => {
    const id = String(req.params.id);
    if (!alerts.ack(id)) return res.status(404).json({ error: "Alerte inconnue ou déjà résolue." });
    sim.alerts = alerts.list();
    sim.log(`Alerte acquittée : ${id}`);
    res.json({ ok: true });
  });

  app.post("/api/explorer/checkin", E, (_req, res) => {
    sim.checkin();
    sim.step(new Date());
    res.json({ ok: true });
  });

  app.post("/api/explorer/drink", E, (req, res) => {
    const liters = num(bodyOf(req), "liters", 0.05, 3);
    sim.drink(liters);
    res.json({ ok: true, dehydration: sim.vitals.dehydration });
  });

  app.post("/api/missions/:id/complete", E, (req, res) => {
    const note = str(bodyOf(req), "note", 500, true);
    const entry = store.completeTask(String(req.params.id), note);
    if (!entry) return res.status(404).json({ error: "Tâche inconnue." });
    sim.log(`Tâche réalisée : ${entry.title}`);
    res.json(entry);
  });

  // ---------------------------------------------------------------- outing
  app.post("/api/outing/plan", EQ, (req, res) => {
    const b = bodyOf(req);
    const mode = b.mode;
    if (mode !== "pied" && mode !== "qrx16") throw new BadRequest("« mode » doit être « pied » ou « qrx16 ».");
    const departure = str(b, "departure", 40)!;
    const t = Date.parse(departure);
    const now = Date.now();
    if (Number.isNaN(t) || t < now - 3600_000 || t > now + 3 * 86_400_000) {
      throw new BadRequest("« departure » doit être une date dans les 3 prochains jours.");
    }
    const request: OutingRequest = {
      durationHours: num(b, "durationHours", 0.5, 96),
      distanceKm: num(b, "distanceKm", 0.1, 200),
      mode,
      departure: new Date(t).toISOString(),
    };
    const plan = planOuting(request, {
      now: new Date(),
      weather: sim.weather,
      vitals: sim.vitals,
      devices: sim.devices,
      qrx16: sim.qrx16,
      lastVigilance: store.vigilance[store.vigilance.length - 1] ?? null,
    });
    plans.add(plan);
    res.json(plan);
  });

  app.post("/api/outing/start", E, (req, res) => {
    const b = bodyOf(req);
    const plan = plans.get(str(b, "planId", 100)!);
    if (!plan) return res.status(404).json({ error: "Plan inconnu ou expiré : recalculez la sortie." });
    const packed = b.packedItemIds;
    if (!Array.isArray(packed) || packed.length > 100 || !packed.every((x) => typeof x === "string")) {
      throw new BadRequest("« packedItemIds » doit être une liste d'identifiants.");
    }
    const problem = plans.checkStart(plan, packed);
    if (problem) return res.status(409).json({ error: problem });
    if (sim.outing) return res.status(409).json({ error: "Une sortie est déjà en cours." });
    res.json(sim.startOuting(plan));
  });

  app.post("/api/outing/end", E, (_req, res) => {
    if (!sim.outing) return res.status(409).json({ error: "Aucune sortie en cours." });
    res.json({ result: sim.endOuting() });
  });

  // ---------------------------------------------------------------- vigilance
  app.post("/api/vigilance", E, (req, res) => {
    const b = bodyOf(req);
    const rts = b.reactionTimes;
    if (!Array.isArray(rts) || rts.length > 200 || !rts.every((x) => typeof x === "number")) {
      throw new BadRequest("« reactionTimes » doit être une liste de nombres (ms).");
    }
    const falseStarts = num(b, "falseStarts", 0, 200);
    const real = store.vigilance.filter((v) => !v.simulated);
    let result;
    try {
      result = scoreVigilance(rts, falseStarts, real);
    } catch (err) {
      throw new BadRequest((err as Error).message);
    }
    store.addVigilance(result);
    store.completeTask("test-vigilance", `Médiane ${result.medianMs} ms`);
    sim.rescue.testDone();
    sim.log(`Test de vigilance : médiane ${result.medianMs} ms${result.degraded ? " (dégradé)" : ""}`);
    sim.step(new Date());
    res.json(result);
  });

  // ---------------------------------------------------------------- evacuation
  app.post("/api/evacuation", EQ, (req, res) => {
    const reason = bodyOf(req).reason ?? "sos";
    if (reason !== "sos" && reason !== "morsure") throw new BadRequest("« reason » doit être « sos » ou « morsure ».");
    if (sim.rescue.evac && sim.rescue.evac.phase !== "terminee") {
      return res.status(409).json({ error: "Une évacuation est déjà en cours." });
    }
    const evac = sim.rescue.request(reason, sim.context(new Date()));
    sim.step(new Date());
    res.json(evac);
  });

  app.post("/api/evacuation/cancel", E, (_req, res) => {
    try {
      sim.rescue.cancel(new Date());
    } catch (err) {
      return res.status(409).json({ error: (err as Error).message });
    }
    sim.step(new Date());
    res.json({ ok: true });
  });

  // ---------------------------------------------------------------- cyber incident (Star Command)
  app.post("/api/cyber/recover", Q, (req, res) => {
    const code = str(bodyOf(req), "code", 32) as string;
    try {
      const result = sim.recoverQrx(code, new Date(), `${sessionOf(res).username}@${clientIp(req)}`);
      sim.step(new Date());
      if (!result.ok) return res.status(422).json({ error: "Code de reprise incorrect." });
      res.json({ ok: true });
    } catch (err) {
      if (!(err instanceof CyberError)) throw err;
      if (err.retryAfterS) res.set("Retry-After", String(err.retryAfterS));
      res.status(err.status).json({ error: err.message });
    }
  });

  // ---------------------------------------------------------------- devices
  app.post("/api/devices/charge-all", E, (_req, res) => {
    const plugged = sim.chargeDevices("all");
    if (!plugged.length) return res.status(409).json({ error: "Aucun équipement à mettre en charge." });
    sim.step(new Date());
    res.json({ charging: plugged.map((d) => d.id) });
  });

  app.post("/api/devices/:id/charge", E, (req, res) => {
    const id = String(req.params.id);
    const device = sim.devices.find((d) => d.id === id);
    if (!device) return res.status(404).json({ error: "Équipement inconnu." });
    if (device.charging) return res.status(409).json({ error: `${device.name} est déjà en charge.` });
    if (device.battery >= 100) return res.status(409).json({ error: `${device.name} est déjà chargé.` });
    sim.chargeDevices([id]);
    sim.step(new Date());
    res.json({ charging: [id] });
  });

  app.post("/api/devices/:id/unplug", E, (req, res) => {
    if (!sim.unplugDevice(String(req.params.id))) return res.status(409).json({ error: "Cet équipement n'est pas en charge." });
    res.json({ ok: true });
  });

  // ---------------------------------------------------------------- robots & demo
  app.post("/api/robots/qrx16/recall", EQ, (_req, res) => {
    sim.recallQrx();
    res.json({ ...sim.qrx16, battery: Math.round(sim.qrx16.battery) });
  });

  app.post("/api/robots/qrx16/return", EQ, (_req, res) => {
    sim.returnQrx();
    res.json({ ...sim.qrx16, battery: Math.round(sim.qrx16.battery) });
  });

  app.post("/api/scenario", Q, (req, res) => {
    if (!scenariosOn) return res.status(403).json({ error: "Scénarios de démonstration désactivés sur ce serveur." });
    const name = bodyOf(req).name;
    if (!SCENARIOS.includes(name as ScenarioName)) {
      throw new BadRequest(`Scénario inconnu. Valeurs : ${SCENARIOS.join(", ")}.`);
    }
    sim.setScenario(name as ScenarioName);
    res.json({ scenario: sim.scenario });
  });

  app.use("/api", (_req, res) => {
    res.status(404).json({ error: "Route inconnue." });
  });

  // ---------------------------------------------------------------- production: serve the client
  const dist = fileURLToPath(new URL("../../client/dist", import.meta.url));
  if (existsSync(dist)) {
    app.use(express.static(dist));
    app.get("/{*splat}", (_req, res) => res.sendFile("index.html", { root: dist }));
  }

  // Errors: validation → 400, simulation refusal → 409, else 500 without internals.
  app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof BadRequest || (err as { type?: string }).type === "entity.parse.failed") {
      return res.status(400).json({ error: err instanceof BadRequest ? err.message : "JSON invalide." });
    }
    if (err.message && /QrX16|sortie/i.test(err.message)) return res.status(409).json({ error: err.message });
    console.error(err);
    res.status(500).json({ error: "Erreur interne." });
  });

  return app;
}

// ---------------------------------------------------------------- start
const norm = (p: string) => resolve(p).toLowerCase();
const isMain = !!process.argv[1] && norm(fileURLToPath(import.meta.url)) === norm(process.argv[1]);
if (isMain || process.env.NAMIB_START === "1") {
  const store = new Store();
  const sim = new Simulation(store);
  const alerts = attachAlerts(sim);
  await sim.start();
  const server = createApp(sim, alerts).listen(PORT, () => {
    console.log(`NAMIB Cockpit API on http://localhost:${PORT} (météo : ${sim.weather.source})`);
  });
  const shutdown = () => {
    sim.stop();
    store.save();
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 2000).unref();
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}
