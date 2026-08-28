/**
 * views/bookingForm.js - ONE form, four modes.
 *
 *   create   new reservation
 *   modify   edit an existing reservation
 *   view     read-only, with a Check-in action if it is due
 *   checkin  arrival - from a reservation, or a walk-in
 *
 * They collect the same guest, stay, room and payment information, so they
 * are the same component. Keeping them as two files guaranteed they would
 * drift: a field added for check-in silently missing from the reservation,
 * a price shown at quotation that differs from the one billed at arrival.
 *
 * Only three things vary by mode: the title, which fields are editable,
 * and what the primary button does.
 */

import { el, render } from '../core/dom.js';
import { formatMoney, toPaisa } from '../core/money.js';
import { formatDate, nightsBetween, addDays, todayISO } from '../core/dates.js';
import { newIdempotencyKey, uid } from '../core/runtime.js';
import { quoteStay, applyDiscount } from '../domain/pricing.js';
import { button, callout, skeleton, card, defList } from '../ui/primitives.js';
import { toast, toastResult } from '../ui/overlays.js';
import {
  guestSection, staySection, paymentSection, paymentOverview, advanceCard,
  roomGroupTable, createBlankModel, flattenRoomGroups,
  totalRooms, totalAssigned, totalExtraBeds
} from './formParts.js';
import { registrationCard, reservationLetter, openDocument } from './documents.js';

const MODES = {
  create: { title: 'New Reservation', desc: 'Hold rooms before the guest arrives.', submit: 'Save Reservation' },
  modify: { title: 'Modify Reservation', desc: 'Change an existing booking.', submit: 'Save Changes' },
  view: { title: 'Reservation', desc: 'Read-only view of this booking.', submit: null },
  checkin: { title: 'Check-in', desc: 'Guest, stay and payment on one screen.', submit: 'Check in' }
};

export function createBookingFormView({ services, session, navigate, params, closeTab }) {
  const mode = MODES[params.mode] ? params.mode : (params.reservation && !params.checkin ? 'modify' : 'create');
  const isCheckIn = mode === 'checkin';
  const readOnly = mode === 'view';
  const config = MODES[mode];

  /* Generated ONCE when the form opens - never per attempt. */
  const idempotencyKey = newIdempotencyKey();

  const root = el('div', { class: 'page' });
  const body = el('div', { class: 'page__body' });
  const headerActions = el('div', { class: 'page__actions' });

  const head = el('div', { class: 'page__head' },
    el('div', { class: 'dash-head__left' },
      el('h1', { class: 'page__title', text: config.title }),
      el('div', { class: 'page__date', text: config.desc })),
    headerActions);

  root.append(head, body);

  let model = createBlankModel(session, { guestType: isCheckIn ? 'Walk-In' : 'Regular' });
  let errors = {};
  let availableRooms = [];
  let sourceReservation = null;
  let ready = false;
  let submitting = false;

  const sideHost = el('aside', { class: 'twocol__side' });

  /* ---------------------------------------------------- pricing */

  function currentQuote() {
    const rooms = flattenRoomGroups(model);
    return quoteStay({
      rooms: rooms.length ? rooms : [{ roomTypeId: '', offerPaisa: 0, extraBed: 0 }],
      checkIn: model.checkInDate,
      checkOut: model.checkOutDate,
      servicePct: model.servicePct,
      vatPct: model.vatPct,
      extraBedRatePaisa: session.property.extraBedRatePaisa
    });
  }

  const STRUCTURAL = new Set(['country', 'guestType', 'travelAgency', 'rooms', 'packageId',
    'paymentMethod', 'checkInDate', 'checkOutDate', 'inclusions', 'rates']);

  const onChange = (key) => {
    if (!key || STRUCTURAL.has(key)) paint();
    else paintLive();
  };

  function paintLive() {
    if (!ready) return;
    const quote = currentQuote();
    render(sideHost, advanceCard({ model }), paymentOverview({ model, quote }), infoCard(quote));
    updateHeaderActions(quote);
  }

  /* ---------------------------------------------------- header actions */

  /*
   * The action buttons are built ONCE and never replaced.
   *
   * Rebuilding them on every repaint made "Save" unclickable: with focus in
   * a rate or date field, mousedown blurs the input, the resulting `change`
   * triggers a repaint, and the button is torn out of the DOM before
   * mouseup - so no click event is ever dispatched. Ctrl+Enter worked
   * because it never blurs anything. Only the labels and disabled state
   * change; the nodes are stable.
   */
  const headSum = el('div', { class: 'headsum' });

  const cancelBtn = button({
    label: readOnly ? 'Close' : 'Cancel',
    kind: 'neutral',
    onclick: () => (closeTab ? closeTab() : navigate(isCheckIn ? '#/home' : '#/reservations'))
  });

  const submitBtn = config.submit
    ? button({ label: `${config.submit}  (Ctrl+Enter)`, kind: 'success', iconName: 'check', onclick: submit })
    : null;

  const letterBtn = button({
    label: 'Print letter', kind: 'neutral', iconName: 'print',
    onclick: () => sourceReservation && openDocument({
      title: `Reservation letter - ${sourceReservation.reservationNo}`,
      node: reservationLetter({
        property: session.property, reservation: sourceReservation,
        roomTypeName: sourceReservation.roomTypeName, user: session.user
      }),
      filename: `reservation-${sourceReservation.reservationNo}`
    })
  });

  const checkInNowBtn = button({
    label: 'Check in now', kind: 'primary', iconName: 'key',
    onclick: () => sourceReservation && navigate(`#/checkin?reservation=${sourceReservation.id}`)
  });

  let actionsMounted = false;

  function mountHeaderActions() {
    if (actionsMounted) return;
    const nodes = [headSum, cancelBtn];
    if (readOnly) {
      nodes.push(letterBtn);
      if (['Confirmed', 'Confirmation Pending'].includes(sourceReservation?.status)) nodes.push(checkInNowBtn);
    }
    if (submitBtn) nodes.push(submitBtn);
    render(headerActions, nodes);
    actionsMounted = true;
  }

  function updateHeaderActions(quote) {
    const paid = model.advancePaisa + model.paymentNowPaisa;
    const balance = quote.grandTotalPaisa - paid;

    render(headSum,
      el('strong', { text: balance > 0 ? `${formatMoney(balance)} due` : 'Nothing due' }),
      el('span', { text: `${quote.nights} night${quote.nights === 1 ? '' : 's'} · ${totalRooms(model)} room${totalRooms(model) === 1 ? '' : 's'}` }));

    if (submitBtn) {
      submitBtn.disabled = submitting;
      const label = submitBtn.querySelector('span');
      if (label) label.textContent = submitting ? 'Saving…' : `${config.submit}  (Ctrl+Enter)`;
    }
  }

  /* ---------------------------------------------------- side cards */

  function infoCard(quote) {
    if (isCheckIn) {
      const rooms = model.roomGroups.flatMap((g) => g.roomNumbers);
      return card({
        title: 'On check-in, automatically',
        body: el('ul', { class: 'ticklist' }, [
          'Registration card opens for the guest to sign',
          `${rooms.length ? rooms.join(', ') : 'The selected rooms'} set to Occupied; housekeeping notified`,
          model.mobile ? `Confirmation SMS queued to ${model.mobile}` : 'No mobile number - SMS skipped',
          totalRooms(model) > 1
            ? `${totalRooms(model)} rooms are linked as one group - each gets its own folio`
            : 'First night posted with its tax rate snapshotted onto the folio'
        ].map((t) => el('li', { text: t })))
      });
    }
    return card({
      title: 'On save',
      body: el('ul', { class: 'ticklist' }, [
        model.advancePaisa > 0 ? 'Status becomes Confirmed (an advance is on file)' : 'Status becomes Confirmation Pending',
        totalAssigned(model)
          ? `Rooms ${model.roomGroups.flatMap((g) => g.roomNumbers).join(', ')} are held for these dates`
          : 'No rooms held yet - assign them here or at check-in',
        'The booking appears on the arrivals list when due'
      ].map((t) => el('li', { text: t })))
    });
  }

  /* ---------------------------------------------------- paint */

  function paint() {
    if (!ready) { render(body, skeleton(420, 1)); return; }
    const quote = currentQuote();
    mountHeaderActions();
    updateHeaderActions(quote);
    render(sideHost, advanceCard({ model }), paymentOverview({ model, quote }), infoCard(quote));

    const banner = sourceReservation
      ? callout('ok',
        el('b', { text: `${sourceReservation.reservationNo} · ${sourceReservation.status}. ` }),
        `Booked ${formatDate(sourceReservation.dateBooked)} via ${sourceReservation.source}. `,
        sourceReservation.advancePaisa
          ? `Advance of ${formatMoney(sourceReservation.advancePaisa)} carried into the payment overview.`
          : 'No advance was taken.')
      : callout('info', el('b', { text: isCheckIn ? 'Walk-in registration. ' : 'New booking. ' }),
        'Please fill out all required fields marked with an asterisk (*). Other details can be provided later.');

    render(body,
      banner,
      el('div', { class: 'twocol' },
        el('div', { class: 'twocol__main' },
          guestSection({ model, session, errors, onChange }),
          staySection({
            model, session, errors, onChange,
            roomPicker: roomGroupTable({
              model, session, availableRooms, errors, onChange,
              nights: quote.nights,
              allowAssign: true,
              readOnly
            })
          }),
          paymentSection({ model, session, onChange })),
        sideHost));
  }

  /* ---------------------------------------------------- validation */

  function validate() {
    errors = {};
    if (!model.fullName.trim()) errors.fullName = 'Required';
    if (!model.mobile.trim()) errors.mobile = 'Required';
    if (!model.nid.trim()) errors.nid = 'Required';
    if (nightsBetween(model.checkInDate, model.checkOutDate) < 1) errors.checkOutDate = 'Must be after check-in';
    if (!model.roomGroups.some((g) => g.roomTypeId)) errors.rooms = 'Choose at least one room type';
    if (model.roomGroups.some((g) => g.roomNumbers.length > g.qty)) errors.rooms = 'More rooms selected than the quantity';
    // A check-in must have real rooms; a reservation may be unassigned.
    if (isCheckIn && !model.roomGroups.some((g) => g.roomNumbers.length)) errors.rooms = 'Assign at least one room';
    return Object.keys(errors).length === 0;
  }

  /* ---------------------------------------------------- submit */

  async function submit() {
    if (submitting || readOnly) return;
    if (!validate()) {
      paint();
      toast('Please complete the highlighted fields', 'danger');
      root.querySelector('.is-invalid')?.focus();
      return;
    }

    submitting = true;
    paint();
    const result = isCheckIn ? await doCheckIn() : await doSaveReservation();
    submitting = false;

    if (!result.ok) {
      for (const p of result.error.details || []) errors[p.field] = p.message;
      paint();
      toastResult(result);
      return;
    }

    if (isCheckIn) {
      toast(`Checked in - room ${result.value.roomNumbers.join(', ')}`, 'ok', 4200);
      openDocument({
        title: 'Registration card',
        node: registrationCard({
          property: session.property,
          stay: { ...result.value.stay, roomNumbers: result.value.roomNumbers },
          guest: model, user: session.user, businessDate: session.businessDate
        }),
        filename: `registration-${result.value.roomNumbers.join('-')}`
      });
    } else {
      const moved = model.paymentNowPaisa > 0;
      toast(
        `${mode === 'modify' ? 'Reservation updated' : `Reservation ${result.value.reservationNo} created`}` +
        (moved ? ` - ${formatMoney(model.paymentNowPaisa)} recorded as advance` : ''),
        'ok');
    }

    if (closeTab) closeTab(); else navigate(isCheckIn ? '#/home' : '#/reservations');
  }

  const doCheckIn = () => services.stay.checkIn({
    ...model,
    idempotencyKey,
    rooms: flattenRoomGroups(model).filter((r) => r.roomNumber)
  });

  function doSaveReservation() {
    const primary = model.roomGroups.find((g) => g.roomTypeId) || model.roomGroups[0];
    const roomNumbers = model.roomGroups.flatMap((g) => g.roomNumbers);

    /* A reservation has no folio yet, so money taken at booking cannot be a
       payment - there is nothing to post it against. It is an ADVANCE, and
       gets applied to the folio at check-in. Leaving it in `paymentNow`
       meant the deposit silently vanished on save. */
    const takenNow = model.paymentNowPaisa || 0;
    const advancePaisa = (model.advancePaisa || 0) + takenNow;

    const payload = {
      idempotencyKey,
      firstName: (model.fullName || '').split(' ')[0] || model.fullName,
      lastName: (model.fullName || '').split(' ').slice(1).join(' '),
      gender: model.gender, mobile: model.mobile, email: model.email,
      country: model.country, occupation: model.occupation, companyName: model.companyName,
      address: model.address, nid: model.nid, guestType: model.guestType,
      visaNo: model.visaNo, placeOfIssue: model.placeOfIssue,
      dateOfIssue: model.dateOfIssue, expiryDate: model.expiryDate,
      purpose: model.purpose, comingFrom: model.comingFrom,
      travelAgency: model.travelAgency, agencyName: model.agencyName,
      checkIn: model.checkInDate, checkOut: model.checkOutDate,
      pax: model.pax, child: model.child,
      extraBed: totalExtraBeds(model),
      roomTypeId: primary.roomTypeId,
      roomTypeName: session.reference.roomTypes.find((t) => t.id === primary.roomTypeId)?.name || '',
      roomCount: totalRooms(model),
      roomGroups: model.roomGroups.map((g) => ({ ...g })),
      roomNumbers,
      packageId: model.packageId, inclusions: model.inclusions,
      rackPaisa: primary.ratePaisa, discountPct: model.discountPct,
      offerPaisa: primary.ratePaisa,
      advancePaisa,
      advanceMethod: takenNow > 0 ? model.paymentMethod : model.advanceMethod,
      advanceRef: takenNow > 0 ? (model.paymentRef || model.advanceRef) : model.advanceRef,
      advanceDate: takenNow > 0 ? session.businessDate : model.advanceDate,
      source: model.source, remarks: model.remarks
    };

    return mode === 'modify' && sourceReservation
      ? services.reservation.modify(sourceReservation.id, payload)
      : services.reservation.create(payload);
  }

  /* ---------------------------------------------------- prefill */

  function prefill(reservation) {
    sourceReservation = reservation;
    Object.assign(model, {
      reservationId: reservation.id,
      fullName: `${reservation.firstName} ${reservation.lastName}`.trim(),
      gender: reservation.gender || '',
      mobile: reservation.mobile || '',
      email: reservation.email || '',
      country: reservation.country || 'Bangladesh',
      occupation: reservation.occupation || '',
      companyName: reservation.companyName || '',
      address: reservation.address || '',
      nid: reservation.nid || '',
      visaNo: reservation.visaNo || '',
      placeOfIssue: reservation.placeOfIssue || '',
      dateOfIssue: reservation.dateOfIssue || '',
      expiryDate: reservation.expiryDate || '',
      purpose: reservation.purpose || 'Tourism',
      comingFrom: reservation.comingFrom || '',
      guestType: reservation.guestType || 'Regular',
      travelAgency: !!reservation.travelAgency,
      agencyName: reservation.agencyName || '',
      checkInDate: reservation.checkIn,
      checkOutDate: reservation.checkOut,
      pax: reservation.pax || 1,
      child: reservation.child || 0,
      packageId: reservation.packageId || 'none',
      inclusions: reservation.inclusions || [],
      discountPct: reservation.discountPct || 0,
      advancePaisa: reservation.advancePaisa || 0,
      advanceMethod: reservation.advanceMethod,
      advanceRef: reservation.advanceRef,
      advanceDate: reservation.advanceDate,
      cityLedgerAccountId: reservation.cityLedgerAccountId || null,
      groupId: reservation.groupId || null,
      source: reservation.source || 'Phone',
      remarks: reservation.remarks || ''
    });

    // Rebuild room group from legacy records (pre-v3) that only carry type and count.
    model.roomGroups = reservation.roomGroups?.length
      ? reservation.roomGroups.map((g) => ({ ...g, roomNumbers: [...(g.roomNumbers || [])] }))
      : [{
        id: uid('grp'),
        roomTypeId: reservation.roomTypeId || '',
        qty: Math.max(1, reservation.roomCount || 1),
        roomNumbers: [...(reservation.roomNumbers || [])],
        ratePaisa: reservation.offerPaisa || reservation.rackPaisa || 0,
        extraBeds: reservation.extraBed || 0
      }];
  }

  /* ---------------------------------------------------- keyboard */

  const onKeydown = (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); submit(); }
  };

  return {
    root,
    async mount() {
      availableRooms = await services.dashboard.availableRooms();

      if (params.reservation) {
        const reservation = await services.reservation.get(params.reservation);
        if (reservation) {
          prefill(reservation);
          // Rooms already held by this booking must stay selectable.
          for (const number of model.roomGroups.flatMap((g) => g.roomNumbers)) {
            if (!availableRooms.some((r) => r.number === number)) {
              availableRooms.push({
                number, floor: Number(String(number)[0]) || 0,
                roomTypeId: reservation.roomTypeId,
                roomTypeName: reservation.roomTypeName,
                rackPaisa: reservation.rackPaisa
              });
            }
          }
        } else {
          toast('Reservation not found. Starting a new booking.', 'danger');
        }
      }

      if (params.room) {
        const room = availableRooms.find((r) => r.number === params.room);
        if (room) {
          model.roomGroups = [{
            id: uid('grp'), roomTypeId: room.roomTypeId, qty: 1,
            roomNumbers: [room.number], ratePaisa: room.rackPaisa, extraBeds: 0
          }];
        }
      }

      // Rate fields mirror the first room group so the payment card agrees.
      const first = model.roomGroups[0];
      if (first?.ratePaisa) {
        model.rackPaisa = session.reference.roomTypes.find((t) => t.id === first.roomTypeId)?.rackPaisa || first.ratePaisa;
        model.offerPaisa = first.ratePaisa;
      }

      document.addEventListener('keydown', onKeydown);
      ready = true;
      paint();
    },
    destroy() { document.removeEventListener('keydown', onKeydown); }
  };
}
