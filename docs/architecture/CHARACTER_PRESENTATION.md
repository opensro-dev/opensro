# Character presentation

How a world update becomes drawn characters in the browser client: who owns
each stage, which work is an ordered event, which is state preparation, which
is display sampling, and what each stage keeps between frames and on which
key. Read it before you add work to the character path or move work out of
it. Paths are relative to `apps/client-next/src/engine/`.

## The frame, in order

```
simulation worker ──WorldBatch──▶ presentation.apply           (runtime/presentation/presentation.ts)
                                       │ entities, gameplay, one-shots
                                       ▼
                          characters.step                       (runtime/characters/characters.ts)
                           1 beginFrame      entity LOD, animation delta, catalogue admission
                           2 selectPresented which entities this frame presents
                           3 prepareEvents   presentation-events, actions, effects, drawn poses
                           4 presentActors   per entity: resolve → decide → advance
                           5 finishFrame     retire, orbs and stage effects, publication
                                       │ renderer.setCharacterActors(actors, portraits, clocks)
                                       ▼
                          renderer characters.actors           (runtime/renderer/characters/actor-snapshots.ts)
                                       │ owned snapshots; clock-only copies where the producer vouches
                                       ▼
                          renderer characters.prepare          (runtime/renderer/characters/characters.ts)
                           sampleFrameActors → hierarchy.update → testHeld → selectBodies →
                           plan → simulate → recordVisible → retireUnplanned →
                           evaluateNeeded → prepareGroup (rows, palettes, GPU samples)
                                       ▼
                          device passes: GPU skeleton pass, skinning, draw
```

The frame loop (`runtime-frame.ts`) calls `presentation.apply` when a batch
arrives, then `characters.step`, then `renderer.frame` (which runs
`characters.prepare`). In a crowd (96 world rows or more, while the local
player stands still) `createCrowdCadence` (`native-cadence.ts`) paces the last
two: `characters.step` runs at about 60 Hz at most, and `characters.prepare`
spreads its planning and upload over separate frames. The frames between submit
the retained draws again. Everything above runs on the main thread.
The simulation worker owns movement, combat and every other simulation rule.
Presentation derives visual intent from what the worker publishes and never
writes simulation state.

## Three lanes

Every operation on the path falls into one of three lanes. The lane decides
when the operation may run and what it may skip.

| Lane | What it is | Runs | May it skip a frame? |
| --- | --- | --- | --- |
| Reliable events | Ordered lifecycle and combat facts: spawn, state, despawn, casts, hits, deaths, one-shot effects | Once per event, in journal order (`presentation.apply`, `prepareEvents`) | Never. A stale batch drops only cosmetic one-shots past `STALE_PRESENTATION_MS`; state is always applied. |
| State preparation | What an entity looks like and which motion it plays: appearance, animation state, movement-path measurement, attachment topology, batch membership | When its inputs change | Yes, as long as its stamp holds (below) |
| Display sampling | Where it is drawn at this instant: drawn pose, animation clocks, skeleton evaluation, instance transforms, particles | Every rendered frame, or on the native cadence | Pose evaluation only, through the crowd gate and the frame budget. Clocks and transforms never skip. |

### Reliable events

- `presentation.ts apply` checks the journal sequence (a gap throws), applies
  resets, travel, gameplay snapshots, entity lifecycle and HP results in
  order, and freezes the entity rows. An entity update keeps the objects of
  its unchanged parts (`foundation/world/record-identity.ts`), because later
  retention compares by identity.
- `prepareEvents` turns the frame's casts, hits and deaths into effects and
  action layers (`presentation-events.ts`, `presentation-actions.ts`,
  `effects/effects.ts`). An event is consumed exactly once. Mandatory
  transitions (an action entry, a death) reach the actor on the frame they
  arrive.

### State preparation

Each stage is retained on a stamp of exactly the inputs it reads
(`presentation-due.ts`). A stamp that compares equal means the stage is
skipped, and its last result is used again.

| Stage | Owner | Retained until |
| --- | --- | --- |
| Appearance (dress, model, dependencies, commits) | `actor-appearance.ts resolve` | Appearance stamp changes. Motion fields (`ENTITY_MOTION_FIELDS`) are not part of it. |
| Animation decision (clip, posture, layers) | `actor-motion.ts decide` | Motion stamp changes |
| Movement-path measurement | `actor-motion.ts` | `movementRevision` changes |
| Published actor record | `actor-advance.ts` | Record stamp changes; a steady actor is republished with only its clocks advanced |
| Attachment and mount chains | `foundation/animation/character-hierarchy.ts` | Topology changes (`hierarchyRebuilds` counts them) |
| Batch key per snapshot | renderer `batchKeys` | The snapshot is retired (WeakMap); the variant is rechecked each frame |
| Owned actor snapshot | `actor-snapshots.ts` | The producer republishes; a clock entry copies clocks (and pose) only |

### Display sampling

- `presentation-poses.ts resolveDrawnPoses` gives each mover its drawn pose for
  the frame's time.
- `actor-advance.ts` advances the animation clocks by the frame's animation
  delta. Clocks never skip, so a reduced evaluation cadence never changes
  animation speed.
- The renderer's `resolvePose` evaluates a skeleton when one is due:
  - Mandatory inputs (a cold evaluator, a new clip, an event layer, a
    protected actor, a bone rotator) always evaluate.
  - The native crowd gate (`pose-lod.ts`, 30 Hz for a throttled crowd,
    counted on native frames) holds the rest.
  - Under load the frame budget (`frame-work.ts`) defers optional poses.
- With a GPU skeleton pass, an evaluation is a GPU sample request
  (`gpu-pose-layers.ts`). The CPU builds only the chains that a socket, cloth
  or pick asks for (`animation-pose.ts materializeNode`).
- `stats().poseWork` counts held, deferred and forced poses and their age.

## Rules for new work

- Put an operation in its lane. An event goes through the journal. A
  stage of state preparation gets a stamp in `presentation-due.ts` that
  names every input it reads. Sampling must tolerate being called at any
  display rate.
- A retained result is keyed on what it reads, never on frame counts.
  Identity is a valid key only where the producer keeps identity for equal
  values (the world rows do, `record-identity.ts`).
- A producer that knows which fields changed says so through the publication
  contracts (`actor-clock.ts` clock entries). The consumer never infers it.
- Before adding work here, measure it with the presentation replay harness
  (`tools/perf/presentation/`, which checks every frame equal against main)
  and with `fps-bench --counts`.

## P0.2 status

| Checklist item | Where it stands |
| --- | --- |
| Document the dependency graph; classify operations | This document |
| Separate state transitions from time-dependent pose interpolation | State preparation and display sampling lanes above; `resolveDrawnPoses` samples, `decide` transitions |
| Preserve ordered lifecycle and combat-event processing | Journal sequence check in `presentation.apply`; events consumed once in `prepareEvents` |
| Reuse movement-path preparation until its revision changes | `movementRevision` in the motion input |
| Retain appearance and animation decisions until their inputs change | Appearance and motion stamps; walkers replay retains 94% of appearance resolves (#5642) |
| Extend the actor-snapshot and actor-clock contracts | Clock entries for moved steady actors (#5630) |
| Publish versioned, complete snapshots; prevent torn or stale reads | Frozen rows and the journal sequence; renderer snapshots are owned copies (#5628) |
| Keep local-player movement and camera responsive | The local mover is always mandatory and never deferred |
| Move suitable expensive computations to jobs or workers; bounded buffers; no render-thread waits | Superseded by the GPU-resident character scene below (owner decision 2026-12-06: no isolated functions in workers) |
| Benchmark snapshot processing and communication costs | `fps-bench`, the presentation replay harness, and `stats().poseWork` |

## GPU-resident character scene

Owner decision 2026-12-06: the renderer's character preparation
(`characters.prepare`) drops below 0.20 ms on the busy crowd by
separating scene updates from rendering, not by moving functions into
workers. A first worker slice (`actor-motion.ts` and `actor-advance.ts`)
measured 0.32 ms a frame in all, too little to pay for replicating its
inputs, so it was not built.

- **Scene updates** run when an input changes: actor admission and
  removal, equipment, animation transitions, effect lifecycle, batch
  membership.
- **Rendering** runs every display frame at its timestamp: the camera,
  GPU animation sampling, movement interpolation, sockets, particles,
  cloth and retained draw submission.

### What ran at render frequency on 2026-12-06

This is the measurement the design below started from. Since then the GPU
animation clock, placement from the actor table and the crowd cadence (all
described in this document) have landed, so measure again before you use these
numbers. Busy crowd, drag row (`fps-bench --at crowd --only drag --cpu`, 158 fps):
`characters.prepare` takes 2.12 ms of a 5.62 ms frame.

| Stage | ms/frame | Why it runs every frame |
| --- | --- | --- |
| `prepareGroup` | 0.96 | `batchPoseKey` is undefined whenever a row's `actor.time` changed, so every animated batch rebuilds its draws: `placeRows` (0.20) rewrites instance matrices from `actor.pose`, `drawRetainedParticles` (0.14), the palette streams' GPU sample requests (`gpuStream`, 0.10), `publishRows` (0.09), `groupFrame` (0.06) |
| `simulate` | 0.26 | Emitter holder placement (`transformFor`) for every emitting actor |
| `evaluateNeeded` | 0.28 | `poseFor` evaluates every visible pose's layers at the frame's seconds (`animation-pose.ts evaluate`, 0.11) and creates poses (0.07) |
| `plan` | 0.23 | The batch plan is rebuilt from the frame's actors: `retainBatches`, `admitEmitter`, `rowCost`, `retainedBytes` |
| `frameOf` | 0.10 | Frame actor sampling and hierarchy update |

The two inputs that make retained draws impossible are the per-frame
animation time (`actor.time`, `actor.layers`) and position (`actor.pose`).
Both are continuous functions of time between transitions.

### Design

- **Persistent batch membership.** The plan is kept across frames and
  changed only by admission, removal, model, equipment or visibility
  changes. An unchanged actor set does not replan.
- **GPU actor descriptors.** Each slot of the actor scene
  (`actor-scene.ts`, already stable and dirty-uploaded through
  `device/actor-table.ts`) gains its animation clocks and movement
  interpolation parameters: per layer the clip, the time at a reference
  timestamp, the rate and the weight ramp; for movement the start
  position, velocity and heading at a reference timestamp. The runtime
  writes a descriptor at a transition. The GPU evaluates time, weight and
  position at the render timestamp.
- **Retained draws.** With time and position out of the batch key, a
  batch rebuilds only when its descriptors' identities change; the draws,
  rows and palette requests of an unchanged batch are resubmitted as they
  stand.
- **The CPU keeps the logical clocks.** Sounds, animation events and
  gameplay read the runtime's own clocks (`actor-advance.ts`) at their own
  cadence; the descriptor only tells the GPU how to continue them.

Order of work: persistent batch membership, then actor descriptors for
animation clocks, then movement interpolation, then retained draws.

### Opaque placement from the actor table

An opaque, GPU-culled character draw takes its rows' world matrices from
the persistent actor records, not from a per-batch placement table:

- Membership registers the mapping. Each batch keeps its rows' actor
  slots (`character-draws.ts` `mapSlots`), a new array with a new
  revision only when a row's actor or placement changes. Each culled
  draw hands it to the cull pass (`mapActors`), which uploads it once a
  revision (`instance-cull.ts` `actors`).
- The cull pass places. Before it tests a row, it copies the row's
  actor's `ACTOR_WORLD` into the source row, which shadows read, and
  then into the compact row, which the main and mirror passes draw. A
  row whose actor has a socket job (`ACTOR_JOB`) keeps the matrix the
  socket pass scattered into it.
- No placement is submitted. `placeRows` returns before
  `placeInstances`, so the draw sends no per-draw parameter write, no
  table upload and no dispatch. Blended, fading and portrait draws keep
  the placement pass; their ordering is unchanged.

Busy crowd, drag row, current branch, per frame: queue writes 338 -> 65,
compute dispatches 349 -> 106, compute bind groups 348 -> 105, placement
rows 243 -> 0 (240 placed from the actor table).

### GPU animation clock

A layer's time and weight are lines in the render clock, not per-frame
values. A producer that knows how its layer continues publishes a
`LayerClock` beside it (`contracts/character.ts`): at presentation
seconds `at`, the time, its rate, the weight, its rate of change and the
clip end. Producers today: locomotion crossfades
(`locomotion-blend.ts`), action-schedule phases and installations
(`action-schedule.ts`) and the stall booth stand
(`presentation-auxiliary.ts`). Posture, one-shot layers, hit reactions,
pickups, presentation events and the dock preview publish no clock and
keep the per-frame path.

- **The pose compares lines, not times.** `animation-pose.ts` keeps a
  layer while its new clock lies on the old line (`sameLine`, 1e-6). A
  GPU-owned pose (GPU bones, GPU-sampled, not refused) that stays on its
  lines advances its resolved times for the CPU readers without a new
  revision (`advanceClocked`) and abandons its CPU skeleton, so no palette
  stream prepares and no sample is requested.
- **The GPU holds the sample.** `device/skeletal-samples.ts` writes a
  clocked sample once into a held row: per layer its time and weight at
  the epoch, their rates, the clip end and the loop period. The held rows
  dispatch every frame. `animation-shader.ts` reads one 16-byte uniform,
  the seconds since the epoch, and computes
  `time = clamp(time0 + rate * clock, 0, end)` (wrapped by the period for
  a loop) and `weight = clamp(w0 + weightRate * clock, 0, 1)`.
- **Precision.** The clock is seconds since an epoch that moves every
  512 s; moving it rebases every held row on the CPU, so a float32 time
  never carries hours of session.
- **The CPU keeps the logical clocks.** Events, sounds and gameplay read
  the runtime's own times; the clock only tells the GPU how to continue
  them. Without GPU bones (`deferPoses` false: headless, CPU palettes) no
  clock is live and evaluation is unchanged.

Busy crowd, drag row, at an equal load (104 candidates, 35 effect
actors): pose evaluations 97.7 -> 69.0 a frame, 168 fps (170 before).
Clocked lines hold: fewer than one clocked pose a frame leaves its line.
The evaluations left are effect-program actors (`.efp` emitters: the
rare-monster aura and a looping buff, 63 a frame), whose time the
effect lifecycle publishes unclocked. `evaluateNeeded` is still 0.30 ms:
`evaluate` itself is 0.12 ms; the rest is the per-actor visit
(`poseFor`, `resolvePose`, `takeMissing`, `setBoneRotation`) for every
actor every frame. Reaching 0.05 ms needs the renderer to visit only
actors whose descriptor changed (a scene that is told of changes),
which is the persistent membership step, not more clock producers.
