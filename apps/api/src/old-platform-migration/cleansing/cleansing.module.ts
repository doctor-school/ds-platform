import { Module } from "@nestjs/common";

import { OldPlatformCleansing } from "./cleansing.service.js";
import { PeopleMerge } from "./people-merge.service.js";

/**
 * #4604 — the old-platform cleansing step (`./README.md`). A shared-API
 * capability with no HTTP surface: the operator drives it through the
 * `old-platform:cleanse` CLI (`cleansing.main.ts`); the pool comes from the
 * global `DatabaseModule`. `PeopleMerge` is the people level (merge, undo,
 * the resolver) the people transform drives.
 */
@Module({
  providers: [OldPlatformCleansing, PeopleMerge],
  exports: [OldPlatformCleansing, PeopleMerge],
})
export class OldPlatformCleansingModule {}
