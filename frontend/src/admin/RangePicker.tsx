import { RANGES, type Range } from './api';

/** 7, 30 or 90 days: the one filter, above everything it scopes. */
export default function RangePicker({ value, onChange }: { value: Range; onChange: (range: Range) => void }) {
  return (
    <div className="adm-segmented" role="group" aria-label="Time range">
      {RANGES.map((r) => (
        <button key={r} type="button" aria-pressed={r === value} aria-label={`Last ${r} days`} onClick={() => onChange(r)}>
          {r} days
        </button>
      ))}
    </div>
  );
}
