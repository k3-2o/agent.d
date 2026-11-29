import { Type } from "typebox";

export const MIN_OPTIONS = 2;
export const MAX_OPTIONS = 5;

const optionSchema = Type.Object({
  label: Type.String({ description: "2-5 words." }),
  description: Type.Optional(Type.String()),
});

const questionSchema = Type.Object({
  id: Type.Optional(Type.String()),
  question: Type.String({
    description: "Be specific.",
  }),
  header: Type.Optional(Type.String({ description: "1-2 words max." })),
  options: Type.Array(optionSchema, {
    minItems: MIN_OPTIONS,
    maxItems: MAX_OPTIONS,
  }),
  recommended: Type.Optional(Type.Integer({ description: "Your pick, by index (0 = first)." })),
  multi: Type.Optional(Type.Boolean({ description: "Allow multiple selections." })),
});

export const askUserQuestionParamsSchema = Type.Object({
  questions: Type.Array(questionSchema, {
    description:
      "Ask one question by default. Batch only independent questions that each block progress.",
    minItems: 1,
    maxItems: 5,
  }),
});
