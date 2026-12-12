import nodemailer from 'nodemailer';
import { config } from './config.js';

let transporter;

const buildError = (message) => {
  const error = new Error(message);
  error.status = 500;
  return error;
};

/**
 * Dev-only console transport. Opt-in through SMTP_DEV_CONSOLE=1, and hard-disabled
 * whenever VERCEL is set so a stray environment variable can never turn a real
 * deployment into one that prints verification codes to its logs.
 *
 * Without this, the local mock preview cannot register anyone at all: request-code
 * calls requireMailerReady() first, which 503s before any account lookup happens.
 * That is correct for production and useless for a preview you are supposed to be
 * able to sign up on.
 */
const isDevConsoleMail = () =>
  !process.env.VERCEL && /^(1|true|yes)$/i.test(String(process.env.SMTP_DEV_CONSOLE || ''));

/**
 * Whether this deployment is able to send mail at all. Deliberately depends only on
 * configuration, never on the recipient, so callers can surface "mail is down" to every
 * request without revealing anything about the address being probed.
 */
export const assertMailerReady = () => {
  if (isDevConsoleMail()) return;
  const { host, user, pass, from } = config.smtp;
  if (!host || !user || !pass || !from) {
    throw buildError(
      'SMTP is not configured. Please set SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS and SMTP_FROM.'
    );
  }
};

const getTransporter = () => {
  if (transporter) return transporter;

  assertMailerReady();
  const { host, port, secure, user, pass } = config.smtp;

  // In serverless environments (Vercel), avoid pooled connections —
  // each invocation may be a fresh container, so pool keep-alive adds overhead.
  const isServerless = !!process.env.VERCEL;

  transporter = nodemailer.createTransport({
    host,
    port,
    secure,
    ...(isServerless
      ? { pool: false }
      : { pool: true, maxConnections: 5, maxMessages: 100 }),
    connectionTimeout: 15_000,
    greetingTimeout: 12_000,
    socketTimeout: 20_000,
    auth: {
      user,
      pass,
    },
  });

  return transporter;
};

const sendMail = async ({ to, subject, text, html }) => {
  if (isDevConsoleMail()) {
    console.log('');
    console.log('  ┌─ [dev-mail] 没有真发信，验证码直接打印在这里 ─────────');
    console.log(`  │ 收件人: ${to}`);
    console.log(`  │ 主题:   ${subject}`);
    console.log('  │');
    console.log(`  │ ${text}`);
    console.log('  └──────────────────────────────────────────────────────');
    console.log('');
    return;
  }
  const mailer = getTransporter();
  await mailer.sendMail({
    from: config.smtp.from,
    to,
    subject,
    text,
    html,
  });
};

export const sendSignupCodeEmail = async (toEmail, code) => {
  const ttlMinutes = config.verificationCodeTtlMinutes;
  const subject = '【Gifts】邮箱验证码';
  const text = `你的 Gifts 注册验证码是 ${code}，${ttlMinutes} 分钟内有效。`;
  const html = `
    <div style="font-family:Arial,Helvetica,sans-serif;line-height:1.6;color:#1f2937;">
      <h2 style="margin:0 0 12px;">Gifts 邮箱验证</h2>
      <p>你的验证码如下：</p>
      <p style="font-size:28px;font-weight:700;letter-spacing:6px;margin:12px 0;color:#64723f;">${code}</p>
      <p>验证码 <strong>${ttlMinutes} 分钟</strong>内有效，请勿泄露给他人。</p>
    </div>
  `;

  await sendMail({
    to: toEmail,
    subject,
    text,
    html,
  });
};

export const sendPasswordResetCodeEmail = async (toEmail, code) => {
  const ttlMinutes = config.verificationCodeTtlMinutes;
  const subject = '【Gifts】重置密码验证码';
  const text = `你的 Gifts 重置密码验证码是 ${code}，${ttlMinutes} 分钟内有效。`;
  const html = `
    <div style="font-family:Arial,Helvetica,sans-serif;line-height:1.6;color:#1f2937;">
      <h2 style="margin:0 0 12px;">Gifts 重置密码</h2>
      <p>你的验证码如下：</p>
      <p style="font-size:28px;font-weight:700;letter-spacing:6px;margin:12px 0;color:#64723f;">${code}</p>
      <p>验证码 <strong>${ttlMinutes} 分钟</strong>内有效，请勿泄露给他人。</p>
      <p style="font-size:12px;color:#6b7280;">如果这不是你的操作，请忽略本邮件并尽快修改邮箱密码。</p>
    </div>
  `;

  await sendMail({
    to: toEmail,
    subject,
    text,
    html,
  });
};
