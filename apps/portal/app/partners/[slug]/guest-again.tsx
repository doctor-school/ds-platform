"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

/**
 * 032 EARS-29 — «Повторить» met an ended session: the page is read again, and
 * the server answers it as a guest's.
 */
export function GuestAgain() {
  const router = useRouter();
  useEffect(() => router.refresh(), [router]);
  return null;
}
