import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { CourseTrack, Prisma } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../lib/prisma.js';
import { asyncRoute, fail, pageInput, sendList } from '../lib/http.js';
import { requireAuth, requireOwnUserQuery, requirePlatform, requireStudent } from '../middleware/auth.js';
import { enrollmentActive } from '../lib/enrollment.js';
import { certificateMailMaxAttempts, queueCertificateEmail } from '../lib/certificate-mail.js';
import { buildCertificateSnapshot, certificateDate, certificateEligibility, certificateEnrollmentInclude, certificateSnapshot, certificateTitleForTrack, certificateTrack, checkCertificateRequirements, coursePeriodFields, renderCertificate, validateCoursePeriod } from '../lib/certificates.js';
const router = Router();
const id = z.string().uuid();
router.get('/verify/:id', rateLimit({ windowMs: 60000, limit: 60, standardHeaders: 'draft-7', legacyHeaders: false }), asyncRoute(async (req, res) => {
  const certificate = await prisma.certificate.findUnique({ where: { id: id.parse(req.params.id) }, include: { course: { select: { track: true } } } });
  if (!certificate) fail(404, 'CERTIFICATE_NOT_FOUND', 'Certificate not found.');
  const snapshot = certificateSnapshot.parse(certificate.snapshot);
  res.setHeader('Cache-Control', 'no-store');
  res.json({ data: { id: certificate.id, status: certificate.revokedAt ? 'REVOKED' : 'VALID', studentName: snapshot.studentName, courseTitle: snapshot.courseTitle, certificateTitle: snapshot.certificateTitle, track: certificateTrack(snapshot, certificate.course?.track), coursePeriod: snapshot.coursePeriod, direct: certificate.courseId === null, brandName: snapshot.brandName, issuedAt: certificate.issuedAt, issueDate: snapshot.issueDate ?? certificateDate.format(certificate.issuedAt), revokedAt: certificate.revokedAt } });
}));
router.use(requireAuth);
router.use('/student', requireOwnUserQuery);
router.get('/admin', requirePlatform, asyncRoute(async (_req, res) => {
  const requests = await prisma.certificateRequest.findMany({
    where: { reviewedAt: null }, orderBy: { requestedAt: 'asc' },
    include: { enrollment: { select: {
      user: { select: { name: true, directStudent: { select: { studentCode: true } } } },
      course: { select: { title: true, track: true } },
    } } },
  });
  res.json({ data: { requests } });
}));
router.get('/admin/issued', requirePlatform, asyncRoute(async (req, res) => {
  const { pageSize, q } = pageInput(req.query);
  const { page, track, status, issuedOn } = z.object({
    page: z.coerce.number().int().positive().max(Math.floor(Number.MAX_SAFE_INTEGER / pageSize)).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).optional(),
    track: z.nativeEnum(CourseTrack).optional(),
    status: z.enum(['valid', 'revoked']).optional(),
    issuedOn: z.string().date().optional(),
  }).parse(req.query);
  const dayStart = issuedOn ? new Date(`${issuedOn}T00:00:00+05:30`) : undefined;
  const filters: Prisma.CertificateWhereInput[] = [];
  if (track) filters.push({ OR: [
    { snapshot: { path: ['certificateTitle'], equals: certificateTitleForTrack(track) } },
    { snapshot: { path: ['certificateTitle'], equals: Prisma.AnyNull }, course: { track } },
  ] });
  if (dayStart) filters.push({ OR: [
    { snapshot: { path: ['issueDate'], equals: issuedOn } },
    {
      snapshot: { path: ['issueDate'], equals: Prisma.AnyNull },
      issuedAt: { gte: dayStart, lt: new Date(dayStart.getTime() + 86_400_000) },
    },
  ] });
  const where: Prisma.CertificateWhereInput = {
    AND: filters,
    ...(status && { revokedAt: status === 'valid' ? null : { not: null } }),
    ...(q && { OR: [
      { snapshot: { path: ['studentName'], string_contains: q, mode: 'insensitive' } },
      { snapshot: { path: ['courseTitle'], string_contains: q, mode: 'insensitive' } },
      { user: { directStudent: { studentCode: { contains: q, mode: 'insensitive' } } } },
      ...(id.safeParse(q).success ? [{ id: q.toLowerCase() }] : []),
    ] }),
  };
  const [total, records] = await prisma.$transaction([
    prisma.certificate.count({ where }),
    prisma.certificate.findMany({
      where, skip: (page - 1) * pageSize, take: pageSize, orderBy: [{ issuedAt: 'desc' }, { id: 'desc' }],
      select: {
        id: true, snapshot: true, issuedAt: true, revokedAt: true, courseId: true,
        course: { select: { track: true } },
        user: { select: { directStudent: { select: { studentCode: true } } } },
        emailJob: { select: { deliveredAt: true, attempts: true } },
      },
    }),
  ], { isolationLevel: 'RepeatableRead' });
  sendList(res, records.map(({ emailJob, ...record }) => ({
    ...record,
    emailStatus: emailJob && (emailJob.deliveredAt ? 'SENT' : record.revokedAt ? 'CANCELLED'
      : emailJob.attempts >= certificateMailMaxAttempts ? 'FAILED' : 'QUEUED'),
  })), total, page, pageSize);
}));
router.post('/admin/requests/:id/review', requirePlatform, asyncRoute(async (req, res) => {
  const enrollmentId = id.parse(req.params.id);
  const review = z.discriminatedUnion('action', [
    z.object({ action: z.literal('approve'), track: z.nativeEnum(CourseTrack), ...coursePeriodFields }).strict(),
    z.object({ action: z.literal('reject'), reason: z.string().trim().min(1).max(1000) }).strict(),
  ]).parse(req.body);
  const actorId = req.auth!.userId;
  const result = await prisma.$transaction(async tx => {
    const request = await tx.certificateRequest.findUnique({
      where: { enrollmentId }, include: { enrollment: { select: { userId: true, courseId: true } } },
    });
    if (!request) fail(404, 'REQUEST_NOT_FOUND', 'Certificate request not found.');
    if (request.reviewedAt) fail(409, 'ALREADY_REVIEWED', 'This request has already been reviewed.');
    const { userId, courseId } = request.enrollment;
    let certificate = null;
    if (review.action === 'approve') {
      const issuedAt = new Date();
      const period = validateCoursePeriod(review, issuedAt);
      const check = await certificateEligibility(tx, userId, courseId);
      if (!check.eligible) fail(409, 'NOT_ELIGIBLE', check.reasons.join(' '));
      const { course, user } = check.enrollment;
      certificate = await tx.certificate.create({ data: {
        userId, courseId, issuedById: actorId, issuedAt,
        snapshot: buildCertificateSnapshot(user.name, course.title, review.track, period),
      } });
      await queueCertificateEmail(tx, certificate, user.email);
    }
    const rejectionReason = review.action === 'reject' ? review.reason : null;
    await tx.certificateRequest.update({ where: { enrollmentId }, data: { reviewedAt: new Date(), rejectionReason } });
    await tx.auditLog.create({ data: {
      actorId, action: certificate ? 'CERTIFICATE_REQUEST_APPROVED' : 'CERTIFICATE_REQUEST_REJECTED',
      entityType: 'CertificateRequest', entityId: enrollmentId, metadata: { certificateId: certificate?.id ?? null, rejectionReason },
    } });
    return certificate;
  }, { isolationLevel: 'Serializable' });
  res.json({ data: result });
}));
const enrollmentInput = z.object({ courseId: id, studentCode: z.string().trim().min(1).max(40) }).strict();
router.post('/admin/eligibility', requirePlatform, asyncRoute(async (req, res) => {
  const input = enrollmentInput.parse(req.body);
  const student = await prisma.studentAccount.findUnique({ where: { studentCode: input.studentCode } });
  if (!student) fail(404, 'STUDENT_NOT_FOUND', 'Student not found.');
  const check = await certificateEligibility(prisma, student.userId, input.courseId);
  res.json({ data: { studentName: check.enrollment.user.name, courseTitle: check.enrollment.course.title, eligible: check.eligible, reasons: check.reasons, completedLessons: check.completedLessons, totalLessons: check.totalLessons } });
}));
router.post('/admin/issue', requirePlatform, asyncRoute(async (req, res) => {
  const input = enrollmentInput.extend({ ...coursePeriodFields, track: z.nativeEnum(CourseTrack), exceptionReason: z.string().trim().min(10).max(1000).optional() }).strict().parse(req.body);
  const student = await prisma.studentAccount.findUnique({ where: { studentCode: input.studentCode } });
  if (!student) fail(404, 'STUDENT_NOT_FOUND', 'Student not found.');
  const certificate = await prisma.$transaction(async tx => {
    const check = await certificateEligibility(tx, student.userId, input.courseId);
    const existing = await tx.certificate.findUnique({ where: { userId_courseId: { userId: student.userId, courseId: input.courseId } } });
    if (existing) return existing;
    if (!check.eligible && !input.exceptionReason) fail(409, 'NOT_ELIGIBLE', check.reasons.join(' '));
    const issuedAt = new Date();
    const period = validateCoursePeriod(input, issuedAt);
    const created = await tx.certificate.create({ data: { userId: student.userId, courseId: input.courseId, issuedById: req.auth!.userId, issuedAt, exceptionReason: input.exceptionReason,
      snapshot: buildCertificateSnapshot(check.enrollment.user.name, check.enrollment.course.title, input.track, period),
    } });
    await queueCertificateEmail(tx, created, check.enrollment.user.email);
    await tx.certificateRequest.updateMany({ where: { enrollmentId: check.enrollment.id }, data: { reviewedAt: new Date(), rejectionReason: null } });
    await tx.auditLog.create({ data: { actorId: req.auth!.userId, action: input.exceptionReason ? 'CERTIFICATE_ISSUED_EXCEPTION' : 'CERTIFICATE_ISSUED', entityType: 'Certificate', entityId: created.id, metadata: { reasons: check.reasons, exceptionReason: input.exceptionReason || null } } });
    return created;
  }, { isolationLevel: 'Serializable' });
  res.status(201).json({ data: certificate });
}));
router.post('/admin/issue-manual', requirePlatform, asyncRoute(async (req, res) => {
  const recipient = z.object({
    student: z.string().trim().min(1).max(254),
    track: z.nativeEnum(CourseTrack),
    ...coursePeriodFields,
  });
  const input = z.union([
    recipient.extend({ courseId: id }).strict(),
    recipient.extend({ title: z.string().trim().min(2).max(160), issueDate: z.string().date() }).strict(),
  ]).parse(req.body);
  const identifier = input.student;
  const actorId = req.auth!.userId;
  const certificate = await prisma.$transaction(async tx => {
    const student = await tx.studentAccount.findFirst({
      where: { OR: [{ studentCode: identifier.toUpperCase() }, { user: { email: identifier.toLowerCase() } }] },
      select: { userId: true, status: true, user: { select: { name: true, email: true } } },
    });
    if (!student) fail(404, 'STUDENT_NOT_FOUND', 'No student matches that ID or email address.');
    if (student.status !== 'ACTIVE') fail(409, 'STUDENT_INACTIVE', 'Enable the student account before issuing a certificate.');
    const courseId = 'courseId' in input ? input.courseId : null;
    const course = 'courseId' in input ? await tx.course.findFirst({
      where: { id: input.courseId, tenantId: null },
      select: { title: true },
    }) : { title: input.title };
    if (!course) fail(404, 'COURSE_NOT_FOUND', 'Course not found.');
    const issuedAt = new Date();
    const period = validateCoursePeriod(input, issuedAt);
    const issueDate = 'issueDate' in input ? input.issueDate : undefined;
    if (issueDate && issueDate < period.courseEndDate) {
      fail(422, 'INVALID_ISSUE_DATE', 'Issue date must be on or after the course completion date.');
    }
    const existing = courseId
      ? await tx.certificate.findUnique({ where: { userId_courseId: { userId: student.userId, courseId } } })
      : await tx.certificate.findFirst({ where: {
        userId: student.userId, courseId: null,
        AND: [
          { snapshot: { path: ['courseTitle'], equals: course.title } },
          { snapshot: { path: ['track'], equals: input.track } },
          { snapshot: { path: ['coursePeriod'], equals: period } },
          ...(issueDate ? [{ snapshot: { path: ['issueDate'], equals: issueDate } }] : []),
        ],
      } });
    if (existing?.revokedAt) fail(409, 'CERTIFICATE_REVOKED', 'The existing certificate was revoked.');
    if (existing) return existing;

    const reason = courseId ? 'Certificate granted directly by a platform administrator.' : 'Certificate issued without an LMS course.';
    const record = await tx.certificate.create({ data: {
      userId: student.userId, courseId, issuedById: actorId, issuedAt, exceptionReason: reason,
      snapshot: buildCertificateSnapshot(student.user.name, course.title, input.track, period, issueDate),
    } });
    await queueCertificateEmail(tx, record, student.user.email);
    if (courseId) await tx.certificateRequest.updateMany({
      where: { enrollment: { userId: student.userId, courseId } }, data: { reviewedAt: new Date(), rejectionReason: null },
    });
    await tx.auditLog.create({ data: {
      actorId, action: courseId ? 'CERTIFICATE_ISSUED_MANUAL' : 'CERTIFICATE_ISSUED_DIRECT', entityType: 'Certificate', entityId: record.id,
      metadata: { reason },
    } });
    return record;
  }, { isolationLevel: 'Serializable' });
  res.status(201).json({ data: certificate });
}));

router.patch('/admin/:id/course-dates', requirePlatform, asyncRoute(async (req, res) => {
  const certificateId = id.parse(req.params.id);
  const input = z.object(coursePeriodFields).strict().parse(req.body);
  await prisma.$transaction(async tx => {
    const record = await tx.certificate.findUnique({ where: { id: certificateId } });
    if (!record) fail(404, 'CERTIFICATE_NOT_FOUND', 'Certificate not found.');
    if (record.revokedAt) fail(409, 'CERTIFICATE_REVOKED', 'This certificate has been revoked.');
    const snapshot = certificateSnapshot.passthrough().parse(record.snapshot);
    if (snapshot.coursePeriod) fail(409, 'COURSE_DATES_EXIST', 'Course dates have already been saved.');
    const coursePeriod = validateCoursePeriod(input, record.issuedAt);
    await tx.certificate.update({ where: { id: certificateId }, data: {
      snapshot: { ...(record.snapshot as Prisma.JsonObject), coursePeriod },
    } });
    await tx.auditLog.create({ data: {
      actorId: req.auth!.userId, action: 'CERTIFICATE_DATES_ADDED', entityType: 'Certificate', entityId: certificateId,
      metadata: coursePeriod,
    } });
  }, { isolationLevel: 'Serializable' });
  res.json({ data: { success: true } });
}));
router.post('/admin/:id/revoke', requirePlatform, asyncRoute(async (req, res) => {
  const input = z.object({ reason: z.string().trim().min(10).max(1000) }).strict().parse(req.body), certificateId = id.parse(req.params.id);
  await prisma.$transaction(async tx => {
    const record = await tx.certificate.findUnique({ where: { id: certificateId } });
    if (!record) fail(404, 'CERTIFICATE_NOT_FOUND', 'Certificate not found.');
    const updated = await tx.certificate.updateMany({ where: { id: certificateId, revokedAt: null }, data: { revokedAt: new Date(), revokedById: req.auth!.userId, revokeReason: input.reason } });
    if (updated.count) await tx.auditLog.create({ data: { actorId: req.auth!.userId, action: 'CERTIFICATE_REVOKED', entityType: 'Certificate', entityId: certificateId, metadata: input } });
  }); res.json({ data: { success: true } });
}));
router.get('/student', requireStudent, asyncRoute(async (req, res) => {
  res.json({ data: await prisma.certificate.findMany({ where: { userId: req.auth!.userId }, orderBy: { issuedAt: 'desc' }, select: { id: true, snapshot: true, issuedAt: true, revokedAt: true } }) });
}));
router.get('/student/applications', requireStudent, asyncRoute(async (req, res) => {
  const userId = req.auth!.userId;
  const [enrollments, certificates] = await Promise.all([
    prisma.directEnrollment.findMany({
      where: { userId, course: { tenantId: null } },
      include: {
        ...certificateEnrollmentInclude,
        certificateRequest: { select: { reviewedAt: true, rejectionReason: true } },
      },
      orderBy: { createdAt: 'desc' },
    }),
    prisma.certificate.findMany({
      where: { userId }, orderBy: { issuedAt: 'desc' },
      select: { id: true, snapshot: true, issuedAt: true, revokedAt: true, courseId: true, course: { select: { track: true } } },
    }),
  ]);
  const issuedCourses = new Set(certificates.map(certificate => certificate.courseId));
  const courses = enrollments.filter(enrollment => !issuedCourses.has(enrollment.courseId)).map(enrollment => {
    const { id, title, track } = enrollment.course;
    const { reasons } = checkCertificateRequirements(enrollment);
    if (!enrollmentActive(enrollment)) reasons.unshift('Active course access is required.');
    return {
      id, title, track, reasons,
      request: enrollment.certificateRequest,
    };
  });
  res.json({ data: { courses, certificates } });
}));
router.post('/student/requests', requireStudent, asyncRoute(async (req, res) => {
  const { courseId } = z.object({ courseId: id }).strict().parse(req.body);
  const userId = req.auth!.userId;
  const request = await prisma.$transaction(async tx => {
    if (await tx.certificate.findUnique({ where: { userId_courseId: { userId, courseId } } })) {
      fail(409, 'CERTIFICATE_EXISTS', 'A certificate has already been issued for this course.');
    }
    const check = await certificateEligibility(tx, userId, courseId);
    const enrollmentId = check.enrollment.id;
    const existing = await tx.certificateRequest.findUnique({ where: { enrollmentId } });
    if (existing && !existing.reviewedAt) return existing;
    if (!check.eligible) fail(409, 'NOT_ELIGIBLE', check.reasons.join(' '));
    return tx.certificateRequest.upsert({
      where: { enrollmentId }, create: { enrollmentId },
      update: { requestedAt: new Date(), reviewedAt: null, rejectionReason: null },
    });
  }, { isolationLevel: 'Serializable' });
  res.status(201).json({ data: request });
}));
const pdfRateLimit = rateLimit({ windowMs: 60_000, limit: 30, standardHeaders: 'draft-7', legacyHeaders: false });
let activePdfRenders = 0;
router.get('/:id/pdf', pdfRateLimit, asyncRoute(async (req, res) => {
  const record = await prisma.certificate.findUnique({
    where: { id: id.parse(req.params.id) }, include: { course: { select: { track: true, durationHours: true } } },
  });
  if (!record) fail(404, 'CERTIFICATE_NOT_FOUND', 'Certificate not found.');
  const isAdmin = req.auth!.platformRole === 'SUPER_ADMIN' && !req.auth!.tenantId;
  if (req.auth!.userId !== record.userId && !isAdmin) fail(403, 'FORBIDDEN', 'Certificate download is restricted to the student and administrator.');
  if (record.revokedAt && !isAdmin) fail(409, 'CERTIFICATE_REVOKED', 'This certificate has been revoked.');
  if (activePdfRenders >= 4) fail(503, 'CERTIFICATE_PDF_BUSY', 'Certificate generation is busy. Please try again shortly.');
  activePdfRenders++;
  let pdf;
  try {
    pdf = await renderCertificate(record, { allowRevoked: isAdmin });
  } finally {
    activePdfRenders--;
  }
  const disposition = req.query.preview === '1' ? 'inline' : 'attachment';
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('Content-Type', 'application/pdf');
  const filename = `aspireedge-certificate-${record.revokedAt ? 'revoked-' : ''}${record.id}.pdf`;
  res.setHeader('Content-Disposition', `${disposition}; filename="${filename}"`);
  res.send(pdf);
}));
export default router;
