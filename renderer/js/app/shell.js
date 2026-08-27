/**
 * app/shell.js - chrome, routing and the tab manager.
 *
 * Main-tab routes swap content in place. Task routes (check-in, check-out,
 * reservation form) open as closable tabs so the desk can hold several
 * pieces of work at once - a guest at the counter mid-check-in while the
 * phone rings about a different booking.
 *
 * Tab count is capped: unlimited tabs is how a desk ends up with fourteen
 * half-finished check-ins and no idea which is current.
 */

import { el, render, clear, icon, initials } from '../core/dom.js';
import { formatDate } from '../core/dates.js';
import { EVENTS } from '../core/runtime.js';
import { toast } from '../ui/overlays.js';

const MAX_TASK_TABS = 6;

export function createShell({ container, session, bus, routes, mount }) {
  const railHost = el('nav', { class: 'rail', 'aria-label': 'Primary navigation' });
  const tabHost = el('div', { class: 'tabbar', role: 'tablist' });
  const viewHost = el('div', { class: 'viewhost' });
  const topbarHost = el('header', { class: 'topbar' });

  /** @type {{id:string,label:string,icon:string,hash:string,closable:boolean,view:object,node:HTMLElement}[]} */
  const tabs = [];
  let activeId = null;

  const MAIN_PATHS = routes.filter((r) => r.main).map((r) => r.path);

  /* ---------------------------------------------------- routing */

  function parseHash(hash) {
    const raw = (hash || location.hash).replace(/^#/, '') || '/home';
    const [path, query = ''] = raw.split('?');
    return { path: path || '/home', params: Object.fromEntries(new URLSearchParams(query)), raw };
  }

  function navigate(hash) {
    const { path, params, raw } = parseHash(hash);
    const route = routes.find((r) => r.path === path);
    if (!route) return navigate('#/home');

    if (route.main) {
      openMain(route, params, raw);
    } else {
      openTask(route, params, raw);
    }
    if (location.hash !== `#${raw}`) history.replaceState(null, '', `#${raw}`);
  }

  /* ---------------------------------------------------- tabs */

  function makeTab({ id, label, iconName, hash, closable, view }) {
    const node = el('div', { class: 'viewslot' }, view.root);
    viewHost.append(node);
    const tab = { id, label, iconName, hash, closable, view, node };
    tabs.push(tab);
    return tab;
  }

  function openMain(route, params, raw) {
    const existing = tabs.find((t) => t.id === 'main');

    if (existing) {
      // Reuse the main tab: destroy the previous view, mount the new one.
      existing.view.destroy?.();
      existing.node.remove();
      tabs.splice(tabs.indexOf(existing), 1);
    }

    const view = route.factory({ ...deps(), params, navigate });
    const tab = makeTab({
      id: 'main', label: route.label, iconName: route.icon,
      hash: raw, closable: false, view
    });
    // Keep the main tab first.
    tabs.splice(tabs.indexOf(tab), 1);
    tabs.unshift(tab);

    view.mount?.();
    activate('main');
  }

  function openTask(route, params, raw) {
    const taskTabs = tabs.filter((t) => t.closable);
    if (taskTabs.length >= MAX_TASK_TABS) {
      toast(`Close a tab first - ${MAX_TASK_TABS} open tasks is the limit.`, 'warn', 4000);
      return;
    }

    // Reopening the same task focuses the existing tab rather than duplicating.
    const twin = tabs.find((t) => t.hash === raw);
    if (twin) return activate(twin.id);

    const id = `task_${Date.now().toString(36)}`;
    const closeTab = () => close(id);
    const view = route.factory({ ...deps(), params, navigate, closeTab });

    makeTab({
      id,
      label: typeof route.tabLabel === 'function' ? route.tabLabel(params) : route.label,
      iconName: route.icon, hash: raw, closable: true, view
    });
    view.mount?.();
    activate(id);
  }

  function activate(id) {
    activeId = id;
    for (const tab of tabs) tab.node.classList.toggle('is-hidden', tab.id !== id);

    const active = tabs.find((t) => t.id === id);
    for (const btn of railHost.querySelectorAll('.rail__item')) {
      btn.setAttribute('aria-current',
        active && !active.closable && btn.dataset.path === active.hash.split('?')[0] ? 'page' : 'false');
    }
    paintTabs();
  }

  function close(id) {
    const index = tabs.findIndex((t) => t.id === id);
    if (index === -1) return;
    const [tab] = tabs.splice(index, 1);
    tab.view.destroy?.();
    tab.node.remove();
    if (activeId === id) activate((tabs[index - 1] || tabs[0]).id);
    else paintTabs();
  }

  function paintTabs() {
    clear(tabHost);
    if (tabs.length <= 1) { tabHost.classList.add('is-hidden'); return; }
    tabHost.classList.remove('is-hidden');

    for (const tab of tabs) {
      const btn = el('button', {
        type: 'button', role: 'tab',
        class: `tabbar__item${tab.id === activeId ? ' is-active' : ''}`,
        'aria-selected': String(tab.id === activeId),
        onclick: () => activate(tab.id)
      }, icon(tab.iconName, 14), el('span', { text: tab.label }));

      if (tab.closable) {
        btn.append(el('span', {
          class: 'tabbar__close', title: 'Close tab', role: 'button',
          onclick: (e) => { e.stopPropagation(); close(tab.id); },
          text: '×'
        }));
      }
      tabHost.append(btn);
    }
  }

  /* ---------------------------------------------------- chrome */

  function paintRail() {
    clear(railHost);
    for (const route of routes.filter((r) => r.main)) {
      railHost.append(el('button', {
        type: 'button', class: 'rail__item', dataset: { path: route.path },
        'aria-current': 'false', title: route.label,
        onclick: () => navigate(`#${route.path}`)
      }, icon(route.icon, 20), el('span', { text: route.short || route.label })));
    }
    railHost.append(el('div', { class: 'rail__spacer' }));
  }

  function paintTopbar(businessDate) {
    const avatarBtn = el('button', { class: 'who__trigger' },
        el('div', { class: 'who__avatar', text: session.user.initials || initials(session.user.name) }),
        el('div', { class: 'who__info' },
            el('span', { class: 'who__name', text: session.user.name }),
            el('span', { class: 'who__role', text: session.user.role })
        ),
        el('span', { class: 'who__chevron' }, icon('chevronD', 12))
    );

    const dropdown = el('div', { class: 'who__dropdown is-hidden' },
        el('div', { class: 'who__dropdown-header' },
            el('div', { class: 'who__dropdown-avatar', text: session.user.initials || initials(session.user.name) }),
            el('div', {},
                el('div', { class: 'who__dropdown-name', text: session.user.name }),
                el('div', { class: 'who__dropdown-role', text: session.user.role })
            )
        ),
        el('div', { class: 'who__dropdown-sep' }),
        el('button', {
            class: 'who__dropdown-item who__dropdown-item--danger', text: 'Logout', onclick: () => {
                dropdown.classList.add('is-hidden');
                alert('Logged out');
            }
        })
    );

    avatarBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        dropdown.classList.toggle('is-hidden');
    });

    document.addEventListener('click', () => {
        dropdown.classList.add('is-hidden');
    });

    render(topbarHost,
        el('div', { class: 'topbar__title', text: session.property.name }),
        el('div', { class: 'topbar__right' },
            el('div', { class: 'who', style: { position: 'relative' } },
                avatarBtn,
                dropdown
            )
        )
    );
  }

  function deps() {
    return {
      services: {
        stay: container.resolve('service.stay'),
        folio: container.resolve('service.folio'),
        reservation: container.resolve('service.reservation'),
        dashboard: container.resolve('service.dashboard'),
        frontDesk: container.resolve('service.frontdesk'),
        nightAudit: container.resolve('service.nightAudit'),
        reports: container.resolve('service.reports'),
        availability: container.resolve('service.availability'),
        data: container.resolve('data')
      },
      session, bus
    };
  }

  /* ---------------------------------------------------- boot */

  const root = el('div', { class: 'shell' },
    railHost,
    el('div', { class: 'main' }, topbarHost, tabHost, viewHost));

  bus.on(EVENTS.BUSINESS_DATE_ROLLED, ({ to }) => {
    session.setBusinessDate(to);
    paintTopbar(to);
  });

  window.addEventListener('hashchange', () => navigate(location.hash));

  return {
    root,
    start() {
      mount.append(root);
      paintRail();
      paintTopbar(session.businessDate);
      navigate(location.hash || '#/home');
    },
    navigate,
    refreshActive() {
      const active = tabs.find((t) => t.id === activeId);
      active?.view.refresh?.();
    }
  };
}
