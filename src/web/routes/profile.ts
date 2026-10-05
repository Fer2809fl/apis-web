import bcrypt from "bcryptjs";
import { Router } from "express";
import multer from "multer";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { deleteVerificationCode,getSubBotsByUser,getUserById,getUserByUsername,getUserStats,getVerificationCode,setVerificationCode,updateUser } from "../db/database.js";
import { isAuthenticated } from "../middleware/auth.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, "..", "public");
const AVATAR_DIR = path.join(PUBLIC_DIR, "uploads", "avatars");
if (!fs.existsSync(AVATAR_DIR)) {
  fs.mkdirSync(AVATAR_DIR, { recursive: true });
}

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    cb(null, AVATAR_DIR);
  },
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname) || ".jpg";
    cb(null, `avatar-${Date.now()}-${Math.random().toString(36).slice(2, 8)}${ext}`);
  },
});

const upload = multer({
  storage,
  limits: { fileSize: 2 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const allowed = [".jpg", ".jpeg", ".png", ".gif", ".webp"];
    const ext = path.extname(file.originalname).toLowerCase();
    if (allowed.includes(ext)) {
      cb(null, true);
    } else {
      cb(new Error("Formato no permitido. Usa: jpg, png, gif, webp"));
    }
  },
});

const router: any = Router();

router.get("/", isAuthenticated, async (req: any, res: any) => {
  const queryUser = req.query?.user as string | undefined;
  let userId = (req.user as any).id;
  let profileUser = null;
  
  if (queryUser) {
    profileUser = await getUserByUsername(queryUser);
    if (profileUser) {
      userId = profileUser.id;
    }
  }
  
  const user = await getUserById(userId);
  if (!user) {
    return res.status(404).render("error", { title: "No Encontrado", error: "Usuario no encontrado.", user: req.user });
  }
  let stats = null;
  let subbots: any[] = [];
  try { stats = await getUserStats(userId); } catch {}
  try { subbots = await getSubBotsByUser(userId); } catch {}
  res.render("profile/index", {
    title: queryUser ? `Perfil: ${user.username}` : "Mi Perfil",
    user,
    stats,
    subbots,
    viewingOwn: !queryUser || queryUser === (req.user as any).username,
    error: req.session.error || null,
    success: req.session.success || null,
  });
  delete req.session.error;
  delete req.session.success;
});

const verificationCodes = {
  set: (k: string, v: { code: string; expires: number; type: "phone" | "email" }) => setVerificationCode(k, v.code, v.expires, v.type),
  get: (k: string) => getVerificationCode(k),
  delete: (k: string) => deleteVerificationCode(k),
};

router.post("/phone/send-code", isAuthenticated, async (req: any, res: any) => {
  try {
    const { phone } = req.body;
    const cleanedPhone = phone ? phone.replace(/\D/g, "") : "";
    
    if (!cleanedPhone || cleanedPhone.length < 8) {
      return res.json({ success: false, error: "Número inválido. Debe tener al menos 8 dígitos." });
    }

    const code = Math.floor(100000 + Math.random() * 900000).toString();
    await verificationCodes.set(`phone:${cleanedPhone}`, { code, expires: Date.now() + 5 * 60 * 1000, type: 'phone' });

    let sent = false;
    try {
      const { tryCallBot } = await import("../../bridge/botBridge.js");
      const r: any = await tryCallBot("wa:send", [`${cleanedPhone}@s.whatsapp.net`, {
        text: `🔐 *Código de verificación Asta Bot*\n\nTu código es: *${code}*\n\nEste código expira en 5 minutos.\n\nSi no solicitaste este código, ignora este mensaje.`
      }], null);
      if (r?.ok) sent = true;
    } catch (e) {
      console.log("[Profile] WhatsApp send error:", e);
    }

    if (!sent) {
      console.log(`[Profile] Verification code for ${cleanedPhone}: ${code} (no bot connected, showing in console)`);
    }

    res.json({ 
      success: true, 
      sent, 
      message: sent 
        ? `✅ Código enviado a +${cleanedPhone} por WhatsApp` 
        : `⚠️ Bot no conectado. Código: ${code} (solo visible para debug)`
    });
  } catch (err) {
    console.error("[Profile] Send code error:", err);
    res.json({ success: false, error: "Error al enviar código." });
  }
});

router.post("/phone/verify", isAuthenticated, async (req: any, res: any) => {
  try {
    const { phone, code } = req.body;
    const cleanedPhone = phone ? phone.replace(/\D/g, "") : "";
    
    if (!cleanedPhone || !code) {
      return res.json({ success: false, error: "Datos incompletos." });
    }

    const stored = await verificationCodes.get(`phone:${cleanedPhone}`);
    if (!stored) {
      return res.json({ success: false, error: "No hay código pendiente. Solicita uno nuevo." });
    }

    if (Date.now() > stored.expires) {
      await verificationCodes.delete(`phone:${cleanedPhone}`);
      return res.json({ success: false, error: "Código expirado. Solicita uno nuevo." });
    }

    if (stored.code !== code) {
      return res.json({ success: false, error: "Código incorrecto." });
    }

    await verificationCodes.delete(`phone:${cleanedPhone}`);
    await updateUser((req.user as any).id, { phone: cleanedPhone, is_verified: 1 });
    
    res.json({ success: true, message: "✅ Número verificado exitosamente." });
  } catch (err) {
    console.error("[Profile] Verify code error:", err);
    res.json({ success: false, error: "Error al verificar." });
  }
});

router.post("/phone", isAuthenticated, async (req: any, res: any) => {
  try {
    const { phone } = req.body;
    const cleanedPhone = phone ? phone.replace(/\D/g, "") : "";
    
    if (cleanedPhone && cleanedPhone.length < 8) {
      req.session.error = "Número inválido. Debe tener al menos 8 dígitos.";
      return res.redirect("/profile");
    }

    await updateUser((req.user as any).id, { phone: cleanedPhone || null });
    req.session.success = cleanedPhone ? `Número vinculado exitosamente.` : "Número eliminado.";
    res.redirect("/profile");
  } catch (err) {
    console.error("[Profile] Phone update error:", err);
    req.session.error = "Error al actualizar el número.";
    res.redirect("/profile");
  }
});

router.post("/username", isAuthenticated, async (req: any, res: any) => {
  try {
    const { username } = req.body;
    if (!username || username.trim().length < 3) {
      req.session.error = "El nombre de usuario debe tener al menos 3 caracteres.";
      return res.redirect("/profile");
    }

    const cleaned = username.trim().replace(/[^a-zA-Z0-9_-]/g, "_");
    
    const existing = await getUserByUsername(cleaned);
    if (existing && existing.id !== (req.user as any).id) {
      req.session.error = "Este nombre de usuario ya está en uso.";
      return res.redirect("/profile");
    }

    await updateUser((req.user as any).id, { username: cleaned });
    req.session.success = `Nombre de usuario actualizado a "${cleaned}".`;
    res.redirect("/profile");
  } catch (err) {
    console.error("[Profile] Username update error:", err);
    req.session.error = "Error al actualizar el nombre.";
    res.redirect("/profile");
  }
});

router.post("/avatar", isAuthenticated, upload.single("avatar"), async (req: any, res: any) => {
  try {
    if (!req.file) {
      req.session.error = "Selecciona una imagen.";
      return res.redirect("/profile");
    }

    const avatarUrl = `/uploads/avatars/${req.file.filename}`;
    const user = await getUserById((req.user as any).id);

    if (user.avatar_url && user.avatar_url.startsWith("/uploads/")) {
      const oldPath = path.join(PUBLIC_DIR, user.avatar_url);
      if (fs.existsSync(oldPath)) {
        fs.unlinkSync(oldPath);
      }
    }

    await updateUser((req.user as any).id, { avatar_url: avatarUrl });
    req.session.success = "Foto de perfil actualizada.";
    res.redirect("/profile");
  } catch (err) {
    console.error("[Profile] Avatar update error:", err);
    req.session.error = "Error al subir la foto.";
    res.redirect("/profile");
  }
});

router.post("/avatar/delete", isAuthenticated, async (req: any, res: any) => {
  try {
    const user = await getUserById((req.user as any).id);
    if (user.avatar_url && user.avatar_url.startsWith("/uploads/")) {
      const oldPath = path.join(PUBLIC_DIR, user.avatar_url);
      if (fs.existsSync(oldPath)) {
        fs.unlinkSync(oldPath);
      }
    }
    await updateUser((req.user as any).id, { avatar_url: null });
    req.session.success = "Foto de perfil eliminada.";
    res.redirect("/profile");
  } catch (err) {
    console.error("[Profile] Avatar delete error:", err);
    req.session.error = "Error al eliminar la foto.";
    res.redirect("/profile");
  }
});

router.post("/email/send-code", isAuthenticated, async (req: any, res: any) => {
  try {
    const { email } = req.body;
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return res.json({ success: false, error: "Email inválido. Ingresa un correo válido." });
    }

    const code = Math.floor(100000 + Math.random() * 900000).toString();
    await verificationCodes.set(`email:${email}`, { code, expires: Date.now() + 5 * 60 * 1000, type: 'email' });
    console.log(`[Profile] Email verification code generated for ${email}: ${code}`);

    let sent = false;
    let smtpConfigured = false;
    
    if (process.env.SMTP_HOST && process.env.SMTP_USER) {
      smtpConfigured = true;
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
            subject: "🔐 Tu código de verificación — Asta Bot",
            html: `
<div style="background:#0a0a0f;padding:40px 16px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;">
  <div style="max-width:480px;margin:0 auto;background:linear-gradient(180deg,#1a1a24 0%,#15151d 100%);border-radius:20px;padding:0;border:1px solid #2a2a3a;overflow:hidden;">

    <!-- Header banda -->
    <div style="background:linear-gradient(135deg,#3b82f6 0%,#6366f1 100%);padding:28px 32px;text-align:center;">
      <div style="width:52px;height:52px;background:rgba(255,255,255,0.15);border-radius:14px;display:inline-flex;align-items:center;justify-content:center;font-size:26px;margin-bottom:10px;">⚡</div>
      <h1 style="margin:0;color:#fff;font-size:1.15rem;font-weight:700;letter-spacing:-0.02em;">Asta Bot</h1>
    </div>

    <!-- Contenido -->
    <div style="padding:36px 32px;">
      <h2 style="margin:0 0 8px;color:#fff;font-size:1.3rem;font-weight:700;text-align:center;">Verifica tu correo</h2>
      <p style="margin:0 0 28px;color:#9898a8;font-size:0.9rem;text-align:center;line-height:1.5;">
        Usa el siguiente código para confirmar que este correo te pertenece.
      </p>

      <!-- Código -->
      <div style="background:#0f0f14;border:1px solid #2a2a3a;border-radius:14px;padding:26px;text-align:center;margin-bottom:24px;">
        <div style="font-size:2.4rem;font-weight:800;letter-spacing:10px;color:#60a5fa;font-family:'Courier New',monospace;">${code}</div>
      </div>

      <p style="margin:0 0 4px;color:#68687a;font-size:0.8rem;text-align:center;">
        ⏱️ Este código expira en <strong style="color:#9898a8;">5 minutos</strong>.
      </p>
      <p style="margin:0;color:#54546a;font-size:0.78rem;text-align:center;">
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
          sent = true;
        }
      } catch (e) {
        console.log("[Profile] Email send error:", e);
      }
    }

    console.log(`[Profile] Email code ${code} for ${email} (sent: ${sent}, smtp: ${smtpConfigured})`);

    res.json({
      success: true,
      sent,
      code: !sent ? code : undefined,
      message: sent
        ? `✅ Código enviado a ${email}`
        : smtpConfigured
          ? `⚠️ Error al enviar email. Código: ${code} (debug)`
          : `⚠️ SMTP no configurado. Código: ${code} (debug)`
    });
  } catch (err) {
    console.error("[Profile] Send email code error:", err);
    res.status(200).json({ success: false, error: "Error al enviar código. Revisa la consola del servidor." });
  }
});

router.post("/email/verify", isAuthenticated, async (req: any, res: any) => {
  try {
    const { email, code } = req.body;
    if (!email || !code) {
      return res.json({ success: false, error: "Datos incompletos." });
    }

    const stored = await verificationCodes.get(`email:${email}`);
    if (!stored) {
      return res.json({ success: false, error: "No hay código pendiente. Solicita uno nuevo." });
    }

    if (Date.now() > stored.expires) {
      await verificationCodes.delete(`email:${email}`);
      return res.json({ success: false, error: "Código expirado. Solicita uno nuevo." });
    }

    if (stored.code !== code) {
      return res.json({ success: false, error: "Código incorrecto." });
    }

    await verificationCodes.delete(`email:${email}`);
    await updateUser((req.user as any).id, { email, is_verified: 1 });

    res.json({ success: true, message: "✅ Email verificado exitosamente." });
  } catch (err) {
    console.error("[Profile] Verify email error:", err);
    res.json({ success: false, error: "Error al verificar." });
  }
});

router.post("/password", isAuthenticated, async (req: any, res: any) => {
  try {
    const { currentPassword, newPassword, confirmNewPassword } = req.body;
    const user = await getUserById((req.user as any).id);

    if (!user.password) {
      req.session.error = "Esta cuenta usa Google/GitHub. No puedes cambiar la contraseña aquí.";
      return res.redirect("/profile");
    }

    const isValid = await bcrypt.compare(currentPassword, user.password);
    if (!isValid) {
      req.session.error = "La contraseña actual es incorrecta.";
      return res.redirect("/profile");
    }

    if (!newPassword || newPassword.length < 6) {
      req.session.error = "La nueva contraseña debe tener al menos 6 caracteres.";
      return res.redirect("/profile");
    }

    if (newPassword !== confirmNewPassword) {
      req.session.error = "Las contraseñas no coinciden.";
      return res.redirect("/profile");
    }

    const hashedPassword = await bcrypt.hash(newPassword, 12);
    await updateUser((req.user as any).id, { password: hashedPassword });
    req.session.success = "Contraseña cambiada exitosamente.";
    res.redirect("/profile");
  } catch (err) {
    console.error("[Profile] Password change error:", err);
    req.session.error = "Error al cambiar la contraseña.";
    res.redirect("/profile");
  }
});

export default router;
