# Brand detail UI validation

The home menu now uses the DP mark itself to open the task drawer. The same mark closes the drawer, and current-step markers reflect the existing task status with a text label. The approved neutral checklist layout, anchored composer and horizontal platform results remain in place.

Standalone URL messages are displayed as an expandable source-labelled link card. The original message is retained. The current API does not establish a message-to-recognized-product binding, so the card does not claim that a product was recognized or borrow the currently selected product's title.

The first result reveal adds a short, stationary amount accent. Existing results, show-all, platform revisits and reduced-motion preferences do not replay that effect. This is presentation only and introduces no model requests or shopping actions.

## Validation

- 254 Node tests passed.
- 24 independent browser checks passed using the production entry point and read-only fixture API. Coverage includes pointer clicks on both drawer entries, original-link expansion across refresh, composer viewport/IME behavior, inline task controls, result reading positions, task collapse, archive/batch management and rotation.
- Reviewed screenshots at phone proportions; small-screen overflow checks passed.
- Existing offer values, reading/execution code, backend request contracts and Android activity source are unchanged.
- Browser fixtures are not a real shopping-flow verification. Native overlay validation and installation are recorded with the corresponding backend release.
