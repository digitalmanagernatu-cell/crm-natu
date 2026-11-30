import { redirect } from "next/navigation";
import { AuthError } from "next-auth";
import { auth, devLogin, devPassword, signIn } from "@/auth";
import { Logo } from "@/components/Logo";
import { store } from "@/lib/store";
import { ROL_LABEL } from "@/lib/types";
import { usaExcel, valorDataSource } from "@/lib/store/source";
import { diagnosticoExcel } from "@/lib/store/graph";

export default async function Login({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const error = !!(await searchParams).error;
  if ((await auth())?.user) redirect("/");
  const entra = !!process.env.AUTH_MICROSOFT_ENTRA_ID_ID;
  const usuarios = devLogin ? (await store.readAll()).usuarios.filter((u) => u.activo) : [];
  return (
    <main className="grid min-h-screen place-items-center p-4">
      <div className="card w-full max-w-sm p-8">
        <Logo />
        <h1 className="mt-6 text-xl font-semibold">CRM comercial</h1>
        <p className="mt-1 text-sm text-ink-2">Export · Gran Consumo</p>
        {entra && (
          <form className="mt-8" action={async () => { "use server"; await signIn("microsoft-entra-id", { redirectTo: "/" }); }}>
            <button className="btn-primary w-full justify-center py-2.5">Entrar con Microsoft 365</button>
          </form>
        )}
        {devLogin && (
          <form className="mt-8 space-y-2 border-t border-line pt-6" action={async (f: FormData) => {
            "use server";
            try { await signIn("dev", { email: f.get("email"), password: f.get("password") ?? "", redirectTo: "/" }); }
            catch (e) { if (e instanceof AuthError) redirect("/login?error=1"); throw e; }
          }}>
            <label className="label">Modo desarrollo · entrar como</label>
            <select name="email" className="input">
              {usuarios.map((u) => <option key={u.email} value={u.email}>{u.nombre} — {ROL_LABEL[u.rol]} ({u.grupo})</option>)}
            </select>
            {devPassword && <input name="password" type="password" required placeholder="Clave de pruebas" className="input" />}
            {error && <p className="text-sm text-rose-700">Clave incorrecta.</p>}
            <button className="btn-ghost w-full justify-center">Entrar</button>
          </form>
        )}
        {!entra && !devLogin && (
          <div className="mt-8 space-y-2 text-sm text-rose-700">
            <p>No hay ningún método de acceso configurado.</p>
            <ul className="list-disc pl-5 text-xs text-slate-600">
              <li>AUTH_DEV_LOGIN: {process.env.AUTH_DEV_LOGIN === undefined ? "no definida" : `«${process.env.AUTH_DEV_LOGIN}» (debe ser true)`}</li>
              <li>AUTH_DEV_PASSWORD: {process.env.AUTH_DEV_PASSWORD?.trim() ? "definida" : "no definida"}</li>
              <li>AUTH_SECRET: {process.env.AUTH_SECRET ? "definida" : "no definida"}</li>
              <li>AUTH_MICROSOFT_ENTRA_ID_ID: {process.env.AUTH_MICROSOFT_ENTRA_ID_ID ? "definida" : "no definida"}</li>
            </ul>
            <p className="text-xs text-slate-600">En Vercel, tras añadir o cambiar variables hay que volver a desplegar (Deployments → ⋯ → Redeploy), y la variable debe estar marcada para el entorno del despliegue (Production o Preview).</p>
          </div>
        )}
        <p className="mt-6 text-center text-[11px] text-ink-3">
          {usaExcel() ? `Datos: Excel ${await diagnosticoExcel()}` : `Datos de demostración (DATA_SOURCE: ${valorDataSource()})`}
        </p>
      </div>
    </main>
  );
}
