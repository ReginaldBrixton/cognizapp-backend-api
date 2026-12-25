import { describe, expect, it } from "bun:test";

process.env.JWT_SECRET ??= "test-secret-with-at-least-32-characters";
process.env.DATABASE_URL ??= "postgres://user:pass@localhost:5432/cognizap";
process.env.DATABASE_URL_DEV ??= process.env.DATABASE_URL;
process.env.DATABASE_URL_PROD ??= process.env.DATABASE_URL;
process.env.META_WHATSAPP_ACCESS_TOKEN ??= "test-meta-token";
process.env.META_WHATSAPP_PHONE_NUMBER_ID ??= "1234567890";
process.env.META_WHATSAPP_TEMPLATE_NAME ??= "cognizapp_notification";
process.env.META_WHATSAPP_TEMPLATE_LANGUAGE ??= "en_US";

import {
  buildMetaWhatsAppTemplatePayload,
  buildMetaWhatsAppTextPayload,
  normalizeWhatsAppPhoneNumber,
  sendWhatsAppNotification,
} from "../src/lib/whatsapp";

const input = {
  to: "+233 591099003",
  eventType: "test",
  title: "Payment received",
  message: "Your payment was confirmed.\nTrack it in CognizApp.",
  actionUrl: "/settings/notifications",
  metadata: { requestId: "REQ-123" },
};

describe("normalizeWhatsAppPhoneNumber", () => {
  it("standardizes spaced Ghanaian numbers for storage and Meta recipients", () => {
    expect(normalizeWhatsAppPhoneNumber("+233 591099003")).toBe("+233591099003");
    expect(normalizeWhatsAppPhoneNumber("059 109 9003")).toBe("+233591099003");
    expect(normalizeWhatsAppPhoneNumber("024 123 4567")).toBe("+233241234567");
  });

  it("rejects numbers that cannot form valid recipients", () => {
    expect(normalizeWhatsAppPhoneNumber("123")).toBe("");
    expect(normalizeWhatsAppPhoneNumber("not-a-phone-number")).toBe("");
    expect(normalizeWhatsAppPhoneNumber("+1234567890123456")).toBe("");
  });
});

describe("Meta WhatsApp Cloud API payloads", () => {
  it("builds a text payload with a standardized recipient", () => {
    const payload = buildMetaWhatsAppTextPayload(input, "+233591099003");
    expect(payload).toMatchObject({
      messaging_product: "whatsapp",
      recipient_type: "individual",
      to: "+233591099003",
      type: "text",
      text: { preview_url: true },
    });
    expect(payload.text.body).toContain("Payment received (REQ-123)");
    expect(payload.text.body).toContain("/settings/notifications");
  });

  it("builds a template payload with newline-safe parameters", () => {
    const payload = buildMetaWhatsAppTemplatePayload(input, "+233591099003");
    expect(payload).toMatchObject({
      messaging_product: "whatsapp",
      recipient_type: "individual",
      to: "+233591099003",
      type: "template",
      template: {
        name: "cognizapp_notification",
        language: { code: "en_US" },
      },
    });
    const parameters = payload.template.components[0]?.parameters ?? [];
    expect(parameters).toHaveLength(3);
    expect(parameters[0]?.text).toBe("Payment received (REQ-123)");
    expect(parameters[1]?.text).not.toContain("\n");
    expect(parameters[1]?.text).toContain("Your payment was confirmed.");
  });

  it("posts the template payload to the Meta messages endpoint", async () => {
    const originalFetch = globalThis.fetch;
    let requestedUrl = "";
    let authorization = "";
    let payload: any;
    globalThis.fetch = (async (url: URL | RequestInfo, init?: RequestInit) => {
      requestedUrl = String(url);
      authorization = String((init?.headers as Record<string, string>)?.Authorization ?? "");
      payload = JSON.parse(String(init?.body));
      return new Response(
        JSON.stringify({
          messaging_product: "whatsapp",
          contacts: [{ input: "+233591099003", wa_id: "233591099003" }],
          messages: [{ id: "wamid.test", message_status: "accepted" }],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }) as typeof fetch;

    try {
      const result = await sendWhatsAppNotification(input);
      expect(result).toMatchObject({
        ok: true,
        status: 200,
        sid: "wamid.test",
        messageStatus: "accepted",
      });
    } finally {
      globalThis.fetch = originalFetch;
    }

    expect(requestedUrl).toBe("https://graph.facebook.com/v27.0/1234567890/messages");
    expect(authorization).toBe("Bearer test-meta-token");
    expect(payload.to).toBe("+233591099003");
    expect(payload.type).toBe("template");
  });
});
