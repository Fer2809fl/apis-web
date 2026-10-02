import Link from "next/link";
import { ENDPOINTS } from "../lib/endpoints";

export default function HomePage() {
  return (
    <main className="wrap">
      <nav className="nav">
        <Link href="/" className="brand">ASTA <span>APIS</span></Link>
        <div className="nav-links">
          <Link href="/docs">Docs</Link>
          <Link href="/login">Entrar</Link>
          <Link href="/register" className="btn">Crear cuenta</Link>
        </div>
      </nav>
      <section className="hero">
        <p className="badge">Panel de APIs</p>
        <h1>Tus keys, tus límites y la documentación en un solo lugar.</h1>
        <p className="muted">Regístrate, crea una API key y llama a los endpoints con el header x-api-key. El primer usuario queda como admin.</p>
        <div className="row" style={{ marginTop: 18 }}>
          <Link href="/register" className="btn">Crear cuenta</Link>
          <Link href="/docs" className="ghost">Ver endpoints</Link>
        </div>
      </section>
      <section className="grid" style={{ margin: "28px 0 48px" }}>
        {ENDPOINTS.map((item) => (
          <article className="card" key={item.id}>
            <strong>{item.label}</strong>
            <p className="muted">{item.description}</p>
            <code>{item.path}</code>
          </article>
        ))}
      </section>
    </main>
  );
}