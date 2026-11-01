# Return Invoices coverage

Date: 2026-11-01
Path: tests/finance/sales/return-invoices/return-invoices-form.spec.ts

Two new scenarios have passing evidence across targeted runs:
- Original invoice date/number, customer, warehouse, transaction tabs and totals are present.
- With a warehouse/product/unit loaded, adding and removing a second unsaved line preserves the first quantity.

Initial combined run: 1 passed, 1 failed. Quantity test was initially entered on an unprepared blank line; after configuring a product, waiting for its unit, and blurring the quantity, targeted rerun passed (26.2s). Not a confirmed product bug. Previous failure retained in archived Allure. Screenshots: artifacts/return-invoice-*.png. Allure generated after each run.

No return was saved or posted. Remaining: required validation, invoice import/linkage, prices/taxes/discounts, list/filter/pagination, persistence, partial/full return limits, posting and inventory/accounting effects.
