# scripts/archive

Retired scripts, kept with their history (#5065, #5092). Nothing in the
build, the release, CI, a generated file or a current guide runs or names
them, so no gate reads this folder (`dprint.json` excludes it) and no task
or suite lists it.

The folder was made backwards: every script moved here, and each one came
back to its own path once something showed a need for it. A file returns
the same way: move it back with `git mv` to its old path, together with
its test, when a build step, a release step, a gate or a guide needs it.

| File | Why it is here |
| --- | --- |
| `checks/lib/methodBlock.mjs` | No gate imports it. |
| `lib/npcAnimationContactMarkers.mjs`, `test/assets/npcAnimationContactMarkers.test.mjs` | No build step uses the module; its test only tested it. |
| `test/lib/generatedAssetTestMode.mjs` | No test imports it. |
| `probes/*.mjs` (4) | One-off GPU comparison probes; no task or guide runs them. |
| `tools/find_duplicates.py`, `test/python/test_find_duplicates.py` | Replaced by the workstation's fastdup tool; nothing runs it. |
