# Loading and lookup investigation — 2026-11-01

## Shared wait configuration follow-up

Global defaults now allow 30 seconds for actions/responses, 45 seconds for navigation, 20 seconds for assertions, and 90 seconds per test. Explicit per-test timeouts remain authoritative. These are maximum waits, not fixed sleeps.
The shared login helper used by 59 spec files now waits for the authenticated Home navigation after the URL changes and adds elapsed setup time to the scenario budget. Login form readiness allows 20 seconds. Credentials and business mutations are not replayed.
Targeted headed verification: Classifications required-name scenario passed (39.5s); authentication smoke passed (6.0s). The full suite was not rerun. Allure generation/opening and screenshot capture use the existing wrapper/configuration.

- Recent failed Classifications and Customer Categories results contain React error #329 alongside list-response timeouts. Some form runs also contain #418/#423. These are observed browser diagnostics, not proof of a specific backend or functional defect.
- `openList` now records whether the list request started and the current page path. It permits one read-only page-load recovery only when no list request started and a timeout occurred. HTTP errors and business assertions remain failures. No mutations are retried.
- Customer Categories integration now searches for the owned edited name and re-establishes the unsaved lookup search/open state if customer-type initialization resets the field. The previous failure screenshot showed the lookup empty and closed. Record persistence and exact selection assertions remain intact.

## Verification

- Classifications required-name validation: passed, headed, 20.0 seconds.
- Commercial category create/edit/persistence/customer-selection: initial search-only change still failed; after checking stable search/open state, passed, headed, 42.9 seconds.
- Screenshots saved under `artifacts/business-partners/contact-settings/`. Each run used the npm wrapper, retaining previous Allure evidence and generating/opening the current report.
- These are targeted checks, not a full-suite pass or a guarantee that intermittent application loading errors are resolved. Classification customer/vendor dropdown integration has not been rerun in this change.
