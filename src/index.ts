import "dotenv/config";
import { startWebServer } from "./web/server.js";

process.on("unhandledRejection", (r) => console.error("⚠️  Promesa rechazada:", r instanceof Error ? r.message : r));
process.on("uncaughtException", (e) => console.error("⚠️  Excepción no capturada:", e.message || e));

startWebServer();
