export const INTERVIEW_ROUTE_DEADLINE_MS = 52000;
export const INTERVIEW_MIN_RETRY_MS = 12000;
export const INTERVIEW_MIN_BUDGET_MS = 8000;
export const INTERVIEW_ATTEMPT_CAP_MS = 16 * 1000;

export function interviewCallBudget(deadline, now = Date.now()) {
  const remaining = deadline - now;
  return {
    remaining,
    budgetMs: Math.max(INTERVIEW_MIN_BUDGET_MS, remaining),
    attemptTimeoutMs: Math.min(INTERVIEW_ATTEMPT_CAP_MS, remaining),
    skipRetry: remaining < INTERVIEW_MIN_RETRY_MS,
  };
}
