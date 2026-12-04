import type { IncomingMessage, ServerResponse } from "node:http";
import { attachAlerts } from "../server/src/alerts.js";
import { createApp } from "../server/src/index.js";
import { Simulation } from "../server/src/simulation.js";
import { Store } from "../server/src/store.js";

/**
 * Vercel entry point: the whole Express API as one serverless function.
 * One simulation per instance, started on the first request and kept while the
 * instance stays warm (live stream open). The static client is served by Vercel.
 */
let ready: Promise<ReturnType<typeof createApp>> | null = null;

async function init() {
  const store = new Store();
  const sim = new Simulation(store);
  const alerts = attachAlerts(sim);
  await sim.start();
  return createApp(sim, alerts);
}

export default async function handler(req: IncomingMessage, res: ServerResponse) {
  ready ??= init();
  const app = await ready;
  app(req as never, res as never);
}
