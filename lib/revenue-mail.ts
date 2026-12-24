import nodemailer from 'nodemailer';
import { z } from 'zod';

// Send codes only to the password-reset sender, never to admin or booking addresses.
export function getRevenueRecipient(): string | null {
  const recipient = process.env.GMAIL_USER?.trim();
  if (!recipient || !process.env.GMAIL_APP_PASSWORD?.trim()
    || /[,;\r\n]/.test(recipient) || !z.string().email().safeParse(recipient).success) return null;
  return recipient;
}

export async function sendRevenueOtp(code: string): Promise<void> {
  const to = getRevenueRecipient();
  if (!to || !/^\d{6}$/.test(code)) throw new Error('Revenue verification unavailable');
  // Use the booking sender with separate timeouts so a mail outage cannot stall checkout.
  const mail = nodemailer.createTransport({
    service: 'gmail',
    auth: { user: to, pass: process.env.GMAIL_APP_PASSWORD },
    connectionTimeout: 10_000, greetingTimeout: 10_000, socketTimeout: 15_000,
  });
  const result = await mail.sendMail({
    from: `"EmiGuild" <${to}>`,
    to,
    subject: 'EmiGuild revenue verification',
    text: [
      `Your EmiGuild revenue code is ${code}.`,
      'It expires in 5 minutes and can be used once.',
      'Enter it only on the admin screen where you requested it. Never share this code.',
      'If you did not request access, ignore this message and check your admin account.',
    ].join('\n\n'),
  });
  if (result.accepted.length !== 1) throw new Error('Revenue verification delivery failed');
}
