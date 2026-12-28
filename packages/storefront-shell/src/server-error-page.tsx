"use client";

import {
  type ComponentProps,
  type ReactNode,
  useLayoutEffect,
  useRef,
  useState,
  useTransition,
} from "react";
import { useRouter } from "next/navigation";
import { Button } from "@ds/design-system/button";
import { Link } from "@ds/design-system/link";
import { StatusPage } from "@ds/design-system/status-page";

import { SERVER_ERROR_COPY as COPY } from "./copy/server-error";
import { THEME_FOUC_GUARD, THEME_INIT_SCRIPT } from "./theme";
import { ThemeWatcher } from "./theme-watcher";

/**
 * Whether the retry had the focus when its screen went away. A retry that fails
 * again puts a new copy of the screen in place of the old one within one commit;
 * the new copy takes the focus over, so a keyboard user can press again.
 */
let retryHadFocus = false;

/**
 * #1652 — the failed-page state of the platform's one error page (`StatusPage`,
 * canvas `design-source/sign-in-refusal.dc.html`): the heading, the line, the
 * retry and the way home. The error itself is never shown; the server has
 * logged it.
 *
 * An error boundary is a client component and exports no metadata, so the state
 * carries its own tab title and `noindex` (React moves both into `<head>`).
 */
function ServerErrorState({
  pending,
  onRetry,
}: {
  pending: boolean;
  onRetry: () => void;
}) {
  const retry = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    const button = retry.current;
    if (retryHadFocus) button?.focus();
    return () => {
      retryHadFocus = button !== null && document.activeElement === button;
      queueMicrotask(() => (retryHadFocus = false));
    };
  }, []);
  return (
    <div role="alert" className="flex flex-1 flex-col">
      <title>{COPY.pageTitle}</title>
      <meta name="robots" content="noindex, nofollow" />
      <StatusPage
        title={COPY.title}
        text={COPY.text}
        actions={
          <>
            <Button
              ref={retry}
              size="lg"
              className="w-full lg:w-auto lg:min-w-72"
              aria-busy={pending || undefined}
              aria-disabled={pending || undefined}
              onClick={pending ? undefined : onRetry}
            >
              {COPY.retry}
            </Button>
            <Link href="/">{COPY.home}</Link>
          </>
        }
      />
    </div>
  );
}

/** What Next hands an `error.tsx`; the error stays out of the screen. */
export interface ServerErrorBoundaryProps {
  readonly reset: () => void;
}

/**
 * The state for an `error.tsx` whose segment the host's frame still surrounds.
 * `reset` alone renders the same failed payload again, so the retry asks the
 * server for a fresh one in the same transition.
 */
export function StorefrontServerError({ reset }: ServerErrorBoundaryProps) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  return (
    <ServerErrorState
      pending={pending}
      onRetry={() =>
        startTransition(() => {
          router.refresh();
          reset();
        })
      }
    />
  );
}

/** The state alone on the page: the full height and the one `<main>` are its own. */
function Standalone({ children }: { children: ReactNode }) {
  return <main className="flex min-h-screen flex-col">{children}</main>;
}

/** The same boundary where no frame is drawn: a live room, a failed frame. */
export function StandaloneServerError({ reset }: ServerErrorBoundaryProps) {
  return (
    <Standalone>
      <StorefrontServerError reset={reset} />
    </Standalone>
  );
}

/**
 * The state for a `global-error.tsx`, which replaces a failed root layout: it
 * is the whole document, so the host hands over its font (`html`) and whether
 * it follows the system theme, and imports its own stylesheet. Next renders it
 * above the router, so the retry loads the document again.
 */
export function StorefrontGlobalError({
  html,
  followSystemTheme,
}: {
  html: Pick<ComponentProps<"html">, "className" | "style">;
  followSystemTheme: boolean;
}) {
  const [pending, setPending] = useState(false);
  return (
    <html lang="ru" {...html} suppressHydrationWarning>
      <body className="min-h-screen bg-background text-foreground antialiased">
        <script
          // The host's pre-paint theme, for the document Next serves as HTML.
          dangerouslySetInnerHTML={{
            __html: followSystemTheme ? THEME_INIT_SCRIPT : THEME_FOUC_GUARD,
          }}
        />
        <ThemeWatcher followSystem={followSystemTheme} />
        <Standalone>
          <ServerErrorState
            pending={pending}
            onRetry={() => {
              setPending(true);
              window.location.reload();
            }}
          />
        </Standalone>
      </body>
    </html>
  );
}
