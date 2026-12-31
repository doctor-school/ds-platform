import { Module } from "@nestjs/common";
import { ReferenceBookModule } from "../reference-book/reference-book.module.js";
import { SettlementsPublicController } from "./settlements.public.controller.js";
import { SettlementsRepository } from "./settlements.repository.js";

// ADR-0016 design §2.15 (#4603) — the region and settlement reference book's
// read (`DatabaseModule` is `@Global`). The book itself is loaded by the GAR loader (`@ds/db/seed/gar`).
@Module({
  imports: [ReferenceBookModule],
  controllers: [SettlementsPublicController],
  providers: [SettlementsRepository],
  // 007 EARS-26: the event write takes the name and the zone of a settlement.
  exports: [SettlementsRepository],
})
export class AddressesModule {}
