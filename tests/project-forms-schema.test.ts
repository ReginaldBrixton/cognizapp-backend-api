import { describe, expect, it } from "bun:test";

import { HttpError } from "../src/lib/errors";
import {
  normalizeFormSchema,
  normalizeRespondent,
  validateFormAnswers,
} from "../src/modules/project-forms/schema";

describe("normalizeFormSchema", () => {
  it("normalizes AI-style questionnaire fields", () => {
    const schema = normalizeFormSchema({
      questions: [
        {
          type: "multiple choice",
          question: "What is your highest qualification?",
          choices: ["Degree", "Masters", "Degree"],
          required: true,
        },
        {
          type: "paragraph",
          title: "Explain your research experience",
        },
      ],
    });

    expect(schema.questions).toHaveLength(2);
    expect(schema.questions[0]?.type).toBe("multiple_choice");
    expect(schema.questions[0]?.options).toEqual(["Degree", "Masters"]);
    expect(schema.questions[0]?.required).toBe(true);
    expect(schema.questions[1]?.type).toBe("long_text");
  });

  it("rejects choice questions without options", () => {
    expect(() =>
      normalizeFormSchema({
        questions: [{ type: "dropdown", title: "Choose one" }],
      }),
    ).toThrow(HttpError);
  });
});

describe("validateFormAnswers", () => {
  const schema = normalizeFormSchema({
    questions: [
      { id: "email", type: "email", title: "Email", required: true },
      { id: "age", type: "number", title: "Age" },
      { id: "methods", type: "checkboxes", title: "Methods", options: ["Survey", "Interview"] },
      { id: "score", type: "linear_scale", title: "Score", scaleMin: 1, scaleMax: 5 },
    ],
  });

  it("validates and normalizes supported answer types", () => {
    const answers = validateFormAnswers(schema, {
      email: "USER@EXAMPLE.COM",
      age: "24",
      methods: ["Survey", "Interview"],
      score: "4",
      ignored: "not stored",
    });

    expect(answers).toEqual({
      email: "user@example.com",
      age: 24,
      methods: ["Survey", "Interview"],
      score: 4,
    });
  });

  it("requires required questions", () => {
    expect(() => validateFormAnswers(schema, {})).toThrow(HttpError);
  });

  it("rejects values outside linear scale", () => {
    expect(() =>
      validateFormAnswers(schema, {
        email: "user@example.com",
        score: 6,
      }),
    ).toThrow(HttpError);
  });
});

describe("normalizeRespondent", () => {
  it("keeps only valid respondent name and email", () => {
    expect(
      normalizeRespondent({
        name: "  Ama   Mensah  ",
        email: "AMA@EXAMPLE.COM",
        role: "ignored",
      }),
    ).toEqual({ name: "Ama Mensah", email: "ama@example.com" });
  });
});
