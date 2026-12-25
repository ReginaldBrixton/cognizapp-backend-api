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

export function metaWhatsAppConfigured() {
  return Boolean(env.metaWhatsAppAccessToken && env.metaWhatsAppPhoneNumberId);
}

export function metaWhatsAppTemplateConfigured() {
  return Boolean(env.metaWhatsAppTemplateName);
}

export function normalizeWhatsAppPhoneNumber(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) return "";
  const withoutPrefix = trimmed.replace(/^whatsapp:/i, "").replace(/@c\.us$/i, "");
  let digits = withoutPrefix.replace(/[^\d]/g, "");
  if (!digits) return "";

  // CogniZap primarily serves Ghanaian users. Accept the local forms users
  // already type elsewhere in the product and normalize them to international
  // form before storing or addressing the WhatsApp recipient.
  if (digits.startsWith("00")) digits = digits.slice(2);
  if (digits.startsWith("0") && digits.length === 10) {
    digits = `233${digits.slice(1)}`;
  } else if (!withoutPrefix.startsWith("+") && digits.length === 9) {
    digits = `233${digits}`;
  }
  if (digits.length < 8 || digits.length > 15) return "";
  return `+${digits}`;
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
const MAX_TEMPLATE_PARAMETER_LENGTH = 900;

function notificationTitle(input: WhatsAppNotificationInput) {
  const taskId = String(input.metadata?.taskId ?? input.metadata?.requestId ?? "").trim();
  return taskId ? `${input.title} (${taskId})` : input.title;
}

export function buildCogniZapBody(input: WhatsAppNotificationInput) {
  const actionUrl = absoluteActionUrl(input.actionUrl);
  const heading = `CogniZap update: ${notificationTitle(input)}`;
  const footer = `Open your portal to check your request, files, and downloads: ${actionUrl}`;
  const maxMessageLength = Math.max(120, MAX_WHATSAPP_BODY_LENGTH - heading.length - footer.length - 4);
  const message = input.message.trim().slice(0, maxMessageLength).trimEnd();
  return [heading, message, footer].filter(Boolean).join("\n\n");
}

function templateParameter(value: string, fallback: string) {
  const normalized = (value.trim() || fallback).replace(/\s+/g, " ").trim();
  return normalized.slice(0, MAX_TEMPLATE_PARAMETER_LENGTH);
}

export function buildMetaWhatsAppTemplatePayload(input: WhatsAppNotificationInput, to: string) {
  return {
    messaging_product: "whatsapp",
    recipient_type: "individual",
    to,
    type: "template",
    template: {
      name: env.metaWhatsAppTemplateName,
      language: {
        code: env.metaWhatsAppTemplateLanguage || "en_US",
      },
      components: [
        {
          type: "body",
          parameters: [
            { type: "text", text: templateParameter(notificationTitle(input), "CogniZap update") },
            { type: "text", text: templateParameter(input.message, "Open CognizApp for details.") },
            { type: "text", text: templateParameter(absoluteActionUrl(input.actionUrl), getPublicSiteOrigin()) },
          ],
        },
      ],
    },
  };
}

export function buildMetaWhatsAppTextPayload(input: WhatsAppNotificationInput, to: string) {
  return {
    messaging_product: "whatsapp",
    recipient_type: "individual",
    to,
    type: "text",
    text: {
      preview_url: true,
      body: buildCogniZapBody(input),
    },
  };
}

function metaWhatsAppApiUrl() {
  const version = env.metaWhatsAppApiVersion || "v27.0";
  const normalizedVersion = version.startsWith("v") ? version : `v${version}`;
  return `https://graph.facebook.com/${normalizedVersion}/${encodeURIComponent(env.metaWhatsAppPhoneNumberId)}/messages`;
}

export async function sendWhatsAppNotification(
  input: WhatsAppNotificationInput,
): Promise<WhatsAppNotificationResult> {
  const to = normalizeWhatsAppPhoneNumber(input.to);
  if (!to) {
    return { ok: false, skipped: true, status: 0, data: { reason: "missing_recipient" } };
  }
  if (!metaWhatsAppConfigured()) {
    return { ok: false, skipped: true, status: 0, data: { reason: "meta_whatsapp_not_configured" } };
  }

  const payload = metaWhatsAppTemplateConfigured()
    ? buildMetaWhatsAppTemplatePayload(input, to)
    : buildMetaWhatsAppTextPayload(input, to);

  const response = await fetch(metaWhatsAppApiUrl(), {
    method: "POST",
    headers: {
      Authorization: `Bearer ${env.metaWhatsAppAccessToken}`,
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(8_000),
  });
  const data = await response.json().catch(() => ({}));
  const message = Array.isArray(data.messages) ? data.messages[0] : undefined;
  return {
    ok: response.ok,
    status: response.status,
    sid: typeof message?.id === "string" ? message.id : undefined,
    messageStatus: typeof message?.message_status === "string" ? message.message_status : undefined,
    error: response.ok ? undefined : data,
    data,
  };
}
