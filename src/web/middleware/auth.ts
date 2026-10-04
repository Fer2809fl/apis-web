import type { NextFunction,Request,Response } from "express";
import { config } from "../../config.js";
import { getMainBotLogo,getMainBotName } from "../../bridge/mainBot.js";

declare global {
  namespace Express {
    interface User {
      id: string;
      username: string;
      email?: string;
      phone?: string;
      avatar_url?: string;
      is_admin?: number;
      is_verified?: number;
    }
  }
}

export function isAuthenticated(req: Request, res: Response, next: NextFunction): void {
  if (req.isAuthenticated()) {
    return next();
  }
  req.session.returnTo = req.originalUrl;
  res.redirect("/auth/login");
}

export function isAdmin(req: Request, res: Response, next: NextFunction): void {
  if (req.isAuthenticated() && (req.user as any)?.is_admin === 1) {
    return next();
  }
  res.status(403).render("error", {
    title: "Acceso Denegado",
    error: "No tienes permisos de administrador.",
    user: req.user || null,
  });
}

export function setUser(req: Request, res: Response, next: NextFunction): void {
  res.locals.user = req.user || null;
  res.locals.path = req.path;
  res.locals.success = req.session.success || null;
  res.locals.error = req.session.error || null;
  res.locals.brandLogo = getMainBotLogo();
  res.locals.previewLogo = config.previewLogo;
  res.locals.botName = getMainBotName();
  res.locals.creators = config.creators;
  delete req.session.success;
  delete req.session.error;
  next();
}
