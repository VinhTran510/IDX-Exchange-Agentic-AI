// The only place that talks to a mail server. Credentials come from the environment (.env.agent) and are never logged.
import type { Mail, Transport } from "./emailDrafts.ts";

export interface EmailConfig {
  user: string;
  password: string;
  allowedRecipients: string[];
}

/** Reads EMAIL_USER, EMAIL_PASSWORD (a Gmail app password) and EMAIL_ALLOWED_RECIPIENTS (comma-separated; defaults to EMAIL_USER). */
export function readEmailConfig(env: Record<string, string | undefined>): EmailConfig | null {
  const user = env.EMAIL_USER?.trim();
  const password = env.EMAIL_PASSWORD?.trim();
  if (!user || !password) return null;
  const list = (env.EMAIL_ALLOWED_RECIPIENTS ?? user).split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
  return { user, password, allowedRecipients: list };
}

export async function gmailTransport(cfg: EmailConfig): Promise<Transport> {
  const { default: nodemailer } = await import("nodemailer"); // loaded only when something is really being sent
  const transporter = nodemailer.createTransport({ service: "gmail", auth: { user: cfg.user, pass: cfg.password } });
  return {
    async send(mail: Mail) {
      await transporter.sendMail({ from: cfg.user, to: mail.to, subject: mail.subject, text: mail.text });
    },
  };
}
