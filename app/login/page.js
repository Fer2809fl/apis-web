"use client";

import Link from "next/link";
import { useState } from "react";
import { useRouter } from "next/navigation";

export default function LoginPage() {
  const router = useRouter();
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  async function onSubmit(event) {
    event.preventDefault();
    setLoading(true);
    setError("");
    const form = new FormData(event.currentTarget);
    const res = await fetch("/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: form.get("email"),
        password: form.get("password"),
      }),
    });
    const data = await res.json();
    setLoading(false);
    if (!data.ok) {
      setError(data.error || "No se pudo entrar.");
      return;
    }
    router.push("/dashboard");
  }

  return (
    <main className="auth-box card">
      <Link href="/" className="brand">ASTA <span>APIS</span></Link>
      <h1>Iniciar sesión</h1>
      <p className="muted">Entra con el correo y la contraseña de tu cuenta.</p>
      {error ? <div className="alert">{error}</div> : null}
      <form onSubmit={onSubmit}>
        <label htmlFor="email">Correo</label>
        <input id="email" name="email" type="email" autoComplete="email" required />
        <label htmlFor="password">Contraseña</label>
        <input id="password" name="password" type="password" autoComplete="current-password" required />
        <button className="btn" style={{ width: "100%", marginTop: 16 }} disabled={loading}>
          {loading ? "Entrando..." : "Entrar"}
        </button>
      </form>
      <p className="muted">¿No tienes cuenta? <Link href="/register">Regístrate</Link></p>
    </main>
  );
}