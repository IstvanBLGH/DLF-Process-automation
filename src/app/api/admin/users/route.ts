// Creează un cont nou (doar Administratorul). Profilul (nume, rol) îl scrie apoi aplicația în docs/users.
import { admin, caller } from "@/lib/server";

export async function POST(req: Request) {
  if (!process.env.SUPABASE_SERVICE_ROLE_KEY)
    return Response.json(
      { error: "Pe server lipsește SUPABASE_SERVICE_ROLE_KEY (Vercel → Settings → Environment Variables), apoi Redeploy." },
      { status: 500 },
    );
  const me = await caller(req);
  if (!me)
    return Response.json({ error: "Sesiunea a expirat. Reîncarcă pagina și încearcă din nou." }, { status: 401 });
  if (me.role !== "admin") {
    const sql = `În Supabase → SQL Editor rulează: insert into app_config (key,value) values ('admin_email','${me.email}') on conflict (key) do update set value=excluded.value; apoi reîncarcă pagina.`;
    const hint = me._why?.startsWith("app_config_inaccesibil")
      ? ` Tabelul app_config nu poate fi citit (${me._why.split(": ")[1] ?? "eroare"}). Probabil schema.sql nu a fost rulată complet în acest proiect Supabase – rulează tot fișierul supabase/schema.sql în SQL Editor.`
      : me._why === "admin_email_lipsa"
        ? ` Nu există rândul admin_email în app_config. ${sql}`
        : me._why === "admin_email_default"
          ? ` admin_email este încă valoarea implicită din schema.sql. ${sql}`
          : me._why === "admin_email_altul"
            ? ` admin_email este setat pe alt cont decât ${me.email}. ${sql}`
            : me._why === "dezactivat"
              ? ` Contul ${me.email} este dezactivat.`
              : me.role
                ? ` Rolul tău curent: „${me.role}" (trebuie „admin").`
                : ` Contul ${me.email} nu are un rol asignat.`;
    return Response.json({ error: "Doar administratorul poate crea conturi." + hint }, { status: 403 });
  }
  const { email, password } = (await req.json().catch(() => ({}))) as { email?: string; password?: string };
  if (!email || !password || password.length < 6)
    return Response.json({ error: "Email și parolă (minim 6 caractere) obligatorii." }, { status: 400 });
  try {
    const { data, error } = await admin().auth.admin.createUser({ email: email.trim(), password, email_confirm: true });
    if (error || !data.user) return Response.json({ error: error?.message ?? "Eroare la creare" }, { status: 400 });
    return Response.json({ uid: data.user.id });
  } catch (e) {
    return Response.json({ error: e instanceof Error ? e.message : "Eroare la creare" }, { status: 500 });
  }
}
