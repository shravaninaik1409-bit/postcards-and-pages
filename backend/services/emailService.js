const { Resend } = require('resend');

const DEFAULT_VERIFICATION_TTL_MINUTES = 1440;
const DEFAULT_FRONTEND_BASE_URL = 'http://localhost:5500';

/**
 * Custom error class for email service configuration and delivery failures.
 * Never embeds API keys, credentials, verification tokens, or complete verification URLs.
 */
class EmailServiceError extends Error {
  constructor(message, code = 'EMAIL_SERVICE_ERROR', statusCode = 500) {
    super(message);
    this.name = 'EmailServiceError';
    this.code = code;
    this.statusCode = statusCode;
  }
}

function isReasonableEmailAddress(value) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(value || '').trim());
}

function isValidSenderAddress(value) {
  const clean = String(value || '').trim();
  if (!clean) return false;
  if (isReasonableEmailAddress(clean)) return true;
  const angleMatch = /^[^<>]+<\s*([^<>]+)\s*>$/.exec(clean);
  return Boolean(angleMatch && isReasonableEmailAddress(angleMatch[1]));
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
 * Validates and extracts Resend API configuration from environment variables.
 * Throws EmailServiceError listing only missing/invalid variable names.
 *
 * @param {Record<string, string|undefined>} [env=process.env]
 * @returns {{ apiKey: string, from: string }}
 */
function validateEmailConfig(env = process.env) {
  const source = env || {};
  const missing = [];
  const invalid = [];

  const apiKey = String(source.RESEND_API_KEY || '').trim();
  if (!apiKey) {
    missing.push('RESEND_API_KEY');
  }

  const from = String(source.EMAIL_FROM || '').trim();
  if (!from) {
    missing.push('EMAIL_FROM');
  } else if (!isValidSenderAddress(from)) {
    invalid.push('EMAIL_FROM (must be a valid email address or "Name <email@domain.com>")');
  }

  if (missing.length > 0 || invalid.length > 0) {
    const parts = [];
    if (missing.length > 0) {
      parts.push(`Missing required email setting(s): ${missing.join(', ')}`);
    }
    if (invalid.length > 0) {
      parts.push(`Invalid email setting(s): ${invalid.join(', ')}`);
    }
    throw new EmailServiceError(
      `Email delivery is not configured properly. ${parts.join('. ')}.`,
      'EMAIL_CONFIG_INVALID',
      503
    );
  }

  return {
    apiKey,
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
 * Maps raw Resend API or network errors to safe diagnostic errors without
 * exposing API keys, tokens, or complete verification URLs.
 *
 * @param {unknown} error
 * @param {string} fallbackMessage
 * @returns {EmailServiceError}
 */
function toSafeDeliveryError(error, fallbackMessage) {
  if (error instanceof EmailServiceError) {
    return error;
  }

  const apiName = error && typeof error.name === 'string' ? error.name.toLowerCase() : '';
  const statusCode = error && Number.isInteger(error.statusCode) ? error.statusCode : 0;
  const netCode =
    (error && typeof error.code === 'string' && error.code.toUpperCase()) ||
    (error && error.cause && typeof error.cause.code === 'string' && error.cause.code.toUpperCase()) ||
    '';

  if (
    apiName === 'missing_api_key' ||
    apiName === 'invalid_api_key' ||
    apiName === 'suspended_api_key' ||
    statusCode === 401
  ) {
    return new EmailServiceError(
      'Resend authentication failed. Verify RESEND_API_KEY in your environment.',
      'RESEND_AUTH_FAILED',
      502
    );
  }

  if (apiName === 'restricted_api_key' || apiName === 'invalid_permission' || statusCode === 403) {
    return new EmailServiceError(
      'The configured Resend API key does not have permission for this email operation.',
      'RESEND_PERMISSION_ERROR',
      502
    );
  }

  if (
    apiName === 'validation_error' ||
    apiName === 'invalid_from_address' ||
    apiName === 'invalid_parameter' ||
    apiName === 'missing_required_field' ||
    apiName === 'missing_required_parameter' ||
    statusCode === 400 ||
    statusCode === 422
  ) {
    return new EmailServiceError(
      'The Resend API rejected the email sender or recipient parameters.',
      'RESEND_VALIDATION_ERROR',
      502
    );
  }

  if (
    apiName === 'rate_limit_exceeded' ||
    apiName === 'daily_quota_exceeded' ||
    apiName === 'monthly_quota_exceeded' ||
    apiName === 'email_above_quota' ||
    statusCode === 429
  ) {
    return new EmailServiceError(
      'Resend rate limit or quota exceeded. Please wait before trying again.',
      'RESEND_RATE_LIMITED',
      502
    );
  }

  if (netCode === 'ETIMEDOUT' || netCode === 'ESOCKET' || netCode === 'ECONNRESET' || apiName === 'aborterror') {
    return new EmailServiceError(
      'Resend API request timed out. Please check outbound network access.',
      'RESEND_TIMEOUT',
      504
    );
  }

  if (
    netCode === 'ECONNECTION' ||
    netCode === 'ECONNREFUSED' ||
    netCode === 'EDNS' ||
    netCode === 'ENOTFOUND' ||
    (error && typeof error.message === 'string' && error.message.toLowerCase().includes('fetch failed'))
  ) {
    return new EmailServiceError(
      'Unable to connect to the Resend API.',
      'RESEND_CONNECTION_FAILED',
      502
    );
  }

  return new EmailServiceError(fallbackMessage, 'EMAIL_DELIVERY_FAILED', 502);
}

function createEmailService({
  resendClient = null,
  ResendClass = Resend,
  env = process.env,
  logger = console,
} = {}) {
  function isJsonTestTransportEnabled() {
    return env && env.NODE_ENV === 'test' && env.EMAIL_TEST_TRANSPORT === 'json';
  }

  function getClient(apiKey) {
    if (resendClient) {
      return resendClient;
    }
    return new ResendClass(apiKey);
  }

  /**
   * Verifies Resend API configuration and connectivity without exposing the API key.
   *
   * @returns {Promise<{ ok: true, provider: 'resend', restrictedToSending?: boolean }>}
   */
  async function verifyEmailTransport() {
    if (isJsonTestTransportEnabled()) {
      return { ok: true, provider: 'resend' };
    }

    const config = validateEmailConfig(env);
    const client = getClient(config.apiKey);

    try {
      if (client && client.domains && typeof client.domains.list === 'function') {
        const response = await client.domains.list();
        if (response && response.error) {
          if (response.error.name === 'restricted_api_key') {
            return { ok: true, provider: 'resend', restrictedToSending: true };
          }
          throw response.error;
        }
      }
      return { ok: true, provider: 'resend' };
    } catch (error) {
      const safeError = toSafeDeliveryError(
        error,
        'Unable to verify Resend API connectivity.'
      );
      if (logger && typeof logger.error === 'function') {
        logger.error(`[emailService] Resend verification failed (${safeError.code}).`);
      }
      throw safeError;
    }
  }

  /**
   * Sends a transactional email via Resend supporting both HTML and plain-text bodies.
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

    if (isJsonTestTransportEnabled()) {
      return {
        ok: true,
        messageId: `json-test-${Date.now()}`,
        acceptedCount: 1,
      };
    }

    const config = validateEmailConfig(env);
    const client = getClient(config.apiKey);

    const payload = {
      from: config.from,
      to: recipient,
      subject: cleanSubject,
    };
    if (cleanText) payload.text = cleanText;
    if (cleanHtml) payload.html = cleanHtml;
    if (replyTo && isReasonableEmailAddress(replyTo)) {
      payload.replyTo = String(replyTo).trim();
    }

    try {
      const response = await client.emails.send(payload);
      if (response && response.error) {
        throw response.error;
      }
      const messageId =
        response && response.data && response.data.id ? String(response.data.id) : '';
      return {
        ok: true,
        messageId,
        acceptedCount: 1,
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
    validateEmailConfig: () => validateEmailConfig(env),
    getVerificationTtlMinutes: () => getVerificationTtlMinutes(env),
    verifyEmailTransport,
    sendEmail,
    sendVerificationEmail,
  };
}

const defaultService = createEmailService();

module.exports = {
  EmailServiceError,
  validateEmailConfig,
  getVerificationTtlMinutes,
  buildVerificationUrl,
  buildVerificationEmailContent,
  createEmailService,
  verifyEmailTransport: defaultService.verifyEmailTransport,
  sendEmail: defaultService.sendEmail,
  sendVerificationEmail: defaultService.sendVerificationEmail,
};
