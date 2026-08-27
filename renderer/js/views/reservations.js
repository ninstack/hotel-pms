/**
 * views/reservations.js - search, filter and act on bookings.
 * All search/filter UI lives here rather than on the dashboard.
 */

import { el, render, debounce } from '../core/dom.js';
import { todayISO, formatDateShort } from '../core/dates.js';
import { EVENTS } from '../core/runtime.js';
import { button, field, input, multiSelect, reservationStatus, emptyState } from '../ui/primitives.js';
import { toast, toastResult, confirmDialog } from '../ui/overlays.js';

export function createReservationsView({ services, session, bus, navigate }) {
  const root = el('div', { class: 'page' });
  const filterHost = el('div', { class: 'filters' });
  const body = el('div', { class: 'page__body' });

  let rows = [];
  let counts = {};
  let loading = true;
  let offBus = null;
  let sort = { key: 'checkIn', dir: 'asc' };

  const filters = {
    q: '', checkIn: todayISO(),
    statuses: [], sources: [], quick: 'pending'
  };
  const controls = {};

  const COLUMNS = [
    { key: 'reservationNo', label: 'Reservation #', sortable: false, cls: 'resno' },
    { key: 'guestName', label: 'Guest Name', sortable: false },
    { key: 'checkIn', label: 'Check-In', sortable: true, type: 'date' },
    { key: 'checkOut', label: 'Check-Out', sortable: true, type: 'date' },
    { key: 'nights', label: 'Nights', sortable: false, cls: 'num' },
    { key: 'roomTypeName', label: 'Room Type', sortable: false },
    { key: 'roomNumbers', label: 'Room No', sortable: false },
    { key: 'roomCount', label: 'Rooms', sortable: true, cls: 'num' },
    { key: 'status', label: 'Status', sortable: false },
    { key: 'source', label: 'Source', sortable: false }
  ];

  /* ---------------------------------------------------- header */

  const head = el('div', { class: 'page__head' },
    el('div', { class: 'page__heading' },
      el('h1', { class: 'page__title', text: 'Reservations' }),
      el('p', { class: 'page__desc', text: 'Search, modify and check in any booking.' })),
    el('div', { class: 'page__actions' },
      button({ label: 'Refresh', kind: 'ghost', iconName: 'refresh', onclick: () => load(true) }),
      button({
        label: 'Create New Reservation', kind: 'success', iconName: 'plus',
        onclick: () => navigate('#/reservation-form')
      })));

  /* ---------------------------------------------------- filters */

  function buildFilters() {
    controls.q = input({
      placeholder: 'Reservation # or guest name', value: filters.q,
      oninput: debounce((e) => { filters.q = e.target.value; filters.quick = null; load(); }, 260)
    });
    controls.checkIn = input({ type: 'date', value: filters.checkIn, onchange: (e) => { filters.checkIn = e.target.value; } });

    controls.statuses = multiSelect({
      options: session.reference.statuses.filter(s => s !== 'In-House' && s !== 'Checked Out'), value: filters.statuses,
      onchange: (v) => { filters.statuses = v; }
    });
    controls.sources = multiSelect({
      options: session.reference.sources, value: filters.sources,
      onchange: (v) => { filters.sources = v; }
    });

    render(filterHost,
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

  function quickFilters() {
    const defs = [
      { key: 'all', label: 'All', n: counts.all },
      { key: 'arrivals', label: 'Today', n: counts.arrivals },
      { key: 'tomorrow', label: 'Tomorrow', n: counts.tomorrow },
      { key: 'pending', label: 'Pending', n: counts.pending },
      { key: 'cancelled', label: 'Cancelled', n: counts.cancelled },
      { key: 'noshow', label: 'No Show', n: counts.noshow }
    ];
    return el('div', { class: 'chips' }, defs.map((d) =>
      el('button', {
        type: 'button', class: 'chip', 'aria-pressed': String(filters.quick === d.key),
        onclick: () => {
          Object.assign(filters, {
            quick: d.key, q: '', checkIn: '',
            statuses: [], sources: []
          });
          buildFilters();
          load();
        }
      }, el('span', { text: d.label }), el('span', { class: 'chip__n', text: String(d.n ?? 0) }))));
  }

  /* ---------------------------------------------------- actions & table */

  function sortRowsList(list) {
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
          case 'roomNumbers':
        // Room numbers are what the desk actually looks for; show them as
        // chips rather than a comma string so a six-room group stays readable.
        return r.roomNumbers?.length
          ? el('span', { class: 'roomtags' }, r.roomNumbers.map((n) => el('span', { class: 'roomtag', text: n })))
          : el('span', { class: 'muted-text', text: 'Unassigned' });
          case 'status': return reservationStatus(r.status);
          case 'reservationNo':
              return el('button', {
                  type: 'button', class: 'linkbtn', text: r.reservationNo,
                  onclick: () => navigate(`#/reservation-form?reservation=${r.id}&mode=view`)
              });
          default:
              if (col.type === 'date') return formatDateShort(r[col.key]);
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
          el('p', { text: `Are you sure you want to cancel the reservation for ${r.firstName + ' ' + r.lastName} (Res #${r.reservationNo})?` }),
          el('p', { style: { fontSize: 'var(--fs-sm)', color: 'var(--c-muted)', marginBottom: 'var(--s-5)' }, text: 'This action cannot be undone and the rooms will be released immediately.' }),
          el('div', { style: { display: 'flex', gap: 'var(--s-3)', justifyContent: 'flex-end' } },
              button({ label: 'Keep it', kind: 'neutral', onclick: () => dialog.close() }),
              button({
                  label: 'Cancel Reservation', kind: 'danger', onclick: async () => {
                      dialog.close();
                      await services.reservation.cancel(r.id, 'Cancelled via modal');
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
                          onclick: () => navigate(`#/reservation-form?reservation=${r.id}&mode=view`)
                      }),
                      ['Confirmed', 'Confirmation Pending'].includes(r.status) && r.checkIn <= todayISO()
                          ? button({
                              label: 'Check in', kind: 'success', size: 'sm',
                              onclick: () => navigate(`#/checkin?reservation=${r.id}`)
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

  /* ---------------------------------------------------- paint */

  function paint() {
    body.innerHTML = '';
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
    body.append(table(sortRowsList(rows)));
  }

  async function load(announce) {
    loading = true;
    paint();
    [rows, counts] = await Promise.all([
      services.reservation.search(filters),
      services.reservation.counts()
    ]);
    loading = false;
    paint();
    if (announce) toast(`${rows.length} reservation${rows.length === 1 ? '' : 's'}`, 'ok', 1500);
  }

  root.append(head, filterHost, body);

  return {
    root,
    async mount() {
      offBus = bus.on(EVENTS.DATA_INVALIDATED, () => load(false));
      buildFilters();
      await load(false);
    },
    refresh: () => load(true),
    destroy() { offBus?.(); }
  };
}
