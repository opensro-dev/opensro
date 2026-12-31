# AGENTS.md - browser client

Area rules for `apps/client-next/`. The repository rules in
[`../../AGENTS.md`](../../AGENTS.md), including the id Software code style,
apply here too.

## Style in TypeScript

`dprint` owns the layout (tabs, `if ( x ) {`, `call( a, b )`, same-line
braces). Most client files predate it and are minified; when you change one,
format it with `pnpm exec dprint fmt <path>`, add the header and function
banners, and drop it from `scripts/checks/format-baseline.txt` with
`pnpm task check:format -- --update` (run from the repository
root).

## Rules

- Module state is owned by one module and changed through its functions. Do
  not add another mutable `let` to a large closure such as `createUi`; give
  the state a named owner.
- `ui.ts` has a hard line ceiling (`scripts/checks/size-ceiling.txt`): it
  may only shrink. A window's state, clicks and drawing live in their own
  modules under `runtime/ui/hud/` (a `*-hud.ts` state owner and a
  `*-window.ts` drawer handed the frame's primitives); `ui.ts` only calls
  them. Moving code out lowers the ceiling (`pnpm task check:source-size --
  --update`).
- Windows follow the [native UI cookbook](../../docs/agents/native-ui-cookbook.md).
  A PR that adds a native window, a control kind, a shared drawing helper, a
  design language or a modern (DOM) control updates it in the same PR, and
  deletes the audit row it fixes. A new design language needs its register
  row and the owner's approval first.
- Tools and profilers never patch source text (`.replace()` on a `.ts` file
  served through Playwright). Add an explicit instrumentation hook instead.
- `execution-contract.json` is the reviewed source of truth for capabilities,
  frame order and disposal order. The resolved graph is a derived artifact
  (`node tools/execution/map.mjs --map` writes
  `temp/artifacts/execution/execution-map.json`); never commit it.

## Degraded reports

A packet failure ends the session, so the client throws only when the
stream cannot be read on. A **cosmetic** step whose frame still parses, such
as an effect naming an item the client does not hold, is skipped instead and
reported as a non-fatal `degraded` incident:

- **Raise one:** in the owner, record a `Degradation` with a stable, kebab-case
  site code naming the place (for example `item-use-visual-unknown-ref` in
  `entities.ts` 0x3449), its message, and the frame. Return without
  applying it. The world owner (`world.ts` `reportDegradations`) reports each
  code once per diagnostic session, at most `DEGRADED_CODES_PER_SESSION`
  codes, with the frame dump and the frame journal. Never degrade a frame
  whose rest depends on the missing data (a type word that decides the parse,
  an optional tail): that stays fatal.
- **Find them:** the operations console's history page has a **Degraded**
  section, grouped by site code, with counts, players, first and last seen,
  builds and the newest frame. The Agent logs each as `agent: client degraded`
  with `code`. These are staff-only and never on the public site.
- **Fix one:** search the code in `apps/client-next/src`; it names the site.
  Fix the cause, usually on the server: the reference or packet the client
  was not sent. Keep the degrade path as the fallback, and add a test that
  pins the producer.

## Tests

Tests load TypeScript sources through the shared loader, which uses Node's
built-in type stripping instead of an esbuild bundle:

```
import '../helpers/native-source-loader.mjs';
const { thing } = await import( '../../src/engine/.../thing.ts' );
```

Do not bundle sources with esbuild in a test: a private bundle can diverge
from what the client ships. `tests/architecture/test-loaders.test.mjs` fails
on any test that imports esbuild without an entry in
`tests/architecture/legacy-test-loaders.txt`. That ledger only shrinks. Plain
`path` entries are legacy waiting to migrate; `path # reason` entries are
tests where esbuild is the point (a build plugin that instruments or mutates
the source, a synthetic stdin entry, build-time defines).

Native captures under `tests/fixtures/native/` that the Go server also
checks are canonical here; the server keeps byte-identical copies
(`check:shared-fixtures`). After regenerating one, run
`pnpm task check:shared-fixtures -- --sync` from the repository
root.

Tests are type-checked too (`pnpm verify:test-types`, over
`tsconfig.tests.json`): strict null checks on, implicit `any` and indexed
access relaxed for untyped test JavaScript. Files in
`tests/architecture/test-type-debt.txt` still have errors; a new test must be
clean, and a fixed file leaves the ledger (`node tools/check/verify-test-types.mjs
--update`). Browser tests are included; `tests/browser/types/page-globals.d.ts`
declares the probes their page code reads.

## Verification

| Scope | Command |
| --- | --- |
| Inner loop, after every new module or call edge (about 7 s) | `pnpm --filter @sro/client-next verify:quick` |
| The tests that cover a change (a fix's local gate, with `verify:quick`) | `node tools/run-tests.mjs tests/runtime/<file>.test.mjs` |
| Every client gate (CI runs it on every PR; not a local gate) | `pnpm --filter @sro/client-next check` |
| Unit and architecture tests (CI) | `pnpm --filter @sro/client-next test` |
| Browser tests | `pnpm --filter @sro/client-next test:browser` |
| Named browser tests on their own dev server, one after another | `node tools/run-browser-tests.mjs <name>...` |
| Frame rate and allocations (goal: 500 fps in every scenario) | `node tools/perf/bench/fps-bench.mjs`; process in [docs/guides/PROFILING.md](../../docs/guides/PROFILING.md) |

`verify:quick` runs the typecheck and the ownership, capability and
execution-flow gates. A new module, async function, timer, stored callback
or cross-module call needs an entry in `src/engine/ownership.json`,
`execution-contract.json` or the owner lists in `tools/check/verify-capabilities.mjs`;
design against those before writing the code, not after the gate fails.

Read a gate's own output and exit code. Do not pipe it through a filter such
as `grep "error TS"`: a command that fails before it reaches the checker
(an unknown flag, a missing tool) prints nothing the filter matches, and the
pipe returns the filter's status instead of the gate's.
