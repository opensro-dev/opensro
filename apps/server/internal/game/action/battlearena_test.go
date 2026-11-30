/*
===========================================================================

battlearena_test.go - Battle Arena registration: the switch, applying,
cancelling, the manager's state and the window notices

===========================================================================
*/
package action

import (
	"bytes"
	"testing"
	"time"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/battlearena"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/simulation"
	"opensro.online/server/internal/game/world/styria"
)

/*
================
battleArenaGuilds

A guild store holding one guild: Guild and GuildOfCharacter, the two
doors the arena's guild admission reads.
================
*/
type battleArenaGuilds struct {
	enterworld.GuildStore
	guild   domain.GuildRecord
	members []domain.GuildMemberRecord
}

/*
================
battleArenaGuilds.Guild
================
*/
func (g battleArenaGuilds) Guild(_ string, id int64) (domain.GuildRecord, []domain.GuildMemberRecord, bool) {
	if id != g.guild.ID {
		return domain.GuildRecord{}, nil, false
	}
	return g.guild, g.members, true
}

/*
================
battleArenaGuilds.GuildOfCharacter
================
*/
func (g battleArenaGuilds) GuildOfCharacter(_ string, characterID int64) (int64, bool) {
	for _, member := range g.members {
		if member.CharID == characterID {
			return g.guild.ID, true
		}
	}
	return 0, false
}

// The rig's windows: a random Score window at 02:20, a party Score
// window at 03:50 and a guild Score window at 05:00 (UTC).
var battleArenaTestSlots = []battlearena.Slot{
	{Mode: battlearena.ModeRandom, OpenMinute: 2*60 + 20, RuleMask: battlearena.MaskScore},
	{Mode: battlearena.ModeParty, OpenMinute: 3*60 + 50, RuleMask: battlearena.MaskScore},
	{Mode: battlearena.ModeGuild, OpenMinute: 5 * 60, RuleMask: battlearena.MaskScore},
	{Mode: battlearena.ModeJob, OpenMinute: 6 * 60, RuleMask: battlearena.MaskScore},
}

/*
================
newBattleArenaRuntime

The lane rig: the switch on, the test windows, the fake clock inside
the random window (02:22), characters admitted at the test start pose.
================
*/
func newBattleArenaRuntime(t *testing.T, characters ...*enterworld.Character) (*Runtime, *fakeClock) {
	t.Helper()
	deps := &enterworld.Deps{
		Characters: enterworld.StaticCharacterSource{testDivision: characters},
		Items:      testItems(),
		NpcSpawns:  enterworld.NpcSpawnConfig{Roster: simulation.DefaultNpcRoster()},
	}
	rt := NewRuntime(deps, nil)
	clock := &fakeClock{now: time.Date(2026, 1, 5, 2, 22, 0, 0, time.UTC)}
	rt.Now = clock.Now
	rt.PushCharacterFrames = func(_, _ string, _ []wire.Frame) {}
	rt.Monsters = simulation.NewMonsterState(monster.TemplateFromParts(nil, nil))
	rt.BattleArenaSlots = battleArenaTestSlots
	rt.ConfigureBattleArena("on")
	if rt.battleArena == nil {
		t.Fatal("ConfigureBattleArena(on) left the lane off")
	}
	for index, c := range characters {
		admitInstanceWorldCharacter(t, rt, c, uint64(index+1), instanceWorldTestStart)
	}
	return rt, clock
}

/*
================
battleArenaReply

The single 0x34D2 payload an application answers with.
================
*/
func battleArenaReply(t *testing.T, result OpResult) []byte {
	t.Helper()
	if len(result.Frames) != 1 || result.Frames[0].Opcode != wire.OpBattleArenaNotice {
		t.Fatalf("answer = %+v (refusal %q), want one 0x34D2 frame", result.Frames, result.DiagnosticRefusal)
	}
	return result.Frames[0].Payload
}

/*
================
TestBattleArenaOffIsTheShippedServer

Off, 0x74D3 is refused silently (v1.150 has no such request), the
manager's select result keeps its shipped bytes and the tick sends
nothing.
================
*/
func TestBattleArenaOffIsTheShippedServer(t *testing.T) {
	character := styriaTestCharacter(1, "Plain", 0)
	rt := NewRuntime(&enterworld.Deps{Characters: enterworld.StaticCharacterSource{testDivision: {character}}}, nil)
	rt.ConfigureBattleArena("off")
	result := rt.HandleBattleArenaRequest(testDivision, character, []byte{1, 0, 1})
	if len(result.Frames) != 0 || result.DiagnosticRefusal == "" {
		t.Fatalf("off answered %+v, want a silent refusal", result)
	}
	if _, ok := rt.battleArenaManagerState(testDivision, character, styria.ManagerCodename); ok {
		t.Fatal("off, the manager's select result grew a state word")
	}
	if frames := rt.advanceBattleArena(time.Now().UnixMilli()); frames != nil {
		t.Fatalf("off, the tick sent %+v", frames)
	}
}

/*
================
TestBattleArenaApplyAndCancel

An apply is accepted once ({FF 00 mode 01}); a second answers 2; a
cancel is accepted ({FF 00 mode 02}); a second cancel answers 1.
================
*/
func TestBattleArenaApplyAndCancel(t *testing.T) {
	character := styriaTestCharacter(1, "Plain", 0)
	rt, _ := newBattleArenaRuntime(t, character)
	apply := []byte{battlearena.ActionApply, battlearena.ModeRandom, battlearena.RuleScore}
	steps := []struct {
		payload []byte
		want    []byte
	}{
		{apply, []byte{0xFF, 0x00, 0x00, 0x01}},
		{apply, []byte{0xFF, battlearena.RefuseAlreadyRegistered}},
		{[]byte{battlearena.ActionCancel}, []byte{0xFF, 0x00, 0x00, 0x02}},
		{[]byte{battlearena.ActionCancel}, []byte{0xFF, battlearena.RefuseNotRegistered}},
	}
	for index, step := range steps {
		got := battleArenaReply(t, rt.HandleBattleArenaRequest(testDivision, character, step.payload))
		if !bytes.Equal(got, step.want) {
			t.Fatalf("step %d: % X, want % X", index, got, step.want)
		}
	}
}

/*
================
TestBattleArenaRefusesThroughTheHandler

Each refusal the lane reads from the record, its party and its guild,
answered as {FF code}.
================
*/
func TestBattleArenaRefusesThroughTheHandler(t *testing.T) {
	low := styriaTestCharacter(1, "Low", 0)
	level := int64(battlearena.MinLevel - 1)
	low.Level = &level
	suited := styriaTestCharacter(2, "Suited", domain.JobHunter)
	dead := styriaTestCharacter(3, "Dead", 0)
	*dead.CurrentHP = 0
	plain := styriaTestCharacter(4, "Plain", 0)
	rt, clock := newBattleArenaRuntime(t, low, suited, dead, plain)
	apply := func(mode, rule uint8) []byte { return []byte{battlearena.ActionApply, mode, rule} }

	cases := []struct {
		name      string
		character *enterworld.Character
		payload   []byte
		at        time.Time
		want      uint8
	}{
		{"level 19", low, apply(battlearena.ModeRandom, battlearena.RuleScore), clock.now, battlearena.RefuseLevel},
		{"a job suit in the random arena", suited, apply(battlearena.ModeRandom, battlearena.RuleScore), clock.now, battlearena.RefuseJobSuit},
		{"dead", dead, apply(battlearena.ModeRandom, battlearena.RuleScore), clock.now, battlearena.RefuseEntrance},
		{"a rule the window does not offer", plain, apply(battlearena.ModeRandom, battlearena.RuleFlag), clock.now, battlearena.RefuseClosed},
		{"no window open", plain, apply(battlearena.ModeRandom, battlearena.RuleScore),
			time.Date(2026, 1, 5, 2, 31, 0, 0, time.UTC), battlearena.RefuseClosed},
		{"a party window without a party", plain, apply(battlearena.ModeParty, battlearena.RuleScore),
			time.Date(2026, 1, 5, 3, 52, 0, 0, time.UTC), battlearena.RefuseNoParty},
		{"a guild window without a guild", plain, apply(battlearena.ModeGuild, battlearena.RuleScore),
			time.Date(2026, 1, 5, 5, 2, 0, 0, time.UTC), battlearena.RefuseNoGuild},
		{"the job window without a suit", plain, apply(battlearena.ModeJob, battlearena.RuleScore),
			time.Date(2026, 1, 5, 6, 2, 0, 0, time.UTC), battlearena.RefuseJobSuit},
	}
	for _, tc := range cases {
		clock.now = tc.at
		got := battleArenaReply(t, rt.HandleBattleArenaRequest(testDivision, tc.character, tc.payload))
		if !bytes.Equal(got, []byte{0xFF, tc.want}) {
			t.Errorf("%s: % X, want FF %02X", tc.name, got, tc.want)
		}
	}
}

/*
================
TestBattleArenaPartyApplyNeedsFive

The shard manager's party size: a party of four is refused (0x0E);
with five, any member registers it, the leader or not.
================
*/
func TestBattleArenaPartyApplyNeedsFive(t *testing.T) {
	leader := styriaTestCharacter(1, "Leader", 0)
	member := styriaTestCharacter(2, "Member", 0)
	rt, clock := newBattleArenaRuntime(t, leader, member)
	clock.now = time.Date(2026, 1, 5, 3, 52, 0, 0, time.UTC)
	leaderGid := enterworld.ObjectIDForCharacter(leader)
	memberGid := enterworld.ObjectIDForCharacter(member)
	members := []uint32{leaderGid, memberGid, 100900, 100901, 100902}
	rt.RewardParties = func(string) []RewardParty {
		return []RewardParty{{LeaderID: leaderGid, Members: members[:4]}}
	}
	apply := []byte{battlearena.ActionApply, battlearena.ModeParty, battlearena.RuleScore}

	if got := battleArenaReply(t, rt.HandleBattleArenaRequest(testDivision, leader, apply)); !bytes.Equal(got, []byte{0xFF, battlearena.RefusePartyTooSmall}) {
		t.Fatalf("party of four: % X, want the too-small refusal", got)
	}
	rt.RewardParties = func(string) []RewardParty {
		return []RewardParty{{LeaderID: leaderGid, Members: members}}
	}
	if got := battleArenaReply(t, rt.HandleBattleArenaRequest(testDivision, member, apply)); !bytes.Equal(got, []byte{0xFF, 0x00, battlearena.ModeParty, 0x01}) {
		t.Fatalf("a member of five: % X, want accepted", got)
	}
}

/*
================
TestBattleArenaGuildApplyNamesItsEntrants

A member who is not the master names ten members: accepted (neither
server checks the master), and the book keeps the entrants for the
matcher. A stranger in the list voids it (1); nine are too few (0x0F).
================
*/
func TestBattleArenaGuildApplyNamesItsEntrants(t *testing.T) {
	master := styriaTestCharacter(1, "Master", 0)
	officer := styriaTestCharacter(2, "Officer", 0)
	rt, clock := newBattleArenaRuntime(t, master, officer)
	clock.now = time.Date(2026, 1, 5, 5, 2, 0, 0, time.UTC)
	const guildID = 77
	members := []domain.GuildMemberRecord{{CharID: 1, Grade: domain.GuildLeaderGrade}, {CharID: 2, Grade: 2}}
	for id := int64(3); id <= 10; id++ {
		members = append(members, domain.GuildMemberRecord{CharID: id, Grade: 2})
	}
	rt.Guilds = battleArenaGuilds{guild: domain.GuildRecord{ID: guildID}, members: members}
	body := func(ids ...int64) []byte {
		w := wire.NewWriter(3 + 4*len(ids)).U8(battlearena.ActionApply).U8(battlearena.ModeGuild).U8(battlearena.RuleScore)
		for _, id := range ids {
			w.U32(enterworld.ObjectIDForCharacter(&enterworld.Character{ID: id}))
		}
		return w.Payload()
	}
	ten := []int64{1, 2, 3, 4, 5, 6, 7, 8, 9, 10}

	if got := battleArenaReply(t, rt.HandleBattleArenaRequest(testDivision, master, body(append(ten[:9:9], 999)...))); !bytes.Equal(got, []byte{0xFF, battlearena.RefuseNotRegistered}) {
		t.Fatalf("a stranger in the list: % X, want 1", got)
	}
	if got := battleArenaReply(t, rt.HandleBattleArenaRequest(testDivision, master, body(ten[:9]...))); !bytes.Equal(got, []byte{0xFF, battlearena.RefuseGuildTooFew}) {
		t.Fatalf("nine entrants: % X, want the too-few refusal", got)
	}
	if got := battleArenaReply(t, rt.HandleBattleArenaRequest(testDivision, officer, body(ten...))); !bytes.Equal(got, []byte{0xFF, 0x00, battlearena.ModeGuild, 0x01}) {
		t.Fatalf("an officer's ten entrants: % X, want accepted", got)
	}
	var drained map[int][]battlearena.Entry
	rt.battleArenaMatcher = func(_ battlearena.Slot, buckets map[int][]battlearena.Entry) []simulation.DivisionFrames {
		drained = buckets
		return nil
	}
	rt.advanceBattleArena(time.Date(2026, 1, 5, 5, 2, 0, 0, time.UTC).UnixMilli())
	rt.advanceBattleArena(time.Date(2026, 1, 5, 5, 10, 0, 0, time.UTC).UnixMilli())
	entries := drained[battlearena.Bucket(battlearena.ModeGuild, battlearena.RuleScore)]
	if len(entries) != 1 || entries[0].GuildID != guildID || len(entries[0].GuildEntrants) != len(ten) {
		t.Fatalf("closed guild bucket = %+v, want the ten entrants", entries)
	}
}

/*
================
TestBattleArenaManagerStateFollowsTheWindowAndTheBook

The state word: the open window's mode OR its mask, 0x8000 once the
selecting player holds an application, 4 with no window open; any
other NPC carries none.
================
*/
func TestBattleArenaManagerStateFollowsTheWindowAndTheBook(t *testing.T) {
	character := styriaTestCharacter(1, "Plain", 0)
	rt, clock := newBattleArenaRuntime(t, character)
	state := func() uint16 {
		t.Helper()
		value, ok := rt.battleArenaManagerState(testDivision, character, styria.ManagerCodename)
		if !ok {
			t.Fatal("the manager carries no state word while the switch is on")
		}
		return value
	}
	if got := state(); got != battlearena.ModeRandom|battlearena.MaskScore {
		t.Fatalf("open random window: 0x%04X, want 0x%04X", got, battlearena.ModeRandom|battlearena.MaskScore)
	}
	rt.HandleBattleArenaRequest(testDivision, character, []byte{battlearena.ActionApply, battlearena.ModeRandom, battlearena.RuleScore})
	if got := state(); got != 0x8000 {
		t.Fatalf("registered: 0x%04X, want 0x8000", got)
	}
	rt.HandleBattleArenaRequest(testDivision, character, []byte{battlearena.ActionCancel})
	clock.now = time.Date(2026, 1, 5, 2, 31, 0, 0, time.UTC)
	if got := state(); got != battlearena.ModeNone {
		t.Fatalf("no window: 0x%04X, want 4", got)
	}
	if _, ok := rt.battleArenaManagerState(testDivision, character, "NPC_CH_SMITH"); ok {
		t.Fatal("another NPC carries the manager's state word")
	}
}

/*
================
TestBattleArenaWindowBroadcastsItsNoticesAndClears

From just before the random window to its close: open, the two
alarms and closed reach the admitted division in order, the close
zeroes the mask, and the close clears the window's applications.
================
*/
func TestBattleArenaWindowBroadcastsItsNoticesAndClears(t *testing.T) {
	character := styriaTestCharacter(1, "Plain", 0)
	rt, _ := newBattleArenaRuntime(t, character)
	rt.HandleBattleArenaRequest(testDivision, character, []byte{battlearena.ActionApply, battlearena.ModeRandom, battlearena.RuleScore})

	rt.advanceBattleArena(time.Date(2026, 1, 5, 2, 19, 0, 0, time.UTC).UnixMilli())
	out := rt.advanceBattleArena(time.Date(2026, 1, 5, 2, 30, 0, 0, time.UTC).UnixMilli())
	want := [][]byte{
		{battlearena.NoticeOpen, battlearena.ModeRandom, 0x20, 0x00},
		{battlearena.NoticeAlarm5, battlearena.ModeRandom, 0x20, 0x00},
		{battlearena.NoticeAlarm1, battlearena.ModeRandom, 0x20, 0x00},
		{battlearena.NoticeClosed, battlearena.ModeRandom, 0x00, 0x00},
	}
	if len(out) != len(want) {
		t.Fatalf("notices = %d, want %d", len(out), len(want))
	}
	for index, division := range out {
		if division.DivisionID != testDivision || len(division.Frames) != 1 ||
			division.Frames[0].Opcode != wire.OpBattleArenaNotice || !bytes.Equal(division.Frames[0].Payload, want[index]) {
			t.Fatalf("notice %d = %+v, want % X to %s", index, division, want[index], testDivision)
		}
	}
	if rt.battleArena.book.Has(testDivision, character.Name) {
		t.Fatal("the application outlived its window")
	}
	if again := rt.advanceBattleArena(time.Date(2026, 1, 5, 2, 30, 0, 0, time.UTC).UnixMilli()); len(again) != 0 {
		t.Fatalf("a repeated tick re-sent %d notices", len(again))
	}
}
