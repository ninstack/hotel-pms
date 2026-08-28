/**
 * app/main.js - entry point.
 *
 * Boots the composition root, declares the route table, starts the shell.
 * If anything fails during boot the failure is shown ON SCREEN with the
 * actual cause: a blank window with a silent throw in the console is the
 * single worst failure mode a desktop app can have.
 */

import { el, render } from '../core/dom.js';
import { EVENTS } from '../core/runtime.js';
import { CONFIG } from '../core/config.js';
import { bootstrap } from './composition.js';
import { createShell } from './shell.js';
import { createDashboardView } from '../views/dashboard.js';
import { createReservationsView } from '../views/reservations.js';

import { createFrontDeskView } from '../views/frontdesk.js';
import { createAvailabilityView } from '../views/availability.js';
import { createBookingFormView } from '../views/bookingForm.js';
import { createBillingView } from '../views/billing.js';
import { createCheckoutView } from '../views/checkout.js';
import { createNightAuditView, createReportsView } from '../views/operations.js';

const ROUTES = [
  // Main tab - sidebar destinations
  { path: '/home', label: 'Dashboard', short: 'Dashboard', icon: 'grid', main: true, factory: createDashboardView },
  { path: '/reservations', label: 'Reservations', short: 'Reservations', icon: 'calendar', main: true, factory: createReservationsView },
  { path: '/frontdesk', label: 'Front Desk', short: 'Front Desk', icon: 'userCheck', main: true, factory: createFrontDeskView },
  { path: '/availability', label: 'Availability', short: 'Availability', icon: 'search', main: true, factory: createAvailabilityView },
  { path: '/billing', label: 'Billing', short: 'Billing', icon: 'receipt', main: true, factory: createBillingView },
  { path: '/reports', label: 'Reports', short: 'Reports', icon: 'chart', main: true, factory: createReportsView },
  { path: '/audit', label: 'Night Audit', short: 'Night Audit', icon: 'moon', main: true, factory: createNightAuditView },

  // Task tabs - open alongside the main tab
  /* Check-in and the reservation form are the SAME component in different
     modes - see views/bookingForm.js. Two files guaranteed they would drift. */
  {
    path: '/checkin', label: 'Check-in', icon: 'key', main: false,
    factory: (ctx) => createBookingFormView({ ...ctx, params: { ...ctx.params, mode: 'checkin' } }),
    tabLabel: (p) => (p.room ? `Check-in · ${p.room}` : p.reservation ? 'Check-in · Res' : 'Walk-in check-in')
  },
  {
    path: '/checkout', label: 'Check-out', icon: 'money', main: false, factory: createCheckoutView,
    tabLabel: (p) => (p.group ? `Group check-out` : 'Check-out')
  },
  /* A folio opens in its own tab: the desk regularly has two or three open
     at once - a departing guest, a group master, a disputed charge. */
  {
    path: '/folio', label: 'Folio', icon: 'receipt', main: false,
    factory: createBillingView,
    tabLabel: (p) => (p.room ? `Folio · ${p.room}` : 'Folio')
  },
  {
    path: '/reservation-form', label: 'Reservation', icon: 'calendar', main: false,
    factory: createBookingFormView,
    tabLabel: (p) => (p.reservation ? (p.mode === 'view' ? 'Reservation' : 'Modify booking') : 'New reservation')
  }
];

function fatal(message, detail) {
  const host = document.getElementById('app');
  render(host, el('div', { class: 'bootfail' },
    el('h1', { text: 'The application could not start' }),
    el('p', { text: message }),
    detail && el('pre', { text: String(detail) }),
    el('p', { class: 'muted-text', text: 'Nothing has been changed. Restart the application, and send this message to support if it persists.' })));
}

(async function main() {
  const host = document.getElementById('app');

  try {
    const { container, bus, session } = await bootstrap();

    const shell = createShell({ container, session, bus, routes: ROUTES, mount: host });
    shell.start();

    // Desktop menu accelerators.
    window.desktop?.onMenu?.((msg) => {
      if (msg.type === 'navigate') shell.navigate(msg.hash);
      else if (msg.type === 'print') window.print();
      else if (msg.type === 'refresh') shell.refreshActive();
    });

    document.addEventListener('keydown', (e) => {
      if (e.key === 'F5') { e.preventDefault(); shell.refreshActive(); }
    });

    // Surface the data source so nobody demos mock data believing it is live.
    if (CONFIG.dataSource === 'memory') {
      document.body.dataset.datasource = 'demo';
    }

    window.__app = { container, bus, session, shell };
  } catch (error) {
    console.error('[boot]', error);
    fatal(error?.message || 'Unknown error during start-up.', error?.stack);
  }
})();
