import { el, clear, icon, formatBDT, formatDate, initials } from '../utils.js';
import {
  button, createDrawer, defList, emptyState, resolveStatus,
  statusVars, STATUS, toast, callout
} from '../ui.js';
import { getRoomGrid } from '../api.js';

const FLAG_LABEL = {
  DUE: 'Due out today', GRP: 'Group booking', NP: 'No post', BAL: 'Balance over limit', VIP: 'VIP guest'
};

export function createHomeView({ navigate }) {
  const root = el('div', { class: 'page' });
  const body = el('div', { class: 'page__body' });
  const drawer = createDrawer();

  let state = { rooms: [], counts: null, businessDate: null, filter: null, selected: null, loading: true };

  /* ------------------------------------------------ header */

  const refreshBtn = button({
    label: 'Refresh', kind: 'ghost', iconName: 'refresh',
    onclick: () => load(true)
  });

  const head = el('div', { class: 'page__head' },
    el('div', {},
      el('h1', { class: 'page__title', text: 'Room Grid' }),
      el('p', { class: 'page__desc', text: 'Live property state. Every action starts from a room.' })
    ),
    el('div', { class: 'page__actions' },
      refreshBtn,
      button({ label: 'Print', kind: 'ghost', iconName: 'print', onclick: () => window.print() }),
      button({
        label: 'Create New Reservation', kind: 'success', iconName: 'plus',
        onclick: () => navigate('#/registration?mode=walkin')
      })
    )
  );

  root.append(head, body, drawer.scrim, drawer.panel);

  /* ------------------------------------------------ pieces */

  function kpiStrip(c) {
    const items = [
      ['Occupancy', `${c.occupancyPct}%`, `${c.occupied + c.houseUse} of ${c.total} rooms`, 'var(--c-success)'],
      ['Occupied', c.occupied, 'rooms sold', 'var(--c-ink)'],
      ["Arrivals", c.arrivals, 'expected today', 'var(--c-primary)'],
      ['Departures', c.departures, 'due out today', 'var(--c-primary)'],
      ['Vacant clean', c.vacantClean, 'ready to sell', 'var(--c-success)'],
      ['Vacant dirty', c.vacantDirty, 'awaiting service', 'var(--c-warn)'],
      ['Out of order', c.outOfOrder, 'not sellable', 'var(--c-muted)'],
      ['Unbalanced folios', c.unbalanced, 'need attention', c.unbalanced ? 'var(--c-danger)' : 'var(--c-muted)']
    ];
    return el('div', { class: 'kpis' },
      items.map(([label, value, note, colour]) =>
        el('div', { class: 'kpi' },
          el('div', { class: 'kpi__label', text: label }),
          el('div', { class: 'kpi__value', text: String(value), style: { color: colour } }),
          el('div', { class: 'kpi__note', text: note })
        ))
    );
  }

  function legend(rooms) {
    const tally = {};
    for (const r of rooms) {
      const s = resolveStatus(r, state.businessDate);
      tally[s.code] = (tally[s.code] || 0) + 1;
    }

    const wrap = el('div', { class: 'legend' },
      el('span', { class: 'legend__hint', text: 'Legend — click to filter:' }));

    Object.values(STATUS).forEach((s) => {
      const n = tally[s.code] || 0;
      if (!n && !['VC', 'OC'].includes(s.code)) return;
      wrap.append(
        el('button', {
          type: 'button', class: 'legend__item',
          'aria-pressed': String(state.filter === s.code),
          title: `${s.label} — ${n} room${n === 1 ? '' : 's'}`,
          onclick: () => { state.filter = state.filter === s.code ? null : s.code; paint(); }
        },
          el('span', { class: 'legend__code', text: s.code, style: { background: `var(--st-${s.varName})` } }),
          el('span', { text: s.label }),
          el('span', { class: 'legend__count', text: String(n) })
        )
      );
    });

    if (state.filter) {
      wrap.append(el('button', {
        type: 'button', class: 'linkbtn', text: 'Clear filter',
        onclick: () => { state.filter = null; paint(); }
      }));
    }
    return wrap;
  }

  function tile(room) {
    const s = resolveStatus(room, state.businessDate);
    const dim = state.filter && state.filter !== s.code;

    const sub =
      room.occupancy === 'OCCUPIED' || room.occupancy === 'HOUSE_USE'
        ? room.guest?.departure === state.businessDate
          ? 'Due out today'
          : `Until ${formatDate(room.guest?.departure)}`
        : room.occupancy === 'OUT_OF_ORDER'
          ? room.outOfOrderReason || 'Out of order'
          : room.housekeeping === 'DIRTY'
            ? 'Awaiting housekeeping'
            : 'Ready to sell';

    const node = el('button', {
      type: 'button',
      class: `tile${dim ? ' is-dim' : ''}`,
      style: statusVars(s),
      'aria-selected': String(state.selected === room.number),
      'aria-label': `Room ${room.number}, ${s.label}${room.guest ? `, ${room.guest.name}` : ''}`,
      onclick: () => openRoom(room)
    },
      el('div', { class: 'tile__top' },
        el('span', { class: 'tile__no', text: room.number }),
        el('span', { class: 'tile__code', text: s.code, title: s.label })
      ),
      el('div', { class: 'tile__guest', text: room.guest ? `${room.guest.name}${room.guest.pax ? `  ×${room.guest.pax}` : ''}` : room.roomTypeName.replace(/\s*\(.*\)/, '') }),
      el('div', { class: 'tile__sub', text: sub }),
      room.flags && room.flags.length > 0
        ? el('div', { class: 'tile__flags' },
          room.flags.map((f) =>
            el('span', { class: `flag flag--${f.toLowerCase()}`, text: f, title: FLAG_LABEL[f] || f })))
        : null
    );
    return node;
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
      const visible = state.filter
        ? list.filter((r) => resolveStatus(r, state.businessDate).code === state.filter)
        : list;
      if (!visible.length) return;
      wrap.append(
        el('section', { class: 'floor' },
          el('div', { class: 'floor__label', text: `Floor ${floor} · ${visible.length} room${visible.length === 1 ? '' : 's'}` }),
          el('div', { class: 'grid' }, list.map(tile))
        )
      );
    });
    return wrap;
  }

  /* ------------------------------------------------ drawer */

  function openRoom(room) {
    state.selected = room.number;
    paint();

    const s = resolveStatus(room, state.businessDate);
    const occupied = room.occupancy === 'OCCUPIED';
    const sellable = room.occupancy === 'VACANT' && room.housekeeping !== 'DIRTY';

    const details = occupied || room.occupancy === 'HOUSE_USE'
      ? defList([
        ['Guest', room.guest?.name],
        ['Status', `${s.label} · ${room.guest?.pax || 1} pax`],
        ['Room type', room.roomTypeName],
        ['Stay', `${formatDate(room.guest?.arrival)} → ${formatDate(room.guest?.departure)}`],
        ['Rack rate', `${formatBDT(room.rackPaisa)} ++`],
        ['Folio balance', formatBDT(room.guest?.balancePaisa || 0), (room.guest?.balancePaisa || 0) > 0],
        room.guest?.groupNo && ['Group', `${room.guest.groupNo} · member`],
        room.flags?.length && ['Flags', room.flags.map((f) => FLAG_LABEL[f] || f).join(' · ')]
      ])
      : defList([
        ['Status', s.label],
        ['Room type', room.roomTypeName],
        ['Rate (BDT)', `${formatBDT(room.rackPaisa)} ++`],
        ['Description', room.description],
        room.outOfOrderReason && ['Reason', room.outOfOrderReason]
      ]);

    const content = el('div', {}, details);

    if (!occupied && room.housekeeping === 'DIRTY' && room.occupancy === 'VACANT') {
      content.append(el('div', { style: { marginTop: 'var(--s-4)' } },
        callout('warn', el('b', { text: 'Not sellable yet. ' }),
          'Housekeeping has not released this room. Selling it now risks a guest walking into a dirty room.')));
    }
    if (sellable) {
      content.append(el('div', { style: { marginTop: 'var(--s-4)' } },
        callout('ok', el('b', { text: 'Ready to sell. ' }),
          `Quote ${formatBDT(room.rackPaisa)} plus service charge and VAT.`)));
    }

    const actions = [];
    if (sellable) {
      actions.push(button({
        label: `Check in to room ${room.number}`, kind: 'success', iconName: 'key',
        onclick: () => navigate(`#/registration?mode=walkin&room=${room.number}`)
      }));
    }
    if (occupied) {
      actions.push(
        button({ label: 'Check out', kind: 'primary', iconName: 'check', onclick: () => toast('Check-out opens in the Folio panel (not in this build).') }),
        button({ label: 'Post charge', kind: 'neutral', onclick: () => toast('Charge posting is part of the Folio panel.') }),
        button({ label: 'Move room', kind: 'neutral', onclick: () => toast('Room move is part of the Folio panel.') })
      );
    }
    actions.push(button({
      label: 'Print registration card', kind: 'neutral', iconName: 'print',
      onclick: () => window.print()
    }));

    drawer.open({
      title: `Room ${room.number}`,
      subtitle: `${s.label} · ${room.roomTypeName}`,
      content, actions
    });
  }

  /* ------------------------------------------------ paint */

  function paint() {
    clear(body);

    if (state.loading) {
      body.append(el('div', { class: 'kpis' },
        Array.from({ length: 8 }, () => el('div', { class: 'kpi' }, el('div', { class: 'skeleton', style: { height: '42px' } })))));
      body.append(el('div', { class: 'grid' },
        Array.from({ length: 24 }, () => el('div', { class: 'skeleton', style: { height: '78px' } }))));
      return;
    }

    body.append(kpiStrip(state.counts));
    body.append(legend(state.rooms));

    const filtered = state.filter
      ? state.rooms.filter((r) => resolveStatus(r, state.businessDate).code === state.filter)
      : state.rooms;

    if (!filtered.length) {
      body.append(emptyState('No rooms match this status', 'Clear the filter to see the full grid.'));
      return;
    }
    body.append(grid(state.rooms));
  }

  /* ------------------------------------------------ data */

  async function load(announce) {
    state.loading = true;
    paint();
    const data = await getRoomGrid();
    state.rooms = data.rooms;
    state.counts = data.counts;
    state.businessDate = data.businessDate;
    state.loading = false;
    paint();
    if (announce) toast('Room grid refreshed', 'ok', 1800);
  }

  return {
    root,
    async mount() { await load(false); },
    refresh: () => load(true),
    destroy() { drawer.close(); }
  };
}
