import { Module } from "@nestjs/common";

import { DatabaseModule } from "../../database/database.module.js";
import { OBJECT_STORAGE } from "../../storage/index.js";
import { objectStorageFromEnv } from "../../storage/storage.module.js";
import { StillImageNormalizer } from "../../taxonomy/media/still-image-normalizer.js";
import { OldPlatformFiles } from "./files.service.js";

/**
 * #4606 — the root module of the `old-platform:files` process
 * (`files.main.ts`). It is no part of `AppModule` and takes the database, the
 * object store and the image normalizer; not `StorageModule`, whose readiness
 * probe needs the scheduler.
 */
@Module({
  imports: [DatabaseModule],
  providers: [
    OldPlatformFiles,
    StillImageNormalizer,
    { provide: OBJECT_STORAGE, useFactory: objectStorageFromEnv },
  ],
})
export class OldPlatformFilesModule {}
