"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { useAuth } from "@/components/AuthProvider";
import { can, canEditStoc } from "@/lib/roles";
import { put, remove, uid, useCollection } from "@/lib/store";
import { readTable } from "@/lib/xlsx";
import {
  SOON_DAYS,
  daysLeft,
  expState,
  fDate,
  fNum,
  fTs,
  rowsFromTable,
  todayIso,
  type ExpState,
  type StocImport,
  type StocRow,
} from "@/lib/stoc";

type Preview = { file: string; rows: StocRow[]; skipped: number };
type View = "prod" | "lot";

const byExp = (a: StocRow, b: StocRow) => (a.exp || "9999").localeCompare(b.exp || "9999") || a.prod.localeCompare(b.prod);
const RANK: Record<ExpState, number> = { bad: 0, soon: 1, ok: 2, none: 3 };

function qtyText(rows: StocRow[]) {
  const m = new Map<string, number>();
  for (const r of rows) if (r.um && r.um !== "KG") m.set(r.um, (m.get(r.um) ?? 0) + r.cant);
  return [...m].map(([u, n]) => `${fNum(n, 3)} ${u}`).join(" · ");
}

export default function StocPage() {
  const { profile } = useAuth();
  const edit = canEditStoc(profile);
  const { rows: docs, error } = useCollection<StocImport>("stoc");
  const imports = useMemo(() => [...(docs ?? [])].sort((a, b) => b.ts - a.ts), [docs]);
  const [selId, setSelId] = useState<string | null>(null);
  const cur = imports.find((i) => i.id === selId) ?? imports[0] ?? null;
  const isLatest = !!cur && cur.id === imports[0]?.id;
  const canEdit = edit && isLatest;

  const [q, setQ] = useState("");
  const [gest, setGest] = useState("");
  const [view, setView] = useState<View>("prod");
  const [alertOnly, setAlertOnly] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [editing, setEditing] = useState<{ row: StocRow; isNew: boolean } | null>(null);
  const [msg, setMsg] = useState<{ t: string; bad?: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  // data de azi se citește doar în browser (nu la pre-randarea paginii)
  const [today, setToday] = useState("");
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setToday(todayIso());
  }, []);

  const allRows = useMemo(() => cur?.rows ?? [], [cur]);
  const gests = useMemo(() => [...new Set(allRows.map((r) => r.gest).filter(Boolean))].sort(), [allRows]);

  const rows = useMemo(() => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    return allRows.filter((r) => {
      if (gest && r.gest !== gest) return false;
      if (alertOnly && !["bad", "soon"].includes(expState(r.exp, today))) return false;
      const hay = `${r.prod} ${r.lot} ${r.gest}`.toLowerCase();
      return words.every((w) => hay.includes(w));
    });
  }, [allRows, q, gest, alertOnly, today]);

  const stats = useMemo(() => {
    const s = { kg: 0, prods: new Set<string>(), bad: 0, badKg: 0, soon: 0, soonKg: 0 };
    for (const r of rows) {
      s.kg += r.kg;
      s.prods.add(r.prod);
      const e = expState(r.exp, today);
      if (e === "bad") {
        s.bad++;
        s.badKg += r.kg;
      } else if (e === "soon") {
        s.soon++;
        s.soonKg += r.kg;
      }
    }
    return s;
  }, [rows, today]);

  const groups = useMemo(() => {
    const m = new Map<string, StocRow[]>();
    for (const r of rows) m.set(r.prod, [...(m.get(r.prod) ?? []), r]);
    return [...m]
      .map(([prod, rs]) => {
        const lots = rs.sort(byExp);
        return {
          prod,
          lots,
          kg: lots.reduce((a, r) => a + r.kg, 0),
          worst: lots.map((r) => expState(r.exp, today)).sort((a, b) => RANK[a] - RANK[b])[0],
        };
      })
      .sort((a, b) => RANK[a.worst] - RANK[b.worst] || b.kg - a.kg);
  }, [rows, today]);

  const flash = (t: string, bad = false) => {
    setMsg({ t, bad });
    if (!bad) setTimeout(() => setMsg(null), 4000);
  };

  async function onFile(f: File | undefined) {
    if (!f) return;
    setMsg(null);
    try {
      const t = await readTable(f);
      const { rows: rs, skipped } = rowsFromTable(t, uid);
      if (!rs.length) throw new Error("Fișierul nu are niciun rând de stoc.");
      setPreview({ file: f.name, rows: rs, skipped });
    } catch (e) {
      flash(e instanceof Error ? e.message : "Fișierul nu a putut fi citit.", true);
    }
  }

  async function save(fn: () => Promise<void>, ok: string) {
    setBusy(true);
    try {
      await fn();
      flash(ok);
      return true;
    } catch (e) {
      const m = e instanceof Error ? e.message : String(e);
      flash(/row-level security|permission|42501/i.test(m) ? "Baza de date nu permite rolului tău să modifice stocul." : "Nu s-a putut salva: " + m, true);
      return false;
    } finally {
      setBusy(false);
    }
  }

  const saveRows = (next: StocRow[]) => put<StocImport>("stoc", { ...cur!, rows: next });

  if (!can(profile, "stoc"))
    return (
      <div className="card p-6 text-center">
        <b>Nu ai acces la stoc.</b>
        <p className="mt-1 text-muted">Cere administratorului să îți dea rolul potrivit.</p>
      </div>
    );

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end gap-3">
        <div className="min-w-0 flex-1">
          <p className="text-[15px] font-medium text-brand">Depozit</p>
          <h1 className="text-[22px] font-bold tracking-tight md:text-[28px]">Stoc produs finit</h1>
          <p className="mt-0.5 text-[14px] text-muted">
            {cur ? (
              <>
                Încărcat {fTs(cur.ts)}
                {cur.by && ` de ${cur.by}`}
                {cur.file && ` · ${cur.file}`}
              </>
            ) : docs ? (
              "Nu există încă un stoc încărcat."
            ) : (
              "Se încarcă…"
            )}
          </p>
        </div>
        {edit && (
          <>
            <input
              ref={fileRef}
              type="file"
              accept=".xlsx,.csv,.txt,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv"
              className="hidden"
              onChange={(e) => {
                void onFile(e.target.files?.[0]);
                e.target.value = "";
              }}
            />
            <button className="btn-primary" onClick={() => fileRef.current?.click()} disabled={busy}>
              Încarcă export Excel
            </button>
          </>
        )}
      </div>

      {!edit && <div className="rounded-xl bg-black/5 px-4 py-2.5 text-[14px] text-muted">Doar vizualizare</div>}
      {error && <div className="card border-bad/40 bg-bad-soft p-4 text-bad">Nu pot citi stocul: {error}</div>}
      {msg && (
        <div className={`card flex items-start gap-3 p-4 ${msg.bad ? "border-bad/40 bg-bad-soft text-bad" : "border-good/40 bg-good-soft text-good"}`}>
          <span className="flex-1">{msg.t}</span>
          <button className="text-[14px] font-semibold" onClick={() => setMsg(null)}>
            OK
          </button>
        </div>
      )}

      {preview && (
        <PreviewCard
          p={preview}
          busy={busy}
          onCancel={() => setPreview(null)}
          onSave={async () => {
            const doc: StocImport = { id: uid(), ts: Date.now(), by: profile?.name ?? "", file: preview.file, rows: preview.rows };
            if (await save(() => put("stoc", doc), `Stoc actualizat – ${preview.rows.length} loturi.`)) {
              setPreview(null);
              setSelId(null);
            }
          }}
        />
      )}

      {imports.length > 1 && (
        <div className="flex flex-wrap items-center gap-2 text-[14px]">
          <label className="text-muted" htmlFor="ist">
            Încărcare:
          </label>
          <select id="ist" className="field !w-auto !py-2" value={cur?.id ?? ""} onChange={(e) => setSelId(e.target.value)}>
            {imports.map((i, k) => (
              <option key={i.id} value={i.id}>
                {fTs(i.ts)}
                {k === 0 ? " (actual)" : ""}
              </option>
            ))}
          </select>
          {!isLatest && <span className="text-warn">Vezi un stoc mai vechi.</span>}
          {edit && !isLatest && (
            <button
              className="btn-ghost text-bad"
              disabled={busy}
              onClick={() => {
                if (confirm(`Ștergi încărcarea din ${fTs(cur!.ts)}?`))
                  void save(() => remove("stoc", cur!.id), "Încărcarea a fost ștearsă.").then(() => setSelId(null));
              }}
            >
              Șterge încărcarea
            </button>
          )}
        </div>
      )}

      {cur && (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <Tile label="Total stoc" value={`${fNum(stats.kg, 0)} kg`} sub={`${rows.length} loturi`} />
            <Tile label="Produse" value={String(stats.prods.size)} sub={gest || "toate gestiunile"} />
            <Tile
              label="Expirate"
              value={String(stats.bad)}
              sub={stats.bad ? `${fNum(stats.badKg, 1)} kg` : "niciun lot"}
              tone={stats.bad ? "bad" : undefined}
            />
            <Tile
              label={`Expiră în ${SOON_DAYS} zile`}
              value={String(stats.soon)}
              sub={stats.soon ? `${fNum(stats.soonKg, 1)} kg` : "niciun lot"}
              tone={stats.soon ? "warn" : undefined}
            />
          </div>

          <div className="space-y-3">
            <input className="field" type="search" placeholder="Caută produs sau lot…" value={q} onChange={(e) => setQ(e.target.value)} />
            <div className="flex flex-wrap items-center gap-2">
              <div className="seg">
                <button aria-pressed={view === "prod"} onClick={() => setView("prod")}>
                  Pe produs
                </button>
                <button aria-pressed={view === "lot"} onClick={() => setView("lot")}>
                  Pe lot
                </button>
              </div>
              {gests.length > 1 && (
                <div className="seg">
                  <button aria-pressed={gest === ""} onClick={() => setGest("")}>
                    Toate
                  </button>
                  {gests.map((g) => (
                    <button key={g} aria-pressed={gest === g} onClick={() => setGest(g)}>
                      {g}
                    </button>
                  ))}
                </div>
              )}
              <button
                className={`min-h-10 rounded-xl border px-3 text-[14px] font-medium ${alertOnly ? "border-warn bg-warn-soft text-warn" : "border-line bg-white text-muted"}`}
                onClick={() => setAlertOnly((v) => !v)}
                aria-pressed={alertOnly}
              >
                Doar expirate / aproape
              </button>
              {canEdit && (
                <button
                  className="btn-ghost ml-auto"
                  onClick={() =>
                    setEditing({
                      isNew: true,
                      row: { id: uid(), prod: "", gest: gest || gests[0] || "", lot: "", kg: 0, exp: "", cant: 0, um: "KG" },
                    })
                  }
                >
                  + Adaugă lot
                </button>
              )}
            </div>
          </div>

          {!rows.length && <div className="card p-6 text-center text-muted">Niciun lot nu se potrivește filtrului.</div>}

          {view === "prod" ? (
            <div className="space-y-2.5">
              {groups.map((g) => {
                const on = open === g.prod || !!q;
                return (
                  <div key={g.prod} className="card overflow-hidden">
                    <button className="flex w-full items-center gap-3 px-4 py-3 text-left" onClick={() => setOpen(on && open === g.prod ? null : g.prod)}>
                      <Dot s={g.worst} />
                      <span className="min-w-0 flex-1">
                        <span className="block font-semibold leading-snug">{g.prod}</span>
                        <span className="text-[13px] text-muted">
                          {g.lots.length} {g.lots.length === 1 ? "lot" : "loturi"}
                          {qtyText(g.lots) && ` · ${qtyText(g.lots)}`} · prima expirare {fDate(g.lots[0].exp)}
                        </span>
                      </span>
                      <span className="shrink-0 text-right">
                        <b className="tabular-nums">{fNum(g.kg, 1)}</b> <span className="text-[13px] text-muted">kg</span>
                      </span>
                      <span className={`text-muted transition ${on ? "rotate-90" : ""}`}>›</span>
                    </button>
                    {on && (
                      <div className="divide-y divide-line border-t border-line bg-canvas/50">
                        {g.lots.map((r) => (
                          <LotLine key={r.id} r={r} today={today} showProd={false} onEdit={canEdit ? () => setEditing({ row: r, isNew: false }) : undefined} />
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="card divide-y divide-line overflow-hidden">
              {[...rows].sort(byExp).map((r) => (
                <LotLine key={r.id} r={r} today={today} showProd onEdit={canEdit ? () => setEditing({ row: r, isNew: false }) : undefined} />
              ))}
            </div>
          )}
        </>
      )}

      {!cur && docs && edit && !preview && (
        <div className="card p-6 text-center">
          <p className="mb-3 text-muted">Exportă stocul din Business Central în Excel și încarcă fișierul aici.</p>
          <button className="btn-primary" onClick={() => fileRef.current?.click()}>
            Încarcă export Excel
          </button>
        </div>
      )}

      {editing && (
        <RowEditor
          key={editing.row.id}
          initial={editing.row}
          isNew={editing.isNew}
          gests={gests}
          busy={busy}
          onClose={() => setEditing(null)}
          onSave={async (r) => {
            const next = editing.isNew ? [...allRows, r] : allRows.map((x) => (x.id === r.id ? r : x));
            if (await save(() => saveRows(next), editing.isNew ? "Lot adăugat." : "Lot salvat.")) setEditing(null);
          }}
          onDelete={
            editing.isNew
              ? undefined
              : async () => {
                  if (!confirm(`Ștergi lotul ${editing.row.lot || ""} – ${editing.row.prod}?`)) return;
                  if (await save(() => saveRows(allRows.filter((x) => x.id !== editing.row.id)), "Lot șters.")) setEditing(null);
                }
          }
        />
      )}
    </div>
  );
}

function Tile({ label, value, sub, tone }: { label: string; value: string; sub?: string; tone?: "bad" | "warn" }) {
  const c = tone === "bad" ? "border-bad/40 bg-bad-soft text-bad" : tone === "warn" ? "border-warn/40 bg-warn-soft text-warn" : "";
  return (
    <div className={`card px-4 py-3 ${c}`}>
      <div className={`text-[12px] font-medium uppercase tracking-wide ${tone ? "" : "text-muted"}`}>{label}</div>
      <div className="text-[22px] font-bold tabular-nums md:text-[26px]">{value}</div>
      {sub && <div className={`text-[13px] ${tone ? "" : "text-muted"}`}>{sub}</div>}
    </div>
  );
}

function Dot({ s }: { s: ExpState }) {
  const c = s === "bad" ? "bg-bad" : s === "soon" ? "bg-warn" : s === "ok" ? "bg-good" : "bg-line";
  return <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${c}`} />;
}

function ExpBadge({ exp, today }: { exp: string; today: string }) {
  const d = daysLeft(exp, today);
  const s = expState(exp, today);
  if (s === "none") return <span className="text-muted">fără dată exp.</span>;
  const cls = s === "bad" ? "bg-bad-soft text-bad" : s === "soon" ? "bg-warn-soft text-warn" : "text-muted";
  const extra = s === "bad" ? ` · expirat de ${-d!} ${-d! === 1 ? "zi" : "zile"}` : s === "soon" ? ` · ${d === 0 ? "azi" : `${d} ${d === 1 ? "zi" : "zile"}`}` : "";
  return (
    <span className={`rounded-md px-1.5 py-0.5 ${cls}`}>
      exp. {fDate(exp)}
      {extra}
    </span>
  );
}

function LotLine({ r, today, showProd, onEdit }: { r: StocRow; today: string; showProd: boolean; onEdit?: () => void }) {
  const body = (
    <>
      <span className="min-w-0 flex-1">
        {showProd && <span className="block font-medium leading-snug">{r.prod}</span>}
        <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px]">
          <span className="font-medium text-ink">{r.gest || "—"}</span>
          <span className="text-muted">lot {r.lot || "—"}</span>
          <ExpBadge exp={r.exp} today={today} />
        </span>
      </span>
      <span className="shrink-0 text-right leading-tight">
        <b className="tabular-nums">{fNum(r.kg, 3)}</b> <span className="text-[13px] text-muted">kg</span>
        {r.um && r.um !== "KG" && <span className="block text-[13px] text-muted tabular-nums">{fNum(r.cant, 3)} {r.um}</span>}
      </span>
    </>
  );
  const cls = "flex w-full items-center gap-3 px-4 py-2.5 text-left";
  return onEdit ? (
    <button className={`${cls} transition hover:bg-black/[.03]`} onClick={onEdit}>
      {body}
    </button>
  ) : (
    <div className={cls}>{body}</div>
  );
}

function PreviewCard({ p, busy, onSave, onCancel }: { p: Preview; busy: boolean; onSave: () => void; onCancel: () => void }) {
  const kg = p.rows.reduce((a, r) => a + r.kg, 0);
  const prods = new Set(p.rows.map((r) => r.prod)).size;
  const gests = [...new Set(p.rows.map((r) => r.gest))].filter(Boolean).join(", ");
  const noExp = p.rows.filter((r) => !r.exp).length;
  return (
    <section className="card space-y-3 border-brand/40 p-4">
      <div>
        <h2 className="font-semibold">Verifică înainte de salvare</h2>
        <p className="text-[14px] text-muted">{p.file}</p>
      </div>
      <p>
        <b>{p.rows.length}</b> loturi · <b>{prods}</b> produse · <b>{fNum(kg, 1)}</b> kg{gests && ` · ${gests}`}
      </p>
      {(noExp > 0 || p.skipped > 0) && (
        <p className="text-[14px] text-warn">
          {noExp > 0 && `${noExp} loturi fără dată de expirare citită. `}
          {p.skipped > 0 && `${p.skipped} rânduri fără produs au fost sărite.`}
        </p>
      )}
      <div className="overflow-x-auto rounded-xl border border-line">
        <table className="w-full text-[13px]">
          <thead className="bg-canvas text-left text-muted">
            <tr>
              <th className="px-2 py-1.5">Produs</th>
              <th className="px-2 py-1.5">Gest.</th>
              <th className="px-2 py-1.5">Lot</th>
              <th className="px-2 py-1.5 text-right">kg</th>
              <th className="px-2 py-1.5">Exp.</th>
              <th className="px-2 py-1.5 text-right">Cant.</th>
            </tr>
          </thead>
          <tbody>
            {p.rows.slice(0, 5).map((r) => (
              <tr key={r.id} className="border-t border-line">
                <td className="px-2 py-1.5">{r.prod}</td>
                <td className="px-2 py-1.5 whitespace-nowrap">{r.gest}</td>
                <td className="px-2 py-1.5">{r.lot}</td>
                <td className="px-2 py-1.5 text-right tabular-nums">{fNum(r.kg, 3)}</td>
                <td className="px-2 py-1.5 whitespace-nowrap">{fDate(r.exp)}</td>
                <td className="px-2 py-1.5 text-right whitespace-nowrap tabular-nums">
                  {fNum(r.cant, 3)} {r.um}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {p.rows.length > 5 && <p className="text-[13px] text-muted">… și încă {p.rows.length - 5} rânduri</p>}
      <p className="text-[14px] text-muted">Noul fișier devine stocul actual. Încărcarea de acum rămâne în istoric.</p>
      <div className="flex flex-wrap gap-2">
        <button className="btn-primary" disabled={busy} onClick={onSave}>
          {busy ? "Se salvează…" : "Salvează ca stoc actual"}
        </button>
        <button className="btn-secondary" disabled={busy} onClick={onCancel}>
          Renunță
        </button>
      </div>
    </section>
  );
}

function RowEditor({
  initial,
  isNew,
  gests,
  busy,
  onSave,
  onDelete,
  onClose,
}: {
  initial: StocRow;
  isNew: boolean;
  gests: string[];
  busy: boolean;
  onSave: (r: StocRow) => void;
  onDelete?: () => void;
  onClose: () => void;
}) {
  const [r, setR] = useState(initial);
  const [kg, setKg] = useState(initial.kg ? String(initial.kg).replace(".", ",") : "");
  const [cant, setCant] = useState(initial.cant ? String(initial.cant).replace(".", ",") : "");
  const num = (s: string) => Number(s.replace(/\s/g, "").replace(",", ".")) || 0;
  const ok = r.prod.trim() !== "";
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-0 md:items-center md:p-4" onClick={onClose}>
      <form
        className="max-h-[92dvh] w-full max-w-lg space-y-3 overflow-y-auto rounded-t-[20px] bg-white p-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))] md:rounded-[20px]"
        onClick={(e) => e.stopPropagation()}
        onSubmit={(e) => {
          e.preventDefault();
          if (ok) onSave({ ...r, prod: r.prod.trim(), lot: r.lot.trim(), gest: r.gest.trim(), um: r.um.trim().toUpperCase(), kg: num(kg), cant: num(cant) });
        }}
      >
        <h2 className="text-[19px] font-bold">{isNew ? "Lot nou" : "Modifică lotul"}</h2>
        <div>
          <label className="label" htmlFor="sp">
            Produs
          </label>
          <input id="sp" className="field" value={r.prod} onChange={(e) => setR({ ...r, prod: e.target.value })} autoFocus={isNew} />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="label" htmlFor="sg">
              Gestiune
            </label>
            <input id="sg" className="field" list="sgl" value={r.gest} onChange={(e) => setR({ ...r, gest: e.target.value })} />
            <datalist id="sgl">
              {gests.map((g) => (
                <option key={g} value={g} />
              ))}
            </datalist>
          </div>
          <div>
            <label className="label" htmlFor="sl">
              Lot
            </label>
            <input id="sl" className="field" value={r.lot} onChange={(e) => setR({ ...r, lot: e.target.value })} />
          </div>
          <div>
            <label className="label" htmlFor="sk">
              Total kg
            </label>
            <input id="sk" className="field" inputMode="decimal" value={kg} onChange={(e) => setKg(e.target.value)} />
          </div>
          <div>
            <label className="label" htmlFor="se">
              Data expirării
            </label>
            <input id="se" className="field" type="date" value={r.exp} onChange={(e) => setR({ ...r, exp: e.target.value })} />
          </div>
          <div>
            <label className="label" htmlFor="sc">
              Cantitate
            </label>
            <input id="sc" className="field" inputMode="decimal" value={cant} onChange={(e) => setCant(e.target.value)} />
          </div>
          <div>
            <label className="label" htmlFor="su">
              Unitate
            </label>
            <select id="su" className="field" value={r.um} onChange={(e) => setR({ ...r, um: e.target.value })}>
              {[...new Set(["KG", "BUC", r.um].filter(Boolean))].map((u) => (
                <option key={u}>{u}</option>
              ))}
            </select>
          </div>
        </div>
        <div className="flex flex-wrap gap-2 pt-1">
          <button className="btn-primary" type="submit" disabled={busy || !ok}>
            {busy ? "Se salvează…" : "Salvează"}
          </button>
          <button className="btn-secondary" type="button" onClick={onClose}>
            Anulează
          </button>
          {onDelete && (
            <button className="btn-ghost ml-auto text-bad" type="button" disabled={busy} onClick={onDelete}>
              Șterge lotul
            </button>
          )}
        </div>
      </form>
    </div>
  );
}
