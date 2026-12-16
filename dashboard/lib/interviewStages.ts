/** Interview Prep focus: which round the brief is built for. Client-safe; the prompt guidance lives in lib/server/interviewPrep.ts. */
export const INTERVIEW_STAGES = [
  { id: "hr", label: "HR / Recruiter Screen", blurb: "Career story, motivation, culture fit, salary & logistics, red-flag handling." },
  { id: "hiring_manager", label: "Hiring Manager / Intro", blurb: "Ownership, role strategy, “Why this company?”, leadership & impact." },
  { id: "professional", label: "Professional / Deep-Dive", blurb: "Hands-on craft, architecture & workflows, trade-offs, failures & metrics." },
  { id: "executive", label: "Executive / VP / Founder", blurb: "Business impact, 0→1 vision, cross-org alignment, sharp strategic questions." },
] as const;

export type InterviewStage = (typeof INTERVIEW_STAGES)[number]["id"];

export const isInterviewStage = (v: unknown): v is InterviewStage => INTERVIEW_STAGES.some((s) => s.id === v);

/** Max length of the optional interviewer / focus note ("VP R&D — focus on AI evaluation"). */
export const INTERVIEWER_NOTE_MAX = 200;
