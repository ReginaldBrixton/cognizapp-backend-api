import { randomUUID } from "node:crypto";

import { HttpError } from "../../lib/errors";
import type { FormQuestion, FormQuestionType, FormSchema } from "./types";

const CHOICE_TYPES = new Set<FormQuestionType>([
  "multiple_choice",
  "checkboxes",
  "dropdown",
]);

const TYPE_ALIASES: Record<string, FormQuestionType> = {
  short: "short_text",
  shortanswer: "short_text",
  short_answer: "short_text",
  text: "short_text",
  input: "short_text",
  paragraph: "long_text",
  long: "long_text",
  longanswer: "long_text",
  long_answer: "long_text",
  textarea: "long_text",
  emailaddress: "email",
  email_address: "email",
  numeric: "number",
  integer: "number",
  decimal: "number",
  datetime: "date",
  boolean: "yes_no",
  yesno: "yes_no",
  "yes/no": "yes_no",
  truefalse: "yes_no",
  true_false: "yes_no",
  radio: "multiple_choice",
  singlechoice: "multiple_choice",
  single_choice: "multiple_choice",
  multiplechoice: "multiple_choice",
  checkbox: "checkboxes",
  checkbox_group: "checkboxes",
  multi_select: "checkboxes",
  multiselect: "checkboxes",
  select: "dropdown",
  drop_down: "dropdown",
  scale: "linear_scale",
  rating: "linear_scale",
  linearscale: "linear_scale",
  linear_scale: "linear_scale",
};

function cleanString(value: unknown, maxLength: number) {
  return typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, maxLength) : "";
}

function normalizeType(value: unknown, options: string[]): FormQuestionType {
  const raw = cleanString(value, 60).toLowerCase().replace(/[\s-]+/g, "_");
  if (
    raw === "short_text" ||
    raw === "long_text" ||
    raw === "email" ||
    raw === "number" ||
    raw === "date" ||
    raw === "yes_no" ||
    raw === "multiple_choice" ||
    raw === "checkboxes" ||
    raw === "dropdown" ||
    raw === "linear_scale"
  ) {
    return raw;
  }
  const compact = raw.replace(/_/g, "");
  const aliased = TYPE_ALIASES[raw] ?? TYPE_ALIASES[compact];
  if (aliased) return aliased;
  return options.length > 0 ? "multiple_choice" : "short_text";
}

function normalizeOptions(value: unknown) {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const options: string[] = [];
  for (const item of value) {
    const option = cleanString(item, 200);
    if (!option || seen.has(option.toLowerCase())) continue;
    seen.add(option.toLowerCase());
    options.push(option);
    if (options.length >= 50) break;
  }
  return options;
}

function normalizeScale(value: unknown, fallback: number) {
  const numberValue = Number(value);
  if (!Number.isFinite(numberValue)) return fallback;
  return Math.max(0, Math.min(10, Math.trunc(numberValue)));
}

export function normalizeFormSchema(input: unknown): FormSchema {
  const source =
    input && typeof input === "object" && !Array.isArray(input)
      ? (input as Record<string, unknown>)
      : {};
  const rawQuestions = Array.isArray(source.questions) ? source.questions : [];
  if (rawQuestions.length > 100) {
    throw new HttpError(400, "too_many_questions", "A form can have at most 100 questions");
  }

  const questionIds = new Set<string>();
  const questions = rawQuestions.map((raw, index): FormQuestion => {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      throw new HttpError(400, "invalid_question", `Question ${index + 1} must be an object`);
    }
    const record = raw as Record<string, unknown>;
    const options = normalizeOptions(record.options ?? record.choices);
    const type = normalizeType(record.type ?? record.questionType, options);
    const title = cleanString(record.title ?? record.question ?? record.label, 500);
    if (!title) {
      throw new HttpError(400, "invalid_question", `Question ${index + 1} needs a title`);
    }
    if (CHOICE_TYPES.has(type) && options.length === 0) {
      throw new HttpError(400, "invalid_question_options", `"${title}" needs at least one option`);
    }

    const scaleMin = type === "linear_scale" ? normalizeScale(record.scaleMin ?? record.min, 1) : null;
    const scaleMax = type === "linear_scale" ? normalizeScale(record.scaleMax ?? record.max, 5) : null;
    if (type === "linear_scale" && scaleMin !== null && scaleMax !== null && scaleMax <= scaleMin) {
      throw new HttpError(400, "invalid_scale", `"${title}" scale max must be greater than min`);
    }

    const id = cleanString(record.id, 80) || randomUUID();
    if (questionIds.has(id)) {
      throw new HttpError(400, "duplicate_question_id", `Question ${index + 1} reuses an id`);
    }
    questionIds.add(id);

    return {
      id,
      type,
      title,
      description: cleanString(record.description ?? record.helpText, 1000),
      required: record.required === true,
      options: CHOICE_TYPES.has(type) ? options : [],
      scaleMin,
      scaleMax,
    };
  });

  return { questions };
}

function isEmptyAnswer(value: unknown) {
  return value === undefined || value === null || value === "" || (Array.isArray(value) && value.length === 0);
}

function invalidAnswer(question: FormQuestion, reason: string): never {
  throw new HttpError(400, "invalid_answer", `"${question.title}": ${reason}`);
}

function validateScalarAnswer(question: FormQuestion, value: unknown) {
  if (typeof value !== "string") return value;
  return value.trim();
}

export function validateFormAnswers(
  schema: FormSchema,
  input: unknown,
): Record<string, unknown> {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new HttpError(400, "invalid_answers", "Answers must be an object keyed by question id");
  }

  const source = input as Record<string, unknown>;
  const answers: Record<string, unknown> = {};

  for (const question of schema.questions) {
    const original = source[question.id];
    const value = validateScalarAnswer(question, original);

    if (isEmptyAnswer(value)) {
      if (question.required) invalidAnswer(question, "this question is required");
      continue;
    }

    switch (question.type) {
      case "short_text": {
        if (typeof value !== "string") invalidAnswer(question, "enter text");
        if (value.length > 1000) invalidAnswer(question, "use at most 1000 characters");
        answers[question.id] = value;
        break;
      }
      case "long_text": {
        if (typeof value !== "string") invalidAnswer(question, "enter text");
        if (value.length > 10000) invalidAnswer(question, "use at most 10000 characters");
        answers[question.id] = value;
        break;
      }
      case "email": {
        if (typeof value !== "string" || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) {
          invalidAnswer(question, "enter a valid email address");
        }
        answers[question.id] = value.toLowerCase();
        break;
      }
      case "number": {
        const numberValue = typeof value === "number" ? value : Number(value);
        if (!Number.isFinite(numberValue)) invalidAnswer(question, "enter a valid number");
        answers[question.id] = numberValue;
        break;
      }
      case "date": {
        if (typeof value !== "string" || Number.isNaN(Date.parse(value))) {
          invalidAnswer(question, "enter a valid date");
        }
        answers[question.id] = value;
        break;
      }
      case "yes_no": {
        if (typeof value === "boolean") {
          answers[question.id] = value;
        } else if (value === "yes" || value === "true") {
          answers[question.id] = true;
        } else if (value === "no" || value === "false") {
          answers[question.id] = false;
        } else {
          invalidAnswer(question, "choose yes or no");
        }
        break;
      }
      case "multiple_choice":
      case "dropdown": {
        if (typeof value !== "string" || !question.options.includes(value)) {
          invalidAnswer(question, "choose one of the provided options");
        }
        answers[question.id] = value;
        break;
      }
      case "checkboxes": {
        if (!Array.isArray(value)) invalidAnswer(question, "choose one or more options");
        const selected = Array.from(
          new Set(
            value.map((item) => {
              if (typeof item !== "string" || !question.options.includes(item)) {
                invalidAnswer(question, "choose only the provided options");
              }
              return item;
            }),
          ),
        );
        if (selected.length === 0) invalidAnswer(question, "choose at least one option");
        answers[question.id] = selected;
        break;
      }
      case "linear_scale": {
        const numberValue = typeof value === "number" ? value : Number(value);
        if (
          !Number.isInteger(numberValue) ||
          numberValue < (question.scaleMin ?? 1) ||
          numberValue > (question.scaleMax ?? 5)
        ) {
          invalidAnswer(
            question,
            `choose a number from ${question.scaleMin ?? 1} to ${question.scaleMax ?? 5}`,
          );
        }
        answers[question.id] = numberValue;
        break;
      }
    }
  }

  return answers;
}

export function normalizeRespondent(input: unknown) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return {};
  const source = input as Record<string, unknown>;
  const respondent: Record<string, unknown> = {};
  const name = cleanString(source.name, 120);
  const email = cleanString(source.email, 254).toLowerCase();
  if (name) respondent.name = name;
  if (email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) respondent.email = email;
  return respondent;
}
