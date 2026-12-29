import { Module } from "@nestjs/common";

import { DatabaseModule } from "../../database/database.module.js";
import { OrganisationsRepository } from "../../taxonomy/organisations.repository.js";
import { ProjectPartnersRepository } from "../../taxonomy/project-partners.repository.js";
import { ProjectsRepository } from "../../taxonomy/projects.repository.js";
import { OldPlatformProjects } from "./projects.service.js";

/**
 * #4612 — the root module of the `old-platform:projects` process
 * (`projects.main.ts`). It is no part of `AppModule` and takes nothing but the
 * database.
 */
@Module({
  imports: [DatabaseModule],
  providers: [
    OldPlatformProjects,
    OrganisationsRepository,
    ProjectsRepository,
    ProjectPartnersRepository,
  ],
})
export class OldPlatformProjectsModule {}
