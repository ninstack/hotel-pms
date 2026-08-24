import { el, clear, formatBDT, formatDateShort, todayISO, debounce } from '../utils.js';
import {
    button, field, input, multiSelect, statusPill, emptyState, toast
} from '../ui.js';
import { getReservations, getReferenceData, countsForQuickFilters, cancelReservation } from '../api.js';

const COLUMNS = [
    { key: 'reservationNo', label: 'Reservation #', sortable: false, cls: 'resno' },
    { key: 'guestName', label: 'Guest Name', sortable: false },
    { key: 'checkIn', label: 'Check-In', sortable: true, type: 'date' },
    { key: 'checkOut', label: 'Check-Out', sortable: true, type: 'date' },
    { key: 'nights', label: 'Nights', sortable: false, cls: 'num' },
    { key: 'roomTypeName', label: 'Room Type', sortable: false },
    { key: 'roomNumbers', label: 'Rooms', sortable: false },
    { key: 'status', label: 'Status', sortable: false },
    { key: 'source', label: 'Source', sortable: false }
];

export function createReservationsView({ navigate }) {
    const root = el('div', { class: 'page' });
    const filterHost = el('div', { class: 'filters' });
    const body = el('div', { class: 'page__body' });

    let ref = null;
    let rows = [];
    let counts = { all: 0, stayToday: 0, arrivals: 0, departures: 0, inhouse: 0, pending: 0 };
    let loading = true;

    const filters = {
        q: '', checkIn: todayISO(),
        statuses: [], sources: [], quick: 'pending'
    };
    let sort = { key: 'checkIn', dir: 'asc' };

    const controls = {};

    /* ------------------------------------------------ header */

    const head = el('div', { class: 'page__head' },
        el('div', {},
            el('h1', { class: 'page__title', text: 'Reservations' }),
            el('p', { class: 'page__desc', text: 'Find all reservations. Check-in starts here.' })
        ),
        el('div', { class: 'page__actions' },
            button({ label: 'Refresh', kind: 'ghost', iconName: 'refresh', onclick: () => load(true) }),
            button({
                label: 'Create New Reservation', kind: 'success', iconName: 'plus',
                onclick: () => navigate('#/reservation-form')
            })
        )
    );

    /* ------------------------------------------------ filter bar */

    function buildFilters() {
        clear(filterHost);

        controls.q = input({
            placeholder: 'Reservation # or guest name', value: filters.q,
            oninput: debounce((e) => { filters.q = e.target.value; filters.quick = null; load(); }, 260)
        });
        controls.checkIn = input({ type: 'date', value: filters.checkIn, onchange: (e) => { filters.checkIn = e.target.value; } });

        controls.statuses = multiSelect({
            options: ref.statuses.filter(s => s !== 'In-House' && s !== 'Checked Out'), value: filters.statuses,
            onchange: (v) => { filters.statuses = v; }
        });
        controls.sources = multiSelect({
            options: ref.sources, value: filters.sources,
            onchange: (v) => { filters.sources = v; }
        });

        filterHost.append(
            el('div', { class: 'filters__grid' },
                field({ label: 'Search (Reservation #, Guest Name)', control: controls.q }),
                field({ label: 'Check-In Date', control: controls.checkIn }),
                field({ label: 'Status', control: controls.statuses }),
                field({ label: 'Reservation Source', control: controls.sources })
            ),
            el('div', { class: 'filters__foot' },
                button({ label: 'Clear', kind: 'neutral', onclick: clearFilters }),
                button({ label: 'Apply', kind: 'primary', onclick: () => { filters.quick = null; load(true); } })
            )
        );
    }

    function clearFilters() {
        Object.assign(filters, {
            q: '', checkIn: '',
            statuses: [], sources: [], quick: 'pending'
        });
        buildFilters();
        load(true);
    }

    /* ------------------------------------------------ quick filters */

    function quickFilters() {
        const defs = [
            { key: 'pending', label: 'Pending', n: counts.pending },
            { key: 'cancelled', label: 'Cancelled', n: counts.cancelled },
            { key: 'noshow', label: 'No Show', n: counts.noshow }
        ];
        return el('div', { class: 'quickfilters' },
            defs.map((d) =>
                el('button', {
                    type: 'button', class: 'chip', 'aria-pressed': String(filters.quick === d.key),
                    onclick: () => {
                        filters.quick = d.key;
                        filters.q = '';
                        filters.checkIn = '';
                        filters.statuses = []; filters.sources = [];
                        buildFilters();
                        load();
                    }
                },
                    el('span', { text: d.label }),
                    el('span', { class: 'chip__n', text: String(d.n) })
                ))
        );
    }

    /* ------------------------------------------------ table */

    function sortRows(list) {
        const { key, dir } = sort;
        const col = COLUMNS.find((c) => c.key === key);
        const mul = dir === 'asc' ? 1 : -1;
        return [...list].sort((a, b) => {
            let x = a[key], y = b[key];
            if (col?.type === 'money' || typeof x === 'number') return ((x || 0) - (y || 0)) * mul;
            if (key === 'guestName') {
                x = `${a.firstName} ${a.lastName}`;
                y = `${b.firstName} ${b.lastName}`;
            } else {
                x = String(x ?? ''); y = String(y ?? '');
            }
            return x.localeCompare(y) * mul;
        });
    }

    function cellValue(r, col) {
        switch (col.key) {
            case 'guestName': return `${r.firstName} ${r.lastName}`;
            case 'roomNumbers': return r.roomNumbers?.length ? r.roomNumbers.join(', ') : '—';
            case 'status': return statusPill(r.status);
            case 'reservationNo':
                return el('button', {
                    type: 'button', class: 'linkbtn', text: r.reservationNo,
                    onclick: () => navigate(`#/registration?reservation=${r.id}`)
                });
            default:
                if (col.type === 'date') return formatDateShort(r[col.key]);
                if (col.type === 'money') return r[col.key] ? formatBDT(r[col.key]) : '—';
                return r[col.key] ?? '—';
        }
    }

    function showCancelModal(r) {
        const dialog = el('dialog', {
            style: {
                padding: 'var(--s-5)',
                borderRadius: '8px',
                border: '1px solid var(--c-line)',
                boxShadow: 'var(--sh-3)',
                maxWidth: '400px'
            }
        },
            el('h3', { style: { marginTop: '0', color: 'var(--c-danger)' }, text: 'Cancel Reservation' }),
            el('p', { text: `Are you sure you want to cancel the reservation for ${r.guestName || r.firstName + ' ' + r.lastName} (Res #${r.reservationNo})?` }),
            el('p', { style: { fontSize: 'var(--fs-sm)', color: 'var(--c-muted)', marginBottom: 'var(--s-5)' }, text: 'This action cannot be undone and the rooms will be released immediately.' }),
            el('div', { style: { display: 'flex', gap: 'var(--s-3)', justifyContent: 'flex-end' } },
                button({ label: 'Keep it', kind: 'neutral', onclick: () => dialog.close() }),
                button({
                    label: 'Cancel Reservation', kind: 'danger', onclick: async () => {
                        dialog.close();
                        await cancelReservation(r.id);
                        toast(`Reservation ${r.reservationNo} cancelled`);
                        load(false);
                    }
                })
            )
        );
        document.body.append(dialog);
        dialog.addEventListener('close', () => dialog.remove());
        dialog.showModal();
    }

    function table(list) {
        const thead = el('thead', {},
            el('tr', {},
                COLUMNS.map((c) =>
                    el('th', { scope: 'col', 'aria-sort': sort.key === c.key ? (sort.dir === 'asc' ? 'ascending' : 'descending') : null },
                        c.sortable
                            ? el('button', {
                                type: 'button',
                                onclick: () => {
                                    sort = sort.key === c.key ? { key: c.key, dir: sort.dir === 'asc' ? 'desc' : 'asc' } : { key: c.key, dir: 'asc' };
                                    paint();
                                }
                            }, el('span', { text: c.label }),
                                el('span', { class: 'sort', text: sort.key === c.key ? (sort.dir === 'asc' ? '▲' : '▼') : '⇅' }))
                            : el('span', { text: c.label })
                    )),
                el('th', { scope: 'col', text: 'Action' })
            ));

        const tbody = el('tbody', {},
            list.map((r) =>
                el('tr', {},
                    COLUMNS.map((c) => el('td', { class: c.cls || '' }, cellValue(r, c))),
                    el('td', { class: 'actions-cell' },
                        button({
                            label: 'View', kind: 'ghost', size: 'sm',
                            onclick: () => navigate(`#/reservation-form?reservation=${r.id}&readonly=1`)
                        }),
                        ['Confirmed', 'Confirmation Pending'].includes(r.status) && r.checkIn <= todayISO()
                            ? button({
                                label: 'Check in', kind: 'success', size: 'sm',
                                onclick: () => navigate(`#/registration?reservation=${r.id}`)
                            }) : null,
                        ['Confirmed', 'Confirmation Pending'].includes(r.status)
                            ? button({
                                label: 'Modify', kind: 'neutral', size: 'sm',
                                onclick: () => navigate(`#/reservation-form?reservation=${r.id}`)
                            }) : null,
                        ['Confirmed', 'Confirmation Pending'].includes(r.status)
                            ? button({
                                label: 'Cancel', kind: 'danger', size: 'sm',
                                onclick: () => showCancelModal(r)
                            }) : null
                    ))
            ));

        return el('div', { class: 'tablewrap' }, el('table', { class: 'table' }, thead, tbody));
    }

    /* ------------------------------------------------ paint */

    function paint() {
        clear(body);
        body.append(quickFilters());

        if (loading) {
            body.append(el('div', { class: 'tablewrap', style: { padding: 'var(--s-4)' } },
                Array.from({ length: 8 }, () => el('div', { class: 'skeleton', style: { height: '34px', marginBottom: '8px' } }))));
            return;
        }
        if (!rows.length) {
            body.append(emptyState('No reservations match these filters', 'Try clearing the filters, or pick a different stay date.'));
            return;
        }
        body.append(table(sortRows(rows)));
    }

    /* ------------------------------------------------ data */

    async function load(announce) {
        loading = true;
        paint();
        const query = { ...filters };
        if (filters.quick && filters.quick !== 'stay-today' && filters.quick !== 'all') query.quick = filters.quick;
        else delete query.quick;

        const [res, c] = await Promise.all([getReservations(query), countsForQuickFilters()]);
        rows = res.reservations;
        counts = c;
        loading = false;
        paint();
        if (announce) toast(`${rows.length} reservation${rows.length === 1 ? '' : 's'} loaded`, 'ok', 1600);
    }

    root.append(head, filterHost, body);

    return {
        root,
        async mount() {
            ref = await getReferenceData();
            buildFilters();
            await load(false);
        },
        refresh: () => load(true)
    };
}
