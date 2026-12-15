import { DrizzleQueryError } from "drizzle-orm";

/** SQLSTATE, told from a system code such as `EPIPE` by its digit. */
const SQLSTATE = /^(?=.*\d)[0-9A-Z]{5}$/;

/**
 * An email, or a phone: 10 to 15 digits, with or without separators. A Zitadel
 * user id is 18 digits, names no one outside the platform, and stays.
 */
const IDENTIFIER = /@|%40|(?<!\d)\+?\d(?:[\s().-]{0,2}\d){9,14}(?!\d)/i;

interface Link {
  code?: unknown;
  constraint?: unknown;
  cause?: unknown;
}

/**
 * A failed account sync as one log line (003 EARS-19). A database error's
 * message carries the statement's parameters, so of it only the name, the code
 * and the constraint are told; any other message is kept unless it holds an
 * identifier (a JSON parse error quotes the answer it could not read).
 */
export function describeSyncFailure(err: unknown): string {
  const chain: unknown[] = [];
  for (let e = err; e != null && chain.length < 5; e = (e as Link).cause)
    chain.push(e);

  const text = (key: "code" | "constraint") =>
    chain.map((e) => (e as Link)[key]).find((v) => typeof v === "string");
  const code = text("code");
  const query = chain.find((e) => e instanceof DrizzleQueryError);
  if (query || (code && SQLSTATE.test(code))) {
    return [nameOf(query ?? err), code, text("constraint")]
      .filter(Boolean)
      .join(" ");
  }

  const message = err instanceof Error ? err.message : String(err);
  return IDENTIFIER.test(message) ? nameOf(err) : message;
}

function nameOf(err: unknown): string {
  return err instanceof Error ? err.constructor.name : typeof err;
}
