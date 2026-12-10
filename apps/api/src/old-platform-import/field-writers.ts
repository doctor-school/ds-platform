import type { DrizzleHandle } from "@ds/db";

import type { KeyedPerson } from "./person-key.js";
import type { AuditedTransaction } from "../audit/audit-context.tx.js";

/**
 * 043 EARS-6 — the fill-only-empty rule as a contract. Each carried
 * old-platform field (EARS-8…EARS-12, one slice each) registers one writer;
 * the import runs every writer for every person whose account already exists
 * and counts the person `updated` when at least one writer filled, `unchanged`
 * otherwise.
 *
 * A writer owns one target and never overwrites it: it writes only when the
 * target is empty and the person carries a value for it. It never touches the
 * account's role, e-mail verification state or consent rows — those are not
 * fields the old platform may fill.
 */
export interface OldPlatformFieldWriter {
  /** The target the writer fills — a stable, PD-free name. */
  readonly field: string;
  /**
   * Dry run (EARS-1): whether {@link fill} would write for this account —
   * the target is empty and the person carries a value. Reads only.
   */
  wouldFill(
    db: DrizzleHandle["db"],
    userId: string,
    person: KeyedPerson,
  ): Promise<boolean>;
  /**
   * Writes the person's value into the account's target only when the target
   * is empty, inside the account transaction (043-design §2: the callback is
   * the only writer). True when it wrote.
   */
  fill(
    tx: AuditedTransaction,
    userId: string,
    person: KeyedPerson,
  ): Promise<boolean>;
}

/** The Nest token the import reads its writers from; bound to the list below. */
export const OLD_PLATFORM_FIELD_WRITERS = Symbol("OLD_PLATFORM_FIELD_WRITERS");

/**
 * The production writer list. Empty until the first carried field lands
 * (#4365…#4369 append theirs here), so every existing account is `unchanged`.
 */
export const OLD_PLATFORM_FIELD_WRITER_LIST: readonly OldPlatformFieldWriter[] =
  [];
