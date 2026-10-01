import { Resend } from "resend";
import env from "../../config/env.js";
import AppError from "../../shared/errors/AppError.js";

export async function sendAccountEmail({ to, purpose, token }) {
  if (!env.resendApiKey || !env.mailFrom) {
    throw new AppError("EMAIL_UNAVAILABLE", "Envio de e-mail indisponivel no momento.", 503);
  }

  const path = purpose === "verify" ? "/verify-email" : "/reset-password";
  const link = new URL(path, env.appPublicUrl);
  link.searchParams.set("token", token);
  const subject =
    purpose === "verify" ? "Confirme seu e-mail no Fillobby" : "Recupere sua senha no Fillobby";
  let result;
  try {
    const resend = new Resend(env.resendApiKey);
    result = await resend.emails.send({
      from: env.mailFrom,
      to: [to],
      subject,
      text: `Abra este link para continuar: ${link.toString()}\n\nSe nao foi voce, ignore esta mensagem.`,
      html: `<p>Abra <a href="${link.toString()}">este link</a> para continuar no Fillobby.</p><p>Se não foi você, ignore esta mensagem.</p>`,
    });
  } catch (error) {
    console.error("Falha de conexão com o Resend:", error.message);
    throw new AppError("EMAIL_UNAVAILABLE", "Envio de e-mail indisponivel no momento.", 503);
  }

  if (result.error) {
    console.error("Falha no envio pelo Resend:", {
      code: result.error.name,
      status: result.error.statusCode,
      message: result.error.message,
    });
    throw new AppError("EMAIL_UNAVAILABLE", "Envio de e-mail indisponivel no momento.", 503);
  }
}
