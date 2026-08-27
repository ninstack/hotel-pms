/**
 * data/ports.js — the contracts between the domain and the outside world.
 *
 * These are the "ports" in a ports-and-adapters arrangement. Services
 * depend on THESE shapes, never on a concrete adapter, which is what lets
 * the whole application move from seeded data to the live server by
 * changing one config value.
 *
 * JSDoc rather than TypeScript so the app stays build-free, but the
 * contract is explicit and editors will enforce it.
 *
 * ------------------------------------------------------------------
 * REST contract each adapter implements
 * ------------------------------------------------------------------
 *   GET   /rooms                          → Room[]
 *   PATCH /rooms/{number}                 → Room
 *   GET   /reservations?filters           → Reservation[]
 *   GET   /reservations/{id}              → Reservation
 *   POST  /reservations            *      → Reservation
 *   PATCH /reservations/{id}       *      → Reservation
 *   GET   /stays?filters                  → Stay[]
 *   POST  /stays/checkin           *      → { stay, folio, rooms }
 *   POST  /stays/{id}/move         *      → Stay
 *   POST  /stays/{id}/extend       *      → Stay
 *   POST  /stays/{id}/checkout     *      → { stay }
 *   GET   /folios/{id}                    → Folio
 *   GET   /folios/{id}/postings           → Posting[]
 *   POST  /folios/{id}/postings    *      → Posting[]
 *   POST  /folios/{id}/postings/{pid}/reverse *  → Posting
 *   POST  /folios/{id}/settle      *      → Folio
 *   GET   /reference                      → ReferenceData
 *   POST  /nightaudit/run          *      → AuditResult
 *
 *   * requires an Idempotency-Key header
 * ------------------------------------------------------------------
 */

/**
 * @typedef {object} Room
 * @property {string} id
 * @property {string} number
 * @property {number} floor
 * @property {string} roomTypeId
 * @property {string} occupancy      OCCUPANCY enum
 * @property {string} housekeeping   HOUSEKEEPING enum
 * @property {?object} block         { active, reason, reservedFor, untilDate }
 * @property {?object} stay          denormalised snapshot for the grid
 * @property {?string} statusReason
 */

/**
 * @typedef {object} Reservation
 * @property {string} id
 * @property {string} reservationNo
 * @property {string} status  Confirmed | Confirmation Pending | In-House | Checked Out | Cancelled | No Show
 * @property {string} checkIn  ISO
 * @property {string} checkOut ISO
 */

/**
 * @typedef {object} Stay
 * @property {string} id
 * @property {?string} reservationId
 * @property {?string} groupId
 * @property {string} folioId
 * @property {string[]} roomNumbers
 * @property {string} status  IN_HOUSE | CHECKED_OUT
 */

/**
 * @typedef {object} Posting
 * @property {string} id
 * @property {string} folioId
 * @property {string} businessDate ISO
 * @property {string} postingType
 * @property {string} department
 * @property {string} description
 * @property {number} amountPaisa   + charge, − credit
 * @property {?number} taxRateBp    SNAPSHOT of the rate that applied
 * @property {?string} reversesId
 * @property {string} postedBy
 * @property {string} terminalId
 */

/**
 * @typedef {object} RoomRepository
 * @property {() => Promise<Room[]>} list
 * @property {(number: string) => Promise<Room|null>} get
 * @property {(number: string, patch: object) => Promise<Room>} update
 */

/**
 * @typedef {object} ReservationRepository
 * @property {(filters?: object) => Promise<Reservation[]>} list
 * @property {(idOrNo: string) => Promise<Reservation|null>} get
 * @property {(data: object, key: string) => Promise<Reservation>} create
 * @property {(id: string, patch: object, key: string) => Promise<Reservation>} update
 */

/**
 * @typedef {object} StayRepository
 * @property {(filters?: object) => Promise<Stay[]>} list
 * @property {(id: string) => Promise<Stay|null>} get
 * @property {(data: object, key: string) => Promise<Stay>} create
 * @property {(id: string, patch: object, key: string) => Promise<Stay>} update
 */

/**
 * @typedef {object} FolioRepository
 * @property {(id: string) => Promise<object|null>} get
 * @property {(filters?: object) => Promise<object[]>} list
 * @property {(folioId: string) => Promise<Posting[]>} postings
 * @property {(folioId: string, postings: object[], key: string) => Promise<Posting[]>} addPostings
 * @property {(data: object) => Promise<object>} create
 * @property {(id: string, patch: object) => Promise<object>} update
 */

/**
 * @typedef {object} DataLayer
 * @property {RoomRepository} rooms
 * @property {ReservationRepository} reservations
 * @property {StayRepository} stays
 * @property {FolioRepository} folios
 * @property {() => Promise<object>} reference
 * @property {() => Promise<void>} reset
 */

export const PORTS = Object.freeze({
  ROOMS: 'repo.rooms',
  RESERVATIONS: 'repo.reservations',
  STAYS: 'repo.stays',
  FOLIOS: 'repo.folios',
  REFERENCE: 'repo.reference'
});
