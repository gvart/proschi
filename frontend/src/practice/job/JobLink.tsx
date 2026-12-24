import { Briefcase } from 'lucide-react';
import { billingEnabled } from '../../services/billing';
import { JOB_HREF } from './api';

/** The way to `#/job` beside the roadmap's progress; nothing in a build without paid plans, which can't read a posting. */
export default function JobLink() {
  if (!billingEnabled) return null;
  return (
    <a
      href={JOB_HREF}
      data-testid="job-link"
      className="inline-flex min-h-[32px] items-center gap-1 rounded-sm text-sm font-semibold text-ink underline decoration-pop-yellow decoration-2 underline-offset-2 hover:decoration-ink focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-pop-blue"
    >
      <Briefcase size={14} aria-hidden="true" />
      Prepare for a job
    </a>
  );
}
