import { Router } from "express";
import multer from "multer";
import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import {
  addPostComment, createSocialPost, createStory, deletePostComment, deleteSocialPost,
  deleteStory, getActiveStories, getDb, getPostComments, getSocialFeed, getStoryById,
  getSocialPost, saveNow, toggleLikePost,
} from "../db/database.js";
import { UPLOADS_DIR } from "../db/uploadsStore.js";
import { isAdmin, isAuthenticated } from "../middleware/auth.js";

const router: any = Router();
const uploadDir = path.join(UPLOADS_DIR, "social");
fs.mkdirSync(uploadDir, { recursive: true });
const upload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, uploadDir),
    filename: (_req, file, cb) => cb(null, Date.now() + "-" + randomUUID().slice(0, 8) + path.extname(file.originalname).toLowerCase()),
  }),
  limits: { fileSize: 40 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, cb) => {
    if (/^image\/(jpeg|png|gif|webp|avif)$/.test(file.mimetype) || /^video\/(mp4|webm|quicktime)$/.test(file.mimetype)) return cb(null, true);
    cb(new Error("Formato no permitido. Usa JPG, PNG, GIF, WEBP, AVIF, MP4, WEBM o MOV."));
  },
});
const uid = (req: any) => String(req.user?.id || "");
const ownerOrAdmin = (req: any, id: string) => uid(req) === String(id) || Number(req.user?.is_admin) === 1;
const mediaUrl = (file?: Express.Multer.File) => file ? "/uploads/social/" + file.filename : undefined;
const rows = (r: any): any[] => !r?.length ? [] : r[0].values.map((row: any[]) => r[0].columns.reduce((o: any, c: string, i: number) => (o[c] = row[i], o), {}));
function fail(req: any, res: any, message: string, status = 400) {
  if (req.accepts("html")) { req.session.error = message; return res.redirect("/social"); }
  return res.status(status).json({ ok: false, error: message });
}

router.get("/", isAuthenticated, async (req: any, res: any) => {
  try {
    const [posts, stories] = await Promise.all([getSocialFeed(uid(req), 60), getActiveStories(uid(req))]);
    const commentsByPost: Record<string, any[]> = {};
    for (const post of posts) commentsByPost[post.id] = await getPostComments(post.id);
    let moderationPosts: any[] = [], moderationComments: any[] = [];
    if (Number(req.user?.is_admin) === 1) {
      const db = await getDb();
      moderationPosts = rows(db.exec("SELECT p.*, u.username AS author_name FROM social_posts p LEFT JOIN users u ON u.id=p.author_id ORDER BY p.created_at DESC LIMIT 100"));
      moderationComments = rows(db.exec("SELECT c.*, u.username, p.content AS post_content FROM post_comments c LEFT JOIN users u ON u.id=c.user_id LEFT JOIN social_posts p ON p.id=c.post_id ORDER BY c.created_at DESC LIMIT 150"));
    }
    res.render("social/index", { title: "Comunidad · Historias y publicaciones", user: req.user, posts, stories, commentsByPost, moderationPosts, moderationComments });
  } catch (e) {
    console.error("[Social] load:", e);
    res.status(500).render("error", { title: "Error", error: "No se pudo cargar la comunidad.", user: req.user || null });
  }
});

router.post("/posts", isAuthenticated, upload.single("media"), async (req: any, res: any) => {
  try {
    const content = String(req.body.content || "").trim().slice(0, 3000);
    if (!content && !req.file) return fail(req, res, "Escribe algo o adjunta una foto/video.");
    const id = "post-" + randomUUID(), url = mediaUrl(req.file);
    const ok = await createSocialPost({ id, author_id: uid(req), content: content || (req.file?.mimetype.startsWith("video/") ? "Video" : "Foto"), image_url: url });
    if (!ok) return fail(req, res, "No se pudo guardar la publicación.", 500);
    if (req.file) { const db = await getDb(); db.run("UPDATE social_posts SET media_type = ? WHERE id = ?", [req.file.mimetype.startsWith("video/") ? "video" : "image", id]); await saveNow(); }
    req.session.success = "Publicación compartida."; res.redirect("/social");
  } catch (e) { console.error("[Social] post:", e); fail(req, res, "No se pudo publicar. El archivo debe pesar menos de 40 MB.", 500); }
});

router.post("/stories", isAuthenticated, upload.single("media"), async (req: any, res: any) => {
  try {
    const content = String(req.body.content || "").trim().slice(0, 500);
    if (!req.file && !content) return fail(req, res, "Añade una foto, video o texto para tu historia.");
    const id = "story-" + randomUUID(), url = mediaUrl(req.file);
    const ok = await createStory({ id, user_id: uid(req), image_url: url, content });
    if (!ok) return fail(req, res, "No se pudo guardar la historia.", 500);
    if (req.file) { const db = await getDb(); db.run("UPDATE user_stories SET media_type = ? WHERE id = ?", [req.file.mimetype.startsWith("video/") ? "video" : "image", id]); await saveNow(); }
    req.session.success = "Historia publicada; estará disponible durante 24 horas."; res.redirect("/social");
  } catch (e) { console.error("[Social] story:", e); fail(req, res, "No se pudo crear la historia. Archivo máximo: 40 MB.", 500); }
});

router.post("/posts/:id/like", isAuthenticated, async (req: any, res: any) => {
  const post = await getSocialPost(String(req.params.id));
  if (!post || Number(post.is_hidden) === 1) return res.status(404).json({ ok: false, error: "Publicación no disponible." });
  res.json({ ok: true, ...(await toggleLikePost(String(req.params.id), uid(req))) });
});
router.post("/posts/:id/comments", isAuthenticated, async (req: any, res: any) => {
  const content = String(req.body.content || "").trim().slice(0, 1000);
  if (!content) return fail(req, res, "El comentario no puede estar vacío.");
  const post = await getSocialPost(String(req.params.id));
  if (!post || Number(post.is_hidden) === 1) return fail(req, res, "Publicación no disponible.", 404);
  if (!await addPostComment(String(req.params.id), uid(req), content)) return fail(req, res, "No se pudo guardar el comentario.", 500);
  req.session.success = "Comentario publicado."; res.redirect("/social#post-" + encodeURIComponent(String(req.params.id)));
});
router.post("/posts/:id/delete", isAuthenticated, async (req: any, res: any) => {
  const post = await getSocialPost(String(req.params.id));
  if (!post || !ownerOrAdmin(req, post.author_id)) return fail(req, res, "No tienes permiso para eliminar esta publicación.", 403);
  if (!await deleteSocialPost(String(req.params.id), uid(req), Number(req.user?.is_admin) === 1)) return fail(req, res, "No se pudo eliminar la publicación.", 500);
  req.session.success = "Publicación eliminada."; res.redirect("/social");
});
router.post("/stories/:id/delete", isAuthenticated, async (req: any, res: any) => {
  const story = await getStoryById(String(req.params.id));
  if (!story || !ownerOrAdmin(req, story.user_id)) return fail(req, res, "No tienes permiso para eliminar esta historia.", 403);
  const ok = await deleteStory(String(req.params.id), uid(req), Number(req.user?.is_admin) === 1);
  req.session.success = ok ? "Historia eliminada." : "No se pudo eliminar la historia."; res.redirect("/social");
});
router.post("/comments/:id/delete", isAuthenticated, async (req: any, res: any) => {
  const db = await getDb(), r = db.exec("SELECT user_id FROM post_comments WHERE id = ?", [String(req.params.id)]);
  if (!r.length || !r[0].values.length) return fail(req, res, "Comentario no encontrado.", 404);
  if (!ownerOrAdmin(req, String(r[0].values[0][0]))) return fail(req, res, "No tienes permiso para eliminar este comentario.", 403);
  const ok = await deletePostComment(String(req.params.id), uid(req), Number(req.user?.is_admin) === 1);
  req.session.success = ok ? "Comentario eliminado." : "No se pudo eliminar el comentario."; res.redirect("/social");
});
router.post("/admin/posts/:id/censor", isAuthenticated, isAdmin, async (req: any, res: any) => {
  const db = await getDb(), r = db.exec("SELECT is_hidden FROM social_posts WHERE id = ?", [String(req.params.id)]);
  if (!r.length || !r[0].values.length) return fail(req, res, "Publicación no encontrada.", 404);
  const hidden = Number(r[0].values[0][0] || 0) ? 0 : 1;
  db.run("UPDATE social_posts SET is_hidden = ?, hidden_reason = ? WHERE id = ?", [hidden, hidden ? String(req.body.reason || "Ocultada por moderación").slice(0, 240) : null, String(req.params.id)]);
  await saveNow(); req.session.success = hidden ? "Publicación censurada." : "Publicación restaurada."; res.redirect("/social#moderacion");
});
router.post("/admin/comments/:id/censor", isAuthenticated, isAdmin, async (req: any, res: any) => {
  const db = await getDb(), r = db.exec("SELECT is_hidden FROM post_comments WHERE id = ?", [String(req.params.id)]);
  if (!r.length || !r[0].values.length) return fail(req, res, "Comentario no encontrado.", 404);
  const hidden = Number(r[0].values[0][0] || 0) ? 0 : 1;
  db.run("UPDATE post_comments SET is_hidden = ?, hidden_reason = ? WHERE id = ?", [hidden, hidden ? String(req.body.reason || "Ocultado por moderación").slice(0, 240) : null, String(req.params.id)]);
  await saveNow(); req.session.success = hidden ? "Comentario censurado." : "Comentario restaurado."; res.redirect("/social#moderacion");
});
router.post("/admin/stories/:id/delete", isAuthenticated, isAdmin, async (req: any, res: any) => {
  const ok = await deleteStory(String(req.params.id), uid(req), true);
  req.session.success = ok ? "Historia retirada por moderación." : "No se pudo retirar la historia."; res.redirect("/social#moderacion");
});
router.post("/admin/bulk-delete", isAuthenticated, isAdmin, async (req: any, res: any) => {
  try {
    const target = req.body?.target === "comments" ? "comments" : "posts";
    const ids = [...new Set((Array.isArray(req.body?.ids) ? req.body.ids : []).map((v: any) => String(v)).filter((v: string) => v.length > 0 && v.length < 180))].slice(0, 100);
    if (!ids.length) return res.status(400).json({ ok: false, error: "Selecciona al menos un elemento." });
    const db = await getDb(); let deleted = 0; db.run("BEGIN");
    try { for (const id of ids) {
      if (target === "comments") {
        const found = db.exec("SELECT post_id FROM post_comments WHERE id = ?", [id]);
        if (!found.length || !found[0].values.length) continue;
        const postId = String(found[0].values[0][0]); db.run("DELETE FROM post_comments WHERE id = ?", [id]);
        db.run("UPDATE social_posts SET comments_count = MAX(0, comments_count - 1) WHERE id = ?", [postId]);
      } else {
        const found = db.exec("SELECT id FROM social_posts WHERE id = ?", [id]);
        if (!found.length || !found[0].values.length) continue;
        db.run("DELETE FROM post_likes WHERE post_id = ?", [id]); db.run("DELETE FROM post_comments WHERE post_id = ?", [id]);
        db.run("DELETE FROM post_views WHERE post_id = ?", [id]); db.run("DELETE FROM social_posts WHERE id = ?", [id]);
      } deleted++;
    } db.run("COMMIT"); } catch (e) { try { db.run("ROLLBACK"); } catch {} throw e; }
    await saveNow(); return res.json({ ok: true, deleted, target });
  } catch (e) { console.error("[Social] bulk delete:", e); return res.status(500).json({ ok: false, error: "No se pudo completar la eliminación por lote." }); }
});
router.post("/admin/bulk-censor", isAuthenticated, isAdmin, async (req: any, res: any) => {
  try {
    const target = req.body?.target === "comments" ? "comments" : "posts";
    const ids = [...new Set((Array.isArray(req.body?.ids) ? req.body.ids : []).map((v: any) => String(v)).filter((v: string) => v.length > 0 && v.length < 180))].slice(0, 100);
    const hidden = req.body?.hidden === false || req.body?.hidden === "false" ? 0 : 1;
    if (!ids.length) return res.status(400).json({ ok: false, error: "Selecciona al menos un elemento." });
    const db = await getDb();
    const table = target === "comments" ? "post_comments" : "social_posts";
    for (const id of ids) db.run("UPDATE " + table + " SET is_hidden = ?, hidden_reason = ? WHERE id = ?", [hidden, hidden ? "Ocultado por moderación en lote" : null, id]);
    await saveNow();
    return res.json({ ok: true, changed: ids.length, hidden });
  } catch (e) { console.error("[Social] bulk moderation:", e); return res.status(500).json({ ok: false, error: "No se pudo completar la moderación por lote." }); }
});

export default router;
