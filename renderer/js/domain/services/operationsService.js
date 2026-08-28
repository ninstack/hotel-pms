/**
 * domain/services/operationsService.js
 *
 * Reservations, the dashboard read model, night audit and reports.
 * Grouped because they are all read-heavy orchestration over the same
 * repositories; each is a distinct object with a single responsibility.
 */

import { ok, err, ERROR_CODES, EVENTS } from '../../core/runtime.js';
import { todayISO, addDays, nightsBetween, withinStay, formatDate } from '../../core/dates.js';
import { percentOf, sum } from '../../core/money.js';
import { computeStatistics, resolveStatus, deriveFlags, OCCUPANCY, HOUSEKEEPING, isAssignable } from '../roomStatus.js';
import { quoteStay, applyDiscount } from '../pricing.js';
import { POSTING_TYPE, balanceOf, summarise } from '../folio.js';

/* ================================================================== */
/* Reservations                                                        */
/* ================================================================== */

export function createReservationService({ data, bus, session }) {
    async function search(filters = {}) {
        const today = await data.system.businessDate();
        let list = await data.reservations.list(filters);

        list = list.filter((r) => !['In-House', 'Checked Out'].includes(r.status));

        switch (filters.quick) {
            case 'arrivals':
                list = list.filter((r) => r.checkIn === today);
                break;
            case 'tomorrow':
                list = list.filter((r) => r.checkIn === addDays(today, 1));
                break;
            case 'pending':
                list = list.filter((r) => ['Confirmed', 'Confirmation Pending'].includes(r.status));
                break;
            case 'cancelled':
                list = list.filter((r) => r.status === 'Cancelled');
                break;
            case 'noshow':
                list = list.filter((r) => r.status === 'No Show');
                break;
            default:
                break;
        }
        return list;
    }

    async function counts() {
        const today = await data.system.businessDate();
        let all = await data.reservations.list();

        all = all.filter((r) => !['In-House', 'Checked Out'].includes(r.status));

        return {
            all: all.length,
            staying: all.filter((r) => withinStay(today, r.checkIn, r.checkOut)).length,
            arrivals: all.filter((r) => r.checkIn === today).length,
            tomorrow: all.filter((r) => r.checkIn === addDays(today, 1)).length,
            pending: all.filter((r) => ['Confirmed', 'Confirmation Pending'].includes(r.status)).length,
            cancelled: all.filter((r) => r.status === 'Cancelled').length,
            noshow: all.filter((r) => r.status === 'No Show').length
        };
    }

    const get = (idOrNo) => data.reservations.get(idOrNo);

    function validate(input) {
        const problems = [];
        if (!input.firstName?.trim()) problems.push({ field: 'firstName', message: 'First name is required' });
        if (!input.mobile?.trim()) problems.push({ field: 'mobile', message: 'Mobile number is required' });

        const hasType = input.roomTypeId || input.roomGroups?.some((g) => g.roomTypeId);
        if (!hasType) problems.push({ field: 'roomTypeId', message: 'Choose a room type' });

        if (nightsBetween(input.checkIn, input.checkOut) < 1) {
            problems.push({ field: 'checkOut', message: 'Check-out must be after check-in' });
        }

        const roomTotal = input.roomGroups?.length
            ? input.roomGroups.reduce((n, g) => n + (g.qty || 0), 0)
            : input.roomCount;
        if (!roomTotal || roomTotal < 1) problems.push({ field: 'roomCount', message: 'At least one room' });

        for (const g of input.roomGroups || []) {
            if ((g.roomNumbers?.length || 0) > (g.qty || 0)) {
                problems.push({ field: 'rooms', message: 'More rooms assigned than the quantity booked' });
                break;
            }
        }
        return problems;
    }

    /**
     * Price a booking from its room GROUPS when present, so two Deluxe plus
     * one Standard is quoted correctly instead of being flattened into
     * "3 x the first room type".
     */
    function quoteFor(input) {
        const property = session.property;
        const groups = input.roomGroups?.length
            ? input.roomGroups
            : [{
                roomTypeId: input.roomTypeId,
                qty: input.roomCount || 1,
                ratePaisa: applyDiscount(input.rackPaisa, input.discountPct || 0),
                extraBeds: input.extraBed || 0
            }];

        // Extra beds spread round-robin so the total billed always equals
        // the total entered: 3 beds over 2 rooms is 2 + 1, never 1 + 1.
        const rooms = groups.flatMap((g) => {
            const count = Math.max(1, g.qty || 1);
            const beds = Array.from({ length: count }, () => 0);
            for (let i = 0; i < (g.extraBeds || 0); i++) beds[i % count] += 1;
            return beds.map((extraBed) => ({
                roomTypeId: g.roomTypeId,
                offerPaisa: g.ratePaisa,
                extraBed
            }));
        });

        return quoteStay({
            rooms,
            checkIn: input.checkIn,
            checkOut: input.checkOut,
            servicePct: property.servicePct,
            vatPct: property.vatPct,
            extraBedRatePaisa: property.extraBedRatePaisa
        });
    }

    /** Room numbers held by a booking, from groups or the flat list. */
    const heldRooms = (input) => (input.roomNumbers?.length
        ? input.roomNumbers
        : (input.roomGroups || []).flatMap((g) => g.roomNumbers || []));

    async function create(input) {
        const problems = validate(input);
        if (problems.length) return err(ERROR_CODES.VALIDATION, 'Please complete the highlighted fields', problems);

        const quote = quoteFor(input);
        const record = await data.reservations.create({
            ...input,
            nights: quote.nights,
            offerPaisa: input.roomGroups?.[0]?.ratePaisa ?? applyDiscount(input.rackPaisa, input.discountPct || 0),
            totalPaisa: quote.grandTotalPaisa,
            roomCount: quote.roomCount,
            roomNumbers: heldRooms(input),
            dateBooked: await data.system.businessDate(),
            status: input.status || (input.advancePaisa > 0 ? 'Confirmed' : 'Confirmation Pending')
        }, input.idempotencyKey);

        bus.emit(EVENTS.RESERVATION_CHANGED, { id: record.id });
        bus.emit(EVENTS.DATA_INVALIDATED, {});
        return ok(record);
    }

    async function modify(id, input) {
        const problems = validate(input);
        if (problems.length) return err(ERROR_CODES.VALIDATION, 'Please complete the highlighted fields', problems);

        const quote = quoteFor(input);
        const record = await data.reservations.update(id, {
            ...input,
            nights: quote.nights,
            offerPaisa: input.roomGroups?.[0]?.ratePaisa ?? applyDiscount(input.rackPaisa, input.discountPct || 0),
            totalPaisa: quote.grandTotalPaisa,
            roomCount: quote.roomCount,
            roomNumbers: heldRooms(input)
        }, input.idempotencyKey);

        bus.emit(EVENTS.RESERVATION_CHANGED, { id });
        bus.emit(EVENTS.DATA_INVALIDATED, {});
        return ok(record);
    }

    async function cancel(id, reason) {
        if (!reason?.trim()) return err(ERROR_CODES.VALIDATION, 'A cancellation reason is required');
        const reservation = await data.reservations.get(id);
        if (!reservation) return err(ERROR_CODES.NOT_FOUND, 'Reservation not found');
        if (reservation.status === 'In-House') {
            return err(ERROR_CODES.PRECONDITION, 'An in-house reservation cannot be cancelled. Check the guest out instead.');
        }

        await data.reservations.update(id, {
            status: 'Cancelled',
            cancelledAt: await data.system.businessDate(),
            cancelReason: reason
        });
        bus.emit(EVENTS.RESERVATION_CHANGED, { id });
        bus.emit(EVENTS.DATA_INVALIDATED, {});
        return ok({ id });
    }

    async function markNoShow(id, reason) {
        const reservation = await data.reservations.get(id);
        if (!reservation) return err(ERROR_CODES.NOT_FOUND, 'Reservation not found');
        await data.reservations.update(id, {
            status: 'No Show',
            noShowReason: reason || null,
            noShowAt: await data.system.businessDate()
        });
        bus.emit(EVENTS.RESERVATION_CHANGED, { id });
        bus.emit(EVENTS.DATA_INVALIDATED, {});
        return ok({ id });
    }

    return { search, counts, get, create, modify, cancel, markNoShow, validate };
}

/* ================================================================== */
/* Dashboard read model                                                */
/* ================================================================== */

export function createDashboardService({ data }) {
    /** The whole grid in one pass - no N+1, no per-tile query. */
    async function getGrid() {
        const businessDate = await data.system.businessDate();
        const [rooms, reservations] = await Promise.all([
            data.rooms.list(),
            data.reservations.list()
        ]);

        const arrivalsToday = reservations.filter(
            (r) => r.checkIn === businessDate && ['Confirmed', 'Confirmation Pending'].includes(r.status)
        );
        const arrivalRoomNumbers = new Set(arrivalsToday.flatMap((r) => r.roomNumbers || []));

        const decorated = rooms.map((room) => {
            const arr = arrivalsToday.find((r) => r.roomNumbers?.includes(room.number));
            return {
                ...room,
                status: resolveStatus(room, businessDate, { arrivalRoomNumbers }),
                flags: deriveFlags(room, businessDate),
                arrivalReservation: arr || null
            };
        });

        const stats = computeStatistics(rooms, businessDate, {
            arrivals: arrivalsToday.length,
            departures: rooms.filter((r) => r.stay?.departure === businessDate).length
        });

        return {
            businessDate,
            rooms: decorated,
            stats,
            unassignedArrivals: arrivalsToday.filter((r) => !r.roomNumbers?.length)
        };
    }

    async function availableRooms(roomTypeId) {
        const rooms = await data.rooms.list();
        return rooms.filter((r) => isAssignable(r) && (!roomTypeId || r.roomTypeId === roomTypeId));
    }

    return { getGrid, availableRooms };
}

/* ================================================================== */
/* Front desk operations hub                                           */
/* ================================================================== */

export function createFrontDeskService({ data }) {
    async function arrivals() {
        const businessDate = await data.system.businessDate();
        const list = await data.reservations.list();
        return list.filter(
            (r) => r.checkIn === businessDate && ['Confirmed', 'Confirmation Pending'].includes(r.status)
        );
    }

    /**
     * Everything leaving today - INCLUDING rooms already checked out.
     *
     * Dropping departed stays off the list is why a completed check-out
     * appears to "disappear": the desk has no way to confirm it happened or
     * to reprint the final bill. They stay for the business day, marked.
     */
    async function departures() {
        const businessDate = await data.system.businessDate();
        const stays = await data.stays.list();
        const due = stays.filter(
            (s) => s.departure === businessDate
                || (s.status === 'CHECKED_OUT' && s.checkedOutAt === businessDate)
        );
        return decorateWithBalance(due);
    }

    async function inHouse() {
        const stays = await data.stays.list({ status: 'IN_HOUSE' });
        return decorateWithBalance(stays);
    }

    async function decorateWithBalance(stays) {
        const folioIds = stays.map((s) => s.folioId).filter(Boolean);
        if (!folioIds.length) return stays.map((s) => ({ ...s, balancePaisa: 0, chargesPaisa: 0, paymentsPaisa: 0 }));

        const postings = await data.folios.postingsForFolios(folioIds);
        const businessDate = await data.system.businessDate();

        return stays.map((s) => {
            const own = postings.filter((p) => p.folioId === s.folioId);
            return {
                ...s,
                ...summarise(own),
                nightsRemaining: Math.max(0, nightsBetween(businessDate, s.departure))
            };
        });
    }

    return { arrivals, departures, inHouse };
}

/* ================================================================== */
/* Night audit                                                         */
/* ================================================================== */

export function createNightAuditService({ data, bus, session, folioService }) {
    /**
     * Pre-flight assertions. Every one that fails names the problem and where
     * to fix it - the system being replaced offers a password box and a
     * button, so you find out afterwards.
     */
    async function preflight() {
        const businessDate = await data.system.businessDate();
        const [reservations, stays] = await Promise.all([
            data.reservations.list(),
            data.stays.list({ status: 'IN_HOUSE' })
        ]);

        const pendingArrivals = reservations.filter(
            (r) => r.checkIn === businessDate && ['Confirmed', 'Confirmation Pending'].includes(r.status)
        );
        const overdueDepartures = stays.filter((s) => s.departure <= businessDate);

        const folioIds = stays.map((s) => s.folioId).filter(Boolean);
        const postings = folioIds.length ? await data.folios.postingsForFolios(folioIds) : [];
        const unbalanced = stays
            .map((s) => ({ stay: s, balance: balanceOf(postings.filter((p) => p.folioId === s.folioId)) }))
            .filter((x) => x.balance < 0);

        const checks = [
            {
                id: 'date', level: 'pass',
                title: 'Business date',
                detail: formatDate(businessDate),
                blocking: false
            },
            {
                id: 'arrivals',
                level: pendingArrivals.length ? 'warn' : 'pass',
                title: 'Arrivals not checked in',
                detail: pendingArrivals.length
                    ? `${pendingArrivals.length} will be marked No Show`
                    : 'None outstanding',
                blocking: false,
                payload: pendingArrivals
            },
            {
                id: 'departures',
                level: overdueDepartures.length ? 'fail' : 'pass',
                title: 'Departures not checked out',
                detail: overdueDepartures.length
                    ? `${overdueDepartures.length} room${overdueDepartures.length === 1 ? '' : 's'} due out today are still in house`
                    : 'None outstanding',
                blocking: true,
                payload: overdueDepartures
            },
            {
                id: 'credits',
                level: unbalanced.length ? 'fail' : 'pass',
                title: 'Folios in credit',
                detail: unbalanced.length
                    ? `${unbalanced.length} folio${unbalanced.length === 1 ? '' : 's'} overpaid - refund before closing`
                    : 'All folios balance or are outstanding',
                blocking: true,
                payload: unbalanced
            }
        ];

        return {
            businessDate,
            nextBusinessDate: addDays(businessDate, 1),
            checks,
            blockers: checks.filter((c) => c.blocking && c.level === 'fail'),
            canRun: !checks.some((c) => c.blocking && c.level === 'fail')
        };
    }

    /** What will be posted, shown before anything is committed. */
    async function preview() {
        const businessDate = await data.system.businessDate();
        const stays = await data.stays.list({ status: 'IN_HOUSE' });
        const property = session.property;

        let net = 0;
        let service = 0;
        let vat = 0;
        const rows = [];

        for (const stay of stays) {
            // The arrival night was posted at check-in; do not post it twice.
            if (stay.arrival === businessDate) continue;

            const lineNet = stay.offerPaisa * stay.roomNumbers.length;
            const lineService = percentOf(lineNet, property.servicePct);
            const lineVat = percentOf(lineNet + lineService, property.vatPct);

            net += lineNet; service += lineService; vat += lineVat;
            rows.push({
                stayId: stay.id,
                rooms: stay.roomNumbers.join(', '),
                guestName: stay.guestName,
                netPaisa: lineNet,
                totalPaisa: lineNet + lineService + lineVat
            });
        }

        const reservations = await data.reservations.list();
        const noShows = reservations.filter(
            (r) => r.checkIn === businessDate && ['Confirmed', 'Confirmation Pending'].includes(r.status)
        );

        return {
            businessDate,
            rows,
            roomsToCharge: rows.length,
            netPaisa: net,
            servicePaisa: service,
            vatPaisa: vat,
            totalPaisa: net + service + vat,
            noShows
        };
    }

    /**
     * Run the close. Idempotent per business date: a re-run posts nothing and
     * reports "already complete". Partial night audit - some rooms charged,
     * the date half-rolled - is the worst possible state.
     */
    async function run({ idempotencyKey, markNoShows = true }) {
        const pre = await preflight();
        if (!pre.canRun) {
            return err(ERROR_CODES.PRECONDITION,
                'Resolve the blocking items before closing the day.', { blockers: pre.blockers });
        }

        const businessDate = pre.businessDate;
        const plan = await preview();
        const property = session.property;
        const stays = await data.stays.list({ status: 'IN_HOUSE' });

        let posted = 0;
        for (const stay of stays) {
            if (stay.arrival === businessDate) continue;

            const existing = await data.folios.postings(stay.folioId);
            /* Guard on ANY room posting for this date, not only ones this
               module wrote. Check-in posts the arrival night and an extension
               pre-posts its nights; scoping the guard to sourceModule
               'nightaudit' would charge those rooms a second time. */
            const alreadyPosted = existing.some(
                (p) => p.postingType === POSTING_TYPE.ROOM && p.businessDate === businessDate
            );
            if (alreadyPosted) continue;

            const net = stay.offerPaisa * stay.roomNumbers.length;
            const service = percentOf(net, property.servicePct);
            const vat = percentOf(net + service, property.vatPct);
            const stamp = {
                postedBy: session.user.name,
                terminalId: session.user.terminalId,
                postedAt: new Date().toISOString(),
                sourceModule: 'nightaudit'
            };

            await data.folios.addPostings(stay.folioId, [
                { businessDate, postingType: POSTING_TYPE.ROOM, department: 'Room', category: 'Room Rent', chargeCodeId: 'ROOM_RENT', description: 'Room rent - night audit', amountPaisa: net, taxRateBp: property.vatPct * 100, ...stamp },
                { businessDate, postingType: POSTING_TYPE.SERVICE_CHARGE, department: 'Room', category: 'Room Rent', description: `Service charge ${property.servicePct}%`, amountPaisa: service, ...stamp },
                { businessDate, postingType: POSTING_TYPE.VAT, department: 'Room', category: 'Room Rent', description: `VAT ${property.vatPct}% on net + service`, amountPaisa: vat, taxRateBp: property.vatPct * 100, ...stamp }
            ], `${idempotencyKey}:${stay.id}`);
            posted++;
        }

        if (markNoShows) {
            for (const res of plan.noShows) {
                await data.reservations.update(res.id, { status: 'No Show', noShowAt: businessDate });
            }
        }

        // Occupied rooms become dirty for the new day.
        const rooms = await data.rooms.list();
        for (const room of rooms) {
            if (room.occupancy === OCCUPANCY.OCCUPIED && room.housekeeping !== HOUSEKEEPING.DND) {
                await data.rooms.update(room.number, { housekeeping: HOUSEKEEPING.DIRTY });
            }
            if (room.block?.active && room.block.untilDate && room.block.untilDate <= businessDate) {
                await data.rooms.update(room.number, { block: null });
            }
        }

        const statistics = await snapshotStatistics(businessDate);
        const next = addDays(businessDate, 1);
        await data.system.setBusinessDate(next);

        bus.emit(EVENTS.BUSINESS_DATE_ROLLED, { from: businessDate, to: next });
        bus.emit(EVENTS.DATA_INVALIDATED, {});

        return ok({
            closedDate: businessDate,
            newBusinessDate: next,
            roomsPosted: posted,
            alreadyComplete: posted === 0 && plan.roomsToCharge > 0,
            noShows: markNoShows ? plan.noShows.length : 0,
            statistics
        });
    }

    /**
     * The night-audit snapshot - the source for the printed day-close report.
     * It carries the breakdowns an owner actually checks the next morning
     * (revenue by department, cash by tender, what was carried forward),
     * not just the headline totals.
     */
    async function snapshotStatistics(businessDate) {
        const rooms = await data.rooms.list();
        const stats = computeStatistics(rooms, businessDate);
        const folios = await data.folios.list();
        const postings = await data.folios.postingsForFolios(folios.map((f) => f.id));
        const today = postings.filter((p) => p.businessDate === businessDate && !p.isNote);

        const revenue = today.filter((p) => p.amountPaisa > 0);
        const collections = today.filter((p) => p.amountPaisa < 0);
        const roomRevenue = sum(revenue.filter((p) => p.department === 'Room'), (p) => p.amountPaisa);

        const byDepartment = [...revenue.reduce((map, p) => {
            const key = p.department || 'Other';
            return map.set(key, (map.get(key) || 0) + p.amountPaisa);
        }, new Map())]
            .map(([department, amountPaisa]) => ({ department, amountPaisa }))
            .sort((a, b) => b.amountPaisa - a.amountPaisa);

        const byMethod = [...collections.reduce((map, p) => {
            const key = p.method
                || (p.postingType === POSTING_TYPE.CITY_LEDGER ? 'City Ledger'
                    : p.postingType === POSTING_TYPE.DEPOSIT_APPLY ? 'Advance applied'
                        : p.postingType === POSTING_TYPE.REFUND ? 'Refund' : 'Other');
            return map.set(key, (map.get(key) || 0) - p.amountPaisa);
        }, new Map())]
            .map(([method, amountPaisa]) => ({ method, amountPaisa }))
            .sort((a, b) => b.amountPaisa - a.amountPaisa);

        // Balances carried into tomorrow.
        const openFolios = folios.filter((f) => f.status === 'OPEN');
        const outstandingPaisa = openFolios.reduce((n, f) => {
            const own = postings.filter((p) => p.folioId === f.id);
            return n + Math.max(0, balanceOf(own));
        }, 0);

        return {
            businessDate,
            ...stats,
            revenuePaisa: sum(revenue, (p) => p.amountPaisa),
            roomRevenuePaisa: roomRevenue,
            otherRevenuePaisa: sum(revenue, (p) => p.amountPaisa) - roomRevenue,
            collectionsPaisa: -sum(collections, (p) => p.amountPaisa),
            outstandingPaisa,
            openFolios: openFolios.length,
            postingCount: today.length,
            adrPaisa: stats.occupied ? Math.round(roomRevenue / stats.occupied) : 0,
            revparPaisa: stats.sellable ? Math.round(roomRevenue / stats.sellable) : 0,
            byDepartment,
            byMethod
        };
    }

    return { preflight, preview, run, snapshotStatistics };
}

/* ================================================================== */
/* Reports                                                             */
/* ================================================================== */

export function createReportService({ data, frontDeskService, nightAuditService }) {
    const CATALOG = [
        { id: 'arrivals', name: "Today's Arrivals", needs: [] },
        { id: 'departures', name: "Today's Departures", needs: [] },
        { id: 'inhouse', name: 'In-House Guest List', needs: [] },
        { id: 'occupancy', name: 'Occupancy Summary', needs: [] },
        { id: 'revenue', name: 'Revenue by Department', needs: ['range'] },
        { id: 'collection', name: 'Collection by Method', needs: ['range'] },
        { id: 'outstanding', name: 'Outstanding Balances', needs: [] },
        { id: 'cityledger', name: 'City Ledger Ageing', needs: [] },
        { id: 'noshow', name: 'No-Show & Cancellations', needs: ['range'] }
    ];

    async function run(id, params = {}) {
        const businessDate = await data.system.businessDate();
        switch (id) {
            case 'arrivals': {
                const rows = await frontDeskService.arrivals();
                return {
                    columns: ['Reservation', 'Guest', 'Room Type', 'Rooms', 'Nights', 'Source', 'Status'],
                    rows: rows.map((r) => [r.reservationNo, `${r.firstName} ${r.lastName}`, r.roomTypeName, r.roomCount, r.nights, r.source, r.status])
                };
            }
            case 'departures': {
                const rows = await frontDeskService.departures();
                return {
                    columns: ['Room', 'Guest', 'Arrival', 'Departure', 'Balance'],
                    rows: rows.map((r) => [r.roomNumbers.join(', '), r.guestName, formatDate(r.arrival), formatDate(r.departure), r.balancePaisa]),
                    money: [4]
                };
            }
            case 'inhouse': {
                const rows = await frontDeskService.inHouse();
                return {
                    columns: ['Room', 'Guest', 'Pax', 'Arrival', 'Departure', 'Nights left', 'Balance'],
                    rows: rows.map((r) => [r.roomNumbers.join(', '), r.guestName, r.pax, formatDate(r.arrival), formatDate(r.departure), r.nightsRemaining, r.balancePaisa]),
                    money: [6]
                };
            }
            case 'occupancy': {
                const s = await nightAuditService.snapshotStatistics(businessDate);
                return {
                    columns: ['Metric', 'Value'], rows: [
                        ['Physical rooms', s.physical],
                        ['Sellable rooms (excl. out of order)', s.sellable],
                        ['Occupied', s.occupied],
                        ['House use', s.houseUse],
                        ['Vacant clean', s.vacantClean],
                        ['Vacant dirty', s.vacantDirty],
                        ['Blocked', s.blocked],
                        ['Out of order (deducted)', s.outOfOrder],
                        ['Out of service (not deducted)', s.outOfService],
                        ['Occupancy %', `${s.occupancyPct}%`]
                    ]
                };
            }
            case 'revenue': {
                const folios = await data.folios.list();
                const postings = await data.folios.postingsForFolios(folios.map((f) => f.id));
                const from = params.from || businessDate;
                const to = params.to || businessDate;
                const inRange = postings.filter((p) => p.businessDate >= from && p.businessDate <= to && p.amountPaisa > 0);
                const map = new Map();
                for (const p of inRange) map.set(p.department, (map.get(p.department) || 0) + p.amountPaisa);
                return {
                    columns: ['Department', 'Revenue'],
                    rows: [...map.entries()].sort((a, b) => b[1] - a[1]), money: [1]
                };
            }
            case 'collection': {
                const folios = await data.folios.list();
                const postings = await data.folios.postingsForFolios(folios.map((f) => f.id));
                const from = params.from || businessDate;
                const to = params.to || businessDate;
                const payments = postings.filter((p) => p.businessDate >= from && p.businessDate <= to && p.amountPaisa < 0);
                const map = new Map();
                for (const p of payments) {
                    const key = p.method || (p.postingType === POSTING_TYPE.CITY_LEDGER ? 'City Ledger' : p.postingType === POSTING_TYPE.DEPOSIT_APPLY ? 'Advance applied' : 'Other');
                    map.set(key, (map.get(key) || 0) - p.amountPaisa);
                }
                return { columns: ['Method', 'Collected'], rows: [...map.entries()].sort((a, b) => b[1] - a[1]), money: [1] };
            }
            case 'outstanding': {
                const rows = await frontDeskService.inHouse();
                const owing = rows.filter((r) => r.balancePaisa > 0).sort((a, b) => b.balancePaisa - a.balancePaisa);
                return {
                    columns: ['Room', 'Guest', 'Charges', 'Paid', 'Balance'],
                    rows: owing.map((r) => [r.roomNumbers.join(', '), r.guestName, r.chargesPaisa, r.paymentsPaisa, r.balancePaisa]),
                    money: [2, 3, 4]
                };
            }
            case 'cityledger': {
                const accounts = await data.system.cityLedger();
                return {
                    columns: ['Account', 'Type', 'Credit limit', 'Current balance', 'Headroom'],
                    rows: accounts.map((a) => [a.name, a.type,
                    a.creditLimitPaisa ?? '-', a.currentBalancePaisa,
                    a.creditLimitPaisa == null ? '-' : a.creditLimitPaisa - a.currentBalancePaisa]),
                    money: [2, 3, 4]
                };
            }
            case 'noshow': {
                const list = await data.reservations.list({ statuses: ['No Show', 'Cancelled'] });
                return {
                    columns: ['Reservation', 'Guest', 'Check-in', 'Status', 'Source', 'Value'],
                    rows: list.map((r) => [r.reservationNo, `${r.firstName} ${r.lastName}`, formatDate(r.checkIn), r.status, r.source, r.totalPaisa]),
                    money: [5]
                };
            }
            default:
                return { columns: [], rows: [] };
        }
    }

    return { catalog: CATALOG, run };
}
