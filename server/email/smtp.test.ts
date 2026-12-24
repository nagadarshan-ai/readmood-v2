import net from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { buildMime, sendMail, smtpConfigFromEnv, type SmtpConfig } from './smtp.ts';

const servers: net.Server[] = [];
afterEach(() => {
  while (servers.length) servers.pop()!.close();
});

/** A tiny scripted SMTP server; records the commands and the DATA payload. */
function fakeSmtp(opts: { authCode?: number; multilineEhlo?: boolean } = {}) {
  const log: string[] = [];
  let data = '';
  const server = net.createServer((sock) => {
    let inData = false;
    let buf = '';
    sock.write('220 fake.smtp ready\r\n');
    sock.on('data', (chunk) => {
      buf += chunk.toString('utf8');
      if (inData) {
        const end = buf.indexOf('\r\n.\r\n');
        if (end < 0) return;
        data = buf.slice(0, end);
        buf = buf.slice(end + 5);
        inData = false;
        sock.write('250 2.0.0 queued\r\n');
      }
      let i;
      while (!inData && (i = buf.indexOf('\r\n')) >= 0) {
        const line = buf.slice(0, i);
        buf = buf.slice(i + 2);
        log.push(line);
        if (line.startsWith('EHLO'))
          // Split across two writes to exercise reply reassembly.
          opts.multilineEhlo
            ? (sock.write('250-fake.smtp\r\n250-AUTH PLAIN'), setTimeout(() => sock.write(' LOGIN\r\n250 8BITMIME\r\n'), 5))
            : sock.write('250 fake.smtp\r\n');
        else if (line.startsWith('AUTH')) sock.write(`${opts.authCode ?? 235} auth\r\n`);
        else if (line.startsWith('MAIL') || line.startsWith('RCPT')) sock.write('250 ok\r\n');
        else if (line === 'DATA') {
          inData = true;
          sock.write('354 go\r\n');
        } else if (line === 'QUIT') sock.end('221 bye\r\n');
      }
    });
  });
  servers.push(server);
  return new Promise<{ cfg: SmtpConfig; log: string[]; data: () => string }>((resolve) =>
    server.listen(0, '127.0.0.1', () => {
      const port = (server.address() as net.AddressInfo).port;
      resolve({
        cfg: { host: '127.0.0.1', port, user: 'me@example.com', pass: 'secret', from: 'me@example.com', fromName: 'ReadMood', secure: false, timeoutMs: 3000 },
        log,
        data: () => data,
      });
    }),
  );
}

const msg = { to: 'reader@example.com', subject: 'Reset your ReadMood password', html: '<p>Hi</p>', text: 'Hi\n.dot line' };

describe('sendMail', () => {
  it('runs the SMTP conversation and sends a multipart message', async () => {
    const s = await fakeSmtp({ multilineEhlo: true });
    await sendMail(s.cfg, msg);
    expect(s.log[0]).toMatch(/^EHLO /);
    expect(s.log[1]).toBe(`AUTH PLAIN ${Buffer.from('\0me@example.com\0secret').toString('base64')}`);
    expect(s.log).toContain('MAIL FROM:<me@example.com>');
    expect(s.log).toContain('RCPT TO:<reader@example.com>');
    expect(s.data()).toContain('From: "ReadMood" <me@example.com>');
    expect(s.data()).toContain('multipart/alternative');
  });

  it('fails clearly on bad credentials without leaking server text', async () => {
    const s = await fakeSmtp({ authCode: 535 });
    await expect(sendMail(s.cfg, msg)).rejects.toThrow('SMTP AUTH failed (535).');
  });
});

describe('buildMime', () => {
  it('blocks header injection and bad addresses', () => {
    const cfg = { from: 'me@example.com', fromName: 'Read\r\nBcc: x@y.z' };
    const mime = buildMime(cfg, { ...msg, subject: 'Hi\r\nBcc: evil@example.com' });
    expect(mime).not.toMatch(/\r\nBcc:/);
    expect(() => buildMime(cfg, { ...msg, to: 'a@b.c>\r\nRCPT TO:<x@y.z' })).toThrow();
  });
  it('encodes non-ASCII subjects', () => {
    const mime = buildMime({ from: 'me@example.com', fromName: 'ReadMood' }, { ...msg, subject: 'नमस्ते' });
    expect(mime).toMatch(/Subject: =\?UTF-8\?B\?/);
  });
});

describe('smtpConfigFromEnv', () => {
  it('needs user and pass, strips spaces from app passwords, defaults to Gmail', () => {
    expect(smtpConfigFromEnv({})).toBeNull();
    const cfg = smtpConfigFromEnv({ SMTP_USER: 'me@gmail.com', SMTP_PASS: 'abcd efgh ijkl mnop' })!;
    expect(cfg).toMatchObject({ host: 'smtp.gmail.com', port: 465, pass: 'abcdefghijklmnop', from: 'me@gmail.com', fromName: 'ReadMood', secure: true });
  });
});
