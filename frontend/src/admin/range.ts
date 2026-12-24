import { RANGES, type Range } from './api';

/** The time range in a page's hash (#/overview/90): 30 days unless it names another. */
export const parseRange = (param?: string): Range => (RANGES.find((r) => String(r) === param) ?? 30) as Range;
