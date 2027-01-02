/*
===========================================================================

activeeffect.go - installing and retiring character effects and modifiers

The registry owns instance lifetime, parameter contributions and durable job
checkpoints. Installation and retirement publish from that same state.

===========================================================================
*/

package action

import (
	"sync/atomic"

	log "github.com/sirupsen/logrus"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/combat"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/statuseffect"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/paramkeeper"
	"opensro.online/server/internal/game/world/simulation"
)

// Process-wide identity prevents an effect retired in an earlier runtime or
// actor lifetime from clearing a newer application with a reused wire token.
var bodyEffectSequence atomic.Uint64

/*
==================
retireBodyEffectsOnDeath

Called by the fatal-HP mutation, before life-state publication. The registry
removes these applications now, so a subsequent expiry cannot retire them
again or clear a reused token's new status.
==================
*/
func (rt *Runtime) retireBodyEffectsOnDeath(division string, c *enterworld.Character) []wire.Frame {
	var frames []wire.Frame
	if c.BerserkUntilMs != 0 || c.NativeBodyStatus == 1 {
		c.BerserkUntilMs = 0
		rt.berserkActors.Delete(simulation.WorldKey(division, c.Name))
		if c.NativeBodyStatus == 1 && c.TransitionBodyStatus(domain.BodyStatusTransition{}) {
			frames = append(frames, bodyStatusFrame(enterworld.ObjectIDForCharacter(c), 0))
		}
		frames = append(frames, rt.refreshMovementEffects(division, c, rt.Now().UnixMilli())...)
	}
	ended := rt.effects.RetireBodyStatusesOnDeath(division, c.Name)
	if len(ended) == 0 {
		return frames
	}
	tokens := make([]uint32, 0, len(ended))
	for _, effect := range ended {
		if effect.BodyStatusOwner != 0 && c.TransitionBodyStatus(domain.BodyStatusTransition{RetireOwner: effect.BodyStatusOwner}) {
			frames = append(frames, bodyStatusFrame(enterworld.ObjectIDForCharacter(c), 0))
		}
		tokens = append(tokens, effect.InstanceToken)
	}
	clearTransform(c, ended)
	frames = append(frames, rt.refreshMovementEffects(division, c, rt.Now().UnixMilli())...)
	payload, err := (wire.EndedEffectInstances{InstanceTokens: tokens}).Encode()
	if err == nil {
		frames = append(frames, wire.Frame{Opcode: wire.OpEndedEffectInstances, Payload: payload})
	}
	return frames
}

/*
==================
ApplyCharacterEffect

ApplyCharacterEffect is the checked producer boundary for server gameplay
systems that create a persistent character effect. The skill table owns
canonical group identity and the `nbuf` non-forced-stop protection; callers
may only supply the live source-descriptor override proven in the reference
server's effect stop request.
==================
*/
func (rt *Runtime) ApplyCharacterEffect(
	divisionID, characterName string,
	skillID, instanceToken uint32,
	state statuseffect.State,
	sourceDescriptorAllowsVoluntaryStop bool,
) bool {
	return rt.ApplyCharacterEffectPresentation(divisionID, characterName, skillID, instanceToken, state, sourceDescriptorAllowsVoluntaryStop, EffectPresentation{Phase: 2}, rt.Now().UnixMilli())
}

/*
================
EffectPresentation

Presentation is distinct from registry lifecycle state. The native broadcast
serializes +20/+24, while state eligibility comes from +0c.
================
*/
type EffectPresentation struct {
	ForcedTargetGID uint32
	Phase           uint8
	Rider           uint32
	// TransformRefObjID is the RefObj an msch 1 cast carries (context
	// +0x20, set by the indirect skill start from a monster mask), or the model
	// of the player an msch 2 Duplicate copies, with that player's record
	// byte and worn slots.
	TransformRefObjID  uint32
	TransformShape     uint8
	TransformEquipment [9]uint32
	// DefenseAddend is a recipient context's +0x34/+0x38: the
	// caster's getv HLBP or HLSM value, added to defp's physical/magical.
	DefenseAddend [2]uint32
	// AuraParent is the caster instance token a party aura's child joins
	// under (skillparty.go joinAura); zero for any other application.
	AuraParent uint32
	// Native context +0x6C links both area instances to their source
	// caster, including the caster's own instance.
	AreaSourceGID  uint32
	AreaSourceName string
}

/*
================
ApplyCharacterEffectPresentation

Validate the live recipient before entering its single effect mutation door.
================
*/
func (rt *Runtime) ApplyCharacterEffectPresentation(divisionID, characterName string, skillID, instanceToken uint32, state statuseffect.State, canStop bool, presentation EffectPresentation, nowMs int64) bool {
	if rt == nil || rt.effects == nil || rt.deps == nil {
		return false
	}
	unlock := rt.lockDivision(divisionID)
	defer unlock()

	character := rt.findCharacter(divisionID, characterName)
	snapshot := rt.characterSnapshot(divisionID, character)
	if snapshot == nil || snapshot.DeletePending {
		return false
	}
	skills := rt.deps.SkillData()
	if skills == nil {
		return false
	}
	row, known := skills.SkillByID(skillID)
	if !known || row.Group == 0 {
		return false
	}
	if row.BodyStatus.Present && (!row.BodyStatus.Supported ||
		(row.BodyStatus.Value != 6 && row.BodyStatus.Value != 7) ||
		!enterworld.CharacterAlive(snapshot)) {
		return false
	}

	var frames []wire.Frame
	if !rt.deps.Update(character, "apply-character-effect", func() bool {
		var ok bool
		frames, ok = rt.commitCharacterEffect(divisionID, character, row, instanceToken, state, canStop, presentation, nowMs)
		return ok
	}) {
		return false
	}
	// Ordered enqueue under the division operation lock: no teardown can
	// overtake application. Hub delivery callbacks enqueue and never reenter.
	if rt.PushCharacterFrames != nil {
		rt.PushCharacterFrames(divisionID, snapshot.Name, frames)
	}
	if rt.PushDivisionPeerFrames != nil {
		rt.PushDivisionPeerFrames(divisionID, snapshot.Name, frames)
	}
	return true
}

/*
================
commitCharacterEffect

Caller holds the division and character update doors. Item use and direct
skills commit through this same effect owner, without nested transactions.
================
*/
func (rt *Runtime) commitCharacterEffect(divisionID string, character *enterworld.Character, row enterworld.SkillRow, instanceToken uint32, state statuseffect.State, canStop bool, presentation EffectPresentation, nowMs int64) ([]wire.Frame, bool) {
	return rt.commitCharacterEffectWithCheckpoint(divisionID, character, row, instanceToken, state, canStop, presentation, nowMs, true)
}

/*
================
commitCharacterEffectWithCheckpoint

Restoring a batch commits its durable records once, after every installation.
An individual installation must not overwrite the jobs still being restored.

Every frame is about the wearer, so each names the wearer as its audience: a
result published around the caster still reaches the wearer and the sessions
that see them. A wearer who did not see the caster yet missed the end of the
effect this one replaced, and kept its icon for good.
================
*/
func (rt *Runtime) commitCharacterEffectWithCheckpoint(divisionID string, character *enterworld.Character, row enterworld.SkillRow, instanceToken uint32, state statuseffect.State, canStop bool, presentation EffectPresentation, nowMs int64, checkpoint bool) ([]wire.Frame, bool) {
	persistent := row.TimedJobExecutable()
	if row.Group == 0 {
		return nil, false
	}
	move := row.MovementModifier
	if move.Present && (!move.Supported || !move.Persistent && !enterworld.CharacterAlive(character)) {
		return nil, false
	}
	wirePhase := presentation.Phase
	if !row.SpawnStatus {
		// The reference server omits context mode for ordinary unlinked effects;
		// client 776450 defaults the absent byte to 2. The authority retains
		// mode 1 for self applications, including its replacement semantics.
		wirePhase = 2
	}
	payload, err := (wire.AttachedEffect{GID: enterworld.ObjectIDForCharacter(character), SkillID: row.ID, InstanceToken: instanceToken, Phase: wirePhase, Rider: presentation.Rider}).Encode(wire.AttachedEffectLayout{Status: row.SpawnStatus, Rider: row.EffectRider})
	if err != nil || nowMs < 0 {
		return nil, false
	}
	var expires int64
	if row.EffectDurationPresent || row.EffectDurationMs != 0 {
		// Native adds the authored duration and context rider as a uint32.
		duration := int64(row.EffectDurationMs + presentation.Rider)
		if persistent {
			duration = duration / 1000 * 1000
		} // natively, timed jobs store seconds.
		if duration <= 0 && persistent {
			return nil, false
		}
		expires = nowMs + duration
		if expires < nowMs {
			return nil, false
		}
	}
	var bodyOwner uint64
	if row.BodyStatus.Present {
		bodyOwner = bodyEffectSequence.Add(1)
	}
	effect := statuseffect.Effect{
		DamageToMP:        row.TimedEffect.Pinned && row.TimedEffect.DamageToMP,
		DamageToMPPercent: row.TimedEffect.DamageToMPPercent,
		ForcedTargetGID:   presentation.ForcedTargetGID,
		OwnerGID:          enterworld.ObjectIDForCharacter(character),
		BodyStatusOwner:   bodyOwner,
		DurationPresent:   row.EffectDurationPresent || row.EffectDurationMs != 0,
		StartedAtMs:       nowMs,
		Imbue:             row.Imbue.Pinned,
		Persistent:        persistent,
		DeathProtected:    row.ReplacementPinned && row.Replacement.Cbuf,
		DivisionID:        divisionID,
		CharacterName:     character.Name,
		SkillID:           row.ID,
		SkillGroup:        row.Group,
		InstanceToken:     instanceToken,
		State:             state,
		Phase:             presentation.Phase, Rider: presentation.Rider, ExpiresAtMs: expires,
		ClientCancelable: !row.VoluntaryCancelBlocked || canStop,
		AuraParentToken:  presentation.AuraParent,
		AreaSourceGID:    presentation.AreaSourceGID,
		AreaSourceName:   presentation.AreaSourceName,
	}
	if row.ReplacementPinned && row.Replacement.Activity != 0 && presentation.Phase == 1 {
		effect.EventCancelMask = row.Replacement.EventCancelMask
	}
	if hide := row.Concealment; hide.Pinned && hide.Hide {
		// Natively the recipient's own STSP answers the hide's cut.
		effect.HidePenaltyPercent = hide.SpeedPercent
		if hide.SpeedBonus {
			stats, _, err := rt.playerCombatStats(divisionID, character)
			if err != nil {
				return nil, false
			}
			effect.HideBonusPercent = stats.SkillParameters[enterworld.ParameterStealthSpeed]
		}
	}
	word := transformWord(row)
	if word != 0 {
		// msch 1 and 2 apply the RefObj or player their
		// context names.
		if presentation.TransformRefObjID == 0 {
			return nil, false
		}
		effect.TransformRefObjID = presentation.TransformRefObjID
	}
	var statusFrames []wire.Frame
	// The reference server installs every block the row carries in one pass.
	writes := buffModifierWrites(row.BuffModifiers, itemProgramWritesAccuracy(row.TimedEffect))
	itemWrites, err := rt.timedItemModifierWrites(divisionID, character, row.TimedEffect)
	if err != nil {
		return nil, false
	}
	writes = append(writes, itemWrites...)
	if row.TimedEffect.Pinned {
		writes = append(writes, combat.AttributeEffectWrites(row.TimedEffect.Attributes)...)
	}
	if row.HostileDebuff.Pinned {
		// Vital Spot's terd or thrd, negated, on the flat channel.
		writes = append(writes, combat.HostileDebuffWrites(row.HostileDebuff.Evasion, row.HostileDebuff.HitRate)...)
	}
	if row.TimedEffect.Pinned && row.TimedEffect.Block.Present {
		writes = append(writes, combat.BlockRateWrites(row.TimedEffect.Block.Mask, row.TimedEffect.Block.Value)...)
	}
	if row.TimedEffect.Pinned && row.TimedEffect.IgnoreDefense != 0 {
		// msid: Monster Defence Ignore (the Devil's Spirit, SRO_NASRUN).
		writes = append(writes, combat.IgnoreDefenseWrites(row.TimedEffect.IgnoreDefense)...)
	}
	if row.TimedEffect.Pinned && row.TimedEffect.Reat.Mask != 0 {
		// A buff's reat, as a resistance passive's.
		writes = append(writes, combat.StatusReductionWrites(row.TimedEffect.Reat)...)
	}
	if row.TimedEffect.Pinned && row.TimedEffect.Bgra.Mask != 0 {
		// Fire Shield's element resistances.
		writes = append(writes, combat.ElementResistanceWrites(row.TimedEffect.Bgra)...)
	}
	if row.TimedEffect.Pinned && row.TimedEffect.ShieldAttack.Present {
		// No intact shield in socket 7, no trade (reqi already
		// refused the cast without one).
		if pd, ok := combat.ShieldPhysicalDefense(character, rt.statCatalogs().Items); ok {
			writes = append(writes, combat.ShieldAttackWrites(row.TimedEffect.ShieldAttack, pd)...)
		}
	}
	if row.TimedEffect.Pinned && row.TimedEffect.Defense {
		stats, _, err := rt.playerCombatStats(divisionID, character)
		if err != nil {
			return nil, false
		}
		d := row.TimedEffect
		defense, err := combat.DefenseEffectWrites(combat.DefenseModifierInput{
			Physical: d.Physical + presentation.DefenseAddend[0], Magical: d.Magical + presentation.DefenseAddend[1], CapPercent: d.CapPercent,
			CurrentPhysical: float32(stats.PhysicalDefense), CurrentMagical: float32(stats.MagicalDefense),
		})
		if err != nil {
			return nil, false
		}
		writes = append(writes, defense...)
	}
	if len(writes) > 0 {
		if effect.Modifiers, err = statuseffect.NewModifiers(writes); err != nil {
			return nil, false
		}
	}
	// An area link at +6C does not
	// change the ordinary state words; the source-link branch is +68/LNKS.
	// Durable jobs restore both words; recipients have mode-specific words.
	unlinked := !row.Replacement.Lnks && !row.Replacement.Efr2
	area := effect.AreaSourceGID != 0 && !row.Replacement.Lnks
	producer := row.MovementModifier.Supported || row.BodyStatus.Supported || row.Imbue.Pinned || row.TimedEffect.Pinned || row.Recovery.HealOverTimePinned
	if row.ReplacementPinned && (effect.Persistent || area || unlinked && producer) {
		effect.InstalledStates, effect.RetirementStates = statuseffect.UnlinkedStateOperations(row.Replacement, presentation.Phase, effect.Persistent)
	}
	apply := func() bool {
		if character.DeletePending || row.BodyStatus.Present && (character.NativeBodyStatus == 1 || !enterworld.CharacterAlive(character)) {
			return false
		}
		previous := rt.effects.Snapshot(divisionID, character.Name)
		if row.MovementModifier.Present {
			effect.Movement = true
			effect.MovementPercent = row.MovementModifier.Percent
			effect.MovementKind = row.MovementModifier.Kind
		}
		if effect.Persistent {
			for _, job := range character.TimedSkillJobs {
				if job.SkillID == row.ID && job.Token != instanceToken {
					return false
				}
			}
		}
		ended, installed := rt.effects.ApplyAfterRetirement(effect)
		if !installed {
			return false
		}
		retired, _ := rt.finishCharacterEffectRetirement(divisionID, character, ended, nowMs)
		statusFrames = append(statusFrames, retired...)
		if len(ended) != 0 {
			tokens := make([]uint32, len(ended))
			for i, old := range ended {
				tokens[i] = old.InstanceToken
			}
			payload, err := (wire.EndedEffectInstances{InstanceTokens: tokens}).Encode()
			if err == nil {
				statusFrames = append(statusFrames, wire.Frame{Opcode: wire.OpEndedEffectInstances, Payload: payload})
			}
		}
		if bodyOwner == 0 {
			for _, old := range previous {
				sameInstance := old.SkillGroup == row.Group && old.InstanceToken == instanceToken
				if !sameInstance || old.BodyStatusOwner == 0 {
					continue
				}
				if character.TransitionBodyStatus(domain.BodyStatusTransition{RetireOwner: old.BodyStatusOwner}) {
					statusFrames = append(statusFrames, bodyStatusFrame(enterworld.ObjectIDForCharacter(character), 0))
				}
			}
		}
		if bodyOwner != 0 && character.TransitionBodyStatus(domain.BodyStatusTransition{Value: row.BodyStatus.Value, Owner: bodyOwner}) {
			statusFrames = append(statusFrames, bodyStatusFrame(enterworld.ObjectIDForCharacter(character), row.BodyStatus.Value))
		}
		if effect.Persistent && checkpoint {
			rt.checkpointSkillJobs(character, rt.effects.Snapshot(divisionID, character.Name), nowMs)
		}
		// A monster mask always refills the block; a Duplicate only an empty one.
		if effect.TransformRefObjID != 0 && (word == 1 || character.TransformMode == 0) {
			// A Duplicate copies another player's worn items, which neither
			// the caster nor a viewer need hold (peer_references.go).
			statusFrames = append(statusFrames, rt.itemReferencesByID(presentation.TransformEquipment[:])...)
			statusFrames = append(statusFrames, applyTransform(character, word, presentation))
		}
		statusFrames = append(statusFrames, rt.refreshMovementEffects(divisionID, character, nowMs)...)
		return true
	}
	if !apply() {
		return nil, false
	}
	statusFrames = append(statusFrames, wire.Frame{Opcode: wire.OpAttachedEffect, Payload: payload})
	return framesObservedBy(enterworld.ObjectIDForCharacter(character), character.Name, statusFrames), true
}

/*
================
finishCharacterEffectRetirement

Finish registry retirement under the existing character transaction. Both
the regular tick and replacement installation use the same cleanup; callers
own private stat publication and the counted ended-instance packet.
================
*/
func (rt *Runtime) finishCharacterEffectRetirement(division string, c *enterworld.Character, ended []statuseffect.Effect, nowMs int64) ([]wire.Frame, bool) {
	if len(ended) == 0 {
		return nil, false
	}
	changed := rt.retireSkillJobs(c, ended)
	var frames []wire.Frame
	for _, effect := range ended {
		if effect.BodyStatusOwner != 0 && c.TransitionBodyStatus(domain.BodyStatusTransition{RetireOwner: effect.BodyStatusOwner}) {
			frames = append(frames, bodyStatusFrame(enterworld.ObjectIDForCharacter(c), 0))
			changed = true
		}
	}
	changed = clearTransform(c, ended) || changed
	frames = append(frames, rt.refreshMovementEffects(division, c, nowMs)...)
	return frames, changed || len(frames) != 0
}

/*
==================
drainStoppedCharacterEffects

drainStoppedCharacterEffects owns the second half of the stop lifecycle.
One packet is kept per character batch (as in retail); coalescing may place
several packets in one division push without merging their instance lists.
==================
*/
func (rt *Runtime) drainStoppedCharacterEffects() []simulation.DivisionFrames {
	if rt == nil || rt.effects == nil {
		return nil
	}
	// Nothing queued: skip the maintenance barrier (#1820). An owner queued
	// after this check drains next tick, as one queued after a drain does.
	if !rt.effects.HasStopRequested() {
		return nil
	}
	// Drain, conditional restoration and ordered enqueue are one action-owner
	// transaction across divisions. No replacement can overtake retirement.
	rt.maintenance.Lock()
	defer rt.maintenance.Unlock()
	var out []simulation.DivisionFrames
	for _, batch := range rt.effects.DrainStopRequested() {
		var statusFrames []wire.Frame
		var sourceGID uint32
		if c := rt.findCharacter(batch.DivisionID, batch.CharacterName); c != nil {
			sourceGID = enterworld.ObjectIDForCharacter(c)
			rt.deps.UpdateDeferred(c, "retire-character-effect", func() bool {
				var changed bool
				statusFrames, changed = rt.finishCharacterEffectRetirement(batch.DivisionID, c, batch.Effects, rt.Now().UnixMilli())
				return changed
			})
			// The reference server removes instance-owned contributions before calling the
			// player's private 303D stat publisher. Never broadcast these stats.
			changedParameters := false
			for _, effect := range batch.Effects {
				changedParameters = changedParameters || effect.Modifiers.HasWrites()
			}
			if changedParameters {
				var drop []wire.Frame
				rt.deps.UpdateDeferred(c, "clamp-gauge-after-effect", func() bool {
					hp, mp := rt.clampStoredGaugeToKeeper(batch.DivisionID, c)
					drop = rt.gaugeDropFrames(batch.DivisionID, c, hp, mp, false)
					return hp || mp
				})
				stats, err := rt.PlayerBaseStats(batch.DivisionID, c)
				if err != nil {
					log.WithError(err).WithFields(log.Fields{"division": batch.DivisionID, "character": c.Name}).Error("effect retirement stat projection failed")
				} else {
					frames := append([]wire.Frame{{Opcode: wire.OpBaseStats, Payload: stats.Encode()}}, drop...)
					if rt.PushCharacterFrames != nil {
						rt.PushCharacterFrames(batch.DivisionID, c.Name, frames)
					} else {
						converted := make([]simulation.Frame, 0, len(frames))
						for _, frame := range frames {
							converted = append(converted, simulation.Frame{Opcode: frame.Opcode, Payload: frame.Payload})
						}
						out = append(out, simulation.DivisionFrames{DivisionID: batch.DivisionID, OnlyCharacterID: c.ID, Frames: converted})
					}
				}
			}
		}
		// Apply enforces the same u8 ownership bound as the native retirement
		// vector, so every committed row remains serializable at teardown.
		if len(batch.Effects) == 0 || len(batch.Effects) > statuseffect.MaxAttachedEffectsPerCharacter {
			continue
		}
		tokens := make([]uint32, len(batch.Effects))
		for index, effect := range batch.Effects {
			tokens[index] = effect.InstanceToken
		}
		payload, err := (wire.EndedEffectInstances{InstanceTokens: tokens}).Encode()
		if err != nil {
			continue
		}
		if rt.PushCharacterFrames != nil && rt.PushDivisionPeerFrames != nil {
			// Production enqueue occurs before releasing maintenance ownership.
			// Even an obsolete status owner must enqueue its ended-token packet
			// here: that wire token may be reused immediately after retirement.
			statusFrames = append(statusFrames, wire.Frame{Opcode: wire.OpEndedEffectInstances, Payload: payload})
			rt.publishBodyStatus(batch.DivisionID, batch.CharacterName, statusFrames)
			continue
		}
		if sourceGID == 0 {
			// The reference server's nearby broadcast publishes from the actor
			// object; a character absent from the division has no origin to route.
			continue
		}
		var frames []simulation.Frame
		for _, frame := range statusFrames {
			frames = append(frames, simulation.Frame{Opcode: frame.Opcode, Payload: frame.Payload, Current: frame.Current, OnceKey: frame.OnceKey, Scope: frame.Scope})
		}
		frames = append(frames, simulation.Frame{Opcode: wire.OpEndedEffectInstances, Payload: payload})
		out = append(out, simulation.DivisionFrames{
			DivisionID: batch.DivisionID,
			SourceGID:  sourceGID,
			Frames:     frames,
		})
	}
	return out
}

/*
================
EntrySkills

The wire and JSON bootstrap consume this registry snapshot without recreating
effects or extending their remaining lifetimes.
================
*/
func (rt *Runtime) EntrySkills(divisionID, characterName string) []enterworld.EntrySkill {
	return rt.entrySkillsAt(divisionID, characterName, rt.Now().UnixMilli())
}

/*
================
entrySkillsAt

Project only live recipient-owned effects at the supplied world instant.
================
*/
func (rt *Runtime) entrySkillsAt(divisionID, characterName string, nowMs int64) []enterworld.EntrySkill {
	if rt == nil || rt.deps == nil || rt.effects == nil || rt.deps.SkillData() == nil {
		return nil
	}
	rows := rt.effects.Snapshot(divisionID, characterName)
	out, _, _ := rt.projectEntrySkills(rows, nowMs)
	return out
}

/*
================
projectEntrySkills

The spawn projection of one registry view at one instant, in one
pass: the entry rows, the view row each entry row came from, and
whether each view row was live. EntrySkills and SpawnEntrySkills
share this pass so the entry bootstrap and the tick can never
disagree on the projection's shape.
================
*/
func (rt *Runtime) projectEntrySkills(rows []statuseffect.Effect, nowMs int64) ([]enterworld.EntrySkill, []int, []bool) {
	out := make([]enterworld.EntrySkill, 0, len(rows))
	sourceIndex := make([]int, 0, len(rows))
	live := make([]bool, len(rows))
	for i, effect := range rows {
		live[i] = !effect.Expired(nowMs)
		// Natively the buff list omits source-phase linked rows from ordinary spawn effects;
		// they use the private B5ED relationship presentation instead.
		if (effect.LinkToken != 0 || effect.SourceTargetGID != 0) && effect.Phase == 1 {
			continue
		}
		if effect.StopRequested || !live[i] {
			continue
		}
		ref, ok := rt.deps.SkillData().SkillByID(effect.SkillID)
		if !ok {
			continue
		}
		row := enterworld.EntrySkill{ID: effect.SkillID, Status: effect.Phase, HasStatus: ref.SpawnStatus}
		if !row.HasStatus {
			row.Status = 2
		}
		if ref.SpawnToken {
			token := effect.InstanceToken
			remaining := effect.RemainingMs(nowMs)
			row.Token = &token
			row.Remaining = &remaining
		}
		out = append(out, row)
		sourceIndex = append(sourceIndex, i)
	}
	return out, sourceIndex, live
}

/*
================
entrySpawnOwner

The cache key: the caller-supplied division and character name as a
pair, so a lookup builds no joined string per tick.
================
*/
type entrySpawnOwner struct {
	divisionID    string
	characterName string
}

/*
================
entrySpawnProjection

One owner's cached spawn projection (SpawnEntrySkills): the registry
view it was built from (a published view is never edited, so holding
its header is safe), each view row's liveness at build time, and for
each projected row the view row it came from, so a later call can
refresh the remaining times in place instead of rebuilding.
================
*/
type entrySpawnProjection struct {
	source      []statuseffect.Effect
	live        []bool
	sourceIndex []int
	out         []enterworld.EntrySkill
	builtAtMs   int64
}

/*
================
SpawnEntrySkills

The tick's spawn projection: the same rows EntrySkills builds, kept
per owner and handed out again while the owner's registry view and
every row's liveness are unchanged, with the remaining times
refreshed in place. The peer-appearance tick calls this once per
session per tick; rebuilding the projection each time allocated a
fresh slice plus two boxed values per token row for a check that
almost always finds nothing changed (#2030).

The returned slice is SHARED: the caller reads it promptly, never
retains it past the tick and never mutates it. The entry bootstrap
must not use this - EntrySkills still builds it a fresh projection,
because the bootstrap retains its rows while it encodes.
================
*/
func (rt *Runtime) SpawnEntrySkills(divisionID, characterName string) []enterworld.EntrySkill {
	if rt == nil {
		return nil
	}
	return rt.spawnEntrySkillsAt(divisionID, characterName, rt.Now().UnixMilli())
}

/*
================
spawnEntrySkillsAt

SpawnEntrySkills at a supplied world instant (the deterministic
clock the projection tests drive).
================
*/
func (rt *Runtime) spawnEntrySkillsAt(divisionID, characterName string, nowMs int64) []enterworld.EntrySkill {
	if rt == nil || rt.deps == nil || rt.effects == nil || rt.deps.SkillData() == nil {
		return nil
	}
	key := entrySpawnOwner{divisionID: divisionID, characterName: characterName}
	rt.entrySpawnMu.Lock()
	defer rt.entrySpawnMu.Unlock()
	if cached := rt.entrySpawnCache[key]; cached != nil && rt.entrySpawnStands(key, cached, nowMs) {
		return rt.withPetrifySpawnSkill(divisionID, characterName, nowMs, cached.out)
	}
	rows := rt.effects.Snapshot(divisionID, characterName)
	if len(rows) == 0 {
		out, _, _ := rt.projectEntrySkills(rows, nowMs)
		return rt.withPetrifySpawnSkill(divisionID, characterName, nowMs, out)
	}
	out, sourceIndex, live := rt.projectEntrySkills(rows, nowMs)
	if rt.entrySpawnCache == nil {
		rt.entrySpawnCache = make(map[entrySpawnOwner]*entrySpawnProjection)
	}
	// Bound the book by owner count: past the cap the whole cache is
	// dropped and the tick rebuilds what it still needs. Owners are
	// online characters, so the cap is far above a shard's population.
	if len(rt.entrySpawnCache) > 4096 {
		rt.entrySpawnCache = make(map[entrySpawnOwner]*entrySpawnProjection)
	}
	rt.entrySpawnCache[key] = &entrySpawnProjection{
		source:      rows,
		live:        live,
		sourceIndex: sourceIndex,
		out:         out,
		builtAtMs:   nowMs,
	}
	return rt.withPetrifySpawnSkill(divisionID, characterName, nowMs, out)
}

/*
================
entrySpawnStands

Whether the owner's cached projection still holds; its remaining times are
brought to the new instant. The registry's rows are read in place: an aura
writes every member's rows each tick, which retires their view, so asking
Snapshot here copied all of them to find that nothing the projection reads
had changed (3.4% of all the live GameWorld allocated, 2027-01-01).
================
*/
func (rt *Runtime) entrySpawnStands(key entrySpawnOwner, cached *entrySpawnProjection, nowMs int64) bool {
	if nowMs < cached.builtAtMs {
		return false
	}
	stands := false
	rt.effects.VisitRows(key.divisionID, key.characterName, func(rows []statuseffect.Effect) {
		stands = entrySpawnSourceUnchanged(rows, cached, nowMs)
		if !stands {
			return
		}
		for i := range cached.out {
			if remaining := cached.out[i].Remaining; remaining != nil {
				*remaining = rows[cached.sourceIndex[i]].RemainingMs(nowMs)
			}
		}
	})
	return stands
}

/*
================
entrySpawnSourceUnchanged

Whether a registry view still projects exactly what the cached
projection was built from: same rows in the fields the projection
reads, and no row's liveness flipped at the new instant (a row can
expire on time alone, with the view untouched). Nothing allocates.
================
*/
func entrySpawnSourceUnchanged(rows []statuseffect.Effect, cached *entrySpawnProjection, nowMs int64) bool {
	if len(rows) != len(cached.source) {
		return false
	}
	for i := range rows {
		row, was := &rows[i], &cached.source[i]
		if row.SkillID != was.SkillID || row.Phase != was.Phase || row.StopRequested != was.StopRequested ||
			row.LinkToken != was.LinkToken || row.SourceTargetGID != was.SourceTargetGID ||
			row.InstanceToken != was.InstanceToken || row.Expired(nowMs) == cached.live[i] {
			return false
		}
	}
	return true
}

/*
================
buffModifierWrites

The dru, odar, hr and ru part of the reference server's buff installer.

ru (+0x250) adds its word to the attack-range keeper
(0x21) in the flat channel: Demon Soul Arrow lengthens the bow's reach
while it runs (skillActionReach).

hr (+0x24C) writes parameter 11, the hit rate: word 1 enters the percent-sum
channel, then word 0 the flat channel, the same order the timed item path
already installs for the same tag (timeditemmodifier.go). Both parsers read
hr from one row, so an item program that already files its Accuracy block
owns the write and the skill-side copy is skipped (itemAccuracy): the block
is installed once.
================
*/
func buffModifierWrites(m enterworld.SkillBuffModifiers, itemAccuracy bool) []paramkeeper.Write {
	var writes []paramkeeper.Write
	if m.Hr && !itemAccuracy {
		writes = append(writes,
			paramkeeper.Write{Parameter: itemParamAccuracy, Channel: paramkeeper.PercentSum, Value: float32(m.HrRate)},
			paramkeeper.Write{Parameter: itemParamAccuracy, Channel: paramkeeper.Flat, Value: float32(m.HrFlat)},
		)
	}
	// er adds its flat (channel 0) and its rate
	// (channel 1) to the parry keeper, as hr does to the hit rate.
	if m.Er {
		writes = append(writes,
			paramkeeper.Write{Parameter: itemParamEvasion, Channel: paramkeeper.PercentSum, Value: float32(m.ErRate)},
			paramkeeper.Write{Parameter: itemParamEvasion, Channel: paramkeeper.Flat, Value: float32(m.ErFlat)},
		)
	}
	if m.Ru {
		writes = append(writes, paramkeeper.Write{Parameter: combat.AttackRangeParameter, Channel: paramkeeper.Flat, Value: float32(m.RuRate)})
	}
	// The v1.188 server's buff installer reads dru's two words from the
	// skill's parsed parameter block and writes word 0 on
	// parameters 0x80 and 0x81, word 1 on 0x82 and 0x83, mode 0 (flat) -
	// the physical pair first, then the magical pair (#4407).
	if m.Dru {
		for i, params := range [2][2]uint16{{0x80, 0x81}, {0x82, 0x83}} {
			for _, param := range params {
				writes = append(writes, paramkeeper.Write{Parameter: param, Channel: paramkeeper.Flat, Value: float32(m.DruWords[i])})
			}
		}
	}
	// rhru raises the healing received, word 0
	// on parameter 0xAA (HP) and word 1 on 0xAB (MP), the scale the heal
	// already applies (skillheal.go healScale).
	if m.Rhru {
		writes = append(writes,
			paramkeeper.Write{Parameter: 0xaa, Channel: paramkeeper.Flat, Value: float32(m.RhruWords[0])},
			paramkeeper.Write{Parameter: 0xab, Channel: paramkeeper.Flat, Value: float32(m.RhruWords[1])},
		)
	}
	// dcmp lowers the MP consumption rate
	// (parameter 0x8D) by its word, negated with FCHS.
	if m.Dcmp {
		writes = append(writes, paramkeeper.Write{Parameter: 0x8d, Channel: paramkeeper.Flat, Value: float32(-float64(m.DcmpPercent))})
	}
	if m.Odar {
		writes = append(writes, combat.IncomingReductionWrites(m.OdarBits, m.OdarWord, 0)...)
	}
	return writes
}
