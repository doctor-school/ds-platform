"use client";

import {
  type ComponentProps,
  type ReactNode,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  useTransition,
} from "react";
import { useRouter } from "next/navigation";
import { Button } from "@ds/design-system/button";
import { Link } from "@ds/design-system/link";
import { StatusPage } from "@ds/design-system/status-page";

import { SERVER_ERROR_COPY as COPY } from "./copy/server-error";
import { pickVariant } from "./pick-variant";
import { THEME_FOUC_GUARD, THEME_INIT_SCRIPT } from "./theme";
import { ThemeWatcher } from "./theme-watcher";

/**
 * Whether the retry had the focus when its screen went away. A retry that fails
 * again puts a new copy of the screen in place of the old one within one commit;
 * the new copy takes the focus over, so a keyboard user can press again.
 */
let retryHadFocus = false;

/**
 * The variant a pressed retry leaves for the screen that comes if it fails
 * again, so that the button does not move under the pointer. In the tab's
 * storage, because the retry of a failed layout loads the document anew; for a
 * minute, because nothing clears it after such a retry has succeeded.
 */
const KEPT_KEY = "ds-server-error-variant";
const KEPT_MS = 60_000;

function keepVariant(variant: number) {
  try {
    sessionStorage.setItem(KEPT_KEY, `${variant} ${Date.now()}`);
  } catch {
    // Storage unavailable: the next screen picks its own variant.
  }
}

function keptVariant(): number | null {
  try {
    const [variant, at] = (sessionStorage.getItem(KEPT_KEY) ?? "").split(" ");
    return at && Date.now() - Number(at) < KEPT_MS ? Number(variant) : null;
  } catch {
    return null;
  }
}

function dropKeptVariant() {
  try {
    sessionStorage.removeItem(KEPT_KEY);
  } catch {
    // Storage unavailable: nothing was kept.
  }
}

const subscribeToNothing = () => () => {};

/**
 * One variant per failure, for as long as its screen stands. A document served
 * as HTML always says the first one, and React taking it over keeps it: a pick
 * of its own would differ from the text already on the screen.
 */
function useVariant(): number {
  const servedAsHtml = useSyncExternalStore(
    subscribeToNothing,
    () => false,
    () => true,
  );
  const [variant] = useState(() =>
    servedAsHtml ? 0 : (keptVariant() ?? pickVariant(COPY.variants.length)),
  );
  return variant;
}

/**
 * #1652 — the failed-page state of the platform's one error page (`StatusPage`,
 * canvas `design-source/sign-in-refusal.dc.html`): the heading, the line, the
 * retry and the way home. The error itself is never shown: the server logs its
 * own, a browser one goes to the console.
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
  const variant = useVariant();
  const { title, text } = COPY.variants[variant] ?? COPY.variants[0];
  const retry = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    const button = retry.current;
    if (retryHadFocus) button?.focus();
    dropKeptVariant();
    return () => {
      retryHadFocus = button !== null && document.activeElement === button;
      queueMicrotask(() => {
        retryHadFocus = false;
        dropKeptVariant();
      });
    };
  }, []);
  return (
    <div role="alert" className="flex flex-1 flex-col">
      <title>{COPY.pageTitle}</title>
      <meta name="robots" content="noindex, nofollow" />
      <StatusPage
        title={title}
        text={text}
        actions={
          <>
            <Button
              ref={retry}
              size="lg"
              className="w-full lg:w-auto lg:min-w-72"
              loading={pending}
              focusableWhenDisabled
              onClick={() => {
                keepVariant(variant);
                onRetry();
              }}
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
