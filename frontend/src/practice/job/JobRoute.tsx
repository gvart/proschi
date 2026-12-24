import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ArrowRight, Briefcase, Check, Layers, MessagesSquare, Puzzle } from 'lucide-react';
import { eyebrow, field, outlineButton, primaryButton } from '../../components/Playground/ui';
import { Feature } from '../../components/Feature';
import UpgradeHint from '../../components/UpgradeHint';
import { useFeature } from '../../components/featureState';
import { confirm } from '../../design/dialogs';
import { jobName, LEVEL_LABEL, MAX_POSTING, MIN_POSTING, type JobPick, type JobPrep } from '../../learn/jobPrep';
import { formatRange, TYPICAL_COSTS } from '../../services/credits';
import { track } from '../../services/metrics';
import { refreshCredits } from '../../services/useCredits';
import { pickTitle } from '../history/api';
import { setupHref } from '../interview/links';
import { statusOf, type Progress } from '../progress';
import { readError, readPosting, removeJob, useJob } from './api';
import { SAMPLE_JOB } from './sample';

const card = 'rounded-brutal border-bw-2 border-ink bg-surface p-4 shadow-brutal-md sm:p-5';

interface JobRouteProps {
  problemTitle: (id: string) => string | undefined;
  progress: Progress;
}

/**
 * `#/job`, preparing for one job (feature `job_prep`, Pro;
 * docs/design/paid-plans.md P60): paste its posting, get what the interview
 * will likely be about, a study list from the site's problems and cards, and
 * mock interviews held for that job. Everyone else sees a sample and the way
 * to Pro.
 */
export default function JobRoute(props: JobRouteProps) {
  useEffect(() => {
    document.title = 'Prepare for a job · Proschi practice';
    track('job_open', { once: 'session' });
  }, []);
  const state = useFeature('job_prep');
  return (
    <main className="mx-auto w-full max-w-4xl px-4 pb-14 pt-6">
      <h1 className="mt-3 font-display text-[clamp(2rem,5vw,3rem)] font-extrabold leading-[1.05] tracking-[-0.02em] text-ink">Prepare for one job</h1>
      <p className="mt-3 max-w-2xl text-ink/80">Paste a job posting. You get what its system design interview will likely be about, what to practise for it here, and mock interviews held for that job.</p>
      {state.loading && (
        <p role="status" className="mt-6 text-sm text-muted">
          Loading…
        </p>
      )}
      <Feature
        name="job_prep"
        pro={<MyJob {...props} />}
        hint={
          <UpgradeHint icon={false} className={`${primaryButton} mt-4`} testId="job-upgrade">
            Get this for your job with Pro
            <ArrowRight size={15} aria-hidden="true" />
          </UpgradeHint>
        }
        free={(hint) => (
          <>
            {hint}
            <p className="mt-8 text-sm font-semibold text-ink">A sample, for an invented posting:</p>
            <Job job={SAMPLE_JOB} {...props} sample />
          </>
        )}
      />
    </main>
  );
}

function MyJob(props: JobRouteProps) {
  const [job, setJob, failed] = useJob(true);
  const [changing, setChanging] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  if (failed)
    return (
      <p role="alert" className="mt-6 text-sm text-red-700 dark:text-red-300">
        Your job could not be loaded. Reload the page to try again.
      </p>
    );
  if (job === undefined)
    return (
      <p role="status" className="mt-6 text-sm text-muted">
        Loading your job…
      </p>
    );
  if (!job || changing)
    return (
      <PostingForm
        onRead={(j) => {
          setJob(j);
          setChanging(false);
          // The result's heading, so a screen reader starts there.
          requestAnimationFrame(() => heading.current?.focus());
        }}
        onCancel={job ? () => setChanging(false) : undefined}
      />
    );
  const remove = async () => {
    const yes = await confirm({ title: 'Remove this job?', body: 'What was read from its posting goes. Your solved problems, cards and interviews stay.', confirmLabel: 'Remove', tone: 'danger' });
    if (yes) await removeJob().then(() => setJob(null), () => undefined);
  };
  return (
    <>
      <Job job={job} heading={heading} {...props} />
      <p className="mt-6 flex flex-wrap gap-2">
        <button type="button" onClick={() => setChanging(true)} className={outlineButton}>
          Use another posting
        </button>
        <button type="button" onClick={() => void remove()} className={outlineButton}>
          Remove this job
        </button>
      </p>
    </>
  );
}

function PostingForm({ onRead, onCancel }: { onRead: (job: JobPrep) => void; onCancel?: () => void }) {
  const [text, setText] = useState('');
  const [reading, setReading] = useState(false);
  const [error, setError] = useState<string>();
  const length = text.trim().length;
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (reading) return;
    if (length < MIN_POSTING) return setError('That is too short. Paste the whole posting: the role, the duties and the technologies.');
    if (length > MAX_POSTING) return setError(`That is too long. Keep it to the posting itself, at most ${MAX_POSTING.toLocaleString('en-US')} characters.`);
    setReading(true);
    setError(undefined);
    try {
      const job = await readPosting(text.trim());
      track('job_read');
      onRead(job);
    } catch (err) {
      setError(readError(err));
      setReading(false);
    } finally {
      refreshCredits();
    }
  };
  return (
    <form onSubmit={(e) => void submit(e)} className={`mt-6 ${card}`}>
      <label htmlFor="job-posting" className="block text-sm font-bold text-ink">
        The job posting
      </label>
      <textarea
        id="job-posting"
        rows={10}
        value={text}
        disabled={reading}
        aria-describedby="job-posting-help"
        aria-invalid={error ? true : undefined}
        placeholder="Paste the text of the posting, not its link."
        onChange={(e) => {
          setText(e.target.value);
          setError(undefined);
        }}
        className={`${field} mt-2 w-full`}
      />
      <p id="job-posting-help" className="mt-2 text-xs leading-relaxed text-muted">
        Reading it uses {formatRange(TYPICAL_COSTS.job_prep!)} credits. The posting goes to Claude, an AI model made by Anthropic, with your card mastery and solved problems; Proschi keeps the result, not the posting.{' '}
        <a href="../docs/privacy/" target="_blank" rel="noopener" className="font-semibold underline underline-offset-2">
          Privacy
        </a>
      </p>
      {error && (
        <p role="alert" className="mt-3 text-sm text-red-700 dark:text-red-300">
          {error}
        </p>
      )}
      <div className="mt-4 flex flex-wrap items-center gap-2">
        <button type="submit" disabled={reading} className={primaryButton}>
          {reading ? 'Reading the posting…' : 'Read the posting'}
        </button>
        {onCancel && !reading && (
          <button type="button" onClick={onCancel} className={outlineButton}>
            Cancel
          </button>
        )}
        {reading && (
          <span role="status" className="text-sm text-muted">
            This takes up to half a minute.
          </span>
        )}
      </div>
    </form>
  );
}

const stepHref = (s: JobPick) => (s.kind === 'problem' ? `#/${s.id}` : `#/review/${s.id}`);

/** A job read: what they will likely ask, what to do, and the mock interviews. The sample's links are left out, except to the problems, which are free. */
function Job({ job, problemTitle, progress, heading, sample = false }: { job: JobPrep; heading?: React.Ref<HTMLHeadingElement>; sample?: boolean } & JobRouteProps) {
  const solved = (id: string) => statusOf(progress, id) === 'solved';
  const problems = job.steps.filter((s) => s.kind === 'problem');
  const done = problems.filter((s) => solved(s.id)).length;
  return (
    <div className="mt-3 grid gap-5" data-testid={sample ? 'job-sample' : 'job'}>
      <section aria-labelledby="job-name" className={card}>
        <p className={`flex items-center gap-1.5 ${eyebrow}`}>
          <Briefcase size={13} aria-hidden="true" />
          {LEVEL_LABEL[job.level]}
        </p>
        <h2 id="job-name" ref={heading} tabIndex={-1} className="mt-1 font-display text-2xl font-extrabold leading-tight text-ink outline-hidden">
          {jobName(job)}
        </h2>
        <p className="mt-2 max-w-2xl text-ink/80">{job.summary}</p>
        <h3 className="mt-5 text-sm font-bold text-ink">Be good at</h3>
        <dl className="mt-2 grid gap-3 sm:grid-cols-2">
          {job.focus.map((f) => (
            <div key={f.area}>
              <dt className="font-semibold text-ink">{f.area}</dt>
              <dd className="text-sm text-ink/80">{f.why}</dd>
            </div>
          ))}
        </dl>
        {job.questions.length > 0 && (
          <>
            <h3 className="mt-5 text-sm font-bold text-ink">Have an answer to</h3>
            <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-ink/80">
              {job.questions.map((q) => (
                <li key={q}>{q}</li>
              ))}
            </ul>
          </>
        )}
        <p className="mt-4 text-xs text-muted">Inferred from the posting. Nobody here knows the company’s real questions.</p>
      </section>

      <section aria-labelledby="job-steps" className={card}>
        <h2 id="job-steps" className="flex flex-wrap items-baseline gap-x-3 font-display text-xl font-extrabold text-ink">
          Do these, in order
          {problems.length > 0 && (
            <span className="font-sans text-sm font-semibold tabular-nums text-muted">
              {done} of {problems.length} problems solved
            </span>
          )}
        </h2>
        <ol className="mt-3 space-y-2">
          {job.steps.map((s, i) => {
            const isDone = s.kind === 'problem' && solved(s.id);
            const Icon = s.kind === 'problem' ? Puzzle : Layers;
            return (
              <li key={`${s.kind}:${s.id}`}>
                <a
                  href={stepHref(s)}
                  className="group flex items-start gap-3 rounded-sm border-bw-1 border-ink bg-paper px-3 py-2.5 hover:bg-pop-yellow/25 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-pop-blue"
                >
                  <span className="mt-0.5 w-5 shrink-0 text-center font-display font-extrabold tabular-nums text-ink">
                    {isDone ? <Check size={18} strokeWidth={3} aria-label="Solved" /> : i + 1}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex flex-wrap items-center gap-x-2">
                      <span className="font-semibold text-ink group-hover:underline">{pickTitle(s, problemTitle)}</span>
                      <span className="inline-flex items-center gap-1 text-xs font-semibold text-muted">
                        <Icon size={12} aria-hidden="true" />
                        {s.kind === 'problem' ? 'Problem' : 'Cards'}
                      </span>
                    </span>
                    <span className="mt-0.5 block text-sm text-ink/80">{s.reason}</span>
                  </span>
                </a>
              </li>
            );
          })}
        </ol>
      </section>

      {job.mocks.length > 0 && (
        <section aria-labelledby="job-mocks" className={card}>
          <h2 id="job-mocks" className="font-display text-xl font-extrabold text-ink">
            Then interview for it
          </h2>
          <p className="mt-1 max-w-2xl text-sm text-ink/80">The interviewer knows the job: they hold you to its level and press on the areas above.</p>
          <ul className="mt-3 flex flex-wrap gap-2">
            {job.mocks.map((id) => (
              <li key={id}>
                {sample ? (
                  <span className="inline-flex items-center gap-1.5 rounded-sm border-bw-1 border-ink/40 bg-paper px-3 py-1.5 text-sm font-semibold text-ink">
                    <MessagesSquare size={15} aria-hidden="true" />
                    {problemTitle(id) ?? id}
                  </span>
                ) : (
                  <a href={setupHref(id, 'mock', true)} className={outlineButton}>
                    <MessagesSquare size={15} aria-hidden="true" />
                    {problemTitle(id) ?? id}
                  </a>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
