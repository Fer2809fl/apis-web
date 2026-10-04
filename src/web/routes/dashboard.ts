import type { Request,Response } from "express";
import { Router } from "express";
import { getActiveStories,getAllUsers,getConversations,getGlobalStats,getMarketplaceCommands,getSocialFeed,getSubBotsByUser,getTopUsers,getUserStats } from "../db/database.js";
import { isAuthenticated } from "../middleware/auth.js";

const router: any = Router();

router.get("/", async (req: Request, res: Response) => {
  if (req.isAuthenticated()) {
    return res.redirect("/dashboard");
  }
  const stats = await getGlobalStats();
  const topUsers = await getTopUsers(5);
  const featuredCommands = await getMarketplaceCommands("all", undefined);
  
  res.render("index", {
    title: "Asta Bot",
    metaDescription: "Asta Bot: bots de WhatsApp para administrar y crear Sub-Bots, comandos personalizados y automatizaciones. Panel web gratis, fácil de usar y sin depender de nadie más.",
    user: null,
    stats,
    topUsers,
    featuredCommands: featuredCommands.slice(0, 6),
  });
});

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

function renderMentions(text: string): string {
  if (!text) return '';
  const escaped = escapeHtml(text);
  return escaped.replace(/@(\w+)/g, '<a href="/profile?user=$1" class="mention-link">@$1</a>');
}

router.get("/dashboard", isAuthenticated, async (req: Request, res: Response) => {
  const userId = (req.user as any).id;
  const stats = await getUserStats(userId);
  const subbots = await getSubBotsByUser(userId);
  const feed = await getSocialFeed(userId, 30);
  const feedWithMentions = feed.map((post: any) => ({
    ...post,
    rendered_content: renderMentions(post.content),
  }));
  const stories = await getActiveStories(userId);
  const allUsers = await getAllUsers();
  const amigos = allUsers.filter((u: any) => u.id !== userId);
  
  res.render("dashboard", {
    title: "Dashboard",
    stats,
    subbots,
    feed: feedWithMentions,
    stories,
    amigos,
  });
});

router.get("/download", async (req: any, res: any) => {
  res.render("download", {
    title: "App Móvil - Asta Bot",
  });
});

router.get("/chats", isAuthenticated, async (req: any, res: any) => {
  try {
    const userId = (req.user as any).id;
    const allUsers = await getAllUsers();
    const conversations = await getConversations(userId);
    const amigos = allUsers.filter((u: any) => u.id !== userId);

    res.render("chats/index", {
      title: "Chats",
      user: req.user,
      amigos,
      conversations,
      error: req.session.error || null,
      success: req.session.success || null,
    });
    delete req.session.error;
    delete req.session.success;
  } catch (err) {
    console.error("[Chats] Page error:", err);
    res.status(500).render("error", {
      title: "Error",
      error: "Error al cargar la página de chats",
      user: req.user,
    });
  }
});

export default router;
