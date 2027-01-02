# V45.1 / V46 — isolated test release
- iOS launch prefers supported Apple system recognition; consent remains opt-in, owner voice verification is not bypassed, explicit browser/native and hybrid modes remain available.
- Local recognition stops after exhausted or fatal WASM/backend failures rather than entering a repeated reload loop.
- Companion access requests verify BatCalendar, explicitly shared BatVision files and published Drifter Log through fixed read-only service contracts. No connector is invented for BatComms, BatNav or BatGarage. Existing isolated mutations and desktop acknowledgement semantics are retained.
- Organizer, desktop and completed voice events trigger asynchronous bounded initiative evaluation in addition to the existing background pulse. Existing epoch, quiet hours, subscription, deduplication and frequency checks remain in force.
- No production writes, new external inference calls or new paid APIs. Physical iPhone speech and delivery require owner device testing.
