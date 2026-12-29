"use client";

import { useEffect, useState } from "react";
import { Alert, Button } from "@ds/design-system";
import { DataTable } from "@ds/design-system/blocks";
import type { LearningMentoringRequestList } from "@ds/schemas";

import { ADMIN_COPY, MENTORING_COPY as C } from "./admin-copy";
import { ScopeRules } from "./rules-editor";
import type { LearningAdminTransport } from "./transport";

/**
 * 023 EARS-16, EARS-26 (#4022) — the mentoring part of the school editor: who
 * may ask for a mentor, a rule of the school saved as every other rule
 * (023-design §3), and who has asked.
 */
export function SchoolMentoringSection({
  schoolId,
  transport,
  staffRoles,
}: {
  schoolId: string;
  transport: LearningAdminTransport;
  /** The signed-in staff member's roles; undefined until the session is read. */
  staffRoles: readonly string[] | undefined;
}) {
  return (
    <section
      aria-labelledby="school-mentoring-heading"
      className="flex flex-col gap-4"
    >
      <h2
        id="school-mentoring-heading"
        className="text-lg font-bold text-foreground"
      >
        {C.heading}
      </h2>
      {staffRoles ? (
        <ScopeRules
          scopeKind="school"
          scopeId={schoolId}
          transport={transport}
          staffRoles={staffRoles}
          only="school.mentoringEligibility"
        />
      ) : null}
      <MentoringRequests schoolId={schoolId} transport={transport} />
    </section>
  );
}

function MentoringRequests({
  schoolId,
  transport,
}: {
  schoolId: string;
  transport: Pick<LearningAdminTransport, "mentoringRequests">;
}) {
  const [page, setPage] = useState(1);
  const [attempt, setAttempt] = useState(0);
  const [list, setList] = useState<LearningMentoringRequestList | null>(null);
  const [status, setStatus] = useState<"loading" | "ready" | "failed">("loading");

  useEffect(() => {
    let current = true;
    setStatus("loading");
    transport.mentoringRequests(schoolId, page).then(
      (body) => {
        if (!current) return;
        setList(body);
        setStatus("ready");
      },
      () => {
        if (current) setStatus("failed");
      },
    );
    return () => {
      current = false;
    };
  }, [attempt, page, schoolId, transport]);

  return (
    <div className="flex flex-col gap-3" data-testid="mentoring-requests">
      <h3 className="text-base font-bold text-foreground">
        {list ? C.requests(list.total) : C.requestsHeading}
      </h3>
      <DataTable
        caption={C.requestsHeading}
        record={{
          header: C.name,
          width: "36%",
          title: (r) => r.name ?? C.noName,
          label: (r) => r.name ?? C.noName,
        }}
        columns={[
          {
            key: "email",
            header: C.email,
            width: "36%",
            overflow: "wrap",
            render: (r) => r.email ?? "",
            fullValue: (r) => r.email ?? "",
          },
          {
            key: "requestedAt",
            header: C.requestedAt,
            width: "28%",
            overflow: "wrap",
            render: (r) => (
              <time dateTime={r.requestedAt}>{C.at(r.requestedAt)}</time>
            ),
          },
        ]}
        rows={list?.data ?? []}
        getRowKey={(r) => r.id}
        isLoading={status === "loading"}
        error={
          status === "failed" ? (
            <Alert variant="danger">
              {C.loadFailed}{" "}
              <Button variant="link" onClick={() => setAttempt((n) => n + 1)}>
                {ADMIN_COPY.retry}
              </Button>
            </Alert>
          ) : undefined
        }
        emptyNoRecords={{ title: C.empty, description: C.emptyHint }}
        emptyNoResults={{ title: C.empty }}
        {...(list && list.total > list.pageSize
          ? {
              pagination: {
                page,
                pageCount: Math.ceil(list.total / list.pageSize),
                onPageChange: setPage,
                isLoading: status === "loading",
                navLabel: C.pages,
                previousLabel: C.previous,
                nextLabel: C.next,
                pageLabel: C.page,
              },
            }
          : {})}
      />
    </div>
  );
}
