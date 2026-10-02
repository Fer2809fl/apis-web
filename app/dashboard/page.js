"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";

export default function DashboardPage() {
  const router = useRouter();
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [name, setName] = useState("Key principal");

  async function load() {
    const res = await fetch("/api/keys");
    if (res.status === 401) {
      router.push("/login");
      return;
    }
    const json = await res.json();
    setData(json);
  }

  useEffect(() => { load(); }, []);

  async function createKey(event) {
    event.preventDefault();
    setError("");
    const res = await fetch("/api/keys", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name }),
    });
    const json = await res.json();
    if (!json.ok) setError(json.error || "No se pudo crear la key.");
    else setNotice("Key creada. Cópiala y guárdala.");
    load();
  }

  async function removeKey(id) {
    if (!confirm("¿Borrar esta key?")) return;
    await fetch(`/api/keys/${id}`, { method: "DELETE" });
    load();
  }

  async function regen(id) {
    if (!confirm("La key anterior dejará de funcionar. ¿Continuar?")) return;
    const res = await fetch(`/api/keys/${id}/regenerate`, { method: "POST" });
    const json = await res.json();
    if (json.ok) setNotice("Key regenerada.");
    load();
  }

  async function logout() {
    await fetch("/api/auth/logout", { method: "POST" });
    router.push("/");
  }

  async function changePassword(event) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const res = await fetch("/api/auth/password", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        current: form.get("current"),
        next: form.get("next"),
        confirm: form.get("confirm"),
      }),
    });
    const json = await res.json();
    setError(json.ok ? "" : json.error);
    setNotice(json.ok ? "Contraseña actualizada." : "");
    if (json.ok) event.currentTarget.reset();
  }

  if (!data) return <main className="wrap"><p>Cargando panel...</p></main>;

  return (
    <main className="wrap">
      <nav className="nav">
        <Link href="/" className="brand">ASTA <span>APIS</span></Link>
        <div className="nav-links">
          <Link href="/docs">Docs</Link>
          <button className="ghost" onClick={logout}>Salir</button>
        </div>
      </nav>
      <h1>Hola, {data.user.username}</h1>
      <p className="muted">Plan {data.user.role === "admin" ? "admin · sin límite" : "free · 35 peticiones al día por API"} · keys {data.plan.maxKeys < 0 ? "ilimitadas" : data.plan.maxKeys}</p>
      {error ? <div className="alert">{error}</div> : null}
      {notice ? <div className="alert ok">{notice}</div> : null}

      <section className="card" style={{ marginBottom: 16 }}>
        <h2>Nueva key</h2>
        <form className="row" onSubmit={createKey}>
          <input value={name} onChange={(e) => setName(e.target.value)} maxLength={40} />
          <button className="btn">Crear key</button>
        </form>
      </section>

      {data.keys.length === 0 ? <p className="muted">Todavía no tienes keys.</p> : data.keys.map((key) => (
        <section className="card" key={key.id} style={{ marginBottom: 14 }}>
          <div className="row" style={{ justifyContent: "space-between" }}>
            <strong>{key.name}</strong>
            <span className="badge">{key.id.slice(0, 8)}</span>
          </div>
          <p className="key mono">{key.key_value}</p>
          <div className="row">
            <button className="ghost" onClick={() => navigator.clipboard.writeText(key.key_value)}>Copiar</button>
            <button className="ghost" onClick={() => regen(key.id)}>Regenerar</button>
            <button className="ghost" onClick={() => removeKey(key.id)}>Borrar</button>
          </div>
          <div className="grid" style={{ marginTop: 12 }}>
            {key.usage.map((item) => (
              <div key={item.id}>
                <div className="row" style={{ justifyContent: "space-between" }}>
                  <span>{item.label}</span>
                  <span className="muted">{item.limit < 0 ? `${item.used} / ∞` : `${item.used} / ${item.limit}`}</span>
                </div>
                <div className="bar"><span style={{ width: item.limit < 0 ? "8%" : `${Math.min(100, (item.used / item.limit) * 100)}%` }} /></div>
              </div>
            ))}
          </div>
        </section>
      ))}

      <section className="card" style={{ margin: "18px 0 40px" }}>
        <h2>Cambiar contraseña</h2>
        <form onSubmit={changePassword}>
          <label>Contraseña actual</label>
          <input name="current" type="password" required />
          <label>Nueva contraseña</label>
          <input name="next" type="password" required />
          <label>Repetir nueva</label>
          <input name="confirm" type="password" required />
          <button className="btn" style={{ marginTop: 12 }}>Guardar</button>
        </form>
      </section>
    </main>
  );
}