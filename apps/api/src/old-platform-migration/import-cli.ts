import { ImportRefusal, type ImportOptions } from "./import-run.js";
import { failureClass } from "./people/people-writer.js";

const PREFIX = /^[a-z_][a-z0-9_]*$/;

/** `--raw-prefix <v>` or `--raw-prefix=<v>`, `--dry-run`; pnpm's `--` is ignored. */
export function parseImportArgs(
  command: string,
  argv: readonly string[],
): ImportOptions {
  const usage = `usage: ${command} [--raw-prefix <prefix>] [--dry-run]`;
  const flag = "--raw-prefix";
  let rawPrefix: string | undefined;
  let dryRun = false;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!;
    if (arg === "--") continue;
    if (arg === "--dry-run") dryRun = true;
    else if (
      rawPrefix === undefined &&
      (arg === flag || arg.startsWith(`${flag}=`))
    ) {
      rawPrefix = arg === flag ? argv[(i += 1)] : arg.slice(flag.length + 1);
      if (rawPrefix === undefined || !PREFIX.test(rawPrefix))
        throw new Error(usage);
    } else throw new Error(usage);
  }
  return { rawPrefix: rawPrefix ?? "raw_", dryRun };
}

/** Opens the application context of an import. */
export type OpenImport<O extends ImportOptions = ImportOptions> =
  () => Promise<{
    run: (o: O) => Promise<object>;
    close: () => Promise<void>;
  }>;

/** Reads the arguments of an import that takes more than the common ones; throws its usage line. */
export type ParseImport<O extends ImportOptions> = (
  argv: readonly string[],
) => O;

export interface ImportCliIo<O extends ImportOptions = ImportOptions> {
  readonly open: OpenImport<O>;
  readonly stdout: (s: string) => void;
  readonly stderr: (s: string) => void;
}

/**
 * The logic of an operator entry: parse, open the application context, run
 * once. Exit 0 with one JSON report line on stdout; 1 with a reason on stderr
 * when nothing was written. A refusal prints its message; any other failure
 * prints the error class and the driver code only — a driver message can echo
 * a value.
 */
export async function runImportCli<O extends ImportOptions = ImportOptions>(
  command: string,
  argv: readonly string[],
  io: ImportCliIo<O>,
  parse?: ParseImport<O>,
): Promise<number> {
  let options: O;
  try {
    options = parse?.(argv) ?? (parseImportArgs(command, argv) as O);
  } catch (err) {
    io.stderr(`[${command}] ${(err as Error).message}\n`);
    return 1;
  }
  const { run, close } = await io.open();
  try {
    io.stdout(`${JSON.stringify(await run(options))}\n`);
    return 0;
  } catch (err) {
    io.stderr(
      err instanceof ImportRefusal
        ? `[${command}] REFUSED — ${err.message}; nothing written\n`
        : `[${command}] FAILED — ${failureClass(err)}; nothing written\n`,
    );
    return 1;
  } finally {
    await close();
  }
}

/** The process of an operator entry (`*.main.ts`). */
export function runImportProcess<O extends ImportOptions = ImportOptions>(
  command: string,
  open: OpenImport<O>,
  parse?: ParseImport<O>,
): void {
  // Stdout is the operator's machine contract: it carries the report line only.
  const writeReport = process.stdout.write.bind(process.stdout);
  process.stdout.write = process.stderr.write.bind(
    process.stderr,
  ) as typeof process.stdout.write;

  // The exit CODE is set, never forced with `process.exit()`: the Nest context
  // and the pg pool are still closing their handles when the run resolves.
  void runImportCli(
    command,
    process.argv.slice(2),
    {
      open,
      stdout: (s) => void writeReport(s),
      stderr: (s) => void process.stderr.write(s),
    },
    parse,
  ).then(
    (code) => {
      process.exitCode = code;
    },
    () => {
      process.stderr.write(`[${command}] FAILED\n`);
      process.exitCode = 1;
    },
  );
}
