import bcrypt from "bcryptjs";
import "dotenv/config";
import type { NextFunction,Request,Response } from "express";
import { Router } from "express";
import rateLimit from "express-rate-limit";
import crypto from "node:crypto";
import passport from "passport";
import { Strategy as GitHubStrategy } from "passport-github2";
import { Strategy as GoogleStrategy } from "passport-google-oauth20";
import { Strategy as LocalStrategy } from "passport-local";

const authBruteForceLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  max: 10,
  skipSuccessfulRequests: true, // los inicios de sesión correctos no gastan intentos
  standardHeaders: true,
  legacyHeaders: false,
  handler: (req: any, res: any) => {
    req.session.error = "Demasiados intentos. Espera unos minutos e inténtalo de nuevo.";
    res.redirect(String(req.originalUrl || "").includes("register") ? "/auth/register" : "/auth/login");
  },
});

function shortId(prefix = "u"): string {
  const rand = crypto.randomBytes(5).toString("base64url").replace(/[^a-zA-Z0-9]/g, "").slice(0, 8);
  return `${prefix}_${rand}`;
}

/** Devuelve un username libre (la columna es UNIQUE: dos "Juan" de Google hacían fallar el registro). */
async function uniqueUsername(base: string): Promise<string> {
  const clean = (base || "").trim().replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 30) || "user";
  if (!(await getUserByUsername(clean))) return clean;
  for (let i = 0; i < 20; i++) {
    const candidate = `${clean}_${crypto.randomBytes(2).toString("hex")}`;
    if (!(await getUserByUsername(candidate))) return candidate;
  }
  return `${clean}_${Date.now()}`;
}

function generateCaptcha(): { question: string; answer: number } {
  const ops = ["+", "-", "×"];
  const op = ops[Math.floor(Math.random() * ops.length)];
  let a = Math.floor(Math.random() * 20) + 1;
  let b = Math.floor(Math.random() * 20) + 1;
  let answer: number;
  switch (op) {
    case "+": answer = a + b; break;
    case "-":
      if (a < b) [a, b] = [b, a];
      answer = a - b;
      break;
    case "×":
      a = Math.floor(Math.random() * 10) + 1;
      b = Math.floor(Math.random() * 10) + 1;
      answer = a * b;
      break;
    default: answer = 0;
  }
  return { question: `${a} ${op} ${b} = ?`, answer };
}

import {
createPasswordResetToken,
createUser,
getPasswordResetToken,
getUserByEmail,
getUserByGithubId,
getUserByGoogleId,
getUserById,getUserByUsername,
markResetTokenUsed,
updateUser
} from "../db/database.js";

const router: any = Router();

passport.serializeUser((user: any, done) => {
  done(null, user.id);
});

passport.deserializeUser(async (id: string, done) => {
  try {
    const user = await getUserById(id);
    if (user) {
      done(null, {
        id: user.id,
        username: user.username,
        email: user.email,
        phone: user.phone,
        avatar_url: user.avatar_url,
        is_admin: user.is_admin,
        is_verified: user.is_verified,
      });
    } else {
      done(null, null);
    }
  } catch (err) {
    done(err, null);
  }
});

const GOOGLE_CLIENT_ID = process.env.GOOGLE_CLIENT_ID || "";
const GOOGLE_CLIENT_SECRET = process.env.GOOGLE_CLIENT_SECRET || "";
const GITHUB_CLIENT_ID = process.env.GITHUB_CLIENT_ID || "";
const GITHUB_CLIENT_SECRET = process.env.GITHUB_CLIENT_SECRET || "";
const BASE_URL = (process.env.BASE_URL || "http://localhost:3000").trim().replace(/\/+$/, "");
const RECAPTCHA_SITE_KEY = (process.env.RECAPTCHA_SITE_KEY || "").trim();
const RECAPTCHA_SECRET_KEY = (process.env.RECAPTCHA_SECRET_KEY || "").trim();
/** reCAPTCHA solo se usa si están las DOS claves; si no, captcha matemático. */
const RECAPTCHA_ENABLED = !!(RECAPTCHA_SITE_KEY && RECAPTCHA_SECRET_KEY);
const MASTER_ADMIN_EMAIL = (process.env.MASTER_ADMIN_EMAIL || "").trim().toLowerCase();
const MASTER_ADMIN_USERNAME = (process.env.MASTER_ADMIN_USERNAME || "master").trim();
const MASTER_ADMIN_PASSWORD = process.env.MASTER_ADMIN_PASSWORD || "";
const MASTER_ADMIN_ENABLED = !!(MASTER_ADMIN_EMAIL && MASTER_ADMIN_PASSWORD);

console.log("🔍 [Auth] Variables de entorno:");
console.log(`   GOOGLE: ${GOOGLE_CLIENT_ID ? "✅ Configurado" : "❌ No configurado"}`);
console.log(`   GITHUB: ${GITHUB_CLIENT_ID ? "✅ Configurado" : "❌ No configurado"}`);
console.log(`   RECAPTCHA: ${RECAPTCHA_ENABLED ? "✅ Configurado" : "❌ No configurado (usando captcha matemático)"}`);
console.log(`   BASE_URL: ${BASE_URL}`);

if (GOOGLE_CLIENT_ID) {
  passport.use(new GoogleStrategy({
    clientID: GOOGLE_CLIENT_ID,
    clientSecret: GOOGLE_CLIENT_SECRET,
    callbackURL: `${BASE_URL}/auth/google/callback`,
  }, async (_accessToken, _refreshToken, profile, done) => {
    try {
      const googleId = profile.id;
      let user = await getUserByGoogleId(googleId);

      if (!user) {
        const email = profile.emails?.[0]?.value;
        if (email) {
          user = await getUserByEmail(email);
          if (user) {
            await updateUser(user.id, { google_id: googleId, avatar_url: profile.photos?.[0]?.value || user.avatar_url });
            return done(null, { id: user.id, ...user });
          }
        }

        const newId = shortId("u");
        const username = await uniqueUsername(profile.displayName || profile.emails?.[0]?.value?.split("@")[0] || `user-${Date.now()}`);
        const created = await createUser({
          id: newId,
          username,
          email: email || undefined,
          google_id: googleId,
          avatar_url: profile.photos?.[0]?.value,
        });
        if (!created) return done(new Error("No se pudo crear la cuenta con Google (revisa la base de datos)."), false);
        user = await getUserById(newId);
      }

      if (user) {
        return done(null, { id: user.id, ...user });
      }
      return done(null, false);
    } catch (err) {
      return done(err, false);
    }
  }));
}

if (GITHUB_CLIENT_ID) {
  passport.use(new GitHubStrategy({
    clientID: GITHUB_CLIENT_ID,
    clientSecret: GITHUB_CLIENT_SECRET,
    callbackURL: `${BASE_URL}/auth/github/callback`,
  }, async (_accessToken: string, _refreshToken: string, profile: any, done: any) => {
    try {
      const githubId = profile.id;
      let user = await getUserByGithubId(githubId);

      if (!user) {
        const email = profile.emails?.[0]?.value;
        if (email) {
          user = await getUserByEmail(email);
          if (user) {
            await updateUser(user.id, { github_id: githubId, avatar_url: profile.photos?.[0]?.value || user.avatar_url });
            return done(null, { id: user.id, ...user });
          }
        }

        const newId = shortId("u");
        const username = await uniqueUsername(profile.displayName || profile.username || `user-${Date.now()}`);
        const isOwner = profile.username?.toLowerCase() === "fer2809fl";
        const created = await createUser({
          id: newId,
          username,
          email: email || undefined,
          github_id: githubId,
          avatar_url: profile.photos?.[0]?.value,
        });
        if (!created) return done(new Error("No se pudo crear la cuenta con GitHub (revisa la base de datos)."), false);
        if (isOwner) {
          await updateUser(newId, { is_admin: 1, is_verified: 1 });
          console.log(`👑 [Auth] Usuario fer2809fl configurado como administrador global.`);
        }
        user = await getUserById(newId);
      } else if (profile.username?.toLowerCase() === "fer2809fl" && !user.is_admin) {
        await updateUser(user.id, { is_admin: 1 });
        console.log(`👑 [Auth] fer2809fl promovido a administrador.`);
      }

      if (user) {
        return done(null, { id: user.id, ...user });
      }
      return done(null, false);
    } catch (err) {
      return done(err, false);
    }
  }));
}

passport.use("local", new LocalStrategy({
  usernameField: "email",
  passwordField: "password",
}, async (email, password, done) => {
  try {
    const user = await getUserByEmail(String(email || "").trim());
    if (!user) {
      return done(null, false, { message: "Email o contraseña incorrectos." });
    }
    if (!user.password) {
      return done(null, false, { message: "Esta cuenta usa Google/GitHub. Inicia sesión con ese método." });
    }
    const isValid = await bcrypt.compare(password, user.password);
    if (!isValid) {
      return done(null, false, { message: "Email o contraseña incorrectos." });
    }
    return done(null, { id: user.id, ...user });
  } catch (err) {
    return done(err, false);
  }
}));

async function ensureMasterAdmin(): Promise<void> {
  if (!MASTER_ADMIN_ENABLED) return;
  try {
    let user = await getUserByEmail(MASTER_ADMIN_EMAIL);
    if (!user) {
      const existingName = await getUserByUsername(MASTER_ADMIN_USERNAME);
      const username = existingName ? `${MASTER_ADMIN_USERNAME}_${Date.now() % 1000}` : MASTER_ADMIN_USERNAME;
      const id = shortId("u");
      const hashed = await bcrypt.hash(MASTER_ADMIN_PASSWORD, 12);
      await createUser({
        id,
        username,
        email: MASTER_ADMIN_EMAIL,
        password: hashed,
      });
      await updateUser(id, { is_admin: 1, is_verified: 1 });
      console.log(`👑 [Auth] Cuenta maestro creada: ${MASTER_ADMIN_EMAIL} (admin)`);
    } else {
      const changes: Record<string, any> = { is_admin: 1 };
      if (user.is_verified !== 1) changes.is_verified = 1;
      if (!user.password) {
        changes.password = await bcrypt.hash(MASTER_ADMIN_PASSWORD, 12);
      } else {
        const matches = await bcrypt.compare(MASTER_ADMIN_PASSWORD, user.password).catch(() => false);
        if (!matches) {
          changes.password = await bcrypt.hash(MASTER_ADMIN_PASSWORD, 12);
        }
      }
      await updateUser(user.id, changes);
      console.log(`👑 [Auth] Cuenta maestro verificada: ${MASTER_ADMIN_EMAIL} (admin)`);
    }
  } catch (err) {
    console.error("[Auth] Error al asegurar cuenta maestro:", err);
  }
}
ensureMasterAdmin();

router.get("/login", (req: Request, res: Response) => {
  if (req.isAuthenticated()) {
    return res.redirect("/dashboard");
  }
  const captcha = generateCaptcha();
  (req.session as any).captcha_answer = captcha.answer;
  res.render("auth/login", {
    title: "Iniciar Sesión",
    user: null,
    error: req.session.error || null,
    success: req.session.success || null,
    hasGoogle: !!GOOGLE_CLIENT_ID,
    hasGithub: !!GITHUB_CLIENT_ID,
    hasRecaptcha: RECAPTCHA_ENABLED,
    recaptchaSiteKey: RECAPTCHA_SITE_KEY,
    captcha: captcha.question,
    masterAdminEmail: MASTER_ADMIN_ENABLED ? MASTER_ADMIN_EMAIL : "",
  });
  delete req.session.error;
  delete req.session.success;
});

router.get("/register", (req: Request, res: Response) => {
  if (req.isAuthenticated()) {
    return res.redirect("/dashboard");
  }
  res.render("auth/register", {
    title: "Crear Cuenta",
    user: null,
    error: req.session.error || null,
    success: req.session.success || null,
    hasGoogle: !!GOOGLE_CLIENT_ID,
    hasGithub: !!GITHUB_CLIENT_ID,
  });
  delete req.session.error;
  delete req.session.success;
});

router.post("/register", authBruteForceLimiter, async (req: Request, res: Response) => {
  try {
    const { username, email, password, confirmPassword } = req.body;

    if (!username || !email || !password) {
      req.session.error = "Todos los campos son obligatorios.";
      return res.redirect("/auth/register");
    }

    if (password.length < 6) {
      req.session.error = "La contraseña debe tener al menos 6 caracteres.";
      return res.redirect("/auth/register");
    }

    if (password !== confirmPassword) {
      req.session.error = "Las contraseñas no coinciden.";
      return res.redirect("/auth/register");
    }

    const emailNorm = String(email).trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailNorm)) {
      req.session.error = "El email no es válido.";
      return res.redirect("/auth/register");
    }

    const existingEmail = await getUserByEmail(emailNorm);
    if (existingEmail) {
      req.session.error = "Este email ya está registrado.";
      return res.redirect("/auth/register");
    }

    const existingUser = await getUserByUsername(username);
    if (existingUser) {
      req.session.error = "Este nombre de usuario ya está en uso.";
      return res.redirect("/auth/register");
    }

    const id = shortId("u");
    const hashedPassword = await bcrypt.hash(password, 12);
    const cleanUsername = String(username).trim().replace(/[^a-zA-Z0-9_-]/g, "_");
    if (cleanUsername !== String(username).trim() && await getUserByUsername(cleanUsername)) {
      req.session.error = "Este nombre de usuario ya está en uso.";
      return res.redirect("/auth/register");
    }
    const created = await createUser({
      id,
      username: cleanUsername,
      email: emailNorm,
      password: hashedPassword,
    });
    if (!created) {
      req.session.error = "No se pudo crear la cuenta (usuario o email ya existen). Prueba con otros datos.";
      return res.redirect("/auth/register");
    }

    req.session.success = "Cuenta creada exitosamente. Ahora inicia sesión.";
    res.redirect("/auth/login");
  } catch (err) {
    console.error("[Auth] Register error:", err);
    req.session.error = "Error al crear la cuenta.";
    res.redirect("/auth/register");
  }
});

/** Verifica el captcha: reCAPTCHA real (si hay claves) o la cuenta matemática. */
async function verifyCaptcha(req: Request): Promise<boolean> {
  if (RECAPTCHA_ENABLED) {
    delete (req.session as any).captcha_answer;
    const token = String((req.body as any)["g-recaptcha-response"] || "");
    if (!token) return false;
    try {
      const params = new URLSearchParams({ secret: RECAPTCHA_SECRET_KEY, response: token });
      if (req.ip) params.set("remoteip", req.ip);
      const r = await fetch("https://www.google.com/recaptcha/api/siteverify", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: params,
      });
      const data: any = await r.json();
      if (!data?.success) console.warn("[Auth] reCAPTCHA rechazado:", data?.["error-codes"]);
      return !!data?.success;
    } catch (e) {
      console.error("[Auth] No se pudo verificar reCAPTCHA:", e);
      return false;
    }
  }
  const userAnswer = parseInt((req.body as any).captcha, 10);
  const correctAnswer = (req.session as any).captcha_answer;
  delete (req.session as any).captcha_answer;
  return !isNaN(userAnswer) && userAnswer === correctAnswer;
}

router.post("/login", authBruteForceLimiter, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const inputEmail = typeof req.body.email === "string" ? req.body.email.trim().toLowerCase() : "";
    if (MASTER_ADMIN_ENABLED && inputEmail === MASTER_ADMIN_EMAIL) {
      delete (req.session as any).captcha_answer;
      return proceedLogin(req, res, next);
    }
    if (!(await verifyCaptcha(req))) {
      req.session.error = "Respuesta de verificación incorrecta. Intenta de nuevo.";
      return res.redirect("/auth/login");
    }
    proceedLogin(req, res, next);
  } catch (err) {
    next(err);
  }
});

function finishLogin(req: Request, res: Response, next: NextFunction, user: any, returnTo: string): void {
  req.logIn(user, (loginErr) => {
    if (loginErr) return next(loginErr);
    req.session.success = `¡Bienvenido de nuevo, ${user.username}!`;
    // Guardar la sesión ANTES de redirigir: si no, el dashboard a veces llegaba sin sesión.
    req.session.save((saveErr) => {
      if (saveErr) console.error("[Auth] Error guardando la sesión:", saveErr);
      res.redirect(returnTo);
    });
  });
}

function safeReturnTo(value: any): string {
  const v = typeof value === "string" ? value : "";
  return v.startsWith("/") && !v.startsWith("//") ? v : "/dashboard";
}

function proceedLogin(req: Request, res: Response, next: NextFunction): void {
  // passport 0.7 regenera la sesión al entrar: hay que leer returnTo ANTES.
  const returnTo = safeReturnTo((req.session as any).returnTo);
  passport.authenticate("local", (err: any, user: any, info: any) => {
    if (err) return next(err);
    if (!user) {
      req.session.error = info?.message || "Error al iniciar sesión.";
      return res.redirect("/auth/login");
    }
    finishLogin(req, res, next, user, returnTo);
  })(req, res, next);
}

function makeOAuthCallback(strategyName: string, fieldName: string) {
  return (req: Request, res: Response, next: NextFunction) => {
    const returnTo = safeReturnTo((req.session as any).returnTo);
    passport.authenticate(strategyName, {
      failureRedirect: "/auth/login",
      failureMessage: true,
    }, async (err: any, oauthUser: any, info: any) => {
      if (err || !oauthUser) {
        console.error(`[Auth] Falló el login con ${strategyName}:`, err?.message || err || info);
        req.session.error = `Error al autenticar con ${strategyName}. Intenta de nuevo.`;
        return res.redirect("/auth/login");
      }

      if (req.isAuthenticated()) {
        const userId = (req.user as any).id;
        await updateUser(userId, { [fieldName]: oauthUser[fieldName] || oauthUser.id });
        req.session.success = `✅ Cuenta de ${strategyName} vinculada exitosamente.`;
        return res.redirect("/profile");
      }

      finishLogin(req, res, next, oauthUser, returnTo);
    })(req, res, next);
  };
}

router.get("/google", (req: Request, res: Response, next: NextFunction) => {
  if (!GOOGLE_CLIENT_ID) {
    req.session.error = "Autenticación con Google no configurada.";
    return res.redirect("/auth/login");
  }
  passport.authenticate("google", { scope: ["profile", "email"] })(req, res, next);
});

router.get("/google/callback", makeOAuthCallback("google", "google_id"));

router.get("/github", (req: Request, res: Response, next: NextFunction) => {
  if (!GITHUB_CLIENT_ID) {
    req.session.error = "Autenticación con GitHub no configurada.";
    return res.redirect("/auth/login");
  }
  passport.authenticate("github", { scope: ["user:email"] })(req, res, next);
});

router.get("/github/callback", makeOAuthCallback("github", "github_id"));

router.get("/forgot", (req: Request, res: Response) => {
  res.render("auth/forgot", {
    title: "Recuperar Contraseña",
    user: null,
    error: req.session.error || null,
    success: req.session.success || null,
  });
  delete req.session.error;
  delete req.session.success;
});

router.post("/forgot", async (req: Request, res: Response) => {
  try {
    const { email } = req.body;
    if (!email) {
      req.session.error = "Ingresa tu email.";
      return res.redirect("/auth/forgot");
    }

    const user = await getUserByEmail(email);
    if (!user) {
      req.session.success = "Si el email existe, recibirás un enlace para restablecer tu contraseña.";
      return res.redirect("/auth/forgot");
    }

    const token = crypto.randomBytes(32).toString("hex");
    await createPasswordResetToken(user.id, token);

    const resetLink = `${process.env.BASE_URL || "http://localhost:3000"}/auth/reset/${token}`;
    console.log(`[Auth] Password reset link for ${email}: ${resetLink}`);

    if (process.env.SMTP_HOST && process.env.SMTP_USER) {
      try {
        const nodemailerMod: any = await import("nodemailer").catch(() => null);
        const nodemailer = nodemailerMod?.default || nodemailerMod;
        if (nodemailer) {
          const transporter = nodemailer.createTransport({
            host: process.env.SMTP_HOST,
            port: parseInt(process.env.SMTP_PORT || "587"),
            secure: process.env.SMTP_SECURE === "true",
            auth: {
              user: process.env.SMTP_USER,
              pass: process.env.SMTP_PASS,
            },
          });
          await transporter.sendMail({
            from: process.env.EMAIL_FROM || `"Asta Bot" <${process.env.SMTP_USER}>`,
            to: email,
            subject: "🔑 Restablece tu contraseña — Asta Bot",
            html: `
<div style="background:#0a0a0f;padding:40px 16px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;">
  <div style="max-width:480px;margin:0 auto;background:linear-gradient(180deg,#1a1a24 0%,#15151d 100%);border-radius:20px;padding:0;border:1px solid #2a2a3a;overflow:hidden;">

    <!-- Header banda -->
    <div style="background:linear-gradient(135deg,#3b82f6 0%,#6366f1 100%);padding:28px 32px;text-align:center;">
      <div style="width:52px;height:52px;background:rgba(255,255,255,0.15);border-radius:14px;display:inline-flex;align-items:center;justify-content:center;font-size:26px;margin-bottom:10px;">🔑</div>
      <h1 style="margin:0;color:#fff;font-size:1.15rem;font-weight:700;letter-spacing:-0.02em;">Asta Bot</h1>
    </div>

    <!-- Contenido -->
    <div style="padding:36px 32px;">
      <h2 style="margin:0 0 8px;color:#fff;font-size:1.3rem;font-weight:700;text-align:center;">Restablece tu contraseña</h2>
      <p style="margin:0 0 28px;color:#9898a8;font-size:0.9rem;text-align:center;line-height:1.5;">
        Recibimos una solicitud para restablecer la contraseña de tu cuenta. Haz clic en el botón para continuar.
      </p>

      <!-- Botón -->
      <div style="text-align:center;margin-bottom:24px;">
        <a href="${resetLink}" style="display:inline-block;background:linear-gradient(135deg,#3b82f6 0%,#6366f1 100%);color:#fff;text-decoration:none;font-weight:700;font-size:0.95rem;padding:14px 32px;border-radius:12px;">Restablecer contraseña</a>
      </div>

      <p style="margin:0 0 4px;color:#68687a;font-size:0.78rem;text-align:center;word-break:break-all;">
        O copia este enlace: <span style="color:#60a5fa;">${resetLink}</span>
      </p>

      <p style="margin:20px 0 0;color:#68687a;font-size:0.8rem;text-align:center;">
        ⏱️ Este enlace expira pronto por seguridad.
      </p>
      <p style="margin:8px 0 0;color:#54546a;font-size:0.78rem;text-align:center;">
        Si tú no solicitaste esto, puedes ignorar este mensaje con confianza.
      </p>
    </div>

    <!-- Footer -->
    <div style="background:#0f0f14;padding:16px 32px;text-align:center;border-top:1px solid #2a2a3a;">
      <p style="margin:0;color:#48485a;font-size:0.72rem;">
        Este es un correo automático, por favor no respondas a este mensaje.
      </p>
    </div>

  </div>
</div>`,
          });
        }
      } catch (e) {
        console.log("[Auth] Password reset email send error:", e);
      }
    }

    req.session.success = "Si el email existe, recibirás un enlace para restablecer tu contraseña.";
    res.redirect("/auth/forgot");
  } catch (err) {
    console.error("[Auth] Forgot password error:", err);
    req.session.error = "Error al procesar la solicitud.";
    res.redirect("/auth/forgot");
  }
});

router.get("/reset/:token", (req: any, res: any) => {
  res.render("auth/reset", {
    title: "Restablecer Contraseña",
    token: req.params.token,
    user: null,
    error: req.session.error || null,
    success: req.session.success || null,
  });
  delete req.session.error;
  delete req.session.success;
});

router.post("/reset/:token", async (req: any, res: any) => {
  try {
    const { token } = req.params;
    const { password, confirmPassword } = req.body;

    if (!password || password.length < 6) {
      req.session.error = "La contraseña debe tener al menos 6 caracteres.";
      return res.redirect(`/auth/reset/${token}`);
    }

    if (password !== confirmPassword) {
      req.session.error = "Las contraseñas no coinciden.";
      return res.redirect(`/auth/reset/${token}`);
    }

    const resetToken = await getPasswordResetToken(token);
    if (!resetToken) {
      req.session.error = "Token inválido o expirado.";
      return res.redirect("/auth/forgot");
    }

    const hashedPassword = await bcrypt.hash(password, 12);
    await updateUser(resetToken.user_id, { password: hashedPassword });
    await markResetTokenUsed(token);

    req.session.success = "Contraseña restablecida exitosamente. Ahora inicia sesión.";
    res.redirect("/auth/login");
  } catch (err) {
    console.error("[Auth] Reset password error:", err);
    req.session.error = "Error al restablecer la contraseña.";
    res.redirect("/auth/forgot");
  }
});

router.get("/logout", (req: Request, res: Response) => {
  req.logout((err) => {
    if (err) console.error("[Auth] Logout error:", err);
    req.session.destroy(() => {
      res.redirect("/auth/login");
    });
  });
});

export default router;
