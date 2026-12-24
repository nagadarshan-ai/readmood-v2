/**
 * Minimal SMTP sender (implicit TLS, AUTH PLAIN) with no npm dependency.
 * Enough for ReadMood's account emails through Gmail or any SMTP provider.
 *
 * Env:
 *   SMTP_USER       login, e.g. you@gmail.com            (required)
 *   SMTP_PASS       app password, e.g. Gmail App Password (required)
 *   SMTP_HOST       default smtp.gmail.com
 *   SMTP_PORT       default 465 (implicit TLS)
 *   MAIL_FROM       sender address, default SMTP_USER
 *   MAIL_FROM_NAME  sender name, default ReadMood
 */
import net from 'node:net';
import tls from 'node:tls';
import { randomUUID } from 'node:crypto';

export interface MailMessage {
  to: string;
  subject: string;
  html: string;
  text: string;
}

export interface SmtpConfig {
  host: string;
  port: number;
  user: string;
  pass: string;
  from: string;
  fromName: string;
  /** false only in tests (plain TCP to a local fake server). */
  secure: boolean;
  timeoutMs: number;
}

export function smtpConfigFromEnv(env: NodeJS.ProcessEnv = process.env): SmtpConfig | null {
  const user = env.SMTP_USER?.trim();
  const pass = env.SMTP_PASS?.replace(/\s+/g, ''); // Gmail shows app passwords as "abcd efgh …"
  if (!user || !pass) return null;
  return {
    host: env.SMTP_HOST?.trim() || 'smtp.gmail.com',
    port: Number(env.SMTP_PORT) || 465,
    user,
    pass,
    from: env.MAIL_FROM?.trim() || user,
    fromName: env.MAIL_FROM_NAME?.trim() || 'ReadMood',
    secure: true,
    timeoutMs: 15_000,
  };
}

const EMAIL_RE = /^[^\s@<>()",;:\\]+@[^\s@<>()",;:\\]+\.[^\s@<>()",;:\\]+$/;
const noBreaks = (s: string) => s.replace(/[\r\n]+/g, ' ').trim();

function encodeWord(s: string): string {
  return /^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${Buffer.from(s, 'utf8').toString('base64')}?=`;
}

function base64Lines(s: string): string {
  return (Buffer.from(s, 'utf8').toString('base64').match(/.{1,76}/g) ?? []).join('\r\n');
}

/** RFC 5322 message with text + HTML alternatives (both base64, so no line-length or dot issues). */
export function buildMime(cfg: Pick<SmtpConfig, 'from' | 'fromName'>, msg: MailMessage, now = new Date()): string {
  if (!EMAIL_RE.test(msg.to) || !EMAIL_RE.test(cfg.from)) throw new Error('Invalid email address.');
  const boundary = `rm-${randomUUID()}`;
  const domain = cfg.from.split('@')[1];
  const name = noBreaks(cfg.fromName).replace(/["\\]/g, '');
  return [
    `From: "${encodeWord(name)}" <${cfg.from}>`,
    `To: <${msg.to}>`,
    `Subject: ${encodeWord(noBreaks(msg.subject))}`,
    `Date: ${now.toUTCString().replace('GMT', '+0000')}`,
    `Message-ID: <${randomUUID()}@${domain}>`,
    'MIME-Version: 1.0',
    'Auto-Submitted: auto-generated',
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
    '',
    `--${boundary}`,
    'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
    '',
    base64Lines(msg.text),
    `--${boundary}`,
    'Content-Type: text/html; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
    '',
    base64Lines(msg.html),
    `--${boundary}--`,
    '',
  ].join('\r\n');
}

/** Reads one complete (possibly multi-line) SMTP reply at a time. */
class ReplyReader {
  private buf = '';
  private waiters: Array<{ resolve: (r: { code: number; text: string }) => void; reject: (e: Error) => void }> = [];
  private failed: Error | null = null;

  push(chunk: string) {
    this.buf += chunk;
    this.drain();
  }

  fail(err: Error) {
    this.failed = err;
    while (this.waiters.length) this.waiters.shift()!.reject(err);
  }

  next(): Promise<{ code: number; text: string }> {
    if (this.failed) return Promise.reject(this.failed);
    return new Promise((resolve, reject) => {
      this.waiters.push({ resolve, reject });
      this.drain();
    });
  }

  private drain() {
    while (this.waiters.length) {
      const lines = this.buf.split('\r\n');
      const end = lines.findIndex((l) => /^\d{3}(?: |$)/.test(l));
      if (end < 0 || end === lines.length - 1) return; // last reply line not complete yet
      const reply = lines.slice(0, end + 1);
      this.buf = lines.slice(end + 1).join('\r\n');
      this.waiters.shift()!.resolve({ code: Number(reply[end].slice(0, 3)), text: reply.join('\n') });
    }
  }
}

export class SmtpError extends Error {
  constructor(message: string, readonly code?: number) {
    super(message);
    this.name = 'SmtpError';
  }
}

export async function sendMail(cfg: SmtpConfig, msg: MailMessage): Promise<void> {
  const mime = buildMime(cfg, msg);
  const socket: net.Socket = cfg.secure
    ? tls.connect({ host: cfg.host, port: cfg.port, servername: cfg.host })
    : net.connect({ host: cfg.host, port: cfg.port });
  const reader = new ReplyReader();
  socket.setEncoding('utf8');
  socket.setTimeout(cfg.timeoutMs, () => socket.destroy(new SmtpError('SMTP timed out.')));
  socket.on('data', (d: string) => reader.push(d));
  socket.on('error', (e) => reader.fail(e instanceof Error ? e : new SmtpError(String(e))));
  socket.on('close', () => reader.fail(new SmtpError('SMTP connection closed.')));

  const expect = async (ok: number[], step: string) => {
    const r = await reader.next();
    // Never include the server text for AUTH (it can echo credentials on some servers).
    if (!ok.includes(r.code)) throw new SmtpError(`SMTP ${step} failed (${r.code}).`, r.code);
    return r;
  };
  const cmd = (line: string) => socket.write(`${line}\r\n`);

  try {
    await expect([220], 'greeting');
    cmd(`EHLO ${cfg.from.split('@')[1] || 'localhost'}`);
    await expect([250], 'EHLO');
    cmd(`AUTH PLAIN ${Buffer.from(`\0${cfg.user}\0${cfg.pass}`, 'utf8').toString('base64')}`);
    await expect([235], 'AUTH');
    cmd(`MAIL FROM:<${cfg.from}>`);
    await expect([250], 'MAIL FROM');
    cmd(`RCPT TO:<${msg.to}>`);
    await expect([250, 251], 'RCPT TO');
    cmd('DATA');
    await expect([354], 'DATA');
    // Dot-stuffing (base64 bodies never start with ".", but headers could).
    socket.write(mime.replace(/\r\n\./g, '\r\n..') + '\r\n.\r\n');
    await expect([250], 'message');
    cmd('QUIT');
    await reader.next().catch(() => undefined);
  } finally {
    socket.end();
    socket.destroy();
  }
}
