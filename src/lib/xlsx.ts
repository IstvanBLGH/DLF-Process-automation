// Cititor minimal de tabele: .xlsx (primul sheet) și .csv / .txt (separat cu ; , sau tab).
// Fără bibliotecă externă: .xlsx e o arhivă zip cu XML, o desfacem cu DecompressionStream din browser.

export type Cell = string | number | null;

const u16 = (b: Uint8Array, o: number) => b[o] | (b[o + 1] << 8);
const u32 = (b: Uint8Array, o: number) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;

/** Lista fișierelor din zip → funcție care dă conținutul unui fișier ca text. */
function unzip(buf: ArrayBuffer) {
  const b = new Uint8Array(buf);
  let eocd = -1;
  for (let i = b.length - 22; i >= Math.max(0, b.length - 65557); i--)
    if (u32(b, i) === 0x06054b50) {
      eocd = i;
      break;
    }
  if (eocd < 0) throw new Error("Fișierul nu este un Excel .xlsx valid.");
  const count = u16(b, eocd + 10);
  let p = u32(b, eocd + 16);
  const files = new Map<string, { method: number; size: number; local: number }>();
  const dec = new TextDecoder();
  for (let k = 0; k < count && u32(b, p) === 0x02014b50; k++) {
    const nameLen = u16(b, p + 28);
    const name = dec.decode(b.subarray(p + 46, p + 46 + nameLen));
    files.set(name, { method: u16(b, p + 10), size: u32(b, p + 20), local: u32(b, p + 42) });
    p += 46 + nameLen + u16(b, p + 30) + u16(b, p + 32);
  }
  return {
    names: [...files.keys()],
    async text(name: string): Promise<string | null> {
      const f = files.get(name);
      if (!f) return null;
      const start = f.local + 30 + u16(b, f.local + 26) + u16(b, f.local + 28);
      const raw = b.slice(start, start + f.size);
      if (f.method === 0) return dec.decode(raw);
      if (f.method !== 8) throw new Error("Compresie Excel necunoscută.");
      const s = new Blob([raw]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
      return dec.decode(await new Response(s).arrayBuffer());
    },
  };
}

const unxml = (s: string) =>
  s.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (_, e: string) => {
    const l = e.toLowerCase();
    if (l[0] === "#") return String.fromCodePoint(l[1] === "x" ? parseInt(l.slice(2), 16) : parseInt(l.slice(1), 10));
    return ({ amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" } as Record<string, string>)[l];
  });
const texts = (s: string) =>
  [...s.replace(/<rPh\b[\s\S]*?<\/rPh>/g, "").matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)].map((m) => unxml(m[1])).join("");
const attr = (tag: string, a: string) => tag.match(new RegExp(`\\b${a}="([^"]*)"`))?.[1];
const colIdx = (ref: string) => {
  let n = 0;
  for (const ch of ref.replace(/\d+$/, "")) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
};

export async function readXlsx(buf: ArrayBuffer): Promise<Cell[][]> {
  const z = unzip(buf);
  // primul sheet din workbook
  let path = "";
  const wb = await z.text("xl/workbook.xml");
  const rels = await z.text("xl/_rels/workbook.xml.rels");
  const rid = wb && attr(wb.match(/<sheet\b[^>]*>/)?.[0] ?? "", "r:id");
  if (rid && rels) {
    const rel = [...rels.matchAll(/<Relationship\b[^>]*>/g)].map((m) => m[0]).find((t) => attr(t, "Id") === rid);
    const tg = rel && attr(rel, "Target");
    if (tg) path = tg.startsWith("/") ? tg.slice(1) : "xl/" + tg;
  }
  if (!z.names.includes(path)) path = z.names.filter((n) => /^xl\/worksheets\/[^/]+\.xml$/.test(n)).sort()[0] ?? "";
  const sheet = path && (await z.text(path));
  if (!sheet) throw new Error("Nu găsesc foaia de calcul în fișier.");

  const ssXml = await z.text("xl/sharedStrings.xml");
  const ss = ssXml ? [...ssXml.matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/g)].map((m) => texts(m[1])) : [];

  const out: Cell[][] = [];
  for (const rm of sheet.matchAll(/<row\b[^>]*?(?:\/>|>([\s\S]*?)<\/row>)/g)) {
    const row: Cell[] = [];
    let next = 0;
    for (const cm of (rm[1] ?? "").matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const a = cm[1];
      const body = cm[2] ?? "";
      const ref = attr(a, "r");
      const i = ref ? colIdx(ref) : next;
      next = i + 1;
      const t = attr(a, "t");
      const v = body.match(/<v>([\s\S]*?)<\/v>/)?.[1];
      let val: Cell = null;
      if (t === "s") val = v != null ? (ss[Number(v)] ?? "") : null;
      else if (t === "inlineStr") val = texts(body);
      else if (t === "str" || t === "e") val = v != null ? unxml(v) : null;
      else if (t === "b") val = v === "1" ? "DA" : "NU";
      else if (v != null) val = Number(v);
      row[i] = val;
    }
    for (let k = 0; k < row.length; k++) if (row[k] === undefined) row[k] = null;
    out.push(row);
  }
  return out;
}

/** CSV / TSV, cu ghilimele ca în Excel. Separatorul se ghicește din primul rând. */
export function readCsv(text: string): Cell[][] {
  text = text.replace(/^﻿/, "");
  const first = text.split(/\r?\n/, 1)[0] ?? "";
  const sep = ["\t", ";", ","].map((s) => [s, first.split(s).length] as const).sort((a, b) => b[1] - a[1])[0][0];
  const rows: Cell[][] = [];
  let row: Cell[] = [];
  let f = "";
  let q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          f += '"';
          i++;
        } else q = false;
      } else f += ch;
    } else if (ch === '"' && f === "") q = true;
    else if (ch === sep) {
      row.push(f);
      f = "";
    }
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(f);
      rows.push(row);
      row = [];
      f = "";
    } else f += ch;
  }
  if (f !== "" || row.length) {
    row.push(f);
    rows.push(row);
  }
  return rows.filter((r) => r.some((c) => String(c ?? "").trim() !== ""));
}

export async function readTable(file: File): Promise<Cell[][]> {
  const name = file.name.toLowerCase();
  if (name.endsWith(".xls") && !name.endsWith(".xlsx"))
    throw new Error("Format .xls vechi – salvează fișierul din Excel ca .xlsx sau .csv și încearcă din nou.");
  const buf = await file.arrayBuffer();
  const head = new Uint8Array(buf.slice(0, 2));
  if (head[0] === 0x50 && head[1] === 0x4b) return readXlsx(buf); // „PK” = zip = xlsx
  return readCsv(new TextDecoder().decode(buf));
}
