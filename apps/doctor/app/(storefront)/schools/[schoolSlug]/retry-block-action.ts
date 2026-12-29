"use server";

import type { ReactNode } from "react";
import {
  renderSchoolEventsBlock,
  type SchoolEventsRetryInput,
} from "@ds/learning/ui";

import { DOCTOR_EVENTS_STOREFRONT } from "../../../../lib/events-storefront.host-config";

/** 023 EARS-15 — «Повторить» of the school's events section. */
export async function retrySchoolEventsBlock(
  input: SchoolEventsRetryInput,
): Promise<ReactNode> {
  return renderSchoolEventsBlock(
    DOCTOR_EVENTS_STOREFRONT,
    retrySchoolEventsBlock,
    input,
  );
}
