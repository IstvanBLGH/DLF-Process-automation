// Stoc produs finit – importat din exportul Business Central (Power BI → Excel).
// Coloane așteptate: Item_Card_Excel[Description], Stoc_Unificat[Gestiune_Sursa], Stoc_Unificat[Lot],
// [TotalKG], [MinDataExp], [SumCantitate], [MinBase_Unit_of_Measure]
import type { Cell } from "./xlsx";

export type StocRow = {
  id: string;
  prod: string; // descriere produs
  gest: string; // gestiune (DEP-04, DEP-17)
  lot: string;
  kg: number; // total kg
  exp: string; // data expirării, YYYY-MM-DD ("" dacă lipsește)
  cant: number; // cantitate în unitatea de bază
  um: string; // KG / BUC
};
export type StocImport = { id: string; ts: number; by: string; file: string; rows: StocRow[] };

/** Sub atâtea zile până la expirare lotul e marcat „expiră curând”. */
export const SOON_DAYS = 14;

const COLS: [keyof Omit<StocRow, "id">, RegExp][] = [
  ["prod", /description|descriere|denumire|produs/i],
  ["gest", /gestiune|depozit|location/i],
  ["lot", /\blot\b/i],
  ["kg", /total\s*_?kg|\bkg\b/i],
  ["exp", /exp|valabil/i],
  ["cant", /cantitate|quantity|\bcant\b/i],
  ["um", /unit_of_measure|unit of measure|\bum\b|u\.m/i],
];

export function parseNum(v: Cell): number {
  if (typeof v === "number") return v;
  let s = String(v ?? "").replace(/\s/g, "");
  if (!s) return 0;
  if (s.includes(",") && s.includes(".")) s = s.lastIndexOf(",") > s.lastIndexOf(".") ? s.replace(/\./g, "").replace(",", ".") : s.replace(/,/g, "");
  else s = s.replace(",", ".");
  const n = Number(s);
  return Number.isFinite(n) ? n : 0;
}

const pad = (n: number) => String(n).padStart(2, "0");
const isoOf = (y: number, m: number, d: number) => (y > 1900 && m >= 1 && m <= 12 && d >= 1 && d <= 31 ? `${y}-${pad(m)}-${pad(d)}` : "");

/** Data din export: număr Excel, 3/22/2027 (lună/zi/an, ca în Business Central), 22.03.2027 sau 2027-03-22. */
export function parseDate(v: Cell): string {
  if (v == null || v === "") return "";
  if (typeof v === "number") {
    const d = new Date(Math.round((v - 25569) * 864e5));
    return isoOf(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
  }
  const s = String(v).trim();
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return isoOf(+m[1], +m[2], +m[3]);
  m = s.match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})/);
  if (m) return isoOf(+m[3], +m[2], +m[1]);
  m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (m) return +m[1] > 12 ? isoOf(+m[3], +m[2], +m[1]) : isoOf(+m[3], +m[1], +m[2]);
  if (/^\d+(\.\d+)?$/.test(s)) return parseDate(Number(s));
  return "";
}

/** Numele depozitelor după codul din Business Central. Ordinea dă și culoarea fixă din grafice. */
export const GESTIUNI: { re: RegExp; name: string }[] = [
  { re: /^dep\s*-?\s*0*4$/i, name: "Depozit Unirea" },
  { re: /^dep\s*-?\s*0*17$/i, name: "Depozit Caroli" },
  { re: /^dep\s*-?\s*0*10$/i, name: "Online" },
  { re: /eurobest/i, name: "Eurobest" },
];
/** „DEP-04” → „Depozit Unirea”; un cod necunoscut rămâne cum e. */
export const gestName = (code: string) => GESTIUNI.find((g) => g.re.test(code.trim()))?.name ?? (code || "—");
/** Poziția fixă a gestiunii (pentru culoare); cele necunoscute după. */
export const gestIndex = (code: string) => {
  const i = GESTIUNI.findIndex((g) => g.re.test(code.trim()));
  return i < 0 ? GESTIUNI.length : i;
};

/** „DEP-17 (Business Central)” → „DEP-17” */
export const cleanGest = (s: string) => s.replace(/\s*\(business central\)\s*/i, "").trim();
const cleanProd = (s: string) => s.replace(/\s+/g, " ").trim();

/** Transformă tabelul citit din fișier în rânduri de stoc. Aruncă eroare dacă nu recunoaște capul de tabel. */
export function rowsFromTable(t: Cell[][], newId: () => string): { rows: StocRow[]; skipped: number } {
  const hi = t.findIndex((r) => r.some((c) => typeof c === "string" && COLS[0][1].test(c)));
  if (hi < 0) throw new Error("Nu găsesc capul de tabel (coloana cu descrierea produsului).");
  const head = t[hi].map((c) => String(c ?? ""));
  const idx = {} as Record<keyof Omit<StocRow, "id">, number>;
  for (const [k, re] of COLS) idx[k] = head.findIndex((h, i) => re.test(h) && !Object.values(idx).includes(i));
  const missing = COLS.filter(([k]) => idx[k] < 0 && k !== "um").map(([k]) => k);
  if (missing.length) throw new Error("Lipsesc coloanele: " + missing.join(", ") + ". Verifică exportul.");
  const rows: StocRow[] = [];
  let skipped = 0;
  for (const r of t.slice(hi + 1)) {
    const prod = cleanProd(String(r[idx.prod] ?? ""));
    if (!prod || /^total/i.test(prod)) {
      if (r.some((c) => c != null && c !== "")) skipped++;
      continue;
    }
    rows.push({
      id: newId(),
      prod,
      gest: cleanGest(String(r[idx.gest] ?? "")),
      lot: String(r[idx.lot] ?? "").trim(),
      kg: parseNum(r[idx.kg]),
      exp: parseDate(r[idx.exp]),
      cant: parseNum(r[idx.cant]),
      um:
        idx.um >= 0
          ? String(r[idx.um] ?? "")
              .trim()
              .toUpperCase()
          : "",
    });
  }
  return { rows, skipped };
}

export const todayIso = () => {
  const d = new Date();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};
/** Zile până la expirare (negativ = expirat). null dacă nu are dată. */
export function daysLeft(exp: string, today = todayIso()): number | null {
  if (!exp || !today) return null;
  return Math.round((Date.parse(exp) - Date.parse(today)) / 864e5);
}
export type ExpState = "bad" | "soon" | "ok" | "none";
export function expState(exp: string, today?: string): ExpState {
  const d = daysLeft(exp, today);
  return d == null ? "none" : d < 0 ? "bad" : d <= SOON_DAYS ? "soon" : "ok";
}

export const fDate = (iso: string) => (iso ? `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}` : "—");
export const fNum = (n: number, max = 2) => (n || 0).toLocaleString("ro-RO", { maximumFractionDigits: max });
export const fTs = (ts: number) =>
  new Date(ts).toLocaleString("ro-RO", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
