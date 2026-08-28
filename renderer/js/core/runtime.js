/**
 * core/runtime.js - cross-cutting runtime concerns.
 *
 *  · EventBus   Observer pattern. Views subscribe to domain events instead
 *               of polling or calling each other. When the WebSocket layer
 *               lands, it publishes onto this same bus and every screen
 *               updates with no view changes.
 *  · Result     Explicit success/failure instead of throwing for expected
 *               domain outcomes (room conflict, insufficient permission).
 *  · Container  Minimal service registry so views depend on abstractions
 *               and never construct their own repositories.
 */

/* ------------------------------------------------------------------ */
/* Event bus                                                           */
/* ------------------------------------------------------------------ */

export const EVENTS = Object.freeze({
  ROOM_CHANGED: 'room.changed',
  STAY_CHECKED_IN: 'stay.checkedIn',
  STAY_CHECKED_OUT: 'stay.checkedOut',
  STAY_MOVED: 'stay.moved',
  STAY_EXTENDED: 'stay.extended',
  RESERVATION_CHANGED: 'reservation.changed',
  FOLIO_CHANGED: 'folio.changed',
  BUSINESS_DATE_ROLLED: 'system.businessDateRolled',
  DATA_INVALIDATED: 'system.dataInvalidated'
});

export function createEventBus() {
  /** @type {Map<string, Set<Function>>} */
  const listeners = new Map();

  return {
    /** @returns {() => void} unsubscribe */
    on(event, handler) {
      if (!listeners.has(event)) listeners.set(event, new Set());
      listeners.get(event).add(handler);
      return () => listeners.get(event)?.delete(handler);
    },

    /** Subscribe to several events with one handler. */
    onAny(events, handler) {
      const offs = events.map((e) => this.on(e, handler));
      return () => offs.forEach((off) => off());
    },

    emit(event, payload) {
      const set = listeners.get(event);
      if (!set) return;
      // Copy first: a handler may unsubscribe during dispatch.
      for (const handler of [...set]) {
        try { handler(payload, event); } catch (err) { console.error(`[bus] ${event}`, err); }
      }
    }
  };
}

/* ------------------------------------------------------------------ */
/* Result                                                              */
/* ------------------------------------------------------------------ */

export const ok = (value) => ({ ok: true, value });
export const err = (code, message, details) => ({ ok: false, error: { code, message, details } });

export const ERROR_CODES = Object.freeze({
  VALIDATION: 'VALIDATION',
  ROOM_CONFLICT: 'ROOM_CONFLICT',
  NOT_FOUND: 'NOT_FOUND',
  FORBIDDEN: 'FORBIDDEN',
  BALANCE_OUTSTANDING: 'BALANCE_OUTSTANDING',
  NO_POST: 'NO_POST',
  PRECONDITION: 'PRECONDITION',
  NETWORK: 'NETWORK'
});

/* ------------------------------------------------------------------ */
/* Container (dependency inversion)                                    */
/* ------------------------------------------------------------------ */

export function createContainer() {
  const factories = new Map();
  const instances = new Map();

  return {
    /** Register a lazily-constructed singleton. */
    register(token, factory) {
      factories.set(token, factory);
      return this;
    },
    /** Register an already-built value. */
    value(token, instance) {
      instances.set(token, instance);
      return this;
    },
    resolve(token) {
      if (instances.has(token)) return instances.get(token);
      const factory = factories.get(token);
      if (!factory) throw new Error(`[container] nothing registered for "${token}"`);
      const instance = factory(this);
      instances.set(token, instance);
      return instance;
    },
    has: (token) => instances.has(token) || factories.has(token)
  };
}

/* ------------------------------------------------------------------ */
/* Misc                                                                */
/* ------------------------------------------------------------------ */

export const uid = (prefix = 'id') =>
  `${prefix}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export const deepClone = (v) =>
  (typeof structuredClone === 'function' ? structuredClone(v) : JSON.parse(JSON.stringify(v)));

/**
 * Idempotency keys are generated ONCE when a form opens, never per attempt.
 * A double-tap on a slow link must not create two stays or two payments.
 */
export const newIdempotencyKey = () => uid('idem');
