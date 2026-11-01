# Sales Orders coverage

Screen: Finance → Sales → Orders.
Tests: `tests/finance/sales/orders/orders.spec.ts`.

Verified on 28 October 2026: the initial 13 cases passed; required-field validation passed on a separate rerun after correcting an ambiguous selector for a repeated message. Total: 14 scenarios verified across two successful runs, not one combined run.

- Loaded list IDs, dates, customers and grand totals reconciled with the response.
- No-match search and clearing search.
- Six status filters and Reset, using all baseline source pages.
- Closing Filter without applying changes.
- Customer, warehouse, sales representative and combined customer/warehouse filters, including Reset. Options are selected by exact record ID, loading additional dropdown pages when needed.
- Required customer, sales representative and warehouse validation before a creation request.
- Add/remove unsaved item lines.
- Product unit selection and decimal line calculation with zero discount and displayed tax rate.
- Switching all six form tabs preserves unsaved quantity.
- Reopening Create discards unsaved line values.

Screenshots: `artifacts/sales-orders-*.png`; Allure is generated/opened by the test wrapper after each run. Browser diagnostics are separate from functional outcomes.

The four entity-filter cases initially exposed automation issues: the customer was on a later option page, and name matching selected a different representative. Both selection issues were corrected; original failed-run evidence is preserved in Allure history.

Draft lifecycle recheck: create, save, reopen, edit notes, reload, cancel deletion, confirm deletion and verify removal completed. The test remains failed because the deletion dialog incorrectly says "Delete Quotation" and "delete this quotation". Severity Low, priority Medium; evidence: `artifacts/orders-owned-delete-dialog.png` and Allure `delete-dialog`. Only test-owned drafts were removed. Gold's default discount exceeded its configured limit; the draft test explicitly uses zero discount.

Not yet covered: approvals/conversion, payment persistence, nonzero discount variants, and the remaining date/payment/shipping/division/approval filters. This is initial screen coverage, not complete Orders coverage. Existing business orders were not edited or deleted.
