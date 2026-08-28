/**
 * tools/smoke.js - launches the real app and walks every screen.
 * Fails on any console error and on any assertion.
 *
 * Run: node tools/smoke.js   (needs a display; use xvfb-run on CI)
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
  win.webContents.on('did-fail-load', (_e, code, desc) => problems.push(`load failed: ${code} ${desc}`));
  win.webContents.on('render-process-gone', (_e, d) => problems.push(`renderer gone: ${JSON.stringify(d)}`));

  await win.loadURL('app://renderer/index.html');
  await wait(2800);

  const js = (code) => win.webContents.executeJavaScript(code);
  /** Hidden tabs remain in the DOM (state is preserved), so every DOM
   *  assertion must be scoped to the visible slot or it will match the
   *  screen the user was on two steps ago. */
  const V = "(document.querySelector('.viewslot:not(.is-hidden)') || document)";
  const shot = async (name) => {
    await wait(550);
    fs.writeFileSync(path.join(OUT, `${name}.png`), (await win.webContents.capturePage()).toPNG());
    console.log('  shot', name);
  };
  const go = async (hash, ms = 1500) => { await js(`location.hash=${JSON.stringify(hash)}`); await wait(ms); };
  const check = (label, ok, detail) => {
    console.log(`  ${ok ? '✓' : '✗'} ${label}${detail ? ` - ${detail}` : ''}`);
    if (!ok) problems.push(label + (detail ? ` - ${detail}` : ''));
  };

  // Boot must not have fallen into the failure screen.
  const booted = await js(`!document.querySelector('.bootfail') && !!document.querySelector('.shell')`);
  check('app boots without a fatal error', booted);
  if (!booted) {
    const msg = await js(`document.querySelector('.bootfail')?.innerText || 'no shell rendered'`);
    problems.push('boot: ' + msg.slice(0, 300));
  }

  /* ---- Dashboard ---- */
  console.log('\nDashboard');
  await shot('01-dashboard');
  const dash = await js(`({
    tiles: ${V}.querySelectorAll('.room-card').length,
    kpis: ${V}.querySelectorAll('.kpi').length,
    legend: ${V}.querySelectorAll('.capsule-filter').length,
    codes: [...${V}.querySelectorAll('.room-card__tag')].every(e => e.textContent.trim().length === 2),
    search: !!${V}.querySelector('.page__head input')
  })`);
  check('room grid renders', dash.tiles > 40, `${dash.tiles} tiles`);
  check('KPI strip present', dash.kpis >= 6, String(dash.kpis));
  const kpiH = await js(`${V}.querySelector('.kpis')?.getBoundingClientRect().height || 0`);
  check('KPI strip is actually visible (not a collapsed grid row)', kpiH > 60, `${Math.round(kpiH)}px`);
  check('every room card carries a 2-letter status code', dash.codes);
  check('dashboard has no search box (belongs on Reservations)', !dash.search);

  await js(`(${V}.querySelector('.room-card') || {click(){}}).click()`);
  await wait(600);
  await shot('02-dashboard-drawer');
  check('room drawer opens', await js(`document.querySelector('.drawer')?.classList.contains('is-open')`));
  await js(`document.querySelector('.drawer__close').click()`);

  /* ---- Reservations ---- */
  console.log('\nReservations');
  await go('#/reservations', 1800);
  await shot('03-reservations');
  const res = await js(`({
    rows: ${V}.querySelectorAll('.table tbody tr').length,
    filters: ${V}.querySelectorAll('.filters__grid .field').length,
    chips: ${V}.querySelectorAll('.chips .chip').length
  })`);
  check('reservations table has rows', res.rows > 0, `${res.rows} rows`);
  check('filter bar present', res.filters >= 4, String(res.filters));
  check('quick filter chips', res.chips >= 5, String(res.chips));

  /* ---- Front desk ---- */
  console.log('\nFront Desk');
  await go('#/frontdesk', 1700);
  await shot('04-frontdesk-arrivals');
  check('front desk has three tabs', await js(`${V}.querySelectorAll('.subtab').length === 3`));
  await js(`${V}.querySelectorAll('.subtab')[0].click()`);
  await wait(1500);
  await shot('05-frontdesk-inhouse');
  const inh = await js(`${V}.querySelectorAll('.table tbody tr').length`);
  check('in-house list populated', inh > 0, `${inh} stays`);

  /* ---- Billing ---- */
  console.log('\nBilling');
  await go('#/billing', 1800);
  await shot('06-billing-list');
  const folios = await js(`${V}.querySelectorAll('.table tbody tr').length`);
  check('open folios listed', folios > 0, `${folios} folios`);

  await js(`${V}.querySelectorAll('.table tbody tr')[0].click()`);
  await wait(1700);
  await shot('07-billing-folio');
  const ledger = await js(`({
    rows: ${V}.querySelectorAll('.table--ledger tbody tr').length,
    balance: ${V}.querySelector('.sumrow--due .money')?.textContent || ''
  })`);
  check('folio ledger renders', ledger.rows > 0, `${ledger.rows} postings`);
  check('balance shown', /TK/.test(ledger.balance), ledger.balance);

  /* ---- Check-in ---- */
  console.log('\nCheck-in');
  await go('#/checkin?mode=walkin', 1900);
  await shot('08-checkin-walkin');
  const ci = await js(`({
    fields: ${V}.querySelectorAll('.field').length,
    cards: ${V}.querySelectorAll('.twocol__main > .card').length,
    due: !!${V}.querySelector('.sumrow--due')
  })`);
  check('check-in form renders', ci.fields > 25, `${ci.fields} fields`);
  check('three form sections', ci.cards >= 3, String(ci.cards));
  check('form actions live in the page header', await js(`[...${V}.querySelectorAll('.page__actions button')].some(b=>/Check in/.test(b.textContent))`));
  check('live payment overview', ci.due);

  // Empty submit must be rejected with field-level errors.
  await js(`[...${V}.querySelectorAll('.page__actions button')].find(b=>/Check in/.test(b.textContent))?.click()`);
  await wait(900);
  const invalid = await js(`${V}.querySelectorAll('.is-invalid').length`);
  check('empty submit is blocked with field errors', invalid >= 3, `${invalid} invalid`);
  await shot('09-checkin-validation');

  // Pre-filled from a reservation carrying an advance.
  const resId = await js(`(async () => {
    const s = window.__app.container.resolve('service.reservation');
    const list = await s.search({});
    const withAdv = list.find(r => r.advancePaisa > 0 && ['Confirmed','Confirmation Pending'].includes(r.status));
    return withAdv ? withAdv.id : null;
  })()`);
  check('a reservation with an advance exists in seed data', !!resId);

  await go(`#/checkin?reservation=${resId}`, 2000);
  await shot('10-checkin-prefilled');
  const pre = await js(`({
    name: ${V}.querySelector('.twocol__main input')?.value || '',
    advance: ${V}.querySelector('.advance__amt')?.textContent || '',
    banner: !!${V}.querySelector('.callout[data-tone="ok"]')
  })`);
  check('guest name pre-filled', pre.name.length > 2, pre.name);
  check('advance carried into the overview', /TK/.test(pre.advance), pre.advance);

  /* ---- Check-out ---- */
  console.log('\nCheck-out');
  const folioId = await js(`(async () => {
    const s = window.__app.container.resolve('service.folio');
    const list = await s.listOpenFolios();
    const owing = list.find(f => f.balancePaisa > 0) || list[0];
    return owing ? owing.id : null;
  })()`);
  await go(`#/checkout?folio=${folioId}`, 2000);
  await shot('11-checkout');
  const co = await js(`({
    settle: ${V}.querySelectorAll('.radiogroup .radio').length,
    due: ${V}.querySelector('.sumrow--due .money')?.textContent || ''
  })`);
  check('settlement offers payment and city ledger', co.settle === 2, String(co.settle));

  /* ---- Night audit ---- */
  console.log('\nNight Audit');
  await go('#/audit', 2000);
  await shot('12-nightaudit');
  const na = await js(`({
    steps: ${V}.querySelectorAll('.stepper__item').length,
    checks: ${V}.querySelectorAll('.checkitem').length,
    dates: ${V}.querySelectorAll('.auditdates__box').length
  })`);
  check('wizard has 4 steps', na.steps === 4, String(na.steps));
  check('pre-flight checks listed', na.checks >= 4, String(na.checks));
  check('business date and next date shown', na.dates === 2);

  /* ---- Reports ---- */
  console.log('\nReports');
  await go('#/reports', 2000);
  await shot('13-reports');
  const rp = await js(`({
    nav: ${V}.querySelectorAll('.reportnav__item').length,
    rows: ${V}.querySelectorAll('.table tbody tr').length
  })`);
  check('report catalogue', rp.nav >= 8, String(rp.nav));

  await js(`[...${V}.querySelectorAll('.reportnav__item')].find(b=>b.textContent.includes('Occupancy')).click()`);
  await wait(1400);
  await shot('14-reports-occupancy');
  const occ = await js(`${V}.innerText.includes('Out of order (deducted)') && ${V}.innerText.includes('Out of service (not deducted)')`);
  check('occupancy report distinguishes OOO from OOS', occ);

  /* ---- Tabs ---- */
  console.log('\nTabs');
  await go('#/home', 1200);
  await js(`location.hash='#/checkin?mode=walkin'`); await wait(1400);
  await js(`location.hash='#/reservation-form'`); await wait(1400);
  await shot('15-tabs');
  const tabs = await js(`document.querySelectorAll('.tabbar__item').length`);
  check('task tabs open alongside the main tab', tabs >= 3, `${tabs} tabs`);
  await js(`document.querySelectorAll('.tabbar__close')[0].click()`);
  await wait(600);
  check('a task tab can be closed', await js(`document.querySelectorAll('.tabbar__item').length`) < tabs);

  /* ---- Result ---- */
  console.log(`\n${problems.length ? '✗ PROBLEMS' : '✓ ALL SMOKE CHECKS PASSED'}`);
  problems.forEach((p) => console.log('  · ' + p));
  app.exit(problems.length ? 1 : 0);
});
