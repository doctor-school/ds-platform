"use server";

import type { ReactNode } from "react";
import type { RawQueryRecord } from "@ds/schemas";
import { retryExpertBroadcasts } from "@ds/events-storefront/expert-broadcasts";
import { z } from "zod";

import { broadcastsProps } from "./expert-broadcasts-props";
import { retriedProjects } from "./expert-projects-section";

/**
 * 031 EARS-8 (#4827) — «Повторить» of one section of the expert page reads that
 * section again and answers it alone. The input comes from the browser, so it is
 * parsed; the reads are the public ones of the page.
 */

const SlugSchema = z.string().min(1).max(200);
const RawSchema = z.record(
  z.string(),
  z.union([z.string(), z.array(z.string())]).optional(),
);

export async function retryBroadcasts(
  slug: string,
  raw: RawQueryRecord,
): Promise<ReactNode> {
  const input = { slug: SlugSchema.parse(slug), raw: RawSchema.parse(raw) };
  return retryExpertBroadcasts({
    ...broadcastsProps(input),
    retry: retryBroadcasts.bind(null, input.slug, input.raw),
  });
}

export async function retryProjects(slug: string): Promise<ReactNode> {
  const known = SlugSchema.parse(slug);
  return retriedProjects({
    slug: known,
    retry: retryProjects.bind(null, known),
  });
}
