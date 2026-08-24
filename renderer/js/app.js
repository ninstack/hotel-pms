import { el, clear, icon, formatDate, todayISO } from './utils.js';
import { getReferenceData } from './api.js';
import { createHomeView } from './views/home.js';
import { createReservationsView } from './views/reservations.js';
import { createRegistrationView } from './views/registration.js';
import { createReservationFormView } from './views/reservation-form.js';

function createPlaceholderView(title, subtitle) {
    return ({ navigate }) => {
        const root = el('div', { class: 'page tab-hidden' },
            el('div', { class: 'page__head' },
                el('div', {},
                    el('h1', { class: 'page__title', text: title }),
                    el('div', { class: 'page__subhead' },
                        el('span', { class: 'page__breadcrumb', text: `Home - ${title}` })
                    )
                )
            ),
            el('div', { class: 'page__body' },
                el('div', { style: { textAlign: 'center', padding: '120px 20px', color: 'var(--c-muted)', background: 'var(--c-surface)', borderRadius: 'var(--r-lg)', border: '1px solid var(--c-line)' } },
                    el('div', { style: { fontSize: '48px', marginBottom: '20px' } }, '🚧'),
                    el('h2', { style: { fontWeight: '700', color: 'var(--c-navy)', marginBottom: '8px' }, text: `${title} is under construction` }),
                    el('p', { style: { fontSize: 'var(--fs-md)', color: 'var(--c-muted)' }, text: subtitle })
                )
            )
        );
        return { root };
    };
}

const ROUTES = [
    { path: '/home', label: 'Dashboard', iconName: 'grid', factory: createHomeView },
    { path: '/reservations', label: 'Reservations', iconName: 'calendar', factory: createReservationsView },
    { path: '/frontdesk', label: 'Front Desk', iconName: 'user-check', factory: createPlaceholderView('Front Desk', 'Arrivals, departures, and in-house guest operations.') },
    { path: '/billing', label: 'Billing', iconName: 'receipt', factory: createPlaceholderView('Billing', 'Folio management, charges, and payments.') },
    { path: '/reports', label: 'Reports', iconName: 'bar-chart', factory: createPlaceholderView('Reports', 'Operational and financial reports.') },
    { path: '/audit', label: 'Night Audit', iconName: 'moon', factory: createPlaceholderView('Night Audit', 'End-of-day operations and business date roll.') }
];

const app = document.getElementById('app');
let ref = null;
let tabs = [];
let activeTabId = 'main';

// View singletons for the main tab
let homeView = null;
let reservationsView = null;
let frontDeskView = null;
let billingView = null;
let reportsView = null;
let auditView = null;
let mainTabContainer = null;

/* ---------------------------------------------------- routing */

function parseHash() {
    const raw = location.hash.replace(/^#/, '') || '/home';
    const [path, query = ''] = raw.split('?');
    const params = Object.fromEntries(new URLSearchParams(query));
    return { path: path || '/home', params, raw };
}

export function navigate(hash) {
    const raw = hash.replace(/^#/, '') || '/home';
    const [path, query = ''] = raw.split('?');
    const params = Object.fromEntries(new URLSearchParams(query));

    const isMainTabSubPath = ['/home', '/reservations', '/frontdesk', '/billing', '/reports', '/audit'].includes(path);

    if (isMainTabSubPath) {
        if (activeTabId !== 'main') {
            closeTab(activeTabId);
        }

        const mainTab = tabs.find(t => t.id === 'main');
        if (mainTab) {
            mainTab.path = raw;
            mainTab.activeSubPath = path;
            const route = ROUTES.find(r => r.path === path);
            mainTab.label = route ? route.label : 'Dashboard';
            mainTab.iconName = route ? route.iconName : 'grid';
        }
        switchTab('main');
    } else if (path === '/registration' || path === '/reservation-form') {
        let label = 'Check-in';
        if (path === '/reservation-form') {
            label = params.reservation ? 'Modify Reservation' : 'New Reservation';
        } else if (params.room) {
            label = `Check-in (Room ${params.room})`;
        } else if (params.reservation) {
            label = `Check-in (Res)`;
        } else if (params.mode === 'walkin') {
            label = 'Walk-in Check-in';
        } else if (params.mode === 'reservation') {
            label = 'Res Check-in';
        }

        const tabId = `reg_${Date.now()}_${Math.random().toString(36).substr(2, 5)}`;
        let view;
        if (path === '/reservation-form') {
            view = createReservationFormView({ navigate, params });
        } else {
            const route = ROUTES.find((r) => r.path === path);
            view = route ? route.factory({ navigate, params }) : createRegistrationView({ navigate, params });
        }

        const tab = {
            id: tabId,
            label,
            iconName: path === '/reservation-form' ? 'calendar' : 'user',
            path: raw,
            closable: true,
            view,
            element: view.root
        };

        tabs.push(tab);

        const viewContainer = document.getElementById('view-container');
        if (viewContainer) {
            viewContainer.append(view.root);
        }

        if (view.mount) {
            view.mount();
        }

        switchTab(tabId);
    }
}

/* ---------------------------------------------------- tab control */

function switchTab(tabId) {
    activeTabId = tabId;

    const railItems = document.querySelectorAll('.rail__item');
    const activeTab = tabs.find(t => t.id === tabId);
    const activePath = tabId === 'main' ? activeTab.activeSubPath : activeTab.path.split('?')[0];

    railItems.forEach((btn, idx) => {
        const route = ROUTES[idx];
        btn.setAttribute('aria-current', activePath === route.path ? 'page' : 'false');
    });

    tabs.forEach((tab) => {
        if (tab.element) {
            if (tab.id === tabId) {
                tab.element.classList.remove('tab-hidden');
            } else {
                tab.element.classList.add('tab-hidden');
            }
        }
    });

    if (tabId === 'main' && activeTab) {
        homeView.root.classList.add('tab-hidden');
        reservationsView.root.classList.add('tab-hidden');
        frontDeskView.root.classList.add('tab-hidden');
        billingView.root.classList.add('tab-hidden');
        reportsView.root.classList.add('tab-hidden');
        auditView.root.classList.add('tab-hidden');

        if (activeTab.activeSubPath === '/home') homeView.root.classList.remove('tab-hidden');
        else if (activeTab.activeSubPath === '/reservations') reservationsView.root.classList.remove('tab-hidden');
        else if (activeTab.activeSubPath === '/frontdesk') frontDeskView.root.classList.remove('tab-hidden');
        else if (activeTab.activeSubPath === '/billing') billingView.root.classList.remove('tab-hidden');
        else if (activeTab.activeSubPath === '/reports') reportsView.root.classList.remove('tab-hidden');
        else if (activeTab.activeSubPath === '/audit') auditView.root.classList.remove('tab-hidden');
    }

    renderTabBar();

    // Scroll active tab into view
    const activeTabBtn = document.querySelector('.tabbar__item.is-active');
    if (activeTabBtn) {
        activeTabBtn.scrollIntoView({ behavior: 'instant', block: 'nearest', inline: 'nearest' });
    }
}

function closeTab(tabId) {
    const index = tabs.findIndex(t => t.id === tabId);
    if (index === -1) return;

    const tab = tabs[index];
    if (tab.view && tab.view.destroy) {
        tab.view.destroy();
    }
    if (tab.element) {
        tab.element.remove();
    }

    tabs.splice(index, 1);

    if (activeTabId === tabId) {
        const nextActive = tabs[index - 1] || tabs[0];
        switchTab(nextActive.id);
    } else {
        renderTabBar();
    }
}

/* ---------------------------------------------------- chrome */

function buildRail() {
    const rail = el('nav', { class: 'rail', 'aria-label': 'Primary' });

    ROUTES.forEach((r) => {
        rail.append(el('button', {
            class: 'rail__item',
            type: 'button',
            'aria-current': r.path === '/home' ? 'page' : null,
            onclick: () => {
                if (r.path === '/registration') {
                    navigate('#/registration');
                } else {
                    const mainTab = tabs.find(t => t.id === 'main');
                    if (mainTab) {
                        mainTab.activeSubPath = r.path;
                        mainTab.label = r.label;
                        mainTab.iconName = r.iconName;
                    }
                    switchTab('main');
                }
            }
        }, icon(r.iconName, 20), el('span', { text: r.label })));
    });

    rail.append(el('div', { class: 'rail__spacer' }));
    return rail;
}

function buildTopbar() {
    const avatarBtn = el('button', { class: 'who__trigger' },
        el('div', { class: 'who__avatar', text: ref.user.initials }),
        el('div', { class: 'who__info' },
            el('span', { class: 'who__name', text: ref.user.name }),
            el('span', { class: 'who__role', text: ref.user.role })
        ),
        el('span', { class: 'who__chevron' }, icon('chevron-down', 12))
    );

    const dropdown = el('div', { class: 'who__dropdown is-hidden' },
        el('div', { class: 'who__dropdown-header' },
            el('div', { class: 'who__dropdown-avatar', text: ref.user.initials }),
            el('div', {},
                el('div', { class: 'who__dropdown-name', text: ref.user.name }),
                el('div', { class: 'who__dropdown-role', text: ref.user.role })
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

    return el('header', { class: 'topbar' },
        el('div', { class: 'topbar__title', text: ref.property.name }),
        el('div', { class: 'topbar__right' },
            el('div', { class: 'who', style: { position: 'relative' } },
                avatarBtn,
                dropdown
            )
        )
    );
}

function renderTabBar() {
    const tabbar = document.getElementById('tabbar');
    if (!tabbar) return;

    clear(tabbar);

    tabs.forEach((tab) => {
        const isTemp = tab.closable;
        const isActive = tab.id === activeTabId;

        const tabBtn = el('button', {
            type: 'button',
            class: `tabbar__item${isActive ? ' is-active' : ''}`,
            onclick: () => switchTab(tab.id)
        },
            icon(tab.iconName, 14),
            el('span', { text: tab.label })
        );

        if (isTemp) {
            const closeBtn = el('button', {
                type: 'button',
                class: 'tabbar__close',
                title: 'Close tab',
                onclick: (e) => {
                    e.stopPropagation();
                    closeTab(tab.id);
                }
            }, icon('close', 12));
            tabBtn.append(closeBtn);
        }

        tabbar.append(tabBtn);
    });
}

function buildShell() {
    clear(app);

    const rail = buildRail();
    const topbar = buildTopbar();
    const tabbar = el('div', { id: 'tabbar', class: 'tabbar' });

    // Convert vertical scroll wheel movements to horizontal scroll on the tabbar
    tabbar.addEventListener('wheel', (e) => {
        if (e.deltaY !== 0) {
            e.preventDefault();
            tabbar.scrollLeft += e.deltaY;
        }
    });

    const viewContainer = el('div', { id: 'view-container', class: 'view-container' });

    app.append(
        el('div', { class: 'shell' },
            rail,
            el('div', { class: 'main' },
                topbar,
                tabbar,
                viewContainer
            )
        )
    );

    tabs.forEach((tab) => {
        if (tab.element) {
            viewContainer.append(tab.element);
        }
    });
}

/* ---------------------------------------------------- boot */

(async function boot() {
    ref = await getReferenceData();

    const homeRoute = ROUTES.find((r) => r.path === '/home');
    const reservationsRoute = ROUTES.find((r) => r.path === '/reservations');

    homeView = homeRoute.factory({ navigate, params: {} });
    reservationsView = reservationsRoute.factory({ navigate, params: {} });
    frontDeskView = ROUTES.find(r => r.path === '/frontdesk').factory({ navigate, params: {} });
    billingView = ROUTES.find(r => r.path === '/billing').factory({ navigate, params: {} });
    reportsView = ROUTES.find(r => r.path === '/reports').factory({ navigate, params: {} });
    auditView = ROUTES.find(r => r.path === '/audit').factory({ navigate, params: {} });

    mainTabContainer = el('div', { class: 'page' },
        homeView.root,
        reservationsView.root,
        frontDeskView.root,
        billingView.root,
        reportsView.root,
        auditView.root
    );

    tabs = [
        {
            id: 'main',
            label: 'Dashboard',
            iconName: 'grid',
            path: '/home',
            activeSubPath: '/home',
            closable: false,
            view: null,
            element: mainTabContainer
        }
    ];

    buildShell();

    if (homeView.mount) await homeView.mount();
    if (reservationsView.mount) await reservationsView.mount();
    if (frontDeskView.mount) await frontDeskView.mount();
    if (billingView.mount) await billingView.mount();
    if (reportsView.mount) await reportsView.mount();
    if (auditView.mount) await auditView.mount();

    const initial = parseHash();
    const isMainTabSubPath = ['/home', '/reservations', '/frontdesk', '/billing', '/reports', '/audit'].includes(initial.path);

    if (initial.path === '/registration') {
        switchTab('main');
        navigate(location.hash);
    } else if (isMainTabSubPath) {
        const mainTab = tabs[0];
        mainTab.path = initial.raw;
        mainTab.activeSubPath = initial.path;
        const route = ROUTES.find(r => r.path === initial.path);
        mainTab.label = route ? route.label : 'Dashboard';
        mainTab.iconName = route ? route.iconName : 'grid';
        switchTab('main');
    } else {
        switchTab('main');
    }

    if (window.desktop?.onMenu) {
        window.desktop.onMenu((msg) => {
            if (msg.type === 'navigate') navigate(msg.hash);
            else if (msg.type === 'print') window.print();
            else if (msg.type === 'refresh') {
                if (activeTabId === 'main') {
                    const mainTab = tabs.find(t => t.id === 'main');
                    if (mainTab.activeSubPath === '/home' && homeView.refresh) homeView.refresh();
                    else if (mainTab.activeSubPath === '/reservations' && reservationsView.refresh) reservationsView.refresh();
                } else {
                    const activeTab = tabs.find(t => t.id === activeTabId);
                    if (activeTab?.view?.refresh) activeTab.view.refresh();
                }
            }
        });
    }

    document.addEventListener('keydown', (e) => {
        if (e.key === 'F5') {
            e.preventDefault();
            if (activeTabId === 'main') {
                const mainTab = tabs.find(t => t.id === 'main');
                if (mainTab.activeSubPath === '/home' && homeView.refresh) homeView.refresh();
                else if (mainTab.activeSubPath === '/reservations' && reservationsView.refresh) reservationsView.refresh();
            } else {
                const activeTab = tabs.find(t => t.id === activeTabId);
                if (activeTab?.view?.refresh) activeTab.view.refresh();
            }
        }
    });
})();
