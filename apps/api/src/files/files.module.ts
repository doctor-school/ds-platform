import { Module } from "@nestjs/common";
import { FilesService } from "./files.service.js";

/** Stored files and the links to them (ADR-0016 design §2.21); see README.md. */
@Module({
  providers: [FilesService],
  exports: [FilesService],
})
export class FilesModule {}
