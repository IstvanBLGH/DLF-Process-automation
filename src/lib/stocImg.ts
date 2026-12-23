// Poze produse.
// 1) Pozele încărcate din aplicație: câte un document în colecția „stoc”, id „_img_<cod produs>”,
//    cu poza micșorată (JPEG ca data URL) – ca la pozele din Trasabilitate. Au prioritate.
// 2) Altfel, reguli după descriere → poze de pe fermacuomenie.ro (pot lipsi dacă site-ul le blochează).

const CDN = "https://fermacuomenie.ro/cdn/shop/files/";

export const IMG_RULES: [RegExp, string][] = [
  [/burduf cu gust bland/i, CDN + "branza-de-burduf-cu-gust-bland-240-gr-528275_8d461b5c-c34e-4556-8ec5-d5b34c393474.jpg"],
  [/burduf.*350/i, CDN + "Burduf_350gr_DLF_a2281971-20b5-4a6e-b704-9bca94b200b1.png"],
  [/^cas de vaca .*de la ferma/i, CDN + "Cas_de_vaca_300gr_DLF.png"],
  [/^telemea putin sarata (375|800)/i, CDN + "telemea-de-vaca-putin-sarata-800-413444_5881183f-ea39-4b16-a880-b53bb287efdf.jpg"],
];

/** Vechiul document cu linkuri puse manual (se mai citește, dacă există). */
export const POZE_ID = "_poze";
export type Poze = { id: typeof POZE_ID; map: Record<string, string> };
/** Documentul cu poza unui produs. */
export type ProdPic = { id: string; prod: string; img: string; ts: number; by: string };

/** Documentele din „stoc” care nu sunt încărcări de stoc încep cu „_”. */
export const isMeta = (id: string) => id.startsWith("_");

/** Id stabil pentru produs (descrierea poate avea ghilimele, spații, diacritice). */
export function picId(prod: string) {
  let h = 5381;
  const s = prod.trim().toUpperCase();
  for (let i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0;
  return "_img_" + h.toString(36) + s.length.toString(36);
}

export function imgFor(prod: string, manual?: Record<string, string>): string {
  const m = manual?.[prod];
  if (m) return m;
  return IMG_RULES.find(([re]) => re.test(prod))?.[1] ?? "";
}

/** Varianta mică a pozei (CDN-ul Shopify redimensionează după ?width=). Pozele salvate rămân cum sunt. */
export const thumb = (src: string, w: number) => (/\/cdn\/shop\//.test(src) ? src + (src.includes("?") ? "&" : "?") + "width=" + w * 2 : src);

/** Citește o poză (telefon sau calculator), o micșorează la maxim `max` px și o dă ca JPEG (data URL). */
export function shrinkImage(file: File, max = 640): Promise<string> {
  return new Promise((res, rej) => {
    if (!file.type.startsWith("image/") && !/\.(jpe?g|png|webp|gif|bmp|heic|heif)$/i.test(file.name))
      return rej(new Error("Fișierul ales nu este o poză."));
    const url = URL.createObjectURL(file);
    const im = new Image();
    im.onload = () => {
      URL.revokeObjectURL(url);
      const k = Math.min(1, max / Math.max(im.width, im.height));
      const c = document.createElement("canvas");
      c.width = Math.max(1, Math.round(im.width * k));
      c.height = Math.max(1, Math.round(im.height * k));
      const g = c.getContext("2d");
      if (!g) return rej(new Error("Browserul nu poate prelucra poza."));
      g.fillStyle = "#fff"; // PNG transparent → fond alb
      g.fillRect(0, 0, c.width, c.height);
      g.drawImage(im, 0, 0, c.width, c.height);
      let q = 0.82;
      let out = c.toDataURL("image/jpeg", q);
      while (out.length > 250_000 && q > 0.4) out = c.toDataURL("image/jpeg", (q -= 0.12));
      res(out);
    };
    im.onerror = () => {
      URL.revokeObjectURL(url);
      rej(new Error("Poza nu poate fi citită. Pe calculator, pozele HEIC de pe iPhone trebuie salvate întâi ca JPG."));
    };
    im.src = url;
  });
}
