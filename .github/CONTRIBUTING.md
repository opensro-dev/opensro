# 🤝 Contributing to OpenSRO

Thanks for helping rebuild Silkroad Online! OpenSRO is a full client and server, so there is room for every kind of work: rendering, UI, gameplay rules, networking, tools and docs. This page tells you how to land a change smoothly.

**The rules for humans and AI coding agents are the same:** [AGENTS.md](https://github.com/opensro-dev/opensro/blob/main/AGENTS.md). Read it once before your first pull request.

---

## 🚀 1. Get set up

1. Follow [docs/guides/GETTING_STARTED.md](https://github.com/opensro-dev/opensro/blob/main/docs/guides/GETTING_STARTED.md). The asset build needs your own v1.150 client.
2. Working only on code? `corepack pnpm check source` runs the CI gates with no game data at all.
3. Find something to do: the bug reports on [Discord](https://discord.gg/RUua9HY657), or ask in #🛠️contributing.
4. **Claim it before you start.** Comment `/claim` on the issue. You are assigned and the issue gets `status: claimed`, so nobody else (our agents included) starts the same work. An issue that already carries the label is taken: the claim reply says by whom and until when, so ask there or pick another.
   - A claim lasts 72 hours. Pushing to a pull request that links the issue keeps it alive, and commenting `/claim` again renews it by hand.
   - Comment `/unclaim` if you stop. An idle claim is released on its own once it expires.
   - One account holds at most two claims at a time. Finish or `/unclaim` one before you claim a third.
     An issue your own open pull request already links (`Fixes #N`) does not count: claim it past the cap, and it takes no slot.
   - Investigation work counts. Claim the issue before you start reading the binaries.
5. **Read the priority labels as player impact.** The label is set on the issue by the impact on players, not by the size of the fix or who writes it:
   - `priority: critical`: players can't get in, get thrown out, or a live event is wrong. It goes in the next release, and an open critical regression holds the release.
   - `priority: high`: work the team takes before anything else.
   - `priority: medium`: scheduled backlog, after the highs.
   - `priority: low`: nice to have, with no player impact waiting.

---

## 🏯 2. Native first: the original game is the spec

OpenSRO ports the original game's behaviour; it does not reinvent it.

- **The v1.150 client defines what exists:** its data, its network messages and its interface.
- **Server-only rules** follow the original server's instructions (the v1.188 server binary), trimmed to the v1.150 feature set.
- **When neither binary shows a rule,** infer how the original would have done it, write that inference in a code comment, and ship it. Don't leave an open "no evidence" question behind.
- **Cite your evidence briefly:** a function address in a comment, the value in a named constant. Long disassembly notes belong in the research tree, not in the source.

A change that makes the game behave like the original needs no special approval; it needs evidence and tests.

You do not need Binary Ninja to contribute native evidence. [revtool](https://github.com/opensro-dev/opensro/blob/main/tools/re/revtool/README.md) gives you the maintainers' function names on top of the free [Rizin](https://github.com/opensro-dev/opensro/blob/main/docs/native/RIZIN.md) disassembler, with the
[Python tutorial](https://github.com/opensro-dev/opensro/blob/main/docs/native/REVERSE_ENGINEERING.md) as the zero-install fallback; then follow
[saving labels and research progress](https://github.com/opensro-dev/opensro/blob/main/docs/native/RESEARCH_PROGRESS.md) so people and
AI agents can continue your investigation later.

---

## 🚩 3. Anything non-native goes behind a flag

### Vanilla defaults and extensions

Keep a vanilla level 90 server easy to run. With extensions off, preserve the original game. Operators should be able to choose a higher cap, later content or custom rules through configuration without editing source. The [OpenSRO test server profile](https://github.com/opensro-dev/opensro/blob/main/apps/server/config/shard-settings.json) opts into extras. Its settings are separate from the defaults in code.

| What you are adding | Where it belongs |
| --- | --- |
| Visual effects, interface options and other client extensions | Add a default-off row under **Escape → Experimental** in [experimental-options.ts](https://github.com/opensro-dev/opensro/blob/main/apps/client-next/src/engine/foundation/ui/experimental-options.ts). |
| Gameplay, progression, cap changes and additional content | Register a default-off `SRO_<FEATURE>` switch in [shardsettings.go](https://github.com/opensro-dev/opensro/blob/main/apps/server/internal/config/shardsettings/shardsettings.go). The server enforces the rule. Document the settings and any data rebuild needed to enable it. |
| A feature with both client and server changes | Keep gameplay behind the server switch. Hide unavailable actions on the client. A local visual preference must never enable a gameplay advantage. |

### Optional assets and community testing

Keep game assets out of this repository. Builders supply their own files. If a custom feature needs extra assets, you can propose a separate, optional asset pack or repository. Document its format, installation path and compatible versions. Keep the base build, startup and normal play working without the pack. If someone enables the feature without its assets, identify the missing pack and explain how to install it or turn the feature off.

For a proof of concept, show a short demo, list the switches and dependencies, and demonstrate that the vanilla setup still works. Share it on Discord for player feedback. Merging an optional feature leaves it off by default. Enabling it on the OpenSRO test server is a separate decision informed by community feedback and testing.

### Review checklist

- 🏷️ **Name the origin.** A port-only feature that exists in a later original client or server follows that version's data and behaviour, cited like native evidence (version, address or file). Only `custom` features are designed from scratch. Every switch records its origin — server rows set `Origin` in `apps/server/internal/config/shardsettings/shardsettings.go`, Experimental rows set `origin` in `apps/client-next/src/engine/foundation/ui/experimental-tabs.ts` — one of `later-native:<version>`, `custom`, `tuning` (it changes a native number; the native value is the off value) or `port-fix` (it covers a problem only the port has). Banners and issue titles write it the same way: "port-only, later-native (v1.696)" or "port-only, custom".
- 🙋 **Non-native behaviour needs the project owner's approval** before it merges, and each visual or gameplay deviation is approved on its own. Say clearly in the pull request what differs from the original and why.
- 🧪 **Test both settings:** flag off must behave exactly like the original; flag on must behave as described.
- 🚫 **No dev-only shortcuts.** Never use flags to fake a result: no response rewriting, no special localhost paths, no "skip this check in dev". localhost, LAN and production run one code path.

---

## ✍️ 4. Write code that reads like the rest

- 🎨 **id Software (Quake III) style:** a banner at the top of every file saying what it owns, a banner on every function, plain data and functions, explicit `Init` / `Shutdown` / `Frame` lifecycles, named constants for every magic number in one block at the top of the file, and at most two levels of nesting in a function (an early return, `continue` or a helper instead). Details and examples are in [AGENTS.md](https://github.com/opensro-dev/opensro/blob/main/AGENTS.md).
- 🧹 **Formatting:** `pnpm exec dprint fmt <path>` for JavaScript/TypeScript, `gofmt` for Go. Files are UTF-8 without a BOM, with LF line endings.
- 🔍 **Search before you edit** (`rg`): find every caller and test of what you change, and reuse an existing helper instead of adding a second one.
- 📏 **Files over 1000 lines** are split only at a real responsibility boundary.
- 🗃️ **Never commit** retail game media, generated data (`.generated/`), caches (`.state/`) or anything from `temp/`.

---

## 🧪 5. Tests

- Tests must break when **behaviour** changes, not when something is renamed. Don't assert on source text.
- A bug fix comes with a test that fails without the fix.
- Run the checks for what you touched, and say in the pull request which ones ran:

| You changed | Run |
| --- | --- |
| Anything | `corepack pnpm check source` |
| The client | `corepack pnpm --filter @sro/client-next check` |
| The Go server | see [apps/server/AGENTS.md](https://github.com/opensro-dev/opensro/blob/main/apps/server/AGENTS.md) |
| Assets or the pipeline | `corepack pnpm check` (includes the asset build) |

---

## 📬 6. Pull requests

- **One concern per pull request.** Small and focused gets reviewed fast.
- **Describe what a player or operator will notice,** the native evidence you used, and the checks you ran. Paste failing output rather than "all green" when something failed.
- **List every native claim the change relies on** in a table, one row per
  fact about the original: a function's behaviour, a field offset, a constant,
  a message layout, a data rule. When the change makes no native claim, say
  so in one line ("Native claims: none") and no table is needed; a
  native-trace review seat is cut only when the table has rows. Each row
  names how it was checked, and an unchecked row is marked open, never
  left out:

  | Claim | Native evidence | Checked by | Status |
  | --- | --- | --- | --- |
  | The overhead pass draws the job icon right of the name | client 86B350 | disassembly read | verified |
  | The bag size is learned only at world entry | client 8675F0, +0x1848 | disassembly read | verified |

  "Checked by" is one of: disassembly read, emulator or difference test, game
  data, native capture, or inference (stated in a code comment). A claim
  that contradicts an existing comment or research note says so, and the PR
  corrects the old text.
  The `native-claims` check fails a change whose new source comments cite a
  client address while this table has no rows.
- **A player note belongs in a commit message.** Patch notes read the
  `Player-note:` trailer of the merged commit, so a note left only in the pull
  request's text never reaches players. `Player-note-retract: #<pr>` withdraws
  every note of that pull request, so restate the ones that stay.
- **A note about a setting states what the shard ships.** A port-only
  setting changes nothing for players until the shipped settings turn it
  on, so its note waits for the change that does. #4924's "The level cap is
  now 100" described a value the shard never shipped (it holds 90).
- **Say whether an open browser tab still copes.** A release that keeps the
  browser protocol leaves every open tab running the old client. A commit
  that changes what a tab receives or decodes carries the trailer
  `Old-tab: safe - <reason>` on its squash commit. Reviewers hold this; no
  tool reads the trailer yet. It applies to a new
  encoder call or frame on the server, any change to the session worker or
  the `foundation/gameplay` decoders, and any other server change under
  `internal/game`, `internal/transport` or `internal/agent` (a new value in
  an existing record changes no encoder line, so it is declared too). Write
  the reason a tab copes, for example "the field is new and old tabs ignore
  it". When an old tab cannot cope, bump the protocol instead: old tabs then
  get the 426 and load the new release. Tests, comments and client code
  outside the decoders need no trailer. The release-mistakes rules behind
  this are kept with the operator's release tooling (F6's COS bag cap
  broke a strict decoder).
- **Link the issue or bug report** (for example `BUG-064`) it fixes.
- **Name every open item's issue.** Anything the body lists as not ported,
  left open or not covered names the issue that tracks it, or says why it
  needs none (done since, native has none, owner's decision).
- **Mark non-native behaviour** and name its flag (section 3).
- Keep secrets out of commits and pull requests: tokens, passwords, webhook URLs.

---

## 🐞 Reporting bugs

In the game, type `/bug` to send a report with a short replay. Otherwise post the steps and a screenshot or video in the bug reports channel on [Discord](https://discord.gg/RUua9HY657). Security problems go privately through [SECURITY.md](https://github.com/opensro-dev/opensro/blob/main/.github/SECURITY.md).

Questions? Ask in #🛠️contributing on [Discord](https://discord.gg/RUua9HY657). Welcome aboard! 🏯
