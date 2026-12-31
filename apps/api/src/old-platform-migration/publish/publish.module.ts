import { Module } from "@nestjs/common";

import { DatabaseModule } from "../../database/database.module.js";
import { ExpertsRepository } from "../../taxonomy/experts.repository.js";
import { OrganisationsRepository } from "../../taxonomy/organisations.repository.js";
import { OldPlatformPublish } from "./publish.service.js";

/**
 * #4498 — the root module of the `old-platform:publish` process
 * (`publish.main.ts`). It is no part of `AppModule` and takes nothing but the
 * database.
 */
@Module({
  imports: [DatabaseModule],
  providers: [OldPlatformPublish, ExpertsRepository, OrganisationsRepository],
})
export class OldPlatformPublishModule {}
