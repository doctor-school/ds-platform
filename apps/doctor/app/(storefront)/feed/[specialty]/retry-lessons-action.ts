"use server";

import type { ReactNode } from "react";
import { headers } from "next/headers";
import { SpecialtyCodeSchema } from "@ds/schemas";

import { SpecialtyFeedLessonsBody } from "@/components/specialty-feed-lessons-block";
import { fetchSpecialtyFeedLessons } from "@/lib/specialty-feed";

/**
 * 018 EARS-6 (#1501) — «Повторить» in the failed lessons block
 * re-runs only that block's read and answers that block's body alone, as the
 * adjacent-areas block's retry does (LD-7). The code crosses the wire from the
 * browser, so it is parsed before any read.
 */
export async function retryDoctorLessonsBlock(
  specialtyCode: string,
): Promise<ReactNode> {
  const code = SpecialtyCodeSchema.parse(specialtyCode);
  return SpecialtyFeedLessonsBody({
    specialtyCode: code,
    read: await fetchSpecialtyFeedLessons(code, await headers()),
    retry: retryDoctorLessonsBlock,
  });
}
