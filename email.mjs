import { emailFrom, emailLogoUrl, resendApiKey, siteUrl } from './config.mjs';

const RESEND_ENDPOINT = 'https://api.resend.com/emails';
const RESEND_BATCH_ENDPOINT = 'https://api.resend.com/emails/batch';
const FONT_STACK = "-apple-system,BlinkMacSystemFont,'Segoe UI',Arial,sans-serif";
const INTERVIEW_SUBJECT = 'CU Esports Club: your interview invitation';

function escapeHtml(value) {
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    // Gmail can clip short emails that contain non-ASCII characters.
    // Encode them as HTML entities so the HTML source stays pure ASCII.
    .replace(/[^\x00-\x7F]/gu, (char) => `&#${char.codePointAt(0)};`);
}

const URL_PATTERN = /https?:\/\/[^\s<>"']+/gi;

/**
 * Turns plain http(s) URLs in already-escaped text into clickable links. A
 * trailing period, comma or closing bracket stays outside the link.
 */
function linkifyEscapedHtml(escapedText) {
  return String(escapedText || '').replace(URL_PATTERN, (match) => {
    const trailing = (match.match(/[.,;:!?)\]]+$/) || [''])[0];
    const url = trailing ? match.slice(0, -trailing.length) : match;
    if (!url) return match;
    return `<a href="${url}" style="color:#0e7490;text-decoration:underline;word-break:break-all">${url}</a>${trailing}`;
  });
}

async function sendEmail({ to, subject, html }) {
  if (!resendApiKey || !to) return { sent: false, reason: 'email-not-configured' };

  try {
    const response = await fetch(RESEND_ENDPOINT, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${resendApiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ from: emailFrom, to: [to], subject, html }),
    });
    return { sent: response.ok, status: response.status };
  } catch {
    // Email is best-effort: a failure must never fail a registration.
    return { sent: false, reason: 'network' };
  }
}

/**
 * Sends up to 100 messages in one Resend batch call. Returns one result per
 * message, in the same order.
 */
async function sendEmailBatch(messages) {
  if (!resendApiKey || messages.length === 0) {
    return messages.map(() => ({ sent: false, reason: 'email-not-configured' }));
  }

  try {
    const response = await fetch(RESEND_BATCH_ENDPOINT, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${resendApiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(
        messages.map((message) => ({
          from: emailFrom,
          to: [message.to],
          subject: message.subject,
          html: message.html,
        }))
      ),
    });
    const result = { sent: response.ok, status: response.status };
    return messages.map(() => result);
  } catch {
    return messages.map(() => ({ sent: false, reason: 'network' }));
  }
}

/* ------------------------- Minimal light theme ------------------------- */

function logoBlock() {
  return `<img src="${escapeHtml(emailLogoUrl)}" alt="CU Esports Club" width="64" height="64" style="display:block;width:64px;height:64px;border:0;outline:none;text-decoration:none;margin:0 0 12px" />`;
}

/** White card on a light background. Table layout keeps text inside the card on mobile. */
function emailShell(innerHtml) {
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body style="margin:0;padding:0;background:#f9fafb">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;background:#f9fafb">
    <tr>
      <td align="center" style="padding:32px 16px">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:520px;background:#ffffff;border:1px solid #e5e7eb;border-radius:8px">
          <tr>
            <td style="padding:32px;box-sizing:border-box;font-family:${FONT_STACK};font-size:15px;line-height:1.6;color:#374151">
              ${innerHtml}
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body></html>`;
}

/** Boxed applicant name so it never reads as plain body text. */
function nameBlock(name, accent = '#111827') {
  return `<div style="margin:0 0 16px;padding:14px 16px;background:#f9fafb;border:1px solid #e5e7eb;border-left:3px solid ${accent};border-radius:8px">
  <p style="margin:0 0 4px;font-size:11px;letter-spacing:1px;text-transform:uppercase;color:#6b7280">Applicant name</p>
  <p style="margin:0;font-size:18px;line-height:1.3;font-weight:700;color:#111827">${escapeHtml(name)}</p>
</div>`;
}

/** Boxed monospace serial number / reference code. */
function serialBlock(label, value, accent = '#111827') {
  return `<div style="margin:0 0 16px;padding:14px 16px;background:#f9fafb;border:1px solid #e5e7eb;border-left:3px solid ${accent};border-radius:8px">
  <p style="margin:0 0 4px;font-size:11px;letter-spacing:1px;text-transform:uppercase;color:#6b7280">${escapeHtml(label)}</p>
  <p style="margin:0;font-family:Consolas,Menlo,monospace;font-size:20px;line-height:1.3;font-weight:700;letter-spacing:2px;color:#111827">${escapeHtml(value)}</p>
</div>`;
}

/** Reason callout, used by the rejection emails. */
function reasonBlock(reason, accent = '#e11d48') {
  return `<div style="margin:0 0 16px;padding:14px 16px;background:#fff1f2;border:1px solid #fecdd3;border-left:3px solid ${accent};border-radius:8px">
  <p style="margin:0 0 6px;font-size:11px;letter-spacing:1px;text-transform:uppercase;color:#9f1239">Reason</p>
  <p style="margin:0;font-size:15px;line-height:1.6;color:#111827">${escapeHtml(reason || 'Not specified.')}</p>
</div>`;
}

/** Shared free-form message box from an admin. */
function messageBlock(message) {
  return `<div style="margin:0 0 16px;padding:14px 16px;background:#f9fafb;border:1px solid #e5e7eb;border-radius:8px;font-size:15px;line-height:1.6;color:#374151;white-space:pre-line">${escapeHtml(message)}</div>`;
}

function wrap(title, bodyLines) {
  const body = bodyLines
    .map((line) =>
      /^<(table|div|p|h[1-6])\b/i.test(line)
        ? line
        : `<p style="margin:0 0 12px;font-size:15px;line-height:1.6;color:#374151">${line}</p>`
    )
    .join('');

  return emailShell(`
    ${logoBlock()}
    <p style="margin:0 0 24px;font-size:13px;color:#6b7280">CU Esports Club</p>
    <h1 style="margin:0 0 16px;font-size:22px;line-height:1.3;color:#111827">${escapeHtml(title)}</h1>
    ${body}
    <p style="margin:28px 0 0;font-size:15px;color:#111827">Best regards,<br>CU Esports Club</p>
    <p style="margin:12px 0 0;font-size:12px;color:#9ca3af"><a href="${escapeHtml(siteUrl)}" style="color:#6b7280">${escapeHtml(siteUrl)}</a></p>
  `);
}

export function sendRegistrationReceivedEmail(tournament, registration) {
  if (!registration?.captainEmail) return Promise.resolve({ sent: false });
  return sendEmail({
    to: registration.captainEmail,
    subject: `Registration received - ${tournament.name}`,
    html: wrap('Registration received', [
      `Team <strong style="color:#111827">${escapeHtml(registration.name)} [${escapeHtml(registration.tag)}]</strong> is registered for <strong style="color:#111827">${escapeHtml(tournament.name)}</strong>.`,
      `Pass code: <strong style="color:#111827">${escapeHtml(registration.passCode)}</strong> &mdash; keep it safe, you need it at check-in.`,
      'An admin will review your roster and approve it before the bracket is published.',
    ]),
  });
}

export function sendRegistrationApprovedEmail(tournament, registration) {
  if (!registration?.captainEmail) return Promise.resolve({ sent: false });
  return sendEmail({
    to: registration.captainEmail,
    subject: `Approved - ${tournament.name}`,
    html: wrap('Roster approved', [
      `Team <strong style="color:#111827">${escapeHtml(registration.name)}</strong> is confirmed for <strong style="color:#111827">${escapeHtml(tournament.name)}</strong>.`,
      `${escapeHtml(tournament.checkInLabel || 'Check-in opens 30 minutes before the match.')}`,
    ]),
  });
}

export function sendRegistrationRejectedEmail(tournament, registration) {
  if (!registration?.captainEmail) return Promise.resolve({ sent: false });
  return sendEmail({
    to: registration.captainEmail,
    subject: `Registration needs changes - ${tournament.name}`,
    html: wrap('Registration needs changes', [
      `Team <strong style="color:#111827">${escapeHtml(registration.name)}</strong> could not be approved for <strong style="color:#111827">${escapeHtml(tournament.name)}</strong>.`,
      reasonBlock(registration.rejectionReason),
      'You can register again once the issue is fixed.',
    ]),
  });
}

/* ------------------------ Club member applications ----------------------- */

function applicationWingLine(application) {
  const wings = [application?.wing, application?.preferredWing2].filter(Boolean);
  return wings.length > 0 ? wings.join(' · ') : 'General membership';
}

export async function sendApplicationReceivedEmail(recruitment, application) {
  const subject = 'Application received - CU Esports Club';
  if (!application?.email) return { sent: false, subject };
  const result = await sendEmail({
    to: application.email,
    subject,
    html: wrap('Application received', [
      nameBlock(application.fullName),
      serialBlock('Application serial number', application.memberCode),
      `Your club membership application has been received. Preferred wings: <strong style="color:#111827">${escapeHtml(applicationWingLine(application))}</strong>.`,
      'Our executive team is reviewing applications. You will receive another email once your application is approved or if anything needs to change.',
    ]),
  });
  return { ...result, subject };
}

function sentStamp() {
  return `${new Date().toISOString().replace('T', ' ').slice(0, 16)} UTC`;
}

function interviewEmailHtml(application, interview) {
  const row = (label, value) => `
    <tr>
      <td style="padding:10px 0;border-bottom:1px solid #e5e7eb;color:#6b7280;width:120px;vertical-align:top">${label}</td>
      <td style="padding:10px 0;border-bottom:1px solid #e5e7eb;color:#111827">${escapeHtml(value)}</td>
    </tr>`;

  return emailShell(`
    ${logoBlock()}
    <p style="margin:0 0 24px;font-size:13px;color:#6b7280">CU Esports Club</p>
    <h1 style="margin:0 0 16px;font-size:22px;line-height:1.3;color:#111827">You&rsquo;re invited to an interview</h1>
    <p style="margin:0 0 16px;color:#374151">Hi ${escapeHtml(application.fullName)},</p>
    <p style="margin:0 0 16px;color:#374151">Congratulations on making it to the interview round of <strong style="color:#111827">CUEC: THE BETA ERA</strong>! You&rsquo;re now one step closer to becoming a part of the Chittagong University eSports Club.</p>
    <div style="margin:0 0 24px;padding:14px 16px;background:#fef9c3;border:1px solid #fde68a;border-left:3px solid #eab308;border-radius:8px">
      <p style="margin:0 0 8px;color:#111827"><strong>A few things to remember:</strong></p>
      <ol style="margin:0;padding-left:20px;color:#374151">
        <li style="margin:0 0 6px">Keep your camera turned on during the interview.</li>
        <li style="margin:0 0 6px">Make sure you&rsquo;re seated in a quiet place with minimal background noise.</li>
        <li style="margin:0">Check your internet connection, microphone, and camera beforehand.</li>
      </ol>
    </div>
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;border-collapse:collapse;font-size:14px;margin-bottom:24px">
      ${row('Date', interview.date)}
      ${row('Time', interview.time)}
      ${row('Venue', interview.venue)}
      ${row('Wing', applicationWingLine(application))}
      ${row('Serial number', application.memberCode)}
    </table>
    <p style="margin:0 0 24px;color:#374151">Please arrive 10 minutes early and keep your serial number handy. If you can&rsquo;t attend, reply to this email.</p>
    <p style="margin:0 0 12px;color:#111827"><strong>Everyone must join our WhatsApp group.</strong> Further updates will be given there.</p>
    <table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 8px"><tr><td bgcolor="#111827" style="background:#111827;border-radius:6px"><a href="https://chat.whatsapp.com/L1YjA55hFeE2FL1saepomH" style="display:inline-block;padding:10px 20px;font-size:14px;color:#ffffff;text-decoration:none;border-radius:6px">Join WhatsApp group</a></td></tr></table>
    <p style="margin:0 0 24px;font-size:13px;color:#6b7280;word-break:break-all">https://chat.whatsapp.com/L1YjA55hFeE2FL1saepomH</p>
    <p style="margin:0;color:#111827">Best regards,<br>CU Esports Club</p>
    <p style="margin:16px 0 0;font-size:12px;color:#9ca3af">Ref ${escapeHtml(application.memberCode)} &middot; sent ${sentStamp()}</p>
  `);
}

export async function sendApplicationApprovedEmail(recruitment, application, interview) {
  const subject = INTERVIEW_SUBJECT;
  if (!application?.email) return { sent: false, subject };
  // Don't send an invitation with missing details
  if (!interview?.date || !interview?.time || !interview?.venue) {
    return { sent: false, subject };
  }

  const result = await sendEmail({
    to: application.email,
    subject,
    html: interviewEmailHtml(application, interview),
  });
  return { ...result, subject };
}

/**
 * Sends the same interview invitation to many approved applicants in Resend
 * batch calls. Each applicant gets their own copy with their own name, wing
 * and serial number.
 */
export async function sendApplicationApprovedBatchEmail(applications, interview) {
  const subject = INTERVIEW_SUBJECT;
  const recipients = (applications || []).filter((application) => application?.email);
  if (!interview?.date || !interview?.time || !interview?.venue) {
    return { subject, total: recipients.length, sent: 0, failed: recipients.length };
  }
  if (recipients.length === 0) {
    return { subject, total: 0, sent: 0, failed: 0 };
  }

  const messages = recipients.map((application) => ({
    to: application.email,
    subject,
    html: interviewEmailHtml(application, interview),
  }));

  const BATCH_SIZE = 100;
  let sent = 0;
  let failed = 0;
  for (let index = 0; index < messages.length; index += BATCH_SIZE) {
    const results = await sendEmailBatch(messages.slice(index, index + BATCH_SIZE));
    for (const result of results) {
      if (result.sent) sent += 1;
      else failed += 1;
    }
  }

  return { subject, total: recipients.length, sent, failed };
}

export async function sendApplicationRejectedEmail(recruitment, application) {
  const subject = 'CU Esports Club - application update';
  if (!application?.email) return { sent: false, subject };
  const result = await sendEmail({
    to: application.email,
    subject,
    html: wrap('Application update', [
      nameBlock(application.fullName, '#e11d48'),
      serialBlock('Application serial number', application.memberCode, '#e11d48'),
      reasonBlock(application.rejectionReason),
      'Thank you for applying to CU Esports Club. After reviewing this cycle of applications we are unable to offer you a place right now, but you are welcome to apply again in the next recruitment cycle.',
    ]),
  });
  return { ...result, subject };
}

/**
 * Free-form message from an admin to an applicant (e.g. "your student ID looks
 * wrong, please send the correct one"). The admin's name is printed in the
 * email and kept in the activity log.
 */
export async function sendApplicationAdminMessageEmail(
  application,
  { subject, message, adminName }
) {
  const safeSubject = subject || 'Message about your CUEC membership application';
  if (!application?.email) return { sent: false, subject: safeSubject };

  const bodyLines = [
    nameBlock(application.fullName),
    serialBlock('Application serial number', application.memberCode),
    messageBlock(message),
    'Reply to this email if anything is unclear or you have already fixed the issue.',
  ];
  if (adminName) {
    bodyLines.push(
      `<p style="margin:14px 0 0;font-size:12px;color:#6b7280">Sent by <strong style="color:#111827">${escapeHtml(adminName)}</strong> &middot; CU Esports Club admin team</p>`
    );
  }

  const result = await sendEmail({
    to: application.email,
    subject: safeSubject,
    html: wrap('Message from the CU Esports Club team', bodyLines),
  });
  return { ...result, subject: safeSubject };
}

/* ---------------------- CSV mail portal (free list) ---------------------- */

const PLACEHOLDER_PATTERN = /\{\{\s*(name|code|email|position|wing|wing2|phone)\s*\}\}|\{\s*(name|code|email|position|wing|wing2|phone)\s*\}/gi;

function fillPlaceholders(template, recipient) {
  const values = {
    name: recipient?.name || '',
    code: recipient?.code || '',
    email: recipient?.email || '',
    position: recipient?.position || '',
    wing: recipient?.wing1 || '',
    wing2: recipient?.wing2 || '',
    phone: recipient?.phone || '',
  };
  return String(template || '').replace(PLACEHOLDER_PATTERN, (_match, a, b) =>
    values[String(a || b).toLowerCase()] ?? ''
  );
}

function csvRecipientHtml(recipient, message, adminName) {
  const greeting = recipient.name ? `Hi ${escapeHtml(recipient.name)},` : 'Hello,';
  const detailRow = (label, value) =>
    value
      ? `<tr><td style="padding:8px 0;border-bottom:1px solid #e5e7eb;color:#6b7280;width:140px;vertical-align:top">${label}</td><td style="padding:8px 0;border-bottom:1px solid #e5e7eb;color:#111827">${escapeHtml(value)}</td></tr>`
      : '';
  const details =
    recipient.code || recipient.position || recipient.wing1
      ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;border-collapse:collapse;font-size:14px;margin:0 0 24px">
          ${detailRow('Applicant code', recipient.code)}
          ${detailRow('Position', recipient.position)}
          ${detailRow('1st preferred wing', recipient.wing1)}
          ${detailRow('2nd preferred wing', recipient.wing2)}
        </table>`
      : '';
  const senderLine = adminName
    ? `<p style="margin:16px 0 0;font-size:12px;color:#6b7280">Sent by <strong style="color:#111827">${escapeHtml(adminName)}</strong> &middot; CU Esports Club admin team</p>`
    : '';

  return emailShell(`
    ${logoBlock()}
    <p style="margin:0 0 24px;font-size:13px;color:#6b7280">CU Esports Club</p>
    <p style="margin:0 0 16px;color:#374151">${greeting}</p>
    <div style="margin:0 0 24px;font-size:15px;line-height:1.6;color:#374151;white-space:pre-line;word-break:break-word">${linkifyEscapedHtml(escapeHtml(fillPlaceholders(message, recipient)))}</div>
    ${details}
    <p style="margin:0;color:#111827">Best regards,<br>CU Esports Club</p>
    ${senderLine}
    <p style="margin:12px 0 0;font-size:12px;color:#9ca3af"><a href="${escapeHtml(siteUrl)}" style="color:#6b7280">${escapeHtml(siteUrl)}</a></p>
  `);
}

/**
 * Sends one editable template to a free list of recipients from an uploaded
 * CSV (applicant code, name, email, position, phone, wings). Placeholders in
 * the subject and the message are filled per recipient.
 */
export async function sendCsvRecipientsEmail(recipients, { subject, message, adminName }) {
  const safeSubject = subject || 'Message from CU Esports Club';
  const list = (recipients || []).filter((recipient) => recipient?.email);
  if (list.length === 0) {
    return { total: 0, sent: 0, failed: 0 };
  }

  const messages = list.map((recipient) => ({
    to: recipient.email,
    subject: fillPlaceholders(safeSubject, recipient) || safeSubject,
    html: csvRecipientHtml(recipient, message, adminName),
  }));

  const BATCH_SIZE = 100;
  let sent = 0;
  let failed = 0;
  for (let index = 0; index < messages.length; index += BATCH_SIZE) {
    const results = await sendEmailBatch(messages.slice(index, index + BATCH_SIZE));
    for (const result of results) {
      if (result.sent) sent += 1;
      else failed += 1;
    }
  }

  return { total: list.length, sent, failed };
}

/**
 * Batch announcement from an admin to many applicants. One email per
 * applicant (each carries that applicant's name and serial number) with an
 * optional admin-uploaded design image above the shared text.
 */
export async function sendApplicationBatchEmail(
  applications,
  { subject, message, imageUrl, adminName }
) {
  const safeSubject = subject || 'Announcement from CU Esports Club';
  const recipients = (applications || []).filter((application) => application?.email);
  if (recipients.length === 0) {
    return { subject: safeSubject, total: 0, sent: 0, failed: 0 };
  }

  const imageBlock = imageUrl
    ? `<div style="margin:0 0 16px"><img src="${escapeHtml(imageUrl)}" alt="CU Esports Club" width="512" style="display:block;width:100%;max-width:512px;height:auto;border:1px solid #e5e7eb;border-radius:8px" /></div>`
    : '';
  const senderLine = adminName
    ? `<p style="margin:14px 0 0;font-size:12px;color:#6b7280">Sent by <strong style="color:#111827">${escapeHtml(adminName)}</strong> &middot; CU Esports Club admin team</p>`
    : '';

  const messages = recipients.map((application) => ({
    to: application.email,
    subject: safeSubject,
    html: wrap(
      'Announcement from the CU Esports Club team',
      [
        imageBlock,
        nameBlock(application.fullName),
        serialBlock('Application serial number', application.memberCode),
        messageBlock(message),
        senderLine,
      ].filter(Boolean)
    ),
  }));

  const BATCH_SIZE = 100;
  let sent = 0;
  let failed = 0;
  for (let index = 0; index < messages.length; index += BATCH_SIZE) {
    const results = await sendEmailBatch(messages.slice(index, index + BATCH_SIZE));
    for (const result of results) {
      if (result.sent) sent += 1;
      else failed += 1;
    }
  }

  return { subject: safeSubject, total: recipients.length, sent, failed };
}
