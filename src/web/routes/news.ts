import { Router } from "express";
import { v4 as uuidv4 } from "uuid";
import { getDb } from "../db/database.js";
import { isAdmin,isAuthenticated } from "../middleware/auth.js";
import { emitToUser } from "../socket.js";

const router: any = Router();

function rowToObj(cols: string[], vals: any[]): any {
  return cols.reduce((obj: any, col: string, i: number) => { obj[col] = vals[i]; return obj; }, {});
}

router.get("/", async (req: any, res: any) => {
  const db = await getDb();
  const result = db.exec(
    `SELECT n.*, u.username as author_name, u.avatar_url as author_avatar,
     (SELECT COUNT(*) FROM news_comments WHERE news_id = n.id) as comment_count
     FROM news n LEFT JOIN users u ON n.author_id = u.id
     ORDER BY n.is_pinned DESC, n.created_at DESC`
  );
  const newsList = result.length > 0
    ? result[0].values.map((row: any[]) => rowToObj(result[0].columns, row))
    : [];

  res.render("news/list", {
    title: "Noticias y Anuncios",
    news: newsList,
    user: req.user || null,
    error: req.session.error || null,
    success: req.session.success || null,
  });
  delete req.session.error;
  delete req.session.success;
});

router.get("/:id", async (req: any, res: any) => {
  const db = await getDb();
  const newsResult = db.exec("SELECT * FROM news WHERE id = ?", [req.params.id]);
  if (!newsResult.length || !newsResult[0].values.length) {
    return res.status(404).render("error", { title: "No Encontrado", error: "Noticia no encontrada.", user: req.user || null });
  }
  const newsItem = rowToObj(newsResult[0].columns, newsResult[0].values[0]);

  const authorResult = db.exec("SELECT username, avatar_url FROM users WHERE id = ?", [newsItem.author_id]);
  if (authorResult.length && authorResult[0].values.length) {
    const author = rowToObj(authorResult[0].columns, authorResult[0].values[0]);
    newsItem.author_name = author.username;
    newsItem.author_avatar = author.avatar_url;
  }

  const commentsResult = db.exec(
    `SELECT c.*, u.username, u.avatar_url FROM news_comments c
     LEFT JOIN users u ON c.user_id = u.id
     WHERE c.news_id = ? ORDER BY c.created_at ASC`, [req.params.id]
  );
  const comments = commentsResult.length > 0
    ? commentsResult[0].values.map((row: any[]) => rowToObj(commentsResult[0].columns, row))
    : [];

  res.render("news/detail", {
    title: newsItem.title,
    news: newsItem,
    comments,
    user: req.user || null,
    error: req.session.error || null,
    success: req.session.success || null,
  });
  delete req.session.error;
  delete req.session.success;
});

router.get("/admin/create", isAuthenticated, isAdmin, (req: any, res: any) => {
  res.render("news/create", {
    title: "Crear Noticia",
    user: req.user,
    error: req.session.error || null,
    success: req.session.success || null,
  });
  delete req.session.error;
  delete req.session.success;
});

router.post("/admin/create", isAuthenticated, isAdmin, async (req: any, res: any) => {
  try {
    const { title, content, image_url, button_text, button_url, is_pinned } = req.body;
    if (!title || !content) {
      req.session.error = "Título y contenido son obligatorios.";
      return res.redirect("/news/admin/create");
    }
    const db = await getDb();
    const id = `news-${uuidv4().slice(0, 8)}`;
    db.run(
      `INSERT INTO news (id, author_id, title, content, image_url, button_text, button_url, is_pinned)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [id, (req.user as any).id, title, content, image_url || null, button_text || null, button_url || null, is_pinned ? 1 : 0]
    );
    const { save } = await import("../db/database.js");
    save();
    req.session.success = "Noticia publicada.";
    res.redirect("/news");
  } catch (err) {
    console.error("[News] Create error:", err);
    req.session.error = "Error al crear la noticia.";
    res.redirect("/news/admin/create");
  }
});

router.post("/:id/delete", isAuthenticated, isAdmin, async (req: any, res: any) => {
  const db = await getDb();
  db.run("DELETE FROM news_comments WHERE news_id = ?", [req.params.id]);
  db.run("DELETE FROM news WHERE id = ?", [req.params.id]);
  const { save } = await import("../db/database.js");
  save();
  req.session.success = "Noticia eliminada.";
  res.redirect("/news");
});

router.post("/:id/comment", isAuthenticated, async (req: any, res: any) => {
  try {
    const { content } = req.body;
    if (!content || !content.trim()) {
      req.session.error = "El comentario no puede estar vacío.";
      return res.redirect(`/news/${req.params.id}`);
    }
    const db = await getDb();
    const id = `comment-${uuidv4().slice(0, 8)}`;
    const userId = (req.user as any).id;
    db.run(
      "INSERT INTO news_comments (id, news_id, user_id, content) VALUES (?, ?, ?, ?)",
      [id, req.params.id, userId, content.trim()]
    );
    const { save } = await import("../db/database.js");
    save();

    try {
      const newsResult = db.exec("SELECT author_id, title FROM news WHERE id = ?", [req.params.id]);
      if (newsResult.length && newsResult[0].values.length) {
        const newsData = newsResult[0];
        const authorId = newsData.values[0][0];
        const newsTitle = newsData.values[0][1];
        const commenterName = (req.user as any).username || "Alguien";
        if (authorId !== userId) {
          emitToUser(authorId, "news-comment", {
            newsId: req.params.id,
            newsTitle,
            commenterName,
            commentPreview: content.trim().slice(0, 100),
          });
        }
      }
    } catch (notifErr) {
      console.error("[News] Notification error:", notifErr);
    }

    req.session.success = "Comentario publicado.";
    res.redirect(`/news/${req.params.id}`);
  } catch (err) {
    console.error("[News] Comment error:", err);
    req.session.error = "Error al publicar comentario.";
    res.redirect(`/news/${req.params.id}`);
  }
});

router.post("/:newsId/comment/:commentId/delete", isAuthenticated, async (req: any, res: any) => {
  const db = await getDb();
  const result = db.exec("SELECT * FROM news_comments WHERE id = ?", [req.params.commentId]);
  if (result.length && result[0].values.length) {
    const comment = rowToObj(result[0].columns, result[0].values[0]);
    if (comment.user_id === (req.user as any).id || (req.user as any).is_admin) {
      db.run("DELETE FROM news_comments WHERE id = ?", [req.params.commentId]);
      const { save } = await import("../db/database.js");
      save();
    }
  }
  res.redirect(`/news/${req.params.newsId}`);
});

export default router;
