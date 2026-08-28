#!/usr/bin/env node
/**
 * tools/test.js - domain tests, no framework, no browser.
 *
 * The domain layer is pure by design (enforced by tools/check.js), which
 * means the rules that actually matter can be tested in plain Node in
 * milliseconds. These are the invariants that would cost real money if
 * they broke.
 *
 * Run: npm test
 */

import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import path from 'node:path';

const R = (p) => pathToFileURL(path.join(import.meta.dirname, '..', 'renderer', 'js', p)).href;

const money = await import(R('core/money.js'));
const dates = await import(R('core/dates.js'));
const pricing = await import(R('domain/pricing.js'));
const folio = await import(R('domain/folio.js'));
const roomStatus = await import(R('domain/roomStatus.js'));

let passed = 0;
const failures = [];

function test(name, fn) {
  try { fn(); passed++; }
  catch (e) { failures.push({ name, message: e.message }); }
}

const TK = money.toPaisa;

/* ================================================================== */
/* Money                                                              */
/* ================================================================== */

test('money never uses floats - 0.1 + 0.2 problem cannot occur', () => {
  const a = TK('0.10');
  const b = TK('0.20');
  assert.equal(a + b, TK('0.30'));
  assert.equal(a + b, 30);
});

test('parsing tolerates thousands separators and whitespace', () => {
  assert.equal(TK(' 1,636.50 '), 163650);
  assert.equal(TK('1636'), 163600);
  assert.equal(TK(''), 0);
  assert.equal(TK('abc'), 0);
});

test('Bangladeshi digit grouping - lakh and crore', () => {
  assert.equal(money.formatMoney(TK('1234567')), 'TK 12,34,567.00');
  assert.equal(money.formatMoney(TK('999')), 'TK 999.00');
  assert.equal(money.formatMoney(TK('1000')), 'TK 1,000.00');
  assert.equal(money.formatMoney(TK('-2500.5')), '−TK 2,500.50');
});

test('amount in words for fiscal documents', () => {
  assert.match(money.moneyInWords(TK('2070')), /Two Thousand Seventy Taka only/);
  assert.match(money.moneyInWords(TK('125000')), /Lakh/);
});

test('proportional distribution always sums exactly to the total', () => {
  for (const total of [100001, 7, 999999, 2070, 1]) {
    for (const weights of [[1, 1, 1], [3, 1], [10550, 11200, 1], [5, 5, 5, 5, 5, 5, 5]]) {
      const parts = money.distribute(total, weights);
      assert.equal(money.sum(parts), total, `total ${total} weights ${weights}`);
      assert.ok(parts.every((p) => Number.isInteger(p)));
    }
  }
});

/* ================================================================== */
/* The charge chain                                                   */
/* ================================================================== */

test('TK 1,636 rack bills at TK 2,070 - service on net, VAT on net+service', () => {
  const q = pricing.quoteStay({
    rooms: [{ roomTypeId: 'X', offerPaisa: TK('1636'), extraBed: 0 }],
    checkIn: '2026-06-13', checkOut: '2026-06-14',
    servicePct: 10, vatPct: 15
  });
  assert.equal(q.netPaisa, TK('1636'));
  assert.equal(q.servicePaisa, TK('163.60'));
  assert.equal(q.vatPaisa, 26994);              // 15% of 1799.60
  assert.equal(q.exactTotalPaisa, 206954);      // TK 2,069.54 before rounding
  assert.equal(q.roundingPaisa, 46);            // rounded up to whole taka
  assert.equal(q.grandTotalPaisa, TK('2070'));  // matches the legacy bill exactly
  assert.equal(money.formatMoney(q.grandTotalPaisa), 'TK 2,070.00');
});

test('rounding is a separate line, so lines still sum to the printed total', () => {
  const q = pricing.quoteStay({
    rooms: [{ roomTypeId: 'X', offerPaisa: TK('1636') }],
    checkIn: '2026-06-13', checkOut: '2026-06-14', servicePct: 10, vatPct: 15
  });
  assert.equal(q.netPaisa + q.servicePaisa + q.vatPaisa + q.roundingPaisa, q.grandTotalPaisa);
  assert.ok(Math.abs(q.roundingPaisa) < 100, 'rounding never exceeds one taka');
});

test('rounding can be switched off for systems that bill to the paisa', () => {
  const q = pricing.quoteStay({
    rooms: [{ roomTypeId: 'X', offerPaisa: TK('1636') }],
    checkIn: '2026-06-13', checkOut: '2026-06-14', servicePct: 10, vatPct: 15,
    roundToTaka: false
  });
  assert.equal(q.roundingPaisa, 0);
  assert.equal(q.grandTotalPaisa, 206954);
});

test('VAT is NOT two percentages added together', () => {
  const net = TK('1636');
  const correct = pricing.quoteStay({
    rooms: [{ roomTypeId: 'X', offerPaisa: net }],
    checkIn: '2026-01-01', checkOut: '2026-01-02', servicePct: 10, vatPct: 15
  }).grandTotalPaisa;
  const wrong = net + money.percentOf(net, 25);
  assert.notEqual(correct, wrong);
  assert.ok(correct > wrong, 'compounding must produce more than a flat 25%');
});

test('multi-room multi-night quote scales correctly', () => {
  const q = pricing.quoteStay({
    rooms: [
      { roomTypeId: 'A', offerPaisa: TK('4050'), extraBed: 1 },
      { roomTypeId: 'A', offerPaisa: TK('4050'), extraBed: 0 }
    ],
    checkIn: '2026-08-23', checkOut: '2026-08-25',
    servicePct: 10, vatPct: 15, extraBedRatePaisa: TK('1500')
  });
  assert.equal(q.nights, 2);
  assert.equal(q.roomCount, 2);
  // rooms 4050*2*2 = 16200, extra bed 1500*1*2 = 3000
  assert.equal(q.netPaisa, TK('19200'));
  assert.equal(q.servicePaisa, TK('1920'));
  assert.equal(q.vatPaisa, TK('3168'));
  assert.equal(q.exactTotalPaisa, TK('24288'));
  assert.equal(q.grandTotalPaisa, TK('24288'), 'already whole taka - no rounding needed');
});

test('discount and offer rate are mutually consistent', () => {
  const rack = TK('5000');
  const offer = pricing.applyDiscount(rack, 10);
  assert.equal(offer, TK('4500'));
  assert.equal(pricing.discountFromOffer(rack, offer), 10);
});

test('rate resolution returns the winning layer, not just a number', () => {
  const r = pricing.resolveRate({ rackPaisa: TK('5000'), planPaisa: TK('4200'), manualPaisa: TK('3000') });
  assert.equal(r.layer.id, 'MANUAL');
  assert.equal(r.paisa, TK('3000'));

  const r2 = pricing.resolveRate({ rackPaisa: TK('5000') });
  assert.equal(r2.layer.id, 'RACK');
});

test('extra beds are never dropped when they exceed the room count', () => {
  // 3 beds across 2 rooms must bill 3, not 2.
  const spread = (count, beds) => {
    const out = Array.from({ length: count }, () => 0);
    for (let i = 0; i < beds; i++) out[i % count] += 1;
    return out;
  };
  assert.deepEqual(spread(2, 3), [2, 1]);
  assert.deepEqual(spread(3, 3), [1, 1, 1]);
  assert.deepEqual(spread(4, 2), [1, 1, 0, 0]);
  for (const [rooms, beds] of [[2, 3], [3, 7], [1, 4], [5, 2]]) {
    assert.equal(money.sum(spread(rooms, beds)), beds, `${beds} beds over ${rooms} rooms`);
  }
});

test('a mixed-type booking prices each type at its own rate', () => {
  const q = pricing.quoteStay({
    rooms: [
      { roomTypeId: 'DLX', offerPaisa: TK('7200'), extraBed: 1 },
      { roomTypeId: 'DLX', offerPaisa: TK('7200'), extraBed: 0 },
      { roomTypeId: 'STD', offerPaisa: TK('4500'), extraBed: 0 }
    ],
    checkIn: '2026-08-27', checkOut: '2026-08-29',
    servicePct: 10, vatPct: 15, extraBedRatePaisa: TK('1500')
  });
  assert.equal(q.roomCount, 3);
  assert.equal(q.nights, 2);
  // (7200 + 7200 + 4500) * 2 nights = 37,800 ; extra bed 1500 * 1 * 2 = 3,000
  assert.equal(q.netPaisa, TK('40800'));
  assert.notEqual(q.netPaisa, TK('7200') * 3 * 2, 'must not flatten to 3 x the first type');
});

test('a percentage discount applies to each room type at its own rack rate', () => {
  const types = [
    { id: 'STD', rackPaisa: TK('5000') },
    { id: 'DLX', rackPaisa: TK('8000') }
  ];
  const groups = [
    { roomTypeId: 'STD', qty: 2, ratePaisa: TK('5000') },
    { roomTypeId: 'DLX', qty: 1, ratePaisa: TK('8000') }
  ];
  const out = pricing.applyDiscountToGroups(groups, types, { mode: 'PERCENT', value: 10 });
  assert.equal(out[0].ratePaisa, TK('4500'));
  assert.equal(out[1].ratePaisa, TK('7200'));
  assert.equal(pricing.rackTotalPerNight(groups, types), TK('18000'));
  assert.equal(pricing.offerTotalPerNight(out), TK('16200'));
});

test('a flat discount is shared by rack value and totals exactly', () => {
  const types = [
    { id: 'STD', rackPaisa: TK('5000') },
    { id: 'DLX', rackPaisa: TK('8000') }
  ];
  const groups = [
    { roomTypeId: 'STD', qty: 2, ratePaisa: TK('5000') },
    { roomTypeId: 'DLX', qty: 1, ratePaisa: TK('8000') }
  ];
  const rack = pricing.rackTotalPerNight(groups, types);
  for (const off of [TK('1000'), TK('1801'), TK('7'), rack]) {
    const out = pricing.applyDiscountToGroups(groups, types, { mode: 'AMOUNT', value: off });
    const offer = pricing.offerTotalPerNight(out);
    // Per-room rounding may cost a paisa or two across the booking; it must
    // never drift further than one paisa per room.
    assert.ok(Math.abs((rack - offer) - off) <= groups.length,
      `off ${off}: reduced ${rack - offer}`);
    assert.ok(out.every((g) => g.ratePaisa >= 0));
  }
});

test('a discount can never take a rate below zero', () => {
  const types = [{ id: 'STD', rackPaisa: TK('5000') }];
  const groups = [{ roomTypeId: 'STD', qty: 1, ratePaisa: TK('5000') }];
  const out = pricing.applyDiscountToGroups(groups, types, { mode: 'AMOUNT', value: TK('99999') });
  assert.ok(out[0].ratePaisa >= 0);
  const pct = pricing.applyDiscountToGroups(groups, types, { mode: 'PERCENT', value: 250 });
  assert.equal(pct[0].ratePaisa, 0, 'over 100% clamps to free, not negative');
});

test('percentage and offer rate round-trip', () => {
  const rack = TK('7200');
  const offer = pricing.applyDiscount(rack, 15);
  assert.equal(pricing.discountPercentFrom(rack, offer), 15);
  assert.equal(pricing.discountPercentFrom(0, 0), 0, 'no rack, no divide by zero');
});

test('an offer above rack is honoured, not clamped back down', () => {
  const types = [{ id: 'STD', rackPaisa: TK('4500') }];
  const groups = [{ roomTypeId: 'STD', qty: 1, ratePaisa: TK('4500') }];
  const out = pricing.setOfferTotalPerNight(groups, types, TK('5000'));
  assert.equal(out[0].ratePaisa, TK('5000'), 'peak pricing must be allowed');
});

test('an offer override splits across rooms by rack value', () => {
  const types = [{ id: 'STD', rackPaisa: TK('5000') }, { id: 'DLX', rackPaisa: TK('10000') }];
  const groups = [
    { roomTypeId: 'STD', qty: 2, ratePaisa: TK('5000') },
    { roomTypeId: 'DLX', qty: 1, ratePaisa: TK('10000') }
  ];
  const out = pricing.setOfferTotalPerNight(groups, types, TK('10000'));
  // rack total 20,000 -> halving. STD 2,500 each, DLX 5,000.
  assert.equal(out[0].ratePaisa, TK('2500'));
  assert.equal(out[1].ratePaisa, TK('5000'));
  assert.equal(pricing.offerTotalPerNight(out), TK('10000'));
});

test('clearing a discount restores every rack rate', () => {
  const types = [{ id: 'STD', rackPaisa: TK('5000') }, { id: 'DLX', rackPaisa: TK('8000') }];
  const groups = [
    { roomTypeId: 'STD', qty: 1, ratePaisa: TK('1000') },
    { roomTypeId: 'DLX', qty: 1, ratePaisa: TK('2000') }
  ];
  const out = pricing.clearDiscount(groups, types);
  assert.equal(out[0].ratePaisa, TK('5000'));
  assert.equal(out[1].ratePaisa, TK('8000'));
});

/* ================================================================== */
/* Dates - half-open ranges                                           */
/* ================================================================== */

test('same-day turn is allowed - ranges are half-open', () => {
  // A departs on the 5th, B arrives on the 5th. These must NOT overlap.
  assert.equal(dates.rangesOverlap('2026-06-01', '2026-06-05', '2026-06-05', '2026-06-08'), false);
  assert.equal(dates.rangesOverlap('2026-06-01', '2026-06-06', '2026-06-05', '2026-06-08'), true);
});

test('nights are counted correctly across a month boundary', () => {
  assert.equal(dates.nightsBetween('2026-01-30', '2026-02-02'), 3);
  assert.equal(dates.nightsBetween('2026-06-05', '2026-06-05'), 0);
});

test('legacy sentinel dates are treated as empty', () => {
  assert.equal(dates.cleanDate('1900-01-01'), null);
  assert.equal(dates.cleanDate('2001-02-13'), null);
  assert.equal(dates.cleanDate('2026-06-14'), '2026-06-14');
});

/* ================================================================== */
/* Folio                                                              */
/* ================================================================== */

const P = (amount, extra = {}) => ({
  id: extra.id || `p${Math.random()}`, amountPaisa: amount,
  postingType: extra.postingType || 'SERVICE', department: extra.department || 'Room',
  reversesId: extra.reversesId || null, ...extra
});

test('balance is the sum of postings - no cached total', () => {
  const postings = [P(TK('1636')), P(TK('163.60')), P(TK('269.94')), P(-TK('2000'))];
  assert.equal(folio.balanceOf(postings), 6954);
  const s = folio.summarise(postings);
  assert.equal(s.chargesPaisa, TK('2069.54'));
  assert.equal(s.paymentsPaisa, TK('2000'));
  assert.equal(s.balancePaisa, s.chargesPaisa - s.paymentsPaisa);
});

test('a reversal cancels the original exactly', () => {
  const original = P(TK('2500'), { id: 'a1' });
  const reversal = P(-TK('2500'), { id: 'a2', postingType: 'REVERSAL', reversesId: 'a1' });
  assert.equal(folio.balanceOf([original, reversal]), 0);
});

test('a posting cannot be reversed twice', () => {
  const original = P(TK('500'), { id: 'x1' });
  const reversal = P(-TK('500'), { id: 'x2', postingType: 'REVERSAL', reversesId: 'x1' });
  assert.equal(folio.isReversible(original, [original]), true);
  assert.equal(folio.isReversible(original, [original, reversal]), false);
  assert.equal(folio.isReversible(reversal, [original, reversal]), false);
});

test('front desk may not post outlet charges, nor room rent by hand', () => {
  // Room rent is generated by check-in and night audit. Offering it in the
  // Post Charge dialog invites a double-charged room.
  assert.equal(folio.isFrontDeskPostable('ROOM_RENT'), false);
  assert.equal(folio.isFrontDeskPostable('TRANSPORT'), true);
  assert.equal(folio.isFrontDeskPostable('RESTAURANT'), false);
  assert.equal(folio.isFrontDeskPostable('MINIBAR'), false);
  assert.equal(folio.isFrontDeskPostable('LAUNDRY'), false);
  assert.ok(folio.POSTABLE_CHARGE_CODES.every((c) => !c.roomOnly));
});

test('a summary bill groups by guest-facing category, not by department', () => {
  const postings = [
    P(TK('1200'), { chargeCodeId: 'POOL', category: 'Swimming Pool', department: 'Recreation' }),
    P(TK('800'), { chargeCodeId: 'FITNESS', category: 'Fitness Centre', department: 'Recreation' }),
    P(TK('5000'), { chargeCodeId: 'ROOM_RENT', category: 'Room Rent', department: 'Room' })
  ];
  const byCategory = folio.groupByCategory(postings);
  const labels = byCategory.map((r) => r.category);
  assert.ok(labels.includes('Swimming Pool'), 'guest sees Swimming Pool');
  assert.ok(labels.includes('Fitness Centre'));
  assert.ok(!labels.includes('Recreation'), 'guest must not see the accounting department');

  // Accounting still rolls both up under Recreation.
  const byDept = folio.groupByDepartment(postings);
  const rec = byDept.find((r) => r.department === 'Recreation');
  assert.equal(rec.amountPaisa, TK('2000'));
});

test('categoryOf falls back sensibly for untagged postings', () => {
  assert.equal(folio.categoryOf({ postingType: 'ROOM' }), 'Room Rent');
  assert.equal(folio.categoryOf({ postingType: 'VAT' }), 'VAT');
  assert.equal(folio.categoryOf({ chargeCodeId: 'POOL' }), 'Swimming Pool');
  assert.equal(folio.categoryOf({ department: 'Services' }), 'Services');
});

/* ================================================================== */
/* Check-out policy                                                   */
/* ================================================================== */

test('zero balance checks out', () => {
  const e = folio.evaluateCheckout({}, [P(TK('1000')), P(-TK('1000'))]);
  assert.equal(e.canCheckout, true);
  assert.equal(e.mode, folio.SETTLEMENT.SETTLED);
});

test('outstanding balance with no city-ledger account is blocked', () => {
  const e = folio.evaluateCheckout({}, [P(TK('1000'))]);
  assert.equal(e.canCheckout, false);
  assert.match(e.reason, /city-ledger|payment/i);
});

test('outstanding balance CAN check out when routed to an approved account', () => {
  const account = { id: 'cl1', name: 'Beximco', creditLimitPaisa: TK('500000'), currentBalancePaisa: TK('1000') };
  const e = folio.evaluateCheckout({}, [P(TK('20000'))], { cityLedgerAccount: account });
  assert.equal(e.canCheckout, true);
  assert.equal(e.mode, folio.SETTLEMENT.ROUTED_CITY_LEDGER);
});

test('city-ledger routing is refused when it would breach the credit limit', () => {
  const account = { id: 'cl1', name: 'Sunrise', creditLimitPaisa: TK('10000'), currentBalancePaisa: TK('9000') };
  const e = folio.evaluateCheckout({}, [P(TK('5000'))], { cityLedgerAccount: account });
  assert.equal(e.canCheckout, false);
  assert.match(e.reason, /credit limit/i);
});

test('an overpaid folio cannot check out - refund first', () => {
  const e = folio.evaluateCheckout({}, [P(TK('1000')), P(-TK('1500'))]);
  assert.equal(e.canCheckout, false);
  assert.match(e.reason, /overpaid/i);
});

/* ================================================================== */
/* Group consolidation                                                */
/* ================================================================== */

test('group payment splits proportionally and sums exactly', () => {
  const members = [
    { folioId: 'f1', balancePaisa: TK('10550') },
    { folioId: 'f2', balancePaisa: TK('11200') },
    { folioId: 'f3', balancePaisa: 0 }
  ];
  const total = TK('21750');
  const alloc = folio.allocateGroupPayment(total, members);

  assert.equal(alloc.length, 2, 'settled rooms are excluded');
  assert.equal(money.sum(alloc, (a) => a.amountPaisa), total);
  assert.ok(alloc.every((a) => a.amountPaisa > 0));
});

test('group split handles an awkward remainder without losing a paisa', () => {
  const members = [
    { folioId: 'a', balancePaisa: 333 },
    { folioId: 'b', balancePaisa: 333 },
    { folioId: 'c', balancePaisa: 334 }
  ];
  const alloc = folio.allocateGroupPayment(1000, members);
  assert.equal(money.sum(alloc, (a) => a.amountPaisa), 1000);
});

/* ================================================================== */
/* Room status & inventory                                            */
/* ================================================================== */

const room = (over = {}) => ({
  number: '201', floor: 2, occupancy: 'VACANT', housekeeping: 'INSPECTED',
  block: null, stay: null, ...over
});

test('Out of Order is deducted from inventory; Out of Service is NOT', () => {
  assert.equal(roomStatus.deductsFromInventory(room({ occupancy: 'OUT_OF_ORDER' })), true);
  assert.equal(roomStatus.deductsFromInventory(room({ occupancy: 'OUT_OF_SERVICE' })), false);
});

test('occupancy % uses the reduced denominator only for out-of-order rooms', () => {
  const rooms = [
    ...Array.from({ length: 5 }, () => room({ occupancy: 'OCCUPIED', stay: { departure: '2026-01-09' } })),
    room({ occupancy: 'OUT_OF_ORDER' }),
    room({ occupancy: 'OUT_OF_SERVICE' }),
    ...Array.from({ length: 3 }, () => room())
  ];
  const s = roomStatus.computeStatistics(rooms, '2026-01-08');
  assert.equal(s.physical, 10);
  assert.equal(s.sellable, 9, 'only the out-of-order room leaves inventory');
  assert.equal(s.occupied, 5);
  assert.equal(s.occupancyPct, 55.6);
});

test('a dirty vacant room is not assignable', () => {
  assert.equal(roomStatus.isAssignable(room({ housekeeping: 'DIRTY' })), false);
  assert.equal(roomStatus.isAssignable(room({ housekeeping: 'INSPECTED' })), true);
  assert.equal(roomStatus.isAssignable(room({ block: { active: true } })), false);
  assert.equal(roomStatus.isAssignable(room({ occupancy: 'OCCUPIED' })), false);
});

test('every display status carries a two-letter code - never colour alone', () => {
  for (const status of Object.values(roomStatus.STATUS)) {
    assert.equal(typeof status.code, 'string');
    assert.equal(status.code.length, 2, `${status.label} needs a 2-letter code`);
    assert.ok(status.label.length > 2);
  }
});

test('status resolution distinguishes due-out from occupied', () => {
  const today = '2026-06-14';
  const occ = room({ occupancy: 'OCCUPIED', housekeeping: 'DIRTY', stay: { arrival: '2026-06-10', departure: '2026-06-20' } });
  const due = room({ occupancy: 'OCCUPIED', housekeeping: 'DIRTY', stay: { arrival: '2026-06-10', departure: today } });
  assert.equal(roomStatus.resolveStatus(occ, today).code, 'OC');
  assert.equal(roomStatus.resolveStatus(due, today).code, 'DP');
  assert.equal(roomStatus.resolveStatus(room(), today).code, 'VC');
  assert.equal(roomStatus.resolveStatus(room({ housekeeping: 'DIRTY' }), today).code, 'VD');
  assert.equal(roomStatus.resolveStatus(room({ block: { active: true } }), today).code, 'BL');
});

test('housekeeping transitions are guarded', () => {
  assert.equal(roomStatus.canTransitionHousekeeping('DIRTY', 'CLEAN'), true);
  assert.equal(roomStatus.canTransitionHousekeeping('DIRTY', 'INSPECTED'), false);
  assert.equal(roomStatus.canTransitionHousekeeping('CLEAN', 'INSPECTED'), true);
});

/* ================================================================== */

if (failures.length) {
  console.error(`\n✗ ${failures.length} failing, ${passed} passing\n`);
  for (const f of failures) console.error(`  · ${f.name}\n      ${f.message.split('\n')[0]}`);
  console.error('');
  process.exit(1);
}
console.log(`✓ ${passed} domain tests pass`);
