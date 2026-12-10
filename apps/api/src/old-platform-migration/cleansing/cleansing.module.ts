import { Module } from "@nestjs/common";

import { OldPlatformCleansing } from "./cleansing.service.js";

/**
 * #4604 — the old-platform cleansing step (`./README.md`). A shared-API
 * capability with no HTTP surface: the operator drives it through the
 * `old-platform:cleanse` CLI (`cleansing.main.ts`); the pool comes from the
 * global `DatabaseModule`.
 */
@Module({
  providers: [OldPlatformCleansing],
  exports: [OldPlatformCleansing],
})
export class OldPlatformCleansingModule {}
