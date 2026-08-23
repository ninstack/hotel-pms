/* ============================================================
   Application shell + hash router.
   ============================================================ */

import { el, clear, icon, formatDate, todayISO } from './utils.js';
import { getReferenceData } from './api.js';
import { createHomeView } from './views/home.js';
import { createReservationsView } from './views/reservations.js';
import { createRegistrationView } from './views/registration.js';

const ROUTES = [
  { path: '/home', label: 'Grid', iconName: 'grid', factory: createHomeView },
  { path: '/reservations', label: 'Bookings', iconName: 'list', factory: createReservationsView },
  { path: '/registration', label: 'Check-in', iconName: 'user', factory: createRegistrationView }
];

const app = document.getElementById('app');
let current = null;
let ref = null;

/* ---------------------------------------------------- routing */

function parseHash() {
  const raw = location.hash.replace(/^#/, '') || '/home';
  const [path, query = ''] = raw.split('?');
  const params = Object.fromEntries(new URLSearchParams(query));
  return { path: path || '/home', params };
}

export function navigate(hash) {
  if (location.hash === hash) render();
  else location.hash = hash;
}

/* ---------------------------------------------------- chrome */

function buildRail(activePath) {
  const rail = el('nav', { class: 'rail', 'aria-label': 'Primary' },
    el('div', { class: 'rail__brand', text: 'HMS', title: 'Hotel Management System' }));

  ROUTES.forEach((r) => {
    rail.append(el('button', {
      class: 'rail__item',
      type: 'button',
      'aria-current': activePath === r.path ? 'page' : null,
      onclick: () => navigate(`#${r.path}`)
    }, icon(r.iconName, 19), el('span', { text: r.label })));
  });

  rail.append(el('div', { class: 'rail__spacer' }));
  return rail;
}

function buildTopbar() {
  return el('header', { class: 'topbar' },
    el('div', {},
      el('div', { class: 'topbar__title', text: ref.property.name }),
      el('div', { class: 'topbar__sub', text: `${ref.property.city} · BIN ${ref.property.bin}` })),
    el('div', { class: 'topbar__right' },
      el('div', { class: 'conn', 'data-state': 'live', title: 'Connected to the property server' },
        el('span', { class: 'conn__dot' }), el('span', { text: 'Live' })),
      el('div', { class: 'bizdate' },
        el('span', { text: 'Business date' }),
        el('span', { text: formatDate(ref.businessDate || todayISO()) })),
      el('div', { class: 'who' },
        el('div', { class: 'who__avatar', text: ref.user.initials }),
        el('div', {},
          el('div', { class: 'who__name', text: ref.user.name }),
          el('div', { class: 'who__role', text: ref.user.role })))));
}

/* ---------------------------------------------------- render */

async function render() {
  const { path, params } = parseHash();
  const route = ROUTES.find((r) => r.path === path) || ROUTES[0];

  if (current?.destroy) current.destroy();

  const view = route.factory({ navigate, params });
  current = view;

  clear(app);
  app.append(
    el('div', { class: 'shell' },
      buildRail(route.path),
      el('div', { class: 'main' }, buildTopbar(), view.root)));

  if (view.mount) await view.mount();
}

/* ---------------------------------------------------- boot */

window.addEventListener('hashchange', render);

(async function boot() {
  ref = await getReferenceData();
  if (!location.hash) location.hash = '#/home';
  await render();

  // Menu accelerators from the Electron main process.
  if (window.desktop?.onMenu) {
    window.desktop.onMenu((msg) => {
      if (msg.type === 'navigate') navigate(msg.hash);
      else if (msg.type === 'print') window.print();
      else if (msg.type === 'refresh' && current?.refresh) current.refresh();
    });
  }

  // F5 refreshes data rather than reloading the window.
  document.addEventListener('keydown', (e) => {
    if (e.key === 'F5') { e.preventDefault(); current?.refresh?.(); }
  });
})();
