import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type {
  DoctorRegisterRequest,
  DoctorRegisterResponse,
} from "@ds/schemas";

import { AuthError, createAuthClient } from "./auth-client";
import {
  ACADEMY_FIXTURE,
  DOCTOR_FIXTURE,
} from "../test-support/host-config-fixtures";

/**
 * The ONE auth transport, exercised through BOTH host shapes (#2027).
 *
 * What these cases pin is the ORIGIN CONTRACT — the reason each storefront had
 * its own copy of this file before wave 1: every request must be RELATIVE (so
 * Next rewrites it to the api from the calling origin) and must carry
 * `credentials: "include"` (so the `__Host-ds_session` cookie stays bound to that
 * origin). An absolute URL would silently move the session onto the wrong host —
 * a defect no rendered screen would show.
 */

const academy = createAuthClient(ACADEMY_FIXTURE.api);
const doctor = createAuthClient(DOCTOR_FIXTURE.api);

const fetchMock = vi.fn();

function callArgs(index = 0): [string, RequestInit] {
  return fetchMock.mock.calls[index] as [string, RequestInit];
}

function headers(init: RequestInit): Record<string, string> {
  return (init.headers ?? {}) as Record<string, string>;
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

beforeEach(() => {
  fetchMock.mockReset();
  fetchMock.mockImplementation(() => Promise.resolve(json({ ok: true })));
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("017 #1933: the sign-in transport", () => {
  it("017 #1933.6: login POSTs the relative BFF path with the session cookie attached", async () => {
    await doctor.login({ identifier: "doctor@clinic.ru", password: "x" });

    const [url, init] = callArgs();
    expect(url).toBe("/v1/auth/login");
    expect(init.method).toBe("POST");
    expect(init.credentials).toBe("include");
    expect(JSON.parse(String(init.body))).toEqual({
      identifier: "doctor@clinic.ru",
      password: "x",
    });
  });

  it("017 #1933.7: the OTP request and verify calls hit their own relative endpoints", async () => {
    await doctor.requestOtp({
      identifier: "doctor@clinic.ru",
      channel: "email",
    });
    expect(callArgs(0)[0]).toBe("/v1/auth/login/otp/request");

    await doctor.loginWithOtp({
      identifier: "doctor@clinic.ru",
      code: "482913",
      channel: "email",
    });
    expect(callArgs(1)[0]).toBe("/v1/auth/login/otp");
  });

  it("017 #1933.8: a non-2xx becomes an AuthError carrying the status and the api code", async () => {
    fetchMock.mockResolvedValue(
      json({ message: "captcha", code: "BOT_PROTECTION_REQUIRED" }, 403),
    );

    const error = await doctor
      .login({ identifier: "doctor@clinic.ru", password: "x" })
      .catch((err: unknown) => err);

    expect(error).toBeInstanceOf(AuthError);
    expect((error as AuthError).status).toBe(403);
    expect((error as AuthError).code).toBe("BOT_PROTECTION_REQUIRED");
  });

  it("017 #1933.9: a non-JSON failure body still yields an AuthError, never a parse crash", async () => {
    fetchMock.mockResolvedValue(
      new Response("<html>502</html>", { status: 502 }),
    );

    const error = await doctor
      .login({ identifier: "doctor@clinic.ru", password: "x" })
      .catch((err: unknown) => err);

    expect(error).toBeInstanceOf(AuthError);
    expect((error as AuthError).status).toBe(502);
    expect((error as AuthError).code).toBeUndefined();
  });

  it("EARS-17: preserves a stable challenge code without parsing exception copy", async () => {
    fetchMock.mockResolvedValue(
      json(
        {
          statusCode: 403,
          code: "BOT_PROTECTION_REQUIRED",
          message: "provider-independent copy",
        },
        403,
      ),
    );

    await expect(
      academy.login({
        identifier: "doctor@example.com",
        password: "Sup3r$ecretPw!9",
      }),
    ).rejects.toMatchObject({ status: 403, code: "BOT_PROTECTION_REQUIRED" });
  });
});

/**
 * 003 EARS-11/12 (#1989) — the password-recovery half of the same transport.
 * Sharper than sign-in: completion AUTO-LOGS-IN (#221), so the cookie the
 * response sets must land on the CALLING origin.
 */
describe("017 #1989: the password-recovery transport", () => {
  it("003 EARS-11: the initiate call POSTs the relative reset path with the cookie attached", async () => {
    await doctor.requestPasswordReset({ identifier: "doctor@clinic.ru" });

    const [url, init] = callArgs();
    expect(url).toBe("/v1/auth/password/reset");
    expect(init.method).toBe("POST");
    expect(init.credentials).toBe("include");
    expect(JSON.parse(String(init.body))).toEqual({
      identifier: "doctor@clinic.ru",
    });
  });

  it("003 EARS-12: the completion call POSTs code + new password to the relative complete path", async () => {
    await doctor.completePasswordReset({
      identifier: "doctor@clinic.ru",
      code: "482913",
      newPassword: "Sup3r$ecretPw!9",
    });

    const [url, init] = callArgs();
    expect(url).toBe("/v1/auth/password/reset/complete");
    expect(init.credentials).toBe("include");
    expect(JSON.parse(String(init.body))).toEqual({
      identifier: "doctor@clinic.ru",
      code: "482913",
      newPassword: "Sup3r$ecretPw!9",
    });
  });

  it("003 EARS-17: a guard refusal comes back as an AuthError carrying the bot-protection code", async () => {
    fetchMock.mockResolvedValue(
      json({ message: "captcha", code: "BOT_PROTECTION_REQUIRED" }, 403),
    );

    const error = await doctor
      .requestPasswordReset({ identifier: "doctor@clinic.ru" })
      .catch((err: unknown) => err);

    expect(error).toBeInstanceOf(AuthError);
    expect((error as AuthError).code).toBe("BOT_PROTECTION_REQUIRED");
  });
});

const REGISTRATION: DoctorRegisterRequest = {
  email: "doctor@clinic.ru",
  password: "correct horse battery",
  medicalWorkerDeclaration: true,
  consent: [{ purpose: "partner-data-sharing", version: "2026-09" }],
};

/**
 * 021 EARS-19 (#1558) — WHERE the widget token travels. The 003 guard reads
 * `x-smartcaptcha-token` from the HEADER first and only then from a body field,
 * so a token riding the body would still pass a green browser test while
 * silently depending on the fallback. Pinned here, on the request the client
 * actually builds. Since #2027 the rule is ONE rule for both hosts (row 18).
 */
describe("021 EARS-19: the bot-protection token on the protected commands", () => {
  it("EARS-19.2: the registration command carries the minted token on the x-smartcaptcha-token header", async () => {
    fetchMock.mockImplementation(() =>
      Promise.resolve(json({ status: "pending_verification" })),
    );

    await doctor.register<DoctorRegisterRequest, DoctorRegisterResponse>(
      { ...REGISTRATION },
      "token-from-the-widget",
    );

    const [url, init] = callArgs();
    expect(
      url,
      "the storefront registration route, relative to this origin",
    ).toBe("/v1/storefront/doctor/register");
    expect(init.method).toBe("POST");
    expect(init.credentials).toBe("include");
    expect(headers(init)["x-smartcaptcha-token"]).toBe("token-from-the-widget");
    // The token rides the HEADER and the body stays exactly the contract
    // schema — no `captchaToken` field smuggled alongside it.
    expect(JSON.parse(String(init.body))).toEqual(REGISTRATION);
  });

  it("EARS-19.2: with no token the header is ABSENT, matching the guard's no-op when the provider is disabled", async () => {
    fetchMock.mockImplementation(() =>
      Promise.resolve(json({ status: "pending_verification" })),
    );

    await doctor.register<DoctorRegisterRequest, DoctorRegisterResponse>({
      ...REGISTRATION,
    });

    expect(
      "x-smartcaptcha-token" in headers(callArgs()[1]),
      "an empty header would be a claim; absence is the honest state",
    ).toBe(false);
  });

  it("EARS-19.2: the header rule is the SAME on a host-constant route — the Academy sends no empty header either", async () => {
    await academy.login({
      identifier: "doctor@example.com",
      password: "Sup3r$ecretPw!9",
    });
    expect("x-smartcaptcha-token" in headers(callArgs()[1])).toBe(false);

    await academy.login(
      { identifier: "doctor@example.com", password: "Sup3r$ecretPw!9" },
      "academy-token",
    );
    expect(headers(callArgs(1)[1])["x-smartcaptcha-token"]).toBe(
      "academy-token",
    );
  });

  it("EARS-19.3: every code resend carries the token too — the resend route is @BotProtected on the api", async () => {
    fetchMock.mockResolvedValue(json({ status: "resend_requested" }));

    await doctor.resendVerification(
      { identifier: "doctor@clinic.ru" },
      "resend-token",
    );

    const [url, init] = callArgs();
    expect(url).toBe("/v1/auth/verify/resend");
    expect(headers(init)["x-smartcaptcha-token"]).toBe("resend-token");
    expect(init.credentials).toBe("include");
  });
});

/**
 * The confirmation submit (#2455). ONE command on both storefronts: the 003
 * `/v1/auth/verify` engine, a package constant rather than host data, taking the
 * address and the code only. Where the visitor lands afterwards is decided by
 * the shared client resolution, never by the confirm answer. Neither host
 * carries a captcha token (row 20).
 */
describe("003 EARS-41: the one confirmation command", () => {
  it.each([
    ["Академия", academy, "/v1/auth/verify"],
    ["Витрина", doctor, "/v1/storefront/doctor/verify"],
  ])(
    "003 EARS-41: %s posts the emailed code to its host verify route",
    async (_host, client, path) => {
      fetchMock.mockImplementation(() =>
        Promise.resolve(json({ status: "verified" })),
      );

      await client.verify({ email: "doctor@clinic.ru", code: "482913" });

      const [url, init] = callArgs();
      expect(url, "the host's own verify command, from config").toBe(path);
      expect(JSON.parse(String(init.body))).toEqual({
        email: "doctor@clinic.ru",
        code: "482913",
      });
      expect("x-smartcaptcha-token" in headers(init)).toBe(false);
      expect(init.credentials).toBe("include");
    },
  );

  it("003 EARS-41: the held registration values travel WITH the code, unchanged", async () => {
    fetchMock.mockImplementation(() =>
      Promise.resolve(json({ status: "verified" })),
    );
    const registration = {
      password: "Secret-pass-1",
      medicalWorkerDeclaration: true as const,
      consent: [{ purpose: "partner_data_sharing", version: "v1" }],
    };

    await doctor.verify({
      email: "doctor@clinic.ru",
      code: "482913",
      registration,
    });

    const [url, init] = callArgs();
    expect(url).toBe("/v1/storefront/doctor/verify");
    expect(JSON.parse(String(init.body))).toEqual({
      email: "doctor@clinic.ru",
      code: "482913",
      registration,
    });
  });
});

describe("021 EARS-19: the doctor-storefront registration command", () => {
  it("EARS-19.4: a refused token surfaces as the machine-readable code the shared predicates read", async () => {
    fetchMock.mockResolvedValue(
      json(
        { message: "captcha refused", code: "bot_protection_rejected" },
        403,
      ),
    );

    const error = await doctor
      .register<DoctorRegisterRequest, DoctorRegisterResponse>(
        { ...REGISTRATION },
        "stale-token",
      )
      .catch((err: unknown) => err);

    // The screen branches on this code, never on the message.
    expect((error as AuthError).code).toBe("bot_protection_rejected");
    expect((error as AuthError).status).toBe(403);
  });

  it("EARS-19.4: a failure with no parseable body still raises, never resolves as success", async () => {
    fetchMock.mockResolvedValue(new Response("nope", { status: 500 }));

    await expect(
      doctor.register<DoctorRegisterRequest, DoctorRegisterResponse>({
        ...REGISTRATION,
      }),
    ).rejects.toMatchObject({ status: 500 });
  });
});

describe("003 #2449: the /account phone confirmation transport", () => {
  it("003 EARS-47: the code request POSTs the typed number to the relative /v1/me/phone path with the cookie attached, on both hosts", async () => {
    fetchMock.mockImplementation(() =>
      Promise.resolve(json({ status: "code_sent" })),
    );
    for (const client of [academy, doctor]) {
      fetchMock.mockClear();
      await expect(
        client.requestPhoneCode({ phone: "+7 913 402-88-71" }),
      ).resolves.toEqual({ status: "code_sent" });
      const [url, init] = callArgs();
      expect(url).toBe("/v1/me/phone");
      expect(init.method).toBe("POST");
      expect(init.credentials).toBe("include");
      expect(JSON.parse(String(init.body))).toEqual({
        phone: "+7 913 402-88-71",
      });
    }
  });

  it("003 EARS-48: the confirmation POSTs the code to /v1/me/phone/confirm; the generic failure is an AuthError carrying its status", async () => {
    fetchMock.mockResolvedValueOnce(
      json({ status: "confirmed", phone: "+79134028871" }),
    );
    await expect(doctor.confirmPhone({ code: "482913" })).resolves.toEqual({
      status: "confirmed",
      phone: "+79134028871",
    });
    const [url, init] = callArgs();
    expect(url).toBe("/v1/me/phone/confirm");
    expect(init.credentials).toBe("include");
    expect(JSON.parse(String(init.body))).toEqual({ code: "482913" });

    fetchMock.mockResolvedValueOnce(json({ message: "invalid code" }, 400));
    const failure = await academy
      .confirmPhone({ code: "000000" })
      .catch((e: unknown) => e);
    expect(failure).toBeInstanceOf(AuthError);
    expect((failure as AuthError).status).toBe(400);
  });
});

/**
 * 003 EARS-70 / ADR-0015 §4 req. 3 on the sign-in host (#3170) — the SAME
 * transport, with the host's form-post binding: every POST names the auth
 * request and carries the CSRF token, and a `redirect` success is followed as a
 * top-level navigation instead of resolving to the calling screen.
 */
describe("003 EARS-70: the sign-in host transport", () => {
  const host = createAuthClient({
    basePath: "/v1/sign-in-host",
    registerPath: "/v1/sign-in-host/storefront/doctor/register",
    verifyPath: "/v1/sign-in-host/storefront/doctor/verify",
    formPost: { authRequest: "ar-1", csrf: "csrf-1" },
  });

  it("003 EARS-70: every POST carries authRequest + csrf beside the contract body", async () => {
    fetchMock.mockResolvedValueOnce(json({ status: "otp_sent" }));
    await host.requestOtp({ identifier: "doc@clinic.ru", channel: "email" });

    const [url, init] = callArgs();
    expect(url).toBe("/v1/sign-in-host/login/otp/request");
    expect(init.credentials).toBe("include");
    expect(JSON.parse(String(init.body))).toEqual({
      identifier: "doc@clinic.ru",
      channel: "email",
      authRequest: "ar-1",
      csrf: "csrf-1",
    });
  });

  it("003 EARS-5: a redirect success leaves top-level by REPLACING the host's history entry and never settles", async () => {
    const assign = vi.fn();
    const replace = vi.fn();
    vi.stubGlobal("window", {
      location: { assign, replace },
      history: { state: null },
    });
    fetchMock.mockResolvedValueOnce(
      json({ status: "redirect", url: "https://id.example/callback?x=1" }),
    );

    let settled = false;
    void host
      .login({ identifier: "doc@clinic.ru", password: "x" })
      .then(() => (settled = true));
    await vi.waitFor(() =>
      expect(replace).toHaveBeenCalledWith("https://id.example/callback?x=1"),
    );
    expect(assign).not.toHaveBeenCalled();
    await new Promise((r) => setTimeout(r, 10));
    expect(settled).toBe(false);
  });

  it("003 EARS-5: an `otp_sent` answer of the password step reaches the caller and leaves nowhere", async () => {
    const replace = vi.fn();
    vi.stubGlobal("window", {
      location: { replace },
      history: { state: null },
    });
    const answer = { status: "otp_sent", identifier: "doc@clinic.ru" };
    fetchMock.mockResolvedValueOnce(json(answer));

    await expect(
      host.login({ identifier: "doc@clinic.ru", password: "x" }),
    ).resolves.toEqual(answer);
    expect(replace).not.toHaveBeenCalled();
  });

  it("003 EARS-44: the hand-off redemption names no reference on the host", async () => {
    fetchMock.mockResolvedValueOnce(json({ status: "handoff_refused" }));
    await host.redeemLoginHandoff();
    expect(JSON.parse(String(callArgs()[1].body))).toEqual({
      authRequest: "ar-1",
      csrf: "csrf-1",
    });
  });

  it("003 EARS-25: the registration-code resend rides the host route", async () => {
    fetchMock.mockResolvedValueOnce(json({ status: "sent" }));
    await host.resendVerification({ identifier: "doc@clinic.ru" });
    expect(callArgs()[0]).toBe("/v1/sign-in-host/verify/resend");
  });

  it("a storefront transport never adds the form-post fields", async () => {
    await doctor.login({ identifier: "doc@clinic.ru", password: "x" });
    expect(JSON.parse(String(callArgs()[1].body))).toEqual({
      identifier: "doc@clinic.ru",
      password: "x",
    });
  });
});
