import { Type } from "typebox";

export const MIN_TIMEOUT_SECONDS = 0;
export const MAX_TIMEOUT_SECONDS = 3600;
export const MIN_OPTIONS = 2;
export const MAX_OPTIONS = 7;

const optionSchema = Type.Object({
  label: Type.String({ description: "2-5 words." }),
  description: Type.Optional(Type.String()),
});

const questionSchema = Type.Object({
  id: Type.Optional(Type.String()),
  question: Type.String({
    description: "Be specific.",
  }),
  header: Type.Optional(Type.String()),
  options: Type.Array(optionSchema, {
    minItems: MIN_OPTIONS,
    maxItems: MAX_OPTIONS,
  }),
  recommended: Type.Optional(
    Type.Integer({ description: "Your pick, by index (0 = first)." }),
  ),
  multi: Type.Optional(Type.Boolean({ description: "Space toggles options." })),
});

export const askUserQuestionParamsSchema = Type.Object({
  questions: Type.Array(questionSchema),
  timeoutSeconds: Type.Optional(
    Type.Integer({
      maximum: MAX_TIMEOUT_SECONDS,
      description: "Auto-picks recommended after idle.",
    }),
  ),
});
