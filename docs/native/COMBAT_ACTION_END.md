# How a skill action ends (v1.150 client, v1.188 server)

This note records how the original game ends an ordinary skill action. It
corrects an earlier reading of the client.

Tags: **VERIFIED** means read in the disassembly or the static data.
**INFERRED** means it follows from the code without every link read.

## Server (SR_GameServer v1.188)

- **VERIFIED.** B071 mode 2 is never sent at the normal end of an action.
  It is sent only in these cases:
  - a cancellation (`0x586770..0x586779`, err 0);
  - a failed target validation at the end of casting (`0x586d4d`);
  - a failed target selection (`0x586e78`);
  - projectile and persistent failures.
- **VERIFIED.** The normal end is the actor timeout, which publishes B074 [2].

## Client (SRO_Client v1.150)

### Where the clips go

- **VERIFIED.** `ParseSkillLightRecord` (loop `91DED1..91DF35`) reads six
  comma lists in column order: AniReady, AniWait, AniShot, Act R, Act W and
  Act S. List n has its count at record `+0x08+n` and its ids from
  `+0x0E+n*8`.
- **VERIFIED.** `SkillEffectObj_Init` (`8E06E0`) fills the deco's clip slots:
  - AniReady goes to `+0x134`;
  - AniWait goes to `+0x138` (the hold clip);
  - AniShot goes to `+0x13C`.
- **VERIFIED.** `AdvanceMotionStage` (`8DF480`) with `BeginStageCommands`
  (`8DF430`) skips empty stages by recursion. Stage 1 never plays a clip.
  A skill with only AniShot therefore plays `+0x13C`, and its hit keys and
  its kind-100 event come from that track (`+0x14C`).
- **VERIFIED.** Real records with AniShot only and nothing in Ready or Wait:
  - `SKILL_PUNCH`: `ANI_ATTACK1..4`;
  - `SKILL_CH_SPEAR_CHAIN_E` (3214..3324): `ANI_SKILL_23`;
  - `SKILL_CH_SPEAR_STUN_D` (19134/19143): `ANI_SKILL_28`.

### Correction

The earlier reading said that an ordinary cast plays the stage-0 clip
`+0x134`, so that B505 mode 2 never stops it. That reading was **wrong**.

- An ordinary cast plays the AniShot clip `+0x13C`.
- `RequestCancellation` (`8DCF40`) stops that clip through `vfunc+0xB4(+0x13C, 200)`.
  The call chain is `CICharactor_PlayMotion` `85EE60` → `CRTAniMixer_StopOneShotTrack` `ADD3E0`
  → `CRTAniOneShot_BeginFadeOut` `ADF370`.
- **VERIFIED.** A native B505 mode 2 therefore fades the main clip over
  200 / rate² ms.

The animation cut came from the port's server, not from its client. The
server sent mode 2 at the end of every action. The original server does
not, and the clip runs to its last frame while server moves (B738) already
carry the body.

### How the deco ends on its own

- **VERIFIED.** The kind-100 event of the last stage's clip goes to
  `CICharactor_OnSkillMotionAnimEvent` (`8E60C0`) and then `AdvanceMotionStage`.
  With no stage left, `LeaveActionState(2)` runs.
- **VERIFIED.** The exit callback `ExitCastState` (`8E6120`) then calls the
  deco's own `RequestCancellation`. Pending results flush, the attached
  effects go out (`8DC030`) and the token unregisters (`8E2B80`).
- **VERIFIED.** A mode 2 that arrives after that point finds no token
  (`SkillInstanceRegistry_Find` `8E2BC0`) and is skipped.

### Chains

- **VERIFIED.** A stage's B245 does not create a deco or a clip.
  - `HandlePacketB245` (`776830`) maps the stage to the chain root with
    `SkillCast_GetDistinctLinkedSkillId` (`7754B0`, ext `+0x260`, set by
    `LinkChainRoots` `7E9170` and `PropagateChainRoot` `7E5CC0`).
  - It finds the caster's live root deco (`FindAttachedSkillDecoById` `85CB60`).
  - Only the stage's results are appended (`ReadResultBatch` `8E0190`).
- So the root's one clip carries every stage's swings: `ANI_SKILL_23` lasts
  about 5.2 s.
- **VERIFIED.** When the target dies and the server stops issuing stages,
  nothing stops the clip:
  - the B2CD handler (`75BAA0`) only writes interface fields;
  - the target's death only calls `SetMotionState(1)` on the target (`8DB770`).
- The remaining swings play in the air until the clip's last frame and its
  200 ms tail.
- **VERIFIED.** A hit key with no result spawns no damage effect:
  - `AdvanceStageCommand` (`8DF0D0`) passes an empty slot, and
    `SpawnResultStageDamageEffects` loops over zero items;
  - the swing sound (`8DEF31`), the caster's trails and the camera-shake
    flags (`8DEF5F..8DEFD6`) still run.

### A new skill takes over

- **VERIFIED.** `SetMotionState(2)` leaves mask `0x0A04`, which includes bit 2.
- The old deco's `ExitCastState` then runs `RequestCancellation`: its unplayed
  results flush and its `+0x13C` clip fades over 200 ms.

### Movement

- **VERIFIED.** `CanPerformLocomotion` (`877240`) refuses while
  `(+0x644 & 0x2476) != 0`. A ground click is therefore stored and sent
  only once state 2 ends, at the clip's end.
- **VERIFIED.** A server move (B738, `HandleMovementAckB738` `776200`)
  applies at once and does not leave state 2: the leave mask of state 9 is
  `0x21A0`. The body moves under the playing clip.

## Port

- **Server.** `queueSkillCastClose` marks the close `normalEnd`. The bracket
  retires on time and nothing is published (`skillfinalize.go`).
- **Client.** The character presentation reports when each server cast's
  last clip ends, or when another clip took its caster. The simulation
  retires the cast at that time, as `8E60C0` → `8DCF40` does, and the
  action lock follows the same end (`cast-motion-end.ts`).
- **Port-only bounds.** A cast nobody draws ends at its authored action
  window plus 1 s. A drawn cast whose report never comes ends at the window
  plus 10 s.
