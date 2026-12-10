import {
  OldPlatformExportRefusal,
  readOldPlatformExports,
} from "./export-reader.js";
import type { OldPlatformImport } from "./old-platform-import.service.js";

const USAGE = "usage: old-platform:import --source <directory> [--dry-run]";
const TAG = "[old-platform:import]";

export interface OldPlatformImportArgs {
  readonly source: string;
  readonly dryRun: boolean;
}

/** `--source <dir>` / `--source=<dir>` and `--dry-run`; pnpm's `--` is ignored. */
export function parseOldPlatformImportArgs(
  argv: readonly string[],
): OldPlatformImportArgs {
  let source: string | undefined;
  let dryRun = false;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!;
    if (arg === "--") continue;
    if (arg === "--dry-run") dryRun = true;
    else if (arg.startsWith("--source="))
      source = arg.slice("--source=".length);
    else if (arg === "--source") {
      const next = argv[i + 1];
      if (next === undefined || next.startsWith("--")) throw new Error(USAGE);
      source = next;
      i += 1;
    } else throw new Error(USAGE);
  }
  if (!source) throw new Error(USAGE);
  return { source, dryRun };
}

export interface OldPlatformImportCliIo {
  /** Boots the application context; called only after the exports validate. */
  readonly open: () => Promise<{
    importer: OldPlatformImport;
    close: () => Promise<void>;
  }>;
  readonly stdout: (s: string) => void;
  readonly stderr: (s: string) => void;
}

/**
 * 043 EARS-1 — the operator entry's logic: parse, validate the exports, and
 * only then open the application context and run. Returns the exit code: 0
 * with one JSON report line on stdout, 1 otherwise with a reason on stderr.
 * A refusal prints its code (no person value); any other failure prints the
 * error class only — a driver message can echo a value (043-design §7).
 */
export async function runOldPlatformImportCli(
  argv: readonly string[],
  io: OldPlatformImportCliIo,
): Promise<number> {
  let args: OldPlatformImportArgs;
  try {
    args = parseOldPlatformImportArgs(argv);
  } catch (err) {
    io.stderr(`${TAG} ${(err as Error).message}\n`);
    return 1;
  }

  let exports;
  try {
    exports = await readOldPlatformExports(args.source);
  } catch (err) {
    if (err instanceof OldPlatformExportRefusal) {
      io.stderr(`${TAG} REFUSED — ${err.message}; nothing written\n`);
      return 1;
    }
    io.stderr(`${TAG} FAILED — ${errorClass(err)}; nothing written\n`);
    return 1;
  }

  const { importer, close } = await io.open();
  try {
    const report = await importer.run(exports, { dryRun: args.dryRun });
    io.stdout(`${JSON.stringify(report)}\n`);
    return 0;
  } catch (err) {
    io.stderr(`${TAG} FAILED — ${errorClass(err)}\n`);
    return 1;
  } finally {
    await close();
  }
}

function errorClass(err: unknown): string {
  return err instanceof Error ? err.name : "unknown error";
}
