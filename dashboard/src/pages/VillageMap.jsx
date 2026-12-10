import { useEffect, useMemo, useState } from 'react';
import { MapContainer, TileLayer, CircleMarker, Circle, Tooltip, Popup, useMap } from 'react-leaflet';
import { Link, useSearchParams } from 'react-router-dom';
import { usePoll, fmtDate, titleCase } from '../api.js';
import { Card, Loading, SampleTag, VerdictBadge, StatusBadge, TriageBadge } from '../components/ui.jsx';
import { useRisingVillages, RISING_LEVEL, risingWhat, risingChange } from '../components/RisingAlerts.jsx';

// Case dot colours. Red = part of a possible-outbreak alert, amber = open, grey = closed.
const COLOR = { alert: '#dc2626', open: '#f59e0b', closed: '#64748b' };
const OVERVIEW_ZOOM = 10;

// Metres between two points (haversine).
function metres(a, b) {
  const R = 6371000;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

/** Moves the map: overview of all villages, zoom into one village (fitting its cases), or onto one case. */
function MapMover({ overviewCenter, village, points, focus }) {
  const map = useMap();
  const key = village ? `${village.name}:${points.length}` : 'overview';
  useEffect(() => {
    if (!village) {
      map.flyTo(overviewCenter, OVERVIEW_ZOOM, { duration: 0.8 });
      return;
    }
    const all = [[village.lat, village.lng], ...points.map((p) => [p.lat, p.lng])];
    if (all.length > 1) map.flyToBounds(all, { padding: [50, 50], maxZoom: 15, duration: 0.8 });
    else map.flyTo([village.lat, village.lng], 14, { duration: 0.8 });
    // Only re-fit when the village or the number of mapped cases changes, not on every poll.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  useEffect(() => {
    if (focus) map.flyTo([focus.lat, focus.lng], 16, { duration: 0.6 });
  }, [focus, map]);
  return null;
}

/** For each alert: a ring around its mapped cases, the "possible outbreak area". */
function outbreakAreas(alerts, casesById) {
  return alerts.map((a) => {
    const pts = a.caseIds.map((id) => casesById.get(id)?.location).filter(Boolean);
    if (!pts.length) return null;
    const center = { lat: pts.reduce((s, p) => s + p.lat, 0) / pts.length, lng: pts.reduce((s, p) => s + p.lng, 0) / pts.length };
    const radius = Math.max(400, Math.max(...pts.map((p) => metres(center, p))) + 250);
    return { alert: a, center, radius, mapped: pts.length };
  }).filter(Boolean);
}

export default function VillageMap({ canOpenCases = true }) {
  const rising = useRisingVillages(); // villages where cases are rising (trends.js rule)
  const [params, setParams] = useSearchParams();
  const selectedName = params.get('village');
  const [focus, setFocus] = useState(null);

  const { data: villages, error } = usePoll('/api/villages', 5000);
  const { data: alerts } = usePoll('/api/alerts', 5000);
  const { data: village } = usePoll(selectedName ? `/api/villages/${encodeURIComponent(selectedName)}` : null, 5000);
  const { data: villageCases } = usePoll(selectedName ? `/api/cases?village=${encodeURIComponent(selectedName)}` : null, 5000);

  const select = (name) => {
    setFocus(null);
    setParams(name ? { village: name } : {});
  };

  const showing = selectedName && village?.name === selectedName ? village : null;
  const cases = showing && villageCases ? villageCases.filter((c) => c.village === selectedName) : [];
  const mapped = cases.filter((c) => c.location);
  const unmapped = cases.filter((c) => !c.location);
  const alertCaseIds = useMemo(() => new Set((showing?.alerts ?? []).flatMap((a) => a.caseIds)), [showing]);
  const areas = useMemo(
    () => (showing ? outbreakAreas(showing.alerts, new Map(cases.map((c) => [String(c._id), c]))) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [showing, villageCases],
  );
  const colorOf = (c) => (alertCaseIds.has(String(c._id)) ? COLOR.alert : c.status === 'OPEN' ? COLOR.open : COLOR.closed);

  if (!villages) return <Loading error={error} />;
  const overviewCenter = villages.length
    ? [villages.reduce((s, v) => s + v.lat, 0) / villages.length, villages.reduce((s, v) => s + v.lng, 0) / villages.length]
    : [12.97, 77.59];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">
            {showing ? <>Village map · {showing.name}</> : 'Village alert map'}
          </h1>
          <p className="text-sm text-slate-500">
            {showing
              ? 'Each dot is a case, placed where the farmer shared their location. The red ring is a possible outbreak area.'
              : 'Click a village to zoom in. A village turns red when similar cases cluster within 5 km in 7 days. Alerts always say “possible”, never a disease.'}
          </p>
        </div>
        <span className="rounded-lg bg-violet-100 px-3 py-1.5 text-sm font-semibold text-violet-800">Map shows sample data</span>
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <div className="overflow-hidden rounded-xl border border-slate-200 shadow-sm lg:col-span-2">
          <MapContainer center={overviewCenter} zoom={OVERVIEW_ZOOM} style={{ height: 540 }} scrollWheelZoom>
            <TileLayer attribution="&copy; OpenStreetMap contributors" url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png" />
            <MapMover overviewCenter={overviewCenter} village={showing} points={mapped.map((c) => c.location)} focus={focus} />

            {/* Village circles: click to zoom in. Faded while another village is open. */}
            {villages.map((v) => {
              const isSel = showing?.name === v.name;
              if (isSel) return null;
              const faded = Boolean(showing);
              return (
                <CircleMarker
                  key={v.name}
                  center={[v.lat, v.lng]}
                  radius={10 + Math.min(v.openCases, 10) * 2}
                  eventHandlers={{ click: () => select(v.name) }}
                  pathOptions={v.alert
                    ? { color: '#b91c1c', fillColor: '#ef4444', fillOpacity: faded ? 0.15 : 0.55, weight: 2, opacity: faded ? 0.4 : 1 }
                    : { color: '#047857', fillColor: '#10b981', fillOpacity: faded ? 0.1 : 0.35, weight: 2, opacity: faded ? 0.4 : 1 }}
                >
                  <Tooltip direction="top" permanent={!showing}>
                    <strong>{v.name}</strong> · {v.openCases} open{v.alert ? ` · possible outbreak (${v.alertSigns.map(titleCase).join(', ')})` : ''}
                    {rising.has(v.name) && <span> · {RISING_LEVEL[rising.get(v.name).level].icon} {RISING_LEVEL[rising.get(v.name).level].label.toLowerCase()}</span>}
                    {!showing && <div className="text-[10px] text-slate-500">click to zoom in</div>}
                  </Tooltip>
                </CircleMarker>
              );
            })}

            {/* Cases rising: a dashed ring around the village (orange = rising, red = rising fast). */}
            {!showing && villages.filter((v) => rising.has(v.name)).map((v) => {
              const lv = RISING_LEVEL[rising.get(v.name).level];
              return (
                <CircleMarker
                  key={`rising-${v.name}`}
                  center={[v.lat, v.lng]}
                  radius={22 + Math.min(v.openCases, 10) * 2}
                  interactive={false}
                  pathOptions={{ color: lv.color, weight: 3, dashArray: '5 6', fill: false }}
                />
              );
            })}

            {/* Zoomed in: village centre, outbreak rings, one dot per case. */}
            {showing && (
              <CircleMarker center={[showing.lat, showing.lng]} radius={5} pathOptions={{ color: '#065f46', fillColor: '#fff', fillOpacity: 1, weight: 2 }}>
                <Tooltip direction="top" permanent><strong>{showing.name}</strong> (village centre)</Tooltip>
              </CircleMarker>
            )}
            {areas.map(({ alert, center, radius, mapped: n }) => (
              <Circle
                key={alert._id}
                center={[center.lat, center.lng]}
                radius={radius}
                pathOptions={{ color: '#dc2626', weight: 2, dashArray: '6 6', fillColor: '#ef4444', fillOpacity: 0.08 }}
              >
                <Tooltip sticky>Possible outbreak area: {titleCase(alert.signCategory)}, {alert.caseCount} cases ({n} on the map)</Tooltip>
              </Circle>
            ))}
            {mapped.map((c) => (
              <CircleMarker
                key={c._id}
                center={[c.location.lat, c.location.lng]}
                radius={8}
                pathOptions={{ color: '#fff', weight: 2, fillColor: colorOf(c), fillOpacity: 0.95 }}
              >
                <Tooltip direction="top">{titleCase(c.animal?.type)} · {titleCase(c.signCategory)} · {fmtDate(c.openedAt)}</Tooltip>
                <Popup>
                  <div className="space-y-1 text-sm">
                    <div className="font-semibold">{titleCase(c.animal?.type)} · {titleCase(c.signCategory)}</div>
                    <div>Opened {fmtDate(c.openedAt)} · farmer {c.farmerPhone}</div>
                    <div className="flex gap-1"><VerdictBadge verdict={c.latestVerdict} /> {c.triageLevel && <TriageBadge level={c.triageLevel} />} <StatusBadge status={c.status} outcome={c.outcome} /></div>
                    <div className="text-xs text-slate-500">
                      {c.location.source === 'sample' ? 'Sample location (made up, near the village)' : 'Location shared by the farmer on WhatsApp'}
                    </div>
                    {canOpenCases && <Link to={`/cases/${c._id}`} className="text-emerald-700">Open case timeline →</Link>}
                  </div>
                </Popup>
              </CircleMarker>
            ))}
          </MapContainer>
        </div>

        {showing ? (
          <VillagePanel
            canOpenCases={canOpenCases}
            risingItems={rising.get(showing.name)?.items ?? []}
            village={showing}
            cases={cases}
            unmapped={unmapped}
            colorOf={colorOf}
            onBack={() => select(null)}
            onFocus={(c) => setFocus({ ...c.location, t: Date.now() })}
          />
        ) : (
          <div className="space-y-4">
            <Card title="Villages">
              <ul className="divide-y divide-slate-100 text-sm">
                {villages.map((v) => (
                  <li key={v.name}>
                    <button onClick={() => select(v.name)} className="flex w-full items-center justify-between py-2 text-left hover:bg-slate-50">
                      <span className="font-medium text-slate-800">{v.name} <span className="text-xs text-slate-400">{v.district}</span></span>
                      <span className="flex items-center gap-2">
                        <span className="text-slate-500">{v.openCases} open</span>
                        <span className={`h-3 w-3 rounded-full ${v.alert ? 'bg-red-500' : 'bg-emerald-500'}`} />
                        <span className="text-slate-400">›</span>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </Card>
            <Card title="Alerts">
              {!alerts?.length && <p className="text-sm text-slate-500">No alerts.</p>}
              <ul className="space-y-2 text-sm">
                {alerts?.map((a) => (
                  <li key={a._id}>
                    <button onClick={() => select(a.village)} className="w-full rounded-lg bg-red-50 p-2 text-left hover:bg-red-100">
                      <div className="flex items-center gap-2 font-semibold text-red-800">Possible outbreak · {a.village} {a.isSample && <SampleTag />}</div>
                      <div className="text-red-700">{a.caseCount} cases of {titleCase(a.signCategory)} · {fmtDate(a.windowStart)} – {fmtDate(a.windowEnd)}</div>
                    </button>
                  </li>
                ))}
              </ul>
            </Card>
          </div>
        )}
      </div>
    </div>
  );
}

function Legend() {
  const dot = (c) => <span className="inline-block h-3 w-3 rounded-full ring-2 ring-white" style={{ background: c }} />;
  return (
    <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-600">
      <span className="flex items-center gap-1">{dot(COLOR.alert)} In a possible outbreak</span>
      <span className="flex items-center gap-1">{dot(COLOR.open)} Open case</span>
      <span className="flex items-center gap-1">{dot(COLOR.closed)} Closed case</span>
      <span className="flex items-center gap-1"><span className="inline-block h-3 w-5 rounded-full border-2 border-dashed border-red-500" /> Outbreak area</span>
      <span className="flex items-center gap-1"><span className="inline-block h-3 w-5 rounded-full border-2 border-dashed border-orange-400" /> Cases rising (village view)</span>
    </div>
  );
}

function VillagePanel({ village, cases, unmapped, colorOf, onBack, onFocus, canOpenCases, risingItems }) {
  return (
    <div className="space-y-4">
      <button onClick={onBack} className="text-sm font-medium text-emerald-700 hover:underline">← All villages</button>
      <Card title={<span>{village.name} <span className="font-normal text-slate-400">· {village.district}, {village.state}</span></span>}>
        <div className="grid grid-cols-3 gap-2 text-center">
          <div><div className="text-2xl font-bold text-amber-600">{village.openCases}</div><div className="text-xs text-slate-500">open</div></div>
          <div><div className="text-2xl font-bold text-slate-600">{village.closedCases}</div><div className="text-xs text-slate-500">closed</div></div>
          <div><div className="text-2xl font-bold text-emerald-700">{village.casesWithLocation}</div><div className="text-xs text-slate-500">on the map</div></div>
        </div>
        <div className="mt-3"><Legend /></div>
      </Card>

      {risingItems.length > 0 && (
        <Card title="Cases rising">
          <ul className="space-y-2 text-sm">
            {risingItems.map((t) => (
              <li key={t.id} className={`rounded-lg border p-2 ${RISING_LEVEL[t.level].box} ${RISING_LEVEL[t.level].text}`}>
                <div className="font-semibold"><span aria-hidden>{RISING_LEVEL[t.level].icon}</span> {RISING_LEVEL[t.level].label}: {risingWhat(t)}</div>
                <div className="text-xs">{risingChange(t)}</div>
              </li>
            ))}
          </ul>
        </Card>
      )}

      {village.alerts.length > 0 && (
        <Card title="Possible outbreak">
          <ul className="space-y-2 text-sm">
            {village.alerts.map((a) => (
              <li key={a._id} className="rounded-lg bg-red-50 p-2 text-red-800">
                <div className="flex items-center gap-2 font-semibold">{titleCase(a.signCategory)} · {a.caseCount} cases {a.isSample && <SampleTag />}</div>
                <div className="text-red-700">{fmtDate(a.windowStart)} – {fmtDate(a.windowEnd)}</div>
                {a.village !== village.name && <div className="text-xs text-red-700">Started in {a.village}, within 5 km</div>}
                {a.village === village.name && a.villages?.length > 1 && <div className="text-xs text-red-700">Also covers {a.villages.filter((x) => x !== village.name).join(', ')}</div>}
              </li>
            ))}
          </ul>
        </Card>
      )}

      <Card title={`Cases in ${village.name}`}>
        {!cases.length && <p className="text-sm text-slate-500">No cases yet.</p>}
        <ul className="max-h-72 divide-y divide-slate-100 overflow-y-auto text-sm">
          {cases.map((c) => (
            <li key={c._id} className="flex items-center gap-2 py-2">
              <span className="h-3 w-3 shrink-0 rounded-full" style={{ background: c.location ? colorOf(c) : 'transparent', border: c.location ? 'none' : '2px dashed #94a3b8' }} />
              <button
                disabled={!c.location}
                onClick={() => onFocus(c)}
                className="flex-1 text-left disabled:cursor-default"
                title={c.location ? 'Show on the map' : 'Location not shared'}
              >
                <div className="font-medium text-slate-800">{titleCase(c.animal?.type)} · {titleCase(c.signCategory)}</div>
                <div className="text-xs text-slate-500">{fmtDate(c.openedAt)} · {c.status === 'OPEN' ? 'Open' : titleCase(c.outcome)}{c.isSample ? ' · sample' : ''}</div>
              </button>
              {canOpenCases && <Link to={`/cases/${c._id}`} className="text-xs text-emerald-700 hover:underline">timeline</Link>}
            </li>
          ))}
        </ul>
        {unmapped.length > 0 && (
          <p className="mt-2 text-xs text-slate-500">
            {unmapped.length} case{unmapped.length > 1 ? 's' : ''} not on the map: the farmer has not shared a location yet, so it counts for the village only.
          </p>
        )}
      </Card>
    </div>
  );
}
