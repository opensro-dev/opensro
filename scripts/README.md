# scripts

The asset pipeline, repository checks and the task runner. Run everything from
the repository root through the task CLI: `pnpm task list` shows every task,
`pnpm task explain <task>` its command and prerequisites. Task definitions live
in [tasks/](tasks/README.md). The pipeline itself is described in
[docs/architecture/ASSET_PIPELINE.md](../docs/architecture/ASSET_PIPELINE.md).

## Entry points

| Script | Task |
| --- | --- |
| `build_sro_resources.mjs` | `pnpm assets build` |
| `build_outdoor_world_resources.mjs` | `pnpm assets build world-outdoor` |
| `build/assetCommands.mjs <command>` | The pack maintenance outside the full build: `pnpm assets refresh <family>` / `publish <family>` (one row of `build/families/looseFamilies.mjs`), `refresh files`, `delivery`, `fonts`, `title-crowd`, `outdoor`, `world-map`, `pnpm assets repack`, `gc`, `ledger` |
| `rebuildLock.mjs`, `rebuild_lock.py` | The generated-asset lock shared by the JS and Python steps; `pnpm assets lock` |
| `convert_images.py` | Spawned by the build: DDJ/DDS to browser images |
| `extract_client_cursors.py` | Spawned by the build: client cursors |
| `clean_release_workspace.mjs` | `pnpm release` |
| `setup_git_hooks.mjs` | `pnpm task hooks install` |
| `task.mjs` | The task CLI |

## Folders

| Folder | Contents |
| --- | --- |
| `build/` | Pipeline modules by domain: `char/` (`native/` holds v1.150 data-format tables), `world/`, `effects/`, `data/`, `server/`, `shared/`, `artifacts/`, `reference/` |
| `checks/` | Asset delivery, pack integrity, served size, precompressed sidecars, Go server gates, source size (`size-baseline.txt`), source encoding, shared native fixtures, formatting ratchet (`format-baseline.txt`) |
| `lib/` | Published-asset access, probe endpoints and sessions, the Chrome launcher for browser tests |
| `analysis/` | `project_hive_caps.py` (generates the server's hive-cap table), `verify_particle_archive.py` |
| `tools/` | Localization gap data, native window image refresh |
| `test/` | Pipeline tests by suite (`assets`, `cif`, `region`, `world`; see `test/suites/`) |
| `tasks/` | Task definitions and check pipelines |
| `archive/` | Retired scripts nothing runs or names, with their history; see `archive/README.md` for what is there and how a file comes back |

Output goes to the ignored `temp/` or `.generated/`, never into `scripts/`.

## Python imports

Every Python file here imports from `scripts/` (#5038), each module by its
package (`from core import sro_paths`, `from build import loot_sql_pages`,
`from analysis import compare_cap110`). No Python file sits in `scripts/`
itself (`check:python-imports`). Python adds only a script's own folder to
the path, so a script runs through the build's launcher, which puts
`scripts/` first (`pythonEnvironment` in `build/shared/pythonRun.mjs`):

```
node scripts/tasks/task.mjs python scripts/build/generate_loot_catalog.py --check
```

Tests import through `test/python/script_paths.py`. No file edits `sys.path`
itself; `check:python-imports` refuses one.
