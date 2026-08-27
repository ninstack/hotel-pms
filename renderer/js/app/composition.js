/**
 * app/composition.js — the composition root.
 *
 * The ONLY place in the application where concrete classes are chosen and
 * wired together. Views resolve abstractions from the container and never
 * import an adapter, so swapping the data source is a one-line change here
 * driven by one value in config.js.
 */

import { CONFIG } from '../core/config.js';
import { createContainer, createEventBus } from '../core/runtime.js';
import { createMemoryAdapter } from '../data/memoryAdapter.js';
import { createHttpAdapter } from '../data/httpAdapter.js';
import { createStayService } from '../domain/services/stayService.js';
import { createFolioService } from '../domain/services/folioService.js';
import {
  createReservationService, createDashboardService, createFrontDeskService,
  createNightAuditService, createReportService
} from '../domain/services/operationsService.js';
import { createAvailabilityService } from '../domain/services/availabilityService.js';

export const TOKENS = Object.freeze({
  DATA: 'data',
  BUS: 'bus',
  SESSION: 'session',
  STAY: 'service.stay',
  FOLIO: 'service.folio',
  RESERVATION: 'service.reservation',
  DASHBOARD: 'service.dashboard',
  FRONTDESK: 'service.frontdesk',
  NIGHT_AUDIT: 'service.nightAudit',
  REPORTS: 'service.reports',
  AVAILABILITY: 'service.availability'
});

function createDataLayer() {
  switch (CONFIG.dataSource) {
    case 'http': return createHttpAdapter(CONFIG.http);
    case 'memory':
    default: return createMemoryAdapter();
  }
}

/**
 * Build the container. Async because the session (property settings, the
 * signed-in user, reference data) must be loaded before services exist.
 */
export async function bootstrap() {
  const container = createContainer();
  const bus = createEventBus();
  const data = createDataLayer();

  const reference = await data.system.reference();

  /**
   * Session: property settings, the signed-in user and reference data.
   * Everything except `businessDate` is fixed for the lifetime of the
   * window; the business date advances when night audit rolls it, so it
   * is deliberately mutable through setBusinessDate().
   */
  const session = {
    property: Object.freeze(reference.property),
    user: Object.freeze(reference.user),
    reference: Object.freeze(reference),
    businessDate: reference.businessDate,
    setBusinessDate(iso) { session.businessDate = iso; },
    can: (permission) => reference.user.permissions.includes(permission)
  };

  container.value(TOKENS.BUS, bus);
  container.value(TOKENS.DATA, data);
  container.value(TOKENS.SESSION, session);

  // folioService has no dependency on stayService, so it is built first
  // and injected — no circular reference, no service locator lookups.
  container.register(TOKENS.FOLIO, (c) =>
    createFolioService({ data, bus, session }));

  container.register(TOKENS.STAY, (c) =>
    createStayService({ data, bus, session, folioService: c.resolve(TOKENS.FOLIO) }));

  container.register(TOKENS.RESERVATION, () =>
    createReservationService({ data, bus, session }));

  container.register(TOKENS.DASHBOARD, () =>
    createDashboardService({ data }));

  container.register(TOKENS.FRONTDESK, () =>
    createFrontDeskService({ data }));

  container.register(TOKENS.NIGHT_AUDIT, (c) =>
    createNightAuditService({ data, bus, session, folioService: c.resolve(TOKENS.FOLIO) }));

  container.register(TOKENS.AVAILABILITY, () =>
    createAvailabilityService({ data, session }));

  container.register(TOKENS.REPORTS, (c) =>
    createReportService({
      data,
      frontDeskService: c.resolve(TOKENS.FRONTDESK),
      nightAuditService: c.resolve(TOKENS.NIGHT_AUDIT)
    }));

  return { container, bus, session, data };
}
