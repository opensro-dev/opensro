/*
===========================================================================

reward_group.go - contribution groups, party shares and kill settlement

Resolve recipients from one live roster and commit their rewards inside the
damage transaction. The winning contributor supplies loot ownership and gold
bonuses, independently of the actor whose strike happened to be fatal.

===========================================================================
*/
package action

import (
	"math"
	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/pk"
	"reflect"
	"sort"
	"time"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/grounditem"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/sookarena"
	"opensro.online/server/internal/game/tunables"
	worldgeom "opensro.online/server/internal/game/world"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/simulation"
)

/*
================
RewardParty

Order preserves process-local party identity across leader changes. It models
the native temporary tree's pointer ordering and is never sent or persisted.
================
*/
type RewardParty struct {
	Order    uint64
	Options  uint8
	LeaderID uint32
	Members  []uint32
	// Key and JoinedAtMs (parallel to Members) are the party's stable
	// identity and each member's join time (party/identity.go; port-only,
	// custom: the Enraged ranking reads them, nothing native does).
	Key        uint64
	JoinedAtMs []int64
}

/*
================
rewardActor
================
*/
type rewardActor struct {
	world     uint32
	character *enterworld.Character
	party     *RewardParty
}

/*
================
rewardRoster
================
*/
type rewardRoster struct {
	division   string
	actors     map[uint32]rewardActor
	characters []*enterworld.Character
	// companionKill: the fatal hit came from a pet or COS, which the
	// original's quest kill event never credits (creditQuestKillInsideDoor);
	// PetKillCounts names the port's exceptions.
	companionKill bool
	// arenaKiller, when arenaKillerSet, replaces the settlement's actor
	// as the Battle Arena's killer (battleArenaMonsterKill): a status
	// tick's death names the fatal tick's attacker, nil when that tick
	// carries none (monsterabnormal.go). Rewards keep the actor.
	arenaKiller    *enterworld.Character
	arenaKillerSet bool
}

/*
================
monsterRewardRoster

The caller owns the division operation lock. Snapshot membership once, retain
authoritative character pointers, then enter a single UpdateMany transaction.
================
*/
func (rt *Runtime) monsterRewardRoster(division string, actor *enterworld.Character, now int64) rewardRoster {
	// The candidates are taken before the read door: the stored-roster
	// fallback takes the store's read lock itself, and a second read lock
	// inside the door waits behind any queued writer while the door holds
	// that writer off. Only pointers are resolved there; the field reads
	// below stay inside the door (present_characters.go).
	characters := rt.presentCandidates(division)
	// Sized for the candidates: the roster runs per credited hit, and
	// growing the map and slice from empty was most of its cost (#2031).
	r := rewardRoster{division: division, actors: make(map[uint32]rewardActor, len(characters)),
		characters: make([]*enterworld.Character, 0, len(characters))}
	parties := []RewardParty(nil)
	if rt.RewardParties != nil {
		parties = rt.RewardParties(division)
	}
	memberParty := make(map[uint32]*RewardParty)
	for i := range parties {
		for _, gid := range parties[i].Members {
			memberParty[gid] = &parties[i]
		}
	}
	rt.deps.Read(division, func() {
		for _, c := range characters {
			if c == nil || c.DeletePending {
				continue
			}
			if rt.RewardActorPresent != nil && !rt.RewardActorPresent(division, c.Name) {
				continue
			}
			gid := enterworld.ObjectIDForCharacter(c)
			r.actors[gid] = rewardActor{world: domain.CharacterWorldInstance(c), character: c, party: memberParty[gid]}
			r.characters = append(r.characters, c)
		}
	})
	return r
}

/*
================
rewardActorPose

The actor's live position at the moment a settlement or share decision
reads it. The roster build used to resolve every division member's spawn
(a world-key build and a mover lookup each) although only the winner and
its party are ever range-checked (#2030); resolving at the read keeps the
value at kill-decision time, which is what the range rules judge.
================
*/
func (rt *Runtime) rewardActorPose(division string, a rewardActor, now int64) simulation.Spawn {
	return rt.liveSpawn(simulation.WorldKey(division, a.character.Name), a.character, now)
}

/*
================
monsterRewardGroup
================
*/
type monsterRewardGroup struct {
	order                                        uint64
	party                                        *RewardParty
	damage, representative, representativeDamage uint32
}

/*
================
monsterRewardGroups

Group experience-sharing parties while retaining the strongest individual
contributor as their loot representative.
================
*/
func monsterRewardGroups(rows []simulation.MonsterContribution, actors map[uint32]rewardActor) []monsterRewardGroup {
	// The reference server visits the source map by unsigned GID. Equal representative
	// contributions keep the first source, even if input snapshots are shuffled.
	rows = append([]simulation.MonsterContribution(nil), rows...)
	sort.Slice(rows, func(i, j int) bool { return rows[i].CreditGID < rows[j].CreditGID })
	byOrder := make(map[uint64]*monsterRewardGroup)
	for _, row := range rows {
		a, ok := actors[row.CreditGID]
		if !ok || row.Damage == 0 {
			continue
		}
		order := uint64(reflect.ValueOf(a.character).Pointer())
		var party *RewardParty
		if a.party != nil && a.party.Options&1 != 0 {
			party = a.party
			order = party.Order
		}
		g := byOrder[order]
		if g == nil {
			g = &monsterRewardGroup{order: order, party: party}
			byOrder[order] = g
		}
		g.damage += row.Damage
		if row.Damage > g.representativeDamage {
			g.representative = row.CreditGID
			g.representativeDamage = row.Damage
		}
	}
	var out []monsterRewardGroup
	for _, g := range byOrder {
		out = append(out, *g)
	}
	sort.Slice(out, func(i, j int) bool { return out[i].order < out[j].order })
	return out
}

/*
================
withinPartyRewardRange

The reference server measures planar distance with Y zero. Dungeon deltas use local X/Z.
================
*/
func withinPartyRewardRange(a, b simulation.Spawn) bool {
	distance, ok := planarRewardDistance(a, b)
	return ok && distance <= 1000
}

/*
================
planarRewardDistance

The reference server's planar distance with Y zero (dungeon deltas use
local X/Z); false when the two points share no plane.
================
*/
func planarRewardDistance(a, b simulation.Spawn) (float64, bool) {
	if !worldgeom.SamePlane(a.RegionID, b.RegionID) {
		return 0, false
	}
	dx, dz := float64(float32(b.X))-float64(float32(a.X)), float64(float32(b.Z))-float64(float32(a.Z))
	if simulation.PlaneKindOf(a.RegionID) == simulation.PlaneOutdoor {
		dx += float64(worldgeom.SectorX(b.RegionID)-worldgeom.SectorX(a.RegionID)) * 1920
		dz += float64(worldgeom.SectorY(b.RegionID)-worldgeom.SectorY(a.RegionID)) * 1920
	}
	x, z := float32(dx), float32(dz)
	squared := float32(float64(x)*float64(x) + float64(z)*float64(z))
	return math.Sqrt(float64(squared)), true
}

/*
================
rewardRecipientPresent

Whether an actor may take a kill's experience: alive, in the kill's world and
within the party share range of the spot it is measured from (the winner for
a party, the killer for a solo contributor).
================
*/
func (rt *Runtime) rewardRecipientPresent(division string, a rewardActor, world uint32, spot simulation.Spawn, now int64) bool {
	return a.world == world && enterworld.CharacterAlive(a.character) && withinPartyRewardRange(spot, rt.rewardActorPose(division, a, now))
}

/*
================
isPartyMonster

The reference server's party-monster test: the rarity byte's high nibble is exactly
1. The level-difference scale then halves EXP (0.5f)
when the monster's level is below the receiver's (or the party average).
================
*/
func isPartyMonster(instance monster.Instance) bool {
	return instance.Rarity()&0xF0 == 0x10
}

/*
================
rewardLevel
================
*/
func rewardLevel(c *enterworld.Character) int64 {
	if c.Level == nil || *c.Level < 1 {
		return 1
	}
	return *c.Level
}

/*
================
partyRewardFactors

The reference server spills bonus and level shares independently to float32.

evenFloor is a deliberate beta deviation (the growth switch turns it on):
the native party kill EXP distribution weights each share by level alone,
so a level 1 beside a level 23 took 1/24 of its own kill EXP and party
power-levelling fell ~13x behind soloing. With the floor no member's share
drops below an even 1/N split; higher levels keep their larger share.
================
*/
func partyRewardFactors(members []rewardActor, target monster.Instance, evenFloor bool) []float32 {
	var chinese, other, sum, maxLevel int64
	for _, a := range members {
		l := rewardLevel(a.character)
		sum += l
		maxLevel = max(maxLevel, l)
		if enterworld.NativeCountryByte9C(a.character) == 0 {
			chinese++
		} else {
			other++
		}
	}
	if sum == 0 {
		return nil
	}
	bonus := float32(1)
	if other > 0 {
		bonus = float32(1 + float64(other-1)*float64(float32(.2)) + float64(float32(float64(chinese)*float64(float32(.1)))))
	} else if chinese > 0 {
		bonus = float32(1 + float64(chinese-1)*float64(float32(.1)))
	}
	penalty := float32(1)
	if isPartyMonster(target) && int64(target.Ref.Level) < sum/int64(len(members)) {
		penalty = .5
	}
	var out []float32
	for _, a := range members {
		share := float32(float64(rewardLevel(a.character)) / float64(sum))
		if even := float32(1 / float64(len(members))); evenFloor && share < even {
			share = even
		}
		b := bonus
		if float64(share) > .7 && len(members) >= 3 && maxLevel >= 21 {
			b = float32(1 + (float64(bonus)-1)*.5)
		}
		out = append(out, float32(float64(share)*float64(b)*float64(penalty)))
	}
	return out
}

/*
================
RecipientFrames

Private rewards remain addressed to their owner through publication.
================
*/
type RecipientFrames struct {
	CharacterID int64
	Frames      []wire.Frame
}

/*
================
recipientDivisionFrames
================
*/
func recipientDivisionFrames(division string, recipients []RecipientFrames) []simulation.DivisionFrames {
	var out []simulation.DivisionFrames
	for _, recipient := range recipients {
		batch := simulation.DivisionFrames{DivisionID: division, OnlyCharacterID: recipient.CharacterID}
		for _, frame := range recipient.Frames {
			batch.Frames = append(batch.Frames, simulation.Frame{Opcode: frame.Opcode, Payload: frame.Payload, Current: frame.Current, OnceKey: frame.OnceKey, Scope: frame.Scope})
		}
		out = append(out, batch)
	}
	return out
}

/*
================
monsterSettlement
================
*/
type monsterSettlement struct {
	actorFrames, public []wire.Frame
	otherPublic         []wire.Frame
	others              []RecipientFrames
	drops               []grounditem.Item
	// questShares: the quest-kill shares this settlement's door
	// deferred (#4883). The lane that held the door runs them
	// (settleQuestKillShares) before it publishes the kill.
	questShares []questKillShareJob
	// achievementKills: this settlement's credited kills for the
	// achievement tracker (#3502 slice C). The lane that held the
	// door runs them (trackAchievementKills) beside the quest-kill
	// shares.
	achievementKills []achievementKill
	// uniqueHonor: this settlement's planned kill honor, the
	// unique-kill award (#5860) and the Forgotten World boss award
	// (fgw_honor.go). Planned inside the door from its roster snapshot;
	// the lane that held the door pays it after the door closes
	// (payNasrunUniqueHonor), because the honor engine takes its own
	// store door.
	uniqueHonor []killHonorPlan
}

/*
================
easePenaltyForMonsterKill

The original eases a murder penalty by the level gap for the kill's reward
representative (the top contributor of the top-damage group, the player
its death path picks for the drops), not for the player whose blow landed
last. Frames for a representative who is not the actor go to its own
session.
================
*/
func (rt *Runtime) easePenaltyForMonsterKill(division string, actor, killer *enterworld.Character, target monster.Instance, out *monsterSettlement) {
	if killer == nil || killer.PK == nil || killer.PK.Penalty == 0 {
		return
	}
	before := killer.PVPState()
	relief := pk.MonsterKillRelief(target.Ref.Level, uint8(min(rewardLevel(killer), 0xff)))
	frames := pkRecordFrames(killer, pk.AddPenalty(killer, relief, rt.Now()))
	rt.notePKRecord(division, killer)
	if killer == actor {
		out.actorFrames = append(out.actorFrames, frames...)
	} else if len(frames) > 0 {
		out.others = append(out.others, RecipientFrames{killer.ID, frames})
	}
	if before != killer.PVPState() {
		out.public = append(out.public, playerPVPStateFrame(killer))
	}
}

/*
================
settleMonsterInsideDoor

Run inside the damage/cost UpdateMany. Native pays every group, then returns
the representative of the greatest unsigned damage group for loot ownership.
================
*/
func (rt *Runtime) settleMonsterInsideDoor(division string, actor *enterworld.Character, roster rewardRoster, impact simulation.MonsterDamageResult, pose monster.Pose, now int64) monsterSettlement {
	return rt.settleMonsterInsideDoorCounted(division, actor, roster, impact, pose, now, true)
}

/*
================
settleMonsterInsideDoorCounted

settleMonsterInsideDoor with the weekly seal board's counting switch
(sealboard.go): the GM kill path settles with it off, so a GM-made drop
never reaches the board.
================
*/
func (rt *Runtime) settleMonsterInsideDoorCounted(division string, actor *enterworld.Character, roster rewardRoster, impact simulation.MonsterDamageResult, pose monster.Pose, now int64, countSeals bool) monsterSettlement {
	var out monsterSettlement
	if impact.Fatal && impact.Instance.Ref.TreasureChest != monster.TreasureNone {
		// Port-only, custom (Treasure Rush): a chest pays its own contents
		// and nothing native (treasure_chest.go).
		return rt.settleTreasureChest(division, actor, impact, pose, now)
	}
	if !impact.Fatal || impact.Instance.Ref.Scripted() {
		return out
	}
	// Port-only (#3910): a kill inside a Battle Arena match's layer
	// scores for the arena (battlearena_score.go).
	arenaKiller := actor
	if roster.arenaKillerSet {
		arenaKiller = roster.arenaKiller
	}
	out.public = append(out.public, rt.battleArenaMonsterKill(division, arenaKiller, impact,
		simulation.Spawn{RegionID: pose.RegionID, X: pose.X, Y: pose.Y, Z: pose.Z}, now)...)
	if actor != nil && countSeals && !roster.companionKill && !impact.Instance.Ref.Structure {
		rt.refreshWolfHunt(division, actor)
	}
	arena := rt.sookPopulation(division, impact.Population)
	if arena != nil {
		arena.program.Kill(now)
		if owner := rt.findCharacter(division, arena.name); owner != nil && owner.SookChest != nil {
			owner.SookChest.Kills, owner.SookChest.ElapsedMs = arena.program.Kills, now-arena.program.Started
		}
		if arena.program.Kills%5 == 0 {
			arena.powerupsOwed++
		}
		if impact.Instance.Ref.MonsterType == 3 && !arena.bossPowerups[impact.Instance.Gid] {
			arena.bossPowerups[impact.Instance.Gid] = true
			arena.powerupsOwed++
		}
	}
	// One snapshot of the live tunables for the whole kill (thiefparty.go).
	settings := tunables.Current()
	for _, award := range rt.grantBerserkForKill(actor, roster, impact) {
		if award.CharacterID == actor.ID {
			out.actorFrames = append(out.actorFrames, award.Frames...)
		} else {
			out.others = append(out.others, award)
		}
	}
	// The reference server's PvP kill rewards: the killing blow's job wearer earns job EXP for a
	// thief or hunter monster (pkreward.go). Only a player's own blow reaches
	// it in the original; a pet's or COS's fatal hit pays no job EXP.
	if actor != nil && !roster.companionKill {
		// The roster's party, not a fresh read: the door named its members,
		// and a player who joined since is not among them (kill_door.go).
		party := roster.actors[enterworld.ObjectIDForCharacter(actor)].party
		jobFrames, others := rt.payMonsterJobKillInDoor(division, actor, party, impact.Instance, pose, now)
		out.actorFrames = append(out.actorFrames, jobFrames...)
		out.others = append(out.others, others...)
	}
	// Port-only, custom (enraged_settlement.go): an Enraged unique's
	// death pays its ranked entries; nil keeps the native single winner.
	enraged, ownHonor := rt.settleEnragedRanks(division, roster, impact, pose, now)
	// Port-only, not native (uniquedamagerank.go): every ranked contributor
	// sees the unique's damage ranking, whoever owns the loot.
	rankFrames, rankOthers := rt.uniqueDamageRankFrames(actor, roster, impact, enraged)
	out.actorFrames = append(out.actorFrames, rankFrames...)
	out.others = append(out.others, rankOthers...)
	// Port-only, not native (nasrun_tokens.go): the Devil's Spirit honor,
	// planned from where the unique died and paid after this door. An
	// Enraged death under an honor table pays its ranks' honor instead
	// (enraged_honor.go), and nothing when it ranked nobody.
	died := simulation.Spawn{RegionID: pose.RegionID, X: pose.X, Y: pose.Y, Z: pose.Z}
	if enraged != nil {
		out.uniqueHonor = rt.planEnragedHonor(division, enraged, impact, now)
	}
	if !ownHonor {
		out.uniqueHonor = append(out.uniqueHonor, rt.planNasrunUniqueHonor(division, roster, impact, died, arena != nil, now)...)
	}
	out.uniqueHonor = append(out.uniqueHonor, rt.planFGWBossHonor(division, roster, impact, died, now)...)
	// Port-only, not native (nasrun_drops.go): the Devil's Spirit lucky
	// drops, rolled for the same contributors as the honor.
	dropFrames, dropOthers := rt.payNasrunLuckyDropsInsideDoor(division, actor, roster, impact, died, arena != nil, now)
	out.actorFrames = append(out.actorFrames, dropFrames...)
	out.others = append(out.others, dropOthers...)
	groups := monsterRewardGroups(impact.Contributions, roster.actors)
	var winner uint32
	var best uint32
	for _, g := range groups {
		if g.damage > best {
			best = g.damage
			winner = g.representative
		}
	}
	if a, ok := roster.actors[winner]; ok {
		rt.easePenaltyForMonsterKill(division, actor, a.character, impact.Instance, &out)
	}
	origin := simulation.Spawn{RegionID: pose.RegionID, X: pose.X, Y: pose.Y, Z: pose.Z}
	originWorld := uint32(impact.Population.ID)
	if a, ok := roster.actors[winner]; ok {
		origin = rt.rewardActorPose(division, a, now)
		originWorld = a.world
	}
	var count uint16
	for _, g := range groups {
		var members []rewardActor
		var factors []float32
		if g.party == nil {
			a := roster.actors[g.representative]
			// Port-only, not native (owner 2026-11-28; native defects are
			// fixed): the v1.188 server pays a solo damage row with no
			// presence test (its kill walk checks only that the
			// attacker is a logged-in player, and the rows are cleared only
			// when the monster is released), so a player who died and went
			// back to town still earned the kill. A solo contributor other
			// than the killer now has to be alive, in the killer's world and
			// within share range of it, as a party member has to be.
			if actor != nil && a.character != actor && !rt.rewardRecipientPresent(division, a,
				domain.CharacterWorldInstance(actor), rt.rewardActorPose(division, rewardActor{character: actor}, now), now) {
				continue
			}
			members = []rewardActor{a}
			factor := float32(1)
			if a.party != nil {
				factor = float32(1 + float64(len(a.party.Members)-1)*float64(float32(.03)))
			}
			if isPartyMonster(impact.Instance) && int64(impact.Instance.Ref.Level) < rewardLevel(a.character) {
				factor *= .5
			}
			factors = []float32{factor}
		} else {
			for _, gid := range g.party.Members {
				if a, ok := roster.actors[gid]; ok && rt.rewardRecipientPresent(division, a, originWorld, origin, now) {
					members = append(members, a)
				}
			}
			count = uint16(len(members)) // each party call overwrites, even a non-winning group
			factors = partyRewardFactors(members, impact.Instance, rt.PartyShareFloor)
		}
		for i, a := range members {
			base, baseSkill := monsterContributionReward(a.character, impact.Instance, rt.deps.LevelData(), g.damage, factors[i], a.party != nil && a.party.Options&1 != 0)
			exp, sexp := paramJobRewardBonus(a.character, base, baseSkill, now)
			sexp += rt.socketSkillExpBonus(a.character, baseSkill)
			// The winter Snow Flake Event's +20% while it runs
			// (winter_missions.go).
			exp, sexp = rt.winterExpUpBonus(division, base, baseSkill, exp, sexp, now)
			// Port-only, custom: a Server Mission reward event's bonus
			// (Blacksmith's Blessing, alchemy_event.go).
			exp, sexp = rt.killExpEventBonus(division, base, baseSkill, exp, sexp, now)
			// Port-only, not native (thiefparty.go): the member's party's thieves.
			exp = thiefPartyExp(exp, rt.thiefPartyPercent(division, a.party, settings))
			// Academy cumulated buff (#2270): the member accumulates (or
			// drains a received row for the returned bonus) on the native
			// per-member share, before the grant lands.
			var buffFrames []wire.Frame
			if rt.TrainingCampKill != nil && (exp != 0 || sexp != 0) {
				var bonusExp, bonusSkillExp int64
				bonusExp, bonusSkillExp, buffFrames = rt.TrainingCampKill(division, a.character, exp, sexp, int64(impact.Instance.Ref.ExpToGive), now)
				exp += bonusExp
				sexp += bonusSkillExp
			}
			if arena != nil {
				exp = sookarena.Experience(impact.Instance, exp)
				sexp = sookarena.Experience(impact.Instance, sexp)
				sexp = min(sexp, math.MaxInt32)
			}
			var frames []wire.Frame
			grant := rt.UpdateExperience
			if rt.UpdateHuntExperience != nil {
				grant = rt.UpdateHuntExperience
			}
			if grant != nil && (exp != 0 || sexp != 0) {
				before := huntProgressOf(a.character)
				frames, _ = grant(a.character, exp, sexp, impact.Instance.Gid)
				if rt.KillStats && before.eligible() {
					rt.killStats.noteHunt(before, a, rt.deps.LevelData())
				}
			}
			frames = append(frames, buffFrames...)
			// Port-only, not native (killstats.go): the award counts in
			// the recipient's band whether or not a sink is wired.
			rt.countKillStatAward(a.character, exp, sexp, now)
			out.public = append(out.public, wire.ProgressionBroadcastFrames(frames)...)
			if a.character != actor {
				out.otherPublic = append(out.otherPublic, wire.ProgressionBroadcastFrames(frames)...)
			}
			if a.character == actor {
				out.actorFrames = append(out.actorFrames, frames...)
			} else if private := wire.ProgressionPrivateFrames(frames); len(private) > 0 {
				out.others = append(out.others, RecipientFrames{a.character.ID, private})
			}
			// Reference server: the recipient's attack pets share the award even when
			// the owner's own EXP came to nothing.
			petFrames, petArea := rt.awardAttackPetExperience(a.character, impact.Instance, g.damage, factors[i], now)
			out.public = append(out.public, petArea...)
			if a.character == actor {
				out.actorFrames = append(out.actorFrames, petFrames...)
			} else if len(petFrames) > 0 {
				out.others = append(out.others, RecipientFrames{a.character.ID, petFrames})
			}
		}
	}
	// An Enraged unique's classic loot goes to its first rank's
	// representative; the unique's killer stays the native winner.
	a, lootOK := roster.actors[winner]
	if enraged != nil {
		a, lootOK = enraged.places[0].representative, true
	}
	if lootOK && arena == nil {
		// Loot generation's player-level admission and ownership both use the
		// selected representative, never the actor who supplied the fatal hit.
		planned, pity := rt.planKillLoot(a.character, impact.Instance, pose, now, enraged.classicMode())
		if !countSeals {
			// The GM kill path (sealboard.go's exclusion): its loot is
			// made, not hunted, so no pity counter moves and no forced
			// drop lands. A GM-spawned monster never planned either
			// (sealpity.go).
			pity = sealPityDelta{}
			planned = dropSealPityForced(planned)
		}
		// Port-only, not native (#2547): a Gourd pays one box to every
		// character who damaged it, each under their own account's cap;
		// the boxes join the plan here, after admission and the drop
		// cap, so neither can take them.
		planned = append(planned, rt.halloweenGourdBoxes(a.character, impact.Instance, planned, impact.Contributions, roster.actors,
			simulation.Spawn{RegionID: pose.RegionID, X: pose.X, Y: pose.Y, Z: pose.Z, Angle: pose.Heading}, time.UnixMilli(now).UTC())...)
		rt.applyMonsterGoldBonus(division, a.character, impact.Instance.IsUnique(), planned)
		rt.applyThiefPartyGold(division, a.character, planned, settings)
		if enraged != nil {
			planned = enraged.reserve(enraged.places[0], planned)
		}
		frames, drops, _ := rt.applyMonsterKillInsideDoor(division, a.character, 0, 0, &impact.Instance, planned, pity, now)
		out.drops = drops
		// The weekly seal board (sealboard.go) counts the committed loot
		// here, before quest-supply drops join out.drops below: those
		// never count. A GM-spawned monster's loot is conjured, not
		// hunted, so it never counts either, however it died.
		if countSeals && !impact.Instance.GMSpawned {
			rt.countSealDrops(a.character, drops, now)
			// The Sun counting hook (sundrops.go) counts the same
			// committed loot the same way, Sun tier only and with the
			// item named, for the #2538 measurement cycle.
			rt.countSunDrops(a.character, drops, now)
		}
		// The Halloween daily cap (halloween.go) counts the same
		// committed loot the same way: every minted box, GM-spawned
		// kills excluded, lands on its owner's account before the
		// next kill. An owner whose mint reached the cap is told so
		// once, with the reset time (#2547).
		if !impact.Instance.GMSpawned {
			owners := make(map[uint32]*enterworld.Character, len(roster.actors))
			for gid, member := range roster.actors {
				owners[gid] = member.character
			}
			for _, reached := range rt.countHalloweenBoxes(owners, drops, now, impact.Instance.Ref.Codename == halloweenGourdCodename) {
				frame := halloweenBoxCapFrame(reached.gourd)
				if reached.owner == actor {
					out.actorFrames = append(out.actorFrames, frame)
				} else {
					out.others = append(out.others, RecipientFrames{reached.owner.ID, []wire.Frame{frame}})
				}
			}
		}
		if a.character == actor {
			out.actorFrames = append(out.actorFrames, frames...)
		} else if len(frames) > 0 {
			out.others = append(out.others, RecipientFrames{a.character.ID, frames})
		}
	}
	if enraged != nil {
		enraged.countSeals = countSeals && !impact.Instance.GMSpawned
		out.drops = append(out.drops, rt.payEnragedBonus(division, enraged, impact, pose, now)...)
		rt.queueEnragedReveals(division, enraged, out.drops)
	}
	if w, ok := roster.actors[winner]; ok && arena == nil {
		rt.recordUniqueDefeat(division, w.character, impact, now, countSeals)
	}
	if actor != nil && arena == nil && rt.questKillCounts(roster, impact.Instance.Ref.Codename) {
		frames, drops, share := rt.creditQuestKillInsideDoor(division, actor, impact.Instance, pose, now)
		out.actorFrames = append(out.actorFrames, frames...)
		out.drops = append(out.drops, drops...)
		if share != nil {
			out.questShares = append(out.questShares, *share)
		}
	}
	// Port-only, not native (killstats.go): the kill counts once, in
	// the fatal actor's band - or the winning representative's when a
	// companion landed the blow (actor is nil there).
	killer := actor
	if killer == nil {
		if a, ok := roster.actors[winner]; ok {
			killer = a.character
		}
	}
	rt.countKillStatKill(killer, now)
	// The Forgotten World's in-world triggers see every fatal settlement,
	// including a companion's killing blow (the roster's winning
	// representative is then the pet's owner). This is the one hook, so a
	// kill counts once however it died.
	if killer != nil {
		rt.triggerTempleKill(division, killer, impact.Instance, now)
	}
	// Snow Slave kills fill the shared gauge. Only So-ok pays personal Honor.
	rt.reportWinterKill(division, killer, impact.Instance, now)
	// The achievement tracker (achievements.go, #3502 slice C) sees
	// the same credited kill: a hunted monster only - the GM kill
	// lane settles with the counting switch off, and a conjured
	// monster is not hunted, the seal board's rule for the loot
	// counted above. An Enraged variant counts as its base unique
	// (AchievementRefObjID, port-only, custom: SRO_SERVER_MISSIONS, F39).
	if countSeals && killer != nil && !impact.Instance.GMSpawned {
		out.achievementKills = append(out.achievementKills, achievementKill{killer: killer, monsterRefObjID: impact.Instance.Ref.AchievementRefObjID(), nowMs: now})
	}
	rt.Monsters.ArmNestFromReward(division, impact.Instance.Gid, count)
	// A linked god's death struck its body dead in the same killer's
	// name (the impact carries the strike): the body settles here as
	// the killer's own kill, folded into the same publication.
	if linked := impact.LinkedFatal; linked != nil && linked.Fatal {
		rt.settleLinkedBody(division, actor, roster, linked, now, countSeals, &out)
	}
	return out
}

/*
================
settleLinkedBody

Settles a struck linked body (impact.LinkedFatal) at its own resting
place as the same killer's kill: its drops, experience and quest
shares fold into the god's settlement, its death frame joins the
kill's frames, and its defeat is queued like any kill's so the corpse
retires on the same clock.
================
*/
func (rt *Runtime) settleLinkedBody(division string, actor *enterworld.Character, roster rewardRoster, linked *simulation.MonsterDamageResult, now int64, countSeals bool, out *monsterSettlement) {
	pose := monster.Pose{}
	if mover, exists := rt.Monsters.Mover(division, linked.Instance.Gid); exists {
		pose = mover.LivePoseAt(now, nil)
	}
	body := rt.settleMonsterInsideDoorCounted(division, actor, roster, *linked, pose, now, countSeals)
	out.absorbLinked(body)
	frame := monsterLifeDeadFrame(linked.Instance.Gid)
	out.actorFrames = append(out.actorFrames, frame)
	out.public = append(out.public, frame)
	rt.queueMonsterDefeat(division, linked.Instance.Gid, now+monsterDeathPresentationRetention.Milliseconds())
}

/*
================
absorbLinked

Folds a linked body's settlement into its god's: every lane of
frames, the drops and the deferred quest shares join the same
publication.
================
*/
func (out *monsterSettlement) absorbLinked(body monsterSettlement) {
	out.actorFrames = append(out.actorFrames, body.actorFrames...)
	out.public = append(out.public, body.public...)
	out.otherPublic = append(out.otherPublic, body.otherPublic...)
	out.others = append(out.others, body.others...)
	out.drops = append(out.drops, body.drops...)
	out.questShares = append(out.questShares, body.questShares...)
	out.achievementKills = append(out.achievementKills, body.achievementKills...)
	out.uniqueHonor = append(out.uniqueHonor, body.uniqueHonor...)
}

// --- Exclude administrative, summoned and event monsters from monthly credit. ---
func monthlySpawn(hit simulation.MonsterDamageResult) bool {
	m := hit.Instance
	return uint32(hit.Population.ID) == domain.DefaultWorldInstance && !m.GMSpawned && m.SummonerGID == 0 && m.NaturalUnique && !m.Arena
}

/*
================
recordUniqueDefeat

The live notice can show the job alias. History must never turn it into
a profile link, even after the owner changes jobs or leaves the suit.
Keep the private name for EventBot and the id for credit.
================
*/
func (rt *Runtime) recordUniqueDefeat(division string, owner *enterworld.Character, impact simulation.MonsterDamageResult, now int64, countSeals bool) {
	if !impact.Instance.Announces() {
		return
	}
	display, history := publicNames(owner)
	ref, announced := rt.Monsters.RecordUniqueKiller(division, impact.Instance.Gid, owner.Name, display)
	if !announced || rt.RecordUniqueKill == nil {
		return
	}
	eligible := countSeals && domain.CharacterWorldInstance(owner) == domain.DefaultWorldInstance && monthlySpawn(impact)
	kill := domain.UniqueKill{AtMs: now, RefObjID: ref, KillerCharID: owner.ID, KillerName: history}
	rt.RecordUniqueKill(division, owner.Name, kill, eligible)
}
