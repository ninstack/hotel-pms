/**
 * views/frontdesk.js - the daily operations hub.
 * Three tabs matching how the desk actually works through a day.
 */

import { el, render } from '../core/dom.js';
import { formatMoney } from '../core/money.js';
import { formatDate, formatDateShort } from '../core/dates.js';
import { EVENTS } from '../core/runtime.js';
import {
  button, reservationStatus, emptyState, money, callout, kpiStrip, overflowMenu
} from '../ui/primitives.js';
import { dataTable, toast, toastResult, confirmDialog } from '../ui/overlays.js';
import {
  openRoomMove, openExtendStay, openPostCharge, openCollectPayment, openAddRoomToGroup
} from './modals.js';

/** `load` maps the tab id to the service method - they are not the same
 *  spelling, and relying on them matching is how a tab silently renders
 *  nothing. */
/* In-house leads: it is the list the desk works from all day. Arrivals and
   departures are episodic; the in-house register is the standing view. */
const TABS = [
  { id: 'inhouse', label: 'In-House Guests', method: 'inHouse' },
  { id: 'arrivals', label: "Today's Arrivals", method: 'arrivals' },
  { id: 'departures', label: "Today's Departures", method: 'departures' }
];

export function createFrontDeskView({ services, session, bus, navigate, params }) {
  const root = el('div', { class: 'page' });
  const body = el('div', { class: 'page__body' });

  let active = TABS.some((t) => t.id === params.tab) ? params.tab : 'inhouse';
  let rows = [];
  let loading = true;
  let offBus = null;

  const head = el('div', { class: 'page__head' },
    el('div', { class: 'page__heading' },
      el('h1', { class: 'page__title', text: 'Front Desk' }),
      el('p', { class: 'page__desc', text: 'Arrivals, departures and in-house operations.' })),
    el('div', { class: 'page__actions' },
      button({ label: 'Refresh', kind: 'ghost', iconName: 'refresh', onclick: () => load(true) }),
      button({ label: 'Print', kind: 'ghost', iconName: 'print', onclick: () => window.print() }),
      button({ label: 'Walk-in Check-in', kind: 'success', iconName: 'key', onclick: () => navigate('#/checkin?mode=walkin') })));

  root.append(head, body);

  const refresh = () => load(false);

  /* ---------------------------------------------------- columns */

  const arrivalColumns = [
    { key: 'reservationNo', label: 'Reservation #', sortable: true, mono: true },
    {
      key: 'guest', label: 'Guest', sortable: true, sortValue: (r) => r.lastName,
      render: (r) => el('div', {},
        el('div', { text: `${r.firstName} ${r.lastName}` }),
        el('small', { class: 'muted-text', text: r.mobile }))
    },
    { key: 'roomTypeName', label: 'Room type', sortable: true },
    { key: 'roomCount', label: 'Rooms', align: 'right' },
    { key: 'pax', label: 'Pax', align: 'right' },
    { key: 'nights', label: 'Nights', align: 'right' },
    {
      key: 'advancePaisa', label: 'Advance', align: 'right',
      render: (r) => (r.advancePaisa ? money(r.advancePaisa) : '-')
    },
    { key: 'source', label: 'Source', sortable: true },
    { key: 'status', label: 'Status', render: (r) => reservationStatus(r.status) }
  ];

  const departureColumns = [
    {
      key: 'rooms', label: 'Room', sortable: true, sortValue: (r) => r.roomNumbers[0],
      render: (r) => el('strong', { text: r.roomNumbers.join(', ') })
    },
    { key: 'guestName', label: 'Guest', sortable: true },
    { key: 'arrival', label: 'Arrival', render: (r) => formatDateShort(r.arrival) },
    { key: 'departure', label: 'Departure', render: (r) => formatDateShort(r.departure) },
    { key: 'chargesPaisa', label: 'Charges', align: 'right', money: true },
    { key: 'paymentsPaisa', label: 'Paid', align: 'right', money: true },
    {
      key: 'balancePaisa', label: 'Balance', align: 'right', sortable: true,
      render: (r) => el('span', { class: r.balancePaisa > 0 ? 'money money--due' : 'money', text: formatMoney(r.balancePaisa) })
    },
    {
      key: 'status', label: 'Status', sortable: true,
      render: (r) => el('span', {
        class: 'status', 'data-tone': r.status === 'CHECKED_OUT' ? 'muted' : 'ok',
        text: r.status === 'CHECKED_OUT' ? 'Checked out' : 'In house'
      })
    }
  ];

  const inHouseColumns = [
    ...departureColumns.slice(0, 4),
    { key: 'nightsRemaining', label: 'Nights left', align: 'right', sortable: true },
    {
      key: 'balancePaisa', label: 'Balance', align: 'right', sortable: true,
      render: (r) => el('span', { class: r.balancePaisa > 0 ? 'money money--due' : 'money', text: formatMoney(r.balancePaisa) })
    },
    { key: 'groupId', label: 'Group', render: (r) => (r.groupId ? el('span', { class: 'flag', 'data-tone': 'info', text: 'GRP' }) : '-') }
  ];

  /* ---------------------------------------------------- actions */

  const arrivalActions = (r) => [
    button({ label: 'Check in', kind: 'success', size: 'sm', onclick: () => navigate(`#/checkin?reservation=${r.id}`) }),
    button({ label: 'Modify', kind: 'neutral', size: 'sm', onclick: () => navigate(`#/reservation-form?reservation=${r.id}`) }),
    button({
      label: 'No show', kind: 'danger', size: 'sm',
      onclick: async () => {
        const answer = await confirmDialog({
          title: `Mark ${r.reservationNo} as no-show?`,
          message: `${r.firstName} ${r.lastName} was expected today. ${r.advancePaisa ? 'An advance is on file - the policy may forfeit it.' : ''}`,
          confirmLabel: 'Mark no-show', tone: 'danger', requireReason: true
        });
        if (!answer) return;
        toastResult(await services.reservation.markNoShow(r.id, answer.reason), 'Marked as no-show');
      }
    })
  ];

  const departureActions = (r) => (r.status === 'CHECKED_OUT'
    ? [
      button({ label: 'Final bill', kind: 'neutral', size: 'sm', onclick: () => navigate(`#/billing?folio=${r.folioId}`) })
    ]
    : [
      button({ label: 'Check out', kind: 'primary', size: 'sm', onclick: () => navigate(`#/checkout?folio=${r.folioId}`) }),
      button({
        label: 'Collect', kind: 'neutral', size: 'sm', disabled: r.balancePaisa <= 0,
        onclick: () => openCollectPayment({ services, folioId: r.folioId, roomNumber: r.roomNumbers.join(', '), balancePaisa: r.balancePaisa, onDone: refresh })
      }),
      overflowMenu({
        items: [
          { label: 'Extend stay', iconName: 'clock', onclick: () => openExtendStay({ services, stay: r, onDone: refresh }) },
          {
            label: 'Open folio', iconName: 'receipt',
            onclick: () => navigate(`#/folio?folio=${r.folioId}&room=${r.roomNumbers.join('-')}`)
          }
        ]
      })
    ]);

  /*
   * Four visible actions, then an overflow.
   *
   * Post and Collect are the two things a desk does dozens of times a shift
   * - burying them behind a menu costs a click every time and was the wrong
   * call. Move, Extend and group changes happen a few times a day, so they
   * sit behind the overflow. The line is drawn on FREQUENCY, not on how
   * important an action sounds: everything here is important, but only some
   * of it is constant.
   */
  const inHouseActions = (r) => [
    button({
      label: 'Folio', kind: 'primary', size: 'sm',
      onclick: () => navigate(`#/folio?folio=${r.folioId}&room=${r.roomNumbers.join('-')}`)
    }),
    button({
      label: 'Post', kind: 'neutral', size: 'sm', title: 'Post a charge to this folio',
      onclick: () => openPostCharge({ services, session, folioId: r.folioId, roomNumber: r.roomNumbers.join(', '), onDone: refresh })
    }),
    button({
      label: 'Collect', kind: 'neutral', size: 'sm', disabled: r.balancePaisa <= 0,
      title: r.balancePaisa > 0 ? 'Take a payment' : 'Nothing outstanding',
      onclick: () => openCollectPayment({ services, folioId: r.folioId, roomNumber: r.roomNumbers.join(', '), balancePaisa: r.balancePaisa, onDone: refresh })
    }),
    button({ label: 'Check out', kind: 'success', size: 'sm', onclick: () => navigate(`#/checkout?folio=${r.folioId}`) }),
    overflowMenu({
      items: [
        {
          label: 'Move room', iconName: 'swap',
          onclick: () => openRoomMove({ services, session, stay: r, fromRoom: r.roomNumbers[0], onDone: refresh })
        },
        {
          label: 'Extend stay', iconName: 'clock',
          onclick: () => openExtendStay({ services, stay: r, onDone: refresh })
        },
        r.groupId && {
          label: 'Add room to group', iconName: 'users',
          onclick: () => openAddRoomToGroup({ services, session, stay: r, onDone: refresh })
        },
        {
          label: 'Print folio', iconName: 'print',
          onclick: () => navigate(`#/folio?folio=${r.folioId}&room=${r.roomNumbers.join('-')}`)
        }
      ]
    })
  ];

  /* ---------------------------------------------------- paint */

  function tabbar() {
    return el('div', { class: 'subtabs', role: 'tablist' },
      TABS.map((t) => el('button', {
        type: 'button', class: 'subtab', role: 'tab',
        'aria-selected': String(active === t.id),
        onclick: () => { active = t.id; load(); }
      }, el('span', { text: t.label }),
        el('span', { class: 'subtab__n', text: loading && active === t.id ? '…' : String(active === t.id ? rows.length : '') }))));
  }

  function summary() {
    if (active !== 'inhouse' || loading || !rows.length) return null;
    const owing = rows.filter((r) => r.balancePaisa > 0);
    const total = owing.reduce((n, r) => n + r.balancePaisa, 0);
    return kpiStrip([
      { label: 'In house', value: rows.length, note: 'occupied stays' },
      { label: 'Guests', value: rows.reduce((n, r) => n + (r.pax || 0), 0), note: 'total pax' },
      { label: 'Rooms owing', value: owing.length, note: 'non-zero balance', tone: owing.length ? 'danger' : 'ok' },
      { label: 'Total outstanding', value: formatMoney(total), note: 'across in-house folios', tone: total ? 'danger' : 'ok' }
    ]);
  }

  function paint() {
    const config = {
      arrivals: { columns: arrivalColumns, actions: arrivalActions, empty: 'No arrivals expected today' },
      departures: { columns: departureColumns, actions: departureActions, empty: 'No departures due today' },
      inhouse: { columns: inHouseColumns, actions: inHouseActions, empty: 'No guests in house' }
    }[active];

    render(body,
      tabbar(),
      summary(),
      dataTable({
        columns: config.columns,
        rows,
        actions: config.actions,
        loading,
        empty: emptyState(config.empty, 'Nothing needs attention on this list right now.')
      }));
  }

  async function load(announce) {
    loading = true;
    paint();
    const method = TABS.find((t) => t.id === active)?.method;
    const fetcher = services.frontDesk[method];
    if (typeof fetcher !== 'function') {
      throw new Error(`Front desk service has no method "${method}" for tab "${active}"`);
    }
    rows = await fetcher();
    loading = false;
    paint();
    if (announce) toast(`${rows.length} record${rows.length === 1 ? '' : 's'} found`, 'ok', 1400);
  }

  return {
    root,
    async mount() {
      offBus = bus.on(EVENTS.DATA_INVALIDATED, () => load(false));
      await load(false);
    },
    refresh: () => load(true),
    destroy() { offBus?.(); }
  };
}
