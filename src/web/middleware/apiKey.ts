import type { NextFunction,Request,Response } from "express";
import { isApiEndpointDisabled,validateAndConsumeApiKey } from "../db/database.js";

declare global {
  namespace Express {
    interface Request {
      apiKeyInfo?: any;
    }
  }
}

export function requireApiKey(requireBeta = false, endpointName?: string) {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const key = (req.headers["x-api-key"] as string) || (req.query.key as string);
    if (!key) {
      res.status(401).json({ success: false, error: "Falta la API key (header x-api-key o ?key=)" });
      return;
    }
    const result = await validateAndConsumeApiKey(key, { requireBeta, endpoint: endpointName });
    if (!result.ok) {
      res.status(429).json({ success: false, error: result.error });
      return;
    }
    if (endpointName) {
      const status = await isApiEndpointDisabled(endpointName);
      if (status.disabled && result.key.tier !== "admin") {
        res.status(503).json({
          success: false,
          error: `Este endpoint está desactivado temporalmente por un administrador${status.reason ? `: ${status.reason}` : "."}`,
        });
        return;
      }
    }
    const lim = result.limit ?? result.key?.daily_limit;
    const remaining = result.remaining;
    res.set("X-RateLimit-Tier", result.key.tier);
    res.set("X-RateLimit-Limit", lim === -1 ? "unlimited" : String(lim));
    res.set("X-RateLimit-Remaining", remaining === -1 ? "unlimited" : String(remaining));
    req.apiKeyInfo = result.key;
    next();
  };
}
