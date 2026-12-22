/*
===========================================================================

skillhealtime.go - heals over time: Mana Cycle, Mana Orbit and the Cleric's
Healing Cycle and Healing Orbit

A timed heal (enterworld SkillRecovery.HealOverTimePinned) installs the
row's effect on each recipient, which is the buff icon the recipient and
its observers see, and this owner heals that recipient every puls for as
long as the effect lives. The support owner (skillrecovery.go) admits,
charges and selects; this file only installs and pulses.

===========================================================================
*/

package action

import (
	"sync/atomic"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/statuseffect"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/simulation"
)

/*
==================
healOverTime

One installed timed heal. token is the recipient's effect instance: the
heal pulses exactly as long as that instance lives. caster is the caster's
combat copy at release (equipment rows and the avatar only; #2209), whose
weapon (mwmh / mwhh) and HLRU every pulse reads - no pulse reader walks a
bag row or resolves a companion from it (combatcopy_test.go).
==================
*/
type healOverTime struct {
	division      string
	recipientName string
	skillID       uint32
	token         uint32
	caster        *enterworld.Character
	startedMs     int64
	lastPulseMs   int64
	durationMs    int64
	periodMs      int64
	// routine is how one pulse reads the row's heal block: a cast heal
	// raises its flat amount (healCast), a standing field's pulse takes the
	// authored percent of the recipient's maximum (healAura). The Magic POP
	// life flower's heal(0,3,0,3) is percent of max, so its field installs
	// with healAura (port-only, not native).
	routine healRoutine
}

/*
==================
installHealsOverTime

Install the row's effect on every recipient and open its heal. Each
recipient is installed inside its own door, after the caster's charge;
one whose door refuses (gone, dead) or whose buffs refuse the replacement
is skipped, as the party heal skips it. observerScoped publishes the install
frames to each recipient and its observers (publishBodyStatus), as a field's
other buff installs are; a cast instead returns them for its own result.
The returned recipients are exactly the ones that received an instance: a
caller that caps a set (a field's MaxTargets) counts only those. routine is
how each pulse reads the row's heal block (a cast heal raises its flat
amount, a standing field takes the percent of the recipient's maximum).

Inferred: the caster's own instance is a self application (context mode
1), anyone else's a recipient one (mode 2), as the timed self and targeted
effects install them; a recast on a recipient replaces its running heal
through the row's replacement rules (auraReplacementAllowed), whose
stopped instance stops pulsing.
==================
*/
func (rt *Runtime) installHealsOverTime(division string, caster *enterworld.Character, skill enterworld.SkillRow,
	recipients []*enterworld.Character, routine healRoutine, observerScoped bool, now int64, doors characterDoors,
) ([]wire.Frame, []*enterworld.Character) {
	casterView := rt.characterSnapshotCombat(division, caster)
	if casterView == nil {
		return nil, nil
	}
	var public []wire.Frame
	var installedRecipients []*enterworld.Character
	for _, who := range recipients {
		if who == nil || !rt.healOverTimeReplacementAllowed(division, caster, who, skill) {
			continue
		}
		presentation := EffectPresentation{Phase: 2}
		if who.ID == caster.ID {
			presentation.Phase = 1
		}
		token := atomic.AddUint32(&rt.castTokenCounter, 1)
		var installed []wire.Frame
		if !doors.update(who, "heal-over-time-install", func() bool {
			if who.DeletePending || !enterworld.CharacterAlive(who) {
				return false
			}
			var ok bool
			installed, ok = rt.commitCharacterEffect(division, who, skill, token, statuseffect.StateActive, false, presentation, now)
			if ok {
				// A result landing on the wearer ends a suit change.
				rt.cancelJobDress(division, who)
			}
			return ok
		}) {
			continue
		}
		// A field's tick has no handler answer: its install frames are the
		// recipient's own effect and go to it and its observers, as
		// installTickRecipientEffects publishes a field's ordinary buffs,
		// never to the whole division. A cast returns them in its result
		// instead, where the support owner has always put them.
		if observerScoped {
			rt.publishBodyStatus(division, who.Name, installed)
		} else {
			public = append(public, installed...)
		}

		heal := healOverTime{
			division:      division,
			recipientName: who.Name,
			skillID:       skill.ID,
			token:         token,
			caster:        casterView,
			startedMs:     now,
			lastPulseMs:   now,
			durationMs:    int64(skill.EffectDurationMs),
			periodMs:      int64(skill.Recovery.PulseMs),
			routine:       routine,
		}
		rt.healOverTimeMu.Lock()
		rt.healsOverTime = append(rt.healsOverTime, heal)
		rt.healOverTimeMu.Unlock()
		installedRecipients = append(installedRecipients, who)
	}
	return public, installedRecipients
}

/*
==================
healOverTimeReplacementAllowed

auraReplacementAllowed on one recipient. The caster is validated as at its
own cast's release (requestReleasedEffectReplacement): with a cast time
(Healing Orbit, Healing Cycle) its prepared command is still current, and
must not refuse the effect it releases, as it never does for the instant
Mana Orbit, whose command is never current.
==================
*/
func (rt *Runtime) healOverTimeReplacementAllowed(division string, caster, who *enterworld.Character, skill enterworld.SkillRow) bool {
	if who.ID != caster.ID {
		return rt.auraReplacementAllowed(division, who, skill, false)
	}
	if !skill.ReplacementPinned || skill.Replacement.Lnks {
		return true
	}
	return rt.requestReleasedEffectReplacement(division, who, skill)
}

/*
==================
advanceHealsOverTime

The pulse rule of the native persistent cast's timed context (linkedpulse): the first pulse is
one full period after release, a pulse is due once the period has elapsed
since the last one and resets that clock to now, and the context ends once
more than dura has elapsed. A dura of 16000 and puls of 2000 therefore
heal eight times, the last at 16000.

Each pulse gives the whole heal block, the rule the eshp aura already
applies on every update of Recovery Division (skillparty.go healAura):
puls spaces the heals, it does not split the amount. The recipient's
0xAA / 0xAB scale (raised by rhru buffs) is read on every pulse, through
skillHealAmounts, inside the recipient's door before applySkillRecovery.

A heal whose effect instance stopped (cancelled, replaced, expired, the
recipient gone) is dropped without a pulse.
==================
*/
func (rt *Runtime) advanceHealsOverTime(now int64) []simulation.DivisionFrames {
	rt.healOverTimeMu.Lock()
	defer rt.healOverTimeMu.Unlock()

	var out []simulation.DivisionFrames
	kept := rt.healsOverTime[:0]
	for _, heal := range rt.healsOverTime {
		if now-heal.startedMs > heal.durationMs || !rt.instanceLive(heal.division, heal.recipientName, heal.skillID, heal.token) {
			continue
		}
		if now-heal.lastPulseMs >= heal.periodMs {
			heal.lastPulseMs = now
			out = append(out, rt.pulseHealOverTime(heal, now)...)
		}
		kept = append(kept, heal)
	}
	clear(rt.healsOverTime[len(kept):])
	rt.healsOverTime = kept
	return out
}

/*
==================
pulseHealOverTime

One pulse: the native skill-heal amounts for the recipient, committed inside its door
like a cast heal; the recipient alone receives its 0x33A6. A dead recipient
is left untouched by applySkillRecovery.
==================
*/
func (rt *Runtime) pulseHealOverTime(heal healOverTime, now int64) []simulation.DivisionFrames {
	who := rt.findCharacter(heal.division, heal.recipientName)
	skill, known := rt.deps.SkillData().SkillByID(heal.skillID)
	if who == nil || !known {
		return nil
	}

	var frame wire.Frame
	healingThreat := makeSkillHealingThreat(heal.division, heal.caster, who, skill)
	healed := rt.deps.UpdateDeferred(who, "heal-over-time-pulse", func() bool {
		hp, mp, ok := rt.skillHealAmounts(heal.division, who, heal.caster, skill, heal.routine)
		if !ok {
			return false
		}
		healingThreat.amount = hp + mp
		frame, ok = rt.applyMeasuredRecovery(heal.division, who, hp, mp, &healingThreat.restored)
		return ok
	})
	if healed {
		rt.publishSkillHealingThreat(healingThreat, now)
	}
	if !healed || frame.Opcode == 0 {
		return nil
	}
	return []simulation.DivisionFrames{{DivisionID: heal.division, OnlyCharacterID: who.ID, Frames: simFrames([]wire.Frame{frame})}}
}
