export const FORM_QUESTION_TYPES = [
  "short_text",
  "long_text",
  "email",
  "number",
  "date",
  "yes_no",
  "multiple_choice",
  "checkboxes",
  "dropdown",
  "linear_scale",
] as const;

export type FormQuestionType = (typeof FORM_QUESTION_TYPES)[number];

export type FormQuestion = {
  id: string;
  type: FormQuestionType;
  title: string;
  description: string;
  required: boolean;
  options: string[];
  scaleMin: number | null;
  scaleMax: number | null;
};

export type FormSchema = {
  questions: FormQuestion[];
};

export type ProjectFormStatus = "draft" | "published" | "closed" | "archived" | "trashed";

export type ProjectForm = {
  id: string;
  projectId: string;
  ownerUid: string;
  title: string;
  description: string;
  formSchema: FormSchema;
  status: ProjectFormStatus;
  shareToken: string;
  responseCount: number;
  settings: Record<string, unknown>;
  metadata: Record<string, unknown>;
  publishedAt: string | null;
  closedAt: string | null;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
};

export type ProjectFormResponse = {
  id: string;
  formId: string;
  answers: Record<string, unknown>;
  respondent: Record<string, unknown>;
  ipHash: string;
  userAgent: string;
  metadata: Record<string, unknown>;
  submittedAt: string;
  createdAt: string;
};

export type CreateFormInput = {
  title?: string;
  description?: string;
  formSchema?: unknown;
  settings?: Record<string, unknown>;
  metadata?: Record<string, unknown>;
};

export type UpdateFormInput = Partial<CreateFormInput> & {
  status?: ProjectFormStatus;
};

export type FormFilter = {
  search?: string;
  status?: ProjectFormStatus;
  sortBy?: "created_at" | "updated_at" | "title";
  sortOrder?: "asc" | "desc";
  page?: number;
  limit?: number;
};

export type GeneratedFormPayload = {
  title?: unknown;
  description?: unknown;
  questions?: unknown;
};
