/**
 * views/modals.js — the operation dialogs shared by several screens.
 *
 * Each is a thin form over a single service call. Keeping them here means
 * "Room Move" behaves identically whether it is launched from the room
 * grid or from the in-house list — one implementation, one set of rules.
 */

import { el, render, icon } from '../core/dom.js';
import { formatMoney, toPaisa } from '../core/money.js';
import { formatDate, addDays, todayISO, nightsBetween } from '../core/dates.js';
import { newIdempotencyKey } from '../core/runtime.js';
import { modal, toast, toastResult, confirmDialog } from '../ui/overlays.js';
import {
  field, input, select, textarea, checkbox, button, callout, defList,
  summaryRow, money, radioGroup
} from '../ui/primitives.js';
import {
  POSTABLE_CHARGE_CODES, PAYMENT_METHODS, MOBILE_WALLETS, findChargeCode
} from '../domain/folio.js';

/* ------------------------------------------------------------------ */
/* Room move                                                           */
/* ------------------------------------------------------------------ */

export async function openRoomMove({ services, stay, fromRoom, onDone }) {
  const available = await services.dashboard.availableRooms();
  const key = newIdempotencyKey();

  let toRoom = '';
  let reason = '';
  let keepRate = true;
  let sameTypeOnly = true;

  const roomSelect = select({ onchange: (e) => { toRoom = e.target.value; paint(); } }, [], '');
  const info = el('div', {});

  const rebuildRoomOptions = () => {
    const list = available.filter((r) => (!sameTypeOnly || r.roomTypeId === stay.roomTypeId));
    render(roomSelect,
      el('option', { value: '', text: list.length ? 'Select a room…' : 'No rooms available' }),
      list.map((r) => el('option', { value: r.number, text: `${r.number} · Floor ${r.floor} · ${r.roomTypeName}` })));
    roomSelect.value = toRoom;
  };

  const paint = () => {
    const target = available.find((r) => r.number === toRoom);
    const delta = target ? target.rackPaisa - (stay.offerPaisa || 0) : 0;
    render(info,
      target && delta !== 0
        ? callout('warn',
            el('b', { text: 'Different rate. ' }),
            `Room ${target.number} racks at ${formatMoney(target.rackPaisa)} against the current ${formatMoney(stay.offerPaisa)} — a difference of ${formatMoney(Math.abs(delta))} per night.`,
            el('div', { style: { marginTop: '8px' } },
              radioGroup({
                name: 'rate-choice', value: keepRate ? 'keep' : 'adjust',
                options: [
                  { value: 'keep', label: 'Keep the current rate', hint: 'Guest is not charged more for the move' },
                  { value: 'adjust', label: `Adjust to ${formatMoney(target.rackPaisa)}`, hint: 'Applies from the next night' }
                ],
                onchange: (v) => { keepRate = v === 'keep'; }
              })))
        : target
          ? callout('ok', `Room ${target.number} is the same rate. Nothing changes on the folio.`)
          : null);
  };

  rebuildRoomOptions();
  paint();

  modal({
    title: `Move guest out of room ${fromRoom}`,
    subtitle: `${stay.guestName} · ${formatDate(stay.arrival)} → ${formatDate(stay.departure)}`,
    size: 'md',
    body: el('div', { class: 'stack' },
      defList([
        ['Current room', `${fromRoom} · ${stay.roomTypeId}`],
        ['Nights remaining', String(Math.max(0, nightsBetween(todayISO(), stay.departure)))],
        ['Folio', 'Unchanged — charges follow the guest, not the room']
      ]),
      el('div', { class: 'fgrid' },
        field({ label: 'New room', required: true, span: 2, control: roomSelect }),
        el('div', { class: 'span-2', style: { display: 'flex', alignItems: 'flex-end', paddingBottom: '6px' } },
          checkbox({
            label: 'Same room type only', checked: sameTypeOnly,
            onchange: (on) => { sameTypeOnly = on; toRoom = ''; rebuildRoomOptions(); paint(); }
          }))),
      field({
        label: 'Reason', required: true,
        control: textarea({ placeholder: 'Guest request, maintenance, upgrade…', oninput: (e) => { reason = e.target.value; } })
      }),
      info),
    actions: ({ close, setBusy }) => [
      button({ label: 'Cancel', kind: 'neutral', onclick: close }),
      button({
        label: 'Confirm move', kind: 'primary', iconName: 'swap',
        onclick: async () => {
          if (!toRoom) return toast('Select the room to move into', 'danger');
          if (!reason.trim()) return toast('A reason is required', 'danger');
          setBusy(true);
          const target = available.find((r) => r.number === toRoom);
          const res = await services.stay.moveRoom({
            stayId: stay.id, fromRoom, toRoom, reason, keepRate,
            newOfferPaisa: target?.rackPaisa, idempotencyKey: key
          });
          setBusy(false);
          if (toastResult(res, `Moved to room ${toRoom}`)) { close(); onDone?.(); }
        }
      })
    ]
  });
}

/* ------------------------------------------------------------------ */
/* Extend stay                                                         */
/* ------------------------------------------------------------------ */

export async function openExtendStay({ services, stay, onDone }) {
  const key = newIdempotencyKey();
  let newCheckOut = addDays(stay.departure, 1);
  const preview = el('div', {});

  async function refresh() {
    render(preview, el('div', { class: 'skeleton', style: { height: '90px' } }));
    const res = await services.stay.previewExtension({ stayId: stay.id, newCheckOut });
    if (!res.ok) { render(preview, callout('danger', res.error.message)); return; }

    const p = res.value;
    render(preview,
      el('div', { class: 'summary' },
        summaryRow(`Extra nights`, String(p.extraNights)),
        summaryRow('Room charges', money(p.netPaisa)),
        summaryRow(`Service charge`, money(p.servicePaisa), 'sumrow--muted'),
        summaryRow(`VAT`, money(p.vatPaisa), 'sumrow--muted'),
        summaryRow('Added to folio', money(p.totalPaisa, { strong: true }), 'sumrow--rule sumrow--total')),
      p.conflicts.length
        ? callout('danger', el('b', { text: 'Room already promised. ' }),
            `${p.conflicts.length} reservation${p.conflicts.length === 1 ? '' : 's'} hold this room in that window — ${p.conflicts.map((c) => c.reservationNo).join(', ')}. Move the guest to another room first.`)
        : callout('ok', 'The room is free for the extended period.'));
  }

  refresh();

  modal({
    title: 'Extend stay',
    subtitle: `${stay.guestName} · room ${stay.roomNumbers.join(', ')}`,
    size: 'md',
    body: el('div', { class: 'stack' },
      defList([
        ['Current departure', formatDate(stay.departure)],
        ['Nightly rate', formatMoney(stay.offerPaisa)]
      ]),
      field({
        label: 'New check-out date', required: true,
        control: input({
          type: 'date', value: newCheckOut, min: addDays(stay.departure, 1),
          onchange: (e) => { newCheckOut = e.target.value; refresh(); }
        })
      }),
      preview),
    actions: ({ close, setBusy }) => [
      button({ label: 'Cancel', kind: 'neutral', onclick: close }),
      button({
        label: 'Confirm extension', kind: 'primary', iconName: 'clock',
        onclick: async () => {
          setBusy(true);
          const res = await services.stay.extendStay({ stayId: stay.id, newCheckOut, idempotencyKey: key });
          setBusy(false);
          if (toastResult(res, `Extended to ${formatDate(newCheckOut)}`)) { close(); onDone?.(); }
        }
      })
    ]
  });
}

/* ------------------------------------------------------------------ */
/* Block / out of order                                                */
/* ------------------------------------------------------------------ */

export function openBlockRoom({ services, session, room, onDone }) {
  let mode = 'BLOCK';
  let reason = session.reference.blockReasons[0];
  let reservedFor = '';
  let untilDate = addDays(todayISO(), 1);

  const reasonSelect = select({ onchange: (e) => { reason = e.target.value; } },
    session.reference.blockReasons, reason);
  const dynamic = el('div', { class: 'stack' });

  const paint = () => {
    const isBlock = mode === 'BLOCK';
    render(reasonSelect, (isBlock ? session.reference.blockReasons : session.reference.oooReasons)
      .map((r) => el('option', { value: r, text: r })));
    reason = reasonSelect.value;

    render(dynamic,
      el('div', { class: 'fgrid' },
        field({ label: 'Reason', required: true, span: 2, control: reasonSelect }),
        isBlock && field({
          label: 'Reserved for', span: 2,
          control: input({ placeholder: 'Guest name or reservation #', value: reservedFor, oninput: (e) => { reservedFor = e.target.value; } })
        }),
        field({
          label: isBlock ? 'Auto-release on' : 'Expected back in service', span: 2,
          control: input({ type: 'date', value: untilDate, onchange: (e) => { untilDate = e.target.value; } })
        })),
      mode === 'OOO'
        ? callout('warn', el('b', { text: 'Out of Order is deducted from sellable inventory. ' }),
            'Occupancy % and RevPAR will be calculated on a smaller denominator — the hotel is temporarily smaller.')
        : mode === 'OOS'
          ? callout('info', el('b', { text: 'Out of Service stays in inventory. ' }),
              'The room cannot be assigned, but occupancy and RevPAR are unaffected.')
          : callout('info', 'A block holds the room for a future arrival. It stays in inventory and releases automatically on the date above.'));
  };

  paint();

  modal({
    title: `Room ${room.number} — take out of use`,
    subtitle: room.roomTypeName,
    size: 'md',
    body: el('div', { class: 'stack' },
      field({
        label: 'What is happening?',
        control: radioGroup({
          name: 'block-mode', value: mode,
          options: [
            { value: 'BLOCK', label: 'Block / hold', hint: 'Held for a VIP or a specific arrival' },
            { value: 'OOS', label: 'Out of service', hint: 'Minor issue — still counted in inventory' },
            { value: 'OOO', label: 'Out of order', hint: 'Repairs — removed from sellable inventory' }
          ],
          onchange: (v) => { mode = v; paint(); }
        })
      }),
      dynamic),
    actions: ({ close, setBusy }) => [
      button({ label: 'Cancel', kind: 'neutral', onclick: close }),
      button({
        label: 'Confirm', kind: 'primary', iconName: 'lock',
        onclick: async () => {
          setBusy(true);
          const res = mode === 'BLOCK'
            ? await services.stay.blockRoom({ roomNumber: room.number, reason, reservedFor, untilDate })
            : await services.stay.setOutOfOrder({ roomNumber: room.number, mode, reason });
          setBusy(false);
          if (toastResult(res, `Room ${room.number} updated`)) { close(); onDone?.(); }
        }
      })
    ]
  });
}

/* ------------------------------------------------------------------ */
/* Post charge                                                         */
/* ------------------------------------------------------------------ */

export function openPostCharge({ services, session, folioId, roomNumber, onDone }) {
  const key = newIdempotencyKey();
  let chargeCodeId = POSTABLE_CHARGE_CODES[0].id;
  let description = '';
  let amount = '';
  let quantity = 1;
  let reason = '';

  const reasonField = el('div', {});
  const preview = el('div', {});

  const paint = () => {
    const code = findChargeCode(chargeCodeId);
    render(reasonField, code?.requiresReason
      ? field({
          label: 'Reason', required: true,
          control: input({ placeholder: 'What was damaged?', value: reason, oninput: (e) => { reason = e.target.value; } })
        })
      : null);

    const net = toPaisa(amount) * quantity;
    const service = Math.round((net * session.property.servicePct) / 100);
    const vat = Math.round(((net + service) * session.property.vatPct) / 100);

    render(preview, net > 0
      ? el('div', { class: 'summary' },
          summaryRow('Net', money(net)),
          summaryRow(`Service charge ${session.property.servicePct}%`, money(service), 'sumrow--muted'),
          summaryRow(`VAT ${session.property.vatPct}% on net + service`, money(vat), 'sumrow--muted'),
          summaryRow('Posted to folio', money(net + service + vat, { strong: true }), 'sumrow--rule sumrow--total'))
      : null);
  };

  paint();

  modal({
    title: 'Post charge',
    subtitle: `Room ${roomNumber}`,
    size: 'md',
    body: el('div', { class: 'stack' },
      el('div', { class: 'fgrid' },
        field({
          label: 'Charge code', required: true, span: 2,
          control: select({ onchange: (e) => { chargeCodeId = e.target.value; paint(); } },
            POSTABLE_CHARGE_CODES.map((c) => ({ value: c.id, label: c.label })), chargeCodeId)
        }),
        field({
          label: 'Amount (per unit)', required: true,
          control: input({ inputMode: 'decimal', placeholder: '0.00', oninput: (e) => { amount = e.target.value; paint(); } })
        }),
        field({
          label: 'Quantity',
          control: input({ type: 'number', min: '1', value: '1', onchange: (e) => { quantity = Math.max(1, Number(e.target.value) || 1); paint(); } })
        }),
        field({
          label: 'Description', span: 4,
          control: input({ placeholder: 'Shown on the guest bill', oninput: (e) => { description = e.target.value; } })
        })),
      reasonField,
      preview,
      callout('info', 'Room rent is generated by check-in and night audit, so it is not listed here. Restaurant, bar, minibar, laundry and banquet charges arrive from their own outlets.')),
    actions: ({ close, setBusy }) => [
      button({ label: 'Cancel', kind: 'neutral', onclick: close }),
      button({
        label: 'Post charge', kind: 'primary', iconName: 'plus',
        onclick: async () => {
          setBusy(true);
          const res = await services.folio.postCharge({
            folioId, chargeCodeId, description, quantity,
            amountPaisa: toPaisa(amount), reason, idempotencyKey: key
          });
          setBusy(false);
          if (toastResult(res, 'Charge posted')) { close(); onDone?.(); }
        }
      })
    ]
  });
}

/* ------------------------------------------------------------------ */
/* Collect payment                                                     */
/* ------------------------------------------------------------------ */

export function openCollectPayment({ services, folioId, roomNumber, balancePaisa, onDone }) {
  const key = newIdempotencyKey();
  let amount = balancePaisa > 0 ? (balancePaisa / 100).toFixed(2) : '';
  let method = 'Cash';
  let wallet = MOBILE_WALLETS[0];
  let reference = '';

  const extra = el('div', {});
  const paint = () => {
    render(extra, el('div', { class: 'fgrid' },
      method === 'Mobile Banking' && field({
        label: 'Wallet',
        control: select({ onchange: (e) => { wallet = e.target.value; } }, MOBILE_WALLETS, wallet)
      }),
      (method === 'Mobile Banking' || method === 'Credit/Debit Card' || method === 'Bank Transfer') && field({
        label: method === 'Credit/Debit Card' ? 'Approval code' : 'Transaction reference',
        span: method === 'Mobile Banking' ? 1 : 2,
        control: input({ placeholder: 'From the slip', oninput: (e) => { reference = e.target.value; } })
      })));
  };
  paint();

  modal({
    title: 'Collect payment',
    subtitle: `Room ${roomNumber} · balance ${formatMoney(balancePaisa)}`,
    size: 'md',
    body: el('div', { class: 'stack' },
      el('div', { class: 'fgrid' },
        field({
          label: 'Amount', required: true,
          control: input({ inputMode: 'decimal', value: amount, oninput: (e) => { amount = e.target.value; } })
        }),
        field({
          label: 'Method', required: true, span: 2,
          control: select({ onchange: (e) => { method = e.target.value; paint(); } },
            PAYMENT_METHODS.filter((m) => m !== 'City Ledger'), method)
        })),
      extra),
    actions: ({ close, setBusy }) => [
      button({ label: 'Cancel', kind: 'neutral', onclick: close }),
      button({
        label: 'Record payment', kind: 'success', iconName: 'money',
        onclick: async () => {
          setBusy(true);
          const res = await services.folio.postPayment({
            folioId, amountPaisa: toPaisa(amount), method,
            wallet: method === 'Mobile Banking' ? wallet : null,
            reference, idempotencyKey: key
          });
          setBusy(false);
          if (toastResult(res, 'Payment recorded')) { close(); onDone?.(); }
        }
      })
    ]
  });
}

/* ------------------------------------------------------------------ */
/* Advance refund                                                      */
/* ------------------------------------------------------------------ */

export function openRefundAdvance({ services, folioId, roomNumber, onDone }) {
  const key = newIdempotencyKey();
  let amount = '';
  let method = 'Cash';
  let reference = '';
  let reason = '';

  modal({
    title: 'Refund advance',
    subtitle: `Room ${roomNumber}`,
    size: 'md',
    body: el('div', { class: 'stack' },
      callout('warn', 'A refund is recorded as a posting on the folio. Nothing is deleted, and the original advance stays visible on the bill.'),
      el('div', { class: 'fgrid' },
        field({ label: 'Refund amount', required: true, control: input({ inputMode: 'decimal', oninput: (e) => { amount = e.target.value; } }) }),
        field({ label: 'Method', required: true, span: 2, control: select({ onchange: (e) => { method = e.target.value; } }, PAYMENT_METHODS.filter((m) => m !== 'City Ledger'), method) }),
        field({ label: 'Reference', span: 2, control: input({ oninput: (e) => { reference = e.target.value; } }) }),
        field({
          label: 'Reason', required: true, span: 2,
          control: input({ placeholder: 'Cancelled booking, overpayment…', oninput: (e) => { reason = e.target.value; } })
        }))),
    actions: ({ close, setBusy }) => [
      button({ label: 'Cancel', kind: 'neutral', onclick: close }),
      button({
        label: 'Issue refund', kind: 'danger',
        onclick: async () => {
          setBusy(true);
          const res = await services.folio.refundAdvance({
            folioId, amountPaisa: toPaisa(amount), method, reference, reason, idempotencyKey: key
          });
          setBusy(false);
          if (toastResult(res, 'Refund recorded')) { close(); onDone?.(); }
        }
      })
    ]
  });
}

/* ------------------------------------------------------------------ */
/* Transfer charge between group folios                                */
/* ------------------------------------------------------------------ */

export async function openTransferCharge({ services, folio, posting, onDone }) {
  const key = newIdempotencyKey();
  const group = await services.folio.getGroupView(folio.groupId);
  if (!group.ok) return toast('This folio is not part of a group', 'danger');

  const targets = group.value.members.filter((m) => m.id !== folio.id);
  if (!targets.length) return toast('No other room in this group to transfer to', 'danger');

  let toFolioId = targets[0].id;
  let reason = '';

  modal({
    title: 'Transfer charge',
    subtitle: posting.description,
    size: 'md',
    body: el('div', { class: 'stack' },
      defList([
        ['Charge', posting.description],
        ['Amount', formatMoney(posting.amountPaisa)],
        ['Currently on', `Room ${folio.roomNumber}`]
      ]),
      field({
        label: 'Move to', required: true,
        control: select({ onchange: (e) => { toFolioId = e.target.value; } },
          targets.map((t) => ({ value: t.id, label: `Room ${t.roomNumber} · ${t.guestName}` })), toFolioId)
      }),
      field({ label: 'Reason', control: input({ placeholder: 'Group leader settles this', oninput: (e) => { reason = e.target.value; } }) }),
      callout('info', 'The charge is moved with a pair of postings — one out, one in. Neither folio is edited.')),
    actions: ({ close, setBusy }) => [
      button({ label: 'Cancel', kind: 'neutral', onclick: close }),
      button({
        label: 'Transfer', kind: 'primary',
        onclick: async () => {
          setBusy(true);
          const res = await services.folio.transferCharge({
            fromFolioId: folio.id, toFolioId, postingId: posting.id, reason, idempotencyKey: key
          });
          setBusy(false);
          if (toastResult(res, 'Charge transferred')) { close(); onDone?.(); }
        }
      })
    ]
  });
}

/* ------------------------------------------------------------------ */
/* Add room to group                                                   */
/* ------------------------------------------------------------------ */

export async function openAddRoomToGroup({ services, session, stay, onDone }) {
  const key = newIdempotencyKey();
  const available = await services.dashboard.availableRooms();

  let roomTypeId = stay.roomTypeId;
  let roomNumber = '';
  let offerPaisa = stay.offerPaisa;
  let extraBed = 0;
  let guestName = stay.guestName;

  const roomSelect = select({ onchange: (e) => { roomNumber = e.target.value; } }, [], '');
  const rebuild = () => {
    const list = available.filter((r) => !roomTypeId || r.roomTypeId === roomTypeId);
    render(roomSelect,
      el('option', { value: '', text: list.length ? 'Select a room…' : 'No rooms available' }),
      list.map((r) => el('option', { value: r.number, text: `${r.number} · Floor ${r.floor}` })));
  };
  rebuild();

  modal({
    title: 'Add a room to the group',
    subtitle: `Group ${stay.groupId} · ${stay.guestName}`,
    size: 'md',
    body: el('div', { class: 'stack' },
      callout('info', 'The new room gets its own folio, linked to the group. Charges stay with the room that incurred them and can be consolidated at check-out.'),
      el('div', { class: 'fgrid' },
        field({
          label: 'Room type', required: true, span: 2,
          control: select({ onchange: (e) => { roomTypeId = e.target.value; roomNumber = ''; rebuild(); } },
            session.reference.roomTypes.map((t) => ({ value: t.id, label: t.name })), roomTypeId)
        }),
        field({ label: 'Room', required: true, span: 2, control: roomSelect }),
        field({
          label: 'Rate per night',
          control: input({ inputMode: 'decimal', value: (offerPaisa / 100).toFixed(2), onchange: (e) => { offerPaisa = toPaisa(e.target.value); } })
        }),
        field({
          label: 'Extra bed',
          control: input({ type: 'number', min: '0', value: '0', onchange: (e) => { extraBed = Number(e.target.value) || 0; } })
        }),
        field({
          label: 'Occupant name', span: 2,
          control: input({ value: guestName, oninput: (e) => { guestName = e.target.value; } })
        }))),
    actions: ({ close, setBusy }) => [
      button({ label: 'Cancel', kind: 'neutral', onclick: close }),
      button({
        label: 'Add room', kind: 'success', iconName: 'plus',
        onclick: async () => {
          if (!roomNumber) return toast('Select a room', 'danger');
          setBusy(true);
          const res = await services.stay.addRoomToGroup({
            groupId: stay.groupId, roomNumber, roomTypeId, offerPaisa, extraBed, guestName, idempotencyKey: key
          });
          setBusy(false);
          if (toastResult(res, `Room ${roomNumber} added to the group`)) { close(); onDone?.(); }
        }
      })
    ]
  });
}
