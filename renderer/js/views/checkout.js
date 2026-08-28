/**
 * views/checkout.js - settle and release.
 *
 * A zero balance is not the only acceptable outcome. Corporate, OTA and
 * travel-agent business checks out every day with the balance routed to an
 * approved city-ledger account. What must never happen is a departed guest
 * leaving a balance stranded on the guest ledger where no ageing report
 * will surface it.
 */

import { el, render } from '../core/dom.js';
import { formatMoney, toPaisa } from '../core/money.js';
import { formatDate, todayISO } from '../core/dates.js';
import { newIdempotencyKey } from '../core/runtime.js';
import { SETTLEMENT, PAYMENT_METHODS, MOBILE_WALLETS } from '../domain/folio.js';
import {
  button, field, input, select, radioGroup, callout, card, defList,
  summaryRow, money, skeleton, emptyState, sectionTitle
} from '../ui/primitives.js';
import { dataTable, toast, toastResult, confirmDialog } from '../ui/overlays.js';

export function createCheckoutView({ services, session, navigate, params, closeTab }) {
  const root = el('div', { class: 'page' });
  const body = el('div', { class: 'page__body' });
  const key = newIdempotencyKey();

  const isGroup = Boolean(params.group);
  let preview = null;
  let groupView = null;
  let loading = true;
  let busy = false;

  const settlement = {
    mode: 'PAYMENT',
    method: 'Cash',
    wallet: MOBILE_WALLETS[0],
    reference: '',
    accountId: null,
    amount: ''
  };
  let selectedFolios = new Set();
  let earlyDeparture = '';

  const head = el('div', { class: 'page__head' },
    el('div', { class: 'page__heading' },
      el('h1', { class: 'page__title', text: isGroup ? 'Group check-out' : 'Check-out' }),
      el('p', { class: 'page__desc', text: 'Settle the folio, then release the room.' })),
    el('div', { class: 'page__actions' },
      button({ label: 'Back', kind: 'neutral', iconName: 'back', onclick: () => (closeTab ? closeTab() : navigate('#/frontdesk?tab=departures')) })));

  root.append(head, body);

  /* ---------------------------------------------------- settlement form */

  function settlementForm(balancePaisa) {
    if (balancePaisa <= 0) {
      return callout('ok', el('b', { text: 'Nothing to collect. ' }),
        balancePaisa === 0 ? 'The folio balances to zero.' : `The folio is overpaid by ${formatMoney(-balancePaisa)} - refund before checking out.`);
    }

    const accounts = session.reference.cityLedger;
    const extra = el('div', { class: 'fgrid' });

    const paintExtra = () => {
      if (settlement.mode === 'CITY_LEDGER') {
        const account = accounts.find((a) => a.id === settlement.accountId);
        const headroom = account?.creditLimitPaisa == null
          ? null
          : account.creditLimitPaisa - account.currentBalancePaisa;

        render(extra,
          field({
            label: 'Direct-bill account', required: true, span: 2,
            control: select({ onchange: (e) => { settlement.accountId = e.target.value; paintExtra(); } },
              [{ value: '', label: 'Select an account…' },
              ...accounts.map((a) => ({ value: a.id, label: `${a.name} · ${a.type}` }))],
              settlement.accountId || '')
          }),
          account && el('div', { class: 'span-2' },
            headroom == null
              ? callout('info', `${account.name} has no credit limit set. Current balance ${formatMoney(account.currentBalancePaisa)}.`)
              : headroom >= balancePaisa
                ? callout('ok', `Within limit - ${formatMoney(headroom)} of credit available after this transfer.`)
                : callout('danger', `Over limit. ${account.name} has only ${formatMoney(headroom)} of headroom.`)));
      } else {
        render(extra,
          field({
            label: 'Amount', required: true,
            control: input({
              inputMode: 'decimal', value: settlement.amount || (balancePaisa / 100).toFixed(2),
              onchange: (e) => { settlement.amount = e.target.value; }
            })
          }),
          field({
            label: 'Method', required: true,
            control: select({ onchange: (e) => { settlement.method = e.target.value; paintExtra(); } },
              PAYMENT_METHODS.filter((m) => m !== 'City Ledger' && m !== 'Complimentary'), settlement.method)
          }),
          settlement.method === 'Mobile Banking' && field({
            label: 'Wallet',
            control: select({ onchange: (e) => { settlement.wallet = e.target.value; } }, MOBILE_WALLETS, settlement.wallet)
          }),
          (settlement.method !== 'Cash') && field({
            label: settlement.method === 'Credit/Debit Card' ? 'Approval code' : 'Reference',
            control: input({ value: settlement.reference, oninput: (e) => { settlement.reference = e.target.value; } })
          }));
      }
    };

    const form = el('div', { class: 'stack' },
      field({
        label: 'How is this being settled?',
        control: radioGroup({
          name: 'settle-mode', value: settlement.mode,
          options: [
            { value: 'PAYMENT', label: 'Collect payment now', hint: 'Cash, card, mobile banking or bank transfer' },
            { value: 'CITY_LEDGER', label: 'Transfer to city ledger', hint: 'Direct bill to an approved corporate, agent or OTA account' }
          ],
          onchange: (v) => { settlement.mode = v; paintExtra(); }
        })
      }),
      extra);

    paintExtra();
    return form;
  }

  /* ---------------------------------------------------- single */

  function paintSingle() {
    if (loading || !preview) { render(body, skeleton(360, 1)); return; }

    const { folio, stay, summary, evaluation, cityLedger } = preview;
    const balance = summary.balancePaisa;
    const dueToday = stay && stay.departure === session.businessDate;

    render(body,
      el('div', { class: 'twocol' },
        el('div', { class: 'twocol__main' },
          card({
            title: `Room ${folio.roomNumber} - ${folio.guestName}`,
            body: defList([
              stay && ['Stay', `${formatDate(stay.arrival)} → ${formatDate(stay.departure)}`],
              stay && ['Pax', String(stay.pax)],
              cityLedger && ['Direct-bill account', `${cityLedger.name} · ${cityLedger.type}`],
              folio.groupId && ['Group', folio.groupId]
            ])
          }),

          stay && !dueToday && stay.departure > session.businessDate && card({
            title: 'Early departure',
            body: el('div', { class: 'stack' },
              callout('warn', el('b', { text: 'Leaving before the booked departure. ' }),
                `Booked until ${formatDate(stay.departure)}. Crediting the un-stayed nights adjusts the folio before settlement.`),
              el('div', { class: 'fgrid' },
                field({
                  label: 'Actual departure date',
                  control: input({
                    type: 'date', value: earlyDeparture || session.businessDate,
                    max: stay.departure,
                    onchange: (e) => { earlyDeparture = e.target.value; }
                  })
                }),
                el('div', { class: 'field field--action' },
                  button({
                    label: 'Credit un-stayed nights', kind: 'neutral',
                    onclick: async () => {
                      const res = await services.folio.adjustForEarlyDeparture({
                        folioId: folio.id,
                        actualCheckOut: earlyDeparture || session.businessDate,
                        idempotencyKey: `${key}:early`
                      });
                      if (res.ok) {
                        toast(res.value.nights
                          ? `Credited ${formatMoney(res.value.creditedPaisa)} for ${res.value.nights} night(s)`
                          : 'Nothing to credit', 'ok');
                        load();
                      } else toastResult(res);
                    }
                  }))))
          }),

          card({ title: 'Settlement', body: settlementForm(balance) }),

          el('div', { class: 'formfoot' },
            el('div', { class: 'formfoot__sum' },
              el('strong', { text: balance > 0 ? `${formatMoney(balance)} to settle` : 'Balance clear' }),
              el('span', { text: evaluation.reason || 'Ready to release the room' })),
            el('div', { class: 'formfoot__actions' },
              button({ label: 'Cancel', kind: 'neutral', onclick: () => (closeTab ? closeTab() : navigate('#/frontdesk?tab=departures')) }),
              button({
                label: busy ? 'Working…' : 'Complete check-out',
                kind: 'success', iconName: 'check', disabled: busy || balance < 0,
                onclick: doCheckout
              })))),

        el('aside', { class: 'twocol__side' },
          card({
            title: 'Folio summary',
            body: el('div', {},
              summaryRow('Total charges', money(summary.chargesPaisa)),
              summaryRow('Total paid', money(-summary.paymentsPaisa), 'sumrow--paid'),
              summaryRow(balance >= 0 ? 'Balance due' : 'Refund owed',
                money(Math.abs(balance), { strong: true }), 'sumrow--rule sumrow--due')),
            footer: button({
              label: 'Open full folio', kind: 'neutral', block: true,
              onclick: () => navigate(`#/billing?folio=${folio.id}`)
            })
          }),
          card({
            title: 'Summary by category',
            body: preview.byCategory.length
              ? el('div', {}, preview.byCategory.map((d) => summaryRow(d.category, money(d.amountPaisa))))
              : el('p', { class: 'muted-text', text: 'No charges.' })
          }),
          card({
            title: 'On check-out',
            body: el('ul', { class: 'ticklist' }, [
              `Room ${folio.roomNumber} set to vacant dirty`,
              'Housekeeping notified',
              'Folio closed - no further charges accepted',
              'Final bill available to print or reprint'
            ].map((t) => el('li', { text: t })))
          }))));
  }

  async function doCheckout() {
    busy = true;
    paintSingle();
    const payload = { folioId: preview.folio.id, idempotencyKey: key };
    if (preview.summary.balancePaisa > 0) {
      payload.settlement = settlement.mode === 'CITY_LEDGER'
        ? { mode: 'CITY_LEDGER', accountId: settlement.accountId }
        : {
          mode: 'PAYMENT',
          amountPaisa: settlement.amount ? toPaisa(settlement.amount) : preview.summary.balancePaisa,
          method: settlement.method,
          wallet: settlement.method === 'Mobile Banking' ? settlement.wallet : null,
          reference: settlement.reference
        };
    }

    const res = await services.folio.checkOut(payload);
    busy = false;

    if (res.ok) {
      toast(`Checked out - room ${res.value.roomNumbers.join(', ')} released`, 'ok', 4000);
      if (closeTab) closeTab(); else navigate('#/frontdesk?tab=departures');
      return;
    }
    toastResult(res);
    await load();
  }

  /* ---------------------------------------------------- group */

  function paintGroup() {
    if (loading || !groupView) { render(body, skeleton(360, 1)); return; }
    const { members, totals } = groupView;
    const open = members.filter((m) => m.status === 'OPEN');
    const selected = open.filter((m) => selectedFolios.has(m.id));
    const selectedDue = selected.reduce((n, m) => n + Math.max(0, m.balancePaisa), 0);

    render(body,
      el('div', { class: 'twocol' },
        el('div', { class: 'twocol__main' },
          card({
            title: `Group ${groupView.groupId}`,
            body: el('div', { class: 'stack' },
              callout('info', 'Each room keeps its own folio. Select the rooms leaving now - one payment is split across them proportionally, so the parts sum exactly to what you collect.'),
              dataTable({
                columns: [
                  {
                    key: 'sel', label: '', width: '44px',
                    render: (m) => {
                      const box = el('input', { type: 'checkbox', checked: selectedFolios.has(m.id), disabled: m.status !== 'OPEN' });
                      box.addEventListener('change', () => {
                        box.checked ? selectedFolios.add(m.id) : selectedFolios.delete(m.id);
                        paintGroup();
                      });
                      return box;
                    }
                  },
                  { key: 'roomNumber', label: 'Room', render: (m) => el('strong', { text: m.roomNumber }) },
                  { key: 'guestName', label: 'Guest' },
                  { key: 'chargesPaisa', label: 'Charges', align: 'right', money: true },
                  { key: 'paymentsPaisa', label: 'Paid', align: 'right', money: true },
                  {
                    key: 'balancePaisa', label: 'Balance', align: 'right',
                    render: (m) => el('span', { class: m.balancePaisa > 0 ? 'money money--due' : 'money', text: formatMoney(m.balancePaisa) })
                  },
                  { key: 'status', label: 'Folio' }
                ],
                rows: members,
                empty: emptyState('No rooms in this group')
              }))
          }),
          card({ title: 'Settlement', body: settlementForm(selectedDue) }),
          el('div', { class: 'formfoot' },
            el('div', { class: 'formfoot__sum' },
              el('strong', { text: `${formatMoney(selectedDue)} across ${selected.length} room${selected.length === 1 ? '' : 's'}` }),
              el('span', { text: 'Rooms not selected stay in house' })),
            el('div', { class: 'formfoot__actions' },
              button({ label: 'Cancel', kind: 'neutral', onclick: () => navigate('#/frontdesk?tab=inhouse') }),
              button({
                label: busy ? 'Working…' : 'Consolidate & check out',
                kind: 'success', iconName: 'users', disabled: busy || !selected.length,
                onclick: doGroupCheckout
              })))),

        el('aside', { class: 'twocol__side' },
          card({
            title: 'Group totals',
            body: el('div', {},
              summaryRow('Rooms', String(members.length)),
              summaryRow('Charges', money(totals.chargesPaisa)),
              summaryRow('Paid', money(-totals.paymentsPaisa), 'sumrow--paid'),
              summaryRow('Group balance', money(totals.balancePaisa, { strong: true }), 'sumrow--rule sumrow--due'))
          }),
          card({
            title: 'Selected now',
            body: el('div', {},
              summaryRow('Rooms selected', String(selected.length)),
              summaryRow('To collect', money(selectedDue, { strong: true }), 'sumrow--due'))
          }))));
  }

  async function doGroupCheckout() {
    busy = true;
    paintGroup();
    const folioIds = [...selectedFolios];
    const due = groupView.members
      .filter((m) => folioIds.includes(m.id))
      .reduce((n, m) => n + Math.max(0, m.balancePaisa), 0);

    const payload = { groupId: groupView.groupId, folioIds, idempotencyKey: key };
    if (due > 0) {
      payload.settlement = settlement.mode === 'CITY_LEDGER'
        ? { mode: 'CITY_LEDGER', accountId: settlement.accountId }
        : {
          mode: 'PAYMENT',
          amountPaisa: settlement.amount ? toPaisa(settlement.amount) : due,
          method: settlement.method,
          wallet: settlement.method === 'Mobile Banking' ? settlement.wallet : null,
          reference: settlement.reference
        };
    }

    const res = await services.folio.checkOutGroup(payload);
    busy = false;
    if (res.ok) {
      toast(`${res.value.closed.length} room${res.value.closed.length === 1 ? '' : 's'} checked out`, 'ok', 4000);
      navigate('#/frontdesk?tab=inhouse');
      return;
    }
    toastResult(res);
    await load();
  }

  /* ---------------------------------------------------- load */

  async function load() {
    loading = true;
    (isGroup ? paintGroup : paintSingle)();

    if (isGroup) {
      const res = await services.folio.getGroupView(params.group);
      if (res.ok) {
        groupView = res.value;
        if (!selectedFolios.size) {
          groupView.members.filter((m) => m.status === 'OPEN').forEach((m) => selectedFolios.add(m.id));
        }
      } else toastResult(res);
    } else {
      const res = await services.folio.previewCheckout(params.folio);
      if (res.ok) preview = res.value; else toastResult(res);
    }

    loading = false;
    (isGroup ? paintGroup : paintSingle)();
  }

  return {
    root,
    async mount() { await load(); },
    refresh: load
  };
}
