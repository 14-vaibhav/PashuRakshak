import { MapContainer, TileLayer, CircleMarker, Tooltip } from 'react-leaflet';
import { Link } from 'react-router-dom';
import { usePoll, fmtDate, titleCase } from '../api.js';
import { Card, Loading, SampleTag } from '../components/ui.jsx';

export default function VillageMap() {
  const { data: villages, error } = usePoll('/api/villages', 5000);
  const { data: alerts } = usePoll('/api/alerts', 5000);
  if (!villages) return <Loading error={error} />;
  const center = villages.length
    ? [villages.reduce((s, v) => s + v.lat, 0) / villages.length, villages.reduce((s, v) => s + v.lng, 0) / villages.length]
    : [12.97, 77.59];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Village alert map</h1>
          <p className="text-sm text-slate-500">A village turns red when similar cases cluster within 7 days. Alerts always say “possible”, never a disease.</p>
        </div>
        <span className="rounded-lg bg-violet-100 px-3 py-1.5 text-sm font-semibold text-violet-800">Map shows sample data</span>
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <div className="overflow-hidden rounded-xl border border-slate-200 shadow-sm lg:col-span-2">
          <MapContainer center={center} zoom={10} style={{ height: 480 }} scrollWheelZoom>
            <TileLayer attribution="&copy; OpenStreetMap contributors" url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png" />
            {villages.map((v) => (
              <CircleMarker
                key={v.name}
                center={[v.lat, v.lng]}
                radius={10 + Math.min(v.openCases, 10) * 2}
                pathOptions={v.alert
                  ? { color: '#b91c1c', fillColor: '#ef4444', fillOpacity: 0.55, weight: 2 }
                  : { color: '#047857', fillColor: '#10b981', fillOpacity: 0.35, weight: 2 }}
              >
                <Tooltip direction="top" permanent>
                  <strong>{v.name}</strong> · {v.openCases} open{v.alert ? ` · possible outbreak (${v.alertSigns.map(titleCase).join(', ')})` : ''}
                </Tooltip>
              </CircleMarker>
            ))}
          </MapContainer>
        </div>

        <div className="space-y-4">
          <Card title="Villages">
            <ul className="divide-y divide-slate-100 text-sm">
              {villages.map((v) => (
                <li key={v.name} className="flex items-center justify-between py-2">
                  <Link to={`/?village=${encodeURIComponent(v.name)}`} className="font-medium text-slate-800">{v.name}</Link>
                  <span className="flex items-center gap-2">
                    <span className="text-slate-500">{v.openCases} open</span>
                    <span className={`h-3 w-3 rounded-full ${v.alert ? 'bg-red-500' : 'bg-emerald-500'}`} />
                  </span>
                </li>
              ))}
            </ul>
          </Card>
          <Card title="Alerts">
            {!alerts?.length && <p className="text-sm text-slate-500">No alerts.</p>}
            <ul className="space-y-2 text-sm">
              {alerts?.map((a) => (
                <li key={a._id} className="rounded-lg bg-red-50 p-2">
                  <div className="flex items-center gap-2 font-semibold text-red-800">Possible outbreak · {a.village} {a.isSample && <SampleTag />}</div>
                  <div className="text-red-700">{a.caseCount} cases of {titleCase(a.signCategory)} · {fmtDate(a.windowStart)} – {fmtDate(a.windowEnd)}</div>
                </li>
              ))}
            </ul>
          </Card>
        </div>
      </div>
    </div>
  );
}
