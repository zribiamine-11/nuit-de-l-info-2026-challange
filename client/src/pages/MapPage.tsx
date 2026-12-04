import L from "leaflet";
import { useEffect, useRef, useState } from "react";
import { Circle, LayersControl, MapContainer, Marker, Polyline, Popup, TileLayer, Tooltip, useMap } from "react-leaflet";
import { api } from "../api.ts";
import { evacActive, PHASE_LABEL } from "../evac.ts";
import { ActionButton, Icon } from "../components/ui.tsx";
import { CH_STATUS_LABEL, distance, qrxStatusText } from "../format.ts";
import { useLive } from "../live.tsx";
import type { LatLng } from "../types.ts";

/** Markers are HTML (divIcon): no image files, crisp at any zoom, colours from the theme. */
const icon = (cls: string, label: string) =>
  L.divIcon({ className: "", html: `<div class="mk ${cls}"><span>${label}</span></div>`, iconSize: [36, 36], iconAnchor: [18, 18] });

/** Silhouettes (24×24, filled with currentColor). */
const SVG = {
  // Explorer: hiker with hat and backpack, walking.
  person: `<svg viewBox="0 0 24 24" aria-hidden="true">
    <path d="M9.4 3.6h6.2l-.7 1.1H10.1z"/>
    <circle cx="12.6" cy="5.6" r="2"/>
    <rect x="7.3" y="8.4" width="3.2" height="5.6" rx="1.2"/>
    <path d="M11 8.2h3.1l1.6 4.6 2 1.2-.7 1.2-2.6-1.4-.6-1.8-.5 3.3 2.4 5.6-1.6.7-2.7-5.6-1.2 5.7-1.7-.4 1.4-7.6z"/>
  </svg>`,
  // QrX16: autonomous 4x4 mule with solar roof and sensor mast.
  mule: `<svg viewBox="0 0 24 24" aria-hidden="true">
    <path d="M6.5 8.2l1.6-2.6h7.6l1.8 2.6z"/>
    <path d="M9.6 5.6V3.2h1.2v2.4z"/>
    <circle cx="10.2" cy="3" r="1.1"/>
    <rect x="2" y="8.8" width="20" height="6.4" rx="1.8"/>
    <circle cx="6.6" cy="17" r="2.9" class="wheel"/>
    <circle cx="17.4" cy="17" r="2.9" class="wheel"/>
    <circle cx="6.6" cy="17" r="1.1"/>
    <circle cx="17.4" cy="17" r="1.1"/>
    <rect x="18.6" y="10.4" width="2.2" height="1.6" rx=".6" class="light"/>
  </svg>`,
  // CH2019: small tracked sentinel with a dome and thermal camera.
  sentinel: `<svg viewBox="0 0 24 24" aria-hidden="true">
    <path d="M11.4 7V3.6h1.2V7z"/>
    <circle cx="12" cy="3.4" r="1.2"/>
    <path d="M5.5 14a6.5 6.5 0 0 1 13 0z"/>
    <circle cx="12" cy="10.8" r="1.9" class="light"/>
    <rect x="3.5" y="14.8" width="17" height="4.8" rx="2.4"/>
    <circle cx="7" cy="17.2" r="1" class="wheel"/>
    <circle cx="12" cy="17.2" r="1" class="wheel"/>
    <circle cx="17" cy="17.2" r="1" class="wheel"/>
  </svg>`,
};

/** A figure marker: silhouette in a badge, with its name underneath. Anchored on the badge centre. */
const figure = (cls: string, svg: string, name: string, size = 44, dx = 0) =>
  L.divIcon({
    className: "",
    html: `<div class="fig ${cls}"><div class="fig-badge" style="width:${size}px;height:${size}px">${svg}</div><span class="fig-tag">${name}</span></div>`,
    iconSize: [84, size + 22],
    // dx shifts the drawing sideways (pixels) so that close markers do not hide each other.
    iconAnchor: [42 - dx, size / 2],
  });

const ICONS = {
  explorer: figure("fig-explorer", SVG.person, "Vous", 46),
  camp: icon("mk-camp", "⛺"),
  helipad: icon("mk-heli", "H"),
  qrx: figure("fig-qrx", SVG.mule, "QrX16", 44),
  qrxBeside: figure("fig-qrx", SVG.mule, "QrX16", 44, 62),
  qrxHacked: figure("fig-qrx fig-hacked", SVG.mule, "QrX16 ⚠ piraté", 44),
  qrxLost: figure("fig-qrx fig-lost", SVG.mule, "Dernière position", 44),
  campBeside: L.divIcon({ className: "", html: `<div class="mk mk-camp"><span>⛺</span></div>`, iconSize: [36, 36], iconAnchor: [18 + 56, 18] }),
  ch: figure("fig-ch", SVG.sentinel, "CH2019", 36),
  snake: icon("mk-snake", "!"),
  target: icon("mk-target", "◎"),
  helico: L.divIcon({
    className: "",
    html: `<div class="mk mk-helico"><svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 4.5h16M11 4.5v3"/><path d="M5 11.5a4 4 0 0 1 4-4h4.5a4.5 4.5 0 0 1 4.5 4.5v.5a2.5 2.5 0 0 1-2.5 2.5H9a4 4 0 0 1-4-3.5z"/><path d="M18 11h3.5M21.5 9v4"/><path d="M7 19h10M9.5 15v4M14.5 15v4"/></svg></div>`,
    iconSize: [40, 40],
    iconAnchor: [20, 20],
  }),
};

const ll = (p: LatLng): [number, number] => [p.lat, p.lng];

/** Fly to a point each time `trigger` changes (button outside the map). */
function FocusOn({ position, trigger }: { position: LatLng; trigger: number }) {
  const map = useMap();
  useEffect(() => {
    if (trigger > 0) map.flyTo([position.lat, position.lng], Math.min(map.getZoom(), 14), { duration: 1 });
    // Only on a new request, not when the robot moves.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [trigger, map]);
  return null;
}

/** Keep the explorer in view when he moves far from the current viewport. */
function FollowExplorer({ position }: { position: LatLng }) {
  const map = useMap();
  const first = useRef(true);
  useEffect(() => {
    const p = L.latLng(position.lat, position.lng);
    if (first.current) {
      first.current = false;
      return;
    }
    if (!map.getBounds().pad(-0.15).contains(p)) map.panTo(p, { animate: true });
  }, [map, position.lat, position.lng]);
  return null;
}

export default function MapPage() {
  const { snapshot: s } = useLive();
  const [focusQrx, setFocusQrx] = useState(0);

  if (!s) return <div className="loading">Connexion au cockpit…</div>;
  const snake = s.ch2019.lastDetection;
  const snakeActive = s.ch2019.status === "alerte";
  const evac = s.evacuation;
  const cyber = s.cyber && !s.cyber.resolvedAt ? s.cyber : null;
  // Within a few dozen metres, markers would overlap: draw them side by side.
  const close = (a: LatLng, b: LatLng) => L.latLng(a.lat, a.lng).distanceTo(L.latLng(b.lat, b.lng)) < 40;
  const qrxBeside = close(s.qrx16.position, s.explorer.position);
  const campBeside = close(s.camp.position, s.explorer.position) || close(s.camp.position, s.qrx16.position);
  const heliTarget = evac && (evac.phase === "retour_ville" || evac.phase === "terminee" ? evac.hospital.position : evac.pickup);

  return (
    <div className="map-page">
      <div className="map-hud">
        <div className="hud-main">
          <span className="hud-label">Camp</span>
          {s.explorer.distanceToCampM < 30 ? (
            <b className="hud-value">Au camp</b>
          ) : (
            <>
              <b className="hud-value">{distance(s.explorer.distanceToCampM)}</b>
              <span className="hud-sub">cap {s.explorer.bearingToCamp}</span>
            </>
          )}
        </div>
        {evac && evac.phase !== "annulable" && (
          <div className="hud-heli">
            <Icon name="heli" size={18} />
            <span>
              <b>{PHASE_LABEL[evac.phase]}</b>
              <br />
              {evac.phase === "terminee"
                ? evac.hospital.name
                : `${evac.distanceKm.toLocaleString("fr-FR")} km${evac.etaMin !== null ? ` · ≈ ${evac.etaMin} min` : ` · ${evac.weatherHold ?? ""}`}`}
            </span>
          </div>
        )}
        {cyber && (
          <button type="button" className="hud-cyber" onClick={() => setFocusQrx((n) => n + 1)}>
            <span>
              <b>QrX16 piraté</b>
              <br />
              {cyber.beaconLost ? "Balise perdue · dernière position" : `${distance(cyber.distanceFromCampM)} du camp · le suivre ↗`}
            </span>
          </button>
        )}
        <div className="hud-robots small">
          <span>QrX16 : {qrxStatusText(s)}</span>
          <span>CH2019 : {CH_STATUS_LABEL[s.ch2019.status]}</span>
        </div>
      </div>

      <MapContainer center={ll(s.camp.position)} zoom={15} maxZoom={19} className="map" zoomControl={false} attributionControl>
        <LayersControl position="topright">
          <LayersControl.BaseLayer checked name="Satellite">
            <TileLayer
              url="https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}"
              attribution="Imagerie © Esri, Maxar, Earthstar Geographics"
              // Esri has no imagery above z17 over the Namib (it serves a grey
              // "Map data not yet available" tile): upscale z17 tiles instead.
              maxNativeZoom={17}
              maxZoom={19}
            />
          </LayersControl.BaseLayer>
          <LayersControl.BaseLayer name="Plan (OpenStreetMap)">
            <TileLayer
              url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
              attribution="© contributeurs OpenStreetMap"
              maxZoom={19}
            />
          </LayersControl.BaseLayer>
        </LayersControl>

        <FollowExplorer position={s.explorer.position} />
        <FocusOn position={s.qrx16.position} trigger={focusQrx} />
        {cyber && cyber.trail.length > 1 && (
          <Polyline positions={[...cyber.trail.map(ll), ll(cyber.lastKnown)]} pathOptions={{ color: "#ff4b3e", weight: 3, dashArray: "2 8", opacity: 0.9 }} />
        )}

        <Circle
          center={ll(s.camp.position)}
          radius={s.ch2019.patrolRadiusM}
          pathOptions={{ color: "#e0b872", weight: 2, dashArray: "6 6", fillOpacity: 0.05 }}
        />

        {s.explorer.distanceToCampM > 15 && (
          <Polyline positions={[ll(s.explorer.position), ll(s.camp.position)]} pathOptions={{ color: "#ffffff", weight: 3, dashArray: "8 8" }}>
            <Tooltip permanent direction="center" className="line-label">
              {distance(s.explorer.distanceToCampM)} · {s.explorer.bearingToCamp}
            </Tooltip>
          </Polyline>
        )}

        {s.outing && (
          <Marker position={ll(s.outing.target)} icon={ICONS.target}>
            <Popup>Point de demi-tour de la sortie</Popup>
          </Marker>
        )}

        <Marker position={ll(s.camp.position)} icon={campBeside ? ICONS.campBeside : ICONS.camp}>
          <Popup>
            <b>Camp de base</b>
            <br />
            Eau : {s.camp.waterReserveL} L · Solaire : {s.camp.solarOutputW} W
          </Popup>
        </Marker>
        <Marker position={ll(s.helipad)} icon={ICONS.helipad}>
          <Popup>
            <b>Hélisurface</b>
            <br />
            Zone d'atterrissage hélicoptère
          </Popup>
        </Marker>
        <Marker position={ll(s.ch2019.position)} icon={ICONS.ch}>
          <Popup>
            <b>CH2019</b> — {CH_STATUS_LABEL[s.ch2019.status]}
            <br />
            Batterie {s.ch2019.battery} %
          </Popup>
        </Marker>
        {snake && (
          <Marker position={ll(snake.position)} icon={ICONS.snake} opacity={snakeActive ? 1 : 0.45}>
            <Popup>
              <b>{snake.species.commonName}</b> <i>({snake.species.scientificName})</i>
              <br />
              {snake.distanceFromCampM} m {snake.bearingFromCamp} du camp
              <br />
              {snake.species.venom}
            </Popup>
          </Marker>
        )}
        {evac && evac.phase !== "annulable" && heliTarget && (
          <>
            {evac.phase !== "terminee" && (
              <Polyline positions={[ll(evac.heliPosition), ll(heliTarget)]} pathOptions={{ color: "#ff4b3e", weight: 3, dashArray: "4 10" }} />
            )}
            <Marker position={ll(evac.heliPosition)} icon={ICONS.helico} zIndexOffset={1500}>
              <Popup>
                <b>Hélicoptère d'évacuation</b> — {PHASE_LABEL[evac.phase]}
                <br />
                {evac.etaMin !== null ? `Arrivée dans ≈ ${evac.etaMin} min` : evac.weatherHold}
              </Popup>
            </Marker>
          </>
        )}
        <Marker position={ll(s.qrx16.position)} icon={cyber ? (cyber.beaconLost ? ICONS.qrxLost : ICONS.qrxHacked) : qrxBeside ? ICONS.qrxBeside : ICONS.qrx} zIndexOffset={500}>
          <Popup>
            <b>QrX16</b> — {qrxStatusText(s)}
            <br />
            Batterie {s.qrx16.battery} %
          </Popup>
        </Marker>
        <Marker position={ll(s.explorer.position)} icon={ICONS.explorer} zIndexOffset={1000}>
          <Popup>
            <b>Vous</b>
            <br />
            {s.explorer.position.lat.toFixed(5)}, {s.explorer.position.lng.toFixed(5)}
          </Popup>
        </Marker>
      </MapContainer>

      <div className="map-actions">
        <ActionButton onClick={api.recallQrx} disabled={s.qrx16.status === "en_route_explorateur" || !!cyber}>
          QrX16 : viens à moi
        </ActionButton>
        <ActionButton variant="danger" className="sos" onClick={api.returnQrx} disabled={s.qrx16.status === "retour_camp" || evacActive(evac) || !!cyber}>
          <Icon name="home" size={24} /> RETOUR D'URGENCE AU CAMP
        </ActionButton>
      </div>
    </div>
  );
}
