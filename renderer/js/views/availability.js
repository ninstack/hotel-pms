/**
 * views/availability.js — "do I have a room?"
 *
 * Two answers on one screen: a date × room-type grid for planning, and a
 * room lookup for "is 402 free on the 14th?".
 */

import { el, render, debounce, icon } from '../core/dom.js';
import { formatMoney } from '../core/money.js';
import { formatDate, formatDateShort, todayISO, addDays, nightsBetween, parseISO } from '../core/dates.js';
import { EVENTS } from '../core/runtime.js';
import {
  button, field, input, select, card, callout, emptyState, skeleton,
  kpiStrip, statusChip, sectionTitle
} from '../ui/primitives.js';
import { toast, toastResult } from '../ui/overlays.js';
import { resolveStatus } from '../domain/roomStatus.js';

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export function createAvailabilityView({ services, session, bus, navigate }) {
  const root = el('div', { class: 'page' });
  const body = el('div', { class: 'page__body' });

  let grid = null;
  let loading = true;
  let offBus = null;
  let roomLookup = null;
  let roomQuery = '';

  const range = {
    from: session.businessDate,
    to: addDays(session.businessDate, 9),
    roomTypeIds: []
  };

  const head = el('div', { class: 'page__head' },
    el('div', { class: 'dash-head__left' },
      el('h1', { class: 'page__title', text: 'Availability' }),
      el('div', { class: 'page__date', text: 'Check what is free before you quote a rate.' })),
    el('div', { class: 'page__actions' },
      button({ label: 'Refresh', kind: 'ghost', iconName: 'refresh', onclick: () => load(true) }),
      button({ label: 'Print', kind: 'ghost', iconName: 'print', onclick: () => window.print() }),
      button({
        label: 'New Reservation', kind: 'neutral', iconName: 'plus',
        onclick: () => navigate('#/reservation-form')
      }),
      button({
        label: 'Check In', kind: 'success', iconName: 'key',
        onclick: () => navigate('#/checkin?mode=walkin')
      })));

  root.append(head, body);

  /* ---------------------------------------------------- controls */

  function controls() {
    const nights = Math.max(1, nightsBetween(range.from, range.to));
    return el('div', { class: 'toolbar' },
      field({
        label: 'From',
        control: input({
          type: 'date', value: range.from,
          onchange: (e) => {
            range.from = e.target.value;
            if (range.to <= range.from) range.to = addDays(range.from, 6);
            load();
          }
        })
      }),
      field({
        label: 'To',
        control: input({
          type: 'date', value: range.to, min: addDays(range.from, 1),
          onchange: (e) => { range.to = e.target.value; load(); }
        })
      }),
      field({
        label: 'Room type',
        control: select({
          onchange: (e) => { range.roomTypeIds = e.target.value ? [e.target.value] : []; load(); }
        },
          [{ value: '', label: 'All room types' },
            ...session.reference.roomTypes.map((t) => ({ value: t.id, label: t.name }))],
          range.roomTypeIds[0] || '')
      }),
      el('div', { class: 'field field--action' },
        el('div', { class: 'quickrange' },
          ['Today', '7 nights', '14 nights', '30 nights'].map((label, i) =>
            el('button', {
              type: 'button', class: 'chip',
              onclick: () => {
                range.from = session.businessDate;
                range.to = addDays(session.businessDate, [1, 7, 14, 30][i]);
                load();
              }
            }, el('span', { text: label }))))),
      el('div', { class: 'toolbar__spacer' }),
      el('div', { class: 'toolbar__stat' },
        el('span', { text: 'Window' }), el('strong', { text: `${nights} night${nights === 1 ? '' : 's'}` })));
  }

  /* ---------------------------------------------------- grid */

  function availabilityTable() {
    const head = el('thead', {}, el('tr', {},
      el('th', { text: 'Room type' }),
      grid.dates.map((d) => {
        const date = parseISO(d);
        return el('th', {},
          el('div', { text: WEEKDAYS[date.getDay()] }),
          el('div', { style: { fontWeight: '800' }, text: formatDateShort(d).slice(0, 5) }));
      })));

    const rows = grid.rows.map((row) =>
      el('tr', {},
        el('td', {},
          el('div', { text: row.roomType.name }),
          el('small', { class: 'muted-text',
            text: `${row.inventory.physical} rooms · ${formatMoney(row.roomType.rackPaisa)} rack` })),
        row.cells.map((cell) =>
          el('td', { 'data-level': cell.level, title: `${cell.sold} sold of ${cell.sellable} sellable` },
            el('span', { class: 'availcell' },
              el('strong', { text: String(cell.free) }),
              el('small', { text: cell.free === 0 ? 'full' : 'free' }))))));

    const foot = el('tfoot', {}, el('tr', {},
      el('td', { text: 'All types' }),
      grid.totals.map((t) => el('td', {}, el('strong', { text: String(t.free) })))));

    return el('div', { class: 'availgrid tablewrap' },
      el('table', { class: 'availtable' }, head, el('tbody', {}, rows), foot));
  }

  /* ---------------------------------------------------- room lookup */

  function lookupPanel() {
    const searchInput = input({
      placeholder: 'Room number, e.g. 402', value: roomQuery,
      oninput: debounce(async (e) => {
        roomQuery = e.target.value.trim();
        if (!roomQuery) { roomLookup = null; paint(); return; }
        const res = await services.availability.forRoom(roomQuery, { from: range.from, to: range.to });
        roomLookup = res.ok ? res.value : { error: res.error.message };
        paint();
      }, 280)
    });

    const result = el('div', {});
    if (roomLookup?.error) {
      render(result, callout('warn', roomLookup.error));
    } else if (roomLookup) {
      const { room, events, isFreeNow, nextFreeDate } = roomLookup;
      const status = resolveStatus(room, session.businessDate);
      render(result,
        el('div', { class: 'stack-sm' },
          el('div', { class: 'timelinerow' },
            el('div', { class: 'timelinerow__room', text: room.number }),
            el('div', { class: 'timelinerow__body' },
              el('div', { class: 'timelinerow__title', text: room.roomTypeName }),
              el('div', { class: 'timelinerow__sub',
                text: `${formatMoney(room.rackPaisa)} rack · floor ${room.floor}` })),
            statusChip(status, { withLabel: true })),
          isFreeNow
            ? callout('ok', el('b', { text: 'Free now. ' }), 'This room can be sold today.')
            : callout('warn', el('b', { text: 'Not available today. ' }),
                `Next free from ${formatDate(nextFreeDate)}.`),
          events.length
            ? el('div', { class: 'roomtimeline' }, events.map((e) =>
                el('div', { class: 'timelinerow' },
                  el('div', { class: 'timelinerow__body' },
                    el('div', { class: 'timelinerow__title', text: `${e.kind} — ${e.guestName}` }),
                    el('div', { class: 'timelinerow__sub',
                      text: `${formatDate(e.from)} → ${formatDate(e.to)} · ${nightsBetween(e.from, e.to)} night(s)${e.reservationNo ? ` · ${e.reservationNo}` : ''}` })),
                  e.folioId && button({
                    label: 'Folio', kind: 'neutral', size: 'sm',
                    onclick: () => navigate(`#/billing?folio=${e.folioId}`)
                  }),
                  e.reservationId && button({
                    label: 'Open', kind: 'neutral', size: 'sm',
                    onclick: () => navigate(`#/reservation-form?reservation=${e.reservationId}&mode=view`)
                  }))))
            : callout('info', 'Nothing booked into this room in the selected window.')));
    } else {
      render(result, el('p', { class: 'muted-text', text: 'Enter a room number to see who is in it and what is booked into it.' }));
    }

    return card({
      title: 'Room lookup',
      body: el('div', { class: 'stack' }, field({ label: 'Find a room', control: searchInput }), result)
    });
  }

  /* ---------------------------------------------------- paint */

  function paint() {
    if (loading || !grid) { render(body, skeleton(60, 1), skeleton(240, 1)); return; }

    const today = grid.totals[0];
    const tightest = grid.totals.reduce((min, t) => (t.free < min.free ? t : min), grid.totals[0]);
    // Count sold-out ROOM-DAYS, not days where every single type is full —
    // the latter is almost never true and reads as "nothing is tight".
    const soldOutCells = grid.rows.reduce(
      (n, row) => n + row.cells.filter((c) => c.free === 0).length, 0);

    render(body,
      controls(),
      kpiStrip([
        { label: 'Free tonight', value: today ? today.free : 0, note: `of ${today ? today.sellable : 0} sellable`, tone: today && today.free ? 'ok' : 'danger' },
        { label: 'Tightest day', value: tightest ? tightest.free : 0, note: tightest ? formatDate(tightest.date) : '—', tone: 'warn' },
        { label: 'Sold out', value: soldOutCells, note: 'room-type days in window', tone: soldOutCells ? 'danger' : 'ok' },
        { label: 'Room types', value: grid.rows.length, note: 'shown' }
      ]),
      sectionTitle('Availability by room type', 'Green = free · amber = nearly full · red = sold out'),
      availabilityTable(),
      lookupPanel());
  }

  async function load(announce) {
    loading = true;
    paint();
    grid = await services.availability.byRoomType(range);
    loading = false;
    paint();
    if (announce) toast('Availability refreshed', 'ok', 1500);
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
