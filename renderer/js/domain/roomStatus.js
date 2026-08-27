/**
 * domain/roomStatus.js — room state as pure functions.
 *
 * Room state is TWO orthogonal axes plus derived day-flags. It is never a
 * single enum, because one value cannot express "occupied and already
 * inspected" or "vacant, dirty, and an arrival is due at 14:00".
 *
 *   occupancy     VACANT · OCCUPIED · HOUSE_USE · OUT_OF_ORDER · OUT_OF_SERVICE
 *   housekeeping  CLEAN · DIRTY · CLEANING · INSPECTED · DND
 *   blocked       a held assignment for a future arrival (independent flag)
 *
 * Presentation (a two-letter code + colour) is derived, never stored.
 */

import { withinStay } from '../core/dates.js';

export const OCCUPANCY = Object.freeze({
  VACANT: 'VACANT',
  OCCUPIED: 'OCCUPIED',
  HOUSE_USE: 'HOUSE_USE',
  OUT_OF_ORDER: 'OUT_OF_ORDER',
  OUT_OF_SERVICE: 'OUT_OF_SERVICE'
});

export const HOUSEKEEPING = Object.freeze({
  CLEAN: 'CLEAN',
  DIRTY: 'DIRTY',
  CLEANING: 'CLEANING',
  INSPECTED: 'INSPECTED',
  DND: 'DND'
});

/**
 * Display statuses. Every one carries a two-letter CODE as well as a colour,
 * so the grid stays readable in greyscale and for the roughly 1 in 12 men
 * with a colour-vision deficiency (WCAG 2.2 SC 1.4.1).
 */
export const STATUS = Object.freeze({
  OC: { code: 'OC', label: 'Occupied',         tone: 'oc' },
  IN: { code: 'IN', label: 'Checked in today', tone: 'in' },
  DP: { code: 'DP', label: 'Due out today',    tone: 'dp' },
  AR: { code: 'AR', label: 'Arrival expected', tone: 'ar' },
  VC: { code: 'VC', label: 'Vacant clean',     tone: 'vc' },
  VD: { code: 'VD', label: 'Vacant dirty',     tone: 'vd' },
  BL: { code: 'BL', label: 'Blocked / held',   tone: 'bl' },
  OO: { code: 'OO', label: 'Out of order',     tone: 'oo' },
  OS: { code: 'OS', label: 'Out of service',   tone: 'os' },
  HU: { code: 'HU', label: 'House use',        tone: 'hu' },
  DN: { code: 'DN', label: 'Do not disturb',   tone: 'dn' }
});

/**
 * Resolve the display status for a room on a business date.
 * @param {object} room
 * @param {string} businessDate ISO
 * @param {{arrivalRoomNumbers?: Set<string>}} [ctx]
 */
export function resolveStatus(room, businessDate, ctx = {}) {
  if (room.occupancy === OCCUPANCY.OUT_OF_ORDER) return STATUS.OO;
  if (room.occupancy === OCCUPANCY.OUT_OF_SERVICE) return STATUS.OS;
  if (room.occupancy === OCCUPANCY.HOUSE_USE) return STATUS.HU;

  if (room.occupancy === OCCUPANCY.OCCUPIED) {
    if (room.housekeeping === HOUSEKEEPING.DND) return STATUS.DN;
    if (room.stay?.departure === businessDate) return STATUS.DP;
    if (room.stay?.arrival === businessDate) return STATUS.IN;
    return STATUS.OC;
  }

  if (room.block?.active) return STATUS.BL;
  if (ctx.arrivalRoomNumbers?.has(room.number)) return STATUS.AR;

  return room.housekeeping === HOUSEKEEPING.DIRTY || room.housekeeping === HOUSEKEEPING.CLEANING
    ? STATUS.VD
    : STATUS.VC;
}

/* ------------------------------------------------------------------ */
/* Inventory rules                                                     */
/* ------------------------------------------------------------------ */

/**
 * Out of Order is DEDUCTED from sellable inventory — the hotel is
 * temporarily smaller, and occupancy % and RevPAR are computed on the
 * reduced denominator.
 *
 * Out of Service is NOT deducted — the room simply cannot be assigned
 * right now. It stays in the denominator.
 *
 * Collapsing these two into one "grey / unavailable" status silently
 * corrupts every occupancy and RevPAR figure the owner sees.
 */
export const deductsFromInventory = (room) => room.occupancy === OCCUPANCY.OUT_OF_ORDER;

export const isAssignable = (room) =>
  room.occupancy === OCCUPANCY.VACANT &&
  !room.block?.active &&
  room.housekeeping !== HOUSEKEEPING.DIRTY &&
  room.housekeeping !== HOUSEKEEPING.CLEANING;

/** Vacant but not yet released by housekeeping — sellable only with an override. */
export const isVacantUnclean = (room) =>
  room.occupancy === OCCUPANCY.VACANT &&
  (room.housekeeping === HOUSEKEEPING.DIRTY || room.housekeeping === HOUSEKEEPING.CLEANING);

/**
 * Property statistics.
 * @param {object[]} rooms
 * @param {string} businessDate
 * @param {{arrivals?: number, departures?: number}} [extra]
 */
export function computeStatistics(rooms, businessDate, extra = {}) {
  const physical = rooms.length;
  let outOfOrder = 0;
  let outOfService = 0;
  let occupied = 0;
  let houseUse = 0;
  let vacantClean = 0;
  let vacantDirty = 0;
  let blocked = 0;
  let dueOut = 0;

  for (const room of rooms) {
    switch (room.occupancy) {
      case OCCUPANCY.OUT_OF_ORDER: outOfOrder++; break;
      case OCCUPANCY.OUT_OF_SERVICE: outOfService++; break;
      case OCCUPANCY.HOUSE_USE: houseUse++; break;
      case OCCUPANCY.OCCUPIED:
        occupied++;
        if (room.stay?.departure === businessDate) dueOut++;
        break;
      default:
        if (room.block?.active) blocked++;
        else if (isVacantUnclean(room)) vacantDirty++;
        else vacantClean++;
    }
  }

  // Sellable inventory excludes only Out of Order (USALI treatment).
  const sellable = physical - outOfOrder;
  const occupancyPct = sellable > 0 ? Math.round(((occupied + houseUse) / sellable) * 1000) / 10 : 0;

  return {
    physical,
    sellable,
    occupied,
    houseUse,
    vacantClean,
    vacantDirty,
    blocked,
    outOfOrder,
    outOfService,
    dueOut,
    occupancyPct,
    arrivals: extra.arrivals ?? 0,
    departures: extra.departures ?? dueOut
  };
}

/* ------------------------------------------------------------------ */
/* Flags shown on the tile                                             */
/* ------------------------------------------------------------------ */

export const FLAG = Object.freeze({
  DUE: { code: 'DUE', label: 'Due out today', tone: 'warn' },
  GRP: { code: 'GRP', label: 'Group member', tone: 'info' },
  NP:  { code: 'NP',  label: 'No post — charges blocked', tone: 'danger' },
  BAL: { code: 'BAL', label: 'Balance needs attention', tone: 'danger' },
  VIP: { code: 'VIP', label: 'VIP guest', tone: 'accent' },
  XB:  { code: 'XB',  label: 'Extra bed', tone: 'muted' }
});

const BALANCE_ALERT_PAISA = 600000; // TK 6,000

export function deriveFlags(room, businessDate) {
  const flags = [];
  if (room.occupancy !== OCCUPANCY.OCCUPIED) return flags;
  if (room.stay?.departure === businessDate) flags.push(FLAG.DUE);
  if (room.stay?.groupId) flags.push(FLAG.GRP);
  if (room.stay?.noPost) flags.push(FLAG.NP);
  if (room.stay?.vip) flags.push(FLAG.VIP);
  if ((room.stay?.balancePaisa || 0) > BALANCE_ALERT_PAISA) flags.push(FLAG.BAL);
  if (room.stay?.extraBed) flags.push(FLAG.XB);
  return flags;
}

/** Legal housekeeping transitions the front desk may perform. */
export const HOUSEKEEPING_TRANSITIONS = Object.freeze({
  [HOUSEKEEPING.DIRTY]: [HOUSEKEEPING.CLEANING, HOUSEKEEPING.CLEAN],
  [HOUSEKEEPING.CLEANING]: [HOUSEKEEPING.CLEAN, HOUSEKEEPING.DIRTY],
  [HOUSEKEEPING.CLEAN]: [HOUSEKEEPING.INSPECTED, HOUSEKEEPING.DIRTY],
  [HOUSEKEEPING.INSPECTED]: [HOUSEKEEPING.DIRTY],
  [HOUSEKEEPING.DND]: [HOUSEKEEPING.DIRTY, HOUSEKEEPING.CLEAN]
});

export const canTransitionHousekeeping = (from, to) =>
  (HOUSEKEEPING_TRANSITIONS[from] || []).includes(to);
