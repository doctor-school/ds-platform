import { Module } from "@nestjs/common";

import { AuthModule } from "../auth/auth.module.js";
import {
  OLD_PLATFORM_FIELD_WRITERS,
  OLD_PLATFORM_FIELD_WRITER_LIST,
} from "./field-writers.js";
import { OldPlatformImport } from "./old-platform-import.service.js";

/**
 * 043 — the old-platform people import (`./README.md`). A shared-API
 * capability with no HTTP surface: the operator drives it through the
 * `old-platform:import` CLI (`old-platform-import.main.ts`).
 */
@Module({
  imports: [AuthModule],
  providers: [
    OldPlatformImport,
    {
      provide: OLD_PLATFORM_FIELD_WRITERS,
      useValue: OLD_PLATFORM_FIELD_WRITER_LIST,
    },
  ],
  exports: [OldPlatformImport],
})
export class OldPlatformImportModule {}
