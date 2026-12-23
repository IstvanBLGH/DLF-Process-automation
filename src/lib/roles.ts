// Aceleași roluri ca în aplicația clasică (ROLES din legacy/index.html).
// `fab` = modulele de fabrică la care rolul are acces.
export type RoleKey =
  | "admin"
  | "mgmt"
  | "fondator"
  | "dg"
  | "dirprod"
  | "sef"
  | "prod"
  | "lab"
  | "mnt"
  | "dep"
  | "op"
  | "dirlapte"
  | "vanz"
  | "log";
export type ModKey = "temp" | "protel" | "lapte" | "tr" | "ts" | "doc" | "stoc";

const PROD: ModKey[] = ["protel", "tr", "ts", "lapte", "temp", "doc"];

export const ROLES: Record<RoleKey, { n: string; fab: ModKey[]; ro?: boolean }> = {
  admin: { n: "Director tehnic / Administrator", fab: ["temp", "protel", "lapte", "tr", "ts", "doc", "stoc"] },
  mgmt: { n: "Top management", fab: ["temp", "protel", "lapte", "tr", "ts", "doc"], ro: true },
  // Fondator: vede tot ca top managementul; în rest doar vizualizare, dar editează stocul
  fondator: { n: "Fondator", fab: ["temp", "protel", "lapte", "tr", "ts", "doc", "stoc"], ro: true },
  // Director general: vede tot, în afară de task-uri, mentenanță, pontaj și utilizatori; doar vizualizare (stocul îl editează)
  dg: { n: "Director general", fab: ["temp", "protel", "lapte", "tr", "ts", "doc", "stoc"], ro: true },
  // Director producție și șef de schimb: aceleași drepturi ca Producție, plus stocul
  dirprod: { n: "Director producție", fab: [...PROD, "stoc"] },
  sef: { n: "Șef de schimb", fab: [...PROD, "stoc"] },
  prod: { n: "Producție", fab: PROD },
  lab: { n: "Laborator / Calitate", fab: ["lapte", "protel", "ts", "temp", "tr", "doc"] },
  mnt: { n: "Mentenanță", fab: ["temp", "doc"] },
  dep: { n: "Depozit & Achiziții", fab: ["lapte", "tr", "doc"] },
  op: { n: "Operator producție", fab: ["protel", "tr", "ts", "doc"] },
  dirlapte: { n: "Dirijor lapte", fab: ["lapte"] },
  // Vânzări și logistică: văd doar stocul
  vanz: { n: "Director vânzări", fab: ["stoc"], ro: true },
  log: { n: "Logistică", fab: ["stoc"], ro: true },
};

export type Profile = {
  uid: string;
  name: string;
  email?: string;
  role: RoleKey;
  station?: boolean;
  demo?: boolean;
};

export const can = (p: Profile | null, m: ModKey) => !!p && (ROLES[p.role] ?? ROLES.op).fab.includes(m);
export const readOnly = (p: Profile | null) => !!p && !!ROLES[p.role]?.ro;

/** Cine modifică stocul (aceeași listă ca în supabase/schema.sql → can_write('stoc')). Restul celor cu „stoc” doar văd. */
export const STOC_EDIT: RoleKey[] = ["admin", "dirprod", "dg", "fondator"];
export const canEditStoc = (p: Profile | null) => !!p && STOC_EDIT.includes(p.role);
/** Rolul are module în aplicația clasică (altfel nu are rost linkul „Completă”). */
export const hasLegacy = (p: Profile | null) => !!p && (ROLES[p.role] ?? ROLES.op).fab.some((k) => k !== "stoc");
