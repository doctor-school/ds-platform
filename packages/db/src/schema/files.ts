import { sql } from "drizzle-orm";
import {
  bigint,
  check,
  index,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

/** What a stored file is (ADR-0016 design §2.21). */
export const fileKind = pgEnum("file_kind", [
  "person_photo",
  "expert_photo",
  "logo",
  "cover",
  "poster",
  "programme_file",
  "document",
]);

/**
 * `files` — one row per stored object (ADR-0016 design §2.21, #4606). An entity
 * points at its file through a `*_file_id` link; every link is `ON DELETE
 * RESTRICT`, so a row goes only after its last link.
 */
export const files = pgTable(
  "files",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    /** The object-storage key; a URL is signed from it at the read. */
    storageKey: text("storage_key").notNull(),
    kind: fileKind("kind").notNull(),
    mimeType: text("mime_type").notNull(),
    /**
     * Size and checksum are NULL only on a row made from an old `*_ref` key: a
     * migration cannot read the object. `FilesService.describeFiles` fills them
     * hourly; the migration that drops those keys makes both NOT NULL (#4606).
     */
    sizeBytes: bigint("size_bytes", { mode: "number" }),
    /** SHA-256 of the stored bytes, lowercase hex. */
    checksum: text("checksum"),
    /** The address the file was copied from; NULL for an upload. */
    sourceUrl: text("source_url"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("files_storage_key_key").on(t.storageKey),
    // Not unique: two uploads may hold equal bytes.
    index("files_checksum_idx").on(t.checksum),
    check(
      "files_size_and_checksum_together",
      sql`(${t.sizeBytes} IS NULL) = (${t.checksum} IS NULL)`,
    ),
    check("files_size_bytes_positive", sql`${t.sizeBytes} > 0`),
    check("files_checksum_sha256", sql`${t.checksum} ~ '^[0-9a-f]{64}$'`),
  ],
);

export type StoredFile = typeof files.$inferSelect;
export type NewStoredFile = typeof files.$inferInsert;
