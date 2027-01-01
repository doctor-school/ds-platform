"use client";

import {
  useEffect,
  useId,
  useRef,
  useState,
  type ComponentProps,
  type KeyboardEvent,
} from "react";
import { useTranslations } from "next-intl";
import { Alert, Button } from "@ds/design-system";
import type { EventAdminDetail, KinescopeIngest } from "@ds/schemas";
import {
  kinescopeBlock,
  readStreamIngest,
  type KinescopeBlock,
} from "@/lib/kinescope-broadcast";
import type { KinescopeBroadcastCard } from "@/lib/use-kinescope-broadcast";

/**
 * 007 EARS-29…EARS-31 (007 design, «The stream card») — what stands in place of the
 * reference field while Kinescope is chosen: the state of the broadcast, its one
 * action, and the server and the key for the studio. Nobody types anything here.
 */
export function KinescopeBroadcastBlock({
  detail,
  card,
  onCreate,
  onCheck,
}: {
  detail: EventAdminDetail;
  card: KinescopeBroadcastCard;
  onCreate: () => void;
  onCheck: () => void;
}) {
  const t = useTranslations("events.kinescope");
  const providers = useTranslations("events.providers");
  const common = useTranslations("common");
  const labelId = useId();
  const { read, pending } = card;
  if (!read)
    return card.failed ? (
      <Alert variant="warn" data-testid="kinescope-read-failed">
        <div className="flex flex-col gap-2">
          <span>{t("readFailed")}</span>
          <div>
            <PressButton
              size="sm"
              variant="outline"
              onClick={() => void card.refresh()}
            >
              {t("key.again")}
            </PressButton>
          </div>
        </div>
      </Alert>
    ) : (
      <p className="text-sm text-muted-foreground">{common("loading")}</p>
    );

  const stream = detail.streamConfig?.provider;
  const known = kinescopeBlock(read.broadcast, stream === "kinescope");
  // The answer to this tab's own press is on its way, whatever the record said before.
  const block: KinescopeBlock = pending === "create" ? "creating" : known;
  const replaces =
    (block === "none" || block === "failed") &&
    (detail.state === "draft" || detail.state === "published") &&
    stream !== undefined &&
    stream !== "kinescope";
  const reason = read.broadcast?.failureReason;

  return (
    <section
      aria-labelledby={labelId}
      className="flex flex-col gap-3"
      data-testid="kinescope-block"
      data-state={block}
    >
      <h3 id={labelId} className="text-sm font-medium">
        {t("label")}
      </h3>
      {block === "failed" ? (
        <Alert variant="warn" data-testid="kinescope-failure">
          {reason ? t(`failure.${reason}`) : null}
        </Alert>
      ) : (
        <p role="status" className="text-sm" data-testid="kinescope-status">
          {t(block === "ready-other" ? "ready" : block)}
        </p>
      )}
      {replaces ? (
        <p
          className="text-sm text-muted-foreground"
          data-testid="kinescope-becomes-stream"
        >
          {t("becomesStream", { provider: providers(stream) })}
        </p>
      ) : null}
      {block === "none" || block === "failed" || block === "creating" ? (
        <div>
          <PressButton
            loading={block === "creating"}
            data-testid="kinescope-create"
            onClick={onCreate}
          >
            {t(block === "failed" ? "repeat" : "create")}
          </PressButton>
        </div>
      ) : null}
      {block === "unknown" ? (
        <div>
          <PressButton
            variant="outline"
            loading={pending === "check"}
            data-testid="kinescope-check"
            onClick={onCheck}
          >
            {t("check")}
          </PressButton>
        </div>
      ) : null}
      {block === "ready" || block === "ready-other" ? (
        <StreamKey eventId={detail.id} />
      ) : null}
    </section>
  );
}

/**
 * EARS-31 — the server and the stream key live in the state of this component and
 * nowhere else: they go when the block is closed, another provider is chosen or the
 * page is left, the browser's own copy of a left page included.
 */
function StreamKey({ eventId }: { eventId: string }) {
  const t = useTranslations("events.kinescope.key");
  const [ingest, setIngest] = useState<KinescopeIngest | null>(null);
  const [problem, setProblem] = useState<"unavailable" | "refused" | null>(
    null,
  );
  const [loading, setLoading] = useState(false);
  /** Rises when the block must not take the answer of an earlier press. */
  const asked = useRef(0);

  useEffect(() => {
    const hide = () => {
      asked.current += 1;
      setLoading(false);
      setIngest(null);
    };
    window.addEventListener("pagehide", hide);
    return () => {
      asked.current += 1;
      window.removeEventListener("pagehide", hide);
    };
  }, []);

  async function show() {
    const press = (asked.current += 1);
    setLoading(true);
    setProblem(null);
    const answer = await readStreamIngest(eventId);
    if (press !== asked.current) return;
    setLoading(false);
    if (answer.kind === "shown") setIngest(answer.ingest);
    else setProblem(answer.kind);
  }

  if (!ingest)
    return (
      <div className="flex flex-col gap-3">
        {problem ? (
          <Alert
            variant="warn"
            role="alert"
            data-testid="kinescope-key-problem"
          >
            {t(problem)}
          </Alert>
        ) : null}
        <div>
          <PressButton
            variant="outline"
            loading={loading}
            data-testid="kinescope-key-show"
            onClick={() => void show()}
          >
            {t(problem ? "again" : "show")}
          </PressButton>
        </div>
      </div>
    );
  return (
    <div className="flex flex-col gap-3" data-testid="kinescope-key">
      <SecretValue label={t("server")} value={ingest.server} id="server" />
      <SecretValue label={t("streamKey")} value={ingest.streamKey} id="key" />
      <p className="text-sm font-bold">{t("warning")}</p>
      <div>
        <PressButton
          variant="outline"
          data-testid="kinescope-key-hide"
          onClick={() => setIngest(null)}
        >
          {t("hide")}
        </PressButton>
      </div>
    </div>
  );
}

/** Text and not a field: a browser keeps what stands in the fields of a page. */
function SecretValue({
  id,
  label,
  value,
}: {
  id: string;
  label: string;
  value: string;
}) {
  const t = useTranslations("events.kinescope.key");
  const labelId = useId();
  const [copy, setCopy] = useState<"copied" | "copyFailed" | null>(null);
  return (
    <div role="group" aria-labelledby={labelId} className="flex flex-col gap-2">
      <span id={labelId} className="text-sm font-medium">
        {label}
      </span>
      <div className="flex flex-wrap items-center gap-3">
        <code
          className="min-w-0 select-all break-all rounded-md bg-muted px-3 py-2 font-mono text-sm text-primary-action"
          data-testid={`kinescope-${id}-value`}
        >
          {value}
        </code>
        <PressButton
          size="sm"
          variant="outline"
          aria-describedby={labelId}
          data-testid={`kinescope-${id}-copy`}
          onClick={() => {
            navigator.clipboard.writeText(value).then(
              () => setCopy("copied"),
              () => setCopy("copyFailed"),
            );
          }}
        >
          {t(copy ?? "copy")}
        </PressButton>
      </div>
    </div>
  );
}

/**
 * A button inside the form that is not its submit. An Enter held down presses it
 * once: its repeats must not land on the button that takes its place.
 */
function PressButton(props: ComponentProps<typeof Button>) {
  return (
    <Button
      type="button"
      onKeyDown={(event: KeyboardEvent<HTMLButtonElement>) => {
        if (event.repeat) event.preventDefault();
      }}
      {...props}
    />
  );
}
