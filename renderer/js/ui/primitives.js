/**
 * ui/primitives.js - presentational building blocks.
 *
 * These know how things look, never what they mean. No imports from
 * domain services; anything domain-shaped is passed in.
 */

import { el, icon, clear } from '../core/dom.js';
import { formatMoney } from '../core/money.js';

let seq = 0;
const nextId = () => `ctl${++seq}`;

/**
 * Searchable checkbox multi-select, capped at `maxCount`.
 *
 * Used for room-number assignment: a group of four Deluxe rooms is four
 * ticks in one control, not four separate dropdowns to hunt through. The
 * cap follows the quantity so the two can never disagree.
 */
export function searchableMultiSelect({ options, value = [], placeholder = 'Select…',
  maxCount, onchange, emptyText = 'No rooms available' }) {
  const chosen = new Set(value);
  const trigger = el('button', { type: 'button', class: 'select select--trigger select--multi' });
  const search = el('input', { type: 'text', class: 'input popover__search', placeholder: 'Search…' });
  const list = el('div', { class: 'popover__list' });
  const counter = el('div', { class: 'popover__counter' });
  const panel = el('div', { class: 'popover popover--search is-hidden' }, search, counter, list);
  const wrap = el('div', { class: 'multiselect' }, trigger, panel);

  const normalise = (opt) => (typeof opt === 'string' ? { value: opt, label: opt } : opt);

  const paintTrigger = () => {
    clear(trigger);
    const picked = [...chosen];
    trigger.append(
      picked.length
        ? el('span', { class: 'multiselect__tags' },
          picked.slice(0, 4).map((v) => el('span', { class: 'roomtag', text: v })),
          picked.length > 4 && el('span', { class: 'roomtag roomtag--more', text: `+${picked.length - 4}` }))
        : el('span', { class: 'multiselect__ph', text: placeholder }),
      icon('chevronD', 12));
    if (maxCount) {
      counter.textContent = `${chosen.size} of ${maxCount} selected`;
      counter.classList.toggle('is-complete', chosen.size === maxCount);
    }
  };

  const paintList = (query = '') => {
    clear(list);
    const q = query.trim().toLowerCase();
    const matches = options.map(normalise).filter((o) => o.label.toLowerCase().includes(q));

    if (!matches.length) {
      list.append(el('div', { class: 'popover__empty', text: options.length ? 'No match' : emptyText }));
      return;
    }
    for (const o of matches) {
      const atCap = maxCount && chosen.size >= maxCount && !chosen.has(o.value);
      list.append(el('div', { class: `popover__row${atCap ? ' is-disabled' : ''}` },
        checkbox({
          label: o.label,
          checked: chosen.has(o.value),
          onchange: (on) => {
            if (on && atCap) { paintList(search.value); return; }
            on ? chosen.add(o.value) : chosen.delete(o.value);
            paintTrigger();
            paintList(search.value);
            onchange([...chosen]);
          }
        })));
    }
  };

  trigger.addEventListener('click', (e) => {
    e.stopPropagation();
    const opening = panel.classList.contains('is-hidden');
    document.querySelectorAll('.popover').forEach((p) => p.classList.add('is-hidden'));
    if (!opening) return;
    panel.classList.remove('is-hidden');
    search.value = '';
    paintList('');
    setTimeout(() => search.focus(), 10);
  });
  panel.addEventListener('click', (e) => e.stopPropagation());
  search.addEventListener('input', (e) => paintList(e.target.value));
  const closePanel = () => panel.classList.add('is-hidden');
  search.addEventListener('keydown', (e) => { if (e.key === 'Escape') closePanel(); });

  const outsideClick = () => {
    if (!document.body.contains(wrap)) {
      document.removeEventListener('click', outsideClick);
      return;
    }
    closePanel();
  };
  document.addEventListener('click', outsideClick);

  paintTrigger();
  return wrap;
}

/* ---------------------------------------------------------- buttons */

export function button({ label, kind = 'neutral', iconName, onclick, type = 'button',
  size, disabled, title, block, badge }) {
  return el('button', {
    type, title, disabled,
    class: `btn btn--${kind}${size ? ` btn--${size}` : ''}${block ? ' btn--block' : ''}`,
    onclick
  },
    iconName && icon(iconName, size === 'sm' ? 14 : 16),
    label && el('span', { text: label }),
    badge != null && el('span', { class: 'btn__badge', text: String(badge) }));
}

export const iconButton = ({ iconName, title, onclick, kind = 'quiet', disabled }) =>
  el('button', { type: 'button', class: `iconbtn iconbtn--${kind}`, title, 'aria-label': title, onclick, disabled },
    icon(iconName, 16));

/**
 * Overflow menu for table rows.
 *
 * Six buttons per row is not a choice, it is a wall - labels clip, the row
 * grows past the viewport, and nothing is findable. Two primary actions
 * stay visible; the rest move behind a single control.
 */
export function overflowMenu({ items, label = 'More actions' }) {
  const trigger = el('button', { type: 'button', class: 'btn btn--neutral btn--sm overflow__trigger', title: label, 'aria-label': label, 'aria-haspopup': 'menu' }, el('span', { text: '⋯' }));
  const menu = el('div', { class: 'overflow__menu is-hidden', role: 'menu' });
  const wrap = el('div', { class: 'overflow' }, trigger, menu);

  for (const item of items.filter(Boolean)) {
    menu.append(el('button', {
      type: 'button', role: 'menuitem',
      class: `overflow__item${item.danger ? ' is-danger' : ''}`,
      disabled: item.disabled,
      onclick: () => { menu.classList.add('is-hidden'); item.onclick(); }
    }, item.iconName ? icon(item.iconName, 14) : null, el('span', { text: item.label })));
  }

  const closeAll = () => document.querySelectorAll('.overflow__menu').forEach((m) => m.classList.add('is-hidden'));
  trigger.addEventListener('click', (e) => {
    e.stopPropagation();
    const willOpen = menu.classList.contains('is-hidden');
    closeAll();
    if (!willOpen) return;
    menu.classList.remove('is-hidden');
    // Flip upward when there is no room below, so the last rows stay usable.
    const rect = trigger.getBoundingClientRect();
    menu.classList.toggle('is-up', window.innerHeight - rect.bottom < 200);
  });
  menu.addEventListener('click', (e) => e.stopPropagation());
  document.addEventListener('click', closeAll);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeAll(); });

  return wrap;
}

/* ---------------------------------------------------------- fields */

export function field({ label, required, hint, error, control, span, inline }) {
  const id = control?.id || (control && (control.id = nextId()));
  if (error && control?.classList) control.classList.add('is-invalid');
  return el('div', { class: `field${span ? ` span-${span}` : ''}${inline ? ' field--inline' : ''}` },
    label && el('label', { class: 'field__label', for: id },
      label, required && el('span', { class: 'req', title: 'Required', text: '*' })),
    control,
    error ? el('div', { class: 'field__err', text: error })
      : hint && el('div', { class: 'field__hint', text: hint }));
}

export const input = (props = {}) => el('input', { class: 'input', ...props });
export const textarea = (props = {}) => el('textarea', { class: 'textarea', rows: 3, ...props });

export function select(props = {}, options = [], value) {
  const node = el('select', { class: 'select', ...props });
  for (const opt of options) {
    const o = typeof opt === 'string' ? { value: opt, label: opt } : opt;
    node.append(el('option', { value: o.value, text: o.label }));
  }
  if (value !== undefined && value !== null) node.value = String(value);
  return node;
}

export function checkbox({ label, checked, onchange, id, hint }) {
  const box = el('input', { type: 'checkbox', id: id || nextId(), checked: !!checked });
  if (onchange) box.addEventListener('change', () => onchange(box.checked));
  return el('label', { class: 'check', for: box.id },
    box,
    el('span', {}, el('span', { text: label }), hint && el('small', { text: hint })));
}

export function radioGroup({ name, options, value, onchange }) {
  const wrap = el('div', { class: 'radiogroup' });
  options.forEach((opt) => {
    const o = typeof opt === 'string' ? { value: opt, label: opt } : opt;
    const id = nextId();
    const radio = el('input', { type: 'radio', name, id, value: o.value, checked: o.value === value });
    radio.addEventListener('change', () => onchange(o.value));
    wrap.append(el('label', { class: 'radio', for: id }, radio,
      el('span', {}, el('span', { text: o.label }), o.hint && el('small', { text: o.hint }))));
  });
  return wrap;
}

export function segmented(options, value, onchange) {
  const wrap = el('div', { class: 'seg', role: 'group' });
  options.forEach((opt) => {
    const o = typeof opt === 'string' ? { value: opt, label: opt } : opt;
    const b = el('button', {
      type: 'button', text: o.label, 'aria-pressed': String(o.value === value),
      onclick: () => {
        [...wrap.children].forEach((c) => c.setAttribute('aria-pressed', 'false'));
        b.setAttribute('aria-pressed', 'true');
        onchange(o.value);
      }
    });
    wrap.append(b);
  });
  return wrap;
}

export function tagPicker(options, selected, onchange) {
  const chosen = new Set(selected || []);
  const wrap = el('div', { class: 'tags' });
  options.forEach((name) => {
    const b = el('button', {
      type: 'button', class: 'tag', text: name, 'aria-pressed': String(chosen.has(name)),
      onclick: () => {
        chosen.has(name) ? chosen.delete(name) : chosen.add(name);
        b.setAttribute('aria-pressed', String(chosen.has(name)));
        onchange([...chosen]);
      }
    });
    wrap.append(b);
  });
  return wrap;
}

/**
 * Inclusion picker - the standard list plus anything this property adds.
 *
 * Custom entries behave exactly like standard ones: same chip, same toggle.
 * The only difference is a remove control, because a typo should be
 * deletable while "Breakfast" should not. Everything selected - standard or
 * custom - lives in one array, so callers never care which is which.
 *
 * The add form is hidden behind a button. A permanently visible text box
 * invites the agent to type a duplicate of a chip that is already on screen.
 */
export function inclusionPicker({ options, value = [], onchange, addLabel = 'Add Inclusion' }) {
  const standard = [...options];
  const chosen = new Set(value);

  const chipHost = el('div', { class: 'tags' });
  const formHost = el('div', { class: 'inclusion__form is-hidden' });
  const wrap = el('div', { class: 'inclusion' }, chipHost, formHost);

  /** Custom = selected but not in the property's standard list. */
  const customs = () => [...chosen].filter((v) => !standard.includes(v));
  const commit = () => onchange([...chosen]);

  const nameInput = input({ placeholder: 'e.g. Airport lounge access', maxLength: '60' });
  const errorLine = el('div', { class: 'field__err is-hidden' });

  function showError(message) {
    errorLine.textContent = message;
    errorLine.classList.remove('is-hidden');
    nameInput.classList.add('is-invalid');
  }
  function clearError() {
    errorLine.classList.add('is-hidden');
    nameInput.classList.remove('is-invalid');
  }

  function addCustom() {
    const name = nameInput.value.trim().replace(/\s+/g, ' ');
    if (!name) return showError('Enter a name for the inclusion');
    if (name.length < 2) return showError('That is too short to be meaningful');

    const clash = [...standard, ...chosen].find((v) => v.toLowerCase() === name.toLowerCase());
    if (clash) {
      // Already offered - select it rather than creating a near-duplicate.
      chosen.add(clash);
      nameInput.value = '';
      clearError();
      closeForm();
      paint();
      commit();
      return;
    }

    chosen.add(name);
    nameInput.value = '';
    clearError();
    closeForm();
    paint();
    commit();
  }

  function openForm() {
    formHost.classList.remove('is-hidden');
    clearError();
    nameInput.focus();
  }
  function closeForm() {
    formHost.classList.add('is-hidden');
    nameInput.value = '';
    clearError();
  }

  nameInput.addEventListener('input', clearError);
  nameInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); addCustom(); }
    if (e.key === 'Escape') { e.preventDefault(); closeForm(); }
  });

  formHost.append(
    el('div', { class: 'inclusion__formrow' },
      nameInput,
      button({ label: 'Add', kind: 'primary', size: 'sm', onclick: addCustom }),
      button({ label: 'Cancel', kind: 'neutral', size: 'sm', onclick: closeForm })),
    errorLine);

  function chip(name, isCustom) {
    const on = chosen.has(name);
    const node = el('span', { class: `tag${isCustom ? ' tag--custom' : ''}`, 'aria-pressed': String(on) });

    node.append(el('button', {
      type: 'button', class: 'tag__label', text: name,
      'aria-pressed': String(on),
      onclick: () => {
        chosen.has(name) ? chosen.delete(name) : chosen.add(name);
        paint();
        commit();
      }
    }));

    if (isCustom) {
      node.append(el('button', {
        type: 'button', class: 'tag__remove', text: '×',
        title: `Remove ${name}`, 'aria-label': `Remove ${name}`,
        onclick: () => { chosen.delete(name); paint(); commit(); }
      }));
    }
    return node;
  }

  function paint() {
    clear(chipHost);
    standard.forEach((name) => chipHost.append(chip(name, false)));
    customs().forEach((name) => chipHost.append(chip(name, true)));
    chipHost.append(el('button', {
      type: 'button', class: 'tag tag--add', onclick: openForm
    }, icon('plus', 12), el('span', { text: addLabel })));
  }

  paint();
  return wrap;
}

/** Checkbox dropdown used by the reservations filter bar. */
export function multiSelect({ options, value = [], placeholder = 'All', onchange }) {
  const chosen = new Set(value);
  const trigger = el('button', { type: 'button', class: 'select select--trigger' });
  const panel = el('div', { class: 'popover is-hidden' });
  const wrap = el('div', { class: 'multiselect' }, trigger, panel);

  const paint = () => {
    clear(trigger);
    trigger.append(
      el('span', { text: chosen.size === 0 ? placeholder : `${chosen.size} selected` }),
      icon('chevronD', 12));
  };

  options.forEach((opt) => {
    const o = typeof opt === 'string' ? { value: opt, label: opt } : opt;
    panel.append(el('div', { class: 'popover__row' },
      checkbox({
        label: o.label, checked: chosen.has(o.value),
        onchange: (on) => {
          on ? chosen.add(o.value) : chosen.delete(o.value);
          paint();
          onchange([...chosen]);
        }
      })));
  });

  trigger.addEventListener('click', (e) => { e.stopPropagation(); panel.classList.toggle('is-hidden'); });
  panel.addEventListener('click', (e) => e.stopPropagation());
  document.addEventListener('click', () => panel.classList.add('is-hidden'));

  paint();
  wrap.clearSelection = () => {
    chosen.clear();
    panel.querySelectorAll('input[type=checkbox]').forEach((i) => { i.checked = false; });
    paint();
  };
  return wrap;
}

/* ---------------------------------------------------------- display */

export const money = (paisa, opts = {}) =>
  el('span', {
    class: `money${paisa < 0 ? ' money--credit' : ''}${opts.strong ? ' money--strong' : ''}`,
    text: formatMoney(paisa, opts)
  });

/** Status chip - colour PLUS a two-letter code, never colour alone. */
export const statusChip = (status, { withLabel = false } = {}) =>
  el('span', { class: 'schip', 'data-tone': status.tone, title: status.label },
    el('span', { class: 'schip__code', text: status.code }),
    withLabel && el('span', { class: 'schip__label', text: status.label }));

export const flagChip = (flag) =>
  el('span', { class: 'flag', 'data-tone': flag.tone, title: flag.label, text: flag.code });

const RESERVATION_TONE = {
  'In-House': 'ok', Confirmed: 'info', 'Confirmation Pending': 'warn',
  Cancelled: 'muted', 'No Show': 'danger', 'Checked Out': 'muted'
};

export const reservationStatus = (status) =>
  el('span', { class: 'status', 'data-tone': RESERVATION_TONE[status] || 'info' },
    el('span', { class: 'status__dot' }), el('span', { text: status }));

export const kpi = ({ label, value, note, tone }) =>
  el('div', { class: 'kpi' },
    el('div', { class: 'kpi__label', text: label }),
    el('div', { class: 'kpi__value', 'data-tone': tone || 'ink', text: String(value) }),
    note && el('div', { class: 'kpi__note', text: note }));

export const kpiStrip = (items) => el('div', { class: 'kpis' }, items.map(kpi));

export const callout = (tone, ...content) =>
  el('div', { class: 'callout', 'data-tone': tone },
    icon(tone === 'warn' ? 'warn' : tone === 'ok' ? 'check' : tone === 'danger' ? 'warn' : 'info', 17),
    el('div', { class: 'callout__body' }, ...content));

export const emptyState = (title, note, action) =>
  el('div', { class: 'empty' },
    el('h3', { text: title }),
    note && el('p', { text: note }),
    action);

export const skeleton = (height = 40, count = 1) =>
  el('div', { class: 'skeleton-stack' },
    Array.from({ length: count }, () => el('div', { class: 'skeleton', style: { height: `${height}px` } })));

export const defList = (pairs) =>
  el('dl', { class: 'deflist' },
    pairs.filter(Boolean).map(([term, value, tone]) =>
      el('div', {},
        el('dt', { text: term }),
        el('dd', { 'data-tone': tone || null },
          value instanceof Node ? value : el('span', { text: value ?? '-' })))));

export const card = ({ title, actions, body, footer, tone }) =>
  el('section', { class: 'card', 'data-tone': tone || null },
    (title || actions) && el('div', { class: 'card__head' },
      title && el('h3', { class: 'card__title', text: title }),
      actions && el('div', { class: 'card__actions' }, actions)),
    body && el('div', { class: 'card__body' }, body),
    footer && el('div', { class: 'card__foot' }, footer));

export const sectionTitle = (text, note, isError = false) =>
  el('div', { class: 'sectiontitle' },
    el('span', { text }),
    note && el('small', { class: isError ? 'is-error' : null, text: note }));

export const summaryRow = (label, value, modifier = '') =>
  el('div', { class: `sumrow ${modifier}` },
    el('span', { class: 'sumrow__label', text: label }),
    el('span', { class: 'sumrow__value' }, value instanceof Node ? value : el('span', { text: value })));
