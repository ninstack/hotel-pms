/* ============================================================
   Seeded demo data.

   Everything here is generated relative to *today*, so date
   filters behave sensibly whenever the app is opened. Replace
   this whole module with real API responses — api.js is the
   only file that imports it.
   ============================================================ */

import { todayISO, addDays, toPaisa, uid } from './utils.js';

export const PROPERTY = {
    name: 'Neeshorgo',
    city: "Cox's Bazar",
    bin: '004123456-0201',
    serviceChargePct: 10,
    vatPct: 15,
    currency: 'BDT'
};

export const ROOM_TYPES = [
    { id: 'STD_HV', code: 'STD', name: 'Standard Suite (Hill View)', rackPaisa: toPaisa(4500), maxPax: 2 },
    { id: 'STD_SV', code: 'STD', name: 'Standard Suite (Sea View)', rackPaisa: toPaisa(5500), maxPax: 2 },
    { id: 'DLX_C', code: 'DLX', name: 'Deluxe Superior (Couple)', rackPaisa: toPaisa(6000), maxPax: 3 },
    { id: 'DLX_P', code: 'DPS', name: 'Deluxe Premier (Three Bed)', rackPaisa: toPaisa(8000), maxPax: 4 }
];

export const PACKAGES = [
    { id: 'none', name: 'No package' },
    { id: 'honeymoon', name: 'Honeymoon Package' },
    { id: 'bb', name: 'Bed & Complementary Breakfast' },
    { id: 'halfboard', name: 'Half Board (breakfast + dinner)' },
    { id: 'eid', name: 'Eid Special Package' }
];

export const INCLUSIONS = [
    'Airport pickup', 'Airport drop', 'Breakfast', 'Lunch', 'Dinner', 'Laundry (2 pcs)', 'Swimming pool'
];

export const PAYMENT_METHODS = ['Cash', 'Credit/Debit Card', 'Mobile Banking', 'Bank Transfer'];
export const MOBILE_WALLETS = ['bKash', 'Nagad', 'Rocket', 'Upay'];

export const RESERVATION_SOURCES = [
    'Walk-In', 'Phone', 'Online',
    'Travel Agent', 'Corporate'
];

export const RESERVATION_STATUSES = [
    'Confirmed', 'Confirmation Pending', 'Cancelled', 'No Show'
];

export const COUNTRIES = [
    'Bangladesh', 'India', 'Nepal', 'Sri Lanka', 'Pakistan', 'China',
    'Malaysia', 'Thailand', 'Singapore', 'United Kingdom', 'United States',
    'Saudi Arabia', 'United Arab Emirates', 'Australia', 'Other'
];

export const PURPOSES = ['Tourism', 'Business', 'Conference', 'Transit', 'Other'];
export const OCCUPATIONS = ['Businessman', 'Doctor', 'Engineer', 'Teacher', 'Student', 'Govt. Employee', '', 'Other'];

export const CURRENT_USER = {
    id: 'usr_001',
    name: 'Ratul Hasan',
    initials: 'RH',
    role: 'Front Desk',
};


/* ---------------------------------------------------- rooms */

const FIRST = ['Sumit', 'Rahman', 'Nusrat', 'Karim', 'Farhana', 'Imran', 'Ayesha', 'Tanvir', 'Sadia', 'Rakib',
    'Mahmud', 'Shabnam', 'Arif', 'Priya', 'Zahid', 'Rumana', 'Nabil', 'Tasnim', 'Jubayer', 'Mitali',
    'David', 'Emily', 'Chen', 'Anjali', 'Michael'];
const LAST = ['Hasan', 'Chowdhury', 'Islam', 'Akter', 'Ahmed', 'Begum', 'Khan', 'Sarkar', 'Roy', 'Uddin',
    'Mia', 'Talukder', 'Bhuiyan', 'Das', 'Haque', 'Tucker', 'Matthews', 'Wei', 'Sharma', 'Foster'];

const pick = (arr, i) => arr[i % arr.length];

function buildRooms() {
    const rooms = [];
    const layout = [
        { floor: 2, count: 12, type: 'STD_HV' },
        { floor: 3, count: 12, type: 'STD_SV' },
        { floor: 4, count: 12, type: 'DLX_C' },
        { floor: 5, count: 10, type: 'DLX_C' },
        { floor: 6, count: 10, type: 'DLX_P' },
        { floor: 7, count: 8, type: 'DLX_P' },
        { floor: 8, count: 4, type: 'PRES' }
    ];

    let seq = 0;
    for (const block of layout) {
        for (let i = 1; i <= block.count; i++) {
            const number = `${block.floor}${String(i).padStart(2, '0')}`;
            const t = ROOM_TYPES.find((x) => x.id === block.type);

            // Deterministic but varied status distribution.
            const r = (seq * 7 + block.floor * 3) % 20;
            let occupancy = 'VACANT';
            let housekeeping = 'CLEAN';
            let guest = null;
            let flags = [];

            if (r < 10) {
                occupancy = 'OCCUPIED';
                housekeeping = 'DIRTY';
                guest = {
                    name: `${pick(FIRST, seq)} ${pick(LAST, seq + 3)}`,
                    pax: 1 + (seq % 3),
                    arrival: addDays(todayISO(), -1 - (seq % 3)),
                    departure: addDays(todayISO(), (seq % 4)),
                    balancePaisa: toPaisa(1500 + (seq % 9) * 620),
                    groupNo: seq % 6 === 0 ? '2183' : null,
                    noPost: seq % 11 === 0,
                    vip: seq % 13 === 0
                };
                if (guest.departure === todayISO()) flags.push('DUE');
                if (guest.groupNo) flags.push('GRP');
                if (guest.noPost) flags.push('NP');
                if (guest.vip) flags.push('VIP');
                if (guest.balancePaisa > toPaisa(6000)) flags.push('BAL');
            } else if (r < 13) {
                occupancy = 'VACANT';
                housekeeping = 'DIRTY';
            } else if (r < 17) {
                occupancy = 'VACANT';
                housekeeping = 'INSPECTED';
            } else if (r === 17) {
                occupancy = 'OUT_OF_SERVICE';
                housekeeping = 'DIRTY';
            } else if (r === 18) {
                occupancy = 'HOUSE_USE';
                housekeeping = 'CLEAN';
                guest = { name: 'Duty manager', pax: 1, arrival: addDays(todayISO(), -2), departure: addDays(todayISO(), 5), balancePaisa: 0 };
            } else {
                occupancy = 'VACANT';
                housekeeping = 'CLEAN';
            }

            rooms.push({
                id: `room_${number}`,
                number,
                floor: block.floor,
                roomTypeId: block.type,
                roomTypeName: t.name,
                rackPaisa: t.rackPaisa,
                description: t.name.includes('Sea') ? 'Balcony facing the beach' : 'Quiet side, hill facing',
                occupancy,
                housekeeping,
                guest,
                flags,
                outOfServiceReason: occupancy === 'OUT_OF_SERVICE' ? 'AC compressor replacement' : null
            });
            seq++;
        }
    }
    return rooms;
}

/* ---------------------------------------------------- reservations */

function buildReservations(rooms) {
    const list = [];
    const t = todayISO();

    // Anchor a few rows on today so the default "Today" filter is never empty.
    const plan = [
        { offsetIn: 0, nights: 2, status: 'Confirmed', source: 'Walk-In' },
        { offsetIn: 0, nights: 1, status: 'Confirmed', source: 'Phone' },
        { offsetIn: 0, nights: 4, status: 'Confirmation Pending', source: 'Agoda' },
        { offsetIn: 0, nights: 3, status: 'Confirmed', source: 'Booking.com' },
        { offsetIn: 0, nights: 2, status: 'Confirmed', source: 'ShareTrip' },
        { offsetIn: 0, nights: 6, status: 'Confirmed', source: 'Travel Agent' },
        { offsetIn: -2, nights: 4, status: 'In-House', source: 'Booking.com' },
        { offsetIn: -1, nights: 3, status: 'In-House', source: 'Walk-In' },
        { offsetIn: -3, nights: 5, status: 'In-House', source: 'Corporate' },
        { offsetIn: -1, nights: 2, status: 'In-House', source: 'Phone' },
        { offsetIn: 1, nights: 2, status: 'Confirmed', source: 'Website' },
        { offsetIn: 1, nights: 1, status: 'Confirmation Pending', source: 'Agoda' },
        { offsetIn: 2, nights: 3, status: 'Confirmed', source: 'Booking.com' },
        { offsetIn: 2, nights: 2, status: 'Confirmed', source: 'Travel Agent' },
        { offsetIn: 3, nights: 4, status: 'Confirmed', source: 'Corporate' },
        { offsetIn: 4, nights: 2, status: 'Confirmed', source: 'Website' },
        { offsetIn: 5, nights: 3, status: 'Confirmed', source: 'Agoda' },
        { offsetIn: -5, nights: 2, status: 'Checked Out', source: 'Walk-In' },
        { offsetIn: -6, nights: 3, status: 'Checked Out', source: 'Phone' },
        { offsetIn: -4, nights: 1, status: 'No Show', source: 'Booking.com' },
        { offsetIn: -2, nights: 2, status: 'Cancelled', source: 'Agoda' },
        { offsetIn: 6, nights: 5, status: 'Confirmed', source: 'ShareTrip' },
        { offsetIn: 7, nights: 2, status: 'Confirmation Pending', source: 'Email' },
        { offsetIn: 8, nights: 3, status: 'Confirmed', source: 'Corporate' },
        { offsetIn: 0, nights: 2, status: 'Confirmed', source: 'Walk-In' },
        { offsetIn: 1, nights: 3, status: 'Confirmed', source: 'Phone' }
    ];

    plan.forEach((row, i) => {
        const type = ROOM_TYPES[i % ROOM_TYPES.length];
        const roomCount = i % 7 === 0 ? 2 : 1;
        const checkIn = addDays(t, row.offsetIn);
        const checkOut = addDays(checkIn, row.nights);
        const first = pick(FIRST, i * 3);
        const last = pick(LAST, i * 5 + 1);

        const discountPct = i % 5 === 0 ? 10 : 0;
        const offerPaisa = type.rackPaisa - Math.round((type.rackPaisa * discountPct) / 100);
        const roomTotal = offerPaisa * row.nights * roomCount;
        const svc = Math.round((roomTotal * PROPERTY.serviceChargePct) / 100);
        const vat = Math.round(((roomTotal + svc) * PROPERTY.vatPct) / 100);
        const total = roomTotal + svc + vat;

        const hasAdvance = ['Booking.com', 'Agoda', 'ShareTrip', 'Website', 'Travel Agent'].includes(row.source) || i % 4 === 0;
        const advancePaisa = hasAdvance ? Math.min(total, toPaisa(2000 + (i % 4) * 1500)) : 0;

        // Give in-house reservations a real room so the grid and list agree.
        const occupiedRooms = rooms.filter((r) => r.occupancy === 'OCCUPIED');
        const vacantRooms = rooms.filter((r) => r.occupancy === 'VACANT');
        const assigned =
            row.status === 'In-House' && occupiedRooms.length
                ? [occupiedRooms[i % occupiedRooms.length].number]
                : (row.checkIn === t && ['Confirmed', 'Confirmation Pending'].includes(row.status) && vacantRooms.length > 0)
                    ? [vacantRooms[i % vacantRooms.length].number]
                    : [];

        list.push({
            id: uid('res'),
            reservationNo: `817${String(281920000 + i * 137).slice(0, 9)}`,
            firstName: first,
            lastName: last,
            gender: i % 3 === 0 ? 'Female' : 'Male',
            mobile: `01${7 + (i % 3)}${String(10000000 + i * 137).slice(0, 8)}`,
            email: `${first.toLowerCase()}.${last.toLowerCase()}@example.com`,
            country: i % 6 === 0 ? 'India' : i % 9 === 0 ? 'United Kingdom' : 'Bangladesh',
            occupation: pick(OCCUPATIONS, i),
            companyName: row.source === 'Corporate' ? 'Beximco Ltd.' : '',
            address: i % 2 ? 'Dhanmondi, Dhaka' : 'Agrabad, Chattogram',
            nid: `19${90 + (i % 9)}${String(7712000000 + i * 991).slice(0, 10)}`,
            purpose: pick(PURPOSES, i),
            comingFrom: i % 2 ? 'Dhaka' : 'Chattogram',
            travelAgency: row.source === 'Travel Agent',
            agencyName: row.source === 'Travel Agent' ? 'Sunrise Tours' : '',

            dateBooked: addDays(checkIn, -(2 + (i % 10))),
            checkIn,
            checkOut,
            nights: row.nights,
            pax: 1 + (i % 3),
            child: i % 4 === 0 ? 1 : 0,
            extraBed: i % 6 === 0 ? 1 : 0,
            roomTypeId: type.id,
            roomTypeName: type.name,
            roomCount,
            roomNumbers: assigned,
            packageId: i % 5 === 0 ? 'bb' : 'none',
            inclusions: i % 5 === 0 ? ['Breakfast'] : [],

            rackPaisa: type.rackPaisa,
            discountPct,
            offerPaisa,
            totalPaisa: total,
            advancePaisa,
            advanceMethod: advancePaisa ? (i % 2 ? 'Mobile Banking' : 'Credit/Debit Card') : null,
            advanceRef: advancePaisa ? (i % 2 ? `bKash TrxID 8HK${String(4000 + i)}L2` : `AUTH ${String(552000 + i)}`) : null,
            advanceDate: addDays(checkIn, -(1 + (i % 8))),

            status: row.status,
            source: row.source,
            remarks: i % 7 === 0 ? 'Requests a high floor away from the lift.' : ''
        });
    });

    return list;
}

export const DEMO_ROOMS = buildRooms();
export const DEMO_RESERVATIONS = buildReservations(DEMO_ROOMS);

