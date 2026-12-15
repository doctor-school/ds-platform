import type { ReactNode } from "react";
import { LessonPodcastProvider } from "@ds/learning/ui";

/** 024 EARS-16 — the lesson's podcast plays on while the step page under it changes. */
export default function DoctorStepsLayout({ children }: { children: ReactNode }) {
  return <LessonPodcastProvider>{children}</LessonPodcastProvider>;
}
