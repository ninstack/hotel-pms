/**
 * domain/services/folioService.js
 *
 * All money movement. The append-only rule lives here: nothing in this file
 * ever mutates or deletes a posting.
 */

import { ok, err, ERROR_CODES, EVENTS, uid } from '../../core/runtime.js';
import { percentOf, sum } from '../../core/money.js';
import { formatDate } from '../../core/dates.js';
import { quoteCharge } from '../pricing.js';
import {
  POSTING_TYPE, balanceOf, summarise, groupByDepartment, groupByCategory,
  isReversible, evaluateCheckout, allocateGroupPayment, groupTotals,
  findChargeCode, isFrontDeskPostable, SETTLEMENT, categoryOf
} from '../folio.js';
import { OCCUPANCY, HOUSEKEEPING } from '../roomStatus.js';

export function createFolioService({ data, bus, session }) {
  const meta = () => ({
    postedBy: session.user.name,
    terminalId: session.user.terminalId,
    postedAt: new Date().toISOString(),
    sourceModule: 'frontdesk'
  });

  /* ---------------------------------------------------------------- */
  /* Reads                                                             */
  /* ---------------------------------------------------------------- */

  async function getFolioDetail(folioId) {
    const folio = await data.folios.get(folioId);
    if (!folio) return err(ERROR_CODES.NOT_FOUND, 'Folio not found');

    const postings = await data.folios.postings(folioId);
    postings.sort((a, b) => (a.businessDate + a.postedAt).localeCompare(b.businessDate + b.postedAt));

    const stay = folio.stayId ? await data.stays.get(folio.stayId) : null;
    const cityLedger = folio.cityLedgerAccountId
      ? (await data.system.cityLedger()).find((a) => a.id === folio.cityLedgerAccountId)
      : null;

    return ok({
      folio,
      stay,
      postings,
      cityLedger,
      summary: summarise(postings),
      byCategory: groupByCategory(postings),
      byDepartment: groupByDepartment(postings)
    });
  }

  async function listOpenFolios(filters = {}) {
    const folios = await data.folios.list({ status: 'OPEN', ...filters });
    const ids = folios.map((f) => f.id);
    const postings = await data.folios.postingsForFolios(ids);

    const byFolio = new Map();
    for (const p of postings) {
      if (!byFolio.has(p.folioId)) byFolio.set(p.folioId, []);
      byFolio.get(p.folioId).push(p);
    }

    return folios.map((f) => ({ ...f, ...summarise(byFolio.get(f.id) || []) }));
  }

  async function getGroupView(groupId) {
    const folios = await data.folios.list({ groupId });
    const ids = folios.map((f) => f.id);
    const postings = await data.folios.postingsForFolios(ids);

    const members = folios.map((f) => {
      const own = postings.filter((p) => p.folioId === f.id);
      return { ...f, ...summarise(own) };
    });

    return ok({ groupId, members, totals: groupTotals(members) });
  }

  /* ---------------------------------------------------------------- */
  /* Postings                                                          */
  /* ---------------------------------------------------------------- */

  /**
   * Post a charge with its service charge and VAT as separate lines, each
   * carrying the tax rate SNAPSHOT so a reprint reproduces the original.
   */
  async function postCharge({ folioId, chargeCodeId, description, amountPaisa, quantity = 1, reason, idempotencyKey }) {
    if (!isFrontDeskPostable(chargeCodeId)) {
      return err(ERROR_CODES.FORBIDDEN,
        'That charge arrives from its own outlet and cannot be posted at the front desk.');
    }
    if (!amountPaisa || amountPaisa <= 0) {
      return err(ERROR_CODES.VALIDATION, 'Enter an amount greater than zero');
    }

    const folio = await data.folios.get(folioId);
    if (!folio) return err(ERROR_CODES.NOT_FOUND, 'Folio not found');
    if (folio.status !== 'OPEN') return err(ERROR_CODES.PRECONDITION, 'This folio is closed.');

    const stay = folio.stayId ? await data.stays.get(folio.stayId) : null;
    if (stay?.noPost) {
      // Enforced server-side, not by hiding a button.
      return err(ERROR_CODES.NO_POST,
        'This guest is flagged No Post. Charges must be settled at the outlet.');
    }

    const code = findChargeCode(chargeCodeId);
    if (code?.requiresReason && !reason?.trim()) {
      return err(ERROR_CODES.VALIDATION, `${code.label} requires a reason`);
    }

    const businessDate = await data.system.businessDate();
    const property = session.property;
    const gross = amountPaisa * quantity;
    const q = quoteCharge({ amountPaisa: gross, servicePct: property.servicePct, vatPct: property.vatPct });

    const category = code?.category || code?.label || 'Other';
    const lines = [
      base(businessDate, POSTING_TYPE.SERVICE, code?.dept || 'Services',
        description || code?.label || 'Charge', q.netPaisa,
        { chargeCodeId, category, quantity, reason: reason || null, taxRateBp: q.vatPct * 100 })
    ];
    if (q.servicePaisa) {
      lines.push(base(businessDate, POSTING_TYPE.SERVICE_CHARGE, code?.dept || 'Services',
        `Service charge ${q.servicePct}%`, q.servicePaisa, { category, chargeCodeId }));
    }
    if (q.vatPaisa) {
      lines.push(base(businessDate, POSTING_TYPE.VAT, code?.dept || 'Services',
        `VAT ${q.vatPct}% on net + service`, q.vatPaisa, { category, chargeCodeId, taxRateBp: q.vatPct * 100 }));
    }

    const created = await data.folios.addPostings(folioId, lines, idempotencyKey);
    await syncRoomBalance(folio);
    bus.emit(EVENTS.FOLIO_CHANGED, { folioId });
    bus.emit(EVENTS.DATA_INVALIDATED, {});
    return ok({ postings: created, totalPaisa: q.totalPaisa });
  }

  async function postPayment({ folioId, amountPaisa, method, reference, wallet, idempotencyKey }) {
    if (!amountPaisa || amountPaisa <= 0) return err(ERROR_CODES.VALIDATION, 'Enter an amount greater than zero');
    const folio = await data.folios.get(folioId);
    if (!folio) return err(ERROR_CODES.NOT_FOUND, 'Folio not found');

    const businessDate = await data.system.businessDate();
    const label = [method, wallet, reference].filter(Boolean).join(' · ');

    const created = await data.folios.addPostings(folioId, [
      base(businessDate, POSTING_TYPE.PAYMENT, 'Payment', `Payment - ${label}`, -amountPaisa,
        { method, reference: reference || null, wallet: wallet || null })
    ], idempotencyKey);

    await syncRoomBalance(folio);
    bus.emit(EVENTS.FOLIO_CHANGED, { folioId });
    bus.emit(EVENTS.DATA_INVALIDATED, {});
    return ok({ postings: created });
  }

  /**
   * Corrections are reversals. The original stays on the bill, tinted, with
   * its reason - which is exactly what an owner investigating a discrepancy
   * needs to see.
   */
  async function reversePosting({ folioId, postingId, reason, idempotencyKey }) {
    if (!reason?.trim()) return err(ERROR_CODES.VALIDATION, 'A reason is required to reverse a posting');

    const postings = await data.folios.postings(folioId);
    const target = postings.find((p) => p.id === postingId);
    if (!target) return err(ERROR_CODES.NOT_FOUND, 'Posting not found');
    if (!isReversible(target, postings)) {
      return err(ERROR_CODES.PRECONDITION, 'That posting has already been reversed.');
    }

    const threshold = session.user.approvalThresholds?.voidPaisa ?? Infinity;
    const needsApproval = Math.abs(target.amountPaisa) > threshold;

    const businessDate = await data.system.businessDate();
    const created = await data.folios.addPostings(folioId, [
      base(businessDate, POSTING_TYPE.REVERSAL, target.department,
        `REVERSAL of ${target.description} - ${reason}`, -target.amountPaisa,
        { reversesId: target.id, reason, approvalRequired: needsApproval })
    ], idempotencyKey);

    const folio = await data.folios.get(folioId);
    await syncRoomBalance(folio);
    bus.emit(EVENTS.FOLIO_CHANGED, { folioId });
    bus.emit(EVENTS.DATA_INVALIDATED, {});
    return ok({ postings: created, needsApproval });
  }

  /**
   * Move a charge between folios in the same group - implemented as a pair
   * of postings, never as an edit of the original.
   */
  async function transferCharge({ fromFolioId, toFolioId, postingId, reason, idempotencyKey }) {
    const postings = await data.folios.postings(fromFolioId);
    const target = postings.find((p) => p.id === postingId);
    if (!target) return err(ERROR_CODES.NOT_FOUND, 'Posting not found');
    if (target.amountPaisa < 0) return err(ERROR_CODES.VALIDATION, 'Payments cannot be transferred; reverse and re-post.');

    const businessDate = await data.system.businessDate();
    const from = await data.folios.get(fromFolioId);
    const to = await data.folios.get(toFolioId);

    await data.folios.addPostings(fromFolioId, [
      base(businessDate, POSTING_TYPE.TRANSFER_OUT, target.department,
        `Transferred to room ${to.roomNumber} - ${target.description}`, -target.amountPaisa,
        { reason: reason || null, transferRef: target.id })
    ], idempotencyKey);

    await data.folios.addPostings(toFolioId, [
      base(businessDate, POSTING_TYPE.TRANSFER_IN, target.department,
        `Transferred from room ${from.roomNumber} - ${target.description}`, target.amountPaisa,
        { reason: reason || null, transferRef: target.id, taxRateBp: target.taxRateBp })
    ], `${idempotencyKey}:in`);

    bus.emit(EVENTS.FOLIO_CHANGED, { folioId: fromFolioId });
    bus.emit(EVENTS.FOLIO_CHANGED, { folioId: toFolioId });
    bus.emit(EVENTS.DATA_INVALIDATED, {});
    return ok({ fromFolioId, toFolioId });
  }

  /** Refund of an advance - a negative payment, never a deletion. */
  async function refundAdvance({ folioId, amountPaisa, method, reference, reason, idempotencyKey }) {
    if (!amountPaisa || amountPaisa <= 0) return err(ERROR_CODES.VALIDATION, 'Enter a refund amount');
    if (!reason?.trim()) return err(ERROR_CODES.VALIDATION, 'A reason is required for a refund');

    const postings = await data.folios.postings(folioId);
    const advances = postings
      .filter((p) => p.postingType === POSTING_TYPE.DEPOSIT_APPLY)
      .reduce((n, p) => n + Math.abs(p.amountPaisa), 0);

    if (amountPaisa > advances) {
      return err(ERROR_CODES.VALIDATION,
        `Refund exceeds the advance on file (${advances / 100} TK).`);
    }

    const businessDate = await data.system.businessDate();
    const created = await data.folios.addPostings(folioId, [
      base(businessDate, POSTING_TYPE.REFUND, 'Payment',
        `Advance refund - ${method}${reference ? ` · ${reference}` : ''} - ${reason}`,
        amountPaisa, { reason, method, reference: reference || null })
    ], idempotencyKey);

    bus.emit(EVENTS.FOLIO_CHANGED, { folioId });
    bus.emit(EVENTS.DATA_INVALIDATED, {});
    return ok({ postings: created });
  }

  async function appendNote(folioId, text) {
    const businessDate = await data.system.businessDate();
    await data.folios.addPostings(folioId, [
      base(businessDate, POSTING_TYPE.ROUNDING, 'Note', text, 0, { isNote: true })
    ], uid('note'));
  }

  const base = (businessDate, postingType, department, description, amountPaisa, extra = {}) => ({
    businessDate,
    postingType,
    department,
    description,
    amountPaisa,
    taxRateBp: null,
    reversesId: null,
    reason: null,
    ...meta(),
    ...extra
  });

  /** Keep the denormalised balance on the room tile honest. */
  async function syncRoomBalance(folio) {
    if (!folio?.roomNumber) return;
    const postings = await data.folios.postings(folio.id);
    const room = await data.rooms.get(folio.roomNumber);
    if (room?.stay) {
      await data.rooms.update(folio.roomNumber, {
        stay: { ...room.stay, balancePaisa: balanceOf(postings) }
      });
    }
  }

  /* ---------------------------------------------------------------- */
  /* Check-out                                                         */
  /* ---------------------------------------------------------------- */

  async function previewCheckout(folioId) {
    const detail = await getFolioDetail(folioId);
    if (!detail.ok) return detail;

    const { folio, postings, cityLedger } = detail.value;
    const evaluation = evaluateCheckout(folio, postings, { cityLedgerAccount: cityLedger });
    return ok({ ...detail.value, evaluation });
  }

  /**
   * Settle and release.
   *
   * A zero balance is not the only acceptable outcome. Corporate, OTA and
   * travel-agent business checks out every day with a balance routed to an
   * approved city-ledger account. What must never happen is a departed
   * guest leaving a balance stranded on the guest ledger.
   */
  async function checkOut({ folioId, settlement, idempotencyKey }) {
    const preview = await previewCheckout(folioId);
    if (!preview.ok) return preview;

    const { folio, stay, cityLedger } = preview.value;
    let postings = preview.value.postings;
    let balance = balanceOf(postings);
    const businessDate = await data.system.businessDate();

    if (balance > 0 && settlement?.mode === 'PAYMENT') {
      const paid = await postPayment({
        folioId,
        amountPaisa: settlement.amountPaisa ?? balance,
        method: settlement.method,
        reference: settlement.reference,
        wallet: settlement.wallet,
        idempotencyKey: `${idempotencyKey}:pay`
      });
      if (!paid.ok) return paid;
      postings = await data.folios.postings(folioId);
      balance = balanceOf(postings);
    }

    if (balance > 0 && settlement?.mode === 'CITY_LEDGER') {
      const account = (await data.system.cityLedger()).find((a) => a.id === settlement.accountId);
      if (!account) return err(ERROR_CODES.VALIDATION, 'Choose a city-ledger account');

      const within =
        account.creditLimitPaisa == null ||
        account.currentBalancePaisa + balance <= account.creditLimitPaisa;
      if (!within) {
        return err(ERROR_CODES.BALANCE_OUTSTANDING,
          `${account.name} would exceed its approved credit limit.`);
      }

      await data.folios.addPostings(folioId, [
        base(businessDate, POSTING_TYPE.CITY_LEDGER, 'Payment',
          `Transferred to city ledger - ${account.name}`, -balance,
          { cityLedgerAccountId: account.id })
      ], `${idempotencyKey}:cl`);

      await data.system.updateCityLedger(account.id, {
        currentBalancePaisa: account.currentBalancePaisa + balance
      });

      postings = await data.folios.postings(folioId);
      balance = balanceOf(postings);
    }

    if (balance !== 0) {
      const evaluation = evaluateCheckout(folio, postings, { cityLedgerAccount: cityLedger });
      return err(ERROR_CODES.BALANCE_OUTSTANDING,
        evaluation.reason || 'The folio must balance to zero or be routed before check-out.',
        { balancePaisa: balance });
    }

    await data.folios.update(folioId, { status: 'CLOSED', closedAt: businessDate });

    if (stay) {
      await data.stays.update(stay.id, { status: 'CHECKED_OUT', checkedOutAt: businessDate },
        `${idempotencyKey}:stay`);

      for (const number of stay.roomNumbers) {
        await data.rooms.update(number, {
          occupancy: OCCUPANCY.VACANT,
          housekeeping: HOUSEKEEPING.DIRTY,
          stay: null,
          stayId: null
        });
      }
      if (stay.reservationId) {
        await data.reservations.update(stay.reservationId, { status: 'Checked Out' },
          `${idempotencyKey}:res`);
      }
      bus.emit(EVENTS.ROOM_CHANGED, { roomNumbers: stay.roomNumbers });
    }

    bus.emit(EVENTS.STAY_CHECKED_OUT, { folioId, stayId: stay?.id });
    bus.emit(EVENTS.DATA_INVALIDATED, {});
    return ok({ folioId, roomNumbers: stay?.roomNumbers || [] });
  }

  /**
   * Group check-out. One payment, split proportionally across the selected
   * member folios with the rounding remainder on the largest balance, so
   * the parts sum exactly to the amount collected.
   */
  async function checkOutGroup({ groupId, folioIds, settlement, idempotencyKey }) {
    const view = await getGroupView(groupId);
    if (!view.ok) return view;

    const selected = view.value.members.filter((m) => folioIds.includes(m.id));
    if (!selected.length) return err(ERROR_CODES.VALIDATION, 'Select at least one room');

    const outstanding = selected.filter((m) => m.balancePaisa > 0);
    const totalDue = sum(outstanding, (m) => m.balancePaisa);

    if (totalDue > 0) {
      if (settlement?.mode === 'PAYMENT') {
        const amount = settlement.amountPaisa ?? totalDue;
        if (amount < totalDue) {
          return err(ERROR_CODES.VALIDATION,
            'A partial group payment would leave rooms outstanding. Settle rooms individually instead.');
        }
        const allocation = allocateGroupPayment(amount, outstanding.map((m) => ({
          folioId: m.id, balancePaisa: m.balancePaisa
        })));
        for (const part of allocation) {
          const res = await postPayment({
            folioId: part.folioId,
            amountPaisa: part.amountPaisa,
            method: settlement.method,
            reference: settlement.reference,
            wallet: settlement.wallet,
            idempotencyKey: `${idempotencyKey}:${part.folioId}`
          });
          if (!res.ok) return res;
        }
      } else if (settlement?.mode === 'CITY_LEDGER') {
        for (const member of outstanding) {
          const res = await checkOut({
            folioId: member.id,
            settlement,
            idempotencyKey: `${idempotencyKey}:${member.id}`
          });
          if (!res.ok) return res;
        }
        bus.emit(EVENTS.DATA_INVALIDATED, {});
        return ok({ groupId, closed: outstanding.map((m) => m.id) });
      } else {
        return err(ERROR_CODES.VALIDATION, 'Choose how the group balance is being settled');
      }
    }

    const closed = [];
    for (const member of selected) {
      const res = await checkOut({ folioId: member.id, idempotencyKey: `${idempotencyKey}:out:${member.id}` });
      if (!res.ok) return res;
      closed.push(member.id);
    }

    bus.emit(EVENTS.DATA_INVALIDATED, {});
    return ok({ groupId, closed });
  }

  /** Early departure - credit the un-stayed nights before settling. */
  async function adjustForEarlyDeparture({ folioId, actualCheckOut, idempotencyKey }) {
    const detail = await getFolioDetail(folioId);
    if (!detail.ok) return detail;

    const { stay, postings } = detail.value;
    if (!stay) return err(ERROR_CODES.NOT_FOUND, 'Stay not found');
    if (actualCheckOut >= stay.departure) {
      return err(ERROR_CODES.VALIDATION, 'Early check-out requires a date before the booked departure');
    }

    // Only nights already posted and now not being stayed are credited.
    const futureRoomPostings = postings.filter(
      (p) => p.postingType === POSTING_TYPE.ROOM && p.businessDate >= actualCheckOut
    );

    if (!futureRoomPostings.length) {
      return ok({ creditedPaisa: 0, nights: 0 });
    }

    const businessDate = await data.system.businessDate();
    const lines = [];
    let credited = 0;
    for (const p of futureRoomPostings) {
      lines.push(base(businessDate, POSTING_TYPE.REVERSAL, p.department,
        `Early departure credit - ${p.description} (${formatDate(p.businessDate)})`,
        -p.amountPaisa, { reversesId: p.id, reason: 'Early check-out' }));
      credited += p.amountPaisa;
    }

    await data.folios.addPostings(folioId, lines, idempotencyKey);
    await data.stays.update(stay.id, { departure: actualCheckOut }, `${idempotencyKey}:stay`);

    bus.emit(EVENTS.FOLIO_CHANGED, { folioId });
    bus.emit(EVENTS.DATA_INVALIDATED, {});
    return ok({ creditedPaisa: credited, nights: futureRoomPostings.length });
  }

  return {
    syncRoomBalance,
    getFolioDetail,
    listOpenFolios,
    getGroupView,
    postCharge,
    postPayment,
    reversePosting,
    transferCharge,
    refundAdvance,
    appendNote,
    previewCheckout,
    checkOut,
    checkOutGroup,
    adjustForEarlyDeparture
  };
}
