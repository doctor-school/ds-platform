"use client";

import type { ReactNode } from "react";
import { useTranslations } from "next-intl";
import { Alert, Link } from "@ds/design-system";
import type { EventAdminDetail } from "@ds/schemas";
import { formatAdminEventTime } from "@/lib/event-time";

/**
 * The event's data where its state allows no edit (007 EARS-25, #1720): the
 * reason, then the same fields the form would show, as text. The composition is
 * the one of the cancellation panel.
 */
export function EventFacts({ detail }: { detail: EventAdminDetail }) {
  const t = useTranslations();
  const yesNo = (value: boolean) => t(value ? "common.yes" : "common.no");
  return (
    <div className="flex flex-col gap-4" data-testid="event-read-only">
      <Alert variant="info" role="note">
        {t(`events.readOnly.${detail.state}`)}
      </Alert>
      <dl className="grid grid-cols-1 gap-x-6 gap-y-3 text-sm sm:grid-cols-3">
        <Fact label={t("events.fields.title")} wide>
          {detail.title}
        </Fact>
        <Fact label={t("events.fields.school")}>{detail.school}</Fact>
        <Fact label={t("events.columns.startsAt")}>
          {formatAdminEventTime(detail)}
        </Fact>
        <Fact label={t("events.fields.durationMin")}>
          {String(detail.durationMin)}
        </Fact>
        <Fact label={t("events.fields.kind")}>{detail.kind.title}</Fact>
        <Fact label={t("events.fields.participationFormat")}>
          {t(`events.participationFormats.${detail.participationFormat}`)}
        </Fact>
        {detail.participationFormat === "online" ? null : (
          <Fact label={t("events.city.label")}>{detail.venueCity}</Fact>
        )}
        <Fact label={t("events.fields.audience")}>
          {t(`events.audiences.${detail.audience}`)}
        </Fact>
        <Fact label={t("events.fields.venue")}>{detail.venue}</Fact>
        {detail.audience === "doctors" ? (
          <Fact label={t("events.specialties.label")} wide>
            {detail.specialtyLinks.length > 0 ? (
              <ol data-testid="event-facts-specialties">
                {detail.specialtyLinks.map((link) => (
                  <li key={link.specialtyId}>
                    {link.name}
                    {link.isPrimary && detail.specialtyLinks.length > 1
                      ? ` (${t("events.specialties.primaryInline")})`
                      : ""}
                  </li>
                ))}
              </ol>
            ) : null}
          </Fact>
        ) : (
          <Fact label={t("events.fields.forWhom")} wide>
            {detail.specialties.join(", ")}
          </Fact>
        )}
        <Fact label={t("events.fields.description")} wide>
          {detail.description}
        </Fact>
        <Fact label={t("events.fields.hideSignUpCount")}>
          {yesNo(detail.hideSignUpCount)}
        </Fact>
        <Fact label={t("events.fields.showPresenceCount")}>
          {yesNo(detail.showPresenceCount)}
        </Fact>
        <Fact label={t("events.fields.programPdf")} wide>
          {detail.programPdfUrl ? (
            <Link asChild>
              <a href={detail.programPdfUrl} target="_blank" rel="noreferrer">
                {detail.programPdfRef}
              </a>
            </Link>
          ) : null}
        </Fact>
      </dl>
    </div>
  );
}

/**
 * The stream config where the state allows no change of it (007 EARS-3). Of Kinescope
 * only the provider is named: its reference was typed by nobody, and the key is never
 * here (EARS-31). `finished` — its broadcast is over (EARS-33).
 */
export function StreamFacts({
  detail,
  finished,
}: {
  detail: EventAdminDetail;
  finished: boolean;
}) {
  const t = useTranslations();
  const stream = detail.streamConfig;
  const kinescope = stream?.provider === "kinescope";
  return (
    <div className="flex flex-col gap-4" data-testid="stream-read-only">
      <Alert variant="info" role="note">
        {t(`events.readOnly.stream.${detail.state}`)}
      </Alert>
      <dl className="grid grid-cols-1 gap-x-6 gap-y-3 text-sm sm:grid-cols-3">
        <Fact label={t("events.fields.provider")}>
          {stream ? t(`events.providers.${stream.provider}`) : null}
        </Fact>
        {kinescope ? null : (
          <Fact label={t("events.fields.embedRef")} wide>
            {stream?.embedRef}
          </Fact>
        )}
      </dl>
      {kinescope && finished ? (
        <p className="text-sm" data-testid="kinescope-finished">
          {t("events.kinescope.finished")}
        </p>
      ) : null}
    </div>
  );
}

function Fact({
  label,
  wide = false,
  children,
}: {
  label: string;
  wide?: boolean;
  children: ReactNode;
}) {
  const t = useTranslations();
  return (
    <div
      className={
        wide ? "flex flex-col gap-1 sm:col-span-3" : "flex flex-col gap-1"
      }
    >
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="whitespace-pre-line break-words font-bold">
        {children || t("common.notSet")}
      </dd>
    </div>
  );
}
