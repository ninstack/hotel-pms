/**
 * domain/pricing.js — rate resolution and the tax chain.
 *
 * THE CHARGE CHAIN (verified against the system being replaced):
 *
 *   net            = offer rate × nights × rooms  (+ extra beds)
 *   service charge = net × service%
 *   VAT            = (net + service charge) × vat%
 *   grand total    = net + service charge + VAT
 *
 * VAT applies to net PLUS service charge — not two percentages added
 * together. TK 1,636 rack bills at TK 2,070 for one night at 10% / 15%.
 * Getting this wrong makes every bill disagree with the old system during
 * parallel running, which staff WILL check.
 *
 * Tax rates are inputs here, resolved by effective date upstream, and
 * snapshotted onto each posting. They are never read live at print time —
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

  // The system being replaced prints whole taka: TK 1,636 ++ shows as
  // TK 2,070, not TK 2,069.54. Rounding is therefore a SEPARATE, labelled
  // line rather than a silent adjustment, so the printed lines still sum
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

/** One night at a given rate, fully loaded — used for the "per night" hint. */
export function perNightTotal(offerPaisa, servicePct, vatPct) {
  const service = percentOf(offerPaisa, servicePct);
  const vat = percentOf(offerPaisa + service, vatPct);
  return offerPaisa + service + vat;
}
