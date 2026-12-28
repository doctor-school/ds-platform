"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useCustom } from "@refinedev/core";
import type { OrganisationSimilarList } from "@ds/schemas";
import { organisationsUrl } from "@/providers/data-provider";
import { similarOrganisationsUrl } from "@/lib/organisation-similar";
import { createSearchDebouncer } from "@/lib/server-combobox";
import { SERVER_COMBOBOX_DEBOUNCE_MS } from "@/lib/use-server-combobox";

const NONE: OrganisationSimilarList["data"] = [];

/**
 * The read behind the duplicate hint (032 EARS-10). `ask` is called when the
 * title or the website loses focus; leaving one field for the other is one read.
 *
 * The answer belongs to the exact values it was asked for (they are its query
 * key), and is shown only while the form still holds them: a late answer to an
 * older value is never drawn. Refine keeps the previous answer as a placeholder
 * while the next one is awaited; it is not an answer about these values, so it is
 * dropped. A failed read leaves no hint and no message, since
 * the save does not depend on it.
 */
export function useSimilarOrganisations(
  fields: { title: string; websiteUrl: string },
  { enabled }: { enabled: boolean },
): { matches: OrganisationSimilarList["data"]; ask: () => void } {
  const current = enabled ? similarOrganisationsUrl(fields) : null;
  const currentRef = useRef(current);
  useEffect(() => {
    currentRef.current = current;
  }, [current]);

  const [asked, setAsked] = useState<string | null>(null);
  const debouncer = useMemo(
    () => createSearchDebouncer(SERVER_COMBOBOX_DEBOUNCE_MS),
    [],
  );
  useEffect(() => () => debouncer.cancel(), [debouncer]);
  const ask = useCallback(
    () => debouncer.schedule(() => setAsked(currentRef.current)),
    [debouncer],
  );

  const answers = asked !== null && asked === current;
  const { query } = useCustom<OrganisationSimilarList>({
    url: asked ?? organisationsUrl.similar({}),
    method: "get",
    queryOptions: { enabled: answers },
    errorNotification: false,
  });
  const matches =
    answers && !query.isPlaceholderData ? query.data?.data.data : undefined;
  return { matches: matches ?? NONE, ask };
}
