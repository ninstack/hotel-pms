/**
 * views/documents.js — printable documents.
 *
 * These are real documents, not screenshots of a screen. Each is built as
 * a standalone A4 layout with the property letterhead, a fiscal header
 * (BIN, document number, print timestamp), an itemised table, totals in
 * figures and words, terms, and a signature block.
 *
 * Print rules that matter on paper:
 *  · A4 with 14 mm margins, black on white, no shadows or tinted panels
 *    that eat toner.
 *  · The table header repeats on every page (`thead { display: table-header-group }`)
 *    and rows never split across a page break.
 *  · Money is right-aligned tabular figures so columns line up.
 *  · Every document carries who printed it and when — a reprint must be
 *    distinguishable from the original, so duplicates are watermarked.
 */

import { el, render } from '../core/dom.js';
import { formatMoney, moneyInWords } from '../core/money.js';
import { formatDate, formatDateLong, nightsBetween, todayISO } from '../core/dates.js';
import { categoryOf, POSTING_TYPE } from '../domain/folio.js';
import { button } from '../ui/primitives.js';
import { modal } from '../ui/overlays.js';

/* ------------------------------------------------------------------ */
/* Shared building blocks                                              */
/* ------------------------------------------------------------------ */

const now = () => {
  const d = new Date();
  const hh = String(d.getHours() % 12 || 12).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${formatDate(todayISO())} ${hh}:${mm} ${d.getHours() < 12 ? 'AM' : 'PM'}`;
};

function letterhead(property) {
  return el('header', { class: 'doc__head' },
    el('div', { class: 'doc__brand' },
      el('div', { class: 'doc__logo', text: (property.name || 'H').slice(0, 1).toUpperCase() }),
      el('div', {},
        el('h1', { class: 'doc__name', text: property.name }),
        el('div', { class: 'doc__addr', text: property.address || property.city }),
        el('div', { class: 'doc__addr', text: [property.phone, property.email].filter(Boolean).join('  ·  ') }),
        el('div', { class: 'doc__addr', text: `BIN ${property.bin}` }))));
}

const bar = (text) => el('div', { class: 'doc__bar', text });

function fieldRow(pairs) {
  return el('div', { class: 'doc__fields' },
    pairs.filter(Boolean).map(([label, value]) =>
      el('div', { class: 'doc__field' },
        el('span', { class: 'doc__flabel', text: label }),
        el('span', { class: 'doc__fvalue', text: value ?? '—' }))));
}

function docTable(columns, rows, foot) {
  return el('table', { class: 'doc__table' },
    el('thead', {}, el('tr', {}, columns.map((c) =>
      el('th', { class: c.align === 'right' ? 'is-right' : null, style: c.width ? { width: c.width } : null, text: c.label })))),
    el('tbody', {}, rows.map((r) =>
      el('tr', {}, r.map((cell, i) =>
        el('td', { class: columns[i].align === 'right' ? 'is-right is-num' : null },
          cell instanceof Node ? cell : String(cell ?? ''))))) ),
    foot && el('tfoot', {}, foot));
}

const totalRow = (label, value, span, strong) =>
  el('tr', { class: strong ? 'is-strong' : null },
    el('td', { colSpan: span, class: 'is-right', text: label }),
    el('td', { class: 'is-right is-num', text: value }));

function signatures(left, right) {
  return el('div', { class: 'doc__signs' },
    el('div', { class: 'doc__sign' }, el('div', { class: 'doc__signline' }), el('span', { text: left })),
    el('div', { class: 'doc__sign' }, el('div', { class: 'doc__signline' }), el('span', { text: right })));
}

const footerNote = (property, meta) =>
  el('footer', { class: 'doc__foot' },
    el('div', { text: meta }),
    el('div', { text: `${property.name} · ${property.address || property.city}` }));

/* ------------------------------------------------------------------ */
/* Reservation letter                                                  */
/* ------------------------------------------------------------------ */

export function reservationLetter({ property, reservation, roomTypeName, user, duplicate = false }) {
  const nights = reservation.nights || nightsBetween(reservation.checkIn, reservation.checkOut);
  const qty = reservation.roomCount || 1;
  const lineTotal = (reservation.offerPaisa || 0) * nights * qty;

  const doc = el('article', { class: `doc${duplicate ? ' doc--duplicate' : ''}` },
    letterhead(property),
    bar('Reservation Letter'),

    el('div', { class: 'doc__grid2' },
      fieldRow([
        ['Reservation Number', reservation.reservationNo],
        ['Status', reservation.status],
        ['Kind Attention', `${reservation.firstName} ${reservation.lastName}`.toUpperCase()],
        ['Mobile Number', reservation.mobile],
        ['Email', reservation.email || '—']
      ]),
      fieldRow([
        ['Print Date', now()],
        ['Organization', reservation.companyName || '—'],
        ['Reservation Creator', user?.name || '—'],
        ['Created Date', formatDate(reservation.dateBooked)],
        ['Source', reservation.source]
      ])),

    el('p', { class: 'doc__subject' }, el('strong', { text: 'Subject: Room Reservation Letter' })),
    el('p', { class: 'doc__para' },
      'We truly appreciate your kind patronage in choosing ',
      el('strong', { text: property.name }),
      '. Please refer to the details of your reservation outlined below.'),

    bar('Reservation Details'),
    el('div', { class: 'doc__grid3' },
      fieldRow([
        ['Guest Name', `${reservation.firstName} ${reservation.lastName}`.toUpperCase()],
        ['Phone', reservation.mobile],
        ['Arrival Date', formatDate(reservation.checkIn)],
        ['Departure Date', formatDate(reservation.checkOut)]
      ]),
      fieldRow([
        ['Reservation Mode', reservation.travelAgency ? 'Travel Agent' : 'Self'],
        ['Room Night', String(nights)],
        ['Adult + Child', `${reservation.pax || 1} + ${reservation.child || 0} = ${(reservation.pax || 1) + (reservation.child || 0)}`],
        ['Guest Type', reservation.guestType || 'Regular']
      ]),
      fieldRow([
        ['Airport Pick-up', reservation.inclusions?.includes('Airport pickup') ? 'YES' : 'NO'],
        ['Flight / ETA', reservation.flightEta || '—'],
        ['Airport Drop', reservation.inclusions?.includes('Airport drop') ? 'YES' : 'NO'],
        ['Flight / ETD', reservation.flightEtd || '—']
      ])),

    docTable(
      [
        { label: 'Room Type' }, { label: 'Arrival Date' }, { label: 'Departure Date' },
        { label: 'Room Tariff', align: 'right' }, { label: 'Room Qty', align: 'right' },
        { label: 'Room Nights', align: 'right' }, { label: 'Total', align: 'right' }
      ],
      [[
        roomTypeName || reservation.roomTypeName,
        formatDate(reservation.checkIn),
        formatDate(reservation.checkOut),
        formatMoney(reservation.offerPaisa || 0),
        String(qty),
        String(nights),
        formatMoney(lineTotal)
      ]],
      [
        totalRow('Total:', formatMoney(reservation.totalPaisa || lineTotal), 6, true),
        reservation.advancePaisa
          ? totalRow('Advance received:', `− ${formatMoney(reservation.advancePaisa)}`, 6)
          : null,
        totalRow('Due:', formatMoney(Math.max(0, (reservation.totalPaisa || lineTotal) - (reservation.advancePaisa || 0))), 6, true)
      ].filter(Boolean)),

    el('div', { class: 'doc__cols' },
      el('div', {},
        el('h3', { class: 'doc__h3', text: 'Complimentary and privileges inclusive' }),
        el('ul', { class: 'doc__list' },
          (reservation.inclusions?.length ? reservation.inclusions : ['Breakfast']).map((i) => el('li', { text: i })))),
      el('div', {},
        el('h3', { class: 'doc__h3', text: 'Check-in / Check-out' }),
        el('p', { class: 'doc__para', text: `Check-In: ${property.checkInTime || '14:00'} Hours  ·  Check-Out: ${property.checkOutTime || '12:00'} Hours` }),
        reservation.advancePaisa
          ? el('p', { class: 'doc__para', text: `Advance ${formatMoney(reservation.advancePaisa)} received via ${reservation.advanceMethod || '—'}${reservation.advanceRef ? ` (${reservation.advanceRef})` : ''}.` })
          : null)),

    bar(`Room rates are inclusive of ${property.servicePct}% Service Charge and ${property.vatPct}% VAT.`),
    bar('National ID (Bangladeshi) or Passport with valid Visa (foreign guests) is mandatory at check-in.'),
    reservation.remarks ? bar(`Guest Remarks: ${reservation.remarks}`) : null,

    el('div', { class: 'doc__terms' },
      el('p', {}, el('strong', { text: 'Cancellation Policy: ' }),
        'Cancellation must be made 72 hours before arrival, otherwise one night will be charged. In case of no-show, 100% of the first night is charged. Advance booking money is not refunded; the booking may be postponed once within four months.'),
      el('p', { class: 'doc__small', text: 'Outside food and in-room visitors are not permitted. Weapons and pets are not allowed on the premises. Please keep your personal belongings secure — the hotel is not responsible for any loss.' })),

    signatures('Guest signature', `For ${property.name}`),
    footerNote(property, `Reservation ${reservation.reservationNo} · printed ${now()} by ${user?.name || '—'}`));

  return doc;
}

/* ------------------------------------------------------------------ */
/* Guest folio bill                                                    */
/* ------------------------------------------------------------------ */

export function folioBill({ property, folio, stay, postings, summary, byCategory, user,
                            variant = 'detailed', duplicate = false, businessDate }) {
  const charges = postings.filter((p) => !p.isNote && p.amountPaisa > 0);
  const payments = postings.filter((p) => !p.isNote && p.amountPaisa < 0);

  const detailRows = charges.map((p) => [
    formatDate(p.businessDate),
    p.description,
    categoryOf(p),
    p.taxRateBp ? `${p.taxRateBp / 100}%` : '—',
    formatMoney(p.amountPaisa)
  ]);

  const summaryRows = byCategory.map((c) => [c.category, formatMoney(c.amountPaisa)]);

  const table = variant === 'summary'
    ? docTable(
        [{ label: 'Description' }, { label: 'Amount', align: 'right' }],
        summaryRows,
        [totalRow('Total charges', formatMoney(summary.chargesPaisa), 1, true)])
    : docTable(
        [
          { label: 'Date', width: '15%' }, { label: 'Particulars', width: '45%' },
          { label: 'Category', width: '18%' }, { label: 'Tax', align: 'right', width: '8%' },
          { label: 'Amount', align: 'right', width: '14%' }
        ],
        detailRows,
        [totalRow('Total charges', formatMoney(summary.chargesPaisa), 4, true)]);

  const doc = el('article', { class: `doc${duplicate ? ' doc--duplicate' : ''}` },
    letterhead(property),
    bar(variant === 'summary' ? 'Guest Bill — Summary' : 'Guest Bill'),

    el('div', { class: 'doc__grid2' },
      fieldRow([
        ['Guest Name', (folio.guestName || '').toUpperCase()],
        ['Room No', folio.roomNumber],
        ['Arrival', stay ? formatDate(stay.arrival) : '—'],
        ['Departure', stay ? formatDate(stay.departure) : '—'],
        ['Nights', stay ? String(nightsBetween(stay.arrival, stay.departure)) : '—']
      ]),
      fieldRow([
        ['Invoice No', (folio.id || '').toUpperCase().slice(-10)],
        ['Business Date', formatDate(businessDate)],
        ['Print Date', now()],
        ['Pax', stay ? `${stay.pax || 1} adult${(stay.pax || 1) === 1 ? '' : 's'}${stay.child ? ` + ${stay.child} child` : ''}` : '—'],
        ['Cashier', user?.name || '—']
      ])),

    table,

    payments.length
      ? el('div', {},
          el('h3', { class: 'doc__h3', text: 'Payments & credits' }),
          docTable(
            [{ label: 'Date', width: '18%' }, { label: 'Particulars' }, { label: 'Amount', align: 'right', width: '18%' }],
            payments.map((p) => [formatDate(p.businessDate), p.description, formatMoney(-p.amountPaisa)]),
            [totalRow('Total paid', formatMoney(summary.paymentsPaisa), 2, true)]))
      : null,

    el('div', { class: 'doc__totals' },
      el('div', { class: 'doc__totalline' },
        el('span', { text: 'Total charges' }), el('span', { text: formatMoney(summary.chargesPaisa) })),
      el('div', { class: 'doc__totalline' },
        el('span', { text: 'Total paid' }), el('span', { text: `− ${formatMoney(summary.paymentsPaisa)}` })),
      el('div', { class: 'doc__totalline doc__totalline--grand' },
        el('span', { text: summary.balancePaisa >= 0 ? 'Balance due' : 'Refund due' }),
        el('span', { text: formatMoney(Math.abs(summary.balancePaisa)) }))),

    el('p', { class: 'doc__words' },
      el('strong', { text: 'In words: ' }), moneyInWords(Math.abs(summary.balancePaisa))),

    bar(`This bill is inclusive of ${property.servicePct}% Service Charge and ${property.vatPct}% VAT where applicable. BIN ${property.bin}.`),

    el('div', { class: 'doc__terms' },
      el('p', { class: 'doc__small', text: 'I agree that I am personally liable for the payment of this account. Settlement by a company or agent does not relieve the guest of liability should the account remain unpaid.' })),

    signatures('Guest signature', 'Authorised signature'),
    footerNote(property, `Folio ${folio.id} · printed ${now()} by ${user?.name || '—'}${duplicate ? ' · DUPLICATE' : ''}`));

  return doc;
}

/* ------------------------------------------------------------------ */
/* Registration card                                                   */
/* ------------------------------------------------------------------ */

export function registrationCard({ property, stay, guest, user, businessDate }) {
  return el('article', { class: 'doc' },
    letterhead(property),
    bar('Guest Registration Card'),

    el('div', { class: 'doc__grid2' },
      fieldRow([
        ['Full Name', (guest.fullName || '').toUpperCase()],
        ['Gender', guest.gender || '—'],
        ['Mobile', guest.mobile],
        ['E-mail', guest.email || '—'],
        ['Address', guest.address || '—'],
        ['Occupation', guest.occupation || '—'],
        ['Company', guest.companyName || '—']
      ]),
      fieldRow([
        ['NID / Passport', guest.nid],
        ['Nationality', guest.country],
        ['Visa No', guest.visaNo || '—'],
        ['Place of Issue', guest.placeOfIssue || '—'],
        ['Purpose of Visit', guest.purpose || '—'],
        ['Coming From', guest.comingFrom || '—'],
        ['Guest Type', guest.guestType || 'Regular']
      ])),

    bar('Stay Details'),
    el('div', { class: 'doc__grid3' },
      fieldRow([
        ['Room No', (stay.roomNumbers || []).join(', ')],
        ['Arrival', formatDate(stay.arrival)],
        ['Departure', formatDate(stay.departure)]
      ]),
      fieldRow([
        ['Nights', String(nightsBetween(stay.arrival, stay.departure))],
        ['Pax', `${stay.pax || 1} adult(s)${stay.child ? ` + ${stay.child} child` : ''}`],
        ['Extra Bed', String(stay.extraBed || 0)]
      ]),
      fieldRow([
        ['Rate / night', formatMoney(stay.offerPaisa || 0)],
        ['Check-in Time', property.checkInTime || '14:00'],
        ['Check-out Time', property.checkOutTime || '12:00']
      ])),

    el('div', { class: 'doc__terms' },
      el('p', { class: 'doc__small' },
        el('strong', { text: 'Declaration & consent. ' }),
        'I confirm the information above is correct. I consent to the hotel collecting and holding my identity details for the purpose of this stay and for statutory reporting, in accordance with the Personal Data Protection Act, 2026. I have read and accept the house rules.'),
      el('p', { class: 'doc__small', text: 'Valuables must be deposited at reception. The hotel is not liable for items left in the room. Outside food, weapons and pets are not permitted.' })),

    signatures('Guest signature', 'Front desk'),
    footerNote(property, `Registration ${stay.id || ''} · ${formatDateLong(businessDate)} · issued by ${user?.name || '—'}`));
}

/* ------------------------------------------------------------------ */
/* Night audit / day close report                                      */
/* ------------------------------------------------------------------ */

/**
 * The day-close report.
 *
 * This is the document the owner reads the next morning and the one an
 * auditor asks for, so it states what was closed, what it posted, the
 * statistics on the correct denominator, revenue by department, cash by
 * tender, and what was carried forward. It ends with a sign-off block
 * because a closed day is an assertion someone is accountable for.
 */
export function nightAuditReport({ property, result, statistics, user, duplicate = false }) {
  const s = statistics;

  const stat = (label, value, note) =>
    el('div', { class: 'doc__stat' },
      el('span', { class: 'doc__statlabel', text: label }),
      el('strong', { text: value }),
      note && el('small', { text: note }));

  return el('article', { class: `doc${duplicate ? ' doc--duplicate' : ''}` },
    letterhead(property),
    bar('Night Audit — Day Close Report'),

    el('div', { class: 'doc__grid2' },
      fieldRow([
        ['Business date closed', formatDateLong(result.closedDate)],
        ['New business date', formatDateLong(result.newBusinessDate)],
        ['Rooms charged', String(result.roomsPosted)],
        ['No-shows applied', String(result.noShows || 0)]
      ]),
      fieldRow([
        ['Report generated', now()],
        ['Closed by', user?.name || '—'],
        ['Terminal', user?.terminalId || '—'],
        ['Postings on this date', String(s.postingCount)]
      ])),

    bar('Occupancy statistics'),
    el('div', { class: 'doc__stats' },
      stat('Occupancy', `${s.occupancyPct}%`, `${s.occupied + s.houseUse} of ${s.sellable} sellable`),
      stat('ADR', formatMoney(s.adrPaisa), 'per occupied room'),
      stat('RevPAR', formatMoney(s.revparPaisa), 'per sellable room'),
      stat('Rooms sold', String(s.occupied), `${s.physical} physical`)),

    docTable(
      [{ label: 'Room status' }, { label: 'Rooms', align: 'right' }, { label: 'Counted in inventory' }],
      [
        ['Occupied', String(s.occupied), 'Yes'],
        ['House use', String(s.houseUse), 'Yes'],
        ['Vacant clean', String(s.vacantClean), 'Yes'],
        ['Vacant dirty', String(s.vacantDirty), 'Yes'],
        ['Blocked / held', String(s.blocked), 'Yes'],
        ['Out of service', String(s.outOfService), 'Yes'],
        ['Out of order', String(s.outOfOrder), 'No — deducted'],
        ['Physical rooms', String(s.physical), ''],
        ['Sellable rooms', String(s.sellable), 'Denominator for occupancy and RevPAR']
      ]),

    bar('Revenue by department'),
    docTable(
      [{ label: 'Department' }, { label: 'Amount', align: 'right' }],
      s.byDepartment.length ? s.byDepartment.map((d) => [d.department, formatMoney(d.amountPaisa)]) : [['No revenue posted', formatMoney(0)]],
      [totalRow('Total revenue', formatMoney(s.revenuePaisa), 1, true)]),

    bar('Collections by tender'),
    docTable(
      [{ label: 'Method' }, { label: 'Amount', align: 'right' }],
      s.byMethod.length ? s.byMethod.map((m) => [m.method, formatMoney(m.amountPaisa)]) : [['Nothing collected', formatMoney(0)]],
      [totalRow('Total collected', formatMoney(s.collectionsPaisa), 1, true)]),

    el('div', { class: 'doc__totals' },
      el('div', { class: 'doc__totalline' },
        el('span', { text: 'Revenue posted' }), el('span', { text: formatMoney(s.revenuePaisa) })),
      el('div', { class: 'doc__totalline' },
        el('span', { text: 'Collections received' }), el('span', { text: formatMoney(s.collectionsPaisa) })),
      el('div', { class: 'doc__totalline doc__totalline--grand' },
        el('span', { text: `Carried forward (${s.openFolios} open folios)` }),
        el('span', { text: formatMoney(s.outstandingPaisa) }))),

    el('div', { class: 'doc__terms' },
      el('p', { class: 'doc__small' },
        'Room charges, service charge and VAT were posted to every in-house folio for the date shown. ',
        'Occupancy and RevPAR are computed on sellable rooms, which excludes out-of-order rooms and includes out-of-service rooms. ',
        'This close is final: postings dated on or before the closed date are no longer editable, and corrections must be made as reversals on the current business date.')),

    signatures('Night auditor / Reception', 'Duty manager'),
    footerNote(property, `Day close ${formatDate(result.closedDate)} · generated ${now()} by ${user?.name || '—'}`));
}

/* ------------------------------------------------------------------ */
/* Generic operational report                                          */
/* ------------------------------------------------------------------ */

/**
 * Wraps any Reports-page table in the same letterhead and footer, so a
 * printed report is a document rather than a screenshot of a screen.
 */
export function reportDocument({ property, title, subtitle, columns, rows, money = [], user, businessDate }) {
  const cols = columns.map((label, i) => ({
    label, align: money.includes(i) ? 'right' : undefined
  }));

  const totals = money.map((i) =>
    rows.reduce((n, r) => n + (typeof r[i] === 'number' ? r[i] : 0), 0));

  const footRow = money.length && rows.length
    ? el('tr', { class: 'is-strong' },
        columns.map((_, i) => {
          if (i === 0) return el('td', { text: 'Total' });
          const at = money.indexOf(i);
          return el('td', {
            class: at >= 0 ? 'is-right is-num' : null,
            text: at >= 0 ? formatMoney(totals[at]) : ''
          });
        }))
    : null;

  return el('article', { class: 'doc' },
    letterhead(property),
    bar(title),
    fieldRow([
      ['Report', title],
      subtitle ? ['Period', subtitle] : ['Business date', formatDate(businessDate)],
      ['Generated', now()],
      ['By', user?.name || '—']
    ]),
    docTable(
      cols,
      rows.map((r) => r.map((cell, i) => (money.includes(i) && typeof cell === 'number' ? formatMoney(cell) : String(cell ?? '—')))),
      footRow ? [footRow] : null),
    rows.length === 0 ? el('p', { class: 'doc__para', text: 'No data for this report and period.' }) : null,
    footerNote(property, `${title} · ${rows.length} row${rows.length === 1 ? '' : 's'} · printed ${now()}`));
}

/* ------------------------------------------------------------------ */
/* Preview + print                                                     */
/* ------------------------------------------------------------------ */

/**
 * Open a document in a preview modal with a Print action.
 *
 * Printing is scoped: `body.is-printing-doc` hides the application chrome
 * entirely and prints only the document node, so the output is a clean A4
 * page rather than a screenshot of the app.
 */
export function openDocument({ title, node, filename }) {
  const holder = el('div', { class: 'docpreview' }, node);

  const ctx = modal({
    title,
    subtitle: 'A4 · preview below is exactly what prints',
    size: 'xl',
    body: holder,
    actions: () => [
      button({ label: 'Close', kind: 'neutral', onclick: () => ctx.close() }),
      button({
        label: 'Print / Save as PDF', kind: 'primary', iconName: 'print',
        onclick: () => printNode(node, filename)
      })
    ]
  });
  return ctx;
}

/** Print a single node, with the rest of the application hidden. */
export function printNode(node, filename) {
  const host = el('div', { id: 'print-root' }, node.cloneNode(true));
  document.body.append(host);
  document.body.classList.add('is-printing-doc');

  const previousTitle = document.title;
  if (filename) document.title = filename;

  const cleanup = () => {
    document.body.classList.remove('is-printing-doc');
    host.remove();
    document.title = previousTitle;
    window.removeEventListener('afterprint', cleanup);
  };
  window.addEventListener('afterprint', cleanup);

  // Give layout one frame to settle before the print dialog samples the DOM.
  requestAnimationFrame(() => {
    window.print();
    // Some platforms never fire afterprint; clean up defensively.
    setTimeout(cleanup, 1500);
  });
}
