import { Type } from "typebox";

const optionSchema = Type.Object({
  label: Type.String({ description: "2-5 words." }),
  description: Type.Optional(Type.String({ description: "Trade-offs." })),
});

const questionSchema = Type.Object({
  id: Type.Optional(Type.String({ description: "Defaults to q1, q2..." })),
  question: Type.String({
    description: "Be specific: the user must know exactly what they're deciding.",
  }),
  header: Type.Optional(Type.String({ description: "Chip above the question." })),
  options: Type.Array(optionSchema, {
    minItems: 2,
    maxItems: 5,
    description: "2-5. 'Type custom instruction...' is always appended - never supply one.",
  }),
  recommended: Type.Optional(
    Type.Integer({ description: "Which option you'd pick, by position (0 = first)." }),
  ),
  multi: Type.Optional(
    Type.Boolean({ description: "Allow selecting several options (Space toggles)." }),
  ),
  multiSelect: Type.Optional(
    Type.Boolean({ description: "Alias for multi, for AskUserQuestion compatibility." }),
  ),
});

export const askUserQuestionParamsSchema = Type.Object({
  questions: Type.Array(questionSchema, {
    description: "Asked one at a time; answers correlate by id.",
  }),
  timeoutSeconds: Type.Optional(
    Type.Integer({
      minimum: 1,
      maximum: 3600,
      description:
        "Idle seconds before the recommended option is auto-selected; requires recommended on every question.",
    }),
  ),
});
