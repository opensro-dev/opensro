/*
===========================================================================

nasrun_tokens_test.go - tests for nasrun_tokens.go

Through the real kill settlement (HandleTargetInteract), as the damage
ranking's test: a partner's earlier damage and the actor's fatal blow on
Tiger Girl (an easy unique) each earn honor under the nasrun-unique
source, permanent balance only (Unranked, #5860); off, nothing. One
account earns once, on its top contributor; a contributor past the
level band earns nothing; the source's daily cap, counted in the honor
ledger over the token day, pays nothing more.

===========================================================================
*/
package action

import (
	"strings"
	"testing"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/honor"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/nasrun"
	"opensro.online/server/internal/game/social/chat"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/simulation"
)

/*
================
tokenKill

One fatal blow by the actor on a Tiger Girl the partner has already hit
for 99 of its 100 HP, against a fresh honor ledger. shape edits both
characters before the kill; on is the combined unique-rewards runtime
rule.
================
*/
func tokenKill(t *testing.T, on bool, shape func(today int64, actor, partner *enterworld.Character)) (*enterworld.Character, *enterworld.Character, OpResult, *fakeHonorAwards) {
	t.Helper()
	awards := &fakeHonorAwards{}
	actor, partner, result := tokenKillWithOptions(t, nasrunKillOptions{socket: true, rewards: on, awards: awards, shape: shape})
	return actor, partner, result, awards
}

/*
================
tokenKillRoll

tokenKill drawing drop rolls of one constant value, with prizes added
to the runtime's item refs so lucky-drop grants resolve (nil for those
tests).
================
*/
func tokenKillRoll(t *testing.T, on bool, roll uint32, prizes map[string]*enterworld.ItemRef, shape func(today int64, actor, partner *enterworld.Character)) (*enterworld.Character, *enterworld.Character, OpResult) {
	t.Helper()
	return tokenKillWithOptions(t, nasrunKillOptions{socket: true, rewards: on, roll: roll, prizes: prizes, shape: shape})
}

/*
================
nasrunKillOptions

The system and supply switches are separate so a fixture can prove both
native (both off) and system-only kills without replacing production hooks.
================
*/
type nasrunKillOptions struct {
	// codename and grade name the killed unique; empty is a grade-3
	// Tiger Girl.
	codename string
	grade    uint8
	socket   bool
	rewards  bool
	// awards is the fake Activity Honor ledger the kill pays into;
	// nil leaves the runtime without one (the payment is skipped).
	awards *fakeHonorAwards
	roll   uint32
	prizes map[string]*enterworld.ItemRef
	shape  func(today int64, actor, partner *enterworld.Character)
	// gachaCards turns SRO_GACHA_EARN_SOURCES' lucky card roll on.
	gachaCards bool
}

/*
================
tokenKillWithOptions

The shared fatal-hit settlement for every Nasrun switch posture.
================
*/
func tokenKillWithOptions(t *testing.T, options nasrunKillOptions) (*enterworld.Character, *enterworld.Character, OpResult) {
	t.Helper()
	rt, _, actor, target := newCombatTestRuntime(t, 100)
	rt.NasrunSocket = options.socket
	rt.NasrunUniqueRewards = options.rewards
	rt.GachaEarnSources = options.gachaCards
	if options.awards != nil {
		rt.HonorAwards = options.awards
	}
	ref := target.Ref
	ref.Codename, ref.MonsterType = "MOB_CH_TIGERWOMAN", 3
	if options.codename != "" {
		ref.Codename, ref.MonsterType = options.codename, options.grade
	}
	rt.Monsters = simulation.NewMonsterState(monster.TemplateFromParts(map[uint32]monster.MonsterRef{ref.RefObjID: ref}, []monster.NestRow{{SpawnPoint: target.Spawn, RetailEvidence: true, MaxCount: 1}}))
	rt.Monsters.SetTimeSource(rt.Now)
	rt.Monsters.StartDivision(testDivision)
	rt.Monsters.AdvancePopulation(rt.Monsters.CurrentTimeMillis())
	target = rt.Monsters.InstancesInRegions(testDivision, []uint16{target.Spawn.RegionID})[0]
	deps := rt.deps.(*enterworld.Deps)
	for codename, ref := range options.prizes {
		deps.Items.(staticItemSource)[codename] = ref
	}
	source := fixtureCharacters(deps.Characters)
	partner := *actor
	partner.ID, partner.Name, partner.MissionInventory = 4, "partner", nil
	actor.AccountID, partner.AccountID = "acct-actor", "acct-partner"
	if options.shape != nil {
		options.shape(nasrun.TokenDay(rt.Now().UTC()), actor, &partner)
	}
	source[testDivision] = append(source[testDivision], &partner)
	hits := rt.Monsters.ApplyDamageSequence(testDivision, target.Gid, 100, []simulation.MonsterDamagePlan{
		{GID: target.Gid, Damage: 99, CreditGID: enterworld.ObjectIDForCharacter(&partner)},
	})
	if len(hits) != 1 || hits[0].Fatal {
		t.Fatal("nonfatal contribution setup failed")
	}
	rt.DropRoll = constantDropRoll(options.roll)
	result := rt.HandleTargetInteract(testDivision, actor, wire.SkillAction{ActionId: 2, HasTarget: true, TargetGid: target.Gid}.Encode())
	return actor, &partner, result
}

/*
================
honorAwardsFor

The fake ledger's unique-source awards to one character.
================
*/
func honorAwardsFor(awards *fakeHonorAwards, characterID int64) []honor.Award {
	var out []honor.Award
	for _, a := range awards.awards {
		if a.Source == nasrunUniqueHonorSource && a.CharacterID == characterID {
			out = append(out, a)
		}
	}
	return out
}

/*
================
capNotices

The unique-kill cap notices among frames (the notice names unique
kills, UTF-16 on the wire).
================
*/
func capNotices(frames []wire.Frame) int {
	n := 0
	for _, frame := range frames {
		if frame.Opcode == chat.OpChatBroadcast && strings.Contains(string(frame.Payload), "u\x00n\x00i\x00q\x00u\x00e\x00 \x00k\x00i\x00l\x00l\x00s\x00") {
			n++
		}
	}
	return n
}

/*
================
partnerFrames
================
*/
func partnerFrames(result OpResult, id int64) []wire.Frame {
	var frames []wire.Frame
	for _, recipient := range result.Recipients {
		if recipient.CharacterID == id {
			frames = append(frames, recipient.Frames...)
		}
	}
	return frames
}

/*
================
TestNasrunUniqueHonorThroughAKill
================
*/
func TestNasrunUniqueHonorThroughAKill(t *testing.T) {
	for _, on := range []bool{false, true} {
		actor, partner, _, awards := tokenKill(t, on, nil)
		for _, character := range []*enterworld.Character{actor, partner} {
			got := honorAwardsFor(awards, character.ID)
			if !on {
				if len(got) != 0 {
					t.Fatalf("rewards off paid %s: %v", character.Name, got)
				}
				continue
			}
			if len(got) != 1 || got[0].Points != nasrun.TokensEasy || !got[0].Unranked {
				t.Fatalf("%s awards %v, want one unranked award of %d (permanent balance only, #5860)", character.Name, got, nasrun.TokensEasy)
			}
		}
	}
}

/*
================
TestNasrunUniqueHonorOneAwardPerAccount

The partner dealt 99 of the 100 damage, so on a shared account it is the
top contributor and the only earner.
================
*/
func TestNasrunUniqueHonorOneAwardPerAccount(t *testing.T) {
	actor, partner, _, awards := tokenKill(t, true, func(_ int64, actor, partner *enterworld.Character) {
		actor.AccountID, partner.AccountID = "shared", "shared"
	})
	if got := honorAwardsFor(awards, actor.ID); len(got) != 0 {
		t.Fatalf("the actor earned %v on a shared account", got)
	}
	if got := honorAwardsFor(awards, partner.ID); len(got) != 1 || got[0].Points != nasrun.TokensEasy {
		t.Fatalf("the partner earned %v, want one award of %d", got, nasrun.TokensEasy)
	}
}

/*
================
TestNasrunUniqueHonorSkipsTheLevelBand
================
*/
func TestNasrunUniqueHonorSkipsTheLevelBand(t *testing.T) {
	high := int64(200)
	actor, partner, _, awards := tokenKill(t, true, func(_ int64, _, partner *enterworld.Character) { partner.Level = &high })
	if got := honorAwardsFor(awards, partner.ID); len(got) != 0 {
		t.Fatalf("a contributor past the band earned %v", got)
	}
	if got := honorAwardsFor(awards, actor.ID); len(got) != 1 {
		t.Fatalf("the actor in band earned %v", got)
	}
}

/*
================
TestNasrunUniqueHonorStopsAtTheDailyCap

A character whose ledger already holds today's cap earns nothing more;
one whose award fills the day is told. The seed rides the shape hook,
which runs before the kill.
================
*/
func TestNasrunUniqueHonorStopsAtTheDailyCap(t *testing.T) {
	// At the cap: the kill adds no award.
	awards := &fakeHonorAwards{}
	_, partner, result := tokenKillWithOptions(t, nasrunKillOptions{socket: true, rewards: true, awards: awards, shape: func(_ int64, _, partner *enterworld.Character) {
		awards.awards = append(awards.awards, honor.Award{CharacterID: partner.ID, Source: nasrunUniqueHonorSource, Points: nasrun.TokenDailyCap, Unranked: true})
	}})
	if got := honorAwardsFor(awards, partner.ID); len(got) != 1 {
		t.Fatalf("a capped partner holds %v, want only the seed", got)
	}
	if capNotices(partnerFrames(result, partner.ID)) != 0 {
		t.Fatal("a capped partner was told")
	}

	// One below the easy award: the kill fills the day and says so.
	filling := &fakeHonorAwards{}
	_, fillingPartner, fillingResult := tokenKillWithOptions(t, nasrunKillOptions{socket: true, rewards: true, awards: filling, shape: func(_ int64, _, partner *enterworld.Character) {
		filling.awards = append(filling.awards, honor.Award{CharacterID: partner.ID, Source: nasrunUniqueHonorSource, Points: nasrun.TokenDailyCap - nasrun.TokensEasy, Unranked: true})
	}})
	if got := honorAwardsFor(filling, fillingPartner.ID); len(got) != 2 {
		t.Fatalf("the filling kill paid %v, want the seed and the award", got)
	}
	if capNotices(partnerFrames(fillingResult, fillingPartner.ID)) != 1 {
		t.Fatal("the earner who filled the day was not told")
	}
}

/*
================
TestNasrunUniqueHonorBothOffNative

A native shard pays neither contributor any honor.
================
*/
func TestNasrunUniqueHonorBothOffNative(t *testing.T) {
	awards := &fakeHonorAwards{}
	actor, partner, _ := tokenKillWithOptions(t, nasrunKillOptions{socket: false, rewards: false, awards: awards})
	if len(honorAwardsFor(awards, actor.ID)) != 0 || len(honorAwardsFor(awards, partner.ID)) != 0 {
		t.Fatalf("native kill paid honor: %v", awards.awards)
	}
}

/*
================
TestNasrunUniqueHonorWithoutTheHonorSwitch

The unique rewards run but Activity Honor does not: nothing is planned
to pay into, and the kill still settles (the mall keeps its Spirits
withheld, the goods stay unlisted — the source just pays nothing).
================
*/
func TestNasrunUniqueHonorWithoutTheHonorSwitch(t *testing.T) {
	_, _, result := tokenKillWithOptions(t, nasrunKillOptions{socket: true, rewards: true})
	if len(result.Frames) == 0 {
		t.Fatal("the kill settled nothing without the honor switch")
	}
}

/*
================
TestNasrunUniqueHonorFollowsTheTableNotTheGrade

The owner's codename table alone names the paying uniques (#4921):
Black Snake, a grade-8 boss on the hard list, pays the hard award, and
a grade-8 Tomb General outside the table pays nothing.
================
*/
func TestNasrunUniqueHonorFollowsTheTableNotTheGrade(t *testing.T) {
	cases := []struct {
		codename string
		want     int64
	}{
		{"MOB_TQ_BLACKSNAKE", nasrun.TokensHard},
		{"MOB_TQ_TOMBGENERAL_CLON", 0},
	}
	for _, tc := range cases {
		awards := &fakeHonorAwards{}
		actor, partner, _ := tokenKillWithOptions(t, nasrunKillOptions{codename: tc.codename, grade: 8, socket: true, rewards: true, awards: awards, roll: dropRollWinsNone})
		for _, character := range []*enterworld.Character{actor, partner} {
			got := honorAwardsFor(awards, character.ID)
			if tc.want == 0 {
				if len(got) != 0 {
					t.Fatalf("%s: %s earned %v, want nothing", tc.codename, character.Name, got)
				}
				continue
			}
			if len(got) != 1 || got[0].Points != tc.want {
				t.Fatalf("%s: %s earned %v, want one award of %d", tc.codename, character.Name, got, tc.want)
			}
		}
	}
}
