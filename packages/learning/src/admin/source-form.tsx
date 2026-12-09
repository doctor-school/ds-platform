"use client";

import { useState } from "react";
import { Button, Input, Label, NativeSelect } from "@ds/design-system";
import {
  STREAM_PROVIDERS_WITH_CLOCK,
  TYPED_STREAM_PROVIDERS,
  type StreamProvider,
  type TypedStreamProvider,
} from "@ds/schemas";

import { ADMIN_COPY as C } from "./admin-copy";

/**
 * The 006 video-source control (provider + embed reference) of a `video` step
 * and, with `withDuration`, of an `interactive-series` part, which carries its
 * media length too (EARS-35).
 */
export function ProviderSourceForm({
  id,
  initial,
  busy,
  providerLabels,
  withDuration,
  onSave,
}: {
  id: string;
  initial: { provider: StreamProvider | null; embedRef: string | null; durationSec?: number | null } | null;
  busy: boolean;
  providerLabels: Record<StreamProvider, string>;
  /** EARS-35 — a series part's media length, in seconds. */
  withDuration?: boolean;
  onSave: (body: { provider: TypedStreamProvider; embedRef: string; durationSec?: number }) => void;
}) {
  // EARS-10 — a step video is credited from the player's own clock; a
  // provider whose embed reports none (cdnvideo, #4055) is not offered.
  // EARS-44 — `kinescope` is never typed: it is written only by a finished
  // upload handoff, so the form offers the typed providers alone.
  const offered = TYPED_STREAM_PROVIDERS.filter((p) =>
    STREAM_PROVIDERS_WITH_CLOCK.includes(p),
  );
  const silent = TYPED_STREAM_PROVIDERS.filter((p) => !offered.includes(p));
  const typed = offered.find((p) => p === initial?.provider);
  const [provider, setProvider] = useState<TypedStreamProvider>(typed ?? offered[0]!);
  // A Kinescope source's id is not a typed reference to edit: the field starts empty.
  const [embedRef, setEmbedRef] = useState(
    initial?.provider === "kinescope" ? "" : (initial?.embedRef ?? ""),
  );
  const [durationSec, setDurationSec] = useState(
    initial?.durationSec ? String(initial.durationSec) : "",
  );
  return (
    <form
      className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-end"
      onSubmit={(e) => {
        e.preventDefault();
        onSave(
          withDuration
            ? { provider, embedRef, durationSec: Number(durationSec) }
            : { provider, embedRef },
        );
      }}
    >
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={`${id}-provider`}>{C.provider}</Label>
        <NativeSelect
          id={`${id}-provider`}
          value={provider}
          onChange={(e) => setProvider(e.target.value as TypedStreamProvider)}
        >
          {offered.map((p) => (
            <option key={p} value={p}>
              {providerLabels[p]}
            </option>
          ))}
        </NativeSelect>
      </div>
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        <Label htmlFor={`${id}-embed`}>{C.embedRef}</Label>
        <Input
          id={`${id}-embed`}
          value={embedRef}
          required
          onChange={(e) => setEmbedRef(e.target.value)}
        />
      </div>
      {withDuration ? (
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`${id}-sec`}>{C.videoLength}</Label>
          <Input
            id={`${id}-sec`}
            type="number"
            min={1}
            inputMode="numeric"
            value={durationSec}
            required
            onChange={(e) => setDurationSec(e.target.value)}
          />
        </div>
      ) : null}
      <Button type="submit" size="field" variant="outline" disabled={busy}>
        {C.saveSource}
      </Button>
      {silent.length > 0 ? (
        <p className="basis-full text-sm text-muted-foreground sm:order-last">
          {C.providersWithoutClock(
            silent.map((p) => providerLabels[p]).join(", "),
          )}
        </p>
      ) : null}
    </form>
  );
}
