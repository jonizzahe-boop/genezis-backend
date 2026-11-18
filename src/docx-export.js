import { Document, Packer, Paragraph, TextRun, HeadingLevel, AlignmentType, BorderStyle } from 'docx';

const FONT = 'Georgia';

// Convierte **negrita**, *cursiva* y `código` en TextRuns
function inlineRuns(text, base = {}) {
  const runs = [];
  const re = /(\*\*[^*]+\*\*|\*[^*\s][^*]*\*|`[^`]+`)/g;
  let last = 0;
  let m;
  while ((m = re.exec(text)) !== null) {
    if (m.index > last) runs.push(new TextRun({ text: text.slice(last, m.index), font: FONT, ...base }));
    const tok = m[0];
    if (tok.startsWith('**')) runs.push(new TextRun({ text: tok.slice(2, -2), bold: true, font: FONT, ...base }));
    else if (tok.startsWith('`')) runs.push(new TextRun({ text: tok.slice(1, -1), font: 'Courier New', ...base }));
    else runs.push(new TextRun({ text: tok.slice(1, -1), italics: true, font: FONT, ...base }));
    last = m.index + tok.length;
  }
  if (last < text.length) runs.push(new TextRun({ text: text.slice(last), font: FONT, ...base }));
  return runs.length ? runs : [new TextRun({ text: '', font: FONT })];
}

const HEADINGS = {
  1: HeadingLevel.HEADING_1,
  2: HeadingLevel.HEADING_2,
  3: HeadingLevel.HEADING_3,
  4: HeadingLevel.HEADING_4,
};

export function markdownToParagraphs(md) {
  const out = [];
  const lines = String(md || '').replace(/\r/g, '').split('\n');

  for (const raw of lines) {
    const line = raw.trimEnd();
    if (!line.trim()) continue;

    let m;
    if ((m = line.match(/^(#{1,4})\s+(.*)$/))) {
      out.push(new Paragraph({ heading: HEADINGS[m[1].length], children: inlineRuns(m[2].replace(/\*\*/g, '')), spacing: { before: 280, after: 120 } }));
    } else if (/^\s*([-*_]){3,}\s*$/.test(line)) {
      out.push(new Paragraph({ border: { bottom: { style: BorderStyle.SINGLE, size: 6, color: 'B8A27A', space: 1 } }, spacing: { before: 120, after: 120 } }));
    } else if ((m = line.match(/^\s*[-*•]\s+(.*)$/))) {
      out.push(new Paragraph({ bullet: { level: line.match(/^\s+/) ? 1 : 0 }, children: inlineRuns(m[1]), spacing: { after: 60 } }));
    } else if ((m = line.match(/^\s*(\d+)[.)]\s+(.*)$/))) {
      out.push(new Paragraph({ indent: { left: 540, hanging: 360 }, children: [new TextRun({ text: `${m[1]}.  `, bold: true, font: FONT }), ...inlineRuns(m[2])], spacing: { after: 60 } }));
    } else if ((m = line.match(/^>\s?(.*)$/))) {
      out.push(new Paragraph({
        indent: { left: 560 },
        border: { left: { style: BorderStyle.SINGLE, size: 18, color: 'B8A27A', space: 10 } },
        children: inlineRuns(m[1], { italics: true }),
        spacing: { before: 60, after: 100 },
      }));
    } else if (/^\s*\|/.test(line)) {
      // Las tablas no se usan; si aparecen, se aplanan a texto legible
      if (/^\s*\|?[\s:|-]+\|?\s*$/.test(line)) continue;
      const cells = line.split('|').map((c) => c.trim()).filter(Boolean);
      out.push(new Paragraph({ children: inlineRuns(cells.join('  —  ')), spacing: { after: 60 } }));
    } else {
      out.push(new Paragraph({ children: inlineRuns(line), alignment: AlignmentType.JUSTIFIED, spacing: { after: 140, line: 300 } }));
    }
  }
  return out;
}

/**
 * Genera un .docx real (no HTML renombrado).
 * @param {{title:string, markdown:string, subtitle?:string}} opts
 * @returns {Promise<Buffer>}
 */
export async function markdownToDocx({ title, markdown, subtitle }) {
  const hasH1 = /^\s*#\s+/m.test(markdown || '');
  const head = [];
  if (!hasH1 && title) {
    head.push(new Paragraph({ heading: HeadingLevel.TITLE, children: [new TextRun({ text: title, font: FONT, bold: true })], spacing: { after: 120 } }));
  }
  if (subtitle) {
    head.push(new Paragraph({ children: [new TextRun({ text: subtitle, font: FONT, italics: true, color: '6B5B3A', size: 20 })], spacing: { after: 240 } }));
  }

  const doc = new Document({
    creator: 'GENEZIS',
    title: title || 'GENEZIS',
    styles: {
      default: { document: { run: { font: FONT, size: 23 } } },
      paragraphStyles: [
        { id: 'Title', name: 'Title', basedOn: 'Normal', run: { font: FONT, size: 44, bold: true, color: '2B2418' } },
        { id: 'Heading1', name: 'Heading 1', basedOn: 'Normal', next: 'Normal', quickFormat: true, run: { font: FONT, size: 36, bold: true, color: '2B2418' }, paragraph: { spacing: { before: 360, after: 160 }, outlineLevel: 0 } },
        { id: 'Heading2', name: 'Heading 2', basedOn: 'Normal', next: 'Normal', quickFormat: true, run: { font: FONT, size: 29, bold: true, color: '7A5C1E' }, paragraph: { spacing: { before: 300, after: 120 }, outlineLevel: 1 } },
        { id: 'Heading3', name: 'Heading 3', basedOn: 'Normal', next: 'Normal', quickFormat: true, run: { font: FONT, size: 25, bold: true, color: '3F3626' }, paragraph: { spacing: { before: 220, after: 100 }, outlineLevel: 2 } },
        { id: 'Heading4', name: 'Heading 4', basedOn: 'Normal', next: 'Normal', quickFormat: true, run: { font: FONT, size: 23, bold: true, italics: true, color: '3F3626' }, paragraph: { spacing: { before: 180, after: 80 }, outlineLevel: 3 } },
      ],
    },
    sections: [
      {
        properties: { page: { margin: { top: 1300, bottom: 1300, left: 1400, right: 1400 } } },
        children: [...head, ...markdownToParagraphs(markdown)],
      },
    ],
  });
  return Packer.toBuffer(doc);
}

export function safeFilename(name) {
  return (
    String(name || 'genezis')
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .replace(/[^a-zA-Z0-9 _-]/g, '')
      .trim()
      .replace(/\s+/g, '_')
      .slice(0, 80) || 'genezis'
  );
}
