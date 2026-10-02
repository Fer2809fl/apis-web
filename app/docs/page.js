import Link from "next/link";
import { ENDPOINTS, FREE_DAILY_LIMIT, FREE_MAX_KEYS } from "../../lib/endpoints";

export default function DocsPage() {
  const base = "https://TU-DOMINIO.vercel.app";
  return (
    <main className="wrap">
      <nav className="nav">
        <Link href="/" className="brand">ASTA <span>APIS</span></Link>
        <div className="nav-links"><Link href="/dashboard">Panel</Link><Link href="/login">Entrar</Link></div>
      </nav>
      <h1>Documentación de la API</h1>
      <p className="muted">Las rutas protegidas requieren una API Key mediante <code>x-api-key</code>. También se acepta <code>?key=</code>.</p>
      <section className="card" style={{marginBottom:16}}>
        <h2>Autenticación</h2>
        <pre className="mono">{`curl -H "x-api-key: TU_KEY" "${base}/api/v1/dl/tiktok?url=ENLACE"`}</pre>
        <p className="muted">Se recomienda el header para no exponer la key en URLs, historial o logs.</p>
      </section>
      <section className="card" style={{marginBottom:16}}>
        <h2>Límites</h2>
        <p>Free: <strong>{FREE_MAX_KEYS} key</strong> y <strong>{FREE_DAILY_LIMIT} solicitudes diarias por endpoint</strong>.</p>
        <p>Admin: sin límite diario.</p>
      </section>
      {ENDPOINTS.map((item) => (
        <article className="card" key={item.id} style={{marginBottom:12}}>
          <h2>{item.label}</h2>
          <p>{item.description}</p>
          <p><span className="badge">{item.method}</span> <code>{item.path}</code></p>
          <p className="muted">Parámetros: {item.params.length ? item.params.join(", ") : "ninguno"}</p>
          <pre className="mono">{`curl -H "x-api-key: TU_KEY" "${base}${item.example}"`}</pre>
        </article>
      ))}
      <section className="card" style={{marginTop:16}}>
        <h2>Errores</h2>
        <p><code>401</code> → falta o es inválida la API Key.</p>
        <p><code>429</code> → se alcanzó el límite diario.</p>
        <p><code>400</code> → faltan parámetros o son inválidos.</p>
        <p><code>404</code> → endpoint o plataforma no disponible.</p>
        <p><code>502</code> → la fuente externa no respondió correctamente.</p>
      </section>
    </main>
  );
}
