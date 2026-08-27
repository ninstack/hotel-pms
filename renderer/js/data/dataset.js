/**
 * data/dataset.js - seeded demo data.
 *
 * Generated relative to today so date filters always have something to
 * show. Replaced wholesale by real API responses; nothing outside the
 * memory adapter imports this file.
 *
 * NOTE the integrity check at the bottom. The previous build shipped a
 * room layout referencing a room type that had been deleted, which threw
 * during construction and rendered a blank window with no visible cause.
 * Seed data is code and gets validated like code.
 */

import { toPaisa } from '../core/money.js';
import { todayISO, addDays, nightsBetween } from '../core/dates.js';
import { uid } from '../core/runtime.js';
import { OCCUPANCY, HOUSEKEEPING } from '../domain/roomStatus.js';
import { POSTING_TYPE } from '../domain/folio.js';

export const PROPERTY = {
  id: 'prop_seapearl',
  name: 'Neeshorgo',
  city: "Cox's Bazar",
  address: 'Marine Drive Road, Kolatoli, Cox’s Bazar 4700',
  phone: '+880 341 64000',
  bin: '004123456-0201',
  servicePct: 10,
  vatPct: 15,
  extraBedRatePaisa: toPaisa(1500),
  currency: 'BDT',
  checkInTime: '14:00',
  checkOutTime: '12:00'
};

export const ROOM_TYPES = [
  { id: 'STD_HV', code: 'SHV', name: 'Standard Suite (Hill View)', rackPaisa: toPaisa(4500), maxPax: 2 },
  { id: 'STD_SV', code: 'SSV', name: 'Standard Suite (Sea View)', rackPaisa: toPaisa(5500), maxPax: 2 },
  { id: 'DLX_C', code: 'DLC', name: 'Deluxe Superior (Couple)', rackPaisa: toPaisa(7200), maxPax: 3 },
  { id: 'DLX_P', code: 'DLP', name: 'Deluxe Premier (Three Bed)', rackPaisa: toPaisa(9800), maxPax: 4 },
  { id: 'PRES', code: 'PRS', name: 'Presidential Suite', rackPaisa: toPaisa(18000), maxPax: 4 }
];

export const ROOM_LAYOUT = [
  { floor: 2, count: 12, roomTypeId: 'STD_HV' },
  { floor: 3, count: 12, roomTypeId: 'STD_SV' },
  { floor: 4, count: 12, roomTypeId: 'DLX_C' },
  { floor: 5, count: 10, roomTypeId: 'DLX_C' },
  { floor: 6, count: 10, roomTypeId: 'DLX_P' },
  { floor: 7, count: 8, roomTypeId: 'DLX_P' },
  { floor: 8, count: 4, roomTypeId: 'PRES' }
];

export const PACKAGES = [
  { id: 'none', name: 'No package', inclusions: [] },
  { id: 'bb', name: 'Bed & Breakfast', inclusions: ['Breakfast'] },
  { id: 'halfboard', name: 'Half Board', inclusions: ['Breakfast', 'Dinner'] },
  { id: 'honeymoon', name: 'Honeymoon Package', inclusions: ['Breakfast', 'Dinner', 'Late checkout'] },
  { id: 'eid', name: 'Eid Special', inclusions: ['Breakfast', 'Airport pickup'] }
];

export const INCLUSIONS = [
  'Breakfast', 'Dinner', 'Airport pickup', 'Airport drop',
  'Laundry (2 pcs)', 'Swimming pool', 'Late checkout'
];

export const RESERVATION_SOURCES = [
  'Walk-In', 'Phone', 'Email', 'Website', 'Booking.com', 'Agoda',
  'ShareTrip', 'Travel Agent', 'Corporate'
];

export const RESERVATION_STATUSES = [
  'Confirmed', 'Confirmation Pending', 'In-House', 'Checked Out', 'Cancelled', 'No Show'
];

export const GUEST_TYPES = ['Regular', 'VIP', 'Walk-In', 'Corporate'];

export const COUNTRIES = [
  'Bangladesh', 'India', 'Nepal', 'Sri Lanka', 'Pakistan', 'China', 'Malaysia',
  'Thailand', 'Singapore', 'United Kingdom', 'United States', 'Saudi Arabia',
  'United Arab Emirates', 'Australia', 'Japan', 'South Korea', 'Other'
];

export const PURPOSES = ['Tourism', 'Business', 'Conference', 'Family visit', 'Medical', 'Transit', 'Other'];
export const OCCUPATIONS = ['Service', 'Business', 'Doctor', 'Engineer', 'Teacher', 'Student', 'Government', 'Retired', 'Other'];

export const BLOCK_REASONS = ['VIP arrival', 'Maintenance', 'Management hold', 'Group allocation', 'Other'];
export const OOO_REASONS = ['Renovation', 'Major repair', 'Water damage', 'Deep cleaning', 'Other'];

export const CITY_LEDGER_ACCOUNTS = [
  { id: 'cl_beximco', name: 'Beximco Ltd.', type: 'Corporate', creditLimitPaisa: toPaisa(500000), currentBalancePaisa: toPaisa(84000) },
  { id: 'cl_sunrise', name: 'Sunrise Tours', type: 'Travel Agent', creditLimitPaisa: toPaisa(300000), currentBalancePaisa: toPaisa(120500) },
  { id: 'cl_booking', name: 'Booking.com B.V.', type: 'OTA', creditLimitPaisa: null, currentBalancePaisa: toPaisa(45200) },
  { id: 'cl_agoda', name: 'Agoda Company Pte', type: 'OTA', creditLimitPaisa: null, currentBalancePaisa: toPaisa(31800) }
];

export const CURRENT_USER = {
  id: 'user_rakib',
  name: 'Rakib Hasan',
  initials: 'RH',
  role: 'Front Desk',
  terminalId: 'FD-01',
  permissions: [
    'stay.checkin', 'stay.checkout', 'stay.move', 'stay.extend',
    'folio.posting.create', 'folio.settle', 'room.block', 'room.housekeeping',
    'reservation.create', 'reservation.modify', 'reservation.cancel',
    'report.view', 'nightaudit.run'
  ],
  approvalThresholds: { discountPct: 10, voidPaisa: toPaisa(2000) }
};

/* ------------------------------------------------------------------ */
/* Generators                                                          */
/* ------------------------------------------------------------------ */

const FIRST = ['Sumit', 'Rahman', 'Nusrat', 'Karim', 'Farhana', 'Imran', 'Ayesha', 'Tanvir',
  'Sadia', 'Rakib', 'Mahmud', 'Shabnam', 'Arif', 'Priya', 'Zahid', 'Rumana', 'Nabil',
  'Tasnim', 'Jubayer', 'Mitali', 'David', 'Emily', 'Chen', 'Anjali', 'Michael'];
const LAST = ['Hasan', 'Chowdhury', 'Islam', 'Akter', 'Ahmed', 'Begum', 'Khan', 'Sarkar',
  'Roy', 'Uddin', 'Mia', 'Talukder', 'Bhuiyan', 'Das', 'Haque', 'Tucker', 'Matthews',
  'Wei', 'Sharma', 'Foster'];

const pick = (arr, i) => arr[Math.abs(i) % arr.length];
const typeOf = (id) => ROOM_TYPES.find((t) => t.id === id);

function buildRooms() {
  const rooms = [];
  const today = todayISO();
  let seq = 0;

  for (const block of ROOM_LAYOUT) {
    const type = typeOf(block.roomTypeId);
    if (!type) {
      throw new Error(
        `[dataset] ROOM_LAYOUT floor ${block.floor} references unknown roomTypeId "${block.roomTypeId}"`
      );
    }

    for (let i = 1; i <= block.count; i++) {
      const number = `${block.floor}${String(i).padStart(2, '0')}`;
      const roll = (seq * 7 + block.floor * 3) % 20;

      let occupancy = OCCUPANCY.VACANT;
      let housekeeping = HOUSEKEEPING.INSPECTED;
      let stay = null;
      let blockInfo = null;
      let statusReason = null;

      if (roll < 10) {
        occupancy = OCCUPANCY.OCCUPIED;
        housekeeping = HOUSEKEEPING.DIRTY;
        stay = {
          guestName: `${pick(FIRST, seq)} ${pick(LAST, seq + 3)}`,
          pax: 1 + (seq % 3),
          arrival: addDays(today, -1 - (seq % 3)),
          departure: addDays(today, seq % 4),
          groupId: seq % 6 === 0 ? 'grp_2183' : null,
          noPost: seq % 11 === 0,
          vip: seq % 13 === 0,
          extraBed: seq % 9 === 0 ? 1 : 0,
          balancePaisa: toPaisa(1500 + (seq % 9) * 620)
        };
      } else if (roll < 13) {
        housekeeping = HOUSEKEEPING.DIRTY;
      } else if (roll < 16) {
        housekeeping = HOUSEKEEPING.INSPECTED;
      } else if (roll === 16) {
        occupancy = OCCUPANCY.OUT_OF_ORDER;
        housekeeping = HOUSEKEEPING.DIRTY;
        statusReason = 'AC compressor replacement';
      } else if (roll === 17) {
        occupancy = OCCUPANCY.OUT_OF_SERVICE;
        housekeeping = HOUSEKEEPING.CLEAN;
        statusReason = 'TV remote and kettle awaiting replacement';
      } else if (roll === 18) {
        occupancy = OCCUPANCY.HOUSE_USE;
        housekeeping = HOUSEKEEPING.CLEAN;
        stay = {
          guestName: 'Duty manager',
          pax: 1,
          arrival: addDays(today, -2),
          departure: addDays(today, 5),
          balancePaisa: 0
        };
        statusReason = 'Management occupancy';
      } else if (roll === 19 && seq % 3 === 0) {
        blockInfo = {
          active: true,
          reason: 'VIP arrival',
          reservedFor: 'Mr. A. Rahman',
          untilDate: addDays(today, 2)
        };
        housekeeping = HOUSEKEEPING.INSPECTED;
      }

      rooms.push({
        id: `room_${number}`,
        number,
        floor: block.floor,
        roomTypeId: block.roomTypeId,
        roomTypeName: type.name,
        rackPaisa: type.rackPaisa,
        maxPax: type.maxPax,
        description: type.name.includes('Sea')
          ? 'Balcony facing the beach'
          : type.name.includes('Presidential')
            ? 'Corner suite, private lounge'
            : 'Quiet side, hill facing',
        occupancy,
        housekeeping,
        block: blockInfo,
        stay,
        statusReason,
        stayId: null
      });
      seq++;
    }
  }
  return rooms;
}

function buildReservations(rooms) {
  const today = todayISO();
  const plan = [
    { in: 0, n: 2, status: 'Confirmed', source: 'Walk-In' },
    { in: 0, n: 1, status: 'Confirmed', source: 'Phone' },
    { in: 0, n: 4, status: 'Confirmation Pending', source: 'Agoda' },
    { in: 0, n: 3, status: 'Confirmed', source: 'Booking.com' },
    { in: 0, n: 2, status: 'Confirmed', source: 'ShareTrip' },
    { in: 0, n: 6, status: 'Confirmed', source: 'Travel Agent' },
    { in: 0, n: 2, status: 'Confirmed', source: 'Corporate' },
    { in: 1, n: 2, status: 'Confirmed', source: 'Website' },
    { in: 1, n: 1, status: 'Confirmation Pending', source: 'Agoda' },
    { in: 1, n: 3, status: 'Confirmed', source: 'Phone' },
    { in: 2, n: 3, status: 'Confirmed', source: 'Booking.com' },
    { in: 2, n: 2, status: 'Confirmed', source: 'Travel Agent' },
    { in: 3, n: 4, status: 'Confirmed', source: 'Corporate' },
    { in: 4, n: 2, status: 'Confirmed', source: 'Website' },
    { in: 5, n: 3, status: 'Confirmed', source: 'Agoda' },
    { in: 6, n: 5, status: 'Confirmed', source: 'ShareTrip' },
    { in: 7, n: 2, status: 'Confirmation Pending', source: 'Email' },
    { in: -5, n: 2, status: 'Checked Out', source: 'Walk-In' },
    { in: -6, n: 3, status: 'Checked Out', source: 'Phone' },
    { in: -4, n: 1, status: 'No Show', source: 'Booking.com' },
    { in: -2, n: 2, status: 'Cancelled', source: 'Agoda' }
  ];

  const occupied = rooms.filter((r) => r.occupancy === OCCUPANCY.OCCUPIED);

  return plan.map((row, i) => {
    const type = ROOM_TYPES[i % ROOM_TYPES.length];
    const roomCount = i % 7 === 0 ? 2 : 1;
    const checkIn = addDays(today, row.in);
    const checkOut = addDays(checkIn, row.n);
    const first = pick(FIRST, i * 3);
    const last = pick(LAST, i * 5 + 1);

    const discountPct = i % 5 === 0 ? 10 : 0;
    const offerPaisa = type.rackPaisa - Math.round((type.rackPaisa * discountPct) / 100);
    const net = offerPaisa * row.n * roomCount;
    const service = Math.round((net * PROPERTY.servicePct) / 100);
    const vat = Math.round(((net + service) * PROPERTY.vatPct) / 100);
    const total = net + service + vat;

    const wantsAdvance = ['Booking.com', 'Agoda', 'ShareTrip', 'Website', 'Travel Agent'].includes(row.source) || i % 4 === 0;
    const advancePaisa = wantsAdvance ? Math.min(total, toPaisa(2000 + (i % 4) * 1500)) : 0;

    /* Assignment mirrors real practice: in-house stays obviously hold a
       room, confirmed bookings are usually pre-assigned, and confirmation-
       pending ones are deliberately left unassigned so the Reservations
       list shows both states. */
    let assigned = [];
    if (row.status === 'In-House' && occupied.length) {
      assigned = [occupied[(i * 2) % occupied.length].number];
    } else if (row.status === 'Confirmed' && i % 3 !== 0) {
      const free = rooms.filter(
        (r) => r.roomTypeId === type.id && r.occupancy === OCCUPANCY.VACANT && !r.block?.active
      );
      assigned = free.slice((i * 2) % Math.max(1, free.length), ((i * 2) % Math.max(1, free.length)) + roomCount)
        .map((r) => r.number);
    }

    const isCorporate = row.source === 'Corporate';
    const isAgent = row.source === 'Travel Agent';

    return {
      id: `res_${String(i).padStart(3, '0')}`,
      reservationNo: `817${String(281920000 + i * 137)}`.slice(0, 12),
      firstName: first,
      lastName: last,
      gender: i % 3 === 0 ? 'Female' : 'Male',
      mobile: `01${7 + (i % 3)}${String(10000000 + i * 137).slice(0, 8)}`,
      email: `${first.toLowerCase()}.${last.toLowerCase()}@example.com`,
      country: i % 6 === 0 ? 'India' : i % 9 === 0 ? 'United Kingdom' : 'Bangladesh',
      occupation: pick(OCCUPATIONS, i),
      companyName: isCorporate ? 'Beximco Ltd.' : '',
      address: i % 2 ? 'Dhanmondi, Dhaka' : 'Agrabad, Chattogram',
      nid: `19${90 + (i % 9)}${String(7712000000 + i * 991).slice(0, 10)}`,
      guestType: isCorporate ? 'Corporate' : i % 11 === 0 ? 'VIP' : row.source === 'Walk-In' ? 'Walk-In' : 'Regular',
      purpose: pick(PURPOSES, i),
      comingFrom: i % 2 ? 'Dhaka' : 'Chattogram',
      travelAgency: isAgent,
      agencyName: isAgent ? 'Sunrise Tours' : '',
      cityLedgerAccountId: isCorporate ? 'cl_beximco' : isAgent ? 'cl_sunrise' : null,

      dateBooked: addDays(checkIn, -(2 + (i % 10))),
      checkIn,
      checkOut,
      nights: row.n,
      pax: 1 + (i % 3),
      child: i % 4 === 0 ? 1 : 0,
      extraBed: i % 6 === 0 ? 1 : 0,
      roomTypeId: type.id,
      roomTypeName: type.name,
      roomCount,
      roomNumbers: assigned,
      roomGroups: [{
        id: `grp_seed_${i}`,
        roomTypeId: type.id,
        qty: roomCount,
        roomNumbers: assigned,
        ratePaisa: offerPaisa,
        extraBeds: i % 6 === 0 ? 1 : 0
      }],
      packageId: i % 5 === 0 ? 'bb' : 'none',
      inclusions: i % 5 === 0 ? ['Breakfast'] : [],

      rackPaisa: type.rackPaisa,
      discountPct,
      offerPaisa,
      totalPaisa: total,
      advancePaisa,
      advanceMethod: advancePaisa ? (i % 2 ? 'Mobile Banking' : 'Credit/Debit Card') : null,
      advanceWallet: advancePaisa && i % 2 ? 'bKash' : null,
      advanceRef: advancePaisa ? (i % 2 ? `TrxID 8HK${4000 + i}L2` : `AUTH ${552000 + i}`) : null,
      advanceDate: advancePaisa ? addDays(checkIn, -(1 + (i % 8))) : null,

      status: row.status,
      source: row.source,
      groupId: i % 7 === 0 && roomCount > 1 ? 'grp_2183' : null,
      remarks: i % 7 === 0 ? 'Requests a high floor away from the lift.' : ''
    };
  });
}

/**
 * Build stays + folios + postings for in-house reservations so Billing has
 * real ledgers to work with from the first render.
 */
function buildStaysAndFolios(rooms, reservations) {
  const stays = [];
  const folios = [];
  const postings = [];
  const today = todayISO();

  const inHouse = reservations.filter((r) => r.status === 'In-House');

  inHouse.forEach((res, idx) => {
    const roomNumber = res.roomNumbers[0];
    const room = rooms.find((r) => r.number === roomNumber);
    if (!room) return;

    const stayId = `stay_${String(idx).padStart(3, '0')}`;
    const folioId = `folio_${String(idx).padStart(3, '0')}`;

    room.stayId = stayId;
    room.stay = {
      ...(room.stay || {}),
      stayId,
      folioId,
      guestName: `${res.firstName} ${res.lastName}`,
      pax: res.pax,
      arrival: res.checkIn,
      departure: res.checkOut,
      groupId: res.groupId,
      noPost: false,
      vip: res.guestType === 'VIP',
      extraBed: res.extraBed
    };

    stays.push({
      id: stayId,
      reservationId: res.id,
      folioId,
      groupId: res.groupId,
      roomNumbers: [roomNumber],
      guestName: `${res.firstName} ${res.lastName}`,
      mobile: res.mobile,
      pax: res.pax,
      child: res.child,
      extraBed: res.extraBed,
      arrival: res.checkIn,
      departure: res.checkOut,
      offerPaisa: res.offerPaisa,
      roomTypeId: res.roomTypeId,
      cityLedgerAccountId: res.cityLedgerAccountId,
      noPost: false,
      vip: res.guestType === 'VIP',
      status: 'IN_HOUSE'
    });

    folios.push({
      id: folioId,
      stayId,
      groupId: res.groupId,
      roomNumber,
      guestName: `${res.firstName} ${res.lastName}`,
      status: 'OPEN',
      cityLedgerAccountId: res.cityLedgerAccountId,
      openedAt: res.checkIn
    });

    // Room + service + VAT for each elapsed night.
    let night = res.checkIn;
    let n = 0;
    while (night < today && n < 10) {
      const net = res.offerPaisa;
      const service = Math.round((net * PROPERTY.servicePct) / 100);
      const vat = Math.round(((net + service) * PROPERTY.vatPct) / 100);

      postings.push(makePosting(folioId, night, POSTING_TYPE.ROOM, 'Room', `Room rent - ${res.roomTypeName}`, net, { taxRateBp: PROPERTY.vatPct * 100 }));
      postings.push(makePosting(folioId, night, POSTING_TYPE.SERVICE_CHARGE, 'Room', `Service charge ${PROPERTY.servicePct}%`, service));
      postings.push(makePosting(folioId, night, POSTING_TYPE.VAT, 'Room', `VAT ${PROPERTY.vatPct}% on net + service`, vat, { taxRateBp: PROPERTY.vatPct * 100 }));

      night = addDays(night, 1);
      n++;
    }

    if (res.advancePaisa) {
      postings.push(makePosting(folioId, res.checkIn, POSTING_TYPE.DEPOSIT_APPLY, 'Payment',
        `Advance applied - ${res.advanceMethod}${res.advanceRef ? ` · ${res.advanceRef}` : ''}`,
        -res.advancePaisa));
    }

    // A few incidentals so the folio looks like a real one.
    if (idx % 2 === 0) {
      postings.push(makePosting(folioId, addDays(today, -1), POSTING_TYPE.FNB, 'F&B', 'Restaurant - dinner  KOT2291', toPaisa(1850)));
    }
    if (idx % 3 === 0) {
      postings.push(makePosting(folioId, addDays(today, -1), POSTING_TYPE.SERVICE, 'Services', 'Laundry - 3 pcs', toPaisa(450)));
    }
  });

  const randomOccupied = rooms.filter(r => r.occupancy === 'Occupied' && !r.stayId);
  let rIdx = 900;
  randomOccupied.forEach((room) => {
    const stayId = `stay_rnd_${rIdx}`;
    const folioId = `folio_rnd_${rIdx}`;
    rIdx++;
    
    room.stayId = stayId;
    room.stay = {
      ...room.stay,
      stayId,
      folioId
    };

    stays.push({
      id: stayId,
      reservationId: null,
      folioId,
      roomNumber: room.number,
      guestName: room.stay.guestName,
      status: 'IN_HOUSE',
      arrival: room.stay.arrival,
      departure: room.stay.departure
    });

    folios.push({
      id: folioId,
      reservationId: null,
      groupId: null,
      roomNumber: room.number,
      guestName: room.stay.guestName,
      status: 'OPEN',
      openedAt: today,
      balancePaisa: 0
    });
  });

  return { stays, folios, postings };
}

function makePosting(folioId, businessDate, postingType, department, description, amountPaisa, extra = {}) {
  return {
    id: uid('post'),
    folioId,
    businessDate,
    postedAt: `${businessDate}T12:00:00`,
    postingType,
    department,
    description,
    amountPaisa,
    quantity: 1,
    taxRateBp: extra.taxRateBp ?? null,
    reversesId: null,
    reason: null,
    chargeCodeId: extra.chargeCodeId ?? null,
    category: extra.category ?? null,
    sourceModule: 'seed',
    postedBy: CURRENT_USER.name,
    terminalId: CURRENT_USER.terminalId,
    ...extra
  };
}

/* ------------------------------------------------------------------ */
/* Integrity check - seed data is code                                 */
/* ------------------------------------------------------------------ */

/**
 * In-house reservations are DERIVED from the occupied rooms, never written
 * by hand.
 *
 * The two used to be generated independently, so the grid reported 44
 * occupied rooms while the in-house list and the open-folio list showed 8.
 * Every occupied room now has exactly one reservation, one stay and one
 * folio — which is what makes the dashboard, Front Desk, Billing and the
 * reports agree with each other. validateDataset() asserts it at boot.
 */
function buildInHouseReservations(rooms, startIndex) {
  const today = todayISO();

  return rooms
    .filter((room) => room.occupancy === OCCUPANCY.OCCUPIED)
    .map((room, n) => {
      const i = startIndex + n;
      const type = ROOM_TYPES.find((t) => t.id === room.roomTypeId);
      const snapshot = room.stay || {};
      const arrival = snapshot.arrival || today;
      const departure = snapshot.departure && snapshot.departure > arrival
        ? snapshot.departure
        : addDays(arrival, 1);
      const nights = Math.max(1, nightsBetween(arrival, departure));

      const discountPct = i % 5 === 0 ? 10 : 0;
      const offerPaisa = type.rackPaisa - Math.round((type.rackPaisa * discountPct) / 100);
      const net = offerPaisa * nights;
      const service = Math.round((net * PROPERTY.servicePct) / 100);
      const vat = Math.round(((net + service) * PROPERTY.vatPct) / 100);
      const total = net + service + vat;

      const source = RESERVATION_SOURCES[i % RESERVATION_SOURCES.length];
      const wantsAdvance = i % 3 !== 0;
      const parts = String(snapshot.guestName || `Guest ${room.number}`).split(' ');
      const first = parts[0];
      const last = parts.slice(1).join(' ') || 'Guest';

      return {
        id: `res_ih_${room.number}`,
        reservationNo: `817${String(281930000 + i * 137)}`.slice(0, 12),
        firstName: first,
        lastName: last,
        gender: i % 3 === 0 ? 'Female' : 'Male',
        mobile: `01${7 + (i % 3)}${String(10000000 + i * 137).slice(0, 8)}`,
        email: `${first.toLowerCase()}@example.com`,
        country: i % 7 === 0 ? 'India' : 'Bangladesh',
        occupation: OCCUPATIONS[i % OCCUPATIONS.length],
        companyName: source === 'Corporate' ? 'Beximco Ltd.' : '',
        address: i % 2 ? 'Dhanmondi, Dhaka' : 'Agrabad, Chattogram',
        nid: `19${90 + (i % 9)}${String(7712000000 + i * 991).slice(0, 10)}`,
        guestType: snapshot.vip ? 'VIP' : source === 'Corporate' ? 'Corporate' : 'Regular',
        purpose: PURPOSES[i % PURPOSES.length],
        comingFrom: i % 2 ? 'Dhaka' : 'Chattogram',
        travelAgency: source === 'Travel Agent',
        agencyName: source === 'Travel Agent' ? 'Sunrise Tours' : '',
        cityLedgerAccountId: source === 'Corporate' ? 'cl_beximco'
          : source === 'Travel Agent' ? 'cl_sunrise' : null,

        dateBooked: addDays(arrival, -(2 + (i % 8))),
        checkIn: arrival,
        checkOut: departure,
        nights,
        pax: snapshot.pax || 1,
        child: 0,
        extraBed: snapshot.extraBed || 0,
        roomTypeId: room.roomTypeId,
        roomTypeName: type.name,
        roomCount: 1,
        roomNumbers: [room.number],
        roomGroups: [{
          id: `grp_ih_${room.number}`,
          roomTypeId: room.roomTypeId,
          qty: 1,
          roomNumbers: [room.number],
          ratePaisa: offerPaisa,
          extraBeds: snapshot.extraBed || 0
        }],
        packageId: i % 5 === 0 ? 'bb' : 'none',
        inclusions: i % 5 === 0 ? ['Breakfast'] : [],

        rackPaisa: type.rackPaisa,
        discountPct,
        offerPaisa,
        totalPaisa: total,
        advancePaisa: wantsAdvance ? Math.min(total, toPaisa(2000 + (i % 4) * 1500)) : 0,
        advanceMethod: wantsAdvance ? (i % 2 ? 'Mobile Banking' : 'Credit/Debit Card') : null,
        advanceRef: wantsAdvance ? (i % 2 ? `TrxID 8HK${4000 + i}L2` : `AUTH ${552000 + i}`) : null,
        advanceDate: wantsAdvance ? addDays(arrival, -1) : null,

        status: 'In-House',
        source,
        groupId: snapshot.groupId || null,
        remarks: ''
      };
    });
}

export function validateDataset(data) {
  const problems = [];
  const typeIds = new Set(ROOM_TYPES.map((t) => t.id));

  for (const block of ROOM_LAYOUT) {
    if (!typeIds.has(block.roomTypeId)) {
      problems.push(`ROOM_LAYOUT floor ${block.floor} → unknown roomTypeId "${block.roomTypeId}"`);
    }
  }
  for (const room of data.rooms) {
    if (!typeIds.has(room.roomTypeId)) problems.push(`Room ${room.number} → unknown roomTypeId "${room.roomTypeId}"`);
    if (!Object.values(OCCUPANCY).includes(room.occupancy)) problems.push(`Room ${room.number} → bad occupancy "${room.occupancy}"`);
    if (!Object.values(HOUSEKEEPING).includes(room.housekeeping)) problems.push(`Room ${room.number} → bad housekeeping "${room.housekeeping}"`);
  }
  const numbers = new Set();
  for (const room of data.rooms) {
    if (numbers.has(room.number)) problems.push(`Duplicate room number ${room.number}`);
    numbers.add(room.number);
  }
  // Every occupied room must own exactly one in-house stay and folio, or
  // the dashboard and the operational lists will disagree.
  const occupiedRooms = data.rooms.filter((r) => r.occupancy === OCCUPANCY.OCCUPIED);
  const inHouseStays = data.stays.filter((s) => s.status === 'IN_HOUSE');
  const stayRooms = inHouseStays.flatMap((s) => s.roomNumbers);
  if (occupiedRooms.length !== stayRooms.length) {
    problems.push(
      `${occupiedRooms.length} occupied rooms but ${stayRooms.length} in-house stay rooms — the grid and the in-house list would disagree`
    );
  }
  for (const room of occupiedRooms) {
    if (!stayRooms.includes(room.number)) problems.push(`Room ${room.number} is occupied but has no stay`);
  }

  const folioIds = new Set(data.folios.map((f) => f.id));
  for (const p of data.postings) {
    if (!folioIds.has(p.folioId)) problems.push(`Posting ${p.id} → orphan folioId "${p.folioId}"`);
  }
  for (const res of data.reservations) {
    if (res.checkOut <= res.checkIn) problems.push(`Reservation ${res.reservationNo} → checkOut is not after checkIn`);
  }

  return problems;
}

export function buildDataset() {
  const rooms = buildRooms();
  const reservations = [
    ...buildInHouseReservations(rooms, 100),
    ...buildReservations(rooms)
  ];
  const { stays, folios, postings } = buildStaysAndFolios(rooms, reservations);

  const data = {
    property: PROPERTY,
    businessDate: todayISO(),
    rooms,
    reservations,
    stays,
    folios,
    postings,
    cityLedger: CITY_LEDGER_ACCOUNTS.map((a) => ({ ...a }))
  };

  const problems = validateDataset(data);
  if (problems.length) {
    // Loud and specific - never a blank window with a silent throw.
    console.error('[dataset] integrity check failed:\n' + problems.map((p) => ' · ' + p).join('\n'));
    throw new Error(`Seed data is invalid (${problems.length} problem${problems.length === 1 ? '' : 's'}). See console.`);
  }
  return data;
}

export const REFERENCE = {
  property: PROPERTY,
  roomTypes: ROOM_TYPES,
  packages: PACKAGES,
  inclusions: INCLUSIONS,
  sources: RESERVATION_SOURCES,
  statuses: RESERVATION_STATUSES,
  guestTypes: GUEST_TYPES,
  countries: COUNTRIES,
  purposes: PURPOSES,
  occupations: OCCUPATIONS,
  blockReasons: BLOCK_REASONS,
  oooReasons: OOO_REASONS,
  cityLedger: CITY_LEDGER_ACCOUNTS,
  user: CURRENT_USER
};
