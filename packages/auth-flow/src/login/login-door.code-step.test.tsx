// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * 003 EARS-42 — sign-in by code lands on THE one code step: the canvas «ШАГ
 * КОДА» (`design-source/auth.dc.html` 64-85, 394-397, 501-503), the same
 * `<OtpFocusScreen>` the registration confirmation draws. Once a code was sent
 * the card heading and description name the channel and the address exactly
 * as typed (#2607 — the visitor's own input, never masked),
 * the method tabs are gone, the field takes six digits (#2636), and
 * «← Изменить способ» returns to the request form. Run over BOTH hosts: the
 * step is package behaviour, never a host branch.
 *
 * Mocked seams: the BFF factory (`createAuthClient`) and the router — the
 * observable outcome. No site key in the fixtures, so the challenge runs
 * tokenless exactly as the guard's no-op does.
 */
const push = vi.fn();
const refresh = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push, refresh }),
}));

const requestOtp = vi.fn();
const loginWithOtp = vi.fn();
vi.mock("../client/auth-client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../client/auth-client")>()),
  createAuthClient: () => ({ login: vi.fn(), requestOtp, loginWithOtp }),
}));

vi.mock("@ds/events-storefront/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@ds/events-storefront/client")>()),
  registerForEvent: vi.fn().mockResolvedValue(undefined),
}));

import { AuthError } from "../client/auth-client";
import { resolveAuthFlowCopy } from "../copy";
import type { AuthFlowHostConfig } from "../host-config";
import {
  ACADEMY_FIXTURE,
  DOCTOR_FIXTURE,
} from "../test-support/host-config-fixtures";
import { LoginDoor } from "./login-door";

const HOSTS = [
  ["the Academy", ACADEMY_FIXTURE],
  ["the doctor storefront", DOCTOR_FIXTURE],
] as const;

const COPY = resolveAuthFlowCopy(DOCTOR_FIXTURE).login;
const EMAIL = "doc@clinic.ru";

beforeEach(() => {
  push.mockReset();
  refresh.mockReset();
  requestOtp.mockReset().mockResolvedValue(undefined);
  loginWithOtp.mockReset().mockResolvedValue(undefined);
  document.elementFromPoint = () => document.body;
});

afterEach(cleanup);

/** Open «По коду», send a code by e-mail, and wait for the code step. */
async function sendEmailCode(config: AuthFlowHostConfig) {
  const user = userEvent.setup();
  render(<LoginDoor config={config} landing="/" />);
  await user.click(screen.getByTestId("login-method-otp"));
  await user.type(screen.getByLabelText(COPY.otp.emailLabel), EMAIL);
  await user.click(screen.getByTestId("otp-send"));
  await screen.findByTestId("otp-verify");
  return user;
}

describe("003 EARS-42: sign-in by code shows the one code step", () => {
  it.each(HOSTS)(
    "003 EARS-42: on %s the e-mail code step reads «Проверьте почту», names the address as typed and the «Код из письма» field",
    async (_host, config) => {
      await sendEmailCode(config);

      expect(screen.getByText(COPY.otp.verifyTitle.email)).toBeInTheDocument();
      // The address stands bold inside the sentence (canvas 394).
      const address = screen.getByText(EMAIL);
      expect(address.tagName).toBe("STRONG");
      expect(address.parentElement).toHaveTextContent(
        `Мы отправили код на ${EMAIL}.`,
      );
      expect(
        screen.getByLabelText(COPY.otp.codeLabel.email),
      ).toBeInTheDocument();
      expect(screen.getByTestId("otp-verify")).toHaveTextContent(
        COPY.otp.verifySubmit,
      );
    },
  );

  it.each(HOSTS)(
    "003 EARS-42: on %s the code field takes six digits on the digit keypad and refuses letters",
    async (_host, config) => {
      const user = await sendEmailCode(config);

      const field = screen.getByRole("textbox");
      expect(field).toHaveAttribute("maxlength", "6");
      expect(field).toHaveAttribute("inputmode", "numeric");
      expect(field).toHaveAttribute("autocomplete", "one-time-code");
      await user.click(field);
      await user.keyboard("ab");
      expect(field).toHaveValue("");
    },
  );

  it.each(HOSTS)(
    "003 EARS-42: on %s the sixth digit submits the code on the channel it was sent by",
    async (_host, config) => {
      const user = await sendEmailCode(config);

      await user.click(screen.getByRole("textbox"));
      await user.keyboard("482913");

      await waitFor(() => expect(loginWithOtp).toHaveBeenCalledTimes(1));
      expect(loginWithOtp).toHaveBeenCalledWith({
        identifier: EMAIL,
        code: "482913",
        channel: "email",
      });
    },
  );

  it.each(HOSTS)(
    "003 EARS-22: on %s an incomplete code is refused in the browser with «Введите код.», digits kept, no request (#2899)",
    async (_host, config) => {
      const user = await sendEmailCode(config);

      const field = screen.getByRole("textbox");
      await user.click(field);
      await user.keyboard("1234{Enter}");

      expect(await screen.findByText(COPY.otp.codeInvalid)).toBeInTheDocument();
      expect(field).toHaveValue("1234");
      expect(loginWithOtp).not.toHaveBeenCalled();
    },
  );

  it.each(HOSTS)(
    "003 EARS-42: on %s the method tabs are hidden on the code step while the «Создать аккаунт» / «Забыли пароль?» footer stays",
    async (_host, config) => {
      await sendEmailCode(config);

      expect(screen.queryByTestId("login-method-otp")).toBeNull();
      expect(screen.queryByTestId("login-method-password")).toBeNull();
      expect(screen.getByText(COPY.createAccount)).toBeInTheDocument();
      expect(screen.getByText(COPY.forgotPassword)).toBeInTheDocument();
    },
  );

  it.each(HOSTS)(
    "003 EARS-42: on %s «← Изменить способ» leaves the code step for the request form, the tabs back",
    async (_host, config) => {
      const user = await sendEmailCode(config);

      await user.click(screen.getByTestId("otp-change-method"));

      await waitFor(() =>
        expect(screen.queryByTestId("otp-verify")).toBeNull(),
      );
      expect(screen.getByTestId("otp-send")).toBeInTheDocument();
      expect(screen.getByTestId("login-method-otp")).toBeInTheDocument();
      expect(screen.queryByText(COPY.otp.verifyTitle.email)).toBeNull();
    },
  );

  it("003 EARS-42: the SMS code step reads «Проверьте телефон» and «Код из сообщения»", async () => {
    const user = userEvent.setup();
    render(<LoginDoor config={DOCTOR_FIXTURE} landing="/" />);
    await user.click(screen.getByTestId("login-method-otp"));
    await user.click(screen.getByTestId("otp-channel-sms"));
    await user.type(screen.getByLabelText(COPY.otp.phoneLabel), "+79991234567");
    await user.click(screen.getByTestId("otp-send"));
    await screen.findByTestId("otp-verify");

    expect(screen.getByText(COPY.otp.verifyTitle.sms)).toBeInTheDocument();
    expect(screen.getByLabelText(COPY.otp.codeLabel.sms)).toBeInTheDocument();
    expect(screen.queryByText(COPY.otp.verifyTitle.email)).toBeNull();
    // #2607: the number the code went to stands in full, bold — never masked.
    const sent = requestOtp.mock.calls[0]?.[0] as { identifier: string };
    const number = screen.getByText(sent.identifier);
    expect(number.tagName).toBe("STRONG");
    expect(number.textContent).not.toContain("•");
  });

  it.each(HOSTS)(
    "003 EARS-42 (#2607): on %s two addresses typed in turn read apart on the step, and a long one wraps inside the column",
    async (_host, config) => {
      const LONG =
        "anna.konstantinova-rozhdestvenskaya.cardiology@regional-clinical-hospital.example.ru";
      const user = await sendEmailCode(config);
      expect(screen.getByText(EMAIL).tagName).toBe("STRONG");

      await user.click(screen.getByTestId("otp-change-method"));
      await user.clear(screen.getByLabelText(COPY.otp.emailLabel));
      // Pasted, not typed: 84 keystrokes re-render the card 84 times, and this
      // test is about the step that follows.
      await user.click(screen.getByLabelText(COPY.otp.emailLabel));
      await user.paste(LONG);
      await user.click(screen.getByTestId("otp-send"));
      await screen.findByTestId("otp-verify");

      const address = screen.getByText(LONG);
      expect(address.tagName).toBe("STRONG");
      expect(screen.queryByText(EMAIL)).toBeNull();
      // Canvas `overflow-wrap:anywhere` on the address — a token-free utility.
      expect(address).toHaveClass("wrap-anywhere");
    },
  );

  it("003 EARS-42: a resend says «Мы отправили новый код на …» under the field", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      render(<LoginDoor config={DOCTOR_FIXTURE} landing="/" />);
      await user.click(screen.getByTestId("login-method-otp"));
      await user.type(screen.getByLabelText(COPY.otp.emailLabel), EMAIL);
      await user.click(screen.getByTestId("otp-send"));
      await screen.findByTestId("otp-verify");
      expect(screen.queryByTestId("otp-resend-notice")).toBeNull();

      act(() => vi.advanceTimersByTime(60_000));
      await user.click(screen.getByTestId("otp-resend"));

      await waitFor(() => expect(requestOtp).toHaveBeenCalledTimes(2));
      expect(await screen.findByTestId("otp-resend-notice")).toHaveTextContent(
        `Мы отправили новый код на ${EMAIL}.`,
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it.each(HOSTS)(
    "003 EARS-42 (#2997): on %s the SMS sign-in step states the send conditionally — first sentence and resend note — while e-mail keeps «Мы отправили код на …»",
    async (_host, config) => {
      const PHONE = "+79991234567";
      vi.useFakeTimers({ shouldAdvanceTime: true });
      try {
        const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
        render(<LoginDoor config={config} landing="/" />);
        await user.click(screen.getByTestId("login-method-otp"));
        await user.click(screen.getByTestId("otp-channel-sms"));
        await user.type(screen.getByLabelText(COPY.otp.phoneLabel), PHONE);
        await user.click(screen.getByTestId("otp-send"));
        await screen.findByTestId("otp-verify");

        // The step cannot know whether the number is on file (EARS-56 keeps
        // one response), so it never asserts the SMS went out.
        const number = screen.getByText(PHONE);
        expect(number.tagName).toBe("STRONG");
        expect(number.parentElement).toHaveTextContent(
          `Если номер ${PHONE} подтверждён в профиле, мы отправили на него код.`,
        );
        expect(screen.queryByText(/Мы отправили код на/)).toBeNull();

        act(() => vi.advanceTimersByTime(60_000));
        await user.click(screen.getByTestId("otp-resend"));
        await waitFor(() => expect(requestOtp).toHaveBeenCalledTimes(2));
        const notice = await screen.findByTestId("otp-resend-notice");
        expect(notice).toHaveTextContent(
          `Если номер ${PHONE} подтверждён в профиле, мы отправили на него новый код.`,
        );
        expect(notice.querySelector("strong")?.textContent).toBe(PHONE);

        // The e-mail branch is unchanged.
        await user.click(screen.getByTestId("otp-change-method"));
        await user.click(screen.getByTestId("otp-channel-email"));
        await user.type(screen.getByLabelText(COPY.otp.emailLabel), EMAIL);
        await user.click(screen.getByTestId("otp-send"));
        await screen.findByTestId("otp-verify");
        expect(screen.getByText(EMAIL).parentElement).toHaveTextContent(
          `Мы отправили код на ${EMAIL}.`,
        );
      } finally {
        vi.useRealTimers();
      }
    },
  );

  it.each(HOSTS)(
    "003 EARS-22 (#2881): on %s the caret is in the first code cell once the code is sent",
    async (_host, config) => {
      await sendEmailCode(config);
      const input = screen.getByRole("textbox") as HTMLInputElement;
      await waitFor(() => expect(input).toHaveFocus());
      expect(input.selectionStart).toBe(0);
    },
  );

  it.each(HOSTS)(
    "003 EARS-22 (#2881): on %s a wrong code after a failed resend is sent once — the confirm button cannot send it again",
    async (_host, config) => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      try {
        const user = userEvent.setup({
          advanceTimers: vi.advanceTimersByTime,
        });
        render(<LoginDoor config={config} landing="/" />);
        await user.click(screen.getByTestId("login-method-otp"));
        await user.type(screen.getByLabelText(COPY.otp.emailLabel), EMAIL);
        await user.click(screen.getByTestId("otp-send"));
        await screen.findByTestId("otp-verify");

        // The resend fails (429) — its sentence takes the one plate.
        requestOtp.mockRejectedValueOnce(
          new AuthError(429, "too many requests", "RATE_LIMITED"),
        );
        act(() => vi.advanceTimersByTime(60_000));
        await user.click(screen.getByTestId("otp-resend"));
        await waitFor(() => expect(requestOtp).toHaveBeenCalledTimes(2));
        const resendSentence = (await screen.findByRole("alert")).textContent;

        // A wrong code then auto-submits and is refused.
        loginWithOtp.mockRejectedValueOnce(
          new AuthError(400, "invalid code", "INVALID_CODE"),
        );
        await user.click(screen.getByRole("textbox"));
        await user.keyboard("111111");
        await waitFor(() => expect(loginWithOtp).toHaveBeenCalledTimes(1));

        // The refusal replaces the stale resend sentence and empties the cells…
        await waitFor(() =>
          expect(screen.getByRole("alert").textContent).not.toBe(
            resendSentence,
          ),
        );
        await waitFor(() =>
          expect(screen.getByRole("textbox")).toHaveValue(""),
        );
        // …so the confirm button sends nothing a second time.
        await user.click(screen.getByTestId("otp-verify"));
        expect(loginWithOtp).toHaveBeenCalledTimes(1);
      } finally {
        vi.useRealTimers();
      }
    },
  );
});

/**
 * #2882 (003 EARS-42, canvas `codeLifetimeHint`) — under the six cells the step
 * states how long the code lives and, for a mailed code, where to look when the
 * letter is missing. The line is the code field's description, so a screen
 * reader hears it with the field. Sign-in by e-mail always reads «5 минут»: the
 * screen cannot know the account is unverified (EARS-16), so the stated limit
 * is never longer than the real one.
 */
describe("003 EARS-42: the code lifetime line under the cells", () => {
  it.each(HOSTS)(
    "003 EARS-42: on %s the e-mail sign-in step reads the 5-minute line with the spam hint, described by the code field",
    async (_host, config) => {
      await sendEmailCode(config);
      const line = screen.getByText(
        "Код действует 5 минут. Не видите письмо — проверьте папку «Спам».",
      );
      const field = screen.getByLabelText(COPY.otp.codeLabel.email);
      expect(field.getAttribute("aria-describedby")?.split(" ")).toContain(
        line.id,
      );
    },
  );

  it("003 EARS-42: the SMS sign-in step reads the 5-minute line without the spam hint", async () => {
    const user = userEvent.setup();
    render(<LoginDoor config={DOCTOR_FIXTURE} landing="/" />);
    await user.click(screen.getByTestId("login-method-otp"));
    await user.click(screen.getByTestId("otp-channel-sms"));
    await user.type(screen.getByLabelText(COPY.otp.phoneLabel), "+79991234567");
    await user.click(screen.getByTestId("otp-send"));
    await screen.findByTestId("otp-verify");

    const line = screen.getByText("Код действует 5 минут.");
    expect(
      screen
        .getByLabelText(COPY.otp.codeLabel.sms)
        .getAttribute("aria-describedby")
        ?.split(" "),
    ).toContain(line.id);
    expect(screen.queryByText(/«Спам»/)).toBeNull();
  });
});
