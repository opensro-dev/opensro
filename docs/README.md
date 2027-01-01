# Documentation

## Start here

| Document | For |
| --- | --- |
| [Getting started](guides/GETTING_STARTED.md) | Running the server and client locally, from nothing |
| [Architecture](architecture/ARCHITECTURE.md) | How it all works, from zero: the tech stack, the server, the client, the asset pipeline, a glossary |
| [Contributing](../.github/CONTRIBUTING.md) | Getting a change merged: setup, native first, flags for non-native behaviour |
| [AGENTS.md](../AGENTS.md) | Code style (id Software) and working rules for contributors and coding agents |

## Building and measuring

| Document | For |
| --- | --- |
| [Asset pipeline](architecture/ASSET_PIPELINE.md) | Building and packaging game data |
| [Asset delivery](architecture/ASSET_DELIVERY.md) | How game data reaches the browser: sizes, packs, caching |
| [Character presentation](architecture/CHARACTER_PRESENTATION.md) | How a server update becomes a drawn character in the client |
| [Profiling](guides/PROFILING.md) | Measuring frame rate and allocations, finding the cost, proving a fix |
| [Tick tracing](guides/TICK_TRACING.md) | One slow tick as a nested timeline: capturing and opening a Perfetto trace |
| [Tick profiling](guides/TICK_PROFILING.md) | The live tick budget: capture metrics, CPU profile and trace, reconcile them per zone |
| [3D viewer](guides/VIEWER.md) | The embeddable viewer page |
| [Server commands](../apps/server/cmd/README.md) | Server command catalog |

## Running a server

| Document | For |
| --- | --- |
| [Hosting the client](../apps/client-next/docs/HOSTING.md) | Serving the browser client behind an edge |
| [Release checklist](operations/RELEASE.md) | Cutting a release |
| [Accepted advisories](security/ACCEPTED_ADVISORIES.md) | Reviewed vulnerability exceptions |
| [Live item grants](operations/OPERATOR_ITEM_GRANTS.md) | Granting items on a running shard |
| [GM item picker](operations/GM_ITEM_PICKER.md) | The GM console's F3 picker |
| [Store async commit](operations/STORE_ASYNC_COMMIT.md) | The store's asynchronous commit writer (`SRO_STORE_ASYNC_COMMIT`), its effect and what to watch |

## Features

| Document | For |
| --- | --- |
| [Survival Arena player guide](guides/SURVIVAL-ARENA.md) | Entering, waves, egg powers, checkpoints and rewards |
| [110-cap expansion](features/CAP110.md) | The optional cap, its imports, switches and open checks |
| [Attack pet system](pet-expansion/ATTACK-PET-SYSTEM.md) | Skills, gear, procs, drops, the website guide and source owners |
| [Pet drop configuration](pet-expansion/PET-LOOT-DB-CONFIG.md) | Native equipment tables and the DB drop factor |
| [Pet assets](pet-expansion/assets/README.md) | Icons, their build and provenance |
| [Experimental graphics](features/EXPERIMENTAL_GRAPHICS.md) | Port-only render stages |
| [Crafting](features/CRAFTING.md) | Recipes an NPC teaches, and the socket stones they make |
| [Siege engines](features/SIEGE_ENGINES.md) | The catapult and the battering ram of a fortress war |
| [Job equipment](features/JOB_EQUIPMENT.md) | Hunters' and thieves' gear, made from Shining Stones |
| [Awaken Stones](features/AWAKEN_STONES.md) | Turning gear into the next degree with an Awaken Stone |
| [Socket alchemy](features/SOCKET_ALCHEMY.md) | Sockets on weapons and chest pieces, and the stones that fill them |
| [Small features](features/SMALL_FEATURES.md) | Grab pets, pet nameplates, GM training dummy, beta mastery, item links in chat |

## Native research

| Document | For |
| --- | --- |
| [Reverse engineering](native/REVERSE_ENGINEERING.md) | Python-only native investigation and package setup |
| [Research progress](native/RESEARCH_PROGRESS.md) | Durable labels, binary identity, evidence and handoffs |

Per-feature native evidence lives in `../research`, outside this repository.

## Coding agents

| Document | For |
| --- | --- |
| [Agent guides](agents/README.md) | Rules that gates and reviewers hold, by topic |
| [Agent coordination](agents/AGENT-COORDINATION.md) | The shared log, reviews, merges and evidence |

[RETIRED.md](RETIRED.md) lists documents removed from the tree, and how to restore them.
