const LEADING_NUMBER = /^\s*\d+[\.\)\-:]\s*/;

export function stripInterviewQuestionNumbering(value) {
  let text = String(value || '').trim();
  while (LEADING_NUMBER.test(text)) {
    text = text.replace(LEADING_NUMBER, '').trim();
  }
  return text;
}

function cleanQuestion(value) {
  return stripInterviewQuestionNumbering(value);
}

function explodeAsked(value) {
  const raw = cleanQuestion(value);
  if (!raw) return [];
  const parts = raw.split(/\?\s+(?=[A-Z])/);
  if (parts.length === 1) return [raw];
  return parts
    .map((part, index) => {
      const trimmed = part.trim();
      if (!trimmed) return '';
      return index < parts.length - 1 && !trimmed.endsWith('?') ? `${trimmed}?` : trimmed;
    })
    .filter(Boolean);
}

function pushUnique(out, seen, value) {
  const question = cleanQuestion(value);
  if (!question) return;
  const key = question.toLowerCase();
  if (seen.has(key)) return;
  seen.add(key);
  out.push(question);
}

export function splitInterviewQuestions(raw) {
  const items = Array.isArray(raw) ? raw : [];
  const out = [];
  const seen = new Set();
  for (const item of items) {
    const lines = String(item || '')
      .split(/\n+/)
      .map((line) => line.trim())
      .filter(Boolean);
    for (const line of lines) {
      const pieces = line.split(/\s+(?=\d+[\.\)\-:]\s+)/);
      const source = pieces.length > 1 ? pieces : [line];
      for (const piece of source) {
        for (const question of explodeAsked(piece)) pushUnique(out, seen, question);
      }
    }
  }
  return out.slice(0, 3);
}

export function questionsFromMessage(message) {
  const out = [];
  const seen = new Set();
  const lines = String(message || '')
    .split(/\n+/)
    .map((line) => line.trim())
    .filter(Boolean);
  for (const line of lines) {
    const pieces = line.split(/\s+(?=\d+[\.\)\-:]\s+)/);
    const numbered = pieces.filter((piece) => /^\d+[\.\)\-:]\s+/.test(piece));
    if (numbered.length) {
      for (const piece of numbered) {
        for (const question of explodeAsked(piece)) pushUnique(out, seen, question);
      }
    }
  }
  return out.slice(0, 3);
}

export function questionsFromLooseMessage(message) {
  const numbered = questionsFromMessage(message);
  if (numbered.length) return numbered;
  const out = [];
  const seen = new Set();
  const chunks = String(message || '')
    .split(/\n+/)
    .flatMap((line) => line.split(/(?<=[.!])\s+/));
  for (const chunk of chunks) {
    const text = chunk.trim();
    if (text.endsWith('?')) pushUnique(out, seen, text);
  }
  return out.slice(0, 3);
}

export function realInterviewQuestions(questions) {
  const out = [];
  const seen = new Set();
  for (const item of Array.isArray(questions) ? questions : []) {
    const text = cleanQuestion(item);
    if (!text) continue;
    const question = text.endsWith('?') ? text : `${text}?`;
    pushUnique(out, seen, question);
  }
  return out.slice(0, 3);
}

export function interviewLead(message, questions) {
  const normalized = (questions || []).map((question) => cleanQuestion(question).toLowerCase()).filter(Boolean);
  const kept = String(message || '')
    .split(/\n+/)
    .map((line) => line.trim())
    .filter(Boolean)
    .filter((line) => {
      const bare = cleanQuestion(line).toLowerCase();
      if (normalized.includes(bare)) return false;
      if (normalized.length < 2) return true;
      const hits = normalized.filter((question) => bare.includes(question));
      return hits.length < 2;
    });
  return kept.join('\n');
}

export function normalizeInterviewTurn(result) {
  let questions = realInterviewQuestions(splitInterviewQuestions(result?.questions));
  const fromMessage = realInterviewQuestions(questionsFromLooseMessage(result?.message));
  if (fromMessage.length > questions.length) questions = fromMessage;
  questions = questions.slice(0, 3);
  const lead = interviewLead(result?.message, questions);
  const message = lead || (questions.length ? '' : String(result?.message || '').trim());
  return {
    message,
    questions,
    readyToGenerate: Boolean(result?.readyToGenerate),
  };
}
