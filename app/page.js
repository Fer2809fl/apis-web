import Link from "next/link";

export default function HomePage() {
  return (
    <main className="wrap">
      <nav className="nav">
        <Link href="/" className="brand">ASTA</Link>
        <div className="nav-links">
          <a href="#cuenta">Cuenta</a>
          <Link href="/login">Entrar</Link>
          <Link href="/register" className="btn">Crear cuenta</Link>
        </div>
      </nav>
      <section className="hero">
        <div>
          <p className="kicker reveal">Panel privado</p>
          <h1 className="reveal d1">Tu cuenta, en un solo lugar.</h1>
          <div class="line" />
          <p className="muted reveal d2">Entra con correo, Google o GitHub. El detalle del servicio no se publica en esta página.</p>
          <div className="row reveal d2" style={{ marginTop: 20 }}>
            <Link href="/register" className="btn">Crear cuenta</Link>
            <Link href="/login" className="ghost">Ya tengo acceso</Link>
          </div>
        </div>
        <aside className="panel reveal d2">
          <p className="kicker">Sesión</p>
          <h2>Cerrada al público.</h2>
          <p className="muted">Las keys y el uso solo aparecen despues de iniciar sesión.</p>
        </aside>
      </section>
      <section id="cuenta" className="split">
        <article className="reveal"><h3>Registro</h3><p className="muted">Correo o acceso con Google y GitHub.</p></article>
        <article class="reveal d1"><h3>Panel</h3><p className="muted">Creas y copias tu key sin salir de la cuenta.</p></article>
        <article class="reveal d2"><h3>Límites</h3><p class="muted">El uso diario se controla dentro del panel.</p></article>
      </section>
      <footer>Asta</footer>
    </main>
  );
}
