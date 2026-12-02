import { afterEach, describe, expect, test } from "bun:test";
import { authChannel, channelIsStub } from "@/api/auth-channel";

/** Код входа в MAX (аудит 02.12.2026): код не на экране и требует токен бота */
describe("AUTH_CHANNEL=max", () => {
  const saved = { channel: process.env["AUTH_CHANNEL"], token: process.env["MAX_BOT_TOKEN"] };
  afterEach(() => {
    process.env["AUTH_CHANNEL"] = saved.channel ?? "";
    process.env["MAX_BOT_TOKEN"] = saved.token ?? "";
  });

  test("с токеном бота: канал max, код на экране не показывается", () => {
    process.env["AUTH_CHANNEL"] = "max";
    process.env["MAX_BOT_TOKEN"] = "t-1";
    expect(authChannel()?.kind).toBe("max");
    expect(channelIsStub()).toBe(false);
  });

  test("без токена бота настройка отклоняется, а не открывает вход", () => {
    process.env["AUTH_CHANNEL"] = "max";
    process.env["MAX_BOT_TOKEN"] = "";
    expect(() => authChannel()).toThrow(/MAX_BOT_TOKEN/);
  });

  test("заглушка log по-прежнему показывает код", () => {
    process.env["AUTH_CHANNEL"] = "log";
    expect(channelIsStub()).toBe(true);
  });
});
