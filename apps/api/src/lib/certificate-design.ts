import PDFDocument from 'pdfkit';
import QRCode from 'qrcode';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { fail } from './http.js';

const width = 1491;
const height = 1055;
const navy = '#080f28';
const blue = '#0843bc';
const gold = '#c48700';
const company = 'Aspireedge Private Limited';
const tagline = 'Aspire with Us. Build with Technology. Succeed Everywhere.';
const sans = 'Helvetica';
const bold = 'Helvetica-Bold';
const italic = 'Helvetica-Oblique';
const serif = 'Times-Bold';

export type CertificateDesign = {
  studentName: string;
  courseTitle: string;
  track: string;
  professional: boolean;
  duration?: string;
  courseDates?: string;
  issueDate: string;
  id: string;
  verifyUrl: string;
  issuedAt: Date;
  direct: boolean;
  sample?: boolean;
  revoked?: boolean;
};

function brandingAsset(name: string) {
  const source = fileURLToPath(new URL('../../assets/certificates/' + name, import.meta.url));
  return existsSync(source) ? source : fileURLToPath(new URL('../../../assets/certificates/' + name, import.meta.url));
}

function imageCrop(doc: PDFKit.PDFDocument, source: string | Buffer, x: number, y: number, outputWidth: number, crop: {
  left: number; top: number; width: number; height: number; originalWidth: number;
}) {
  const scale = outputWidth / crop.width;
  doc.save().rect(x, y, outputWidth, crop.height * scale).clip();
  doc.image(source, x - crop.left * scale, y - crop.top * scale, { width: crop.originalWidth * scale });
  doc.restore();
}

function background(doc: PDFKit.PDFDocument) {
  doc.rect(0, 0, width, height).fill('#ffffff');
  doc.save().opacity(.28);
  doc.path('M0 170 C165 292 259 521 399 535 C197 580 70 689 0 862 Z').fill('#eef6fd');
  doc.path('M1491 431 C1328 523 1220 704 1008 788 C1230 744 1408 737 1491 673 Z').fill('#eaf4fd');
  doc.path('M1491 686 C1360 824 1147 951 877 1055 H1491 Z').fill('#e9f4fd');
  doc.restore();
  for (let line = 0; line < 21; line++) {
    const offset = line * 9;
    doc.lineWidth(1.35).strokeOpacity(.55 - line * .017);
    const left = doc.linearGradient(0, 0, 395, 0).stop(0, '#82d2fa').stop(.55, '#a6dfff').stop(1, '#ffffff', 0);
    doc.path(`M -12 ${348 + offset} C 126 ${352 + offset} 191 ${251 + offset * .68} 284 ${205 + offset * .64} S 360 ${177 + offset * .58} 399 ${204 + offset * .5}`).stroke(left);
    const right = doc.linearGradient(1050, 0, 1491, 0).stop(0, '#ffffff', 0).stop(1, '#87d0fc');
    doc.path(`M 1045 ${470 + offset * .55} C 1285 ${469 + offset * .65} 1270 ${292 + offset} 1518 ${151 + offset}`).stroke(right);
    if (line < 14) {
      doc.path(`M -14 ${838 + offset} C 148 ${962 + offset} 219 ${1026 + offset} 324 ${1044 + offset}`).stroke(left);
      doc.path(`M 780 ${1075 + offset} C 945 ${978 + offset} 1079 ${925 + offset} 1278 ${927 + offset}`).stroke(right);
    }
  }
  doc.strokeOpacity(1);
  for (const [x, y, sx, sy] of [[0, 0, 1, 1], [width, 0, -1, 1], [0, height, 1, -1], [width, height, -1, -1]] as const) {
    doc.save().translate(x, y).scale(sx, sy);
    doc.path('M10 72 V44 Q32 39 38 17 H73').lineWidth(2.5).stroke(gold);
    doc.path('M12 16 Q26 20 24 30 Q15 32 12 16 Z').fill('#e9ad17');
    doc.path('M19 25 L31 35').lineWidth(1.35).stroke(gold);
    doc.restore();
  }
  const border = doc.linearGradient(15, 0, 1480, 0).stop(0, '#c78b00').stop(.25, '#ffe46a').stop(.52, '#ac6f00').stop(.76, '#f2c842').stop(1, '#bd8500');
  doc.path('M72 17 H1419 M72 1038 H1419 M10 71 V984 M1481 71 V984').lineWidth(2.35).stroke(border);

  const top = 'M420 -4 H941 L735 108 Q714 122 694 108 Q558 30 420 -4 Z';
  const edge = 'M-5 448 L90 560 Q107 580 95 602 L-5 786 Z';
  const bottom = 'M1496 683 L1496 1060 H1194 L1352 912 Q1440 793 1496 683 Z';
  const topBlue = doc.linearGradient(490, 10, 894, 100).stop(0, '#0045b9').stop(.49, '#01d1ec').stop(.74, '#0075ea').stop(1, '#26def5');
  const edgeBlue = doc.linearGradient(8, 466, 94, 681).stop(0, '#00d3ec').stop(.44, '#007bff').stop(1, '#003aa9');
  const bottomBlue = doc.linearGradient(1321, 893, 1491, 1033).stop(0, '#00d7ed').stop(.52, '#0078f1').stop(1, '#00c8e9');
  const metallic = doc.linearGradient(0, 0, width, height).stop(0, '#fff591').stop(.34, '#e8aa13').stop(.63, '#fff69a').stop(1, '#e4a610');
  for (const [shape, fill] of [[top, topBlue], [edge, edgeBlue], [bottom, bottomBlue]] as const) {
    doc.save().translate(6, 7).opacity(.075).path(shape).fill('#004a9a').restore();
    doc.path(shape).lineWidth(5).fillAndStroke(fill, metallic);
  }
  doc.path('M440 0 H618 Q683 13 726 37 L669 77 Q569 25 440 0 Z').fill('#06338e');
  const topFold = doc.linearGradient(620, 0, 753, 36).stop(0, '#087cf4').stop(1, '#18d9ed');
  doc.path('M618 0 H776 L726 37 Q683 13 618 0 Z').fill(topFold);
  doc.path('M-3 542 Q44 584 61 620 Q73 649 52 689 L-3 777 Z').fill('#062b87');
  const folded = doc.linearGradient(1225, 1055, 1491, 840).stop(0, '#024dbf').stop(1, '#002967');
  doc.path('M1217 1055 Q1358 916 1491 823 V876 L1329 1055 Z').fill(folded);
}

function laurel(doc: PDFKit.PDFDocument, x: number, mirrored: boolean) {
  doc.save().translate(x, 204).scale(mirrored ? -1 : 1, 1);
  doc.path('M83 134 C43 130 15 100 17 59 C18 32 34 13 56 3').lineWidth(2.1).stroke(gold);
  const leaf = doc.linearGradient(-13, 0, 13, 0).stop(0, '#b87600').stop(.68, '#d89a16').stop(1, '#ffe47b');
  const leaves = [[48, 10, 52], [34, 21, 25], [25, 35, -5], [20, 51, -25], [18, 67, -37],
    [22, 84, -52], [29, 100, -65], [44, 113, -79], [61, 124, -94],
    [48, 22, 73], [39, 36, 65], [31, 51, 49], [28, 66, 38], [29, 82, 24], [37, 96, 8], [48, 110, -11], [63, 121, -24]];
  for (const [lx, ly, rotation] of leaves as [number, number, number][]) {
    doc.save().translate(lx, ly).rotate(rotation);
    doc.path('M0 8 C-9 2 -8 -8 0 -17 C7 -7 8 2 0 8 Z').fill(leaf);
    doc.restore();
  }
  doc.restore();
}

function icon(doc: PDFKit.PDFDocument, kind: number, x: number, y: number) {
  doc.save().translate(x, y).lineWidth(3.5).lineJoin('round').lineCap('round');
  if (kind === 0) {
    const stack = doc.linearGradient(0, 0, 38, 24).stop(0, blue).stop(1, '#00d4ec');
    doc.path('M0 11 L19 0 L38 11 L19 22 Z').fill(stack);
    doc.path('M2 20 L19 30 L36 20 M2 28 L19 38 L36 28').stroke(blue);
  } else if (kind === 3) {
    doc.path('M19 0 Q28 7 34 8 V20 Q31 31 19 38 Q7 31 4 20 V8 Q13 7 19 0 Z').stroke(blue);
    doc.path('M19 9 L21 15 L28 15 L23 19 L25 26 L19 22 L13 26 L15 19 L10 15 L17 15 Z').fill('#00a7ec');
  } else {
    doc.roundedRect(2, 5, 32, 31, 4).stroke(blue);
    doc.path('M10 0 V9 M26 0 V9 M3 13 H33').stroke(blue);
    if (kind === 1) {
      for (const xx of [10, 18, 26]) for (const yy of [19, 25, 31]) doc.circle(xx, yy, 1.6).fill('#00a7ec');
    } else {
      doc.path('M13 23 L18 28 L28 18').stroke('#007bff');
    }
  }
  doc.restore();
}

export function renderCertificateDesign(data: CertificateDesign) {
  const configuredStamp = process.env.CERTIFICATE_SIGNATURE_STAMP_PATH;
  const stamp = configuredStamp || resolve('.local-storage/certificate-branding/director-signature-stamp.png');
  let stampImage: Buffer | undefined;
  try {
    if (existsSync(stamp)) {
      const file = readFileSync(stamp);
      if (stamp.endsWith('.b64')) {
        const encoded = file.toString('utf8').replace(/\s+/g, '');
        if (encoded && encoded.length % 4 === 0 && /^[A-Za-z0-9+/]+={0,2}$/.test(encoded)) {
          stampImage = Buffer.from(encoded, 'base64');
        }
      } else {
        stampImage = file;
      }
    }
  } catch {
    fail(503, 'CERTIFICATE_SIGNATURE_STAMP_REQUIRED', 'The authorized certificate signature and stamp are unreadable.');
  }
  if (!stampImage && (configuredStamp || process.env.NODE_ENV === 'production')) {
    fail(503, 'CERTIFICATE_SIGNATURE_STAMP_REQUIRED', 'The authorized certificate signature and stamp are unavailable.');
  }
  const doc = new PDFDocument({
    size: 'A4', layout: 'landscape', margin: 0,
    info: { Title: 'Aspireedge Certificate', Author: company, CreationDate: data.issuedAt },
  });
  const chunks: Buffer[] = [];
  const result = new Promise<Buffer>((accept, reject) => {
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', () => accept(Buffer.concat(chunks)));
    doc.on('error', reject);
  });
  doc.scale(doc.page.width / width, doc.page.height / height);
  background(doc);

  function text(value: string, x: number, y: number, space: number, size: number, options: { font?: string; color?: string; align?: 'left' | 'center' } = {}) {
    doc.font(options.font ?? sans).fontSize(size);
    const measured = doc.widthOfString(value);
    if (measured > space) doc.fontSize(size * space / measured);
    const left = options.align === 'center' ? x + (space - doc.widthOfString(value)) / 2 : x;
    doc.fillColor(options.color ?? navy).text(value, left, y, { lineBreak: false });
  }

  function centered(value: string, y: number, size: number, font = sans, color = navy, space = 1190) {
    text(value, (width - space) / 2, y, space, size, { font, color, align: 'center' });
  }

  imageCrop(doc, brandingAsset('aspireedge-logo.jpg'), 91, 28, 382, { left: 24, top: 403, width: 1048, height: 249, originalWidth: 1080 });
  text(company, 93, 120, 540, 33, { font: bold });
  const companyNameWidth = Math.min(540, doc.font(bold).fontSize(33).widthOfString(company));
  text(tagline, 93, 156, companyNameWidth, 18, { font: italic, align: 'center' });
  doc.roundedRect(92, 197, 109, 4, 2).fill('#00b6eb');

  if (process.env.CERTIFICATE_STARTUP_LOGOS_AUTHORIZED === 'true' || data.sample) {
    imageCrop(doc, brandingAsset('startup-india-logo.png'), 915, 67, 257, { left: 110, top: 189, width: 425, height: 102, originalWidth: 640 });
    doc.moveTo(1204, 56).lineTo(1204, 130).lineWidth(1.5).stroke('#909399');
    imageCrop(doc, brandingAsset('startup-odisha-logo.jpeg'), 1239, 55, 185, { left: 0, top: 54, width: 200, height: 91, originalWidth: 200 });
  }

  laurel(doc, 351, false);
  laurel(doc, 1140, true);
  centered('CERTIFICATE', 207, 88, serif, navy, 620);
  const ribbon = doc.linearGradient(542, 0, 952, 0).stop(0, '#0750c6').stop(.46, '#003eaa').stop(1, '#0649bb');
  doc.path('M542 293 H952 L940 317 L952 341 H542 L555 317 Z').fill(ribbon);
  doc.path('M455 317 H534 M959 317 H1038').lineWidth(2.3).stroke('#142653');
  centered(data.professional ? 'OF PROFESSIONAL ACHIEVEMENT' : 'OF COMPLETION', data.professional ? 305 : 298, data.professional ? 26 : 36, bold, '#ffffff', 379);
  centered('This certificate is proudly presented to', 364, 29);
  const configuredFont = process.env.CERTIFICATE_FONT_PATH;
  const nameFont = configuredFont && /[^\x20-\x7e]/.test(data.studentName) ? configuredFont : serif;
  const courseFont = configuredFont && /[^\x20-\x7e]/.test(data.courseTitle) ? configuredFont : bold;
  if (configuredFont && (nameFont === configuredFont || courseFont === configuredFont)) {
    try { doc.font(configuredFont); } catch {
      fail(503, 'CERTIFICATE_FONT_UNAVAILABLE', 'The configured certificate font is unreadable or invalid.');
    }
  }
  const nameSpace = 1120;
  const name = data.studentName.replace(/\s+/g, ' ').trim();
  doc.font(nameFont).fontSize(84);
  const nameSize = Math.min(84, nameSpace * 84 / doc.widthOfString(name));
  const words = name.split(' ');
  if (nameSize < 50 && words.length > 1) {
    doc.fontSize(42);
    let best = { first: name, second: '', width: Infinity };
    for (let split = 1; split < words.length; split++) {
      const first = words.slice(0, split).join(' ');
      const second = words.slice(split).join(' ');
      const width = Math.max(doc.widthOfString(first), doc.widthOfString(second));
      if (width < best.width) best = { first, second, width };
    }
    const size = Math.min(42, nameSpace * 42 / best.width);
    centered(best.first, 400 + (42 - size) / 2, size, nameFont, blue, nameSpace);
    centered(best.second, 442 + (42 - size) / 2, size, nameFont, blue, nameSpace);
  } else {
    centered(name, 407 + (84 - nameSize) / 2, nameSize, nameFont, blue, nameSpace);
  }

  const rule = doc.linearGradient(358, 0, 1130, 0).stop(0, '#fff7d9', 0).stop(.18, '#db9b13').stop(.5, '#ffd648').stop(.8, '#c88400').stop(1, '#fff7d9', 0);
  doc.rect(358, 490, 772, 3.3).fill(rule);
  centered(data.direct ? 'in recognition of the following course or training' : 'for successfully completing the course', 505, 28);
  centered(data.courseTitle, 546, 42, courseFont, navy, 1150);

  const prefix = 'under the ';
  const suffix = data.direct ? ' certificate category.' : ' program offered by Aspireedge Private Limited.';
  const lineSize = 28;
  const prefixWidth = doc.font(sans).fontSize(lineSize).widthOfString(prefix);
  const trackWidth = doc.font(bold).widthOfString(data.track);
  const suffixWidth = doc.font(sans).widthOfString(suffix);
  const left = (width - prefixWidth - trackWidth - suffixWidth - 18) / 2;
  doc.roundedRect(left + prefixWidth, 595, trackWidth + 18, 39, 11).fill('#a1e8fa');
  text(prefix, left, 598, prefixWidth + 2, lineSize);
  text(data.track, left + prefixWidth + 9, 598, trackWidth + 3, lineSize, { font: bold, color: blue });
  text(suffix, left + prefixWidth + trackWidth + 18, 598, suffixWidth + 3, lineSize);
  centered(data.direct ? 'This certificate is issued in recognition of the training or achievement stated above.'
    : 'This certificate is awarded in recognition of the successful completion of the', 649, 23, italic);
  if (!data.direct) centered('prescribed learning requirements and course activities.', 680, 23, italic);

  const metadata = [
    { x: 181, value: data.track, label: 'Program Track', space: 165 },
    { x: 448, value: data.courseDates ?? data.duration ?? '', label: data.courseDates ? (data.direct ? 'Activity Dates' : 'Course Dates') : 'Course Duration', space: 269 },
    { x: 813, value: data.issueDate, label: 'Issue Date', space: 140 },
    { x: 1055, value: data.id, label: 'Certificate ID', space: 262 },
  ];
  metadata.forEach(({ x, value, label, space }, i) => {
    if (!value) return;
    icon(doc, i, x, 733);
    text(label, x + 60, 727, space, 20.5, { font: bold });
    text(value, x + 60, 754, space, i === 0 ? 23 : 20, { font: bold, color: i === 0 ? blue : navy });
  });
  for (const x of [411, 780, 1017]) doc.moveTo(x, 727).lineTo(x, 780).lineWidth(1.2).stroke('#72757c');

  if (stampImage) {
    const isOriginalCanvas = stampImage.length >= 24 && stampImage.toString('ascii', 1, 4) === 'PNG'
      && stampImage.readUInt32BE(16) === 547 && stampImage.readUInt32BE(20) === 456;
    try {
      if (isOriginalCanvas) {
        imageCrop(doc, stampImage, 244, 797, 132, { left: 130, top: 46, width: 329, height: 302, originalWidth: 547 });
      } else {
        doc.image(stampImage, 165, 797, { fit: [290, 122], align: 'center', valign: 'bottom' });
      }
    } catch {
      fail(503, 'CERTIFICATE_SIGNATURE_STAMP_REQUIRED', 'The authorized certificate signature and stamp are invalid.');
    }
  }
  doc.path('M165 921 H455').lineWidth(2.7).stroke(gold);
  text('Director', 163, 932, 295, 27, { font: bold, align: 'center' });
  text(company, 158, 964, 304, 23, { font: bold, align: 'center' });

  doc.roundedRect(1052, 808, 164, 166, 16).lineWidth(2.8).fillAndStroke('#ffffff', blue);
  const qr = QRCode.create(data.verifyUrl, { errorCorrectionLevel: 'M' }).modules;
  const moduleSize = 151 / (qr.size + 8);
  const qrX = 1059 + moduleSize * 4;
  const qrY = 815 + moduleSize * 4;
  for (let row = 0; row < qr.size; row++) {
    for (let column = 0; column < qr.size; column++) {
      if (qr.get(row, column)) doc.rect(qrX + column * moduleSize, qrY + row * moduleSize, moduleSize, moduleSize);
    }
  }
  doc.fill('#000000');
  doc.roundedRect(1036, 971, 197, 38, 19).fill(blue);
  text('Scan to Verify', 1042, 978, 185, 23, { font: bold, align: 'center', color: '#ffffff' });
  if (data.sample || data.revoked) {
    doc.save().rotate(-22, { origin: [width / 2, height / 2] }).opacity(.25);
    centered(data.revoked ? 'REVOKED - NOT VALID' : 'SAMPLE - NOT VALID FOR VERIFICATION', 480, data.revoked ? 92 : 58, bold, '#8e0d20', 1200);
    doc.restore();
  }
  doc.end();
  return result;
}
