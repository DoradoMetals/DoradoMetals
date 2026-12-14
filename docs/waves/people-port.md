# The People port: regrow map, People first, then the rest (2026-12-14)

Read-only plan. Code read: `/home/jtj60/dorado-lanes/main` (branch `dev`, f07b674b) and the in-flight
`roles-2` worktree (`/home/jtj60/dorado-lanes/roles-2`: changes staged, not committed, a merge with
resolved `UU` files, migrations 311-313). No test, build, migration, database or Figma call was run.
Figma facts come from the local REST dump `scratchpad/full-People.json` (2026-12-12 16:10, 48 pages)
and `scratchpad/people-targets-now.json` (2026-12-13 19:56, six nodes). Changes after the dump come
from `docs/design/people-comments-log.md:252-253` (passes 2026-12-13c and 2026-12-14a) and
`docs/waves/staging-fixes-2026-12-13.md` items 87-101.

How to read this file:

- A bare node id is in People `5cEytffOkxIfqdRWFaTWpl`. Link form:
  `https://www.figma.com/design/5cEytffOkxIfqdRWFaTWpl/People?node-id=37-2229`. Other files:
  Orders `ymmNlCDLVIfanpRQ7QHMIs`, Locations `fPmV8BtXMi3XboyKNKUGP9`, Payments
  `GPSOCeWTjc7pDsQBs4gFt4`, Global `Z6veQwny6uWfx2qochRU4D`.
- In the API column, `y` = the route exists on dev, `r2` = it exists only in roles-2, `NO` = it does
  not exist. After the dot is the `@dorado/client` function, or `NO`.
- "r2 owner-only" = roles-2 guards the route with `requireOwner`.
- Approval. The logs record explicit approval for two People parts only: Drawer List Toolbar
  543:9009 and the Employee Orders drawer and list 549:13043 / 549:11781
  (`docs/design/people-comments-log.md:182-183`). Every other People screen is "approval not
  recorded". The owner's go to port them anyway is tonight's brief ("all the people pages (yes I know
  we're not done yet)"). Ruling 154 still holds: a lane that needs UI the frames lack asks the People
  Figma worker first.
- `D<n>` = an owner decision in section 5. `F<n>` = a Figma ask in section 3.0. `G<n>` = an API gap
  in section 2. `S<n>` = a row of `docs/design/states-to-review.md`. "item N" = an item of
  `docs/waves/staging-fixes-2026-12-13.md`.

## 0. What gates everything

1. **roles-2 merges first.** Every People lane touches a file roles-2 changes, or relies on a guard
   it changes. Files roles-2 changes that People lanes also need: `frontend/shared/types/routes.ts`
   (UU), `api/src/db/users/**`, `api/src/domains/accounts/users/**`,
   `api/src/domains/accounts/employees/**`, `api/src/db/auth/employees/**`,
   `api/src/db/crm/activity/**` (UU), `api/src/domains/crm/leads/**` (UU),
   `api/src/db/crm/inbox/**`, `api/src/domains/accounts/authorization/admin-routes.json`,
   `packages/contracts/src/auth/{users,employees}.ts`. So no People code lane starts before the
   roles-2 merge and its gate. The Figma asks (3.0) can start now.
2. **What People needs from roles-2** (as the roles-2 worktree reads on 2026-12-14; a merge fix may
   still move a guard):
   - The ladder `user < verified_user < employee < owner`; migration 311 renames `admin` to
     `owner`; `frontend/shared/utils/roles.ts` (new) gives `STAFF_ROLES`, `isStaff`, `isOwner`.
   - Guards: `GET /api/users` and `GET /api/users/:id` (+ `requireAssigned('customer')`) are
     `requireEmployee`; `PATCH /api/users/:id` (ban, unban, assign, role) and
     `POST /api/users/:id/credit` are `requireOwner` (r2 `api/src/domains/accounts/users/routes.ts:16-19`).
     `GET /api/employees` is `requireEmployee`, `PATCH /api/employees/:id` is `requireOwner`
     (r2 `accounts/employees/routes.ts:10-11`). `POST /api/crm/assignments` and every
     `/api/crm/assignment-rules*` route are `requireOwner` (r2 `crm/assignments/routes.ts:17-23`,
     mounted at `/api/crm`, r2 `app.ts:160`). `GET /api/leads/summary` and `/api/leads/assignees`
     are `requireOwner` (r2 `crm/funnel/routes.ts:11,13`). `POST /api/leads/assign` is `requireOwner`.
   - Viewer scoping in SQL for users, leads, orders, refiner orders and the inbox
     (r2 `api/src/db/users/sql/get_all.sql`, `api/src/db/crm/inbox/sql/list.sql`), and 403
     `NotAssigned` on a single read the employee does not hold.
   - `assertOwnerAssigns`: a non-owner body that carries `assigned_to_id` is refused with 403
     (r2 `api/src/domains/crm/assignments/rules.ts:45-49`, called at r2 `crm/leads/controller.ts:57,65`).
   - Contracts: `Role`, `StaffRole`, `UserPatch.role`, `EmployeePatch`, `AssignmentRule` (+New,
     +Patch), `AssignmentRuleMember` (+Patch), `AssignBody`.
   - The e2e seed makes the admin an `owner` and seeds no employee
     (r2 `api/scripts/seed-e2e-users.mjs`).
   - Migration numbers 311-313 are taken. The People migrations below take the next free numbers
     at merge time (314 and on).
3. **roles-2 breaks the built Leads screens for an employee** (R1). Lane L7 fixes the part that
   needs no decision. Merge it in the first batch after roles-2 if any employee uses staging.

## 1. People screens

Rows P1-P8 are built (`frontend/app/admin/leads`). Rows P9-P36 are not.

| # | Screen or part | Figma | Built? | API routes (api · client) | Contracts | Components (`packages/components`) | States drawn (ruling 175) | Open design questions | Verdict |
|---|---|---|---|---|---|---|---|---|---|
| P1 | Leads list | [34:2477](https://www.figma.com/design/5cEytffOkxIfqdRWFaTWpl/People?node-id=34-2477), mobile [34:2661](https://www.figma.com/design/5cEytffOkxIfqdRWFaTWpl/People?node-id=34-2661); Row 625:17406 (Selectable 688:23679), Filters 503:3422, Actions 506:3566 | yes, `frontend/app/admin/leads/` | `GET /api/leads` y · `useLeads`; `GET /api/leads/summary` y, r2 owner-only · `useLeadSummary`; `GET /api/leads/export` y · `exportLeads`; `POST /api/leads/assign` y, r2 owner-only · `useAssignLeads`; `GET /api/pricing/lead-estimates` y · `useLeadEstimateTotals` | `LeadPage`, `LeadView`, `LeadSummary`, `LeadListQuery` | all present; the DataTable fit/fill column mode is missing | Library Table Default, Empty, Loading; mobile row Selectable; archived selection | items 7, 8, 25, 57, 91 (fit/fill grid: Library ask approved, not drawn, not published); item 6 (ten per page, only in the unmerged `leads-table` lane 4eb4c198; dev still has `PAGE_SIZE = 25`, `LeadsScreen.tsx:59`); S11 (item 17, deferred); state-gaps 10 and 14 | BUILT. L7 READY after roles-2; L15 BLOCKED on the Library Table grid |
| P2 | Leads stat tiles and funnel | Tile 31:895, Funnel 186:3545; response-rate options [661:3319](https://www.figma.com/design/5cEytffOkxIfqdRWFaTWpl/People?node-id=661-3319) | yes, `leads/_components/LeadStatTiles.tsx` | `GET /api/leads/summary` y, r2 owner-only · `useLeadSummary` | `LeadSummary` | present | Default; no employee variant | S11; D10 (what an employee sees) | BUILT. Employee view waits on D10 (L7b) |
| P3 | Lead activity feed | Feed 207:4792, Item 645:145 (8 kinds), Kind=Lead created 692:23622, its instance [692:23632](https://www.figma.com/design/5cEytffOkxIfqdRWFaTWpl/People?node-id=692-23632) | yes, `leads/_components/LeadActivityFeed.tsx`, `leads/_lib/activity.ts` | `GET /api/activity` y · `useLeadActivity` | `ActivityEntry`, `ActivityFilter` | present | 8 kinds drawn; code knows 12 keys | S7, S8 open; items 92, 93, 97 decided one "Became a lead from {source}" row; state-gaps 16, 19 | The created row is READY after roles-2 (L4) |
| P4 | New lead drawer | 571:5146 (Form 571:4396) | yes, `leads/_components/NewLeadDrawer.tsx` | `POST /api/leads` y · `useCreateLead`; r2 refuses `assigned_to_id` from an employee, and the drawer always sends it (`NewLeadDrawer.tsx:76`) | `LeadPatch` | present | Default, Saving, Error x Desktop, Mobile | the annotation says Assigned to is fixed to self for an employee (ruling 155) and prefilled by auto-assign (156); D11 | BUILT; breaks for an employee after roles-2 (R1) -> L7 |
| P5 | Assign leads drawer | 572:21813 (Picker 572:4820, Row 572:4721) | yes, `leads/_components/AssignLeadsDrawer.tsx` | `POST /api/leads/assign`, `GET /api/leads/assignees` y, r2 owner-only · `useAssignLeads`, `useLeadAssignees` | `LeadAssignBody`, `LeadAssignee` | present | Default, Empty search, Assigning | none | BUILT. Owner-only in L7; lifted for customers in L1 (F5) |
| P6 | Convert and Delete dialogs | Convert 272:4671, Delete 350:9133 | yes, `ConvertDialog.tsx`, `DeleteLeadDialog.tsx` | `POST /api/leads/:id/convert`, `DELETE /api/leads/:id`, `POST /api/leads/:id/restore` y · `useConvertLead`, `useArchiveLead`, `useRestoreLead` | `LeadConvertBody` | present | one each | none open | BUILT |
| P7 | Lead entity | [34:2496](https://www.figma.com/design/5cEytffOkxIfqdRWFaTWpl/People?node-id=34-2496), mobile [34:2702](https://www.figma.com/design/5cEytffOkxIfqdRWFaTWpl/People?node-id=34-2702); Header 189:3555 (Default, Archived, No location), Estimate 181:3143, Details 189:3819, Timeline 179:2960, Contact info 212:4022, Documents 216:5285, Library Chat | yes, `leads/[id]/` | all exist with hooks in `packages/client/src/leads/queries.ts` | all present | present | per set | `FOLLOWUPS.md:202` (named document kinds); api-gaps-people §2 row 11 (lead number format); S7; D12 (403 for an employee) | BUILT. Viewer fixes in L7 |
| P8 | Add item and Edit contact drawers | Add item 559:19655 (Form 559:19505), Edit contact 559:20472 (Form set 599:18265) | yes, `AddItemDrawer.tsx`, `EditContactDrawer.tsx` | estimate item routes and `PATCH /api/leads/:id` y | present | present | Desktop, Mobile | the Library Add Item drawer 1286:7201 replaces 559:19655 after a publish (`people-comments-log.md:165`) | BUILT |
| P9 | Customers list | [37:2229](https://www.figma.com/design/5cEytffOkxIfqdRWFaTWpl/People?node-id=37-2229), mobile [37:2538](https://www.figma.com/design/5cEytffOkxIfqdRWFaTWpl/People?node-id=37-2538); Table 206:6882 (Layout x Filled, Empty), Row 625:1208 (Desktop 635:7125, Mobile), Filters 564:8209, Actions 564:8174 (Show export, assign, delete x Selection) | NO | `GET /api/users` y, but it takes no query (`accounts/users/controller.ts:11-13`), has no WHERE, LIMIT or total and lists staff and anonymous users (`db/users/sql/get_all.sql:29-30`) · NO; totals line "312 customers · 24 with open orders" NO; export NO; `GET /api/employees` y · `useEmployees`; `GET /api/users/names` y · `useUserNames`; `POST /api/crm/assignments` r2 · NO | `AdminUser` yes; `UserListQuery`, `UserPage`, `CustomerTotals` NO | AdminHeader, DataTable, TableActions, Chip, Select, Input, EmptyState present; fit/fill column mode missing | Filled, Empty (desktop and mobile). The Empty variants carry the Library sample copy "Your cart is empty" (F3) | D1 (the chip reads "Users"); D2 (who is a customer); D3 (Delete); Source column has no data (api-gaps-people §1 row 13, D4); no Assign picker drawn for customers (F5); items 7-8 (column widths) | READY after roles-2 + L1 + L2 (L6). Source column after L14 |
| P10 | Customers tiles | Row 603:21354, Unassigned card [612:22414](https://www.figma.com/design/5cEytffOkxIfqdRWFaTWpl/People?node-id=612-22414), Tile 603:21158, Top tile 603:21207 | NO | the unassigned list = `GET /api/users?assigned_to=unassigned` after L2; the "Missing SMS consent" count NO | NO | present | Default, Loading, Empty | S10 open ("pick the KPI cards one at a time") | BLOCKED on S10 (D16) |
| P11 | Customer entity shell and header | [37:2248](https://www.figma.com/design/5cEytffOkxIfqdRWFaTWpl/People?node-id=37-2248), mobile [37:2558](https://www.figma.com/design/5cEytffOkxIfqdRWFaTWpl/People?node-id=37-2558); Header 172:5920 (Active 172:5921, Banned [172:5936](https://www.figma.com/design/5cEytffOkxIfqdRWFaTWpl/People?node-id=172-5936)); State 172:6159 (Active, Banned, Deletion requested 263:7611) | NO | `GET /api/users/:id` y · `useAdminUser`; `PATCH /api/users/:id` with `assigned_to_id` y, r2 owner-only · NO; `GET /api/employees` y · `useEmployees`; the city in the meta line from the default row of `GET /api/addresses?user_id=` y · `useAddressBook` | `AdminUser`, `UserPatch` | EntityHeader, Badge, Select, Breadcrumb present | Active, Banned (desktop only, item 98); Deletion requested as a badge only, no header variant | items 34, 60, 94, 98, 100 (New order in the header; none on a banned customer; the main hides it and the screens override it on); item 101 (the Library update is not accepted in People); D12 | READY after roles-2 + L1 (L5). New order in L11 |
| P12 | Ban dialog | [350:9135](https://www.figma.com/design/5cEytffOkxIfqdRWFaTWpl/People?node-id=350-9135) (Reason required, Expires, "Leave empty for a permanent ban") | NO | `PATCH /api/users/:id` `{banned, ban_reason, ban_expires}` y, r2 owner-only · NO; the API refuses a reason under 3 characters (`accounts/users/rules.ts` `assertBanReasonGiven`) | `UserPatch` | Dialog, Input, DatePicker present | one; the Banned header shows Unban | api-gaps-people Q6 (expiry on the badge) | READY after roles-2 (L5) |
| P13 | Details card and Edit details drawer | Card 191:3986 (Line 197:6856); Drawer [513:12003](https://www.figma.com/design/5cEytffOkxIfqdRWFaTWpl/People?node-id=513-12003) (Form 401:4698: Phone, Email, Texts) | NO | read: `GET /api/users/:id` y. `phone_number_verified` is in the contract (`contracts/src/auth/users.ts:24`) and in no SELECT (G4). Write: NO staff route edits a customer's phone or email | `AdminUser`; a write shape NO | present | Desktop, Mobile | D7 (staff editing sign-in factors, ruling 91) | Card READY (L5). Drawer BLOCKED on D7 |
| P14 | Addresses card and Add address drawer | Locations: Customer Addresses [4:638](https://www.figma.com/design/fPmV8BtXMi3XboyKNKUGP9/Locations?node-id=4-638) (instances 379:5028, 379:5054), Address Row 4:15, Add Address drawer [5:639](https://www.figma.com/design/fPmV8BtXMi3XboyKNKUGP9/Locations?node-id=5-639) (Form 5:435), Map placeholder 18:371 | NO | `GET /api/addresses?user_id=` y · `useAddressBook`; `POST /api/addresses?user_id=` y · NO; `POST /api/addresses/:id/default?user_id=` y · NO; `GET /api/addresses/suggestions` and `/suggestions/:place_id` y · NO | `AddressBookEntry`, `AddressWriteBody` | Autocomplete, Drawer present; the Map placeholder is a Locations part (route-local) | card Desktop, Mobile; Map Default, Empty, Loading, Error | the lane env has no Places key (`FOLLOWUPS.md:157-164`), so the e2e spec is `@maps` | Card READY (L5). Add address READY after L5 (L12) |
| P15 | Customer Orders card | Orders file: Orders card [1271:29638](https://www.figma.com/design/ymmNlCDLVIfanpRQ7QHMIs/Orders?node-id=1271-29638); instances 195:6191, 195:6241 (Export, Delete, New order off, item 60) | NO | `GET /api/orders?user_id=` y · `useOrders` | `OrderList` | DataTable present; the state badge is `frontend/app/admin/orders/_components/OrderState.tsx` (lift in L1) | Layout x State x Open (Orders library) | D21 (an employee sees only the orders assigned to them) | READY after L1 + L5 (L10) |
| P16 | Customer Timeline card | Card 198:6526 (Layout x Open), Row 197:6861 (Kind icon swap) | NO | `GET /api/customers/:id/timeline` y · `useCustomerTimeline`; rows come ascending and unpaged (`db/crm/timeline/sql/for_customer.sql:108`); an order row has no value or lot count (`for_customer.sql:76-85`, G11) | `CustomerTimeline` (no `detail`) | DataTable present | Open, Closed; no Empty or Loading | S7 (same icons as leads?) -> D18; state-gaps 18 (`sms` against `text`) | READY after L5 (L10), with G11 |
| P17 | Customer messages and calls | Library Chat (instances 37:2326, 37:2620; View Messages, Calls) | NO | `GET /api/sms?user_id=` y · `useConversation`, typed `SmsMessage[]` while the API returns `SmsThreadMessage[]` (`packages/client/src/crm/queries.ts:17-23`); `POST /api/sms` y · `useSendSms`; `POST /api/images` y · `uploadImage`; call rows come from the timeline | `SmsThreadMessage`, `SmsSendBody` | Chat, Message, CallEvent present; `MessagesCard` lives in `leads/[id]` (lift in L1) | Library Chat states | the call button: no softphone UI (rulings 93, 96; S24) | Messages READY after L5 (L10). Call BLOCKED on S24 |
| P18 | Credit card and Adjust credit drawer | Card [195:6428](https://www.figma.com/design/5cEytffOkxIfqdRWFaTWpl/People?node-id=195-6428) (Layout x Open), Row 262:8278 (Kind Credit, Debit), Drawer [513:7222](https://www.figma.com/design/5cEytffOkxIfqdRWFaTWpl/People?node-id=513-7222) (Layout x Mode Adjust, Set balance; Form 527:7732); Dialog 350:9134 kept "until Jacob's word" (`people-comments-log.md:101`) | NO | balance = `AdminUser.dorado_funds` y; `POST /api/users/:id/credit` `{op, amount}` y, r2 owner-only, no reason · NO; a staff ledger read NO (`GET /api/transactions` reads the caller only, `transactions/ledger/routes.ts:9`) | `UpdateCreditBody` (no `reason`), `AccountTransaction`; a staff ledger view NO | present | Credit, Debit; Adjust, Set balance | api-gaps-people Q8, Q9; ledger types Reserve and Released are not drawn (ruling 175, F6); D5, D6; the Set balance pin 1972370466 has no recorded approval | READY after roles-2 + L2 + L10, on D5 and D6; migration (L13) |
| P19 | Payout accounts card and Add payout account | Card 195:6599 (Row 172:5826); Payments: Payout Accounts 60:1277 (Default, Empty), Row 60:1182, drawer [60:1359](https://www.figma.com/design/GPSOCeWTjc7pDsQBs4gFt4/Payments?node-id=60-1359), Bank Link 59:1169 | NO | `GET /api/accounts/:id/bank-links` y · `useLinkedAccounts`; send and resend y · `useSendBankLink`, `useResendBankLink`; a default flag NO (api-gaps-people §1 row 33); the rail word ("ACH · Chase") is not on `LinkedAccount` | `LinkedAccount` | present | Bank Link Idle, Linking, Linked, Failed; drawer 8 states | S21 (the whole flow), ruling 160, api-gaps-people Q10 | BLOCKED on S21 (D15) |
| P20 | Notes card and Add note drawer | Card 195:6740; Drawer [440:9643](https://www.figma.com/design/5cEytffOkxIfqdRWFaTWpl/People?node-id=440-9643) (Form 440:9414, "0 / 500") | NO | `GET /api/notes?user_id=` y · NO; `POST /api/notes` `{user_id, body}` y · NO | `NoteView`, `NoteCreateBody` | Textarea, Drawer present | Layout only, no Empty | none | READY after roles-2 + L1 (L5) |
| P21 | Customer Value card | [404:5011](https://www.figma.com/design/5cEytffOkxIfqdRWFaTWpl/People?node-id=404-5011) (Metric All, Payouts, Profit x Layout), Tooltip 411:6415, Hover 475:3717 | NO | NO (payouts, profit, orders, average order and a monthly series per customer: pricing) | NO | LineChart, Stat, Chip present | per Metric | the profit definition (ruling 123); D14 | BLOCKED on G21 |
| P22 | New order from the customer header | header button 1 on 37:2248 / 37:2558 (item 60); the Create Order drawer (Orders file, built) | drawer yes, `admin/orders/_components/CreateOrderDrawer/` (props `initial`, `locked.customer`) | `POST /api/orders/admin` y · `useCreateAdminOrder` | `AdminOrderCreate` | present | drawer states built | items 34, 94, 100; D20 | READY after L5 (L11) |
| P23 | Employees list | [75:4353](https://www.figma.com/design/5cEytffOkxIfqdRWFaTWpl/People?node-id=75-4353), mobile [75:4666](https://www.figma.com/design/5cEytffOkxIfqdRWFaTWpl/People?node-id=75-4666); Table 206:7873, Row 625:17405 (Name, Phone, Email, Role, Assigned orders, Status), Head 72:2051 | NO | `GET /api/employees` y · `useEmployees`, but it returns `{id, user_id, role, enabled, name}` for enabled rows only (`db/auth/employees/sql/get_all.sql:6`); email, phone, counts, status, filters and search NO | `EmployeeSummary` (thin); `EmployeePatch` r2; a directory view NO | present | Layout only, no Empty | D8 (the design draws Owner, Admin, Agent, Driver and Invited; r2 `Role` is owner or employee; no invite fact, api-gaps-people §1 rows 16-17) | READY after roles-2 + L1 + L3, on D8 (L8). Rows link nowhere until P25 |
| P24 | Auto-assign card | [453:7669](https://www.figma.com/design/5cEytffOkxIfqdRWFaTWpl/People?node-id=453-7669) (instances 453:7670, 453:7768; annotation "Owner only") | NO | r2: `GET`, `POST /api/crm/assignment-rules`, `PATCH /api/crm/assignment-rules/:id`, `GET`, `POST /api/crm/assignment-rules/:id/members`, `DELETE /api/crm/assignment-rules/:id/members/:user_id` · NO | `AssignmentRule`, `AssignmentRuleMember` (r2) | Select, Chip, Switch present | one | no drawn control adds an eligible employee; no "no rule yet" state (F4) | READY after roles-2 + L1 (L8) |
| P25 | Employee entity | [78:2727](https://www.figma.com/design/5cEytffOkxIfqdRWFaTWpl/People?node-id=78-2727), mobile [77:4959](https://www.figma.com/design/5cEytffOkxIfqdRWFaTWpl/People?node-id=77-4959); Employees Header [442:6218](https://www.figma.com/design/5cEytffOkxIfqdRWFaTWpl/People?node-id=442-6218) (Viewer x Layout, 0 instances); Details 207:4586; Profile 442:6392; Load 442:6441; Configuration 444:6701; Assigned work 444:7508. The owner drafts 446:6848 and 446:7233 are not in the 2026-12-12 dump | NO | `GET /api/employees/:id` NO (G6); `PATCH /api/employees/:id` r2 · NO; load counts NO | NO | present | header Viewer Owner, Employee; Assigned work Default, Empty, Loading | item 99 (which header set, keep Message and Edit, a delete word for 77:4962); item 95; comment 1970296424 (where Assigned work goes, unanswered) | BLOCKED on item 99 (D9) |
| P26 | Employee Performance | [438:5721](https://www.figma.com/design/5cEytffOkxIfqdRWFaTWpl/People?node-id=438-5721) (Tab Conversion, Profitability x Layout), Stats 456:7724, Tooltip 463:7694, Chart point 475:3756 | NO | NO (conversion per employee per month: crm; profit, margin, payout volume: pricing) | NO | LineChart, Stat, Chip present | per Tab; Stats Loading | D14 | BLOCKED (G22 and P25) |
| P27 | Employee Activity card | 207:4723 | NO | `GET /api/activity?employee_id=` y · `useLeadActivity` takes no `employee_id`; offset and total NO ("Showing 3 of 52") | `ActivityFilter` | DataTable present | Layout only | S7 | BLOCKED behind P25 (gap G23, size S) |
| P28 | Employee Top customers | 423:6889 | NO | NO (profit per customer per employee: pricing) | NO | present | Layout | D14 | BLOCKED (G22) |
| P29 | Employee drawers | Assigned leads 519:13082 (List 518:12442), Top customers 519:13547 (List 518:12624), Orders [549:13043](https://www.figma.com/design/5cEytffOkxIfqdRWFaTWpl/People?node-id=549-13043) (List 549:11781), Toolbar 543:9009, Inline add 547:10803 | NO | `GET /api/leads?assigned_to=` y · `useLeads`; `GET /api/orders?assigned_to_id=` y · `useOrders`; reassign `POST /api/leads/assign`, `POST /api/crm/assignments` (owner) | present | Drawer, DataTable present | Default, Loading, Selected, Empty, Adding x Layout | approved: Toolbar and the Orders drawer and list (`people-comments-log.md:182-183`); mobile row selection asked (`people-comments-log.md:125`) | BLOCKED behind P25 (it opens them) |
| P30 | Employee KPIs | PROPOSAL 566:15347 | NO | NO | NO | none | none | a proposal, not approved | BLOCKED |
| P31 | Inbox | [37:2630](https://www.figma.com/design/5cEytffOkxIfqdRWFaTWpl/People?node-id=37-2630), mobile [37:2644](https://www.figma.com/design/5cEytffOkxIfqdRWFaTWpl/People?node-id=37-2644); Row 172:2701 (Unread x Channel icon swap x Owner) | NO | `GET /api/inbox` y, no filter, paging or total · NO; `PATCH /api/inbox/:key/read` y · NO; threads `GET /api/sms?user_id=` or `?number=` y · `useConversation`, `useLeadMessages`; `POST /api/sms` y, no branch for an unknown number | `InboxConversation`; `InboxFilter` NO | Chat present; the `voicemail` glyph is not in `packages/icons` (item 85) | Unread True, False; no Empty or Loading list | approval not recorded; D13; mobile "selecting navigates" has no target frame (F7); api-gaps-people Q4 is answered by the drawn "Owner" label | READY after roles-2 + L1, on D13 (L9) |
| P32 | Inbox banners | proposal 669:691 | NO | none | none | none | 14 banners | S9, parked by Jacob | BLOCKED |
| P33 | Call (softphone) | no People frame; Global Call Banner [12:302](https://www.figma.com/design/Z6veQwny6uWfx2qochRU4D/Global?node-id=12-302), placement 13:338 | NO | `POST /api/calls/token`, `POST /api/calls/presence` y · NO | `CallToken` | no softphone component (ruling 96) | 10 states | S24 | BLOCKED on S24 |
| P34 | Email compose | not drawn | NO | ruling 15 (email is manual); the lead documents Send exists | none | none | none | not drawn | BLOCKED (no design) |
| P35 | Users table | 206:7207 (0 instances, no screen) | NO | none | none | none | none | D1 | not to build (D1) |
| P36 | "Not assigned to you" state | not drawn | NO | r2 answers 403 `NotAssigned` on a lead, customer or order the employee does not hold | none | EmptyState present | none | D12, F2 | BLOCKED on F2 (a Figma ask; under ruling 154 it needs a drawing, not an approval) |

## 2. API gaps for People

Sizes: S = under an hour inside a lane; M = most of one lane; L = its own lane or more. "Client" =
`@dorado/client` work only. Gaps G1-G20 block a READY screen. G21-G26 belong to BLOCKED screens and
are listed so nobody starts them early.

| G | What is missing | Needed by (lane) | Domain · tables | Size | Migration |
|---|---|---|---|---|---|
| G1 | `GET /api/users` as the Customers list: `UserListQuery` (q over name, phone, email; `state` Active, Banned, Deletion requested; `assigned_to` id or `unassigned`; `open_orders` any, open, none; `credit` any, has, none; `last_contact` window; `sort`, `direction`; `page`, `page_size`) parsed strictly, filtered and paged in SQL, answered as `UserPage {rows, total}`. Customers only: no staff, no anonymous users (D2). Mirror `LeadListQuery` and `db/leads/sql/filter.sql`. Keep roles-2's viewer clause | P9 (L2) | accounts · `auth.users` (+ `orders.orders`, `crm.sms_messages`, `crm.calls`, `media.emails`, `crm.notes` in the existing subqueries) | M | maybe: an index if `audit:query-paths` asks for one on `auth.users(role)` or `banned` (api-gaps-people §1 row 24 says neither is indexed) |
| G2 | The totals line "312 customers · 24 with open orders": `GET /api/users/summary` -> `CustomerTotals {customers, with_open_orders}`, mounted before `/:id` | P9 (L2) | accounts · `auth.users`, `orders.orders` | S | no |
| G3 | Export of the selected or filtered customers: `GET /api/users/export` (CSV built in SQL, as `db/leads/sql/export.sql`) | P9 Actions "Show export" (L2) | accounts · `auth.users` | S | no |
| G4 | `AdminUser.phone_number_verified` is declared (`packages/contracts/src/auth/users.ts:24`, kept by `AdminUser` at :41) and selected by none of `db/users/sql/get_one.sql`, `get_all.sql`, `get_admins.sql`, so it is `undefined` on the wire. The Details card draws a verified badge per channel | P13 (L2) | accounts · `auth.users` | S | no |
| G5 | `GET /api/employees` as a directory: every staff user (enabled or not) with email, phone, the permission role (`auth.users.role`), the title (`auth.employees.role`), `enabled`, and counts of open orders, open leads and customers assigned. Query `status` (default `active`, so the Driver and Assigned to selects keep today's rows), `role`, `q`, `sort`. Answer a superset of `EmployeeSummary`, so every caller stays valid | P23 (L3) | accounts · `auth.employees`, `auth.users`, `orders.orders`, `leads.leads` | M | no |
| G6 | One employee: `GET /api/employees/:id` by user id (roles-2 already writes `db/auth/employees/sql/get_one.sql`) | P25 later, P23 row link (L3) | accounts · `auth.employees`, `auth.users` | S | no |
| G7 | The lead-created activity row reads "Became a lead from {source}" (items 92, 97) instead of "Added as a lead" (`db/crm/activity/sql/list.sql`, state-gaps 19). With no source: "Became a lead" | P3 (L4) | crm · `leads.leads`, `leads.sources` | S | no |
| G8 | What an employee gets from `GET /api/leads/summary`: today (r2) 403. Default D10: `requireEmployee` and scoped to the viewer's leads | P2 (L7b) | crm · `leads.leads`, `crm.targets` | M | no |
| G9 | A lead an employee creates: r2 refuses `assigned_to_id` from a non-owner, and with no enabled lead rule the lead lands unassigned and leaves the creator's scoped list. Default D11: the server assigns the creator when no rule does | P4 (L7b) | crm · `leads.leads`, `crm.assignments` | S | no |
| G10 | An employee e2e user and a Playwright `employee` project (rulings 130, 155; `docs/waves/roles-and-assignment.md` "one spec per viewer") | every viewer spec (L7) | `api/scripts/seed-e2e-users.mjs`, `frontend/playwright.config.ts`, `frontend/shared/tests/auth.setup.ts` | S | no |
| G11 | Customer timeline order rows carry the order's value and lot count ("$13,346.09 · 6 lots", Card 198:6526): reuse the `/*__order_estimated_value__*/` fragment that `db/orders/repo.ts:53` already substitutes, return them as fields, and add them to `CustomerTimeline`. The frontend only formats them | P16 (L10) | crm · `db/crm/timeline/sql/for_customer.sql` (+ `orders.orders`, `orders.lots`) | S-M | no |
| G12 | Client functions for routes that exist: `usePatchCustomer`, `useCustomerNotes`, `useAddCustomerNote` (L5); `useCustomerThread` typed `SmsThreadMessage[]` (fix of `useConversation`, L10); `useAddressSuggestions`, `usePlaceDetails`, `useCreateAddress`, `useSetDefaultAddress` (L12); `useAssign` over `POST /api/crm/assignments` (L6); the rule hooks (L8); `useInbox`, `useMarkRead` (L9) | P11-P20, P24, P31 | client · `packages/client/src` | S each | no |
| G13 | Inbox filter and counts: `InboxQuery` (`channel`, `owner` id or `unassigned`, `q`, `page`, `page_size`) on `GET /api/inbox`, applied after the `grouped` CTE, answered as `InboxPage {rows, total, unread}` for "12 conversations · 4 unread" and "12 matching" | P31 (L9) | crm · `crm.sms_messages`, `crm.calls`, `auth.users`, `leads.leads` | S-M | no |
| G14 | A reply to a number that is neither a customer nor a lead: `SmsSendBody` needs exactly one of `user_id`, `lead_id` (`packages/contracts/src/computed/crm.ts`), so an `unknown` conversation cannot be answered (api-gaps-people §1 row 27). Default D13: no new send branch; an "Add as lead" action creates the lead, then the reply uses `lead_id` | P31 (L9) | crm · `leads.leads`, `crm.sms_messages` | S | no |
| G15 | The `voicemail` glyph in `@dorado/icons` (item 85: in the Icons file, not in `packages/icons`) for the Inbox channel icon | P31 (L9) | `packages/icons` | S | no |
| G16 | A reason on every manual credit movement: `payments.ledger.reason text` (additive), `UpdateCreditBody.reason` (contract at `contracts/src/auth/users.ts:81`), required by `transactions/credit/rules.ts` for add, subtract and edit (Set balance is `op: 'edit'`), written by `adjustDoradoCredit` (`transactions/credit/service.ts:14-37`) | P18 (L13) | transactions · `payments.ledger` | S | YES (additive column) |
| G17 | Staff read of one customer's ledger: `GET /api/users/:id/transactions` (handler in `transactions/ledger`, mounted beside `/credit` in `accounts/users/routes.ts`, `requireEmployee` + the assigned-customer guard). Each row carries the type, a signed label, the order reference (`PO-`/`SO-`), the reason, the actor id and the balance after the row, all from SQL (a window over `occurred_at`) | P18 (L13) | transactions · `payments.ledger`, `orders.orders` | S-M | no |
| G18 | A fresh step-up on credit adjust, if D5 stands (ruling 112, override class). Reuse the freshness check the order overrides use | P18 (L13) | accounts / transactions | S | no |
| G19 | A customer's source: `leads.leads.converted_user_id` (D4), written by `convert()` (`crm/leads/service.ts:130-175`) in its transaction; the list and the detail read return `source_label` ("Lead · {source}" or "Self-created") | P9 Source column (L14) | crm · `leads.leads`, `leads.sources`; accounts reads it | M | YES (additive column + index; a backfill only if Jacob vetoes D4) |
| G20 | Assign many customers at once: `POST /api/crm/assignments` takes one subject (`AssignBody`). Default: the client loops, as `useArchiveLeads` does; a list body is optional later | P9, P10 Assign (L6) | crm · `crm.assignments`, `auth.users` | S | no |
| G21 | Customer value: payouts, profit (ruling 123), order count, average order and a monthly series per customer | P21 (not laned) | pricing (+ orders) | L | maybe |
| G22 | Employee performance and top customers: leads converted, conversion rate, first response per month (crm, M); profit, margin, payout volume, top customers by profit (pricing, L) | P26, P28 (not laned) | crm + pricing | L | maybe |
| G23 | Activity paging for one employee: `ActivityFilter` gains `offset` and the read returns a total ("Showing 3 of 52") | P27 (not laned) | crm | S | no |
| G24 | Payout account default: `payments.bank_links.is_default` with a partial unique index per user; the rail word on `LinkedAccount` | P19 (not laned) | transactions · `payments.bank_links` | S | YES |
| G25 | Staff edit of a customer's contact (only if Jacob rejects D7) | P13 drawer (not laned) | accounts · `auth.users` | M | no |
| G26 | Customers tile counts (not contacted yet, missing SMS consent) | P10 (not laned) | accounts | S | no |

## 3. Lanes

Each lane is one test agent (failing tests first, from the frames, the rulings and the contracts),
one lane agent, then one reviewer who mutates the code to prove the tests bite (ruling 153). Each is
sized for about 90 minutes. Each lane writes its Playwright specs beside its route (ruling 130); see
D17 for who runs them.

### 3.0 Before the first lane (no code; can start now)

Orchestrator:

- Write `docs/waves/people-port.md` (scope, this lane list, the decisions as Jacob answers them).
  Lanes do not edit it; that keeps docs out of every lane's file list.
- Update `docs/design/state-catalogue.md` (ruling 175): Customer state has a Figma node now
  (Deletion requested 263:7611; the catalogue at :249 and `state-gaps.md` row 11 say "not drawn").
  Add rows for the credit ledger kinds (Credit, Debit, Reserve, Released; only two drawn), the
  employee status (Active, Disabled, Invited), and the inbox channel glyphs (Row 172:2701 has a
  Channel icon swap now).

Figma asks to the People worker (one worker at a time; each new thing pinned NEW, ruling 154):

- F1 (D1): the People chip "Users" reads "Customers" on every People Admin Header.
- F2 (D12): a "Not assigned to you" state for the lead, customer and order entity screens, from the
  Library EmptyState.
- F3: the Customers Table Empty variants (206:6870 desktop, 206:6881 mobile) carry the Library
  sample "Your cart is empty / Metals you add will sync across your devices". Customer copy is needed.
- F4: the Auto-assign card 453:7669: a control that adds an eligible employee, and a "no rule yet"
  state.
- F5: the Customers list Assign action: instance the Leads Assign drawer 572:21813 for customers
  (ruling 168: a part moves when a second feature instances it).
- F6 (D6): Credit Row 262:8278 gains Kind=Reserve and Kind=Released.
- F7 (D13): the Inbox composer state for an unknown number, and what "selecting navigates" opens on
  mobile (37:2644 has no conversation frame).
- F8 (D8): the Employees table Role and Status values.
- F9 (D7): Edit details Form 401:4698 edits the SMS consent stamp only.
- F10 (item 100): the Active customer header main 172:5921 shows New order by default.

### 3.1 Order and categories

Category A = READY, no owner decision needed to finish. Category B = READY, finishes on a default in
section 5 that Jacob can veto. Category C = BLOCKED.

| Batch | Lanes (run in parallel inside a batch) | Starts when |
|---|---|---|
| 1 | L1 `people-shell` (A), L2 `customers-list-api` (A), L3 `employees-api` (A), L4 `lead-created-row` (A) | roles-2 merged and gated |
| 2 | L5 `customer-screen` (A), L6 `customers-list` (A), L7 `leads-viewer` (A), L8 `employees-list` (B) | L1 merged; L6 also needs L2; L8 also needs L3 |
| 3 | L10 `customer-activity` (A), L11 `customer-new-order` (A), L12 `customer-addresses` (A), L7b `leads-employee-api` (B), L9 `inbox` (B) | L5 merged (L10, L11, L12); L7 merged (L7b); L1 merged (L9) |
| 4 | L13 `customer-credit` (B, migration), then L14 `customer-source` (B, migration) | L13 after L2 and L10; L14 after L2 and L6; one migration per gate, numbered at merge |
| blocked | L15 `leads-table-fit-fill` (C) | the Library Table grid (item 91) is drawn and Jacob publishes it; after L7, L6, L8 |

Not laned (section 1 verdicts): employee screen P25-P29 (item 99, G6, G22, G23), Value card P21
(G21), Payout accounts P19 (S21), Customers tiles P10 (S10), Edit details P13 (D7), Call P33 (S24),
Email P34 (no design), Inbox banners P32 (S9), Employee KPIs P30.

Count: 16 lanes. 10 in category A, 5 in B, 1 in C.

### 3.2 Shared files (the only overlaps; the orchestrator merges these hunks)

- `packages/client/src/index.ts` (one `export *` line per new module) and
  `packages/client/src/keys.ts` (one namespace block per module): L2 (`users`), L3 (`employees`),
  L5 (`customers`), L6 (`assignments`), L8 (`assignmentRules`), L9 (`inbox`), L12 (`places`),
  L13 (`credit`). Different blocks; no lane edits another lane's block.
- `api/src/domains/accounts/authorization/admin-routes.json` (the staff route census, sorted): L2,
  L3, L13 each add lines.
- `packages/contracts/src/auth/users.ts`: L2, then L13, then L14 (sequenced by the batches).
- `packages/contracts/src/computed/crm.ts`: L9 (inbox shapes) and L10 (`CustomerTimeline`) in batch
  3. Different exports; merge one, rebase the other.
- `frontend/app/admin/customers/[id]/_components/Screen.tsx`: L5 creates it; L10 and L13 mount
  cards in it (sequenced). L11 and L12 do not touch it.
- `frontend/app/admin/_components/PeopleChips.tsx`: L1 creates it with a `live` flag per chip.
  Lanes do not edit it; the orchestrator sets `live` for a route in the merge commit of the lane that
  builds that route.

### L1 `people-shell` (A, frontend only, no migration)

- **Goal.** Give the People area one chip row and the routes table entries, and lift the four parts
  that the new People screens share out of the Leads and Orders routes. After this lane a screen lane
  creates new files only.
- **Screens and nodes.** The People chips in the Admin Header of 34:2477, 37:2229, 75:4353, 37:2630
  (labels as drawn: Leads, Users, Employees, Inbox, until F1); no new frames.
- **Routes and client functions.** None.
- **Creates.** `frontend/app/admin/_components/PeopleChips.tsx`;
  `frontend/app/admin/_components/EntitySection.tsx` (moved from
  `frontend/app/admin/leads/[id]/_components/LeadSection.tsx`);
  `frontend/app/admin/_components/MessagesCard.tsx` (moved from `leads/[id]/_components/MessagesCard.tsx`);
  `frontend/app/admin/_components/AssignDrawer.tsx` (moved from `leads/_components/AssignLeadsDrawer.tsx`,
  generic over the subject word); `frontend/app/admin/_components/OrderState.tsx` (moved from
  `frontend/app/admin/orders/_components/OrderState.tsx`);
  `frontend/app/admin/{customers,employees,inbox}/layout.tsx` (the padding wrapper of
  `leads/layout.tsx`, no UI); `frontend/app/admin/_components/tests/{peopleChips.test.tsx,OrderState.test.tsx}`
  (the second moved from `orders/_components/tests/OrderState.test.tsx`).
- **Touches.** `frontend/shared/types/routes.ts` (`adminCustomers`, `adminEmployees`, `adminInbox`
  with `STAFF_ROLES`); `frontend/app/admin/_components/index.ts`;
  `frontend/app/admin/leads/_components/LeadsScreen.tsx` (use `PeopleChips`, delete `PEOPLE` at :61)
  and `leads/_components/index.ts`; `leads/[id]/_components/{index.ts,LeadScreen.tsx,DetailsCard.tsx,ContactCard.tsx,TimelineCard.tsx}`
  (new import paths); `frontend/app/admin/orders/_components/{index.ts,OrderCard.tsx,OrderHeader.tsx,OrderHeaderView.tsx}`
  and `orders/refiners/_components/RefinerHeader.tsx` (new import path); the moved tests' imports.
  Delete the four old files (ruling 16: delete, do not neuter).
- **Must not touch.** `api/**`, `packages/**`, any `page.tsx`, any behaviour of Leads or Orders,
  `LeadTable.tsx` (the `leads-table` lane holds it).
- **Depends on.** roles-2 merged (`routes.ts` is UU in roles-2).
- **Acceptance (reviewer).** `pnpm --filter @dorado/frontend typecheck` and `test` green with the
  Leads and Orders assertions unchanged (test ids such as `lead-card-*` still pass);
  `grep -rn "LeadSection\|AssignLeadsDrawer\|const PEOPLE" frontend/app` finds nothing; the new chip
  test pins four chips, their hrefs from `protectedRoutes`, `aria-current` on the active one and
  `disabled` while `live` is false. Mutation: point the Employees chip at the Leads path -> the chip
  test fails; restore the old `OrderState` import in `OrderCard.tsx` -> typecheck fails.
- **Parallel with.** L2, L3, L4 (no shared file).

### L2 `customers-list-api` (A, API + contracts + client, no migration expected)

- **Goal.** Make `GET /api/users` the Customers list: customers only, searched, filtered, sorted and
  paged in SQL, with a totals read and a CSV export (G1-G3). Close the `phone_number_verified`
  omission (G4).
- **Screens and nodes.** P9: 37:2229, 37:2538, Table 206:6882, Filters 564:8209 (Open orders, Credit,
  Assigned to, Last contact), the Admin Header totals line and "312 matching"; P13 (verified badge).
- **Routes.** `GET /api/users` (`UserListQuery` -> `UserPage {rows,total}`; guard `requireEmployee`
  and the viewer scope, as roles-2 leaves them); `GET /api/users/summary` -> `CustomerTotals`; `GET /api/users/export`
  (CSV). Mount both before `/:id`. Client: `useCustomers(filters)`, `useCustomerTotals()`,
  `exportCustomers(filters)` in `packages/client/src/users/queries.ts`; `keys.users.list(filters)`,
  `keys.users.totals()`.
- **Creates.** `api/src/db/users/sql/{filter.sql,page.sql,count.sql,totals.sql,export.sql}`;
  `api/src/db/users/tests/list.test.ts`; `api/src/domains/accounts/users/tests/list-http.test.ts`.
- **Touches.** `packages/contracts/src/auth/users.ts` (`UserListQuery`, `UserFilter`, `UserPage`,
  `CustomerTotals`, `CustomerSort`); `api/src/db/users/repo.ts`;
  `api/src/db/users/sql/{get_one.sql,get_all.sql,get_admins.sql}` (select `phone_number_verified`);
  `api/src/domains/accounts/users/{routes.ts,controller.ts,service.ts}`;
  `api/src/domains/accounts/authorization/admin-routes.json`; `packages/client/src/users/queries.ts`;
  `packages/client/src/keys.ts` (the `users` block only);
  `frontend/app/admin/orders/tests/createOrder.e2e.ts:28-37` (it reads `GET /users` as an array; R4).
- **Must not touch.** `frontend/**` except that e2e helper, `api/src/domains/crm/**`, `leads`,
  `transactions`.
- **Depends on.** roles-2 merged.
- **Acceptance (reviewer).** test:db per filter (each `q` field, each state, assigned id and
  `unassigned`, open orders, credit, the last-contact window, each sort key both ways, `page`,
  `page_size`, `total`); staff and anonymous rows never appear; an employee still sees only their
  customers (the roles-2 scoping test stays green); http: an unknown query key is 400; the totals
  against seeded rows; the CSV columns; lints `lint:no-literal-views`, `lint:no-column-arrays`,
  `lint:contracts-derived`, `lint:type-homes`, `lint:input-shapes`; `audit:query-paths` (dev-db,
  orchestrator). Mutation: delete the role exclusion -> the "staff are not customers" test fails;
  drop the OFFSET -> the paging test fails.
- **Parallel with.** L1, L3, L4 (shared: `keys.ts` and `admin-routes.json`, different lines).

### L3 `employees-api` (A, API + contracts + client, no migration)

- **Goal.** Give the Employees list a real directory read: every staff user, enabled or not, with
  email, phone, both role fields, status and assigned-work counts, filtered and searched (G5). Add the
  one-employee read (G6).
- **Screens and nodes.** P23: 75:4353, 75:4666, Row 625:17405; the header totals "7 employees · ...".
- **Routes.** `GET /api/employees?status=active|disabled|all&role=&q=&sort=` (default `active`, so
  `useEmployees` callers keep today's rows) -> `EmployeeView[]`, a superset of `EmployeeSummary`;
  `GET /api/employees/:id` (user id) -> `EmployeeView`. Client: `useEmployeeDirectory(filters)`,
  `useEmployee(userId)` in `packages/client/src/employees/queries.ts`; `keys.employees` block.
- **Creates.** `api/src/db/auth/employees/sql/directory.sql`;
  `api/src/db/auth/employees/tests/directory.test.ts`;
  `api/src/domains/accounts/employees/tests/directory-http.test.ts`.
- **Touches.** `packages/contracts/src/auth/employees.ts` (`EmployeeView`, `EmployeeListQuery`,
  `EmployeeStatus`); `api/src/db/auth/employees/{repo.ts,sql/get_one.sql}`;
  `api/src/domains/accounts/employees/{routes.ts,controller.ts,service.ts,rules.ts}`;
  `api/src/domains/accounts/authorization/admin-routes.json`;
  `packages/client/src/employees/queries.ts`; `packages/client/src/keys.ts` (the `employees` block).
- **Must not touch.** `frontend/**`; the semantics of `db/auth/employees/sql/get_all.sql` (the Driver
  and Assigned to selects).
- **Depends on.** roles-2 merged.
- **Acceptance (reviewer).** a disabled employee appears with `status=all` and not by default; the
  existing employee and Driver-select tests stay green; counts against seeded orders, leads and
  customers; `q` and `sort`; 404 for a non-staff id; the same lints as L2. Mutation: make the default
  `all` -> the select test fails; count `orders.orders.user_id` instead of `assigned_to_id` -> the
  count test fails.
- **Parallel with.** L1, L2, L4.

### L4 `lead-created-row` (A, API crm + Leads `_lib`, no migration)

- **Goal.** One activity row for a new lead, "Became a lead from {source}" (items 92, 97; Item
  692:23632), in the Leads Activity feed (G7). With no source it reads "Became a lead".
- **Screens and nodes.** P3: Feed 207:4792, Item 645:145, Kind=Lead created 692:23622.
- **Routes.** `GET /api/activity` (exists; summary text only). Client: none.
- **Touches.** `api/src/db/crm/activity/sql/list.sql` (the `created` branch, joined to
  `leads.sources`); `api/src/db/crm/activity/tests/repo.test.ts`;
  `api/src/domains/crm/activity/tests/endpoints.test.ts`; `frontend/app/admin/leads/_lib/activity.ts`
  only if the glyph changes; `frontend/app/admin/leads/tests/activity.test.ts`.
- **Must not touch.** `db/crm/timeline/sql/for_lead.sql` (the lead Timeline wording stays, state-gaps
  19 is open); the `crm.timeline_kinds` rows (no migration); `LeadsScreen.tsx`.
- **Depends on.** roles-2 merged (`activity/repo.ts` and `list.sql` are UU in roles-2).
- **Acceptance (reviewer).** repo test: a lead with source Website reads "Became a lead from
  Website"; a lead with no source reads "Became a lead"; the feed shows it with the System actor.
  Mutation: restore "Added as a lead" -> the test fails.
- **Parallel with.** L1, L2, L3.

### L5 `customer-screen` (A, frontend + client, no migration)

- **Goal.** Build `/admin/customers/[id]` with the Customer header (Active, Banned, Deletion
  requested), the Ban dialog and Unban, the Details card (read-only), the Addresses card (read-only)
  and the Notes card with its Add note drawer. Owner-only controls render only for an owner (ruling 155).
- **Screens and nodes.** P11, P12, P13 (card only), P14 (card only), P20: 37:2248, 37:2558, Header
  172:5920 (172:5921, 172:5936), State 172:6159 (incl. 263:7611), Ban 350:9135, Details 191:3986
  (Line 197:6856), Locations Customer Addresses 4:638 with Row 4:15, Notes 195:6740, Add note drawer
  440:9643 (Form 440:9414).
- **Routes (all exist).** `GET /api/users/:id`, `PATCH /api/users/:id` (ban, unban,
  `assigned_to_id`; owner), `GET /api/employees`, `GET /api/users/names`, `GET /api/addresses?user_id=`
  (the city in the meta line), `GET /api/notes?user_id=`, `POST /api/notes`. Client (new module):
  `packages/client/src/customers/{index.ts,queries.ts}` with `usePatchCustomer(id)`,
  `useCustomerNotes(id)`, `useAddCustomerNote(id)`; `keys.customers`.
- **Creates.** `frontend/app/admin/customers/[id]/{page.tsx,loading.tsx,error.tsx}`;
  `[id]/_components/{index.ts,Screen.tsx,Header/Header.tsx,Header/State.tsx,Ban/Dialog.tsx,Details/Card.tsx,Details/Line.tsx,Addresses/Card.tsx,Addresses/Row.tsx,Notes/Card.tsx,Notes/Drawer.tsx,Notes/Form.tsx}`
  (D19); `[id]/_api/{index.ts,queries.ts,mutations.ts}`; `[id]/_lib/{index.ts,format.ts}`;
  `[id]/tests/{customerScreen.test.tsx,header.test.tsx,ban.test.tsx,notes.test.tsx,customer.e2e.ts}`;
  `packages/client/src/customers/**`.
- **Touches.** `packages/client/src/index.ts`, `packages/client/src/keys.ts` (the `customers` block).
- **Must not touch.** `api/**`, `packages/contracts/**`, `frontend/app/admin/_components/**`
  (consume only), `frontend/app/admin/customers/{page.tsx,_components}` (L6), the Leads and Orders
  routes.
- **Depends on.** roles-2, L1.
- **Acceptance (reviewer).** From the frames: the header shows the name, "Customer since {Mon YYYY}
  · {City, ST}", "{n} orders to date", the breadcrumb Admin › Customers › {name} (ruling 176) and the
  state badge for each of the three `customer_state` values; Assigned to is a choice for an owner and
  read-only for an employee; Ban opens the dialog; a reason under 3 characters cannot submit; empty
  Expires means permanent; a banned customer shows Unban and no New order (items 94, 98); Details
  shows phone, email and the Texts consent line; Addresses lists each address with the Default badge;
  Notes lists body, author (one batched name lookup,
  ruling 127) and date (ruling 129) and the drawer stops at 500 characters; each card has its loading
  and error state through `EntitySection`; mobile at 390. The lane report lists every omission (New
  order: L11; Add address: L12; Orders, Timeline, Messages: L10; Credit: L13; Payout accounts: S21;
  Value: G21; Edit details: D7; the 403 state until F2 is drawn). Mutation: render Ban for an employee -> the viewer test fails; drop
  the reason check -> the ban test fails.
- **Parallel with.** L6, L7, L8 (disjoint folders; shared client index and keys).

### L6 `customers-list` (A, frontend + client, no migration)

- **Goal.** Build `/admin/customers`: the Admin Header (title, People chips, totals line, search,
  the four filters, Reset, "N matching") and the All customers table with selection, Export and
  Assign, desktop and mobile. A row opens the customer screen.
- **Screens and nodes.** P9: 37:2229, 37:2538, Table 206:6882, Row 625:1208, Filters 564:8209,
  Actions 564:8174 (Show delete off, D3); the Assign drawer from L1 (after F5).
- **Routes.** L2's `GET /api/users`, `/summary`, `/export`; `GET /api/employees`;
  `GET /api/users/names`; `POST /api/crm/assignments` (owner). Client (new module):
  `packages/client/src/assignments/{index.ts,assign.ts}` with `useAssign()` (loops over subjects,
  G20); `keys.assignments`.
- **Creates.** `frontend/app/admin/customers/{page.tsx,loading.tsx,error.tsx}`;
  `customers/_components/{index.ts,Screen.tsx,Table/Table.tsx,Table/Row.tsx,Filters/Filters.tsx,Actions/Actions.tsx}`;
  `customers/_api/{index.ts,queries.ts,mutations.ts}`; `customers/_lib/{index.ts,filters.ts,format.ts}`;
  `customers/tests/{customersScreen.test.tsx,table.test.tsx,filters.test.tsx,customers.e2e.ts}`;
  `packages/client/src/assignments/**`.
- **Touches.** `packages/client/src/index.ts`, `packages/client/src/keys.ts` (the `assignments` block).
- **Must not touch.** `customers/[id]/**` (L5), `api/**`, `packages/contracts/**`, `PeopleChips.tsx`.
- **Depends on.** roles-2, L1, L2; F3 and F5 for the Empty copy and the Assign drawer (until they land,
  the lane reports both).
- **Acceptance (reviewer).** Each filter maps to its query parameter; search is debounced; sort from
  the column heads; ten rows a page ("Showing 1-10 of N"); the totals line from `/summary`; Assigned
  to as a name from the batched lookup, "Unassigned" when null; Credit and Reviews print API values
  only (no arithmetic); Delete is not offered; Assign only for an owner; for an employee the Assigned
  to filter is fixed to self (ruling 155); the mobile row; Empty. Source is omitted and reported until
  L14. Mutation: map the Assigned to filter to the wrong parameter -> the filter test fails.
- **Parallel with.** L5, L7, L8.

### L7 `leads-viewer` (A, frontend Leads + e2e seed, no migration)

- **Goal.** Make the built Leads screens correct for an employee under roles-2 without any new
  decision: offer no owner-only control, keep `assigned_to_id` out of an employee's New lead body, fix
  the Assigned to filter to self, and stop calling the owner-only reads. Add the employee e2e user
  and project (G10).
- **Screens and nodes.** P1, P2, P4, P5, P7: 34:2477, 34:2661, 34:2496, 34:2702, Actions 506:3566
  (Show assign off), New lead Form 571:4396 (annotation: Assigned to fixed to self).
- **Routes.** None new. For an employee the screen does not call `GET /api/leads/summary` or
  `/assignees` (owner-only in roles-2), so the stat tiles and the totals line are not rendered and the
  lane reports that omission until L7b.
- **Touches.** `frontend/app/admin/leads/_components/{LeadsScreen.tsx,NewLeadDrawer.tsx,LeadFilterBar.tsx,LeadStatTiles.tsx}`;
  `frontend/app/admin/leads/[id]/_components/{LeadHeader.tsx,LeadScreen.tsx}`;
  `frontend/app/admin/leads/_api/queries.ts`; `frontend/app/admin/leads/tests/*`,
  `leads/[id]/tests/*`; `api/scripts/seed-e2e-users.mjs`; `frontend/playwright.config.ts`;
  `frontend/shared/tests/auth.setup.ts`.
- **Must not touch.** `LeadTable.tsx` (L15), `api/src/**`, the customers, employees and inbox routes.
- **Depends on.** roles-2, L1 (`LeadsScreen.tsx`).
- **Acceptance (reviewer).** As an employee: no Assign action; the Assigned to filter is disabled and
  shows the employee's own name; the New lead request body has no `assigned_to_id` key (assert the
  body); the lead header Assigned to is read-only; no request goes to `/leads/summary` or
  `/leads/assignees`. As an owner nothing changes. The e2e `employee` project signs in through the OTP
  flow and creates a lead. Mutation: send `assigned_to_id: null` for an employee -> the body test
  fails.
- **Parallel with.** L5, L6, L8.

### L8 `employees-list` (B, frontend + client, no migration)

- **Goal.** Build `/admin/employees`: the Admin Header (title, People chips, totals, search, Role and
  Status filters) and the Employees table, desktop and mobile, with the owner-only Auto-assign card
  that reads and writes the assignment rules.
- **Screens and nodes.** P23, P24: 75:4353, 75:4666, Table 206:7873, Row 625:17405, Auto-assign
  453:7669.
- **Routes.** L3's `GET /api/employees?...`; roles-2's `GET`, `POST /api/crm/assignment-rules`,
  `PATCH /api/crm/assignment-rules/:id`, `GET`, `POST /api/crm/assignment-rules/:id/members`,
  `DELETE /api/crm/assignment-rules/:id/members/:user_id`. Client (new module, separate from L6's):
  `packages/client/src/assignment-rules/{index.ts,queries.ts}` with `useAssignmentRules()`,
  `useRuleMembers(ruleId)`, `useCreateRule()`, `usePatchRule(id)`, `usePutRuleMember(ruleId)`,
  `useRemoveRuleMember(ruleId)`; `keys.assignmentRules`.
- **Creates.** `frontend/app/admin/employees/{page.tsx,loading.tsx,error.tsx}`;
  `employees/_components/{index.ts,Screen.tsx,Table/Table.tsx,Table/Row.tsx,AutoAssign/Card.tsx}`;
  `employees/_api/**`; `employees/_lib/**`;
  `employees/tests/{employeesScreen.test.tsx,autoAssign.test.tsx,employees.e2e.ts}`;
  `packages/client/src/assignment-rules/**`.
- **Touches.** `packages/client/src/index.ts`, `packages/client/src/keys.ts`.
- **Must not touch.** `employees/[id]/**` (blocked), `api/**`, `packages/contracts/**`.
- **Depends on.** roles-2, L1, L3; D8 (Role and Status words); F4 (adding an eligible employee). Until
  F4 lands, the card edits strategy, enabled and removes members only, and the lane reports it.
- **Acceptance (reviewer).** Role and Status print per D8; a disabled employee shows Disabled;
  Assigned orders from the API count; the Auto-assign card is absent for an employee; the strategy
  Select PATCHes the rule; dismissing an Eligible chip DELETEs the member; the Enabled switch PATCHes;
  rows are not links (P25 blocked, reported). Mutation: render the card for an employee -> the viewer
  test fails.
- **Parallel with.** L5, L6, L7.

### L10 `customer-activity` (A, frontend + crm SQL + client, no migration)

- **Goal.** Add the Orders card, the Timeline card and the Customer messages card (Messages and Calls
  views) to the customer screen. The timeline's order rows carry the order value and lot count from
  SQL (G11).
- **Screens and nodes.** P15, P16, P17: Orders card 1271:29638 (instances 195:6191, 195:6241), Timeline
  198:6526 with Row 197:6861, Chat 37:2326 / 37:2620.
- **Routes.** `GET /api/orders?user_id=` (`useOrders`); `GET /api/customers/:id/timeline`
  (`useCustomerTimeline`, plus the two new fields); `GET /api/sms?user_id=` (`useConversation` retyped
  to `SmsThreadMessage[]`); `POST /api/sms` (`useSendSms`); `POST /api/images` (`uploadImage`).
- **Creates.** `customers/[id]/_components/{Orders/Card.tsx,Orders/Row.tsx,Timeline/Card.tsx,Timeline/Row.tsx}`;
  `customers/[id]/tests/{orders.test.tsx,timeline.test.tsx,messages.test.tsx}`.
- **Touches.** `api/src/db/crm/timeline/sql/for_customer.sql`; `api/src/db/crm/timeline/repo.ts`;
  `api/src/db/crm/timeline/tests/*`; `packages/contracts/src/computed/crm.ts` (`CustomerTimeline`);
  `packages/client/src/crm/queries.ts`; `customers/[id]/_components/{Screen.tsx,index.ts}`;
  `customers/[id]/_api/queries.ts`.
- **Must not touch.** `Header/`, `Ban/`, `Details/`, `Addresses/`, `Notes/` (L5 and L12), the Orders
  route files, `lint:pricing-owner` scope (no money arithmetic in TypeScript).
- **Depends on.** L5; L1 (`OrderState`, `MessagesCard`).
- **Acceptance (reviewer).** Order rows with the state badge, value, lots, metals and date, and the
  trailing "{n} orders"; no Export, Delete or New order on this card (item 60); timeline rows newest
  first, three a page, with the glyph the customer Row draws per kind (package, message-square, phone,
  mail, pencil; D18); the order row's "$13,346.09 · 6 lots" from the API fields; the Messages thread
  with images, send and attach; the Calls view from the timeline's call rows; no call button
  (reported). Mutation: sort the timeline ascending -> the order test fails; replace the API value
  with a sum in the component -> the value test (seeded with a value no sum gives) fails.
- **Parallel with.** L11, L12, L9 (L9 shares `computed/crm.ts`, a different export).

### L11 `customer-new-order` (A, frontend, no migration)

- **Goal.** Put New order in the customer header (Active only; items 34, 94) and open the Create
  Order drawer with the customer locked. Lift the drawer to the admin area, because the customer
  screen is its second user (`docs/waves/frontend-conventions.md:25-33`, D20).
- **Screens and nodes.** P22: the header button on 37:2248 / 37:2558; the built Create Order drawer.
- **Routes.** `POST /api/orders/admin` (`useCreateAdminOrder`, exists).
- **Moves.** `frontend/app/admin/orders/_components/CreateOrderDrawer/**` ->
  `frontend/app/admin/_components/CreateOrderDrawer/**`; `orders/_lib/{createOrder.ts,createOrderView.ts}`
  -> `frontend/app/admin/_lib/`; the two helpers the drawer takes from `orders/_lib/format.ts`
  (`formatPurity`, `formatWeight`) -> `frontend/app/admin/_lib/format.ts`;
  `orders/_components/tests/{CreateOrderDrawer.*.test.tsx,NewOrderButton.test.tsx,createOrderFixtures.tsx}`
  -> `frontend/app/admin/_components/tests/`.
- **Touches.** `frontend/app/admin/_components/index.ts`; `frontend/app/admin/orders/_components/{OrdersScreen.tsx,index.ts}`;
  `orders/_lib/{index.ts,format.ts}`; `orders/tests/ordersScreen.test.tsx`;
  `customers/[id]/_components/Header/Header.tsx` and its test.
- **Must not touch.** Drawer behaviour; `api/**`; `customers/[id]/_components/Screen.tsx`.
- **Depends on.** L5. Run it while no Orders lane is open (about 20 Orders files move).
- **Acceptance (reviewer).** The five drawer test files pass unchanged after the move; from the
  customer header the drawer opens with Kind free and the customer locked (`locked.customer`); no New
  order on a banned or deletion-requested customer; the Orders list New order still works.
  Mutation: drop `locked.customer` -> the customer test fails.
- **Parallel with.** L10, L12.

### L12 `customer-addresses` (A, frontend + client, no migration)

- **Goal.** Add an address from the customer's Addresses card (built read-only in L5) through the
  Locations Add address drawer, with Places suggestions and the "Google Maps" placeholder, and set
  the default.
- **Screens and nodes.** P14: Locations 4:638 (Desktop, Mobile), Row 4:15, drawer 5:639 (Desktop
  5:535, Mobile 5:588), Form 5:435, Map 18:371.
- **Routes (exist).** `GET /api/addresses?user_id=`, `POST /api/addresses?user_id=`,
  `POST /api/addresses/:id/default?user_id=`, `GET /api/addresses/suggestions`,
  `GET /api/addresses/suggestions/:place_id`. Client: `useAddressSuggestions(q)`,
  `usePlaceDetails(placeId)`, `useCreateAddress(userId)`, `useSetDefaultAddress(userId)` in
  `packages/client/src/places/queries.ts`; `keys.places` block.
- **Creates.** `customers/[id]/_components/Addresses/{Drawer.tsx,Form.tsx,Map.tsx}`;
  `customers/[id]/tests/{addresses.test.tsx,addresses.maps.e2e.ts}` (tagged `@maps`).
- **Touches.** `customers/[id]/_components/Addresses/Card.tsx` (the Add address trigger);
  `packages/client/src/places/queries.ts`, `packages/client/src/keys.ts`.
- **Must not touch.** `customers/[id]/_components/Screen.tsx`, `api/**`.
- **Depends on.** L5. The lane env has no Places key (R9); unit tests mock the suggestions.
- **Acceptance (reviewer).** Suggestions debounced; a place fills the form; save posts with `user_id`
  and refreshes the book; the default badge and the set-default action; Map Default, Empty, Loading,
  Error. Mutation: post without `user_id` -> the test fails (the address would land in the staff
  member's own book).
- **Parallel with.** L10, L11.

### L7b `leads-employee-api` (B, API crm + Leads frontend, no migration)

- **Goal.** Give an employee the Leads tiles over their own leads (D10, G8) and keep an employee's new
  lead in their own list (D11, G9). Then render the tiles and the totals line for an employee again.
- **Routes.** `GET /api/leads/summary` becomes `requireEmployee` with the viewer scope; `POST /api/leads`
  assigns the creator when the caller is not an owner and no enabled lead rule assigns.
- **Touches.** `api/src/domains/crm/funnel/{routes.ts,controller.ts,service.ts}`;
  `api/src/db/leads/funnel/{repo.ts,sql/summary.sql}`; `api/src/domains/crm/leads/service.ts`;
  their tests; `api/src/domains/accounts/authorization/tests/owner-only.test.ts` (summary leaves the
  owner-only list); `frontend/app/admin/leads/_components/{LeadsScreen.tsx,LeadStatTiles.tsx}` and tests.
- **Must not touch.** `assertOwnerAssigns` (the rule stands), `LeadTable.tsx`.
- **Depends on.** L7; Jacob's answer on D10 and D11.
- **Acceptance (reviewer).** An employee's summary counts only their leads; an owner's is unchanged; a
  lead an employee creates with no rule is assigned to them and listed for them; with an enabled rule
  the rule wins. Mutation: drop the viewer clause -> the employee summary test fails.
- **Parallel with.** L10, L11, L12, L9.

### L9 `inbox` (B, API crm + frontend + client + icons, no migration)

- **Goal.** Build `/admin/inbox`: the conversations list (unread first) beside the Chat for the
  selected conversation, with Channel and Owner filters and search; opening a conversation marks it
  read (G13). An unknown number gets the D13 state (G14).
- **Screens and nodes.** P31: 37:2630, 37:2644, Row 172:2701, Admin Header 37:2633 / 511:11339.
- **Routes.** `GET /api/inbox` with `InboxQuery` -> `InboxPage`; `PATCH /api/inbox/:key/read`;
  threads by `user_id` or `number`; send by `user_id` or `lead_id`. Client (new module):
  `packages/client/src/inbox/{index.ts,queries.ts}` with `useInbox(filters)`, `useMarkRead()`;
  `keys.inbox`.
- **Creates.** `frontend/app/admin/inbox/{page.tsx,loading.tsx,error.tsx}`;
  `inbox/_components/{index.ts,Screen.tsx,Table/Row.tsx,Conversation/Card.tsx}`; `inbox/_api/**`,
  `inbox/_lib/**`, `inbox/tests/{inboxScreen.test.tsx,inbox.e2e.ts}`; `packages/client/src/inbox/**`;
  `api/src/db/crm/inbox/tests/filter.test.ts`.
- **Touches.** `packages/contracts/src/computed/crm.ts` (`InboxQuery`, `InboxPage`);
  `api/src/db/crm/inbox/{repo.ts,sql/list.sql}`; `api/src/domains/crm/inbox/{controller.ts,service.ts,rules.ts}`;
  `packages/icons/src/index.ts` (`Voicemail`, G15); `packages/client/src/index.ts`, `keys.ts`.
- **Must not touch.** `crm/sms` send rules (no bare-number branch, D13), the parked banners (S9).
- **Depends on.** roles-2 (viewer scoping), L1 (`MessagesCard`), D13, F7.
- **Acceptance (reviewer).** Unread first, then newest; each filter; the counts line; the channel glyph
  per channel; opening marks read and the unread dot clears; an employee sees only their people (roles-2
  test green); an unknown number shows the D13 state. Mutation: drop the unread ordering -> the order
  test fails.
- **Parallel with.** L10 (shares `computed/crm.ts`), L11, L12, L7b.

### L13 `customer-credit` (B, migration, API + contracts + client + frontend)

- **Goal.** Build the Credit card with its ledger rows and the Adjust credit drawer (Adjust and Set
  balance), and store a reason on every manual credit movement (G16). Serve the customer's ledger to
  staff (G17), with the step-up of D5 (G18).
- **Screens and nodes.** P18: Card 195:6428, Row 262:8278 (+ Reserve and Released after F6), Drawer
  513:7222, Form 527:7732.
- **Routes.** `POST /api/users/:id/credit` gains a required `reason`; `GET /api/users/:id/transactions`
  -> `CustomerLedgerEntry[]`. Client (new module): `packages/client/src/credit/{index.ts,queries.ts}`
  with `useCustomerLedger(id)`, `useAdjustCredit(id)`; `keys.credit`.
- **Creates.** `api/migrations/<next>_a_credit_movement_says_why.sql` (`ALTER TABLE payments.ledger ADD
  COLUMN IF NOT EXISTS reason text`; additive; no `exchange` statement); `api/src/db/transactions/sql/for_customer.sql`;
  tests under `api/src/domains/transactions/credit/tests/` and `api/src/db/transactions/tests/`;
  `customers/[id]/_components/Credit/{Card.tsx,Row.tsx,Drawer.tsx,Form.tsx}`;
  `customers/[id]/tests/credit.test.tsx`; `packages/client/src/credit/**`.
- **Touches.** `packages/contracts/src/auth/users.ts` (`UpdateCreditBody.reason`);
  `packages/contracts/src/payments/ledger.ts` (`CustomerLedgerEntry`);
  `api/src/db/transactions/sql/create.sql` and its repo; `api/src/domains/transactions/credit/{service.ts,rules.ts,controller.ts}`;
  `api/src/domains/transactions/ledger/{controller.ts,service.ts}`; `api/src/domains/accounts/users/routes.ts`;
  `admin-routes.json`; `customers/[id]/_components/{Screen.tsx,index.ts}`; client index and keys.
  The orchestrator re-baselines genesis after the merge.
- **Must not touch.** `exchange`; the Dialog 350:9134 (not built, D5); `lint:pricing-owner` scope.
- **Depends on.** L2 (`users.ts`, `users/routes.ts`), L10 (`Screen.tsx`), D5, D6, F6.
- **Acceptance (reviewer).** Migration replay green (`verify:replay`, `verify:genesis`, orchestrator);
  a manual adjust without a reason is 400 and with one stores it; Set balance sends `op: 'edit'`; an
  employee gets 403; the step-up when D5 stands; the ledger rows signed, newest first, with the order
  reference and the balance after each row from SQL; the card prints those values and computes
  nothing. Mutation: remove the reason assert -> the 400 test fails; compute the balance in the
  component -> the seeded balance test fails.
- **Parallel with.** none in its batch (one migration per gate).

### L14 `customer-source` (B, migration, API crm + accounts read + frontend)

- **Goal.** Record which lead a customer came from (G19, D4) and show it in the Customers list Source
  column ("Lead · {source}" or "Self-created").
- **Routes.** No new route; `GET /api/users` and `/:id` gain `source_label`.
- **Creates.** `api/migrations/<next>_a_customer_remembers_its_lead.sql` (`leads.leads.converted_user_id
  uuid REFERENCES auth.users(id) ON DELETE SET NULL`, an index; additive); tests in
  `api/src/domains/crm/leads/tests/` and `api/src/db/users/tests/`.
- **Touches.** `api/src/db/leads/{repo.ts,sql/mark_converted.sql}`; `api/src/domains/crm/leads/service.ts`
  (`convert()` writes the link); `api/src/db/users/sql/{page.sql,get_one.sql}`;
  `packages/contracts/src/auth/users.ts`; `customers/_components/Table/{Table.tsx,Row.tsx}` and tests.
- **Must not touch.** `exchange`; any backfill unless Jacob vetoes D4.
- **Depends on.** L2, L6, D4; after L13's migration (numbering).
- **Acceptance (reviewer).** A conversion writes the link in the same transaction; the list reads
  "Lead · Website" for that customer and "Self-created" for others; replay green. Mutation: drop the
  write in `convert()` -> the test fails.

### L15 `leads-table-fit-fill` (C, BLOCKED, frontend + components)

- **Goal.** The DataTable column model of item 8: a fit column is as wide as its widest value; a fill
  column shares spare width by weight, has a minimum and truncates. Leads gets ten rows a page (item
  6), then Customers and Employees take the same model.
- **Blocked on.** The Library Table drawn as one grid with a min-width token (item 91, approved, not
  drawn) and Jacob's publish. The `leads-table` lane (4eb4c198, pixel widths) is superseded by this.
- **Touches.** `packages/components/src/data-table/DataTable.tsx` and tests;
  `frontend/app/admin/leads/_components/{LeadTable.tsx,LeadsScreen.tsx}`; then the column configs in
  `customers/_components/Table/Table.tsx` and `employees/_components/Table/Table.tsx`.
- **Depends on.** L7, L6, L8 merged.

## 4. Other surfaces

Not designed here; mapped only. "Approval not recorded" where no log records it.

| Surface | Figma file and design state | API state | Earliest sensible position |
|---|---|---|---|
| Admin orders: list, order screen, refiner orders, Create Order drawer | Orders `ymmNlCDLVIfanpRQ7QHMIs`; built from it (rulings 100, 141-151); open state rows S13-S19 | complete | BUILT; maintenance only |
| Pricing: spots, rates | Pricing `FdBKQiTCRJNS3uJeD1n5zd`; spot header approved (item 45); S1-S6, S23 open | complete | BUILT; maintenance only |
| Inventory: lots list, lot screen (with the lot photos, item 52), pool, on hand | Inventory `ZgJF9JWNY6BwxmWABRZ6I7`; restored 2026-12-13 (item 36, "We'll work on inventory later"); its ruling 172 pass and breadcrumbs pending (items 81-82); S20 open; approval not recorded | `GET /api/lots`, `/api/lots/:id`, lot images, `POST /api/lots/combine`, `GET /api/inventory/summary`, `/api/refining/pool*` exist; client `lots` module partial | 2nd, after People; needs a design pass first |
| Refining (batch, settlement) | in the Orders file; built under `admin/orders/refiners`; S14, S15 open | complete | BUILT |
| Payments and payouts (bank link, add payout account, a payouts page) | Payments `GPSOCeWTjc7pDsQBs4gFt4`: Bank Link 59:1169 and the payout drawer are S21 (not reviewed); no payouts page drawn (two tile ideas, `payments-comments-log.md`) | rails, payouts, charges, inbound matching, Plaid Hosted Link (fakes, ruling 105) exist | 3rd, after S21; the customer Payout accounts card first (P19) |
| Customer sell flow (four steps and Placed) | Orders file pages "Customer · Sell" (694:37663 and on); draft 2026-09-12, "not approved" (`customer-screens.md:148-149`); ruling 152: customer screens "not designed yet"; shipping fields unchecked against the lost "PO Checkout" file (`customer-screens.md:213-229`) | checkout, fulfillments, payouts, quotes exist; a public scrap quote is missing (`customer-screens.md:36-43`) | after a design review; 4th at the earliest |
| Customer shop, cart and checkout | Orders file "Customer · Shop"; draft, not approved | products, `POST /api/quotes/catalog`, checkout, Stripe intents exist; ruling 131: customers cannot place sales orders for now | last |
| Customer landing (home) | Orders file "Customer · Landing" 689:35644; draft, not approved; today a placeholder of three Library parts (`frontend-nuke.md`) | public spots, rates, products, reviews exist; the estimator quote is missing | with the sell flow |
| Customer account and "my orders" | Orders file "Customer · Account" (694:45441 and on) and "Customer · Orders" (694:36077 and on); draft, not approved | `GET`, `PATCH /api/account/me`, `DELETE /api/account`, owner-scoped order reads exist; notification settings and a session list are missing | with the sell flow |
| Checkout of an order a staff member placed (pay a sale, ruling 85) | no design recorded | Stripe intent routes exist | after the customer screens |
| Documents and media (mailers, PDFs, outbox) | Media `WkbKhVaAYmxKTsbmAQEwmk`: mailers and documents drawn; the API renders them (ruling 110); no admin documents or outbox screen drawn | renderer, `GET /api/documents/outbox` exist | no screen to port until one is drawn |
| Locations (addresses, map, business locations) | Locations `fPmV8BtXMi3XboyKNKUGP9`: components only, published (Customer Addresses, Add address, Map placeholder); no screen | `/api/addresses*`; `GET /api/locations` (admin read only) | the address parts land with L5 and L12; a locations admin screen only when drawn |
| Fulfillment (cards, Create Fulfillment drawer, method tiles) | Fulfillment `ZpDvIz5JbIgIkZXbGYWfwY`: components, published (item 26) | complete | BUILT inside the order screen; parts move to shared code when a second feature uses them |
| Settings (email, phone) and auth | Auth `hZ5Ajr9Hn1h2Q2XFRa1NYY`; built | complete | BUILT |
| Admin overview (Uncontacted leads card) | Admin `RAmZ5RfxfW3sE9oM4uuhor`, Overview 18:763; drawn 2026-10-16, approval not recorded ("Not sure" list in `states-to-review.md`); `/admin` redirects to Pricing today | lead reads exist; its Owner and Employee variants need roles-2 | after People (small) |
| Global banners and the softphone | Global `Z6veQwny6uWfx2qochRU4D`: Call Banner 12:302 is S24; the other banners are not drawn | `/api/calls/token`, `/presence`, `/twiml` exist; Twilio keys missing (FOLLOWUPS §4) | after S24 and the Twilio keys |

## 5. Risks and owner decisions

### Decisions (each is a statement with a default Jacob can veto)

- **D1.** The People chips read Leads · Customers · Employees · Inbox; the "Users" chip becomes
  "Customers" and opens `/admin/customers`; no separate Users list is built (Users Table 206:7207 has
  no screen; `people-comments-2026-10-07.md:40` asked the same question). Until he answers, code shows
  "Users" as drawn.
- **D2.** The Customers list shows users whose role is `user` or `verified_user` and who are not
  anonymous. Staff are on Employees; anonymous checkout users (ruling 63) are not customers.
- **D3.** No customer delete. The Customers actions are Export and Assign; Delete (Actions 564:8174,
  "Show delete") stays off: no route exists and a delete loses data (`CLAUDE.md`, "do not lose data").
  An archive for customers needs its own ruling (162 covers leads only).
- **D4.** A customer's source is a new nullable `leads.leads.converted_user_id`, written by
  `convert()`. Source reads "Lead · {source}" when a lead points at the customer, else "Self-created".
  Past conversions are not backfilled, because an email match is not proof. Veto to backfill by exact
  email match in a guarded data migration.
- **D5.** Adjust credit is override class (ruling 112): owner only (roles-2), a required reason stored
  on the ledger row, and a fresh step-up. The drawer 513:7222 replaces the dialog 350:9134, and the
  dialog is deleted from Figma on his word.
- **D6.** The Credit card shows holds: a Reserve row reads "Held for SO-####" and a Released row is its
  reversal (api-gaps-people Q9). The header keeps one balance. Figma draws Row Kind=Reserve and
  Released first (F6, ruling 175).
- **D7.** Staff do not edit a customer's phone or email. Both are sign-in factors, and ruling 91 has
  the customer verify a change through the other factor. The Edit details drawer edits the SMS consent
  stamp only (the verbal stamp of ruling 126); Figma redraws Form 401:4698 (F9).
- **D8.** Employees: Role shows the permission role (Owner, Employee) from `auth.users.role`; job
  titles (Agent, Driver; `auth.employees.role`) are not shown; Status is Active or Disabled from
  `enabled`; "Invited" waits for an invite flow; the totals read "{n} employees · {m} owners".
- **D9.** Both employee screens use Employees Header 442:6218 (Viewer=Owner: Disable and Save;
  Viewer=Employee: no buttons); Message goes; the hand-built mobile frame 77:4962 is deleted after the
  swap (item 99). This unblocks P25.
- **D10.** `GET /api/leads/summary` is `requireEmployee` and scoped to the viewer's own leads, so an
  employee sees the same tiles over their own work. roles-2 has it owner-only.
- **D11.** A lead an employee creates is assigned to that employee unless an enabled lead rule assigns
  it. Under roles-2 it lands unassigned, and the creator can no longer see it.
- **D12.** A screen an employee may not open (403 `NotAssigned`) shows one Library EmptyState:
  "Assigned to someone else. Ask an owner." The People worker draws it once for the lead, customer and
  order screens and pins it NEW (F2).
- **D13.** An Inbox conversation with an unknown number has a disabled composer and an "Add as lead"
  action; the reply then goes out on the lead. No bare-number send.
- **D14.** The money views wait for a pricing read: the Value card (P21), Performance Profitability
  (P26) and Top customers (P28) need payouts and ruling 123 order profit per customer and per employee
  by month. They come after the People lanes.
- **D15.** The Payout accounts card waits on his S21 review; nothing of it is built before.
- **D16.** The Customers tiles wait on his S10 review.
- **D17.** Each lane writes its Playwright specs (ruling 130); the orchestrator runs them against a
  booted API (Jacob's env copy or staging), because a lane env cannot boot the API
  (`FOLLOWUPS.md:157-164`). A lane merges with its specs written and their first run recorded.
- **D18.** The customer Timeline uses the glyphs its own Row draws (package, message-square, phone,
  mail, pencil). S7 decides later whether leads and customers share one set.
- **D19.** New People code uses feature folders inside `_components`, named for the Figma component
  page, one file per set (`_components/Credit/Card.tsx`, `Credit/Drawer.tsx`), so the ruling 171
  code move (`FOLLOWUPS.md:853`) is a rename. The flat Leads and Orders folders are not moved now.
- **D20.** The customer New order lifts the Create Order drawer into `frontend/app/admin/_components/`
  (L11) and does not navigate to `/admin/orders` with a query.
- **D21.** On the customer screen an employee sees only the orders assigned to them (ruling 155), and
  the header "{n} orders to date" uses the same scope. The other reading: the customer's assignee sees
  all of that customer's orders; that needs an API change in roles-2's order scoping.

### Risks

- **R1. roles-2 breaks the built Leads screens for an employee.** `GET /api/leads/summary` and
  `/assignees` become owner-only (r2 `crm/funnel/routes.ts:11,13`), so the tiles, the totals line and
  the chip counts fail; the New lead drawer always sends `assigned_to_id`
  (`frontend/app/admin/leads/_components/NewLeadDrawer.tsx:76`), which roles-2 refuses with 403
  (r2 `crm/assignments/rules.ts:45-49`); the lead header Assigned to select fails the same way. Owners
  are not affected. L7 fixes the frontend part; L7b needs D10 and D11.
- **R2. Column widths.** Until L15, the Customers and Employees tables repeat item 7 (the Name column
  takes the width). The `leads-table` lane (4eb4c198) is unmerged and used pixel widths, which Jacob
  rejected (item 8).
- **R3. Shared files.** Section 3.2. The real merge risk is `packages/client/src/keys.ts` and
  `admin-routes.json` in batches 1 and 2, and `computed/crm.ts` in batch 3.
- **R4. A shape change breaks an e2e helper.** `frontend/app/admin/orders/tests/createOrder.e2e.ts:28-37`
  reads `GET /users` as an array. L2 changes it to `{rows, total}` and must update the helper in the
  same lane.
- **R5. Docs drift.** `docs/design/state-catalogue.md:249` and `docs/design/state-gaps.md` row 11 say
  "Deletion requested" has no Figma variant; State 172:6159 has it (263:7611). The catalogue's Lead
  stage and Customer state rows cite the old Orders nodes (689:33851, 689:33828).
- **R6. The dump is two days old.** `full-People.json` is from 2026-12-12 16:10. The 2026-12-13c and
  2026-12-14a passes (customer header New order, Orders card buttons off, the mobile Row Selectable
  axis, the lead-created row, seven rows deleted) come from the log only. A test agent reads the live
  frames before writing tests.
- **R7. Migrations.** L13 and L14 add columns (additive, no `exchange` statement). Each needs the next
  free number at merge, a genesis re-baseline and `verify:replay`. Production runs none of them until
  Jacob runs the chain (`docs/waves/production-chain.md`).
- **R8. Library publishes lag.** Item 101 (Entity Header "Show action row" is not accepted in People),
  the Library Add Item drawer (P8), Icon Button Intent=Success (the green Export, `people-comments-log.md:174`)
  and the Table grid (L15) all wait on a publish. A lane copies the frame, not the unpublished Library.
- **R9. No Places key in the lane env.** L12's Add address cannot run end to end in a lane; its spec is
  `@maps` and billed (`pnpm e2e:maps`).
- **R10. The users list today returns every row.** `get_all.sql` has no WHERE or LIMIT and eight
  correlated subqueries per row (counts, last contact, reviews). L6 must not merge before L2.
- **R11. A viewer-scoped list beside an unscoped count.** `AdminUser.orders_count` and
  `open_orders_count` count every order; an employee's Orders card shows only theirs (D21).
- **R12. No softphone.** Every drawn Call button (customer, lead, inbox) stays out until S24 and the
  Twilio keys; the lane reports list it each time.
