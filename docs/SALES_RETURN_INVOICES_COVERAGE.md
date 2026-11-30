# Return Invoices coverage

## Confirmed deletion coverage — 2026-11-03

Fresh owned draft lifecycle passed (1.5m): create, reopen, edit notes, reopen, cancel deletion, reopen and verify preserved notes, then confirm DELETE and assert successful response and closed dialog. Reused investigation drafts remain retained. Screenshot and Allure generated.

First attempt stopped before creation because the first import candidate had quantity 0 and Available: 0. Source selection now excludes rows explicitly labelled Partial return / Full return, while retaining a positive imported quantity requirement. This is test-data selection handling, not proof of a quantity-limit bug. Deletion success currently verifies the response/dialog; post-delete list persistence is not asserted. Posting and stock effects remain outstanding.

## Verified draft edit and cancelled deletion — 2026-11-03

Two targeted runs passed: edit/reopen (53.3s), then edit/reopen plus cancel deletion and reopen (1.0m). Reused owned Draft 9 with mandatory RETURN-E2E note ownership verification. Read-only initialization recovery now reloads the document once when the detail GET did not start, instead of navigating through about:blank. Screenshots and Allure generated for both runs.

Confirmed Save offers Validate and Save as Draft. Confirmed delete dialog offers Cancel/Delete. Only Cancel was exercised; confirmed deletion and Validate/posting remain untested. Draft 9 still exists. Quantity is 0.5 in base unit 1, warehouse 1; product detail returned stock_details=[] so no reliable before-stock baseline has been established. Do not treat missing stock rows as a proven zero or claim stock effects/quantity limits have passed.

## Continuation: detail loading blocker — 2026-11-03

CLI inspection confirmed owned Draft 9 retains note `RETURN-E2E-1793662555074`. Added optional `RETURN_DRAFT_ID` reuse with a required automation-note prefix check so investigations do not create duplicate drafts. Added one bounded read-only detail initialization retry only when no detail GET was issued, with readiness evidence attached.

Two targeted automated attempts failed before edits: Save remained unavailable for 45 seconds; the next attempt ended with `net::ERR_CONNECTION_CLOSED` navigating to Draft 9. Allure and screenshots generated for each attempt. No new return was created during these attempts; edit, deletion and posting remain unverified. This is an execution/connectivity blocker, not a confirmed functional defect. Full remaining coverage has not been implemented.

## Expanded suite — 2026-11-03

Added three payment-control cases and an imported draft persistence case. Combined run: **22 tests, 14 passed, 8 failed**. Targeted payment/setup correction run: **3 passed, 1 failed**. Allure and screenshots generated for both runs.

- All three payment cases now pass: Cash/Treasury and Bank Transfer/Bank conditional controls, switching to Credit, supported options and unsaved type/value persistence across tabs.
- Draft creation initially rejected missing payment reconciliation. Explicit Credit payment equal to Net fixed creation. Owned return **ID 9** was created successfully, linked to original invoice 29. Automated edit readiness timed out; subsequent CLI inspection confirmed ID 9 exists as Draft with Save/Delete controls. It remains in the test company. Edit persistence is not yet verified. Extended edit readiness to 45 seconds; this change is not yet rerun.
- Full percentage discount: entering 100 leaves the field at 199; input assertion fails before total comparison. Requires reproduction and input handling investigation.
- Three list filter cases remain unresolved (response waits / close control).
- Full coverage is **not complete**: posting, reversals, cumulative return limits, remaining filters, attachments and further validation still require implementation and verification. Do not treat the 22-case run as full business coverage.

## Targeted verification — 2026-11-03

Imported quantity recalculation: **1 passed (30.3s)**. Import an available invoice, halve its loaded return quantity, verify the line total halves, restore quantity and verify the original total returns. Assert no return-creation POST is issued.

The initial attempt read the quantity while imported warehouse data was still loading. Waiting for the warehouse value and positive imported quantity resolved the automation readiness failure. The failed attempt remains archived; this is not a confirmed application defect. Screenshot: `artifacts/return-import-imported-return-quantity-recalculates-line-total-and-restores-without-saving.png`. Allure generated after both runs. Full coverage remains incomplete, including persistence and posting.

## Latest targeted run — 2026-11-02

**3 passed (1.2m):** empty draft submission validates customer, warehouse, original invoice date and number without a creation POST; import search finds a dynamically selected existing invoice number; no-match import search shows zero selectable rows and clearing restores the original visible IDs.

The earlier empty-submission failure is now resolved by waiting for the Submit action menu before selecting Save as Draft. The new search scenarios are implemented in `return-invoices-import.spec.ts`. Screenshots were saved under `artifacts/return-import-*` and `artifacts/return-invoice-*`. Allure generated successfully with a 256 MB Java heap and its viewer was launched by the wrapper.

This run did not include full-discount verification, list filters, persistence or posting. Those remain outstanding; the historical results below are retained for traceability.

## Latest combined verification (2026-11-02)

Form + import: **10 tests, 8 passed, 2 failed**. This excludes the list suite.

Passing: fractional-price arithmetic; percentage-discount summary/line arithmetic; unsaved reference reset; form fields/tabs; add/remove line quantity preservation; import selection requirement/cancel; cancel selected import; original invoice number/customer/date/warehouse/product transfer.

Failures: full percentage discount reported Discount 398 instead of 200 (input stability not established in that run); empty submission could not open Save as Draft. Added input assertions and bounded menu reopening. Targeted rerun then failed before calculation at warehouse options/Loading form lists; the second case did not run before global timeout. Neither unresolved case is classified as a confirmed business defect.

Allure initially failed due native Java memory exhaustion. Regeneration with `JAVA_TOOL_OPTIONS=-Xms32m -Xmx256m` succeeded; the latest targeted run also generated its report. Screenshots remain under `artifacts/return-invoice-*` and `artifacts/return-import-*`.

### Remaining coverage (not implemented or not verified)

| Area | Scenarios still required |
| --- | --- |
| Validation | Each missing required field independently; invalid dates/reference; zero/negative quantity; quantity above eligible remainder |
| Import | Search/date filter; no results/reset; fully returned exclusion; original line quantity/price/tax reconciliation; receipts import |
| Calculations | Fixed discount; multi-line totals; tax changes; full discount verification; rounding after edit/remove |
| Persistence | Owned draft create/reopen/edit; cancel/confirm deletion; attachments/notes/terms/sales fields |
| Payments | Payment types, split amounts, remaining balance, persistence |
| Lifecycle | Partial/full return, cumulative return limit, validation/posting transitions, duplicate submission |
| Effects | Stock increase and balanced journal linked to the saved return; reversals according to accepted requirements |
| List | Status/reset/cancel verification; remaining customer/date/payment/authority/creator/salesperson/approval filters; selection/columns |

**Full coverage is not complete.** Do not count planned scenarios as automated or passing. No posting or stock-changing return was created in this work.

Date: 2026-11-01
Path: tests/finance/sales/return-invoices/return-invoices-form.spec.ts

Two new scenarios have passing evidence across targeted runs:
- Original invoice date/number, customer, warehouse, transaction tabs and totals are present.
- With a warehouse/product/unit loaded, adding and removing a second unsaved line preserves the first quantity.

Initial combined run: 1 passed, 1 failed. Quantity test was initially entered on an unprepared blank line; after configuring a product, waiting for its unit, and blurring the quantity, targeted rerun passed (26.2s). Not a confirmed product bug. Previous failure retained in archived Allure. Screenshots: artifacts/return-invoice-*.png. Allure generated after each run.

## Update — 2026-11-02

### Latest UI investigation

Submit opens an action menu; it does not itself validate or save. Selecting **Save as Draft** on the empty form displayed four observed messages: Customer name is required, Warehouse is required, Invoice date is required, Invoice number is required. The automated case now selects that action and verifies all four messages, in addition to invalid-field and no-creation checks.

The subsequent four-case form run could not initialize Playwright: Node raised `ERR_WORKER_INIT_FAILED` / `EINVAL` while registering the ESM loader. No test cases executed and no new Allure results were produced by that attempt. This is a local runner failure, not a return-invoice application defect. The full coverage and combined run are still outstanding.

- Unsaved original invoice reference: passed (46.8s). A numeric value is entered, reload clears it, and no return-creation POST is issued. Earlier text-entry failure and login-readiness failure remain in archived Allure; numeric setup has passing evidence now.
- Empty submission validation: added, but not verified. The run reached the form and clicked Submit, then the page displayed `Loading chunk 69228 failed` for `/_next/static/chunks/69228-2da30f782d8d22fc.js`. Customer/warehouse validation assertions could not complete. This is a loading/execution blocker, not a confirmed missing-validation defect.
- Evidence: `artifacts/return-invoice-empty-return-submission-shows-required-field-validation-without-creating-a-return.png`; latest Allure retains the failed status.
- Previous list runs passed source-ID/date/customer/net reconciliation and no-match search/reset. Status filters and unapplied-filter cancellation remain unverified; the status run stopped waiting for Submit.

No return was intentionally saved or posted. Remaining: required validation, invoice import/linkage, prices/taxes/discounts, status/filter behavior, persistence, partial/full return limits, posting and inventory/accounting effects. Coverage is not complete.

2026-11-04 quantity limits: zero, negative, fully credited source rejection passed; cumulative partial return passed separately after initialization fix. Source invoice 17: original 2, owned draft 13 returns 1, second attempt 1.5 rejected HTTP 422, remaining stays 1. Draft 13 retained for reuse. Source quantities checked unchanged; tangible-product rejection cases compare stock snapshots. Cumulative fixture is a service, so physical stock delta is covered separately by the prior successful Validate stock test. Allure and screenshots generated.
