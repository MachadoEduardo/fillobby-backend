import { z } from "zod";
const objectId = (label) =>
  z.string({ error: `${label} e obrigatorio.` }).regex(/^[a-f\d]{24}$/i, `${label} invalido.`);

const groupParams = z.object({ groupId: objectId("Identificador do grupo") });
const sessionParams = groupParams.extend({
  sessionId: objectId("Identificador da partida"),
});

const emptyQuery = z.object({}).strict().default({});

const statusFilter = z
  .string()
  .transform((value) =>
    value
      .split(",")
      .map((status) => status.trim())
      .filter(Boolean),
  )
  .refine(
    (values) =>
      values.length > 0 &&
      values.every((status) =>
        ["DRAFT", "READY", "PLAYING", "COMPLETED", "CANCELLED"].includes(status),
      ),
    "Status da partida invalido.",
  )
  .optional();

export const sessionParamSchema = z.object({
  body: z.object({}).strict().default({}),
  params: sessionParams,
  query: emptyQuery,
});
export const createSessionSchema = z.object({
  body: z.object({ queueItemId: objectId("Identificador da sugestão") }).strict(),
  params: groupParams,
  query: emptyQuery,
});
export const listSessionsSchema = z.object({
  body: z.object({}).strict().default({}),
  params: groupParams,
  query: z
    .object({
      status: statusFilter,
      page: z.coerce.number().int().min(1).default(1),
      limit: z.coerce.number().int().min(1).max(100).default(20),
    })
    .strict()
    .default({}),
});
export const selectParticipantsSchema = z.object({
  body: z
    .object({
      participantIds: z
        .array(objectId("Identificador do participante"))
        .min(1, "Informe ao menos um participante.")
        .superRefine((values, context) => {
          if (new Set(values).size !== values.length) {
            context.addIssue({
              code: "custom",
              message: "Informe participantes sem duplicatas.",
            });
          }
        }),
    })
    .strict(),
  params: sessionParams,
  query: emptyQuery,
});

export const readinessSchema = z.object({
  body: z.object({}).strict().default({}),
  params: sessionParams,
  query: emptyQuery,
});

export const selfEnrollmentSchema = z.object({
  body: z.object({ enabled: z.boolean() }).strict(),
  params: sessionParams,
  query: emptyQuery,
});

export const adjustParticipantsSchema = z.object({
  body: z
    .object({
      addIds: z.array(objectId("Identificador do participante")),
      removeIds: z.array(objectId("Identificador do participante")),
    })
    .strict()
    .superRefine((value, context) => {
      const ids = [...value.addIds, ...value.removeIds];
      if (new Set(ids.map((id) => id.toLowerCase())).size !== ids.length)
        context.addIssue({ code: "custom", message: "Nao repita participantes." });
    }),
  params: sessionParams,
  query: emptyQuery,
});
