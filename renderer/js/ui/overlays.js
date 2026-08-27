/**
 * ui/overlays.js — DataTable, Modal, Drawer, Toast, ConfirmDialog.
 *
 * One implementation each, used everywhere. Views describe columns and
 * actions; none of them hand-roll a <table> or a dialog.
 */

import { el, clear, icon, render } from '../core/dom.js';
import { formatMoney } from '../core/money.js';
import { button, emptyState, skeleton } from './primitives.js';

/* ================================================================== */
/* DataTable                                                           */
/* ================================================================== */

/**
 * @param {object} cfg
 * @param {{key:string,label:string,sortable?:boolean,align?:string,
 *          money?:boolean,width?:string,render?:(row:any)=>any}[]} cfg.columns
 * @param {any[]} cfg.rows
 * @param {(row:any)=>any} [cfg.actions]
 * @param {{key:string,dir:'asc'|'desc'}} [cfg.sort]
 * @param {(sort:object)=>void} [cfg.onSort]
 * @param {(row:any)=>void} [cfg.onRowClick]
 */
export function dataTable(cfg) {
  const {
    columns, rows, actions, sort, onSort, onRowClick,
    loading = false, empty, dense = false, rowKey = (r, i) => r.id ?? i
  } = cfg;

  if (loading) return el('div', { class: 'tablewrap' }, skeleton(38, 8));
  if (!rows.length) return el('div', { class: 'tablewrap' }, empty || emptyState('Nothing to show'));

  const head = el('thead', {}, el('tr', {},
    columns.map((col) =>
      el('th', {
        scope: 'col',
        class: col.align === 'right' ? 'is-right' : null,
        style: col.width ? { width: col.width } : null,
        'aria-sort': sort?.key === col.key ? (sort.dir === 'asc' ? 'ascending' : 'descending') : null
      },
        col.sortable && onSort
          ? el('button', {
              type: 'button', class: 'th-sort',
              onclick: () => onSort(
                sort?.key === col.key
                  ? { key: col.key, dir: sort.dir === 'asc' ? 'desc' : 'asc' }
                  : { key: col.key, dir: 'asc' })
            },
              el('span', { text: col.label }),
              el('span', { class: 'th-sort__ind', text: sort?.key === col.key ? (sort.dir === 'asc' ? '▲' : '▼') : '⇅' }))
          : el('span', { text: col.label }))),
    actions && el('th', { scope: 'col', class: 'is-right', text: 'Actions' })));

  const body = el('tbody', {}, rows.map((row, i) =>
    el('tr', {
      class: onRowClick ? 'is-clickable' : null,
      dataset: { key: String(rowKey(row, i)) },
      onclick: onRowClick ? (e) => { if (!e.target.closest('button,a,input')) onRowClick(row); } : null
    },
      columns.map((col) => {
        const raw = row[col.key];
        const content = col.render
          ? col.render(row)
          : col.money
            ? (raw == null ? '—' : formatMoney(raw))
            : (raw ?? '—');
        return el('td', {
          class: [col.align === 'right' ? 'is-right' : '', col.money ? 'is-num' : '', col.mono ? 'is-mono' : ''].filter(Boolean).join(' ') || null
        }, content instanceof Node ? content : String(content));
      }),
      actions && el('td', { class: 'is-right' }, el('div', { class: 'rowactions' }, actions(row))))));

  return el('div', { class: `tablewrap${dense ? ' tablewrap--dense' : ''}` },
    el('table', { class: 'table' }, head, body));
}

/** Sort a list by a column descriptor. */
export function sortRows(rows, sort, columns) {
  if (!sort) return rows;
  const col = columns.find((c) => c.key === sort.key);
  const mul = sort.dir === 'asc' ? 1 : -1;
  return [...rows].sort((a, b) => {
    const x = col?.sortValue ? col.sortValue(a) : a[sort.key];
    const y = col?.sortValue ? col.sortValue(b) : b[sort.key];
    if (typeof x === 'number' && typeof y === 'number') return (x - y) * mul;
    return String(x ?? '').localeCompare(String(y ?? '')) * mul;
  });
}

/* ================================================================== */
/* Toast                                                               */
/* ================================================================== */

let toastHost = null;
function ensureToastHost() {
  if (!toastHost) {
    toastHost = el('div', { class: 'toasts', role: 'status', 'aria-live': 'polite' });
    document.body.append(toastHost);
  }
  return toastHost;
}

export function toast(message, tone = 'info', ms = 3400) {
  const host = ensureToastHost();
  const node = el('div', { class: 'toast', 'data-tone': tone },
    icon(tone === 'danger' ? 'warn' : tone === 'ok' ? 'check' : 'info', 17),
    el('span', { text: message }));
  host.append(node);
  const remove = () => { node.classList.add('is-leaving'); setTimeout(() => node.remove(), 180); };
  const timer = setTimeout(remove, ms);
  node.addEventListener('click', () => { clearTimeout(timer); remove(); });
  return remove;
}

/** Show a Result from a service uniformly. */
export function toastResult(result, successMessage) {
  if (result?.ok) { if (successMessage) toast(successMessage, 'ok'); return true; }
  toast(result?.error?.message || 'Something went wrong', 'danger', 5200);
  return false;
}

/* ================================================================== */
/* Modal                                                               */
/* ================================================================== */

let openModals = 0;

/**
 * @param {object} cfg
 * @param {string} cfg.title
 * @param {string} [cfg.subtitle]
 * @param {Node} cfg.body
 * @param {(ctx)=>Node[]} [cfg.actions]  receives { close }
 * @param {'sm'|'md'|'lg'|'xl'} [cfg.size]
 */
export function modal(cfg) {
  const scrim = el('div', { class: 'scrim is-open' });
  const bodyWrap = el('div', { class: 'modal__body' }, cfg.body);
  const footer = el('div', { class: 'modal__foot' });

  const panel = el('div', {
    class: `modal modal--${cfg.size || 'md'}`, role: 'dialog',
    'aria-modal': 'true', 'aria-label': cfg.title, tabindex: '-1'
  },
    el('div', { class: 'modal__head' },
      el('div', {},
        el('h2', { class: 'modal__title', text: cfg.title }),
        cfg.subtitle && el('div', { class: 'modal__sub', text: cfg.subtitle })),
      el('button', { class: 'modal__close', 'aria-label': 'Close', onclick: () => close() }, icon('close', 18))),
    bodyWrap, footer);

  const host = el('div', { class: 'modal-host' }, scrim, panel);

  function close() {
    host.remove();
    document.removeEventListener('keydown', onKey);
    openModals = Math.max(0, openModals - 1);
    if (!openModals) document.body.classList.remove('is-modal-open');
    cfg.onClose?.();
  }

  function onKey(e) {
    if (e.key === 'Escape') { e.stopPropagation(); close(); }
    if (e.key === 'Tab') trapFocus(e, panel);
  }

  const ctx = {
    close,
    setBody: (node) => render(bodyWrap, node),
    setActions: (nodes) => render(footer, nodes),
    setBusy: (busy) => panel.classList.toggle('is-busy', busy)
  };

  if (cfg.actions) render(footer, cfg.actions(ctx));
  scrim.addEventListener('click', () => { if (cfg.dismissible !== false) close(); });
  document.addEventListener('keydown', onKey);

  document.body.append(host);
  document.body.classList.add('is-modal-open');
  openModals++;

  requestAnimationFrame(() => {
    const target = panel.querySelector('input,select,textarea,button:not(.modal__close)');
    (target || panel).focus();
  });

  return ctx;
}

function trapFocus(e, panel) {
  const focusable = panel.querySelectorAll(
    'a[href],button:not([disabled]),textarea:not([disabled]),input:not([disabled]),select:not([disabled]),[tabindex]:not([tabindex="-1"])'
  );
  if (!focusable.length) return;
  const first = focusable[0];
  const last = focusable[focusable.length - 1];
  if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
  else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
}

/** Confirmation dialog returning a promise. */
export function confirmDialog({ title, message, confirmLabel = 'Confirm', tone = 'primary',
                               requireReason = false, reasonLabel = 'Reason', danger = false }) {
  return new Promise((resolve) => {
    let reason = '';
    /* The dialog must settle EXACTLY once. `close()` fires onClose, so a
       naive `close(); resolve(value)` lets onClose resolve null first and
       the caller silently does nothing — which disabled every confirm-gated
       action in the app. Settle first, then close. */
    let settled = false;
    const settle = (value) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };

    const reasonInput = el('textarea', {
      class: 'textarea', rows: 2, placeholder: 'Required',
      oninput: (e) => { reason = e.target.value; e.target.classList.remove('is-invalid'); }
    });

    const ctx = modal({
      title,
      size: 'sm',
      body: el('div', { class: 'stack' },
        el('p', { class: 'muted-text', text: message }),
        requireReason && el('div', { class: 'field' },
          el('label', { class: 'field__label', text: reasonLabel }), reasonInput)),
      actions: () => [
        button({ label: 'Cancel', kind: 'neutral', onclick: () => { settle(null); ctx.close(); } }),
        button({
          label: confirmLabel, kind: danger ? 'danger' : tone,
          onclick: () => {
            if (requireReason && !reason.trim()) {
              reasonInput.classList.add('is-invalid');
              reasonInput.focus();
              return;
            }
            settle({ reason: reason.trim() });
            ctx.close();
          }
        })
      ],
      onClose: () => settle(null)
    });
  });
}

/* ================================================================== */
/* Drawer                                                              */
/* ================================================================== */

export function createDrawer() {
  const scrim = el('div', { class: 'scrim' });
  const title = el('h2', { class: 'drawer__title' });
  const sub = el('div', { class: 'drawer__sub' });
  const body = el('div', { class: 'drawer__body' });
  const foot = el('div', { class: 'drawer__foot' });

  const panel = el('aside', { class: 'drawer', role: 'dialog', 'aria-label': 'Details', tabindex: '-1' },
    el('div', { class: 'drawer__head' },
      el('div', { class: 'drawer__heading' }, title, sub),
      el('button', { class: 'drawer__close', 'aria-label': 'Close panel', onclick: () => close() }, icon('close', 18))),
    body, foot);

  const close = () => { panel.classList.remove('is-open'); scrim.classList.remove('is-open'); };

  scrim.addEventListener('click', close);
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && panel.classList.contains('is-open')) close();
  });

  return {
    nodes: [scrim, panel],
    open({ title: t, subtitle, content, actions = [] }) {
      title.textContent = t;
      sub.textContent = subtitle || '';
      render(body, content);
      render(foot, actions);
      panel.classList.add('is-open');
      scrim.classList.add('is-open');
      panel.focus();
    },
    close,
    isOpen: () => panel.classList.contains('is-open')
  };
}
