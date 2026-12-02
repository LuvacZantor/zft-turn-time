# ZFT Turn Time: V13-to-V14 audit and test build

Date: December 2, 2026, America/New_York. Candidate: **14.0.0-dev.1**. Evidence: locally validated; live Foundry acceptance **NOT TESTED**. No GitHub write or server/world deployment.

## Baseline and preservation

Repository: `LuvacZantor/zft-turn-time`. Both `main` and `develop-v14` were observed at `04e1fb692e5b7222b9de2a7580e1048c447a1b33`, a standards-reference documentation commit. The last source-changing commit is `845ddf3fe895b76cab17aba5b4dc6e1ea89d00d9`, the 0.3.0 release preparation. `dev/reset-edit-turn-timer-0.3.0` is that earlier commit and has no unique implementation beyond main. `feature/reset-edit-turn-timer` is an older divergent line; direct file-hash comparison shows the same API/store/timer/UI logic but different version/documentation and older CSS. It is not a newer V14 implementation. The existing `develop-v14` branch contains the V13-only manifest and is not proof of compatibility.

The complete baseline has 11 files: seven runtime JavaScript modules, one stylesheet, manifest, README and MIT license. There is no test suite, dedicated handoff/status file, compendium, module-owned media, external runtime library or build recipe. Tags/releases v0.1.9, v0.2.0 and v0.3.0 have no attached binary assets. The README is the existing module entrypoint. Actual installed Turn Time version and live settings were not independently inspected.

All 11 baseline files were read at the immutable commit and checked against their Git blob identities. They are preserved verbatim under `reference/v13-0.3.0/`. `reference/v13-provenance.json` records per-file SHA-256/size, repository, branch baseline and source-changing commit. The copied original manifest and instructions are historical references, not an active second module. Original branch history is unchanged.

## What changes between Foundry generations

This comparison is scoped to the APIs Turn Time actually uses. Official V13 API documentation identifies 13.350, close to the original verified 13.351 target; current V14 API documentation identifies 14.370. The target lab is 14.371, whose release notes were also reviewed. Documentation review is not live verification of either installed build.

| Boundary | V13 behavior | V14 behavior / consequence | Implementation decision |
| --- | --- | --- | --- |
| `combatStart(combat, updateData)` | Initiating client only; fires before database update | Same documented signature and timing | Keep it observational. Initialize timer on the persisted turn event so a secondary GM starting combat does not bypass the primary writer |
| `combatTurnChange(combat, prior, current)` | All clients after database update | Same signature; `CombatHistoryData` still supplies `combatantId`, `round`, `turn`, `tokenId`. V14.369 fixed conditional assignment of `Combat.previous` | Retain native hook. Capture supplied snapshots/time immediately and do not reread mutable history later |
| Combat Tracker | Native ApplicationV2 tracker with render hook | Still ApplicationV2; V14 adds native detachment into a separate browser window | Retain native tracker. Replace main-document searches and same-realm `HTMLElement` checks with registered application roots and node checks |
| Current encounter | Tracker owns `viewed` encounter | V14 `game.combat` is a convenience getter based on the main tracker; 14.364 fixed its pre-render null behavior | Each rendered tracker uses its own `viewed` encounter for badges/buttons; public API defaults still use `game.combat` |
| Edit dialog | `DialogV2.input`, named form field and custom OK callback | Same documented return contract: callback result or form data; cancellation can resolve null | Preserve the existing callback and input formats. Add stale-turn protection, not a replacement dialog framework |
| Combat flags and world settings | Namespaced flag plus hidden world aggregate setting | APIs remain available. V14 data-model changes do not require a schema rewrite here | Preserve setting keys, IDs, schema 2 and schema 1 reads; fix invalid null running timestamp handling |
| End combat | Generic post-delete hook is synchronous dispatch; queued work may outlive the document | Same lifecycle boundary; flag writes require a surviving Combat | Retain finalization on deletion, keep queued state in memory, skip deleted-document writes, finalize/report once |
| Chat reports | GM-created ordinary ChatMessage with escaped names | Existing API remains usable; V14.371 duplicate-ID creation restrictions do not apply because no IDs/keepId overwrite is requested | Preserve report content, manual/automatic settings and existing public audience |
| D&D5e tracker extension | 5.2.5 overrides core tracker and groups rows by `data-combatant-id` | Inspected 6.1.1 source retains those row IDs, native control delegation and grouping structure; relevant changes are localization helpers | Preserve grouped rows and labels; no D&D5e dependency or system source modification |

The native detached-window feature is a real V14 adaptation. The queued-deletion, replay, display-Off and stale-editor issues are defects exposed by source review; they are not claimed as newly introduced Foundry API breaks.

## Resulting implementation

- Version/manifest: V14-only `14.0.0-dev.1`, minimum 14.371, maximum 14, without an untested `verified` field. Same module ID and installed directory. No D&D5e, ZFT Tools, SocketLib, Midi-QOL, CPR, DAE or libWrapper requirement is added.
- Timing: the same elected primary-active-GM policy, actor/user/encounter attribution, elapsed-time arithmetic, maximum rejection and NPC inclusion settings. First-turn initialization now occurs after the native database update. Events retain their arrival timestamp and round/turn snapshot while queued. Replays or initiative-only moves of the same combatant/round do not count or restart a turn. A later round for that combatant still counts a real turn.
- End-of-combat safety: local working-state retention handles queued transitions followed by deletion. Flag writes are skipped once the Combat is gone; an already-in-flight save that loses its target is handled without discarding the final working state. Final sample/report occurs once. Campaign setting writes remain separate from flag writes, as in the original architecture; this does not introduce a multi-document transaction.
- Recovery: ready/GM-connection recovery retains valid active or paused records and aggregate history, and arms a missing current timer without inventing elapsed history. A native round-zero reset clears active timing without crediting a completed turn.
- UI: registers rendered tracker application roots, refreshes popouts and detached roots, uses each application's viewed combat, and releases closed/disconnected roots. Keeps the existing compact pause/resume/reset/edit/report row, icon colors and native controls. Display Off removes prior badges. An Edit dialog opened for a prior combatant/round cannot edit a new turn.
- Persistence and API: same `zft-turn-time.campaignStats`, same `flags.zft-turn-time.combatState`, same `schema: 2`, and schema 1 compatibility. No reseeding, Actor/Item edits, clock modification, movement-history change or data migration. `scripts/api.js` is byte-identical to V13; all getters/functions are retained. Runtime stylesheet is also byte-identical.

Changed existing files: `module.json`, `scripts/constants.js`, `scripts/store.js`, `scripts/timer.js`, `scripts/ui.js`, `scripts/settings.js`, `README.md`. Unchanged runtime files: `scripts/api.js`, `scripts/main.js`, `styles/zft-turn-time.css`. Added engineering files: pinned test package/lockfile, regression suite, deterministic build recipe, audit/test documents and protected V13 reference/provenance.

## Dependency and package audit

The runtime graph is main → API/settings/timer/UI; API → store/UI/timer; settings → UI; UI → store/timer/constants; timer → store/constants; store → constants. No import cycle was found. All runtime imports remain local files. There are no dynamic fetches, HTML templates, sound/image dependencies or compendiums in this module. Hook consumers of the public API retain their existing identifiers and signatures.

File classification is recorded per path in the machine-readable build report: runtime-required scripts/CSS/manifest/license; protected original reference; source-only documentation/tests/build files. The complete ZIP includes all original source and every added engineering file. Only Git internals, installed test dependencies and Python cache files are excluded. LinkeDOM 0.18.15 and css-tree 3.2.1 are pinned test-only tools; no runtime library is bundled or required.

The existing stylesheet has 27 rules, zero `!important` declarations and no exact duplicate selectors. It uses module-prefixed selectors and scoped button variables. CSS parsing passes without errors; original bytes and palette are preserved. No CSS consolidation or visual redesign is included. Actual Foundry theme layout, zoom, browser detachment and system-specific HTML remain live tests.

## Validation evidence and limits

The automated suite covers initial/post-update start ordering, secondary-GM start, primary-only writes, elapsed math, pause/resume, reset/edit, invalid inputs, preserved paused state, NPC/max-duration filtering, owner/GM attribution, captured queued transitions, duplicate/reordered turns, deleted Combat handling including in-flight save failure, exactly-once final report, round-zero reset, reconnect/GM handoff, schema 1 compatibility and null timestamps, public API retention, DOM control insertion, detached-document roots, per-window viewed combat, player controls, grouped rows, display Off, stale/canceled dialogs, report name escaping, unchanged CSS parsing and all protected hashes.

Tests run against the module extracted from the actual final ZIP. The build report records exact pass count, Node version, manifest/JSON/syntax/import checks, archive CRC/structure, extracted byte comparisons, per-path hashes/classification, archive SHA-256 and size. DOM testing uses LinkeDOM and simulated native markup; it does not execute Foundry or certify native browser detachment. No server connection or live GM/player gameplay test was performed. No GitHub push/merge/tag/release or server installation occurred.

The original timer included logged writes to deleted Combat documents in prior project troubleshooting context. This build addresses that failure path with local regression coverage; absence of a live reproduction means the old observed incident is not claimed independently reproduced on the server here.

Next action: install this candidate in the isolated V14 lab, follow `docs/V14-TESTING.md`, and record GM/player results, including the migrated Round Initiative profile. Do not mark the entire module live-verified from package or mock tests alone. Keep original V13 production and historical code unchanged. Source checkpoint/publication requires a separate task-specific approval for the target repository and branch.

## Primary sources consulted

- [Pinned Turn Time baseline](https://github.com/LuvacZantor/zft-turn-time/tree/04e1fb692e5b7222b9de2a7580e1048c447a1b33)
- [V13 combatStart](https://foundryvtt.com/api/v13/functions/hookEvents.combatStart.html) and [V14 combatStart](https://foundryvtt.com/api/v14/functions/hookEvents.combatStart.html)
- [V13 combatTurnChange](https://foundryvtt.com/api/v13/functions/hookEvents.combatTurnChange.html) and [V14 combatTurnChange](https://foundryvtt.com/api/v14/functions/hookEvents.combatTurnChange.html)
- [V13 history payload](https://foundryvtt.com/api/v13/interfaces/foundry.documents.types.CombatHistoryData.html) and [V14 history payload](https://foundryvtt.com/api/v14/interfaces/foundry.documents.types.CombatHistoryData.html)
- [V14 Combat Tracker](https://foundryvtt.com/api/v14/classes/foundry.applications.sidebar.tabs.CombatTracker.html), [Combat document](https://foundryvtt.com/api/v14/classes/foundry.documents.Combat.html), [post-delete hook](https://foundryvtt.com/api/v14/functions/hookEvents.deleteDocument.html)
- [V13 DialogV2](https://foundryvtt.com/api/v13/classes/foundry.applications.api.DialogV2.html) and [V14 DialogV2](https://foundryvtt.com/api/v14/classes/foundry.applications.api.DialogV2.html)
- [V14 native detached applications](https://foundryvtt.com/releases/14.349), [14.364 game.combat fix](https://foundryvtt.com/releases/14.364), [14.369 previous-state fix](https://foundryvtt.com/releases/14.369), [14.371 release changes](https://foundryvtt.com/releases/14.371)
- [D&D5e 5.2.5 Combat Tracker source](https://github.com/foundryvtt/dnd5e/blob/release-5.2.5/module/applications/combat/combat-tracker.mjs) and [6.1.1 source](https://github.com/foundryvtt/dnd5e/blob/release-6.1.1/module/applications/combat/combat-tracker.mjs)
