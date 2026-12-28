import { getDb } from "../../lib/db";
import { toJsonValue } from "../../lib/repository-helpers";
import type {
  CreateFormInput,
  FormFilter,
  ProjectForm,
  ProjectFormResponse,
  UpdateFormInput,
} from "./types";

const FORM_SORT_COLUMNS: Record<string, string> = {
  created_at: "created_at",
  updated_at: "updated_at",
  title: "title",
};

function buildFormFilter(filter?: FormFilter) {
  const clauses = ["project_id = $1", "deleted_at IS NULL"];
  const params: string[] = [];

  if (filter?.status) {
    params.push(filter.status);
    clauses.push(`status = $${params.length + 1}`);
  }
  if (filter?.search) {
    params.push(`%${filter.search}%`);
    clauses.push(`title ILIKE $${params.length + 1}`);
  }

  return { clauses, params };
}

export const formRepository = {
  async findByProjectId(projectId: string, filter?: FormFilter): Promise<ProjectForm[]> {
    const db = getDb();
    const { clauses, params } = buildFormFilter(filter);
    const sortBy = FORM_SORT_COLUMNS[filter?.sortBy || "created_at"] ?? "created_at";
    const sortOrder = filter?.sortOrder === "asc" ? "ASC" : "DESC";

    let query = `
      SELECT * FROM project_forms
      WHERE ${clauses.join(" AND ")}
      ORDER BY "${sortBy}" ${sortOrder}
    `;

    const queryParams: Array<string | number> = [projectId, ...params];
    if (filter?.limit) {
      const offset = ((filter.page || 1) - 1) * filter.limit;
      queryParams.push(filter.limit);
      query += ` LIMIT $${queryParams.length}`;
      queryParams.push(offset);
      query += ` OFFSET $${queryParams.length}`;
    }

    const rows = await db.unsafe(query, queryParams);
    return rows.map((row) => this.mapRowToForm(row));
  },

  async countByProjectId(projectId: string, filter?: FormFilter): Promise<number> {
    const db = getDb();
    const { clauses, params } = buildFormFilter(filter);
    const [result] = await db.unsafe(
      `SELECT COUNT(*)::int AS count FROM project_forms WHERE ${clauses.join(" AND ")}`,
      [projectId, ...params],
    );
    return result?.count ?? 0;
  },

  async findById(id: string): Promise<ProjectForm | null> {
    const db = getDb();
    const rows = await db`
      SELECT * FROM project_forms
      WHERE id = ${id}
      AND deleted_at IS NULL
    `;
    return rows[0] ? this.mapRowToForm(rows[0]) : null;
  },

  async findByShareToken(shareToken: string): Promise<ProjectForm | null> {
    const db = getDb();
    const rows = await db`
      SELECT f.* FROM project_forms f
      JOIN workspace_projects p
        ON p.id = f.project_id
        AND p.deleted_at IS NULL
      JOIN workspaces w
        ON w.id = p.workspace_id
        AND w.deleted_at IS NULL
      WHERE f.share_token = ${shareToken}
      AND f.deleted_at IS NULL
    `;
    return rows[0] ? this.mapRowToForm(rows[0]) : null;
  },

  async create(
    projectId: string,
    ownerUid: string,
    shareToken: string,
    data: CreateFormInput & { formSchema: unknown },
  ): Promise<ProjectForm> {
    const db = getDb();
    const rows = await db`
      INSERT INTO project_forms (
        project_id, owner_uid, title, description, form_schema, share_token, settings, metadata
      ) VALUES (
        ${projectId}, ${ownerUid}, ${data.title || "Untitled form"}, ${data.description || ""},
        ${db.json(toJsonValue(data.formSchema))}, ${shareToken},
        ${db.json(toJsonValue(data.settings || {}))}, ${db.json(toJsonValue(data.metadata || {}))}
      )
      RETURNING *
    `;
    return this.mapRowToForm(rows[0]);
  },

  async update(id: string, data: UpdateFormInput & { publishedAt?: string | null; closedAt?: string | null }): Promise<ProjectForm> {
    const db = getDb();
    const current = await this.findById(id);
    if (!current) throw new Error("Form not found");

    const setClauses: ReturnType<typeof db>[] = [];
    const push = (column: string, value: unknown, json = false) => {
      setClauses.push(db`${db(column)} = ${json ? db.json(toJsonValue(value)) : (value as any)}`);
    };

    if (data.title !== undefined) push("title", data.title);
    if (data.description !== undefined) push("description", data.description);
    if (data.formSchema !== undefined) push("form_schema", data.formSchema, true);
    if (data.status !== undefined) push("status", data.status);
    if (data.settings !== undefined) push("settings", data.settings, true);
    if (data.metadata !== undefined) push("metadata", data.metadata, true);
    if (data.publishedAt !== undefined) push("published_at", data.publishedAt);
    if (data.closedAt !== undefined) push("closed_at", data.closedAt);

    if (setClauses.length === 0) return current;

    const fragments = setClauses.flatMap((fragment, index) =>
      index === 0 ? [fragment] : [db`, `, fragment],
    );
    const rows = await db`
      UPDATE project_forms
      SET ${fragments}
      WHERE id = ${id}
      RETURNING *
    `;
    return this.mapRowToForm(rows[0]);
  },

  async delete(id: string): Promise<void> {
    const db = getDb();
    await db`
      UPDATE project_forms
      SET deleted_at = NOW(), status = 'trashed'
      WHERE id = ${id}
    `;
  },

  async createResponse(input: {
    formId: string;
    answers: Record<string, unknown>;
    respondent: Record<string, unknown>;
    ipHash: string;
    userAgent: string;
    metadata?: Record<string, unknown>;
  }): Promise<ProjectFormResponse> {
    const db = getDb();
    const rows = await db`
      INSERT INTO project_form_responses (
        form_id, answers, respondent, ip_hash, user_agent, metadata
      ) VALUES (
        ${input.formId}, ${db.json(toJsonValue(input.answers))},
        ${db.json(toJsonValue(input.respondent))}, ${input.ipHash}, ${input.userAgent},
        ${db.json(toJsonValue(input.metadata || {}))}
      )
      RETURNING *
    `;
    return this.mapRowToResponse(rows[0]);
  },

  async listResponses(formId: string, page = 1, limit = 100) {
    const db = getDb();
    const safeLimit = Math.max(1, Math.min(500, limit));
    const offset = (Math.max(1, page) - 1) * safeLimit;
    const rows = await db`
      SELECT * FROM project_form_responses
      WHERE form_id = ${formId}
      ORDER BY submitted_at DESC
      LIMIT ${safeLimit}
      OFFSET ${offset}
    `;
    const [countRow] = await db`
      SELECT COUNT(*)::int AS count FROM project_form_responses
      WHERE form_id = ${formId}
    `;
    return {
      responses: rows.map((row) => this.mapRowToResponse(row)),
      total: Number(countRow?.count ?? 0),
    };
  },

  async listAllResponses(formId: string, batchSize = 500): Promise<ProjectFormResponse[]> {
    const db = getDb();
    const safeBatchSize = Math.max(1, Math.min(500, batchSize));
    const responses: ProjectFormResponse[] = [];
    let cursor: { submittedAt: string; id: string } | null = null;

    while (true) {
      const rows: Record<string, unknown>[] = cursor
        ? await db`
          SELECT *, submitted_at::text AS submitted_at_cursor FROM project_form_responses
          WHERE form_id = ${formId}
          AND (submitted_at, id) < (${cursor.submittedAt}::timestamptz, ${cursor.id}::uuid)
          ORDER BY submitted_at DESC, id DESC
          LIMIT ${safeBatchSize}
        `
        : await db`
          SELECT *, submitted_at::text AS submitted_at_cursor FROM project_form_responses
          WHERE form_id = ${formId}
          ORDER BY submitted_at DESC, id DESC
          LIMIT ${safeBatchSize}
        `;
      responses.push(...rows.map((row) => this.mapRowToResponse(row)));
      if (rows.length < safeBatchSize) break;

      const last = rows[rows.length - 1];
      cursor = {
        submittedAt: String(last.submitted_at_cursor),
        id: String(last.id),
      };
    }

    return responses;
  },

  mapRowToForm(row: Record<string, unknown>): ProjectForm {
    return {
      id: String(row.id),
      projectId: String(row.project_id),
      ownerUid: String(row.owner_uid),
      title: String(row.title),
      description: String(row.description ?? ""),
      formSchema: (row.form_schema as ProjectForm["formSchema"]) ?? { questions: [] },
      status: row.status as ProjectForm["status"],
      shareToken: String(row.share_token),
      responseCount: Number(row.response_count ?? 0),
      settings: (row.settings as Record<string, unknown>) ?? {},
      metadata: (row.metadata as Record<string, unknown>) ?? {},
      publishedAt: row.published_at ? String(row.published_at) : null,
      closedAt: row.closed_at ? String(row.closed_at) : null,
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
      deletedAt: row.deleted_at ? String(row.deleted_at) : null,
    };
  },

  mapRowToResponse(row: Record<string, unknown>): ProjectFormResponse {
    return {
      id: String(row.id),
      formId: String(row.form_id),
      answers: (row.answers as Record<string, unknown>) ?? {},
      respondent: (row.respondent as Record<string, unknown>) ?? {},
      ipHash: String(row.ip_hash ?? ""),
      userAgent: String(row.user_agent ?? ""),
      metadata: (row.metadata as Record<string, unknown>) ?? {},
      submittedAt: String(row.submitted_at),
      createdAt: String(row.created_at),
    };
  },
};
