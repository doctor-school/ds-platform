"use client";

import {
  type ReactNode,
  useEffect,
  useId,
  useReducer,
  useRef,
  useState,
} from "react";

import {
  INVESTOR_REQUEST_CONSENT,
  type InvestorRequestIntakeResult,
} from "@ds/schemas";
import { Alert } from "@ds/design-system/alert";
import { Button } from "@ds/design-system/button";
import { Input } from "@ds/design-system/input";
import { Label } from "@ds/design-system/label";
import { Textarea } from "@ds/design-system/textarea";
import {
  BotProtectionField,
  useBotProtectedAction,
} from "@ds/design-system/blocks";

import { ApplicationsError, submitInvestorRequest } from "../client";
import { investorsCopy as copy } from "../investors-copy";
import {
  emptyInvestorForm,
  fieldErrorsFromInvestorRefusal,
  type InvestorFormErrors,
  type InvestorFormField,
  type InvestorFormValues,
  validateInvestorForm,
} from "../model/investor-form";
import {
  classifyFailure,
  startSubmission,
  type SubmissionEvent,
  type SubmissionState,
  submissionReducer,
} from "../model/submission";
import {
  ConsentRow,
  FieldError,
  OptionalTag,
  UnavailableBanner,
} from "./form-blocks";
import { SentState } from "./sent-state";

/**
 * A `422 IDEMPOTENCY_KEY_REUSED` answer stores nothing new: the request under
 * this key is already in the queue (an earlier send whose reply was lost), so
 * the form shows it as sent without a result body (`null`).
 */
type Result = InvestorRequestIntakeResult | null;

type TextField = Exclude<InvestorFormField, "consent" | "task">;

const TEXT_FIELDS: ReadonlyArray<{
  name: TextField;
  label: string;
  placeholder: string;
  required: boolean;
  type?: "email" | "tel";
  autoComplete: string;
}> = [
  {
    name: "organisation",
    label: copy.form.organisation,
    placeholder: copy.form.organisationPlaceholder,
    required: true,
    autoComplete: "organization",
  },
  {
    name: "fullName",
    label: copy.form.fullName,
    placeholder: copy.form.fullNamePlaceholder,
    required: true,
    autoComplete: "name",
  },
  {
    name: "role",
    label: copy.form.role,
    placeholder: copy.form.rolePlaceholder,
    required: false,
    autoComplete: "organization-title",
  },
  {
    name: "email",
    label: copy.form.email,
    placeholder: copy.form.emailPlaceholder,
    required: true,
    type: "email",
    autoComplete: "email",
  },
  {
    name: "phone",
    label: copy.form.phone,
    placeholder: copy.form.phonePlaceholder,
    required: false,
    type: "tel",
    autoComplete: "tel",
  },
];

/**
 * 034 EARS-3…EARS-5, EARS-7, EARS-8 — the «Обсудить проект» form of the
 * «Инвесторам» page, open to every visitor: the canvas field set (organisation,
 * full name, work email required; role, phone, task «необязательно»), the
 * consent row, the inline errors with focus on the first one and every other
 * value kept, the server-failure banner whose retry reuses the idempotency key,
 * and «Запрос отправлен» with «Отправить ещё одну заявку» (a new key). The
 * blocks and the submission lifecycle are the queue's shared ones (033).
 */
export function InvestorRequest({
  botProtectionSiteKey,
  disclosure,
}: {
  /** The SmartCaptcha site key; absent — no challenge (the dev stand). */
  botProtectionSiteKey?: string | undefined;
  /** The bot-protection notice the route renders under the form. */
  disclosure?: ReactNode;
}) {
  const [submission, dispatch] = useReducer(
    (state: SubmissionState<Result>, event: SubmissionEvent<Result>) =>
      submissionReducer(state, event),
    undefined,
    () => startSubmission<Result>(),
  );
  const [values, setValues] = useState<InvestorFormValues>(emptyInvestorForm);
  const [errors, setErrors] = useState<InvestorFormErrors>({});
  const [focusField, setFocusField] = useState<{
    field: InvestorFormField;
  } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const uid = useId();
  const idOf = (f: InvestorFormField) => `${uid}-${f}`;
  const errOf = (f: InvestorFormField) => `${idOf(f)}-error`;
  const formRef = useRef<HTMLFormElement>(null);

  // EARS-5 — the first field to fix takes focus (a fresh object per attempt).
  useEffect(() => {
    if (!focusField) return;
    formRef.current
      ?.querySelector<HTMLElement>(`#${CSS.escape(idOf(focusField.field))}`)
      ?.focus();
    // `idOf` derives from `useId`, stable for the component's life.
  }, [focusField]);

  const captcha = useBotProtectedAction({
    onChallengeError: () => {
      dispatch({ type: "failed", failure: { kind: "bot-protection" } });
      setNotice(copy.errors.botProtection);
    },
    onActionError: () => {
      dispatch({ type: "failed", failure: { kind: "unavailable" } });
    },
  });

  const idempotencyKey = submission.idempotencyKey;

  function send() {
    if (submission.phase !== "editing" && submission.phase !== "unavailable")
      return;
    const check = validateInvestorForm(values);
    if (!check.ok) {
      setErrors(check.errors);
      setFocusField({ field: check.firstInvalid });
      return;
    }
    setErrors({});
    setNotice(null);
    dispatch({ type: "submit" });
    captcha.request(async (captchaToken) => {
      try {
        const result = await submitInvestorRequest(check.body, {
          idempotencyKey,
          ...(captchaToken ? { captchaToken } : {}),
        });
        dispatch({ type: "succeeded", result });
      } catch (error) {
        const failure =
          error instanceof ApplicationsError
            ? classifyFailure(error)
            : ({ kind: "unavailable" } as const);
        if (failure.kind === "key-reused") {
          dispatch({ type: "succeeded", result: null });
          return;
        }
        // The public intake has no session: a 401 is just a refusal.
        dispatch({
          type: "failed",
          failure:
            failure.kind === "signed-out" ? { kind: "refused" } : failure,
        });
        if (failure.kind === "unavailable") return;
        const refused =
          error instanceof ApplicationsError && error.status === 400
            ? fieldErrorsFromInvestorRefusal(error)
            : null;
        if (refused) {
          setErrors(refused.errors);
          setFocusField({ field: refused.firstInvalid });
        } else
          setNotice(
            failure.kind === "bot-protection"
              ? copy.errors.botProtection
              : copy.errors.refused,
          );
      }
    });
  }

  function change(patch: Partial<InvestorFormValues>) {
    setValues((v) => ({ ...v, ...patch }));
    // A field the representative is fixing drops its own message only.
    setErrors((e) => {
      const next = { ...e };
      for (const k of Object.keys(patch)) delete next[k as InvestorFormField];
      return next;
    });
  }

  function another() {
    dispatch({ type: "another" });
    setValues(emptyInvestorForm());
    setErrors({});
    setNotice(null);
  }

  if (submission.phase === "sent")
    return (
      <SentState
        variant="panel"
        testId="investor-sent"
        copy={copy.sent}
        onAnother={another}
      />
    );

  const sending = submission.phase === "sending";
  const describedBy = (f: InvestorFormField) =>
    errors[f] ? errOf(f) : undefined;

  return (
    <form
      ref={formRef}
      noValidate
      aria-label={copy.next.heading}
      onSubmit={(e) => {
        e.preventDefault();
        send();
      }}
      className="flex flex-col gap-4"
    >
      <div className="flex flex-col gap-3 layout:grid layout:grid-cols-2 layout:gap-x-4 layout:gap-y-3">
        {TEXT_FIELDS.map((f) => (
          <div key={f.name} className="min-w-0">
            <Label htmlFor={idOf(f.name)} className="mb-2 block">
              {f.label}
              {f.required ? null : (
                <OptionalTag>{copy.form.optional}</OptionalTag>
              )}
            </Label>
            <Input
              id={idOf(f.name)}
              type={f.type ?? "text"}
              required={f.required}
              autoComplete={f.autoComplete}
              value={values[f.name]}
              placeholder={f.placeholder}
              aria-invalid={errors[f.name] ? true : undefined}
              aria-describedby={describedBy(f.name)}
              onChange={(e) =>
                change({
                  [f.name]: e.target.value,
                } as Partial<InvestorFormValues>)
              }
            />
            <FieldError id={errOf(f.name)} message={errors[f.name]} />
          </div>
        ))}
      </div>

      <div>
        <Label htmlFor={idOf("task")} className="mb-2 block">
          {copy.form.task}
          <OptionalTag>{copy.form.optional}</OptionalTag>
        </Label>
        <Textarea
          id={idOf("task")}
          rows={3}
          value={values.task}
          placeholder={copy.form.taskPlaceholder}
          aria-invalid={errors.task ? true : undefined}
          aria-describedby={describedBy("task")}
          onChange={(e) => change({ task: e.target.value })}
        />
        <FieldError id={errOf("task")} message={errors.task} />
      </div>

      <ConsentRow
        id={idOf("consent")}
        checked={values.consent}
        error={errors.consent}
        label={copy.form.consent.label}
        hint={copy.form.consent.hint}
        policyLabel={copy.form.consent.policy}
        policyHref={INVESTOR_REQUEST_CONSENT.policyHref}
        onChange={(consent) => change({ consent })}
      />

      {submission.phase === "unavailable" ? (
        <UnavailableBanner testId="investor-unavailable" onRetry={send} />
      ) : null}
      {notice ? <Alert variant="warn">{notice}</Alert> : null}

      <div>
        <BotProtectionField
          sitekey={botProtectionSiteKey}
          {...captcha.fieldProps}
        />
        <Button
          type="submit"
          size="lg"
          className="max-w-full self-start"
          loading={sending}
        >
          {sending ? copy.form.sending : copy.form.submit}
        </Button>
        {disclosure ? <div className="mt-2.5">{disclosure}</div> : null}
      </div>
    </form>
  );
}
