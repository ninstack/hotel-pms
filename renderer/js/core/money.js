/**
 * core/money.js — money as integer minor units (paisa).
 *
 * INVARIANT: no floating-point value ever represents money in this app.
 * IEEE-754 cannot represent 0.1 exactly; a folio that sums thousands of
 * tax lines in floats will disagree with its own line items, and that
 * gets discovered by a guest at the counter.
 *
 * All arithmetic happens here. Views format at the display edge only.
 */

/** Parse user input ("1,636.50", "1636.5") into paisa. */
export function toPaisa(value) {
  if (typeof value === 'number' && Number.isInteger(value) && Math.abs(value) > 1e6) {
    // Defensive: an already-paisa integer passed by mistake.
    return value;
  }
  const n = Number(String(value ?? '').replace(/,/g, '').trim());
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 100);
}

export const toTaka = (paisa) => (paisa || 0) / 100;

/** Percentage of an amount, rounded half-away-from-zero at the line. */
export function percentOf(paisa, percent) {
  const raw = (Number(paisa || 0) * Number(percent || 0)) / 100;
  return raw < 0 ? -Math.round(-raw) : Math.round(raw);
}

export const sum = (list, pick = (x) => x) =>
  list.reduce((acc, item) => acc + (Number(pick(item)) || 0), 0);

/**
 * Format with Bangladeshi digit grouping (12,34,567.00).
 * @param {number} paisa
 * @param {{symbol?: boolean, sign?: boolean}} [opts]
 */
export function formatMoney(paisa, opts = {}) {
  const { symbol = true, sign = false } = opts;
  const value = Number(paisa) || 0;
  const negative = value < 0;
  const abs = Math.abs(value);
  const whole = Math.floor(abs / 100);
  const frac = String(abs % 100).padStart(2, '0');

  const s = String(whole);
  let grouped;
  if (s.length <= 3) {
    grouped = s;
  } else {
    const last3 = s.slice(-3);
    const rest = s.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ',');
    grouped = `${rest},${last3}`;
  }

  const prefix = negative ? '−' : sign ? '+' : '';
  return `${prefix}${symbol ? 'TK ' : ''}${grouped}.${frac}`;
}

/** Amount in words — used on printed fiscal documents. */
export function moneyInWords(paisa) {
  const ones = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine',
    'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen',
    'Seventeen', 'Eighteen', 'Nineteen'];
  const tens = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];

  const two = (n) => (n < 20 ? ones[n] : `${tens[Math.floor(n / 10)]}${n % 10 ? ` ${ones[n % 10]}` : ''}`);

  const chunk = (n) => {
    if (!n) return '';
    if (n < 100) return two(n);
    return `${ones[Math.floor(n / 100)]} Hundred${n % 100 ? ` ${two(n % 100)}` : ''}`;
  };

  let n = Math.floor(Math.abs(paisa) / 100);
  if (n === 0) return 'Zero Taka only';

  const parts = [];
  const crore = Math.floor(n / 10000000); n %= 10000000;
  const lakh = Math.floor(n / 100000); n %= 100000;
  const thousand = Math.floor(n / 1000); n %= 1000;

  if (crore) parts.push(`${chunk(crore)} Crore`);
  if (lakh) parts.push(`${chunk(lakh)} Lakh`);
  if (thousand) parts.push(`${chunk(thousand)} Thousand`);
  if (n) parts.push(chunk(n));

  const poisha = Math.abs(paisa) % 100;
  return `${parts.join(' ')} Taka${poisha ? ` and ${two(poisha)} Poisha` : ''} only`;
}

/**
 * Split an amount across n buckets proportionally to weights, with the
 * rounding remainder assigned to the largest bucket so the parts always
 * sum exactly back to the total. Used by group payment distribution.
 *
 * @param {number} totalPaisa
 * @param {number[]} weights
 * @returns {number[]}
 */
export function distribute(totalPaisa, weights) {
  const totalWeight = sum(weights);
  if (!totalWeight) {
    // Equal split when there is nothing to weight by.
    const each = Math.floor(totalPaisa / weights.length);
    const parts = weights.map(() => each);
    parts[0] += totalPaisa - each * weights.length;
    return parts;
  }

  const parts = weights.map((w) => Math.floor((totalPaisa * w) / totalWeight));
  const remainder = totalPaisa - sum(parts);
  if (remainder !== 0) {
    let biggest = 0;
    weights.forEach((w, i) => { if (w > weights[biggest]) biggest = i; });
    parts[biggest] += remainder;
  }
  return parts;
}
