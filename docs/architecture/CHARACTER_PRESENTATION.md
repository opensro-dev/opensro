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
                           planBatches → simulateEmitters → recordVisible → retireUnplanned →
                           evaluateNeededPoses → prepareGroup (rows, palettes, GPU samples)
                                       ▼
                          device passes: GPU skeleton pass, skinning, draw
```

`runtime.ts` calls `presentation.apply` when a batch arrives,
`characters.step` once per rendered frame, and `renderer.frame` (which runs
`characters.prepare`) right after. Everything above runs on the main thread.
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
| Move suitable expensive computations to jobs or workers; bounded buffers; no render-thread waits | Open: fullplan P1.4 (job system) |
| Benchmark snapshot processing and communication costs | `fps-bench`, the presentation replay harness, and `stats().poseWork` |
