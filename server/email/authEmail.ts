/**
 * Branded account emails: Firebase creates the one-time link, ReadMood sends the
 * email (server/email/smtp.ts) and the link opens ReadMood's /auth/action page.
 * Without SMTP_USER / SMTP_PASS this is "not configured" and callers fall back to
 * Firebase's built-in emails.
 */
import { z } from 'zod';
import { renderAuthEmail, toReadMoodActionLink, type AuthEmailKind } from '../../shared/email/authEmails.ts';
import { apiRoute, HttpError, readJsonBody, type HttpRequest } from '../http.ts';
import { getAdminAuthClient } from '../firebaseAdmin.ts';
import { clientIp, rateLimit, requireUser } from '../security.ts';
import { requestOrigin } from '../gifts/preview.ts';
import { sendMail, smtpConfigFromEnv, type MailMessage, type SmtpConfig } from './smtp.ts';
import { errorSummary } from '../../shared/redact.ts';

export function isBrandedEmailConfigured(): boolean {
  return smtpConfigFromEnv() !== null;
}

// Swappable in tests.
let transport: (cfg: SmtpConfig, msg: MailMessage) => Promise<void> = sendMail;

/** Sends a branded reset/verification email. Returns false when the account doesn't exist. */
export async function sendBrandedAuthEmail(kind: AuthEmailKind, email: string, siteUrl: string): Promise<boolean> {
  const cfg = smtpConfigFromEnv();
  if (!cfg) throw new HttpError(503, 'Branded email is not configured.', 'email_unconfigured');
  const auth = await getAdminAuthClient();

  let user;
  try {
    user = await auth.getUserByEmail(email);
  } catch (err) {
    if ((err as { code?: string })?.code === 'auth/user-not-found') return false;
    throw err;
  }
  if (user.disabled) return false;
  if (kind === 'verify' && user.emailVerified) return true;

  const settings = { url: `${siteUrl}/`, handleCodeInApp: false };
  const firebaseLink =
    kind === 'reset'
      ? await auth.generatePasswordResetLink(email, settings)
      : await auth.generateEmailVerificationLink(email, settings);
  const link = toReadMoodActionLink(firebaseLink, siteUrl);
  const rendered = renderAuthEmail({ kind, link, email, displayName: user.displayName, siteUrl });

  try {
    await transport(cfg, { to: email, ...rendered });
  } catch (err) {
    // The SMTP error never contains the password or the message body.
    console.error('[auth-email] send failed:', errorSummary(err, 120));
    throw new HttpError(502, 'We couldn’t send the email just now. Please try again.', 'email_send_failed');
  }
  return true;
}

const BodySchema = z.object({
  kind: z.enum(['reset', 'verify']),
  email: z.string().trim().toLowerCase().email().max(254).optional(),
});

const DEFAULT_SITE = 'https://readmood-v2.vercel.app';

/**
 * Where the email's link points. A reset link must never point at a host an
 * attacker chose (Host-header poisoning), so only APP_URL, the default site,
 * AUTH_EMAIL_HOSTS (comma-separated) or localhost are accepted.
 */
export function siteUrlFor(req: HttpRequest, env: NodeJS.ProcessEnv = process.env): string {
  const configured = env.APP_URL?.trim();
  if (configured && /^https:\/\/[^/]+/.test(configured)) return configured.replace(/\/+$/, '');
  const origin = requestOrigin(req).replace(/\/+$/, '');
  let host = '';
  try {
    host = new URL(origin).host.toLowerCase();
  } catch {
    return DEFAULT_SITE;
  }
  const allowed = new Set(
    [new URL(DEFAULT_SITE).host, ...(env.AUTH_EMAIL_HOSTS ?? '').split(',')].map((h) => h.trim().toLowerCase()).filter(Boolean),
  );
  if (allowed.has(host) && origin.startsWith('https://')) return origin;
  if (/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host) && !env.VERCEL) return origin;
  return DEFAULT_SITE;
}

/**
 * POST /api/auth/email
 *   { kind: "reset", email }  signed out is fine; always answers { ok: true } so it
 *                             never reveals whether an account exists.
 *   { kind: "verify" }        signed-in reader; sends to their own address.
 * 503 { code: "email_unconfigured" } tells the client to use Firebase's own email.
 */
export const authEmailHandler = apiRoute({
  POST: async (req, res) => {
    if (!isBrandedEmailConfigured()) {
      throw new HttpError(503, 'Branded email is not configured.', 'email_unconfigured');
    }
    const body = BodySchema.parse(readJsonBody(req));
    const ip = clientIp(req);
    await rateLimit({ key: `auth-email-ip:${ip}`, limit: 10, windowSeconds: 3600, message: 'Too many emails requested. Please try again in an hour.' });

    if (body.kind === 'reset') {
      if (!body.email) throw new HttpError(400, 'Please enter your email address.', 'invalid_request');
      await rateLimit({ key: `auth-email-reset:${body.email}`, limit: 3, windowSeconds: 3600, message: 'We already sent a few reset emails. Please check your inbox (and spam), or try again in an hour.' });
      await sendBrandedAuthEmail('reset', body.email, siteUrlFor(req));
      return res.status(200).json({ ok: true });
    }

    const user = await requireUser(req);
    if (!user.email) throw new HttpError(400, 'This account has no email address.', 'no_email');
    await rateLimit({ key: `auth-email-verify:${user.uid}`, limit: 3, windowSeconds: 3600, message: 'We already sent a few confirmation emails. Please check your inbox (and spam), or try again in an hour.' });
    await sendBrandedAuthEmail('verify', user.email.toLowerCase(), siteUrlFor(req));
    return res.status(200).json({ ok: true });
  },
});
