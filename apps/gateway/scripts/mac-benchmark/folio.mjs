import { Buffer } from 'node:buffer';
import { randomBytes, randomInt } from 'node:crypto';

const endpoints = [
  [50, 50, 230],
  [50, 140, 230],
  [140, 50, 230],
  [140, 230, 50],
  [230, 50, 50],
  [230, 50, 140],
  [230, 50, 230],
  [230, 140, 50],
  [230, 230, 50],
  [90, 230, 230],
  [90, 230, 140],
  [50, 140, 50],
];

const intermediate = [
  [50, 50, 140],
  [140, 50, 50],
  [140, 50, 140],
  [50, 140, 140],
];

function shuffled(values) {
  const result = values.slice();
  for (let i = result.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    const tmp = result[i];
    result[i] = result[j];
    result[j] = tmp;
  }
  return result;
}

function routes(count, page = 1, steps = []) {
  if (count === 0) return page === 1 ? [] : [steps];
  return [page + 1, page - 1]
    .filter((next) => next >= 1 && next <= 6)
    .flatMap((next) => routes(count - 1, next, [...steps, next]));
}

export function draw() {
  const colors = shuffled(endpoints);
  const paths = [2, 3, 4, 5].flatMap((n) => shuffled(routes(n)).slice(0, n % 2 ? 2 : 1));
  return shuffled(paths).map((steps) => {
    const page = steps.at(-1);
    const pages = [colors.pop(), ...shuffled(intermediate)];
    pages.splice(page - 1, 0, colors.pop());
    const actions = steps.map((step, i) => ({
      kind: 'key',
      key: step > (steps[i - 1] ?? 1) ? 'Right' : 'Left',
    }));
    return {
      id: 'folio-' + randomBytes(8).toString('hex'),
      actions,
      expected: { rgb: pages[page - 1], page, pages, steps },
    };
  });
}

function pageContent(rgb, number) {
  const fill = rgb.map((component) => (component / 255).toFixed(6)).join(' ');
  return [
    fill + ' rg 0 0 600 840 re f',
    '0 g 18 734 88 88 re f 494 18 88 88 re f',
    '1 g BT /F1 60 Tf 45 757 Td (' + number + ') Tj ET',
    'BT /F1 60 Tf 521 41 Td (' + number + ') Tj ET',
    '',
  ].join('\n');
}

export function pdf(caseData) {
  const { pages } = caseData.expected;
  const kids = pages.map((_, i) => 4 + 2 * i + ' 0 R').join(' ');
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R /PageLayout /SinglePage >>',
    '<< /Type /Pages /Count ' + pages.length + ' /Kids [' + kids + '] >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>',
  ];
  pages.forEach((rgb, i) => {
    const content = pageContent(rgb, i + 1);
    objects.push(
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 840] ' +
        '/Resources << /Font << /F1 3 0 R >> >> /Contents ' +
        (5 + 2 * i) +
        ' 0 R >>',
      '<< /Length ' + Buffer.byteLength(content) + ' >>\nstream\n' + content + 'endstream',
    );
  });
  let data = '%PDF-1.4\n';
  const entries = ['0000000000 65535 f \n'];
  objects.forEach((object, i) => {
    entries.push(String(Buffer.byteLength(data)).padStart(10, '0') + ' 00000 n \n');
    data += i + 1 + ' 0 obj\n' + object + '\nendobj\n';
  });
  const offset = Buffer.byteLength(data);
  data += 'xref\n0 ' + entries.length + '\n' + entries.join('');
  data += 'trailer\n<< /Size ' + entries.length + ' /Root 1 0 R >>\n';
  return Buffer.from(data + 'startxref\n' + offset + '\n%%EOF\n');
}
