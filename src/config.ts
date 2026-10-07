import "dotenv/config";

/**
 * Config de la WEB (Render). Todo lo que antes salía de src/config.ts del bot
 * y que la web necesitaba está aquí. Los valores se pueden sobreescribir con env.
 */
const rawBase = (process.env.BASE_URL || process.env.RENDER_EXTERNAL_URL || "https://apis-web-06we.onrender.com").trim().replace(/\/+$/, "");
const port = parseInt(process.env.PORT || process.env.WEB_PORT || "3000", 10);

const ownerNumbers = ["5214183357841", "5214181450063", "5356795360"];
const ownerProfiles: Record<string, { name: string; photo: string; role: string }> = {
  "5214183357841": { name: "Fernando", photo: "", role: "Creador" },
  "5214181450063": { name: "Asta Bot", photo: `${rawBase || ""}/icons/asta1.jpg`, role: "bot" },
};

export const config = {
  botName: process.env.BOT_NAME || "Asta Bot",
  port,
  isProduction: process.env.NODE_ENV === "production" || !!process.env.RENDER,
  webUrl: rawBase || `http://localhost:${port}`,
  baseUrl: rawBase || `http://localhost:${port}`,
  ownerNumbers,
  phoneNumber: "",
  maxisup: 200,
  globalLogo: `${rawBase || ""}/icons/asta1.jpg`,
  previewLogo: `${rawBase || ""}/icons/asta2.jpg`,
  creators: ownerNumbers.map((number) => ({
    number,
    ...(ownerProfiles[number] || { name: "", photo: "", role: "" }),
  })),
  /** Dominios viejos que deben redirigir al nuevo (separados por coma). */
  oldHosts: (process.env.OLD_HOSTS || "astabot.hidenplay.net,asta-bot.hidenplay.net")
    .split(",").map((s) => s.trim().toLowerCase()).filter(Boolean),
};
