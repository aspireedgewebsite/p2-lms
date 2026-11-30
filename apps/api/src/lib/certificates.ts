import { visibleLesson } from './lessons.js';
import { CourseTrack, type Prisma } from '@prisma/client';
import { z } from 'zod';
import { enrollmentActive } from './enrollment.js';
import { fail } from './http.js';
import { renderCertificateDesign } from './certificate-design.js';

const trackCertificates = {
  SKILL_BOOST: { title: 'Skill Boost Certificate', color: '#0752cc' },
  PROFESSIONAL_MASTERY: { title: 'Professional Mastery Certificate', color: '#6d28a0' },
  CAREER_LAUNCH: { title: 'Career Launch Certificate', color: '#08766c' },
} satisfies Record<CourseTrack, { title: string; color: string }>;

export const certificateDate = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' });
const coursePeriod = z.object({ courseStartDate: z.string().date(), courseEndDate: z.string().date() });
type CoursePeriod = z.infer<typeof coursePeriod>;

export function validateCoursePeriod(period: CoursePeriod, issuedAt: Date) {
  if (period.courseStartDate > period.courseEndDate) {
    fail(422, 'INVALID_COURSE_PERIOD', 'Course completion date must be on or after the start date.');
  }
  if (period.courseEndDate > certificateDate.format(issuedAt)) {
    fail(422, 'INVALID_COURSE_PERIOD', 'Course completion date cannot be in the future.');
  }
  return coursePeriod.parse({ courseStartDate: period.courseStartDate, courseEndDate: period.courseEndDate });
}

export const coursePeriodFields = coursePeriod.shape;
export const certificateSnapshot = z.object({ studentName: z.string(), courseTitle: z.string(), brandName: z.string(), signatory: z.string(), accentColor: z.string().regex(/^#[0-9a-fA-F]{6}$/), certificateTitle: z.string().optional(), coursePeriod: coursePeriod.optional(), issueDate: z.string().date().optional(), track: z.nativeEnum(CourseTrack).optional(), verificationOrigin: z.string().url() });

export function buildCertificateSnapshot(studentName: string, courseTitle: string, track: CourseTrack, period: CoursePeriod, issueDate?: string) {
  const { title, color } = trackCertificates[track];
  return {
    studentName, courseTitle, brandName: 'Aspireedge Pvt. Ltd.', signatory: 'Aspireedge',
    accentColor: color, certificateTitle: title, coursePeriod: period, track,
    ...(issueDate && { issueDate }),
    verificationOrigin: new URL(process.env.WEB_ORIGIN || 'http://localhost:5173').origin,
  };
}

export function certificateTitleForTrack(track: CourseTrack) {
  return trackCertificates[track].title;
}

export const certificateEnrollmentInclude = {
  user: { select: { name: true, email: true, directStudent: { select: { status: true } } } },
  progress: { select: { lessonId: true } },
  course: { include: { lessons: { where: visibleLesson, select: { id: true } } } },
} satisfies Prisma.DirectEnrollmentInclude;

type CertificateEnrollment = Prisma.DirectEnrollmentGetPayload<{ include: typeof certificateEnrollmentInclude }>;

export function checkCertificateRequirements(enrollment: CertificateEnrollment) {
  const { lessons } = enrollment.course;
  const completedIds = new Set(enrollment.progress.map(progress => progress.lessonId));
  const completedLessons = lessons.filter(lesson => completedIds.has(lesson.id)).length;
  const totalLessons = lessons.length;
  const eligible = totalLessons > 0 && completedLessons === totalLessons;
  const reasons = eligible ? [] : [totalLessons
    ? `Complete all lessons (${completedLessons}/${totalLessons}).`
    : 'The course needs at least one published lesson.'];
  return { enrollment, eligible, reasons, completedLessons, totalLessons };
}

export async function certificateEligibility(tx: Prisma.TransactionClient, userId: string, courseId: string) {
  const enrollment = await tx.directEnrollment.findUnique({
    where: { userId_courseId: { userId, courseId } }, include: certificateEnrollmentInclude,
  });
  if (!enrollment || enrollment.course.tenantId !== null) fail(404, 'ENROLLMENT_NOT_FOUND', 'Student course enrollment not found.');
  if (!enrollmentActive(enrollment) || enrollment.user.directStudent?.status !== 'ACTIVE') fail(403, 'ACCESS_REQUIRED', 'An active student and active course enrollment are required.');
  return checkCertificateRequirements(enrollment);
}

const trackLabels: Record<CourseTrack, string> = {
  SKILL_BOOST: 'Skill Boost',
  PROFESSIONAL_MASTERY: 'Professional Mastery',
  CAREER_LAUNCH: 'Career Launch',
};

export function certificateTrack(snapshot: z.infer<typeof certificateSnapshot>, courseTrack?: CourseTrack) {
  return snapshot.track ?? Object.values(CourseTrack).find(track => trackCertificates[track].title === snapshot.certificateTitle) ?? courseTrack;
}

const printDate = new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' });

export async function renderCertificate(record: {
  id: string; courseId?: string | null; snapshot: unknown; issuedAt: Date; revokedAt: Date | null;
  course?: { track: CourseTrack; durationHours: number | null } | null;
}, { sample = false, allowRevoked = false } = {}) {
  if (record.revokedAt && !allowRevoked) fail(409, 'CERTIFICATE_REVOKED', 'This certificate has been revoked.');
  const data = certificateSnapshot.parse(record.snapshot);
  if (!process.env.CERTIFICATE_FONT_PATH && /[^\x20-\x7E]/.test([data.studentName, data.courseTitle].join(''))) {
    fail(503, 'CERTIFICATE_FONT_REQUIRED', 'Configure a certificate font supporting these characters before downloading.');
  }
  const origin = new URL(data.verificationOrigin);
  let verificationOrigin = origin.origin;
  if (process.env.NODE_ENV === 'production' && (origin.protocol !== 'https:' || ['localhost', '127.0.0.1', '[::1]'].includes(origin.hostname))) {
    let configured: URL;
    try {
      configured = new URL(process.env.WEB_ORIGIN || 'http://localhost');
    } catch {
      fail(503, 'CERTIFICATE_VERIFICATION_ORIGIN_REQUIRED', 'Configure the public HTTPS website origin before generating certificates.');
    }
    if (configured.protocol !== 'https:' || ['localhost', '127.0.0.1', '[::1]'].includes(configured.hostname)) {
      fail(503, 'CERTIFICATE_VERIFICATION_ORIGIN_REQUIRED', 'Configure the public HTTPS website origin before generating certificates.');
    }
    verificationOrigin = configured.origin;
  }
  const track = certificateTrack(data, record.course?.track);
  const courseDates = data.coursePeriod
    ? [data.coursePeriod.courseStartDate, data.coursePeriod.courseEndDate].map(date => printDate.format(new Date(date))).join(' to ')
    : undefined;
  const duration = record.course?.durationHours ? `${record.course.durationHours} hours` : undefined;
  return renderCertificateDesign({
    studentName: data.studentName, courseTitle: data.courseTitle,
    track: track ? trackLabels[track] : 'Course program', professional: track === 'PROFESSIONAL_MASTERY',
    courseDates, duration, issueDate: printDate.format(new Date(data.issueDate ?? certificateDate.format(record.issuedAt))),
    id: record.id, verifyUrl: `${verificationOrigin}/verify-certificate/${record.id}`,
    issuedAt: record.issuedAt, direct: record.courseId === null, sample, revoked: Boolean(record.revokedAt),
  });
}
