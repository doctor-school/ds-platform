// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * 003 EARS-5 (amended) — an accepted password on an account whose e-mail is not
 * confirmed yet answers `otp_sent`: the door stays, on THE code step of EARS-42,
 * for the address the API named. Run over BOTH hosts: package behaviour, never
 * a host branch.
 */
const push = vi.fn();
const refresh = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push, refresh }),
}));

const login = vi.fn();
const requestOtp = vi.fn();
const loginWithOtp = vi.fn();
vi.mock("../client/auth-client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../client/auth-client")>()),
  createAuthClient: () => ({ login, requestOtp, loginWithOtp }),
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

const { login: COPY, errors: ERRORS } = resolveAuthFlowCopy(DOCTOR_FIXTURE);
const EMAIL = "doc@clinic.ru";
const PASSWORD = "correct-horse-battery";

beforeEach(() => {
  push.mockReset();
  refresh.mockReset();
  login
    .mockReset()
    .mockResolvedValue({ status: "otp_sent", identifier: EMAIL });
  requestOtp.mockReset().mockResolvedValue(undefined);
  loginWithOtp.mockReset().mockResolvedValue({ status: "authenticated" });
  document.elementFromPoint = () => document.body;
});

afterEach(cleanup);

async function submitPassword(
  config: AuthFlowHostConfig,
  user = userEvent.setup(),
) {
  render(<LoginDoor config={config} landing="/" />);
  await user.type(screen.getByLabelText(COPY.password.identifierLabel), EMAIL);
  await user.type(
    screen.getByLabelText(COPY.password.passwordLabel, { selector: "input" }),
    PASSWORD,
  );
  await user.click(screen.getByTestId("password-login-submit"));
  return user;
}

describe("003 EARS-5: a correct password on an unconfirmed address continues on the code step", () => {
  it.each(HOSTS)(
    "003 EARS-5: on %s the code step opens for the address the answer names, and nobody is routed away",
    async (_host, config) => {
      await submitPassword(config);

      await screen.findByTestId("otp-verify");
      expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(
        String(COPY.otp.verifyTitle.email),
      );
      expect(screen.getByText(EMAIL).parentElement).toHaveTextContent(
        `Мы отправили код на ${EMAIL}.`,
      );
      expect(screen.queryByTestId("password-login-form")).toBeNull();
      expect(screen.queryByRole("alert")).toBeNull();
      // The answer already sent the code: the door asks for no second one.
      expect(requestOtp).not.toHaveBeenCalled();
      expect(push).not.toHaveBeenCalled();
      expect(refresh).not.toHaveBeenCalled();
    },
  );

  it.each(HOSTS)(
    "003 EARS-5: on %s the code signs the person in on the e-mail channel",
    async (_host, config) => {
      const user = await submitPassword(config);
      await screen.findByTestId("otp-verify");

      await user.click(screen.getByRole("textbox"));
      await user.keyboard("482913");

      await waitFor(() => expect(push).toHaveBeenCalledWith("/"));
      expect(loginWithOtp).toHaveBeenCalledExactlyOnceWith({
        identifier: EMAIL,
        code: "482913",
        channel: "email",
      });
    },
  );

  it("003 EARS-5: a wrong code keeps the person on the step with the step's own error", async () => {
    loginWithOtp.mockRejectedValueOnce(
      new AuthError(400, "invalid code", "INVALID_CODE"),
    );
    const user = await submitPassword(DOCTOR_FIXTURE);
    await screen.findByTestId("otp-verify");

    await user.click(screen.getByRole("textbox"));
    await user.keyboard("111111");

    expect(await screen.findByRole("alert")).toHaveTextContent(
      COPY.failed.otpVerify,
    );
    expect(screen.getByTestId("otp-verify")).toBeInTheDocument();
    expect(screen.getByRole("textbox")).toHaveValue("");
    expect(push).not.toHaveBeenCalled();
  });

  it("003 EARS-42: a resend asks for a new code for that address by e-mail", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const user = await submitPassword(
        DOCTOR_FIXTURE,
        userEvent.setup({ advanceTimers: vi.advanceTimersByTime }),
      );
      await screen.findByTestId("otp-verify");

      act(() => vi.advanceTimersByTime(60_000));
      await user.click(screen.getByTestId("otp-resend"));

      await waitFor(() => expect(requestOtp).toHaveBeenCalledTimes(1));
      expect(requestOtp.mock.calls[0]?.[0]).toEqual({
        identifier: EMAIL,
        channel: "email",
      });
      expect(await screen.findByTestId("otp-resend-notice")).toHaveTextContent(
        `Мы отправили новый код на ${EMAIL}.`,
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it.each(HOSTS)(
    "003 EARS-43: on %s «← Изменить способ» returns to the password form with the typed address kept",
    async (_host, config) => {
      const user = await submitPassword(config);
      await screen.findByTestId("otp-verify");

      await user.click(screen.getByTestId("otp-change-method"));

      expect(
        await screen.findByTestId("password-login-form"),
      ).toBeInTheDocument();
      expect(screen.getByLabelText(COPY.password.identifierLabel)).toHaveValue(
        EMAIL,
      );
      expect(
        screen.getByLabelText(COPY.password.passwordLabel, {
          selector: "input",
        }),
      ).toHaveValue("");
      expect(screen.getByText(COPY.title)).toBeInTheDocument();
    },
  );

  it("003 EARS-17: the attempt resumed by a passed challenge opens the same code step", async () => {
    login
      .mockReset()
      .mockRejectedValueOnce(
        new AuthError(403, "captcha required", "BOT_PROTECTION_REQUIRED"),
      )
      .mockResolvedValueOnce({ status: "otp_sent", identifier: EMAIL });
    await submitPassword(DOCTOR_FIXTURE);

    await screen.findByTestId("otp-verify");
    expect(login).toHaveBeenCalledTimes(2);
    expect(login.mock.calls[1]?.[0]).toEqual({
      identifier: EMAIL,
      password: PASSWORD,
    });
    expect(screen.queryByText(ERRORS.botProtectionRequired)).toBeNull();
    expect(push).not.toHaveBeenCalled();
  });
});
