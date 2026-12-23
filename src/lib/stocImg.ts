// Poze produse – de pe fermacuomenie.ro (magazinul Shopify al fermei).
// Regulile se verifică în ordine; prima care se potrivește cu descrierea din Business Central dă poza.
// Pozele puse manual din aplicație (documentul stoc/_poze) au prioritate.

const CDN = "https://fermacuomenie.ro/cdn/shop/files/";

export const IMG_RULES: [RegExp, string][] = [
  [/burduf cu gust bland/i, CDN + "branza-de-burduf-cu-gust-bland-240-gr-528275_8d461b5c-c34e-4556-8ec5-d5b34c393474.jpg"],
  [/burduf.*350/i, CDN + "Burduf_350gr_DLF_a2281971-20b5-4a6e-b704-9bca94b200b1.png"],
  [/^cas de vaca .*de la ferma/i, CDN + "Cas_de_vaca_300gr_DLF.png"],
  [/^telemea putin sarata (375|800)/i, CDN + "telemea-de-vaca-putin-sarata-800-413444_5881183f-ea39-4b16-a880-b53bb287efdf.jpg"],
];

/** Id-ul documentului cu pozele puse manual (în colecția „stoc”, lângă încărcări). */
export const POZE_ID = "_poze";
export type Poze = { id: typeof POZE_ID; map: Record<string, string> };

export function imgFor(prod: string, manual?: Record<string, string>): string {
  const m = manual?.[prod];
  if (m) return m;
  return IMG_RULES.find(([re]) => re.test(prod))?.[1] ?? "";
}

/** Varianta mică a pozei (CDN-ul Shopify redimensionează după ?width=). */
export const thumb = (src: string, w: number) => (/\/cdn\/shop\//.test(src) ? src + (src.includes("?") ? "&" : "?") + "width=" + w * 2 : src);
