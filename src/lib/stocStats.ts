// Statistici pentru stocul de produs finit (pagina Stoc → Analiză). Funcții pure, fără React.
import { SOON_DAYS, daysLeft, expState, type ExpState, type StocImport, type StocRow } from "./stoc";

/** Familia de produs, din descrierea Business Central. */
export function family(prod: string): string {
  const p = prod.toLowerCase();
  if (/^telemea/.test(p)) return "Telemea";
  if (/burduf/.test(p)) return "Brânză de burduf";
  if (/^cascaval/.test(p)) return "Cașcaval";
  if (/^cas\b/.test(p)) return "Caș";
  if (/smantana/.test(p)) return "Smântână";
  if (/proaspata|crema de branza/.test(p)) return "Brânză proaspătă";
  if (/maturata/.test(p)) return "Brânză maturată";
  if (/kefir|lapte batut|^sana\b/.test(p)) return "Lactate fermentate";
  return "Altele";
}

/** Marca: Pachet de Acasă, De la Ferma sau fără marcă. */
export function brand(prod: string): string {
  if (/pachet de acas|\bpda\b/i.test(prod)) return "Pachet de Acasă";
  if (/de la ferma|\bdlf\b/i.test(prod)) return "De la Ferma";
  return "Fără marcă";
}

export type Risk = { bad: number; soon: number; ok: number };
const addRisk = (r: Risk, s: ExpState, kg: number) => {
  if (s === "bad") r.bad += kg;
  else if (s === "soon") r.soon += kg;
  else r.ok += kg; // fără dată: socotit „OK” (nu se poate spune că e la risc)
};

export type Kpis = {
  kg: number;
  lots: number;
  prods: number;
  riskKg: number; // expirat + expiră curând
  riskPct: number; // 0..1
  badKg: number;
  /** Zile medii până la expirare, ponderat cu kg, doar loturile neexpirate cu dată. */
  avgDays: number | null;
  /** kg care expiră în următoarele 30 de zile (fără cele deja expirate). */
  in30Kg: number;
};

export function kpis(rows: StocRow[], today: string): Kpis {
  let kg = 0,
    riskKg = 0,
    badKg = 0,
    wDays = 0,
    wKg = 0,
    in30Kg = 0;
  for (const r of rows) {
    kg += r.kg;
    const d = daysLeft(r.exp, today);
    const s = expState(r.exp, today);
    if (s === "bad") badKg += r.kg;
    if (s === "bad" || s === "soon") riskKg += r.kg;
    if (d != null && d >= 0) {
      wDays += d * r.kg;
      wKg += r.kg;
      if (d <= 30) in30Kg += r.kg;
    }
  }
  return {
    kg,
    lots: rows.length,
    prods: new Set(rows.map((r) => r.prod)).size,
    riskKg,
    riskPct: kg ? riskKg / kg : 0,
    badKg,
    avgDays: wKg ? wDays / wKg : null,
    in30Kg,
  };
}

/** Intervale de zile până la expirare (ordonate). */
export const BUCKETS: { key: string; label: string; tone: "bad" | "soon" | "ok"; min: number; max: number }[] = [
  { key: "exp", label: "Expirat", tone: "bad", min: -Infinity, max: -1 },
  { key: "0-7", label: "0–7 zile", tone: "soon", min: 0, max: 7 },
  { key: "8-14", label: `8–${SOON_DAYS} zile`, tone: "soon", min: 8, max: SOON_DAYS },
  { key: "15-30", label: `${SOON_DAYS + 1}–30 zile`, tone: "ok", min: SOON_DAYS + 1, max: 30 },
  { key: "31-60", label: "31–60 zile", tone: "ok", min: 31, max: 60 },
  { key: "61-90", label: "61–90 zile", tone: "ok", min: 61, max: 90 },
  { key: "91-180", label: "91–180 zile", tone: "ok", min: 91, max: 180 },
  { key: "180+", label: "Peste 180 zile", tone: "ok", min: 181, max: Infinity },
];

export function expiryProfile(rows: StocRow[], today: string) {
  const out = BUCKETS.map((b) => ({ ...b, kg: 0, lots: 0 }));
  let noDate = 0;
  for (const r of rows) {
    const d = daysLeft(r.exp, today);
    if (d == null) {
      noDate += r.kg;
      continue;
    }
    const b = out.find((x) => d >= x.min && d <= x.max)!;
    b.kg += r.kg;
    b.lots++;
  }
  return { buckets: out, noDate };
}

/** kg care expiră în fiecare din următoarele `weeks` săptămâni (săptămâna 1 = azi … azi+6). */
export function weeklyExpiry(rows: StocRow[], today: string, weeks = 12) {
  const out = Array.from({ length: weeks }, (_, i) => {
    const start = new Date(Date.parse(today) + i * 7 * 864e5);
    return { i, start: start.toISOString().slice(0, 10), kg: 0, lots: 0 };
  });
  for (const r of rows) {
    const d = daysLeft(r.exp, today);
    if (d == null || d < 0) continue;
    const w = Math.floor(d / 7);
    if (w < weeks) {
      out[w].kg += r.kg;
      out[w].lots++;
    }
  }
  return out;
}

/** Grupare după o cheie, cu kg pe stări; sortat descrescător după total. */
export function groupRisk(rows: StocRow[], today: string, key: (r: StocRow) => string) {
  const m = new Map<string, Risk & { lots: number }>();
  for (const r of rows) {
    const k = key(r);
    const g = m.get(k) ?? { bad: 0, soon: 0, ok: 0, lots: 0 };
    addRisk(g, expState(r.exp, today), r.kg);
    g.lots++;
    m.set(k, g);
  }
  return [...m].map(([label, g]) => ({ label, ...g, total: g.bad + g.soon + g.ok })).sort((a, b) => b.total - a.total);
}

/** Împărțirea totalului după o cheie (pentru bara segmentată). „Altele”/„Fără marcă” la final. */
export function split(rows: StocRow[], key: (r: StocRow) => string, last?: string) {
  const m = new Map<string, number>();
  for (const r of rows) m.set(key(r), (m.get(key(r)) ?? 0) + r.kg);
  return [...m].map(([label, kg]) => ({ label, kg })).sort((a, b) => (a.label === last ? 1 : b.label === last ? -1 : b.kg - a.kg));
}

/** Loturile de vândut întâi (FEFO): expirate și cele care expiră curând, cele mai vechi primele. */
export function sellFirst(rows: StocRow[], today: string, n = 15) {
  return rows
    .filter((r) => ["bad", "soon"].includes(expState(r.exp, today)))
    .sort((a, b) => a.exp.localeCompare(b.exp) || b.kg - a.kg)
    .slice(0, n);
}

/** Evoluția stocului de la o încărcare la alta; „la risc” e socotit față de ziua încărcării. */
export function trend(imports: StocImport[], filter: (r: StocRow) => boolean) {
  return [...imports]
    .sort((a, b) => a.ts - b.ts)
    .map((im) => {
      const d = new Date(im.ts);
      const day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
      const rs = im.rows.filter(filter);
      const k = kpis(rs, day);
      return { ts: im.ts, kg: k.kg, risk: k.riskKg };
    });
}

/** Valori „rotunde” pentru axă: 0 … max, 4–5 diviziuni. */
export function niceTicks(max: number, count = 4): number[] {
  if (!(max > 0)) return [0, 1];
  const raw = max / count;
  const p = Math.pow(10, Math.floor(Math.log10(raw)));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * p).find((s) => s >= raw)!;
  const top = Math.ceil(max / step) * step;
  return Array.from({ length: Math.round(top / step) + 1 }, (_, i) => +(i * step).toFixed(6));
}
