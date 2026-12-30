import {
  Controller,
  HttpCode,
  Inject,
  Logger,
  Post,
  Req,
  Res,
} from "@nestjs/common";
import type { FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { Authz, Public } from "../../authz/index.js";
import { VideoHandoffService } from "../../learning/video/video-handoff.service.js";
import { VK_CALLBACK_UNPARSABLE } from "../../materials/vk/vk-callback-body.js";
import { basicCredentialsMatch, verifyDrmToken } from "./drm-token.js";
import { KinescopeLiveState } from "./kinescope-live-state.js";
import { KINESCOPE_CONFIG, type KinescopeConfig } from "./kinescope.types.js";

// 024 EARS-48, EARS-51 (024-design §10.3, §10.4; ADR-0011 channel #13
// ingress) — the two routes Kinescope calls. Public by design: they answer
// Kinescope, not a person — no session, no CSRF — and each carries its own
// HTTP Basic check, compared in constant time (a noise filter; the webhook's
// trust is the API re-read, the DRM check's is the token). The `Authorization`
// header, the token, the IP and the user agent are never logged or stored.

export const KINESCOPE_WEBHOOK_PATH = "/v1/integrations/kinescope/webhook";
export const KINESCOPE_DRM_AUTH_PATH = "/v1/integrations/kinescope/drm-auth";

/** Lenient: any of the shapes Kinescope's events use to name the video. */
const WebhookVideoId = z.union([
  z.object({ data: z.object({ id: z.string().min(1).max(64) }) }),
  z.object({ id: z.string().min(1).max(64) }),
  z.object({ video_id: z.string().min(1).max(64) }),
]);

const DrmAuthBody = z.object({
  id: z.string().min(1).max(64),
  token: z.string().min(1).max(2048),
  type: z.unknown().optional(),
});

function videoIdOf(body: unknown): string | null {
  const parsed = WebhookVideoId.safeParse(body);
  if (!parsed.success) return null;
  const v = parsed.data;
  if ("data" in v) return v.data.id;
  if ("video_id" in v) return v.video_id;
  return v.id;
}

@Controller({ path: "integrations/kinescope", version: "1" })
export class KinescopeIngressController {
  private readonly logger = new Logger("KinescopeIngress");

  // Explicit @Inject tokens — the endpoint-authz gate boots this graph under
  // `tsx`, which emits no `design:paramtypes`.
  constructor(
    @Inject(KINESCOPE_CONFIG) private readonly config: KinescopeConfig | null,
    @Inject(VideoHandoffService) private readonly handoffs: VideoHandoffService,
    @Inject(KinescopeLiveState) private readonly liveState: KinescopeLiveState,
  ) {}

  /**
   * EARS-48 — a status hint. `401` on missing or wrong credentials before the
   * body is read; otherwise `200` always: an unknown video is dropped (the
   * account webhook reaches every project), a known one is re-read through
   * the Kinescope API — its body never moves a handoff — and a failed re-read
   * is left to the sweep (EARS-49).
   */
  @Post("webhook")
  @HttpCode(200)
  @Public()
  @Authz({
    access: "public",
    check: "none",
    audit: "none",
    tests: ["EARS-48"],
  })
  async webhook(
    @Req() req: FastifyRequest,
    @Res() reply: FastifyReply,
  ): Promise<void> {
    if (
      !basicCredentialsMatch(
        req.headers.authorization,
        this.config?.webhookCredentials ?? null,
      )
    ) {
      await reply.status(401).header("www-authenticate", "Basic").send();
      return;
    }
    const body: unknown = req.body;
    const videoId = body === VK_CALLBACK_UNPARSABLE ? null : videoIdOf(body);
    const handoffId = videoId
      ? await this.handoffs.handoffOfVideo(videoId)
      : null;
    if (handoffId) {
      try {
        await this.handoffs.process(handoffId);
      } catch (err) {
        this.logger.warn(
          `webhook re-read of handoff ${handoffId} failed, left for the sweep: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }
    await reply.status(200).send({ ok: true });
  }

  /**
   * EARS-51 — the viewer check. `200` only for the environment's callback
   * credentials and a token signed with the platform key under HS256, not
   * expired, bound to this video id; `403` for anything else, an exception
   * included (strict: never fail open). For `type: vod` that is all, a pure
   * function of the request; every other type, or none, also needs a broadcast
   * that is on (006 EARS-21).
   */
  @Post("drm-auth")
  @HttpCode(200)
  @Public()
  @Authz({
    access: "public",
    check: "none",
    audit: "none",
    tests: ["EARS-51", "EARS-21"],
  })
  async drmAuth(
    @Req() req: FastifyRequest,
    @Res() reply: FastifyReply,
  ): Promise<void> {
    let allowed = false;
    try {
      const config = this.config;
      if (
        config?.drmJwtKey &&
        basicCredentialsMatch(
          req.headers.authorization,
          config.drmAuthCredentials,
        )
      ) {
        const body = DrmAuthBody.safeParse(req.body);
        allowed =
          body.success &&
          verifyDrmToken(config.drmJwtKey, body.data.token, body.data.id).ok &&
          (body.data.type === "vod" ||
            (await this.liveState.isOn(body.data.id)));
      }
    } catch {
      allowed = false;
    }
    await reply.status(allowed ? 200 : 403).send({ ok: allowed });
  }
}
