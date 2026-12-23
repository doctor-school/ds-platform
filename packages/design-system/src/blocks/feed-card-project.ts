import type { PublicProjectCatalogItem } from "@ds/schemas";

/*
 * The project variant's data of `<FeedCard>` (030 EARS-11) — plain functions
 * outside the `"use client"` card module, so a server component (the Academy
 * home block, the `/projects` page) can map a catalog item to the card object
 * on the server and pass the result to the client card.
 */

/**
 * The project card (030 EARS-11): one catalog item of `GET /v1/public/projects`
 * as the card draws it. `outputs` are the kind titles in result order;
 * `partnerName` is the investor's name, `null` without one.
 */
export interface FeedProjectCardData {
  kind: "project";
  href: string;
  title: string;
  description: string | null;
  coverUrl: string | null;
  stage: "running" | "soon" | "completed";
  stageNote: string | null;
  outputs: readonly string[];
  partnerName: string | null;
}

/**
 * 030 EARS-11 — a catalog item as the project card, linking to `/projects/{slug}`.
 * `partner: false` leaves the partner line out: on a partner's own page it says
 * nothing new (032 EARS-17).
 */
export function projectFeedCard(
  item: PublicProjectCatalogItem,
  { partner = true }: { partner?: boolean } = {},
): FeedProjectCardData {
  return {
    kind: "project",
    href: `/projects/${item.slug}`,
    title: item.title,
    description: item.description,
    coverUrl: item.coverUrl,
    stage: item.stage,
    stageNote: item.stageNote,
    outputs: item.outputs,
    partnerName: partner ? (item.investor?.title ?? null) : null,
  };
}

/**
 * The two-letter emblem of a title (canvas `emblemOf`): letters only, the
 * first upper-case and the second lower-case; «··» for a title with no letter.
 */
export function projectEmblem(title: string): string {
  const letters = title.replace(/[^А-Яа-яЁёA-Za-z]/g, "");
  return letters
    ? letters.charAt(0).toUpperCase() + letters.charAt(1).toLowerCase()
    : "··";
}
