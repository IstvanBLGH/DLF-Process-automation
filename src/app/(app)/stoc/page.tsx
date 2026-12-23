"use client";
import { createContext, useContext, useEffect, useMemo, useRef, useState } from "react";
import { useAuth } from "@/components/AuthProvider";
import { can, canEditStoc } from "@/lib/roles";
import { put, remove, uid, useCollection } from "@/lib/store";
import { readTable } from "@/lib/xlsx";
import { Analiza } from "./Analiza";
import { POZE_ID, imgFor, isMeta, picId, shrinkImage, thumb, type Poze, type ProdPic } from "@/lib/stocImg";
import {
  SOON_DAYS,
  daysLeft,
  expState,
  fDate,
  fNum,
  fTs,
  gestIndex,
  gestName,
  rowsFromTable,
  todayIso,
  type ExpState,
  type StocImport,
  type StocRow,
} from "@/lib/stoc";

/** Poza unui produs (reguli de pe site + cele puse manual). */
const ImgCtx = createContext<(prod: string) => string>((p) => imgFor(p));

type Preview = { file: string; rows: StocRow[]; skipped: number };
type View = "prod" | "lot" | "stat";

const byExp = (a: StocRow, b: StocRow) => (a.exp || "9999").localeCompare(b.exp || "9999") || a.prod.localeCompare(b.prod);
const RANK: Record<ExpState, number> = { bad: 0, soon: 1, ok: 2, none: 3 };

/** Culorile pentru cele trei stări: expirat (roșu), expiră curând (portocaliu), OK (verde). */
const TONE: Record<ExpState, { card: string; bar: string; chip: string; label: string; line: string }> = {
  bad: {
    card: "border-bad/50 bg-bad-soft",
    bar: "bg-bad",
    chip: "bg-bad text-white",
    label: "Expirat",
    line: "bg-bad-soft shadow-[inset_4px_0_0_var(--color-bad)]",
  },
  soon: {
    card: "border-warn/50 bg-warn-soft",
    bar: "bg-warn",
    chip: "bg-warn text-white",
    label: `Expiră în ${SOON_DAYS} zile`,
    line: "bg-warn-soft shadow-[inset_4px_0_0_var(--color-warn)]",
  },
  ok: { card: "border-good/35", bar: "bg-good", chip: "bg-good-soft text-good", label: "OK", line: "shadow-[inset_4px_0_0_var(--color-good)]" },
  none: { card: "", bar: "bg-line", chip: "bg-black/5 text-muted", label: "Fără dată", line: "" },
};

function qtyText(rows: StocRow[]) {
  const m = new Map<string, number>();
  for (const r of rows) if (r.um && r.um !== "KG") m.set(r.um, (m.get(r.um) ?? 0) + r.cant);
  return [...m].map(([u, n]) => `${fNum(n, 3)} ${u}`).join(" · ");
}

export default function StocPage() {
  const { profile } = useAuth();
  const edit = canEditStoc(profile);
  const { rows: docs, error } = useCollection<StocImport>("stoc");
  const imports = useMemo(() => (docs ?? []).filter((d) => !isMeta(d.id) && Array.isArray(d.rows)).sort((a, b) => b.ts - a.ts), [docs]);
  // poze puse din aplicație: documentele „_img_…” (și vechiul „_poze” cu linkuri)
  const legacyPics = useMemo(() => (docs?.find((d) => d.id === POZE_ID) as unknown as Poze | undefined)?.map ?? {}, [docs]);
  const manual = useMemo(() => {
    const m: Record<string, string> = { ...legacyPics };
    for (const d of docs ?? [])
      if (d.id.startsWith("_img_")) {
        const x = d as unknown as ProdPic;
        if (x.prod && x.img) m[x.prod] = x.img;
      }
    return m;
  }, [docs, legacyPics]);
  const img = useMemo(() => (prod: string) => imgFor(prod, manual), [manual]);
  const [selId, setSelId] = useState<string | null>(null);
  const cur = imports.find((i) => i.id === selId) ?? imports[0] ?? null;
  const isLatest = !!cur && cur.id === imports[0]?.id;
  const canEdit = edit && isLatest;

  const [q, setQ] = useState("");
  const [gest, setGest] = useState("");
  const [view, setView] = useState<View>("prod");
  /** Filtru pe stare: "" = toate; altfel doar loturile expirate / care expiră curând / OK. */
  const [stare, setStare] = useState<"" | "bad" | "soon" | "ok">("");
  const [open, setOpen] = useState<string | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [editing, setEditing] = useState<{ row: StocRow; isNew: boolean } | null>(null);
  const [msg, setMsg] = useState<{ t: string; bad?: boolean } | null>(null);
  const [alertSeen, setAlertSeen] = useState(false);
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const picRef = useRef<HTMLInputElement>(null);
  const [picFor, setPicFor] = useState("");
  // data de azi se citește doar în browser (nu la pre-randarea paginii)
  const [today, setToday] = useState("");
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setToday(todayIso());
  }, []);

  const allRows = useMemo(() => cur?.rows ?? [], [cur]);
  const gests = useMemo(
    () => [...new Set(allRows.map((r) => r.gest).filter(Boolean))].sort((a, b) => gestIndex(a) - gestIndex(b) || a.localeCompare(b)),
    [allRows],
  );

  // filtrele de gestiune și căutare; starea se aplică după (ca numerele de pe filtre să rămână vizibile)
  const scope = useMemo(() => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    return (r: StocRow) => {
      if (gest && r.gest !== gest) return false;
      const hay = `${r.prod} ${r.lot} ${r.gest} ${gestName(r.gest)}`.toLowerCase();
      return words.every((w) => hay.includes(w));
    };
  }, [q, gest]);
  const baseRows = useMemo(() => allRows.filter(scope), [allRows, scope]);
  const rows = useMemo(() => (stare ? baseRows.filter((r) => expState(r.exp, today) === stare) : baseRows), [baseRows, stare, today]);

  const stats = useMemo(() => {
    const s = { kg: 0, prods: new Set<string>(), bad: 0, badKg: 0, soon: 0, soonKg: 0 };
    for (const r of rows) {
      s.kg += r.kg;
      s.prods.add(r.prod);
    }
    for (const r of baseRows) {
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
  }, [rows, baseRows, today]);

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
          badKg: lots.reduce((a, r) => a + (expState(r.exp, today) === "bad" ? r.kg : 0), 0),
          soonKg: lots.reduce((a, r) => a + (expState(r.exp, today) === "soon" ? r.kg : 0), 0),
          worst: lots.map((r) => expState(r.exp, today)).sort((a, b) => RANK[a] - RANK[b])[0],
        };
      })
      .sort((a, b) => RANK[a.worst] - RANK[b.worst] || b.kg - a.kg);
  }, [rows, today]);

  /** Câte produse (sau loturi, în vizualizarea pe lot) are fiecare stare. */
  const counts = useMemo(() => {
    const c = { all: 0, bad: 0, soon: 0, ok: 0 };
    if (view === "lot") {
      c.all = baseRows.length;
      for (const r of baseRows) {
        const e = expState(r.exp, today);
        if (e !== "none") c[e]++;
      }
    } else {
      const m = new Map<string, Set<ExpState>>();
      for (const r of baseRows) m.set(r.prod, (m.get(r.prod) ?? new Set()).add(expState(r.exp, today)));
      c.all = m.size;
      for (const set of m.values()) for (const e of set) if (e !== "none") c[e]++;
    }
    return c;
  }, [baseRows, view, today]);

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
      flash(
        /row-level security|permission|42501/i.test(m) ? "Baza de date nu permite rolului tău să modifice stocul." : "Nu s-a putut salva: " + m,
        true,
      );
      return false;
    } finally {
      setBusy(false);
    }
  }

  /** Salvează (sau șterge, cu img gol) poza unui produs. */
  const savePic = (prod: string, img: string) =>
    save(
      async () => {
        if (img) await put("stoc", { id: picId(prod), prod, img, ts: Date.now(), by: profile?.name ?? "" } as unknown as StocImport);
        else await remove("stoc", picId(prod));
        if (prod in legacyPics) {
          const map = { ...legacyPics };
          delete map[prod];
          await put("stoc", { id: POZE_ID, map } as unknown as StocImport);
        }
      },
      img ? "Poza a fost salvată." : "Poza a fost ștearsă.",
    );

  async function onPicFile(f: File | undefined) {
    if (!f || !picFor) return;
    try {
      await savePic(picFor, await shrinkImage(f));
    } catch (e) {
      flash(e instanceof Error ? e.message : "Poza nu a putut fi citită.", true);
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
    <ImgCtx.Provider value={img}>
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

        {edit && (
          <input
            ref={picRef}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={(e) => {
              void onPicFile(e.target.files?.[0]);
              e.target.value = "";
            }}
          />
        )}
        {!edit && <div className="rounded-xl bg-black/5 px-4 py-2.5 text-[14px] text-muted">Doar vizualizare</div>}
        {error && <div className="card border-bad/40 bg-bad-soft p-4 text-bad">Nu pot citi stocul: {error}</div>}
        {msg && (
          <div
            className={`card flex items-start gap-3 p-4 ${msg.bad ? "border-bad/40 bg-bad-soft text-bad" : "border-good/40 bg-good-soft text-good"}`}
          >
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
              <Tile label="Produse" value={String(stats.prods.size)} sub={gest ? gestName(gest) : "toate gestiunile"} />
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
                  <button aria-pressed={view === "stat"} onClick={() => setView("stat")}>
                    📊 Analiză
                  </button>
                </div>
                {gests.length > 1 && (
                  <div className="seg">
                    <button aria-pressed={gest === ""} onClick={() => setGest("")}>
                      Toate
                    </button>
                    {gests.map((g) => (
                      <button key={g} aria-pressed={gest === g} onClick={() => setGest(g)} title={g}>
                        {gestName(g)}
                      </button>
                    ))}
                  </div>
                )}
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
            <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Filtru după expirare">
              {(
                [
                  ["", "Toate", counts.all],
                  ["bad", "Expirate", counts.bad],
                  ["soon", `Expiră în ${SOON_DAYS} zile`, counts.soon],
                  ["ok", "OK", counts.ok],
                ] as const
              ).map(([k, label, n]) => {
                const sel = stare === k;
                const tone = k ? TONE[k] : null;
                return (
                  <button
                    key={k || "all"}
                    aria-pressed={sel}
                    onClick={() => setStare(k)}
                    className={`inline-flex min-h-10 items-center gap-2 rounded-full border px-3.5 text-[14px] font-medium transition ${
                      sel
                        ? tone
                          ? `${tone.chip} border-transparent shadow-sm`
                          : "border-ink bg-ink text-white"
                        : "border-line bg-white text-ink hover:bg-black/[.03]"
                    }`}
                  >
                    {tone && !sel && <span className={`h-2.5 w-2.5 rounded-full ${tone.bar}`} />}
                    {label}
                    <span className={`tabular-nums ${sel ? "opacity-90" : "text-muted"}`}>{n}</span>
                  </button>
                );
              })}
              <span className="text-[13px] text-muted">{view === "prod" ? "produse" : "loturi"}</span>
            </div>

            {view === "prod" ? (
              <div className="grid gap-2.5 md:grid-cols-2 md:gap-4 lg:grid-cols-3">
                {groups.map((g) => {
                  const on = open === g.prod || !!q;
                  // închis pe desktop: card vertical, poza sus; deschis: rând pe toată lățimea, cu loturile dedesubt
                  return (
                    <div key={g.prod} className={`card relative flex flex-col overflow-hidden ${TONE[g.worst].card} ${on ? "md:col-span-full" : ""}`}>
                      <span
                        aria-hidden
                        className={`absolute inset-y-0 left-0 z-10 w-1.5 ${TONE[g.worst].bar} ${on ? "" : "md:bottom-auto md:right-0 md:h-1.5 md:w-auto"}`}
                      />
                      <button
                        className={`flex w-full items-center gap-3 px-4 py-3 text-left ${on ? "" : "md:flex-1 md:flex-col md:items-stretch md:gap-0 md:p-0"}`}
                        onClick={() => setOpen(on && open === g.prod ? null : g.prod)}
                      >
                        <span className={`relative shrink-0 ${on ? "" : "md:hidden"}`}>
                          <ProdImg prod={g.prod} size={on ? 64 : 48} />
                          <span className="absolute -right-0.5 -top-0.5 rounded-full ring-2 ring-white">
                            <Dot s={g.worst} />
                          </span>
                        </span>
                        {!on && (
                          <span className="relative hidden md:block">
                            <ProdImg prod={g.prod} size={160} fill />
                            <span className="absolute right-3 top-3 rounded-full ring-2 ring-white">
                              <Dot s={g.worst} />
                            </span>
                          </span>
                        )}
                        <span className={`flex min-w-0 flex-1 items-center gap-3 ${on ? "" : "md:items-end md:px-4 md:pb-3 md:pt-2.5"}`}>
                          <span className="min-w-0 flex-1">
                            <span className={`block font-semibold leading-snug ${on ? "" : "md:line-clamp-2 md:min-h-[2.75em]"}`}>{g.prod}</span>
                            <span className="block text-[13px] text-muted">
                              {g.lots.length} {g.lots.length === 1 ? "lot" : "loturi"}
                              {qtyText(g.lots) && ` · ${qtyText(g.lots)}`}
                            </span>
                            <span className="mt-1 flex flex-wrap items-center gap-1.5 text-[13px] text-muted">
                              <span className={`rounded-md px-1.5 py-0.5 text-[12px] font-semibold ${TONE[g.worst].chip}`}>
                                {g.worst === "bad"
                                  ? `Expirat ${fNum(g.badKg, 1)} kg`
                                  : g.worst === "soon"
                                    ? `Expiră curând ${fNum(g.soonKg, 1)} kg`
                                    : TONE[g.worst].label}
                              </span>
                              {g.worst === "bad" && g.soonKg > 0 && (
                                <span className={`rounded-md px-1.5 py-0.5 text-[12px] font-semibold ${TONE.soon.chip}`}>
                                  + {fNum(g.soonKg, 1)} kg curând
                                </span>
                              )}
                              <span>prima exp. {fDate(g.lots[0].exp)}</span>
                            </span>
                          </span>
                          <span className="shrink-0 text-right">
                            <b className="tabular-nums md:text-[20px]">{fNum(g.kg, 1)}</b> <span className="text-[13px] text-muted">kg</span>
                          </span>
                          <span className={`text-muted transition ${on ? "rotate-90" : ""}`}>›</span>
                        </span>
                      </button>
                      {edit && (
                        <button
                          type="button"
                          title="Încarcă poză produs"
                          aria-label={`Încarcă poză pentru ${g.prod}`}
                          className={`absolute left-2.5 top-2.5 hidden h-9 items-center gap-1 rounded-full bg-white/90 px-2.5 text-[13px] font-medium text-ink shadow ring-1 ring-line transition hover:bg-white ${on ? "" : "md:flex"}`}
                          onClick={() => {
                            setPicFor(g.prod);
                            picRef.current?.click();
                          }}
                        >
                          📷 Poză
                        </button>
                      )}
                      {on && (
                        <div className="divide-y divide-line border-t border-line bg-canvas/50">
                          {g.lots.map((r) => (
                            <LotLine
                              key={r.id}
                              r={r}
                              today={today}
                              showProd={false}
                              onEdit={canEdit ? () => setEditing({ row: r, isNew: false }) : undefined}
                            />
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            ) : view === "stat" ? (
              <Analiza rows={rows} imports={imports} curId={cur.id} scope={scope} today={today} />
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

        {!alertSeen && today && cur && isLatest && !preview && (
          <ExpAlert
            rows={allRows}
            today={today}
            onClose={() => setAlertSeen(true)}
            onShow={() => {
              setAlertSeen(true);
              setStare(allRows.some((r) => expState(r.exp, today) === "bad") ? "bad" : "soon");
              setGest("");
              setView("lot");
            }}
          />
        )}

        {editing && (
          <RowEditor
            key={editing.row.id}
            initial={editing.row}
            isNew={editing.isNew}
            gests={gests}
            busy={busy}
            onClose={() => setEditing(null)}
            image={manual[editing.row.prod] ?? ""}
            onSave={async (r, image) => {
              if ((manual[r.prod] ?? "") !== image && !(await savePic(r.prod, image))) return;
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
    </ImgCtx.Provider>
  );
}

/** Fereastra care apare la deschiderea paginii: câte kg sunt expirate și câte expiră curând. */
function ExpAlert({ rows, today, onClose, onShow }: { rows: StocRow[]; today: string; onClose: () => void; onShow: () => void }) {
  const t = { bad: { n: 0, kg: 0 }, soon: { n: 0, kg: 0 } };
  const per = new Map<string, { bad: number; soon: number; first: string }>();
  for (const r of rows) {
    const e = expState(r.exp, today);
    if (e !== "bad" && e !== "soon") continue;
    t[e].n++;
    t[e].kg += r.kg;
    const x = per.get(r.prod) ?? { bad: 0, soon: 0, first: r.exp };
    x[e] += r.kg;
    if (r.exp < x.first) x.first = r.exp;
    per.set(r.prod, x);
  }
  if (!t.bad.n && !t.soon.n) return null;
  const list = [...per].sort((a, b) => b[1].bad - a[1].bad || a[1].first.localeCompare(b[1].first));
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/45 md:items-center md:p-4" onClick={onClose}>
      <div
        role="alertdialog"
        aria-labelledby="exa-t"
        className="max-h-[92dvh] w-full max-w-lg space-y-4 overflow-y-auto rounded-t-[20px] bg-white p-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))] md:rounded-[20px]"
        onClick={(e) => e.stopPropagation()}
      >
        <h2 id="exa-t" className="text-[19px] font-bold">
          ⚠️ Atenție la expirări
        </h2>
        <div className="grid grid-cols-2 gap-3">
          <div className={`rounded-2xl p-3 ${t.bad.n ? "bg-bad-soft text-bad" : "bg-canvas text-muted"}`}>
            <div className="text-[12px] font-medium uppercase tracking-wide">Expirate</div>
            <div className="text-[24px] font-bold tabular-nums">{fNum(t.bad.kg, 1)} kg</div>
            <div className="text-[13px]">
              {t.bad.n} {t.bad.n === 1 ? "lot" : "loturi"}
            </div>
          </div>
          <div className={`rounded-2xl p-3 ${t.soon.n ? "bg-warn-soft text-warn" : "bg-canvas text-muted"}`}>
            <div className="text-[12px] font-medium uppercase tracking-wide">Expiră în {SOON_DAYS} zile</div>
            <div className="text-[24px] font-bold tabular-nums">{fNum(t.soon.kg, 1)} kg</div>
            <div className="text-[13px]">
              {t.soon.n} {t.soon.n === 1 ? "lot" : "loturi"}
            </div>
          </div>
        </div>
        <ul className="divide-y divide-line rounded-2xl border border-line">
          {list.slice(0, 8).map(([prod, x]) => (
            <li key={prod} className="flex items-center gap-3 px-3 py-2 text-[14px]">
              <ProdImg prod={prod} size={36} />
              <span className="min-w-0 flex-1 leading-snug">
                {prod}
                <span className="block text-[12.5px] text-muted">prima expirare {fDate(x.first)}</span>
              </span>
              <span className="shrink-0 text-right tabular-nums leading-tight">
                {x.bad > 0 && <b className="block text-bad">{fNum(x.bad, 1)} kg</b>}
                {x.soon > 0 && <span className="block text-warn">{fNum(x.soon, 1)} kg</span>}
              </span>
            </li>
          ))}
        </ul>
        {list.length > 8 && <p className="text-[13px] text-muted">… și încă {list.length - 8} produse</p>}
        <div className="flex flex-wrap gap-2">
          <button className="btn-primary" onClick={onShow} autoFocus>
            Vezi loturile
          </button>
          <button className="btn-secondary" onClick={onClose}>
            Închide
          </button>
        </div>
      </div>
    </div>
  );
}

/** Poza produsului: pătrat de `size` px, sau cu `fill` pe toată lățimea cardului (4:3). */
function ProdImg({ prod, size, src, fill }: { prod: string; size: number; src?: string; fill?: boolean }) {
  const fromCtx = useContext(ImgCtx);
  const url = src ?? fromCtx(prod);
  const [bad, setBad] = useState("");
  const st = fill ? undefined : { width: size, height: size };
  const box = fill ? "block h-36 w-full border-b border-line" : "shrink-0 rounded-xl";
  if (!url || bad === url)
    return (
      <span style={st} className={`grid place-items-center bg-brand-soft ${box}`} aria-hidden>
        <span style={{ fontSize: fill ? 52 : size * 0.45 }}>🧀</span>
      </span>
    );
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={thumb(url, fill ? 480 : size)}
      alt=""
      style={st}
      loading="lazy"
      onError={() => setBad(url)}
      className={`${box} ${fill ? "bg-white object-contain p-2" : "bg-canvas object-cover"}`}
    />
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
  const extra =
    s === "bad"
      ? ` · expirat de ${-d!} ${-d! === 1 ? "zi" : "zile"}`
      : s === "soon"
        ? ` · ${d === 0 ? "azi" : `${d} ${d === 1 ? "zi" : "zile"}`}`
        : "";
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
      {showProd && <ProdImg prod={r.prod} size={40} />}
      <span className="min-w-0 flex-1">
        {showProd && <span className="block font-medium leading-snug">{r.prod}</span>}
        <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px]">
          <span className="font-medium text-ink" title={r.gest}>
            {gestName(r.gest)}
          </span>
          <span className="text-muted">lot {r.lot || "—"}</span>
          <ExpBadge exp={r.exp} today={today} />
        </span>
      </span>
      <span className="shrink-0 text-right leading-tight">
        <b className="tabular-nums">{fNum(r.kg, 3)}</b> <span className="text-[13px] text-muted">kg</span>
        {r.um && r.um !== "KG" && (
          <span className="block text-[13px] text-muted tabular-nums">
            {fNum(r.cant, 3)} {r.um}
          </span>
        )}
      </span>
    </>
  );
  const cls = `flex w-full items-center gap-3 px-4 py-2.5 text-left ${TONE[expState(r.exp, today)].line}`;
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
  const gests = [...new Set(p.rows.map((r) => r.gest))].filter(Boolean).map(gestName).join(", ");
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
                <td className="px-2 py-1.5 whitespace-nowrap">{gestName(r.gest)}</td>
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
  image,
  isNew,
  gests,
  busy,
  onSave,
  onDelete,
  onClose,
}: {
  initial: StocRow;
  image: string;
  isNew: boolean;
  gests: string[];
  busy: boolean;
  onSave: (r: StocRow, image: string) => void;
  onDelete?: () => void;
  onClose: () => void;
}) {
  const [r, setR] = useState(initial);
  const [pic, setPic] = useState(image);
  const [picErr, setPicErr] = useState("");
  const [picBusy, setPicBusy] = useState(false);
  const [showLink, setShowLink] = useState(false);
  const picIn = useRef<HTMLInputElement>(null);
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
          if (ok)
            onSave(
              { ...r, prod: r.prod.trim(), lot: r.lot.trim(), gest: r.gest.trim(), um: r.um.trim().toUpperCase(), kg: num(kg), cant: num(cant) },
              pic.trim(),
            );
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
                <option key={g} value={g}>
                  {gestName(g)}
                </option>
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
        <div>
          <span className="label">Poză produs – opțional</span>
          <div className="flex items-center gap-3">
            <ProdImg prod={r.prod} size={64} src={pic.trim() || undefined} />
            <div className="flex flex-wrap gap-2">
              <button type="button" className="btn-secondary !min-h-10 !px-3.5 text-[14px]" disabled={picBusy} onClick={() => picIn.current?.click()}>
                {picBusy ? "Se pregătește…" : pic ? "📷 Schimbă poza" : "📷 Încarcă poză"}
              </button>
              {pic && (
                <button type="button" className="btn-ghost text-bad" onClick={() => setPic("")}>
                  Scoate poza
                </button>
              )}
            </div>
            <input
              ref={picIn}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={async (e) => {
                const f = e.target.files?.[0];
                e.target.value = "";
                if (!f) return;
                setPicErr("");
                setPicBusy(true);
                try {
                  setPic(await shrinkImage(f));
                } catch (err) {
                  setPicErr(err instanceof Error ? err.message : "Poza nu a putut fi citită.");
                } finally {
                  setPicBusy(false);
                }
              }}
            />
          </div>
          {picErr && <p className="mt-1 text-[13px] text-bad">{picErr}</p>}
          {showLink ? (
            <input
              className="field mt-2"
              inputMode="url"
              placeholder="https://… (adresa imaginii)"
              value={pic.startsWith("data:") ? "" : pic}
              onChange={(e) => setPic(e.target.value.trim())}
            />
          ) : (
            <button type="button" className="mt-1 text-[13px] text-muted underline" onClick={() => setShowLink(true)}>
              sau pune un link către poză
            </button>
          )}
          <p className="mt-1 text-[12.5px] text-muted">Poza se salvează la apăsarea pe „Salvează” și apare la toate loturile produsului.</p>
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
