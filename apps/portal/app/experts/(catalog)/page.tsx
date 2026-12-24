import type { Metadata } from "next";

import type { paths } from "@ds/api-client";
import { requestOrigin } from "@ds/events-storefront/server";
import { PublicList } from "@ds/listing";
import { listMetadata, readPublicList } from "@ds/listing/server";
import { PUBLIC_EXPERT_LIST, type RawQueryRecord } from "@ds/schemas";

import {
  EXPERTS_LEAD,
  EXPERTS_LIST,
  EXPERTS_PATH,
  ExpertsEmpty,
  ExpertsFrame,
  ExpertsInvite,
} from "../experts-list";

/**
 * 031 EARS-11…EARS-14 (#4828) — the experts catalogue
 * `academy.doctor.school/experts`: one list read per request, drawn by the list
 * module (050) under the settings of `experts-list.tsx`. Academy-only: the
 * doctor storefront has no such route (EARS-20).
 *
 * The page and its `loading.tsx` stand in this route group: in `experts/` the
 * skeleton would wrap `[slug]` too and send `200` before its 404 (031 design).
 */
export const dynamic = "force-dynamic";

const EXPERTS_READ = "/v1/public/experts" satisfies keyof paths;

const API_BASE = (
  process.env.API_PROXY_TARGET ?? "http://localhost:3000"
).replace(/\/$/, "");

/** EARS-10 — the address without the search, the picks and the length. */
export async function generateMetadata(): Promise<Metadata> {
  const url = new URL(EXPERTS_PATH, await requestOrigin()).href;
  const about = { title: "Эксперты", description: EXPERTS_LEAD };
  return {
    ...about,
    ...listMetadata({ path: url }),
    openGraph: { type: "website", url, ...about },
  };
}

export default async function ExpertsPage({
  searchParams,
}: {
  searchParams: Promise<RawQueryRecord>;
}) {
  const list = await readPublicList(
    PUBLIC_EXPERT_LIST,
    EXPERTS_LIST,
    { ...(await searchParams) },
    `${API_BASE}${EXPERTS_READ}`,
  );
  const total = list.read.ok ? list.read.value.listTotal : undefined;
  return (
    <ExpertsFrame total={total || undefined}>
      <PublicList settings={EXPERTS_LIST} {...list} empty={<ExpertsEmpty />} />
      {total === 0 ? null : <ExpertsInvite />}
    </ExpertsFrame>
  );
}
