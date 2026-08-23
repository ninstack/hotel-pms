import { el, clear, formatBDT, formatDateShort, todayISO, debounce } from '../utils.js';
import {
  button, field, input, multiSelect, statusPill, emptyState, toast
} from '../ui.js';
import { getReservations, getReferenceData, countsForQuickFilters } from '../api.js';

const COLUMNS = [
  { key: 'reservationNo', label: 'Reservation Number', sortable: true, cls: 'resno' },
  { key: 'firstName', label: 'First Name', sortable: true },
  { key: 'lastName', label: 'Last Name', sortable: true },
  { key: 'dateBooked', label: 'Date Booked', sortable: true, type: 'date' },
  { key: 'roomTypeName', label: 'Unit Type', sortable: true },
  { key: 'roomNumbers', label: 'Room No', sortable: false },
  { key: 'checkIn', label: 'Check-In', sortable: true, type: 'date' },
  { key: 'checkOut', label: 'Check-Out', sortable: true, type: 'date' },
  { key: 'nights', label: 'Night', sortable: true, cls: 'num' },
  { key: 'totalPaisa', label: 'Total Price', sortable: true, cls: 'num', type: 'money' },
  { key: 'advancePaisa', label: 'Advance', sortable: true, cls: 'num', type: 'money' },
  { key: 'status', label: 'Status', sortable: true },
  { key: 'source', label: 'Reservation Source', sortable: true }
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
    q: '', dateBooked: '', checkIn: '', checkOut: '', stayDate: todayISO(),
    statuses: [], unitTypes: [], sources: [], quick: 'stay-today'
  };
  let sort = { key: 'checkIn', dir: 'asc' };

  const controls = {};

  /* ------------------------------------------------ header */

  const head = el('div', { class: 'page__head' },
    el('div', {},
      el('h1', { class: 'page__title', text: 'Reservations' }),
      el('p', { class: 'page__desc', text: 'Search, filter and open any booking. Check-in starts here.' })
    ),
    el('div', { class: 'page__actions' },
      button({ label: 'Refresh', kind: 'ghost', iconName: 'refresh', onclick: () => load(true) }),
      button({ label: 'Print', kind: 'ghost', iconName: 'print', onclick: () => window.print() }),
      button({ label: 'Import', kind: 'neutral', iconName: 'upload', onclick: () => toast('Rooming-list import arrives with group blocks (v1.1).') }),
      button({ label: 'Export', kind: 'neutral', iconName: 'download', onclick: exportCsv }),
      button({
        label: 'Create New Reservation', kind: 'success', iconName: 'plus',
        onclick: () => navigate('#/registration?mode=reservation')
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
    controls.dateBooked = input({ type: 'date', value: filters.dateBooked, onchange: (e) => { filters.dateBooked = e.target.value; } });
    controls.checkIn = input({ type: 'date', value: filters.checkIn, onchange: (e) => { filters.checkIn = e.target.value; } });
    controls.checkOut = input({ type: 'date', value: filters.checkOut, onchange: (e) => { filters.checkOut = e.target.value; } });
    controls.stayDate = input({ type: 'date', value: filters.stayDate, onchange: (e) => { filters.stayDate = e.target.value; } });

    controls.statuses = multiSelect({
      options: ref.statuses, value: filters.statuses,
      onchange: (v) => { filters.statuses = v; }
    });
    controls.unitTypes = multiSelect({
      options: ref.roomTypes.map((t) => ({ value: t.id, label: t.name })), value: filters.unitTypes,
      onchange: (v) => { filters.unitTypes = v; }
    });
    controls.sources = multiSelect({
      options: ref.sources, value: filters.sources,
      onchange: (v) => { filters.sources = v; }
    });

    filterHost.append(
      el('div', { class: 'filters__grid' },
        field({ label: 'Search (Reservation #, Guest Name)', control: controls.q }),
        field({ label: 'Date Booked', control: controls.dateBooked }),
        field({ label: 'Check-In Date', control: controls.checkIn }),
        field({ label: 'Check-Out Date', control: controls.checkOut }),
        field({ label: 'Stay Date', control: controls.stayDate, hint: 'Bookings in house on this date' }),
        field({ label: 'Status', control: controls.statuses }),
        field({ label: 'Unit Type', control: controls.unitTypes }),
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
      q: '', dateBooked: '', checkIn: '', checkOut: '', stayDate: '',
      statuses: [], unitTypes: [], sources: [], quick: null
    });
    buildFilters();
    load(true);
  }

  /* ------------------------------------------------ quick filters */

  function quickFilters() {
    const defs = [
      { key: 'stay-today', label: 'Staying tonight', n: counts.stayToday },
      { key: 'arrivals', label: "Today's arrivals", n: counts.arrivals },
      { key: 'departures', label: "Today's departures", n: counts.departures },
      { key: 'pending', label: 'Confirmation pending', n: counts.pending },
      { key: 'all', label: 'All reservations', n: counts.all }
    ];
    return el('div', { class: 'quickfilters' },
      defs.map((d) =>
        el('button', {
          type: 'button', class: 'chip', 'aria-pressed': String(filters.quick === d.key),
          onclick: () => {
            filters.quick = d.key;
            filters.q = '';
            filters.dateBooked = filters.checkIn = filters.checkOut = '';
            filters.statuses = []; filters.unitTypes = []; filters.sources = [];
            filters.stayDate = d.key === 'stay-today' ? todayISO() : '';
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
      x = String(x ?? ''); y = String(y ?? '');
      return x.localeCompare(y) * mul;
    });
  }

  function cellValue(r, col) {
    switch (col.key) {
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
          el('td', {},
            ['Confirmed', 'Confirmation Pending'].includes(r.status)
              ? button({
                label: 'Check in', kind: 'success', size: 'sm',
                onclick: () => navigate(`#/registration?reservation=${r.id}`)
              })
              : el('span', { style: { color: 'var(--c-muted)', fontSize: 'var(--fs-xs)' }, text: '—' })
          ))
      ));

    return el('div', { class: 'tablewrap' }, el('table', { class: 'table' }, thead, tbody));
  }

  /* ------------------------------------------------ export */

  function exportCsv() {
    const header = COLUMNS.map((c) => c.label).join(',');
    const lines = sortRows(rows).map((r) =>
      COLUMNS.map((c) => {
        let v = r[c.key];
        if (c.key === 'roomNumbers') v = (r.roomNumbers || []).join(' ');
        else if (c.type === 'money') v = ((v || 0) / 100).toFixed(2);
        return `"${String(v ?? '').replace(/"/g, '""')}"`;
      }).join(',')
    );
    const blob = new Blob([[header, ...lines].join('\r\n')], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = el('a', { href: url, download: `reservations-${todayISO()}.csv` });
    document.body.append(a); a.click(); a.remove();
    URL.revokeObjectURL(url);
    toast(`Exported ${rows.length} reservation${rows.length === 1 ? '' : 's'}`, 'ok');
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
    body.append(
      el('div', {
        style: { marginBottom: 'var(--s-3)', fontSize: 'var(--fs-sm)', color: 'var(--c-muted)' },
        text: `${rows.length} reservation${rows.length === 1 ? '' : 's'}`
      }),
      table(sortRows(rows))
    );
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
