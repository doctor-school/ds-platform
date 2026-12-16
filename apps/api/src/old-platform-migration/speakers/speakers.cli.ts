import { failureClass } from "../people/people-writer.js";
import { SpeakersRefusal } from "./speaker-records.js";
import type { SpeakersReport } from "./speakers-report.js";
import type { SpeakersRunOptions } from "./speakers.service.js";

const USAGE =
  "usage: old-platform:speakers [--raw-prefix <prefix>] [--dry-run]";
const TAG = "[old-platform:speakers]";
const PREFIX = /^[a-z_][a-z0-9_]*$/;

/** `--raw-prefix <v>` or `--raw-prefix=<v>`; pnpm's `--` is ignored. */
export function parseSpeakersArgs(argv: readonly string[]): SpeakersRunOptions {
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
        throw new Error(USAGE);
    } else throw new Error(USAGE);
  }
  return { rawPrefix: rawPrefix ?? "raw_", dryRun };
}

export interface SpeakersCliIo {
  readonly open: () => Promise<{
    speakers: { run(o: SpeakersRunOptions): Promise<SpeakersReport> };
    close: () => Promise<void>;
  }>;
  readonly stdout: (s: string) => void;
  readonly stderr: (s: string) => void;
}

/**
 * #4611 — the operator entry's logic: parse, open the application context, run
 * once. Exit 0 with one JSON report line on stdout; 1 with a reason on stderr
 * when nothing was written. A refusal prints its message; any other failure
 * prints the error class and the driver code only — a driver message can echo
 * a value.
 */
export async function runSpeakersCli(
  argv: readonly string[],
  io: SpeakersCliIo,
): Promise<number> {
  let options: SpeakersRunOptions;
  try {
    options = parseSpeakersArgs(argv);
  } catch (err) {
    io.stderr(`${TAG} ${(err as Error).message}\n`);
    return 1;
  }
  const { speakers, close } = await io.open();
  try {
    io.stdout(`${JSON.stringify(await speakers.run(options))}\n`);
    return 0;
  } catch (err) {
    io.stderr(
      err instanceof SpeakersRefusal
        ? `${TAG} REFUSED — ${err.message}; nothing written\n`
        : `${TAG} FAILED — ${failureClass(err)}; nothing written\n`,
    );
    return 1;
  } finally {
    await close();
  }
}
