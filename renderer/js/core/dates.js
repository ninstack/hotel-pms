/**
 * core/dates.js - calendar helpers.
 *
 * All dates crossing a boundary are ISO strings (YYYY-MM-DD). Date objects
 * exist only inside this module. Stay ranges are HALF-OPEN [arrival,
 * departure): a guest departing on the 5th and one arriving on the 5th do
 * not overlap, which is what makes same-day turns possible.
 */

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export const pad2 = (n) => String(n).padStart(2, '0');

export const toISO = (d) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;

export function parseISO(s) {
  if (!s) return null;
  const [y, m, d] = String(s).slice(0, 10).split('-').map(Number);
  if (!y || !m || !d) return null;
  const date = new Date(y, m - 1, d);
  return Number.isNaN(date.getTime()) ? null : date;
}

export const todayISO = () => toISO(new Date());

export function addDays(iso, n) {
  const d = parseISO(iso);
  if (!d) return iso;
  d.setDate(d.getDate() + n);
  return toISO(d);
}

/** Nights between two ISO dates (half-open). */
export function nightsBetween(fromISO, toISO_) {
  const a = parseISO(fromISO);
  const b = parseISO(toISO_);
  if (!a || !b) return 0;
  return Math.max(0, Math.round((b - a) / 86400000));
}

/** Do two half-open stay ranges overlap? */
export function rangesOverlap(aFrom, aTo, bFrom, bTo) {
  return aFrom < bTo && bFrom < aTo;
}

/** Is `iso` inside the half-open range? */
export const withinStay = (iso, from, to) => from <= iso && iso < to;

export function formatDate(iso) {
  const d = parseISO(iso);
  if (!d) return '-';
  return `${pad2(d.getDate())} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
}

export function formatDateShort(iso) {
  const d = parseISO(iso);
  if (!d) return '-';
  return `${pad2(d.getDate())}/${pad2(d.getMonth() + 1)}/${d.getFullYear()}`;
}

export function formatDateLong(iso) {
  const d = parseISO(iso);
  if (!d) return '-';
  const days = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  return `${days[d.getDay()]}, ${pad2(d.getDate())} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
}

/** Sentinel dates seen in the legacy system are treated as empty. */
const SENTINELS = new Set(['1900-01-01', '2001-02-13', '0001-01-01']);
export const cleanDate = (iso) => (!iso || SENTINELS.has(String(iso).slice(0, 10)) ? null : iso);

export function eachDate(fromISO, toISO_) {
  const out = [];
  let cur = fromISO;
  let guard = 0;
  while (cur < toISO_ && guard++ < 400) {
    out.push(cur);
    cur = addDays(cur, 1);
  }
  return out;
}
