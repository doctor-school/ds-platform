"use server";

import type { ReactNode } from "react";
import { headers } from "next/headers";
import { SpecialtyCodeSchema } from "@ds/schemas";

import { SpecialtyFeedSchoolsList } from "@/components/specialty-feed-schools-block";
import { fetchSpecialtyFeedSchools } from "@/lib/specialty-feed";

/**
 * 018 EARS-5 (#1500) — «Повторить» in the failed schools-and-courses block
 * re-runs only that block's read and answers that block's body alone, as the
 * adjacent-areas block's retry does (LD-7). The code crosses the wire from the
 * browser, so it is parsed before any read.
 */
export async function retryDoctorSchoolsBlock(
  specialtyCode: string,
): Promise<ReactNode> {
  const code = SpecialtyCodeSchema.parse(specialtyCode);
  return SpecialtyFeedSchoolsList({
    specialtyCode: code,
    read: await fetchSpecialtyFeedSchools(code, await headers()),
    retry: retryDoctorSchoolsBlock,
  });
}
