/**
 * views/nightaudit.js + reports
 *
 * Day close is run BY RECEPTION, from the front desk — in the system being
 * replaced the "Day Closing" button sits on the same screen as Check Out.
 * The person doing the job does not change, so the screen belongs here.
 */

import { el, render } from '../core/dom.js';
import { formatMoney } from '../core/money.js';
import { formatDate, formatDateLong, todayISO, addDays } from '../core/dates.js';
import { newIdempotencyKey } from '../core/runtime.js';
import {
  button, card, callout, kpiStrip, summaryRow, money, skeleton,
  emptyState, defList, sectionTitle, field, input, select, checkbox
} from '../ui/primitives.js';
import { dataTable, toast, toastResult, confirmDialog } from '../ui/overlays.js';
import { nightAuditReport, reportDocument, openDocument } from './documents.js';

/* ================================================================== */
/* Night audit                                                         */
/* ================================================================== */

export function createNightAuditView({ services, session, bus, navigate }) {
  const root = el('div', { class: 'page' });
  const body = el('div', { class: 'page__body' });
  const key = newIdempotencyKey();

  let step = 1;
  let pre = null;
  let plan = null;
  let result = null;
  let loading = true;
  let busy = false;
  let markNoShows = true;
  const reports = new Set(['Front Office Collection', 'Daily Collection', 'Revenue Statement', 'Night Audit Report']);

  const REPORT_NAMES = [
    'Revenue Statement', 'Daily Collection', 'Daily Collection All', 'Item Wise Revenue',
    'Room Wise Revenue', 'Front Office Collection', 'Restaurant', 'Housekeeping',
    'Foreign Exchange', 'Night Audit Report'
  ];

  const head = el('div', { class: 'page__head' },
    el('div', { class: 'page__heading' },
      el('h1', { class: 'page__title', text: 'Night Audit' }),
      el('p', { class: 'page__desc', text: 'Close the business day. Run by reception.' })),
    el('div', { class: 'page__actions' },
      button({ label: 'Refresh', kind: 'ghost', iconName: 'refresh', onclick: () => load() })));

  root.append(head, body);

  function stepper() {
    const steps = ['Pre-flight checks', 'What will post', 'Reports', 'Close day'];
    return el('div', { class: 'stepper' }, steps.map((label, i) => {
      const n = i + 1;
      return el('div', { class: 'stepper__item', 'data-state': n < step ? 'done' : n === step ? 'now' : 'next' },
        el('span', { class: 'stepper__n', text: n < step ? '✓' : String(n) }),
        el('span', { text: label }));
    }));
  }

  function dateHeader() {
    if (!pre) return null;
    const behind = pre.businessDate < todayISO();
    return el('div', { class: 'auditdates' },
      el('div', { class: 'auditdates__box auditdates__box--current' },
        el('span', { text: 'Business date being closed' }),
        el('strong', { text: formatDate(pre.businessDate) })),
      el('div', { class: 'auditdates__arrow', text: '→' }),
      el('div', { class: 'auditdates__box' },
        el('span', { text: 'Will advance to' }),
        el('strong', { text: formatDate(pre.nextBusinessDate) })),
      behind && el('div', { class: 'auditdates__warn' },
        `Calendar date is ${formatDate(todayISO())}. The close is behind — this run closes ${formatDate(pre.businessDate)}, not today. Dates are closed in sequence and can never be skipped.`));
  }

  function stepChecks() {
    return card({
      title: 'Pre-flight checks',
      body: el('div', { class: 'checklist' },
        pre.checks.map((c) => el('div', { class: 'checkitem', 'data-level': c.level },
          el('span', { class: 'checkitem__mark', text: c.level === 'pass' ? '✓' : c.level === 'fail' ? '✕' : '!' }),
          el('div', { class: 'checkitem__body' },
            el('div', { class: 'checkitem__title', text: c.title }),
            el('div', { class: 'checkitem__detail', text: c.detail })),
          c.level === 'fail' && c.id === 'departures' && button({
            label: 'Go to departures', kind: 'neutral', size: 'sm',
            onclick: () => navigate('#/frontdesk?tab=departures')
          }),
          c.level === 'fail' && c.id === 'credits' && button({
            label: 'Open billing', kind: 'neutral', size: 'sm',
            onclick: () => navigate('#/billing')
          })))),
      footer: el('div', { class: 'wizardfoot' },
        pre.canRun
          ? callout('ok', 'All blocking checks pass. Continue to review what will post.')
          : callout('danger', el('b', { text: `${pre.blockers.length} blocking item${pre.blockers.length === 1 ? '' : 's'}. ` }),
              'Resolve them before the day can close. Nothing is posted until every blocker clears.'),
        button({ label: 'Continue', kind: 'primary', disabled: !pre.canRun, onclick: () => { step = 2; paint(); } }))
    });
  }

  function stepPreview() {
    return card({
      title: 'What this will post',
      body: el('div', { class: 'stack' },
        kpiStrip([
          { label: 'Rooms to charge', value: plan.roomsToCharge, note: 'occupied stays' },
          { label: 'Room revenue', value: formatMoney(plan.netPaisa), note: 'net of tax' },
          { label: 'Service + VAT', value: formatMoney(plan.servicePaisa + plan.vatPaisa), note: 'added on top' },
          { label: 'Total posting', value: formatMoney(plan.totalPaisa), note: 'to guest folios', tone: 'info' }
        ]),
        dataTable({
          columns: [
            { key: 'rooms', label: 'Room' },
            { key: 'guestName', label: 'Guest' },
            { key: 'netPaisa', label: 'Room rent', align: 'right', money: true },
            { key: 'totalPaisa', label: 'With tax', align: 'right', money: true }
          ],
          rows: plan.rows,
          empty: emptyState('Nothing to post', 'Every in-house stay arrived today and was charged at check-in.')
        }),
        plan.noShows.length > 0 && el('div', {},
          sectionTitle('No-shows'),
          callout('warn', `${plan.noShows.length} reservation${plan.noShows.length === 1 ? '' : 's'} expected today never arrived.`),
          checkbox({
            label: 'Mark them as No Show and apply the policy',
            checked: markNoShows, onchange: (on) => { markNoShows = on; }
          }))),
      footer: el('div', { class: 'wizardfoot' },
        callout('info', el('b', { text: 'One transaction, idempotent. ' }),
          'Re-running for the same business date posts nothing and reports "already complete".'),
        el('div', { class: 'wizardfoot__actions' },
          button({ label: 'Back', kind: 'neutral', onclick: () => { step = 1; paint(); } }),
          button({ label: 'Continue', kind: 'primary', onclick: () => { step = 3; paint(); } })))
    });
  }

  function stepReports() {
    return card({
      title: 'Print at close',
      body: el('div', { class: 'stack' },
        el('p', { class: 'muted-text', text: 'All nine reports from the previous system are retained by name. The first three are what reception prints at shift end.' }),
        el('div', { class: 'reportpicks' }, REPORT_NAMES.map((name) =>
          checkbox({
            label: name, checked: reports.has(name),
            onchange: (on) => { on ? reports.add(name) : reports.delete(name); }
          })))),
      footer: el('div', { class: 'wizardfoot__actions' },
        button({ label: 'Back', kind: 'neutral', onclick: () => { step = 2; paint(); } }),
        button({ label: 'Continue', kind: 'primary', onclick: () => { step = 4; paint(); } }))
    });
  }

  function stepClose() {
    return card({
      title: 'Close the business day',
      body: el('div', { class: 'stack' },
        defList([
          ['Closing', formatDateLong(pre.businessDate)],
          ['New business date', formatDateLong(pre.nextBusinessDate)],
          ['Rooms to charge', String(plan.roomsToCharge)],
          ['Total posting', formatMoney(plan.totalPaisa)],
          ['No-shows', markNoShows ? `${plan.noShows.length} will be marked` : 'Not marked'],
          ['Reports', `${reports.size} selected`]
        ]),
        callout('warn', el('b', { text: 'This advances the business date. ' }),
          'Postings dated before the new date are closed for editing. The step cannot be undone from this screen.')),
      footer: el('div', { class: 'wizardfoot__actions' },
        button({ label: 'Back', kind: 'neutral', onclick: () => { step = 3; paint(); } }),
        button({
          label: busy ? 'Closing…' : `Close ${formatDate(pre.businessDate)}`,
          kind: 'danger', iconName: 'moon', disabled: busy,
          onclick: async () => {
            const answer = await confirmDialog({
              title: `Close business day ${formatDate(pre.businessDate)}?`,
              message: 'Room charges post to every in-house folio and the business date advances by one day.',
              confirmLabel: 'Close the day', tone: 'danger'
            });
            if (!answer) return;
            busy = true; paint();
            const res = await services.nightAudit.run({ idempotencyKey: key, markNoShows });
            busy = false;
            if (res.ok) { result = res.value; step = 5; paint(); }
            else { toastResult(res); await load(); }
          }
        }))
    });
  }

  function stepDone() {
    const s = result.statistics;
    return card({
      title: 'Day closed',
      body: el('div', { class: 'stack' },
        callout('ok', el('b', { text: `${formatDate(result.closedDate)} is closed. ` }),
          result.alreadyComplete
            ? 'This date had already been posted — nothing was posted twice.'
            : `${result.roomsPosted} room${result.roomsPosted === 1 ? '' : 's'} charged. Business date is now ${formatDate(result.newBusinessDate)}.`),
        kpiStrip([
          { label: 'Occupancy', value: `${s.occupancyPct}%`, note: `${s.occupied} of ${s.sellable} sellable` },
          { label: 'Room revenue', value: formatMoney(s.roomRevenuePaisa), note: 'posted today' },
          { label: 'ADR', value: formatMoney(s.adrPaisa), note: 'per occupied room' },
          { label: 'RevPAR', value: formatMoney(s.revparPaisa), note: 'per sellable room' },
          { label: 'Collections', value: formatMoney(s.collectionsPaisa), note: 'received today', tone: 'ok' },
          { label: 'No-shows', value: result.noShows, note: 'marked', tone: result.noShows ? 'warn' : 'muted' },
          { label: 'Out of order', value: s.outOfOrder, note: 'off inventory', tone: 'muted' },
          { label: 'Out of service', value: s.outOfService, note: 'in inventory', tone: 'muted' }
        ])),
      footer: el('div', { class: 'wizardfoot__actions' },
        button({
          label: 'Print night audit report', kind: 'neutral', iconName: 'print',
          onclick: () => openDocument({
            title: `Night audit — ${formatDate(result.closedDate)}`,
            node: nightAuditReport({
              property: session.property, result, statistics: result.statistics, user: session.user
            }),
            filename: `night-audit-${result.closedDate}`
          })
        }),
        button({ label: 'Back to dashboard', kind: 'primary', onclick: () => navigate('#/home') }))
    });
  }

  function paint() {
    if (loading || !pre || !plan) { render(body, skeleton(360, 1)); return; }
    render(body,
      step < 5 && stepper(),
      step < 5 && dateHeader(),
      step === 1 ? stepChecks()
        : step === 2 ? stepPreview()
        : step === 3 ? stepReports()
        : step === 4 ? stepClose()
        : stepDone());
  }

  async function load() {
    loading = true;
    paint();
    [pre, plan] = await Promise.all([services.nightAudit.preflight(), services.nightAudit.preview()]);
    loading = false;
    paint();
  }

  return { root, async mount() { await load(); }, refresh: load };
}

/* ================================================================== */
/* Reports                                                             */
/* ================================================================== */

export function createReportsView({ services, session, navigate }) {
  const root = el('div', { class: 'page' });
  const body = el('div', { class: 'page__body' });

  let activeId = 'arrivals';
  let output = null;
  let loading = false;
  let range = { from: addDays(todayISO(), -7), to: todayISO() };

  const head = el('div', { class: 'page__head' },
    el('div', { class: 'page__heading' },
      el('h1', { class: 'page__title', text: 'Reports' }),
      el('p', { class: 'page__desc', text: 'Operational and financial reports.' })),
    el('div', { class: 'page__actions' },
      button({ label: 'Print', kind: 'ghost', iconName: 'print', onclick: printReport }),
      button({ label: 'Export CSV', kind: 'neutral', iconName: 'download', onclick: exportCsv })));

  function printReport() {
    if (!output) return toast('Generate a report first', 'warn');
    const entry = services.reports.catalog.find((r) => r.id === activeId);
    openDocument({
      title: entry?.name || 'Report',
      node: reportDocument({
        property: session.property,
        title: entry?.name || 'Report',
        subtitle: needsRange() ? `${formatDate(range.from)} — ${formatDate(range.to)}` : null,
        columns: output.columns,
        rows: output.rows,
        money: output.money || [],
        user: session.user,
        businessDate: session.businessDate
      }),
      filename: `${activeId}-${todayISO()}`
    });
  }

  root.append(head, body);

  const needsRange = () => services.reports.catalog.find((r) => r.id === activeId)?.needs.includes('range');

  function exportCsv() {
    if (!output) return;
    const lines = [output.columns.join(','), ...output.rows.map((r) =>
      r.map((c, i) => {
        const v = output.money?.includes(i) && typeof c === 'number' ? (c / 100).toFixed(2) : c;
        return `"${String(v ?? '').replace(/"/g, '""')}"`;
      }).join(','))];
    const blob = new Blob([lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = el('a', { href: url, download: `${activeId}-${todayISO()}.csv` });
    document.body.append(a); a.click(); a.remove();
    URL.revokeObjectURL(url);
    toast('Report exported', 'ok');
  }

  function paint() {
    render(body,
      el('div', { class: 'reportlayout' },
        el('nav', { class: 'reportnav' },
          el('div', { class: 'reportnav__title', text: 'Reports' }),
          services.reports.catalog.map((r) => el('button', {
            type: 'button', class: 'reportnav__item', 'aria-current': String(activeId === r.id),
            onclick: () => { activeId = r.id; run(); }
          }, el('span', { text: r.name })))),

        el('div', { class: 'reportmain' },
          needsRange() && el('div', { class: 'toolbar' },
            field({ label: 'From', control: input({ type: 'date', value: range.from, onchange: (e) => { range.from = e.target.value; } }) }),
            field({ label: 'To', control: input({ type: 'date', value: range.to, onchange: (e) => { range.to = e.target.value; } }) }),
            el('div', { class: 'field field--action' }, button({ label: 'Generate', kind: 'primary', onclick: run }))),

          loading
            ? skeleton(38, 8)
            : output && output.rows.length
              ? dataTable({
                  columns: output.columns.map((c, i) => ({
                    key: String(i), label: c,
                    align: output.money?.includes(i) ? 'right' : null,
                    render: (row) => {
                      const v = row[i];
                      return output.money?.includes(i) && typeof v === 'number' ? formatMoney(v) : String(v ?? '—');
                    }
                  })),
                  rows: output.rows
                })
              : emptyState('Nothing to report', 'No data for this report and period.'))));
  }

  async function run() {
    loading = true;
    paint();
    output = await services.reports.run(activeId, range);
    loading = false;
    paint();
  }

  return { root, async mount() { await run(); }, refresh: run };
}
