import { inflateSync } from 'node:zlib';
import { expect, it } from 'vitest';
import { renderCertificateDesign } from '../src/lib/certificate-design.js';

it('writes a name containing markup characters as inert PDF text', async () => {
  const name = '<script>alert(1)</script>';
  const pdf = await renderCertificateDesign({
    studentName: name, courseTitle: 'Fixture course', track: 'Fixture',
    professional: false, direct: true, issueDate: '2026-12-05', id: 'fixture',
    verifyUrl: 'https://example.invalid/verify-certificate/fixture', issuedAt: new Date('2026-12-05'), sample: true,
  });
  const raw = pdf.toString('latin1');
  expect(raw).not.toMatch(/\/JavaScript\b|\/OpenAction\b|\/AA\b/);
  const textRuns: string[] = [];
  for (const [, stream] of raw.matchAll(/\bstream\r?\n([\s\S]*?)\r?\nendstream/g)) {
    const bytes = Buffer.from(stream!, 'latin1');
    let content: string;
    try { content = inflateSync(bytes).toString('latin1'); }
    catch { continue; }
    for (const [, run] of content.matchAll(/\[([^\]]*)\]\s*TJ\b/g)) {
      const literal = [...run!.matchAll(/<([0-9a-f]+)>/gi)]
        .map(([, hex]) => Buffer.from(hex!, 'hex').toString('latin1')).join('');
      textRuns.push(literal);
    }
  }
  expect(textRuns.join('')).toContain(name);
});
