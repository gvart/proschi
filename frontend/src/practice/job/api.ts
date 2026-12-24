import { useEffect, useState } from 'react';
import type { JobPrep } from '../../learn/jobPrep';
import { api, ApiError } from '../../services/api';
import { noCredits } from '../../services/credits';

/** Preparing for a job (feature `job_prep`, Pro; docs/design/paid-plans.md P60): the account's job at /api/roadmap/job. */

export const JOB_HREF = '#/job';

export const getJob = () => api<{ prep: JobPrep | null }>('/api/roadmap/job').then((r) => r.prep);
export const readPosting = (posting: string) => api<{ prep: JobPrep }>('/api/roadmap/job', { method: 'POST', body: { posting } }).then((r) => r.prep);
export const removeJob = () => api<void>('/api/roadmap/job', { method: 'DELETE' });

/** What went wrong reading a posting, for the reader. */
export function readError(e: unknown): string {
  const short = noCredits(e);
  if (short) return `You need about ${Math.ceil(short.needed)} credits free to read a posting (most of it is given back) and have ${Math.floor(short.balance)}.`;
  if (e instanceof ApiError) {
    if (e.status === 422) return 'That does not look like a job posting with system design in it. Paste the whole posting: the role, the duties and the technologies.';
    if (e.status === 429) return 'Too many postings at once. Wait a minute and try again.';
  }
  return 'The posting could not be read. Try again in a moment.';
}

/** The account's job while `on` (signed in with the feature): undefined while loading or when it could not be read, null without one. */
export function useJob(on: boolean): [JobPrep | null | undefined, (job: JobPrep | null) => void, failed: boolean] {
  const [job, setJob] = useState<JobPrep | null>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!on) return;
    let live = true;
    getJob().then(
      (j) => live && setJob(j),
      () => live && setFailed(true),
    );
    return () => {
      live = false;
    };
  }, [on]);
  return [on ? job : undefined, setJob, failed];
}
