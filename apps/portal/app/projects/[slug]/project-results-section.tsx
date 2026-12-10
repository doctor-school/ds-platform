"use client";

import * as React from "react";

import type { paths } from "@ds/api-client";
import {
  ProjectResults,
  type ProjectResultsState,
} from "@ds/design-system/blocks";
import { PublicProjectResultListSchema } from "@ds/schemas";

/** Relative on purpose: the browser reads it through the portal's `/v1/*` rewrite. */
const RESULTS_PATH =
  "/v1/public/projects/{idOrSlug}/results" satisfies keyof paths;

/**
 * 030 EARS-14 (#3507) — the «Результаты» block over its OWN read: the block
 * shows its loading state, then the results; a failed read is the block's
 * error state, and «Повторить» re-runs this read alone, so the rest of the
 * page keeps working.
 */
export function ProjectResultsSection({
  slug,
  planned,
}: {
  slug: string;
  planned: boolean;
}) {
  const [state, setState] = React.useState<ProjectResultsState>({
    kind: "loading",
  });
  const [attempt, setAttempt] = React.useState(0);

  React.useEffect(() => {
    let live = true;
    setState({ kind: "loading" });
    fetch(RESULTS_PATH.replace("{idOrSlug}", encodeURIComponent(slug)), {
      headers: { accept: "application/json" },
      cache: "no-store",
    })
      .then(async (res) => {
        if (!res.ok) throw new Error(`results read failed: ${res.status}`);
        return PublicProjectResultListSchema.parse(await res.json());
      })
      .then(
        (list) => {
          if (live) setState({ kind: "ready", results: list.data });
        },
        () => {
          if (live) setState({ kind: "error" });
        },
      );
    return () => {
      live = false;
    };
  }, [slug, attempt]);

  return (
    <ProjectResults
      state={state}
      planned={planned}
      onRetry={() => setAttempt((n) => n + 1)}
    />
  );
}
