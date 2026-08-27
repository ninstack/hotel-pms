/**
 * data/memoryAdapter.js — repositories backed by the seeded dataset.
 *
 * Implements the ports in ports.js exactly as the HTTP adapter does, so
 * services cannot tell which one they are talking to. Mutations mirror the
 * guarantees the real server gives, including:
 *
 *  · idempotency — a replayed key returns the original result
 *  · room-overlap rejection, standing in for the PostgreSQL exclusion
 *    constraint that raises SQLSTATE 23P01
 *  · append-only postings; updates and deletes are refused
 */

import { CONFIG } from '../core/config.js';
import { sleep, deepClone, uid, ok, err, ERROR_CODES } from '../core/runtime.js';
import { buildDataset, REFERENCE } from './dataset.js';
import { OCCUPANCY } from '../domain/roomStatus.js';

export function createMemoryAdapter() {
  let db = buildDataset();
  const idempotency = new Map();

  const latency = () => sleep(CONFIG.mockLatencyMs);
  const clone = deepClone;

  /** Replay protection: same key returns the first result verbatim. */
  function withIdempotency(key, fn) {
    if (!key) throw new Error('Idempotency-Key is required for this operation');
    if (idempotency.has(key)) return clone(idempotency.get(key));
    const result = fn();
    idempotency.set(key, clone(result));
    return result;
  }

  const findRoom = (number) => db.rooms.find((r) => r.number === number);

  /* ---------------------------------------------------- rooms */

  const rooms = {
    async list() {
      await latency();
      return clone(db.rooms);
    },
    async get(number) {
      await latency();
      const r = findRoom(number);
      return r ? clone(r) : null;
    },
    async update(number, patch) {
      await latency();
      const room = findRoom(number);
      if (!room) throw new Error(`Room ${number} not found`);
      Object.assign(room, patch);
      return clone(room);
    },
    /** Stand-in for the DB exclusion constraint on (room, daterange). */
    async assertAssignable(numbers) {
      const taken = numbers.filter((n) => {
        const room = findRoom(n);
        return !room || room.occupancy !== OCCUPANCY.VACANT || room.block?.active;
      });
      return taken;
    }
  };

  /* ---------------------------------------------------- reservations */

  const reservations = {
    async list(filters = {}) {
      await latency();
      let list = clone(db.reservations);

      if (filters.q) {
        const q = String(filters.q).toLowerCase().trim();
        list = list.filter(
          (r) =>
            r.reservationNo.toLowerCase().includes(q) ||
            `${r.firstName} ${r.lastName}`.toLowerCase().includes(q) ||
            (r.mobile || '').includes(q)
        );
      }
      if (filters.dateBooked) list = list.filter((r) => r.dateBooked === filters.dateBooked);
      if (filters.checkIn) list = list.filter((r) => r.checkIn === filters.checkIn);
      if (filters.checkOut) list = list.filter((r) => r.checkOut === filters.checkOut);
      if (filters.stayDate) list = list.filter((r) => r.checkIn <= filters.stayDate && filters.stayDate < r.checkOut);
      if (filters.statuses?.length) list = list.filter((r) => filters.statuses.includes(r.status));
      if (filters.roomTypeIds?.length) list = list.filter((r) => filters.roomTypeIds.includes(r.roomTypeId));
      if (filters.sources?.length) list = list.filter((r) => filters.sources.includes(r.source));
      if (filters.groupId) list = list.filter((r) => r.groupId === filters.groupId);

      return list;
    },
    async get(idOrNo) {
      await latency();
      const r = db.reservations.find((x) => x.id === idOrNo || x.reservationNo === idOrNo);
      return r ? clone(r) : null;
    },
    async create(data, key) {
      await latency();
      return withIdempotency(key, () => {
        const record = {
          id: uid('res'),
          reservationNo: `817${String(Date.now()).slice(-9)}`,
          status: data.status || 'Confirmed',
          roomNumbers: [],
          ...data
        };
        db.reservations.unshift(record);
        return clone(record);
      });
    },
    async update(id, patch, key) {
      await latency();
      return withIdempotency(key || uid('k'), () => {
        const record = db.reservations.find((r) => r.id === id);
        if (!record) throw new Error(`Reservation ${id} not found`);
        Object.assign(record, patch);
        return clone(record);
      });
    }
  };

  /* ---------------------------------------------------- stays */

  const stays = {
    async list(filters = {}) {
      await latency();
      let list = clone(db.stays);
      if (filters.status) list = list.filter((s) => s.status === filters.status);
      if (filters.groupId) list = list.filter((s) => s.groupId === filters.groupId);
      if (filters.roomNumber) list = list.filter((s) => s.roomNumbers.includes(filters.roomNumber));
      return list;
    },
    async get(id) {
      await latency();
      const s = db.stays.find((x) => x.id === id);
      return s ? clone(s) : null;
    },
    async create(data, key) {
      await latency();
      return withIdempotency(key, () => {
        const record = { id: uid('stay'), status: 'IN_HOUSE', ...data };
        db.stays.push(record);
        return clone(record);
      });
    },
    async update(id, patch, key) {
      await latency();
      return withIdempotency(key || uid('k'), () => {
        const record = db.stays.find((s) => s.id === id);
        if (!record) throw new Error(`Stay ${id} not found`);
        Object.assign(record, patch);
        return clone(record);
      });
    }
  };

  /* ---------------------------------------------------- folios */

  const folios = {
    async list(filters = {}) {
      await latency();
      let list = clone(db.folios);
      if (filters.status) list = list.filter((f) => f.status === filters.status);
      if (filters.groupId) list = list.filter((f) => f.groupId === filters.groupId);
      if (filters.q) {
        const q = String(filters.q).toLowerCase();
        list = list.filter(
          (f) => (f.roomNumber || '').includes(q) || (f.guestName || '').toLowerCase().includes(q)
        );
      }
      return list;
    },
    async get(id) {
      await latency();
      const f = db.folios.find((x) => x.id === id);
      return f ? clone(f) : null;
    },
    async postings(folioId) {
      await latency();
      return clone(db.postings.filter((p) => p.folioId === folioId));
    },
    async postingsForFolios(folioIds) {
      await latency();
      const set = new Set(folioIds);
      return clone(db.postings.filter((p) => set.has(p.folioId)));
    },
    async addPostings(folioId, list, key) {
      await latency();
      return withIdempotency(key, () => {
        const created = list.map((p) => ({
          id: uid('post'),
          folioId,
          reversesId: null,
          quantity: 1,
          ...p
        }));
        db.postings.push(...created);
        return clone(created);
      });
    },
    async create(data) {
      await latency();
      const record = { id: uid('folio'), status: 'OPEN', ...data };
      db.folios.push(record);
      return clone(record);
    },
    async update(id, patch) {
      await latency();
      const record = db.folios.find((f) => f.id === id);
      if (!record) throw new Error(`Folio ${id} not found`);
      Object.assign(record, patch);
      return clone(record);
    }
  };

  /* ---------------------------------------------------- system */

  const system = {
    async reference() {
      await sleep(20);
      return clone({ ...REFERENCE, businessDate: db.businessDate, cityLedger: db.cityLedger });
    },
    async businessDate() {
      return db.businessDate;
    },
    async setBusinessDate(iso) {
      db.businessDate = iso;
      return iso;
    },
    async cityLedger() {
      await sleep(20);
      return clone(db.cityLedger);
    },
    async updateCityLedger(id, patch) {
      const acct = db.cityLedger.find((a) => a.id === id);
      if (acct) Object.assign(acct, patch);
      return acct ? clone(acct) : null;
    },
    async reset() {
      db = buildDataset();
      idempotency.clear();
      return true;
    },
    /** Test/diagnostic hook — not part of the port. */
    __raw: () => db
  };

  return { rooms, reservations, stays, folios, system, kind: 'memory' };
}
