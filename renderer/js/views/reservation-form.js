import {
    el, clear, icon, formatBDT, formatDate, toPaisa, nightsBetween,
    todayISO, addDays, uid
} from '../utils.js';
import {
    field, input, textarea, select, checkbox, segmented, tagPicker,
    button, callout, toast, searchableMultiSelect
} from '../ui.js';
import { getReferenceData, getReservation, getAvailableRooms, createReservation } from '../api.js';

const EXTRA_BED_PAISA = toPaisa(1500);

export function createReservationFormView({ navigate, params }) {
    const root = el('div', { class: 'page' });
    const body = el('div', { class: 'page__body' });

    let ref = null;
    let vacantRooms = [];
    let sourceReservation = null;
    let submitting = false;

    /* Generated ONCE when the form opens — never per attempt. A double
       submit on a slow link must not create two stays. */
    const idempotencyKey = uid('idem');

    const model = {
        // guest
        fullName: '', gender: 'Male', mobile: '', email: 'N/A', country: 'Bangladesh',
        occupation: '', companyName: 'N/A', address: 'N/A', nid: 'N/A',
        visaNo: '', placeOfIssue: '', dateOfIssue: '', expiryDate: '',
        purpose: 'Tourism', comingFrom: 'N/A',
        guestType: 'Walk-In', travelAgency: false, agencyName: '',
        // stay
        checkInDate: todayISO(), checkInTime: '14:00',
        checkOutDate: addDays(todayISO(), 1), checkOutTime: '12:00',
        pax: 1, child: 0, extraBed: 0,
        packageId: 'none', inclusions: [],
        roomGroups: [{ id: uid(), roomTypeId: '', qty: 1, roomNumbers: [], ratePaisa: 0, extraBeds: 0 }],
        // payment
        advancePaisa: 0, advanceMethod: null, advanceRef: null, advanceDate: null,
        paymentNowPaisa: 0, paymentMethod: 'Cash', walletName: 'bKash',
        servicePct: 10, vatPct: 15,
        remarks: '',
        reservationId: null
    };

    const errors = {};

    /* ---------------------------------------------- money engine */

    function totals() {
        const nights = Math.max(1, nightsBetween(model.checkInDate, model.checkOutDate));

        let roomCount = 0;
        let roomTotal = 0;
        let extraBedTotal = 0;

        model.roomGroups.forEach(group => {
            roomCount += group.qty;
            roomTotal += group.qty * group.ratePaisa * nights;
            extraBedTotal += group.extraBeds * EXTRA_BED_PAISA * nights;
        });

        const net = roomTotal + extraBedTotal;

        const service = Math.round((net * Number(model.servicePct || 0)) / 100);
        const vat = Math.round((net * Number(model.vatPct || 0)) / 100);
        const grandTotal = net + service + vat;

        const paid = Number(model.advancePaisa || 0) + Number(model.paymentNowPaisa || 0);

        return {
            nights, roomCount,
            roomTotal, extraBedTotal, net, service, vat,
            grandTotalPaisa: grandTotal,
            advancePaisa: Number(model.advancePaisa || 0),
            paymentNowPaisa: Number(model.paymentNowPaisa || 0),
            paidPaisa: paid,
            balancePaisa: grandTotal - paid
        };
    }

    /* ---------------------------------------------- section: guest */

    function guestSection() {
        const isForeign = model.country && model.country !== 'Bangladesh';

        const grid = el('div', { class: 'fgrid' });

        grid.append(
            field({
                label: 'Full Name', required: true, span: 2, error: errors.fullName,
                control: input({
                    value: model.fullName, placeholder: 'As printed on the ID',
                    class: `input${errors.fullName ? ' is-invalid' : ''}`,
                    oninput: (e) => { model.fullName = e.target.value; delete errors.fullName; }
                })
            }),
            field({
                label: 'Gender', control: select({ onchange: (e) => (model.gender = e.target.value) },
                    [{ value: '', label: 'Select…' }, 'Male', 'Female', 'Other'], model.gender)
            }),
            field({
                label: 'Mobile', required: true, error: errors.mobile,
                control: input({
                    value: model.mobile, placeholder: '01XXXXXXXXX', inputMode: 'tel',
                    class: `input${errors.mobile ? ' is-invalid' : ''}`,
                    oninput: (e) => { model.mobile = e.target.value; delete errors.mobile; }
                })
            }),
            field({ label: 'E-mail', span: 2, control: input({ type: 'email', value: model.email, placeholder: 'guest@example.com', oninput: (e) => (model.email = e.target.value) }) }),
            field({
                label: 'Country',
                control: select({ onchange: (e) => { model.country = e.target.value; paint(); } }, ref.countries, model.country)
            }),
            field({
                label: 'Occupation', control: select({ onchange: (e) => (model.occupation = e.target.value) },
                    [{ value: '', label: 'Select…' }, ...ref.occupations], model.occupation)
            }),
            field({ label: 'Company Name', span: 2, control: input({ value: model.companyName, oninput: (e) => (model.companyName = e.target.value) }) }),
            field({ label: 'Address', span: 2, control: input({ value: model.address, placeholder: 'City, district', oninput: (e) => (model.address = e.target.value) }) }),
            field({
                label: 'NID / Passport', required: true, error: errors.nid,
                control: input({
                    value: model.nid, class: `input${errors.nid ? ' is-invalid' : ''}`,
                    oninput: (e) => { model.nid = e.target.value; delete errors.nid; }
                })
            }),
            field({ label: 'Purpose of Visit', control: select({ onchange: (e) => (model.purpose = e.target.value) }, ref.purposes, model.purpose) }),
            field({ label: 'Coming From', control: input({ value: model.comingFrom, placeholder: 'City travelled from', oninput: (e) => (model.comingFrom = e.target.value) }) }),
            field({
                label: 'Type of Guest', span: 2,
                control: segmented(
                    [{ value: 'Walk-In', label: 'Walk-in' }, { value: 'Reservation', label: 'Reservation' }],
                    model.guestType,
                    (v) => { model.guestType = v; }
                )
            })
        );

        // Progressive disclosure: travel-document block only for foreign nationals.
        if (isForeign) {
            grid.append(
                el('div', { class: 'span-4' },
                    callout('info', el('b', { text: 'Foreign national. ' }),
                        'Visa details are required for foreigner')),
                field({ label: 'Visa No', control: input({ value: model.visaNo, oninput: (e) => (model.visaNo = e.target.value) }) }),
                field({ label: 'Place of Issue', control: input({ value: model.placeOfIssue, oninput: (e) => (model.placeOfIssue = e.target.value) }) }),
                field({ label: 'Date of Issue', control: input({ type: 'date', value: model.dateOfIssue, onchange: (e) => (model.dateOfIssue = e.target.value) }) }),
                field({ label: 'Expiry Date', control: input({ type: 'date', value: model.expiryDate, onchange: (e) => (model.expiryDate = e.target.value) }) })
            );
        }

        const agencyToggle = el('div', { class: 'span-2', style: { display: 'flex', alignItems: 'flex-end', paddingBottom: '7px' } },
            checkbox({
                label: 'Booked through a travel agency',
                checked: model.travelAgency,
                onchange: (on) => { model.travelAgency = on; paint(); }
            }));
        grid.append(agencyToggle);

        if (model.travelAgency) {
            grid.append(field({
                label: 'Agency name', span: 2,
                control: input({ value: model.agencyName, placeholder: 'e.g. Sunrise Tours', oninput: (e) => (model.agencyName = e.target.value) })
            }));
        }

        return card('Guest Information', grid);
    }

    /* ---------------------------------------------- section: stay */

    function staySection() {
        const t = totals();
        const grid = el('div', { class: 'fgrid' });

        grid.append(
            field({
                label: 'Check-in Date', required: true,
                control: input({ type: 'date', value: model.checkInDate, onchange: (e) => { model.checkInDate = e.target.value; if (model.checkOutDate <= model.checkInDate) model.checkOutDate = addDays(model.checkInDate, 1); paint(); } })
            }),
            field({ label: 'Check-in Time', control: input({ type: 'time', value: model.checkInTime, onchange: (e) => (model.checkInTime = e.target.value) }) }),
            field({
                label: 'Check-out Date', required: true, error: errors.checkOutDate,
                control: input({
                    type: 'date', value: model.checkOutDate,
                    class: `input${errors.checkOutDate ? ' is-invalid' : ''}`,
                    onchange: (e) => { model.checkOutDate = e.target.value; delete errors.checkOutDate; paint(); }
                })
            }),
            field({ label: 'Check-out Time', control: input({ type: 'time', value: model.checkOutTime, onchange: (e) => (model.checkOutTime = e.target.value) }) }),

            field({ label: 'No of Nights', hint: 'Calculated', control: input({ value: String(t.nights), readOnly: true }) }),
            field({ label: 'PAX (adults)', control: input({ type: 'number', min: '1', max: '20', value: String(model.pax), onchange: (e) => { model.pax = Math.max(1, Number(e.target.value) || 1); paint(); } }) }),
            field({ label: 'Child', control: input({ type: 'number', min: '0', max: '10', value: String(model.child), onchange: (e) => { model.child = Math.max(0, Number(e.target.value) || 0); paint(); } }) }),
            field({
                label: 'Package', span: 1,
                control: select({ onchange: (e) => (model.packageId = e.target.value) },
                    ref.packages.map((p) => ({ value: p.id, label: p.name })), model.packageId)
            })
        );

        const roomList = el('div', { class: 'room-assignment-table', style: { width: '100%', overflow: 'visible', marginBottom: 'var(--s-3)' } });

        const thead = el('div', { style: { display: 'grid', gridTemplateColumns: '1.5fr 70px 2.5fr 120px 90px 120px 40px', gap: '8px', paddingBottom: '8px', borderBottom: '1px solid var(--c-line-strong)', fontWeight: '600', fontSize: 'var(--fs-sm)' } },
            el('span', { text: 'Room Type' }),
            el('span', { text: 'Qty', title: 'Number of rooms of this type' }),
            el('span', { text: 'Room Number(s)' }),
            el('span', { text: 'Rate/Night', style: { textAlign: 'right' } }),
            el('span', { text: 'Extra Bed', style: { textAlign: 'center' } }),
            el('span', { text: 'Subtotal', style: { textAlign: 'right' } }),
            el('span', { text: '' })
        );
        roomList.append(thead);

        const tbody = el('div', { style: { display: 'grid', gap: '8px', paddingTop: '8px' } });
        roomList.append(tbody);

        model.roomGroups.forEach((group, idx) => {
            const typeSel = select(
                {
                    onchange: (e) => {
                        group.roomTypeId = e.target.value;
                        group.roomNumbers = [];
                        const type = ref.roomTypes.find(t => t.id === group.roomTypeId);
                        if (type) group.ratePaisa = type.rackPaisa;
                        paint();
                    },
                    style: { width: '100%', padding: '6px' }
                },
                [{ value: '', label: 'Select type…' }, ...ref.roomTypes.map((x) => ({ value: x.id, label: x.name }))],
                group.roomTypeId
            );

            const qtyInp = input({ type: 'number', min: '1', max: '50', value: String(group.qty), style: { padding: '6px' }, onchange: (e) => { group.qty = Math.max(1, Number(e.target.value) || 1); paint(); } });

            const taken = new Set(model.roomGroups.flatMap((g, i) => i !== idx ? g.roomNumbers : []));
            const options = vacantRooms
                .filter((r) => (!group.roomTypeId || r.roomTypeId === group.roomTypeId) && !taken.has(r.number))
                .map((r) => r.number);

            const roomNumbersPicker = searchableMultiSelect({
                options,
                value: group.roomNumbers,
                maxCount: group.qty,
                placeholder: 'Select room(s)',
                onchange: (v) => {
                    group.roomNumbers = v;
                }
            });

            const rateInp = input({ value: (group.ratePaisa / 100).toFixed(2), inputMode: 'decimal', style: { padding: '6px', textAlign: 'right' }, onchange: (e) => { group.ratePaisa = toPaisa(e.target.value); paint(); } });

            const ebInp = input({ type: 'number', min: '0', max: '5', value: String(group.extraBeds), style: { padding: '6px', textAlign: 'center' }, onchange: (e) => { group.extraBeds = Math.max(0, Number(e.target.value) || 0); paint(); } });

            const subtotal = (group.ratePaisa * group.qty + (group.extraBeds * EXTRA_BED_PAISA)) * t.nights;

            tbody.append(
                el('div', { style: { display: 'grid', gridTemplateColumns: '1.5fr 70px 2.5fr 120px 90px 120px 40px', gap: '8px', alignItems: 'start' } },
                    typeSel,
                    qtyInp,
                    roomNumbersPicker,
                    rateInp,
                    ebInp,
                    el('div', { style: { padding: '8px 0', textAlign: 'right', fontWeight: '500' }, text: formatBDT(subtotal) }),
                    el('button', {
                        type: 'button', class: 'iconbtn', title: 'Remove this row',
                        disabled: model.roomGroups.length === 1,
                        style: { marginTop: '4px' },
                        onclick: () => { model.roomGroups.splice(idx, 1); paint(); }
                    }, icon('trash', 15))
                )
            );
        });

        roomList.append(
            el('div', { style: { marginTop: '16px' } },
                button({
                    label: 'Add Room', kind: 'ghost', iconName: 'plus', size: 'sm',
                    onclick: () => {
                        model.roomGroups.push({ id: uid(), roomTypeId: '', qty: 1, roomNumbers: [], ratePaisa: 0, extraBeds: 0 });
                        paint();
                    }
                }))
        );

        const remarks = field({
            label: 'Remarks', span: 4,
            control: textarea({ value: model.remarks, placeholder: 'Anything guest requests or preference', oninput: (e) => (model.remarks = e.target.value) })
        });

        const customInputWrap = el('div', { style: { display: 'none', marginTop: 'var(--s-2)' } });
        const customInput = input({
            placeholder: 'Add custom inclusion (comma separated) and press Enter',
            onchange: (e) => {
                if (e.target.value.trim()) {
                    const newItems = e.target.value.split(',').map(s => s.trim()).filter(Boolean);
                    newItems.forEach(item => {
                        if (!ref.inclusions.includes(item)) ref.inclusions.push(item);
                        if (!model.inclusions.includes(item)) model.inclusions.push(item);
                    });
                    e.target.value = '';
                    customInputWrap.style.display = 'none';
                    paint();
                }
            }
        });
        customInputWrap.append(customInput);

        const tagsWrap = tagPicker(ref.inclusions, model.inclusions, (v) => { model.inclusions = v; });

        tagsWrap.append(
            el('button', {
                type: 'button', class: 'tag', style: { borderStyle: 'dashed', background: 'transparent', display: 'inline-flex', alignItems: 'center', gap: '4px' }, title: 'Add custom inclusion',
                onclick: () => {
                    customInputWrap.style.display = customInputWrap.style.display === 'none' ? 'block' : 'none';
                    if (customInputWrap.style.display === 'block') customInput.focus();
                }
            }, icon('plus', 14), el('span', { text: 'Add custom' }))
        );

        const inclusions = el('div', {},
            tagsWrap,
            customInputWrap
        );

        return card('Stay Information', grid,
            subhead('Rooms', errors.rooms), roomList,
            el('div', { class: 'fgrid' }, remarks),
            subhead('Inclusions'), inclusions);
    }

    /* ---------------------------------------------- section: payment */

    function paymentSection() {
        const grid = el('div', { class: 'fgrid' });

        grid.append(
            field({
                label: 'Service Charge %',
                control: input({ type: 'number', min: '0', max: '100', step: '0.5', value: String(model.servicePct), onchange: (e) => { model.servicePct = Number(e.target.value) || 0; paint(); } })
            }),
            field({
                label: 'VAT %', hint: 'Charged on net',
                control: input({ type: 'number', min: '0', max: '100', step: '0.5', value: String(model.vatPct), onchange: (e) => { model.vatPct = Number(e.target.value) || 0; paint(); } })
            }),
            field({
                label: 'Payment now',
                control: input({
                    value: (model.paymentNowPaisa / 100).toFixed(2), inputMode: 'decimal',
                    onchange: (e) => { model.paymentNowPaisa = toPaisa(e.target.value); paint(); }
                })
            }),
            field({
                label: 'Method',
                control: select({ onchange: (e) => { model.paymentMethod = e.target.value; paint(); } }, ref.paymentMethods, model.paymentMethod)
            })
        );

        return card('Payment', grid);
    }



    /* ---------------------------------------------- side panel */

    function advanceCard() {
        const t = totals();
        if (!t.advancePaisa) {
            return el('div', { class: 'card' },
                el('div', { class: 'card__head' }, el('h3', { class: 'card__title', text: 'Advance' })),
                el('div', { class: 'card__body', style: { color: 'var(--c-muted)', fontSize: 'var(--fs-sm)' } },
                    'No advance on file.'));
        }
        return el('div', { class: 'advance' },
            el('div', { class: 'advance__label', text: 'Advance Paid' }),
            el('div', { class: 'advance__amt', text: formatBDT(t.advancePaisa) }),
            model.advanceDate && el('div', { class: 'advance__meta', style: { opacity: '.8' }, text: `Received ${formatDate(model.advanceDate)}` })
        );
    }

    function overviewCard() {
        const t = totals();
        const row = (label, value, cls = '') =>
            el('div', { class: `sumrow ${cls}` }, el('span', { text: label }), el('span', { text: value }));

        const breakdownTable = el('div', { style: { display: 'grid', gap: '8px', marginBottom: 'var(--s-4)', fontSize: 'var(--fs-sm)' } },
            el('div', { style: { display: 'grid', gridTemplateColumns: '2fr 1fr 2fr 2fr', fontWeight: '600', paddingBottom: '6px', borderBottom: '1px solid var(--c-line-strong)' } },
                el('span', { text: 'Room Type' }),
                el('span', { text: 'Qty', style: { textAlign: 'center' } }),
                el('span', { text: 'Rate/Night', style: { textAlign: 'right' } }),
                el('span', { text: 'Subtotal', style: { textAlign: 'right' } })
            ),
            ...model.roomGroups.map(group => {
                const type = ref.roomTypes.find(type => type.id === group.roomTypeId);
                const typeName = type ? type.name : 'Unassigned';
                const rate = group.ratePaisa;
                const roomNightsTotal = (rate * group.qty + (group.extraBeds * EXTRA_BED_PAISA)) * t.nights;
                return el('div', { style: { display: 'grid', gridTemplateColumns: '2fr 1fr 2fr 2fr', color: 'var(--c-ink-2)' } },
                    el('span', { text: typeName }),
                    el('span', { text: String(group.qty), style: { textAlign: 'center' } }),
                    el('span', { text: formatBDT(rate), style: { textAlign: 'right' } }),
                    el('span', { text: formatBDT(roomNightsTotal), style: { textAlign: 'right' } })
                );
            })
        );

        const bodyEl = el('div', { class: 'card__body' },
            breakdownTable,
            row('Sub-total (incl. Extra Beds)', formatBDT(t.net), 'sumrow--rule'),
            row(`VAT ${model.vatPct}%`, formatBDT(t.vat), 'sumrow--muted'),
            row(`Service charge ${model.servicePct}%`, formatBDT(t.service), 'sumrow--muted'),
            row('Grand total', formatBDT(t.grandTotalPaisa), 'sumrow--rule sumrow--total'),
            t.advancePaisa ? row('Advance paid', `− ${formatBDT(t.advancePaisa)}`, 'sumrow--paid') : null,
            t.paymentNowPaisa ? row(`Paid now (${model.paymentMethod})`, `− ${formatBDT(t.paymentNowPaisa)}`, 'sumrow--paid') : null,
            row(t.balancePaisa > 0 ? 'Due Balance' : 'Refund Amount',
                formatBDT(Math.abs(t.balancePaisa)), 'sumrow--rule sumrow--due')
        );

        return el('div', { class: 'card' },
            el('div', { class: 'card__head' },
                el('h3', { class: 'card__title', text: 'Payment overview' })),
            bodyEl);
    }

    /* ---------------------------------------------- helpers */

    const subhead = (label, err) =>
        el('div', { style: { margin: 'var(--s-4) 0 var(--s-2)', display: 'flex', gap: '10px', alignItems: 'baseline' } },
            el('div', { class: 'card__title', text: label }),
            err && el('span', { class: 'field__err', text: err }));

    const card = (title, ...content) =>
        el('section', { class: 'card' },
            el('div', { class: 'card__head' }, el('h2', { class: 'card__title', text: title })),
            el('div', { class: 'card__body' }, ...content));

    /* ---------------------------------------------- validation + submit */

    function validate() {
        Object.keys(errors).forEach((k) => delete errors[k]);
        if (!model.fullName.trim()) errors.fullName = 'Required';
        if (!model.mobile.trim()) errors.mobile = 'Required';
        if (!model.nid.trim()) errors.nid = 'Required';
        if (nightsBetween(model.checkInDate, model.checkOutDate) < 1) errors.checkOutDate = 'Must be after check-in';
        if (!model.roomGroups.some((g) => g.roomNumbers.length > 0)) errors.rooms = 'Assign at least one room';
        return Object.keys(errors).length === 0;
    }

    async function submit() {
        if (submitting) return;
        if (!validate()) {
            paint();
            toast('Please complete the highlighted fields', 'err');
            const firstInvalid = root.querySelector('.is-invalid');
            if (firstInvalid) firstInvalid.focus({ preventScroll: false });
            return;
        }

        submitting = true;
        paint();

        // Map roomGroups back to flat rooms array for the API
        const flatRooms = [];
        model.roomGroups.forEach(group => {
            const count = Math.max(group.qty, group.roomNumbers.length || 1);
            for (let i = 0; i < count; i++) {
                flatRooms.push({
                    roomTypeId: group.roomTypeId,
                    roomNumber: group.roomNumbers[i] || '',
                    ratePaisa: group.ratePaisa
                });
            }
        });

        // Set global offerPaisa/rackPaisa on the flat totals just to keep API backwards compatible for now
        const finalTotals = totals();
        if (flatRooms.length > 0) {
            finalTotals.offerPaisa = flatRooms[0].ratePaisa;
            finalTotals.rackPaisa = flatRooms[0].ratePaisa;
        }

        try {
            const res = await createReservation({ ...model, rooms: flatRooms, totals: finalTotals });
            toast(`Reservation ${res.reservationNo} created successfully.`, 'ok', 4200);
            navigate('#/reservations');
        } catch (err) {
            toast(err.message || 'Reservation failed', 'err', 5000);
            submitting = false;
            paint();
        }
    }

    /* ---------------------------------------------- paint */

    function paint() {
        clear(body);
        if (!ref) {
            body.append(el('div', { class: 'skeleton', style: { height: '420px' } }));
            return;
        }

        const isReadonly = params.readonly;
        const t = totals();

        // Set titles
        const titleText = isReadonly ? 'View Reservation' : (params.reservation ? 'Modify Reservation' : 'Create New Reservation');
        document.title = `${titleText} - NinStack PMS`;
        const titleEl = root.querySelector('.page__title');
        if (titleEl) titleEl.textContent = titleText;

        const banner = sourceReservation
            ? callout('ok',
                el('b', { text: `Pre-filled from reservation ${sourceReservation.reservationNo}. ` }),
                `Booked ${formatDate(sourceReservation.dateBooked)} via ${sourceReservation.source}. `,
                sourceReservation.advancePaisa ? `Advance of ${formatBDT(sourceReservation.advancePaisa)} is carried into the payment overview.` : 'No advance was taken.')
            : callout('info',
                el('b', { text: 'Walk-in registration. ' }),
                'Nothing to pre-fill. Only the three starred fields block submission — everything else can follow.');

        const closeAction = () => {
            if (window.history.length > 2) window.history.back();
            else navigate('#/reservations');
        };

        clear(headerActions).append(
            button({ label: isReadonly ? 'Close' : 'Cancel', kind: 'neutral', onclick: closeAction }),
            !isReadonly ? button({
                label: submitting ? 'Saving…' : 'Save Reservation (Ctrl+Enter)',
                kind: 'success', iconName: 'check', disabled: submitting, onclick: submit
            }) : ''
        );

        body.append(
            el('div', { style: { marginBottom: 'var(--s-4)' } }, banner),
            el('div', { class: 'reg' },
                el('div', { class: 'reg__main' },
                    guestSection(), staySection(), paymentSection()
                ),
                el('aside', { class: 'reg__side' }, advanceCard(), overviewCard())
            )
        );
    }

    /* ---------------------------------------------- prefill */

    function prefillFromReservation(r) {
        sourceReservation = r;
        Object.assign(model, {
            reservationId: r.id,
            fullName: `${r.firstName} ${r.lastName}`.trim(),
            gender: r.gender || '',
            mobile: r.mobile || '',
            email: r.email || '',
            country: r.country || 'Bangladesh',
            occupation: r.occupation || '',
            companyName: r.companyName || '',
            address: r.address || '',
            nid: r.nid || '',
            purpose: r.purpose || 'Tourism',
            comingFrom: r.comingFrom || '',
            guestType: 'Reservation',
            travelAgency: !!r.travelAgency,
            agencyName: r.agencyName || '',
            checkInDate: r.checkIn,
            checkOutDate: r.checkOut,
            pax: r.pax || 1,
            child: r.child || 0,
            extraBed: r.extraBed || 0,
            packageId: r.packageId || 'none',
            inclusions: r.inclusions || [],
            rackPaisa: r.rackPaisa || 0,
            discountPct: r.discountPct || 0,
            offerPaisa: r.offerPaisa || r.rackPaisa || 0,
            advancePaisa: r.advancePaisa || 0,
            advanceMethod: r.advanceMethod,
            advanceRef: r.advanceRef,
            advanceDate: r.advanceDate,
            remarks: r.remarks || ''
        });

        const count = Math.max(1, r.roomCount || 1);
        model.rooms = Array.from({ length: count }, (_, i) => ({
            roomTypeId: r.roomTypeId || '',
            roomNumber: r.roomNumbers?.[i] || ''
        }));
    }

    /* ---------------------------------------------- keyboard */

    const onKeydown = (e) => {
        if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); submit(); }
    };

    const headerActions = el('div', { class: 'page__actions' });

    const head = el('div', { class: 'page__head' },
        el('div', {},
            el('h1', { class: 'page__title', text: 'Create / Modify Reservation' }),
            el('p', { class: 'page__desc', text: 'Create a new booking or edit an existing one.' })
        ),
        headerActions
    );

    root.append(head, body);

    return {
        root,
        async mount() {
            ref = await getReferenceData();
            model.servicePct = ref.property.serviceChargePct;
            model.vatPct = ref.property.vatPct;
            vacantRooms = await getAvailableRooms();

            if (params.reservation) {
                const r = await getReservation(params.reservation);
                if (r) {
                    prefillFromReservation(r);
                    // A reserved room may not be in the vacant list; keep it selectable.
                    for (const row of model.rooms) {
                        if (row.roomNumber && !vacantRooms.some((v) => v.number === row.roomNumber)) {
                            vacantRooms.push({ number: row.roomNumber, floor: row.roomNumber[0], roomTypeId: row.roomTypeId });
                        }
                    }
                } else {
                    toast('Reservation not found — starting a walk-in registration', 'err');
                }
            }

            if (params.room) {
                const room = vacantRooms.find((r) => r.number === params.room);
                if (room) {
                    model.rooms = [{ roomTypeId: room.roomTypeId, roomNumber: room.number }];
                    const type = ref.roomTypes.find((t) => t.id === room.roomTypeId);
                    if (type) { model.rackPaisa = type.rackPaisa; applyDiscount(); }
                }
            }

            if (!model.rackPaisa && ref.roomTypes.length) {
                model.rackPaisa = 0;
            }

            document.addEventListener('keydown', onKeydown);
            paint();
        },
        destroy() { document.removeEventListener('keydown', onKeydown); }
    };
}
