"use client";

import Link from "next/link";
import { useState } from "react";
import { useRouter } from "next/navigation";

export default function RegisterPage() {
  const router = useRouter();
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  async function onSubmit(event) {
    event.preventDefault();
    setLoading(true);
    setError("");
    const form = new FormData(event.currentTarget);
    const res = await fetch("/api/auth/register", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        username: form.get("username"),
        email: form.get("email"),
        password: form.get("password"),
        confirm: form.get("confirm"),
      }),
    });
    const data = await res.json();
    setLoading(false);
    if (!data.ok) {
      setError(data.error || "No se pudo crear la cuenta.");
      return;
    }
    router.push("/dashboard");
  }

  return (
    <main className="auth-box card">
      <Link href="/" className="brand">ASTA <span>APIS</span></Link>
      <h1>Crear cuenta</h1>
      <p className="muted">Usuario de 3 a 20 caracteres. Contraseña de 8 o más, con letras y números.</p>
      {error ? <div className="alert">{error}</div> : null}
      <form onSubmit={onSubmit}>
        <label htmlFor="username">Usuario</label>
        <input id="username" name="username" autoComplete="username" required />
        <label htmlFor="email">Correo</label>
        <input id="email" name="email" type="email" autoComplete="email" required />
        <label htmlFor="password">Contraseña</label>
        <input id="password" name="password" type="password" autoComplete="new-password" required />
        <label htmlFor="confirm">Repetir contraseña</label>
        <input id="confirm" name="confirm" type="password" autoComplete="new-password" required />
        <button className="btn" style={{ width: "100%", marginTop: 16 }} disabled={loading}>
          {loading ? "Creando..." : "Crear cuenta"}
        </button>
      </form>
      <p className="muted">¿Ya tienes cuenta? <Link href="/login">Entrar</Link></p>
    </main>
  );
}