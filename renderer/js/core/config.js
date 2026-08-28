/**
 * core/config.js - build/runtime configuration.
 *
 * `dataSource` is the ONE switch that moves the whole application from
 * seeded demo data to the live property server. Nothing else changes.
 */

export const CONFIG = Object.freeze({
  /** 'memory' | 'http' */
  dataSource: 'memory',

  http: {
    /** Local property server. Not contacted while dataSource is 'memory'. */
    baseUrl: 'https://pms.hotel.local/api/v1',
    timeoutMs: 12000,
    retries: 1
  },

  /** Simulated latency for the memory adapter, so loading states get exercised. */
  mockLatencyMs: 120,

  ui: {
    /** Rows before the table paginates. */
    pageSize: 25,
    /** Idle seconds before the terminal locks (not wired in this build). */
    idleLockSeconds: 90,
    locale: 'en-BD'
  },

  features: {
    groupCheckout: true,
    cityLedger: true,
    nightAudit: true,
    reports: true
  }
});
