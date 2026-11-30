# Changelog

All notable changes to this project will be documented in this file.

## [1.0.16] - 2026-11-30

### Changes

- fix: delete parent copies with child entries and fix history totals (#110) (c9b5da3)
- make data replace safe across sync and fix gist sync for files over 1mb (#109) (6b385a1)
- add merge or replace choice when importing data (#108) (705b198)
- fix UUID generation on insecure mobile origins (#105) (e8c7034)


## [1.0.15] - 2026-07-08

### Changes

- wrap history date group when there's no enough space (66ee880)
- fix labels broken after switching icons library (f7259b2)


## [1.0.14] - 2026-07-08

### Changes

- replace confirm() with inline delete confirmation on edit page (c4f21d3)
- use short variant of type label on entry input (60d49d4)
- navigate to tracker detail page after save (5ff8ecd)
- add aria-labels to icon-only header buttons (f2e5d05)
- fix home page not updating after drawer entry changes (c19860a)
- fix tracker types labels (ce8d194)
- fix save button label (e499b9a)
- convert log-entry into a bottom/side drawer (#104) (9bf8885)
- use user-friendly tracker type display names (24a88b0)
- replace lucide-react with phosphor Icons (3bb5246)
- adopt sharp corners in missed places (fb62129)
- update font to jetbrains mono (2427a16)
- redesign the app to make it look more similar to for of walk (42b8eb7)
- add Open Graph metadata and preview image (#79) (7526a3e)
- add hourly distribution chart (#78) (3683ae1)


## [1.0.13] - 2026-03-10

### Changes

- add hours tracker type (#76) (73d98dc)


## [1.0.12] - 2026-01-06

### Changes

- add gradient to top part of screens (5541909)
- add custom date range to stats (64eb55d)
- hide quick stats on log-entry page (1c5471b)
- add LICENSE (144a8ea)


## [1.0.11] - 2026-01-02

### Changes

- fix streak calculations and unify stat logic (f1f0a70)
- update tracker stats calculation (ceb9e51)
- update montly recap (3b362e4)
- fix floating point issue for quick-add (5179c07)


## [1.0.10] - 2025-11-14

### Changes

- add kilometer and kilogram trackers (a4e6b07)
- improve stats calculations (55e3e24, 77739f3)
- remove unneeded padding on recap page (e9ea3fc)
- add tracker name wrapping in recap (5b9c668)
- improve sync system (d85ddfd)


## [1.0.9] - 2025-11-06

### Changes

- take showHiddenTrackers into account on monthly recap (331a0de)
- add current version to the landing page (8835ce9)
- improve typo on landing page (0d68a33)


## [1.0.8] - 2025-11-06

### Changes

- add basic landing page (942ab20)
- refactor monthly recap sharing logic and make the ui more seamless (6875cd5)


## [1.0.7] - 2025-11-04

### Changes

- add days tracked (%) field for checkbox trackers on monthly recap (e84bcac)
- add copy monthly recap button (0853e5f)
- better positioning for month label in monthly recap (3643118)


## [1.0.6] - 2025-11-04

### Changes

- make stats more clear on recap page (0661a3f)
- show trackers with no entries in recap (603045d)


## [1.0.5] - 2025-11-01

### Changes

- fix date-range logic (f822ac3)


## [1.0.4] - 2025-10-30

### Changes

- minor application code-related improvements (4bb7d8b, 232cb7d, 440e71a)
- improve multiple texts across the app (dfd224e, 221217e)


## [1.0.3] - 2025-10-30

### Changes

- remove unneeded padding on tracker list header (30def34)
- add proper data merging when importing data (b5461a8)
- add monthly recap (cadf731)
- add a setting to auto sync only via wifi (10bb91a)
- add more padding to the bottom (a24ac95)
- allow setting decimal goal and change default conversion factor to 1000 (29adb37)


## [1.0.2] - 2025-10-29

### Changes

- display history on log entry page (2947d5e)
- add input clear button on log entry page (d40fbdc)
- add link to log entry page to tracker pages header (baf2684)
- remove unneeded separator in changelog (89354ff)


## [1.0.1] - 2025-10-26

### Changes

- add empty state for trackers list (984d64a)


## [1.0.0] - 2025-10-26

### Changes

- Initial release
