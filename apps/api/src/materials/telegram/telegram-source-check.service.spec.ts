import { describe, expect, it, vi } from "vitest";
import type { FeedSourcesRepository } from "../feed-sources.repository.js";
import type { TelegramUpdateCursorRepository } from "./telegram-update-cursor.repository.js";
import { FakeTelegramBotApi } from "./telegram-bot-api.fake.js";
import { TelegramBotApiError } from "./telegram-bot-api.types.js";
import {
  SOURCE_CHECK_REASONS,
  TelegramSourceCheck,
} from "./telegram-source-check.service.js";

describe("048 Telegram source check schedule", () => {
  it("048 EARS-31: the hourly check runs for every switched-on Telegram source, and a failing source never stops the run or the process", async () => {
    const repo = {
      enabledTelegramSourceIds: vi.fn(async () => ["a", "b", "c"]),
    } as unknown as FeedSourcesRepository;
    const service = new TelegramSourceCheck(
      null,
      new FakeTelegramBotApi(),
      repo,
      {} as TelegramUpdateCursorRepository,
    );
    const seen: string[] = [];
    vi.spyOn(service, "check").mockImplementation(async (id: string) => {
      seen.push(id);
      return undefined;
    });
    await service.checkAll();
    expect(seen).toEqual(["a", "b", "c"]);

    vi.mocked(repo.enabledTelegramSourceIds).mockRejectedValueOnce(
      new Error("database down"),
    );
    await expect(service.checkAll()).resolves.toBeUndefined();
  });

  it("048 EARS-31: when a call of the check is answered with a refused redirect, the system shall report «Telegram недоступен», never a missing channel", async () => {
    const telegram = new FakeTelegramBotApi();
    vi.spyOn(telegram, "getChat").mockRejectedValue(
      new TelegramBotApiError("getChat", "redirect_refused", null, null),
    );
    const writeCheck = vi.fn(async () => undefined);
    const service = new TelegramSourceCheck(
      { botToken: "123456:token" },
      telegram,
      {
        findById: async () => ({
          id: "a",
          platform: "telegram",
          address: "bbmacademy",
          enabled: true,
          telegramChatId: null,
        }),
        transaction: (run: (tx: unknown) => unknown) => run({}),
        writeCheck,
      } as unknown as FeedSourcesRepository,
      {} as TelegramUpdateCursorRepository,
    );
    await service.check("a");
    expect(writeCheck).toHaveBeenCalledWith(
      expect.anything(),
      "a",
      "bbmacademy",
      expect.objectContaining({
        status: "failing",
        statusReason: SOURCE_CHECK_REASONS.unreachable,
        bindChatId: null,
      }),
    );
  });
});
