import { Router } from "express";
import bcrypt from "bcryptjs";
import crypto from "node:crypto";
import { createUser, getUserByEmail, getUserById, getUserByUsername, updateUser } from "../db/database.js";

const router: any = Router();
const bridgeSecret = String(process.env.ASTA_WEB_BRIDGE_SECRET || "").trim();

function authorized(req: any): boolean {
  const supplied = String(req.headers["x-asta-bridge-key"] || "");
  if (!bridgeSecret || supplied.length !== bridgeSecret.length) return false;
  return crypto.timingSafeEqual(Buffer.from(supplied), Buffer.from(bridgeSecret));
}

function safeUser(user: any) {
  if (!user) return null;
  return {
    id: String(user.id),
    username: String(user.username || ""),
    email: String(user.email || ""),
    displayName: String(user.username || ""),
    avatarUrl: user.avatar_url || null,
    isVerified: Number(user.is_verified || 0) === 1,
  };
}

router.use((req: any, res: any, next: any) => {
  if (!authorized(req)) return res.status(401).json({ error: "No autorizado." });
  next();
});

router.post("/prepare-password", async (req: any, res: any) => {
  try {
    const password = String(req.body?.password || "");
    if (password.length < 8 || password.length > 128) return res.status(400).json({ error: "La contraseña debe tener entre 8 y 128 caracteres." });
    return res.json({ passwordHash: await bcrypt.hash(password, 12) });
  } catch { return res.status(500).json({ error: "No se pudo preparar la contraseña." }); }
});

router.post("/register", async (req: any, res: any) => {
  try {
    const username = String(req.body?.username || "").trim();
    const email = String(req.body?.email || "").trim().toLowerCase();
    const passwordHash = String(req.body?.passwordHash || "");
    if (!/^[a-zA-Z0-9_.-]{3,24}$/.test(username) || !/^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/.test(email) || !/^\\$2[aby]\\$12\\$/.test(passwordHash)) {
      return res.status(400).json({ error: "Datos de registro no válidos." });
    }
    if (await getUserByEmail(email)) return res.status(409).json({ error: "Ese correo ya está registrado." });
    if (await getUserByUsername(username)) return res.status(409).json({ error: "Ese usuario ya existe." });
    const id = `u_${crypto.randomBytes(8).toString("hex")}`;
    const created = await createUser({ id, username, email, password: passwordHash });
    if (!created) return res.status(409).json({ error: "No se pudo crear la cuenta." });
    await updateUser(id, { is_verified: 1 });
    return res.status(201).json({ user: safeUser(await getUserById(id)) });
  } catch (error: any) {
    console.error("[Asta bridge] register:", error?.message || error);
    return res.status(500).json({ error: "No se pudo crear la cuenta." });
  }
});

router.post("/login", async (req: any, res: any) => {
  try {
    const email = String(req.body?.email || "").trim().toLowerCase();
    const password = String(req.body?.password || "");
    const user = await getUserByEmail(email);
    if (!user?.password || !(await bcrypt.compare(password, user.password))) {
      return res.status(401).json({ error: "Correo o contraseña incorrectos." });
    }
    return res.json({ user: safeUser(user) });
  } catch (error: any) {
    console.error("[Asta bridge] login:", error?.message || error);
    return res.status(500).json({ error: "No se pudo iniciar sesión." });
  }
});

router.post("/oauth", async (req: any, res: any) => {
  try {
    const email = String(req.body?.email || "").trim().toLowerCase();
    const username = String(req.body?.username || email.split("@")[0] || "usuario").replace(/[^a-zA-Z0-9_.-]/g, "").slice(0, 24) || "usuario";
    const avatarUrl = typeof req.body?.avatarUrl === "string" && /^https:\\/\\//i.test(req.body.avatarUrl) ? req.body.avatarUrl.slice(0, 2048) : null;
    if (!/^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/.test(email)) return res.status(400).json({ error: "Correo OAuth no válido." });
    let user = await getUserByEmail(email);
    if (!user) {
      let candidate = username;
      for (let i = 0; i < 8 && await getUserByUsername(candidate); i++) candidate = `${username.slice(0, 18)}_${crypto.randomBytes(2).toString("hex")}`;
      const id = `u_${crypto.randomBytes(8).toString("hex")}`;
      if (!await createUser({ id, username: candidate, email, avatar_url: avatarUrl })) return res.status(409).json({ error: "No se pudo crear la cuenta OAuth." });
      await updateUser(id, { is_verified: 1 });
      user = await getUserById(id);
    } else if (avatarUrl && !user.avatar_url) {
      await updateUser(user.id, { avatar_url: avatarUrl });
      user = await getUserById(user.id);
    }
    return res.json({ user: safeUser(user) });
  } catch (error: any) {
    console.error("[Asta bridge] oauth:", error?.message || error);
    return res.status(500).json({ error: "No se pudo validar la cuenta OAuth." });
  }
});

router.post("/profile", async (req: any, res: any) => {
  try {
    const id = String(req.body?.id || "");
    const username = String(req.body?.username || "").trim();
    const avatarUrl = req.body?.avatarUrl == null ? null : String(req.body.avatarUrl);
    if (!id || !/^[a-zA-Z0-9_.-]{3,30}$/.test(username) || (avatarUrl && (!/^https:\\/\\//i.test(avatarUrl) || avatarUrl.length > 2048))) {
      return res.status(400).json({ error: "Perfil no válido." });
    }
    const user = await getUserById(id);
    if (!user) return res.status(404).json({ error: "Cuenta no encontrada." });
    const existing = await getUserByUsername(username);
    if (existing && existing.id !== id) return res.status(409).json({ error: "Ese usuario ya está ocupado." });
    await updateUser(id, { username, avatar_url: avatarUrl });
    return res.json({ user: safeUser(await getUserById(id)) });
  } catch (error: any) {
    console.error("[Asta bridge] profile:", error?.message || error);
    return res.status(500).json({ error: "No se pudo actualizar el perfil." });
  }
});

export default router;
