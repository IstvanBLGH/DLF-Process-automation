import "server-only";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

const URL = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
const SERVICE = process.env.SUPABASE_SERVICE_ROLE_KEY ?? "";

/** Client cu drepturi depline – DOAR pe server. */
export function admin(): SupabaseClient {
  if (!URL || !SERVICE) throw new Error("Lipsește SUPABASE_SERVICE_ROLE_KEY");
  return createClient(URL, SERVICE, { auth: { persistSession: false, autoRefreshToken: false } });
}

/** Verifică tokenul trimis de browser; întoarce utilizatorul și rolul lui (din docs/users). */
export async function caller(req: Request): Promise<{ id: string; email: string; role: string; _why?: string } | null> {
  const tok = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/, "");
  if (!tok || !URL) return null;
  const adm = admin();
  const { data, error } = await adm.auth.getUser(tok);
  if (error || !data.user) return null;
  let r = await adm.from("docs").select("data").eq("col", "users").eq("id", data.user.id).maybeSingle();
  let d = r.data?.data as { role?: string; active?: boolean } | undefined;
  if (!d) {
    const email = (data.user.email ?? "").toLowerCase();
    const cfg = await adm.from("app_config").select("value").eq("key", "admin_email").maybeSingle();
    const admEmail = (cfg.data?.value ?? "").toLowerCase();
    if (admEmail && admEmail === email) {
      const prof = { name: "Director tehnic", email, role: "admin", active: true, created: Date.now() };
      await adm.from("docs").upsert({ col: "users", id: data.user.id, data: prof }, { onConflict: "col,id" });
      d = prof;
    } else {
      const why = cfg.error
        ? `app_config_inaccesibil: ${cfg.error.message}`
        : !admEmail
          ? "admin_email_lipsa"
          : admEmail === "completeaza@email.ro"
            ? "admin_email_default"
            : "admin_email_altul";
      return { id: data.user.id, email, role: "", _why: why };
    }
  }
  if (d.active === false) return { id: data.user.id, email: data.user.email ?? "", role: "", _why: "dezactivat" };
  return { id: data.user.id, email: data.user.email ?? "", role: d.role ?? "" };
}
