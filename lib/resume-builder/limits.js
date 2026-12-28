export const RESUME_BUILDER_LIMITS = {
  maxFileBytes: 5 * 1024 * 1024,
  maxResumeChars: 80000,
  maxInterviewChars: 4000,
  maxInterviewTurns: 16,
  maxRoles: 12,
  maxBulletsPerRole: 20,
  maxBulletChars: 220,
  maxCompanyChars: 120,
  maxTitleChars: 120,
  maxDatesChars: 80,
  maxContextChars: 4000,
  maxPasswordChars: 200,
  maxJsonBytes: 256 * 1024,
  bulletCharBudget: 95,
  bulletWidthPx: 555,
  sessionTtlMs: 12 * 60 * 60 * 1000,
};

export const COOKIE_NAME = 'tssc_rb_session';
