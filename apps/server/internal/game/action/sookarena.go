/*
===========================================================================

sookarena.go - So-ok survival admission and leased instance lifecycle

Port-only, not native. The pure programme lives in game/sookarena; this
adapter owns character commits, existing relocation and population cleanup.
Run fields are accessed only while holding their division operation lock.

===========================================================================
*/
package action

import (
	"fmt"
	"math"
	"sync"
	"sync/atomic"

	log "github.com/sirupsen/logrus"
	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/grounditem"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/sookarena"
	"opensro.online/server/internal/game/tunables"
	"opensro.online/server/internal/game/world/instance"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/simulation"
)

/*
================
sookArenaRuntime
================
*/
type sookArenaRuntime struct {
	draining atomic.Bool
	runs     sync.Map
	byWorld  sync.Map
	pool     sookarena.Pool
	resolve  func(*enterworld.Character, simulation.Spawn) (simulation.Spawn, bool)
}

/*
================
sookArenaRun
================
*/
type sookArenaRun struct {
	handicap       uint8
	clearing       bool
	pause          *sookPause
	lastChestPush  int64
	lastRemaining  int
	division, name string
	ownerID        int64
	lease          instance.Lease
	center         simulation.Spawn
	program        sookarena.Run
	refs           []monster.MonsterRef
	sequence       int
	bossPowerups   map[uint32]bool
	paid           bool
	powerupsOwed   int
	props          map[uint32]int64
	nextTick       int64
	firePitAt      simulation.Spawn
	firePitUntil   int64
	firePitNext    int64
}

/*
================
ConfigureSookArena - called once at startup, after monster/navigation wiring.
================
*/
func (rt *Runtime) ConfigureSookArena(value string) {
	if !sookarena.Enabled(value) || rt.Monsters == nil {
		return
	}
	authority, ok := rt.deps.(interface {
		ResolvePublicEventSpawn(*enterworld.Character, simulation.Spawn) (simulation.Spawn, bool)
	})
	if !ok {
		return
	}
	rt.sookArena = &sookArenaRuntime{pool: sookarena.BuildPool(rt.Monsters.CreatableRefs()), resolve: authority.ResolvePublicEventSpawn}
}

/*
================
sookTalkOptions
================
*/
func (rt *Runtime) sookTalkOptions(npc string, gm bool) []NpcQuestOption {
	if rt.sookArena == nil || npc != sookarena.NPC {
		return nil
	}
	options := []NpcQuestOption{{Codename: sookarena.Service, TitleSymbol: "UIIT_PORT_SOOK_ARENA", PromptSymbol: "UIIT_CTL_WK_EVENT", Immediate: true}}
	if gm {
		for stage := 2; stage <= sookarena.StageCount; stage++ {
			option := options[0]
			option.SookStage = stage
			option.TitleSymbol = fmt.Sprintf("UIIT_PORT_SOOK_STAGE_%d", stage)
			options = append(options, option)
		}
	}
	return options
}

/*
================
sookRun - a stale packed ID never grants a replacement world's rewards.
================
*/
func (rt *Runtime) sookRun(division string, c *enterworld.Character) *sookArenaRun {
	if rt.sookArena == nil || c == nil {
		return nil
	}
	value, ok := rt.sookArena.runs.Load(simulation.WorldKey(division, c.Name))
	if !ok {
		return nil
	}
	run := value.(*sookArenaRun)
	if uint32(run.lease.ID) != domain.CharacterWorldInstance(c) {
		return nil
	}
	lease, live := rt.Monsters.PopulationLease(division, run.lease.ID)
	if !live || lease != run.lease {
		return nil
	}
	return run
}

/*
================
enterSookArena - the dialog has already verified the selected So-ok.
================
*/
func (rt *Runtime) enterSookArena(division string, c *enterworld.Character) []wire.Frame {
	return rt.enterSookStage(division, c, 1)
}

func (rt *Runtime) enterSookStage(division string, c *enterworld.Character, stage int) []wire.Frame {
	unlock := rt.lockDivision(division)
	defer unlock()
	return rt.enterSookArenaInsideDoor(division, c, stage)
}

/*
================
enterSookArenaInsideDoor - entry and checkpoint resume share admission checks.
================
*/
func (rt *Runtime) enterSookArenaInsideDoor(division string, c *enterworld.Character, stage int) []wire.Frame {
	refuse := func(text string) []wire.Frame {
		return []wire.Frame{sookBanner(text), {Opcode: wire.OpNpcDialog, Payload: wire.EncodeNpcDialogAnswer("SN_TALK_COMMON_DENY")}}
	}
	if stage < 1 || stage > sookarena.StageCount || stage > 1 && !c.GMPrivilege {
		return refuse("Only GMs can select a later Survival Arena stage.")
	}
	selected, selectedOK := rt.Selected.Get(division, c.Name)
	npc, liveNPC := rt.npcForCurrentViewer(division, c, selected)
	if !selectedOK || !liveNPC || npc.Codename != sookarena.NPC || !rt.npcWithinHitRange(division, c, npc) {
		return refuse("Select Event So-ok nearby to enter the Survival Arena.")
	}
	resume := c.SookChest != nil && c.SookChest.Checkpoint && !c.SookChest.Pending
	if resume && stage > 1 {
		return refuse("Finish your saved checkpoint before starting a GM stage.")
	}
	if c.SookChest != nil && c.SookChest.Pending {
		return rt.arenaChestFrames(c, nil, "")
	}
	if rt.sookArena == nil || !enterworld.CharacterAlive(c) || c.DeletePending || domain.CharacterWorldInstance(c) != domain.DefaultWorldInstance || rt.jobDressed(c) || c.World != nil && c.World.InstanceReturn != nil {
		return refuse("Survival Arena: enter alive, outside a job or another event.")
	}
	if rt.Stalls.Keeping(division, c.Name) || rt.Exchanges.Trading(division, c.Name) {
		return refuse("Close your stall or exchange first.")
	}
	if _, open := rt.Stalls.Visiting(division, c.Name); open {
		return refuse("Close the stall first.")
	}
	if _, open := rt.storageSession(division, c.Name); open {
		return refuse("Close storage first.")
	}
	if stage == 1 && !resume && !rt.sookEntryLeft(c) {
		return refuse(sookEntriesSpentText)
	}
	// Normal progression keeps the last populated band when a later stage is empty.
	var refs []monster.MonsterRef
	for band := stage - 1; band >= 0 && len(refs) == 0; band-- {
		refs = rt.sookArena.pool.StageNormals(int(rewardLevel(c)), band)
	}
	if len(refs) == 0 {
		return refuse("Survival Arena: no suitable encounters are installed for your level.")
	}
	// Port-only venue: the owned Colosseum safezone table locates its centre at 960/960.
	// It lies in the battle-zone worlds 30/31, where no field roster NPC
	// stands (#5392), so no roster scan guards it.
	center, valid := rt.sookArena.resolve(c, simulation.Spawn{RegionID: 25580, X: 960, Y: 0, Z: 960})
	if !valid {
		// Port-only: v1.150 has no Colosseum. Reuse the native arena
		// floor in the solo lease, separate from the flag war population.
		center, valid = rt.sookArena.resolve(c, flagWarPoleSpawns[0])
	}
	if !valid {
		return refuse("Survival Arena: the public arena navigation is unavailable.")
	}
	var lease instance.Lease
	for _, def := range []instance.DefinitionID{30, 31} {
		var status instance.Status
		lease, status = rt.OpenInstanceWorld(InstanceOpenRequest{Division: division, Definition: def})
		if status == instance.Success {
			break
		}
	}
	if lease.Generation == 0 {
		return refuse("Survival Arena: all solo arenas are occupied. Try again shortly.")
	}
	active, accountID := c.SookArenaActive, c.AccountID
	// The instance lane commits its anchor before relocation; mark that crash window too.
	if !rt.deps.Update(c, "sook-entry-pending", func() bool {
		if c.DeletePending {
			return false
		}
		c.SookArenaActive = true
		return true
	}) {
		rt.closeInstanceWorld(division, lease)
		return refuse("Survival Arena: entry could not be saved. Try again.")
	}
	// The account owns the daily count (#3322): the entry is spent in
	// the relocation's own door, so of two characters of one account
	// entering together only those the remaining entries cover get in.
	var spentDay int32
	var shown uint8
	spent, exhausted := false, false
	status := rt.transferCharacterToInstanceAdmitted(division, c, lease, center, func() bool {
		account := rt.deps.SookArenaAccount(accountID)
		if resume || stage > 1 {
			shown = sookarena.Used(account.Day, account.Entries, rt.Now())
			return true
		}
		nextDay, nextEntries, ok := sookarena.Admit(account.Day, account.Entries, rt.Now())
		if !ok {
			exhausted = true
			return false
		}
		account.Day, account.Entries = nextDay, nextEntries
		c.SookArenaActive = true
		spent, spentDay, shown = true, nextDay, nextEntries
		return true
	})
	if status != instance.Success {
		rt.deps.Update(c, "sook-entry-rollback", func() bool {
			c.SookArenaActive = active
			if spent {
				account := rt.deps.SookArenaAccount(accountID)
				account.Entries = sookarena.Refund(account.Day, account.Entries, spentDay)
			}
			return true
		})
		rt.closeInstanceWorld(division, lease)
		if exhausted {
			return refuse(sookEntriesSpentText)
		}
		return refuse("Survival Arena: entry failed; your daily entry was not spent.")
	}
	run := &sookArenaRun{division: division, name: c.Name, ownerID: c.ID, lease: lease, center: center, refs: refs, program: sookarena.New(rt.Now().UnixMilli()), bossPowerups: map[uint32]bool{}}
	run.program.Completed, run.program.Unique = stage-1, stage-1
	run.program.CheckpointInterval = tunables.Current().Int(tunables.SookCheckpointSeconds) * 1000
	if resume {
		run.program.Started = rt.Now().UnixMilli() - c.SookChest.ElapsedMs
		run.program.Completed, run.program.Kills = c.SookChest.Stage, c.SookChest.Kills
		run.program.CheckpointKills = c.SookChest.Kills
		run.program.Unique = run.program.Completed
		run.program.PausedAt, run.program.DecisionUntil = rt.Now().UnixMilli(), rt.Now().UnixMilli()+sookarena.DecisionMs
		run.pause = pauseSookSkills(c)
	} else if !rt.deps.Update(c, "sook-chest-open", func() bool {
		c.SookChest = &domain.ArenaChest{ID: fmt.Sprintf("%d:%d:%d", c.ID, rt.Now().UnixMilli(), lease.Generation)}
		return true
	}) {
		rt.endSookArena(run, c, false)
		return refuse("Survival Arena: rewards could not be saved.")
	}
	rt.sookArena.runs.Store(simulation.WorldKey(division, c.Name), run)
	rt.sookArena.byWorld.Store(instanceWorldKey{division, lease.ID}, run)
	if stage > 1 {
		return []wire.Frame{sookBanner(fmt.Sprintf("GM entry: stage %d. First wave in 20s.", stage)), rt.arenaChestFrame(c, run, "")}
	}
	return []wire.Frame{sookBanner(fmt.Sprintf("Survival: waves x5 EXP/SP, bosses x0.25. Chest rewards. Entry %d/%d. First wave in 20s.", shown, domain.SookArenaDailyEntries)), rt.arenaChestFrame(c, run, "")}
}

// sookEntriesSpentText is the refusal once the account has spent its
// daily entries (#3322): every character of the account shares them.
const sookEntriesSpentText = "Survival Arena: your account has used all three entries for today (UTC)."

/*
================
sookEntryLeft

Whether the character's account has an entry left today (#3322), so a
spent account is refused before an arena world opens. The account
record is read only inside a write door; this one commits nothing (its
closure answers false), it only orders the read against another
character's entry. The entry itself re-checks and spends inside the
relocation door (enterSookArenaInsideDoor).
================
*/
func (rt *Runtime) sookEntryLeft(c *enterworld.Character) bool {
	left := false
	rt.deps.Update(c, "sook-entry-check", func() bool {
		account := rt.deps.SookArenaAccount(c.AccountID)
		_, _, left = sookarena.Admit(account.Day, account.Entries, rt.Now())
		return false
	})
	return left
}

/*
================
advanceSookArena - bounded by 200 solo layers; no catch-up spawn backlog.
================
*/
func (rt *Runtime) advanceSookArena(now int64) {
	if rt.sookArena == nil {
		return
	}
	rt.sookArena.runs.Range(func(_, value any) bool {
		run := value.(*sookArenaRun)
		unlock := rt.lockDivision(run.division)
		defer unlock()
		if now < run.nextTick {
			return true
		}
		run.nextTick = now + 100
		c := rt.findCharacter(run.division, run.name)
		if c == nil || rt.sookRun(run.division, c) != run {
			if c != nil {
				rt.forgetSookArena(run.division, run.name)
				return true
			}
			rt.endSookArena(run, c, false)
			return true
		}
		if _, present := rt.EntryPopulationLease(run.division, run.name); !present {
			rt.forgetSookArena(run.division, run.name)
			return true
		}
		if frames := run.setHandicap(sookHandicap(c)); len(frames) > 0 {
			rt.PushCharacterFrames(run.division, run.name, frames)
		}
		actors := rt.Monsters.PopulationInstances(run.division, run.lease, []uint16{run.center.RegionID})
		alive := 0
		for _, actor := range actors {
			if actor.CurrentHP == 0 {
				continue
			}
			alive++
			if actor.Ref.MonsterType == 3 && actor.CurrentHP <= actor.EffectiveMaxHP()/2 && !run.bossPowerups[actor.Gid] {
				run.bossPowerups[actor.Gid] = true
				if run.program.PausedAt == 0 {
					rt.spawnSookPowerup(run, c, now)
				}
			}
		}
		paused := run.program.PausedAt

		step := run.program.Advance(now, alive, !enterworld.CharacterAlive(c))
		if step.Countdown > 0 {
			rt.PushCharacterFrames(run.division, c.Name, []wire.Frame{sookBanner(fmt.Sprintf("Stage %d starts in %ds", run.program.Completed+1, step.Countdown))})
		}
		if step.StageEnd {
			rt.expireSookProps(run, math.MaxInt64)
			run.powerupsOwed = 0
			run.lastRemaining = -1
			rt.PushCharacterFrames(run.division, c.Name, []wire.Frame{sookBanner(fmt.Sprintf("End of stage %d - kill all %d remaining monsters!", run.program.Completed+1, alive))})
		}
		if run.program.ClearingAt != 0 && (run.program.PausedAt == 0 || step.Checkpoint) && alive <= 10 && alive != run.lastRemaining {
			run.lastRemaining = alive
			rt.PushCharacterFrames(run.division, c.Name, []wire.Frame{sookBanner(fmt.Sprintf("%d monsters remaining", alive))})
		}
		if step.Hunt {
			rt.huntSookMonsters(run, c, actors, now)
			if step.HuntNotice {
				rt.PushCharacterFrames(run.division, c.Name, []wire.Frame{sookBanner("One minute has passed. The remaining monsters are hunting you!")})
			}
		}
		if step.Return {
			rt.endSookArena(run, c, step.Win)
			return true
		}
		if !enterworld.CharacterAlive(c) {
			return true
		}
		if step.Checkpoint || run.program.PausedAt != 0 && c.SookChest != nil && c.SookChest.Stage < run.program.Completed {
			rt.expireSookProps(run, math.MaxInt64)
			run.powerupsOwed = 0
			if !rt.saveSookCheckpoint(run, c, run.program.Completed) {
				return true
			}
			run.pause = pauseSookSkills(c)
			run.lastChestPush = 0
		}
		if run.program.PausedAt != 0 {
			if run.lastChestPush == 0 {
				run.lastChestPush = now
				rt.PushCharacterFrames(run.division, c.Name, rt.arenaChestFrames(c, run, ""))
			}
			return true
		}
		if step.Resume {
			run.clearing = false
			delta := now - paused
			rt.shiftSookAbnormals(run.division, c, delta)
			rt.deps.Update(c, "sook-checkpoint-resume", func() bool {
				resumeSookSkills(c, run.pause, paused, delta)
				c.SookChest.Checkpoint = false
				return true
			})
			for _, at := range []*int64{&run.firePitUntil, &run.firePitNext} {
				if *at != 0 {
					*at += delta
				}
			}
			rt.expireSookProps(run, math.MaxInt64)
			frames := append(sookPowerResume(run, now), rt.refreshMovementEffects(run.division, c, now)...)
			if rt.AttackPetExpansion {
				if pet := rt.summonedAttackPet(c); pet != nil && pet.BroodStage == 0 {
					frames = append(frames, rt.petTrainingStateFrames(pet, now, c)...)
				}
			}
			rt.PushCharacterFrames(run.division, c.Name, append(frames, rt.arenaChestFrames(c, run, "")...))
		}
		if step.Powerup {
			rt.spawnSookPowerup(run, c, now)
		}
		rt.tickSookFirePit(run, c, now)
		if run.powerupsOwed > 0 {
			rt.spawnSookPowerup(run, c, now)
			run.powerupsOwed--
		}
		if frames := sookPowerEnds(run, now, false); len(frames) > 0 {
			frames = append(frames, rt.refreshMovementEffects(run.division, c, now)...)
			rt.PushCharacterFrames(run.division, c.Name, frames)
		}

		if step.Box {
			rt.spawnSookBox(run, c, now)
		}
		if step.Wave {
			if refs := rt.sookArena.pool.StageNormals(int(rewardLevel(c)), run.program.Completed); len(refs) > 0 {
				run.refs = refs
			}
			for i := 0; i < step.Count; i++ {
				ref := run.refs[run.sequence%len(run.refs)]
				rt.spawnSookMonster(run, ref, sookarena.WaveRarity(run.sequence), now)
				run.sequence++
			}
		}
		if step.Unique {
			if boss, ok := rt.sookArena.pool.StageBoss(int(rewardLevel(c)), run.program.Completed); ok {
				if !rt.spawnSookMonster(run, boss, 3, now) {
					run.program.Unique--
					return true
				}
				// The field announcement would direct this player to Mt. Roc.
				rt.PushCharacterFrames(run.division, c.Name, []wire.Frame{sookBanner(fmt.Sprintf("Stage %d boss: %s (Lv %d)", run.program.Completed+1, boss.DisplayName(), boss.Level))})
			}
		}

		rt.expireSookProps(run, now)
		return true
	})
}

/*
================
spawnSookMonster - existing actor factory validates each ground point.
================
*/
func (rt *Runtime) spawnSookMonster(run *sookArenaRun, ref monster.MonsterRef, rarity uint8, now int64) bool {
	c := rt.findCharacter(run.division, run.name)
	if rt.sookRun(run.division, c) != run {
		return false
	}
	center := rt.liveSpawn(simulation.WorldKey(run.division, run.name), c, now)
	for attempt := 0; attempt < 8; attempt++ {
		angle := float64(run.sequence*7+attempt) * 2.399963
		at := center
		radius := float64(80 + (run.sequence+attempt)%4*50)
		if run.center.RegionID == flagWarArenaRegionID {
			// Keep the native arena wave on the centre platform, inside its
			// walkable rim rather than across the recessed gates.
			radius = float64(45 + (run.sequence+attempt)%4*12)
		}
		at.X += math.Cos(angle) * radius
		at.Z += math.Sin(angle) * radius
		at, valid := rt.sookArena.resolve(c, at)
		if !valid || at.RegionID != run.center.RegionID {
			continue
		}
		// Three evenly spaced aggressive spawns per ten; the opening three include one.
		aggressive := (run.sequence*3)%10 < 3
		created := rt.Monsters.SpawnGMMonstersTracked(simulation.GMMonsterSpawn{Division: run.division, Population: run.lease, RefObjID: ref.RefObjID, Count: 1, Type: rarity, Position: at, NowMs: now, Arena: true, ArenaLevel: ref.Level, ArenaPassive: !aggressive})
		if len(created) > 0 {
			for _, gid := range created {
				if !aggressive {
					continue
				}
				// Port-only: the solo entrant is the encounter's opponent from spawn, without damage credit.
				rt.commitAggression(run.division, gid, simulation.HostilityEvent{Attacker: enterworld.ObjectIDForCharacter(c), Aggression: 1}, now)
			}
			return true
		}
	}
	return false
}

/*
================
endSookArena - return first, release only once residents are evacuated.
================
*/
func (rt *Runtime) endSookArena(run *sookArenaRun, c *enterworld.Character, win bool) {
	if value, ok := rt.sookArena.runs.Load(simulation.WorldKey(run.division, run.name)); ok && value != run {
		c = nil
		win = false
	}
	if c != nil && domain.CharacterWorldInstance(c) == uint32(run.lease.ID) {

		if !enterworld.CharacterAlive(c) {
			rt.deps.Update(c, "sook-revive", func() bool {
				rt.reviveWhereDead(run.division, c, resurrectionOffer{hp: math.MaxInt32}, rt.Now().UnixMilli())
				return true
			})
		}
		if (win || run.program.DeadAt != 0) && !run.paid {
			reward := sookarena.KillReward(run.program.Kills)
			if win && c.SookChest != nil {
				reward = sookarena.StageReward(c.SookChest.Stage)
			}
			run.paid = rt.deps.Update(c, "sook-payout", func() bool {
				if c.SookChest != nil && c.SookChest.GoldPaid {
					return true
				}
				if goldOf(c) > math.MaxInt64-reward {
					return false
				}
				setGold(c, goldOf(c)+reward)
				if c.SookChest != nil {
					c.SookChest.GoldPaid = true
					c.SookChest.Kills = run.program.Kills
					c.SookChest.Pending = win
					c.SookChest.Checkpoint = false
					if !win {
						c.SookChest = nil
					}
				}
				return true
			})
			if run.paid {
				rt.paySookArenaHonor(run, c)
				rt.PushCharacterFrames(run.division, c.Name, []wire.Frame{{Opcode: wire.OpPointsUpdate, Payload: wire.GoldRefresh{Balance: goldOf(c), Notify: true}.Encode()}, sookBanner(fmt.Sprintf("Arena finished: %d kills. Reward: %d gold.", run.program.Kills, reward))})
			}
		}
		if (win || run.program.DeadAt != 0) && !run.paid {
			return
		}
		fault := ""
		if win && c.SookChest != nil && c.SookChest.Pending {
			_, fault = rt.claimSookChest(c)
		}
		if rt.returnCharacterFromInstance(run.division, c, rt.handlerDoors()) != instance.Success {
			return
		}
		if win {
			// The relocation bootstrap already carries the newly granted bag.
			rt.PushCharacterFrames(run.division, c.Name, rt.arenaChestFrames(c, nil, fault))
		}
	} else if c != nil && c.SookArenaActive && c.World != nil && c.World.InstanceReturn != nil {
		if rt.returnCharacterFromInstance(run.division, c, rt.handlerDoors()) != instance.Success {
			return
		}
	}
	if c != nil {
		if rt.PushCharacterFrames != nil {
			rt.PushCharacterFrames(run.division, c.Name, sookPowerEnds(run, rt.Now().UnixMilli(), true))
		}
		if !win && rt.PushCharacterFrames != nil {
			rt.PushCharacterFrames(run.division, c.Name, []wire.Frame{sookBanner("Survival Arena ended. Return to So-ok to try again.")})
		}
		rt.deps.Update(c, "sook-end", func() bool {
			c.SookArenaActive = false
			if !win {
				c.SookChest = nil
			}
			return true
		})
	}
	rt.sookArena.runs.CompareAndDelete(simulation.WorldKey(run.division, run.name), run)
	log.WithFields(log.Fields{"character": run.name, "win": win, "kills": run.program.Kills, "stage": run.program.Completed, "death": run.program.DeadAt != 0}).Info("arena finished")
	rt.sookArena.byWorld.CompareAndDelete(instanceWorldKey{run.division, run.lease.ID}, run)
	rt.closeInstanceWorld(run.division, run.lease)
	rt.Ground.RemovePopulation(run.division, grounditem.Population{World: uint32(run.lease.ID), Generation: run.lease.Generation})
}

/*
================
sookChestHoldsNothing

A chest with no rows whose stage gold is paid or worth nothing (the entry
chest the door opens at stage 0) has nothing to claim. Offering it reopens
an empty reward window at every login until the player takes "all" of
nothing.
================
*/
func sookChestHoldsNothing(chest *domain.ArenaChest) bool {
	if chest == nil || chest.Checkpoint || len(chest.Items) > 0 {
		return false
	}
	return chest.GoldPaid || sookarena.StageReward(chest.Stage) == 0
}

/*
================
recoverSookArena - persisted arena markers survive a disabled flag/restart.

Runs at every admission of a character who is not in the world yet. An
interrupted run's unfinished chest becomes claimable; a chest that holds
nothing is dropped instead, here and on a character whose run ended long ago.
================
*/
func (rt *Runtime) recoverSookArena(division string, c *enterworld.Character) {
	if c == nil {
		return
	}
	if !c.SookArenaActive && sookChestHoldsNothing(c.SookChest) {
		rt.deps.Update(c, "sook-empty-chest", func() bool { c.SookChest = nil; return true })
	}
	if !c.SookArenaActive {
		return
	}
	stats, _, _ := rt.playerCombatStats(division, c)
	maxHP, _, _, _ := keeperVitalsFrom(c, stats, nil)
	if rt.deps.Update(c, "sook-recover", func() bool {
		if c.World != nil && c.World.InstanceReturn != nil {
			a := *c.World.InstanceReturn
			state := simulation.SeedWorldState(c)
			state.Spawn = simulation.Spawn{RegionID: a.RegionID, X: float64(a.X), Y: float64(a.Y), Z: float64(a.Z), Angle: a.Angle}
			state.MoveSegment = nil
			writeBackWorld(c, state)
			rt.setCombatPetWorld(c, instance.ID(a.PackedInstance))
			c.World.InstanceReturn = nil
		}
		if !enterworld.CharacterAlive(c) {
			hp := max(int64(1), maxHP)
			c.CurrentHP = &hp
			c.DeathKind = 0
			c.LastExpLoss = 0
		}
		c.SookArenaActive = false
		if c.SookChest != nil && !c.SookChest.Checkpoint {
			c.SookChest.Pending = true
		}
		if sookChestHoldsNothing(c.SookChest) {
			c.SookChest = nil
		}
		return true
	}) {
		// Admission must seed from the restored town, not the previous socket's arena pose.
		rt.Worlds.Forget(simulation.WorldKey(division, c.Name))
	}
}

/*
================
forgetSookArena - disconnect forfeits, restoring a safe persistent town pose.
================
*/
func (rt *Runtime) forgetSookArena(division, name string) {
	c := rt.findCharacter(division, name)
	if rt.sookArena != nil {
		if value, ok := rt.sookArena.runs.LoadAndDelete(simulation.WorldKey(division, name)); ok {
			run := value.(*sookArenaRun)
			if c != nil && (run.program.PausedAt == 0 || run.program.ResumeAt != 0) && !rt.sookArena.draining.Load() {
				rt.deps.Update(c, "sook-abort-forfeit", func() bool { c.SookChest = nil; return true })
			}
			rt.sookArena.byWorld.CompareAndDelete(instanceWorldKey{division, run.lease.ID}, run)
			rt.recoverSookArena(division, c)
			rt.closeInstanceWorld(division, run.lease)
			rt.Ground.RemovePopulation(division, grounditem.Population{World: uint32(run.lease.ID), Generation: run.lease.Generation})
		}
	}
}

// huntSookMonsters gives the timer and the alarm egg the same target without moving the monsters.
func (rt *Runtime) huntSookMonsters(run *sookArenaRun, c *enterworld.Character, actors []monster.Instance, now int64) {
	event := simulation.HostilityEvent{Attacker: enterworld.ObjectIDForCharacter(c), Aggression: 1}
	for _, actor := range actors {
		if actor.CurrentHP > 0 {
			rt.commitAggression(run.division, actor.Gid, event, now)
		}
	}
}
