import { Router } from 'express';
import mongoose from 'mongoose';
import {
  generateSecureFourDigits,
  isValidSafeEmail,
  sanitizeSafeImageUrl,
  sanitizeText,
} from '../security.mjs';
import {
  MemberApplicationModel,
  RecruitmentModel,
  logActivity,
} from '../db.mjs';
import { ApiError, asyncHandler, rateLimit, requireAdmin, requireApiKey } from '../http.mjs';
import {
  sendApplicationAdminMessageEmail,
  sendApplicationApprovedBatchEmail,
  sendCsvRecipientsEmail,
  sendApplicationApprovedEmail,
  sendApplicationBatchEmail,
  sendApplicationReceivedEmail,
  sendApplicationRejectedEmail,
} from '../email.mjs';

export const recruitmentRouter = Router();
export const adminApplicationsRouter = Router();

const SINGLETON = 'active_recruitment';

/** Seeded on first read so a fresh database never 404s the public /join page. */
const DEFAULT_RECRUITMENT = {
  singletonKey: SINGLETON,
  isOpen: true,
  title: 'Autumn 2026 Club & Executive Wing Recruitment',
  sessionLabel: 'Session 2026–27',
  deadlineLabel: 'Nov 25, 2026 · 11:59 PM',
  announcement:
    'Applications are officially open for University of Chittagong students across all faculties! Join our competitive rosters, live broadcast desk, tournament referee corps, or creative media team.',
  openWings: [
    'Competitive Player',
    'Broadcast & Shoutcasting',
    'Tournament Operations & Referee',
    'Graphic Design & Production',
    'Social Media & Community Management',
  ],
  requirements: [
    'Must be a currently enrolled student at the University of Chittagong with a valid Student ID.',
    'Commitment to fair play, campus sportsmanship, and active Discord communication.',
    'Prior tournament or production experience is a bonus, but beginners are welcome.',
  ],
  headerImageUrl: '',
  wingQuestions: [],
};

export const APPLICATION_DESIGNATIONS = ['HEAD', 'EXECUTIVE', 'ASSOCIATE'];

/** Answers offered to Head applicants about being considered for a lower post. */
export const HEAD_FALLBACK_OPTIONS = [
  'Yes, I am willing to be considered for either position.',
  'Yes, but I would prefer Associate.',
  'Yes, but I would prefer Executive.',
  'No, I am only interested in the position of Head.',
];

export const AFFILIATION_OPTIONS = ['Yes', 'No'];

async function getRecruitment() {
  const existing = await RecruitmentModel.findOne({ singletonKey: SINGLETON }).lean();
  if (existing) return existing;
  const created = await RecruitmentModel.create(DEFAULT_RECRUITMENT);
  return created.toObject();
}

recruitmentRouter.get(
  '/',
  requireApiKey,
  asyncHandler(async (req, res) => {
    const recruitment = await getRecruitment();
    res.setHeader('Cache-Control', 'public, max-age=15, stale-while-revalidate=60');
    res.json({
      recruitment: { ...recruitment, _id: String(recruitment._id) },
    });
  })
);

recruitmentRouter.put(
  '/',
  requireApiKey,
  requireAdmin,
  asyncHandler(async (req, res) => {
    const body = req.body || {};
    const openWings = Array.isArray(body.openWings)
      ? body.openWings.slice(0, 20).map((wing) => sanitizeText(wing, 80)).filter(Boolean)
      : [];
    const requirements = Array.isArray(body.requirements)
      ? body.requirements.slice(0, 20).map((item) => sanitizeText(item, 240)).filter(Boolean)
      : [];
    // Wing-specific questions: only the wing and the question text are stored,
    // never any applicant data. Answers are collected on /join.
    const wingQuestions = Array.isArray(body.wingQuestions)
      ? body.wingQuestions
          .slice(0, 60)
          .map((entry) => ({
            wing: sanitizeText(entry?.wing, 80),
            question: sanitizeText(entry?.question, 200),
          }))
          .filter((entry) => entry.wing && entry.question)
      : [];

    const current = await getRecruitment();
    const updated = await RecruitmentModel.findOneAndUpdate(
      { singletonKey: SINGLETON },
      {
        $set: {
          isOpen: Boolean(body.isOpen),
          title: sanitizeText(body.title, 140) || current.title,
          sessionLabel: sanitizeText(body.sessionLabel, 64) || current.sessionLabel,
          deadlineLabel: sanitizeText(body.deadlineLabel, 80) || current.deadlineLabel,
          announcement: sanitizeText(body.announcement, 1000, true) || current.announcement,
          openWings,
          wingQuestions,
          requirements,
          headerImageUrl: sanitizeSafeImageUrl(body.headerImageUrl),
        },
      },
      { new: true }
    ).lean();

    res.json({ recruitment: { ...updated, _id: String(updated._id) } });
  })
);

recruitmentRouter.post(
  '/apply',
  requireApiKey,
  rateLimit('recruitment-apply', 10, 10 * 60_000),
  asyncHandler(async (req, res) => {
    const body = req.body || {};
    const fullName = sanitizeText(body.fullName, 80);
    const department = sanitizeText(body.department, 100);
    const session = sanitizeText(body.session, 40);
    const studentId = sanitizeText(body.studentId, 32);
    const email = sanitizeText(body.email, 160);
    const phone = sanitizeText(body.phone, 32);
    const facebookUrl = sanitizeText(body.facebookUrl, 300);
    const presentAddress = sanitizeText(body.presentAddress, 200);
    const primaryGame = sanitizeText(body.primaryGame, 64);
    const wing = sanitizeText(body.wing, 80);
    const preferredWing2 = sanitizeText(body.preferredWing2, 80);
    const designation = sanitizeText(body.designation, 40).toUpperCase();
    const headSuitability = sanitizeText(body.headSuitability, 1000, true);
    const headFallback = sanitizeText(body.headFallback, 120);
    const affiliatedBefore = sanitizeText(body.affiliatedBefore, 10);
    const affiliationDetails = sanitizeText(body.affiliationDetails, 1000, true);
    const motivation = sanitizeText(body.motivation, 1000, true);

    const missing = [
      ['Full Name', fullName],
      ['Department', department],
      ['Session', session],
      ['Student ID', studentId],
      ['Email', email],
      ['Number', phone],
      ['Facebook Link', facebookUrl],
      ['Present address', presentAddress],
      ['Preferred Wing 1', wing],
      ['Preferred Wing 2', preferredWing2],
      ['Position applying for', designation],
      ['Club/organization affiliation', affiliatedBefore],
      ['What motivates you to join CUEC', motivation],
    ]
      .filter(([, value]) => !value)
      .map(([label]) => label);

    if (missing.length > 0) {
      throw new ApiError(
        400,
        `Please complete every field (type N/A in the question fields if it does not apply): ${missing.join(', ')}.`
      );
    }
    if (!APPLICATION_DESIGNATIONS.includes(designation)) {
      throw new ApiError(400, 'Position must be HEAD, EXECUTIVE, or ASSOCIATE.');
    }
    if (designation === 'HEAD') {
      if (!headSuitability) {
        throw new ApiError(400, 'Please explain why you are suitable for the Head position.');
      }
      if (!HEAD_FALLBACK_OPTIONS.includes(headFallback)) {
        throw new ApiError(
          400,
          'Please answer whether you would be considered for Associate or Executive.'
        );
      }
    }
    if (!AFFILIATION_OPTIONS.includes(affiliatedBefore)) {
      throw new ApiError(
        400,
        'Please answer whether you have been affiliated with a club or organization.'
      );
    }
    if (affiliatedBefore === 'Yes' && !affiliationDetails) {
      throw new ApiError(400, 'Please mention the club/organization name and your position.');
    }
    if (!isValidSafeEmail(email)) {
      throw new ApiError(400, 'Please provide a valid email address.');
    }

    const recruitment = await getRecruitment();
    if (recruitment && recruitment.isOpen === false) {
      throw new ApiError(400, 'Member recruitment is currently closed.');
    }

    const openWings = Array.isArray(recruitment.openWings) ? recruitment.openWings : [];
    if (openWings.length > 1 && wing === preferredWing2) {
      throw new ApiError(
        400,
        'Preferred Wing 1 and Preferred Wing 2 must be two different wings.'
      );
    }

    // The admin decides which extra questions each first-choice wing asks; the
    // answers are matched back by question text so the client cannot inject
    // arbitrary questions into the application record.
    const activeWingQuestions = (Array.isArray(recruitment.wingQuestions) ? recruitment.wingQuestions : [])
      .filter((entry) => entry?.wing === wing && entry?.question)
      .slice(0, 20)
      .map((entry) => entry.question);

    const submittedWingAnswers = Array.isArray(body.wingAnswers) ? body.wingAnswers.slice(0, 60) : [];
    const wingAnswers = activeWingQuestions.map((question) => {
      const match = submittedWingAnswers.find(
        (entry) => sanitizeText(entry?.question, 200) === question
      );
      return { wing, question, answer: sanitizeText(match?.answer, 1000, true) };
    });
    const missingWingAnswers = wingAnswers
      .filter((entry) => !entry.answer)
      .map((entry) => entry.question);
    if (missingWingAnswers.length > 0) {
      throw new ApiError(
        400,
        `Please answer every ${wing} wing question: ${missingWingAnswers.join(' | ')}.`
      );
    }

    const application = await MemberApplicationModel.create({
      memberCode: `CU-${new Date().getFullYear()}-${generateSecureFourDigits()}`,
      fullName,
      studentId,
      department,
      session,
      email,
      phone,
      facebookUrl,
      presentAddress,
      primaryGame,
      wing,
      preferredWing2,
      designation,
      headSuitability: designation === 'HEAD' ? headSuitability : '',
      headFallback: designation === 'HEAD' ? headFallback : '',
      affiliatedBefore,
      affiliationDetails: affiliatedBefore === 'Yes' ? affiliationDetails : '',
      motivation,
      wingAnswers,
      status: 'Pending',
    });

    await logActivity({
      kind: 'application',
      status: 'recorded',
      message: `Club application received: ${application.fullName}`,
    });

    const receiptEmail = await sendApplicationReceivedEmail(recruitment, application);
    await logActivity({
      kind: 'email',
      status: receiptEmail.sent ? 'sent' : 'failed',
      message: receiptEmail.sent
        ? `Application receipt emailed to ${application.fullName}`
        : `Application receipt email not sent to ${application.fullName}`,
      recipient: application.email,
      subject: receiptEmail.subject || '',
    });

    res.status(201).json({
      application: {
        ...application.toObject(),
        _id: String(application._id),
      },
    });
  })
);

/* ------------------------------- Admin ---------------------------------- */

adminApplicationsRouter.get(
  '/',
  requireApiKey,
  requireAdmin,
  asyncHandler(async (req, res) => {
    const applications = await MemberApplicationModel.find().sort({ createdAt: -1 }).limit(1000).lean();
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      applications: applications.map((application) => ({
        ...application,
        _id: String(application._id),
        createdAt: application.createdAt
          ? new Date(application.createdAt).toISOString()
          : new Date().toISOString(),
      })),
    });
  })
);

adminApplicationsRouter.patch(
  '/:id',
  requireApiKey,
  requireAdmin,
  asyncHandler(async (req, res) => {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) throw new ApiError(400, 'Invalid application id.');

    const status = req.body?.status;
    if (!['Pending', 'Approved', 'Rejected'].includes(status)) {
      throw new ApiError(400, 'Invalid application status.');
    }
    const rejectionReason = sanitizeText(req.body?.rejectionReason, 1000, true);
    const adminName = sanitizeText(req.body?.adminName, 80);
    const actorLine = adminName ? ` by ${adminName}` : '';

    const before = await MemberApplicationModel.findById(id).lean();
    if (!before) throw new ApiError(404, 'Application not found.');

    const updated = await MemberApplicationModel.findByIdAndUpdate(
      id,
      { $set: { status, rejectionReason } },
      { new: true }
    ).lean();
    if (!updated) throw new ApiError(404, 'Application not found.');

    // Mail only on an actual status change, so re-saving the same status does
    // not spam the applicant.
    if (before.status !== status) {
      const recruitment = await getRecruitment();
      const interview = {
        date: sanitizeText(req.body?.interviewDate, 80),
        time: sanitizeText(req.body?.interviewTime, 80),
        venue: sanitizeText(req.body?.interviewVenue, 120),
      };
      const decisionEmail =
        status === 'Approved'
          ? await sendApplicationApprovedEmail(recruitment, updated, interview)
          : await sendApplicationRejectedEmail(recruitment, { ...updated, rejectionReason });

      await logActivity({
        kind: 'email',
        status: decisionEmail.sent ? 'sent' : 'failed',
        message: decisionEmail.sent
          ? `Application ${status.toLowerCase()} email sent to ${updated.fullName}${actorLine}`
          : `Application ${status.toLowerCase()} email not sent to ${updated.fullName}`,
        recipient: updated.email,
        subject: decisionEmail.subject || '',
        actor: adminName,
      });
    }

    await logActivity({
      kind: 'application',
      status: 'recorded',
      message: `Application ${updated.fullName} marked ${status}${actorLine}`,
      actor: adminName,
    });

    res.setHeader('Cache-Control', 'no-store');
    res.json({ application: { ...updated, _id: String(updated._id) } });
  })
);

const BATCH_EMAIL_MAX_RECIPIENTS = 300;

/**
 * Sends one designed email (optional image + shared text) to many applicants
 * at once. Each recipient gets a personal copy with their own name and serial
 * number. One activity log entry records how many emails the admin sent.
 */
adminApplicationsRouter.post(
  '/email-batch',
  requireApiKey,
  requireAdmin,
  rateLimit('application-batch-email', 6, 60_000),
  asyncHandler(async (req, res) => {
    const rawIds = Array.isArray(req.body?.ids) ? req.body.ids : [];
    const ids = [
      ...new Set(
        rawIds.filter((id) => typeof id === 'string' && mongoose.Types.ObjectId.isValid(id))
      ),
    ];
    if (ids.length === 0) throw new ApiError(400, 'Select at least one application.');
    if (ids.length > BATCH_EMAIL_MAX_RECIPIENTS) {
      throw new ApiError(
        400,
        `You can email up to ${BATCH_EMAIL_MAX_RECIPIENTS} applicants at once.`
      );
    }

    const subject = sanitizeText(req.body?.subject, 140);
    const message = sanitizeText(req.body?.message, 4000, true);
    const adminName = sanitizeText(req.body?.adminName, 80) || 'CUEC admin';
    if (!subject) throw new ApiError(400, 'An email subject is required.');
    if (!message) throw new ApiError(400, 'An email message is required.');

    const rawImageUrl = sanitizeText(req.body?.imageUrl, 500);
    let imageUrl = '';
    if (rawImageUrl) {
      const safeUrl = sanitizeSafeImageUrl(rawImageUrl);
      if (!safeUrl.startsWith('https://')) {
        throw new ApiError(400, 'The design image must be an https URL.');
      }
      imageUrl = safeUrl;
    }

    const applications = await MemberApplicationModel.find({ _id: { $in: ids } }).lean();
    const recipients = applications.filter(
      (application) => application.email && isValidSafeEmail(application.email)
    );
    if (recipients.length === 0) {
      throw new ApiError(400, 'None of the selected applications has a valid email address.');
    }

    const result = await sendApplicationBatchEmail(recipients, {
      subject,
      message,
      imageUrl,
      adminName,
    });

    await logActivity({
      kind: 'email',
      status: result.sent > 0 ? 'sent' : 'failed',
      message:
        result.sent > 0
          ? `${adminName} emailed ${result.sent} applicant${result.sent === 1 ? '' : 's'}: ${result.subject}${result.failed > 0 ? ` (${result.failed} failed)` : ''}`
          : `${adminName} could not email ${result.total} applicant${result.total === 1 ? '' : 's'}`,
      recipient: result.total === 1 ? recipients[0].email : `${result.total} applicants`,
      subject: result.subject,
      actor: adminName,
    });

    res.setHeader('Cache-Control', 'no-store');
    if (result.sent === 0) {
      throw new ApiError(
        502,
        'No email could be sent. Check the mail configuration and try again.'
      );
    }
    res.json({
      sent: result.sent,
      failed: result.failed,
      total: result.total,
      subject: result.subject,
    });
  })
);

const BATCH_APPROVE_MAX_RECIPIENTS = 300;

/**
 * Approves many applications at once with one shared interview date, time and
 * venue. Each applicant whose status changes to Approved gets the interview
 * invitation email. Already-approved applicants are skipped.
 */
adminApplicationsRouter.post(
  '/approve-batch',
  requireApiKey,
  requireAdmin,
  rateLimit('application-approve-batch', 6, 60_000),
  asyncHandler(async (req, res) => {
    const rawIds = Array.isArray(req.body?.ids) ? req.body.ids : [];
    const ids = [
      ...new Set(
        rawIds.filter((id) => typeof id === 'string' && mongoose.Types.ObjectId.isValid(id))
      ),
    ];
    if (ids.length === 0) throw new ApiError(400, 'Select at least one application.');
    if (ids.length > BATCH_APPROVE_MAX_RECIPIENTS) {
      throw new ApiError(
        400,
        `You can approve up to ${BATCH_APPROVE_MAX_RECIPIENTS} applicants at once.`
      );
    }

    const interview = {
      date: sanitizeText(req.body?.interviewDate, 80),
      time: sanitizeText(req.body?.interviewTime, 80),
      venue: sanitizeText(req.body?.interviewVenue, 120),
    };
    if (!interview.date || !interview.time || !interview.venue) {
      throw new ApiError(400, 'Interview date, time and venue are required.');
    }

    const adminName = sanitizeText(req.body?.adminName, 80);
    const actorLine = adminName ? ` by ${adminName}` : '';

    const applications = await MemberApplicationModel.find({ _id: { $in: ids } }).lean();
    if (applications.length === 0) throw new ApiError(404, 'Applications not found.');

    const toApprove = applications.filter((application) => application.status !== 'Approved');
    await MemberApplicationModel.updateMany(
      { _id: { $in: applications.map((application) => application._id) } },
      { $set: { status: 'Approved', rejectionReason: '' } }
    );

    const emailResult = await sendApplicationApprovedBatchEmail(toApprove, interview);

    if (toApprove.length > 0) {
      await logActivity({
        kind: 'email',
        status: emailResult.sent > 0 ? 'sent' : 'failed',
        message:
          emailResult.sent > 0
            ? `Interview invitation sent to ${emailResult.sent} approved applicant${emailResult.sent === 1 ? '' : 's'}${emailResult.failed > 0 ? ` (${emailResult.failed} failed)` : ''}${actorLine}`
            : `Interview invitation could not be sent to ${emailResult.total} approved applicant${emailResult.total === 1 ? '' : 's'}${actorLine}`,
        recipient:
          emailResult.total === 1 && toApprove[0].email
            ? toApprove[0].email
            : `${emailResult.total} applicants`,
        subject: emailResult.subject,
        actor: adminName,
      });
    }

    await logActivity({
      kind: 'application',
      status: 'recorded',
      message: `Approved ${toApprove.length} application${toApprove.length === 1 ? '' : 's'} at once${actorLine}`,
      actor: adminName,
    });

    res.setHeader('Cache-Control', 'no-store');
    res.json({
      approved: toApprove.length,
      sent: emailResult.sent,
      failed: emailResult.failed,
      skipped: applications.length - toApprove.length,
    });
  })
);

const MAIL_CSV_MAX_RECIPIENTS = 500;

/**
 * Sends an editable email template to the recipients of an uploaded CSV, such
 * as the applicants whose interview is not done yet. Nothing is saved to the
 * database: the file is the source of truth.
 */
adminApplicationsRouter.post(
  '/mail-csv',
  requireApiKey,
  requireAdmin,
  rateLimit('application-mail-csv', 6, 60_000),
  asyncHandler(async (req, res) => {
    const rawRecipients = Array.isArray(req.body?.recipients) ? req.body.recipients : [];
    if (rawRecipients.length === 0) throw new ApiError(400, 'Upload a CSV with at least one row.');
    if (rawRecipients.length > MAIL_CSV_MAX_RECIPIENTS) {
      throw new ApiError(400, `You can email up to ${MAIL_CSV_MAX_RECIPIENTS} rows at once.`);
    }

    const seen = new Set();
    const recipients = [];
    for (const row of rawRecipients) {
      const email = sanitizeText(row?.email, 160).toLowerCase();
      if (!isValidSafeEmail(email) || seen.has(email)) continue;
      seen.add(email);
      recipients.push({
        email,
        code: sanitizeText(row?.code, 80),
        name: sanitizeText(row?.name, 120),
        position: sanitizeText(row?.position, 80),
        phone: sanitizeText(row?.phone, 40),
        wing1: sanitizeText(row?.wing1, 80),
        wing2: sanitizeText(row?.wing2, 80),
      });
    }
    if (recipients.length === 0) {
      throw new ApiError(400, 'No row has a valid email address.');
    }

    const subject = sanitizeText(req.body?.subject, 140);
    const message = sanitizeText(req.body?.message, 4000, true);
    const adminName = sanitizeText(req.body?.adminName, 80) || 'CUEC admin';
    if (!subject) throw new ApiError(400, 'An email subject is required.');
    if (!message) throw new ApiError(400, 'An email message is required.');

    const result = await sendCsvRecipientsEmail(recipients, { subject, message, adminName });

    await logActivity({
      kind: 'email',
      status: result.sent > 0 ? 'sent' : 'failed',
      message:
        result.sent > 0
          ? `${adminName} emailed ${result.sent} CSV recipient${result.sent === 1 ? '' : 's'}: ${subject}${result.failed > 0 ? ` (${result.failed} failed)` : ''}`
          : `${adminName} could not email ${result.total} CSV recipient${result.total === 1 ? '' : 's'}`,
      recipient: `${result.total} CSV rows`,
      subject,
      actor: adminName,
    });

    res.setHeader('Cache-Control', 'no-store');
    if (result.sent === 0) {
      throw new ApiError(502, 'No email could be sent. Check the mail configuration and try again.');
    }
    res.json(result);
  })
);

/**
 * Sends a free-form admin message to the applicant, e.g. asking them to fix a
 * mis-typed student ID or an unreachable email. The admin's name travels in the
 * request, is printed in the email and is stored on the activity log.
 */
adminApplicationsRouter.post(
  '/:id/email',
  requireApiKey,
  requireAdmin,
  rateLimit('application-email', 20, 60_000),
  asyncHandler(async (req, res) => {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) throw new ApiError(400, 'Invalid application id.');

    const subject = sanitizeText(req.body?.subject, 140);
    const message = sanitizeText(req.body?.message, 2000, true);
    const adminName = sanitizeText(req.body?.adminName, 80) || 'CUEC admin';
    if (!subject) throw new ApiError(400, 'An email subject is required.');
    if (!message) throw new ApiError(400, 'An email message is required.');

    const application = await MemberApplicationModel.findById(id).lean();
    if (!application) throw new ApiError(404, 'Application not found.');
    if (!application.email) throw new ApiError(400, 'This application has no email address.');

    const sent = await sendApplicationAdminMessageEmail(application, {
      subject,
      message,
      adminName,
    });

    await logActivity({
      kind: 'email',
      status: sent.sent ? 'sent' : 'failed',
      message: sent.sent
        ? `${adminName} emailed ${application.fullName} about their application`
        : `${adminName} could not email ${application.fullName}`,
      recipient: application.email,
      subject: sent.subject || subject,
      actor: adminName,
    });

    res.setHeader('Cache-Control', 'no-store');
    if (!sent.sent) {
      throw new ApiError(
        502,
        'The email could not be sent. Check the mail configuration and try again.'
      );
    }
    res.json({ sent: true, subject: sent.subject || subject });
  })
);

adminApplicationsRouter.delete(
  '/:id',
  requireApiKey,
  requireAdmin,
  asyncHandler(async (req, res) => {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) throw new ApiError(400, 'Invalid application id.');

    const removed = await MemberApplicationModel.findByIdAndDelete(id).lean();
    if (!removed) throw new ApiError(404, 'Application not found.');
    res.json({ deleted: true, id });
  })
);
