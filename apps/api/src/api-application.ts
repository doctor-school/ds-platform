import {
  VersioningType,
  type INestApplication,
  type NestApplicationOptions,
} from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import {
  FastifyAdapter,
  type NestFastifyApplication,
} from "@nestjs/platform-fastify";
import multipart from "@fastify/multipart";
import { AppModule } from "./app.module.js";
import { ReconcileScheduler } from "./auth/reconcile.scheduler.js";
import { resolveTrustProxy } from "./config/trust-proxy.js";
import { EventPollDeadlines } from "./event-polls/event-poll-deadlines.js";
import { EventPollLiveResults } from "./event-polls/event-poll-live-results.js";
import { TelegramUpdatePoller } from "./materials/telegram/telegram-update-poller.service.js";

export async function createApiApplication(
  options?: NestApplicationOptions,
): Promise<NestFastifyApplication> {
  // #1655: resolve the real client address behind the reverse-proxy chain. Every
  // source-address control (EARS-13 rate-limit windows, login-challenge gate,
  // session fingerprint, bot protection) reads `request.ip`; without this the
  // whole platform presents as the Caddy container address. The trusted set is a
  // predicate over proxy ADDRESSES — not a hop count — because the direct api
  // path and the doctor storefront's `/v1/:path*` rewrite have different chain
  // lengths. See `config/trust-proxy.ts` for the full rationale.
  const trustProxy = resolveTrustProxy(process.env, (rejection) => {
    console.warn(
      `[trust-proxy] ignoring invalid TRUSTED_PROXIES entry "${rejection.value}": ${rejection.reason}`,
    );
  });
  const app = await NestFactory.create<NestFastifyApplication>(
    AppModule,
    new FastifyAdapter({ trustProxy }),
    options,
  );
  await app.register(multipart, { limits: { fileSize: 25 * 1024 * 1024 } });
  app.enableVersioning({ type: VersioningType.URI, defaultVersion: "1" });
  return app;
}

/**
 * Serve HTTP and start the HTTP server's own background loops. Only the
 * server entry (`main.ts`) calls it: a one-off command boots the same graph
 * with `NestFactory.createApplicationContext` and must neither poll Telegram
 * (048 EARS-24 — one poller per environment, never an operator command) nor
 * sync accounts in the background (003 EARS-19) nor close polls (052 EARS-4)
 * nor send their results (052 EARS-9).
 */
export async function listenApiServer(
  app: INestApplication,
  port: number,
): Promise<void> {
  await app.listen(port, "0.0.0.0");
  app.get(TelegramUpdatePoller).start();
  app.get(ReconcileScheduler).start();
  void app.get(EventPollDeadlines).start();
  app.get(EventPollLiveResults).start();
}
