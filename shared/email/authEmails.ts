// ReadMood account emails (password reset, email verification), in the app's
// paper / terracotta / mustard theme. Table-based with inline styles so they
// render in Gmail, Outlook and Apple Mail. Every email also has a plain-text part.

import { escapeHtml } from '../format.ts';

export type AuthEmailKind = 'reset' | 'verify';

export interface AuthEmailInput {
  kind: AuthEmailKind;
  /** The one-time link to ReadMood's /auth/action page. */
  link: string;
  email: string;
  displayName?: string | null;
  /** e.g. https://readmood-v2.vercel.app */
  siteUrl: string;
}

export interface RenderedEmail {
  subject: string;
  html: string;
  text: string;
}

const C = {
  paper: '#F6F1E7',
  card: '#FFFDF8',
  ink: '#1B1A17',
  muted: '#6B665B',
  line: '#E3DAC8',
  terracotta: '#D9593D',
  button: '#B8452C', // terracotta darkened for 4.5:1 contrast with white text
  mustard: '#E8B431',
};
const serif = "Georgia, 'Times New Roman', serif";
const sans = "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif";

const p = (html: string) =>
  `<p style="margin:0 0 12px;font-family:${sans};font-size:16px;line-height:1.6;color:${C.ink};">${html}</p>`;

interface Copy {
  subject: string;
  preheader: string;
  heading: string;
  paragraphs: string[]; // already-escaped HTML
  button: string;
  expiry: string;
  note: string;
  text: string[];
}

function copyFor({ kind, email, displayName }: AuthEmailInput): Copy {
  const safeEmail = escapeHtml(email);
  const name = displayName?.trim() ? escapeHtml(displayName.trim().slice(0, 60)) : null;
  if (kind === 'reset') {
    return {
      subject: 'Reset your ReadMood password',
      preheader: 'Choose a new password for your ReadMood account.',
      heading: 'Reset your password',
      paragraphs: [
        name ? `Hello ${name},` : 'Hello,',
        `We received a request to reset the password for the ReadMood account <strong>${safeEmail}</strong>. Choose a new password with the button below.`,
      ],
      button: 'Choose a new password',
      expiry: 'For your security, this link works once and expires in 1 hour.',
      note: "Didn't ask for this? You can safely ignore this email. Your password stays the same, and no one can change it without this link.",
      text: [
        name ? `Hello ${displayName!.trim()},` : 'Hello,',
        `We received a request to reset the password for the ReadMood account ${email}.`,
        'Choose a new password here (works once, expires in 1 hour):',
      ],
    };
  }
  return {
    subject: 'Confirm your email for ReadMood',
    preheader: 'One quick step and your ReadMood shelves are ready.',
    heading: name ? `Welcome to ReadMood, ${name}` : 'Welcome to ReadMood',
    paragraphs: [
      'Thanks for joining ReadMood, where you find books that fit your mood, language and reading pace.',
      `Please confirm that <strong>${safeEmail}</strong> is your email address.`,
    ],
    button: 'Confirm my email',
    expiry: 'This link works once and expires in 3 days.',
    note: "Didn't create a ReadMood account? You can ignore this email and nothing will happen.",
    text: [
      name ? `Welcome to ReadMood, ${displayName!.trim()}!` : 'Welcome to ReadMood!',
      `Please confirm that ${email} is your email address:`,
    ],
  };
}

export function renderAuthEmail(input: AuthEmailInput): RenderedEmail {
  const c = copyFor(input);
  const link = escapeHtml(input.link);
  const site = escapeHtml(input.siteUrl.replace(/\/+$/, ''));
  const siteLabel = escapeHtml(input.siteUrl.replace(/^https?:\/\//, '').replace(/\/+$/, ''));

  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light only"><title>${escapeHtml(c.subject)}</title></head>
<body style="margin:0;padding:0;background:${C.paper};">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:${C.paper};">${escapeHtml(c.preheader)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:${C.paper};"><tr><td align="center" style="padding:32px 16px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:560px;">
<tr><td style="padding:0 4px 18px;">
<a href="${site}" style="text-decoration:none;font-family:${serif};font-size:26px;font-weight:700;color:${C.ink};">
<span style="display:inline-block;width:14px;height:18px;background:${C.terracotta};border-radius:2px 2px 0 0;vertical-align:-2px;margin-right:8px;"></span>Read<span style="color:${C.terracotta};font-style:italic;font-weight:400;">Mood</span></a>
</td></tr>
<tr><td style="background:${C.card};border:1px solid ${C.line};border-radius:16px;padding:36px 32px;">
<div style="height:4px;width:56px;background:${C.mustard};border-radius:2px;margin:0 0 22px;line-height:4px;font-size:0;">&nbsp;</div>
<h1 style="margin:0 0 14px;font-family:${serif};font-size:24px;line-height:1.3;font-weight:700;color:${C.ink};">${c.heading}</h1>
${c.paragraphs.map(p).join('\n')}
<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:26px 0 10px;"><tr><td style="border-radius:10px;background:${C.button};">
<a href="${link}" style="display:inline-block;padding:14px 28px;font-family:${sans};font-size:16px;font-weight:600;color:#FFFFFF;text-decoration:none;border-radius:10px;">${c.button}</a>
</td></tr></table>
<p style="margin:0 0 4px;font-family:${sans};font-size:14px;line-height:1.6;color:${C.muted};">${c.expiry}</p>
<p style="margin:16px 0 0;font-family:${sans};font-size:13px;line-height:1.6;color:${C.muted};">Button not working? Copy and paste this link into your browser:<br><a href="${link}" style="color:${C.button};word-break:break-all;">${link}</a></p>
<p style="margin:28px 0 0;padding-top:20px;border-top:1px solid ${C.line};font-family:${sans};font-size:13px;line-height:1.6;color:${C.muted};">${c.note}</p>
</td></tr>
<tr><td style="padding:22px 4px 0;font-family:${sans};font-size:12px;line-height:1.6;color:${C.muted};text-align:center;">
ReadMood &middot; Books for every mood, across Indian literature and global classics<br>
<a href="${site}" style="color:${C.muted};">${siteLabel}</a><br>
This is an automated message about your ReadMood account. ReadMood will never ask for your password by email.
</td></tr>
</table></td></tr></table>
</body></html>`;

  const text = [
    ...c.text,
    input.link,
    '',
    c.note,
    '',
    '— ReadMood',
    input.siteUrl,
  ].join('\n');

  return { subject: c.subject, html, text };
}

/**
 * Firebase's generate*Link returns a link to its default handler
 * (…firebaseapp.com/__/auth/action?mode=…&oobCode=…). Point it at ReadMood's
 * own /auth/action page instead, keeping only the parameters that page reads.
 */
export function toReadMoodActionLink(firebaseLink: string, siteUrl: string): string {
  const src = new URL(firebaseLink);
  const out = new URL('/auth/action', siteUrl);
  for (const key of ['mode', 'oobCode', 'continueUrl', 'lang']) {
    const v = src.searchParams.get(key);
    if (v) out.searchParams.set(key, v);
  }
  if (!out.searchParams.get('mode') || !out.searchParams.get('oobCode')) {
    throw new Error('Firebase link is missing mode or oobCode.');
  }
  return out.toString();
}
