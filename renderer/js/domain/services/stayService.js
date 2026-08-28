/**
 * domain/services/stayService.js
 *
 * Every operation that changes where a guest is or how long they stay.
 * Services own the business rules; repositories only store. Views call
 * services and never touch a repository directly.
 */

import { ok, err, ERROR_CODES, uid, EVENTS } from '../../core/runtime.js';
import { todayISO, nightsBetween, addDays, formatDate, eachDate } from '../../core/dates.js';
import { percentOf, formatMoney } from '../../core/money.js';
import { OCCUPANCY, HOUSEKEEPING, isAssignable, canTransitionHousekeeping } from '../roomStatus.js';
import { quoteStay } from '../pricing.js';
import { POSTING_TYPE } from '../folio.js';

export function createStayService({ data, bus, session, folioService }) {
  const terminal = () => session.user.terminalId;
  const actor = () => session.user.name;

  /* ---------------------------------------------------------------- */
  /* Check-in                                                          */
  /* ---------------------------------------------------------------- */

  /**
   * @param {object} input
   * @param {string} input.idempotencyKey  generated when the form opened
   * @param {{roomTypeId:string, roomNumber:string, offerPaisa:number, extraBed:number}[]} input.rooms
   */
  /**
   * Check in.
   *
   * HOW A GROUP IS ACTUALLY BOOKED
   * ------------------------------
   * A booking of more than one room becomes a GROUP. A group is not a
   * master room - it is a group id shared by several stays, each with its
   * OWN folio. That is what lets the organiser be non-resident, lets one
   * room leave early, and lets charges stay with the room that incurred
   * them while room rent is settled together at check-out.
   *
   *   1 room   → one stay, one folio, no group id
   *   N rooms  → one group id, N stays, N folios, all linked
   *
   * `Consolidate & check out` in Billing then settles them as one payment,
   * split proportionally (see allocateGroupPayment).
   */
  async function checkIn(input) {
    const problems = validateCheckIn(input);
    if (problems.length) return err(ERROR_CODES.VALIDATION, 'Please complete the highlighted fields', problems);

    const numbers = input.rooms.map((r) => r.roomNumber).filter(Boolean);


    const taken = await data.rooms.assertAssignable(numbers);
    if (taken.length) {
      return err(
        ERROR_CODES.ROOM_CONFLICT,
        `Room ${taken.join(', ')} was just taken. Choose another room.`,
        { rooms: taken }
      );
    }

    const businessDate = await data.system.businessDate();
    const property = session.property;

    const quote = quoteStay({
      rooms: input.rooms,
      checkIn: input.checkInDate,
      checkOut: input.checkOutDate,
      servicePct: input.servicePct ?? property.servicePct,
      vatPct: input.vatPct ?? property.vatPct,
      extraBedRatePaisa: property.extraBedRatePaisa
    });

    const isGroup = Boolean(input.groupId) || numbers.length > 1;
    const groupId = isGroup ? (input.groupId || uid('grp')) : null;

    /* One folio per physical room. A single-room stay gets exactly one, so
       the simple case is unchanged; a group gets N linked folios. */
    const created = [];
    for (const line of quote.lines) {
      const folio = await data.folios.create({
        stayId: null,
        groupId,
        roomNumber: line.roomNumber,
        guestName: input.fullName,
        status: 'OPEN',
        cityLedgerAccountId: input.cityLedgerAccountId || null,
        openedAt: businessDate
      });

      const stay = await data.stays.create({
        reservationId: input.reservationId || null,
        folioId: folio.id,
        groupId,
        roomNumbers: [line.roomNumber],
        guestName: input.fullName,
        mobile: input.mobile,
        email: input.email,
        country: input.country,
        nid: input.nid,
        guestType: input.guestType,
        pax: Number(input.pax) || 1,
        child: Number(input.child) || 0,
        extraBed: Number(line.extraBed) || 0,
        arrival: input.checkInDate,
        departure: input.checkOutDate,
        offerPaisa: line.offerPaisa,
        roomTypeId: line.roomTypeId,
        packageId: input.packageId,
        inclusions: input.inclusions || [],
        cityLedgerAccountId: input.cityLedgerAccountId || null,
        noPost: !!input.noPost,
        vip: input.guestType === 'VIP',
        remarks: input.remarks || '',
        status: 'IN_HOUSE'
      }, `${input.idempotencyKey}:${line.roomNumber}`);

      await data.folios.update(folio.id, { stayId: stay.id });
      created.push({ folio, stay, line });
    }

    const primary = created[0];
    const folio = primary.folio;
    const stay = primary.stay;

    // First night posts immediately; night audit posts every night after.
    for (const { folio: f, line } of created) {
      const net = line.offerPaisa;
      const service = percentOf(net, quote.servicePct);
      const vat = percentOf(net + service, quote.vatPct);
      const lines = [
        posting(businessDate, POSTING_TYPE.ROOM, 'Room',
          `Room rent - room ${line.roomNumber}`, net,
          { category: 'Room Rent', chargeCodeId: 'ROOM_RENT', taxRateBp: quote.vatPct * 100 }),
        posting(businessDate, POSTING_TYPE.SERVICE_CHARGE, 'Room',
          `Service charge ${quote.servicePct}%`, service, { category: 'Room Rent' }),
        posting(businessDate, POSTING_TYPE.VAT, 'Room',
          `VAT ${quote.vatPct}% on net + service`, vat,
          { category: 'Room Rent', taxRateBp: quote.vatPct * 100 })
      ];
      if (line.extraBed) {
        lines.push(posting(businessDate, POSTING_TYPE.SERVICE, 'Room',
          `Extra bed × ${line.extraBed}`, property.extraBedRatePaisa * line.extraBed,
          { category: 'Extra Bed', chargeCodeId: 'EXTRA_BED' }));
      }
      await data.folios.addPostings(f.id, lines, `${input.idempotencyKey}:post:${line.roomNumber}`);
    }

    /* Money received at check-in lands on the FIRST folio. Splitting an
       advance across member folios before anyone has spent anything would
       be arbitrary; consolidation at check-out handles the group total. */
    const money = [];
    if (input.advancePaisa > 0) {
      money.push(posting(businessDate, POSTING_TYPE.DEPOSIT_APPLY, 'Payment',
        `Advance applied - ${input.advanceMethod || 'prepaid'}${input.advanceRef ? ` · ${input.advanceRef}` : ''}`,
        -input.advancePaisa));
    }
    if (input.paymentNowPaisa > 0) {
      money.push(posting(businessDate, POSTING_TYPE.PAYMENT, 'Payment',
        `Payment - ${input.paymentMethod}${input.paymentRef ? ` · ${input.paymentRef}` : ''}`,
        -input.paymentNowPaisa));
    }
    if (money.length) {
      await data.folios.addPostings(folio.id, money, `${input.idempotencyKey}:money`);
    }

    // Rooms become occupied and dirty.
    for (const { folio: f, stay: st, line } of created) {
      await data.rooms.update(line.roomNumber, {
        occupancy: OCCUPANCY.OCCUPIED,
        housekeeping: HOUSEKEEPING.DIRTY,
        block: null,
        stayId: st.id,
        stay: {
          stayId: st.id,
          folioId: f.id,
          guestName: input.fullName,
          pax: Number(input.pax) || 1,
          arrival: input.checkInDate,
          departure: input.checkOutDate,
          groupId,
          noPost: !!input.noPost,
          vip: input.guestType === 'VIP',
          extraBed: Number(line.extraBed) || 0,
          balancePaisa: 0
        }
      });
    }

    if (input.reservationId) {
      await data.reservations.update(input.reservationId, {
        status: 'In-House',
        roomNumbers: numbers
      }, `${input.idempotencyKey}:res`);
    }

    bus.emit(EVENTS.STAY_CHECKED_IN, { stayId: stay.id, roomNumbers: numbers, groupId });
    bus.emit(EVENTS.ROOM_CHANGED, { roomNumbers: numbers });
    bus.emit(EVENTS.DATA_INVALIDATED, {});

    return ok({
      stay: { ...stay, roomNumbers: numbers },
      folio,
      groupId,
      folios: created.map((c) => c.folio),
      stays: created.map((c) => c.stay),
      roomNumbers: numbers,
      quote
    });
  }

  function validateCheckIn(input) {
    const problems = [];
    if (!input.fullName?.trim()) problems.push({ field: 'fullName', message: 'Guest name is required' });
    if (!input.mobile?.trim()) problems.push({ field: 'mobile', message: 'Mobile number is required' });
    if (!input.nid?.trim()) problems.push({ field: 'nid', message: 'NID or passport is required' });
    if (nightsBetween(input.checkInDate, input.checkOutDate) < 1) {
      problems.push({ field: 'checkOutDate', message: 'Check-out must be after check-in' });
    }
    if (!input.rooms?.some((r) => r.roomNumber)) {
      problems.push({ field: 'rooms', message: 'Assign at least one room' });
    }
    return problems;
  }

  const posting = (businessDate, postingType, department, description, amountPaisa, extra = {}) => ({
    businessDate,
    postedAt: new Date().toISOString(),
    postingType,
    department,
    description,
    amountPaisa,
    postedBy: actor(),
    terminalId: terminal(),
    sourceModule: 'frontdesk',
    ...extra
  });

  /* ---------------------------------------------------------------- */
  /* Room move                                                         */
  /* ---------------------------------------------------------------- */

  /**
   * Charges follow the GUEST, not the room, so the folio is untouched.
   * The old assignment closes and a new one opens - nothing is mutated.
   */
  /**
   * Move a guest to another room.
   *
   * Charges follow the GUEST, so the folio is never rebuilt - the old
   * assignment closes and a new one opens. Two things that were wrong
   * before and are now enforced:
   *
   *  · the target must be free for the REST OF THE STAY, not merely free
   *    tonight, or the move silently steals a room someone else has booked;
   *  · a move between room types re-prices from the next night, and the
   *    stay's room type is updated - leaving it stale meant the folio kept
   *    billing the old type indefinitely.
   */
  async function moveRoom({ stayId, fromRoom, toRoom, reason, keepRate = true, newOfferPaisa, idempotencyKey }) {
    if (!reason?.trim()) return err(ERROR_CODES.VALIDATION, 'A reason is required for a room move');

    const stay = await data.stays.get(stayId);
    if (!stay) return err(ERROR_CODES.NOT_FOUND, 'Stay not found');

    const taken = await data.rooms.assertAssignable([toRoom]);
    if (taken.length) return err(ERROR_CODES.ROOM_CONFLICT, `Room ${toRoom} is not available.`);

    // Free tonight is not enough - it must be free until the guest leaves.
    const businessDate = await data.system.businessDate();
    const conflicts = await findConflicts([toRoom], businessDate, stay.departure);
    if (conflicts.length) {
      return err(
        ERROR_CODES.ROOM_CONFLICT,
        `Room ${toRoom} is already reserved before ${formatDate(stay.departure)} - ${conflicts.map((c) => `${c.reservationNo} from ${formatDate(c.checkIn)}`).join(', ')}.`,
        { conflicts }
      );
    }

    const source = await data.rooms.get(fromRoom);
    const target = await data.rooms.get(toRoom);
    const typeChanged = target.roomTypeId !== stay.roomTypeId;
    const nextRate = keepRate ? stay.offerPaisa : (newOfferPaisa ?? target.rackPaisa);

    await data.rooms.update(fromRoom, {
      occupancy: OCCUPANCY.VACANT,
      housekeeping: HOUSEKEEPING.DIRTY,
      stay: null,
      stayId: null
    });
    await data.rooms.update(toRoom, {
      occupancy: OCCUPANCY.OCCUPIED,
      housekeeping: HOUSEKEEPING.DIRTY,
      block: null,
      stayId: stay.id,
      stay: { ...source.stay, balancePaisa: source.stay?.balancePaisa || 0 }
    });

    const nextRooms = stay.roomNumbers.map((n) => (n === fromRoom ? toRoom : n));
    await data.stays.update(stayId, {
      roomNumbers: nextRooms,
      // Keeping the old type here is what made the price "not change".
      roomTypeId: target.roomTypeId,
      offerPaisa: nextRate
    }, idempotencyKey);

    await data.folios.update(stay.folioId, { roomNumber: nextRooms[0] });

    const rateDelta = nextRate - stay.offerPaisa;
    
    // If the room was moved on a night that has already been posted (e.g. check-in day),
    // we must post an adjustment so the current night reflects the new rate.
    // (Night Audit ignores the arrival date, so the current night will never be corrected).
    if (rateDelta !== 0 && businessDate === stay.arrival) {
      const property = session.property;
      const service = percentOf(rateDelta, property.servicePct);
      const vat = percentOf(rateDelta + service, property.vatPct);
      
      const lines = [
        posting(businessDate, POSTING_TYPE.ROOM, 'Room',
          `Room rate adjustment (Moved ${fromRoom} → ${toRoom})`, rateDelta,
          { category: 'Room Rent', chargeCodeId: 'ROOM_RENT', taxRateBp: property.vatPct * 100 })
      ];
      if (service) {
        lines.push(posting(businessDate, POSTING_TYPE.SERVICE_CHARGE, 'Room',
          `Service charge adjustment`, service, { category: 'Room Rent' }));
      }
      if (vat) {
        lines.push(posting(businessDate, POSTING_TYPE.VAT, 'Room',
          `VAT adjustment`, vat, { category: 'Room Rent', taxRateBp: property.vatPct * 100 }));
      }
      await data.folios.addPostings(stay.folioId, lines, `${idempotencyKey}:adjust`);
    }

    await folioService.appendNote(stay.folioId,
      `Moved from room ${fromRoom} to ${toRoom}${typeChanged ? ` (${source.roomTypeName} → ${target.roomTypeName})` : ''}` +
      `${rateDelta ? `, rate ${rateDelta > 0 ? 'increased' : 'reduced'} to ${formatMoney(nextRate)}${businessDate === stay.arrival ? ' effective immediately' : ' from the next night'}` : ', rate unchanged'} - ${reason}`);

    bus.emit(EVENTS.STAY_MOVED, { stayId, fromRoom, toRoom });
    bus.emit(EVENTS.ROOM_CHANGED, { roomNumbers: [fromRoom, toRoom] });
    bus.emit(EVENTS.DATA_INVALIDATED, {});

    return ok({
      stayId, fromRoom, toRoom, typeChanged,
      rateChanged: rateDelta !== 0,
      newOfferPaisa: nextRate,
      rateDeltaPaisa: rateDelta
    });
  }

  /* ---------------------------------------------------------------- */
  /* Extend stay                                                       */
  /* ---------------------------------------------------------------- */

  async function previewExtension({ stayId, newCheckOut }) {
    const stay = await data.stays.get(stayId);
    if (!stay) return err(ERROR_CODES.NOT_FOUND, 'Stay not found');
    if (newCheckOut <= stay.departure) {
      return err(ERROR_CODES.VALIDATION, 'The new date must be later than the current departure');
    }

    const extraNights = nightsBetween(stay.departure, newCheckOut);
    const property = session.property;
    const net = stay.offerPaisa * extraNights * stay.roomNumbers.length;
    const service = percentOf(net, property.servicePct);
    const vat = percentOf(net + service, property.vatPct);

    // Would the room already be promised to someone else?
    const conflicts = await findConflicts(stay.roomNumbers, stay.departure, newCheckOut);

    return ok({
      extraNights,
      netPaisa: net,
      servicePaisa: service,
      vatPaisa: vat,
      totalPaisa: net + service + vat,
      conflicts
    });
  }

  async function findConflicts(roomNumbers, fromISO, toISO) {
    const upcoming = await data.reservations.list({ statuses: ['Confirmed', 'Confirmation Pending'] });
    return upcoming.filter(
      (r) =>
        r.roomNumbers?.some((n) => roomNumbers.includes(n)) &&
        r.checkIn < toISO &&
        fromISO < r.checkOut
    );
  }

  /**
   * Extend a stay.
   *
   * The extra nights are POSTED IMMEDIATELY rather than left for night
   * audit. Otherwise the agent extends a stay, the folio total does not
   * move, and the guest is quoted one figure at the desk and billed another
   * the next morning. Night audit's duplicate guard (see auditService)
   * ignores any date that already carries a room posting, so nothing is
   * charged twice.
   */
  async function extendStay({ stayId, newCheckOut, idempotencyKey }) {
    const preview = await previewExtension({ stayId, newCheckOut });
    if (!preview.ok) return preview;
    if (preview.value.conflicts.length) {
      return err(ERROR_CODES.ROOM_CONFLICT,
        'This room is already promised to another reservation for those dates.',
        { conflicts: preview.value.conflicts });
    }

    const stay = await data.stays.get(stayId);
    const property = session.property;
    const oldCheckOut = stay.departure;

    await data.stays.update(stayId, { departure: newCheckOut }, idempotencyKey);

    for (const number of stay.roomNumbers) {
      const room = await data.rooms.get(number);
      if (room?.stay) await data.rooms.update(number, { stay: { ...room.stay, departure: newCheckOut } });
    }
    if (stay.reservationId) {
      await data.reservations.update(stay.reservationId,
        { checkOut: newCheckOut, nights: nightsBetween(stay.arrival, newCheckOut) },
        `${idempotencyKey}:res`);
    }

    // One set of room postings per added night, per room.
    const existing = await data.folios.postings(stay.folioId);
    const lines = [];
    for (const night of eachDate(oldCheckOut, newCheckOut)) {
      const already = existing.some(
        (p) => p.postingType === POSTING_TYPE.ROOM && p.businessDate === night
      );
      if (already) continue;

      for (const number of stay.roomNumbers) {
        const net = stay.offerPaisa;
        const service = percentOf(net, property.servicePct);
        const vat = percentOf(net + service, property.vatPct);

        lines.push(posting(night, POSTING_TYPE.ROOM, 'Room',
          `Room rent - room ${number} (extension)`, net,
          { category: 'Room Rent', chargeCodeId: 'ROOM_RENT', taxRateBp: property.vatPct * 100 }));
        lines.push(posting(night, POSTING_TYPE.SERVICE_CHARGE, 'Room',
          `Service charge ${property.servicePct}%`, service, { category: 'Room Rent' }));
        lines.push(posting(night, POSTING_TYPE.VAT, 'Room',
          `VAT ${property.vatPct}% on net + service`, vat,
          { category: 'Room Rent', taxRateBp: property.vatPct * 100 }));
      }
    }

    let postedPaisa = 0;
    if (lines.length) {
      await data.folios.addPostings(stay.folioId, lines, `${idempotencyKey}:extend`);
      postedPaisa = lines.reduce((n, l) => n + l.amountPaisa, 0);
      await folioService.syncRoomBalance({ id: stay.folioId, roomNumber: stay.roomNumbers[0] });
    }

    await folioService.appendNote(stay.folioId,
      `Stay extended to ${formatDate(newCheckOut)} (+${preview.value.extraNights} night${preview.value.extraNights === 1 ? '' : 's'})`);

    bus.emit(EVENTS.STAY_EXTENDED, { stayId, newCheckOut });
    bus.emit(EVENTS.FOLIO_CHANGED, { folioId: stay.folioId });
    bus.emit(EVENTS.DATA_INVALIDATED, {});
    return ok({ stayId, newCheckOut, postedPaisa, ...preview.value });
  }

  /* ---------------------------------------------------------------- */
  /* Blocks and room status                                            */
  /* ---------------------------------------------------------------- */

  async function blockRoom({ roomNumber, reason, reservedFor, untilDate }) {
    if (!reason) return err(ERROR_CODES.VALIDATION, 'Select a reason for the block');
    const room = await data.rooms.get(roomNumber);
    if (!room) return err(ERROR_CODES.NOT_FOUND, `Room ${roomNumber} not found`);
    if (room.occupancy === OCCUPANCY.OCCUPIED) {
      return err(ERROR_CODES.PRECONDITION, 'An occupied room cannot be blocked.');
    }

    await data.rooms.update(roomNumber, {
      block: { active: true, reason, reservedFor: reservedFor || null, untilDate: untilDate || null, blockedBy: actor() }
    });
    bus.emit(EVENTS.ROOM_CHANGED, { roomNumbers: [roomNumber] });
    bus.emit(EVENTS.DATA_INVALIDATED, {});
    return ok({ roomNumber });
  }

  /** Out of Order leaves sellable inventory; Out of Service does not. */
  async function setOutOfOrder({ roomNumber, mode, reason }) {
    const room = await data.rooms.get(roomNumber);
    if (!room) return err(ERROR_CODES.NOT_FOUND, `Room ${roomNumber} not found`);
    if (room.occupancy === OCCUPANCY.OCCUPIED) {
      return err(ERROR_CODES.PRECONDITION, 'An occupied room cannot be taken out of order.');
    }
    await data.rooms.update(roomNumber, {
      occupancy: mode === 'OOO' ? OCCUPANCY.OUT_OF_ORDER : OCCUPANCY.OUT_OF_SERVICE,
      statusReason: reason || null,
      block: null
    });
    bus.emit(EVENTS.ROOM_CHANGED, { roomNumbers: [roomNumber] });
    bus.emit(EVENTS.DATA_INVALIDATED, {});
    return ok({ roomNumber });
  }

  async function releaseRoom(roomNumber) {
    const room = await data.rooms.get(roomNumber);
    if (!room) return err(ERROR_CODES.NOT_FOUND, `Room ${roomNumber} not found`);
    await data.rooms.update(roomNumber, {
      occupancy: OCCUPANCY.VACANT,
      block: null,
      statusReason: null,
      housekeeping: room.housekeeping === HOUSEKEEPING.CLEAN ? HOUSEKEEPING.CLEAN : HOUSEKEEPING.DIRTY
    });
    bus.emit(EVENTS.ROOM_CHANGED, { roomNumbers: [roomNumber] });
    bus.emit(EVENTS.DATA_INVALIDATED, {});
    return ok({ roomNumber });
  }

  async function setHousekeeping(roomNumber, next) {
    const room = await data.rooms.get(roomNumber);
    if (!room) return err(ERROR_CODES.NOT_FOUND, `Room ${roomNumber} not found`);
    if (!canTransitionHousekeeping(room.housekeeping, next)) {
      return err(ERROR_CODES.PRECONDITION,
        `${room.housekeeping} cannot move directly to ${next}.`);
    }
    await data.rooms.update(roomNumber, { housekeeping: next });
    bus.emit(EVENTS.ROOM_CHANGED, { roomNumbers: [roomNumber] });
    bus.emit(EVENTS.DATA_INVALIDATED, {});
    return ok({ roomNumber, housekeeping: next });
  }

  /* ---------------------------------------------------------------- */
  /* Groups                                                            */
  /* ---------------------------------------------------------------- */

  /**
   * A group owns a set of member stays, each with its OWN folio. There is
   * no "master room" - the group is an account-level concept, so the
   * organiser need not be resident and any member can leave early.
   */
  async function addRoomToGroup({ groupId, roomNumber, roomTypeId, offerPaisa, extraBed, guestName, idempotencyKey }) {
    const members = await data.stays.list({ groupId, status: 'IN_HOUSE' });
    if (!members.length) return err(ERROR_CODES.NOT_FOUND, 'Group has no active rooms');

    const anchor = members[0];

    const businessDate = await data.system.businessDate();

    // A group whose anchor leaves today has no nights left to sell.
    if (anchor.departure <= businessDate) {
      return err(ERROR_CODES.PRECONDITION,
        `Group ${groupId} departs on ${formatDate(anchor.departure)} - extend the stay before adding a room.`);
    }

    // Free tonight is not enough - the room must be free for the whole stay.
    const clashes = await findConflicts([roomNumber], businessDate, anchor.departure);
    if (clashes.length) {
      return err(ERROR_CODES.ROOM_CONFLICT,
        `Room ${roomNumber} is reserved before ${formatDate(anchor.departure)} - ${clashes.map((c) => c.reservationNo).join(', ')}.`,
        { conflicts: clashes });
    }

    return checkIn({
      idempotencyKey,
      reservationId: null,
      groupId,
      fullName: guestName || anchor.guestName,
      mobile: anchor.mobile || '-',
      nid: anchor.nid || '-',
      country: anchor.country,
      guestType: anchor.guestType,
      // Business date, not the wall clock - the two differ before night audit.
      checkInDate: businessDate,
      checkOutDate: anchor.departure,
      pax: 1,
      child: 0,
      rooms: [{ roomTypeId, roomNumber, offerPaisa, extraBed: extraBed || 0 }],
      cityLedgerAccountId: anchor.cityLedgerAccountId,
      servicePct: session.property.servicePct,
      vatPct: session.property.vatPct
    });
  }

  /** Read a full stay. Views must not reach into the repository directly. */
  const getStay = (stayId) => data.stays.get(stayId);

  async function listGroupMembers(groupId) {
    const stays = await data.stays.list({ groupId });
    return stays;
  }

  return {
    getStay,
    checkIn,
    moveRoom,
    previewExtension,
    extendStay,
    blockRoom,
    setOutOfOrder,
    releaseRoom,
    setHousekeeping,
    addRoomToGroup,
    listGroupMembers,
    findConflicts
  };
}
