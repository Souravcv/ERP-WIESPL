# Project costing, budget and profit: design (2 Dec 2026)

## Update, same day: the owner's requirements document, all slices, and the accounts rules

This replaces parts of C, F and G below.

- Budget heads are the 13 of the document; the comparison groups them (Material, Transportation, Installation, Labour, Site expenses, Other) and opens to heads and documents.
- GST not claimable is a line of its own in the profit & loss, not inside the head of its bill. Total cost and profit of the golden project are unchanged; the new expected figures per head are in `tools/test-project-cost.mjs`.
- Input GST is split: IGST when the vendor's GSTIN is of another state, else CGST + SGST. Expenses count as CGST + SGST.
- Budget: estimated sales value, revision, approval by the GM / MD / Finance Head; an approved budget changes only with a reason.
- Built: all-projects report, Excel (P&L, budget vs actual, sales, purchase, expenses, GST, missing data), PDF by printing, alerts (cost over budget, margin falling, loss) with limits, linking POs by the site named on them.
- Site work (labour, transport, crane …) for a project needs no PO however large; the approval limits stay.
- Not built: GST report by month, staff salary per project, reverse charge, unbilled work.

Accounts rules (`server/accountsgate.js`, test `tools/test-accounts-rules.mjs`):

1. Dispatch is held until the advance has come. Due = what Accounts entered, else the sales order's "With PO / advance" + "Before dispatch" milestones with GST. Projects made before 3 Dec 2026 are held only once an advance is entered. Returnable challans, vendors and our own departments are free. The GM / Finance Head releases with a reason.
2. Material received for one project (GRN with that project) used for another, or for none, needs a reason; both engineers, Purchase, Accounts and the GM are told; the cost goes to the project that used it.
3. A tax invoice is issued when: client address and state, HSN on every line, project or order, order approved or order value and work order number on the project, within the order value, and the milestone reached (delivery, installation, handover) or material sent. The GM may allow it with a reason, kept on the invoice. AMC and complaint invoices need only the first two.
4. An advance can be received against a project without a sales order; it is set off on that project's invoices.

VERIFIED = seen in the code or in the live data (read-only) on 2 Dec 2026. ASSUMED = not checked, or not ours to decide.
The requirements document itself was not in the request (only its 11 section names), so section B maps the sections, not its lines.

## A. Readiness for 15 Dec: ready with cuts

The software for phase 1 is ready. The numbers are not: no project can show a true profit today. VERIFIED gaps:

| What profit needs | Live today |
|---|---|
| Order value per project | 0 of 19 |
| Client on the project | 0 of 19 |
| Sales orders | 0 |
| Issued tax invoices | 0 (1 draft, ₹ 45.7 L) |
| Vendor bills | 0 |
| Expense vouchers | 0. Site roles have no access to the module |
| Store issues linked to a project | 287 of 4,674 lines: ₹ 43 L linked, ₹ 3.47 Cr not linked |
| POs linked to a project | 0 of 467 (462 name a site as text) |

The brief said 85 POs, 18 projects and no price restriction. Live has 467 POs and 19 projects, and cost prices have been hidden by role since 1 Dec.

## B. Traceability (by section)

| # | Section | Today | Reuse | Slice |
|---|---|---|---|---|
| 1 | Project details | exists, not filled | `projects`, `sales_orders` | data entry |
| 2 | Estimated budget | partial (order acceptance estimate on the sales order) | same five heads; new `project_budgets` | 1 |
| 3 | Actual sales | exists | `invoices`, `credit_notes`, `payments` | 1 reads them |
| 4 | Actual purchase | exists; three fields missing on the bill | `stock_moves`, `vendor_bills`, `debit_notes` | 1 |
| 5 | Site expenses | partial: voucher and approval exist, site staff cannot enter | `expenses`, approvals, attachments | 1 |
| 6 | Estimated vs actual | missing | new screen | 1 |
| 7 | Final P&L | partial (margin = order value − cost, Business results) | same table, one calculation | 1 |
| 8 | GST and ITC report | missing; totals on the project screen | same calculation | 2 |
| 9 | Dashboard | partial (Business results) | 14 figures on the project screen | 1 |
| 10 | Alerts and reports | missing | notifications, Excel export, weekly MD summary | 2 |
| 11 | Software rules | mostly exist (approval, lock, numbering, activity log, role rights) | as they are | 1 |

## C. Formulas

All amounts without GST, in whole paise, each document line rounded once. Shown in whole rupees.

```
Basic sales      = Σ taxable value of issued tax invoices (not draft, proforma, cancelled)
Net sales        = Basic sales − Σ taxable value of approved credit notes
Actual cost      = Material + Labour / installation + Travel & stay + Transport + Other
 Material        = Σ store issues and transfers for the project × rate − store returns × rate
 + bills with a "Count in project as" head: value without GST + GST not claimable − debit notes (without GST)
 + expenses Approved or Paid: amount − GST in it + GST not claimable
 + porter on dispatched / delivered challans (Transport)
Profit so far    = Net sales − Actual cost        (blank until the first invoice)
Margin %         = Profit so far ÷ Net sales × 100
Saving           = Budget − Actual cost           (per head and total; minus = over budget)
Planned profit   = Order value − Budget
GST on sales     = IGST if place of supply ≠ our state, else half CGST, half SGST; credit notes deducted
GST to pay       = GST on sales − claimable GST   (indicative only)
```

| Question | Decision | CA? |
|---|---|---|
| Claimable GST | never in the cost | Q1 |
| GST not claimable | added to the cost, under the head of the bill | Q1 |
| Margin denominator | Net sales, not Basic sales | |
| Credit note | lowers sales in the project of its invoice | |
| Purchase return | store return lowers Material; debit note lowers a direct bill in proportion | |
| Committed or actual | an approved PO is shown as "Ordered", never as cost | |
| Material through the store | the store ISSUE is the cost. The vendor bill is stock and ITC only | |
| Direct to site, labour, services | the vendor BILL is the cost, once Accounts picks a head | |
| Both at once | refused on saving; if the store receives material later, the bill is left out and listed as missing data | |
| Expense date | the cost counts when approved, on its own date (accrual) | |
| Finished goods made in-house | raw material issued for the project is the cost; panels made for the same project are free up to that quantity | |
| Vendor bill with no GST split | worked out from the PO's GST, editable | |
| Advance received | in "Received" only; not a sale until invoiced | Q2 |
| Retention | full invoice value is the sale; retention stays receivable | Q3 |
| TDS by client | counts as received | |
| Partial (RA) invoices | each issued invoice adds to sales; work done but not billed is not shown | Q4 |
| Reverse charge, GST TDS | LATER | Q5 |
| Staff salary, office overheads | not in project cost. The screen says "before staff salary and office costs" | Q6 |

Known limits:
- One PO that mixes store material and a direct service cannot be split. Make two POs.
- Store rates are ASSUMED to be without GST; imported opening rates were not checked.
- A porter paid by voucher and also typed on the challan counts twice. Enter it in one place.

### Questions for the CA
1. Which purchases for hospital OT work are blocked credit (works contract, food, vehicle hire, staff stay)? Can we keep a fixed list by expense category?
2. Is GST due on advances in our contracts (works contract as a service)? Advances are not in "GST to pay" here.
3. Is retention invoiced and taxed in full at once, or when it is released?
4. For the books, is project revenue by invoice or by percentage of completion? This screen uses invoices.
5. Which purchases fall under reverse charge (transport agency, unregistered labour), and is that GST claimable?
6. Should site staff salary be allocated to projects by attendance days, or stay in overheads?
7. For OT work in other states, is the place of supply always the hospital's state?
8. Should store issues use the purchase rate on the slip, as today, or a weighted average?

## D. Data model and migration

```mermaid
erDiagram
  projects ||--o{ project_budgets : "project_id (real foreign key)"
  projects ||--o{ invoices : project_id
  invoices ||--o{ credit_notes : invoice_id
  projects ||--o{ stock_moves : project_id
  projects ||--o{ purchase_orders : project_id
  purchase_orders ||--o{ vendor_bills : po_id
  vendor_bills ||--o{ debit_notes : bill_id
  projects ||--o{ expenses : project_id
  expenses ||--o{ attachments : "bill photo"
  projects ||--o{ challans : "porter"
  project_budgets { int project_id int amount_paise text head text entered_by }
  vendor_bills { real taxable text itc text cost_head }
  expenses { real gst_amount text itc }
```

- One new table: `project_budgets` (one row per project and head, paise, real foreign key). Five new nullable columns. Nothing else changes.
- The existing documents keep `REAL` rupees and their indexed `project_id` column; SQLite cannot add a foreign key to a filled table without rebuilding it, which is not worth the risk before 15 Dec. The calculation converts to paise when it reads.
- Changes to budget and GST are written to the existing activity log (who, when, old → new).

Migration:
1. The auto-update makes its usual database backup. Tables and columns are added when the server starts. Checked on a copy: counts, totals and statuses of all documents are unchanged.
2. Projects (19, by hand, about 1 hour): client, order value, then the budget.
3. Store issues: the existing list "Store issues not linked to a project" in Business results. One click per site name, not per line.
4. POs (slice 2): the same kind of list by site name. It fills `project_id` only; numbers and statuses stay. Dry run on the 440 live POs: 153 match one project (₹ 2.17 Cr); 110 name several sites (₹ 97 L) and need a split; 48 are for stock or no site (₹ 33 L); 129 need a person or a project that does not exist yet (Sanjeevani, Ranchi, HV Desai …).

Rollback: switch the module off (one tap) and it disappears. The columns are empty and ignored by older code. Links made in steps 3 and 4 are in the activity log, and the backup has the state before.

## E. Screens

```
PHONE: project                          PHONE: site expense
┌───────────────────────────┐           ┌───────────────────────────┐
│ Lokmanya Hospital         │           │ Project      [last used ▾]│
│ ▶ ⚠ Data incomplete: 5    │           │ Amount paid  [          ] │
│ Profit so far ⚠│ Margin ⚠ │           │ For          [petty    ▾] │
│ Budget         │ Actual   │           │ Paid to      [          ] │
│ Left in budget │ Order    │           │ Note         [optional  ] │
│ … 8 more figures          │           │ [ 📷 Photo of the bill  ] │
│         Budget Actual Sav.│           │ ▶ Paid today. Another day?│
│ ▸ Material   20.0  23.8 −3.8 (red)    │ [   Send for approval   ] │
│ ▸ Labour      6.0   0.0  6.0 (green)  │ My last expenses          │
└───────────────────────────┘           └───────────────────────────┘

DESKTOP: project
┌ name ───────────────────────── [Change budget] [Purchases] [Project] ┐
│ ⚠ Data incomplete: list, each with Open ›                            │
│ Profit │ Margin │ Budget │ Actual │ Left │ Order value │ Billed      │
│ Credit │ Net    │ Ordered│ Received│ To receive │ GST claim │ GST pay│
│ Head ▸ (tap: its documents, each opens)   Budget   Actual   Saving   │
│ Sales documents                                                      │
└──────────────────────────────────────────────────────────────────────┘
```

Who enters what: budget: GM, MD, Finance Head. Site expense: anyone who sees projects, only their own. GST and head of a bill: Accounts. All else comes from invoices, store slips and challans that are entered anyway.
Who sees budget and profit: roles with "MD view: business results" (GM, MD, Finance Head, admin), checked on the server.

## F. Golden test

`node tools/test-project-cost.mjs` builds this project in its own empty database. Worked out by hand first; the code gives the same.

| Input | Value (₹) | Counts as |
|---|---|---|
| Order value | 20,00,000 | |
| Invoice 1, Maharashtra | 8,00,000 + CGST 72,000 + SGST 72,000 | sales |
| Invoice 2, Karnataka | 4,00,000 + IGST 72,000 | sales |
| Credit note on invoice 1 | 50,000 + 9,000 | − sales |
| Bill 1, through the store | 3,00,000 + 54,000 claimable | ITC only |
| Store: 80 issued, 5 returned × 3,000 | 2,25,000 | Material |
| Bill 2, direct labour | 1,50,000 + 27,000 claimable | Labour 1,50,000 |
| Bill 3, direct, GST not claimable | 40,000 + 7,200 | Other 47,200 |
| Expense: petty | 3,500 | Other 3,500 |
| Expense: lodging, GST 900 not claimable | 8,400 | Travel 8,400 |
| Expense: transport, GST 1,800 claimable | 11,800 | Transport 10,000 |
| Expense: local labour | 12,000 | Labour 12,000 |
| Expense: repairs, GST 360.08 claimable | 2,360.50 | Other 2,000.42 |
| Porter on a challan | 2,500 | Transport 2,500 |

| Result | Budget | Actual | Saving |
|---|---|---|---|
| Material | 2,40,000 | 2,25,000.00 | 15,000.00 |
| Labour / installation | 1,50,000 | 1,62,000.00 | −12,000.00 |
| Travel & stay | 20,000 | 8,400.00 | 11,600.00 |
| Transport | 15,000 | 12,500.00 | 2,500.00 |
| Other | 40,000 | 52,700.42 | −12,700.42 |
| **Total** | **4,65,000** | **4,60,600.42** | **4,399.58** |

Net sales 11,50,000. **Profit 6,89,399.58. Margin 59.95 %.** GST on sales 2,07,000 (IGST 72,000, CGST 67,500, SGST 67,500). Claimable 54,000 + 27,000 + 1,800 + 360.08 = 83,160.08. Not claimable 8,100. To pay 1,23,839.92.

Edge cases in the test: same bill twice; bill and store issue for the same purchase (before and after); expense waiting, rejected, reversed, draft; GST changed after approval (amount stays, logged); back-dated expense; missing bill photo; debit note; draft invoice; panels made in-house; no order value; cost without invoice; loss; budget by a role without the right; module off.
Tested through the running server as well: removing the bill of a submitted expense is refused, a second tap on Send, a future date, someone else's photo.

## G. Phases

| Slice | Done when | Days | Test | Data it needs |
|---|---|---|---|---|
| 1 Budget, site expense, project screen, budget vs actual | built, behind the switch | built; 1 day of trial with 1 project | golden test + one real project checked by Accounts | client, order value, budget, linked store issues, issued invoices |
| 2a Link POs by site name | 90 % of the PO value has a project | 1 | dry run against a hand-checked list of 20 POs | projects for the missing sites |
| 2b All-projects report, Excel / PDF | totals equal the project screens | 1.5 | golden project in the sheet | slice 1 data on 3 or more projects |
| 2c Alerts (cost > budget by X %, margin falls, loss), limits in Settings | one message per event, only to the named roles | 1 | each limit just below and above | budgets |
| 2d GST / ITC report by month, IGST / CGST / SGST | Accounts agree one month with the return | 2 | golden test per month | CA answers, all vendor bills entered |
| 2e Budget approval, revisions | a change after approval needs the MD | 1 | roles | |
| 3 | staff days per project, unbilled work, reverse charge, retention plan | 5+ | | CA answers |

Slice 1 and 2a fit before the freeze on 10 Dec. 2b to 2e do not: hold them until after 15 Dec. Entering data matters more in those days.
