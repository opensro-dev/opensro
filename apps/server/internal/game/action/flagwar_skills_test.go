/*
===========================================================================
flagwar_skills_test.go - Skill and equipment coverage
===========================================================================
*/
package action

import (
	"encoding/binary"
	"fmt"
	"strings"
	"testing"
	"time"

	"opensro.online/server/internal/game/abnormal"
	"opensro.online/server/internal/game/caravanai"
	"opensro.online/server/internal/game/combat"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/simulation"
	"opensro.online/server/internal/testsupport/gamedatatest"
)

const (
	// The +5 weapon a level 100 bot carries: the tenth degree where the
	// data ships it, the ninth on the original's level 90 data.
	flagWarTopWeaponDegree    = "10"
	flagWarNativeWeaponDegree = "09"
	// Vibration's music power at level 100: 88 with the original's ranks,
	// 100 where the data ships the ranks of the raised cap.
	flagWarTopMusicPower    = 100
	flagWarNativeMusicPower = 88
	// Vibration's ranks, and the original's highest mastery level.
	flagWarVibrationRank = "SKILL_EU_BARD_MUSICP_ATTPOINT_A_%02d"
	flagWarNativeMastery = 90
)

/*
================
TestFlagWarRoleLoadouts
================
*/
func TestFlagWarRoleLoadouts(t *testing.T) {
	rt, _, _, _ := newPvpPair(t)
	deps := rt.deps.(*enterworld.Deps)
	deps.Items = shippedItems(t)
	deps.Skills = shippedSkills(t)
	for i, r := range flagWarRoles {
		c := flagWarPlayer(2, "Bot", 100)
		c.MissionInventory = nil
		b := &flagWarBot{}
		rt.trainFlagWarBot(c, b, i)
		if len(b.attacks) < 3 || (strings.HasPrefix(r.model, "CHAR_CH_") && b.imbue == 0) || b.attacks[0].id == 0 || (r.alternate != "" && b.attacks[1].id == 0) || (r.third != "" && b.attacks[2].id == 0) || (r.aura != "" && b.aura.id == 0) {
			t.Errorf("%s spells %v aura %v", r.model, b.attacks, b.aura)
		}
		for _, row := range c.MissionInventory {
			if row.Codename != "ITEM_ETC_AMMO_ARROW_01" && (row.Plus != 5 || strings.Contains(row.Codename, "RARE")) {
				t.Errorf("%s +%d", row.Codename, row.Plus)
			}
		}
		weapon := "ITEM_" + r.model[5:7] + "_" + r.weapon + "_"
		degree := flagWarNativeWeaponDegree
		if _, shipped := deps.Items.ItemRefByCodename(weapon + flagWarTopWeaponDegree + "_C"); shipped {
			degree = flagWarTopWeaponDegree
		}
		if len(c.MissionInventory) < 11 || c.MissionInventory[6].Codename != weapon+degree+"_C" {
			t.Errorf("%s items %d", r.model, len(c.MissionInventory))
		}
	}
}

/*
================
TestAreaAdmittedJobActors
================
*/
func TestAreaAdmittedJobActors(t *testing.T) {
	roles := []string{"", "TRADER", "THIEF", "HUNTER"}
	for _, pair := range [][2]int64{{2, 1}, {1, 2}, {2, 3}, {3, 2}, {1, 3}} {
		rt, clock, a, v := newPvpPair(t)
		a.Aggressions = nil
		dressForJob(rt, a, 9401, "ITEM_CH_M_TRADE_"+roles[pair[0]]+"_04", pair[0])
		dressForJob(rt, v, 9402, "ITEM_CH_M_TRADE_"+roles[pair[1]]+"_04", pair[1])
		rt.RewardActorPresent = func(_, name string) bool { return name == a.Name }
		now := clock.NowMs()
		q := broadPhaseQuery(rt, a, rt.liveSpawn(simulation.WorldKey(testDivision, a.Name), a, now), 80, now)
		q.skill.Replacement.MatchesExecutionSelector = true
		check := func(want bool) {
			t.Helper()
			got := false
			for _, candidate := range rt.areaPlayerCandidates(q) {
				got = got || candidate.target.player == v
			}
			if got != want {
				t.Errorf("%v candidate = %v want %v", pair, got, want)
			}
		}
		check(false)
		v.RuntimeOnly = true
		check(false)
		if err := rt.AdmitServerActor(testDivision, v.Name); err != nil {
			t.Fatal(err)
		}
		check(pair[0] == 2 || pair[1] == 2)
	}
}

/*
================
TestFlagWarAreaSpillsOnlyToEnemyBots
================
*/
func TestFlagWarAreaSpillsOnlyToEnemyBots(t *testing.T) {
	a := flagWarPlayer(11, "Alice", 100)
	rig := newFlagWarMatchRuntime(t, a)
	rt := rig.rt
	deps := rt.deps.(*enterworld.Deps)
	fixture, _, human, _ := newPvpPair(t)
	deps.Roster = fixture.deps.(*enterworld.Deps).Roster
	rt.FlagWar.AI = true
	rt.FlagWar.MinPlayers = 1
	rt.FlagWarActors = flagWarTestRoster{deps.Characters.(enterworld.StaticCharacterSource)}
	rt.RewardActorPresent = func(_, name string) bool { return name == a.Name }
	m := rig.startMatch(t, a)
	center := flagWarPoint(960, -340)
	rig.movePlayer(a, center)
	for _, bot := range m.bots {
		bot.ModelRef, bot.ModelCodename = human.ModelRef, human.ModelCodename
		bot.Aggressions = map[uint32]uint32{enterworld.ObjectIDForCharacter(a): 1}
		rig.movePlayer(bot, center)
	}
	q := broadPhaseQuery(rt, a, center, 80, rig.clock.NowMs())
	q.skill.Replacement.MatchesExecutionSelector = true
	hits := rt.areaPlayerCandidates(q)
	if len(hits) != 8 {
		t.Fatalf("expected 8 enemy AI, got %d from %d in range", len(hits), len(rt.areaPresentPlayers(q)))
	}
	for _, hit := range hits {
		if m.participants[hit.target.player.ID].team == 0 {
			t.Fatal("friendly splash")
		}
	}
}

/*
================
TestAreaJobSplashDamagesServerActor
================
*/
func TestAreaJobSplashDamagesServerActor(t *testing.T) {
	rt, clock, a, v := newPvpPair(t)
	a.Aggressions = nil
	dressForJob(rt, a, 9401, "ITEM_CH_M_TRADE_HUNTER_04", 3)
	dressForJob(rt, v, 9402, "ITEM_CH_M_TRADE_THIEF_04", 2)
	primary := v.Snapshot()
	primary.ID, primary.Name = 5, "primary"
	chars := fixtureCharacters(rt.deps.(*enterworld.Deps).Characters)
	chars[testDivision] = append(chars[testDivision], primary)
	at := rt.liveSpawn(simulation.WorldKey(testDivision, v.Name), v, clock.NowMs())
	rt.Worlds.Update(simulation.WorldKey(testDivision, primary.Name), func() simulation.WorldState { return simulation.DefaultWorldState(at) }, func(w *simulation.WorldState) { w.Spawn = at; w.SpawnSet = true })
	v.RuntimeOnly = true
	rt.RewardActorPresent = func(_, name string) bool { return name != v.Name }
	if err := rt.AdmitServerActor(testDivision, v.Name); err != nil {
		t.Fatal(err)
	}
	skill := shippedOffense(t, "SKILL_CH_LIGHTNING_CHUNDUNG_A_01")
	rt.deps.SkillData().(staticSkillSource)[skill.ID] = skill
	a.Skills = append(a.Skills, skill.ID)
	a.Intellect = testInt64(200)
	a.CurrentMP = testInt64(1000)
	out := rt.HandleTargetInteract(testDivision, a, wire.SkillAction{ActionId: skill.ID, HasTarget: true, TargetGid: enterworld.ObjectIDForCharacter(primary)}.Encode())
	if *v.CurrentHP >= 100 || *primary.CurrentHP >= 100 {
		t.Fatalf("primary HP %d secondary AI HP %d refusal %s", *primary.CurrentHP, *v.CurrentHP, out.DiagnosticRefusal)
	}
}

/*
================
TestFlagWarClericBuffsHumanPartyMember
================
*/
func TestFlagWarClericBuffsHumanPartyMember(t *testing.T) {
	skill := shippedOffense(t, "SKILL_EU_CLERIC_RECOVERYA_GROUP_A_01")
	affordable(&skill)
	p := newSupportPair(t, skill)
	p.c.RuntimeOnly = true
	p.rt.RewardActorPresent = func(_, name string) bool { return name == p.m.Name }
	b := &flagWarBot{aura: flagWarSpell{id: skill.ID}}
	m := &flagWarMatch{division: testDivision}
	result, cast := p.rt.flagWarCast(m, p.c, b, 0, 0, p.clock.NowMs())
	if !cast || result.DiagnosticRefusal != "" {
		t.Fatalf("cleric aura refused: %s", result.DiagnosticRefusal)
	}
	bardTick(p.rt, p.clock, time.Duration(skill.ActionCastingTimeMs+1)*time.Millisecond)
	for _, effect := range p.rt.effects.Snapshot(testDivision, p.m.Name) {
		if effect.SkillID == skill.ID && !effect.StopRequested {
			return
		}
	}
	t.Fatal("cleric aura missing on human")
}

/*
================
TestFlagWarDefendersSpreadAroundPole
================
*/
func TestFlagWarDefendersSpreadAroundPole(t *testing.T) {
	for side := 0; side < 2; side++ {
		m := &flagWarMatch{}
		m.poles[side+1] = true
		m.keyTaken[side].Store(true)
		for i := range flagWarRoles {
			p := &flagWarParticipant{team: side, registrant: FlagWarRegistrant{CharacterID: int64(i + 1)}, lastSpawn: flagWarPoleSpawns[side+1], bot: &flagWarBot{post: i, waypoint: 4}}
			p.bot.waypoint = 3
			if approach := m.botGoal(p, nil); approach.at != flagWarGuardPost(side, i) {
				t.Fatalf("shared camp destination %+v", approach)
			}
			p.bot.waypoint = 4
			goal := m.botGoal(p, nil)
			if goal.at.RegionID == 0 || simulation.WorldDistance2D(goal.at, flagWarPoleSpawns[side+1]) > 250 {
				t.Fatalf("invalid post %+v", goal)
			}
			for j := 0; j < i; j++ {
				if simulation.WorldDistance2D(goal.at, flagWarGuardPost(side, j)) < 90 {
					t.Fatalf("posts %d and %d too close", i, j)
				}
			}
		}
	}
}

/*
================
TestFlagWarBotSpeedAndAttacks
================
*/
func TestFlagWarBotSpeedAndAttacks(t *testing.T) {
	human := flagWarPlayer(11, "Alice", 100)
	rig := newFlagWarMatchRuntimeWithItems(t, shippedItems(t), human)
	rt := rig.rt
	deps := rt.deps.(*enterworld.Deps)
	deps.Skills = shippedSkills(t)
	fixture, _, model, _ := newPvpPair(t)
	deps.Roster = fixture.deps.(*enterworld.Deps).Roster
	rt.FlagWar.AI = true
	rt.FlagWar.MinPlayers = 1
	rt.FlagWarActors = flagWarTestRoster{deps.Characters.(enterworld.StaticCharacterSource)}
	m := rig.startMatch(t, human)
	now := rig.clock.NowMs()
	rt.runFlagWarBots(m, now)
	for _, snap := range rt.FlagWarCombatants(testDivision) {
		if snap.Appearance.Run != 2*simulation.RunSpeed {
			t.Fatalf("bot %d speed %v", snap.CharacterID, snap.Appearance.Run)
		}
	}
	for _, c := range m.bots {
		c.ModelRef, c.ModelCodename = model.ModelRef, model.ModelCodename
		rig.movePlayer(c, flagWarPoint(960, -340))
	}
	m.nextAI = m.endsMs
	rig.clock.now = time.UnixMilli(now + 6000)
	rt.TickHook()(rig.clock.NowMs())
	pending := map[uint32]uint32{}
	observe := func(op uint16, data []byte) {
		if op != wire.OpSkillCastResult || len(data) < 10 || data[0] != 1 {
			return
		}
		gid := binary.LittleEndian.Uint32(data[6:10])
		if pending[gid] == binary.LittleEndian.Uint32(data[2:6]) {
			delete(pending, gid)
		}
	}
	for i, c := range m.bots {
		p := m.participants[c.ID]
		if p.team != 1 {
			continue
		}
		target := m.bots[min(i+1, len(m.bots)-2)]
		pending[enterworld.ObjectIDForCharacter(c)] = p.bot.attacks[0].id
		result, attempt := rt.flagWarCast(m, c, p.bot, enterworld.ObjectIDForCharacter(target), 0, rig.clock.NowMs())
		for _, f := range result.Frames {
			observe(f.Opcode, f.Payload)
		}
		if !attempt || !flagWarPressAccepted(result) || len(result.Frames)+len(result.Broadcast) == 0 {
			t.Errorf("%s refused %v frames %v", c.Name, result.DiagnosticRefusal, result.Frames)
		}
	}
	// Imbues can queue the next action. Observe actual casts on release.
	for step := 0; step < 30 && len(pending) > 0; step++ {
		rig.clock.now = rig.clock.now.Add(100 * time.Millisecond)
		for _, batch := range rt.TickHook()(rig.clock.NowMs()) {
			for _, f := range batch.Frames {
				observe(f.Opcode, f.Payload)
			}
		}
	}
	if len(pending) != 0 {
		t.Errorf("bots missing offensive casts: %v", pending)
	}
}

/*
================
TestFlagWarRefusedPressDoesNotCountAsCast
================
*/
func TestFlagWarRefusedPressDoesNotCountAsCast(t *testing.T) {
	if flagWarPressAccepted(offensiveRefusal(0x3005)) || flagWarPressAccepted(OpResult{}) {
		t.Fatal("bot waited on a refused cast")
	}
}

/*
================
TestFlagWarDefenderPursuit
================
*/
func TestFlagWarDefenderPursuit(t *testing.T) {
	for side, dir := range []float64{-1, 1} {
		post := flagWarGuardPost(side, 1)
		p := &flagWarParticipant{team: side, registrant: FlagWarRegistrant{CharacterID: 1}, lastSpawn: post, bot: &flagWarBot{post: 1, waypoint: 4}}
		enemy := &flagWarParticipant{team: 1 - side, entered: true, hasPose: true, registrant: FlagWarRegistrant{CharacterID: 2, Gid: 17}, lastSpawn: flagWarPoleSpawns[side+1]}
		m := &flagWarMatch{participants: map[int64]*flagWarParticipant{2: enemy}, order: []int64{2}}
		m.keyTaken[side].Store(true)
		m.poles[side+1] = true
		attackable := map[int64]bool{2: true}
		enemy.lastSpawn.X += dir * 250
		if m.botGoal(p, attackable).attack != 17 {
			t.Fatal("ignored enemy at 25m")
		}
		enemy.lastSpawn.X += dir
		if goal := m.botGoal(p, attackable); goal.attack != 0 || goal.at != post {
			t.Fatalf("followed enemy outside defense radius: %+v", goal)
		}
		m.poles[side+1] = false
		if m.botGoal(p, attackable).attack != 17 {
			t.Fatal("restricted non-defender")
		}
	}
}

/*
================
TestFlagWarBotPotions
================
*/
func TestFlagWarBotPotions(t *testing.T) {
	human := flagWarPlayer(11, "Alice", 100)
	rig := newFlagWarMatchRuntimeWithItems(t, shippedItems(t), human)
	rt := rig.rt
	deps := rt.deps.(*enterworld.Deps)
	deps.Skills = shippedSkills(t)
	rt.FlagWar.AI = true
	rt.FlagWar.MinPlayers = 1
	rt.FlagWarActors = flagWarTestRoster{deps.Characters.(enterworld.StaticCharacterSource)}
	m := rig.startMatch(t, human)
	c := m.bots[0]
	now := rig.clock.NowMs()
	if rt.ServerActorNeedsCure(m.division, c.Name) {
		t.Fatal("unexpected starting status")
	}
	rt.applyPlayerAbnormalInDoor(m.division, c, false, []abnormal.Record{{Status: abnormal.Frostbite, Level: 1, Grade: 1, DurationMs: 10000, SourceGID: enterworld.ObjectIDForCharacter(human)}}, now)
	if !rt.ServerActorNeedsCure(m.division, c.Name) {
		t.Fatal("missing frostbite")
	}
	for i, extra := range []int64{1, 0, 0} {
		_, maxHP, _, maxMP := rt.GameplayVitals(m.division, c)
		c.CurrentHP, c.CurrentMP = testInt64(maxHP*4/5+extra), testInt64(maxMP*4/5+extra)
		rt.runFlagWarBots(m, now+int64(i)*400)
		if rt.ServerActorNeedsCure(m.division, c.Name) || bagTokens(c, caravanai.UniversalPillItem) != serverActorSupplyStack-1 {
			t.Error("expected a single universal pill to clear frostbite")
		}
		want := uint32(serverActorSupplyStack - 1)
		if i == 0 {
			want = 0
		}
		for _, item := range []string{"ITEM_ETC_HP_POTION_05", "ITEM_ETC_MP_POTION_05"} {
			if got := bagTokens(c, item); got != want {
				t.Errorf("tick %d %s remaining %d want %d", i, item, got, want)
			}
		}
	}
}

/*
================
TestFlagWarIdleGuardHuntsNearbyGenies
================
*/
func TestFlagWarIdleGuardHuntsNearbyGenies(t *testing.T) {
	human := flagWarPlayer(11, "Alice", 100)
	rig := newFlagWarMatchRuntimeWithItems(t, shippedItems(t), human)
	rt := rig.rt
	rt.Monsters = simulation.NewMonsterState(monster.TemplateFromParts(monster.LoadMonsterRefs(gamedatatest.TextdataDir(t)), nil))
	deps := rt.deps.(*enterworld.Deps)
	deps.Skills = shippedSkills(t)
	rt.FlagWar.AI = true
	rt.FlagWar.MinPlayers = 1
	rt.FlagWarActors = flagWarTestRoster{deps.Characters.(enterworld.StaticCharacterSource)}
	m := rig.startMatch(t, human)
	now := rig.clock.NowMs()
	ref, ok := rt.Monsters.ReferenceByCodename(flagWarBracketCodenames[m.bracket])
	if !ok {
		t.Fatal("missing genie")
	}
	c := m.bots[0]
	p := m.participants[c.ID]
	side := p.team
	m.poles[0], m.poles[side+1] = false, true
	m.keyTaken[side].Store(true)
	b := p.bot
	b.waypoint, b.post, b.ready, b.aura.id = 4, 1, 0, 0
	p.lastSpawn = flagWarGuardPost(side, b.post)
	rig.movePlayer(c, p.lastSpawn)
	spawn := func(at simulation.Spawn) uint32 {
		ids := rt.Monsters.SpawnGMMonstersTracked(simulation.GMMonsterSpawn{Division: m.division, Population: m.lease, RefObjID: ref.RefObjID, Count: 1, Position: at, NowMs: now})
		if len(ids) != 1 {
			t.Fatal("genie spawn failed")
		}
		return ids[0]
	}
	outside := p.lastSpawn
	outside.X += [2]float64{-35, 35}[side]
	m.monsters[side] = []uint32{spawn(outside)}
	if rt.flagWarMonsterGoal(m, p, now, true).attack != 0 {
		t.Fatal("guard chased beyond 25m")
	}
	inside := p.lastSpawn
	inside.Z += 60
	nearest := spawn(inside)
	m.monsters[side] = append(m.monsters[side], nearest)
	rt.runFlagWarBots(m, now)
	if b.target != nearest {
		t.Fatalf("guard target %d want nearby genie %d", b.target, nearest)
	}
}

/*
================
TestFlagWarWizardUsesCheaperAttackAfterRecovery
================
*/
func TestFlagWarWizardUsesCheaperAttackAfterRecovery(t *testing.T) {
	human := flagWarPlayer(11, "Alice", 100)
	rig := newFlagWarMatchRuntimeWithItems(t, shippedItems(t), human)
	rt := rig.rt
	deps := rt.deps.(*enterworld.Deps)
	deps.Skills = shippedSkills(t)
	fixture, _, model, _ := newPvpPair(t)
	deps.Roster = fixture.deps.(*enterworld.Deps).Roster
	rt.FlagWar.AI = true
	rt.FlagWar.MinPlayers = 1
	rt.FlagWarActors = flagWarTestRoster{deps.Characters.(enterworld.StaticCharacterSource)}
	m := rig.startMatch(t, human)
	var wizard *enterworld.Character
	for _, c := range m.bots {
		if c.ModelCodename == flagWarRoles[4].model && m.participants[c.ID].team == 1 {
			wizard = c
			break
		}
	}
	if wizard == nil {
		t.Fatal("missing wizard")
	}
	target := m.bots[1]
	for _, c := range []*enterworld.Character{wizard, target} {
		c.ModelRef, c.ModelCodename = model.ModelRef, model.ModelCodename
		rig.movePlayer(c, flagWarPoint(960, -340))
	}
	b := m.participants[wizard.ID].bot
	last := b.attacks[len(b.attacks)-1]
	cheap, _ := deps.Skills.SkillByID(last.id)
	wizard.CurrentMP = testInt64(int64(cheap.Consumption.MP))
	gid := enterworld.ObjectIDForCharacter(target)
	now := rig.clock.NowMs()
	wizard.SkillActionRecoveryUntilMs = now + 400
	if _, attempt := rt.flagWarCast(m, wizard, b, gid, 0, now); attempt {
		t.Fatal("started basic attack during recovery")
	}
	rig.clock.now = time.UnixMilli(now + 400)
	result, _ := rt.flagWarCast(m, wizard, b, gid, 0, now+400)
	for _, f := range result.Frames {
		if f.Opcode == wire.OpSkillCastResult && len(f.Payload) >= 6 && f.Payload[0] == 1 && binary.LittleEndian.Uint32(f.Payload[2:6]) == cheap.ID {
			return
		}
	}
	t.Fatalf("did not cast affordable %s: %v", cheap.Codename, result.Frames)
}

/*
================
flagWarVibrationRaised

Whether the data ships Vibration ranks above the original's mastery cap.
================
*/
func flagWarVibrationRaised(skills *enterworld.TextdataSkills) bool {
	for rank := 1; ; rank++ {
		row, ok := skills.SkillByCodename(fmt.Sprintf(flagWarVibrationRank, rank))
		if !ok {
			return false
		}
		if row.Masteries[0].Level > flagWarNativeMastery {
			return true
		}
	}
}

/*
================
TestFlagWarBardMusicPower
================
*/
func TestFlagWarBardMusicPower(t *testing.T) {
	rt, _, _, _ := newPvpPair(t)
	deps := rt.deps.(*enterworld.Deps)
	deps.Items = shippedItems(t)
	skills := shippedSkills(t)
	deps.Skills = skills
	want := uint32(flagWarNativeMusicPower)
	if flagWarVibrationRaised(skills) {
		want = flagWarTopMusicPower
	}
	train := func(role int, level int64) (*flagWarBot, combat.Stats) {
		c := flagWarPlayer(int64(100+role), flagWarRoles[role].model, level)
		c.MissionInventory = nil
		b := &flagWarBot{}
		rt.trainFlagWarBot(c, b, role)
		stats, _, err := rt.playerCombatStats(testDivision, c)
		if err != nil {
			t.Fatal(err)
		}
		return b, stats
	}
	_, target := train(1, 100)
	bard, stats := train(0, 100)
	_, lower := train(0, 50)
	if got := lower.SkillParameters[enterworld.ParameterMusicPower]; got != 48 {
		t.Fatalf("level 50 music power = %d, want 48", got)
	}
	if got := stats.SkillParameters[enterworld.ParameterMusicPower]; got != want {
		t.Fatalf("level 100 music power = %d, want %d", got, want)
	}
	// Isolate Vibration while keeping the harp, target and damage roll fixed.
	without := stats
	without.SkillParameters[enterworld.ParameterMusicPower] = 0
	damage := func(attacker combat.Stats, spell flagWarSpell) uint32 {
		row, _ := deps.Skills.SkillByID(spell.id)
		hit, err := combat.ResolveOutcome(attacker, target, row.Attack, func() (uint32, error) { return 16384, nil }, true, false)
		if err != nil {
			t.Fatal(err)
		}
		return hit.Damage
	}
	if len(bard.attacks) < 2 {
		t.Fatal("missing bard attacks")
	}
	for _, spell := range bard.attacks {
		before, after := damage(without, spell), damage(stats, spell)
		t.Logf("bard skill %d before %d after %d", spell.id, before, after)
		if after <= before {
			t.Errorf("skill %d did not benefit from Music Power", spell.id)
		}
	}
}
