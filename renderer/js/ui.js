/* ============================================================
   Shared UI primitives.
   Small, dependency-free building blocks used by all views.
   ============================================================ */

import { el, icon, clear } from './utils.js';

/* ---------------------------------------------------- status model */
export const STATUS = {
    OC: { code: 'OC', label: 'Occupied', varName: 'oc' },
    AR: { code: 'AR', label: 'Arriving today', varName: 'ar' },
    IN: { code: 'IN', label: 'Checked in today', varName: 'in' },
    DP: { code: 'DP', label: 'Due out today', varName: 'dp' },
    VC: { code: 'VC', label: 'Vacant clean', varName: 'vc' },
    VD: { code: 'VD', label: 'Vacant dirty', varName: 'vd' },
    OS: { code: 'OS', label: 'Out of Service', varName: 'os' },
    HU: { code: 'HU', label: 'House use', varName: 'hu' },
    DN: { code: 'DN', label: 'Do not disturb', varName: 'dn' }
};

export function resolveStatus(room, todayIso) {
    if (room.occupancy === 'OUT_OF_SERVICE') return STATUS.OS;
    if (room.occupancy === 'HOUSE_USE') return STATUS.HU;
    if (room.housekeeping === 'DND') return STATUS.DN;
    if (room.occupancy === 'OCCUPIED') {
        if (room.guest?.departure === todayIso) return STATUS.DP;
        if (room.guest?.arrival === todayIso) return STATUS.IN;
        return STATUS.OC;
    }
    return room.housekeeping === 'DIRTY' ? STATUS.VD : STATUS.VC;
}

export const statusVars = (status) => ({
    '--st': `var(--st-${status.varName})`,
    '--bg': `var(--st-${status.varName}-bg)`
});

/* ---------------------------------------------------- fields */

let fieldSeq = 0;
const nextId = () => `f${++fieldSeq}`;

export function field({ label, required, hint, error, control, span }) {
    const id = control.id || (control.id = nextId());
    return el(
        'div',
        { class: `field${span ? ` span-${span}` : ''}` },
        label &&
        el('label', { class: 'field__label', for: id },
            label,
            required && el('span', { class: 'req', text: '*', title: 'Required' })
        ),
        control,
        hint && el('div', { class: 'field__hint', text: hint }),
        error && el('div', { class: 'field__err', text: error })
    );
}

export const input = (props = {}) => el('input', { class: 'input', ...props });

export const textarea = (props = {}) => el('textarea', { class: 'textarea', ...props });

export function select(props = {}, options = [], value) {
    const s = el('select', { class: 'select', ...props });
    for (const opt of options) {
        const o = typeof opt === 'string' ? { value: opt, label: opt } : opt;
        s.append(el('option', { value: o.value, text: o.label, selected: String(o.value) === String(value) }));
    }
    if (value !== undefined) s.value = value;
    return s;
}

export function checkbox({ label, checked, onchange, id }) {
    const box = el('input', { type: 'checkbox', id: id || nextId(), checked: !!checked });
    if (onchange) box.addEventListener('change', () => onchange(box.checked));
    return el('label', { class: 'check', for: box.id }, box, el('span', { text: label }));
}

export function segmented(options, value, onchange) {
    const wrap = el('div', { class: 'seg', role: 'group' });
    options.forEach((opt) => {
        const o = typeof opt === 'string' ? { value: opt, label: opt } : opt;
        const b = el('button', {
            type: 'button',
            text: o.label,
            'aria-pressed': String(o.value === value),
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
            type: 'button', class: 'tag', text: name,
            'aria-pressed': String(chosen.has(name)),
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
 * Lightweight multi-select rendered as a native <select multiple>-free
 * dropdown of checkboxes. Kept simple deliberately: it is used only in
 * the reservations filter bar.
 */
export function multiSelect({ options, value = [], placeholder = 'All selected', onchange }) {
    const chosen = new Set(value);
    const btn = el('button', { type: 'button', class: 'select', style: { textAlign: 'left' } });
    const panel = el('div', {
        class: 'card',
        style: {
            position: 'absolute', zIndex: '20', marginTop: '4px', padding: '8px',
            maxHeight: '244px', overflow: 'auto', minWidth: '100%', display: 'none',
            boxShadow: 'var(--sh-3)'
        }
    });
    const wrap = el('div', { style: { position: 'relative' } }, btn, panel);

    const label = () => (chosen.size === 0 ? placeholder : `${chosen.size} selected`);
    const paint = () => { btn.textContent = label(); };

    options.forEach((opt) => {
        const o = typeof opt === 'string' ? { value: opt, label: opt } : opt;
        panel.append(
            el('div', { style: { padding: '4px 6px' } },
                checkbox({
                    label: o.label,
                    checked: chosen.has(o.value),
                    onchange: (on) => {
                        on ? chosen.add(o.value) : chosen.delete(o.value);
                        paint();
                        onchange([...chosen]);
                    }
                })
            )
        );
    });

    btn.addEventListener('click', (e) => {
        e.stopPropagation();
        panel.style.display = panel.style.display === 'none' ? 'block' : 'none';
    });
    document.addEventListener('click', () => { panel.style.display = 'none'; });
    panel.addEventListener('click', (e) => e.stopPropagation());

    paint();
    wrap.reset = () => { chosen.clear(); paint(); panel.querySelectorAll('input').forEach((i) => (i.checked = false)); };
    return wrap;
}

export function searchableMultiSelect({ options, value = [], placeholder = 'Select...', maxCount, onchange }) {
    const chosen = new Set(value);
    const btn = el('button', { 
        type: 'button', class: 'select', 
        style: { textAlign: 'left', minHeight: '34px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } 
    });
    const panel = el('div', {
        class: 'card',
        style: {
            position: 'absolute', zIndex: '20', top: '100%', left: '0', minWidth: '100%', marginTop: '4px', padding: '8px',
            maxHeight: '260px', overflow: 'hidden', display: 'none', flexDirection: 'column',
            boxShadow: 'var(--sh-3)'
        }
    });
    const wrap = el('div', { style: { position: 'relative' } }, btn, panel);

    const label = () => (chosen.size === 0 ? placeholder : [...chosen].join(', '));
    
    const searchInp = el('input', { type: 'text', class: 'input input--sm', placeholder: 'Search...', style: { marginBottom: '8px' } });
    const listWrap = el('div', { style: { overflowY: 'auto', flex: '1', display: 'grid', gap: '2px' } });
    panel.append(searchInp, listWrap);

    const renderList = (query = '') => {
        clear(listWrap);
        const q = query.toLowerCase();
        options.filter(o => {
            const labelStr = typeof o === 'string' ? o : o.label;
            return labelStr.toLowerCase().includes(q);
        }).forEach(opt => {
            const o = typeof opt === 'string' ? { value: opt, label: opt } : opt;
            listWrap.append(
                el('div', { style: { padding: '4px 6px' } },
                    checkbox({
                        label: o.label,
                        checked: chosen.has(o.value),
                        onchange: (on) => {
                            if (on && maxCount && chosen.size >= maxCount) {
                                toast(`Cannot select more than ${maxCount} rooms.`, 'err');
                                renderList(searchInp.value);
                                return;
                            }
                            on ? chosen.add(o.value) : chosen.delete(o.value);
                            btn.textContent = label();
                            onchange([...chosen]);
                        }
                    })
                )
            );
        });
    };

    btn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (panel.style.display === 'none') {
            panel.style.display = 'flex';
            renderList('');
            searchInp.value = '';
            setTimeout(() => searchInp.focus(), 10);
        } else {
            panel.style.display = 'none';
        }
    });
    document.addEventListener('click', () => { panel.style.display = 'none'; });
    panel.addEventListener('click', (e) => e.stopPropagation());
    searchInp.addEventListener('input', (e) => renderList(e.target.value));

    btn.textContent = label();
    
    wrap.reset = () => { chosen.clear(); btn.textContent = label(); };
    return wrap;
}

/* ---------------------------------------------------- buttons */

export function button({ label, kind = 'neutral', iconName, onclick, type = 'button', size, disabled, title }) {
    return el(
        'button',
        {
            type, title, disabled,
            class: `btn btn--${kind}${size === 'sm' ? ' btn--sm' : ''}`,
            onclick
        },
        iconName && icon(iconName),
        el('span', { text: label })
    );
}

/* ---------------------------------------------------- callout */

export const callout = (kind, ...content) =>
    el('div', { class: `callout callout--${kind}` },
        icon(kind === 'warn' ? 'warn' : kind === 'ok' ? 'check' : 'info'),
        el('div', {}, ...content));

/* ---------------------------------------------------- toast */

const toastHost = el('div', { class: 'toasts', role: 'status', 'aria-live': 'polite' });
document.addEventListener('DOMContentLoaded', () => document.body.append(toastHost));

export function toast(message, kind = '', ms = 3200) {
    const node = el('div', { class: `toast${kind ? ` toast--${kind}` : ''}` },
        icon(kind === 'err' ? 'warn' : 'check', 17),
        el('span', { text: message }));
    toastHost.append(node);
    setTimeout(() => {
        node.style.opacity = '0';
        node.style.transition = 'opacity 160ms';
        setTimeout(() => node.remove(), 180);
    }, ms);
}

/* ---------------------------------------------------- drawer */

export function createDrawer() {
    const scrim = el('div', { class: 'scrim' });
    const body = el('div', { class: 'drawer__body' });
    const foot = el('div', { class: 'drawer__foot' });
    const title = el('h2', { class: 'drawer__title' });
    const sub = el('div', { class: 'drawer__sub' });

    const closeBtn = el('button', { class: 'drawer__close', 'aria-label': 'Close panel' }, icon('close', 18));
    const panel = el('aside', { class: 'drawer', role: 'dialog', 'aria-modal': 'false', tabindex: '-1' },
        el('div', { class: 'drawer__head' }, el('div', {}, title, sub), closeBtn),
        body, foot);

    const close = () => {
        panel.classList.remove('is-open');
        scrim.classList.remove('is-open');
    };
    closeBtn.addEventListener('click', close);
    scrim.addEventListener('click', close);
    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && panel.classList.contains('is-open')) close();
    });

    return {
        scrim, panel,
        open({ title: t, subtitle, content, actions = [] }) {
            title.textContent = t;
            sub.textContent = subtitle || '';
            clear(body).append(content);
            clear(foot).append(...actions);
            panel.classList.add('is-open');
            scrim.classList.add('is-open');
            panel.focus();
        },
        close,
        isOpen: () => panel.classList.contains('is-open')
    };
}

/* ---------------------------------------------------- misc */

export const defList = (pairs) =>
    el('dl', { class: 'deflist' },
        pairs.filter(Boolean).map(([k, v, danger]) =>
            el('div', {}, el('dt', { text: k }), el('dd', { class: danger ? 'is-danger' : '', text: v ?? '—' }))));

export const emptyState = (title, note) =>
    el('div', { class: 'empty' }, el('h3', { text: title }), el('p', { text: note || '' }));

export const statusPill = (status) => {
    const map = {
        'In-House': 'inhouse', Confirmed: 'confirmed', 'Confirmation Pending': 'pending',
        Cancelled: 'cancelled', 'No Show': 'noshow', 'Checked Out': 'departed'
    };
    return el('span', { class: `status status--${map[status] || 'confirmed'}`, text: status });
};
