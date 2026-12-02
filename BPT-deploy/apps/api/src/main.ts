import { createHash } from "node:crypto";
import { PlatformService } from "./platform.service.js";
import type { IncomingMessage, ServerResponse } from "node:http";
import "reflect-metadata";
import { NestFactory } from "@nestjs/core";
import { Server } from "socket.io";
import { AppModule } from "./app.module.js";
import { LobbyService } from "./lobby.service.js";

async function bootstrap() {
  const app = await NestFactory.create(AppModule, { bufferLogs: true });
  const localOrigins = [
    "http://localhost:3000",
    "http://127.0.0.1:3000",
    "http://localhost:8080",
    "http://127.0.0.1:8080",
    "http://localhost:3002",
    "http://127.0.0.1:3002",
    "http://localhost:8081",
    "http://127.0.0.1:8081",
  ];
  const publicOrigin = process.env.SKYLINE_PUBLIC_BASE_URL;
  if (publicOrigin) localOrigins.push(new URL(publicOrigin).origin);
  const platform = app.get(PlatformService);
  app.use(async (req: IncomingMessage, res: ServerResponse, next: (error?: unknown) => void) => {
    const bearer = req.headers.authorization?.match(/^Bearer (\S+)$/)?.[1];
    if (!bearer?.startsWith("delegated_") || req.method === "OPTIONS") { next(); return; }
    try {
      const tokenHash = createHash("sha256").update(bearer).digest("hex");
      const delegated = await platform.db.delegatedSession.findUnique({ where: { tokenHash }, select: { id: true } });
      if (delegated) {
        const log = await platform.db.delegationAudit.create({ data: { delegationId: delegated.id, operation: req.method + " " + (req.url ?? "").split("?")[0].slice(0, 250), status: 0 } });
        res.once("finish", () => { void platform.db.delegationAudit.update({ where: { id: log.id }, data: { status: res.statusCode } }).catch(() => console.error("Не удалось сохранить статус аудита")); });
      }
      next();
    } catch (error) { next(error); }
  });
  app.setGlobalPrefix("api");
  app.enableCors({
    origin: localOrigins,
    credentials: true,
  });

  const io = new Server(app.getHttpServer(), {
    path: "/socket.io",
    cors: { origin: localOrigins, credentials: true },
  });
  const lobby = app.get(LobbyService);
  lobby.attachSocketServer(io);
  const globals = globalThis as { __skylineIo?: Server; __skylineLobby?: LobbyService };
  globals.__skylineIo = io;
  globals.__skylineLobby = lobby;
  io.on("connection", (socket) => {
    void lobby.connect(socket).catch(() => socket.disconnect(true));
  });

  const port = Number(process.env.PORT ?? 3001);
  await app.listen(port, process.env.API_HOST ?? "127.0.0.1");
}

void bootstrap();

