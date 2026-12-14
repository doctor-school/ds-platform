import { Module } from "@nestjs/common";

import { OldPlatformPeople } from "./people.service.js";

/**
 * #4490 — the old-platform people import (`./README.md`). A shared-API
 * capability with no HTTP surface: the operator drives it through the
 * `old-platform:people` CLI (`people.main.ts`); the pool comes from the global
 * `DatabaseModule`.
 */
@Module({
  providers: [OldPlatformPeople],
  exports: [OldPlatformPeople],
})
export class OldPlatformPeopleModule {}
