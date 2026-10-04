import { Router } from "express";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { v4 as uuidv4 } from "uuid";
import webPush from "web-push";
import { addPostComment,createSocialPost,createStory,deleteSocialPost,getAllSubBots,getAllUsers,getCommand,getCommandByName,getConversationMessages,getConversations,getDb,getGlobalStats,getOrCreateConversation,getPostComments,getSocialPost,getSubBot,logCommandAction,markConversationRead,save,sendDirectMessage,toggleLikePost,updateCommand,updateSubBot } from "../db/database.js";
import { installPlugin, generateAndInstall, tryCallBot } from "../../bridge/botBridge.js";
import { isAuthenticated } from "../middleware/auth.js";
import { emitToUser,getIO } from "../socket.js";

const router: any = Router();

let lastCpuSample = { user: 0, system: 0, wallMs: Date.now(), elapsedMicros: 0 };

router.get("/stats", async (_req: any, res: any) => {
  try {
    const stats = await getGlobalStats();
    res.json({ success: true, data: stats });
  } catch (err) {
    res.status(500).json({ success: false, error: "Error fetching stats" });
  }
});

router.get("/commands/:subbotId/:commandName", async (req: any, res: any) => {
  try {
    const { subbotId, commandName } = req.params;
    const command = await getCommandByName(subbotId, (commandName as string).toLowerCase());
    
    if (command) {
      await updateCommand(command.id, { uses_count: (command.uses_count || 0) + 1 });
      await logCommandAction({
        id: uuidv4(),
        command_id: command.id,
        subbot_id: subbotId,
        action: "executed",
        details: `Command "${commandName}" executed`,
      });
      return res.json({ success: true, data: command });
    }
    res.json({ success: false, error: "Command not found" });
  } catch (err) {
    res.status(500).json({ success: false, error: "Internal error" });
  }
});

router.get("/status", async (_req: any, res: any) => {
  const uptime = process.uptime();
  const memory = process.memoryUsage();
  res.json({
    success: true,
    data: {
      status: "online",
      uptime: Math.floor(uptime),
      memory: {
        heapUsed: Math.round(memory.heapUsed / 1024 / 1024) + "MB",
        heapTotal: Math.round(memory.heapTotal / 1024 / 1024) + "MB",
      },
      subbots: (await getAllSubBots()).filter(s => s.is_linked).length,
    },
  });
});

router.get("/botinfo", async (_req: any, res: any) => {
  // Las métricas (CPU, RAM, chats...) son del servidor DEL BOT: se las pedimos por el puente.
  const info: any = await tryCallBot("botinfo", [], null);
  const { config } = await import("../../config.js");
  if (!info) {
    return res.json({ success: true, data: { name: config.botName, mode: "Bot desconectado", online: false, cpuLoad: 0, ramBot: 0, ramBotPct: 0, ramSys: 0, ramSysPct: 0, ramTotal: 0, uptime: "-", users: 0, chats: 0, subbots: 0, now: new Date().toLocaleString("es-MX", { hour12: true }) } });
  }
  res.json({ success: true, data: { ...info, online: true } });
});

interface BotEvent {
  type: "subbot_linked" | "subbot_unlinked" | "command_used" | "error";
  data: Record<string, any>;
}

router.post("/events", async (req: any, res: any) => {
  try {
    const event = req.body as BotEvent;
    console.log(`[Web API] Event: ${event.type}`, event.data);
    
    switch (event.type) {
      case "subbot_linked":
        await updateSubBot(event.data.subbot_id, {
          is_linked: 1,
          phone_number: event.data.phone,
          session_id: event.data.session_id,
        });
        try {
          const subbot = await getSubBot(event.data.subbot_id);
          if (subbot) {
            emitToUser(subbot.user_id, "subbot-status", {
              subbotId: event.data.subbot_id,
              status: "linked",
            });
          }
        } catch (err) {
          console.error("[API] Socket emit error:", err);
        }
        break;
      case "subbot_unlinked":
        await updateSubBot(event.data.subbot_id, { is_linked: 0, phone_number: null });
        try {
          const subbot = await getSubBot(event.data.subbot_id);
          if (subbot) {
            emitToUser(subbot.user_id, "subbot-status", {
              subbotId: event.data.subbot_id,
              status: "unlinked",
            });
          }
        } catch (err) {
          console.error("[API] Socket emit error:", err);
        }
        break;
      case "command_used":
        await logCommandAction({
          id: uuidv4(),
          command_id: event.data.command_id,
          subbot_id: event.data.subbot_id,
          action: "used",
          details: JSON.stringify(event.data),
        });
        break;
    }
    
    res.json({ success: true });
  } catch (err) {
    console.error("[Web API] Event error:", err);
    res.status(500).json({ success: false });
  }
});

router.post("/commands/:id/style", async (req: any, res: any) => {
  try {
    await updateCommand(req.params.id, req.body);
    res.json({ success: true });
  } catch {
    res.json({ success: false });
  }
});

router.post("/flows/:id/plugin", isAuthenticated, async (req: any, res: any) => {
  try {
    const flow = await getCommand(req.params.id);
    if (!flow || flow.response_type !== "flow") {
      return res.status(404).json({ success: false, error: "Flujo no encontrado" });
    }

    const flowData = JSON.parse(flow.response_content);
    const subbot = await getSubBot(flow.subbot_id);

    const { generatePluginFromFlow } = await import("../../services/botServices.js");

    const plugin = generatePluginFromFlow(
      flowData,
      flow.name,
      subbot?.prefix || ".",
      subbot?.session_id || "",
      { level: flowData.permissions || "all", premium: false },
      flow.description || "",
      flowData.variables || {}
    );

    const inst = await installPlugin(plugin.fileName, plugin.code);
    const saved = inst.saved;
    const live = inst.live;

    res.json({
      success: saved,
      data: {
        fileName: plugin.fileName,
        code: plugin.code,
        message: saved
          ? (live
              ? `Comando "${flow.name}" generado y activado — ya puedes usarlo en WhatsApp.`
              : `Comando "${flow.name}" generado. Se activará cuando el bot inicie/reinicie.`)
          : "No se pudo enviar el plugin al bot (¿está conectado?)."
      }
    });
  } catch (err: any) {
    console.error("[API] Plugin generation error:", err);
    res.status(500).json({ success: false, error: err.message });
  }
});
router.get("/chat/conversations", isAuthenticated, async (req: any, res: any) => {
  try {
    const userId = (req.user as any).id;
    const conversations = await getConversations(userId);
    res.json({ success: true, conversations });
  } catch (err) {
    console.error("[Chat] Get conversations error:", err);
    res.json({ success: false, conversations: [] });
  }
});

router.get("/chat/messages/:conversationId", isAuthenticated, async (req: any, res: any) => {
  try {
    const messages = await getConversationMessages(req.params.conversationId);
    await markConversationRead(req.params.conversationId, (req.user as any).id);
    res.json({ success: true, messages });
  } catch (err) {
    console.error("[Chat] Get messages error:", err);
    res.json({ success: false, messages: [] });
  }
});

router.post("/chat/send", isAuthenticated, async (req: any, res: any) => {
  try {
    const { receiverId, content, messageType, attachmentUrl, attachmentName } = req.body;
    const senderId = (req.user as any).id;

    if (!receiverId || !content?.trim()) {
      return res.json({ success: false, error: "Destinatario y contenido requeridos" });
    }
    if (receiverId === senderId) {
      return res.json({ success: false, error: "No puedes enviarte mensajes a ti mismo" });
    }

    const conversationId = await getOrCreateConversation(senderId, receiverId);
    const msg = await sendDirectMessage({
      conversationId,
      senderId,
      content: content.trim(),
      messageType: messageType || "text",
      attachmentUrl,
      attachmentName,
    });

    if (msg) {
      res.json({ success: true, message: msg, conversationId });
    } else {
      res.json({ success: false, error: "Error al enviar mensaje" });
    }
  } catch (err) {
    console.error("[Chat] Send error:", err);
    res.json({ success: false, error: "Error al enviar mensaje" });
  }
});

router.get("/chat/conversation-with/:userId", isAuthenticated, async (req: any, res: any) => {
  try {
    const convId = await getOrCreateConversation((req.user as any).id, req.params.userId);
    res.json({ success: true, conversationId: convId });
  } catch (err) {
    console.error("[Chat] Get conversation error:", err);
    res.json({ success: false, error: "Error al obtener conversación" });
  }
});

router.get("/chat/users", isAuthenticated, async (req: any, res: any) => {
  try {
    const userId = (req.user as any).id;
    const allUsers = await getAllUsers();
    const otherUsers = allUsers.filter((u: any) => u.id !== userId);
    res.json({ success: true, users: otherUsers });
  } catch (err) {
    console.error("[Chat] Get users error:", err);
    res.json({ success: false, users: [] });
  }
});

router.get("/chat/my-flows", isAuthenticated, async (req: any, res: any) => {
  try {
    const userId = (req.user as any).id;
    const { getFlowsByUser } = await import("../db/database.js");
    const flows = await getFlowsByUser(userId);
    res.json({ success: true, flows: flows.slice(0, 10) });
  } catch (err) {
    console.error("[Chat] Get flows error:", err);
    res.json({ success: false, flows: [] });
  }
});

router.get("/chat/my-commands", isAuthenticated, async (req: any, res: any) => {
  try {
    const userId = (req.user as any).id;
    const { getCommandsByUserId } = await import("../db/database.js");
    const commands = await getCommandsByUserId(userId);
    res.json({ success: true, commands: commands.slice(0, 10) });
  } catch (err) {
    console.error("[Chat] Get commands error:", err);
    res.json({ success: false, commands: [] });
  }
});
const VAPID_PUBLIC_KEY = process.env.VAPID_PUBLIC_KEY || "";
const VAPID_PRIVATE_KEY = process.env.VAPID_PRIVATE_KEY || "";

if (VAPID_PUBLIC_KEY && VAPID_PRIVATE_KEY) {
  webPush.setVapidDetails(
    "mailto:asta-bot@localhost",
    VAPID_PUBLIC_KEY,
    VAPID_PRIVATE_KEY
  );
  console.log("[Push] VAPID configurado correctamente");
} else {
  console.warn("[Push] VAPID_PUBLIC_KEY o VAPID_PRIVATE_KEY no configurados — push notificaciones no disponibles");
}

async function ensurePushTable(): Promise<void> {
  const db = await getDb();
  db.run(`CREATE TABLE IF NOT EXISTS push_subscriptions (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    endpoint TEXT NOT NULL,
    auth_key TEXT,
    p256dh_key TEXT,
    created_at DATETIME DEFAULT (datetime('now')),
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  )`);
  save();
}

router.post("/push/subscribe", isAuthenticated, async (req: any, res: any) => {
  try {
    const subscription = req.body;
    const userId = (req.user as any).id;

    if (!subscription || !subscription.endpoint) {
      return res.json({ success: false, error: "Suscripción inválida" });
    }

    if (!VAPID_PUBLIC_KEY) {
      return res.json({ success: false, error: "Push notificaciones no configuradas en el servidor" });
    }

    await ensurePushTable();
    const db = await getDb();

    const existing = db.exec(
      "SELECT id FROM push_subscriptions WHERE user_id = ? AND endpoint = ?",
      [userId, subscription.endpoint]
    );

    const subId = `push-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    const auth = subscription.keys?.auth || "";
    const p256dh = subscription.keys?.p256dh || "";

    if (existing.length > 0 && existing[0].values.length > 0) {
      db.run(
        "UPDATE push_subscriptions SET auth_key = ?, p256dh_key = ? WHERE user_id = ? AND endpoint = ?",
        [auth, p256dh, userId, subscription.endpoint]
      );
    } else {
      db.run(
        "INSERT INTO push_subscriptions (id, user_id, endpoint, auth_key, p256dh_key) VALUES (?, ?, ?, ?, ?)",
        [subId, userId, subscription.endpoint, auth, p256dh]
      );
    }

    save();
    console.log(`[Push] Usuario ${userId} suscrito`);
    res.json({ success: true, message: "✅ Suscrito a notificaciones push" });
  } catch (err) {
    console.error("[Push] Subscribe error:", err);
    res.json({ success: false, error: "Error al suscribir" });
  }
});

router.post("/push/unsubscribe", isAuthenticated, async (req: any, res: any) => {
  try {
    const { endpoint } = req.body;
    const userId = (req.user as any).id;

    const db = await getDb();
    db.run("DELETE FROM push_subscriptions WHERE user_id = ? AND endpoint = ?", [userId, endpoint]);
    save();

    res.json({ success: true, message: "Suscripción eliminada" });
  } catch (err) {
    console.error("[Push] Unsubscribe error:", err);
    res.json({ success: false, error: "Error al eliminar suscripción" });
  }
});

router.get("/push/vapid-key", (_req: any, res: any) => {
  res.json({
    success: true,
    publicKey: VAPID_PUBLIC_KEY,
    available: !!VAPID_PUBLIC_KEY,
  });
});

export async function sendPushNotification(
  userId: string,
  title: string,
  body: string,
  link?: string,
  senderName?: string,
  senderAvatar?: string
): Promise<void> {
  if (!VAPID_PUBLIC_KEY || !VAPID_PRIVATE_KEY) return;

  try {
    const db = await getDb();
    const result = db.exec(
      "SELECT endpoint, auth_key, p256dh_key FROM push_subscriptions WHERE user_id = ?",
      [userId]
    );

    if (result.length === 0 || result[0].values.length === 0) return;

    const cols = result[0].columns;
    const subscriptions = result[0].values.map((row: any[]) => {
      const obj: any = {};
      cols.forEach((col, i) => { obj[col] = row[i]; });
      return obj;
    });

    const payload = JSON.stringify({
      title,
      body,
      link: link || "/dashboard",
      senderName: senderName || "",
      senderAvatar: senderAvatar || "",
    });

    for (const sub of subscriptions) {
      try {
        const pushSub = {
          endpoint: sub.endpoint,
          keys: {
            auth: sub.auth_key || "",
            p256dh: sub.p256dh_key || "",
          },
        };
        await webPush.sendNotification(pushSub, payload);
      } catch (err: any) {
        if (err.statusCode === 410 || err.statusCode === 404) {
          db.run("DELETE FROM push_subscriptions WHERE endpoint = ?", [sub.endpoint]);
          save();
        }
      }
    }
  } catch (err) {
    console.error("[Push] Error sending notification:", err);
  }
}
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const UPLOADS_DIR = path.join(__dirname, "..", "public", "uploads");
router.post("/social/post", isAuthenticated, async (req: any, res: any) => {
  try {
    const { content } = req.body;
    if (!content || !content.trim()) {
      return res.json({ success: false, error: "El contenido no puede estar vacío" });
    }
    const id = `post-${uuidv4().slice(0, 8)}`;
    const userId = (req.user as any).id;
    await createSocialPost({
      id,
      author_id: userId,
      content: content.trim(),
    });
    const { markPostViewed } = await import("../db/database.js");
    await markPostViewed(id, userId);
    res.json({ success: true, id });
  } catch (err) {
    console.error("[Social] Create post error:", err);
    res.json({ success: false, error: "Error al crear publicación" });
  }
});

router.post("/social/post-with-image", isAuthenticated, async (req: any, res: any) => {
  try {
    const { content } = req.body;
    const file = (req as any).files?.image;
    let imageUrl: string | undefined;
    
    if (file) {
      const ext = file.name.split('.').pop() || 'png';
      const filename = `post-${Date.now()}.${ext}`;
      const uploadPath = path.join(UPLOADS_DIR, filename);
      await file.mv(uploadPath);
      imageUrl = `/uploads/${filename}`;
    }
    
    const id = `post-${uuidv4().slice(0, 8)}`;
    const userId = (req.user as any).id;
    await createSocialPost({
      id,
      author_id: userId,
      content: content?.trim() || "📷 Foto",
      image_url: imageUrl,
    });
    const { markPostViewed } = await import("../db/database.js");
    await markPostViewed(id, userId);
    res.json({ success: true, id });
  } catch (err) {
    console.error("[Social] Post with image error:", err);
    res.json({ success: false, error: "Error al crear publicación" });
  }
});

router.post("/social/like", isAuthenticated, async (req: any, res: any) => {
  try {
    const { postId } = req.body;
    if (!postId) return res.json({ success: false, error: "ID requerido" });
    const result = await toggleLikePost(postId, (req.user as any).id);
      try {
        const post = await getSocialPost(postId);
        if (post && post.author_id !== (req.user as any).id && result.liked) {
          const io = getIO();
          if (io) {
            io.to(`user:${post.author_id}`).emit("notification", {
              type: "like",
              title: "💖 Nuevo like",
              body: `A ${(req.user as any).username} le gustó tu publicación`,
              link: "/dashboard",
              senderName: (req.user as any).username,
              senderAvatar: (req.user as any).avatar_url,
            });
          }
          await sendPushNotification(
            post.author_id,
            "💖 Nuevo like",
            `A ${(req.user as any).username} le gustó tu publicación`,
            "/dashboard",
            (req.user as any).username,
            (req.user as any).avatar_url
          );
        }
      } catch {}
      
      res.json({ success: true, liked: result.liked, count: result.count });
  } catch {
    res.json({ success: false });
  }
});

router.post("/social/comment", isAuthenticated, async (req: any, res: any) => {
  try {
    const { postId, content } = req.body;
    if (!postId || !content?.trim()) {
      return res.json({ success: false, error: "Datos requeridos" });
    }
    const comment = await addPostComment(postId, (req.user as any).id, content.trim());
    if (comment) {
      try {
        const post = await getSocialPost(postId);
        if (post && post.author_id !== (req.user as any).id) {
          const io = getIO();
          if (io) {
            io.to(`user:${post.author_id}`).emit("notification", {
              type: "comment",
              title: "💬 Nuevo comentario",
              body: `${(req.user as any).username} comentó: "${content.trim().slice(0, 80)}"`,
              link: "/dashboard",
              senderName: (req.user as any).username,
              senderAvatar: (req.user as any).avatar_url,
            });
          }
          await sendPushNotification(
            post.author_id,
            "💬 Nuevo comentario",
            `${(req.user as any).username} comentó: "${content.trim().slice(0, 80)}"`,
            "/dashboard",
            (req.user as any).username,
            (req.user as any).avatar_url
          );
        }
      } catch {}
      
      res.json({ success: true, comment });
    } else {
      res.json({ success: false, error: "Error al comentar" });
    }
  } catch {
    res.json({ success: false });
  }
});

router.get("/social/comments/:postId", isAuthenticated, async (req: any, res: any) => {
  try {
    const comments = await getPostComments(req.params.postId);
    res.json({ success: true, comments });
  } catch {
    res.json({ success: false, comments: [] });
  }
});

router.post("/social/comment/:id/delete", isAuthenticated, async (req: any, res: any) => {
  try {
    const { deletePostComment } = await import("../db/database.js");
    const ok = await deletePostComment(req.params.id, (req.user as any).id, !!(req.user as any).is_admin);
    res.json({ success: ok, error: ok ? undefined : "No autorizado o no encontrado" });
  } catch {
    res.json({ success: false, error: "Error al eliminar el comentario" });
  }
});

router.post("/social/post/:id/delete", isAuthenticated, async (req: any, res: any) => {
  try {
    const userId = (req.user as any).id;
    const isAdminUser = (req.user as any).is_admin || false;
    const success = await deleteSocialPost(req.params.id, userId, isAdminUser);
    res.json({ success, error: success ? undefined : "No autorizado o no encontrado" });
  } catch {
    res.json({ success: false, error: "Error al eliminar" });
  }
});

router.post("/social/story", isAuthenticated, async (req: any, res: any) => {
  try {
    const content = req.body?.content?.trim();
    const file = (req as any).files?.image;
    let imageUrl: string | undefined;
    
    if (file) {
      const ext = file.name.split('.').pop() || 'png';
      const filename = `story-${Date.now()}.${ext}`;
      const uploadPath = path.join(UPLOADS_DIR, filename);
      await file.mv(uploadPath);
      imageUrl = `/uploads/${filename}`;
    }
    
    const id = `story-${uuidv4().slice(0, 8)}`;
    await createStory({
      id,
      user_id: (req.user as any).id,
      image_url: imageUrl,
      content,
    });
    res.json({ success: true, id });
  } catch {
    res.json({ success: false, error: "Error al crear historia" });
  }
});

router.post("/social/story/like", isAuthenticated, async (req: any, res: any) => {
  try {
    const { storyId } = req.body;
    if (!storyId) return res.json({ success: false, error: "ID requerido" });
    const { toggleStoryLike } = await import("../db/database.js");
    const result = await toggleStoryLike(storyId, (req.user as any).id);
    res.json({ success: true, liked: result.liked, count: result.count });
  } catch {
    res.json({ success: false });
  }
});

router.post("/social/story/view", isAuthenticated, async (req: any, res: any) => {
  try {
    const { storyId } = req.body;
    if (!storyId) return res.json({ success: false, error: "ID requerido" });
    const { addStoryView } = await import("../db/database.js");
    await addStoryView(storyId, (req.user as any).id);
    res.json({ success: true });
  } catch {
    res.json({ success: false });
  }
});

router.get("/social/story/history", isAuthenticated, async (req: any, res: any) => {
  try {
    const { getStoryHistory, purgeOldStories } = await import("../db/database.js");
    await purgeOldStories();
    const stories = await getStoryHistory((req.user as any).id);
    res.json({ success: true, stories });
  } catch {
    res.json({ success: false, stories: [] });
  }
});

router.get("/social/story/:id/download", isAuthenticated, async (req: any, res: any) => {
  try {
    const { getStoryById } = await import("../db/database.js");
    const story = await getStoryById(req.params.id);
    if (!story || !story.image_url) {
      return res.status(404).json({ success: false, error: "Esta historia no tiene archivo para descargar" });
    }
    const filePath = path.join(UPLOADS_DIR, path.basename(story.image_url));
    res.download(filePath, `historia-${story.id}${path.extname(filePath)}`);
  } catch {
    res.status(500).json({ success: false, error: "Error al descargar" });
  }
});

export default router;
