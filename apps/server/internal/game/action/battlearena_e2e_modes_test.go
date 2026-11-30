/*
===========================================================================

battlearena_e2e_modes_test.go - the Battle Arena modes driven whole: random, party, guild, job

Port-only, not native to v1.150 (#3910); the rig and the composed
loop's description are in battlearena_e2e_test.go.

===========================================================================
*/
package action

import (
	"fmt"
	"strings"
	"testing"
	"time"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/battlearena"
	"opensro.online/server/internal/game/world/instance"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/simulation"
	"opensro.online/server/internal/game/world/styria"
	"opensro.online/server/internal/testsupport/gamedatatest"
)

//============================================================================

/*
================
TestBattleArenaE2EStaysOff

Off: no manager or exchanger joins the shipped roster, 0x74D3 is
refused silently, no matcher is installed and nothing ticks.
================
*/
func TestBattleArenaE2EStaysOff(t *testing.T) {
	t.Setenv(battlearena.Env, "off")
	t.Setenv(styria.Env, "off")
	dir := gamedatatest.TextdataDir(t)
	c := styriaTestCharacter(1, "Plain", 0)
	rt := NewRuntime(&enterworld.Deps{Characters: enterworld.StaticCharacterSource{testDivision: {c}}}, nil)
	rt.ConfigureBattleArena("off")
	rt.NpcRoster = simulation.LoadNpcWorldRoster(dir)
	synthesized := 0
	for _, npc := range rt.NpcRoster {
		if npc.Codename == battlearena.ExchangerCodename {
			t.Fatalf("an arena exchanger stands while off (gid %d)", npc.ObjectID)
		}
		if npc.Codename == styria.ManagerCodename && !npc.AuthoredSpawn {
			synthesized++
		}
	}
	if synthesized != 0 {
		t.Fatalf("%d synthesized arena managers stand while off", synthesized)
	}
	if result := rt.HandleBattleArenaRequest(testDivision, c, []byte{battlearena.ActionApply, 0, 1}); len(result.Frames) != 0 {
		t.Fatalf("off answered 0x74D3 with %+v", result.Frames)
	}
	if rt.battleArenaMatcher != nil || rt.advanceBattleArena(time.Now().UnixMilli()) != nil ||
		rt.advanceBattleArenaMatches(time.Now().UnixMilli()) != nil {
		t.Fatal("off installed a matcher or ticked")
	}
}

/*
================
TestBattleArenaE2ERandomScoreAtLevelNinety

Eight level-90 fighters apply at the manager; the close fields a 4v4
onto INS_ARENA_SCORE_8 at the gates; a player kill scores 6 and a
giant 8 to its top-damage side; the team score goes out; the clock
pays {9, mode, outcome, coins, skill EXP} with 5 coins to the winners
and 1 to the losers into their bags, the skill EXP from the level-90
row; the close returns everyone to the manager's region.
================
*/
func TestBattleArenaE2ERandomScoreAtLevelNinety(t *testing.T) {
	fighters := arenaE2EFighters(8, 90, 1, "Score")
	e := newArenaE2E(t, fighters...)
	if word := e.selectManager(t, fighters[0]); word != battlearena.ModeRandom|battlearena.MaskScore|battlearena.MaskFlag {
		t.Fatalf("the open window's state word = 0x%04X", word)
	}
	for _, c := range fighters {
		e.applyAccepted(t, c, battlearena.ModeRandom, battlearena.RuleScore)
	}
	if word := e.selectManager(t, fighters[0]); word != 0x8000 {
		t.Fatalf("an applicant's state word = 0x%04X, want 0x8000", word)
	}
	e.closeWindow(arenaE2ESlots[0])
	matches := e.matches()
	if len(matches) != 1 {
		t.Fatalf("matches after the close = %d, want 1", len(matches))
	}
	match := matches[0]
	if match.world.CodeName != "INS_ARENA_SCORE_8" {
		t.Fatalf("match world %s, want INS_ARENA_SCORE_8", match.world.CodeName)
	}
	sides := arenaE2ESides(match, fighters)
	if len(sides[0]) != 4 || len(sides[1]) != 4 {
		t.Fatalf("sides %d v %d, want 4v4", len(sides[0]), len(sides[1]))
	}
	for side, members := range sides {
		for _, c := range members {
			pose := e.rt.liveSpawn(simulation.WorldKey(testDivision, c.Name), c, e.clock.NowMs())
			if pose.RegionID != match.world.Gates[side].RegionID {
				t.Fatalf("%s landed in region %d, want its gate's %d", c.Name, pose.RegionID, match.world.Gates[side].RegionID)
			}
		}
	}
	e.tick(battlearena.StartCountdownMs)
	a, b := sides[0][0], sides[1][0]
	e.rt.battleArenaRecordDeath(testDivision, b, a)
	giant := monster.Instance{Gid: arenaSpotMonster(t, match, 900, 8)}
	e.rt.battleArenaMonsterKill(testDivision, sides[1][1], simulation.MonsterDamageResult{
		Fatal: true, Population: match.lease, Instance: giant,
		Contributions: []simulation.MonsterContribution{
			{CreditGID: enterworld.ObjectIDForCharacter(a), Damage: 20},
			{CreditGID: enterworld.ObjectIDForCharacter(sides[1][1]), Damage: 90},
		},
	}, simulation.Spawn{}, e.clock.NowMs())
	if match.score != [2]int{battlearena.PointsPlayerKill, 8} {
		t.Fatalf("score %v, want [6 8]", match.score)
	}
	e.tick(battlearena.ScoreBroadcastEveryMs)
	if !e.pushes.has(a.Name, 0xFF, 0x41) {
		t.Fatal("the team score {0xFF, 0x41} was not sent")
	}
	skillBefore := map[string]int64{}
	for _, c := range fighters {
		skillBefore[c.Name] = skillHolding(c)
	}
	e.tick(battlearena.PlayMs)
	winSkill := arenaE2EExpectedSkill(t, e.rt, match.world, battlearena.ResultWin, 90)
	loseSkill := arenaE2EExpectedSkill(t, e.rt, match.world, battlearena.ResultLose, 90)
	for side, members := range sides {
		for _, c := range members {
			got := e.result(t, c.Name)
			wantOutcome, wantCoins, wantSkill := uint8(battlearena.WireLose), uint8(1), loseSkill
			if side == 1 {
				wantOutcome, wantCoins, wantSkill = battlearena.WireWin, 5, winSkill
			}
			if got.mode != battlearena.ModeRandom || got.outcome != wantOutcome || got.coins != wantCoins ||
				int64(got.skillExp) != wantSkill {
				t.Fatalf("%s result %+v, want outcome %d, %d coins, %d skill EXP", c.Name, got, wantOutcome, wantCoins, wantSkill)
			}
			if coins := arenaE2ECoins(t, c); coins != int64(wantCoins) {
				t.Fatalf("%s holds %d coins, want %d", c.Name, coins, wantCoins)
			}
			if gained := skillHolding(c) - skillBefore[c.Name]; gained != wantSkill {
				t.Fatalf("%s gained %d skill EXP, want the native %d", c.Name, gained, wantSkill)
			}
		}
	}
	e.closeMatches()
	for _, c := range fighters {
		if instance.ID(domain.CharacterWorldInstance(c)) == match.lease.ID {
			t.Fatalf("%s still stands in the closed arena", c.Name)
		}
		if pose := e.rt.liveSpawn(simulation.WorldKey(testDivision, c.Name), c, e.clock.NowMs()); pose.RegionID != e.manager.Spawn.RegionID {
			t.Fatalf("%s returned to region %d, want the manager's %d", c.Name, pose.RegionID, e.manager.Spawn.RegionID)
		}
	}
}

/*
================
TestBattleArenaE2ERandomMinimumsFollowTheLevelBand

Four fighters at level 45 (band 2) make a 2v2; four at level 90 fall
short of the eight their band needs, and nobody is moved.
================
*/
func TestBattleArenaE2ERandomMinimumsFollowTheLevelBand(t *testing.T) {
	for _, tc := range []struct {
		level   int64
		matches int
	}{{45, 1}, {90, 0}} {
		t.Run(fmt.Sprintf("level %d", tc.level), func(t *testing.T) {
			fighters := arenaE2EFighters(4, tc.level, 1, "Band")
			e := newArenaE2E(t, fighters...)
			for _, c := range fighters {
				e.applyAccepted(t, c, battlearena.ModeRandom, battlearena.RuleScore)
			}
			e.closeWindow(arenaE2ESlots[0])
			matches := e.matches()
			if len(matches) != tc.matches {
				t.Fatalf("matches = %d, want %d", len(matches), tc.matches)
			}
			if tc.matches == 0 {
				for _, c := range fighters {
					if domain.CharacterWorldInstance(c) != domain.DefaultWorldInstance {
						t.Fatalf("%s was moved without a match", c.Name)
					}
				}
				return
			}
			sides := arenaE2ESides(matches[0], fighters)
			if len(sides[0]) != 2 || len(sides[1]) != 2 {
				t.Fatalf("sides %d v %d, want 2v2", len(sides[0]), len(sides[1]))
			}
		})
	}
}

/*
================
TestBattleArenaE2EPartiesMeetAsUnits

A party of four is refused (0x0E, the shard manager's five); two
parties of five apply in the party window, one through a member who is
not its leader (neither server checks the leader): one match on the
small Score world, each party whole on one side.
================
*/
func TestBattleArenaE2EPartiesMeetAsUnits(t *testing.T) {
	first := arenaE2EFighters(5, 90, 1, "Red")
	second := arenaE2EFighters(5, 90, 11, "Blue")
	all := append(append([]*enterworld.Character(nil), first...), second...)
	e := newArenaE2E(t, all...)
	e.clock.now = time.Date(2026, 1, 5, 3, 52, 0, 0, time.UTC)
	gids := func(cs []*enterworld.Character) []uint32 {
		var out []uint32
		for _, c := range cs {
			out = append(out, enterworld.ObjectIDForCharacter(c))
		}
		return out
	}
	parties := func(firstMembers []*enterworld.Character) func(string) []RewardParty {
		return func(string) []RewardParty {
			return []RewardParty{
				{LeaderID: enterworld.ObjectIDForCharacter(first[0]), Members: gids(firstMembers)},
				{LeaderID: enterworld.ObjectIDForCharacter(second[0]), Members: gids(second)},
			}
		}
	}
	e.rt.RewardParties = parties(first[:4])
	if got := e.apply(t, first[0], []byte{battlearena.ActionApply, battlearena.ModeParty, battlearena.RuleScore}); got[1] != battlearena.RefusePartyTooSmall {
		t.Fatalf("a party of four % X, want the too-small refusal", got)
	}
	e.rt.RewardParties = parties(first)
	e.applyAccepted(t, first[1], battlearena.ModeParty, battlearena.RuleScore)
	e.applyAccepted(t, second[0], battlearena.ModeParty, battlearena.RuleScore)
	e.closeWindow(arenaE2ESlots[1])
	matches := e.matches()
	if len(matches) != 1 || matches[0].world.CodeName != "INS_ARENA_SCORE_8" {
		t.Fatalf("matches %d, want one on INS_ARENA_SCORE_8", len(matches))
	}
	sides := arenaE2ESides(matches[0], all)
	for side, members := range sides {
		if len(members) != 5 {
			t.Fatalf("side %d fields %d, want a party of 5", side, len(members))
		}
		prefix := members[0].Name[:3]
		for _, c := range members {
			if !strings.HasPrefix(c.Name, prefix) {
				t.Fatalf("side %d mixes the parties: %s with %s", side, c.Name, members[0].Name)
			}
		}
	}
}

/*
================
TestBattleArenaE2EPartiesFightAsTheyStandAtTheClose

The shard manager's party check at the close: Red applies with six and
one leaves before the close, so Red fights with five; Green's applicant
leaves Green before the close, so Green's application lapses and none
of Green fights. Blue applies and stays whole.
================
*/
func TestBattleArenaE2EPartiesFightAsTheyStandAtTheClose(t *testing.T) {
	red := arenaE2EFighters(6, 90, 1, "Red")
	blue := arenaE2EFighters(5, 90, 11, "Blue")
	green := arenaE2EFighters(5, 90, 21, "Grn")
	all := append(append(append([]*enterworld.Character(nil), red...), blue...), green...)
	e := newArenaE2E(t, all...)
	e.clock.now = time.Date(2026, 1, 5, 3, 52, 0, 0, time.UTC)
	gids := func(cs []*enterworld.Character) []uint32 {
		var out []uint32
		for _, c := range cs {
			out = append(out, enterworld.ObjectIDForCharacter(c))
		}
		return out
	}
	stand := func(redMembers, greenMembers []*enterworld.Character) {
		e.rt.RewardParties = func(string) []RewardParty {
			return []RewardParty{
				{Order: 1, LeaderID: gids(red[:1])[0], Members: gids(redMembers)},
				{Order: 2, LeaderID: gids(blue[:1])[0], Members: gids(blue)},
				{Order: 3, LeaderID: gids(green[1:2])[0], Members: gids(greenMembers)},
			}
		}
	}
	stand(red, green)
	e.applyAccepted(t, red[0], battlearena.ModeParty, battlearena.RuleScore)
	e.applyAccepted(t, blue[0], battlearena.ModeParty, battlearena.RuleScore)
	e.applyAccepted(t, green[0], battlearena.ModeParty, battlearena.RuleScore)
	// After the applications: Red's sixth leaves, Green's applicant leaves.
	stand(red[:5], green[1:])
	e.closeWindow(arenaE2ESlots[1])
	matches := e.matches()
	if len(matches) != 1 {
		t.Fatalf("matches %d, want one", len(matches))
	}
	sides := arenaE2ESides(matches[0], all)
	fielded := map[string]bool{}
	for _, members := range sides {
		for _, c := range members {
			fielded[c.Name] = true
		}
	}
	if len(fielded) != 10 || fielded[red[5].Name] {
		t.Fatalf("fielded %v, want Red's five and Blue's five, not %s", fielded, red[5].Name)
	}
	for _, c := range green {
		if fielded[c.Name] {
			t.Fatalf("%s fights though Green's applicant left Green", c.Name)
		}
	}
}

/*
================
TestBattleArenaE2EGuildsFieldTheMediumWorld

Nine entrants are too few (0x0F, the shard manager's ten); two guilds
name ten entrants each, one through a member who is not its master
(neither server checks the master): twenty fighters, past sixteen,
take the medium Score world.
================
*/
func TestBattleArenaE2EGuildsFieldTheMediumWorld(t *testing.T) {
	red := arenaE2EFighters(10, 90, 1, "Lion")
	blue := arenaE2EFighters(10, 90, 21, "Wolf")
	all := append(append([]*enterworld.Character(nil), red...), blue...)
	e := newArenaE2E(t, all...)
	e.clock.now = time.Date(2026, 1, 5, 5, 2, 0, 0, time.UTC)
	roster := func(cs []*enterworld.Character) []domain.GuildMemberRecord {
		var out []domain.GuildMemberRecord
		for index, c := range cs {
			grade := uint8(2)
			if index == 0 {
				grade = domain.GuildLeaderGrade
			}
			out = append(out, domain.GuildMemberRecord{CharID: c.ID, Grade: grade})
		}
		return out
	}
	e.rt.Guilds = arenaE2EGuilds{members: map[int64][]domain.GuildMemberRecord{101: roster(red), 102: roster(blue)}}
	body := func(cs []*enterworld.Character) []byte {
		w := wire.NewWriter(3 + 4*len(cs)).U8(battlearena.ActionApply).U8(battlearena.ModeGuild).U8(battlearena.RuleScore)
		for _, c := range cs {
			w.U32(enterworld.ObjectIDForCharacter(c))
		}
		return w.Payload()
	}
	if got := e.apply(t, red[0], body(red[:9])); got[1] != battlearena.RefuseGuildTooFew {
		t.Fatalf("nine entrants % X, want the too-few refusal", got)
	}
	for _, applicant := range []*enterworld.Character{red[1], blue[0]} {
		guild := red
		if applicant == blue[0] {
			guild = blue
		}
		if got := e.apply(t, applicant, body(guild)); got[1] != 0x00 {
			t.Fatalf("%s's ten entrants % X, want accepted", applicant.Name, got)
		}
	}
	e.closeWindow(arenaE2ESlots[2])
	matches := e.matches()
	if len(matches) != 1 || matches[0].world.CodeName != "INS_ARENA_SCORE_16" {
		t.Fatalf("matches %d (world %v), want one on INS_ARENA_SCORE_16", len(matches), matches)
	}
	sides := arenaE2ESides(matches[0], all)
	if len(sides[0]) != 10 || len(sides[1]) != 10 {
		t.Fatalf("sides %d v %d, want 10v10", len(sides[0]), len(sides[1]))
	}
}

/*
================
TestBattleArenaE2EJobSuitsPickTheSides

The job window: four thieves against four hunters at level 90 meet on
the Score world by their suits and are paid 7 coins for a win and 2
otherwise; a character without a suit is refused (0xD); two a side at
level 90 make no match.
================
*/
func TestBattleArenaE2EJobSuitsPickTheSides(t *testing.T) {
	suited := func(id int64, name string, job uint8) *enterworld.Character {
		c := styriaTestCharacter(id, name, job)
		level := int64(90)
		c.Level = &level
		c.Job = domain.CharacterJob{Type: job, Grade: 1}
		return c
	}
	var thieves, hunters []*enterworld.Character
	for index := 0; index < 4; index++ {
		thieves = append(thieves, suited(int64(1+index), fmt.Sprintf("Thief%d", index+1), domain.JobThief))
		hunters = append(hunters, suited(int64(11+index), fmt.Sprintf("Hunter%d", index+1), domain.JobHunter))
	}
	plain := styriaTestCharacter(30, "Plain", 0)
	all := append(append(append([]*enterworld.Character(nil), thieves...), hunters...), plain)
	e := newArenaE2E(t, all...)
	e.clock.now = time.Date(2026, 1, 5, 6, 2, 0, 0, time.UTC)
	if got := e.apply(t, plain, []byte{battlearena.ActionApply, battlearena.ModeJob, battlearena.RuleScore}); got[1] != battlearena.RefuseJobSuit {
		t.Fatalf("no suit: % X, want 0x0D", got)
	}
	for _, c := range append(append([]*enterworld.Character(nil), thieves...), hunters...) {
		e.applyAccepted(t, c, battlearena.ModeJob, battlearena.RuleScore)
	}
	e.closeWindow(arenaE2ESlots[3])
	matches := e.matches()
	if len(matches) != 1 {
		t.Fatalf("matches = %d, want 1", len(matches))
	}
	match := matches[0]
	sides := arenaE2ESides(match, all)
	if len(sides[0]) != 4 || len(sides[1]) != 4 {
		t.Fatalf("sides %d v %d, want 4v4", len(sides[0]), len(sides[1]))
	}
	for _, members := range sides {
		suit := members[0].Job.Type
		for _, c := range members {
			if c.Job.Type != suit {
				t.Fatalf("a side mixes the suits: %s with %s", c.Name, members[0].Name)
			}
		}
	}
	e.tick(battlearena.StartCountdownMs)
	e.rt.battleArenaRecordDeath(testDivision, sides[1][0], sides[0][0])
	e.tick(battlearena.PlayMs)
	if got := e.result(t, sides[0][0].Name); got.outcome != battlearena.WireWin || got.coins != 7 {
		t.Fatalf("the job winner's result %+v, want a win with 7 coins", got)
	}
	if got := e.result(t, sides[1][0].Name); got.outcome != battlearena.WireLose || got.coins != 2 {
		t.Fatalf("the job loser's result %+v, want a loss with 2 coins", got)
	}

	t.Run("two a side at level 90", func(t *testing.T) {
		few := []*enterworld.Character{suited(41, "ThiefA", domain.JobThief), suited(42, "ThiefB", domain.JobThief),
			suited(43, "HunterA", domain.JobHunter), suited(44, "HunterB", domain.JobHunter)}
		small := newArenaE2E(t, few...)
		small.clock.now = time.Date(2026, 1, 5, 6, 2, 0, 0, time.UTC)
		for _, c := range few {
			small.applyAccepted(t, c, battlearena.ModeJob, battlearena.RuleScore)
		}
		small.closeWindow(arenaE2ESlots[3])
		if got := len(small.matches()); got != 0 {
			t.Fatalf("a level-90 2v2 job match formed (%d)", got)
		}
	})
}

/*
================
TestBattleArenaE2EJobRankRowsShowTheAlias

The job arena names its fighters by job alias: a Hunter's kill puts a
rank row with the Hunter's alias, not their character name, in the team
score every fighter hears.
================
*/
func TestBattleArenaE2EJobRankRowsShowTheAlias(t *testing.T) {
	var all []*enterworld.Character
	for index := 0; index < 8; index++ {
		job := domain.JobHunter
		if index >= 4 {
			job = domain.JobThief
		}
		c := styriaTestCharacter(int64(1+index), fmt.Sprintf("Fighter%d", index+1), job)
		level := int64(90)
		c.Level = &level
		c.Job = domain.CharacterJob{Type: job, Grade: 1, Alias: fmt.Sprintf("Alias%d", index+1)}
		all = append(all, c)
	}
	e := newArenaE2E(t, all...)
	e.clock.now = time.Date(2026, 1, 5, 6, 2, 0, 0, time.UTC)
	for _, c := range all {
		e.applyAccepted(t, c, battlearena.ModeJob, battlearena.RuleScore)
	}
	e.closeWindow(arenaE2ESlots[3])
	matches := e.matches()
	if len(matches) != 1 {
		t.Fatalf("matches = %d, want 1", len(matches))
	}
	sides := arenaE2ESides(matches[0], all)
	e.tick(battlearena.StartCountdownMs)
	scorer := sides[0][0]
	e.rt.battleArenaRecordDeath(testDivision, sides[1][0], scorer)
	e.tick(battlearena.ScoreBroadcastEveryMs)
	want := arenaE2ERankRow{side: 0, name: scorer.Job.Alias, points: battlearena.PointsPlayerKill}
	rows := arenaE2ELastRanks(t, e, sides[1][1].Name)
	for _, row := range rows {
		if row == want {
			return
		}
	}
	t.Fatalf("rank rows = %+v, want the scorer's alias row %+v", rows, want)
}
