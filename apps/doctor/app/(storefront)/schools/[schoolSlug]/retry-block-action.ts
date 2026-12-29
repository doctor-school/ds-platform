"use server";

import type { ReactNode } from "react";
import {
  renderSchoolEventsBlock,
  type SchoolEventsRetryInput,
} from "@ds/learning/ui";

import { DOCTOR_SCHOOL_EVENTS } from "../../../../lib/learning.host-config";

/** 023 EARS-15 — «Повторить» of the school's events section. */
export async function retrySchoolEventsBlock(
  input: SchoolEventsRetryInput,
): Promise<ReactNode> {
  return renderSchoolEventsBlock(DOCTOR_SCHOOL_EVENTS, retrySchoolEventsBlock, input);
}
