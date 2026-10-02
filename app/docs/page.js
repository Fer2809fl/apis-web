import Link from "next/link";
import { ENDPOINTS } from "../../lib/endpoints";

export default function DocsPage() {
  return (
    <main className="wrap">
      <nav className="nav">
        <Link href="/" className="brand">ASTA <span>APIS</span></Link>
        <div className="nav-links">
          <Link href="/dashboard">Panel</Link>
          <Link href="/login">Entrar</Link>
        </div>
      </nav>
      <h1>Documentación</h1>
      <p className="muted">Todas las llamadas llevan tu key en el header <code>x-api-key</code> o en <code>?key=</code>.</p>
      <section className="card" style={{ marginBottom: 16 }}>
        <pre className="mono">{`curl -H "x-api-key: TU_KEY" https://TU-DOMINIO.vercel.app/api/v1/quote`}</pre>
      </section>
      {ENDPOINTS.map((item) => (
        <article className="card" key={item.id} style={{ marginBottom: 12 }}>
          <h2>{item.label}</h2>
          <p>{item.description}</p>
          <p><span className="badge">{item.method}</span> <code>{item.example}</code></p>
          <p className="muted">Parámetros: {item.params.length ? item.params.join(", ") : "ninguno"}</p>
        </article>
      ))}
    </main>
  );
}