# HMS Front Desk

Electron desktop client for the Front Desk panel. Runs on seeded demo data
with no server; the seam for the real API is a single config value.

```bash
npm install
npm start          # or: npm run dev   (opens DevTools)
```

---

## 1. What is in it

| Screen | Route | Notes |
|---|---|---|
| Dashboard | `#/home` | Live room grid, capsule status filters, right-hand room drawer. |
| Reservations | `#/reservations` | Filter bar, quick filters, sortable, CSV export, reservation letter. |
| Front Desk | `#/frontdesk` | In-house (default) / arrivals / departures with row actions. |
| Availability | `#/availability` | Date × room-type grid, plus per-room lookup. |
| Billing | `#/billing` | Folio ledger, post charge, payment, transfer, group view. |
| Reports | `#/reports` | 9 reports, CSV export. |
| Night Audit | `#/audit` | 4-step close wizard, run by reception. |
| Check-in | `#/checkin` | Opens as a closable tab. |
| Check-out | `#/checkout` | Single, early departure and group consolidation. |
| Reservation form | `#/reservation-form` | Create / modify / view. |

---

## 2. Architecture

```
views  ──▶ ui ──▶ core
   │        │
   └────▶ domain ──▶ core
              ▲
            data ────┘        (adapters implement domain-facing ports)
   app ──▶ everything          (composition root only)
```

```
renderer/js/
  core/        dom · money · dates · runtime (bus, Result, container) · config
  domain/      roomStatus · pricing · folio        ← pure, no DOM, no I/O
    services/  stayService · folioService · operationsService
  data/        ports · dataset · memoryAdapter · httpAdapter
  ui/          primitives · overlays (DataTable, Modal, Drawer, Toast)
  views/       dashboard · reservations · reservationForm · frontdesk
               checkin · billing · checkout · operations · formParts · modals
  app/         composition (the only place concretes are chosen) · shell · main
tools/         check.js · test.mjs · smoke.js
```
---

## 3. Conventions

**Money is integer paisa everywhere** - storage, arithmetic, transport.
No floating point value ever represents money. `formatMoney()` is called
only at the display edge and applies lakh/crore grouping.

**The charge chain is service-then-VAT.** Service charge applies to the
net; VAT applies to net **plus** service charge. A TK 1,636 rack rate bills
at TK 2,070 - matching the system being replaced. Rounding to whole taka is
a **separate labelled line**, so the printed lines still sum to the printed
total. Do not collapse this into one combined percentage; there is a test
asserting that the combined figure is wrong.

**Folios are append-only.** No edit, no delete. A correction is a reversal
posting carrying `reversesId` and a reason, followed by the correct line.
The UI must never offer an Edit action on a posting.

**Out of Order is deducted from sellable inventory; Out of Service is not.**
OOO means the hotel is temporarily smaller, so occupancy % and RevPAR use a
reduced denominator. OOS means the room cannot be assigned right now but
stays in the denominator. Collapsing these into one grey "unavailable"
status silently corrupts every occupancy figure the owner sees.

**A guest can check out with a balance.** Zero is not the only acceptable
outcome - corporate, OTA and travel-agent business is checked out daily
with the balance routed to an approved city-ledger account, subject to its
credit limit. What must never happen is a departed guest leaving a balance
stranded on the guest ledger. `evaluateCheckout()` encodes this.

**Action buttons are stable nodes, never re-rendered.** Rebuilding them on
each repaint made *Save* unclickable: with focus in a rate field, mousedown
blurs the input, the `change` handler repaints, and the button is removed
before mouseup - so no click is ever dispatched. Ctrl+Enter worked because
it never blurs. Only labels and disabled state change.

**Rates follow the room type.** Changing type in *Add room to group* or
*Move room* re-reads the rack rate unless the agent has typed over it.
Leaving the previous type's rate in the box charged a Standard rate for a
Presidential suite.

**Availability means the whole stay, not tonight.** Adding a room to a group
and moving a guest both check future reservations through to departure, not
just current occupancy.

**Money taken at booking is an ADVANCE, not a payment.** A reservation has
no folio, so there is nothing to post a payment against - anything collected
at booking is stored as an advance and applied to the folio at check-in.
Leaving it in `paymentNow` made the deposit vanish on save.

**Extensions post their nights immediately.** Otherwise the agent extends a
stay, the folio total does not move, and the guest is quoted one figure at
the desk and billed another the next morning. Night audit's duplicate guard
ignores any date that already carries a room posting, so nothing is charged
twice - the guard deliberately does *not* filter by `sourceModule`.

**A room move must clear the whole remaining stay.** Free tonight is not
enough; the target is checked against future reservations to the departure
date. A move across room types re-prices from the next night and updates the
stay's room type - leaving it stale kept billing the old type indefinitely.

**One occupied room = one stay = one folio.** Seed data derives in-house
reservations *from* the occupied rooms rather than generating both
independently. They used to disagree - the grid reported 44 occupied rooms
while Front Desk and Billing showed 8. `validateDataset()` now fails at boot
if the counts ever diverge again.

**Guest-facing category is not the accounting department.** A swimming-pool
charge belongs to the Recreation department for revenue reporting, but a
guest reading a summary bill expects the line to say *Swimming Pool*. Every
posting carries both; `groupByCategory` drives bills, `groupByDepartment`
drives reports.

**Colour is never the only carrier of state.** Every room status has a
two-letter code as well as a colour; roughly 1 in 12 men has a colour-vision
deficiency (WCAG 2.2 SC 1.4.1). A test asserts every status has a code, and
the smoke test asserts every rendered tile shows one.

**Groups have no master room.** A group is a set of member stays each with
its own folio. The organiser need not be resident and any member can leave
early. One group payment is split proportionally with the rounding
remainder on the largest balance, so the parts sum exactly to what was
collected.

---

## 4. Testing

`npm run check` - syntax, bracket-nesting sanity (catches the "brackets
balance but the structure is wrong" bug class that still parses), unresolved
imports, layering violations, DOM usage in pure layers, and **every class
name used in a view exists in a stylesheet** - a bulk CSS edit once deleted
a block of live rules and the app still ran, just unstyled.

`npm test` - 32 domain tests covering money parsing and formatting, the
charge chain against the legacy TK 2,070 figure, proportional distribution
summing exactly, half-open date ranges (same-day turns), reversal
arithmetic, double-reversal prevention, checkout policy including city
ledger and credit limits, group allocation, and the OOO/OOS inventory rule.

`npm run smoke` - launches the real Electron app, walks every screen,
asserts behaviour and writes screenshots to `shots/`. Needs a display; on
CI use `xvfb-run -a npm run smoke`. Fails on any renderer console error.

`npm run regress` - one assertion per reported defect, named after the
issue it protects:

| Guards | Assertion |
|---|---|
| Summary bill category | a pool charge reads "Swimming Pool", never "Recreation", while revenue still rolls up to the Recreation department |
| Post charge | Room Rent is not offered; reversal moves the balance by exactly the amount |
| Confirm dialogs | `confirmDialog` resolves with a value - it used to resolve `null` first and silently cancel every gated action |
| Front desk | In-House is the first and default tab |
| Bookings | no in-house or departures chips |
| Check-out | the departed guest stays on the departures list marked *Checked out*, and leaves the open-folio list |
| Typing | the name field keeps focus and the node is never replaced mid-keystroke |
| Rooms | selection renders grouped by room type with a quantity field |
| Groups | a 3-room booking creates one group id, three stays and three folios |
| Availability | the grid renders types × dates and a room can be looked up |
| Documents | the bill is A4, carries the BIN, states the amount in words, and has a signature block |
| Night audit | pre-flight blocks explicitly; the close rolls the business date; re-running the **same** date posts nothing; the report is A4 and carries occupancy, ADR, RevPAR, department and tender breakdowns |
| Consistency | occupied tiles = in-house stays = open folios; the room picker offers exactly the assignable rooms; sellable = physical − out-of-order, and availability uses the same denominator |
| Extend stay | the folio increases by exactly what was posted for the added nights |
| Room move | a type change re-prices the stay and moves its room type; moving into a room reserved later in the stay is refused |
| Drawer | charges − paid = balance, read from the folio rather than the tile snapshot |
| Advance | money taken at booking is persisted as an advance and flips the status to Confirmed |
| Inclusions | the Add button reveals a form, adds a removable custom chip, and closes |
| Save button | the button node survives a field blur, and clicking it saves and closes exactly as Ctrl+Enter does |
| Folio tabs | two folios can be open simultaneously in separate tabs |
| Group rate | a group room of a different type is charged at **its own** rack rate, not the anchor's |
| Rates | a % discount and a flat TK discount both move the offer rate and reach the room table; editing the offer writes back to the room |
| Nights | typing a night count sets the check-out date |
| Action density | Post and Collect are visible buttons and no button clips its label |

---

## 5. Rates and discounts

A booking may hold several room types, so "the rate" is not one number.
The Payment section works on the **whole booking per night**:

```
rack  = Σ (room type rack rate × qty)
offer = Σ (group rate          × qty)
```

- A discount is entered as **either a percentage or a flat amount** - the
  `% | TK` toggle switches units without changing the price.
- A percentage applies to each type's own rack rate. A flat amount is shared
  out in proportion to rack value, so the total reduction is exactly what
  was entered and no room subsidises another.
- Editing **Offer Rate** directly is a manual override, not a discount, so
  it may sit *above* rack - peak and event pricing are real. Routing it
  through the discount calculation silently clamped those back down.
- Whatever you edit, the room table and the payment overview follow. They
  were previously independent, so typing a discount changed nothing.

**No of Nights** is editable and sets the check-out date; changing the dates
recalculates the nights. Either direction works.

---

## 6. Room allocation

| Room Type | Qty | Room Number(s) | Rate/Night | Extra Bed | Subtotal |
|---|---|---|---|---|---|

Room numbers are a searchable checkbox list capped at the quantity, so the
count and the assignment can never disagree. Assignment is optional - a
reservation may be taken unassigned and the rooms picked at check-in, which
is why the Reservations list shows either room chips or *Unassigned*.

Extra beds are entered per room type and spread **round-robin** across that
type's rooms: three beds over two rooms bills 2 + 1. Distributing one per
room would silently drop the third, and there is a test asserting the total
billed always equals the total entered.

More than one room makes the booking a **group**: one group id, one stay and
one folio per room. There is no master room, so the organiser need not be
resident and any room can leave early. Billing → *Consolidate & check out*
settles them with one payment split proportionally.

---

## 7. Printed documents

| Document | Where | Contents |
|---|---|---|
| Reservation letter | Reservations → **Letter** | Letterhead, reservation and guest blocks, tariff table, inclusions, rate/tax note, cancellation policy, signatures |
| Guest bill | Billing → Print | Itemised or by-category, payments block, totals, **amount in words**, BIN, liability clause, signatures |
| Registration card | shown right after check-in | Guest and stay blocks, PDPA consent declaration, signatures |
| Night audit / day close | Night Audit → final step | Dates closed, occupancy · ADR · RevPAR, room-status table naming which states count toward inventory, revenue by department, collections by tender, balances carried forward, sign-off |
| Any report | Reports → Print | The selected report wrapped in the same letterhead with totals and a provenance footer |

---