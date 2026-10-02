import { SignJWT, jwtVerify } from "jose";
import bcrypt from "bcryptjs";
import { cookies } from "next/headers";
import { findUserById, publicUser } from "./store";

const COOKIE = "asta_session";
const WEEK = 60 * 60 * 24 * 7;

function secret() {
  const value = process.env.AUTH_SECRET || "asta-apis-dev-secret-cambia-en-produccion";
  return new TextEncoder().encode(value);
}

export async function hashPassword(password) {
  return bcrypt.hash(password, 12);
}

export async function checkPassword(password, hash) {
  return bcrypt.compare(password, hash);
}

export async function signSession(userId) {
  return new SignJWT({ sub: userId })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime("7d")
    .sign(secret());
}

export function sessionCookie(token) {
  return {
    name: COOKIE,
    value: token,
    options: {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      path: "/",
      maxAge: WEEK,
    },
  };
}

export function clearCookie() {
  return {
    name: COOKIE,
    value: "",
    options: {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      path: "/",
      maxAge: 0,
    },
  };
}

export async function currentUser() {
  const token = cookies().get(COOKIE)?.value;
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, secret());
    if (!payload.sub) return null;
    const user = await findUserById(String(payload.sub));
    return publicUser(user);
  } catch {
    return null;
  }
}

const attempts = new Map();

export function tooManyAttempts(key) {
  const now = Date.now();
  const list = (attempts.get(key) || []).filter((t) => now - t < 15 * 60 * 1000);
  attempts.set(key, list);
  return list.length >= 8;
}

export function markAttempt(key) {
  const now = Date.now();
  const list = (attempts.get(key) || []).filter((t) => now - t < 15 * 60 * 1000);
  list.push(now);
  attempts.set(key, list);
}

export function clearAttempts(key) {
  attempts.delete(key);
}

export function validateRegister({ username, email, password }) {
  const name = String(username || "").trim();
  const mail = String(email || "").trim().toLowerCase();
  const pass = String(password || "");
  if (!/^[a-zA-Z0-9_]{3,20}$/.test(name)) {
    return "El usuario debe tener 3 a 20 letras, números o _.";
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(mail)) {
    return "Escribe un correo válido.";
  }
  if (pass.length < 8) return "La contraseña debe tener al menos 8 caracteres.";
  if (!/[A-Za-z]/.test(pass) || !/[0-9]/.test(pass)) {
    return "La contraseña necesita letras y números.";
  }
  return null;
}