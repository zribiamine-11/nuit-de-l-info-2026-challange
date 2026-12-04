import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import type { NextFunction, Request, RequestHandler, Response } from "express";

/**
 * Security layer of the API (no dependency):
 * - two roles, no password (team decision): "explorateur" (the man in the desert) and
 *   "qg" (Star Command). Choosing a role opens a session; the role decides what may be done;
 * - signed session tokens (HMAC-SHA256, SESSION_SECRET) in an HttpOnly, SameSite=Strict cookie:
 *   stateless, so they also work on serverless hosts (Vercel) where every instance is separate;
 * - same-origin check on every state-changing request (CSRF);
 * - security headers (CSP...), per-IP rate limits.
 */

export type Role = "explorateur" | "qg";
export const ROLES: Role[] = ["explorateur", "qg"];

export interface Session {
  username: Role;
  role: Role;
  expiresAt: number;
}

export const SESSION_COOKIE = "namib_session";
export const SESSION_TTL_MS = 12 * 3600_000;

export function isRole(v: unknown): v is Role {
  return typeof v === "string" && (ROLES as string[]).includes(v);
}

/** Sliding-window counter per key (IP, user...). */
export class RateLimiter {
  private hits = new Map<string, number[]>();
  readonly max: number;
  readonly windowMs: number;
  constructor(max: number, windowMs: number) {
    this.max = max;
    this.windowMs = windowMs;
  }

  /** Counts a hit; false if the key is over the limit. */
  hit(key: string, now = Date.now()): boolean {
    const list = (this.hits.get(key) ?? []).filter((t) => now - t < this.windowMs);
    const ok = list.length < this.max;
    if (ok) list.push(now);
    this.hits.set(key, list);
    if (this.hits.size > 10_000) this.prune(now);
    return ok;
  }

  /** Is the key currently blocked (without counting a hit)? */
  blocked(key: string, now = Date.now()): boolean {
    return (this.hits.get(key) ?? []).filter((t) => now - t < this.windowMs).length >= this.max;
  }

  retryAfterS(key: string, now = Date.now()): number {
    const oldest = (this.hits.get(key) ?? []).find((t) => now - t < this.windowMs) ?? now;
    return Math.max(1, Math.ceil((this.windowMs - (now - oldest)) / 1000));
  }

  reset(key: string): void {
    this.hits.delete(key);
  }

  private prune(now: number): void {
    for (const [k, list] of this.hits) if (!list.some((t) => now - t < this.windowMs)) this.hits.delete(k);
  }
}

export class Auth {
  private readonly secret: Buffer;
  /** Logged-out tokens (best effort: per instance, until they expire). */
  private readonly revoked = new Map<string, number>();

  constructor(secret = process.env.SESSION_SECRET) {
    if (!secret && process.env.VERCEL) {
      console.warn("[sécurité] SESSION_SECRET absent : les sessions ne passeront pas d'une instance à l'autre.");
    }
    this.secret = secret ? Buffer.from(secret) : randomBytes(32);
  }

  private sign(payload: string): string {
    return createHmac("sha256", this.secret).update(payload).digest("base64url");
  }

  /** Opens a session for a role (no password). Null if the role does not exist. */
  login(role: string): { token: string; session: Session } | null {
    if (!isRole(role)) return null;
    const session: Session = { username: role, role, expiresAt: Date.now() + SESSION_TTL_MS };
    const payload = Buffer.from(JSON.stringify({ r: role, e: session.expiresAt, n: randomBytes(9).toString("base64url") })).toString("base64url");
    return { token: `${payload}.${this.sign(payload)}`, session };
  }

  get(token: string | undefined): Session | null {
    if (!token || token.length > 400 || this.revoked.has(token)) return null;
    const [payload, mac] = token.split(".");
    if (!payload || !mac) return null;
    const want = Buffer.from(this.sign(payload));
    const got = Buffer.from(mac);
    if (got.length !== want.length || !timingSafeEqual(got, want)) return null;
    try {
      const { r, e } = JSON.parse(Buffer.from(payload, "base64url").toString()) as { r: unknown; e: unknown };
      if (!isRole(r) || typeof e !== "number" || e <= Date.now()) return null;
      return { username: r, role: r, expiresAt: e };
    } catch {
      return null;
    }
  }

  logout(token: string | undefined): void {
    const s = this.get(token);
    if (!token || !s) return;
    const now = Date.now();
    for (const [t, exp] of this.revoked) if (exp <= now) this.revoked.delete(t);
    if (this.revoked.size < 10_000) this.revoked.set(token, s.expiresAt);
  }
}

// ---------------------------------------------------------------- HTTP helpers

export function readCookie(req: Request, name: string): string | undefined {
  const header = req.headers.cookie;
  if (!header) return undefined;
  for (const part of header.split(";")) {
    const i = part.indexOf("=");
    if (i > 0 && part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim());
  }
  return undefined;
}

export function sessionCookie(token: string, maxAgeMs: number, secure: boolean): string {
  return [
    `${SESSION_COOKIE}=${token}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Strict",
    `Max-Age=${Math.floor(maxAgeMs / 1000)}`,
    ...(secure ? ["Secure"] : []),
  ].join("; ");
}

/** Session of the request (set by requireAuth). */
export function sessionOf(res: Response): Session {
  return res.locals.session as Session;
}

export function clientIp(req: Request): string {
  return req.ip ?? req.socket.remoteAddress ?? "?";
}

/** Security headers on every response. The CTF page has inline scripts: its own CSP. */
export function securityHeaders(production: boolean): RequestHandler {
  const tiles = "https://server.arcgisonline.com https://*.tile.openstreetmap.org";
  const base = [
    "default-src 'self'",
    `img-src 'self' data: ${tiles}`,
    "style-src 'self' 'unsafe-inline'", // Leaflet and React set inline styles
    "connect-src 'self'",
    "font-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'self'",
  ];
  const app = [...base, "script-src 'self'"].join("; ");
  const ctf = [...base, "script-src 'self' 'unsafe-inline'"].join("; ");
  // The relaxation game (/jeu/, third-party code): no network at all, no forms, and always
  // sandboxed (opaque origin: no access to the session, the API or the cockpit page),
  // even when opened directly instead of through the cockpit's sandboxed iframe.
  const game = [
    "default-src 'self'",
    "img-src 'self' data:",
    "style-src 'self' 'unsafe-inline'",
    "script-src 'self'",
    "connect-src 'none'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'self'",
    "sandbox allow-scripts",
  ].join("; ");
  return (req, res, next) => {
    const isGame = req.path.startsWith("/jeu/");
    res.set({
      "Content-Security-Policy": isGame ? game : req.path.startsWith("/ctf/") ? ctf : app,
      "X-Content-Type-Options": "nosniff",
      "X-Frame-Options": "SAMEORIGIN",
      "Referrer-Policy": "no-referrer",
      "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=()",
      "Cross-Origin-Opener-Policy": "same-origin",
      // The sandboxed game has an opaque origin: its own CSS/JS/SVG would be refused as
      // cross-origin. They are public static files, so they may be loaded by anyone.
      "Cross-Origin-Resource-Policy": isGame ? "cross-origin" : "same-origin",
    });
    if (production) res.set("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
    if (req.path.startsWith("/api/")) res.set("Cache-Control", "no-store");
    next();
  };
}

/**
 * CSRF: a state-changing request must come from our own pages. Browsers always send
 * Origin on POST; it must match the Host we are served on. Requests without Origin
 * (curl, scripts) still need a valid session.
 */
export function sameOrigin(): RequestHandler {
  return (req, res, next) => {
    if (req.method === "GET" || req.method === "HEAD" || req.method === "OPTIONS") return next();
    const origin = req.get("origin");
    if (origin) {
      let host = "";
      try {
        host = new URL(origin).host;
      } catch {
        /* invalid Origin header */
      }
      if (host !== req.get("host")) return res.status(403).json({ error: "Origine refusée." });
    }
    if (req.is("application/json") === false && req.headers["content-length"] !== "0" && req.headers["content-length"] !== undefined) {
      return res.status(415).json({ error: "Les requêtes doivent être en JSON." });
    }
    next();
  };
}

export function rateLimit(limiter: RateLimiter): RequestHandler {
  return (req, res, next) => {
    const ip = clientIp(req);
    if (!limiter.hit(ip)) {
      res.set("Retry-After", String(limiter.retryAfterS(ip)));
      return res.status(429).json({ error: "Trop de requêtes, réessayez dans un instant." });
    }
    next();
  };
}

export function requireAuth(auth: Auth): RequestHandler {
  return (req, res, next) => {
    const session = auth.get(readCookie(req, SESSION_COOKIE));
    if (!session) return res.status(401).json({ error: "Connexion requise." });
    res.locals.session = session;
    next();
  };
}

const ROLE_LABEL: Record<Role, string> = { explorateur: "l'explorateur", qg: "Star Command (QG)" };

/** Route guard: only these roles may call it. */
export function only(...roles: Role[]): RequestHandler {
  return (_req: Request, res: Response, next: NextFunction) => {
    const s = sessionOf(res);
    if (!roles.includes(s.role)) {
      return res.status(403).json({ error: `Action réservée à ${roles.map((r) => ROLE_LABEL[r]).join(" ou ")}.` });
    }
    next();
  };
}
