import { z } from "zod";

const objectId = (label) =>
  z.string({ error: `${label} e obrigatorio.` }).regex(/^[a-f\d]{24}$/i, `${label} invalido.`);

function isValidDateOnly(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return false;

  const [, year, month, day] = match.map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
  );
}

const instant = z.iso.datetime({ offset: true });

// Uma data sem horario vale o dia em UTC; para o dia local, o cliente envia os instantes.
const dateBoundary = (timeOfDay) =>
  z
    .string({ error: "Data deve ser informada como YYYY-MM-DD ou instante ISO 8601." })
    .refine(
      (value) => isValidDateOnly(value) || instant.safeParse(value).success,
      "Data deve ser valida e usar YYYY-MM-DD ou um instante ISO 8601 com fuso.",
    )
    .transform((value) => new Date(isValidDateOnly(value) ? `${value}T${timeOfDay}Z` : value));

export const listHistorySchema = z.object({
  body: z.object({}).strict().default({}),
  params: z.object({
    groupId: objectId("Identificador do grupo"),
  }),
  query: z
    .object({
      from: dateBoundary("00:00:00.000").optional(),
      to: dateBoundary("23:59:59.999").optional(),
      gameId: objectId("Identificador do jogo").optional(),
      participantId: objectId("Identificador do participante").optional(),
      page: z.coerce
        .number({ error: "Pagina deve ser um numero." })
        .int("Pagina deve ser um numero inteiro.")
        .min(1, "Pagina deve ser maior ou igual a 1.")
        .default(1),
      limit: z.coerce
        .number({ error: "Limite deve ser um numero." })
        .int("Limite deve ser um numero inteiro.")
        .min(1, "Limite deve ser maior ou igual a 1.")
        .max(100, "Limite nao pode ser maior que 100.")
        .default(20),
    })
    .strict()
    .superRefine((value, context) => {
      if (value.from && value.to && value.from > value.to) {
        context.addIssue({
          code: "custom",
          path: ["to"],
          message: "Data final deve ser igual ou posterior a data inicial.",
        });
      }
    })
    .default({}),
});
