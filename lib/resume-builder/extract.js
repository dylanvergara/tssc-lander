import { RESUME_BUILDER_LIMITS } from './limits.js';

const PDF_MAGIC = [0x25, 0x50, 0x44, 0x46];
const ZIP_MAGIC = [0x50, 0x4b];

function startsWith(bytes, magic) {
  if (bytes.length < magic.length) return false;
  return magic.every((value, index) => bytes[index] === value);
}

function normalizeText(text) {
  return String(text || '')
    .replace(/\u0000/g, '')
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function linesFromItems(pages) {
  const lines = [];
  for (const page of pages) {
    const rows = [];
    for (const item of page || []) {
      const str = String(item?.str || '');
      if (!str.trim()) continue;
      const y = Number(item.y || 0);
      const row = rows.find((entry) => Math.abs(entry.y - y) <= 2);
      if (row) row.parts.push(item);
      else rows.push({ y, parts: [item] });
    }
    rows.sort((a, b) => b.y - a.y);
    for (const row of rows) {
      row.parts.sort((a, b) => Number(a.x || 0) - Number(b.x || 0));
      lines.push(row.parts.map((part) => String(part.str || '').trim()).filter(Boolean).join(' '));
    }
    lines.push('');
  }
  return lines.join('\n');
}

function looksScanned(text, pages) {
  const compact = text.replace(/\s+/g, '');
  if (!compact) return true;
  if (compact.length < 80) return true;
  if (pages > 0 && compact.length / pages < 40) return true;
  return false;
}

export async function extractResumeFile(file) {
  const name = String(file?.name || '').toLowerCase();
  const type = String(file?.type || '').toLowerCase();
  const size = Number(file?.size || 0);
  if (!file || size <= 0) {
    return { error: 'Choose a PDF or DOCX file, or paste past work experience.' };
  }
  if (size > RESUME_BUILDER_LIMITS.maxFileBytes) {
    return { error: 'File is too large. The limit is 5 MB.' };
  }

  const bytes = new Uint8Array(await file.arrayBuffer());
  const isPdf = name.endsWith('.pdf') || type === 'application/pdf' || startsWith(bytes, PDF_MAGIC);
  const isDocx =
    name.endsWith('.docx') ||
    type === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' ||
    (startsWith(bytes, ZIP_MAGIC) && name.endsWith('.docx'));

  if (name.endsWith('.doc') && !name.endsWith('.docx')) {
    return { error: 'Old .doc files are not supported. Upload a .docx or PDF, or paste the text.' };
  }
  if (!isPdf && !isDocx) {
    return { error: 'Upload a .pdf or .docx file, or paste past work experience.' };
  }

  const damaged = {
    error: 'That file appears damaged or unreadable. Export a fresh PDF or DOCX, or paste the text.',
  };

  if (isPdf) {
    if (!startsWith(bytes, PDF_MAGIC)) {
      return { error: 'That file is not a valid PDF.' };
    }
    try {
      const { extractText, extractTextItems, getDocumentProxy } = await import('unpdf');
      const pdf = await getDocumentProxy(bytes);
      const pages = Number(pdf.numPages || 0);
      let text = '';
      try {
        const extracted = await extractTextItems(pdf);
        text = normalizeText(linesFromItems(extracted.items || []));
      } catch {
        text = '';
      }
      if (!text) {
        const result = await extractText(pdf, { mergePages: true });
        text = normalizeText(Array.isArray(result.text) ? result.text.join('\n') : result.text);
      }
      try {
        await pdf.loadingTask?.destroy?.();
      } catch {
        // Ignore cleanup errors after extraction.
      }
      if (looksScanned(text, pages)) {
        return {
          error: 'This PDF looks like a scanned image with no selectable text. Paste past work experience instead.',
          scanned: true,
        };
      }
      return { text: text.slice(0, RESUME_BUILDER_LIMITS.maxResumeChars), pages, source: 'pdf' };
    } catch {
      return damaged;
    }
  }

  try {
    const mammoth = await import('mammoth');
    const extracted = await mammoth.extractRawText({ buffer: Buffer.from(bytes) });
    const text = normalizeText(extracted.value);
    if (!text) {
      return { error: 'No text could be read from that DOCX file. Paste past work experience instead.' };
    }
    return { text: text.slice(0, RESUME_BUILDER_LIMITS.maxResumeChars), source: 'docx' };
  } catch {
    return damaged;
  }
}

export function extractPastedText(text) {
  const normalized = normalizeText(text);
  if (!normalized) return { error: 'Paste past work experience or upload a PDF or DOCX file.' };
  if (normalized.length > RESUME_BUILDER_LIMITS.maxResumeChars) {
    return { error: `That text is too long. Keep it under ${RESUME_BUILDER_LIMITS.maxResumeChars.toLocaleString()} characters.` };
  }
  return { text: normalized, source: 'paste' };
}
