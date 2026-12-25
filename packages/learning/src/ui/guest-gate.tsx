import { Button } from "@ds/design-system";

import { LEARNING_UI_COPY as C } from "./learning-ui-copy";

/** EARS-22 — what a guest gets in place of a step or a test-out: the lesson's description and the way to registration. */
export function GuestGate({ href, description }: { href: string; description: string }) {
  return (
    <div className="flex flex-col gap-6">
      {description ? (
        <p className="m-0 text-lead leading-prose text-muted-foreground">{description}</p>
      ) : null}
      <div id="gate" className="flex flex-wrap items-center gap-x-6 gap-y-4 border-2 border-border bg-tint p-6 shadow-lg">
        <span aria-hidden="true" className="inline-flex flex-none text-tint-foreground">
          <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="square">
            <rect x="5" y="11" width="14" height="9" />
            <path d="M8 11V8a4 4 0 0 1 8 0v3" />
          </svg>
        </span>
        <div className="min-w-0 flex-1 basis-60 text-base font-extrabold leading-snug text-tint-foreground">{C.gate}</div>
        <Button asChild>
          <a href={href}>{C.gateAction}</a>
        </Button>
      </div>
    </div>
  );
}
