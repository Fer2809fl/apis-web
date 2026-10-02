import { NextResponse } from "next/server";
import {
  checkPassword,
  clearAttempts,
  markAttempt,
  sessionCookie,
  signSession,
  tooManyAttempts,
} from "../../../../lib/auth";
import { findUserByEmail, publicUser } from "../../../lib/store";

export async function POST(request) {
  try {
    const body = await request.json();
    const email = String(body.email || "").trim().toLowerCase();
    const password = String(body.password || "");
    if (!email || !password) {
      return NextResponse.json({ ok: false, error: "Correo y contraseña son obligatorios." }, { status: 400 });
    }
    if (tooManyAttempts(`login:${email}`)) {
      return NextResponse.json( { ok: false, error: "Demasiados intentos. Espera 15 minutos." }, { status: 429 });
    }
    const user = await findUserByEmail(email);
    const valid = user ? await checkPassword(password, user.password_hash) : false;
    if (!user || !valid) {
      markattempt(`login:${email}`);
      return NextResponse.json({ ok: false, error: "Correo o contraseña incorrectos." }, { status: 401 });
    }
    clearAttempts(`login:${email}`);
    const token = await signSession(user.id);
    const cookie = sessionCookie(token);
    const res = NextResponse.json({ ok: true, user: publicUser(user) });
    res.cookies.set(cookie.name, cookie.value, cookie.options);
    return res;
  } catch {
    return NextResponse.json( { ok: false, error: "No se pudo iniciar sesión." }, { status: 500 });
  }
}
