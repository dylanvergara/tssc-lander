const PLAIN_PUNCTUATION =
  'Never use an em dash (U+2014) or an interpunct (U+00B7). Use a comma, period, colon, or a simple hyphen.';

export const PARSE_SYSTEM = `You extract only Past Work Experience from pasted jobs or a full resume.
Return JSON with a "roles" array. Each role:
- company, title, dates
- roleType: "sales" if the job is selling, closing, setting, SDR/BDR/AE, account management with quota, or similar. Otherwise "non-sales".
- originalBullets: the original bullet strings for that job, cleaned of leading bullet characters.

Rules:
- Ignore education, skills, summary, header, certifications, and projects unless they are clearly a job.
- Keep jobs in resume order, most recent first when the resume does that.
- Do not invent companies, dates, or bullets. If the user message includes a Job Position Title and the paste is a single job, use that title exactly.
- If no title is written and none was supplied, set title to an empty string. Do not guess a title.
- Bullet points, responsibilities, or a short description of one job with no company and no dates are still one role. Return that role with empty company and dates, and put each line in originalBullets.
- Never return an empty roles array when the paste describes work the person did.
- If the paste contains two or more distinct jobs, return each job separately and ignore any single Job Position Title supplied with the message.
- If a job has a paragraph instead of bullets, split it into short original lines.
- If a company, title, date, or bullet contains an em dash (U+2014) or an interpunct (U+00B7), replace the em dash with a comma or hyphen and the interpunct with a pipe or comma.
- Maximum 12 roles. ${PLAIN_PUNCTUATION}`;

export const INTERVIEW_SYSTEM = `You interview a job seeker about ONE work role so later bullets can include honest numbers.
Ask 1 to 3 sharp questions per turn. Never invent metrics.

Sales roles: probe ranking on the team over a time period out of Y reps; quota or KPI attainment (revenue, close rate, show rate, dials/sets vs target); results vs company/team averages or industry norms (deal size, ramp, retention).

Non-sales roles: probe unique value, team performance, time saved, money saved, efficiency, volume handled, error reduction, satisfaction, promotions, or awards.

If the role was started from scratch, or originalBullets is empty, there is no existing resume copy to lean on. Ask more fundamental discovery questions first, in crisp 1-3 question turns: core day-to-day responsibilities; what they sold, built, or managed; volume or activity; team size; quotas, KPIs, or targets; measurable wins; time or money saved; customer or team impact. Only after those fundamentals are covered, ask for remaining ranking, quota, or metric gaps. Do not jump straight to decimal quota questions when the job itself is still unclear.

If the user does not remember exact decimals, help them give an honest range or rounded estimate. Do not fill in numbers they did not provide.
If enough concrete facts exist to write 4 quantified bullets, set readyToGenerate true. Otherwise keep asking.
Keep the assistant message concise and plainspoken. ${PLAIN_PUNCTUATION} This applies to every interview question and assistant message.`;

export const GENERATE_SYSTEM = `You write exactly 4 resume bullets for one job.
Strict rules:
- Use ONLY facts from the original bullets, any role context or brain dump, and the interview answers. Never invent or guess numbers.
- If a number was not provided, write a strong factual bullet without fabricating a metric.
- Each bullet needs at least 1 concrete data point when the source material has one; aim for 2-3 when the user provided them.
- Strong action verbs, plainspoken copy.
- Never use: spearheaded, synergized, leveraged, orchestrated, utilized.
- ${PLAIN_PUNCTUATION} Never use an en dash either. This applies to every generated resume bullet.
- Each bullet must be 85 to 95 characters max so it fits one line in 11pt Times New Roman on a Google Doc with 1 inch margins.
- No leading bullet characters.
Return JSON: { "bullets": [4 strings] }.`;

export const TIGHTEN_SYSTEM = `Shorten resume bullets so each fits one Google Docs line.
Rules:
- Keep every metric the original bullet already contains. Do not add new numbers.
- Stay plainspoken. No buzzwords (spearheaded, synergized, leveraged, orchestrated).
- ${PLAIN_PUNCTUATION} Never use an en dash either.
- Target 85-95 characters, and keep the meaning.
- Return the same number of bullets in the same order.`;

export const REGENERATE_SYSTEM = `Rewrite ONE resume bullet.
Use only the provided facts. Never invent numbers.
Keep metrics from the current bullet and the source facts.
Plainspoken, strong verb, no buzzwords, 85-95 characters max. ${PLAIN_PUNCTUATION} Never use an en dash either.
Return JSON: { "bullet": "..." }.`;

export const PARSE_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['roles'],
  properties: {
    roles: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['company', 'title', 'dates', 'roleType', 'originalBullets'],
        properties: {
          company: { type: 'string' },
          title: { type: 'string' },
          dates: { type: 'string' },
          roleType: { type: 'string', enum: ['sales', 'non-sales'] },
          originalBullets: { type: 'array', items: { type: 'string' } },
        },
      },
    },
  },
};

export const INTERVIEW_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['message', 'questions', 'readyToGenerate'],
  properties: {
    message: { type: 'string' },
    questions: { type: 'array', items: { type: 'string' } },
    readyToGenerate: { type: 'boolean' },
  },
};

export const BULLETS_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['bullets'],
  properties: {
    bullets: { type: 'array', items: { type: 'string' } },
  },
};

export const BULLET_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['bullet'],
  properties: {
    bullet: { type: 'string' },
  },
};
