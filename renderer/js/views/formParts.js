/**
 * views/formParts.js - form sections shared by the reservation form and
 * the check-in form.
 *
 * Both screens collect overlapping information. Building the sections once
 * means a field added for check-in cannot silently go missing from the
 * reservation form, and the price breakdown is guaranteed identical on
 * both - which matters, because the guest is quoted from one and billed
 * from the other.
 */

import { el, render } from '../core/dom.js';
import { formatMoney, toPaisa } from '../core/money.js';
import { nightsBetween, addDays } from '../core/dates.js';
import {
  applyDiscount, discountFromOffer, perNightTotal, DISCOUNT_MODE,
  rackTotalPerNight, offerTotalPerNight, discountPercentFrom, applyDiscountToGroups,
  setOfferTotalPerNight
} from '../domain/pricing.js';
import { PAYMENT_METHODS } from '../domain/folio.js';
import {
  field, input, select, textarea, checkbox, segmented, tagPicker, button,
  callout, money, summaryRow, sectionTitle, card, searchableMultiSelect, inclusionPicker
} from '../ui/primitives.js';
import { icon } from '../core/dom.js';
import { uid } from '../core/runtime.js';

/* ------------------------------------------------------------------ */
/* Guest section                                                       */
/* ------------------------------------------------------------------ */

export function guestSection({ model, session, errors, onChange, compact = false }) {
  const isForeign = model.country && model.country !== 'Bangladesh';
  const grid = el('div', { class: 'fgrid' });

  /**
   * `set` updates the model WITHOUT re-rendering.
   *
   * Repainting on every keystroke tears the focused input out of the DOM
   * and rebuilds it, so the caret is lost and typing "detaches" after the
   * first character. Only fields that change what is *rendered* - country
   * (reveals the visa block), guest type, the travel-agency toggle - ask
   * for a repaint, and those are all select/checkbox controls where losing
   * focus is harmless.
   */
  const set = (key) => (e) => { model[key] = e.target.value; delete errors[key]; };
  const setAndRepaint = (key) => (e) => { model[key] = e.target.value; delete errors[key]; onChange?.(key); };

  grid.append(
    field({
      label: 'Full Name', required: true, span: 2, error: errors.fullName,
      control: input({ value: model.fullName || '', placeholder: 'As printed on the ID', oninput: set('fullName') })
    }),
    field({
      label: 'Gender',
      control: select({ onchange: set('gender') },
        [{ value: '', label: 'Select…' }, 'Male', 'Female', 'Other'], model.gender)
    }),
    field({
      label: 'Mobile', required: true, error: errors.mobile,
      control: input({ value: model.mobile || '', placeholder: '01XXXXXXXXX', inputMode: 'tel', oninput: set('mobile') })
    }),
    field({
      label: 'E-mail', span: 2,
      control: input({ type: 'email', value: model.email || '', placeholder: 'guest@example.com', oninput: set('email') })
    }),
    field({
      label: 'Country',
      control: select({ onchange: (e) => { model.country = e.target.value; onChange?.('country'); } },
        session.reference.countries, model.country)
    }),
    field({
      label: 'Occupation',
      control: select({ onchange: set('occupation') },
        [{ value: '', label: 'Select…' }, ...session.reference.occupations], model.occupation)
    }),
    field({
      label: 'Company Name', span: 2,
      control: input({ value: model.companyName || '', oninput: set('companyName') })
    }),
    field({
      label: 'Address', span: 2,
      control: input({ value: model.address || '', placeholder: 'City, district', oninput: set('address') })
    }),
    field({
      label: 'NID / Passport', required: true, error: errors.nid,
      control: input({ value: model.nid || '', oninput: set('nid') })
    }),
    field({
      label: 'Purpose of Visit',
      control: select({ onchange: set('purpose') }, session.reference.purposes, model.purpose)
    }),
    field({
      label: 'Coming From',
      control: input({ value: model.comingFrom || '', placeholder: 'City travelled from', oninput: set('comingFrom') })
    }),
    field({
      label: 'Type of Guest', span: 2,
      control: segmented(
        session.reference.guestTypes.map((t) => ({ value: t, label: t })),
        model.guestType,
        (v) => { model.guestType = v; onChange?.('guestType'); })
    })
  );

  // Travel-document block appears only for foreign nationals.
  if (isForeign) {
    grid.append(
      el('div', { class: 'span-4' },
        callout('info', el('b', { text: 'Foreign national. ' }),
          'Visa details are captured for the police guest register.')),
      field({ label: 'Visa No', control: input({ value: model.visaNo || '', oninput: set('visaNo') }) }),
      field({ label: 'Place of Issue', control: input({ value: model.placeOfIssue || '', oninput: set('placeOfIssue') }) }),
      field({ label: 'Date of Issue', control: input({ type: 'date', value: model.dateOfIssue || '', onchange: set('dateOfIssue') }) }),
      field({ label: 'Expiry Date', control: input({ type: 'date', value: model.expiryDate || '', onchange: set('expiryDate') }) })
    );
  }

  grid.append(el('div', { class: 'span-2 field--checkbox' },
    checkbox({
      label: 'Booked through a travel agency', checked: !!model.travelAgency,
      onchange: (on) => { model.travelAgency = on; onChange?.('travelAgency'); }
    })));

  if (model.travelAgency) {
    grid.append(field({
      label: 'Agency name', span: 2,
      control: input({ value: model.agencyName || '', placeholder: 'e.g. Sunrise Tours', oninput: set('agencyName') })
    }));
  }

  return card({ title: 'Guest Information', body: grid });
}

/* ------------------------------------------------------------------ */
/* Stay section                                                        */
/* ------------------------------------------------------------------ */

export function staySection({ model, session, errors, onChange, roomPicker }) {
  const nights = Math.max(0, nightsBetween(model.checkInDate, model.checkOutDate));
  const grid = el('div', { class: 'fgrid' });

  grid.append(
    field({
      label: 'Check-in Date', required: true,
      control: input({
        type: 'date', value: model.checkInDate,
        onchange: (e) => {
          model.checkInDate = e.target.value;
          if (model.checkOutDate <= model.checkInDate) model.checkOutDate = addDays(model.checkInDate, 1);
          onChange?.('checkInDate', { quiet: true });
        }
      })
    }),
    field({ label: 'Check-in Time', control: input({ type: 'time', value: model.checkInTime, onchange: (e) => { model.checkInTime = e.target.value; } }) }),
    field({
      label: 'Check-out Date', required: true, error: errors.checkOutDate,
      control: input({
        type: 'date', value: model.checkOutDate,
        onchange: (e) => { model.checkOutDate = e.target.value; delete errors.checkOutDate; onChange?.('checkOutDate', { quiet: true }); }
      })
    }),
    field({ label: 'Check-out Time', control: input({ type: 'time', value: model.checkOutTime, onchange: (e) => { model.checkOutTime = e.target.value; } }) }),

    field({
      label: 'No of Nights', hint: 'Type a number to set the check-out date',
      control: input({
        type: 'number', min: '1', max: '365', value: String(nights),
        onchange: (e) => {
          const n = Math.max(1, Math.min(365, Number(e.target.value) || 1));
          model.checkOutDate = addDays(model.checkInDate, n);
          onChange?.('checkOutDate');
        }
      })
    }),
    field({
      label: 'PAX (adults)',
      control: input({ type: 'number', min: '1', max: '20', value: String(model.pax), onchange: (e) => { model.pax = Math.max(1, Number(e.target.value) || 1); onChange?.('pax', { quiet: true }); } })
    }),
    field({
      label: 'Child',
      control: input({ type: 'number', min: '0', max: '10', value: String(model.child), onchange: (e) => { model.child = Math.max(0, Number(e.target.value) || 0); onChange?.('child', { quiet: true }); } })
    }),
    field({
      label: 'Extra Beds', hint: `${formatMoney(session.property.extraBedRatePaisa)} per night · set per room type below`,
      control: input({ value: String(totalExtraBeds(model)), readOnly: true })
    }),

    field({
      label: 'Package', span: 2,
      control: select({
        onchange: (e) => {
          model.packageId = e.target.value;
          const pkg = session.reference.packages.find((p) => p.id === model.packageId);
          if (pkg?.inclusions?.length) model.inclusions = [...new Set([...(model.inclusions || []), ...pkg.inclusions])];
          onChange?.('packageId', { quiet: true });
        }
      }, session.reference.packages.map((p) => ({ value: p.id, label: p.name })), model.packageId)
    }),
    field({ label: 'No of Rooms', hint: 'From the room table below', span: 2, control: input({ value: String(totalRooms(model)), readOnly: true }) })
  );

  const parts = [grid];
  if (roomPicker) parts.push(sectionTitle('Rooms', errors.rooms || null, true), roomPicker);
  parts.push(
    sectionTitle('Inclusions', 'Shown on the reservation letter and registration card'),
    inclusionPicker({
      options: session.reference.inclusions,
      value: model.inclusions || [],
      // The picker repaints its own chips, so this must NOT trigger a form
      // repaint - that would tear the component out from under the click.
      onchange: (v) => { model.inclusions = v; }
    }));

  return card({ title: 'Stay Information', body: el('div', {}, parts) });
}

/* ------------------------------------------------------------------ */
/* Payment section                                                     */
/* ------------------------------------------------------------------ */

export function paymentSection({ model, session, onChange }) {
  const grid = el('div', { class: 'fgrid' });
  const extra = el('div', { class: 'fgrid span-4' });
  const types = session.reference.roomTypes;

  /**
   * Rack, discount and offer are figures for the WHOLE booking per night.
   *
   * They used to be standalone inputs that nothing read - the room table
   * held the only real rate, so typing a discount changed nothing. All
   * three now drive `roomGroups`, and editing any one recomputes the other
   * two. A discount may be entered as a percentage or as a flat amount.
   */
  const rackTotal = () => rackTotalPerNight(model.roomGroups, types);
  const offerTotal = () => offerTotalPerNight(model.roomGroups);

  const rackField = input({ readOnly: true, class: 'input is-right' });
  const offerField = input({ inputMode: 'decimal', class: 'input is-right' });
  const discountField = input({ inputMode: 'decimal', class: 'input is-right' });
  const hintLine = el('div', { class: 'field__hint' });

  const refreshRateFields = () => {
    const rack = rackTotal();
    const offer = offerTotal();
    rackField.value = (rack / 100).toFixed(2);
    offerField.value = (offer / 100).toFixed(2);
    discountField.value = model.discountMode === DISCOUNT_MODE.AMOUNT
      ? (Math.max(0, rack - offer) / 100).toFixed(2)
      : String(discountPercentFrom(rack, offer));

    const rooms = model.roomGroups.reduce((n, g) => n + (g.qty || 0), 0);
    hintLine.textContent = rooms > 1
      ? `Across ${rooms} rooms · ${model.roomGroups.length} room type${model.roomGroups.length === 1 ? '' : 's'}`
      : 'Per night';
  };

  const applyDiscountValue = (raw) => {
    const value = model.discountMode === DISCOUNT_MODE.AMOUNT ? toPaisa(raw) : Number(raw) || 0;
    model.discountValue = value;
    model.roomGroups = applyDiscountToGroups(model.roomGroups, types, {
      mode: model.discountMode, value
    });
    model.discountPct = discountPercentFrom(rackTotal(), offerTotal());
    // Update in place first: the caller may only repaint the summary, and
    // these three fields must never disagree with the room table.
    refreshRateFields();
    onChange?.('rates');
  };

  discountField.addEventListener('change', (e) => applyDiscountValue(e.target.value));

  offerField.addEventListener('change', (e) => {
    /* A direct offer edit is an override, not a discount - it may sit above
       rack for peak or event pricing. The discount display is then derived
       from the result, so the two never disagree. */
    model.roomGroups = setOfferTotalPerNight(model.roomGroups, types, toPaisa(e.target.value));
    model.discountPct = discountPercentFrom(rackTotal(), offerTotal());
    model.discountValue = model.discountMode === DISCOUNT_MODE.AMOUNT
      ? Math.max(0, rackTotal() - offerTotal())
      : model.discountPct;
    refreshRateFields();
    onChange?.('rates');
  });

  const modeToggle = segmented(
    [{ value: DISCOUNT_MODE.PERCENT, label: '%' }, { value: DISCOUNT_MODE.AMOUNT, label: 'TK' }],
    model.discountMode,
    (mode) => {
      // Convert the existing reduction so switching units never changes price.
      const rack = rackTotal();
      const off = rack - offerTotal();
      model.discountMode = mode;
      model.discountValue = mode === DISCOUNT_MODE.AMOUNT ? off : discountPercentFrom(rack, offerTotal());
      refreshRateFields();
    });

  const referenceLabel = () => ({
    'Mobile Banking': 'Transaction reference (TrxID)',
    'Credit/Debit Card': 'Transaction reference (approval code)',
    'Bank Transfer': 'Transaction reference'
  })[model.paymentMethod] || 'Reference';

  const paintExtra = () => {
    render(extra,
      model.paymentMethod && model.paymentMethod !== 'Cash' && model.paymentMethod !== 'Complimentary'
        ? field({
          label: referenceLabel(), span: 2,
          control: input({
            value: model.paymentRef || '', placeholder: 'From the slip or app',
            oninput: (e) => { model.paymentRef = e.target.value; }
          })
        })
        : null);
  };

  grid.append(
    field({
      label: 'Rack Rate (per night)', hint: 'Sum of the room types below',
      control: rackField
    }),
    field({
      label: 'Discount',
      control: el('div', { class: 'discountrow' }, discountField, modeToggle)
    }),
    field({ label: 'Offer Rate (per night)', hint: 'Editable - back-solves the discount', control: offerField }),
    el('div', { class: 'span-1' }, hintLine),

    field({
      label: 'Service Charge %',
      control: input({
        type: 'number', min: '0', max: '100', step: '0.5', value: String(model.servicePct),
        onchange: (e) => { model.servicePct = Number(e.target.value) || 0; onChange?.('rates'); }
      })
    }),
    field({
      label: 'VAT %', hint: 'Charged on net + service',
      control: input({
        type: 'number', min: '0', max: '100', step: '0.5', value: String(model.vatPct),
        onchange: (e) => { model.vatPct = Number(e.target.value) || 0; onChange?.('rates'); }
      })
    }),
    field({
      label: 'Advance already paid', hint: model.advanceRef || 'From the reservation',
      control: input({ value: (model.advancePaisa / 100).toFixed(2), readOnly: true })
    }),
    field({
      label: 'Payment now',
      control: input({
        value: (model.paymentNowPaisa / 100).toFixed(2), inputMode: 'decimal',
        onchange: (e) => { model.paymentNowPaisa = toPaisa(e.target.value); onChange?.('paymentNowPaisa'); }
      })
    }),
    field({
      label: 'Method',
      control: select({ onchange: (e) => { model.paymentMethod = e.target.value; paintExtra(); } },
        PAYMENT_METHODS.filter((m) => m !== 'City Ledger'), model.paymentMethod)
    }),
    extra,
    field({
      label: 'Remarks', span: 4,
      control: textarea({ value: model.remarks || '', placeholder: 'Anything the next shift should know', oninput: (e) => { model.remarks = e.target.value; } })
    })
  );

  refreshRateFields();
  paintExtra();
  return card({ title: 'Payment', body: grid });
}

/* ------------------------------------------------------------------ */
/* Payment overview card                                               */
/* ------------------------------------------------------------------ */

export function paymentOverview({ model, quote }) {
  const paid = model.advancePaisa + model.paymentNowPaisa;
  const balance = quote.grandTotalPaisa - paid;

  const body = el('div', {},
    summaryRow(
      `Offer rate × ${quote.nights} night${quote.nights === 1 ? '' : 's'} × ${quote.roomCount} room${quote.roomCount === 1 ? '' : 's'}`,
      money(quote.lines.reduce((n, l) => n + l.roomTotalPaisa, 0))),
    quote.lines.some((l) => l.extraBedTotalPaisa) &&
    summaryRow('Extra beds', money(quote.lines.reduce((n, l) => n + l.extraBedTotalPaisa, 0)), 'sumrow--muted'),
    summaryRow('Sub-total', money(quote.netPaisa), 'sumrow--rule'),
    summaryRow(`Service charge ${quote.servicePct}%`, money(quote.servicePaisa), 'sumrow--muted'),
    summaryRow(`VAT ${quote.vatPct}% on net + service`, money(quote.vatPaisa), 'sumrow--muted'),
    quote.roundingPaisa !== 0 && summaryRow('Rounding to whole taka', money(quote.roundingPaisa), 'sumrow--muted'),
    summaryRow('Grand total', money(quote.grandTotalPaisa, { strong: true }), 'sumrow--rule sumrow--total'),
    model.advancePaisa > 0 && summaryRow('Less advance paid', money(-model.advancePaisa), 'sumrow--paid'),
    model.paymentNowPaisa > 0 && summaryRow(`Less payment now`, money(-model.paymentNowPaisa), 'sumrow--paid'),
    summaryRow(balance >= 0 ? 'Balance due' : 'Refund owed',
      money(Math.abs(balance), { strong: true }), 'sumrow--rule sumrow--due'));

  if (model.offerPaisa > 0) {
    body.append(el('div', { class: 'perNight' },
      `Per night: ${formatMoney(model.offerPaisa)} + ${model.servicePct}% service + ${model.vatPct}% VAT = `,
      el('strong', { text: formatMoney(perNightTotal(model.offerPaisa, model.servicePct, model.vatPct)) })));
  }

  return card({ title: 'Payment overview', body, tone: 'accent' });
}

export function advanceCard({ model }) {
  if (!model.advancePaisa) {
    return card({
      title: 'Advance',
      body: el('p', { class: 'muted-text', text: 'No advance on file. Anything taken now is recorded under Payment now.' })
    });
  }
  return el('div', { class: 'advance' },
    el('div', { class: 'advance__label', text: 'Advance already paid' }),
    el('div', { class: 'advance__amt', text: formatMoney(model.advancePaisa) }),
    el('div', { class: 'advance__meta', text: [model.advanceMethod, model.advanceWallet, model.advanceRef].filter(Boolean).join(' · ') }),
    model.advanceDate && el('div', { class: 'advance__meta advance__meta--dim', text: `Received ${model.advanceDate}` }),
    el('div', { class: 'advance__note', text: 'Applied to the folio automatically at check-in.' }));
}

/* ------------------------------------------------------------------ */
/* Room picker (multi-room / group bookings)                           */
/* ------------------------------------------------------------------ */

/**
 * Room allocation table.
 *
 * One row per ROOM TYPE with a quantity, and the room numbers picked as
 * checkboxes in a single searchable control capped at that quantity.
 * Booking four Deluxe rooms is one row and four ticks - not four dropdowns
 * to hunt through, and the quantity and the assignment can never disagree.
 *
 * Room numbers are optional: a reservation can be taken without assigning
 * anything, and the rooms picked at check-in.
 */
export function roomGroupTable({ model, session, availableRooms, errors, onChange,
  nights = 1, allowAssign = true, readOnly = false }) {
  const extraBedRate = session.property.extraBedRatePaisa;
  const wrap = el('div', { class: 'roomtable' });

  const cols = 'minmax(180px,1.6fr) 78px minmax(200px,2fr) 130px 96px 130px 44px';

  wrap.append(el('div', { class: 'roomtable__head', style: { gridTemplateColumns: cols } },
    el('span', { text: 'Room Type' }),
    el('span', { text: 'Qty' }),
    el('span', { text: allowAssign ? 'Room Number(s)' : 'Assignment' }),
    el('span', { class: 'is-right', text: 'Rate / Night' }),
    el('span', { class: 'is-center', text: 'Extra Bed' }),
    el('span', { class: 'is-right', text: 'Subtotal' }),
    el('span', { text: '' })));

  const bodyEl = el('div', { class: 'roomtable__body' });
  wrap.append(bodyEl);

  model.roomGroups.forEach((group, index) => {
    const takenElsewhere = new Set(
      model.roomGroups.flatMap((g, i) => (i === index ? [] : g.roomNumbers)));

    const options = availableRooms
      .filter((r) => (!group.roomTypeId || r.roomTypeId === group.roomTypeId) && !takenElsewhere.has(r.number))
      .map((r) => ({ value: r.number, label: `${r.number} · Floor ${r.floor}` }));

    // Keep already-assigned rooms selectable even if they are no longer vacant.
    for (const n of group.roomNumbers) {
      if (!options.some((o) => o.value === n)) options.unshift({ value: n, label: `${n} · assigned` });
    }

    const subtotal = (group.ratePaisa * group.qty + group.extraBeds * extraBedRate) * nights;
    const over = group.roomNumbers.length > group.qty;

    bodyEl.append(el('div', { class: `roomtable__row${over ? ' is-invalid' : ''}`, style: { gridTemplateColumns: cols } },
      select({
        disabled: readOnly,
        onchange: (e) => {
          group.roomTypeId = e.target.value;
          group.roomNumbers = [];
          const type = session.reference.roomTypes.find((t) => t.id === group.roomTypeId);
          if (type) group.ratePaisa = type.rackPaisa;
          onChange?.('rooms');
        }
      },
        [{ value: '', label: 'Select type…' },
        ...session.reference.roomTypes.map((t) => ({ value: t.id, label: t.name }))],
        group.roomTypeId),

      input({
        type: 'number', min: '1', max: '50', value: String(group.qty), disabled: readOnly,
        onchange: (e) => {
          group.qty = Math.max(1, Math.min(50, Number(e.target.value) || 1));
          // Never keep more rooms assigned than the quantity allows.
          if (group.roomNumbers.length > group.qty) group.roomNumbers = group.roomNumbers.slice(0, group.qty);
          onChange?.('rooms');
        }
      }),

      allowAssign && !readOnly
        ? searchableMultiSelect({
          options,
          value: group.roomNumbers,
          maxCount: group.qty,
          placeholder: group.roomTypeId ? 'Select room(s)' : 'Choose a type first',
          emptyText: 'No rooms free for this type',
          onchange: (v) => { group.roomNumbers = v; onChange?.('roomsAssigned', { quiet: true }); }
        })
        : el('div', { class: 'roomtable__ro' },
          group.roomNumbers.length
            ? group.roomNumbers.map((n) => el('span', { class: 'roomtag', text: n }))
            : el('span', { class: 'muted-text', text: 'Assigned at check-in' })),

      input({
        inputMode: 'decimal', class: 'input is-right', disabled: readOnly,
        value: (group.ratePaisa / 100).toFixed(2),
        onchange: (e) => { group.ratePaisa = toPaisa(e.target.value); onChange?.('rooms'); }
      }),

      input({
        type: 'number', min: '0', max: '10', class: 'input is-center', disabled: readOnly,
        value: String(group.extraBeds),
        onchange: (e) => { group.extraBeds = Math.max(0, Number(e.target.value) || 0); onChange?.('rooms'); }
      }),

      el('div', { class: 'roomtable__sub', text: formatMoney(subtotal) }),

      readOnly ? el('span') : el('button', {
        type: 'button', class: 'iconbtn iconbtn--danger', title: 'Remove this row',
        disabled: model.roomGroups.length === 1,
        onclick: () => { model.roomGroups.splice(index, 1); onChange?.('rooms'); }
      }, icon('trash', 15))));

    if (over) {
      bodyEl.append(el('div', {
        class: 'roomtable__err',
        text: `More rooms selected than the quantity of ${group.qty}. Raise the quantity or remove a room.`
      }));
    }
  });

  if (!readOnly) {
    wrap.append(el('div', { class: 'roomtable__foot' },
      button({
        label: 'Add Room', kind: 'ghost', iconName: 'plus', size: 'sm',
        onclick: () => {
          const used = new Set(model.roomGroups.map((g) => g.roomTypeId));
          const next = session.reference.roomTypes.find((t) => !used.has(t.id)) || session.reference.roomTypes[0];
          model.roomGroups.push({
            id: uid('grp'), roomTypeId: next?.id || '', qty: 1,
            roomNumbers: [], ratePaisa: next?.rackPaisa || 0, extraBeds: 0
          });
          onChange?.('rooms');
        }
      }),
      el('div', { class: 'roomtable__totals' },
        el('span', { text: `${totalRooms(model)} room${totalRooms(model) === 1 ? '' : 's'} · ${totalAssigned(model)} assigned` }))));
  }

  return wrap;
}

export const totalRooms = (model) => model.roomGroups.reduce((n, g) => n + g.qty, 0);
export const totalAssigned = (model) => model.roomGroups.reduce((n, g) => n + g.roomNumbers.length, 0);
export const totalExtraBeds = (model) => model.roomGroups.reduce((n, g) => n + g.extraBeds, 0);

/**
 * Flatten room groups into the per-room shape the domain services expect.
 *
 * Extra beds are spread round-robin across the rooms in the group rather
 * than one-per-room: 3 beds over 2 rooms becomes 2 + 1, not 1 + 1 with the
 * third silently dropped. The total billed always equals the total entered.
 */
export function flattenRoomGroups(model) {
  const rooms = [];

  for (const group of model.roomGroups) {
    const count = Math.max(group.qty, group.roomNumbers.length, 1);
    const beds = Array.from({ length: count }, () => 0);
    for (let i = 0; i < (group.extraBeds || 0); i++) beds[i % count] += 1;

    for (let i = 0; i < count; i++) {
      rooms.push({
        roomTypeId: group.roomTypeId,
        roomNumber: group.roomNumbers[i] || '',
        offerPaisa: group.ratePaisa,
        extraBed: beds[i]
      });
    }
  }
  return rooms;
}

export function createBlankModel(session, overrides = {}) {
  const today = new Date().toISOString().slice(0, 10);
  return {
    fullName: '', gender: '', mobile: '', email: '', country: 'Bangladesh',
    occupation: '', companyName: '', address: '', nid: '',
    visaNo: '', placeOfIssue: '', dateOfIssue: '', expiryDate: '',
    purpose: 'Tourism', comingFrom: '', guestType: 'Walk-In',
    travelAgency: false, agencyName: '',
    checkInDate: today, checkInTime: session.property.checkInTime,
    checkOutDate: addDays(today, 1), checkOutTime: session.property.checkOutTime,
    pax: 1, child: 0, extraBed: 0, packageId: 'none', inclusions: [],
    roomGroups: [{ id: uid('grp'), roomTypeId: '', qty: 1, roomNumbers: [], ratePaisa: 0, extraBeds: 0 }],
    rackPaisa: 0, discountPct: 0, offerPaisa: 0,
    discountMode: DISCOUNT_MODE.PERCENT, discountValue: 0,
    advancePaisa: 0, advanceMethod: null, advanceWallet: null, advanceRef: null, advanceDate: null,
    paymentNowPaisa: 0, paymentMethod: 'Cash', paymentRef: '',
    servicePct: session.property.servicePct, vatPct: session.property.vatPct,
    remarks: '', reservationId: null, groupId: null, cityLedgerAccountId: null, noPost: false,
    ...overrides
  };
}
