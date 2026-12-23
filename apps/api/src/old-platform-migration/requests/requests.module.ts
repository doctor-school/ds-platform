import { Module } from "@nestjs/common";

import { DatabaseModule } from "../../database/database.module.js";
import { OldPlatformRequests } from "./requests.service.js";

/**
 * #4613 — the root module of the `old-platform:requests` process
 * (`requests.main.ts`). It is no part of `AppModule` and takes nothing but the
 * database, so it has no way to send a notice.
 */
@Module({ imports: [DatabaseModule], providers: [OldPlatformRequests] })
export class OldPlatformRequestsModule {}
