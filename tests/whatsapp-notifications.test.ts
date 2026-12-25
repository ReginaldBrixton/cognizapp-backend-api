import { describe, expect, it } from "bun:test";

process.env.JWT_SECRET ??= "test-secret-with-at-least-32-characters";
process.env.DATABASE_URL ??= "postgres://user:pass@localhost:5432/cognizap";
process.env.DATABASE_URL_DEV ??= process.env.DATABASE_URL;
process.env.DATABASE_URL_PROD ??= process.env.DATABASE_URL;
delete process.env.WAHA_BASE_URL;
delete process.env.WAHA_API_KEY;

import {
  normalizeWhatsAppChatId,
  normalizeWhatsAppPhoneNumber,
  sendWhatsAppNotification,
} from "../src/lib/waha-whatsapp";

describe("normalizeWhatsAppPhoneNumber", () => {
  it("standardizes spaced Ghanaian numbers for storage", () => {
    expect(normalizeWhatsAppPhoneNumber("+233 591099003")).toBe("+233591099003");
    expect(normalizeWhatsAppPhoneNumber("059 109 9003")).toBe("+233591099003");
  });
});

describe("normalizeWhatsAppChatId", () => {
  it("normalizes Ghanaian local numbers to WhatsApp chat ids", () => {
    expect(normalizeWhatsAppChatId("024 123 4567")).toBe("233241234567@c.us");
    expect(normalizeWhatsAppChatId("241234567")).toBe("233241234567@c.us");
  });

  it("preserves international numbers", () => {
    expect(normalizeWhatsAppChatId("+233 24 123 4567")).toBe("233241234567@c.us");
    expect(normalizeWhatsAppChatId("whatsapp:+1 (555) 123-4567")).toBe("15551234567@c.us");
  });

  it("rejects numbers that cannot form valid chat ids", () => {
    expect(normalizeWhatsAppChatId("123")).toBe("");
    expect(normalizeWhatsAppChatId("not-a-phone-number")).toBe("");
    expect(normalizeWhatsAppChatId("+1234567890123456")).toBe("");
  });
});

describe("sendWhatsAppNotification", () => {
  it("skips cleanly when WAHA is not configured", async () => {
    const result = await sendWhatsAppNotification({
      to: "0241234567",
      eventType: "test",
      title: "Test",
      message: "Hello",
    });
    expect(result).toMatchObject({
      ok: false,
      skipped: true,
      data: { reason: "waha_not_configured" },
    });
  });
});
