"use client";

import { Authenticated } from "@refinedev/core";
import { useTranslations } from "next-intl";
import { AppShell } from "@/components/app-shell";
import { BackToList } from "@/components/back-to-list";
import { ProjectOrderList } from "@/components/project-order-list";

/**
 * «Порядок показа» (030 EARS-5) — entered from the project list. A literal
 * segment, so it wins over `/projects/[id]` (and `order` is a reserved project
 * slug on the API side).
 */
export default function ProjectOrderPage() {
  const t = useTranslations();
  return (
    <Authenticated key="projects-order" redirectOnFail="/login">
      <AppShell>
        <div className="flex flex-col gap-4">
          <BackToList href="/projects" label={t("projects.backToList")} />
          <ProjectOrderList />
        </div>
      </AppShell>
    </Authenticated>
  );
}
