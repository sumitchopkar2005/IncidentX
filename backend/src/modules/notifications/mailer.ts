import nodemailer from 'nodemailer';
import { env } from '../../config/env';

export const mailTransport = nodemailer.createTransport({
  host: env.SMTP_HOST,
  port: env.SMTP_PORT,
  secure: env.SMTP_SECURE,
  ignoreTLS: !env.SMTP_SECURE,
  connectionTimeout: 5000,
  greetingTimeout: 5000,
  socketTimeout: 10000,
});

export async function verifySmtp(): Promise<{ ok: boolean; error?: string }> {
  try {
    await mailTransport.verify();
    return { ok: true };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : 'SMTP verification failed' };
  }
}

export async function sendEmail(message: { to: string; subject: string; html: string; text: string }) {
  return mailTransport.sendMail({
    from: env.SMTP_FROM,
    to: message.to,
    subject: message.subject,
    html: message.html,
    text: message.text,
  });
}
