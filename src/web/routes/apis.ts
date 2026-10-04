import { Router } from "express";
import { config } from "../../config.js";
import {
API_ENDPOINTS,
createUserApiKey,
deleteUserApiKey,
getUserPlan,
listUserApiKeysWithUsage,
regenerateApiKey,
updateUserApiKey,
} from "../db/database.js";
import { isAuthenticated } from "../middleware/auth.js";

const router: any = Router();

router.get("/", isAuthenticated, async (req: any, res: any) => {
  const userId = (req.user as any).id;
  const plan = await getUserPlan(userId);
  const keys = await listUserApiKeysWithUsage(userId);

  res.render("apis/index", {
    title: "APIs",
    metaDescription: "Documentación y gestión de tu API pública de Asta Bot: keys con límites diarios por API (Instagram, Facebook, YouTube, TikTok, Sticker).",
    keys,
    plan,
    endpoints: API_ENDPOINTS,
    baseUrl: config.webUrl,
    isVip: !!(req.user as any).is_vip,
    isAdmin: !!(req.user as any).is_admin,
    error: req.session.error || null,
    success: req.session.success || null,
  });
  delete req.session.error;
  delete req.session.success;
});

router.post("/create", isAuthenticated, async (req: any, res: any) => {
  try {
    const { name, endpointLimits } = req.body || {};
    const result = await createUserApiKey((req.user as any).id, {
      name: typeof name === "string" ? name : "",
      endpointLimits: endpointLimits && typeof endpointLimits === "object" ? endpointLimits : {},
    });
    res.json(result);
  } catch {
    res.json({ ok: false, error: "Error al crear la key." });
  }
});

router.post("/keys/:id/update", isAuthenticated, async (req: any, res: any) => {
  try {
    const { name, endpointLimits } = req.body || {};
    const result = await updateUserApiKey(req.params.id, (req.user as any).id, false, {
      name: typeof name === "string" ? name : "",
      endpointLimits: endpointLimits && typeof endpointLimits === "object" ? endpointLimits : {},
    });
    res.json(result);
  } catch {
    res.json({ ok: false, error: "Error al actualizar la key." });
  }
});

router.post("/keys/:id/delete", isAuthenticated, async (req: any, res: any) => {
  try {
    const result = await deleteUserApiKey(req.params.id, (req.user as any).id, false);
    res.json(result);
  } catch {
    res.json({ ok: false, error: "Error al eliminar la key." });
  }
});

router.post("/keys/:id/regenerate", isAuthenticated, async (req: any, res: any) => {
  try {
    const result = await regenerateApiKey((req.user as any).id, req.params.id);
    res.json(result);
  } catch {
    res.json({ ok: false, error: "Error al regenerar la key." });
  }
});

export default router;