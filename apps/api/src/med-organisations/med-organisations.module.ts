import { Module } from "@nestjs/common";
import { ReferenceBookModule } from "../reference-book/reference-book.module.js";
import { MedOrganisationsPublicController } from "./med-organisations.public.controller.js";
import { MedOrganisationsRepository } from "./med-organisations.repository.js";

// ADR-0016 design §2.16 (#4605) — the medical organisation reference book's read
// (`DatabaseModule` is `@Global`). The book itself is loaded by the FRMO loader
// (`@ds/db/seed/frmo`).
@Module({
  imports: [ReferenceBookModule],
  controllers: [MedOrganisationsPublicController],
  providers: [MedOrganisationsRepository],
})
export class MedOrganisationsModule {}
