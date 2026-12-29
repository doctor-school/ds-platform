"use client";

import { useEffect, useRef, useState } from "react";
import { Alert, Button } from "@ds/design-system";
import { ExpertCard } from "@ds/design-system/blocks";
import {
  expertInitials,
  type LearningMentoringRequest,
  type LearningSchoolMentoring,
  type LearningSchoolRead,
} from "@ds/schemas";

import { LearningClientError, createLearningClient } from "../client/index";
import { expertHref, schoolHref, signInHref, type LearningHostConfig } from "./host-config";
import { SCHOOL_UI_COPY } from "./learning-ui-copy";
import { SectionHeading } from "./section-heading";

const C = SCHOOL_UI_COPY.mentoring;

export interface SchoolMentoringProps {
  config: LearningHostConfig;
  school: LearningSchoolRead["school"];
  expert: LearningSchoolRead["expert"];
  mentoring: LearningSchoolMentoring;
}

/**
 * 023 EARS-16 — «Наставничество и стажировка» (`design-source/doctor-school.dc.html`):
 * the offers from the school's data beside its leading expert, and the way to
 * ask: the button, or what opens it, or the sent request.
 */
export function SchoolMentoring({
  config,
  school,
  expert,
  mentoring,
}: SchoolMentoringProps) {
  return (
    <section aria-labelledby="school-mentoring" className="px-gutter pt-section">
      <div className="mx-auto max-w-content">
        <SectionHeading id="school-mentoring">{C.heading}</SectionHeading>
        <div className="flex flex-col gap-8 md:flex-row md:items-start">
          <div className="min-w-0 flex-1">
            {school.mentoringOffer ? (
              <p className="m-0 max-w-xl text-base leading-relaxed font-medium break-words whitespace-pre-line">
                {school.mentoringOffer}
              </p>
            ) : null}
            {school.internshipOffer ? (
              <div className="mt-4 max-w-xl bg-section px-5 py-4 first:mt-0">
                <div className="text-xs font-extrabold tracking-eyebrow text-muted-foreground uppercase">
                  {C.internshipLabel}
                </div>
                <div className="mt-2 text-sm leading-normal font-bold break-words whitespace-pre-line">
                  {school.internshipOffer}
                </div>
              </div>
            ) : null}
            <MentoringRequest
              schoolId={school.id}
              signInHref={signInHref(config, schoolHref(config, school.slug))}
              mentoring={mentoring}
            />
          </div>
          {expert ? (
            <div className="w-full flex-none sm:w-75">
              <ExpertCard
                href={expertHref(config, expert.slug)}
                name={expert.name}
                role={expert.role}
                credentials={expert.credentials}
                affiliation={expert.affiliation}
                photoUrl={expert.photoUrl}
                initials={expertInitials(expert.name)}
              />
            </div>
          ) : null}
        </div>
      </div>
    </section>
  );
}

type Failure = "send" | "signed-out";

function MentoringRequest({
  schoolId,
  signInHref,
  mentoring,
}: {
  schoolId: string;
  signInHref: string;
  mentoring: LearningSchoolMentoring;
}) {
  const [request, setRequest] = useState<LearningMentoringRequest | null>(
    mentoring.request,
  );
  const [refused, setRefused] = useState(false);
  const [sending, setSending] = useState(false);
  const [failed, setFailed] = useState<Failure | null>(null);
  const answer = useRef<HTMLDivElement>(null);
  const answered = useRef(false);

  // What took the button's place takes its focus.
  useEffect(() => {
    if (answered.current) answer.current?.focus();
  }, [request, refused]);

  const send = async () => {
    setSending(true);
    setFailed(null);
    try {
      const sent = await createLearningClient().requestMentoring(schoolId);
      answered.current = true;
      setRequest(sent);
    } catch (e) {
      const problem = e instanceof LearningClientError ? e : null;
      if (problem?.code === "MENTORING_NOT_ELIGIBLE") {
        // The school's setting changed since the page was served.
        answered.current = true;
        setRefused(true);
      } else setFailed(problem?.status === 401 ? "signed-out" : "send");
    } finally {
      setSending(false);
    }
  };

  if (request)
    return (
      <div
        ref={answer}
        tabIndex={-1}
        data-testid="school-mentoring-sent"
        className="mt-6 flex flex-col gap-1 focus:outline-none"
      >
        <div className="text-base font-extrabold tracking-tight">{C.sent.title}</div>
        <div className="text-sm leading-normal font-semibold text-muted-foreground">
          {C.sent.at(request.requestedAt)}
        </div>
      </div>
    );

  const guest = mentoring.eligible === null;
  const opened =
    !refused && (guest ? mentoring.eligibility === "any-doctor" : mentoring.eligible);
  if (!opened)
    return (
      <div
        ref={answer}
        tabIndex={-1}
        data-testid="school-mentoring-closed"
        className="mt-6 text-sm leading-normal font-semibold text-muted-foreground focus:outline-none"
      >
        {C.opensAfterCourse}
      </div>
    );

  return (
    <div className="mt-6 flex flex-col items-start gap-4">
      {guest ? (
        <Button asChild>
          <a href={signInHref}>{C.action}</a>
        </Button>
      ) : (
        <Button disabled={sending} onClick={() => void send()}>
          {C.action}
        </Button>
      )}
      {failed ? (
        <div className="w-full max-w-xl">
          <Alert variant="danger">
            {failed === "send" ? (
              C.sendFailed
            ) : (
              <div className="flex flex-col items-start gap-3">
                <span>{C.signedOut}</span>
                <Button asChild variant="outline" size="sm">
                  <a href={signInHref}>{C.signIn}</a>
                </Button>
              </div>
            )}
          </Alert>
        </div>
      ) : null}
    </div>
  );
}
