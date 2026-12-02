# Initial V14 smoke evidence

- Date: 2026-12-02 (America/New_York).
- Module: `zft-turn-time` `14.0.0-dev.1`.
- Repository and proposed checkpoint branch: `LuvacZantor/zft-turn-time`, `develop-v14`.
- Source baseline: `04e1fb692e5b7222b9de2a7580e1048c447a1b33`; last original runtime commit: `845ddf3fe895b76cab17aba5b4dc6e1ea89d00d9`.
- Recorded lab target: Foundry 14.371, Node 24.22.3, D&D5e 6.1.1.
- Method: owner-reported test in the V14 environment discussed in this conversation. No direct assistant observation, world name, console capture or fresh version diagnostic accompanied the report. Separate player and multiple-GM testing was not reported.
- UI context: the owner identified Carolingian UI as the source of the combat carousel, disabled it, and reported the expected standard combat pop-out had returned. Carousel compatibility is not established.

## Reported results

| Check | Expected | Owner-reported result | Status |
| --- | --- | --- | --- |
| Basic live turn tracking | Combat turns receive timing information | Turn Time was tracking properly | PASS, owner reported |
| Automatic end report | A timing report appears when combat ends | Report appeared at the end | PASS, owner reported |

No detailed count, total, timing-tolerance or report-audience comparison was supplied. The report establishes the above basic behavior only.

## Existing local evidence

The original complete manual-install ZIP passed 35 regression tests from a clean extraction, 15 JavaScript syntax checks, 5 JSON checks, 31 relative-import checks, CSS parsing and 11 protected V13 original-file hash checks. Local DOM tests used simulated tracker markup. This evidence remains local validation and does not establish unrelated live behavior.

Tested ZIP: `zft-turn-time-v14.0.0-dev.1.zip`.

SHA-256: `7a27710104a746438d2ca6769e25a3b2088aadb07820f7ae766d69553f2e65d3`.

The ZIP and its original delivery report remain unchanged historical build evidence. These later README/testing/evidence updates are documentation only; the runtime implementation, manifest, styles, tests and preserved V13 files match the tested ZIP exactly. Rebuilding after these documentation additions would produce a different archive hash and must be recorded separately.

## Readiness and remaining work

Suitable for an initial V14 development checkpoint with an owner-reported smoke pass. Not a stable release or comprehensive gameplay acceptance.

The full cases in [V14-TESTING.md](../V14-TESTING.md) remain pending except for the basic behavior reported above. In particular, live pause/resume/reset/edit, refresh/recovery, player permissions, multiple GMs, detached browser windows, settings combinations and Round Initiative integration have not been separately confirmed. Third-party carousel compatibility is not claimed.

The owner explicitly approved the prepared source/tests/documentation commit to `develop-v14` on 2026-12-02. Authorized scope: this initial V14 development checkpoint and its readiness notes. Recheck that branch still has the expected baseline, commit only that scope, and verify remote file hashes. No authorization for `main`, tags, releases, server deployment or migration-coordination repository writes is supplied by this record.
