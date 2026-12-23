"use client";
// Stoc → Analiză: indicatori, profil de expirare, calendar, familii, top produse, împărțiri, evoluție, FEFO.
// Culori verificate cu validatorul de palete (fond alb):
//  - stare: expirat #dc3c3d, expiră curând #f2a600, OK gri de context #c9c4c2 (roșu/verde nu se disting la daltonism)
//  - serii: albastru #257de0, portocaliu #f47230, turcoaz #00b894, violet #6a4ce2 (culoare fixă pe gestiune / marcă)
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { SOON_DAYS, expState, fDate, fNum, gestIndex, gestName, type StocImport, type StocRow } from "@/lib/stoc";
import { brand, expiryProfile, family, groupRisk, kpis, niceTicks, sellFirst, split, trend, weeklyExpiry, type Risk } from "@/lib/stocStats";

const C = {
  bad: "#dc3c3d",
  soon: "#f2a600",
  ok: "#c9c4c2",
  // sloturile 1–3 din paleta de referință + violet (galbenul, slotul 4, ar semăna cu „expiră curând”); validate ca bară segmentată
  s: ["#257de0", "#f47230", "#00b894", "#6a4ce2"],
  grid: "#e7e7e7",
  axis: "#c2c2c2",
};
const RISK_KEYS: { k: keyof Risk; name: string; color: string }[] = [
  { k: "bad", name: "Expirat", color: C.bad },
  { k: "soon", name: `Expiră în ${SOON_DAYS} zile`, color: C.soon },
  { k: "ok", name: "OK", color: C.ok },
];
const BRANDS = ["Pachet de Acasă", "De la Ferma", "Fără marcă"];
const pct = (x: number) => (x * 100).toLocaleString("ro-RO", { maximumFractionDigits: x < 0.1 ? 1 : 0 }) + "%";
const kgS = (n: number) => `${fNum(n, n < 10 ? 1 : 0)} kg`;

/* ---------------- tooltip comun ---------------- */
type TipLine = { color?: string; name: string; value: string };
type Tip = { x: number; y: number; title: string; lines: TipLine[] } | null;
function useTip() {
  const [tip, setTip] = useState<Tip>(null);
  const bind = (title: string, lines: TipLine[]) => ({
    tabIndex: 0,
    onPointerMove: (e: React.PointerEvent) => setTip({ x: e.clientX, y: e.clientY, title, lines }),
    onPointerLeave: () => setTip(null),
    onFocus: (e: React.FocusEvent<HTMLElement>) => {
      const b = e.currentTarget.getBoundingClientRect();
      setTip({ x: b.left + b.width / 2, y: b.top, title, lines });
    },
    onBlur: () => setTip(null),
    "aria-label": `${title}: ${lines.map((l) => `${l.name} ${l.value}`).join(", ")}`,
  });
  const node = tip && (
    <div
      role="tooltip"
      className="pointer-events-none fixed z-[60] min-w-36 rounded-xl border border-black/10 bg-white px-3 py-2 text-[13px] shadow-lg"
      style={{
        left: Math.min(tip.x + 14, (typeof window !== "undefined" ? window.innerWidth : 9999) - 230),
        top: Math.max(8, tip.y - 12),
        transform: "translateY(-100%)",
      }}
    >
      <div className="mb-1 font-medium text-muted">{tip.title}</div>
      {tip.lines.map((l) => (
        <div key={l.name} className="flex items-center gap-2">
          {l.color && <span className="h-[3px] w-3 rounded-full" style={{ background: l.color }} />}
          <b className="tabular-nums text-ink">{l.value}</b>
          <span className="text-muted">{l.name}</span>
        </div>
      ))}
    </div>
  );
  return { bind, node };
}
type Bind = ReturnType<typeof useTip>["bind"];

/* ---------------- card cu grafic / tabel ---------------- */
function ChartCard({
  title,
  insight,
  table,
  children,
  wide,
}: {
  title: string;
  insight?: ReactNode;
  table: { head: string[]; rows: (string | number)[][]; num?: number[] };
  children: ReactNode;
  wide?: boolean;
}) {
  const [asTable, setAsTable] = useState(false);
  return (
    <section className={`card min-w-0 p-4 md:p-5 ${wide ? "lg:col-span-2" : ""}`}>
      <div className="mb-3 flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <h3 className="font-semibold leading-snug">{title}</h3>
          {insight && <p className="mt-0.5 text-[13.5px] text-muted">{insight}</p>}
        </div>
        <div className="seg shrink-0 !p-0.5">
          <button aria-pressed={!asTable} onClick={() => setAsTable(false)} className="!min-h-8 !px-2.5 !text-[12.5px]">
            Grafic
          </button>
          <button aria-pressed={asTable} onClick={() => setAsTable(true)} className="!min-h-8 !px-2.5 !text-[12.5px]">
            Tabel
          </button>
        </div>
      </div>
      {asTable ? (
        <div className="max-h-96 overflow-auto rounded-xl border border-line">
          <table className="w-full text-[13px]">
            <thead className="sticky top-0 bg-canvas text-left text-muted">
              <tr>
                {table.head.map((h, i) => (
                  <th key={h} className={`px-2.5 py-1.5 font-medium ${table.num?.includes(i) ? "text-right" : ""}`}>
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {table.rows.map((r, i) => (
                <tr key={i} className="border-t border-line">
                  {r.map((c, j) => (
                    <td key={j} className={`px-2.5 py-1.5 ${table.num?.includes(j) ? "text-right tabular-nums whitespace-nowrap" : ""}`}>
                      {c}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        children
      )}
    </section>
  );
}

function Legend({ items }: { items: { name: string; color: string; line?: boolean }[] }) {
  return (
    <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-[12.5px] text-muted">
      {items.map((i) => (
        <span key={i.name} className="inline-flex items-center gap-1.5">
          <span className={i.line ? "h-[2px] w-3.5 rounded-full" : "h-2.5 w-2.5 rounded-[3px]"} style={{ background: i.color }} />
          {i.name}
        </span>
      ))}
    </div>
  );
}

/* ---------------- bare orizontale (simple sau stivuite) ---------------- */
type BarItem = { label: string; parts: { key: string; v: number; color: string; name: string }[]; total: number };
function HBars({ items, bind, max }: { items: BarItem[]; bind: Bind; max?: number }) {
  const m = max ?? Math.max(1, ...items.map((i) => i.total));
  return (
    <div className="space-y-2.5">
      {items.map((it) => {
        const parts = it.parts.filter((p) => p.v > 0);
        return (
          <div key={it.label} className="grid grid-cols-1 items-center gap-x-3 gap-y-0.5 sm:grid-cols-[minmax(0,11rem)_1fr]">
            <div className="line-clamp-2 text-[13px] leading-snug text-ink" title={it.label}>
              {it.label}
            </div>
            <div className="flex min-w-0 items-center">
              <div
                className="flex h-4 gap-[2px] rounded-r-[4px] outline-none focus-visible:ring-2 focus-visible:ring-brand/40"
                style={{ width: `calc((100% - 4.5rem) * ${it.total / m})`, minWidth: it.total > 0 ? 3 : 0 }}
                {...bind(
                  it.label,
                  parts.length ? parts.map((p) => ({ color: p.color, name: p.name, value: kgS(p.v) })) : [{ name: "", value: "0 kg" }],
                )}
              >
                {parts.map((p, i) => (
                  <div
                    key={p.key}
                    className={`h-full transition hover:brightness-110 ${i === parts.length - 1 ? "rounded-r-[4px]" : ""}`}
                    style={{ flex: `${p.v} 1 0`, background: p.color, minWidth: 2 }}
                  />
                ))}
              </div>
              <span className="ml-2 whitespace-nowrap text-[12.5px] text-ink tabular-nums">{kgS(it.total)}</span>
            </div>
          </div>
        );
      })}
    </div>
  );
}

/* ---------------- coloane (calendar pe săptămâni) ---------------- */
function Columns({ items, bind }: { items: { label: string; title: string; v: number; color: string; name: string; sub?: string }[]; bind: Bind }) {
  const ticks = niceTicks(Math.max(...items.map((i) => i.v), 1));
  const top = ticks[ticks.length - 1];
  const peak = items.reduce((a, b) => (b.v > a.v ? b : a), items[0]);
  return (
    <div className="flex gap-2 pt-5">
      <div className="relative h-48 w-10 shrink-0 text-right text-[11.5px] text-muted tabular-nums">
        {ticks.map((t) => (
          <span key={t} className="absolute right-0 -translate-y-1/2" style={{ bottom: `${(t / top) * 100}%` }}>
            {t >= 10000 ? `${fNum(t / 1000, 1)}K` : fNum(t, 0)}
          </span>
        ))}
      </div>
      <div className="min-w-0 flex-1">
        <div className="relative h-48">
          {ticks.map((t) => (
            <div key={t} className="absolute inset-x-0 h-px" style={{ bottom: `${(t / top) * 100}%`, background: t === 0 ? C.axis : C.grid }} />
          ))}
          <div className="absolute inset-0 flex items-end">
            {items.map((it) => (
              <div
                key={it.label}
                className="group relative flex h-full flex-1 items-end justify-center outline-none focus-visible:bg-brand/5"
                {...bind(it.title, [{ color: it.color, name: it.name, value: kgS(it.v) }, ...(it.sub ? [{ name: "", value: it.sub }] : [])])}
              >
                <div
                  className="w-full max-w-6 rounded-t-[4px] transition group-hover:brightness-110"
                  style={{ height: `${(it.v / top) * 100}%`, background: it.color, minHeight: it.v > 0 ? 2 : 0 }}
                />
                {it === peak && it.v > 0 && (
                  <span
                    className="absolute -translate-y-full whitespace-nowrap pb-1 text-[11.5px] font-medium text-ink tabular-nums"
                    style={{ bottom: `${(it.v / top) * 100}%` }}
                  >
                    {fNum(it.v, 0)}
                  </span>
                )}
              </div>
            ))}
          </div>
        </div>
        <div className="mt-1 flex text-[11px] text-muted">
          {items.map((it, i) => (
            <span key={it.label} className={`flex-1 text-center ${i % 2 ? "hidden sm:block" : ""}`}>
              {it.label}
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}

/* ---------------- bară segmentată înaltă (o împărțire a totalului) ---------------- */
function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [w, setW] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setW(e.contentRect.width));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, w] as const;
}
function SegBar({ title, parts, bind }: { title: string; parts: { label: string; kg: number; color: string }[]; bind: Bind }) {
  const [ref, w] = useWidth<HTMLDivElement>();
  const total = parts.reduce((a, p) => a + p.kg, 0) || 1;
  const shown = parts.filter((p) => p.kg > 0);
  const gaps = (shown.length - 1) * 2;
  return (
    <div>
      <div className="mb-1.5 text-[13px] font-medium text-ink">{title}</div>
      <div ref={ref} className="flex h-7 gap-[2px]">
        {shown.map((p) => {
          const share = p.kg / total;
          const px = (w - gaps) * share;
          const label = pct(share);
          const fits = px >= label.length * 7.5 + 14;
          return (
            <div
              key={p.label}
              className="flex items-center rounded-[4px] px-2 text-[12.5px] font-semibold text-white outline-none transition hover:brightness-110 focus-visible:ring-2 focus-visible:ring-brand/40"
              style={{ flex: `${p.kg} 1 0`, background: p.color, minWidth: 2 }}
              {...bind(p.label, [{ color: p.color, name: label, value: kgS(p.kg) }])}
            >
              {fits && label}
            </div>
          );
        })}
      </div>
      <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[12.5px] text-muted">
        {shown.map((p) => (
          <span key={p.label} className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-[3px]" style={{ background: p.color }} />
            {p.label} <span className="text-ink tabular-nums">{kgS(p.kg)}</span>
          </span>
        ))}
      </div>
    </div>
  );
}

/* ---------------- linii (evoluția stocului între încărcări) ---------------- */
function Lines({ points }: { points: { ts: number; kg: number; risk: number }[] }) {
  const [ref, w] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const H = 210,
    L = 48,
    R = 16,
    T = 12,
    B = 26;
  const ticks = niceTicks(Math.max(...points.map((p) => p.kg), 1));
  const top = ticks[ticks.length - 1];
  const t0 = points[0].ts,
    t1 = points[points.length - 1].ts;
  const x = (ts: number) => L + ((ts - t0) / Math.max(1, t1 - t0)) * Math.max(1, w - L - R);
  const y = (v: number) => T + (1 - v / top) * (H - T - B);
  const series = [
    { key: "kg" as const, name: "Stoc total", color: C.s[0] },
    { key: "risk" as const, name: "La risc (expirat + ≤14 zile)", color: C.bad },
  ];
  const fD = (ts: number) => new Date(ts).toLocaleDateString("ro-RO", { day: "2-digit", month: "2-digit" });
  const hp = hover != null ? points[hover] : null;
  const xTicks = points.length <= 6 ? points : [points[0], points[Math.floor(points.length / 2)], points[points.length - 1]];
  return (
    <div ref={ref} className="relative">
      {w > 0 && (
        <svg
          width={w}
          height={H}
          className="block touch-none"
          onPointerMove={(e) => {
            const bx = e.currentTarget.getBoundingClientRect().left;
            const px = e.clientX - bx;
            let best = 0;
            points.forEach((p, i) => Math.abs(x(p.ts) - px) < Math.abs(x(points[best].ts) - px) && (best = i));
            setHover(best);
          }}
          onPointerLeave={() => setHover(null)}
          role="img"
          aria-label={`Evoluția stocului: ${points.map((p) => `${fD(p.ts)} ${kgS(p.kg)}, la risc ${kgS(p.risk)}`).join("; ")}`}
        >
          {ticks.map((t) => (
            <g key={t}>
              <line x1={L} x2={w - R} y1={y(t)} y2={y(t)} stroke={t === 0 ? C.axis : C.grid} strokeWidth={1} />
              <text x={L - 8} y={y(t)} dy="0.35em" textAnchor="end" fontSize={11.5} fill="#6e6266" className="tabular-nums">
                {t >= 10000 ? `${fNum(t / 1000, 1)}K` : fNum(t, 0)}
              </text>
            </g>
          ))}
          {xTicks.map((p) => (
            <text key={p.ts} x={x(p.ts)} y={H - 6} textAnchor="middle" fontSize={11.5} fill="#6e6266">
              {fD(p.ts)}
            </text>
          ))}
          {hp && <line x1={x(hp.ts)} x2={x(hp.ts)} y1={T} y2={H - B} stroke={C.axis} strokeWidth={1} />}
          {series.map((s) => (
            <g key={s.key}>
              <polyline
                fill="none"
                stroke={s.color}
                strokeWidth={2}
                strokeLinejoin="round"
                strokeLinecap="round"
                points={points.map((p) => `${x(p.ts)},${y(p[s.key])}`).join(" ")}
              />
              {[hp ?? points[points.length - 1]].map((p) => (
                <circle key={p.ts} cx={x(p.ts)} cy={y(p[s.key])} r={4} fill={s.color} stroke="#fff" strokeWidth={2} />
              ))}
            </g>
          ))}
        </svg>
      )}
      {hp && (
        <div
          className="pointer-events-none absolute top-0 z-10 min-w-40 rounded-xl border border-black/10 bg-white px-3 py-2 text-[13px] shadow-lg"
          style={{ left: Math.min(Math.max(0, x(hp.ts) + 10), Math.max(0, w - 190)) }}
        >
          <div className="mb-1 font-medium text-muted">
            {new Date(hp.ts).toLocaleString("ro-RO", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" })}
          </div>
          {series.map((s) => (
            <div key={s.key} className="flex items-center gap-2">
              <span className="h-[3px] w-3 rounded-full" style={{ background: s.color }} />
              <b className="tabular-nums">{kgS(hp[s.key])}</b>
              <span className="text-muted">{s.name}</span>
            </div>
          ))}
        </div>
      )}
      <Legend items={series.map((s) => ({ name: s.name, color: s.color, line: true }))} />
    </div>
  );
}

/* ---------------- pagina de analiză ---------------- */
export function Analiza({
  rows,
  imports,
  curId,
  scope,
  today,
}: {
  rows: StocRow[];
  imports: StocImport[];
  curId: string;
  /** filtrele de gestiune + căutare (pentru evoluție și comparația cu încărcarea anterioară) */
  scope: (r: StocRow) => boolean;
  today: string;
}) {
  const { bind, node: tipNode } = useTip();
  const k = useMemo(() => kpis(rows, today), [rows, today]);
  const prof = useMemo(() => expiryProfile(rows, today), [rows, today]);
  const weeks = useMemo(() => weeklyExpiry(rows, today, 12), [rows, today]);
  const fams = useMemo(() => groupRisk(rows, today, (r) => family(r.prod)), [rows, today]);
  const prods = useMemo(() => groupRisk(rows, today, (r) => r.prod), [rows, today]);
  // culoarea urmează gestiunea / marca, nu locul în clasament (filtrele nu schimbă culorile)
  const gestSplit = useMemo(
    () => split(rows, (r) => r.gest || "—").map((g) => ({ ...g, label: gestName(g.label), color: C.s[gestIndex(g.label)] ?? C.ok })),
    [rows],
  );
  const brandSplit = useMemo(
    () => split(rows, (r) => brand(r.prod), "Fără marcă").map((g) => ({ ...g, color: C.s[BRANDS.indexOf(g.label)] ?? C.ok })),
    [rows],
  );
  const fefo = useMemo(() => sellFirst(rows, today, 15), [rows, today]);
  const tr = useMemo(() => {
    const upto = imports.filter((i) => i.ts <= (imports.find((x) => x.id === curId)?.ts ?? Infinity));
    return trend(upto.slice(0, 30), scope);
  }, [imports, curId, scope]);
  const prev = tr.length > 1 ? tr[tr.length - 2] : null;
  const delta = prev ? tr[tr.length - 1].kg - prev.kg : null;

  if (!rows.length) return <div className="card p-6 text-center text-muted">Nu sunt date pentru filtrul ales.</div>;

  const riskItems = (g: { label: string; bad: number; soon: number; ok: number; total: number }): BarItem => ({
    label: g.label,
    total: g.total,
    parts: RISK_KEYS.map((r) => ({ key: r.k, v: g[r.k], color: r.color, name: r.name })),
  });
  const peakWeek = weeks.reduce((a, b) => (b.kg > a.kg ? b : a), weeks[0]);
  const riskiestFam = [...fams].sort((a, b) => b.bad + b.soon - (a.bad + a.soon))[0];
  const top10 = prods.slice(0, 10);
  const top10Share = k.kg ? top10.reduce((a, p) => a + p.total, 0) / k.kg : 0;
  const riskRows = (g: typeof fams) => g.map((f) => [f.label, f.lots, fNum(f.total, 1), fNum(f.bad, 1), fNum(f.soon, 1), fNum(f.ok, 1)]);
  const riskHead = ["", "Loturi", "Total kg", "Expirat kg", `≤${SOON_DAYS} zile kg`, "OK kg"];

  return (
    <div className="space-y-4">
      {/* indicatori */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4 [&>*]:min-w-0">
        <Kpi
          label="Stoc la risc"
          value={pct(k.riskPct)}
          sub={`${kgS(k.riskKg)} expirat sau ≤${SOON_DAYS} zile`}
          tone={k.badKg > 0 ? "bad" : k.riskKg > 0 ? "warn" : undefined}
        />
        <Kpi label="Durată medie rămasă" value={k.avgDays == null ? "—" : `${fNum(k.avgDays, 0)} zile`} sub="ponderat cu kg, loturi neexpirate" />
        <Kpi label="Expiră în 30 de zile" value={kgS(k.in30Kg)} sub={k.kg ? `${pct(k.in30Kg / k.kg)} din stoc` : ""} />
        <Kpi
          label="Față de încărcarea anterioară"
          value={delta == null ? "—" : `${delta > 0 ? "+" : delta < 0 ? "−" : ""}${kgS(Math.abs(delta))}`}
          sub={
            prev
              ? `${prev.kg ? pct(Math.abs(delta!) / prev.kg) : "—"} ${delta! >= 0 ? "mai mult" : "mai puțin"} decât la ${fDate(new Date(prev.ts).toISOString().slice(0, 10))}`
              : "o singură încărcare până acum"
          }
        />
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <ChartCard
          title="Profil de expirare"
          insight={
            <>
              <b className="text-ink">{pct(k.riskPct)}</b> din stoc ({kgS(k.riskKg)}) e expirat sau expiră în {SOON_DAYS} zile.
              {prof.noDate > 0 && ` ${kgS(prof.noDate)} fără dată de expirare.`}
            </>
          }
          table={{
            head: ["Interval", "Loturi", "kg", "% din stoc"],
            num: [1, 2, 3],
            rows: prof.buckets.map((b) => [b.label, b.lots, fNum(b.kg, 1), k.kg ? pct(b.kg / k.kg) : "—"]),
          }}
        >
          <HBars
            bind={bind}
            items={prof.buckets.map((b) => ({
              label: b.label,
              total: b.kg,
              parts: [{ key: b.key, v: b.kg, color: C[b.tone], name: `${b.lots} ${b.lots === 1 ? "lot" : "loturi"}` }],
            }))}
          />
          <Legend items={RISK_KEYS.map((r) => ({ name: r.name, color: r.color }))} />
        </ChartCard>

        <ChartCard
          title="Calendar de expirare – următoarele 12 săptămâni"
          insight={
            peakWeek.kg > 0 ? (
              <>
                Vârful: săptămâna din <b className="text-ink">{fDate(peakWeek.start)}</b>, cu {kgS(peakWeek.kg)} ({peakWeek.lots}{" "}
                {peakWeek.lots === 1 ? "lot" : "loturi"}).
              </>
            ) : (
              "Nimic nu expiră în următoarele 12 săptămâni."
            )
          }
          table={{
            head: ["Săptămâna de la", "Loturi", "kg"],
            num: [1, 2],
            rows: weeks.map((w) => [fDate(w.start), w.lots, fNum(w.kg, 1)]),
          }}
        >
          <Columns
            bind={bind}
            items={weeks.map((w) => ({
              label: fDate(w.start).slice(0, 5),
              title: `Săptămâna din ${fDate(w.start)}`,
              v: w.kg,
              color: w.i < 2 ? C.soon : C.s[0],
              name: "expiră",
              sub: `${w.lots} ${w.lots === 1 ? "lot" : "loturi"}`,
            }))}
          />
          <Legend
            items={[
              { name: `Primele 2 săptămâni`, color: C.soon },
              { name: "Mai târziu", color: C.s[0] },
            ]}
          />
        </ChartCard>

        <ChartCard
          title="Pe familii de produse"
          insight={
            <>
              <b className="text-ink">{fams[0].label}</b> ține {pct(fams[0].total / (k.kg || 1))} din stoc.
              {riskiestFam && riskiestFam.bad + riskiestFam.soon > 0 && (
                <>
                  {" "}
                  Cel mai mare risc: <b className="text-ink">{riskiestFam.label}</b> ({kgS(riskiestFam.bad + riskiestFam.soon)}).
                </>
              )}
            </>
          }
          table={{ head: ["Familie", ...riskHead.slice(1)], num: [1, 2, 3, 4, 5], rows: riskRows(fams) }}
        >
          <HBars bind={bind} items={fams.map(riskItems)} />
          <Legend items={RISK_KEYS.map((r) => ({ name: r.name, color: r.color }))} />
        </ChartCard>

        <ChartCard
          title="Top 10 produse după stoc"
          insight={
            <>
              Primele 10 produse țin <b className="text-ink">{pct(top10Share)}</b> din stoc ({prods.length} produse în total).
            </>
          }
          table={{ head: ["Produs", ...riskHead.slice(1)], num: [1, 2, 3, 4, 5], rows: riskRows(prods) }}
        >
          <HBars bind={bind} items={top10.map(riskItems)} />
          <Legend items={RISK_KEYS.map((r) => ({ name: r.name, color: r.color }))} />
        </ChartCard>

        <ChartCard
          title="Împărțirea stocului"
          insight={
            gestSplit.length > 1 ? (
              <>
                <b className="text-ink">{gestSplit[0].label}</b> are {pct(gestSplit[0].kg / (k.kg || 1))} din kg;{" "}
                <b className="text-ink">{brandSplit[0].label}</b> e marca principală ({pct(brandSplit[0].kg / (k.kg || 1))}).
              </>
            ) : (
              <>
                <b className="text-ink">{brandSplit[0].label}</b> e marca principală ({pct(brandSplit[0].kg / (k.kg || 1))}).
              </>
            )
          }
          table={{
            head: ["Împărțire", "", "kg", "% din stoc"],
            num: [2, 3],
            rows: [
              ...gestSplit.map((g) => ["Gestiune", g.label, fNum(g.kg, 1), pct(g.kg / (k.kg || 1))]),
              ...brandSplit.slice(0, 3).map((g) => ["Marcă", g.label, fNum(g.kg, 1), pct(g.kg / (k.kg || 1))]),
            ],
          }}
        >
          <div className="space-y-5">
            <SegBar title="Pe gestiuni" parts={gestSplit} bind={bind} />
            <SegBar title="Pe mărci" parts={brandSplit.slice(0, 3)} bind={bind} />
          </div>
        </ChartCard>

        <ChartCard
          title="Evoluția stocului"
          insight={
            tr.length > 1 ? (
              <>
                {tr.length} încărcări. Stoc la risc acum: <b className="text-ink">{kgS(tr[tr.length - 1].risk)}</b>
                {prev && ` (față de ${kgS(prev.risk)} la încărcarea anterioară)`}.
              </>
            ) : (
              "Graficul apare după a doua încărcare a stocului."
            )
          }
          table={{
            head: ["Încărcare", "Stoc kg", "La risc kg"],
            num: [1, 2],
            rows: [...tr].reverse().map((p) => [new Date(p.ts).toLocaleString("ro-RO"), fNum(p.kg, 1), fNum(p.risk, 1)]),
          }}
        >
          {tr.length > 1 ? <Lines points={tr} /> : <div className="grid h-40 place-items-center text-[14px] text-muted">O singură încărcare</div>}
        </ChartCard>

        <ChartCard
          wide
          title="De vândut întâi (FEFO)"
          insight={
            fefo.length ? (
              <>Loturile expirate și cele care expiră în {SOON_DAYS} zile, cele mai vechi primele. Prioritate pentru vânzări și logistică.</>
            ) : (
              "Niciun lot expirat sau aproape de expirare."
            )
          }
          table={{
            head: ["Produs", "Gestiune", "Lot", "Expiră", "kg", "Cantitate"],
            num: [4, 5],
            rows: fefo.map((r) => [r.prod, gestName(r.gest), r.lot, fDate(r.exp), fNum(r.kg, 2), `${fNum(r.cant, 2)} ${r.um}`]),
          }}
        >
          {fefo.length ? (
            <div className="overflow-x-auto">
              <table className="w-full text-[13.5px]">
                <thead className="text-left text-[12.5px] text-muted">
                  <tr>
                    <th className="py-1.5 pr-3 font-medium">Produs</th>
                    <th className="py-1.5 pr-3 font-medium">Gest.</th>
                    <th className="hidden py-1.5 pr-3 font-medium sm:table-cell">Lot</th>
                    <th className="py-1.5 pr-3 font-medium">Expiră</th>
                    <th className="py-1.5 text-right font-medium">kg</th>
                  </tr>
                </thead>
                <tbody>
                  {fefo.map((r) => {
                    const s = expState(r.exp, today);
                    return (
                      <tr key={r.id} className="border-t border-line">
                        <td className="py-2 pr-3">{r.prod}</td>
                        <td className="py-2 pr-3 whitespace-nowrap">{gestName(r.gest)}</td>
                        <td className="hidden py-2 pr-3 whitespace-nowrap text-muted sm:table-cell">{r.lot}</td>
                        <td className="py-2 pr-3 whitespace-nowrap">
                          <span className="inline-flex items-center gap-1.5">
                            <span className="h-2 w-2 rounded-full" style={{ background: s === "bad" ? C.bad : C.soon }} />
                            {fDate(r.exp)}
                            <span className="hidden text-[12px] text-muted sm:inline">{s === "bad" ? "expirat" : "curând"}</span>
                          </span>
                        </td>
                        <td className="py-2 text-right font-semibold whitespace-nowrap tabular-nums">{fNum(r.kg, 2)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="grid h-24 place-items-center text-[14px] text-muted">Totul e în termen ✓</div>
          )}
        </ChartCard>
      </div>
      {tipNode}
    </div>
  );
}

function Kpi({ label, value, sub, tone }: { label: string; value: string; sub?: string; tone?: "bad" | "warn" }) {
  const c = tone === "bad" ? "border-bad/40 bg-bad-soft" : tone === "warn" ? "border-warn/40 bg-warn-soft" : "";
  return (
    <div className={`card px-4 py-3 ${c}`}>
      <div className="text-[12px] font-medium uppercase tracking-wide text-muted">{label}</div>
      <div className="text-[22px] font-semibold md:text-[26px]">{value}</div>
      {sub && <div className="text-[12.5px] text-muted">{sub}</div>}
    </div>
  );
}
