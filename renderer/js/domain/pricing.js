/**
 * domain/pricing.js - rate resolution and the tax chain.
 *
 * THE CHARGE CHAIN (verified against the system being replaced):
 *
 *   net            = offer rate × nights × rooms  (+ extra beds)
 *   service charge = net × service%
 *   VAT            = (net + service charge) × vat%
 *   grand total    = net + service charge + VAT
 *
 * VAT applies to net PLUS service charge - not two percentages added
 * together. TK 1,636 rack bills at TK 2,070 for one night at 10% / 15%.
 * Getting this wrong makes every bill disagree with the old system during
 * parallel running, which staff WILL check.
 *
 * Tax rates are inputs here, resolved by effective date upstream, and
 * snapshotted onto each posting. They are never read live at print time -
 * reprinting an old bill must reproduce the old rate.
 */

import { percentOf, sum } from '../core/money.js';
import { nightsBetween } from '../core/dates.js';

/** Rate layers, highest priority wins, evaluated per night independently. */
export const RATE_LAYER = Object.freeze({
  RACK: { id: 'RACK', priority: 0, label: 'Rack rate' },
  SEASON: { id: 'SEASON', priority: 10, label: 'Season' },
  PLAN: { id: 'PLAN', priority: 20, label: 'Rate plan' },
  NEGOTIATED: { id: 'NEGOTIATED', priority: 40, label: 'Negotiated / group' },
  MANUAL: { id: 'MANUAL', priority: 50, label: 'Manual override' }
});

/**
 * Resolve the nightly rate, returning WHICH layer won so the agent can
 * explain the price to a guest without leaving the screen.
 *
 * @param {{rackPaisa:number, seasonPaisa?:number, planPaisa?:number,
 *          negotiatedPaisa?:number, manualPaisa?:number}} candidates
 */
export function resolveRate(candidates) {
  const options = [
    candidates.manualPaisa != null && { layer: RATE_LAYER.MANUAL, paisa: candidates.manualPaisa },
    candidates.negotiatedPaisa != null && { layer: RATE_LAYER.NEGOTIATED, paisa: candidates.negotiatedPaisa },
    candidates.planPaisa != null && { layer: RATE_LAYER.PLAN, paisa: candidates.planPaisa },
    candidates.seasonPaisa != null && { layer: RATE_LAYER.SEASON, paisa: candidates.seasonPaisa },
    { layer: RATE_LAYER.RACK, paisa: candidates.rackPaisa || 0 }
  ].filter(Boolean);

  return options.reduce((best, o) => (o.layer.priority > best.layer.priority ? o : best), options.at(-1));
}

export const applyDiscount = (rackPaisa, discountPct) =>
  Math.max(0, rackPaisa - percentOf(rackPaisa, discountPct));

export const discountFromOffer = (rackPaisa, offerPaisa) =>
  rackPaisa > 0 ? Math.round(((rackPaisa - offerPaisa) / rackPaisa) * 1000) / 10 : 0;

/**
 * @typedef {object} StayLine
 * @property {string} roomTypeId
 * @property {string} [roomNumber]
 * @property {number} offerPaisa   per night
 * @property {number} [extraBed]
 */

/**
 * Quote a stay.
 *
 * @param {object} input
 * @param {StayLine[]} input.rooms
 * @param {string} input.checkIn  ISO
 * @param {string} input.checkOut ISO
 * @param {number} input.servicePct
 * @param {number} input.vatPct
 * @param {number} [input.extraBedRatePaisa]
 * @param {boolean} [input.taxExempt]
 */
export function quoteStay(input) {
  const nights = Math.max(1, nightsBetween(input.checkIn, input.checkOut));
  const extraBedRate = input.extraBedRatePaisa ?? 0;

  const lines = input.rooms.map((room) => {
    const roomTotal = (room.offerPaisa || 0) * nights;
    const extraBedTotal = extraBedRate * (room.extraBed || 0) * nights;
    return {
      roomTypeId: room.roomTypeId,
      roomNumber: room.roomNumber,
      offerPaisa: room.offerPaisa || 0,
      nights,
      extraBed: room.extraBed || 0,
      roomTotalPaisa: roomTotal,
      extraBedTotalPaisa: extraBedTotal,
      netPaisa: roomTotal + extraBedTotal
    };
  });

  const netPaisa = sum(lines, (l) => l.netPaisa);
  const servicePaisa = input.taxExempt ? 0 : percentOf(netPaisa, input.servicePct);
  const vatPaisa = input.taxExempt ? 0 : percentOf(netPaisa + servicePaisa, input.vatPct);

  const exactTotal = netPaisa + servicePaisa + vatPaisa;

  // Rounding is a separate, labelled line so the printed lines sum
  // to the printed total and the ledger stays reconcilable.
  const roundingPaisa = input.roundToTaka === false
    ? 0
    : Math.round(exactTotal / 100) * 100 - exactTotal;

  return {
    nights,
    roomCount: lines.length,
    lines,
    netPaisa,
    servicePaisa,
    vatPaisa,
    servicePct: input.servicePct,
    vatPct: input.vatPct,
    exactTotalPaisa: exactTotal,
    roundingPaisa,
    grandTotalPaisa: exactTotal + roundingPaisa
  };
}

/**
 * Tax for a single ad-hoc charge (restaurant, laundry, damage…).
 * Same chain, so a posted charge and a room charge never disagree.
 */
export function quoteCharge({ amountPaisa, servicePct, vatPct, taxable = true, serviceable = true }) {
  const net = amountPaisa;
  const service = taxable && serviceable ? percentOf(net, servicePct) : 0;
  const vat = taxable ? percentOf(net + service, vatPct) : 0;
  return {
    netPaisa: net,
    servicePaisa: service,
    vatPaisa: vat,
    servicePct: serviceable ? servicePct : 0,
    vatPct: taxable ? vatPct : 0,
    totalPaisa: net + service + vat
  };
}

/** One night at a given rate, fully loaded - used for the "per night" hint. */
export function perNightTotal(offerPaisa, servicePct, vatPct) {
  const service = percentOf(offerPaisa, servicePct);
  const vat = percentOf(offerPaisa + service, vatPct);
  return offerPaisa + service + vat;
}


/* ------------------------------------------------------------------ */
/* Discount across room groups                                         */
/* ------------------------------------------------------------------ */

/**
 * A booking can hold several room types at once, so "the rate" is not one
 * number. These work on the WHOLE booking per night, which is what the
 * agent is quoting and what the guest hears:
 *
 *   rack  = Σ (type rack rate × qty)
 *   offer = Σ (group rate      × qty)
 *
 * A discount may be entered as a percentage or as a flat amount off; both
 * resolve to a per-group rate. Percentage applies to each type's own rack
 * rate; a flat amount is shared out in proportion to rack value, so the
 * total reduction is exactly the amount entered and no room ends up
 * subsidising another.
 */
export const DISCOUNT_MODE = Object.freeze({ PERCENT: 'PERCENT', AMOUNT: 'AMOUNT' });

const rackOf = (group, roomTypes) =>
  roomTypes.find((t) => t.id === group.roomTypeId)?.rackPaisa ?? group.ratePaisa ?? 0;

export const rackTotalPerNight = (groups, roomTypes) =>
  groups.reduce((n, g) => n + rackOf(g, roomTypes) * (g.qty || 0), 0);

export const offerTotalPerNight = (groups) =>
  groups.reduce((n, g) => n + (g.ratePaisa || 0) * (g.qty || 0), 0);

/** Percentage implied by a rack/offer pair, to one decimal place. */
export function discountPercentFrom(rackPaisa, offerPaisa) {
  if (!rackPaisa) return 0;
  const pct = ((rackPaisa - offerPaisa) / rackPaisa) * 100;
  return Math.max(0, Math.round(pct * 10) / 10);
}

/**
 * Apply a discount and return NEW groups. Never mutates its input.
 * @param {'PERCENT'|'AMOUNT'} mode
 * @param {number} value  percent (0-100) or paisa off the whole booking
 */
export function applyDiscountToGroups(groups, roomTypes, { mode, value }) {
  const rackTotal = rackTotalPerNight(groups, roomTypes);

  if (mode === DISCOUNT_MODE.PERCENT) {
    const pct = Math.min(100, Math.max(0, Number(value) || 0));
    return groups.map((g) => ({ ...g, ratePaisa: applyDiscount(rackOf(g, roomTypes), pct) }));
  }

  const off = Math.min(rackTotal, Math.max(0, Number(value) || 0));
  if (!rackTotal) return groups.map((g) => ({ ...g }));

  /* Share the reduction by rack value, then push any rounding remainder
     onto the largest line so the totals reconcile to the paisa. */
  const weights = groups.map((g) => rackOf(g, roomTypes) * (g.qty || 0));
  const parts = distributeByWeight(off, weights);

  return groups.map((g, i) => {
    const qty = g.qty || 1;
    const perRoomOff = Math.round(parts[i] / qty);
    return { ...g, ratePaisa: Math.max(0, rackOf(g, roomTypes) - perRoomOff) };
  });
}

function distributeByWeight(total, weights) {
  const sumW = weights.reduce((a, b) => a + b, 0);
  if (!sumW) return weights.map(() => 0);
  const parts = weights.map((w) => Math.floor((total * w) / sumW));
  let remainder = total - parts.reduce((a, b) => a + b, 0);
  let biggest = 0;
  weights.forEach((w, i) => { if (w > weights[biggest]) biggest = i; });
  parts[biggest] += remainder;
  return parts;
}

/** Reset every group to its type's rack rate. */
export const clearDiscount = (groups, roomTypes) =>
  groups.map((g) => ({ ...g, ratePaisa: rackOf(g, roomTypes) }));


/**
 * Set the whole-booking offer total directly, distributing it across groups
 * in proportion to their rack value.
 *
 * This is a manual override, not a discount, so it deliberately allows a
 * figure ABOVE rack - peak-season and event pricing are real, and routing
 * the field through the discount calculation silently clamped them back
 * down to rack.
 */
export function setOfferTotalPerNight(groups, roomTypes, targetPaisa) {
  const target = Math.max(0, Number(targetPaisa) || 0);
  const weights = groups.map((g) => rackOf(g, roomTypes) * (g.qty || 0));
  const totalWeight = weights.reduce((a, b) => a + b, 0);

  if (!totalWeight) {
    // No rack to weight by - split evenly across rooms.
    const rooms = groups.reduce((n, g) => n + (g.qty || 0), 0) || 1;
    const each = Math.round(target / rooms);
    return groups.map((g) => ({ ...g, ratePaisa: each }));
  }

  const parts = distributeByWeight(target, weights);
  return groups.map((g, i) => ({
    ...g,
    ratePaisa: Math.max(0, Math.round(parts[i] / (g.qty || 1)))
  }));
}
