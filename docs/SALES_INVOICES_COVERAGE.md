# Sales Invoices coverage

Verified 2026-10-29 against the configured Luxora website using headed Chromium, one worker.

Test file: `tests/finance/sales/invoices/sales-invoice-form.spec.ts`

Latest run: **4 passed** (56 seconds).

- Required form fields, transaction tabs, totals and submit control are present.
- Switching all transaction tabs preserves an entered quantity on a selected product.
- Selecting a product populates its unit; quantity 3 Ã— price 0.1 with zero discount and the displayed tax rate matches the line total numerically.
- Leaving and reopening creation clears an unsaved quantity.

The first expanded run had two automation setup failures: quantity was entered without a product, and product options were requested before selecting a warehouse. The corrected tests wait for form readiness, select the existing test warehouse #1 and a product, and wait for its unit. Both scenarios passed on rerun. These failures are not confirmed application defects. Previous run evidence remains archived by the standard runner.

Screenshots: `artifacts/sales-invoice-*.png`; latest results and screenshots are included in Allure. Console React errors observed during initial navigation are diagnostic evidence only; they did not prevent the verified scenarios.

## Continued verification â€” 2026-10-31

Added `invoices-list.spec.ts`: nine scenarios cover all-page ID/date/customer/total reconciliation, no-match search and clearing, all six status filters with Reset, and closing an unapplied filter. Six passed in the group run; Approved, Archived and cancellation stopped before the invoice API request with React #329 diagnostics. All three passed in the targeted rerun. This is an intermittent initialization issue, not evidence of incorrect filtering.

List initialization now permits one read-only reload only when no invoice API request was issued; it attaches the initial request evidence. It does not retry a failed business assertion or any mutation. Empty-state placeholder rows are excluded from invoice counts, and pagination expectations use current source records.

Added `invoices-lifecycle.spec.ts`: creating an owned draft, editing its Sales notes, reloading to verify persistence and cancelling deletion passed (20.9 seconds). Initial customer-selection timeout was resolved by checking that the selector stays expanded after initialization. The test retains its uniquely named INV-E2E draft; its ID and URL are attached as `owned-draft`. No invoice was posted.

Coverage to date: **14 distinct scenarios passed across runs** (4 form + 9 list + 1 draft lifecycle). The latest Allure report contains the targeted draft rerun, not a combined 14-test run. Earlier statuses and diagnostics remain in archived results.

## Additional coverage â€” 2026-10-31

Eight additional scenarios passed across focused runs:

- Customer filter and Reset, plus Customer + Draft intersection and Reset (2 passed).
- Cash, Credit, Bank Transfer and Discount Allowed filters with Reset (4 passed). Expected IDs are derived from current invoice payment-method records.
- Blank invoice blocks draft saving without Customer/Warehouse; verifies invalid controls and no POST mutation.
- Two product lines: numeric line totals and Net reconcile; changing quantity and removing the second row recalculates Net (2 passed in the final rerun).

The two form cases initially timed out opening the warehouse/options and draft menu. Opening is now checked against visible options/menu after initialization; no save mutation is retried. Final focused run: **2 passed (28.5 seconds)**. Screenshots are saved as `artifacts/invoice-required-validation.png` and `artifacts/invoice-multiple-lines.png`. Allure generation completed successfully; the wrapper launched its report viewer.

Total: **22 distinct scenarios passed across runs**, not a single combined run. No new functional product defect was established. Further browser inspection encountered a Windows paging-file/virtual-memory error (0x800705AF), separate from the passed tests.

Remaining coverage: authority/salesperson/division/approval/date filters, discounts and tax variations, payment persistence, confirmed deletion, posting and related document workflows. Coverage is not complete.

## Extended lifecycle verification — 2026-10-31

Four further scenarios passed in targeted runs: same-day date filter with Reset, Authority filter with Reset, Sales Person filter with Reset, and percentage discount/tax/Net arithmetic. Discount mode is selected explicitly rather than assuming the product default.

The extended draft lifecycle passed in the latest rerun: **1 passed (46.9 seconds)**. It verifies creation, Sales-note editing and persistence after reopening, cancellation of deletion, persisted Credit payment matching the saved invoice total, and successful confirmed DELETE response for the owned draft. No posting was performed. Screenshot: `artifacts/invoice-draft-lifecycle.png`.

The earlier empty-note failure was an initialization issue: invoice #19 POST payload and response both contained the expected Sales notes. Browser inspection showed an uninitialized edit page; a read-only reload displayed the stored note. The test now waits for Save and allows one reload only if no detail GET request began. Business assertions and mutation operations are not retried. Invoice #19 remains as evidence from that earlier run.

There are now **26 distinct scenarios with passing evidence across targeted runs**, including the extended lifecycle. This is not a combined regression result or complete invoice coverage. Remaining: Division/Approvals filters (Approvals had no selectable options), fixed discounts and further tax combinations, payment editing, Validate/posting, and related-document workflows. Current Allure contains the latest targeted lifecycle run; prior results remain archived.

## Discount and payment calculations — 2026-10-31

- Percentage and fixed-amount discount cases: **2 passed (34.5s)**. Both verify subtotal, discount, taxable amount, tax and Net using the displayed tax rate. Fixed amount is a new scenario; percentage is a regression rerun.
- Payment amount editing: **1 passed (18.4s)**. Changing payment to half the current invoice total and then the full amount updates Total payment and Difference correctly. This is an unsaved form calculation check, not payment-edit persistence or posting.
- Screenshots: `artifacts/invoice-fixed-discount.png`, `artifacts/invoice-percentage-discount.png`, `artifacts/invoice-payment-recalculation.png`. Allure generated after both successful runs.
- An initial parameterization syntax error prevented test discovery; it was corrected before successful browser runs. It is not an application defect.

Total passing evidence: **28 distinct scenarios across focused runs**. No new application bug established in these checks. Posting, saved payment edits and remaining filters still need coverage.

## Saved credit-payment edit — 2026-10-31

Extended the existing owned-draft lifecycle to change the credit due date by seven calendar days, save as Draft, reopen and verify the changed date plus unchanged Credit type and invoice-total payment amount. The save response and persisted screen are attached. The owned draft is deleted only after these assertions.

Verification: **1 passed (1.1 minutes)**; Allure generated successfully. Screenshot: `artifacts/invoice-payment-edit-persisted.png`. No posting or cash/bank transaction was performed. This extends an existing scenario, so the distinct scenario count remains **28**, not 29. Payment amount persistence and alternative payment types remain unverified.

## Unbalanced payment validation — 2026-10-31

Exploratory draft #22 rejected a payment amount of half the invoice total with HTTP 422: `Sum of payment methods must equal grand_total.` The initial assumption that a partial payment-method allocation could be saved was incorrect; this is not a confirmed product defect. That failed run is preserved in archived Allure results, and #22 remains as its evidence.

The lifecycle now asserts this specific rejection and reopens the draft to verify that its original full payment amount, Credit type and edited due date remain intact before deletion. Verification rerun pending.

Verification rerun completed: **1 passed (51.0s test duration)**. The rejection and persisted original payment were verified, then the owned draft was deleted. Screenshot: artifacts/invoice-invalid-payment-preserves-saved.png. Allure generated for this run. Distinct scenario count remains 28 (existing lifecycle extended).

## Division filter supporting coverage — 2026-11-01

Added a bounded supporting scenario: selecting a visible Division sends its ID as `division_id`; the displayed table matches all pages of the filtered response; Reset removes the parameter and restores baseline IDs and rows. **1 passed (31.7s)**. Screenshot: `artifacts/invoice-division-filter.png`. Allure generated and viewer launch requested by the wrapper.

Limitation: invoice list records do not expose a Division association, so this is not independent verification of division membership/filter semantics. No functional defect is inferred from that missing evidence. Total distinct scenarios with passing evidence across runs: **29**, including this supporting check. Posting, alternative payment types, approval filter data, and independent Division reconciliation remain outstanding.

## Payment-type control switching — 2026-11-01

Added one scenario switching Cash ? Bank Transfer ? Discount Allowed ? Credit. It verifies the entered amount is preserved, Treasury is visible only for Cash, Bank only for Bank Transfer, and the payment due-date field only for Credit. Each state has a screenshot in `artifacts/invoice-payment-type-*.png` and an Allure attachment.

Result: **1 passed (19.2s)**. Allure generated successfully. This verifies unsaved controls and amount preservation; it does not establish required-field validation, saved alternative payment methods, or posting. Total distinct passing scenarios across focused runs: **30**. No new application defect observed.

## Saved alternative payment type — 2026-11-01

Extended the owned-draft lifecycle to switch Credit to Discount Allowed, save as Draft, reopen, verify the saved type and unchanged invoice-total payment, and verify the credit date control is hidden. The test then deletes its owned draft. **1 passed (56.6s test duration)**. Screenshot: `artifacts/invoice-discount-payment-persisted.png`; save response attached in Allure. Existing scenario extended, so the distinct count remains 30. Cash/Bank save persistence and posting remain unverified.

## Saved Cash and Bank Transfer — 2026-11-01

Extended the owned-draft lifecycle to save Cash with a configured Treasury, reopen and verify type/account/amount, then save Bank Transfer with a configured Bank and verify the same fields after reopening. The owned draft is deleted after all assertions. **1 passed (54.3s)**. Screenshots: `artifacts/invoice-cash-persisted.png` and `artifacts/invoice-bank-transfer-persisted.png`; both save responses are attached in Allure. The scenario count remains 30 because an existing lifecycle was extended. Posting and related-document effects remain unverified.

## Validate and journal reference — 2026-11-01

Headed CLI inspection executed Validate once on owned draft #19. The update returned HTTP 200 with status 3; the list displayed Completed and linked journal #128. This invoice now remains Completed, not Draft. Screenshot: `artifacts/invoice-validate-inspection.png`. This was a manual browser execution, not an automated repeatable posting test.

Added a read-only automated scenario selecting a current completed invoice with journal data, checking Completed, verifying the journal source_id matches the invoice ID, and comparing the displayed journal identity_number. Initial test incorrectly used internal UUID; corrected after inspecting source evidence. Rerun: **1 passed (38.2s)**. Screenshot: `artifacts/invoice-completed-journal-link.png`. Allure retains previous failure in archived results. Total distinct automated scenarios with passing evidence: **31**. Journal debit/credit effects, stock changes and repeatable Validate lifecycle remain unverified.

## Journal balance and displayed lines — 2026-11-01

Extended the completed-invoice journal scenario to open its linked journal, verify source invoice ID/total, reconcile each UI debit/credit input with source debit_after_tax/credit_after_tax, sum in minor units, check equal debit/credit totals against the invoice grand total, and verify Posted is displayed. **1 passed (37.4s)** on the current completed invoice. Screenshot: `artifacts/invoice-journal-balance.png`. Existing scenario extended; count remains 31.

Scope: current generated journal balance and UI/source reconciliation only. This does not verify account-selection correctness, tax-account mapping, stock movements, or before/after account balances. Manual inspection also showed a Total VAT figure on the journal distinct from invoice VAT; its semantics have not been validated, so no tax defect is asserted.

## New coverage only: split payments — 2026-11-01

User requested prioritizing uncovered scenarios over rerunning old coverage. The 30-test regression was interrupted; do not claim a complete regression result.

New scenario: split invoice total 40%/60% between two payment rows, choose Discount Allowed for the second row, verify total payment and zero difference, preserve the rows through tab changes, remove the second row and verify the remaining payment/difference. Final targeted result: **1 passed (16.2s)**. Initial failures were automation issues: tab-transition readiness and an i-only delete selector while create uses an SVG. Both fixed; archived failures retained. Screenshot: `artifacts/invoice-split-payment.png`; Allure generated. This is unsaved split-payment coverage, not split-payment persistence. Distinct scenarios with passing evidence: **32**.

## Split-payment persistence completed â€” 2026-11-01

New scenario saves Credit (40%) plus Discount Allowed (60%), reopens and verifies both types/amounts, total payment and zero difference, then deletes its own draft. **1 passed (57.3s)**. Initial setup failures corrected: use invoice total rather than initially empty payment amount, explicitly choose Credit, and supply its required due date. No confirmed application defect. Screenshot: `artifacts/invoice-split-payment-persisted.png`. Invoice scenario passing evidence count: 33 across separate runs; full regression was interrupted at user request.
