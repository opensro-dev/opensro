/*
===========================================================================

battlearena_entry_test.go - the Battle Arena entry conditions at the
application and at the close, and the applications left unmatched

===========================================================================
*/
package action

import (
	"bytes"
	"testing"
	"time"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/world/battlearena"
	"opensro.online/server/internal/game/world/instance"
	"opensro.online/server/internal/game/world/styria"
)

/*
================
TestBattleArenaApplyRefusesAStallKeeper

A character keeping a stall cannot apply: the entry check refuses the
stall keeper's states with 9.
================
*/
func TestBattleArenaApplyRefusesAStallKeeper(t *testing.T) {
	keeper := styriaTestCharacter(1, "Keeper", 0)
	rt, _ := newBattleArenaRuntime(t, keeper)
	if err := rt.Stalls.Open(testDivision, keeper.Name, "wares", 0); err != nil {
		t.Fatal(err)
	}
	apply := []byte{battlearena.ActionApply, battlearena.ModeRandom, battlearena.RuleScore}
	got := battleArenaReply(t, rt.HandleBattleArenaRequest(testDivision, keeper, apply))
	if !bytes.Equal(got, []byte{0xFF, battlearena.RefuseEntrance}) {
		t.Fatalf("a stall keeper's application = % X, want FF 09", got)
	}
	rt.Stalls.Close(testDivision, keeper.Name)
	got = battleArenaReply(t, rt.HandleBattleArenaRequest(testDivision, keeper, apply))
	if !bytes.Equal(got, []byte{0xFF, 0x00, battlearena.ModeRandom, battlearena.ActionApply}) {
		t.Fatalf("with the stall closed = % X, want the accepted frame", got)
	}
}

/*
================
TestBattleArenaCloseRefusesWhoNoLongerMeetsTheConditions

The close runs the application's entry check again before it fields
anyone: an applicant who since opened a stall, put on a job suit or
mounted hears the check's code and takes no place on a side. The
matcher deals only those who passed: of eight, five remain, so the odd
last one is cut and hears the game cancelled, and the match fields
four, all of whom enter.
================
*/
func TestBattleArenaCloseRefusesWhoNoLongerMeetsTheConditions(t *testing.T) {
	fighters := arenaFighters(8, 40)
	rt, _, pushes := newArenaRuntime(t, fighters...)
	keeper, suited, rider := fighters[0], fighters[1], fighters[2]
	if err := rt.Stalls.Open(testDivision, keeper.Name, "wares", 0); err != nil {
		t.Fatal(err)
	}
	suited.MissionInventory = styriaTestCharacter(suited.ID, suited.Name, domain.JobHunter).MissionInventory
	rider.ActiveCOS = &enterworld.CharacterCOS{GID: 900001, Summoned: true, Mounted: true}

	rt.battleArenaClosed(battlearena.Slot{Mode: battlearena.ModeRandom, RuleMask: battlearena.MaskScore}, arenaRandomBucket(fighters))
	match := onlyArenaMatch(t, rt)

	want := map[string]uint8{keeper.Name: battlearena.RefuseEntrance, suited.Name: battlearena.RefuseJobSuit,
		rider.Name: battlearena.RefuseEntrance}
	for name, code := range want {
		for _, id := range match.order {
			if match.participants[id].fighter.Name == name {
				t.Fatalf("%s was fielded", name)
			}
		}
		if !pushes.has(name, 0xFF, code) || pushes.has(name, 0xFF, battlearena.RefuseGameCancelled) {
			t.Fatalf("%s heard %v, want only FF %02X", name, pushes.payloads(name), code)
		}
	}
	cut := fighters[7]
	if !pushes.has(cut.Name, 0xFF, battlearena.RefuseGameCancelled) {
		t.Fatalf("%s, the odd one out, was not told the game is cancelled", cut.Name)
	}
	if len(match.order) != 4 {
		t.Fatalf("fielded = %d, want 4", len(match.order))
	}
	for _, id := range match.order {
		if p := match.participants[id]; !p.entered {
			t.Fatalf("%s was fielded but did not enter", p.fighter.Name)
		}
	}
}

/*
================
TestBattleArenaUnmatchedApplicationsHearTheGameCancelled

A close that fields no match tells every applicant the game is
cancelled ({0xFF, 6}) and leaves them in the open world; a close that
fields everyone tells nobody.
================
*/
func TestBattleArenaUnmatchedApplicationsHearTheGameCancelled(t *testing.T) {
	// Three level-60 applicants: the random matcher needs eight above
	// level 50.
	few := arenaFighters(3, 60)
	rt, _, pushes := newArenaRuntime(t, few...)
	rt.battleArenaClosed(battlearena.Slot{Mode: battlearena.ModeRandom, RuleMask: battlearena.MaskScore}, arenaRandomBucket(few))
	rt.battleArena.matches.mu.Lock()
	running := len(rt.battleArena.matches.list)
	rt.battleArena.matches.mu.Unlock()
	if running != 0 {
		t.Fatalf("running matches = %d, want none", running)
	}
	for _, c := range few {
		if !pushes.has(c.Name, 0xFF, battlearena.RefuseGameCancelled) {
			t.Fatalf("%s was not told the game is cancelled", c.Name)
		}
		if domain.CharacterWorldInstance(c) != domain.DefaultWorldInstance {
			t.Fatalf("%s left the open world", c.Name)
		}
	}

	full := arenaFighters(8, 40)
	rt, _, pushes = newArenaRuntime(t, full...)
	rt.battleArenaClosed(battlearena.Slot{Mode: battlearena.ModeRandom, RuleMask: battlearena.MaskScore}, arenaRandomBucket(full))
	for _, c := range full {
		if pushes.has(c.Name, 0xFF, battlearena.RefuseGameCancelled) {
			t.Fatalf("%s was fielded yet told the game is cancelled", c.Name)
		}
	}
}

/*
================
arenaUnitGids

The object identities of a party's or guild's characters.
================
*/
func arenaUnitGids(characters []*enterworld.Character) []uint32 {
	out := make([]uint32, 0, len(characters))
	for _, c := range characters {
		out = append(out, enterworld.ObjectIDForCharacter(c))
	}
	return out
}

/*
================
arenaPartyClose

Closes a Party/Score window over the given parties, each applied for
by its first character: parties are the reference parties standing at
the close, applied the members each application recorded.
================
*/
func arenaPartyClose(rt *Runtime, parties []RewardParty, applied [][]*enterworld.Character) {
	rt.RewardParties = func(string) []RewardParty { return parties }
	var entries []battlearena.Entry
	for index, members := range applied {
		applicant := members[0]
		entries = append(entries, battlearena.Entry{
			Division: testDivision, CharacterID: applicant.ID, Name: applicant.Name,
			Gid: enterworld.ObjectIDForCharacter(applicant), Mode: battlearena.ModeParty,
			Rule: battlearena.RuleScore, Level: int(*applicant.Level),
			PartyMembers: arenaUnitGids(members), PartyOrder: parties[index].Order,
		})
	}
	bucket := map[int][]battlearena.Entry{battlearena.Bucket(battlearena.ModeParty, battlearena.RuleScore): entries}
	rt.battleArenaClosed(battlearena.Slot{Mode: battlearena.ModeParty, RuleMask: battlearena.MaskScore}, bucket)
}

/*
================
TestBattleArenaUnmatchedPartyHearsTheGameCancelledWhole

Three parties: the first two by rank fight, and every member of the
third, the one left without an opponent, hears the game cancelled,
not its applicant alone.
================
*/
func TestBattleArenaUnmatchedPartyHearsTheGameCancelledWhole(t *testing.T) {
	red := arenaE2EFighters(5, 70, 1, "Red")
	blue := arenaE2EFighters(5, 65, 11, "Blue")
	green := arenaE2EFighters(5, 60, 21, "Grn")
	rt, _, pushes := newArenaRuntime(t, append(append(append([]*enterworld.Character(nil), red...), blue...), green...)...)
	arenaPartyClose(rt, []RewardParty{
		{Order: 1, LeaderID: arenaUnitGids(red)[0], Members: arenaUnitGids(red)},
		{Order: 2, LeaderID: arenaUnitGids(blue)[0], Members: arenaUnitGids(blue)},
		{Order: 3, LeaderID: arenaUnitGids(green)[0], Members: arenaUnitGids(green)},
	}, [][]*enterworld.Character{red, blue, green})
	onlyArenaMatch(t, rt)
	for _, c := range green {
		if !pushes.has(c.Name, 0xFF, battlearena.RefuseGameCancelled) {
			t.Fatalf("%s of the unpaired party was not told the game is cancelled", c.Name)
		}
	}
	for _, c := range append(append([]*enterworld.Character(nil), red...), blue...) {
		if pushes.has(c.Name, 0xFF, battlearena.RefuseGameCancelled) {
			t.Fatalf("%s was fielded yet told the game is cancelled", c.Name)
		}
	}
}

/*
================
TestBattleArenaLapsedPartyHearsNothing

A party whose applicant left it before the close lapses: the shard
manager drops it before the matcher without a word, so neither its
applicant nor the party it left hears the game cancelled, while the
two standing parties fight.
================
*/
func TestBattleArenaLapsedPartyHearsNothing(t *testing.T) {
	red := arenaE2EFighters(5, 70, 1, "Red")
	blue := arenaE2EFighters(5, 65, 11, "Blue")
	gold := arenaE2EFighters(5, 80, 21, "Gold")
	rt, _, pushes := newArenaRuntime(t, append(append(append([]*enterworld.Character(nil), red...), blue...), gold...)...)
	arenaPartyClose(rt, []RewardParty{
		{Order: 1, LeaderID: arenaUnitGids(red)[0], Members: arenaUnitGids(red)},
		{Order: 2, LeaderID: arenaUnitGids(blue)[0], Members: arenaUnitGids(blue)},
		// Gold's applicant left Gold after applying.
		{Order: 3, LeaderID: arenaUnitGids(gold)[1], Members: arenaUnitGids(gold[1:])},
	}, [][]*enterworld.Character{red, blue, gold})
	onlyArenaMatch(t, rt)
	for _, c := range gold {
		if pushes.has(c.Name, 0xFF, battlearena.RefuseGameCancelled) {
			t.Fatalf("%s of the lapsed party was told the game is cancelled", c.Name)
		}
	}
}

/*
================
TestBattleArenaUnmatchedGuildHearsTheGameCancelledWhole

Three guilds of ten: the first two by rank fight, and every entrant
the third guild's applicant listed hears the game cancelled.
================
*/
func TestBattleArenaUnmatchedGuildHearsTheGameCancelledWhole(t *testing.T) {
	lion := arenaE2EFighters(10, 70, 1, "Lion")
	wolf := arenaE2EFighters(10, 65, 21, "Wolf")
	bear := arenaE2EFighters(10, 60, 41, "Bear")
	all := append(append(append([]*enterworld.Character(nil), lion...), wolf...), bear...)
	rt, _, pushes := newArenaRuntime(t, all...)
	apply := func(guild int64, entrants []*enterworld.Character) battlearena.Entry {
		applicant := entrants[0]
		return battlearena.Entry{
			Division: testDivision, CharacterID: applicant.ID, Name: applicant.Name,
			Gid: enterworld.ObjectIDForCharacter(applicant), Mode: battlearena.ModeGuild,
			Rule: battlearena.RuleScore, Level: int(*applicant.Level),
			GuildID: guild, GuildEntrants: arenaUnitGids(entrants),
		}
	}
	bucket := map[int][]battlearena.Entry{battlearena.Bucket(battlearena.ModeGuild, battlearena.RuleScore): {
		apply(1, lion), apply(2, wolf), apply(3, bear),
	}}
	rt.battleArenaClosed(battlearena.Slot{Mode: battlearena.ModeGuild, RuleMask: battlearena.MaskScore}, bucket)
	onlyArenaMatch(t, rt)
	for _, c := range bear {
		if !pushes.has(c.Name, 0xFF, battlearena.RefuseGameCancelled) {
			t.Fatalf("%s of the unpaired guild was not told the game is cancelled", c.Name)
		}
	}
	for _, c := range append(append([]*enterworld.Character(nil), lion...), wolf...) {
		if pushes.has(c.Name, 0xFF, battlearena.RefuseGameCancelled) {
			t.Fatalf("%s was fielded yet told the game is cancelled", c.Name)
		}
	}
}

/*
================
TestBattleArenaNoMatchWorldTellsEveryFighter

A match whose arena world layer cannot open (every layer of its world
taken) seats nobody, and every fighter of both sides hears {0xFF, 7},
not the game cancelled.
================
*/
func TestBattleArenaNoMatchWorldTellsEveryFighter(t *testing.T) {
	full := arenaFighters(8, 40)
	rt, _, pushes := newArenaRuntime(t, full...)
	world, ok := battlearena.WorldFor(battlearena.RuleScore, battlearena.SizeSmall)
	if !ok {
		t.Fatal("no Score arena world")
	}
	for {
		if _, opened := rt.Monsters.OpenInstanceLayer(testDivision, instance.DefinitionID(world.ID)); !opened {
			break
		}
	}
	rt.battleArenaClosed(battlearena.Slot{Mode: battlearena.ModeRandom, RuleMask: battlearena.MaskScore}, arenaRandomBucket(full))
	rt.battleArena.matches.mu.Lock()
	running := len(rt.battleArena.matches.list)
	rt.battleArena.matches.mu.Unlock()
	if running != 0 {
		t.Fatalf("running matches = %d, want none", running)
	}
	for _, c := range full {
		if !pushes.has(c.Name, 0xFF, battlearena.RefuseNoMatchWorld) {
			t.Fatalf("%s was not told the match world could not open", c.Name)
		}
		if pushes.has(c.Name, 0xFF, battlearena.RefuseGameCancelled) {
			t.Fatalf("%s heard the game cancelled", c.Name)
		}
	}
}

/*
================
TestBattleArenaBandlessJobFighterHearsTheLevelRefusal

A job application whose level has no band reaches the close (the
reference server's level gate ran at the application): the job matcher
gives it no seat and answers {0xFF, 5}; the fighters left without a
match hear the game cancelled.
================
*/
func TestBattleArenaBandlessJobFighterHearsTheLevelRefusal(t *testing.T) {
	fighters := arenaFighters(4, 40)
	*fighters[1].Level = 15
	// Dressed as their applications say: the close's entry check reads
	// the live suit.
	for index, c := range fighters {
		job := domain.JobHunter
		if index >= 2 {
			job = domain.JobThief
		}
		c.MissionInventory = styriaTestCharacter(c.ID, c.Name, job).MissionInventory
	}
	rt, _, pushes := newArenaRuntime(t, fighters...)
	var entries []battlearena.Entry
	for index, c := range fighters {
		entries = append(entries, battlearena.Entry{
			Division: testDivision, CharacterID: c.ID, Name: c.Name,
			Gid: enterworld.ObjectIDForCharacter(c), Mode: battlearena.ModeJob,
			Rule: battlearena.RuleScore, Level: int(*c.Level), JobSuit: true, JobThief: index >= 2,
		})
	}
	rt.battleArenaClosed(battlearena.Slot{Mode: battlearena.ModeJob, RuleMask: battlearena.MaskScore},
		map[int][]battlearena.Entry{battlearena.Bucket(battlearena.ModeJob, battlearena.RuleScore): entries})
	for index, c := range fighters {
		want, other := battlearena.RefuseGameCancelled, battlearena.RefuseLevel
		if index == 1 {
			want, other = other, want
		}
		if !pushes.has(c.Name, 0xFF, want) || pushes.has(c.Name, 0xFF, other) {
			t.Fatalf("%s (level %d): pushes %v, want only {0xFF, %d}", c.Name, *c.Level, pushes.payloads(c.Name), want)
		}
	}
}

/*
================
TestBattleArenaFieldsOnTheLevelAtTheClose

Eight random applicants at level 40 who reach level 70 before the
window closes: the close's entry check answers each fighter's level
now, the shard manager files it over the application's, and the match
is fielded on it (its monster band the average level's, band 4, not
the application's band 2).
================
*/
func TestBattleArenaFieldsOnTheLevelAtTheClose(t *testing.T) {
	fighters := arenaFighters(8, 40)
	rt, _, _ := newArenaRuntime(t, fighters...)
	bucket := arenaRandomBucket(fighters)
	for _, c := range fighters {
		level := int64(70)
		c.Level, c.MaxLevel = &level, &level
	}
	rt.battleArenaClosed(battlearena.Slot{Mode: battlearena.ModeRandom, RuleMask: battlearena.MaskScore}, bucket)
	match := onlyArenaMatch(t, rt)
	if want := battlearena.LevelBand(70); match.plan.Band != want {
		t.Fatalf("the match's band = %d, want %d (the level at the close)", match.plan.Band, want)
	}
	for _, side := range match.plan.Sides {
		for _, fighter := range side {
			if fighter.Level != 70 {
				t.Fatalf("%s fielded at level %d, want 70", fighter.Name, fighter.Level)
			}
		}
	}
}

/*
================
TestBattleArenaFieldedApplicantStaysMarkedUntilTheArenaClose

The game server's applied-fighter map outlives the window: from the
participation's close to the arena close a fielded applicant still
shows registered at the manager (0x8000), a new application hears 2
and a cancel hears 4, while an applicant the close refused or cut is
let go at once. The arena close, ten minutes after the participation's,
lets everyone go.
================
*/
func TestBattleArenaFieldedApplicantStaysMarkedUntilTheArenaClose(t *testing.T) {
	fighters := arenaFighters(8, 40)
	rt, clock, _ := newArenaRuntime(t, fighters...)
	clock.now = time.Date(2026, 1, 5, 2, 25, 0, 0, time.UTC)
	apply := []byte{battlearena.ActionApply, battlearena.ModeRandom, battlearena.RuleScore}
	for _, c := range fighters {
		if got := battleArenaReply(t, rt.HandleBattleArenaRequest(testDivision, c, apply)); got[1] != battlearena.AnswerAccepted {
			t.Fatalf("%s applied: % X", c.Name, got)
		}
	}
	keeper, cut := fighters[0], fighters[7]
	if err := rt.Stalls.Open(testDivision, keeper.Name, "wares", 0); err != nil {
		t.Fatal(err)
	}
	fighters[1].MissionInventory = styriaTestCharacter(fighters[1].ID, fighters[1].Name, domain.JobHunter).MissionInventory
	fighters[2].ActiveCOS = &enterworld.CharacterCOS{GID: 900001, Summoned: true, Mounted: true}

	tick := func(at time.Time) {
		clock.now = at
		rt.advanceBattleArena(at.UnixMilli())
	}
	tick(clock.now)
	tick(time.Date(2026, 1, 5, 2, 30, 0, 0, time.UTC))
	match := onlyArenaMatch(t, rt)
	fielded := match.participants[match.order[0]].fighter.Name
	var applicant *enterworld.Character
	for _, c := range fighters {
		if c.Name == fielded {
			applicant = c
		}
	}
	state := func(c *enterworld.Character) uint16 {
		t.Helper()
		value, _ := rt.battleArenaManagerState(testDivision, c, styria.ManagerCodename)
		return value
	}
	if got := state(applicant); got != battleArenaStateRegistered {
		t.Fatalf("fielded %s after the participation's close: 0x%04X, want 0x8000", fielded, got)
	}
	if got := battleArenaReply(t, rt.HandleBattleArenaRequest(testDivision, applicant, apply)); !bytes.Equal(got, []byte{0xFF, battlearena.RefuseAlreadyRegistered}) {
		t.Fatalf("fielded %s applying again = % X, want FF 02", fielded, got)
	}
	if got := battleArenaReply(t, rt.HandleBattleArenaRequest(testDivision, applicant, []byte{battlearena.ActionCancel})); !bytes.Equal(got, []byte{0xFF, battlearena.RefuseClosed}) {
		t.Fatalf("fielded %s cancelling = % X, want FF 04", fielded, got)
	}
	for _, c := range []*enterworld.Character{keeper, cut} {
		if got := state(c); got != battlearena.ModeNone {
			t.Fatalf("%s, refused or cut at the close: 0x%04X, want 4", c.Name, got)
		}
	}
	tick(time.Date(2026, 1, 5, 2, 39, 59, 0, time.UTC))
	if got := state(applicant); got != battleArenaStateRegistered {
		t.Fatalf("fielded %s before the arena close: 0x%04X, want 0x8000", fielded, got)
	}
	tick(time.Date(2026, 1, 5, 2, 40, 0, 0, time.UTC))
	if got := state(applicant); got != battlearena.ModeNone {
		t.Fatalf("fielded %s after the arena close: 0x%04X, want 4", fielded, got)
	}
}
