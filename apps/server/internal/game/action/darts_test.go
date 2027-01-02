package action

import (
	"encoding/json"
	"testing"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/simulation"
)

func TestGullDarts(t *testing.T) {
	t.Setenv("SRO_LOCAL_STATE_ROOT", t.TempDir())
	a, b := rebirthTestCharacter(20, 100), rebirthTestCharacter(20, 100)
	a.ID = 1
	b.ID = 2
	a.Name = "Alice"
	b.Name = "Bob"
	rt, clock := newTestRuntime(a, testItems())
	rt.deps.(*enterworld.Deps).Characters = enterworld.StaticCharacterSource{testDivision: {a, b}}
	rt.BoatSurface = func(simulation.Spawn) (float64, bool) { return 0, false }
	var views []simulation.SessionView
	for _, c := range []*enterworld.Character{a, b} {
		c.World.Spawn = worldSpawnFromMission(simulation.Spawn{RegionID: 0x609c, X: 160, Y: 230, Z: 100})
		views = append(views, simulation.SessionView{DivisionID: testDivision, WorldInstance: domain.DefaultWorldInstance, CharacterID: c.ID, World: simulation.SeedWorldState(c)})
	}
	now := clock.now.UnixMilli()
	var boards int
	for _, row := range rt.AdvanceBoats(testDivision, now, views) {
		if row.Frames[0].Opcode == dartOpcode {
			boards++
		}
	}
	if boards != 2 {
		t.Fatal("missing hall")
	}
	x, y := enterworld.ObjectIDForCharacter(a), enterworld.ObjectIDForCharacter(b)
	rt.HandlePortal(testDivision, b, wire.NewWriter(9).U32(x).U8(dartSolo).U32(0).Payload())
	h := rt.fleet(testDivision).hall
	if h.games[0] != nil {
		t.Fatal("spoofed start")
	}
	rt.HandlePortal(testDivision, a, wire.NewWriter(9).U32(x).U8(dartHost).U32(0).Payload())
	rt.HandlePortal(testDivision, b, wire.NewWriter(9).U32(y).U8(dartJoin).U32(x).Payload())
	if g := h.games[0]; g == nil || len(g.Players) != 2 || g.Players[0].GID != x || g.Players[1].GID != y {
		t.Fatal("open PvP requests did not reach the hall")
	}
	rt.HandlePortal(testDivision, b, wire.NewWriter(9).U32(y).U8(dartLeave).U32(0).Payload())
	rt.HandlePortal(testDivision, a, wire.NewWriter(9).U32(x).U8(dartSolo).U32(0).Payload())
	if h.games[0] == nil {
		t.Fatal("no solo")
	}
	pack := func(x, y int) uint32 { return uint32(uint16(x)) | uint32(uint16(y))<<16 }
	shoot := func(id uint32, d uint32) { now += 2500; h.command(id, dartThrow, d, now) }
	shoot(y, 0)
	shoot(x, 0)
	h.command(x, dartThrow, 0, now)
	if h.games[0].Count != 1 {
		t.Fatal("rate/turn")
	}
	shoot(x, pack(5000, 1600))
	shoot(x, pack(-4000, -2900))
	if !h.records[1].Secret || h.records[2].Secret {
		t.Fatal("private unlock", h.games[0])
	}
	for i := 3; i < 20; i++ {
		shoot(x, 0)
	}
	if newHall(testDivision).records[1].Best != 919 {
		t.Fatal("best not saved")
	}
	h.command(y, dartInvite, x, now)
	h.command(x, dartAccept, y, now)
	g := h.games[0]
	if g.Scores != [2]int{501, 501} {
		t.Fatal("invited match", g)
	}
	// Two visits of 100 put Bob on 301.
	for range 2 {
		shoot(y, 0)
		shoot(y, 0)
		shoot(y, pack(15000, 0))
		for range 3 {
			shoot(x, pack(15000, 0))
		}
	}
	for i := 0; i < 3; i++ {
		shoot(y, pack(0, -6059))
	}
	for i := 0; i < 3; i++ {
		shoot(x, 0)
	}
	shoot(y, pack(0, -6059))
	shoot(y, pack(0, -6059))
	if g.Scores[0] != 121 || g.Turn != 1 || g.Visit != -1 {
		t.Fatal("bust")
	}
	for i := 0; i < 3; i++ {
		shoot(x, pack(15000, 0))
	}
	shoot(y, pack(0, -6059))
	shoot(y, pack(0, 4000))
	shoot(y, pack(0, -9800))
	if h.games[0].Scores[0] != 18 {
		t.Fatal("unexpected balance")
	}
	for i := 0; i < 3; i++ {
		shoot(x, pack(15000, 0))
	}
	shoot(y, pack(-7930, -5762))
	if !g.LegWon || g.Turn != 1 || g.Thrower != y || g.Legs != [2]int{1, 0} || g.Scores != [2]int{501, 501} || g.Visit != 18 || len(g.Hits) != 1 || g.Result != "" {
		t.Fatal("checkout state", g)
	}
	if _, board := h.boards(); len(board) != 0 {
		t.Fatal("individual legs must not count in the leaderboard")
	}
	count := g.Count
	// Alice opens leg two. Bob finishes in nine darts with T20, T19, D12.
	for visit := range 3 {
		for range 3 {
			shoot(x, pack(15000, 0))
		}
		shoot(y, pack(0, -6059))
		if visit < 2 {
			shoot(y, pack(0, -6059))
			shoot(y, pack(0, -6059))
		} else {
			shoot(y, pack(-1872, 5762))
			shoot(y, pack(-5762, -7930))
		}
	}
	if g.Result != "Bob wins 2-0" || g.Count != count+18 || g.Legs != [2]int{2, 0} || g.Scores != [2]int{0, 501} {
		t.Fatal("final checkout", g)
	}
	shoot(y, 0)
	h.command(x, dartLeave, 0, now)
	saved := newHall(testDivision)
	if saved.records[2].Wins != 1 || saved.records[1].Losses != 1 || saved.records[1].Best != 919 {
		t.Fatal("duel", h.games[0])
	}
}

func TestDartLegTransitions(t *testing.T) {
	t.Setenv("SRO_LOCAL_STATE_ROOT", t.TempDir())
	h := newHall("legs")
	h.publish("legs", 0, map[uint32]int{1: 0, 2: 0},
		map[uint32]dartPlayer{1: {GID: 1, Name: "A"}, 2: {GID: 2, Name: "B"}},
		map[uint32]int64{1: 11, 2: 22})
	h.command(1, dartHost, 0, 1)
	h.command(2, dartJoin, 1, 2)
	g := h.games[0]
	// A single 20 cannot check out. B takes the leg and also opens the next.
	g.Scores = [2]int{20, 50}
	single20 := uint32(65536-4000) << 16
	h.command(1, dartThrow, single20, 3)
	if g.Visit != -1 || g.Scores[0] != 20 || g.Turn != 1 {
		t.Fatal("single-out bust", g)
	}
	h.command(2, dartThrow, 0, 2500)
	h.command(2, dartThrow, single20, 2600)
	h.command(1, dartThrow, single20, 4900)
	if !g.LegWon || g.Turn != 1 || g.Thrower != 2 || g.Count != 2 || g.Visit != 50 || g.Legs != [2]int{0, 1} {
		t.Fatal("early or wrong-player dart erased checkout", g)
	}
	h.command(2, dartThrow, single20, 5000)
	if g.LegWon || g.Visit != 20 || g.Scores != [2]int{501, 481} || len(g.Hits) != 1 || g.Count != 3 {
		t.Fatal("same thrower carried visit into next leg", g)
	}
	g.Scores = [2]int{50, 25}
	h.command(2, dartThrow, 0, 7500)
	if g.Visit != -1 || g.Scores[1] != 45 || g.Turn != 0 {
		t.Fatal("overshoot failed to restore entire visit", g)
	}
	h.command(1, dartThrow, 0, 10000)
	if g.Turn != 0 || !g.LegWon || g.Legs != [2]int{1, 1} || g.Scores != [2]int{501, 501} {
		t.Fatal("deciding leg opener", g)
	}
	g.Scores[0] = 50
	h.command(1, dartThrow, 0, 12500)
	if g.Result != "A wins 2-1" || g.Count != 6 || g.Scores[0] != 0 || g.Legs != [2]int{2, 1} || h.records[11].Wins != 1 || h.records[22].Losses != 1 {
		t.Fatal("decider", g)
	}
	h.command(1, dartHost, 0, 15000)
	h.command(2, dartJoin, 1, 15001)
	g = h.games[0]
	if g.Legs != [2]int{} || g.LegWon || g.Count != 0 || g.Turn != 0 || g.Scores != [2]int{501, 501} || len(g.Hits) != 0 {
		t.Fatal("rematch retained previous state", g)
	}
	g.Scores[0] = 50
	h.command(1, dartThrow, 0, 15100)
	h.command(1, dartLeave, 0, 15200)
	h.command(2, dartLeave, 0, 15300)
	if g.Result != "B wins by forfeit" || h.records[11].Losses != 1 || h.records[22].Wins != 1 || h.records[11].Wins != 1 || h.records[22].Losses != 1 {
		t.Fatal("between-leg forfeit", g, h.records)
	}
}

func TestDartOpenMatch(t *testing.T) {
	t.Setenv("SRO_LOCAL_STATE_ROOT", t.TempDir())
	h := newHall("test")
	rooms := map[uint32]int{1: 0, 2: 0, 3: 0, 4: 1}
	people := map[uint32]dartPlayer{1: {GID: 1, Name: "Host"}, 2: {GID: 2, Name: "Guest"}, 3: {GID: 3, Name: "Watcher"}, 4: {GID: 4, Name: "Outside"}}
	ids := map[uint32]int64{1: 11, 2: 22, 3: 33, 4: 44}
	h.publish("test", 0, rooms, people, ids)
	h.command(1, dartHost, 0, 10)
	h.command(2, dartHost, 0, 11)
	h.command(3, dartSolo, 0, 12)
	h.command(1, dartJoin, 1, 13)
	h.command(2, dartJoin, 3, 14)
	h.command(4, dartJoin, 1, 15)
	h.command(3, dartLeave, 0, 16)
	h.command(1, dartInvite, 3, 17)
	rows := h.publish("test", 20, rooms, people, ids)
	if len(rows) != 3 {
		t.Fatal("wrong number of onlookers", len(rows))
	}
	for _, row := range rows {
		var s dartState
		if err := json.Unmarshal(row.Frames[0].Payload, &s); err != nil || s.Host == nil || *s.Host != people[1] || s.Game != nil || s.Invite != nil || row.OnlyCharacterID == 44 {
			t.Fatalf("bad opening %s", row.Frames[0].Payload)
		}
	}
	h.command(2, dartJoin, 1, 21)
	h.command(3, dartJoin, 1, 21)
	h.command(3, dartHost, 0, 22)
	g := h.games[0]
	if g == nil || len(g.Players) != 2 || g.Players[0] != people[1] || g.Players[1] != people[2] || g.Scores != [2]int{501, 501} || h.openings[0] != nil {
		t.Fatal("first join must claim the only free seat", g)
	}
	// Bull + 10 + 9. Only the thrower should see Kali's invitation.
	word := func(x, y int) uint32 { return uint32(uint16(x)) | uint32(uint16(y))<<16 }
	h.command(1, dartThrow, 0, 100)
	h.command(1, dartThrow, word(5000, 1600), 1400)
	h.command(1, dartThrow, word(-4000, -2900), 2700)
	if g.Scores[0] != 432 || g.Turn != 1 || !h.records[11].Secret || h.records[22].Secret || h.records[33].Secret {
		t.Fatal("turn or private invitation", g)
	}
}

func TestDartOpeningCleanup(t *testing.T) {
	t.Setenv("SRO_LOCAL_STATE_ROOT", t.TempDir())
	h := newHall("test")
	rooms := map[uint32]int{1: 0, 2: 0}
	people := map[uint32]dartPlayer{1: {GID: 1, Name: "A"}, 2: {GID: 2, Name: "B"}}
	ids := map[uint32]int64{1: 11, 2: 22}
	h.publish("test", 0, rooms, people, ids)
	h.command(1, dartHost, 0, 1)
	h.command(2, dartJoin, 1, 60001)
	if h.openings[0] != nil || h.games[0] != nil {
		t.Fatal("late acceptance")
	}
	h.command(1, dartHost, 0, 60002)
	h.command(1, dartLeave, 0, 60003)
	h.command(2, dartJoin, 1, 60004)
	if h.openings[0] != nil || h.games[0] != nil {
		t.Fatal("cancelled host")
	}
	h.command(1, dartHost, 0, 60005)
	h.publish("test", 60006, map[uint32]int{1: 1, 2: 0}, people, ids)
	if h.openings[0] != nil {
		t.Fatal("opening survived a room change")
	}
	h.command(1, dartHost, 0, 60007)
	h.publish("test", 120007, map[uint32]int{1: 1, 2: 0}, people, ids)
	if h.openings[1] != nil {
		t.Fatal("opening did not expire")
	}
}

func TestDartSpectatorsAndForfeit(t *testing.T) {
	t.Setenv("SRO_LOCAL_STATE_ROOT", t.TempDir())
	h := newHall("test")
	rooms := map[uint32]int{1: 0, 2: 0, 3: 0, 4: 1}
	ids := map[uint32]int64{1: 11, 2: 22, 3: 33, 4: 44}
	players := map[uint32]dartPlayer{1: {GID: 1, Name: "A"}, 2: {GID: 2, Name: "B"}, 3: {GID: 3, Name: "C"}, 4: {GID: 4, Name: "D"}}
	h.publish("test", 100, rooms, players, ids)
	h.command(1, dartInvite, 4, 110)
	if h.invites[0] != nil {
		t.Fatal("cross-room invite")
	}
	h.command(1, dartSolo, 0, 120)
	h.command(2, dartInvite, 1, 125)
	h.command(3, dartAccept, 2, 130)
	if len(h.games[0].Players) != 1 {
		t.Fatal("third party accepted")
	}
	h.command(1, dartAccept, 2, 135)
	h.command(2, dartThrow, 0, 140)
	h.records[22] = dartRecord{Secret: true}
	rows := h.publish("test", 150, rooms, players, ids)
	if len(rows) != 3 {
		t.Fatal("wrong room delivery", len(rows))
	}
	for _, row := range rows {
		var s dartState
		if err := json.Unmarshal(row.Frames[0].Payload, &s); err != nil || s.Game.Thrower != 2 || s.Game.Hits[0].Label != "Bull" || s.Mine.Secret != (row.OnlyCharacterID == 22) {
			t.Fatal("spectator snapshot", err)
		}
	}
	if len(h.publish("test", 160, rooms, players, ids)) != 0 {
		t.Fatal("duplicate snapshot")
	}
	h.publish("test", 90500, rooms, players, ids)
	if h.records[11].Wins != 1 || h.records[22].Losses != 1 {
		t.Fatal("timeout not recorded")
	}
	h.publish("test", 106000, rooms, players, ids)
	if h.games[0] != nil || h.records[11].Wins != 1 {
		t.Fatal("result cleanup")
	}
}

/*
================
TestDartLeaveCancelsChallenge
================
*/
func TestDartLeaveCancelsChallenge(t *testing.T) {
	t.Setenv("SRO_LOCAL_STATE_ROOT", t.TempDir())
	h := newHall("test")
	h.publish("test", 0, map[uint32]int{1: 0, 2: 0, 3: 0},
		map[uint32]dartPlayer{1: {GID: 1, Name: "A"}, 2: {GID: 2, Name: "B"}, 3: {GID: 3, Name: "C"}},
		map[uint32]int64{1: 11, 2: 22, 3: 33})
	h.command(1, dartSolo, 0, 1)
	h.command(1, dartInvite, 2, 2)
	h.command(3, dartLeave, 0, 3)
	if h.invites[0] == nil {
		t.Fatal("spectator cancelled an unrelated challenge")
	}
	h.command(1, dartLeave, 0, 4)
	h.command(2, dartAccept, 1, 5)
	if h.games[0] != nil || h.invites[0] != nil {
		t.Fatal("stale acceptance restarted the game after the challenger ended the run")
	}
}

/*
================
TestDartDisconnectAtDeadline
================
*/
func TestDartDisconnectAtDeadline(t *testing.T) {
	t.Setenv("SRO_LOCAL_STATE_ROOT", t.TempDir())
	h := newHall("test")
	h.publish("test", 0, map[uint32]int{1: 0, 2: 0},
		map[uint32]dartPlayer{1: {GID: 1, Name: "A"}, 2: {GID: 2, Name: "B"}},
		map[uint32]int64{1: 11, 2: 22})
	h.command(1, dartInvite, 2, 1)
	h.command(2, dartAccept, 1, 2)
	h.command(1, dartThrow, 0, 3)
	h.publish("test", 90003, map[uint32]int{1: 0}, map[uint32]dartPlayer{1: {GID: 1, Name: "A"}}, map[uint32]int64{1: 11})
	if h.records[11].Wins != 1 || h.records[22].Losses != 1 {
		t.Fatal("a disconnected opponent won by timeout")
	}
	h.command(1, dartLeave, 0, 90004)
	if g := h.games[0]; g == nil || g.Result != "A wins by forfeit" {
		t.Fatal("late resign erased the result for spectators")
	}
}

func TestDartSeatedSpectators(t *testing.T) {
	t.Setenv("SRO_LOCAL_STATE_ROOT", t.TempDir())
	h := newHall("test")
	rooms := map[uint32]int{1: 0, 2: 0, 3: 0}
	ids := map[uint32]int64{1: 11, 2: 22, 3: 33}
	people := map[uint32]dartPlayer{1: {GID: 1, Name: "Captain"}, 2: {GID: 2, Name: "Diner", Seated: true}, 3: {GID: 3, Name: "Guest"}}
	h.publish("test", 0, rooms, people, ids)
	h.command(2, dartHost, 0, 1)
	h.command(2, dartSolo, 0, 2)
	h.command(2, dartInvite, 1, 3)
	h.command(1, dartInvite, 2, 4)
	if h.openings[0] != nil || h.games[0] != nil || h.invites[0] != nil {
		t.Fatal("seated diner admitted")
	}
	h.command(1, dartHost, 0, 5)
	h.command(2, dartJoin, 1, 6)
	if h.games[0] != nil {
		t.Fatal("seated diner joined")
	}
	h.command(3, dartJoin, 1, 7)
	rows := h.publish("test", 8, rooms, people, ids)
	var view dartState
	for _, row := range rows {
		if row.OnlyCharacterID == 22 {
			if err := json.Unmarshal(row.Frames[0].Payload, &view); err != nil {
				t.Fatal(err)
			}
		}
	}
	if view.Game == nil || view.Game.Players[1].GID != 3 || view.Deadline != 90007 {
		t.Fatal("missing spectator update")
	}
	h.command(3, dartLeave, 0, 9)
	h.command(1, dartInvite, 3, 10)
	people[3] = dartPlayer{GID: 3, Name: "Guest", Seated: true}
	h.publish("test", 11, rooms, people, ids)
	if h.invites[0] != nil {
		t.Fatal("invitation survived sitting down")
	}
}
