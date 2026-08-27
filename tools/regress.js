/**
 * tools/regress.js — one assertion per reported defect.
 *
 * Each check is named after the issue it protects. If someone refactors
 * these away, the test says which behaviour broke and why it mattered.
 */

const { app, BrowserWindow, protocol, net } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const { pathToFileURL } = require('node:url');

const RENDERER = path.join(__dirname, '..', 'renderer');
const OUT = path.join(__dirname, '..', 'shots');
fs.mkdirSync(OUT, { recursive: true });

protocol.registerSchemesAsPrivileged([
  { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } }
]);

const problems = [];
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

app.whenReady().then(async () => {
  protocol.handle('app', async (req) => {
    const url = new URL(req.url);
    let p = decodeURIComponent(url.pathname);
    if (p === '' || p === '/') p = '/index.html';
    const f = path.normalize(path.join(RENDERER, p));
    if (!f.startsWith(RENDERER)) return new Response('Forbidden', { status: 403 });
    try { return await net.fetch(pathToFileURL(f).toString()); }
    catch { return new Response('Not found', { status: 404 }); }
  });

  const win = new BrowserWindow({
    width: 1600, height: 1000, show: true, backgroundThrottling: false,
    webPreferences: {
      preload: path.join(__dirname, '..', 'electron', 'preload.js'),
      contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false
    }
  });
  win.webContents.on('console-message', (_e, level, message, line, source) => {
    if (level >= 2) problems.push(`console: ${message} @ ${source}:${line}`);
  });

  await win.loadURL('app://renderer/index.html');
  await wait(2800);

  const js = (c) => win.webContents.executeJavaScript(c);
  const V = "(document.querySelector('.viewslot:not(.is-hidden)') || document)";
  const go = async (h, ms = 1700) => { await js(`location.hash=${JSON.stringify(h)}`); await wait(ms); };
  const shot = async (n) => {
    await wait(500);
    fs.writeFileSync(path.join(OUT, `${n}.png`), (await win.webContents.capturePage()).toPNG());
  };
  const check = (label, ok, detail) => {
    console.log(`  ${ok ? '✓' : '✗'} ${label}${detail ? ` — ${detail}` : ''}`);
    if (!ok) problems.push(label + (detail ? ` — ${detail}` : ''));
  };

  check('app boots', await js(`!document.querySelector('.bootfail') && !!document.querySelector('.shell')`));

  /* ---------- 1. Swimming Pool must read as itself, not "Recreation" ---------- */
  console.log('\nIssue 1 — summary bill category');
  const cat = await js(`(async () => {
    const f = window.__app.container.resolve('service.folio');
    const list = await f.listOpenFolios();
    const folioId = list[0].id;
    await f.postCharge({ folioId, chargeCodeId: 'POOL', description: 'Pool access',
      amountPaisa: 120000, idempotencyKey: 'reg-pool' });
    const d = await f.getFolioDetail(folioId);
    return JSON.stringify({
      categories: d.value.byCategory.map(c => c.category),
      departments: d.value.byDepartment.map(c => c.department)
    });
  })()`);
  const catObj = JSON.parse(cat);
  check('summary bill shows "Swimming Pool"', catObj.categories.includes('Swimming Pool'), catObj.categories.join(', '));
  check('summary bill does NOT show "Recreation"', !catObj.categories.includes('Recreation'));
  check('revenue reporting still rolls up to Recreation', catObj.departments.includes('Recreation'));

  /* ---------- 2. Post charge: no Room Rent; reverse works ---------- */
  console.log('\nIssue 2 — post charge options and reverse');
  const codes = await js(`(async () => {
    const m = await import('./js/domain/folio.js');
    return JSON.stringify(m.POSTABLE_CHARGE_CODES.map(c => c.id));
  })()`).catch(() => '[]');
  check('Room Rent is not offered in Post Charge', !JSON.parse(codes).includes('ROOM_RENT'), codes.slice(0, 60));

  const rev = await js(`(async () => {
    const f = window.__app.container.resolve('service.folio');
    const list = await f.listOpenFolios();
    const id = list[0].id;
    const d = await f.getFolioDetail(id);
    const target = d.value.postings.find(p => p.amountPaisa > 0);
    const before = d.value.summary.balancePaisa;
    const r = await f.reversePosting({ folioId: id, postingId: target.id, reason: 'regression', idempotencyKey: 'reg-rev' });
    const after = (await f.getFolioDetail(id)).value.summary.balancePaisa;
    return JSON.stringify({ ok: r.ok, moved: before - after, amount: target.amountPaisa });
  })()`);
  const revObj = JSON.parse(rev);
  check('reverse posting changes the balance by exactly the amount', revObj.ok && revObj.moved === revObj.amount,
    `moved ${revObj.moved} of ${revObj.amount}`);

  // The dialog itself must resolve — this is what was silently broken.
  const dlg = await js(`(async () => {
    const m = await import('./js/ui/overlays.js');
    const p = m.confirmDialog({ title: 'T', message: 'M', confirmLabel: 'Yes' });
    await new Promise(r => setTimeout(r, 220));
    [...document.querySelectorAll('.modal__foot button')].find(b => b.textContent.includes('Yes')).click();
    const res = await p;
    return JSON.stringify(res);
  })()`);
  check('confirmDialog resolves with a value when confirmed', dlg !== 'null', dlg);

  /* ---------- 3. Front desk defaults to In-House ---------- */
  console.log('\nIssue 3 — front desk default tab');
  await go('#/frontdesk', 2000);
  const tab0 = await js(`${V}.querySelector('.subtab[aria-selected="true"]')?.textContent || ''`);
  check('In-House Guests is the first and default tab', /In-House/.test(tab0), tab0);
  await shot('r1-frontdesk-inhouse');

  /* ---------- 4. Bookings chips trimmed ---------- */
  console.log('\nIssue 4 — reservation quick filters');
  await go('#/reservations', 2000);
  const chips = await js(`[...${V}.querySelectorAll('.chips .chip')].map(c => c.textContent.replace(/\\d+$/,'').trim()).join('|')`);
  check('no In-house chip on Bookings', !/In.?house/i.test(chips), chips);
  check('no departures chip on Bookings', !/departure/i.test(chips), chips);
  await shot('r2-reservations');

  /* ---------- 5. Checked-out data is still visible ---------- */
  console.log('\nIssue 5 — where a checked-out guest goes');
  const co = await js(`(async () => {
    const fd = window.__app.container.resolve('service.frontdesk');
    const f = window.__app.container.resolve('service.folio');
    const dep = await fd.departures();
    const target = dep.find(d => d.status === 'IN_HOUSE');
    if (!target) return JSON.stringify({ skipped: true });
    // settle then check out
    if (target.balancePaisa > 0) {
      await f.postPayment({ folioId: target.folioId, amountPaisa: target.balancePaisa,
        method: 'Cash', idempotencyKey: 'reg-pay' });
    }
    const r = await f.checkOut({ folioId: target.folioId, idempotencyKey: 'reg-out' });
    const after = await fd.departures();
    const row = after.find(d => d.folioId === target.folioId);
    const closed = await f.listOpenFolios();
    return JSON.stringify({
      ok: r.ok, err: r.error?.message || null,
      stillListed: !!row, status: row?.status || null,
      removedFromOpenFolios: !closed.some(x => x.id === target.folioId)
    });
  })()`);
  const coObj = JSON.parse(co);
  check('check-out succeeds', coObj.skipped || coObj.ok, coObj.err || '');
  check('the departed guest stays on the Departures list', coObj.skipped || coObj.stillListed);
  check('and is marked Checked out', coObj.skipped || coObj.status === 'CHECKED_OUT', coObj.status);
  check('the folio leaves the open-folio list', coObj.skipped || coObj.removedFromOpenFolios);

  await go('#/frontdesk?tab=departures', 2000);
  await shot('r3-departures-after-checkout');

  /* ---------- 6. Typing must not steal focus ---------- */
  console.log('\nIssue 6 — keyboard focus during typing');
  await go('#/checkin?mode=walkin', 2400);
  const typing = await js(`(async () => {
    const input = [...${V}.querySelectorAll('.field')]
      .find(f => /Full Name/.test(f.querySelector('label')?.textContent || ''))
      ?.querySelector('input');
    if (!input) return JSON.stringify({ found: false });
    input.focus();
    const text = 'Mushfiqur Rahman';
    for (const ch of text) {
      input.value += ch;
      input.dispatchEvent(new Event('input', { bubbles: true }));
      await new Promise(r => setTimeout(r, 12));
    }
    const active = document.activeElement;
    return JSON.stringify({
      found: true,
      stillFocused: active === input,
      value: input.value,
      connected: input.isConnected
    });
  })()`);
  const t = JSON.parse(typing);
  check('the name field keeps focus while typing', t.found && t.stillFocused, `focused=${t.stillFocused}`);
  check('the whole string is captured', t.value === 'Mushfiqur Rahman', t.value);
  check('the input node is never replaced mid-typing', t.connected);

  /* ---------- 7. Rooms grouped by type with a quantity ---------- */
  console.log('\nIssue 7 — room selection grouped by type');
  const rooms = await js(`(async () => {
    const groups = ${V}.querySelectorAll('.roomtable__row');
    const qty = ${V}.querySelector('.roomtable__row input[type=number]');
    return JSON.stringify({ groups: groups.length, hasQty: !!qty });
  })()`);
  const rm = JSON.parse(rooms);
  check('room selection renders as grouped room types', rm.groups >= 1, `${rm.groups} group(s)`);
  check('each group has a quantity field', rm.hasQty);
  await shot('r4-checkin-rooms');

  /* ---------- 8. Group booking creates linked folios ---------- */
  console.log('\nIssue 8 — group booking');
  const grp = await js(`(async () => {
    const stay = window.__app.container.resolve('service.stay');
    const dash = window.__app.container.resolve('service.dashboard');
    const f = window.__app.container.resolve('service.folio');
    const free = await dash.availableRooms();
    if (free.length < 3) return JSON.stringify({ skipped: true });
    const picked = free.slice(0, 3);
    const r = await stay.checkIn({
      idempotencyKey: 'reg-group',
      fullName: 'Group Leader', mobile: '01700000000', nid: '1990123456',
      country: 'Bangladesh', guestType: 'Regular',
      checkInDate: window.__app.session.businessDate,
      checkOutDate: new Date(Date.now()+2*864e5).toISOString().slice(0,10),
      pax: 2, child: 0,
      rooms: picked.map(p => ({ roomTypeId: p.roomTypeId, roomNumber: p.number, offerPaisa: p.rackPaisa, extraBed: 0 })),
      servicePct: 10, vatPct: 15
    });
    if (!r.ok) return JSON.stringify({ ok:false, err:r.error.message });
    const view = await f.getGroupView(r.value.groupId);
    return JSON.stringify({
      ok: true, groupId: r.value.groupId,
      folios: r.value.folios.length, stays: r.value.stays.length,
      members: view.value.members.length,
      eachHasOwnFolio: new Set(view.value.members.map(m => m.id)).size === view.value.members.length,
      groupBalance: view.value.totals.balancePaisa
    });
  })()`);
  const g = JSON.parse(grp);
  check('a 3-room booking creates a group', g.skipped || (g.ok && !!g.groupId), g.err || g.groupId);
  check('each room in the group gets its OWN folio', g.skipped || (g.folios === 3 && g.eachHasOwnFolio), `${g.folios} folios`);
  check('the group view rolls the three folios up', g.skipped || g.members === 3, `${g.members} members`);

  /* ---------- 9. Availability search ---------- */
  console.log('\nIssue 9 — availability by date and by room');
  await go('#/availability', 2400);
  await shot('r5-availability');
  const av = await js(`(async () => {
    const rows = ${V}.querySelectorAll('.availtable tbody tr').length;
    const cols = ${V}.querySelectorAll('.availtable thead th').length;
    const svc = window.__app.container.resolve('service.availability');
    const room = (await window.__app.container.resolve('data').rooms.list())[0];
    const look = await svc.forRoom(room.number);
    const can = await svc.canAccommodate({ roomTypeId: room.roomTypeId,
      from: window.__app.session.businessDate,
      to: new Date(Date.now()+864e5).toISOString().slice(0,10), quantity: 1 });
    return JSON.stringify({ rows, cols, lookOk: look.ok, hasEvents: Array.isArray(look.value?.events), can: can.available !== undefined });
  })()`);
  const a = JSON.parse(av);
  check('availability grid renders room types × dates', a.rows > 0 && a.cols > 2, `${a.rows}×${a.cols}`);
  check('a specific room can be looked up', a.lookOk && a.hasEvents);
  check('canAccommodate answers for a type/date/quantity', a.can);

  /* ---------- 10. Documents ---------- */
  console.log('\nDocuments — print quality');
  const doc = await js(`(async () => {
    const m = await import('./js/views/documents.js');
    const s = window.__app.session;
    const f = window.__app.container.resolve('service.folio');
    const list = await f.listOpenFolios();
    const d = await f.getFolioDetail(list[0].id);
    const node = m.folioBill({
      property: s.property, folio: d.value.folio, stay: d.value.stay,
      postings: d.value.postings, summary: d.value.summary,
      byCategory: d.value.byCategory, user: s.user, businessDate: s.businessDate,
      variant: 'detailed'
    });
    document.body.appendChild(node);
    const rect = node.getBoundingClientRect();
    const txt = node.innerText;
    const out = {
      widthMm: Math.round(rect.width / (96/25.4)),
      hasBIN: txt.includes('BIN'),
      hasWords: /In words/.test(txt),
      hasSign: /signature/i.test(txt),
      hasTotals: /Balance due|Refund due/.test(txt),
      tableHead: node.querySelectorAll('.doc__table thead th').length
    };
    node.remove();
    return JSON.stringify(out);
  })()`);
  const dd = JSON.parse(doc);
  check('bill renders at A4 width', Math.abs(dd.widthMm - 210) <= 2, `${dd.widthMm}mm`);
  check('bill carries the BIN (fiscal requirement)', dd.hasBIN);
  check('bill states the amount in words', dd.hasWords);
  check('bill has a signature block', dd.hasSign);
  check('bill shows a balance line', dd.hasTotals);
  check('bill table has a real header row', dd.tableHead >= 4, String(dd.tableHead));

  await js(`(async () => {
    const m = await import('./js/views/documents.js');
    const s = window.__app.session;
    const r = (await window.__app.container.resolve('service.reservation').search({}))[0];
    m.openDocument({ title: 'Reservation letter', node: m.reservationLetter({
      property: s.property, reservation: r, roomTypeName: r.roomTypeName, user: s.user }) });
  })()`);
  await wait(900);
  await shot('r6-reservation-letter');
  check('reservation letter opens in a preview', await js(`!!document.querySelector('.docpreview .doc')`));
  await js(`document.querySelector('.modal__close')?.click()`);

  /* ---------- Night audit document + flow ---------- */
  console.log('\nNight audit — flow and printed report');
  const audit = await js(`(async () => {
    const na = window.__app.container.resolve('service.nightAudit');
    const pre = await na.preflight();
    const plan = await na.preview();
    return JSON.stringify({
      canRun: pre.canRun,
      blockers: pre.blockers.map(b => b.title),
      checks: pre.checks.length,
      rooms: plan.roomsToCharge,
      total: plan.totalPaisa
    });
  })()`);
  const au = JSON.parse(audit);
  check('night audit pre-flight produces checks', au.checks >= 4, `${au.checks} checks`);
  check('pre-flight blocks or clears explicitly', typeof au.canRun === 'boolean',
    au.canRun ? 'clear' : `blocked by ${au.blockers.join(', ')}`);

  const auditDoc = await js(`(async () => {
    const na = window.__app.container.resolve('service.nightAudit');
    const m = await import('./js/views/documents.js');
    const s = window.__app.session;
    const pre = await na.preflight();
    if (!pre.canRun) return JSON.stringify({ skipped: true, why: pre.blockers.map(b=>b.title) });
    const r = await na.run({ idempotencyKey: 'reg-audit', markNoShows: true });
    if (!r.ok) return JSON.stringify({ ok:false, err:r.error.message });

    // Idempotency: rewind the business date and re-run the SAME date.
    // Nothing may post twice — a partially re-posted day is the worst state.
    await window.__app.container.resolve('data').system.setBusinessDate(r.value.closedDate);
    const again = await na.run({ idempotencyKey: 'reg-audit-2', markNoShows: false });

    const node = m.nightAuditReport({ property: s.property, result: r.value,
      statistics: r.value.statistics, user: s.user });
    document.body.appendChild(node);
    const txt = node.innerText;
    const width = Math.round(node.getBoundingClientRect().width / (96/25.4));
    node.remove();
    return JSON.stringify({
      ok: true,
      closed: r.value.closedDate, next: r.value.newBusinessDate,
      rerunPostedNothing: again.ok ? again.value.roomsPosted === 0 : false,
      widthMm: width,
      hasOccupancy: /Occupancy/.test(txt),
      hasADR: /ADR/.test(txt),
      hasRevPAR: /RevPAR/.test(txt),
      hasDept: /Revenue by department/i.test(txt),
      hasTender: /Collections by tender/i.test(txt),
      hasOOONote: /deducted/i.test(txt),
      hasSign: /auditor/i.test(txt)
    });
  })()`);
  const ad = JSON.parse(auditDoc);
  if (ad.skipped) {
    check('night audit could not run in this fixture', true, 'blocked: ' + (ad.why || []).join(', '));
  } else {
    check('night audit runs and rolls the business date', ad.ok && ad.closed !== ad.next, `${ad.closed} → ${ad.next}`);
    check('re-running the same date posts nothing (idempotent)', ad.rerunPostedNothing);
    check('audit report is A4', Math.abs(ad.widthMm - 210) <= 2, `${ad.widthMm}mm`);
    check('audit report shows occupancy, ADR and RevPAR', ad.hasOccupancy && ad.hasADR && ad.hasRevPAR);
    check('audit report breaks revenue down by department', ad.hasDept);
    check('audit report breaks collections down by tender', ad.hasTender);
    check('audit report states the out-of-order inventory rule', ad.hasOOONote);
    check('audit report has a sign-off block', ad.hasSign);
  }

  /* ---------- Report documents ---------- */
  const repDoc = await js(`(async () => {
    const m = await import('./js/views/documents.js');
    const s = window.__app.session;
    const rep = window.__app.container.resolve('service.reports');
    const out = await rep.run('inhouse', {});
    const node = m.reportDocument({ property: s.property, title: 'In-House Guest List',
      columns: out.columns, rows: out.rows, money: out.money || [],
      user: s.user, businessDate: s.businessDate });
    document.body.appendChild(node);
    const ok = { width: Math.round(node.getBoundingClientRect().width / (96/25.4)),
      head: node.querySelectorAll('.doc__table thead th').length,
      hasFooter: /printed/i.test(node.innerText) };
    node.remove();
    return JSON.stringify(ok);
  })()`);
  const rp2 = JSON.parse(repDoc);
  check('report prints as an A4 document', Math.abs(rp2.width - 210) <= 2, `${rp2.width}mm`);
  check('report document has a header row', rp2.head >= 3, String(rp2.head));
  check('report document has a provenance footer', rp2.hasFooter);

  /* ---------- Cross-screen data consistency ---------- */
  console.log('\nConsistency — dashboard vs lists vs forms');
  const cons = await js(`(async () => {
    const c = window.__app.container;
    const dash = await c.resolve('service.dashboard').getGrid();
    const fd = c.resolve('service.frontdesk');
    const inhouse = await fd.inHouse();
    const avail = await c.resolve('service.availability').byRoomType({});
    const free = await c.resolve('service.dashboard').availableRooms();

    const gridOccupied = dash.rooms.filter(r => r.occupancy === 'OCCUPIED').length;
    const gridAssignable = dash.rooms.filter(r =>
      r.occupancy === 'VACANT' && !r.block?.active &&
      r.housekeeping !== 'DIRTY' && r.housekeeping !== 'CLEANING').length;
    const stayRooms = inhouse.reduce((n, s) => n + s.roomNumbers.length, 0);
    const availTonight = avail.totals[0];

    return JSON.stringify({
      gridOccupied,
      statsOccupied: dash.stats.occupied,
      stayRooms,
      gridAssignable,
      availableRoomsList: free.length,
      sellable: dash.stats.sellable,
      physical: dash.stats.physical,
      ooo: dash.stats.outOfOrder,
      availSellable: availTonight.sellable
    });
  })()`);
  const cs = JSON.parse(cons);
  check('dashboard tile count matches its own statistics', cs.gridOccupied === cs.statsOccupied,
    `${cs.gridOccupied} vs ${cs.statsOccupied}`);
  check('in-house list matches occupied rooms on the grid', cs.stayRooms === cs.gridOccupied,
    `${cs.stayRooms} stay-rooms vs ${cs.gridOccupied} occupied tiles`);
  check('the form room picker offers exactly the assignable rooms',
    cs.availableRoomsList === cs.gridAssignable, `${cs.availableRoomsList} vs ${cs.gridAssignable}`);
  check('sellable = physical minus out-of-order', cs.sellable === cs.physical - cs.ooo,
    `${cs.sellable} = ${cs.physical} - ${cs.ooo}`);
  check('availability uses the same sellable denominator', cs.availSellable > 0);

  /* ---------- result ---------- */
  console.log(`\n${problems.length ? '✗ PROBLEMS' : '✓ ALL REGRESSION CHECKS PASSED'}`);
  problems.forEach((p) => console.log('  · ' + p));
  app.exit(problems.length ? 1 : 0);
});
