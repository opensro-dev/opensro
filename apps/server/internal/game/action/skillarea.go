/*
===========================================================================

skillarea.go - area skills: victim selection around a centre

Plan all victims at release and commit their impacts together. Victims
are monsters and attackable players alike (areacandidates.go); a monster
takes the population's damage sequence, a player pvpstrike.go's hit, in
one door holding every character of the division. The primary target's
pre-impact pose also owns the projectile's retained flight time.

===========================================================================
*/

package action

import (
	"sync/atomic"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/combat"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/grounditem"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/simulation"
)

/*
================
areaVictimPlan

One victim's release-time target and formulas until the whole area
commits. sequence indexes a monster's damage sequence, player a player's
hit; the other is -1.
================
*/
type areaVictimPlan struct {
	target   combatTarget
	formulas []combat.Result
	pose     monster.Pose
	sequence int
	player   int
	cos      int
	// kill classifies a COS victim's death against its owner at plan
	// time, as planPlayerHit classifies a player's (pkreward.go).
	kill playerKill
}

/*
================
areaStrikePlan

Every victim in selection order, with the monsters' damage sequences and
the players' hits they index.
================
*/
type areaStrikePlan struct {
	victims   []areaVictimPlan
	sequences [][]simulation.MonsterDamagePlan
	players   []playerHit
	cosHits   []cosHit
}

/*
==================
areaPlanInput

What one area strike's victim planning varies by. caster is the striker's
record (a player victim's killer). impacts is the records each victim
takes; chained marks every victim after the first as a chained one (an
imbue's spread); posePrimary keeps the first victim's pose (a projectile's
flight), poseAll every victim's (a trap's explosion).
==================
*/
type areaPlanInput struct {
	bloodTarget   uint32
	bloodAttacker combat.Stats
	division      string
	caster        *enterworld.Character
	snapshot      *enterworld.Character
	skill         enterworld.SkillRow
	attacker      combat.Stats
	victims       []combatTarget
	reduction     uint8
	// lifeStealBase is an lfst row's life-steal base (skilllifesteal.go): its
	// victims take the life-steal record at their running percent.
	lifeStealBase        int64
	impacts              int
	chained              bool
	posePrimary, poseAll bool
	now                  int64
}

/*
==================
planAreaVictims

The native hit outcome per victim in selection order:
every impact's formula at the area's running percent, which falls by the
reduction after each victim, cumulatively. A monster the planned damage
kills keeps its live pose for the reward settlement; a player is planned
by planPlayerHit. ok is false when a victim cannot be planned.
==================
*/
func (rt *Runtime) planAreaVictims(in areaPlanInput) (areaStrikePlan, bool) {
	var out areaStrikePlan
	percent := uint64(fullAreaPercent)
	casterAt := rt.liveSpawn(simulation.WorldKey(in.division, in.snapshot.Name), in.snapshot, in.now)
	for index, victim := range in.victims {
		plan := areaVictimPlan{target: victim, sequence: -1, player: -1, cos: -1}
		if victim.cos != nil {
			st := offensiveStage{division: in.division, character: in.caster, snapshot: in.snapshot,
				skill: in.skill, attacker: in.attacker, now: in.now}
			hit, ok := rt.planPlayerCOSHitAt(st, victim, casterAt, percent, in.lifeStealBase)
			if !ok {
				return areaStrikePlan{}, false
			}
			plan.formulas = hit.formulas
			plan.pose = monster.Pose{RegionID: victim.at.RegionID, X: victim.at.X, Y: victim.at.Y, Z: victim.at.Z}
			plan.cos = len(out.cosHits)
			out.cosHits = append(out.cosHits, hit)
			plan.kill = rt.classifyPlayerKill(in.division, in.caster, victim.player)
			out.victims = append(out.victims, plan)
			percent = percent * uint64(100-in.reduction) / fullAreaPercent
			continue
		}
		if victim.player != nil {
			hit, ok := rt.planPlayerHit(playerHitInput{division: in.division, caster: in.caster, snapshot: in.snapshot,
				attacker: in.attacker, skill: in.skill, target: victim, impacts: in.impacts, percent: percent,
				chained: in.chained && index > 0, lifeStealBase: in.lifeStealBase, now: in.now})
			if !ok {
				return areaStrikePlan{}, false
			}
			plan.formulas = hit.strike.formulas
			plan.pose = monster.Pose{RegionID: victim.at.RegionID, X: victim.at.X, Y: victim.at.Y, Z: victim.at.Z}
			plan.player = len(out.players)
			out.players = append(out.players, hit)
			out.victims = append(out.victims, plan)
			percent = percent * uint64(100-in.reduction) / fullAreaPercent
			continue
		}
		target := *victim.monster
		// Port-only, not native (SRO_STR_INT_UNIQUES): a build-locked copy is
		// left out of the sweep entirely, so one of them in range never
		// refuses the whole area. It takes no share of the hit chain.
		if uniqueVariantRefused(in.snapshot, target) {
			continue
		}
		defender, err := combat.MonsterInstanceStats(target)
		if err != nil {
			return areaStrikePlan{}, false
		}
		defender.MotionState = target.Motion.StateAt(in.now)
		attacker := in.attacker
		if index == 0 && victim.gid == in.bloodTarget {
			attacker = in.bloodAttacker
		}
		total := uint64(0)
		for range in.impacts {
			if in.skill.LifeSteal.Present {
				// The percent rides into the life-steal formula, after its HP cap.
				formula := lifeStealResult(in.lifeStealBase, in.attacker, defender, target.CurrentHP, uint32(percent))
				formula = combat.FinishImpact(formula, combat.ImpactTail{PercentApplied: true, Attack: in.skill.Attack.Present})
				total += uint64(formula.Damage)
				plan.formulas = append(plan.formulas, formula)
				continue
			}
			formula, err := rt.resolvePlayerImpact(in.division, in.snapshot.Name, in.skill, attacker, defender, in.now, in.chained && index > 0)
			if err != nil {
				return areaStrikePlan{}, false
			}
			formula = combat.FinishImpact(formula, combat.ImpactTail{Percent: percent, Attack: in.skill.Attack.Present})
			total += uint64(formula.Damage)
			plan.formulas = append(plan.formulas, formula)
		}
		percent = percent * uint64(100-in.reduction) / fullAreaPercent
		rt.penguinOwnerShatter(in.division, in.snapshot, target, plan.formulas, in.now)
		total = 0
		for _, f := range plan.formulas {
			if !f.Blocked {
				total += uint64(f.Damage)
			}
		}
		if in.poseAll || total >= uint64(target.CurrentHP) || index == 0 && in.posePrimary {
			mover, found := rt.Monsters.Mover(in.division, target.Gid)
			if !found {
				return areaStrikePlan{}, false
			}
			plan.pose = mover.LivePoseAt(in.now, nil)
		}
		impacts, planned := rt.planMonsterImpacts(in.division, in.snapshot, in.skill, target, plan.formulas, in.now)
		if !planned {
			return areaStrikePlan{}, false
		}
		plan.sequence = len(out.sequences)
		out.sequences = append(out.sequences, impacts)
		out.victims = append(out.victims, plan)
	}
	return out, true
}

/*
==================
areaCommit

What an area's door did: the monsters' committed impacts (by sequence),
their settlements, and the striker's side of its player hits.
==================
*/
type areaCommit struct {
	committed   [][]simulation.MonsterDamageResult
	progression []wire.Frame
	// drops are each fatal victim's own, by gid: its publication follows
	// that victim's LIFE frame (publishArea).
	drops        map[uint32][]grounditem.Item
	settlements  monsterSettlement
	playerActor  []wire.Frame
	playerPublic []wire.Frame
	kills        jobKillPayout
	// A COS victim's side: its publication, its owner's private frames,
	// and the guild wars its fatal hits scored (published after the door).
	cosActor      []wire.Frame
	cosPublic     []wire.Frame
	cosRecipients []RecipientFrames
	wars          []domain.GuildWarCombat
}

/*
==================
areaSequenceCanKill

One monster victim's planned sequence can kill when its total planned
damage covers the HP sampled into its first plan's ExpectedHP. The
sequences refuse outright when the live HP moved off that value and
applied damage never exceeds planned damage, so a fatal impact
implies a lethal plan (#2030 strike gate, area site).
==================
*/
func areaSequenceCanKill(plans []simulation.MonsterDamagePlan) bool {
	if len(plans) == 0 {
		return false
	}
	var plannedDamage uint64
	for _, plan := range plans {
		plannedDamage += uint64(plan.Damage)
	}
	return plannedDamage >= uint64(plans[0].ExpectedHP)
}

/*
==================
areaDoorCharacters

The characters an area strike's door must hold when no monster
victim's plan can kill: the caster, every player victim, and every
struck COS's owner, once each. Player victims and COS owners are
mutated by any hit, lethal or not (commitAreaInDoor), so they belong
to the door on both plans; the reward roster's only reader in the
door is the fatal settlement, which a non-lethal plan never reaches.
==================
*/
func areaDoorCharacters(caster *enterworld.Character, plan *areaStrikePlan) []*enterworld.Character {
	seen := map[*enterworld.Character]bool{caster: true}
	out := []*enterworld.Character{caster}
	for i := range plan.players {
		if victim := plan.players[i].target.player; victim != nil && !seen[victim] {
			seen[victim] = true
			out = append(out, victim)
		}
	}
	for i := range plan.cosHits {
		if owner := plan.cosHits[i].owner; owner != nil && !seen[owner] {
			seen[owner] = true
			out = append(out, owner)
		}
	}
	return out
}

/*
==================
commitAreaInDoor

Inside the strike's door (caster, victims and COS owners, or the whole
roster when a plan can kill): the monster sequences, each player victim,
then the monsters' fatal settlements. False when nothing landed.
==================
*/
func (rt *Runtime) commitAreaInDoor(division string, caster *enterworld.Character, roster rewardRoster, plan *areaStrikePlan, now int64) (areaCommit, bool) {
	var out areaCommit
	if len(plan.sequences) > 0 {
		var ok bool
		if out.committed, ok = rt.Monsters.ApplyDamageSequences(division, plan.sequences); !ok {
			return areaCommit{}, false
		}
	}
	landed := len(out.committed) > 0
	for i := range plan.players {
		commit := rt.commitPlayerHitInDoor(division, caster, &plan.players[i], now)
		out.playerActor = append(out.playerActor, commit.actor...)
		out.playerPublic = append(out.playerPublic, commit.public...)
		out.kills.add(commit.after)
		landed = landed || len(plan.players[i].struck.impacts) > 0
	}
	// A COS victim commits like the single-target strike (strikeCOSTarget)
	// inside the same door: the hit, the owner's attacked registration,
	// a fatal kill's booking against the owner, then the caster's hostile
	// registration (natively the COS swaps for COS+0x1CD8).
	for i := range plan.victims {
		victim := &plan.victims[i]
		if victim.cos < 0 {
			continue
		}
		hit := &plan.cosHits[victim.cos]
		if !rt.applyCOSHitInDoor(division, hit, now) {
			continue
		}
		landed = true
		// publishArea notifies caravan AI after this update succeeds.
		strike := rt.cosHitFrames(hit)
		out.cosPublic = append(out.cosPublic, strike.public...)
		if len(strike.private) > 0 {
			out.cosRecipients = append(out.cosRecipients, RecipientFrames{CharacterID: hit.owner.ID, Frames: strike.private})
		}
		out.cosPublic = append(out.cosPublic, rt.registerPlayerAttacked(division, hit.owner, caster, now)...)
		if hit.strike.fatal {
			kill := victim.kill.withVictim(caster, hit.owner)
			actor, public, after, war := rt.payCOSKillInDoor(division, caster, hit.owner, kill, hit.pet.Level, now)
			out.cosActor = append(out.cosActor, actor...)
			out.cosPublic = append(out.cosPublic, public...)
			out.kills.add(after)
			if war.WarID != 0 {
				out.wars = append(out.wars, war)
			}
			credit, creditPublic := rt.creditPlayerCOSKill(division, caster, hit.pet.Level)
			out.cosActor = append(out.cosActor, credit...)
			out.cosPublic = append(out.cosPublic, creditPublic...)
		}
		attack := rt.registerPlayerAttack(division, caster, hit.owner, now)
		out.cosActor = append(out.cosActor, attack...)
		out.cosPublic = append(out.cosPublic, attack...)
	}
	if !landed {
		return areaCommit{}, false
	}
	out.progression, out.drops, out.settlements = rt.settleAreaFatalities(division, caster, roster, out.committed, plan, now)
	return out, true
}

/*
==================
areaDrains

Every committed record of the area in the drain owners' form, for an lfst
row's recovery.
==================
*/
func areaDrains(plan areaStrikePlan, commit areaCommit) [][]simulation.MonsterDamageResult {
	out := append([][]simulation.MonsterDamageResult(nil), commit.committed...)
	for _, hit := range plan.players {
		out = append(out, struckDamageResults(hit.struck))
	}
	for i := range plan.cosHits {
		hit := &plan.cosHits[i]
		if len(hit.strike.impacts) == 0 {
			continue
		}
		out = append(out, cosDamageResults(hit))
	}
	return out
}

/*
==================
settleAreaFatalities

Inside the strike's door: every monster whose last committed impact was
fatal settles through the shared reward door at the pose its plan kept.
==================
*/
func (rt *Runtime) settleAreaFatalities(division string, c *enterworld.Character, roster rewardRoster, committed [][]simulation.MonsterDamageResult, plan *areaStrikePlan, now int64) (progression []wire.Frame, drops map[uint32][]grounditem.Item, settlements monsterSettlement) {
	poses := make([]monster.Pose, len(plan.sequences))
	for _, victim := range plan.victims {
		if victim.sequence >= 0 {
			poses[victim.sequence] = victim.pose
		}
	}
	for index, impacts := range committed {
		impact := impacts[len(impacts)-1]
		if !impact.Fatal {
			continue
		}
		if !areaSequenceCanKill(plan.sequences[index]) {
			// A fatal victim its plan could not kill breaks the
			// invariant the area roster gate rests on (#2030): the
			// settlement still runs on the roster it was given,
			// and the break is audible, never silent.
			rt.noteSurpriseFatal(division, impact.Instance.Gid)
		}
		s := rt.settleMonsterInsideDoor(division, c, roster, impact, poses[index], now)
		progression = append(progression, s.actorFrames...)
		// The settlement's deferred quest-kill shares ride the
		// aggregate to the lane's own drain (settleAreaQuestKillShares,
		// once the strike's door closes, #4883); dropping them here
		// would credit nobody for a sharing party's area kill.
		settlements.questShares = append(settlements.questShares, s.questShares...)
		settlements.achievementKills = append(settlements.achievementKills, s.achievementKills...)
		settlements.uniqueHonor = append(settlements.uniqueHonor, s.uniqueHonor...)
		if len(s.drops) > 0 {
			if drops == nil {
				drops = make(map[uint32][]grounditem.Item)
			}
			drops[impact.Instance.Gid] = append(drops[impact.Instance.Gid], s.drops...)
		}
		settlements.public = append(settlements.public, s.public...)
		settlements.otherPublic = append(settlements.otherPublic, s.otherPublic...)
		settlements.others = append(settlements.others, s.others...)
	}
	return progression, drops, settlements
}

/*
==================
areaPublication

An area's wire after its door: the target records in selection order (a
walled player's absorb group follows it), the victims' follow-ups
(cast interrupts, statuses, deaths, drops, a player's publication), the
recipients' frames and the returned hits.
==================
*/
type areaPublication struct {
	targets    []wire.SkillAreaTarget
	after      []wire.Frame
	recipients []RecipientFrames
	returned   OpResult
}

/*
==================
publishArea

The striker's skill row owns the hostility of its monster victims; player
victims recorded their aggression in the door.
==================
*/
/*
================
settleAreaQuestKillShares

The shares an area strike's settlements deferred inside the door,
run now that it has closed: each fan-out's frames join the strike's
progression and its drops its victim's drop set (#4883).
================
*/
func (rt *Runtime) settleAreaQuestKillShares(division string, commit *areaCommit, caster *enterworld.Character, now int64) {
	rt.trackAchievementKills(division, &commit.settlements)
	// The folded unique-kill honor (#5860) pays here too; its cap
	// notices for the caster join the progression, the lane that
	// publishes the strike's own frames.
	rt.payNasrunUniqueHonor(caster, &commit.settlements, now)
	commit.progression = append(commit.progression, commit.settlements.actorFrames...)
	commit.settlements.actorFrames = nil
	for _, job := range commit.settlements.questShares {
		frames, drops := rt.runQuestKillShare(division, job)
		commit.progression = append(commit.progression, frames...)
		if len(drops) > 0 {
			if commit.drops == nil {
				commit.drops = map[uint32][]grounditem.Item{}
			}
			commit.drops[job.target.Gid] = append(commit.drops[job.target.Gid], drops...)
		}
	}
	commit.settlements.questShares = nil
}

func (rt *Runtime) publishArea(division string, caster *enterworld.Character, skill enterworld.SkillRow, impactCount int, plan areaStrikePlan, commit areaCommit, now int64, doors characterDoors) areaPublication {
	// publishArea composes after the strike's door: the settlements'
	// deferred quest-kill shares run first (#4883).
	rt.settleAreaQuestKillShares(division, &commit, caster, now)
	var out areaPublication
	source := enterworld.ObjectIDForCharacter(caster)
	var deaths []wire.Frame
	for _, victim := range plan.victims {
		if victim.cos >= 0 {
			hit := &plan.cosHits[victim.cos]
			if len(hit.strike.impacts) == 0 {
				continue
			}
			rt.notifyTransportHit(hit)
			out.targets = append(out.targets, wire.SkillAreaTarget{GID: victim.target.gid, Impacts: padAreaImpacts(hit.strike.impacts, impactCount)})
			continue
		}
		if victim.player >= 0 {
			hit := plan.players[victim.player]
			if len(hit.struck.impacts) == 0 {
				continue
			}
			out.targets = append(out.targets, wire.SkillAreaTarget{GID: victim.target.gid, Impacts: padAreaImpacts(hit.struck.impacts, impactCount)})
			if hit.struck.absorb != nil {
				out.targets = append(out.targets, wire.SkillAreaTarget{GID: victim.target.gid, Impacts: padAreaImpacts(hit.struck.absorb, impactCount)})
			}
			public, private := rt.publishPlayerHit(division, hit, now)
			out.after = append(out.after, public...)
			out.recipients = append(out.recipients, private)
			returned := rt.returnDamageToPlayer(division, victim.target.player, caster, skill.ID, hit.defender, hit.strike.formulas[:len(hit.struck.impacts)], now, doors)
			out.returned = mergeOpResults(out.returned, returned)
			out.returned = mergeOpResults(out.returned, rt.strikeLinkedShares(division, source, hit.strike.killer, skill, hit.struck.linkMoves, now, doors))
			out.returned = mergeOpResults(out.returned, rt.screamMaskPlayer(division, victim.target.player, caster, now, doors))
			continue
		}
		if victim.sequence >= len(commit.committed) {
			continue
		}
		impacts := commit.committed[victim.sequence]
		final := impacts[len(impacts)-1]
		gid := final.Instance.Gid
		for _, impact := range impacts {
			if impact.Knockdown != nil || impact.Knockback != nil {
				out.after = append(out.after, rt.interruptMonsterCast(division, gid)...)
				break
			}
		}
		if !final.Fatal {
			out.after = append(out.after, rt.monsterImpactAbnormalFrames(division, gid, impacts)...)
		}
		records := make([]wire.SkillCastTargetImpact, 0, impactCount)
		for i, impact := range impacts {
			records = append(records, committedSkillImpact(victim.formulas[i], impact))
		}
		out.targets = append(out.targets, wire.SkillAreaTarget{GID: gid, Impacts: padAreaImpacts(records, impactCount)})
		if final.Fatal {
			rt.queueMonsterDefeat(division, gid, now+monsterDeathPresentationRetention.Milliseconds())
			// Natively LIFE is published for every alive-to-dead transition, area
			// victims included; without it the client keeps moving the corpse.
			// Each victim's drops follow its own LIFE frame, as the native
			// death credit publishes them (+0x638), so a drop is known by the
			// death it follows.
			deaths = append(deaths, monsterLifeDeadFrame(gid))
			deaths = append(deaths, rt.groundReferences(commit.drops[gid])...)
			for _, drop := range commit.drops[gid] {
				deaths = append(deaths, wire.DropBroadcastFrames(drop.SpawnRow(true))...)
			}
			rt.announceSealDrops(division, final.Instance.Ref.Name, commit.drops[gid], now)
		}
		// A fatal victim records no aggression; its damage still feeds a
		// Mana Switch link.
		rt.commitSkillHostility(division, source, gid, skill, impacts, now)
	}
	out.after = append(out.after, deaths...)
	out.after = append(out.after, commit.playerPublic...)
	out.after = append(out.after, commit.cosPublic...)
	out.recipients = append(out.recipients, commit.cosRecipients...)
	for _, war := range commit.wars {
		rt.publishGuildWarCombat(division, war, now)
	}
	out.recipients = append(out.recipients, rt.payJobKillShares(commit.kills)...)
	return out
}

/*
==================
padAreaImpacts

Once an impact is fatal the remaining records are bare type 8.
==================
*/
func padAreaImpacts(records []wire.SkillCastTargetImpact, count int) []wire.SkillCastTargetImpact {
	out := append([]wire.SkillCastTargetImpact(nil), records...)
	for len(out) < count {
		out = append(out, wire.SkillCastTargetImpact{Skipped: true})
	}
	return out
}

/*
==================
areaVictims

areaVictims samples live positions without materializing additional nests.
Shape-2 uses the primary target's position, caster + candidate body radii,
and a three-dimensional distance (as the reference server measures).
Monsters and attackable players are candidates alike (areacandidates.go),
in the port's deterministic order. Shapes 3 and 4 select along a line
(skillarea_directional.go); reach is the action's base range they measure
with.
==================
*/
func (rt *Runtime) areaVictims(division string, c *enterworld.Character, skill enterworld.SkillRow, primary combatTarget, area enterworld.SkillOffensiveArea, reach float32, nowMs int64) []combatTarget {
	validShape := area.Shape >= 1 && area.Shape <= 4 || area.Shape == 6
	if area.MaxTargets == 0 || !validShape {
		return nil
	}
	if !rt.combatTargetExists(division, c, primary.gid) {
		return nil
	}
	lease, exists := rt.areaPopulation(division, c, primary)
	if !exists {
		return nil
	}
	radius, ok := rt.deps.CharacterBodyRadius(c)
	if !ok {
		return nil
	}
	q := areaQuery{selects: area.Select, division: division, caster: c, skill: skill, lease: lease, center: primary.at, now: nowMs}
	if area.Shape == 3 || area.Shape == 4 {
		caster := rt.liveSpawn(simulation.WorldKey(division, c.Name), c, nowMs)
		shape := areaShape{shape: area.Shape, width: area.Radius, maxTargets: area.MaxTargets}
		return rt.directionalVictims(q, caster, radius, primary, shape, reach)
	}
	if area.Shape == 1 {
		// Natively the source-centred selection copies the caster position, whereas the target one
		// copies the selected target. Sample the authority's current movement
		// leg, not the character's last persisted position.
		q.center = rt.liveSpawn(simulation.WorldKey(division, c.Name), c, nowMs)
	}
	out := []combatTarget{primary}
	if area.MaxTargets == 1 {
		return out
	}
	if area.Shape == 6 {
		q.reach, q.nearest = float64(area.Radius), true
	} else {
		q.reach = float64(area.Radius) + radius
	}
	for _, candidate := range rt.areaCandidates(q) {
		if candidate.target.gid == primary.gid || !rt.areaVisible(q.center, candidate.target.at) {
			continue
		}
		out = append(out, candidate.target)
		if len(out) == int(area.MaxTargets) {
			break
		}
	}
	return out
}

/*
================
areaBaseRange

The native directional range uses the row's range word or the truncated attack-range
keeper. Pursuit bonuses do not widen this directional selection geometry.
================
*/
func areaBaseRange(skill enterworld.SkillRow, attacker combat.Stats) float32 {
	if skill.ActionRange > 0 {
		return float32(uint16(skill.ActionRange))
	}
	param, _ := attacker.Param(combat.AttackRangeParameter)
	return float32(uint16(int32(param)))
}

/*
==================
acceptSkillAreaAt

One area strike. A projectile area (the Chinese bow's pierce and special
shots) selects and resolves its victims at release like any area
(the reference server's projectile action dispatches by shape, then
resolves the hit outcome), spends its arrow in the same commit, and
keeps the token open for the flight to the primary target.

area is the row's own efr or, when chained is set, the active imbue's
(skillcombat.go): every victim after the primary is then a chained one.
charged is false for a basic attack spread by an imbue: like its single-
target hit, it pays no phase cost.
Each victim takes every authored impact; once one is fatal its remaining
records are bare type 8.
==================
*/
func (rt *Runtime) acceptSkillAreaAt(division string, character, snapshot *enterworld.Character, skill enterworld.SkillRow, area enterworld.SkillOffensiveArea, chained, charged bool, primary combatTarget, attacker combat.Stats, loadout combat.Loadout, consumeAmmo bool, nowMs int64, rootID uint32, release *pendingProjectileCast, doors characterDoors) (OpResult, skillCastDecision) {
	if skill.Attack.ImpactCount == 0 {
		return OpResult{}, skillCastRefused
	}
	victims := rt.areaVictims(division, snapshot, skill, primary, area, areaBaseRange(skill, attacker), nowMs)
	if len(victims) == 0 {
		return OpResult{}, skillCastRefused
	}
	stealBase, stealOK := int64(0), true
	if skill.LifeSteal.Present {
		stealBase, stealOK = rt.lifeStealBase(division, snapshot, skill.LifeSteal, attacker)
	}
	if !stealOK {
		return OpResult{}, skillCastRefused
	}
	wolf, _ := rt.wolfCompanion(division, character, 0, nowMs)
	bloodAttacker := wolfOwnerBloodStats(wolf, primary.gid, attacker)
	plan, planned := rt.planAreaVictims(areaPlanInput{
		division: division, caster: character, snapshot: snapshot, skill: skill, attacker: attacker, victims: victims,
		bloodTarget: primary.gid, bloodAttacker: bloodAttacker,
		reduction: area.ReductionPercent, impacts: int(skill.Attack.ImpactCount), chained: chained,
		lifeStealBase: stealBase, posePrimary: skill.ActionHandler == enterworld.SkillActionProjectile, now: nowMs,
	})
	if !planned {
		return OpResult{}, skillCastRefused
	}
	var commit areaCommit
	var battleFrames []wire.Frame
	var refusal uint16
	// The reward roster serves the fatal settlements alone, and an
	// area whose monster victims all survive their plans reaches
	// none (#2030): door the caster, the player victims and the COS
	// owners - each mutated by any hit, as areaDoorCharacters keeps
	// - and build no roster. A monster victim whose plan can kill
	// keeps the roster-wide door exactly as before.
	roster := rewardRoster{division: division, characters: areaDoorCharacters(character, &plan)}
	for _, sequence := range plan.sequences {
		if areaSequenceCanKill(sequence) {
			roster = rt.monsterRewardRoster(division, character, nowMs)
			break
		}
	}
	var ammo ammunitionResult
	var stolen wire.Frame
	if !doors.updateMany(roster.characters, "player-area-attack", func() bool {
		var cost skillCharge
		if charged {
			cost, refusal = rt.stagePhaseCost(division, character, skill, nowMs, release, rootID)
			if refusal != 0 {
				return false
			}
		}
		debit, admitted := ammunitionDebit{index: -1}, true
		if consumeAmmo {
			debit, admitted = rt.planEquippedAmmunition(character, loadout.WeaponKind, ammunitionSpent(skill, charged))
		}
		if !admitted {
			refusal = 0x300e
			return false
		}
		var ok bool
		if commit, ok = rt.commitAreaInDoor(division, character, roster, &plan, nowMs); !ok {
			return false
		}
		if release == nil {
			rt.startSkillCast(division, character, skill, nowMs)
		}
		battleFrames = rt.enterBattleState(division, character, nowMs)
		if consumeAmmo {
			ammo = applyAmmunitionDebit(character, debit, rt.ammoReloadsSmallest(character))
		}
		if charged {
			rt.commitOffensivePhaseCost(division, character, skill, cost, nowMs, release != nil)
		} else if release == nil {
			rt.registerPlayerSkillCooldown(division, character, skill, nowMs)
		}
		if skill.LifeSteal.Present {
			stolen = rt.commitLifeSteal(division, character, areaDrains(plan, commit)...)
		}
		return true
	}) {
		if refusal != 0 {
			return offensiveRefusal(refusal), skillCastRefused
		}
		return OpResult{}, skillCastRefused
	}
	published := rt.publishArea(division, snapshot, skill, int(skill.Attack.ImpactCount), plan, commit, nowMs, doors)
	if len(published.targets) == 0 || published.targets[0].GID != primary.gid {
		// The primary's record always leads (SkillCastAreaFrame): a primary
		// that left the door unstruck still steers with bare records.
		published.targets = append([]wire.SkillAreaTarget{{GID: primary.gid,
			Impacts: padAreaImpacts(nil, int(skill.Attack.ImpactCount))}}, published.targets...)
	}
	caster := enterworld.ObjectIDForCharacter(snapshot)
	var token uint32
	if release != nil {
		token = release.token
	} else {
		token = atomic.AddUint32(&rt.castTokenCounter, 1)
	}
	success := wire.SkillCastAreaFrame(wire.SkillCastSuccess{SkillId: skill.ID, CasterGid: caster, InstanceToken: token}, primary.gid, published.targets)
	durationMs := rt.wolfHowlActionMs(division, snapshot, skill.ActionDurationMs, isPinnedBaseAttack(snapshot, skill.Codename))
	closeAt := release.castCloseAtMs(nowMs, skill.ActionCastingTimeMs, durationMs)
	if release == nil {
		rt.queueSkillFinalize(division, snapshot.Name, caster, nowMs+int64(skill.ActionCastingTimeMs), wire.SkillCastReleaseFrame(token, primary.gid))
	} else {
		success = wire.SkillCastAreaReleaseFrame(wire.SkillCastSuccess{SkillId: skill.ID, CasterGid: caster, InstanceToken: token}, primary.gid, published.targets)
	}
	if skill.ActionHandler == enterworld.SkillActionProjectile {
		// The original target sample determines flight, even when impact
		// displaces or kills it. Zero-preparation area shots retain it too.
		pose := plan.victims[0].pose
		flight := projectileFlightMs(rt.liveSpawn(simulation.WorldKey(division, snapshot.Name), snapshot, nowMs), simulation.Spawn{RegionID: pose.RegionID, X: pose.X, Y: pose.Y, Z: pose.Z}, skill.ProjectileSpeed)
		closeAt = max(closeAt, nowMs+flight+1)
	}
	rt.queueSkillCastClose(division, snapshot.Name, caster, token, skill, rootID, closeAt)
	public := append([]wire.Frame{success}, published.after...)
	if stolen.Opcode != 0 {
		public = append(public, stolen)
	}
	actor := append([]wire.Frame{}, public...)
	private := wire.ProgressionPrivateFrames(commit.progression)
	if charged {
		vitals := wire.Frame{Opcode: simulation.OpVitalsUpdate, Payload: simulation.VitalsRefreshPayload(enterworld.ObjectIDForCharacter(character), rt.publishedVitals(division, character))}
		actor = append(actor, vitals)
		private = append(private, vitals)
	}
	if consumeAmmo {
		frames := ammunitionFrames(ammo)
		actor = append(actor, frames...)
		private = append(frames, private...)
	}
	// Every victim's unblocked attempts wear the attacker's weapon,
	// rolled once for the execution.
	var tally wearTally
	for _, victim := range plan.victims {
		for _, formula := range victim.formulas {
			tally.note(formula.Blocked, true)
		}
	}
	wear := rt.applyEquipmentWear(division, character, tally, doors)
	actor = append(actor, wear.actor...)
	private = append(private, wear.actor...)
	public = append(public, wear.public...)
	actor = append(actor, commit.progression...)
	actor = append(actor, commit.playerActor...)
	actor = append(actor, commit.cosActor...)
	private = append(private, wire.ProgressionPrivateFrames(commit.playerActor)...)
	private = append(private, wire.ProgressionPrivateFrames(commit.cosActor)...)
	public = append(public, commit.settlements.public...)
	actor = append(actor, commit.settlements.otherPublic...)
	// Entering battle follows the hit's burst.
	actor = append(actor, battleFrames...)
	public = append(public, battleFrames...)
	out := OpResult{Frames: actor, Broadcast: public, ActorPrivate: private,
		Recipients: append(commit.settlements.others, published.recipients...)}
	for _, victim := range plan.victims {
		if victim.sequence < 0 {
			continue
		}
		damaged := false
		for _, impact := range commit.committed[victim.sequence] {
			damaged = damaged || impact.Damage > 0
		}
		if !damaged {
			continue
		}
		rt.transferSookDamage(sookTransferHit{division: division, character: character, at: simulation.Spawn{RegionID: victim.pose.RegionID, X: victim.pose.X, Y: victim.pose.Y, Z: victim.pose.Z}, impacts: commit.committed[victim.sequence], now: nowMs})
		break
	}
	if rootID == 0 {
		var targets []uint32
		for _, victim := range plan.victims {
			if victim.sequence < 0 {
				continue
			}
			for _, impact := range commit.committed[victim.sequence] {
				if impact.Damage > 0 {
					if wolf.state != nil && victim.target.gid == primary.gid {
						rt.wolfBloodAttack(wolf, wolfBloodOwner, primary.gid)
					}
					targets = append(targets, victim.target.gid)
					break
				}
			}
		}
		var penguinVictims []monster.Instance
		var penguinHits []combat.Result
		for _, victim := range plan.victims {
			if victim.sequence >= 0 {
				penguinVictims = append(penguinVictims, *victim.target.monster)
				penguinHits = append(penguinHits, victim.formulas...)
			}
		}
		rt.penguinOwnerHit(division, character, skill, penguinVictims, penguinHits, nowMs)
		rt.wolfExecuteAttack(division, character, 0, 1, targets, nowMs)
	}
	return mergeOpResults(out, published.returned), skillCastAccepted
}
