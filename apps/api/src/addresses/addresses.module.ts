import { Module } from "@nestjs/common";
import { SettlementsPublicController } from "./settlements.public.controller.js";
import { SettlementsRepository } from "./settlements.repository.js";

// ADR-0016 design §2.15 (#4603) — the region and settlement reference book's
// read (`DatabaseModule` is `@Global`). The book itself is loaded by the GAR loader (`@ds/db/seed/gar`).
@Module({
  controllers: [SettlementsPublicController],
  providers: [SettlementsRepository],
})
export class AddressesModule {}
