import { inspect } from "node:util";
import * as Sentry from "@sentry/node";
import { vi } from "vitest";
import type pg from "pg";

/** Named as the error ioredis raises for a Redis error reply. */
class ReplyError extends Error {}

/** What ioredis rejects with: the reply, and the command with its arguments. */
export function redisRefusal(...args: string[]): Error {
  return Object.assign(new ReplyError(`MISCONF cannot write ${args.join()}`), {
    command: { name: "eval", args: ["script", "1", "key", ...args, "86400"] },
  });
}

/**
 * Run one request; what it wrote to the log and gave the error tracker. The
 * calling file mocks `captureException` of `@sentry/node`.
 */
export async function observed<T>(run: () => Promise<T>) {
  const captured = vi.mocked(Sentry.captureException);
  captured.mockClear();
  const written: string[] = [];
  const spies = [process.stdout, process.stderr].map((stream) =>
    vi.spyOn(stream, "write").mockImplementation((chunk) => {
      written.push(String(chunk));
      return true;
    }),
  );
  let res: T;
  try {
    res = await run();
  } finally {
    spies.forEach((spy) => spy.mockRestore());
  }
  const errors = captured.mock.calls.map(([error]) =>
    inspect(error, { depth: Infinity, showHidden: true }),
  );
  return { res, errors, log: written.join("") };
}

/**
 * Make Postgres refuse the insert into `table` whose `column` expression equals
 * `value`, with the row in the message and the detail, for the time of `run`.
 */
export async function withRefusedInsert<T>(
  pool: pg.Pool,
  { table, column, value }: { table: string; column: string; value: string },
  run: () => Promise<T>,
): Promise<T> {
  const name = `refused_insert_${table}`;
  await pool.query(`
    CREATE OR REPLACE FUNCTION ${name}() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF ${column} = '${value}' THEN
        RAISE EXCEPTION 'forced on %', NEW USING DETAIL = NEW::text, ERRCODE = '23514', CONSTRAINT = 'forced_check';
      END IF;
      RETURN NEW;
    END $$;
    CREATE OR REPLACE TRIGGER ${name} BEFORE INSERT ON ${table}
      FOR EACH ROW EXECUTE FUNCTION ${name}();`);
  try {
    return await run();
  } finally {
    await pool.query(
      `DROP TRIGGER ${name} ON ${table}; DROP FUNCTION ${name}();`,
    );
  }
}
