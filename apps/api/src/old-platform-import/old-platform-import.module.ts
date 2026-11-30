import { Module } from "@nestjs/common";

import { OldPlatformImport } from "./old-platform-import.service.js";

/**
 * 043 — the old-platform people import (`./README.md`). A shared-API
 * capability with no HTTP surface: the operator drives it through the
 * `old-platform:import` CLI (`old-platform-import.main.ts`).
 */
@Module({
  providers: [OldPlatformImport],
  exports: [OldPlatformImport],
})
export class OldPlatformImportModule {}
