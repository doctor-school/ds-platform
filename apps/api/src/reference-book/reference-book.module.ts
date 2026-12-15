import { Module } from "@nestjs/common";
import { SearchSlots } from "./search-slots.js";

// #4790 — the one cap both reference-book searches share (`DatabaseModule` is
// `@Global`).
@Module({ providers: [SearchSlots], exports: [SearchSlots] })
export class ReferenceBookModule {}
