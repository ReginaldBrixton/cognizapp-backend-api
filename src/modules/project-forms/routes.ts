import { Elysia, t } from "elysia";

import { cache } from "../../lib/cache";
import { HttpError } from "../../lib/errors";
import { handleRouteError } from "../../lib/route-helpers";
import { isValidUuid, sanitizeInput, VALIDATION_LIMITS } from "../../lib/validation";
import { getClientIp } from "../auth/helpers";
import { resolveAuth } from "../auth/middleware";
import { formService } from "./service";

const FormStatus = t.Union([
  t.Literal("draft"),
  t.Literal("published"),
  t.Literal("closed"),
  t.Literal("archived"),
  t.Literal("trashed"),
]);

const CreateFormBody = t.Object({
  title: t.Optional(t.String({ minLength: 1, maxLength: VALIDATION_LIMITS.TITLE_MAX_LENGTH })),
  description: t.Optional(t.String({ maxLength: VALIDATION_LIMITS.DESCRIPTION_MAX_LENGTH })),
  formSchema: t.Optional(t.Any()),
  settings: t.Optional(t.Any()),
  metadata: t.Optional(t.Any()),
});

const UpdateFormBody = t.Partial(
  t.Object({
    ...CreateFormBody.properties,
    status: FormStatus,
  }),
);

const FormFilterQuery = t.Object({
  search: t.Optional(t.String()),
  status: t.Optional(FormStatus),
  sortBy: t.Optional(t.Union([t.Literal("created_at"), t.Literal("updated_at"), t.Literal("title")])),
  sortOrder: t.Optional(t.Union([t.Literal("asc"), t.Literal("desc")])),
  page: t.Optional(t.Number({ minimum: 1 })),
  limit: t.Optional(t.Number({ minimum: 1, maximum: 100 })),
});

const SubmitResponseBody = t.Object({
  answers: t.Any(),
  respondent: t.Optional(t.Any()),
  website: t.Optional(t.String({ maxLength: 200 })),
});

function validateProjectParams(workspaceId: string, projectId: string, formId?: string) {
  if (!isValidUuid(workspaceId) || !isValidUuid(projectId) || (formId && !isValidUuid(formId))) {
    throw new HttpError(400, "invalid_uuid", "Invalid ID");
  }
}

function validateShareToken(shareToken: string) {
  if (!/^[a-f0-9]{32,64}$/i.test(shareToken)) {
    throw new HttpError(400, "invalid_share_token", "Invalid form link");
  }
}

async function checkRateLimit(key: string, limit: number, ttlSeconds: number, message: string) {
  const count = await cache.increment(key, ttlSeconds);
  if (count > limit) {
    throw new HttpError(429, "rate_limited", message);
  }
}

export const formRoutes = new Elysia({
  prefix: "/api/workspace/:workspaceId/projects/:projectId/forms",
  tags: ["project-forms"],
})
  .onError(handleRouteError)
  .get("/", async ({ headers, params, query }) => {
    validateProjectParams(params.workspaceId, params.projectId);
    const auth = await resolveAuth(headers as any);
    const filter = sanitizeInput(query) as Record<string, unknown>;
    return await formService.listForms(auth.userId, params.workspaceId, params.projectId, filter as any);
  }, { query: FormFilterQuery })
  .post("/", async ({ headers, params, body }) => {
    validateProjectParams(params.workspaceId, params.projectId);
    const auth = await resolveAuth(headers);
    const sanitized = sanitizeInput(body) as any;
    return await formService.createForm(auth.userId, params.workspaceId, params.projectId, sanitized);
  }, { body: CreateFormBody })
  .post("/convert", async ({ request, headers, params, set }) => {
    validateProjectParams(params.workspaceId, params.projectId);
    const auth = await resolveAuth(headers);
    await checkRateLimit(
      `project-form-convert:${auth.userId}`,
      12,
      3600,
      "AI form conversion limit reached. Try again in an hour.",
    );

    let text = "";
    let title = "";
    let file: File | undefined;
    try {
      const contentType = request.headers.get("content-type") ?? "";
      if (contentType.includes("multipart/form-data") || contentType.includes("application/x-www-form-urlencoded")) {
        const form = await request.formData();
        const uploaded = form.get("file");
        if (uploaded !== null && typeof uploaded !== "string") file = uploaded;
        const rawText = form.get("text");
        if (typeof rawText === "string") text = rawText.trim();
        const rawTitle = form.get("title");
        if (typeof rawTitle === "string") title = rawTitle.trim();
      } else if (contentType.includes("application/json")) {
        const input = (await request.json()) as { text?: unknown; title?: unknown };
        if (typeof input?.text === "string") text = input.text.trim();
        if (typeof input?.title === "string") title = input.title.trim();
      }
    } catch {
      throw new HttpError(400, "invalid_questionnaire", "Could not read the questionnaire upload");
    }

    if (file && file.size > 8 * 1024 * 1024) {
      throw new HttpError(413, "file_too_large", "Questionnaire files must be at most 8 MB");
    }
    if (!file && !text) {
      throw new HttpError(400, "missing_questionnaire", "Upload a questionnaire file or paste its text");
    }
    if (text.length > 50000) {
      throw new HttpError(400, "questionnaire_too_long", "Pasted questionnaire text must be at most 50000 characters");
    }

    try {
      const converted = await formService.convertQuestionnaire(auth.userId, params.workspaceId, params.projectId, {
        file: file
          ? {
              buffer: Buffer.from(await file.arrayBuffer()),
              fileName: file.name || "questionnaire",
              mimeType: file.type || "application/octet-stream",
            }
          : undefined,
        text,
        title,
      });
      set.status = 201;
      return converted;
    } catch (error) {
      if (error instanceof HttpError) throw error;
      console.error("[project-forms] AI conversion failed:", error);
      throw new HttpError(502, "ai_conversion_failed", "AI could not convert this questionnaire. You can create the form manually.");
    }
  }, { parse: "none" })
  .get("/:formId", async ({ headers, params }) => {
    validateProjectParams(params.workspaceId, params.projectId, params.formId);
    const auth = await resolveAuth(headers);
    return await formService.getForm(auth.userId, params.workspaceId, params.projectId, params.formId);
  })
  .put("/:formId", async ({ headers, params, body }) => {
    validateProjectParams(params.workspaceId, params.projectId, params.formId);
    const auth = await resolveAuth(headers);
    const sanitized = sanitizeInput(body) as any;
    return await formService.updateForm(auth.userId, params.workspaceId, params.projectId, params.formId, sanitized);
  }, { body: UpdateFormBody })
  .delete("/:formId", async ({ headers, params }) => {
    validateProjectParams(params.workspaceId, params.projectId, params.formId);
    const auth = await resolveAuth(headers);
    return await formService.deleteForm(auth.userId, params.workspaceId, params.projectId, params.formId);
  })
  .post("/:formId/publish", async ({ headers, params }) => {
    validateProjectParams(params.workspaceId, params.projectId, params.formId);
    const auth = await resolveAuth(headers);
    return await formService.publishForm(auth.userId, params.workspaceId, params.projectId, params.formId);
  })
  .post("/:formId/close", async ({ headers, params }) => {
    validateProjectParams(params.workspaceId, params.projectId, params.formId);
    const auth = await resolveAuth(headers);
    return await formService.closeForm(auth.userId, params.workspaceId, params.projectId, params.formId);
  })
  .post("/:formId/duplicate", async ({ headers, params }) => {
    validateProjectParams(params.workspaceId, params.projectId, params.formId);
    const auth = await resolveAuth(headers);
    return await formService.duplicateForm(auth.userId, params.workspaceId, params.projectId, params.formId);
  })
  .get("/:formId/responses", async ({ headers, params, query }) => {
    validateProjectParams(params.workspaceId, params.projectId, params.formId);
    const auth = await resolveAuth(headers);
    return await formService.listResponses(
      auth.userId,
      params.workspaceId,
      params.projectId,
      params.formId,
      Number(query.page ?? 1),
      Number(query.limit ?? 100),
    );
  }, {
    query: t.Object({
      page: t.Optional(t.Number({ minimum: 1 })),
      limit: t.Optional(t.Number({ minimum: 1, maximum: 500 })),
    }),
  })
  .get("/:formId/responses/export", async ({ headers, params }) => {
    validateProjectParams(params.workspaceId, params.projectId, params.formId);
    const auth = await resolveAuth(headers);
    const result = await formService.exportResponsesCsv(auth.userId, params.workspaceId, params.projectId, params.formId);
    return new Response(result.csv, {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="${result.filename}"`,
      },
    });
  });

export const publicFormRoutes = new Elysia({ prefix: "/api/public/forms", tags: ["public-forms"] })
  .onError(handleRouteError)
  .get("/:shareToken", async ({ params }) => {
    validateShareToken(params.shareToken);
    return await formService.getPublicForm(params.shareToken);
  })
  .post("/:shareToken/responses", async ({ headers, params, body }) => {
    validateShareToken(params.shareToken);
    if (body.website) {
      return { success: true, message: "Your response has been recorded." };
    }
    const ip = getClientIp(headers as any, "unknown");
    await checkRateLimit(
      `public-form-submit:${params.shareToken}:${ip}`,
      12,
      3600,
      "Too many responses from this network. Try again later.",
    );
    const result = await formService.submitPublicResponse(params.shareToken, {
      answers: sanitizeInput(body.answers),
      respondent: sanitizeInput(body.respondent ?? {}),
      ip,
      userAgent: String(headers["user-agent"] ?? ""),
    });
    return { success: true, ...result };
  }, { body: SubmitResponseBody });
