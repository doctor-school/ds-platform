import { Module } from "@nestjs/common";

import { DatabaseModule } from "../../database/database.module.js";
import { OldPlatformMessages } from "./messages.service.js";

/**
 * #4613 — the root module of the `old-platform:messages` process
 * (`messages.main.ts`). It is no part of `AppModule` and takes nothing but the
 * database.
 */
@Module({ imports: [DatabaseModule], providers: [OldPlatformMessages] })
export class OldPlatformMessagesModule {}
