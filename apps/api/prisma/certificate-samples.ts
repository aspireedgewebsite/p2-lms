import 'dotenv/config';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { buildCertificateSnapshot, renderCertificate } from '../src/lib/certificates.js';

if (process.env.NODE_ENV === 'production') throw new Error('Certificate samples are for development only.');

const target = resolve(process.argv[2] ?? '../../tmp/certificate-samples');
const issuedAt = new Date('2026-10-16T10:00:00Z');
const period = { courseStartDate: '2026-08-12', courseEndDate: '2026-10-15' };
const samples = [
  {
    file: 'skill-boost',
    track: 'SKILL_BOOST',
    student: 'Meera Rao',
    course: 'Foundations of Digital Strategy',
    id: '60000000-0000-4000-8000-000000000001',
  },
  {
    file: 'professional-mastery',
    track: 'PROFESSIONAL_MASTERY',
    student: 'Ananya Priyadarshini Chandra Sekhar Venkata Lakshmi Narayan',
    course: 'Advanced Professional Practice in Business Analytics, Data Visualization, and Strategic Decision-Making',
    id: '60000000-0000-4000-8000-000000000002',
  },
  {
    file: 'career-launch',
    track: 'CAREER_LAUNCH',
    student: 'Arjun Das',
    course: 'Full Stack Web Development and Portfolio Practice',
    id: '60000000-0000-4000-8000-000000000003',
  },
] as const;

await mkdir(target, { recursive: true });
for (const { file, track, student, course, id } of samples) {
  const snapshot = buildCertificateSnapshot(student, course, track, period);
  const pdf = await renderCertificate({ id, snapshot, issuedAt, revokedAt: null }, { sample: true });
  await writeFile(resolve(target, file + '.pdf'), pdf);
}
