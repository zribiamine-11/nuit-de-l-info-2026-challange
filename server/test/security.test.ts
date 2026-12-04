import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { attachAlerts } from "../src/alerts.js";
import { createApp } from "../src/index.js";
import { Auth, RateLimiter } from "../src/security.js";
import { Simulation } from "../src/simulation.js";
import { Store } from "../src/store.js";


describe("API security", () => {
  let server: Server;
  let base = "";
  let sim: Simulation;
  let auth: Auth;

  beforeAll(async () => {
    sim = new Simulation(new Store(null), { replay: null });
    const alerts = attachAlerts(sim);
    auth = new Auth();
    server = createApp(sim, alerts, { auth, production: false, scenarios: true }).listen(0);
    await new Promise((r) => server.once("listening", r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => {
    server.close();
  });

  const post = (path: string, body: unknown, cookie?: string, headers: Record<string, string> = {}) =>
    fetch(base + path, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(cookie ? { Cookie: cookie } : {}), ...headers },
      body: JSON.stringify(body),
    });
  it("the relaxation game is sandboxed and offline (CSP on /jeu/)", async () => {
    const r = await fetch(base + "/jeu/index.html");
    const csp = r.headers.get("content-security-policy") ?? "";
    expect(csp).toContain("sandbox allow-scripts");
    expect(csp).toContain("connect-src 'none'");
    expect(csp).toContain("form-action 'none'");
    expect(csp).not.toContain("allow-same-origin");
    expect(r.headers.get("cross-origin-resource-policy")).toBe("cross-origin");
    const app = await fetch(base + "/api/me");
    expect(app.headers.get("content-security-policy")).not.toContain("sandbox");
    expect(app.headers.get("cross-origin-resource-policy")).toBe("same-origin");
  });

  async function login(role: "explorateur" | "qg") {
    const r = await post("/api/login", { username: role });
    expect(r.status).toBe(200);
    return r.headers.get("set-cookie")!.split(";")[0];
  }

  it("every API route needs a session, unknown routes included", async () => {
    for (const path of ["/api/state", "/api/history", "/api/stream", "/api/does-not-exist"]) {
      expect((await fetch(base + path)).status).toBe(401);
    }
    expect((await post("/api/explorer/checkin", {})).status).toBe(401);
    expect((await post("/api/scenario", { name: "piratage" })).status).toBe(401);
  });

  it("session cookie is HttpOnly + SameSite=Strict, logout revokes it", async () => {
    const r = await post("/api/login", { username: "qg" });
    const set = r.headers.get("set-cookie")!;
    expect(set).toMatch(/HttpOnly/);
    expect(set).toMatch(/SameSite=Strict/);
    const cookie = set.split(";")[0];
    expect((await fetch(base + "/api/me", { headers: { Cookie: cookie } })).status).toBe(200);
    await post("/api/logout", {}, cookie);
    expect((await fetch(base + "/api/me", { headers: { Cookie: cookie } })).status).toBe(401);
  });

  it("only the two roles can open a session", async () => {
    expect((await post("/api/login", { username: "admin" })).status).toBe(400);
    expect((await post("/api/login", {})).status).toBe(400);
    expect((await post("/api/login", { username: "explorateur" }, undefined, { Origin: "https://evil.example" })).status).toBe(403);
  });

  it("roles: the explorer cannot drive the demo or recover the robot; the QG cannot say « je vais bien »", async () => {
    const e = await login("explorateur");
    const q = await login("qg");
    expect((await post("/api/scenario", { name: "piratage" }, e)).status).toBe(403);
    expect((await post("/api/cyber/recover", { code: "RETOUR47" }, e)).status).toBe(403);
    expect((await post("/api/explorer/checkin", {}, q)).status).toBe(403);
    expect((await post("/api/evacuation/cancel", {}, q)).status).toBe(403);
    expect((await post("/api/explorer/drink", { liters: 0.5 }, e)).status).toBe(200);
    expect((await post("/api/scenario", { name: "normal" }, q)).status).toBe(200);
  });

  it("only the explorer's own actions count as signs of life", async () => {
    const q = await login("qg");
    sim.setScenario("immobile");
    const before = sim.vitals.inactiveMin;
    await post("/api/robots/qrx16/recall", {}, q);
    expect(sim.vitals.inactiveMin).toBeGreaterThanOrEqual(before);
    const e = await login("explorateur");
    await post("/api/alerts/x/ack", {}, e);
    expect(sim.vitals.inactiveMin).toBe(0);
    sim.setScenario("normal");
  });

  it("CSRF: a request from another origin is refused, even with a valid session", async () => {
    const e = await login("explorateur");
    const r = await post("/api/explorer/checkin", {}, e, { Origin: "https://evil.example" });
    expect(r.status).toBe(403);
    const form = await fetch(base + "/api/explorer/checkin", {
      method: "POST",
      headers: { Cookie: e, "Content-Type": "text/plain" },
      body: "x",
    });
    expect(form.status).toBe(415);
  });

  it("security headers are set", async () => {
    const r = await fetch(base + "/api/state");
    expect(r.headers.get("content-security-policy")).toMatch(/default-src 'self'/);
    expect(r.headers.get("x-content-type-options")).toBe("nosniff");
    expect(r.headers.get("x-frame-options")).toBe("SAMEORIGIN");
    expect(r.headers.get("x-powered-by")).toBeNull();
    expect(r.headers.get("access-control-allow-origin")).toBeNull();
  });

});

describe("security helpers", () => {
  it("rate limiter window", () => {
    const l = new RateLimiter(2, 1000);
    expect(l.hit("a", 0)).toBe(true);
    expect(l.hit("a", 10)).toBe(true);
    expect(l.hit("a", 20)).toBe(false);
    expect(l.hit("b", 20)).toBe(true);
    expect(l.hit("a", 1011)).toBe(true);
  });
});
