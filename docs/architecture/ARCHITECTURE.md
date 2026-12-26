# Architecture

How OpenSRO works, for someone opening the code for the first time. You need
no knowledge of Silkroad or of game engines; words in *italics* are in the
[glossary](#glossary). If you know the basics, use the
[map of the code](#where-to-find-things) and the area sections.

[guide.html](guide.html) is a shorter, clickable version of this page. GitHub
shows its source, so open the file from your clone in a browser. A change
here that also affects the page updates both.

- [The idea in one minute](#the-idea-in-one-minute)
- [The tech stack](#the-tech-stack)
- [The three parts](#the-three-parts)
- [Follow a login](#follow-a-login)
- [Follow a click](#follow-a-click)
- [Server](#server-appsserver), [browser client](#browser-client-appsclient-next), [asset pipeline](#asset-pipeline-scripts)
- [Checks](#checks)
- [Where to find things](#where-to-find-things)
- [A path for studying the project](#a-path-for-studying-the-project)
- [Glossary](#glossary)

## The idea in one minute

OpenSRO rebuilds Silkroad Online v1.150, a Windows game, so that it runs in a
web browser. Three programs share the work:

1. The **asset pipeline** runs once on your computer. It reads the original
   game's files and converts the art, maps, sounds and data tables.
2. The **server** runs the world. It decides what is true: where everyone
   stands, who hit whom, what is in your bag.
3. The **browser client** draws the world, plays the sound and sends the
   server what the player wants to do.

They meet at two contracts. Most changes that touch more than one part touch
one of these:

- **The wire protocol**: the messages the client and the server exchange.
- **The generated data**: files the pipeline writes and both sides load, so
  the client and the server agree on every item, monster and map.

```mermaid
flowchart LR
    pk2["Original v1.150 client<br/>(.pk2 archives)"] --> pipe["Asset pipeline<br/>scripts/"]
    pipe -->|"browser assets"| client["Browser client<br/>apps/client-next"]
    pipe -->|"server game data"| world["GameWorld server<br/>apps/server"]
    client -->|"login: HTTP /api"| agent["Agent server<br/>apps/server"]
    client <-->|"play: WebTransport or WebSocket"| world
    agent <-->|"private control requests"| world
    agent --- accounts[("accounts<br/>SQLite")]
    world --- state[("characters, items, guilds<br/>SQLite")]
```

One rule shapes the whole code base: **the original game is the
specification**. Rules are ported from the original programs, not invented, so
many comments cite addresses such as `0x6932A0`: that is where the original
does the same thing. You can read past them.

## The tech stack

| Technology | What it is | What it does here |
| --- | --- | --- |
| [Go](https://go.dev/learn/) | A compiled language with cheap concurrent tasks | Both server programs |
| [SQLite](https://sqlite.org/about.html) | A database that lives in one file, with no database server | Accounts, and each world's saved state |
| [TypeScript](https://www.typescriptlang.org/docs/) | JavaScript with types | The whole browser client |
| [WebGPU](https://developer.mozilla.org/docs/Web/API/WebGPU_API) | The browser's modern access to the graphics card | All drawing. No engine such as Three.js or Unity sits on top |
| [Web Workers](https://developer.mozilla.org/docs/Web/API/Web_Workers_API) | Background threads in a browser page | Networking, game state and file loading, away from drawing |
| [WebTransport](https://developer.mozilla.org/docs/Web/API/WebTransport_API), [WebSocket](https://developer.mozilla.org/docs/Web/API/WebSockets_API) | Two ways to keep a connection open to a server | Live game messages. WebSocket is the fallback |
| [Vite](https://vite.dev/guide/) | A development server and bundler | Serves and builds the client |
| [Node.js](https://nodejs.org/) and [Python](https://www.python.org/) | Scripting runtimes | The asset pipeline and the checks |
| [pnpm](https://pnpm.io/) | A package manager for JavaScript | Installs packages and starts every command |
| [Nomad](https://developer.hashicorp.com/nomad/docs) | A supervisor that keeps programs running on servers | Production only. You don't need it to develop |

Exact versions live in one place each: Go in `apps/server/go.mod`, pnpm and the
JavaScript tools in `package.json`, Python packages in
`scripts/config/requirements-build.txt`.

## The three parts

| Part | Folder | Language | Starts at |
| --- | --- | --- | --- |
| Server | `apps/server/` | Go | `apps/server/cmd/services/` |
| Browser client | `apps/client-next/` | TypeScript | `apps/client-next/src/bootstrap.ts` |
| Asset pipeline | `scripts/` | JavaScript, Python | `scripts/build/build_sro_resources.mjs` |

On your own computer, `pnpm local` starts everything: it builds the two server
programs, runs them, and starts the client's development server.

| Local address | Program |
| --- | --- |
| `127.0.0.1:5180` | The page you open. It passes `/api` to the Agent and `/shards/<id>` to the GameWorld |
| `127.0.0.1:8787` | Agent |
| `127.0.0.1:8788` | GameWorld, player connections |
| `127.0.0.1:8791` | GameWorld, private control. Never shown to players |

## Follow a login

The server is two programs: the **Agent** knows accounts, and a **GameWorld**
knows one world. Logging in passes from the first to the second.

```mermaid
sequenceDiagram
    participant B as Browser client
    participant A as Agent
    participant G as GameWorld
    B->>A: name and password (HTTP)
    A->>A: check the password against the accounts database
    A-->>B: signed session (valid for 12 hours)
    B->>A: list my characters
    A->>G: same request, over the private address
    G-->>A: characters
    A-->>B: characters
    B->>A: I want to connect
    A->>G: ask for a ticket
    G-->>B: one-use ticket, through the Agent
    B->>G: open the game connection: HELLO with the ticket
    G-->>B: WELCOME
    B->>G: enter the world with this character, and a second one-use ticket
    G-->>B: the character and everything around it
```

- The Agent never opens the world's database, and a GameWorld never sees a
  password.
- The GameWorld makes both tickets and accepts each one once, for a short time.
  A stolen ticket is soon worthless.
- If the connection drops, the GameWorld keeps the session for 30 seconds and
  sends the messages the browser missed.

Read it in the code: `apps/client-next/src/engine/runtime/simulation/worker/session/`
for the browser, `apps/server/internal/agent/server/` for the Agent, and
`apps/server/internal/transport/doc.go` for the connection.

## Follow a click

You click on the ground and your character walks there. This one path crosses
most of the system.

```mermaid
sequenceDiagram
    participant M as Browser main thread
    participant W as Browser simulation worker
    participant S as GameWorld movement
    participant T as GameWorld tick
    participant O as Other players
    M->>M: start walking on screen at once (a prediction)
    M->>W: the click
    W->>S: move request
    S->>S: is this allowed? where does the path end?
    S-->>W: accepted, or a correction
    W-->>M: the confirmed movement
    T-->>O: this player's new path, on the next tick (every 100 ms)
```

1. **Input.** The main thread turns the click into a point in the world.
   Where it can, it starts the walk in that same frame, so the game feels
   immediate (`runtime/movement/local-mover.ts`).
2. **Send.** The simulation worker packs the request into a binary message and
   sends it (`.../world/gameplay/movement/movement.ts`, then `worker/network/`).
3. **Dispatch.** The server drops the message if this player sends too many.
   Otherwise it calls the handler registered for the message's number, its
   *opcode* (`internal/transport/dispatch.go`).
4. **Decide.** The movement code checks that the player is in the world, applies
   the rules and updates the world state (`internal/game/world/movement/`). The
   server's answer wins over the prediction.
5. **Tell the others.** Every 100 ms the *tick* sends each nearby player what
   changed around them (`internal/game/world/simulation/tick.go`).
6. **Draw.** Each browser applies the message and draws the walk at its own
   frame rate.

Most features have this shape: a message, a handler that decides, and an
update to everyone who can see the result.

## Server (`apps/server`)

A Go reimplementation of the Silkroad Online v1.150 server contracts, split by
ownership into two process roles:

| Process | Owns |
| --- | --- |
| **Agent** (`cmd/services/sro-agent`), one per cluster | Accounts, login, the list of worlds, and passing world requests to the right GameWorld. Never opens gameplay state. |
| **GameWorld** (`cmd/services/sro-gameworld`), one per enabled *shard* | That shard's SQLite database, connections, sessions, world tick and gameplay. Refuses any shard but its own `SRO_SHARD_ID`. |

Shards are declared in `config/shards.json`. Each shard is an authority
boundary: one database, one process, one transport, its own characters.

### How a GameWorld runs

Two things change the world:

- **A player's message.** Its handler runs at once. Messages from one player
  are handled one after another, in order.
- **The tick**, ten times a second. It moves monsters, runs their decisions,
  and sends every player what changed nearby. Other timed rules run as hooks
  before and after that step.

The live world is in memory. The database is its durable copy: each accepted
action is one SQLite transaction, so a trade is saved whole or not at all, even
if the process dies in the middle. `internal/data/store/doc.go` explains the
rules, including the order in which locks are taken.

### Layers

```mermaid
flowchart TB
    cmd["cmd/services: builds everything and wires it together"]
    cmd --> transport["transport: connections, sessions, messages"]
    cmd --> game["game: the rules"]
    cmd --> store["data/store: saving and loading"]
    cmd --> gamedata["gamedata: loads and verifies the pipeline's tables"]
    game --> transport
    game --> domain["domain: plain records such as Character, Guild, Item"]
    store --> domain
```

`domain` depends on nothing. `transport` does not know any game rule, and the
store does not know any gameplay. `internal/gates/architecture_test.go` fails
when a package imports something it must not.

| `internal/` | Contents |
| --- | --- |
| `game` | The rules, by topic: `action` (skills, attacks, item use), `combat` (damage formulas), `world` (movement, monsters, the tick), `item`, `quest`, `social`, `progression`, `enterworld` and more |
| `transport` | WebTransport and WebSocket connections, sessions, dispatch, rate limits |
| `data`, `domain`, `gamedata` | Storage, plain records, and the generated tables |
| `agent`, `cluster`, `security` | The Agent, shard discovery, tokens and tickets |
| `catalogue` | The rules and data tables the server publishes for other tools |
| `releaseprotocol` | The version number a browser and a server must agree on |
| `config`, `platform` | Settings, and shared services such as logging and history |
| `gates`, `testsupport` | Tests of the architecture, and test helpers |

`cmd/` holds the programs: the two services, operator commands, and offline
tools ([catalog](../../apps/server/cmd/README.md)). The Go module path is
`opensro.online/server`.

A new handler or hook does nothing until `cmd/services/sro-gameworld` wires it
in; look at the `wiring_*.go` files there.

### Transport

Each GameWorld serves WebTransport (HTTP/3 over UDP) and a WebSocket fallback on
the same port number. The browser tries WebTransport first when it connects
directly to the GameWorld. When the page reaches the GameWorld through a web
proxy route (`/shards/<id>`), as local development does, it uses the WebSocket,
because such a proxy carries only TCP. See
[HOSTING.md](../../apps/client-next/docs/HOSTING.md).

A message is a two-byte opcode and a binary payload. Opcodes from the original
game keep their original numbers; the range below `0x0100` belongs to the port.
`internal/transport/doc.go` describes the format.

### Production

[Nomad](https://developer.hashicorp.com/nomad/docs) supervises both programs in
production: placement, health checks, restarts, logs and rolling updates.
`cmd/operations/sro-nomad` turns the wanted state into Nomad jobs. Secrets reach
the processes through Nomad Variables, never files in the repository. The job
files and the rest of the deployment tooling are not in this repository, so a
public clone runs with `pnpm local`.

## Browser client (`apps/client-next`)

A TypeScript client that draws directly with WebGPU. It splits its work over
three threads, so a slow download or a burst of messages does not freeze the
picture:

```mermaid
flowchart LR
    subgraph main["Main thread: runs every frame"]
        input["input"] --> runtime["runtime"]
        runtime --> present["presentation<br/>world, characters"]
        present --> render["renderer (WebGPU)"]
        runtime --> ui["UI"]
        runtime --> audio["audio"]
    end
    subgraph sim["Simulation worker: steps every 16 ms"]
        net["network"] --> session["session<br/>game state"]
    end
    subgraph asset["Asset worker"]
        packs["download, verify,<br/>cache, decode"]
    end
    runtime <-->|"commands / world updates"| session
    runtime <-->|"requests / models, maps, textures"| packs
```

| Owner | Its job |
| --- | --- |
| runtime (the root) | Creates every other owner, runs the frame in a fixed order, shuts everything down |
| platform, input | Browser events, the window's size, ordered input |
| simulation | The connection, the session and the game state received from the server |
| assets | Fetching, verifying, caching and decoding files |
| presentation, world, characters | What the state should look like: which model, which animation, where |
| renderer | The graphics card: resources, passes, submission |
| ui | Every window, bar and button |
| audio | Music and sound |

**Every module has exactly one parent.** The parent creates it and hands it
what it may use; siblings never import each other. `src/engine/ownership.json`
lists the parents, `execution-contract.json` lists who may call what, and
`pnpm --filter @sro/client-next verify:ownership` enforces the first. If a check
says that your new file has no owner, add it there.

`src/engine/` has three folders: `contracts/` (shared types), `foundation/`
(pure helpers without state) and `runtime/` (the owners above).

[CHARACTER_PRESENTATION.md](CHARACTER_PRESENTATION.md) goes deep into one path:
from a server update to a drawn character.

## Asset pipeline (`scripts/`)

The original game keeps its files in five `.pk2` archives. Browsers cannot read
them, and the project may not distribute them, so each developer converts their
own copy. The archives are read in place and never changed.

```mermaid
flowchart LR
    pk2[".pk2 archives"] --> build["build steps<br/>maps, models, images,<br/>effects, sounds, tables"]
    build --> tree["public files"]
    tree --> packs["packs + manifest"]
    packs --> browser["browser"]
    build --> data["server game data"]
    data --> server["GameWorld"]
```

- **For the browser:** `.generated/client-public/assets/`. Thousands of files
  are grouped into *packs*. A manifest lists every file with its SHA-256
  fingerprint, and the client checks each file against it.
- **For the server:** `apps/server/.generated/game-data/1.150/server/`: tables,
  collision maps and monster positions, verified when the server starts.

Neither is committed to git. [ASSET_PIPELINE.md](ASSET_PIPELINE.md) lists the
commands, and [ASSET_DELIVERY.md](ASSET_DELIVERY.md) explains packs, caching and
data releases.

`scripts/` also holds the repository checks (`checks/`) and the runner behind
`pnpm task` (`tasks/`).

## Checks

| Command | What it covers | Needs game data |
| --- | --- | --- |
| `pnpm check source` | File size, encoding, formatting, doc links and commands, type checks, generated catalogs, the Go server's checks and tests | No |
| `pnpm --filter @sro/client-next check` | Every client gate: types, ownership, execution contract, layout, asset delivery, audio, tests | Yes |
| `pnpm check` | The full asset build and the suites that read it, and the above | Yes |

CI runs the checks that need no game data on every pull request, split over
Linux and Windows and limited to the parts that changed
(`.github/workflows/check.yml`, `.github/workflows/source-linux.yml`). While you
work, run only the tests for what you changed; the area guides say how
([server](../../apps/server/AGENTS.md), [client](../../apps/client-next/AGENTS.md)).

## Where to find things

| I want to change... | Start here |
| --- | --- |
| A window or button | `apps/client-next/src/engine/runtime/ui/hud/`, and the [UI cookbook](../agents/native-ui-cookbook.md) |
| How something is drawn | `apps/client-next/src/engine/runtime/renderer/` |
| How the client reads a server message | `apps/client-next/src/engine/runtime/simulation/worker/session/world/` |
| Skills, attacks, item use | `apps/server/internal/game/action/` |
| Damage formulas | `apps/server/internal/game/combat/` |
| Monster behaviour | `apps/server/internal/game/world/monster/` and `apps/server/internal/game/world/simulation/` |
| Walking and collision | `apps/server/internal/game/world/movement/` |
| Chat, parties, guilds | `apps/server/internal/game/social/` |
| Quests | `apps/server/internal/game/quest/` |
| Item messages and their layouts | `apps/server/internal/game/item/wire/` |
| What is saved | `apps/server/internal/data/store/`, and the [persistence rules](../agents/persistence.md) |
| How a file is converted | `scripts/build/` |
| An optional, non-original rule | `apps/server/internal/config/shardsettings/shardsettings.go` |
| An optional client feature | `apps/client-next/src/engine/foundation/ui/experimental-options.ts` |

## A path for studying the project

The code base is large. Nobody reads all of it, and you don't need to. Every
file and most functions start with a comment block that says what they own, so
read those first.

1. **Run it.** Follow [Getting started](../guides/GETTING_STARTED.md) until you
   can walk around in your own world. No v1.150 client? You can still read the
   code and run `pnpm check source`.
2. **Read the wire.** `apps/server/internal/transport/doc.go` explains
   connections and messages in one page.
3. **Read the save rules.** `apps/server/internal/data/store/doc.go`, also one
   page.
4. **Trace the click.** Follow [Follow a click](#follow-a-click) with the files
   open.
5. **Read the client's root.** The header of
   `apps/client-next/src/engine/runtime/runtime.ts` lists the owners, and
   `runtime-frame.ts` beside it is one frame from start to end.
6. **Chase one number.** Pick a monster or an item you saw in the game and find
   where one of its numbers comes from: a table in the generated game data, a
   rule in `apps/server/internal/game/`, or a layout in the client.
7. **Pick something small.** [CONTRIBUTING.md](../../.github/CONTRIBUTING.md)
   explains how to claim an issue, when a feature needs a flag, and how to show
   that the original game does the same.

## Glossary

| Word | Meaning |
| --- | --- |
| Agent | The login server. In `AGENTS.md` and `docs/agents/`, "agent" means an AI coding assistant instead |
| Authority | Whoever decides what is true. For gameplay that is always the server |
| COS | The original's name for a pet, mount or transport animal |
| Division | A game world inside a shard. Players see only others in the same division |
| Frame | On screen: one drawn picture. On the wire: one message |
| GID | The number that identifies one living thing or object in the world |
| Native | How the original game does it |
| Opcode | The number that says what kind of message this is |
| Pack | One file that holds many small game files |
| PK2 | The original game's archive format |
| Port-only | A feature the original does not have. Normally off unless a setting turns it on |
| Prediction | Showing the likely result at once, before the server confirms it |
| Shard | One separate game world with its own characters, like a "server" in a server list |
| Tick | One step of the server's world clock: 100 ms |
| Worker | A background thread in the browser |
