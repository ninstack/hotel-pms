/**
 * views/dashboard.js - the room grid. Landing screen.
 *
 * No search box and no filter dropdowns: search belongs on Reservations.
 * The status legend stays, because it is needed to read the grid at all,
 * and it doubles as a one-click filter.
 */

import { el, render, clear, icon } from '../core/dom.js';
import { formatMoney } from '../core/money.js';
import { formatDate, nightsBetween } from '../core/dates.js';
import { EVENTS } from '../core/runtime.js';
import { OCCUPANCY, HOUSEKEEPING, isAssignable } from '../domain/roomStatus.js';
import {
    button, kpiStrip, statusChip, flagChip, callout, defList, emptyState, skeleton
} from '../ui/primitives.js';
import { createDrawer, toast, toastResult, confirmDialog } from '../ui/overlays.js';
import { openRoomMove, openExtendStay, openBlockRoom, openPostCharge, openCollectPayment, openAddRoomToGroup } from './modals.js';

export function createDashboardView({ services, session, bus, navigate }) {
    const root = el('div', { class: 'page' });
    const body = el('div', { class: 'page__body' });
    const drawer = createDrawer();

    const state = { grid: null, filter: null, selected: null, loading: true };
    let offBus = null;

    /* ---------------------------------------------------- header */

    const dateEl = el('div', { class: 'dash-date' });
    const head = el('div', { class: 'page__head dash-head' },
        el('div', { class: 'page__heading dash-titles' },
            el('h1', { class: 'page__title', text: 'Dashboard' }),
            dateEl),
        el('div', { class: 'page__actions' },
            button({ label: 'Refresh', kind: 'ghost', iconName: 'refresh', onclick: () => load(true) }),
            button({ label: 'New Reservation', kind: 'neutral', iconName: 'plus', onclick: () => navigate('#/reservation-form') }),
            button({
                label: 'Check In', kind: 'success', iconName: 'key',
                onclick: () => navigate('#/checkin?mode=walkin')
            })));

    root.append(head, body, ...drawer.nodes);

    /* ---------------------------------------------------- pieces */

    function kpis(stats) {
        return kpiStrip([
            { label: 'Occupancy', value: `${stats.occupancyPct}%`, note: `${stats.occupied + stats.houseUse} of ${stats.sellable} sellable`, tone: 'ok' },
            { label: 'Occupied', value: stats.occupied, note: 'rooms sold' },
            { label: 'Arrivals', value: stats.arrivals, note: 'expected today', tone: 'info' },
            { label: 'Departures', value: stats.departures, note: 'due out today', tone: 'info' },
            { label: 'Vacant clean', value: stats.vacantClean, note: 'ready to sell', tone: 'ok' },
            { label: 'Vacant dirty', value: stats.vacantDirty, note: 'awaiting service', tone: 'warn' },
            { label: 'Out of order', value: stats.outOfOrder, note: 'off inventory', tone: 'muted' },
            { label: 'Out of service', value: stats.outOfService, note: 'in inventory', tone: 'muted' }
        ]);
    }

    function capsuleFilters() {
        const list = state.grid.rooms;
        const stats = state.grid.stats;

        const counts = {
            all: list.length,
            occupied: stats.occupied,
            arrivals: list.filter(r => r.status?.code === 'AR').length,
            departures: stats.departures,
            vacantClean: stats.vacantClean,
            dirty: stats.vacantDirty,
            outOfOrder: stats.outOfOrder,
            outOfService: stats.outOfService,
            houseUse: stats.houseUse
        };

        const filters = [
            { id: 'all', label: 'All', count: counts.all, code: null, codeStyle: null },
            { id: 'occupied', label: 'Occupied', count: counts.occupied, code: 'OC', codeStyle: { background: 'var(--c-state-oc-bg)', color: 'var(--c-state-oc-text)' } },
            { id: 'vacant_clean', label: 'Vacant Clean', count: counts.vacantClean, code: 'VC', codeStyle: { background: 'var(--c-state-vc-bg)', color: 'var(--c-state-vc-text)' } },
            { id: 'dirty', label: 'Dirty', count: counts.dirty, code: 'VD', codeStyle: { background: 'var(--c-state-vd-bg)', color: 'var(--c-state-vd-text)' } },
            { id: 'out_of_order', label: 'Out of Order', count: counts.outOfOrder, code: 'OO', codeStyle: { background: 'var(--c-state-oo-bg)', color: 'var(--c-state-oo-text)' } },
            { id: 'out_of_service', label: 'Out of Service', count: counts.outOfService, code: 'OS', codeStyle: { background: 'var(--c-state-oo-bg)', color: 'var(--c-state-oo-text)' } },
            { id: 'house_use', label: 'House Use', count: counts.houseUse, code: 'HU', codeStyle: { background: 'var(--c-state-hu-bg)', color: 'var(--c-state-hu-text)' } },
        ];

        return el('div', { class: 'capsule-filters' },
            filters.map(f => {
                if (f.count === 0 && f.id !== 'all') return null;
                const isActive = state.filter === f.id;
                return el('button', {
                    type: 'button',
                    class: `capsule-filter${isActive ? ' is-active' : ''}`,
                    onclick: () => { state.filter = state.filter === f.id ? null : f.id; paint(); }
                },
                    f.code ? el('span', { class: 'capsule-filter__code', text: f.code, style: f.codeStyle }) : null,
                    el('span', { class: 'capsule-filter__label', text: f.label }),
                    el('span', { class: 'capsule-filter__count', text: String(f.count) })
                );
            })
        );
    }

    function getRoomDisplayStatus(room, businessDate) {
        if (room.occupancy === OCCUPANCY.OUT_OF_ORDER) {
            return { code: 'OO', label: 'Out of Order', bg: 'var(--c-state-oo-bg)', border: 'var(--c-state-oo)', text: 'var(--c-state-oo-text)' };
        }
        if (room.occupancy === OCCUPANCY.OUT_OF_SERVICE) {
            return { code: 'OS', label: 'Out of Service', bg: 'var(--c-state-oo-bg)', border: 'var(--c-state-oo)', text: 'var(--c-state-oo-text)' };
        }
        if (room.occupancy === OCCUPANCY.HOUSE_USE) {
            return { code: 'HU', label: 'House use', bg: 'var(--c-state-hu-bg)', border: 'var(--c-state-hu)', text: 'var(--c-state-hu-text)' };
        }
        if (room.occupancy === OCCUPANCY.OCCUPIED) {
            const isDue = room.stay?.departure === businessDate;
            return {
                code: 'OC', label: 'Occupied', bg: 'var(--c-state-oc-bg)', border: 'var(--c-state-oc)', text: 'var(--c-state-oc-text)', isDue
            };
        }
        if (room.block?.active) {
            return {
                code: 'BL', label: 'Blocked/Hold', bg: 'var(--c-state-bl-bg)', border: 'var(--c-state-bl)', text: 'var(--c-state-bl-text)',
                guestName: room.block.reservedFor
            };
        }
        // Use the canonical status from the service layer which already detects arrivals.
        if (room.status?.code === 'AR') {
            return {
                code: 'AR', label: 'Arrival expected', bg: 'var(--c-state-ar-bg)', border: 'var(--c-state-ar)', text: 'var(--c-state-ar-text)',
                guestName: room.status.guestName
            };
        }
        if (room.housekeeping === HOUSEKEEPING.DIRTY) {
            return { code: 'VD', label: 'Dirty', bg: 'var(--c-state-vd-bg)', border: 'var(--c-state-vd)', text: 'var(--c-state-vd-text)' };
        }
        return { code: 'VC', label: 'Ready', bg: 'var(--c-state-vc-bg)', border: 'var(--c-state-vc)', text: 'var(--c-state-vc-text)' };
    }

    function tile(room) {
        const s = getRoomDisplayStatus(room, state.grid.businessDate);
        const isSelected = state.selected === room.number;

        const isActiveFilter = !state.filter || state.filter === 'all' ||
            (state.filter === 'arrivals' && s.code === 'AR') ||
            (state.filter === 'occupied' && s.code === 'OC') ||
            (state.filter === 'vacant_clean' && s.code === 'VC') ||
            (state.filter === 'dirty' && s.code === 'VD') ||
            (state.filter === 'out_of_order' && s.code === 'OO') ||
            (state.filter === 'out_of_service' && s.code === 'OS') ||
            (state.filter === 'house_use' && s.code === 'HU') ||
            (state.filter === 'blocked' && s.code === 'BL');

        if (!isActiveFilter) return null;

        let guestName = '';
        let sub = '-';

        if (s.code === 'OC') {
            guestName = room.stay?.guestName || 'Guest';
            sub = room.stay?.departure === state.grid.businessDate ? 'Due out today' : `Until ${formatDate(room.stay?.departure)}`;
        } else if (s.code === 'AR') {
            guestName = s.guestName || 'Incoming';
            sub = 'Arrival';
        } else if (s.code === 'HU') {
            guestName = 'Staff';
            sub = room.stay?.departure ? `Until ${formatDate(room.stay?.departure)}` : 'House use';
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
                    class: 'room-card__tag', text: s.code,
                    style: { background: s.border, color: '#fff' }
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
        for (const room of rooms) {
            if (!byFloor.has(room.floor)) byFloor.set(room.floor, []);
            byFloor.get(room.floor).push(room);
        }

        const wrap = el('div', {});
        for (const floor of [...byFloor.keys()].sort((a, b) => a - b)) {
            const list = byFloor.get(floor).sort((a, b) => a.number.localeCompare(b.number));
            const tiles = list.map(tile).filter(Boolean);
            if (!tiles.length) continue;

            wrap.append(el('section', { class: 'floor-section' },
                el('div', { class: 'floor-title', text: `Floor ${floor} · ${tiles.length} room${tiles.length === 1 ? '' : 's'}` }),
                el('div', { class: 'room-grid-layout' }, tiles)));
        }
        return wrap;
    }

    function arrivalsTray(list) {
        if (!list.length) return null;
        const unassigned = list.filter(r => !r.roomNumbers?.length);
        const iconType = unassigned.length ? 'warn' : 'info';
        
        return el('div', { class: 'tray' },
            el('div', { class: 'tray__head' },
                icon(iconType, 15),
                el('span', { text: `${list.length} Arrival${list.length === 1 ? '' : 's'} Today` })),
            el('div', { class: 'tray__items' },
                list.map((r) => {
                    const isUnassigned = !r.roomNumbers?.length;
                    const count = Math.max(r.roomCount || 1, r.roomNumbers?.length || 0);
                    return el('button', {
                        type: 'button', class: 'tray__item',
                        onclick: () => navigate(`#/checkin?reservation=${r.id}`)
                    },
                        el('strong', { text: r.reservationNo || r.id }),
                        el('span', { text: `${r.firstName} ${r.lastName}` }),
                        isUnassigned 
                            ? el('span', { class: 'tray__meta tray__meta--warn', text: `Unassigned (${count} room${count === 1 ? '' : 's'})` })
                            : null
                    );
                })));
    }

    /* ---------------------------------------------------- drawer */

    async function openRoom(room) {
        state.selected = room.number;
        paint();

        const stay = room.stay;
        const s = getRoomDisplayStatus(room, state.grid.businessDate);
        const occupied = room.occupancy === OCCUPANCY.OCCUPIED || room.occupancy === OCCUPANCY.HOUSE_USE;
        const sellable = isAssignable(room);
        const houseUse = room.occupancy === OCCUPANCY.HOUSE_USE;
        const isDirty = room.housekeeping === HOUSEKEEPING.DIRTY;

        // Open drawer instantly with a loading skeleton so the UI feels responsive
        drawer.open({
            title: `Room ${room.number}`,
            subtitle: `${s.label} · ${room.roomTypeName}`,
            content: el('div', { style: { padding: '24px 16px' } }, skeleton(42, 6)),
            actions: []
        });

        /* Read the FOLIO for money and the GROUP for sibling rooms.
           The denormalised snapshot on the room tile carries a balance for
           fast rendering, but it has no charges/payments split and no
           knowledge of the other rooms in a group - reading it for those
           produced blank or wrong figures in this panel. */
        let fullStay = null;
        let folio = null;
        let groupRooms = [];

        if (occupied && stay?.stayId) {
            // Fetch stay and folio concurrently to reduce wait time
            const pStay = services.stay.getStay(stay.stayId);
            const pFolio = stay.folioId ? services.folio.getFolioDetail(stay.folioId) : Promise.resolve(null);

            const [fetchedStay, detail] = await Promise.all([pStay, pFolio]);
            fullStay = fetchedStay;
            if (detail?.ok) folio = detail.value;

            const groupId = fullStay?.groupId || stay?.groupId;
            if (groupId) {
                const members = await services.stay.listGroupMembers(groupId);
                groupRooms = members
                    .filter((m) => m.status === 'IN_HOUSE')
                    .flatMap((m) => m.roomNumbers)
                    .filter((n) => n !== room.number);
            }
        }

        const content = el('div', { style: { display: 'flex', flexDirection: 'column', gap: '20px' } });
        const actions = [];
        const refresh = () => { drawer.close(); load(false); };

        content.append(el('div', { class: 'drawer-room-head' },
            el('div', { style: { display: 'flex', alignItems: 'center', gap: '12px' } },
                el('div', { class: 'drawer-room-number', text: room.number }),
                el('div', { class: 'room-card__tag', text: s.code, style: { background: s.border, color: '#fff', fontSize: '13px', padding: '4px 10px' } })
            ),
            el('div', { class: 'drawer-room-type', text: room.roomTypeName })
        ));

        if (occupied) {
            const name = fullStay?.guestName || stay?.guestName || 'Staff';
            const mobile = fullStay?.mobile || '-';
            const paxVal = stay?.pax || 1;
            const pax = `${paxVal} Person${paxVal === 1 ? '' : 's'}`;
            const arrival = stay?.arrival;
            const departure = stay?.departure;
            const nights = nightsBetween(arrival, departure) || 1;

            // A group is several stays sharing a group id, one room each -
            // so the siblings come from the group, not from this stay.
            const otherRoomsText = groupRooms.length ? groupRooms.join(', ') : 'None';

            // Money always comes from the folio, never from the tile snapshot.
            const total = folio ? folio.summary.chargesPaisa : 0;
            const paid = folio ? folio.summary.paymentsPaisa : 0;
            const balance = folio ? folio.summary.balancePaisa : (stay?.balancePaisa || 0);

            const remarks = fullStay?.remarks || 'No remarks';
            const inclusions = fullStay?.inclusions || [];

            // Guest Info Section
            content.append(
                el('div', { class: 'drawer-section' },
                    el('h3', { class: 'drawer-section-title', text: 'Guest Information' }),
                    defList([
                        ['Guest Name', name],
                        ['Mobile No', mobile],
                        ['Pax / Occupants', pax],
                        ['Stay Period', `${formatDate(arrival)} → ${formatDate(departure)}`],
                        ['Duration', `${nights} Night${nights === 1 ? '' : 's'}`],
                        [fullStay?.groupId ? `Other Rooms in Group ${fullStay.groupId.slice(-4)}` : 'Other Rooms', otherRoomsText]
                    ])
                )
            );

            // Financials Section
            content.append(
                el('div', { class: 'drawer-section' },
                    el('h3', { class: 'drawer-section-title', text: 'Billing & Folio Summary' }),
                    el('div', { class: 'drawer-billing-card' },
                        el('div', { class: 'drawer-billing-item' },
                            el('span', { class: 'drawer-billing-label', text: 'Total' }),
                            el('span', { class: 'drawer-billing-value', text: formatMoney(total) })
                        ),
                        el('div', { class: 'drawer-billing-item' },
                            el('span', { class: 'drawer-billing-label', text: 'Paid' }),
                            el('span', { class: 'drawer-billing-value is-success', text: formatMoney(paid), style: { color: 'var(--c-success)' } })
                        ),
                        el('div', { class: 'drawer-billing-item' },
                            el('span', { class: 'drawer-billing-label', text: 'Balance' }),
                            el('span', { class: 'drawer-billing-value is-danger', text: formatMoney(balance), style: { color: balance > 0 ? 'var(--c-danger)' : 'inherit' } })
                        )
                    )
                )
            );

            // Extras Section
            const incBadges = inclusions.length > 0
                ? inclusions.map(inc => el('span', { class: 'drawer-badge is-blue', text: inc }))
                : [el('span', { text: 'No inclusions' })];

            content.append(
                el('div', { class: 'drawer-section' },
                    el('h3', { class: 'drawer-section-title', text: 'Inclusions & Remarks' }),
                    defList([
                        ['Remarks / Requests', remarks]
                    ]),
                    el('div', { class: 'drawer-badge-group', style: { marginTop: '12px', display: 'flex', gap: '4px', flexWrap: 'wrap' } }, ...incBadges)
                )
            );

            if (!houseUse) {
                actions.push(
                    button({
                        label: 'View Folio', kind: 'primary', iconName: 'receipt', onclick: async () => {
                            let fId = fullStay?.folioId || stay?.folioId;
                            if (!fId) {
                                const all = await services.folio.listOpenFolios();
                                const match = all.find((f) => f.roomNumber === room.number);
                                if (match) fId = match.id;
                            }
                            if (fId) {
                                drawer.close();
                                navigate(`#/billing?folio=${fId}`);
                            } else {
                                toast('No open billing folio found for this room.', 'warn');
                            }
                        }
                    })
                );
            } else {
                actions.push(
                    button({ label: 'Release Room', kind: 'primary', onclick: async () => { await services.stay.releaseRoom(room.number); toast(`House use ended - room ${room.number} released.`, 'ok'); drawer.close(); load(false); } })
                );
            }

        } else if (s.code === 'AR') {
            const res = room.arrivalReservation || {};
            const name = res.firstName || res.lastName ? `${res.firstName || ''} ${res.lastName || ''}`.trim() : 'Incoming Guest';
            const arrival = res.checkIn || state.grid.businessDate;
            const departure = res.checkOut || '';
            const nights = nightsBetween(arrival, departure) || 1;

            const net = res.offerPaisa || room.rackPaisa;
            const service = Math.round((net * session.property.servicePct) / 100);
            const vat = Math.round(((net + service) * session.property.vatPct) / 100);
            const total = (net + service + vat) * nights;

            const paid = res.advancePaisa || 0;
            const balance = Math.max(0, total - paid);

            content.append(
                el('div', { class: 'drawer-section' },
                    el('h3', { class: 'drawer-section-title', text: 'Incoming Arrival Details' }),
                    defList([
                        ['Guest Name', name],
                        ['Mobile No', res.mobile || '-'],
                        ['Pax / Occupants', `${res.pax || 2} Person${(res.pax || 2) === 1 ? '' : 's'}`],
                        ['Expected Arrival', `${formatDate(arrival)} (ETA 14:00)`],
                        ['Expected Stay', `${formatDate(arrival)} → ${formatDate(departure) || '-'}`],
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
                            el('span', { class: 'drawer-billing-value', text: formatMoney(total) })
                        ),
                        el('div', { class: 'drawer-billing-item' },
                            el('span', { class: 'drawer-billing-label', text: 'Deposit Paid' }),
                            el('span', { class: 'drawer-billing-value is-success', text: formatMoney(paid), style: { color: 'var(--c-success)' } })
                        ),
                        el('div', { class: 'drawer-billing-item' },
                            el('span', { class: 'drawer-billing-label', text: 'Balance Due' }),
                            el('span', { class: 'drawer-billing-value is-danger', text: formatMoney(balance), style: { color: balance > 0 ? 'var(--c-danger)' : 'inherit' } })
                        )
                    )
                )
            );

            content.append(
                el('div', { class: 'drawer-section' },
                    el('h3', { class: 'drawer-section-title', text: 'Inclusions & Remarks' }),
                    defList([
                        ['Remarks / Special Requests', res.remarks || 'No remarks']
                    ]),
                    el('div', { class: 'drawer-badge-group', style: { marginTop: '12px', display: 'flex', gap: '4px', flexWrap: 'wrap' } },
                        res.inclusions && res.inclusions.length > 0
                            ? res.inclusions.map(inc => el('span', { class: 'drawer-badge is-blue', text: inc }))
                            : [el('span', { text: 'No inclusions' })]
                    )
                )
            );

            actions.push(
                button({
                    label: 'Perform Check-in', kind: 'success', iconName: 'key', onclick: () => {
                        drawer.close();
                        if (res.id) navigate(`#/checkin?reservation=${res.id}`);
                        else navigate(`#/checkin?mode=walkin&room=${room.number}`);
                    }
                })
            );

        } else if (room.occupancy === OCCUPANCY.VACANT) {
            content.append(
                el('div', { class: 'drawer-section' },
                    el('h3', { class: 'drawer-section-title', text: 'Room Specifications' }),
                    defList([
                        ['Room Status', isDirty ? 'Vacant Dirty (VD)' : 'Vacant Clean (VC) - Ready'],
                        ['Room Type', room.roomTypeName],
                        ['Standard Rack Rate', `${formatMoney(room.rackPaisa)} per night ++`],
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
                    button({ label: 'Mark Clean / Ready', kind: 'success', iconName: 'check', onclick: async () => { await services.stay.setHousekeeping(room.number, HOUSEKEEPING.CLEAN); toast(`Room ${room.number} is now marked clean & ready.`, 'ok'); refresh(); } }),
                    button({ label: 'Block/Hold Room', kind: 'neutral', onclick: () => openBlockRoom({ services, session, room, onDone: refresh }) })
                );
            } else {
                content.append(
                    el('div', {},
                        callout('ok', el('b', { text: 'Ready for Check-in. ' }),
                            'This room has been cleaned, inspected, and is ready for walk-in arrivals.'))
                );
                actions.push(
                    button({ label: 'Walk-in Check-in', kind: 'success', iconName: 'key', onclick: () => { drawer.close(); navigate(`#/checkin?mode=walkin&room=${room.number}`); } }),
                    button({ label: 'Block/Hold Room', kind: 'neutral', onclick: () => openBlockRoom({ services, session, room, onDone: refresh }) })
                );
            }
        } else if (room.block?.active || room.occupancy === OCCUPANCY.OUT_OF_ORDER || room.occupancy === OCCUPANCY.OUT_OF_SERVICE) {
            const isOOO = room.occupancy === OCCUPANCY.OUT_OF_ORDER;
            const isOOS = room.occupancy === OCCUPANCY.OUT_OF_ORDER || room.occupancy === OCCUPANCY.OUT_OF_SERVICE;

            content.append(
                el('div', { class: 'drawer-section' },
                    el('h3', { class: 'drawer-section-title', text: isOOS ? 'Maintenance Details' : 'Block / Hold Details' }),
                    defList([
                        ['Room State', isOOO ? 'Out of Order (OO) - off inventory' : isOOS ? 'Out of Service (OS) - in inventory' : 'Blocked / Hold'],
                        ['Reason', room.statusReason || room.block?.reason || 'Administrative hold'],
                        ['Room Type', room.roomTypeName],
                        ['Location', `Floor ${room.floor}`]
                    ])
                )
            );

            actions.push(
                button({ label: 'Release Room / Set Ready', kind: 'primary', onclick: async () => { await services.stay.releaseRoom(room.number); toast(`Room ${room.number} released and available.`, 'ok'); refresh(); } })
            );
        }

        drawer.open({
            title: `Room ${room.number}`,
            subtitle: `${s.label} · ${room.roomTypeName}`,
            content, actions
        });
    }

    /* ---------------------------------------------------- paint */

    function paint() {
        const iso = state.grid?.businessDate || new Date().toISOString().split('T')[0];
        const d = new Date(iso + 'T00:00:00');
        const longDate = d.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });
        dateEl.textContent = longDate;

        if (state.loading) return render(body, emptyState('Loading...'));
        if (!state.grid) return render(body, emptyState('Could not load dashboard grid data.'));

        const { rooms, stats, arrivals } = state.grid;
        const gridEl = grid(rooms);
        const hasRooms = gridEl.children.length > 0;

        render(body,
            kpis(stats),
            arrivalsTray(arrivals),
            capsuleFilters(),
            hasRooms ? gridEl : emptyState('No rooms in this status', 'Clear the filter to see the whole property.')
        );
    }

    async function load(announce) {
        state.loading = true;
        paint();
        state.grid = await services.dashboard.getGrid();
        state.loading = false;
        paint();
        if (announce) toast('Grid refreshed', 'ok', 1600);
    }

    /* nightsBetween is now imported from core/dates.js - no local copy */

    return {
        root,
        async mount() {
            offBus = bus.on(EVENTS.DATA_INVALIDATED, () => load(false));
            await load(false);
        },
        refresh: () => load(true),
        destroy() { offBus?.(); drawer.close(); }
    };
}
