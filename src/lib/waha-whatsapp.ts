import { env } from "../config/env";
import { getPublicSiteOrigin } from "./site-url";

export type WhatsAppNotificationInput = {
  to: string;
  eventType: string;
  title: string;
  message: string;
  actionUrl?: string;
  metadata?: Record<string, any>;
};

export type WhatsAppNotificationResult = {
  ok: boolean;
  skipped?: boolean;
  status: number;
  sid?: string;
  messageStatus?: string;
  error?: unknown;
  data?: Record<string, any>;
};

export function wahaWhatsAppConfigured() {
  return Boolean(env.wahaBaseUrl && env.wahaApiKey);
}

export function twilioWhatsAppConfigured() {
  return wahaWhatsAppConfigured();
}

export function normalizeWhatsAppNumber(value: string) {
  const trimmed = value.trim();
  if (!trimmed) return "";
  const withoutPrefix = trimmed.replace(/^whatsapp:/i, "");
  const plus = withoutPrefix.startsWith("+") ? "+" : "";
  const digits = withoutPrefix.replace(/[^\d]/g, "");
  if (!digits) return "";
  return `whatsapp:${plus}${digits}`;
}

export function normalizeWhatsAppPhoneNumber(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) return "";
  const withoutPrefix = trimmed.replace(/^whatsapp:/i, "").replace(/@c\.us$/i, "");
  let digits = withoutPrefix.replace(/[^\d]/g, "");
  if (!digits) return "";

  // CogniZap primarily serves Ghanaian users. Accept the local forms users
  // already type elsewhere in the product and normalize them to international
  // form before storing or addressing the WhatsApp chat.
  if (digits.startsWith("00")) digits = digits.slice(2);
  if (digits.startsWith("0") && digits.length === 10) {
    digits = `233${digits.slice(1)}`;
  } else if (!withoutPrefix.startsWith("+") && digits.length === 9) {
    digits = `233${digits}`;
  }
  if (digits.length < 8 || digits.length > 15) return "";
  return `+${digits}`;
}

export function normalizeWhatsAppChatId(value: string): string {
  const phoneNumber = normalizeWhatsAppPhoneNumber(value);
  return phoneNumber ? `${phoneNumber.slice(1)}@c.us` : "";
}

function wahaApiUrl(path: string) {
  return `${env.wahaBaseUrl.replace(/\/+$/, "")}${path}`;
}

function absoluteActionUrl(actionUrl: string | undefined) {
  const origin = getPublicSiteOrigin();
  if (!actionUrl?.trim()) return origin;
  try {
    return new URL(actionUrl.trim(), origin).toString();
  } catch {
    return origin;
  }
}

const MAX_WHATSAPP_BODY_LENGTH = 1500;

function buildCogniZapBody(input: WhatsAppNotificationInput) {
  const actionUrl = absoluteActionUrl(input.actionUrl);
  const taskId = String(input.metadata?.taskId ?? input.metadata?.requestId ?? "").trim();
  const subject = taskId ? `${input.title} (${taskId})` : input.title;
  const heading = `CogniZap update: ${subject}`;
  const footer = `Open your portal to check your request, files, and downloads: ${actionUrl}`;
  const maxMessageLength = Math.max(120, MAX_WHATSAPP_BODY_LENGTH - heading.length - footer.length - 4);
  const message = input.message.trim().slice(0, maxMessageLength).trimEnd();
  return [heading, message, footer].filter(Boolean).join("\n\n");
}

export async function sendWhatsAppNotification(
  input: WhatsAppNotificationInput,
): Promise<WhatsAppNotificationResult> {
  const chatId = normalizeWhatsAppChatId(input.to);
  if (!chatId) {
    return { ok: false, skipped: true, status: 0, data: { reason: "missing_recipient" } };
  }
  if (!wahaWhatsAppConfigured()) {
    return { ok: false, skipped: true, status: 0, data: { reason: "waha_not_configured" } };
  }

  const text = buildCogniZapBody(input);
  const session = env.wahaSession || "default";

  const response = await fetch(
    wahaApiUrl("/api/sendText"),
    {
      method: "POST",
      headers: {
        "X-Api-Key": env.wahaApiKey,
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({
        chatId,
        text,
        session,
      }),
      signal: AbortSignal.timeout(5_000),
    },
  );
  const data = await response.json().catch(() => ({}));
  return {
    ok: response.ok,
    status: response.status,
    sid: typeof data.id === "string" ? data.id : undefined,
    messageStatus: typeof data.status === "string" ? data.status : undefined,
    error: response.ok ? undefined : data,
    data,
  };
}

export async function fetchWhatsAppMessageStatus(messageId: string) {
  if (!wahaWhatsAppConfigured()) {
    return { ok: false, skipped: true, status: 0, data: { reason: "waha_not_configured" } };
  }
  const response = await fetch(
    wahaApiUrl(`/api/messages/${encodeURIComponent(messageId)}`),
    {
      headers: { "X-Api-Key": env.wahaApiKey },
    },
  );
  const data = await response.json().catch(() => ({}));
  return {
    ok: response.ok,
    status: response.status,
    data,
  };
}
