// Owned by B. "Cases rising" early warning for the dashboard.
// Rule (simple on purpose, so anyone can check it by hand):
//   a problem is RISING in a village when it has at least MIN_CASES cases in the last 7 days
//   AND at least twice as many as in the 7 days before. RISING FAST: at least 5 cases and 3x.
// Also checked for all problems together per village. Never names a disease: problem categories only.
// This is a dashboard signal; the "possible outbreak" WhatsApp alert stays Person A's Watchtower (A8).
import { Case } from '../db/models.js';

export const TREND_RULE = Object.freeze({ windowDays: 7, minCases: 3, factor: 2, fastCases: 5, fastFactor: 3 });
const DAY_MS = 24 * 60 * 60 * 1000;

function level(recent, previous) {
  const r = TREND_RULE;
  if (recent >= r.fastCases && recent >= r.fastFactor * Math.max(previous, 1)) return 'RISING_FAST';
  if (recent >= r.minCases && recent >= r.factor * previous) return 'RISING';
  return null;
}

/**
 * Returns the rising problems (and villages) right now.
 * village: limit to one village (a vet sees only their own).
 */
export async function computeTrends({ now = new Date(), village = null } = {}) {
  const w = TREND_RULE.windowDays * DAY_MS;
  const recentStart = new Date(now.getTime() - w);
  const prevStart = new Date(now.getTime() - 2 * w);
  const cases = await Case.find({
    openedAt: { $gte: prevStart, $lte: now },
    ...(village ? { village } : {}),
  }, 'village signCategory openedAt').lean();

  // Count per (village, sign) and per village, in the two windows, plus a 14-day daily series.
  const groups = new Map();
  const bump = (key, village, sign, c) => {
    if (!groups.has(key)) groups.set(key, { village, sign, recent: 0, previous: 0, lastCaseAt: null, daily: Array(2 * TREND_RULE.windowDays).fill(0) });
    const g = groups.get(key);
    const t = new Date(c.openedAt).getTime();
    if (t >= recentStart.getTime()) g.recent++; else g.previous++;
    const dayIdx = Math.min(g.daily.length - 1, Math.floor((t - prevStart.getTime()) / DAY_MS));
    if (dayIdx >= 0) g.daily[dayIdx]++;
    if (!g.lastCaseAt || t > g.lastCaseAt.getTime()) g.lastCaseAt = new Date(t);
  };
  for (const c of cases) {
    if (!c.village) continue;
    bump(`${c.village}|*`, c.village, null, c);
    if (c.signCategory) bump(`${c.village}|${c.signCategory}`, c.village, c.signCategory, c);
  }

  const items = [];
  for (const g of groups.values()) {
    const lv = level(g.recent, g.previous);
    if (!lv) continue;
    items.push({
      ...g,
      level: lv,
      changePct: g.previous ? Math.round(((g.recent - g.previous) / g.previous) * 100) : null, // null: none last week
      id: `${g.village}|${g.sign ?? '*'}|${g.recent}`, // changes when the count changes, so the alert re-appears
    });
  }
  // A village-wide row is only interesting when no single problem explains it.
  const filtered = items.filter((it) => it.sign || !items.some((x) => x.sign && x.village === it.village));
  filtered.sort((a, b) => (a.level === b.level ? b.recent - a.recent : a.level === 'RISING_FAST' ? -1 : 1));
  return {
    generatedAt: now,
    rule: TREND_RULE,
    windows: { recentStart, prevStart },
    items: filtered,
  };
}
