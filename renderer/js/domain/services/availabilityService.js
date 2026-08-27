/**
 * domain/services/availabilityService.js
 *
 * "Do I have a room?" — asked at the counter, on the phone, and by every
 * walk-in. Answers it three ways:
 *
 *   · byRoomType   a date × room-type grid of how many rooms are free
 *   · forRoom      one room's schedule over a period
 *   · searchRoom   find a room by number and say what it is doing
 *
 * Availability counts BOTH in-house stays and confirmed reservations that
 * overlap the date, and excludes out-of-order rooms and active blocks —
 * anything else quietly oversells.
 */

import { ok, err, ERROR_CODES } from '../../core/runtime.js';
import { eachDate, withinStay, nightsBetween, addDays, formatDate } from '../../core/dates.js';
import { OCCUPANCY, isAssignable } from '../roomStatus.js';

const BLOCKING_RESERVATION_STATUSES = ['Confirmed', 'Confirmation Pending', 'In-House'];

export function createAvailabilityService({ data, session }) {
  /**
   * @param {{from:string, to:string, roomTypeIds?:string[]}} range
   */
  async function byRoomType({ from, to, roomTypeIds } = {}) {
    const businessDate = await data.system.businessDate();
    const start = from || businessDate;
    const end = to && to > start ? to : addDays(start, 7);

    const [rooms, reservations, stays] = await Promise.all([
      data.rooms.list(),
      data.reservations.list(),
      data.stays.list({ status: 'IN_HOUSE' })
    ]);

    const types = session.reference.roomTypes.filter(
      (t) => !roomTypeIds?.length || roomTypeIds.includes(t.id)
    );
    const dates = eachDate(start, addDays(end, 1));

    // Physical inventory per type, minus permanently unavailable rooms.
    const inventory = new Map();
    for (const type of types) {
      const ofType = rooms.filter((r) => r.roomTypeId === type.id);
      inventory.set(type.id, {
        physical: ofType.length,
        // Out of order leaves sellable inventory; out of service does not.
        outOfOrder: ofType.filter((r) => r.occupancy === OCCUPANCY.OUT_OF_ORDER).length,
        outOfService: ofType.filter((r) => r.occupancy === OCCUPANCY.OUT_OF_SERVICE).length,
        blocked: ofType.filter((r) => r.block?.active).length
      });
    }

    const rows = types.map((type) => {
      const inv = inventory.get(type.id);
      const sellable = inv.physical - inv.outOfOrder;

      const cells = dates.map((date) => {
        let sold = 0;

        for (const stay of stays) {
          if (stay.roomTypeId !== type.id) continue;
          if (withinStay(date, stay.arrival, stay.departure)) sold += stay.roomNumbers.length;
        }
        for (const res of reservations) {
          if (res.roomTypeId !== type.id) continue;
          if (res.status === 'In-House') continue; // already counted as a stay
          if (!BLOCKING_RESERVATION_STATUSES.includes(res.status)) continue;
          if (withinStay(date, res.checkIn, res.checkOut)) sold += res.roomCount || 1;
        }

        const unavailable = date === businessDate ? inv.outOfService + inv.blocked : inv.blocked;
        const free = Math.max(0, sellable - sold - unavailable);
        const level = free === 0 ? 'full' : free <= Math.max(1, Math.round(sellable * 0.2)) ? 'tight' : 'free';

        return { date, sellable, sold, free, level };
      });

      return { roomType: type, inventory: inv, cells };
    });

    const totals = dates.map((date, i) => ({
      date,
      free: rows.reduce((n, r) => n + r.cells[i].free, 0),
      sellable: rows.reduce((n, r) => n + r.cells[i].sellable, 0)
    }));

    return { from: start, to: end, dates, rows, totals };
  }

  /** Is a specific set of dates bookable for a room type and quantity? */
  async function canAccommodate({ roomTypeId, from, to, quantity = 1 }) {
    const grid = await byRoomType({ from, to: addDays(to, -1), roomTypeIds: [roomTypeId] });
    const row = grid.rows[0];
    if (!row) return { available: false, shortfallOn: [], minFree: 0 };

    const shortfall = row.cells.filter((c) => c.free < quantity);
    return {
      available: shortfall.length === 0,
      minFree: Math.min(...row.cells.map((c) => c.free)),
      shortfallOn: shortfall.map((c) => c.date)
    };
  }

  /** One room's schedule: who is in it now, and what is booked into it. */
  async function forRoom(roomNumber, { from, to } = {}) {
    const businessDate = await data.system.businessDate();
    const room = await data.rooms.get(roomNumber);
    if (!room) return err(ERROR_CODES.NOT_FOUND, `Room ${roomNumber} does not exist`);

    const start = from || businessDate;
    const end = to && to > start ? to : addDays(start, 30);

    const [stays, reservations] = await Promise.all([
      data.stays.list(),
      data.reservations.list()
    ]);

    const occupancies = stays
      .filter((s) => s.roomNumbers.includes(roomNumber) && s.departure > start && s.arrival < end)
      .map((s) => ({
        kind: s.status === 'IN_HOUSE' ? 'In house' : 'Past stay',
        guestName: s.guestName,
        from: s.arrival,
        to: s.departure,
        stayId: s.id,
        folioId: s.folioId
      }));

    const booked = reservations
      .filter((r) => r.roomNumbers?.includes(roomNumber)
        && BLOCKING_RESERVATION_STATUSES.includes(r.status)
        && r.status !== 'In-House'
        && r.checkOut > start && r.checkIn < end)
      .map((r) => ({
        kind: 'Reserved',
        guestName: `${r.firstName} ${r.lastName}`,
        from: r.checkIn,
        to: r.checkOut,
        reservationNo: r.reservationNo,
        reservationId: r.id
      }));

    const events = [...occupancies, ...booked].sort((a, b) => a.from.localeCompare(b.from));

    return ok({
      room,
      businessDate,
      from: start,
      to: end,
      events,
      isFreeNow: isAssignable(room),
      nextFreeDate: nextFree(events, start)
    });
  }

  function nextFree(events, from) {
    let cursor = from;
    const sorted = [...events].sort((a, b) => a.from.localeCompare(b.from));
    for (const e of sorted) {
      if (e.to <= cursor) continue;
      if (e.from > cursor) return cursor;
      cursor = e.to;
    }
    return cursor;
  }

  /** Free-text search across room numbers and guest names. */
  async function search(query) {
    const q = String(query || '').trim().toLowerCase();
    if (!q) return { rooms: [], stays: [] };

    const [rooms, stays] = await Promise.all([
      data.rooms.list(),
      data.stays.list({ status: 'IN_HOUSE' })
    ]);

    return {
      rooms: rooms.filter((r) => r.number.toLowerCase().includes(q)),
      stays: stays.filter(
        (s) => (s.guestName || '').toLowerCase().includes(q) || s.roomNumbers.some((n) => n.includes(q))
      )
    };
  }

  return { byRoomType, canAccommodate, forRoom, search };
}
