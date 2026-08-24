/* ============================================================
   Data access layer.

   THIS IS THE ONLY FILE THAT KNOWS WHERE DATA COMES FROM.

   Every function is async and returns plain JSON, matching the
   REST contract in the Front Desk build specification. To move
   from demo data to the real server, replace each body with a
   fetch() against the local API — no view code changes.

       GET  /api/v1/rooms/grid?date=
       GET  /api/v1/reservations?…filters
       GET  /api/v1/reservations/{id}
       POST /api/v1/stays/checkin          (Idempotency-Key)
   ============================================================ */

import {
    DEMO_ROOMS, DEMO_RESERVATIONS, ROOM_TYPES, PROPERTY,
    PACKAGES, INCLUSIONS, PAYMENT_METHODS, MOBILE_WALLETS,
    RESERVATION_SOURCES, RESERVATION_STATUSES, COUNTRIES,
    PURPOSES, OCCUPATIONS, CURRENT_USER
} from './seed.js';
import { sleep, todayISO, uid, nightsBetween, addDays } from './utils.js';

/** Simulated round-trip so loading states are exercised in development. */
const LATENCY = 140;

/** Deep clone so callers can never mutate the store by reference. */
const clone = (v) => JSON.parse(JSON.stringify(v));

let rooms = clone(DEMO_ROOMS);
let reservations = clone(DEMO_RESERVATIONS);

/* ---------------------------------------------------- reference data */

export const getReferenceData = async () => {
    await sleep(20);
    return clone({
        property: PROPERTY,
        roomTypes: ROOM_TYPES,
        packages: PACKAGES,
        inclusions: INCLUSIONS,
        paymentMethods: PAYMENT_METHODS,
        mobileWallets: MOBILE_WALLETS,
        sources: RESERVATION_SOURCES,
        statuses: RESERVATION_STATUSES,
        countries: COUNTRIES,
        purposes: PURPOSES,
        occupations: OCCUPATIONS,
        user: CURRENT_USER,
        businessDate: todayISO()
    });
};

/* ---------------------------------------------------- rooms */

/** GET /api/v1/rooms/grid — the whole grid in one call. No N+1. */
export async function getRoomGrid() {
    await sleep(LATENCY);
    const list = clone(rooms);

    const counts = {
        total: list.length,
        occupied: 0, vacantClean: 0, vacantDirty: 0,
        outOfOrder: 0, houseUse: 0, arrivals: 0, departures: 0, unbalanced: 0
    };

    for (const r of list) {
        if (r.occupancy === 'OCCUPIED') {
            counts.occupied++;
            if (r.guest?.departure === todayISO()) counts.departures++;
            if ((r.guest?.balancePaisa || 0) > 600000) counts.unbalanced++;
        } else if (r.occupancy === 'HOUSE_USE') counts.houseUse++;
        else if (r.occupancy === 'OUT_OF_ORDER' || r.occupancy === 'OUT_OF_SERVICE') counts.outOfOrder++;
        else if (r.housekeeping === 'DIRTY') counts.vacantDirty++;
        else counts.vacantClean++;
    }

    counts.arrivals = reservations.filter(
        (x) => x.checkIn === todayISO() && ['Confirmed', 'Confirmation Pending'].includes(x.status)
    ).length;

    counts.occupancyPct = counts.total
        ? Math.round(((counts.occupied + counts.houseUse) / counts.total) * 1000) / 10
        : 0;

    return { rooms: list, counts, businessDate: todayISO() };
}

export async function getAvailableRooms(roomTypeId) {
    await sleep(40);
    return clone(
        rooms.filter(
            (r) =>
                r.occupancy === 'VACANT' &&
                r.housekeeping !== 'DIRTY' &&
                (!roomTypeId || r.roomTypeId === roomTypeId)
        )
    );
}

/* ---------------------------------------------------- reservations */

/**
 * GET /api/v1/reservations
 * @param {object} f  { q, dateBooked, checkIn, checkOut, stayDate,
 *                      statuses[], unitTypes[], sources[], quick }
 */
export async function getReservations(f = {}) {
    await sleep(LATENCY);
    const today = todayISO();
    let list = clone(reservations);

    // Do not show checked in or completed reservations in the reservation list
    list = list.filter((r) => !['In-House', 'Checked Out'].includes(r.status));

    if (f.q) {
        const q = f.q.toLowerCase().trim();
        list = list.filter(
            (r) =>
                r.reservationNo.toLowerCase().includes(q) ||
                `${r.firstName} ${r.lastName}`.toLowerCase().includes(q) ||
                (r.mobile || '').includes(q)
        );
    }
    if (f.checkIn) list = list.filter((r) => r.checkIn === f.checkIn);
    if (f.statuses?.length) list = list.filter((r) => f.statuses.includes(r.status));
    if (f.sources?.length) list = list.filter((r) => f.sources.includes(r.source));

    switch (f.quick) {
        case 'pending':
            list = list.filter((r) => r.checkOut > today && !['Cancelled', 'No Show'].includes(r.status));
            break;
        case 'cancelled':
            list = list.filter((r) => r.status === 'Cancelled');
            break;
        case 'noshow':
            // "no show" could be explicitly set or calculated if they haven't checked in by checkOut date
            list = list.filter((r) => r.status === 'No Show' || (r.checkOut <= today && !['Cancelled'].includes(r.status)));
            break;
        default:
            break;
    }

    return { reservations: list, total: list.length };
}

export async function getReservation(idOrNo) {
    await sleep(60);
    const found = reservations.find((r) => r.id === idOrNo || r.reservationNo === idOrNo);
    return found ? clone(found) : null;
}

export async function countsForQuickFilters() {
    await sleep(20);
    const today = todayISO();
    
    // Base list excludes checked in/out
    const list = reservations.filter((r) => !['In-House', 'Checked Out'].includes(r.status));
    
    return {
        pending: list.filter((r) => r.checkOut > today && !['Cancelled', 'No Show'].includes(r.status)).length,
        cancelled: list.filter((r) => r.status === 'Cancelled').length,
        noshow: list.filter((r) => r.status === 'No Show' || (r.checkOut <= today && !['Cancelled'].includes(r.status))).length
    };
}

/* ---------------------------------------------------- mutations */

/**
 * POST /api/v1/stays/checkin
 * The real endpoint requires an Idempotency-Key header generated once
 * when the form opens — never per attempt. We carry the same field here
 * so the contract is visible in the client from day one.
 */
export async function checkIn(payload) {
    await sleep(320);

    if (!payload.idempotencyKey) {
        const err = new Error('Idempotency-Key is required');
        err.code = 'MISSING_IDEMPOTENCY_KEY';
        throw err;
    }

    const numbers = (payload.rooms || []).map((r) => r.roomNumber).filter(Boolean);
    if (!numbers.length) {
        const err = new Error('At least one room must be assigned');
        err.code = 'NO_ROOM';
        throw err;
    }

    // Stand-in for the PostgreSQL exclusion constraint (SQLSTATE 23P01).
    const taken = numbers.filter((n) => {
        const room = rooms.find((r) => r.number === n);
        return room && room.occupancy !== 'VACANT';
    });
    if (taken.length) {
        const err = new Error(`Room ${taken.join(', ')} was just taken. Choose another room.`);
        err.code = 'ROOM_CONFLICT';
        throw err;
    }

    // success -> update rooms...
const stayId = uid('stay');
const nights = nightsBetween(payload.checkInDate, payload.checkOutDate) || 1;

for (const n of numbers) {
    const room = rooms.find((r) => r.number === n);
    if (!room) continue;
    room.occupancy = 'OCCUPIED';
    room.housekeeping = 'DIRTY';
    room.guest = {
        name: payload.fullName,
        pax: Number(payload.pax || 1),
        arrival: payload.checkInDate,
        departure: payload.checkOutDate,
        balancePaisa: Math.max(0, payload.totals.grandTotalPaisa - payload.totals.paidPaisa),
        groupNo: null,
        noPost: false,
        vip: payload.guestType === 'VIP'
    };
    room.flags = [];
    if (room.guest.departure === todayISO()) room.flags.push('DUE');
    if (room.guest.balancePaisa > 600000) room.flags.push('BAL');
}

if (payload.reservationId) {
    const res = reservations.find((r) => r.id === payload.reservationId);
    if (res) {
        res.status = 'In-House';
        res.roomNumbers = numbers;
    }
} else {
    reservations.unshift({
        id: uid('res'),
        reservationNo: `817${String(Date.now()).slice(-9)}`,
        firstName: (payload.fullName || '').split(' ')[0] || payload.fullName,
        lastName: (payload.fullName || '').split(' ').slice(1).join(' '),
        mobile: payload.mobile,
        email: payload.email,
        country: payload.country,
        dateBooked: todayISO(),
        checkIn: payload.checkInDate,
        checkOut: payload.checkOutDate,
        nights,
        pax: Number(payload.pax || 1),
        child: Number(payload.child || 0),
        roomTypeId: payload.rooms[0]?.roomTypeId,
        roomTypeName: ROOM_TYPES.find((t) => t.id === payload.rooms[0]?.roomTypeId)?.name || '',
        roomCount: numbers.length,
        roomNumbers: numbers,
        rackPaisa: payload.totals.rackPaisa,
        discountPct: payload.discountPct,
        offerPaisa: payload.totals.offerPaisa,
        totalPaisa: payload.totals.grandTotalPaisa,
        advancePaisa: payload.totals.advancePaisa,
        status: 'In-House',
        source: payload.guestType === 'Walk-In' ? 'Walk-In' : 'Phone',
        remarks: payload.remarks || ''
    });
}

return {
    ok: true,
    stayId,
    folioId: uid('folio'),
    roomNumbers: numbers,
    registrationCardQueued: true,
    smsQueued: Boolean(payload.mobile)
};
}

export async function createReservation(payload) {
    await sleep(300);
    const r = clone(payload);
    r.id = uid('res_');
    r.reservationNo = String(Math.floor(Math.random() * 900000) + 100000);
    r.status = 'Confirmed';
    r.dateBooked = todayISO();
    reservations.unshift(r);
    return clone(r);
}

export async function cancelReservation(id) {
    await sleep(200);
    const r = reservations.find((x) => x.id === id);
    if (r) {
        r.status = 'Cancelled';
    }
    return r ? clone(r) : null;
}

/** Development helper — restores the seeded dataset. */
export async function resetDemoData() {
    await sleep(60);
    rooms = clone(DEMO_ROOMS);
    reservations = clone(DEMO_RESERVATIONS);
    return { ok: true };
}

export async function updateHousekeeping(roomNumber, status) {
    await sleep(40);
    const room = rooms.find(r => r.number === roomNumber);
    if (room) {
        room.housekeeping = status;
        return { ok: true, room: clone(room) };
    }
    return { ok: false };
}

export async function releaseRoom(roomNumber) {
    await sleep(40);
    const room = rooms.find(r => r.number === roomNumber);
    if (room) {
        room.occupancy = 'VACANT';
        room.housekeeping = 'CLEAN';
        room.guest = null;
        room.outOfOrderReason = null;
        return { ok: true, room: clone(room) };
    }
    return { ok: false };
}

export async function blockRoom(roomNumber, reason) {
    await sleep(40);
    const room = rooms.find(r => r.number === roomNumber);
    if (room) {
        room.occupancy = 'BLOCKED';
        room.outOfOrderReason = reason;
        return { ok: true, room: clone(room) };
    }
    return { ok: false };
}

