import { emailFrom, resendApiKey, siteUrl } from './config.mjs';

const RESEND_ENDPOINT = 'https://api.resend.com/emails';
const RESEND_BATCH_ENDPOINT = 'https://api.resend.com/emails/batch';

function escapeHtml(value) {
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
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

function hexToRgb(hex) {
  const clean = String(hex || '').replace('#', '');
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((char) => char + char)
          .join('')
      : clean;
  const value = parseInt(full || '34d399', 16);
  if (Number.isNaN(value)) return '52,211,153';
  return `${(value >> 16) & 255},${(value >> 8) & 255},${value & 255}`;
}

/** Big, boxed applicant name so it never reads as plain body text. */
function nameBlock(name, accent = '#34d399') {
  const rgb = hexToRgb(accent);
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 14px"><tr><td style="background:rgba(${rgb},0.08);border:1px solid rgba(${rgb},0.35);border-radius:12px;padding:14px 16px">
  <p style="margin:0 0 4px;font-size:10px;letter-spacing:2px;text-transform:uppercase;color:${accent}">Applicant name</p>
  <p style="margin:0;font-size:20px;line-height:1.3;font-weight:800;color:#ffffff">${escapeHtml(name)}</p>
</td></tr></table>`;
}

/** Boxed monospace serial number / reference code. */
function serialBlock(label, value, accent = '#22d3ee') {
  const rgb = hexToRgb(accent);
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 14px"><tr><td style="background:rgba(${rgb},0.10);border:1px dashed rgba(${rgb},0.55);border-radius:12px;padding:14px 16px">
  <p style="margin:0 0 4px;font-size:10px;letter-spacing:2px;text-transform:uppercase;color:${accent}">${escapeHtml(label)}</p>
  <p style="margin:0;font-family:Consolas,Menlo,monospace;font-size:22px;line-height:1.3;font-weight:700;letter-spacing:3px;color:${accent}">${escapeHtml(value)}</p>
</td></tr></table>`;
}

/** Highlighted reason callout, used by the rejection emails. */
function reasonBlock(reason, accent = '#fb7185') {
  const rgb = hexToRgb(accent);
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 16px"><tr><td style="background:rgba(${rgb},0.10);border-left:4px solid ${accent};border-radius:8px;padding:14px 16px">
  <p style="margin:0 0 6px;font-size:10px;letter-spacing:2px;text-transform:uppercase;color:${accent}">Reason</p>
  <p style="margin:0;font-size:15px;line-height:1.6;font-weight:600;color:#ffe4e6">${escapeHtml(reason || 'Not specified.')}</p>
</td></tr></table>`;
}

function wrap(title, bodyLines, accent = '#34d399') {
  const body = bodyLines
    .map((line) =>
      /^<(table|div|p|h[1-6])\b/i.test(line)
        ? line
        : `<p style="margin:0 0 10px;font-size:14px;line-height:1.6;color:#cbd5e1">${line}</p>`
    )
    .join('');

  return `<!doctype html><html><body style="margin:0;background:#05090e;font-family:Segoe UI,Arial,sans-serif;color:#e2e8f0;padding:24px">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center">
  <table role="presentation" width="100%" style="max-width:560px;background:#08121d;border:1px solid #1e293b;border-radius:14px;padding:24px">
  <tr><td>
  <p style="margin:0 0 6px;font-size:11px;letter-spacing:2px;text-transform:uppercase;color:${accent}">CU Esports Club</p>
  <h1 style="margin:0 0 16px;font-size:20px;color:#ffffff">${escapeHtml(title)}</h1>
  ${body}
  <p style="margin:20px 0 0;font-size:12px;color:#64748b"><a href="${siteUrl}" style="color:${accent}">${siteUrl}</a></p>
  </td></tr></table></td></tr></table></body></html>`;
}

export function sendRegistrationReceivedEmail(tournament, registration) {
  if (!registration?.captainEmail) return Promise.resolve({ sent: false });
  return sendEmail({
    to: registration.captainEmail,
    subject: `Registration received — ${tournament.name}`,
    html: wrap(
      'Registration received',
      [
        `Team <strong>${escapeHtml(registration.name)} [${escapeHtml(registration.tag)}]</strong> is registered for <strong>${escapeHtml(tournament.name)}</strong>.`,
        `Pass code: <strong>${escapeHtml(registration.passCode)}</strong> — keep it safe, you need it at check-in.`,
        'An admin will review your roster and approve it before the bracket is published.',
      ],
      '#22d3ee'
    ),
  });
}

export function sendRegistrationApprovedEmail(tournament, registration) {
  if (!registration?.captainEmail) return Promise.resolve({ sent: false });
  return sendEmail({
    to: registration.captainEmail,
    subject: `Approved — ${tournament.name}`,
    html: wrap('Roster approved', [
      `Team <strong>${escapeHtml(registration.name)}</strong> is confirmed for <strong>${escapeHtml(tournament.name)}</strong>.`,
      `${escapeHtml(tournament.checkInLabel || 'Check-in opens 30 minutes before the match.')}`,
    ]),
  });
}

/* ------------------------ Club member applications ----------------------- */

function applicationWingLine(application) {
  const wings = [application?.wing, application?.preferredWing2].filter(Boolean);
  return wings.length > 0 ? wings.join(' · ') : 'General membership';
}

export async function sendApplicationReceivedEmail(recruitment, application) {
  const subject = 'Application received — CU Esports Club';
  if (!application?.email) return { sent: false, subject };
  const result = await sendEmail({
    to: application.email,
    subject,
    html: wrap(
      'Application received',
      [
        nameBlock(application.fullName, '#22d3ee'),
        serialBlock('Application serial number', application.memberCode, '#22d3ee'),
        `Your club membership application has been received. Preferred wings: <strong style="color:#e2e8f0">${escapeHtml(applicationWingLine(application))}</strong>.`,
        'Our executive team is reviewing applications. You will receive another email once your application is approved or if anything needs to change.',
      ],
      '#22d3ee'
    ),
  });
  return { ...result, subject };
}

export async function sendApplicationApprovedEmail(recruitment, application, interview) {
  if (!application?.email) return { sent: false, subject: 'CU Esports Club: your interview invitation' };
  // Without interview details, send the plain approval email instead.
  if (!interview?.date || !interview?.time || !interview?.venue) {
    const subject = 'Welcome to CU Esports Club — application approved';
    const result = await sendEmail({
      to: application.email,
      subject,
      html: wrap(
        'Application approved',
        [
          nameBlock(application.fullName, '#34d399'),
          serialBlock('Member serial number', application.memberCode, '#34d399'),
          `Congratulations! Your CU Esports Club membership application has been approved. Assigned wing: <strong style="color:#e2e8f0">${escapeHtml(applicationWingLine(application))}</strong>.`,
          'Our team will reach out with onboarding steps, Discord access and your first briefing.',
        ],
        '#34d399'
      ),
    });
    return { ...result, subject };
  }

  const subject = 'CU Esports Club: your interview invitation';

  const row = (label, value) => `
    <tr>
      <td style="padding:10px 0;border-bottom:1px solid #e5e7eb;color:#6b7280;width:120px;vertical-align:top">${label}</td>
      <td style="padding:10px 0;border-bottom:1px solid #e5e7eb;color:#111827">${escapeHtml(value)}</td>
    </tr>`;

  const html = `
  <div style="background:#f9fafb;padding:32px 16px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Arial,sans-serif">
    <div style="max-width:520px;margin:0 auto;background:#ffffff;border:1px solid #e5e7eb;border-radius:8px;padding:32px;font-size:15px;line-height:1.6;color:#374151">
      <p style="margin:0 0 24px;font-size:13px;color:#6b7280">CU Esports Club</p>
      <h1 style="margin:0 0 16px;font-size:22px;line-height:1.3;color:#111827">You’re invited to an interview</h1>
      <p style="margin:0 0 16px">Hi ${escapeHtml(application.fullName)},</p>
      <p style="margin:0 0 24px">Your application has been approved. The next step is a short interview with our team.</p>
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;font-size:14px;margin-bottom:24px">
        ${row('Date', interview.date)}
        ${row('Time', interview.time)}
        ${row('Venue', interview.venue)}
        ${row('Wing', applicationWingLine(application))}
        ${row('Serial number', application.memberCode)}
      </table>
      <p style="margin:0 0 24px">Please arrive 10 minutes early and keep your serial number handy. If you can’t attend, reply to this email.</p>
      <p style="margin:0 0 12px;color:#111827"><strong>Everyone must join our WhatsApp group.</strong> Further updates will be given there.</p>
      <p style="margin:0 0 8px"><a href="https://chat.whatsapp.com/L1YjA55hFeE2FL1saepomH" style="display:inline-block;background:#111827;color:#ffffff;text-decoration:none;padding:10px 20px;border-radius:6px;font-size:14px">Join WhatsApp group</a></p>
      <p style="margin:0 0 24px;font-size:13px;color:#6b7280;word-break:break-all">https://chat.whatsapp.com/L1YjA55hFeE2FL1saepomH</p>
      <p style="margin:0;color:#111827">Best regards,<br>CU Esports Club</p>
    </div>
  </div>`;

  const result = await sendEmail({ to: application.email, subject, html });
  return { ...result, subject };
}
export async function sendApplicationRejectedEmail(recruitment, application) {
  const subject = 'CU Esports Club — application update';
  if (!application?.email) return { sent: false, subject };
  const result = await sendEmail({
    to: application.email,
    subject,
    html: wrap(
      'Application update',
      [
        nameBlock(application.fullName, '#fb7185'),
        serialBlock('Application serial number', application.memberCode, '#fb7185'),
        reasonBlock(application.rejectionReason),
        'Thank you for applying to CU Esports Club. After reviewing this cycle of applications we are unable to offer you a place right now, but you are welcome to apply again in the next recruitment cycle.',
      ],
      '#fb7185'
    ),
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
    nameBlock(application.fullName, '#22d3ee'),
    serialBlock('Application serial number', application.memberCode, '#22d3ee'),
    `<div style="margin:0 0 14px;padding:14px 16px;background:#05090e;border:1px solid #1e293b;border-radius:10px;font-size:14px;line-height:1.65;color:#e2e8f0;white-space:pre-line">${escapeHtml(message)}</div>`,
    'Reply to this email if anything is unclear or you have already fixed the issue.',
  ];
  if (adminName) {
    bodyLines.push(
      `<p style="margin:14px 0 0;font-size:12px;color:#94a3b8">Sent by <strong style="color:#e2e8f0">${escapeHtml(adminName)}</strong> · CU Esports Club admin team</p>`
    );
  }

  const result = await sendEmail({
    to: application.email,
    subject: safeSubject,
    html: wrap('Message from the CU Esports Club team', bodyLines, '#22d3ee'),
  });
  return { ...result, subject: safeSubject };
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
    ? `<div style="margin:0 0 16px"><img src="${escapeHtml(imageUrl)}" alt="CU Esports Club" width="512" style="display:block;width:100%;max-width:512px;height:auto;border:1px solid #1e293b;border-radius:12px" /></div>`
    : '';
  const senderLine = adminName
    ? `<p style="margin:14px 0 0;font-size:12px;color:#94a3b8">Sent by <strong style="color:#e2e8f0">${escapeHtml(adminName)}</strong> · CU Esports Club admin team</p>`
    : '';

  const messages = recipients.map((application) => ({
    to: application.email,
    subject: safeSubject,
    html: wrap(
      'Announcement from the CU Esports Club team',
      [
        imageBlock,
        nameBlock(application.fullName, '#22d3ee'),
        serialBlock('Application serial number', application.memberCode, '#22d3ee'),
        `<div style="margin:0 0 14px;padding:14px 16px;background:#05090e;border:1px solid #1e293b;border-radius:10px;font-size:14px;line-height:1.65;color:#e2e8f0;white-space:pre-line">${escapeHtml(message)}</div>`,
        senderLine,
      ].filter(Boolean),
      '#22d3ee'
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

export function sendRegistrationRejectedEmail(tournament, registration) {
  if (!registration?.captainEmail) return Promise.resolve({ sent: false });
  return sendEmail({
    to: registration.captainEmail,
    subject: `Registration needs changes — ${tournament.name}`,
    html: wrap(
      'Registration needs changes',
      [
        `Team <strong>${escapeHtml(registration.name)}</strong> could not be approved for <strong>${escapeHtml(tournament.name)}</strong>.`,
        `Reason: ${escapeHtml(registration.rejectionReason || 'Not specified.')}`,
        'You can register again once the issue is fixed.',
      ],
      '#fb7185'
    ),
  });
}
