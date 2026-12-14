import { Module } from "@nestjs/common";

import { AuthModule } from "../../auth/auth.module.js";
import { OldPlatformPeople } from "./people.service.js";

/**
 * #4490 — the old-platform people import (`./README.md`). A shared-API
 * capability with no HTTP surface: the operator drives it through the
 * `old-platform:people` CLI (`people.main.ts`); the database handles come from
 * the global `DatabaseModule`, the account creation from `AuthModule`.
 */
@Module({
  imports: [AuthModule],
  providers: [OldPlatformPeople],
  exports: [OldPlatformPeople],
})
export class OldPlatformPeopleModule {}
