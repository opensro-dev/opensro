# Getting started

From a fresh checkout to playing locally: build the game data, run the game,
log in. One command runs the whole stack on your machine - no deployment
tooling, nothing to install beyond the prerequisites below.

Local development targets one Windows 10/11 workstation; macOS (Apple Silicon)
and Linux also work, see [Developing on macOS](#developing-on-macos) and
[Developing on Linux](#developing-on-linux). The production deployment tooling
is not part of this repository.

## 1. Prerequisites

| Tool | Version |
| --- | --- |
| Go | 1.27.1, the release `apps/server/go.mod` names; an older Go downloads it automatically |
| Node.js | 24 LTS (CI runs it); 22.15 is the oldest supported |
| pnpm | 12.6.0, the version `package.json` `packageManager` names; through Corepack (`npm install --global corepack` if missing) |
| Python | 3.12 (`py -3`) with `py -3 -m pip install -r scripts/config/requirements-build.txt`: reading the archives (pycryptodome), image and font conversion, cursor extraction |
| ffmpeg | Any current build on `PATH`; `assets prepare` converts the client's OGG music to MP3 with it |
| DirectX End-User Runtime | Install [Microsoft's runtime](https://www.microsoft.com/en-us/download/details.aspx?id=35); lens mip generation uses its 32-bit `d3dx9_39.dll`. Windows' built-in DirectX alone does not supply this library. Without it (no elevation, Remote Desktop), set `SRO_PORTABLE_MIPS=1` for a local build: the portable generator writes equivalent mips that are not byte-identical. |
| Browser | Current Chrome or Edge with WebGPU |
| C compiler (only for `pnpm check`'s Go race step) | `go test -race` needs cgo, so a 64-bit gcc on `PATH` (or the one `go env CC` names): on Windows an MSYS2 MinGW-w64 gcc or a WinLibs build. Every other gate runs without it. The gate puts the compiler's own folder first on `PATH` (`scripts/checks/check_go_server.mjs`), so Git's older MinGW DLLs do not break it. |

```powershell
go version; node --version; corepack pnpm --version
```

### Node managers

If your global `node` is another version, a version manager such as `fnm` can supply Node 24 for this
checkout. A Node it installs has no Corepack shims yet, so enable them once:

```powershell
fnm install 24
fnm env --use-on-cd | Out-String | Invoke-Expression
fnm use 24
corepack enable
```

## 2. Game data

Retail game media is not in this repository. You need a Silkroad Online
v1.150 (Legend III) client that you have the right to use. The tools below read and
convert it on your machine; nothing is uploaded. On Windows the asset build
reproduces the original lens mips (32-bit D3DX) and font atlas (GDI) byte for
byte; on macOS and Linux portable generators produce equivalent output. D3DX needs a
Direct3D 9 device, so a Windows build over Remote Desktop or on a GPU-less VM
stops with the reason; set `SRO_PORTABLE_MIPS=1` to build that session with
the portable mip generator (equivalent, not native bytes) instead.

Two builds of the v1.150 client circulate (SHA-256 `375e8682...` and
`f6580bf6...`); either builds the game. They are not interchangeable as
reverse-engineering evidence: the revtool seed names its build, and
`seed-manifest.json` pins the verified builds and how each is accepted
(see `tools/re/revtool/README.md`, "Quick start"). Hash your copy
(`Get-FileHash .\SRO_Client.exe -Algorithm SHA256`) before reusing an
address from a report or a fixture.

The **game root** is the client folder. By default it is the folder that
contains this checkout; to keep the client elsewhere, set `SRO_GAME_ROOT` to
it (the folder holding `SRO_Client.exe`):

```text
<game root>\
  SRO_Client.exe
  Media.pk2  Data.pk2  Map.pk2  Particles.pk2  Music.pk2
  extracted\          <- overlay folder: imports, variant files, Music_mp3
  <this checkout>\    <- any name, when it lives here
```

Then, from the checkout:

```powershell
$env:SRO_GAME_ROOT = 'D:\Games\Silkroad-v1.150'   # only if the client is elsewhere
$env:SRO_PROBE_CHROME_EXECUTABLE = '<path-to-your-chrome-install>' # only if Google Chrome is not installed
corepack pnpm install --frozen-lockfile
py -3 -m pip install -r scripts/config/requirements-build.txt
corepack pnpm assets prepare            # convert the music to MP3 (a few minutes)
corepack pnpm assets doctor             # every input and tool, with the fix for each problem
corepack pnpm assets build full         # outdoor world, everything else, every family; about 6 minutes on 16 cores
corepack pnpm assets ledger             # must report nothing unclaimed
corepack pnpm task build server-game-data
corepack pnpm assets check integrity
```

`assets prepare` only converts your `Music.pk2` into `extracted\Music_mp3`;
the build reads every other archive in place and extracts nothing. Running
it again repairs missing or damaged tracks and leaves correct ones alone.
`assets doctor` only reads; run it whenever a build
refuses to start. The first build must be `assets build full`: plain
`assets build` reuses the outdoor world of an earlier full build and has
none on a fresh machine.

The second `assets build` and `assets ledger` check the tree against the
publication ledger: every packed file must come from a current build step,
so nothing that only exists on your machine reaches a release.
[ASSET_DELIVERY.md](../architecture/ASSET_DELIVERY.md) explains the ledger, and how to
size the build with `SRO_BUILD_JOBS` (default: every core but one, fewer when free memory is short;
`SRO_BUILD_MEMORY_MB` sets the memory budget).

The results land in the ignored `.generated/` folder: browser assets in
`.generated/client-public/assets/`, the server projection in
`.generated/game-data/1.150/`. See [ASSET_PIPELINE.md](../architecture/ASSET_PIPELINE.md).

### Later content (optional)

A v1.150 client alone builds the native game, and every later layer skips
without its source. The shard's later content comes from three more sources,
each named by a variable. `assets doctor` lists each one, and says what a build
without it leaves out:

| Variable | What it names | Pin | Without it |
| --- | --- | --- | --- |
| `SRO_VSRO_ROOT` | a VSRO client folder (its five `.pk2` archives) | `scripts/data/vsro_archive_pins.json` | no Alexandria, later dungeon maps, tomb minimap or world-map buttons |
| `SRO_V1696_ROOT` | a v1.696 client folder (its five `.pk2` archives) | `scripts/data/v1696_archive_pins.json` | no v1.696 worlds, Rigid scrolls, later mall goods or map and macro guides |
| `SRO_AVATARS_ZIP` | the packed later-avatar archive (`scripts/avatars/pack_avatars.py`) | `scripts/data/avatars_archive_pins.json` | no later mall avatars |

Each source is checked against its pin before anything is read, and a
different file fails the build. The archives are never committed.

The release's second game root, the variant
([ASSET_PIPELINE.md](../architecture/ASSET_PIPELINE.md#alexandria-port-only-not-native)),
also reads the later worlds' population exports (`SRO_ARABIA_NESTS`,
`SRO_<WORLD>_DATABASE`). These are the maintainers' extractions from a pinned
ISRO-R shard backup. They aren't in the repository, and the plain build above
doesn't need them.

This prepares data for the browser client and the Go server. The original
`SRO_Client.exe` does not connect to this server: the server speaks to
browsers over WebTransport/WebSocket.

## 3. Run the game

One command, from the checkout:

```powershell
corepack pnpm local
```

That is the whole recipe. The command builds the Agent and GameWorld
binaries (the Go build cache makes repeats take seconds), provisions the
development world on first run - cluster credentials, the shared
development account, an empty authority for the enabled shard - and then
runs three processes as its own children, each prefixed in the output:

- the **Agent** on <http://127.0.0.1:8787> (logins, shard directory),
- one **GameWorld** for the shard `LOCAL_SHARD_ID` names (default
  `global-official` in `apps/server/config/shards.json`), transport on
  <http://127.0.0.1:8788>, control on <http://127.0.0.1:8791>,
- the **Vite** dev server on <http://127.0.0.1:5180>, which proxies
  `/api` to the Agent and `/shards/<id>` to the GameWorld so the browser
  only talks to its own origin.

When everything answers its readiness check the runner prints the line

```text
Local game is ready: open http://127.0.0.1:5180/ and log in as tester / 123123 (...)
```

and waits. Open the URL and log in with the development account from
`apps/server/config/dev-account.env`. A new world has no characters;
create one on `global-official`. Press **Ctrl+C** in the runner's
terminal to stop: on Windows the children share the runner's console and
each closes its own store; elsewhere the runner forwards SIGTERM. A
process that outlives a 30-second grace period is killed, and if one of
the three exits early the runner stops the rest - nothing is left
orphaned either way. Under a script or a test harness (stdin is not a
terminal), closing the runner's stdin is the stop: keep it open for as
long as the stack should run.

The first boot of a fresh world fills the world population and can take
a few minutes on a slower machine (seconds on a warm one); the runner
keeps waiting and says what it is waiting for. If a prerequisite is
missing - Go, unbuilt game data, a port already in use - the runner
names it and its fix before starting anything. `pnpm local --doctor`
runs exactly those checks without starting anything.

Two flags change the run:

- `pnpm local --doctor` - the prerequisite checks only, each with its fix.
- `pnpm local --reset` - names the world and how many characters it
  holds, asks you to type `reset`, then moves the local world (accounts,
  characters, cluster state) to `backups/local-reset-<timestamp>` beside
  it and starts fresh. It never deletes; delete the backup yourself once
  the new world is good.

The local world has one home, whichever checkout you start from: the
main checkout's `apps/server/.state`. A run from a git worktree plays
the same accounts and characters, and every run prints a `Local world:`
line saying where the world is and how many characters it holds, so an
empty world is named at the start. To run against a separate, throwaway
world (a test, a load tool, an experiment), set `SRO_LOCAL_STATE_ROOT`
to an absolute directory; `node scripts/local/smoke.mjs` does so itself.

Settings for the run live in the checked-in
`apps/server/config/local.env`: `LOCAL_SHARD_ID` picks the shard,
`LOCAL_AGENT_ADDR` the Agent's listen address, and any other `KEY=VALUE`
line is passed to both server processes as environment (server tuning
flags such as `SRO_TICK_RATE` go there - see `apps/server/AGENTS.md`).

`pnpm --filter @sro/client-next dev:https` serves the same client over TLS for other devices on
your network, once the stack is up; see
[HOSTING.md](../../apps/client-next/docs/HOSTING.md).

## 4. Daily workflow

```powershell
corepack pnpm local
```

Edit, stop with Ctrl+C, run it again. Re-running reuses the world under
`apps/server/.state`; only `--reset` starts over. Server and client code
changes need nothing else: the binaries are rebuilt on every run, and
Vite serves client edits as you save.

Contributors changing the local stack itself can verify it end to end
without a browser:

```powershell
node scripts/local/smoke.mjs
```

The smoke starts the real stack, logs the development account in over
the wire, checks GameWorld readiness, stops everything, and asserts no
port is left bound.

## Developing on macOS

The same steps work on an Apple Silicon Mac, with these differences.

**Tools.** Install Go, Node.js (Corepack), ffmpeg and Python 3.12, for example
with Homebrew and [uv](https://docs.astral.sh/uv/):

```sh
brew install go node ffmpeg uv unar
corepack enable --install-directory ~/.local/bin pnpm
uv venv --python 3.12 .venv && uv pip install --python .venv/bin/python -r scripts/config/requirements-build.txt
export SRO_PYTHON="$PWD/.venv/bin/python"   # used by every asset build step
```

There is no `py` launcher outside Windows: build steps run `SRO_PYTHON`, then
`python3`, then `python`. A client shipped as a `.rar` extracts with
`unar`.

**Assets.** No DirectX runtime is needed. `scripts/build/native_texture_mips.py`
generates the lens and character mip resources (authored levels are copied,
missing levels are box-filtered; not byte-identical to D3DX), and the font
atlas is rasterized with FreeType from the system Arial (`SRO_FONT_ARIAL` and
`SRO_FONT_ARIAL_BOLD` override the faces). `pnpm assets doctor` reports the
platform as a warning, not a failure. Character mip caches are keyed by
generator, so Windows and macOS builds never share entries.

**Known gaps.** revtool's `runtime` and `break` commands attach to a running
client through the Win32 debug API, so they need Windows. The native tools in
`apps/client-next/tools/native` do not: they run the original code under the
Unicorn emulator, see [Native tools](#native-tools-on-linux). Client tests that
compare against native GDI text layout skip themselves on a FreeType atlas.

## Developing on Linux

The same steps work on x86-64 Linux, with these differences. The build and the
local servers were checked on CachyOS (Arch-based), Ubuntu 24.04 and Fedora 43;
the game in a browser on CachyOS only.

**Tools.** Install the packages for your distribution:

```sh
# Arch
sudo pacman -S --needed git go fnm uv ffmpeg gcc ripgrep ttf-liberation ttf-dejavu
# Ubuntu
sudo apt install git curl unzip golang-go ffmpeg gcc ripgrep fonts-liberation fonts-dejavu-core
# Fedora
sudo dnf install git curl unzip golang ffmpeg-free gcc ripgrep liberation-sans-fonts dejavu-sans-fonts
go env -w GOTOOLCHAIN=auto   # Fedora's Go does not download the release go.mod names by default
```

Ubuntu and Fedora get `fnm` and `uv` from their own installers
([fnm](https://github.com/Schniz/fnm#installation),
[uv](https://docs.astral.sh/uv/getting-started/installation/)). Then, on every
distribution, set up Node.js 24, which comes with Corepack, and Python 3.12:

```sh
eval "$(fnm env --use-on-cd)"               # also add this line to your shell's startup file
fnm install 24 && fnm use 24 && corepack enable
uv venv --python 3.12 .venv
uv pip install --python .venv/bin/python -r scripts/config/requirements-build.txt
```

**Settings.** Set these before the asset steps, and keep them in your shell's
startup file:

```sh
export SRO_GAME_ROOT="$HOME/Games/Silkroad-v1.150"       # the folder holding SRO_Client.exe
export SRO_PYTHON="$HOME/src/opensro/.venv/bin/python"   # this checkout's .venv
export SRO_PROBE_CHROME_EXECUTABLE=/usr/bin/chromium     # only if Google Chrome is not installed
```

**Fonts.** The font atlas is rasterized with FreeType from Arial, or from
Liberation Sans in its place. The build finds the packages above on Ubuntu. On
Arch and Fedora it stops with `No normal face; set SRO_FONT_ARIAL to a .ttf file`,
which `assets doctor` does not check ahead of time, so name the files:

```sh
# Arch
export SRO_FONT_ARIAL=/usr/share/fonts/liberation/LiberationSans-Regular.ttf
export SRO_FONT_ARIAL_BOLD=/usr/share/fonts/liberation/LiberationSans-Bold.ttf
export SRO_FONT_SYMBOL=/usr/share/fonts/TTF/DejaVuSans.ttf
# Fedora
export SRO_FONT_ARIAL=/usr/share/fonts/liberation-sans-fonts/LiberationSans-Regular.ttf
export SRO_FONT_ARIAL_BOLD=/usr/share/fonts/liberation-sans-fonts/LiberationSans-Bold.ttf
export SRO_FONT_SYMBOL=/usr/share/fonts/dejavu-sans-fonts/DejaVuSans.ttf
```

**Assets.** Follow [Game data](#2-game-data) from `pnpm install` on, without the
`py -3` line: the `uv` commands above replace it. No DirectX runtime or Wine is
needed. `assets doctor` reports the platform as a warning, not a failure.

**Browser.** Play in a normal window: on CachyOS, Brave on Wayland with an NVIDIA
card gave WebGPU the hardware adapter with no flags. The build draws the hunting
guide's monster portraits (port-only) in a headless browser, which may find no
adapter on the same machine. The build then says `the viewer could not draw`, leaves
the portraits out and finishes. Do not pass `--enable-unsafe-webgpu` through
`SRO_PROBE_EXTRA_CHROME_ARGS` to force them: software rendering drew matching
portraits differently, and the build stops on that.

### Native tools on Linux

The Python tools in `apps/client-next/tools/native` run functions of the
original executable under [Unicorn](https://www.unicorn-engine.org/), so they
need neither Windows nor Wine. Give them their own environment:

```sh
uv venv --python 3.12 .state/re/re-venv
uv pip install --python .state/re/re-venv/bin/python --only-binary=:all: \
  pefile==2024.8.26 capstone==5.0.9 rzpipe==0.6.2 unicorn==2.1.4
```

The tools that read the client accept only the `375e8682...` build and stop on
a retail `f6580bf6...` copy. The two differ by three one-byte patches, listed in
`scripts/data/v1150_client_pins.json`; hash your copy before you start. For
example, this reproduces a committed fixture byte for byte:

```sh
mkdir -p temp
.state/re/re-venv/bin/python apps/client-next/tools/native/native-contact-reference.py \
  "$SRO_GAME_ROOT/SRO_Client.exe" temp/contact.json
cmp temp/contact.json apps/client-next/tests/fixtures/native/native-contact-reference.json
```

`native-mover-step-reference.py` reads the v1.188 `SR_GameServer.exe` instead.

## 5. Troubleshooting

| Symptom | Fix |
| --- | --- |
| A `MISS` line from `pnpm local` | It names the prerequisite and its fix; `pnpm local --doctor` reruns the same checks without starting anything. |
| Port 5180, 8787, 8788 or 8791 already in use | Another `pnpm local` (or a leftover from a crashed one) is running. Stop it; on Windows `Get-NetTCPConnection -State Listen -LocalPort 5180` names the owning process. |
| Missing game-data or asset file | Run `pnpm assets doctor`, then rerun `pnpm assets build full` and `pnpm task build server-game-data`, and clear any `SRO_SERVER_GAME_DATA_*` environment overrides. |
| The character select is empty | Read the run's `Local world:` line. `0 characters` or `no world yet` means this run is on an empty world: an `SRO_LOCAL_STATE_ROOT` left set, or a `--reset`. Earlier worlds are kept under the world's `backups/`; stop the run and move one back. |
| `INVALID_CREDENTIALS` at login | Use the account in `apps/server/config/dev-account.env` (default `tester` / `123123`). If you changed that file after provisioning, reset the local world (`pnpm local --reset`). |
| A process exits early during a run | The runner prints its last output lines after the failure and stops the rest. Antivirus scanning a freshly built server binary is the usual cause on Windows; rerun and give it a few minutes. |
