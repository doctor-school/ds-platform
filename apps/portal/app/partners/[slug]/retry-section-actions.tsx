"use server";

import { headers } from "next/headers";
import type { ReactNode } from "react";
import { retryOrganisationEvents } from "@ds/events-storefront/organisation-events";
import { type RawQueryRecord, forwardedSessionFrom } from "@ds/schemas";
import { z } from "zod";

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
 * it is parsed; what only a signed-in visitor may see is refused by its read,
 * and the page is then opened again as a guest's (EARS-29).
 */

const InputSchema = z.object({
  slug: z.string().min(1).max(200),
  raw: z.record(
    z.string(),
    z.union([z.string(), z.array(z.string())]).optional(),
  ),
});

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
  const session = forwardedSessionFrom(await headers());
  const read = await readPart(ALL_EXPERTS, input, session);
  if (read === "guest") return <GuestAgain />;
  return retriedPart({
    ...input,
    part: ALL_EXPERTS,
    read,
    retry: retryAllExperts.bind(null, input.slug, input.raw),
  });
}

export async function retryEvents(
  slug: string,
  raw: RawQueryRecord,
): Promise<ReactNode> {
  const input = InputSchema.parse({ slug, raw });
  return retryOrganisationEvents({
    ...eventsProps(input),
    retry: retryEvents.bind(null, input.slug, input.raw),
    guest: <GuestAgain />,
  });
}
