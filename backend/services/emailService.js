const nodemailer = require('nodemailer');

const DEFAULT_SMTP_PORT = 465;
const DEFAULT_VERIFICATION_TTL_MINUTES = 1440;
const DEFAULT_FRONTEND_BASE_URL = 'http://localhost:5500';
const SMTP_TIMEOUT_MS = 15000;

/**
 * Custom error class for email service configuration and delivery failures.
 * Never embeds credentials, verification tokens, or complete verification URLs.
 */
class EmailServiceError extends Error {
  constructor(message, code = 'EMAIL_SERVICE_ERROR', statusCode = 500) {
    super(message);
    this.name = 'EmailServiceError';
    this.code = code;
    this.statusCode = statusCode;
  }
}

function parseBooleanSetting(rawValue, defaultValue) {
  if (rawValue === undefined || rawValue === null || String(rawValue).trim() === '') {
    return { valid: true, value: defaultValue };
  }
  const normalized = String(rawValue).trim().toLowerCase();
  if (normalized === 'true' || normalized === '1' || normalized === 'yes') {
    return { valid: true, value: true };
  }
  if (normalized === 'false' || normalized === '0' || normalized === 'no') {
    return { valid: true, value: false };
  }
  return { valid: false, value: defaultValue };
}

function isReasonableEmailAddress(value) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(value || '').trim());
}

function escapeHtml(value) {
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatExpiryLabel(ttlMinutes) {
  const mins = Number(ttlMinutes) || DEFAULT_VERIFICATION_TTL_MINUTES;
  if (mins % 1440 === 0) {
    const days = mins / 1440;
    return `${days} ${days === 1 ? 'day' : 'days'}`;
  }
  if (mins % 60 === 0) {
    const hours = mins / 60;
    return `${hours} ${hours === 1 ? 'hour' : 'hours'}`;
  }
  return `${mins} minutes`;
}

function resolveFrontendPagesBase(env = process.env) {
  const baseRaw = String((env && env.FRONTEND_BASE_URL) || DEFAULT_FRONTEND_BASE_URL).trim();
  const base = baseRaw.replace(/\/+$/, '');
  const rawPagesPath = env && typeof env.FRONTEND_PAGES_PATH === 'string' ? env.FRONTEND_PAGES_PATH.trim() : '';
  if (rawPagesPath) {
    const cleanedPath = rawPagesPath.replace(/^\/+|\/+$/g, '');
    return cleanedPath ? `${base}/${cleanedPath}` : base;
  }
  const prefix = base.endsWith('/frontend') ? '' : '/frontend';
  return `${base}${prefix}/pages`;
}

function buildVerificationUrl(rawToken, env = process.env) {
  const pagesBase = resolveFrontendPagesBase(env);
  return `${pagesBase}/verify-email.html?token=${encodeURIComponent(String(rawToken || ''))}`;
}

function buildVerificationEmailContent({ fullName, verificationUrl, ttlMinutes }) {
  const cleanName = String(fullName || '').trim() || 'Traveler';
  const expiryLabel = formatExpiryLabel(ttlMinutes);
  const safeName = escapeHtml(cleanName);
  const safeUrl = escapeHtml(verificationUrl);
  const safeExpiry = escapeHtml(expiryLabel);

  const subject = 'Verify your Postcards & Pages email address';

  const text = [
    `Hello ${cleanName},`,
    '',
    'Thank you for creating your personal travel journal on Postcards & Pages.',
    'Please verify your email address using the link below before signing in:',
    '',
    verificationUrl,
    '',
    `This verification link expires in ${expiryLabel}.`,
    'If you did not create this account, you can safely ignore this message.',
    '',
    '— Postcards & Pages',
  ].join('\n');

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${escapeHtml(subject)}</title>
</head>
<body style="margin:0;padding:0;background-color:#F5F0E7;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#292B29;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#F5F0E7;padding:32px 16px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:560px;background-color:#FAF7F1;border:1px solid #D8C9B4;border-radius:14px;overflow:hidden;">
          <tr>
            <td style="padding:28px 32px 20px;border-bottom:1px solid #E8DEC9;background-color:#FAF7F1;">
              <p style="margin:0 0 6px;font-size:11px;font-weight:600;letter-spacing:0.14em;text-transform:uppercase;color:#965B43;">
                Personal Travel Journal
              </p>
              <h1 style="margin:0;font-family:Georgia,'Times New Roman',serif;font-size:26px;font-weight:600;line-height:1.2;color:#34483F;">
                Postcards &amp; Pages
              </h1>
            </td>
          </tr>
          <tr>
            <td style="padding:28px 32px 24px;">
              <h2 style="margin:0 0 12px;font-family:Georgia,'Times New Roman',serif;font-size:21px;font-weight:600;color:#34483F;">
                Confirm your email address
              </h2>
              <p style="margin:0 0 16px;font-size:15px;line-height:1.65;color:#292B29;">
                Hello ${safeName},
              </p>
              <p style="margin:0 0 22px;font-size:15px;line-height:1.65;color:#555A55;">
                Your desk is almost ready. Please confirm your email address so you can sign in and start collecting your journeys, photographs, and reflections.
              </p>
              <table role="presentation" cellspacing="0" cellpadding="0" border="0" style="margin:0 0 24px;">
                <tr>
                  <td align="center" bgcolor="#34483F" style="border-radius:9999px;">
                    <a href="${safeUrl}" target="_blank" rel="noopener noreferrer" style="display:inline-block;padding:13px 28px;font-size:14px;font-weight:600;color:#F5F0E7;text-decoration:none;border-radius:9999px;">
                      Verify Email
                    </a>
                  </td>
                </tr>
              </table>
              <p style="margin:0 0 12px;font-size:13px;line-height:1.55;color:#555A55;">
                This verification link will expire in <strong style="color:#34483F;">${safeExpiry}</strong> and can only be used once.
              </p>
              <p style="margin:0 0 8px;font-size:13px;line-height:1.55;color:#555A55;">
                If the button does not work, copy and paste this link into your browser:
              </p>
              <p style="margin:0;padding:12px 14px;background-color:#F5F0E7;border:1px solid #D8C9B4;border-radius:8px;font-size:12px;line-height:1.5;word-break:break-all;color:#34483F;">
                <a href="${safeUrl}" target="_blank" rel="noopener noreferrer" style="color:#34483F;text-decoration:underline;">${safeUrl}</a>
              </p>
            </td>
          </tr>
          <tr>
            <td style="padding:18px 32px 24px;border-top:1px solid #E8DEC9;background-color:#F5F0E7;">
              <p style="margin:0;font-size:12px;line-height:1.5;color:#6D716C;">
                If you did not create a Postcards &amp; Pages account, you can safely ignore this email.
              </p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;

  return { subject, text, html };
}

/**
 * Validates and extracts SMTP configuration from environment variables.
 * Throws EmailServiceError listing only missing/invalid variable names.
 *
 * @param {Record<string, string|undefined>} [env=process.env]
 * @returns {{ host: string, port: number, secure: boolean, user: string, pass: string, from: string }}
 */
function validateSmtpConfig(env = process.env) {
  const source = env || {};
  const missing = [];
  const invalid = [];

  const host = String(source.SMTP_HOST || '').trim();
  if (!host) missing.push('SMTP_HOST');

  const rawPort = String(source.SMTP_PORT || '').trim();
  let port = DEFAULT_SMTP_PORT;
  if (!rawPort) {
    missing.push('SMTP_PORT');
  } else {
    const parsedPort = Number(rawPort);
    if (!Number.isInteger(parsedPort) || parsedPort < 1 || parsedPort > 65535) {
      invalid.push('SMTP_PORT (must be an integer between 1 and 65535)');
    } else {
      port = parsedPort;
    }
  }

  const secureParsed = parseBooleanSetting(source.SMTP_SECURE, port === 465);
  if (!secureParsed.valid) {
    invalid.push('SMTP_SECURE (must be true or false)');
  }

  const user = String(source.SMTP_USER || '').trim();
  if (!user) missing.push('SMTP_USER');

  const pass = String(source.SMTP_APP_PASSWORD || '').trim();
  if (!pass) missing.push('SMTP_APP_PASSWORD');

  const from = String(source.EMAIL_FROM || '').trim();
  if (!from) missing.push('EMAIL_FROM');

  if (missing.length > 0 || invalid.length > 0) {
    const parts = [];
    if (missing.length > 0) {
      parts.push(`Missing required SMTP setting(s): ${missing.join(', ')}`);
    }
    if (invalid.length > 0) {
      parts.push(`Invalid SMTP setting(s): ${invalid.join(', ')}`);
    }
    throw new EmailServiceError(
      `Email delivery is not configured properly. ${parts.join('. ')}.`,
      'SMTP_CONFIG_INVALID',
      503
    );
  }

  return {
    host,
    port,
    secure: secureParsed.value,
    user,
    pass,
    from,
  };
}

/**
 * Returns the email verification token TTL in minutes from env with safe bounds.
 *
 * @param {Record<string, string|undefined>} [env=process.env]
 * @returns {number}
 */
function getVerificationTtlMinutes(env = process.env) {
  const raw = env && env.EMAIL_VERIFICATION_TTL_MINUTES;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed < 5 || parsed > 10080) {
    return DEFAULT_VERIFICATION_TTL_MINUTES;
  }
  return Math.floor(parsed);
}

/**
 * Maps raw Nodemailer/network errors to safe diagnostic messages without
 * exposing secrets, passwords, tokens, or full verification URLs.
 *
 * @param {unknown} error
 * @param {string} fallbackMessage
 * @returns {EmailServiceError}
 */
function toSafeDeliveryError(error, fallbackMessage) {
  if (error instanceof EmailServiceError) {
    return error;
  }

  const code = error && typeof error.code === 'string' ? error.code.toUpperCase() : '';
  const responseCode = error && Number.isInteger(error.responseCode) ? error.responseCode : 0;

  if (code === 'EAUTH' || responseCode === 535 || responseCode === 534) {
    return new EmailServiceError(
      'SMTP authentication failed. Verify SMTP_USER and SMTP_APP_PASSWORD in your environment.',
      'SMTP_AUTH_FAILED',
      502
    );
  }

  if (code === 'ETIMEDOUT' || code === 'ESOCKET' || code === 'ECONNRESET') {
    return new EmailServiceError(
      'SMTP connection timed out. Check SMTP_HOST, SMTP_PORT, and outbound network access.',
      'SMTP_TIMEOUT',
      504
    );
  }

  if (code === 'ECONNECTION' || code === 'ECONNREFUSED' || code === 'EDNS' || code === 'ENOTFOUND') {
    return new EmailServiceError(
      'Unable to connect to the configured SMTP server.',
      'SMTP_CONNECTION_FAILED',
      502
    );
  }

  if (code === 'EENVELOPE' || (responseCode >= 500 && responseCode < 600)) {
    return new EmailServiceError(
      'The SMTP server rejected the message envelope or recipient.',
      'SMTP_REJECTED',
      502
    );
  }

  return new EmailServiceError(fallbackMessage, 'EMAIL_DELIVERY_FAILED', 502);
}

function createEmailService({
  nodemailerLib = nodemailer,
  env = process.env,
  logger = console,
} = {}) {
  function isJsonTestTransportEnabled() {
    return env && env.NODE_ENV === 'test' && env.EMAIL_TEST_TRANSPORT === 'json';
  }

  function createTransport(configOverride) {
    if (isJsonTestTransportEnabled()) {
      return nodemailerLib.createTransport({ jsonTransport: true });
    }
    const config = configOverride || validateSmtpConfig(env);
    return nodemailerLib.createTransport({
      host: config.host,
      port: config.port,
      secure: config.secure,
      auth: {
        user: config.user,
        pass: config.pass,
      },
      connectionTimeout: SMTP_TIMEOUT_MS,
      greetingTimeout: SMTP_TIMEOUT_MS,
      socketTimeout: SMTP_TIMEOUT_MS,
    });
  }

  /**
   * Verifies SMTP transport connectivity safely without exposing credentials.
   *
   * @returns {Promise<{ ok: true, host: string, port: number, secure: boolean }>}
   */
  async function verifyEmailTransport() {
    const config = isJsonTestTransportEnabled()
      ? { from: String((env && env.EMAIL_FROM) || 'Postcards & Pages <test@example.com>').trim() }
      : validateSmtpConfig(env);
    const transport = createTransport(config);

    try {
      await transport.verify();
      return {
        ok: true,
        host: config.host,
        port: config.port,
        secure: config.secure,
      };
    } catch (error) {
      const safeError = toSafeDeliveryError(
        error,
        'Unable to verify SMTP transport connectivity.'
      );
      if (logger && typeof logger.error === 'function') {
        logger.error(`[emailService] Transport verification failed (${safeError.code}).`);
      }
      throw safeError;
    } finally {
      if (transport && typeof transport.close === 'function') {
        try {
          transport.close();
        } catch (_closeErr) {
          // Ignore close cleanup failure
        }
      }
    }
  }

  /**
   * Sends a transactional email supporting both HTML and plain-text bodies.
   *
   * @param {{ to: string, subject: string, text?: string, html?: string, replyTo?: string }} message
   * @returns {Promise<{ ok: true, messageId: string, acceptedCount: number }>}
   */
  async function sendEmail({ to, subject, text, html, replyTo } = {}) {
    const recipient = String(to || '').trim();
    const cleanSubject = String(subject || '').trim();
    const cleanText = typeof text === 'string' ? text.trim() : '';
    const cleanHtml = typeof html === 'string' ? html.trim() : '';

    if (!isReasonableEmailAddress(recipient)) {
      throw new EmailServiceError(
        'A valid recipient email address is required.',
        'INVALID_RECIPIENT',
        400
      );
    }

    if (!cleanSubject) {
      throw new EmailServiceError(
        'Email subject is required.',
        'INVALID_SUBJECT',
        400
      );
    }

    if (!cleanText && !cleanHtml) {
      throw new EmailServiceError(
        'Email content requires plain-text and/or HTML body.',
        'INVALID_BODY',
        400
      );
    }

    const config = isJsonTestTransportEnabled()
      ? { from: String((env && env.EMAIL_FROM) || 'Postcards & Pages <test@example.com>').trim() }
      : validateSmtpConfig(env);
    const transport = createTransport(config);

    const mailOptions = {
      from: config.from,
      to: recipient,
      subject: cleanSubject,
    };
    if (cleanText) mailOptions.text = cleanText;
    if (cleanHtml) mailOptions.html = cleanHtml;
    if (replyTo && isReasonableEmailAddress(replyTo)) {
      mailOptions.replyTo = String(replyTo).trim();
    }

    try {
      const info = await transport.sendMail(mailOptions);
      return {
        ok: true,
        messageId: info && info.messageId ? String(info.messageId) : '',
        acceptedCount: Array.isArray(info && info.accepted) ? info.accepted.length : 0,
      };
    } catch (error) {
      const safeError = toSafeDeliveryError(
        error,
        'Unable to deliver email right now. Please try again later.'
      );
      if (logger && typeof logger.error === 'function') {
        logger.error(`[emailService] Email delivery failed (${safeError.code}).`);
      }
      throw safeError;
    } finally {
      if (transport && typeof transport.close === 'function') {
        try {
          transport.close();
        } catch (_closeErr) {
          // Ignore close cleanup failure
        }
      }
    }
  }

  async function sendVerificationEmail({ to, fullName, verificationToken } = {}) {
    const ttlMinutes = getVerificationTtlMinutes(env);
    const verificationUrl = buildVerificationUrl(verificationToken, env);
    const { subject, text, html } = buildVerificationEmailContent({
      fullName,
      verificationUrl,
      ttlMinutes,
    });
    return sendEmail({ to, subject, text, html });
  }

  return {
    validateSmtpConfig: () => validateSmtpConfig(env),
    getVerificationTtlMinutes: () => getVerificationTtlMinutes(env),
    createTransport,
    verifyEmailTransport,
    sendEmail,
    sendVerificationEmail,
  };
}

const defaultService = createEmailService();

module.exports = {
  EmailServiceError,
  validateSmtpConfig,
  getVerificationTtlMinutes,
  buildVerificationUrl,
  buildVerificationEmailContent,
  createEmailService,
  createTransport: defaultService.createTransport,
  verifyEmailTransport: defaultService.verifyEmailTransport,
  sendEmail: defaultService.sendEmail,
  sendVerificationEmail: defaultService.sendVerificationEmail,
};
