import NextLink from "next/link";
import { ActionPlate } from "@ds/design-system/blocks";
import { Button } from "@ds/design-system/button";
import { PublicExpertListSchema } from "@ds/schemas";

const API_BASE = (
  process.env.API_PROXY_TARGET ?? "http://localhost:3000"
).replace(/\/$/, "");

/**
 * An option of the list's facet «Проект» means that a public project has a
 * published expert. A failed read says no: the shorter text stays true.
 */
async function anyExpertHasProject(): Promise<boolean> {
  try {
    const res = await fetch(`${API_BASE}/v1/public/experts?limit=1`, {
      headers: { accept: "application/json" },
      cache: "no-store",
    });
    if (!res.ok) return false;
    const { facets } = PublicExpertListSchema.parse(await res.json());
    return facets.project.length > 0;
  } catch {
    return false;
  }
}

/** 031 EARS-9 — the closing block of an expert page, on a site with a catalogue. */
export async function ExpertClosing({ catalogue }: { catalogue: string }) {
  return (
    <ActionPlate
      title="Кто ещё стоит за Doctor.School"
      text={
        (await anyExpertHasProject())
          ? "Другие эксперты Академии, их эфиры и проекты."
          : "Другие эксперты Академии и их эфиры."
      }
    >
      <Button asChild variant="outline">
        <NextLink href={catalogue}>Все эксперты</NextLink>
      </Button>
    </ActionPlate>
  );
}
