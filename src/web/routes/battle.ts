import { Router } from "express";
import path from "node:path";
import { fileURLToPath } from "node:url";
import fs from "node:fs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const router = Router();

// In-memory battle sessions (bot creates them via API or direct)
export const battles = new Map<string, any>();

router.get("/battle/:id", (req, res) => {
  const id = req.params.id;
  if (!battles.has(id)) {
    return res.status(404).send("Batalla no encontrada o expirada.");
  }
  const htmlPath = path.join(__dirname, "../views/battle/battle.html");
  res.sendFile(htmlPath);
});

router.get("/api/battle/:id", (req, res) => {
  const b = battles.get(req.params.id);
  if (!b) return res.status(404).json({ error: "not found" });
  res.json(b);
});

router.post("/api/battle/:id/attack", (req, res) => {
  const b = battles.get(req.params.id);
  if (!b || b.winner) return res.status(400).json({ error: "invalid" });
  const { player, move } = req.body;
  if ((player === "1" && b.turn !== 1) || (player === "2" && b.turn !== 2)) {
    return res.status(400).json({ error: "not your turn" });
  }
  const attacker = player === "1" ? b.p1 : b.p2;
  const defender = player === "1" ? b.p2 : b.p1;
  const mv = attacker.moves[move];
  if (!mv) return res.status(400).json({ error: "bad move" });

  // Simple damage calc
  const power = mv.power || 40;
  const atk = attacker.stats.atk || 50;
  const def = defender.stats.def || 50;
  let dmg = Math.floor((power * atk / def) * (0.85 + Math.random() * 0.3) * (attacker.level / 50 + 0.5));
  dmg = Math.max(1, dmg);
  defender.hp = Math.max(0, defender.hp - dmg);
  b.log = `${attacker.name} usó ${mv.name}! -${dmg} PS`;
  if (defender.hp <= 0) {
    b.winner = player;
    b.log = `${attacker.name} ganó la batalla!`;
    // Notify bot somehow (or store result)
  } else {
    b.turn = b.turn === 1 ? 2 : 1;
  }
  res.json({ ok: true });
});

// Endpoint for bot to register a battle
router.post("/api/battle/create", (req, res) => {
  const key = req.headers["x-bot-key"] || req.body.key;
  // Simple check - in production use proper secret
  if (key !== process.env.BOT_API_KEY) return res.status(403).json({ error: "forbidden" });
  const id = req.body.id || Math.random().toString(36).slice(2, 10);
  battles.set(id, {
    p1: req.body.p1,
    p2: req.body.p2,
    turn: 1,
    log: "¡La batalla comienza!",
    winner: null,
    created: Date.now(),
  });
  // Auto expire after 30 min
  setTimeout(() => battles.delete(id), 30 * 60 * 1000);
  res.json({ id, url: `/battle/${id}` });
});

export default router;
