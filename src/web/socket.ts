import type { Server as HttpServer } from "node:http";
import { Server as SocketServer } from "socket.io";
import { config } from "../config.js";
import { initBotBridge, callBot } from "../bridge/botBridge.js";

let io: SocketServer | null = null;

export interface PairingCodeEvent {
  type: "code";
  code: string;
  phoneNumber: string;
  subbotId: string;
}

export interface QrCodeEvent {
  type: "qr";
  qrBufferBase64: string;
  sessionId: string;
  subbotId: string;
}

export interface ChatMessageEvent {
  conversationId: string;
  senderId: string;
  senderName: string;
  senderAvatar: string;
  content: string;
  messageType: string;
  attachmentUrl?: string;
  attachmentName?: string;
  created_at: string;
}

export interface NotificationEvent {
  type: "message" | "like" | "comment" | "story";
  title: string;
  body: string;
  link?: string;
  senderName?: string;
  senderAvatar?: string;
}

export function initSocketIO(httpServer: HttpServer): SocketServer | null {
  try {
    io = new SocketServer(httpServer, {
      maxHttpBufferSize: 15 * 1024 * 1024,
      cors: {
        origin: process.env.CORS_ORIGIN ? process.env.CORS_ORIGIN.split(",") : [config.webUrl, "http://localhost:3000"],
        methods: ["GET", "POST"],
        credentials: true,
      },
    });

    initBotBridge(io);

    io.on("connection", (socket) => {
      socket.on("join-user", (userId: string) => {
        socket.join(`user:${userId}`);
      });

      socket.on("join-subbot", (subbotId: string) => {
        socket.join(`subbot:${subbotId}`);
      });

      socket.on("chat-message", (data: { receiverId: string; message: ChatMessageEvent }) => {
        io?.to(`user:${data.receiverId}`).emit("new-message", data.message);
        socket.emit("message-sent", data.message);
      });

      socket.on("chat-typing", (data: { receiverId: string; username: string }) => {
        io?.to(`user:${data.receiverId}`).emit("user-typing", { username: data.username });
      });

      socket.on("chat-stop-typing", (data: { receiverId: string }) => {
        io?.to(`user:${data.receiverId}`).emit("user-stop-typing");
      });

      socket.on("chat-read", (data: { receiverId: string; conversationId: string }) => {
        io?.to(`user:${data.receiverId}`).emit("messages-read", { conversationId: data.conversationId });
      });

      socket.on("send-notification", (data: { receiverId: string; notification: NotificationEvent }) => {
        io?.to(`user:${data.receiverId}`).emit("notification", data.notification);
      });

      socket.on("generate-code", async (data: { subbotId: string; phoneNumber: string }) => {
        try {
          const cleanedPhone = data.phoneNumber.replace(/\D/g, "");
          if (cleanedPhone.length < 8) {
            socket.emit("pairing-error", { error: "Número inválido. Debe tener al menos 8 dígitos." });
            return;
          }
          const limit: any = await callBot("limitInfo", []);
          if (limit?.reached) {
            socket.emit("pairing-error", { error: `Límite alcanzado: ya hay ${limit.count}/${config.maxisup} Sub-Bots creados.` });
            return;
          }
          const result: any = await callBot("generatePairingCode", [cleanedPhone, data.subbotId], 90_000);
          if (result) {
            socket.emit("pairing-code", { type: "code", code: result.code, phoneNumber: result.phoneNumber, subbotId: data.subbotId } as PairingCodeEvent);
          } else {
            socket.emit("pairing-error", { error: "No se pudo generar el código. Intenta de nuevo." });
          }
        } catch (err: any) {
          socket.emit("pairing-error", { error: err?.message || "Error desconocido" });
        }
      });

      socket.on("generate-qr", async (data: { subbotId: string }) => {
        try {
          const limit: any = await callBot("limitInfo", []);
          if (limit?.reached) {
            socket.emit("pairing-error", { error: `Límite alcanzado: ya hay ${limit.count}/${config.maxisup} Sub-Bots creados.` });
            return;
          }
          const result: any = await callBot("generateQrCode", [], 90_000);
          if (result?.qrBase64) {
            socket.emit("qr-code", { type: "qr", qrBufferBase64: result.qrBase64, sessionId: `qr-${Date.now()}`, subbotId: data.subbotId } as QrCodeEvent);
          } else {
            socket.emit("pairing-error", { error: "No se pudo generar el QR. Intenta de nuevo." });
          }
        } catch (err: any) {
          socket.emit("pairing-error", { error: err?.message || "Error desconocido" });
        }
      });

    });

    console.log("[✅ WebSocket] Servidor de tiempo real iniciado");
    return io;
  } catch (err) {
    console.error("[Socket.IO] Error al iniciar:", err);
    return null;
  }
}

export function getIO(): SocketServer | null {
  return io;
}

export function emitToUser(userId: string, event: string, data: any): void {
  io?.to(`user:${userId}`).emit(event, data);
}

export function emitToSubBot(subbotId: string, event: string, data: any): void {
  io?.to(`subbot:${subbotId}`).emit(event, data);
}
