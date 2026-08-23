import { el, clear, icon, formatBDT, formatDate, initials, todayISO, nightsBetween } from '../utils.js';
import {
    button, createDrawer, defList, emptyState, resolveStatus,
    statusVars, STATUS, toast, callout
} from '../ui.js';
import { getRoomGrid, getReservations, updateHousekeeping, releaseRoom, blockRoom } from '../api.js';

const FLAG_LABEL = {
    DUE: 'Due out today', GRP: 'Group booking', NP: 'No post', BAL: 'Balance over limit', VIP: 'VIP guest'
};

export function createHomeView({ navigate }) {
    const root = el('div', { class: 'page' });
    const body = el('div', { class: 'page__body' });
    const drawer = createDrawer();

    let state = { rooms: [], counts: null, businessDate: null, todayArrivals: [], filter: 'all', selected: null, loading: true };

    /* ------------------------------------------------ header */

    const refreshBtn = button({
        label: 'Refresh', kind: 'ghost', iconName: 'refresh',
        onclick: () => load(true)
    });

    const dateEl = el('div', { class: 'page__date', text: '—' });

    const head = el('div', { class: 'page__head' },
        el('div', { class: 'dash-head__left' },
            el('h1', { class: 'page__title', text: 'Dashboard' }),
            el('div', { class: 'dash-head__date' },
                dateEl
            )
        ),
        el('div', { class: 'page__actions' },
            button({ label: 'Refresh', kind: 'ghost', iconName: 'refresh', onclick: () => load(true) }),
            button({
                label: 'New Reservation',
                kind: 'neutral',
                iconName: 'calendar',
                onclick: () => navigate('#/registration?mode=reservation')
            }),
            button({
                label: 'Check-in',
                kind: 'success',
                iconName: 'key',
                onclick: () => navigate('#/registration?mode=walkin')
            })
        )
    );

    root.append(head, body, drawer.scrim, drawer.panel);

    /* ------------------------------------------------ status helper */

    function getRoomDisplayStatus(room, todayArrivals, businessDate) {
        if (room.occupancy === 'OUT_OF_SERVICE' || room.occupancy === 'OUT_OF_ORDER') {
            return { code: 'OS', label: 'Out of Service', bg: 'var(--c-state-oo-bg)', border: 'var(--c-state-oo)', text: 'var(--c-state-oo-text)' };
        }
        if (room.occupancy === 'HOUSE_USE') {
            return { code: 'HU', label: 'House use', bg: 'var(--c-state-hu-bg)', border: 'var(--c-state-hu)', text: 'var(--c-state-hu-text)' };
        }
        if (room.occupancy === 'BLOCKED') {
            return { code: 'BL', label: 'Blocked/Hold', bg: 'var(--c-state-bl-bg)', border: 'var(--c-state-bl)', text: 'var(--c-state-bl-text)' };
        }
        if (room.occupancy === 'OCCUPIED') {
            const isDue = room.guest?.departure === businessDate;
            return {
                code: 'OC',
                label: 'Occupied',
                bg: 'var(--c-state-oc-bg)',
                border: 'var(--c-state-oc)',
                text: 'var(--c-state-oc-text)',
                isDue
            };
        }
        // Check if there is an arrival today for this room
        const arrival = (todayArrivals || []).find(res => res.roomNumbers && res.roomNumbers.includes(room.number));
        if (arrival) {
            return {
                code: 'AR',
                label: 'Arrival',
                bg: 'var(--c-state-ar-bg)',
                border: 'var(--c-state-ar)',
                text: 'var(--c-state-ar-text)',
                guestName: `${arrival.firstName} ${arrival.lastName}`,
                nights: arrival.nights,
                mobile: arrival.mobile,
                pax: arrival.pax,
                eta: arrival.remarks.match(/ETA\s*(\d{2}:\d{2})/i)?.[1] || '14:00'
            };
        }
        if (room.housekeeping === 'DIRTY') {
            return { code: 'VD', label: 'Dirty', bg: 'var(--c-state-vd-bg)', border: 'var(--c-state-vd)', text: 'var(--c-state-vd-text)' };
        }
        return { code: 'VC', label: 'Ready', bg: 'var(--c-state-vc-bg)', border: 'var(--c-state-vc)', text: 'var(--c-state-vc-text)' };
    }

    /* ------------------------------------------------ pieces */

    function capsuleFilters() {
        const list = state.rooms;
        const today = state.businessDate;

        const counts = {
            all: list.length,
            occupied: list.filter(r => r.occupancy === 'OCCUPIED').length,
            arrivals: list.filter(r => r.occupancy === 'VACANT' && state.todayArrivals.some(res => res.roomNumbers?.includes(r.number))).length + state.todayArrivals.filter(r => !r.roomNumbers?.length).length,
            departures: list.filter(r => r.occupancy === 'OCCUPIED' && r.guest?.departure === today).length,
            vacantClean: list.filter(r => r.occupancy === 'VACANT' && (r.housekeeping === 'CLEAN' || r.housekeeping === 'INSPECTED')).length,
            dirty: list.filter(r => r.housekeeping === 'DIRTY').length,
            outOfOrder: list.filter(r => r.occupancy === 'OUT_OF_ORDER' || r.occupancy === 'OUT_OF_SERVICE').length,
            houseUse: list.filter(r => r.occupancy === 'HOUSE_USE').length,
            blocked: list.filter(r => r.occupancy === 'BLOCKED').length
        };

        const filters = [
            { id: 'all', label: 'All', count: counts.all, code: null, codeStyle: null },
            { id: 'occupied', label: 'Occupied', count: counts.occupied, code: 'OC', codeStyle: { background: 'var(--c-state-oc-bg)', color: 'var(--c-state-oc-text)' } },
            { id: 'arrivals', label: 'Arrivals Today', count: counts.arrivals, code: 'AR', codeStyle: { background: 'var(--c-state-ar-bg)', color: 'var(--c-state-ar-text)' } },
            { id: 'departures', label: 'Departures Today', count: counts.departures, code: 'DT', codeStyle: { background: '#fff0f0', color: '#c92a2a' } },
            { id: 'vacant_clean', label: 'Vacant Clean', count: counts.vacantClean, code: 'VC', codeStyle: { background: 'var(--c-state-vc-bg)', color: 'var(--c-state-vc-text)' } },
            { id: 'dirty', label: 'Dirty', count: counts.dirty, code: 'VD', codeStyle: { background: 'var(--c-state-vd-bg)', color: 'var(--c-state-vd-text)' } },
            { id: 'out_of_order', label: 'Out of Service', count: counts.outOfOrder, code: 'OS', codeStyle: { background: 'var(--c-state-oo-bg)', color: 'var(--c-state-oo-text)' } },
            { id: 'house_use', label: 'House Use', count: counts.houseUse, code: 'HU', codeStyle: { background: 'var(--c-state-hu-bg)', color: 'var(--c-state-hu-text)' } },
        ];

        return el('div', { class: 'capsule-filters' },
            filters.map(f => {
                if (f.count === 0 && f.id !== 'all') return null;
                const isActive = state.filter === f.id;
                return el('button', {
                    type: 'button',
                    class: `capsule-filter${isActive ? ' is-active' : ''}`,
                    onclick: () => { state.filter = f.id; paint(); }
                },
                    f.code
                        ? el('span', { class: 'capsule-filter__code', text: f.code, style: f.codeStyle })
                        : null,
                    el('span', { class: 'capsule-filter__label', text: f.label }),
                    el('span', { class: 'capsule-filter__count', text: String(f.count) })
                );
            })
        );
    }

    function tile(room) {
        const s = getRoomDisplayStatus(room, state.todayArrivals, state.businessDate);
        const isSelected = state.selected === room.number;

        let guestName = '';
        let sub = '—';

        if (s.code === 'OC') {
            guestName = room.guest?.name || 'Guest';
            const nights = room.guest ? (nightsBetween(room.guest.arrival, room.guest.departure) || 1) : 1;
            sub = `${nights} night${nights === 1 ? '' : 's'}`;
        } else if (s.code === 'AR') {
            guestName = s.guestName;
            const nights = s.nights || 1;
            sub = `${nights} night${nights === 1 ? '' : 's'}`;
        } else if (s.code === 'HU') {
            guestName = room.guest?.name || 'Staff';
            const nights = room.guest ? (nightsBetween(room.guest.arrival, room.guest.departure) || 1) : 1;
            sub = `${nights} night${nights === 1 ? '' : 's'}`;
        } else if (s.code === 'VD') {
            guestName = 'Dirty';
        } else if (s.code === 'VC') {
            guestName = 'Ready';
        } else if (s.code === 'OS') {
            guestName = 'Out of Service';
        } else if (s.code === 'BL') {
            guestName = 'Blocked / Hold';
        }

        return el('button', {
            type: 'button',
            class: `room-card${isSelected ? ' is-selected' : ''}`,
            style: {
                border: `1px solid ${s.border}`,
                borderLeft: `5px solid ${s.border}`,
                background: s.bg
            },
            onclick: () => openRoom(room)
        },
            el('div', { class: 'room-card__header' },
                el('span', { class: 'room-card__number', text: room.number }),
                el('span', {
                    class: 'room-card__tag',
                    text: s.code,
                    style: {
                        background: s.border,
                        color: '#fff'
                    }
                })
            ),
            el('div', { class: 'room-card__body' },
                el('div', { class: 'room-card__guest', text: guestName }),
                el('div', { class: 'room-card__sub', text: sub })
            )
        );
    }

    function grid(rooms) {
        const byFloor = new Map();
        for (const r of rooms) {
            if (!byFloor.has(r.floor)) byFloor.set(r.floor, []);
            byFloor.get(r.floor).push(r);
        }
        const wrap = el('div', {});
        [...byFloor.keys()].sort((a, b) => a - b).forEach((floor) => {
            const list = byFloor.get(floor).sort((a, b) => a.number.localeCompare(b.number));
            const visible = list.filter((room) => {
                if (!state.filter || state.filter === 'all') return true;
                const s = getRoomDisplayStatus(room, state.todayArrivals, state.businessDate);
                if (state.filter === 'occupied') return s.code === 'OC';
                if (state.filter === 'arrivals') return s.code === 'AR';
                if (state.filter === 'departures') return s.code === 'OC' && s.isDue;
                if (state.filter === 'vacant_clean') return s.code === 'VC';
                if (state.filter === 'dirty') return s.code === 'VD';
                if (state.filter === 'out_of_order') return s.code === 'OS';
                if (state.filter === 'house_use') return s.code === 'HU';
                if (state.filter === 'blocked') return s.code === 'BL';
                return true;
            });
            if (!visible.length) return;
            wrap.append(
                el('section', { class: 'floor-section' },
                    el('div', { class: 'floor-title', text: `Floor ${floor} · ${visible.length} room${visible.length === 1 ? '' : 's'}` }),
                    el('div', { class: 'room-grid-layout' }, visible.map(tile))
                )
            );
        });
        return wrap;
    }

    /* ------------------------------------------------ drawer */

    function openRoom(room) {
        state.selected = room.number;
        paint();

        const s = getRoomDisplayStatus(room, state.todayArrivals, state.businessDate);
        const occupied = room.occupancy === 'OCCUPIED';
        const houseUse = room.occupancy === 'HOUSE_USE';

        const content = el('div', { style: { display: 'flex', flexDirection: 'column', gap: '20px' } });
        const actions = [];

        if (occupied || houseUse) {
            // Find active in-house reservation
            const activeRes = (state.allReservations || []).find(r =>
                r.status === 'In-House' && r.roomNumbers && r.roomNumbers.includes(room.number)
            );

            const name = activeRes ? `${activeRes.firstName} ${activeRes.lastName}` : (room.guest?.name || 'Guest');
            const mobile = activeRes ? activeRes.mobile : '—';
            const paxVal = activeRes ? activeRes.pax : (room.guest?.pax || 1);
            const pax = `${paxVal} Person${paxVal === 1 ? '' : 's'}`;
            const arrival = activeRes ? activeRes.checkIn : (room.guest?.arrival || '');
            const departure = activeRes ? activeRes.checkOut : (room.guest?.departure || '');
            const nights = activeRes ? activeRes.nights : (nightsBetween(arrival, departure) || 1);

            const otherRooms = activeRes ? activeRes.roomNumbers.filter(num => num !== room.number) : [];
            const otherRoomsText = otherRooms.length > 0 ? otherRooms.join(', ') : 'None';

            // Billing
            const total = activeRes ? activeRes.totalPaisa : ((room.guest?.balancePaisa || 0) + (activeRes ? activeRes.advancePaisa : 0));
            const paid = activeRes ? activeRes.advancePaisa : 0;
            const balance = activeRes ? (activeRes.totalPaisa - activeRes.advancePaisa) : (room.guest?.balancePaisa || 0);

            const remarks = activeRes ? (activeRes.remarks || 'No remarks') : 'None';
            const inclusions = activeRes ? (activeRes.inclusions || []) : [];

            // Add Guest Info Section
            content.append(
                el('div', { class: 'drawer-section' },
                    el('h3', { class: 'drawer-section-title', text: 'Guest Information' }),
                    defList([
                        ['Guest Name', name],
                        ['Mobile No', mobile],
                        ['Pax / Occupants', pax],
                        ['Stay Period', `${formatDate(arrival)} → ${formatDate(departure)}`],
                        ['Duration', `${nights} Night${nights === 1 ? '' : 's'}`],
                        ['Other Rooms', otherRoomsText]
                    ])
                )
            );

            // Add Financials Section
            content.append(
                el('div', { class: 'drawer-section' },
                    el('h3', { class: 'drawer-section-title', text: 'Billing & Folio Summary' }),
                    el('div', { class: 'drawer-billing-card' },
                        el('div', { class: 'drawer-billing-item' },
                            el('span', { class: 'drawer-billing-label', text: 'Total' }),
                            el('span', { class: 'drawer-billing-value', text: formatBDT(total) })
                        ),
                        el('div', { class: 'drawer-billing-item' },
                            el('span', { class: 'drawer-billing-label', text: 'Paid' }),
                            el('span', { class: 'drawer-billing-value is-success', text: formatBDT(paid) })
                        ),
                        el('div', { class: 'drawer-billing-item' },
                            el('span', { class: 'drawer-billing-label', text: 'Balance' }),
                            el('span', { class: 'drawer-billing-value is-danger', text: formatBDT(balance) })
                        )
                    )
                )
            );

            // Add Extras Section
            const incBadges = inclusions.length > 0
                ? inclusions.map(inc => el('span', { class: 'drawer-badge is-blue', text: inc }))
                : [el('span', { text: 'No inclusions' })];

            content.append(
                el('div', { class: 'drawer-section' },
                    el('h3', { class: 'drawer-section-title', text: 'Inclusions & Remarks' }),
                    defList([
                        ['Remarks / Requests', remarks]
                    ]),
                    el('div', { class: 'drawer-badge-group', style: { marginTop: '12px' } }, ...incBadges)
                )
            );

            // Actions for Occupied
            if (occupied) {
                actions.push(
                    button({ label: 'View Folio', kind: 'primary', iconName: 'receipt', onclick: () => toast('Folio detail view opens billing panel.') }),
                    button({ label: 'Post Charge', kind: 'neutral', iconName: 'plus', onclick: () => toast('Post charge window opened.') }),
                    button({ label: 'Room Move', kind: 'neutral', iconName: 'refresh', onclick: () => toast('Room Move initiated.') }),
                    button({ label: 'Extend Stay', kind: 'neutral', iconName: 'calendar', onclick: () => toast('Stay extension requested.') }),
                    button({
                        label: 'Check-out', kind: 'danger', iconName: 'check',
                        onclick: async () => {
                            if (confirm(`Are you sure you want to check out guest from Room ${room.number}?`)) {
                                await releaseRoom(room.number);
                                toast(`Checked out Room ${room.number} successfully.`, 'ok');
                                drawer.close();
                                load(true);
                            }
                        }
                    })
                );
            } else {
                // House use actions
                actions.push(
                    button({
                        label: 'Release Room', kind: 'primary',
                        onclick: async () => {
                            await releaseRoom(room.number);
                            toast(`House use ended. Room ${room.number} is now vacant clean.`, 'ok');
                            drawer.close();
                            load(true);
                        }
                    })
                );
            }

        } else if (s.code === 'AR') {
            // Find incoming arrival reservation
            const arrivalRes = (state.allReservations || []).find(r =>
                ['Confirmed', 'Confirmation Pending'].includes(r.status) &&
                r.roomNumbers && r.roomNumbers.includes(room.number)
            );

            const name = arrivalRes ? `${arrivalRes.firstName} ${arrivalRes.lastName}` : 'Incoming Guest';
            const mobile = arrivalRes ? arrivalRes.mobile : '—';
            const paxVal = arrivalRes ? arrivalRes.pax : 2;
            const pax = `${paxVal} Person${paxVal === 1 ? '' : 's'}`;
            const arrival = arrivalRes ? arrivalRes.checkIn : state.businessDate;
            const departure = arrivalRes ? arrivalRes.checkOut : '';
            const nights = arrivalRes ? arrivalRes.nights : 1;
            const remarks = arrivalRes ? (arrivalRes.remarks || 'No special requests') : 'No remarks';
            const inclusions = arrivalRes ? (arrivalRes.inclusions || []) : [];

            // Billing
            const total = arrivalRes ? arrivalRes.totalPaisa : room.rackPaisa;
            const paid = arrivalRes ? arrivalRes.advancePaisa : 0;
            const balance = arrivalRes ? (arrivalRes.totalPaisa - arrivalRes.advancePaisa) : room.rackPaisa;

            content.append(
                el('div', { class: 'drawer-section' },
                    el('h3', { class: 'drawer-section-title', text: 'Incoming Arrival Details' }),
                    defList([
                        ['Guest Name', name],
                        ['Mobile No', mobile],
                        ['Pax / Occupants', pax],
                        ['Expected Arrival', `${formatDate(arrival)} (ETA ${s.eta})`],
                        ['Expected Stay', `${formatDate(arrival)} → ${formatDate(departure)}`],
                        ['Duration', `${nights} Night${nights === 1 ? '' : 's'}`]
                    ])
                )
            );

            content.append(
                el('div', { class: 'drawer-section' },
                    el('h3', { class: 'drawer-section-title', text: 'Reservation Deposit Summary' }),
                    el('div', { class: 'drawer-billing-card' },
                        el('div', { class: 'drawer-billing-item' },
                            el('span', { class: 'drawer-billing-label', text: 'Est. Total' }),
                            el('span', { class: 'drawer-billing-value', text: formatBDT(total) })
                        ),
                        el('div', { class: 'drawer-billing-item' },
                            el('span', { class: 'drawer-billing-label', text: 'Deposit Paid' }),
                            el('span', { class: 'drawer-billing-value is-success', text: formatBDT(paid) })
                        ),
                        el('div', { class: 'drawer-billing-item' },
                            el('span', { class: 'drawer-billing-label', text: 'Balance Due' }),
                            el('span', { class: 'drawer-billing-value is-danger', text: formatBDT(balance) })
                        )
                    )
                )
            );

            // Add Extras Section
            const incBadges = inclusions.length > 0
                ? inclusions.map(inc => el('span', { class: 'drawer-badge is-blue', text: inc }))
                : [el('span', { text: 'No inclusions' })];

            content.append(
                el('div', { class: 'drawer-section' },
                    el('h3', { class: 'drawer-section-title', text: 'Inclusions & Remarks' }),
                    defList([
                        ['Remarks / Special Requests', remarks]
                    ]),
                    el('div', { class: 'drawer-badge-group', style: { marginTop: '12px' } }, ...incBadges)
                )
            );

            // Actions for Arrival
            actions.push(
                button({
                    label: 'Perform Check-in', kind: 'success', iconName: 'key',
                    onclick: () => navigate(`#/registration?mode=walkin&room=${room.number}&resId=${arrivalRes?.id || ''}`)
                }),
                button({
                    label: 'Block/Hold Room', kind: 'neutral',
                    onclick: async () => {
                        const reason = prompt('Enter block reason:');
                        if (reason) {
                            await blockRoom(room.number, reason);
                            toast(`Room ${room.number} placed on block/hold`, 'ok');
                            drawer.close();
                            load(true);
                        }
                    }
                })
            );

        } else if (room.occupancy === 'VACANT') {
            // Vacant Clean (Ready) or Vacant Dirty
            const isDirty = room.housekeeping === 'DIRTY';

            content.append(
                el('div', { class: 'drawer-section' },
                    el('h3', { class: 'drawer-section-title', text: 'Room Specifications' }),
                    defList([
                        ['Room Status', isDirty ? 'Vacant Dirty (VD)' : 'Vacant Clean (VC) - Ready'],
                        ['Room Type', room.roomTypeName],
                        ['Standard Rack Rate', `${formatBDT(room.rackPaisa)} per night ++`],
                        ['Features', room.description || 'Standard suite features']
                    ])
                )
            );

            if (isDirty) {
                content.append(
                    el('div', {},
                        callout('warn', el('b', { text: 'Awaiting Service. ' }),
                            'Housekeeping must clear and inspect this room before check-in. Walk-in bookings are restricted.'))
                );

                actions.push(
                    button({
                        label: 'Mark Clean / Ready', kind: 'success', iconName: 'check',
                        onclick: async () => {
                            await updateHousekeeping(room.number, 'CLEAN');
                            toast(`Room ${room.number} is now marked clean & ready.`, 'ok');
                            drawer.close();
                            load(true);
                        }
                    }),
                    button({
                        label: 'Block/Hold Room', kind: 'neutral',
                        onclick: async () => {
                            const reason = prompt('Enter blocking reason:');
                            if (reason) {
                                await blockRoom(room.number, reason);
                                toast(`Room ${room.number} blocked.`, 'ok');
                                drawer.close();
                                load(true);
                            }
                        }
                    })
                );
            } else {
                content.append(
                    el('div', {},
                        callout('ok', el('b', { text: 'Ready for Check-in. ' }),
                            'This room has been cleaned, inspected, and is ready for walk-in arrivals.'))
                );

                actions.push(
                    button({
                        label: 'Walk-in Check-in', kind: 'success', iconName: 'key',
                        onclick: () => navigate(`#/registration?mode=walkin&room=${room.number}`)
                    }),
                    button({
                        label: 'Block/Hold Room', kind: 'neutral',
                        onclick: async () => {
                            const reason = prompt('Enter blocking reason:');
                            if (reason) {
                                await blockRoom(room.number, reason);
                                toast(`Room ${room.number} blocked.`, 'ok');
                                drawer.close();
                                load(true);
                            }
                        }
                    })
                );
            }

        } else if (room.occupancy === 'BLOCKED' || room.occupancy === 'OUT_OF_SERVICE') {
            const isOOS = room.occupancy === 'OUT_OF_SERVICE';

            content.append(
                el('div', { class: 'drawer-section' },
                    el('h3', { class: 'drawer-section-title', text: isOOS ? 'Maintenance Details' : 'Block / Hold Details' }),
                    defList([
                        ['Room State', isOOS ? 'Out of Service (OS)' : 'Blocked / Hold'],
                        ['Reason', room.outOfServiceReason || 'Administrative hold'],
                        ['Room Type', room.roomTypeName],
                        ['Location', `Floor ${room.floor}`]
                    ])
                )
            );

            actions.push(
                button({
                    label: 'Release Room / Set Ready', kind: 'primary',
                    onclick: async () => {
                        await releaseRoom(room.number);
                        toast(`Room ${room.number} is released to Vacant Clean status.`, 'ok');
                        drawer.close();
                        load(true);
                    }
                })
            );
        }

        drawer.open({
            title: `Room ${room.number}`,
            subtitle: `${s.label} · ${room.roomTypeName}`,
            content, actions
        });
    }

    /* ------------------------------------------------ paint */

    function paint() {
        clear(body);
        const iso = state.businessDate || todayISO();
        const d = new Date(iso + 'T00:00:00');
        const longDate = d.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });
        dateEl.textContent = longDate;

        if (state.loading) {
            body.append(el('div', { class: 'capsule-filters' },
                Array.from({ length: 6 }, () => el('div', { class: 'skeleton', style: { width: '80px', height: '32px', borderRadius: 'var(--r-pill)' } }))));
            body.append(el('div', { class: 'room-grid-layout' },
                Array.from({ length: 15 }, () => el('div', { class: 'skeleton', style: { height: '84px' } }))));
            return;
        }

        body.append(capsuleFilters());

        if (!state.rooms.length) {
            body.append(emptyState('No rooms match this status', 'Clear the filter to see the full grid.'));
            return;
        }
        body.append(grid(state.rooms));
    }

    /* ------------------------------------------------ data */

    async function load(announce) {
        state.loading = true;
        paint();
        try {
            const data = await getRoomGrid();
            const resData = await getReservations();
            state.rooms = data.rooms;
            state.counts = data.counts;
            state.businessDate = data.businessDate;
            state.allReservations = resData.reservations;
            state.todayArrivals = resData.reservations.filter(res => res.checkIn === data.businessDate && ['Confirmed', 'Confirmation Pending'].includes(res.status));
        } catch (e) {
            console.error(e);
            toast('Failed to load dashboard data', 'err');
        }
        state.loading = false;
        paint();
        if (announce) toast('Dashboard refreshed', 'ok', 1800);
    }

    return {
        root,
        async mount() { await load(false); },
        refresh: () => load(true),
        destroy() { drawer.close(); }
    };
}
