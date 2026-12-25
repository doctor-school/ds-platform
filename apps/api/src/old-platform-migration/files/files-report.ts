import { countBy } from "../count-by.js";
import { ImportRefusal } from "../import-run.js";
import {
  KIND_PRECEDENCE,
  LINK_TARGETS,
  type FileKind,
  type LinkTarget,
} from "./file-columns.js";
import {
  LINK_OUTCOMES,
  type FilesPlan,
  type LinkOutcome,
  type LinksPlan,
} from "./files-plan.js";
import { UNDECODABLE, type Undecodable } from "./stored-form.js";

/** What the run wrote; a dry run: what a run would write. */
export interface FilesWrites {
  readonly files: number;
  readonly crosswalk: number;
  readonly links: number;
}

/** The run's one JSON line: counts, reasons and DS ids; never an address or a name. */
export interface FilesReport {
  readonly dryRun: boolean;
  /** `expected` = the sum of the others. */
  readonly addresses: {
    /** Every address of the manifest and of the raw columns. */
    readonly expected: number;
    /** Traced to a file by this run. */
    readonly stored: number;
    readonly carried: number;
    /** An earlier run stored it; its `files` row is gone and does not come back. */
    readonly removed: number;
    /** The old server did not give it, by reason. */
    readonly missing: Readonly<Record<string, number>>;
    /** A raw column holds it and the download does not know it. */
    readonly notInManifest: number;
    readonly undecodable: number;
  };
  /** Distinct downloaded contents; `expected` = the sum of the others. */
  readonly contents: {
    readonly expected: number;
    readonly stored: number;
    readonly carried: number;
    readonly removed: number;
    readonly undecodable: Readonly<Record<Undecodable, number>>;
  };
  /** The same contents by kind; all counts together = `contents.expected`. */
  readonly kinds: Readonly<
    Record<
      FileKind,
      Readonly<Record<"stored" | "carried" | "removed" | "undecodable", number>>
    >
  >;
  /** Per target; `expected` = its DS rows plus the source rows that have none. */
  readonly links: Readonly<
    Record<
      LinkTarget,
      Readonly<Record<LinkOutcome, number>> & { readonly expected: number }
    >
  >;
  /**
   * The published cards that get a picture: it is public at once, and an expert
   * can have been matched by full name alone.
   */
  readonly linksToCheck: readonly {
    readonly target: LinkTarget;
    readonly id: string;
  }[];
  /** Objects sent to the store, and those an interrupted run had left there. */
  readonly objects: { readonly uploaded: number; readonly present: number };
  readonly writes: FilesWrites;
}

const sum = (counts: Readonly<Record<string, number>>) =>
  Object.values(counts).reduce((a, b) => a + b, 0);

/** Refuses when a sum does not close: `expected` is counted apart from the outcomes. */
export function filesReport(input: {
  readonly dryRun: boolean;
  readonly expected: {
    readonly addresses: number;
    readonly contents: number;
    readonly links: Readonly<Record<LinkTarget, number>>;
  };
  readonly plan: FilesPlan;
  readonly links: LinksPlan;
  readonly objects: FilesReport["objects"];
  readonly writes: FilesWrites;
}): FilesReport {
  const { dryRun, expected, plan, objects, writes } = input;
  const reasons = (of: readonly { outcome: string; reason?: string }[]) =>
    of.flatMap((x) =>
      x.outcome === "missing" || x.outcome === "undecodable"
        ? [x.reason ?? "other"]
        : [],
    );
  const outcomes = (of: readonly { outcome: string }[]) =>
    of.map((x) => x.outcome);

  const missing = reasons(
    plan.addresses.filter((a) => a.outcome === "missing"),
  );
  const addresses = {
    ...countBy(
      ["stored", "carried", "removed", "notInManifest", "undecodable"],
      outcomes(plan.addresses),
    ),
    missing: countBy([...new Set(missing)].sort(), missing),
  };
  const contents = {
    ...countBy(["stored", "carried", "removed"], outcomes(plan.contents)),
    undecodable: countBy(UNDECODABLE, reasons(plan.contents)),
  };
  const kinds = Object.fromEntries(
    KIND_PRECEDENCE.map((k) => [
      k,
      countBy(
        ["stored", "carried", "removed", "undecodable"],
        outcomes(plan.contents.filter((c) => c.kind === k)),
      ),
    ]),
  ) as FilesReport["kinds"];
  const links = Object.fromEntries(
    LINK_TARGETS.map((t) => [
      t,
      {
        expected: expected.links[t],
        ...countBy(
          LINK_OUTCOMES,
          outcomes(input.links.outcomes.filter((o) => o.target === t)),
        ),
      },
    ]),
  ) as FilesReport["links"];

  const open = [
    ...(sum({ ...addresses, missing: sum(addresses.missing) }) ===
    expected.addresses
      ? []
      : ["addresses"]),
    ...(sum({ ...contents, undecodable: sum(contents.undecodable) }) ===
    expected.contents
      ? []
      : ["contents"]),
    ...(sum(
      Object.fromEntries(KIND_PRECEDENCE.map((k) => [k, sum(kinds[k])])),
    ) === expected.contents
      ? []
      : ["kinds"]),
    ...LINK_TARGETS.filter((t) => sum(links[t]) !== 2 * expected.links[t]).map(
      (t) => `links.${t}`,
    ),
  ];
  if (open.length > 0)
    throw new ImportRefusal(`the counts do not add up: ${open.join(", ")}`);

  return {
    dryRun,
    addresses: { expected: expected.addresses, ...addresses },
    contents: { expected: expected.contents, ...contents },
    kinds,
    links,
    linksToCheck: LINK_TARGETS.flatMap((target) =>
      input.links.links
        .filter((l) => l.target === target && l.published)
        .map((l) => l.ownerId)
        .sort()
        .map((id) => ({ target, id })),
    ),
    objects,
    writes,
  };
}
