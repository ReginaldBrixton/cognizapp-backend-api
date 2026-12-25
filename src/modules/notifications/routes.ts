import { Elysia, t } from "elysia";

import { HttpError } from "../../lib/errors";
import { fail, ok } from "../../lib/http";
import { metaWhatsAppConfigured, sendWhatsAppNotification } from "../../lib/whatsapp";
import { resolveAuth } from "../auth/middleware";
import { getNotificationChannelPreferences, notificationsRepository } from "./repository";

export const notificationRoutes = new Elysia({ prefix: "/api/user/notifications", tags: ["notifications"] })
  .onError(({ code, error, set }) => {
    if (error instanceof HttpError) {
      set.status = error.status;
      return fail(error.message, error.code);
    }
    if (code === "VALIDATION") {
      set.status = 400;
      return fail("Invalid request body", "invalid_request");
    }
    console.error("[notifications] Error:", error);
    set.status = 500;
    return fail("Internal server error", "internal_error");
  })
  .get(
    "/",
    async ({ headers, query }) => {
      const auth = await resolveAuth(headers);
      const notifications = await notificationsRepository.list(auth.userId, {
        unreadOnly: query.unread_only === "true",
        workspaceId: query.workspace_id || undefined,
        category: query.category || undefined,
        limit: query.limit ? Number(query.limit) : 50,
        offset: query.offset ? Number(query.offset) : 0,
      });
      return ok({ notifications });
    },
    {
      query: t.Object({
        unread_only: t.Optional(t.String()),
        workspace_id: t.Optional(t.String()),
        category: t.Optional(t.String()),
        limit: t.Optional(t.String()),
        offset: t.Optional(t.String()),
      }),
    },
  )
  .get("/unread-count", async ({ headers, query }) => {
    const auth = await resolveAuth(headers);
    const count = await notificationsRepository.unreadCount(auth.userId, query.workspace_id || undefined);
    return ok({ count });
  })
  .patch(
    "/:id/read",
    async ({ headers, params }) => {
      const auth = await resolveAuth(headers);
      const notification = await notificationsRepository.getById(params.id, auth.userId);
      if (!notification) {
        throw new HttpError(404, "not_found", "Notification not found");
      }
      await notificationsRepository.markRead(params.id, auth.userId);
      return ok({ message: "Marked as read" });
    },
  )
  .post(
    "/whatsapp/test",
    async ({ headers, body }) => {
      const auth = await resolveAuth(headers);
      const preferences = await getNotificationChannelPreferences(auth.userId);
      if (!preferences.whatsapp.enabled) {
        throw new HttpError(400, "whatsapp_not_enabled", "Enable WhatsApp notifications before sending a test message");
      }
      if (!preferences.whatsapp.phoneNumber) {
        throw new HttpError(400, "whatsapp_number_required", "Add your WhatsApp number before sending a test message");
      }
      if (!metaWhatsAppConfigured()) {
        throw new HttpError(503, "whatsapp_not_configured", "The Meta WhatsApp Cloud API is not configured yet");
      }

      const result = await sendWhatsAppNotification({
        to: preferences.whatsapp.phoneNumber,
        eventType: "notifications.whatsapp_test",
        title: "WhatsApp notifications enabled",
        message: body.message?.trim() || "This is a test notification from CognizApp. You are now set up to receive WhatsApp updates.",
        actionUrl: "/settings/notifications",
        metadata: { userId: auth.userId },
      });
      if (!result.ok) {
        throw new HttpError(502, "whatsapp_delivery_failed", "Meta WhatsApp Cloud API did not accept the test message", {
          gatewayStatus: result.status,
        });
      }

      return ok({
        message: "Test WhatsApp message sent",
        delivery: {
          status: result.status,
          sid: result.sid,
          messageStatus: result.messageStatus,
        },
      });
    },
    {
      body: t.Object({
        message: t.Optional(t.String({ maxLength: 500 })),
      }),
    },
  )
  .post("/read-all", async ({ headers, query }) => {
    const auth = await resolveAuth(headers);
    await notificationsRepository.markAllRead(auth.userId, query.workspace_id || undefined);
    return ok({ message: "All notifications marked as read" });
  })
  .patch(
    "/:id/archive",
    async ({ headers, params }) => {
      const auth = await resolveAuth(headers);
      const notification = await notificationsRepository.getById(params.id, auth.userId);
      if (!notification) {
        throw new HttpError(404, "not_found", "Notification not found");
      }
      await notificationsRepository.archive(params.id, auth.userId);
      return ok({ message: "Notification archived" });
    },
  );
