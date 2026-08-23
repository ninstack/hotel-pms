import {
  el, clear, icon, formatBDT, formatDate, toPaisa, nightsBetween,
  todayISO, addDays, uid
} from '../utils.js';
import {
  field, input, textarea, select, checkbox, segmented, tagPicker,
  button, callout, toast
} from '../ui.js';
import { getReferenceData, getReservation, getAvailableRooms, checkIn } from '../api.js';

const EXTRA_BED_PAISA = toPaisa(1500);

export function createRegistrationView({ navigate, params }) {
  const root = el('div', { class: 'page' });
  const body = el('div', { class: 'page__body' });

  let ref = null;
  let vacantRooms = [];
  let sourceReservation = null;
  let submitting = false;

  /* Generated ONCE when the form opens — never per attempt. A double
     submit on a slow link must not create two stays. */
  const idempotencyKey = uid('idem');

  const model = {
    // guest
    fullName: '', gender: '', mobile: '', email: '', country: 'Bangladesh',
    occupation: '', companyName: '', address: '', nid: '',
    visaNo: '', placeOfIssue: '', dateOfIssue: '', expiryDate: '',
    purpose: 'Tourism', comingFrom: '',
    guestType: 'Walk-In', travelAgency: false, agencyName: '',
    // stay
    checkInDate: todayISO(), checkInTime: '14:00',
    checkOutDate: addDays(todayISO(), 1), checkOutTime: '12:00',
    pax: 1, child: 0, extraBed: 0,
    packageId: 'none', inclusions: [],
    rooms: [{ roomTypeId: '', roomNumber: '' }],
    // payment
    rackPaisa: 0, discountPct: 0, offerPaisa: 0,
    advancePaisa: 0, advanceMethod: null, advanceRef: null, advanceDate: null,
    paymentNowPaisa: 0, paymentMethod: 'Cash', walletName: 'bKash',
    servicePct: 10, vatPct: 15,
    remarks: '',
    reservationId: null
  };

  const errors = {};

  /* ---------------------------------------------- money engine */

  function totals() {
    const nights = Math.max(1, nightsBetween(model.checkInDate, model.checkOutDate));
    const roomCount = model.rooms.filter((r) => r.roomNumber).length || model.rooms.length || 1;

    const roomTotal = model.offerPaisa * nights * roomCount;
    const extraBedTotal = EXTRA_BED_PAISA * Number(model.extraBed || 0) * nights;
    const net = roomTotal + extraBedTotal;

    const service = Math.round((net * Number(model.servicePct || 0)) / 100);
    const vat = Math.round(((net + service) * Number(model.vatPct || 0)) / 100);
    const grandTotal = net + service + vat;

    const paid = Number(model.advancePaisa || 0) + Number(model.paymentNowPaisa || 0);

    return {
      nights, roomCount,
      rackPaisa: model.rackPaisa,
      offerPaisa: model.offerPaisa,
      roomTotal, extraBedTotal, net, service, vat,
      grandTotalPaisa: grandTotal,
      advancePaisa: Number(model.advancePaisa || 0),
      paymentNowPaisa: Number(model.paymentNowPaisa || 0),
      paidPaisa: paid,
      balancePaisa: grandTotal - paid
    };
  }

  /* ---------------------------------------------- section: guest */

  function guestSection() {
    const isForeign = model.country && model.country !== 'Bangladesh';

    const grid = el('div', { class: 'fgrid' });

    grid.append(
      field({
        label: 'Full Name', required: true, span: 2, error: errors.fullName,
        control: input({
          value: model.fullName, placeholder: 'As printed on the ID',
          class: `input${errors.fullName ? ' is-invalid' : ''}`,
          oninput: (e) => { model.fullName = e.target.value; delete errors.fullName; }
        })
      }),
      field({
        label: 'Gender', control: select({ onchange: (e) => (model.gender = e.target.value) },
          [{ value: '', label: 'Select…' }, 'Male', 'Female', 'Other'], model.gender)
      }),
      field({
        label: 'Mobile', required: true, error: errors.mobile,
        control: input({
          value: model.mobile, placeholder: '01XXXXXXXXX', inputMode: 'tel',
          class: `input${errors.mobile ? ' is-invalid' : ''}`,
          oninput: (e) => { model.mobile = e.target.value; delete errors.mobile; }
        })
      }),
      field({ label: 'E-mail', span: 2, control: input({ type: 'email', value: model.email, placeholder: 'guest@example.com', oninput: (e) => (model.email = e.target.value) }) }),
      field({
        label: 'Country',
        control: select({ onchange: (e) => { model.country = e.target.value; paint(); } }, ref.countries, model.country)
      }),
      field({
        label: 'Occupation', control: select({ onchange: (e) => (model.occupation = e.target.value) },
          [{ value: '', label: 'Select…' }, ...ref.occupations], model.occupation)
      }),
      field({ label: 'Company Name', span: 2, control: input({ value: model.companyName, oninput: (e) => (model.companyName = e.target.value) }) }),
      field({ label: 'Address', span: 2, control: input({ value: model.address, placeholder: 'City, district', oninput: (e) => (model.address = e.target.value) }) }),
      field({
        label: 'NID / Passport', required: true, error: errors.nid,
        control: input({
          value: model.nid, class: `input${errors.nid ? ' is-invalid' : ''}`,
          oninput: (e) => { model.nid = e.target.value; delete errors.nid; }
        })
      }),
      field({ label: 'Purpose of Visit', control: select({ onchange: (e) => (model.purpose = e.target.value) }, ref.purposes, model.purpose) }),
      field({ label: 'Coming From', control: input({ value: model.comingFrom, placeholder: 'City travelled from', oninput: (e) => (model.comingFrom = e.target.value) }) }),
      field({
        label: 'Type of Guest', span: 2,
        control: segmented(
          [{ value: 'Walk-In', label: 'Walk-in' }, { value: 'Reservation', label: 'Reservation' }],
          model.guestType,
          (v) => { model.guestType = v; }
        )
      })
    );

    // Progressive disclosure: travel-document block only for foreign nationals.
    if (isForeign) {
      grid.append(
        el('div', { class: 'span-4' },
          callout('info', el('b', { text: 'Foreign national. ' }),
            'Visa details are captured for the police guest register and are required before check-in completes.')),
        field({ label: 'Visa No', control: input({ value: model.visaNo, oninput: (e) => (model.visaNo = e.target.value) }) }),
        field({ label: 'Place of Issue', control: input({ value: model.placeOfIssue, oninput: (e) => (model.placeOfIssue = e.target.value) }) }),
        field({ label: 'Date of Issue', control: input({ type: 'date', value: model.dateOfIssue, onchange: (e) => (model.dateOfIssue = e.target.value) }) }),
        field({ label: 'Expiry Date', control: input({ type: 'date', value: model.expiryDate, onchange: (e) => (model.expiryDate = e.target.value) }) })
      );
    }

    const agencyToggle = el('div', { class: 'span-2', style: { display: 'flex', alignItems: 'flex-end', paddingBottom: '7px' } },
      checkbox({
        label: 'Booked through a travel agency',
        checked: model.travelAgency,
        onchange: (on) => { model.travelAgency = on; paint(); }
      }));
    grid.append(agencyToggle);

    if (model.travelAgency) {
      grid.append(field({
        label: 'Agency name', span: 2,
        control: input({ value: model.agencyName, placeholder: 'e.g. Sunrise Tours', oninput: (e) => (model.agencyName = e.target.value) })
      }));
    }

    return card('Guest Information', grid);
  }

  /* ---------------------------------------------- section: stay */

  function staySection() {
    const t = totals();
    const grid = el('div', { class: 'fgrid' });

    grid.append(
      field({
        label: 'Check-in Date', required: true,
        control: input({ type: 'date', value: model.checkInDate, onchange: (e) => { model.checkInDate = e.target.value; if (model.checkOutDate <= model.checkInDate) model.checkOutDate = addDays(model.checkInDate, 1); paint(); } })
      }),
      field({ label: 'Check-in Time', control: input({ type: 'time', value: model.checkInTime, onchange: (e) => (model.checkInTime = e.target.value) }) }),
      field({
        label: 'Check-out Date', required: true, error: errors.checkOutDate,
        control: input({
          type: 'date', value: model.checkOutDate,
          class: `input${errors.checkOutDate ? ' is-invalid' : ''}`,
          onchange: (e) => { model.checkOutDate = e.target.value; delete errors.checkOutDate; paint(); }
        })
      }),
      field({ label: 'Check-out Time', control: input({ type: 'time', value: model.checkOutTime, onchange: (e) => (model.checkOutTime = e.target.value) }) }),

      field({ label: 'No of Nights', hint: 'Calculated', control: input({ value: String(t.nights), readOnly: true }) }),
      field({ label: 'PAX (adults)', control: input({ type: 'number', min: '1', max: '20', value: String(model.pax), onchange: (e) => { model.pax = Math.max(1, Number(e.target.value) || 1); paint(); } }) }),
      field({ label: 'Child', control: input({ type: 'number', min: '0', max: '10', value: String(model.child), onchange: (e) => { model.child = Math.max(0, Number(e.target.value) || 0); paint(); } }) }),
      field({
        label: 'Extra Bed', hint: `${formatBDT(EXTRA_BED_PAISA)} per bed per night`,
        control: input({ type: 'number', min: '0', max: '5', value: String(model.extraBed), onchange: (e) => { model.extraBed = Math.max(0, Number(e.target.value) || 0); paint(); } })
      }),

      field({
        label: 'Package', span: 2,
        control: select({ onchange: (e) => (model.packageId = e.target.value) },
          ref.packages.map((p) => ({ value: p.id, label: p.name })), model.packageId)
      }),
      field({ label: 'No of Rooms', hint: 'From the room list below', span: 2, control: input({ value: String(model.rooms.length), readOnly: true }) })
    );

    /* room rows — one per physical room, so multi-room bookings are explicit */
    const roomList = el('div', { style: { display: 'grid', gap: 'var(--s-2)' } });
    model.rooms.forEach((row, idx) => {
      const typeSel = select(
        {
          onchange: (e) => {
            row.roomTypeId = e.target.value;
            row.roomNumber = '';
            syncRateFromType();
            paint();
          }
        },
        [{ value: '', label: 'Select room type…' }, ...ref.roomTypes.map((x) => ({ value: x.id, label: `${x.name} — ${formatBDT(x.rackPaisa)}` }))],
        row.roomTypeId
      );

      const taken = new Set(model.rooms.filter((_, i) => i !== idx).map((r) => r.roomNumber).filter(Boolean));
      const options = vacantRooms
        .filter((r) => (!row.roomTypeId || r.roomTypeId === row.roomTypeId) && !taken.has(r.number))
        .map((r) => ({ value: r.number, label: `${r.number} · Floor ${r.floor}` }));

      const numSel = select(
        {
          onchange: (e) => { row.roomNumber = e.target.value; paint(); },
          class: `select${errors.rooms && !row.roomNumber ? ' is-invalid' : ''}`
        },
        [{ value: '', label: options.length ? 'Select room…' : 'No room available' }, ...options],
        row.roomNumber
      );

      roomList.append(
        el('div', { class: 'roomrow' },
          field({ label: `Room ${idx + 1} — Type`, control: typeSel }),
          field({ label: 'Room No', control: numSel }),
          el('button', {
            type: 'button', class: 'iconbtn', title: 'Remove this room',
            disabled: model.rooms.length === 1,
            onclick: () => { model.rooms.splice(idx, 1); paint(); }
          }, icon('trash', 15))
        )
      );
    });

    roomList.append(
      el('div', {},
        button({
          label: 'Add another room', kind: 'ghost', iconName: 'plus', size: 'sm',
          onclick: () => {
            const last = model.rooms[model.rooms.length - 1];
            model.rooms.push({ roomTypeId: last?.roomTypeId || '', roomNumber: '' });
            paint();
          }
        }))
    );

    const inclusions = tagPicker(ref.inclusions, model.inclusions, (v) => { model.inclusions = v; });

    return card('Stay Information', grid,
      subhead('Rooms', errors.rooms), roomList,
      subhead('Inclusions'), inclusions);
  }

  /* ---------------------------------------------- section: payment */

  function paymentSection() {
    const grid = el('div', { class: 'fgrid' });

    const offerInput = input({
      value: (model.offerPaisa / 100).toFixed(2), inputMode: 'decimal',
      onchange: (e) => {
        model.offerPaisa = toPaisa(e.target.value);
        model.discountPct = model.rackPaisa
          ? Math.round(((model.rackPaisa - model.offerPaisa) / model.rackPaisa) * 1000) / 10
          : 0;
        paint();
      }
    });

    grid.append(
      field({
        label: 'Rack Rate (per night)', hint: 'From the room type',
        control: input({
          value: (model.rackPaisa / 100).toFixed(2), inputMode: 'decimal',
          onchange: (e) => { model.rackPaisa = toPaisa(e.target.value); applyDiscount(); paint(); }
        })
      }),
      field({
        label: 'Discount %',
        control: input({
          type: 'number', min: '0', max: '100', step: '0.5', value: String(model.discountPct),
          onchange: (e) => { model.discountPct = Math.min(100, Math.max(0, Number(e.target.value) || 0)); applyDiscount(); paint(); }
        })
      }),
      field({ label: 'Offer Rate (per night)', hint: 'Editable — updates discount', control: offerInput }),
      field({
        label: 'Service Charge %',
        control: input({ type: 'number', min: '0', max: '100', step: '0.5', value: String(model.servicePct), onchange: (e) => { model.servicePct = Number(e.target.value) || 0; paint(); } })
      }),
      field({
        label: 'VAT %', hint: 'Charged on net + service',
        control: input({ type: 'number', min: '0', max: '100', step: '0.5', value: String(model.vatPct), onchange: (e) => { model.vatPct = Number(e.target.value) || 0; paint(); } })
      }),
      field({
        label: 'Advance already paid', hint: model.advanceRef || 'Carried from the reservation',
        control: input({ value: (model.advancePaisa / 100).toFixed(2), readOnly: true })
      }),
      field({
        label: 'Payment now',
        control: input({
          value: (model.paymentNowPaisa / 100).toFixed(2), inputMode: 'decimal',
          onchange: (e) => { model.paymentNowPaisa = toPaisa(e.target.value); paint(); }
        })
      }),
      field({
        label: 'Method',
        control: select({ onchange: (e) => { model.paymentMethod = e.target.value; paint(); } }, ref.paymentMethods, model.paymentMethod)
      })
    );

    if (model.paymentMethod === 'Mobile Banking') {
      grid.append(
        field({ label: 'Wallet', control: select({ onchange: (e) => (model.walletName = e.target.value) }, ref.mobileWallets, model.walletName) }),
        field({ label: 'Transaction ID', span: 2, control: input({ placeholder: 'e.g. 8HK4L2M9', oninput: (e) => (model.paymentRef = e.target.value) }) })
      );
    } else if (model.paymentMethod === 'Credit/Debit Card') {
      grid.append(
        field({ label: 'Approval code', control: input({ placeholder: 'From the EDC slip', oninput: (e) => (model.paymentRef = e.target.value) }) }),
        field({ label: 'Card last 4 digits', control: input({ maxLength: '4', inputMode: 'numeric', oninput: (e) => (model.cardLast4 = e.target.value) }) })
      );
    }

    grid.append(field({
      label: 'Remarks', span: 4,
      control: textarea({ value: model.remarks, placeholder: 'Anything the next shift should know', oninput: (e) => (model.remarks = e.target.value) })
    }));

    return card('Payment', grid);
  }

  function applyDiscount() {
    model.offerPaisa = Math.max(0, model.rackPaisa - Math.round((model.rackPaisa * model.discountPct) / 100));
  }

  function syncRateFromType() {
    const first = model.rooms.find((r) => r.roomTypeId);
    if (!first) return;
    const type = ref.roomTypes.find((t) => t.id === first.roomTypeId);
    if (!type) return;
    if (!model.rackPaisa || !sourceReservation) {
      model.rackPaisa = type.rackPaisa;
      applyDiscount();
    }
  }

  /* ---------------------------------------------- side panel */

  function advanceCard() {
    const t = totals();
    if (!t.advancePaisa) {
      return el('div', { class: 'card' },
        el('div', { class: 'card__head' }, el('h3', { class: 'card__title', text: 'Advance' })),
        el('div', { class: 'card__body', style: { color: 'var(--c-muted)', fontSize: 'var(--fs-sm)' } },
          'No advance on file. Any amount taken now is recorded under Payment now.'));
    }
    return el('div', { class: 'advance' },
      el('div', { class: 'advance__label', text: 'Advance already paid' }),
      el('div', { class: 'advance__amt', text: formatBDT(t.advancePaisa) }),
      el('div', { class: 'advance__meta', text: [model.advanceMethod, model.advanceRef].filter(Boolean).join(' · ') }),
      model.advanceDate && el('div', { class: 'advance__meta', style: { opacity: '.8' }, text: `Received ${formatDate(model.advanceDate)}` }),
      el('div', {
        style: { marginTop: 'var(--s-3)', fontSize: 'var(--fs-xs)', color: 'var(--c-ink-2)' },
        text: 'Applied to the folio automatically at check-in.'
      })
    );
  }

  function overviewCard() {
    const t = totals();
    const row = (label, value, cls = '') =>
      el('div', { class: `sumrow ${cls}` }, el('span', { text: label }), el('span', { text: value }));

    const bodyEl = el('div', { class: 'card__body' },
      row(`Offer rate × ${t.nights} night${t.nights === 1 ? '' : 's'} × ${t.roomCount} room${t.roomCount === 1 ? '' : 's'}`, formatBDT(t.roomTotal)),
      t.extraBedTotal ? row(`Extra bed × ${model.extraBed}`, formatBDT(t.extraBedTotal), 'sumrow--muted') : null,
      row('Sub-total', formatBDT(t.net), 'sumrow--rule'),
      row(`Service charge ${model.servicePct}%`, formatBDT(t.service), 'sumrow--muted'),
      row(`VAT ${model.vatPct}% on net + service`, formatBDT(t.vat), 'sumrow--muted'),
      row('Grand total', formatBDT(t.grandTotalPaisa), 'sumrow--rule sumrow--total'),
      t.advancePaisa ? row('Less advance paid', `− ${formatBDT(t.advancePaisa)}`, 'sumrow--paid') : null,
      t.paymentNowPaisa ? row(`Less payment now (${model.paymentMethod})`, `− ${formatBDT(t.paymentNowPaisa)}`, 'sumrow--paid') : null,
      row(t.balancePaisa > 0 ? 'Balance due' : 'Change / credit',
        formatBDT(Math.abs(t.balancePaisa)), 'sumrow--rule sumrow--due')
    );

    if (model.rackPaisa) {
      bodyEl.append(el('div', { style: { marginTop: 'var(--s-3)' } },
        callout('info', `Per night: ${formatBDT(model.offerPaisa)} + ${model.servicePct}% service + ${model.vatPct}% VAT on the sum = `,
          el('b', { text: formatBDT(model.offerPaisa + Math.round(model.offerPaisa * model.servicePct / 100) + Math.round((model.offerPaisa + Math.round(model.offerPaisa * model.servicePct / 100)) * model.vatPct / 100)) }))));
    }

    return el('div', { class: 'card' },
      el('div', { class: 'card__head' },
        el('h3', { class: 'card__title', text: 'Payment overview' }),
        el('span', { style: { marginLeft: 'auto', fontSize: 'var(--fs-2xs)', color: 'var(--c-muted)' }, text: 'live' })),
      bodyEl);
  }

  function whatHappensCard() {
    const list = [
      'Registration card queued to the front-desk printer',
      `${model.rooms.filter((r) => r.roomNumber).map((r) => r.roomNumber).join(', ') || 'Selected rooms'} set to Occupied; housekeeping notified`,
      model.mobile ? `Confirmation SMS queued to ${model.mobile}` : 'No mobile number — SMS will be skipped',
      'First night posted with the tax rate snapshotted onto the folio'
    ];
    return el('div', { class: 'card' },
      el('div', { class: 'card__head' }, el('h3', { class: 'card__title', text: 'On check-in, automatically' })),
      el('div', { class: 'card__body' },
        el('ul', { style: { margin: '0', paddingLeft: '18px', fontSize: 'var(--fs-sm)', color: 'var(--c-ink-2)', display: 'grid', gap: '6px' } },
          list.map((x) => el('li', { text: x })))));
  }

  /* ---------------------------------------------- helpers */

  const subhead = (label, err) =>
    el('div', { style: { margin: 'var(--s-4) 0 var(--s-2)', display: 'flex', gap: '10px', alignItems: 'baseline' } },
      el('div', { class: 'card__title', text: label }),
      err && el('span', { class: 'field__err', text: err }));

  const card = (title, ...content) =>
    el('section', { class: 'card' },
      el('div', { class: 'card__head' }, el('h2', { class: 'card__title', text: title })),
      el('div', { class: 'card__body' }, ...content));

  /* ---------------------------------------------- validation + submit */

  function validate() {
    Object.keys(errors).forEach((k) => delete errors[k]);
    if (!model.fullName.trim()) errors.fullName = 'Required';
    if (!model.mobile.trim()) errors.mobile = 'Required';
    if (!model.nid.trim()) errors.nid = 'Required';
    if (nightsBetween(model.checkInDate, model.checkOutDate) < 1) errors.checkOutDate = 'Must be after check-in';
    if (!model.rooms.some((r) => r.roomNumber)) errors.rooms = 'Assign at least one room';
    return Object.keys(errors).length === 0;
  }

  async function submit() {
    if (submitting) return;
    if (!validate()) {
      paint();
      toast('Please complete the highlighted fields', 'err');
      const firstInvalid = root.querySelector('.is-invalid');
      if (firstInvalid) firstInvalid.focus({ preventScroll: false });
      return;
    }

    submitting = true;
    paint();

    try {
      const res = await checkIn({ ...model, idempotencyKey, totals: totals() });
      toast(`Checked in — room ${res.roomNumbers.join(', ')}. Registration card sent to printer.`, 'ok', 4200);
      navigate('#/home');
    } catch (err) {
      toast(err.message || 'Check-in failed', 'err', 5000);
      submitting = false;
      paint();
    }
  }

  /* ---------------------------------------------- paint */

  function paint() {
    clear(body);
    if (!ref) {
      body.append(el('div', { class: 'skeleton', style: { height: '420px' } }));
      return;
    }

    const t = totals();

    const banner = sourceReservation
      ? callout('ok',
        el('b', { text: `Pre-filled from reservation ${sourceReservation.reservationNo}. ` }),
        `Booked ${formatDate(sourceReservation.dateBooked)} via ${sourceReservation.source}. `,
        sourceReservation.advancePaisa ? `Advance of ${formatBDT(sourceReservation.advancePaisa)} is carried into the payment overview.` : 'No advance was taken.')
      : callout('info',
        el('b', { text: 'Walk-in registration. ' }),
        'Nothing to pre-fill. Only the three starred fields block submission — everything else can follow.');

    body.append(
      el('div', { style: { marginBottom: 'var(--s-4)' } }, banner),
      el('div', { class: 'reg' },
        el('div', { class: 'reg__main' },
          guestSection(), staySection(), paymentSection(),
          el('div', { class: 'formfoot' },
            el('div', { class: 'formfoot__sum' },
              el('b', { text: t.balancePaisa > 0 ? `${formatBDT(t.balancePaisa)} due` : 'Nothing due' }),
              `${t.nights} night${t.nights === 1 ? '' : 's'} · ${t.roomCount} room${t.roomCount === 1 ? '' : 's'} · total ${formatBDT(t.grandTotalPaisa)}`),
            el('div', { class: 'formfoot__actions' },
              button({ label: 'Cancel', kind: 'neutral', onclick: () => navigate('#/home') }),
              button({
                label: submitting ? 'Checking in…' : 'Check in  (Ctrl+Enter)',
                kind: 'success', iconName: 'check', disabled: submitting, onclick: submit
              })
            ))
        ),
        el('aside', { class: 'reg__side' }, advanceCard(), overviewCard(), whatHappensCard())
      )
    );
  }

  /* ---------------------------------------------- prefill */

  function prefillFromReservation(r) {
    sourceReservation = r;
    Object.assign(model, {
      reservationId: r.id,
      fullName: `${r.firstName} ${r.lastName}`.trim(),
      gender: r.gender || '',
      mobile: r.mobile || '',
      email: r.email || '',
      country: r.country || 'Bangladesh',
      occupation: r.occupation || '',
      companyName: r.companyName || '',
      address: r.address || '',
      nid: r.nid || '',
      purpose: r.purpose || 'Tourism',
      comingFrom: r.comingFrom || '',
      guestType: 'Reservation',
      travelAgency: !!r.travelAgency,
      agencyName: r.agencyName || '',
      checkInDate: r.checkIn,
      checkOutDate: r.checkOut,
      pax: r.pax || 1,
      child: r.child || 0,
      extraBed: r.extraBed || 0,
      packageId: r.packageId || 'none',
      inclusions: r.inclusions || [],
      rackPaisa: r.rackPaisa || 0,
      discountPct: r.discountPct || 0,
      offerPaisa: r.offerPaisa || r.rackPaisa || 0,
      advancePaisa: r.advancePaisa || 0,
      advanceMethod: r.advanceMethod,
      advanceRef: r.advanceRef,
      advanceDate: r.advanceDate,
      remarks: r.remarks || ''
    });

    const count = Math.max(1, r.roomCount || 1);
    model.rooms = Array.from({ length: count }, (_, i) => ({
      roomTypeId: r.roomTypeId || '',
      roomNumber: r.roomNumbers?.[i] || ''
    }));
  }

  /* ---------------------------------------------- keyboard */

  const onKeydown = (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); submit(); }
  };

  const head = el('div', { class: 'page__head' },
    el('div', {},
      el('h1', { class: 'page__title', text: 'Registration' }),
      el('p', { class: 'page__desc', text: 'Guest, stay and payment on one screen. Target: under 90 seconds.' })
    ),
    el('div', { class: 'page__actions' },
      button({ label: 'Back to grid', kind: 'neutral', iconName: 'back', onclick: () => navigate('#/home') })
    )
  );

  root.append(head, body);

  return {
    root,
    async mount() {
      ref = await getReferenceData();
      model.servicePct = ref.property.serviceChargePct;
      model.vatPct = ref.property.vatPct;
      vacantRooms = await getAvailableRooms();

      if (params.reservation) {
        const r = await getReservation(params.reservation);
        if (r) {
          prefillFromReservation(r);
          // A reserved room may not be in the vacant list; keep it selectable.
          for (const row of model.rooms) {
            if (row.roomNumber && !vacantRooms.some((v) => v.number === row.roomNumber)) {
              vacantRooms.push({ number: row.roomNumber, floor: row.roomNumber[0], roomTypeId: row.roomTypeId });
            }
          }
        } else {
          toast('Reservation not found — starting a walk-in registration', 'err');
        }
      }

      if (params.room) {
        const room = vacantRooms.find((r) => r.number === params.room);
        if (room) {
          model.rooms = [{ roomTypeId: room.roomTypeId, roomNumber: room.number }];
          const type = ref.roomTypes.find((t) => t.id === room.roomTypeId);
          if (type) { model.rackPaisa = type.rackPaisa; applyDiscount(); }
        }
      }

      if (!model.rackPaisa && ref.roomTypes.length) {
        model.rackPaisa = 0;
      }

      document.addEventListener('keydown', onKeydown);
      paint();
    },
    destroy() { document.removeEventListener('keydown', onKeydown); }
  };
}
