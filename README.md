# 🏯 OpenSRO

[![Discord](https://img.shields.io/discord/1521398829260210337?label=Discord&logo=discord&logoColor=white&color=5865F2)](https://discord.gg/RUua9HY657)
[![License: AGPL-3.0](https://img.shields.io/badge/license-AGPL--3.0-blue)](LICENSE)

**Silkroad Online v1.150 (Legend III), rebuilt end to end as open-source software for the browser.**

OpenSRO is a complete game stack, not just an emulator:

- 🎮 **A full browser client:** TypeScript and WebGPU, no install and no plugin. The original interface, world, characters, effects and sound, drawn natively in the browser.
- ⚔️ **A full game server:** Go, with an Agent (login, accounts, characters) and GameWorld shards (combat, skills, monsters, quests, guilds, fortresses, PK, trade).
- 🧰 **An asset pipeline:** turns your own v1.150 client installation into compact browser- and server-ready game data.
- 🛰️ **Operations tooling:** operator commands and release packaging. The Nomad job files and deployment scripts are not in this repository.

Behaviour is ported from the original game, not guessed: the v1.150 client defines what exists, and server rules follow the original server's instructions. Reverse-engineering evidence (function addresses) sits right next to the code that ports it.

> 💬 **Questions about the code?** Join our [Discord](https://discord.gg/RUua9HY657).

---

## 🚀 Quick start

The full walkthrough, with the exact tool versions, is [docs/guides/GETTING_STARTED.md](docs/guides/GETTING_STARTED.md). In short:

1. **Install the tools:** Go, Node.js 24, pnpm (through Corepack), Python 3.12, ffmpeg, and a WebGPU browser (current Chrome or Edge).
2. **Build the game data** from your own v1.150 client:
   ```sh
   corepack pnpm install --frozen-lockfile
   corepack pnpm assets prepare
   corepack pnpm assets build full     # about 6 minutes on 16 cores, once
   corepack pnpm task build server-game-data
   ```
3. **Start the game**, server and client together:
   ```sh
   corepack pnpm local
   ```
4. **Open <http://127.0.0.1:5180>** and log in with the account the command prints. 🎉

New to the code? [docs/architecture/ARCHITECTURE.md](docs/architecture/ARCHITECTURE.md) explains how it all fits together, from zero.

Only changing code, not game data? `corepack pnpm check source` runs the CI gates with no game data at all.

---

## 🗺️ Where things live

| Folder | What's inside |
| --- | --- |
| 🎮 `apps/client-next/` | The browser client: TypeScript, WebGPU, Vite |
| ⚔️ `apps/server/` | The Go Agent and GameWorld, and the operator commands |
| 🧰 `scripts/` | Asset pipeline, repository checks and the `pnpm task` runner |
| 📚 `docs/` | Setup, architecture, asset pipeline and design notes |
| 🔎 `tools/re/` | revtool, for reading the original client and server |

Local only and ignored: `.generated/` (all generated game data), `.state/` (caches and locks), `.tools/` (pinned binaries), `temp/` (scratch output) and `node_modules/`.

Retail game media is never committed. The asset build reads your own client's PK2 archives in place, next to the checkout; see [docs/architecture/ASSET_PIPELINE.md](docs/architecture/ASSET_PIPELINE.md).

---

## ⌨️ Everyday commands

| Command | What it does |
| --- | --- |
| `pnpm local` | The whole game on this computer: Agent, GameWorld and client |
| `pnpm dev` | Only the client dev server, on <http://127.0.0.1:5180> |
| `pnpm assets prepare` | Convert your client's music into `extracted/Music_mp3` |
| `pnpm assets doctor` | Check the game root and build tools, with a fix for each problem |
| `pnpm assets build full` | Full asset build, outdoor world included (`assets build` reuses the last outdoor world) |
| `pnpm check source` | The CI gate; needs no game data |
| `pnpm --filter @sro/client-next check` | Every client gate |
| `pnpm check` | Every gate, including the asset-dependent suites |
| `pnpm task list` | Every task with its prerequisites |

---

## 🤝 Contributing

**Building an extension?** Start with [vanilla defaults, feature flags and optional assets](.github/CONTRIBUTING.md#vanilla-defaults-and-extensions). Keep the level 90 baseline playable without custom packs.

New here? Start with **[CONTRIBUTING.md](.github/CONTRIBUTING.md)**: setup, the native-first rule, how to put new ideas behind a flag, and what a good pull request looks like. To read the original client or server yourself, no Binary Ninja needed, use **[revtool](tools/re/revtool/README.md)**: free Rizin plus the maintainers' published function names. Questions, or looking for something to work on? Say hi in #🛠️contributing on [Discord](https://discord.gg/RUua9HY657).

- 🎨 **Code style:** id Software (Quake III Arena): file and function banners, plain data and functions, explicit lifecycles. dprint formats JavaScript/TypeScript and gofmt formats Go.
- 🤖 **AI coding agents are welcome** and follow the same rules as humans: [AGENTS.md](AGENTS.md).

---

## 📚 More

- 📖 [docs/README.md](docs/README.md): the documentation index (architecture, asset pipeline, profiling, design notes)
- 🚢 [RELEASE.md](docs/operations/RELEASE.md): the release checklist
- 🔒 [SECURITY.md](.github/SECURITY.md): how to report a vulnerability
- 💬 [SUPPORT.md](.github/SUPPORT.md): getting help
- ⚖️ [AGPL-3.0-or-later](LICENSE) with one section 7(b) attribution term (keep the "Powered by OpenSRO" credit); the term, origin, trademark and asset scope are in [NOTICE.md](NOTICE.md)
