"use server";

import type { ReactNode } from "react";
import { retryOrganisationEvents } from "@ds/events-storefront/organisation-events";
import type { ForwardedSession, RawQueryRecord } from "@ds/schemas";
import { z } from "zod";

import { confirmedSession } from "../confirmed-session";
import { GuestAgain } from "./guest-again";
import {
  ALL_EXPERTS,
  PROJECTS,
  PROJECT_EXPERTS,
  eventsProps,
  readPart,
  retriedPart,
} from "./partner-sections";

/**
 * 032 EARS-18 (#5006) — «Повторить» of one section of the partner page reads
 * that section again and answers it alone. The input comes from the browser, so
 * it is parsed; a section for signed-in visitors is read only with a confirmed
 * session, and otherwise the page is opened again as a guest's (EARS-29).
 */

const InputSchema = z.object({
  slug: z.string().min(1).max(200),
  raw: z.record(
    z.string(),
    z.union([z.string(), z.array(z.string())]).optional(),
  ),
});

async function forSignedIn(
  answer: (session: ForwardedSession) => Promise<ReactNode>,
): Promise<ReactNode> {
  const session = await confirmedSession();
  return session ? answer(session) : <GuestAgain />;
}

export async function retryProjects(
  slug: string,
  raw: RawQueryRecord,
): Promise<ReactNode> {
  const input = InputSchema.parse({ slug, raw });
  const read = await readPart(PROJECTS, input);
  return retriedPart({
    ...input,
    part: PROJECTS,
    read: read === "guest" ? { ok: false } : read,
    retry: retryProjects.bind(null, input.slug, input.raw),
  });
}

export async function retryProjectExperts(
  slug: string,
  raw: RawQueryRecord,
): Promise<ReactNode> {
  const input = InputSchema.parse({ slug, raw });
  const read = await readPart(PROJECT_EXPERTS, input);
  return retriedPart({
    ...input,
    part: PROJECT_EXPERTS,
    read: read === "guest" ? { ok: false } : read,
    retry: retryProjectExperts.bind(null, input.slug, input.raw),
  });
}

export async function retryAllExperts(
  slug: string,
  raw: RawQueryRecord,
): Promise<ReactNode> {
  const input = InputSchema.parse({ slug, raw });
  return forSignedIn(async (session) => {
    const read = await readPart(ALL_EXPERTS, input, session);
    if (read === "guest") return <GuestAgain />;
    return retriedPart({
      ...input,
      part: ALL_EXPERTS,
      read,
      retry: retryAllExperts.bind(null, input.slug, input.raw),
    });
  });
}

export async function retryEvents(
  slug: string,
  raw: RawQueryRecord,
): Promise<ReactNode> {
  const input = InputSchema.parse({ slug, raw });
  return forSignedIn(() =>
    retryOrganisationEvents({
      ...eventsProps(input),
      retry: retryEvents.bind(null, input.slug, input.raw),
      guest: <GuestAgain />,
    }),
  );
}
