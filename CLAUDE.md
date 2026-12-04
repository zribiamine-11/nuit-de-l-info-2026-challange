# NAMIB Cockpit — context for Claude Code

Hackathon project for **La Nuit de l'Info 2026** (one night, deadline ~08:00 the next morning, UTC+1).
Subject: **Sujet 2 — "L'assistance numérique d'un explorateur en conditions extrêmes"** (reused from 2018).
The original subject PDF is in `docs/sujet-explorateur.pdf`. Read it first.

## The subject in short
Explorer Stéphane Lévin spends 121 days alone in the Namib desert (Namibia, austral summer, ground up to +70 °C, very dry air).
He has **QrX16**, an autonomous 4x4 "mule" robot that follows him and can bring him back to camp or to the helipad (hélisurface),
and **CH2019**, a small sensor robot patrolling around the camp (e.g. detects snakes).
Build a **web, multi-platform assistance app** so he keeps his focus even when exhausted: ergonomics, simplicity,
alert system, relevant visuals. Three parts:
1. **Cockpit numérique portable** — smartphone-sized dashboard: environment, position, route, real-time + forecast weather, alerts (storm, snake…).
2. **Check-list, planification, suivi** — scientific/medical protocols, equipment maintenance (solar panels, wind turbine, robots), survival systems, camp checks; before leaving camp: is everything packed AND operational (batteries charged, enough water for duration/difficulty)?
3. **Télé-assistance vie** (last, optional challenge) — automatically check the explorer is still alert/active, send to HQ ("Star Command").

## Team decisions (already agreed with the user — do not change without asking)
- **No défis (partner challenges) for now.** They will be integrated later (likely: Cyber Escape Challenge, MCP server "IA qu'à demander", Data Detective, Copilote Responsable, Toyota TPS CI quality). Keep the architecture friendly to them (clean API, tests).
- **No phone / no real sensors.** Vital signs are **simulated** realistically. Later, a data-science teammate may provide a real PhysioNet recording as JSON at `server/src/data/vitals-replay.json` (array of `{ "heartRate": number, "skinTemp": number }`); the simulation should replay it when present.
- **Stack: TypeScript everywhere.** Client: React + Vite + react-router-dom + Leaflet (react-leaflet) + Recharts. Server: Node + Express 5 + Server-Sent Events, run with `tsx`. Tests: Vitest. Storage: JSON file (`server/data/state.json`, git-ignored). No database.
- **UI language: French** (jury is French). Code and comments in English.
- Dark, high-contrast UI, big touch targets, readable in 3 seconds by an exhausted person. Works at phone width and desktop.
- Weather: **Open-Meteo** (free, no API key, CC BY 4.0 → show "Météo : Open-Meteo" attribution). Offline fallback model of a Namib summer day (already written).
- Map: Leaflet with Esri World Imagery satellite tiles + OpenStreetMap layer, no API key.
- Location: camp near Sossusvlei (see `server/src/config.ts`), timezone `Africa/Windhoek` (UTC+2, no DST).
- Physiology runs accelerated for demos: `DEMO_SPEED` (default 30× real time).

## Run
```
npm run install:all   # root + server + client
npm run dev           # server on :3001, client on Vite (proxy /api -> :3001)
npm test              # server unit tests
```

## Status — what is DONE (server/src)
- `types.ts` — all domain types, including the `Snapshot` sent to the client.
- `config.ts` — camp/helipad coordinates, tick (2 s), DEMO_SPEED, port 3001.
- `geo.ts` — haversine distance, bearing, French compass labels, destination, moveTowards.
- `weather.ts` — Open-Meteo fetch (15 min cache, 6 s timeout, retry ≤ 1/min), parser, offline Namib model, `upcomingHours`, `applyScenario` (canicule / tempête), WMO code → French text, local-time helpers.
- `heat.ts` — NWS Heat Index, estimated WBGT (BoM approximation + sun load), levels 0–4 with French labels/advice, `safeWindows` (hours OK to walk).
- `snakes.ts` — real Namib species (Bitis peringueyi, B. caudalis, B. arietans, Naja nivea, Naja nigricincta, Psammophis namibensis, Dipsina multimaculata) with danger + French first aid.
- `missions.ts` — 10 recurring mission tasks with protocols, status (ok / bientot / en_retard), compliance %.
- `vigilance.ts` — PVT-style reaction test scoring (lapse > 500 ms, degraded if median > baseline×1.2 or ≥2 lapses or ≥3 false starts), baseline, seeded history.
- Client folder is only the fresh Vite React-TS template + deps installed (react-leaflet, leaflet, recharts, react-router-dom). Nothing custom yet.

## TODO — remaining plan (in this order)
### Server
1. `store.ts` — persist missions (lastDoneAt), task log, vigilance results, camp water reserve, drink log to `server/data/state.json` (debounced save). Create the folder if missing.
2. `simulation.ts` — tick every 2 s:
   - Vitals model: HR = 60 + activity (repos 0 / marche +35 / effort +70) + heat (max(0, WBGT−24)×2.5) + dehydration effect + fatigue, smoothed + noise; core temp 37.0 + activity + heat + dehydration; sweat rate → dehydration % of 75 kg body mass (explorer logs drinks via button); fatigue 0–100 rising with effort/heat, recovering at rest; SpO2, respiration, steps, lastMovementAt, lastInteractionAt. Replay JSON if present.
   - QrX16: standby at camp (solar recharge), follows explorer on outing, "come to me" command (drives to explorer), "return to camp" (brings explorer back). Battery drain when moving.
   - CH2019: patrols a ~150 m circle around camp; random snake detection (rare) with species, distance and bearing from camp; scenario "serpent" forces one.
   - Devices: radio VHF, téléphone satellite, GPS, balise PLB, lampe frontale, batterie externe, montre biométrique — battery %, drain/h, recharge at camp in daytime.
   - Explorer position: at camp, or walks towards an outing target and back.
   - Scenarios: normal, canicule, serpent, epuisement (high HR/fatigue, slow reactions), immobile (no movement → inactivity alert), tempete.
   - History ring buffer: vitals sample every 10 s (keep ~2 h), alert history (200), event log (200).
3. `alerts.ts` — rules evaluated each tick, keyed by rule id (created when condition appears, moved to history when resolved, acknowledgeable). Levels info / attention / danger. Rules: heat level 3/4, heat-stroke risk (core ≥ 38.5 / ≥ 39.5), dehydration ≥ 2 % / ≥ 4 %, HR > 160, fatigue ≥ 70 / ≥ 85, degraded vigilance test (< 6 h), inactivity > INACTIVITY_LIMIT_MIN, snake (danger if < 50 m), storm/precip in next 6 h or gusts > 60, sand wind gusts > 50, critical device < 20 %, QrX16 < 25 %, overdue missions (one aggregated alert), camp water < 20 L, UV ≥ 11. Global status = worst active level + headline + concrete action sentence (e.g. "Reportez votre départ : risque de coup de chaleur").
4. `outing.ts` — plan a trip out from { durationHours, distanceKm, mode: pied|qrx16, departure }: conditions over the window (max WBGT, temp, gusts, storm, after sunset), water litres (sweat rate from WBGT, +20 % reserve, +1 L emergency), food kcal, generated pack list (water, food, radio, sat phone, PLB, GPS, first-aid kit incl. snakebite, survival blanket, hat/glasses/SPF50 if UV high, headlamp if returning after sunset, power bank > 6 h, electrolytes if hot, shelter/sleeping bag if long), predicted battery at return for each device (needs ≥ 20 % margin else "à charger"), total weight (suggest QrX16 if > 25 kg on foot), decision GO / GO_RESERVES / NO_GO with reasons and a suggested departure from `safeWindows`. Start outing (requires all items ticked, not NO_GO), end outing.
5. `index.ts` — Express app, CORS, JSON body limit, simple manual input validation, endpoints:
   - `GET /api/state`, `GET /api/stream` (SSE snapshot every 2 s), `GET /api/history`, `GET /api/missions`, `GET /api/snakes`
   - `POST /api/alerts/:id/ack`, `POST /api/explorer/checkin`, `POST /api/explorer/drink {liters}`
   - `POST /api/missions/:id/complete {note?}`
   - `POST /api/outing/plan`, `POST /api/outing/start {planId, packedItemIds}`, `POST /api/outing/end`
   - `POST /api/vigilance {reactionTimes[], falseStarts}` (also marks task "test-vigilance" done)
   - `POST /api/robots/qrx16/recall`, `POST /api/robots/qrx16/return`
   - `POST /api/scenario {name}`
   - Any POST counts as explorer interaction. In production, serve `client/dist`.
6. Tests (`server/test/*.test.ts`): heat index & WBGT values, levels, safe windows, mission status/compliance, vigilance scoring, outing water/decision, alert rules.

### Client (French UI) — read the frontend-design guidance mindset: distinctive, not a generic template
- `vite.config.ts`: proxy `/api` → `http://localhost:3001`.
- `api.ts`: typed fetch helpers + `useSnapshot()` hook on EventSource `/api/stream` with reconnect; connection indicator.
- Layout: top bar (NAMIB COCKPIT, Namib local clock, connection, global status pill), nav with big icons: **Cockpit, Carte, Missions, Sortie, Vigilance, QG**. Bottom nav on phone, side nav on desktop.
- **Cockpit**: huge status card (green/orange/red) with the action sentence; weather card (temp, humidity, wind, UV, WBGT gauge, sunrise/sunset, 3-day forecast, safe windows); body card (HR, core temp, dehydration with "J'ai bu 0,5 L" button, fatigue); robots card (QrX16 battery/status + "Viens à moi" / "Retour au camp"; CH2019 status + last detection); active alerts with "Acquitter"; prominent "Je vais bien" button when inactivity alert is active. Sound (WebAudio beep) + `navigator.vibrate` on new danger alert.
- **Carte**: satellite map, markers for explorer, camp, helipad, QrX16, CH2019 + patrol circle, snake detection, line explorer→camp with distance/bearing, emergency return button.
- **Missions**: tasks sorted by urgency with status badges, expandable protocol steps, "Fait" button, compliance score, recent log.
- **Sortie**: form (duration, distance, mode, departure) → plan with decision banner, reasons, conditions, water/food, checklist with checkboxes (devices show predicted battery), "Démarrer la sortie"; when active: progress + "Fin de sortie".
- **Vigilance**: 1-minute PVT game (random 2–6 s delays, click/space, false-start detection), result vs baseline, history chart.
- **QG / Star Command**: charts (HR, core temp, dehydration, fatigue, WBGT) from history, vigilance chart, alert history table, event log, explorer summary, **scenario panel** buttons for the demo (Normal, Canicule, Serpent, Épuisement, Immobile, Tempête).

### Finish
- Run tests + `npm run build`, check phone width, write README (install, run, demo script for the jury), deploy (Render/Vercel) by the GL teammate.

## Security (done — `server/src/security.ts`, tests in `server/test/security.test.ts`)
- Two roles, **no password** (user decision 2026-12-04): `explorateur` (field actions) and `qg` (Star Command: demo scenarios, cyber recovery). The app opens an explorer session automatically; the account button in the top bar switches role (remembered in localStorage). Only the explorer's own POSTs count as signs of life. No login page.
- Session (per role): random token in `HttpOnly; SameSite=Strict` cookie (+ `Secure` in production), 12 h. Every `/api` route except login/logout needs it, `/api/stream` included.
- CSRF: Origin must match Host on POST, JSON only. No CORS. Vite proxy uses `changeOrigin: false` for this — keep it.
- CSP + security headers; `/ctf/` (Cyber Escape Challenge page) has its own CSP allowing its inline script.
- Rate limits: 300 req/min/IP on `/api`, 5 recovery codes / min / (user+IP).
- Deploy: set `NODE_ENV=production`, `TRUST_PROXY=1` behind Render's proxy, `DEMO_SCENARIOS=off` to remove the demo panel.
- Cyber Escape Challenge (défi) integrated: scenario `piratage`, page `/cyber`, challenge at `client/public/ctf/index.html`. The challenge reads live data from `/api/state` (camp weather, WBGT, batteries, CH2019, snake alert, QrX16 last position, incident time → case number and log timestamps); puzzle answers are unchanged.
- Relaxation game "Escape the Form" (team's KPS game, static files in `client/public/jeu/`): "▶ Jouer" card in the Cockpit (explorer only, disabled during danger/evacuation), page route `/pause` (NOT `/jeu`: it would collide with the static folder). Runs in `<iframe sandbox="allow-scripts">`; `/jeu/` has its own CSP (`sandbox allow-scripts`, `connect-src 'none'`, `form-action 'none'`) and `Cross-Origin-Resource-Policy: cross-origin` (opaque origin). Playing is not a sign of life.

## Team
User = cybersecurity student. Teammates: GL (software engineering), data science, AI. Security work (login with roles explorer/HQ, validation hardening) comes later with the défis.
