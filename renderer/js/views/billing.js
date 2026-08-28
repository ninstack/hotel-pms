/**
 * views/billing.js - folios, charges, payments, group view.
 *
 * The ledger renders reversals in place rather than hiding them: the
 * original line stays, tinted, with its reason. That is what an owner
 * investigating a discrepancy needs, and it is a direct consequence of
 * the append-only rule.
 */

import { el, render, debounce } from '../core/dom.js';
import { formatMoney, moneyInWords } from '../core/money.js';
import { formatDate, formatDateShort } from '../core/dates.js';
import { EVENTS } from '../core/runtime.js';
import { POSTING_TYPE, isReversible } from '../domain/folio.js';
import {
  button, field, input, callout, emptyState, money, defList, card,
  summaryRow, skeleton, sectionTitle
} from '../ui/primitives.js';
import { dataTable, toast, toastResult, confirmDialog } from '../ui/overlays.js';
import { folioBill, openDocument, printNode } from './documents.js';
import {
  openPostCharge, openCollectPayment, openRefundAdvance, openTransferCharge
} from './modals.js';

export function createBillingView({ services, session, bus, navigate, params, closeTab }) {
  const root = el('div', { class: 'page' });
  const body = el('div', { class: 'page__body' });

  let mode = params.folio ? 'detail' : 'list';
  let folioId = params.folio || null;
  let list = [];
  let detail = null;
  let groupView = null;
  let query = params.room || '';
  let loading = true;
  let offBus = null;

  const head = el('div', { class: 'page__head' },
    el('div', { class: 'page__heading' },
      el('h1', { class: 'page__title', text: 'Billing' }),
      el('p', { class: 'page__desc', text: 'Folios, charges, payments and printing.' })),
    el('div', { class: 'page__actions' },
      button({ label: 'Refresh', kind: 'ghost', iconName: 'refresh', onclick: () => load(true) }),
      button({ label: 'Print', kind: 'ghost', iconName: 'print', onclick: () => window.print() })));

  root.append(head, body);

  const refresh = () => load(false);

  /* ================================================== list mode */

  const listColumns = [
    { key: 'roomNumber', label: 'Room', sortable: true, render: (f) => el('strong', { text: f.roomNumber || '-' }) },
    { key: 'guestName', label: 'Guest', sortable: true },
    { key: 'groupId', label: 'Group', render: (f) => (f.groupId ? el('span', { class: 'flag', 'data-tone': 'info', text: 'GRP' }) : '-') },
    { key: 'chargesPaisa', label: 'Charges', align: 'right', money: true, sortable: true },
    { key: 'paymentsPaisa', label: 'Paid', align: 'right', money: true, sortable: true },
    {
      key: 'balancePaisa', label: 'Balance', align: 'right', sortable: true,
      render: (f) => el('span', { class: f.balancePaisa > 0 ? 'money money--due' : 'money', text: formatMoney(f.balancePaisa) })
    }
  ];

  function paintList() {
    const filtered = query
      ? list.filter((f) => (f.roomNumber || '').includes(query) || (f.guestName || '').toLowerCase().includes(query.toLowerCase()))
      : list;

    const totalDue = filtered.reduce((n, f) => n + Math.max(0, f.balancePaisa), 0);

    render(body,
      el('div', { class: 'toolbar' },
        field({
          label: 'Find a folio', hint: 'Room number or guest name',
          control: input({
            value: query, placeholder: 'e.g. 402 or Rahman',
            oninput: debounce((e) => { query = e.target.value; paintList(); }, 200)
          })
        }),
        el('div', { class: 'toolbar__spacer' }),
        el('div', { class: 'toolbar__stat' },
          el('span', { text: 'Open folios' }), el('strong', { text: String(filtered.length) })),
        el('div', { class: 'toolbar__stat' },
          el('span', { text: 'Total outstanding' }), el('strong', { text: formatMoney(totalDue) }))),
      dataTable({
        columns: listColumns,
        rows: filtered,
        loading,
        // Keep the list intact while holding multiple folios.
        onRowClick: (f) => navigate(`#/folio?folio=${f.id}&room=${f.roomNumber}`),
        actions: (f) => [
          button({
            label: 'Open folio', kind: 'primary', size: 'sm',
            onclick: () => navigate(`#/folio?folio=${f.id}&room=${f.roomNumber}`)
          }),
          button({ label: 'Check out', kind: 'success', size: 'sm', onclick: () => navigate(`#/checkout?folio=${f.id}`) })
        ],
        empty: emptyState('No open folios', 'Folios appear here as guests check in.')
      }));
  }

  /* ================================================== detail mode */

  function postingRow(p) {
    const reversed = detail.postings.some((x) => x.reversesId === p.id);
    const isReversal = p.postingType === POSTING_TYPE.REVERSAL;
    const isNote = p.isNote;

    return el('tr', { class: isReversal ? 'row--reversal' : reversed ? 'row--reversed' : isNote ? 'row--note' : null },
      el('td', { text: formatDateShort(p.businessDate) }),
      el('td', {},
        el('div', { text: p.description }),
        (p.reason || p.postedBy) && el('small', {
          class: 'muted-text',
          text: [p.reason, `${p.postedBy} · ${p.terminalId}`].filter(Boolean).join(' - ')
        })),
      el('td', { text: p.department || '-' }),
      el('td', { class: 'is-right is-num', text: p.taxRateBp ? `${p.taxRateBp / 100}%` : '-' }),
      el('td', { class: 'is-right is-num' },
        el('span', { class: p.amountPaisa < 0 ? 'money money--credit' : 'money', text: isNote ? '-' : formatMoney(p.amountPaisa) })),
      el('td', { class: 'is-right' },
        el('div', { class: 'rowactions' },
          // Reverse is the only action on a posting. Money is append-only:
          // there is no edit, and a transfer is a folio-level operation.
          !isNote && isReversible(p, detail.postings)
            ? button({
              label: 'Reverse', kind: 'danger', size: 'sm',
              onclick: async () => {
                const answer = await confirmDialog({
                  title: 'Reverse this posting?',
                  message: `${p.description} - ${formatMoney(p.amountPaisa)}. The original stays on the bill and a reversal line is added below it.`,
                  confirmLabel: 'Reverse posting', danger: true, requireReason: true,
                  reasonLabel: 'Reason (printed on the bill)'
                });
                if (!answer) return;
                const res = await services.folio.reversePosting({
                  folioId, postingId: p.id, reason: answer.reason,
                  idempotencyKey: `rev_${p.id}`
                });
                if (toastResult(res, 'Posting reversed')) refresh();
              }
            })
            : el('span', { class: 'muted-text', text: reversed ? 'Reversed' : '-' }))));
  }

  function ledger() {
    return el('div', { class: 'tablewrap' },
      el('table', { class: 'table table--ledger' },
        el('thead', {}, el('tr', {},
          el('th', { text: 'Date' }), el('th', { text: 'Description' }),
          el('th', { text: 'Dept' }), el('th', { class: 'is-right', text: 'Tax' }),
          el('th', { class: 'is-right', text: 'Amount' }), el('th', { class: 'is-right', text: '' }))),
        el('tbody', {}, detail.postings.map(postingRow))));
  }

  function printFolio(variant, duplicate = false) {
    const node = folioBill({
      property: session.property,
      folio: detail.folio,
      stay: detail.stay,
      postings: detail.postings,
      summary: detail.summary,
      byCategory: detail.byCategory,
      user: session.user,
      businessDate: session.businessDate,
      variant,
      duplicate
    });
    openDocument({
      title: variant === 'summary' ? 'Guest bill - summary' : 'Guest bill',
      node,
      filename: `bill-${detail.folio.roomNumber}-${session.businessDate}`
    });
  }

  function paintDetail() {
    if (loading || !detail) { render(body, skeleton(400, 1)); return; }
    const { folio, stay, summary, cityLedger } = detail;

    render(body,
      el('div', { class: 'breadcrumb' },
        closeTab
          ? button({ label: 'Close folio', kind: 'neutral', size: 'sm', iconName: 'close', onclick: closeTab })
          : button({ label: 'All folios', kind: 'neutral', size: 'sm', iconName: 'back', onclick: () => { mode = 'list'; folioId = null; load(false); } })),
      el('div', { class: 'twocol' },
        el('div', { class: 'twocol__main' },
          card({
            title: `Room ${folio.roomNumber} - ${folio.guestName}`,
            actions: [
              button({
                label: 'Post charge', kind: 'neutral', size: 'sm', iconName: 'plus',
                onclick: () => openPostCharge({ services, session, folioId, roomNumber: folio.roomNumber, onDone: refresh })
              }),
              button({
                label: 'Collect payment', kind: 'success', size: 'sm', iconName: 'money',
                onclick: () => openCollectPayment({ services, folioId, roomNumber: folio.roomNumber, balancePaisa: summary.balancePaisa, onDone: refresh })
              }),
              button({
                label: 'Refund advance', kind: 'neutral', size: 'sm',
                onclick: () => openRefundAdvance({ services, folioId, roomNumber: folio.roomNumber, onDone: refresh })
              })
            ],
            body: defList([
              stay && ['Stay', `${formatDate(stay.arrival)} → ${formatDate(stay.departure)}`],
              stay && ['Pax', `${stay.pax} adult${stay.pax === 1 ? '' : 's'}${stay.child ? ` · ${stay.child} child` : ''}`],
              folio.groupId && ['Group', folio.groupId],
              cityLedger && ['Direct bill', `${cityLedger.name} · ${cityLedger.type}`],
              stay?.noPost && ['No post', 'Charges to this room are blocked', 'danger']
            ])
          }),
          sectionTitle('Charges & payments', 'Append-only - corrections appear as reversals'),
          ledger()),

        el('aside', { class: 'twocol__side' },
          card({
            title: 'Balance',
            body: el('div', {},
              summaryRow('Total charges', money(summary.chargesPaisa)),
              summaryRow('Total paid', money(-summary.paymentsPaisa), 'sumrow--paid'),
              summaryRow(summary.balancePaisa >= 0 ? 'Balance due' : 'Refund owed',
                money(Math.abs(summary.balancePaisa), { strong: true }), 'sumrow--rule sumrow--due')),
            footer: button({
              label: 'Proceed to check-out', kind: 'primary', block: true, iconName: 'check',
              onclick: () => navigate(`#/checkout?folio=${folioId}`)
            })
          }),
          card({
            title: 'Summary by category',
            body: detail.byCategory.length
              ? el('div', {}, detail.byCategory.map((d) => summaryRow(d.category, money(d.amountPaisa))))
              : el('p', { class: 'muted-text', text: 'No charges yet.' })
          }),
          card({
            title: 'Print',
            body: el('div', { class: 'stack-sm' },
              button({ label: 'Guest bill (itemised)', kind: 'neutral', block: true, iconName: 'print', onclick: () => printFolio('detailed') }),
              button({ label: 'Summary bill (by category)', kind: 'neutral', block: true, iconName: 'print', onclick: () => printFolio('summary') }),
              button({ label: 'Duplicate bill (watermarked)', kind: 'neutral', block: true, onclick: () => printFolio('detailed', true) }),
              folio.groupId && button({
                label: 'Group combined bill', kind: 'neutral', block: true,
                onclick: () => { mode = 'group'; load(false); }
              }))
          }),
          folio.groupId && card({
            title: 'Group',
            body: el('div', { class: 'stack-sm' },
              el('p', { class: 'muted-text', text: 'Each room keeps its own folio. At check-out the balances can be consolidated into one payment.' }),
              button({ label: 'Open group view', kind: 'primary', block: true, onclick: () => { mode = 'group'; load(false); } }))
          }))));
  }

  /* ================================================== group mode */

  function paintGroup() {
    if (loading || !groupView) { render(body, skeleton(300, 1)); return; }
    const { members, totals } = groupView;

    render(body,
      el('div', { class: 'breadcrumb' },
        button({ label: 'Back to folio', kind: 'neutral', size: 'sm', iconName: 'back', onclick: () => { mode = 'detail'; load(false); } })),
      card({
        title: `Group ${groupView.groupId} - ${members.length} room${members.length === 1 ? '' : 's'}`,
        body: dataTable({
          columns: [
            { key: 'roomNumber', label: 'Room', render: (m) => el('strong', { text: m.roomNumber }) },
            { key: 'guestName', label: 'Guest' },
            { key: 'chargesPaisa', label: 'Charges', align: 'right', money: true },
            { key: 'paymentsPaisa', label: 'Paid', align: 'right', money: true },
            {
              key: 'balancePaisa', label: 'Balance', align: 'right',
              render: (m) => el('span', { class: m.balancePaisa > 0 ? 'money money--due' : 'money', text: formatMoney(m.balancePaisa) })
            },
            { key: 'status', label: 'Status' }
          ],
          rows: members,
          actions: (m) => [
            button({ label: 'Folio', kind: 'neutral', size: 'sm', onclick: () => { folioId = m.id; mode = 'detail'; load(false); } })
          ]
        }),
        footer: el('div', { class: 'grouptotals' },
          summaryRow('Group charges', money(totals.chargesPaisa)),
          summaryRow('Group paid', money(-totals.paymentsPaisa), 'sumrow--paid'),
          summaryRow('Group balance', money(totals.balancePaisa, { strong: true }), 'sumrow--rule sumrow--due'),
          button({
            label: 'Consolidate & check out group', kind: 'primary', block: true, iconName: 'users',
            onclick: () => navigate(`#/checkout?group=${groupView.groupId}`)
          }))
      }));
  }

  /* ================================================== load */

  async function load(announce) {
    loading = true;
    (mode === 'list' ? paintList : mode === 'group' ? paintGroup : paintDetail)();

    if (mode === 'list') {
      list = await services.folio.listOpenFolios();
    } else if (mode === 'detail') {
      const res = await services.folio.getFolioDetail(folioId);
      if (!res.ok) { toastResult(res); mode = 'list'; list = await services.folio.listOpenFolios(); }
      else detail = res.value;
    } else if (mode === 'group') {
      const res = await services.folio.getGroupView(detail.folio.groupId);
      if (res.ok) groupView = res.value;
    }

    loading = false;
    (mode === 'list' ? paintList : mode === 'group' ? paintGroup : paintDetail)();
    if (announce) toast('Refreshed', 'ok', 1400);
  }

  return {
    root,
    async mount() {
      offBus = bus.on(EVENTS.DATA_INVALIDATED, () => load(false));
      if (params.room && !params.folio) {
        const all = await services.folio.listOpenFolios();
        const match = all.find((f) => f.roomNumber === params.room);
        if (match) { folioId = match.id; mode = 'detail'; }
      }
      await load(false);
    },
    refresh: () => load(true),
    destroy() { offBus?.(); }
  };
}
