import type { JobPrep } from '../../learn/jobPrep';

/** What Pro gets from a posting, shown to everyone else (JobRoute.tsx): written by hand for an invented job. */
export const SAMPLE_JOB: JobPrep = {
  createdAt: 0,
  title: 'Senior Backend Engineer, Checkout',
  company: 'a ticketing company',
  level: 'senior',
  summary: 'You will likely be asked to sell scarce seats under a sudden rush without selling one twice, and to say what happens when the payment provider is slow.',
  focus: [
    { area: 'Consistency under contention', why: '“Never oversell” is named twice: expect to defend how a seat is held and released.' },
    { area: 'Traffic spikes', why: 'On-sales go from idle to 50,000 requests a second in a minute.' },
    { area: 'Safe payment retries', why: 'You would own the integration with two payment providers.' },
  ],
  questions: ['Two fans click the same seat in the same millisecond. What does each of them see?', 'The payment provider times out. Do you release the seat?', 'What do you turn off first when traffic is ten times the plan?'],
  steps: [
    { kind: 'problem', id: 'ticket-booking', reason: 'The core of the job: holding a seat without selling it twice.' },
    { kind: 'cards', id: 'consistency', reason: 'The words to explain your locking choices with.' },
    { kind: 'problem', id: 'flash-sale', reason: 'The same rush as an on-sale, with a queue in front.' },
    { kind: 'problem', id: 'payments', reason: 'Retries that never charge twice, which the posting asks for.' },
    { kind: 'problem', id: 'load-shedding', reason: 'What to drop when the plan was too small.' },
  ],
  mocks: ['ticket-booking', 'flash-sale'],
};
