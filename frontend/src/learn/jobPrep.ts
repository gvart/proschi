/**
 * Preparing for a job (feature `job_prep`, Pro; docs/design/paid-plans.md
 * P60): what the server's model read out of a job posting, as
 * /api/roadmap/job answers it. Pure and dependency-free: the Worker imports
 * these types and limits too.
 */

export const JOB_LEVELS = ['junior', 'mid', 'senior', 'staff'] as const;
export type JobLevel = (typeof JOB_LEVELS)[number];

export interface JobPick {
  kind: 'problem' | 'cards';
  /** A problem id, or a card topic id. */
  id: string;
  /** Why, from the posting. */
  reason: string;
}

export interface JobPrep {
  /** Unix ms. */
  createdAt: number;
  title: string;
  /** Absent when the posting names none. */
  company?: string;
  level: JobLevel;
  /** What the system design interview for it will likely be about. */
  summary: string;
  /** What to be good at, most important first, each with what the posting says about it. */
  focus: { area: string; why: string }[];
  /** Questions to have an answer to. */
  questions: string[];
  /** The study list, in order. */
  steps: JobPick[];
  /** Problem ids for mock interviews, best first. */
  mocks: string[];
}

/** The posting's length, in characters: shorter says too little, longer is not one posting. */
export const MIN_POSTING = 200;
export const MAX_POSTING = 20_000;

export const LEVEL_LABEL: Record<JobLevel, string> = { junior: 'Junior', mid: 'Mid-level', senior: 'Senior', staff: 'Staff or above' };

/** `Senior Backend Engineer at Acme`. */
export const jobName = (job: Pick<JobPrep, 'title' | 'company'>): string => (job.company ? `${job.title} at ${job.company}` : job.title);
