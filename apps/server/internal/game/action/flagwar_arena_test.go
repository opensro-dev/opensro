/*
===========================================================================

flagwar_arena_test.go - the Capture the Flag arena, under fire

The arena half's pins: every bracket codename resolves in the shipped
data, a flag fall resets the score channel, the killer's mint
survives being decided under the division lane, a completing steal
never makes a second carrier, the master key banks for the clicker's
side, and the match book holds together while the tick and the
select lane race over it (this file earns its keep under -race).
    10|
===========================================================================
*/

package action

import (
	"bytes"
	"encoding/binary"
	"testing"
	"time"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/simulation"
	"opensro.online/server/internal/testsupport/gamedatatest"
)

/*
================
TestFlagWarBracketCodenamesResolveInShippedData

Every bracket codename must resolve through the exact lookup the
spawn lane uses, against the shipped v1.150 textdata - a codename
that rots darkens the side monsters and the master-key lane
silently. End to end: a match on the shipped template fields both
key carriers.
================
*/
func TestFlagWarBracketCodenamesResolveInShippedData(t *testing.T) {
	refs := monster.LoadMonsterRefs(gamedatatest.TextdataDir(t))
	state := simulation.NewMonsterState(monster.TemplateFromParts(refs, nil))
	for bracket, codename := range flagWarBracketCodenames {
		ref, ok := state.ReferenceByCodename(codename)
		if !ok {
			t.Fatalf("bracket %d codename %s does not resolve in the shipped data", bracket, codename)
		}
		if ref.MaxHP == 0 {
			t.Fatalf("bracket %d codename %s has no HP; the GM spawn lane refuses it", bracket, codename)
		}
	}

	players := []*enterworld.Character{
		flagWarPlayer(11, "Alpha", 20), flagWarPlayer(12, "Bravo", 20),
		flagWarPlayer(13, "Charly", 20), flagWarPlayer(14, "Delta", 20),
	}
	// The production reference source: the arena poles, flag, key and doors
	// are NPC-class rows only the full character data carries.
	rig := newFlagWarMatchRuntimeWithItems(t, enterworld.NewTextdataItems(gamedatatest.TextdataDir(t)), players...)
	rig.rt.Monsters = state
	match := rig.startMatch(t, players...)
	if match.keyMonsterGid[0] == 0 || match.keyMonsterGid[1] == 0 {
		t.Fatalf("key carriers on the shipped template %v, want both sides fielded", match.keyMonsterGid)
	}
	rig.rt.advanceFlagWarMatches(match.startMs + 1)
	for side, gid := range match.keyMonsterGid {
		room := state.CombatCandidatesInPopulation(match.division, match.lease, flagWarMonsterAnchors[side], 301, match.startMs, false)
		if len(room) != flagWarMonstersPerSide {
			t.Fatalf("side %d fielded %d monsters, want %d", side, len(room), flagWarMonstersPerSide)
		}
		carrier := false
		for _, mob := range room {
			carrier = carrier || mob.Gid == gid
		}
		if !carrier {
			t.Fatalf("side %d key carrier %d outside its room", side, gid)
		}
		hp, _ := state.CurrentHP(match.division, gid)
		if hit, ok := state.ApplyDamage(match.division, gid, hp); !ok || !hit.Fatal {
			t.Fatalf("side %d cannot kill its carrier %d", side, gid)
		}
	}
	frames := rig.rt.advanceFlagWarMatches(match.startMs + 2)
	for side := range match.keyMonsterGid {
		key := match.objects[flagWarObjectGID(flagWarSlotKey0+side)]
		if key == nil || !key.live || key.refObjID == 0 {
			t.Fatalf("side %d has no selectable key after its carrier died: %+v", side, key)
		}
		want := append(simulation.BuildNpcCreateRow(rig.rt.flagWarObjectDef(key), key.spawn), 1)
		received := map[int64]int{}
		for _, batch := range frames {
			for _, frame := range batch.Frames {
				if frame.Opcode == wire.OpSingleObjectSpawn && bytes.Equal(frame.Payload, want) {
					received[batch.OnlyCharacterID]++
				}
			}
		}
		for _, player := range players {
			if received[player.ID] != 1 {
				t.Fatalf("side %d master key, player %d received %d spawns", side, player.ID, received[player.ID])
			}
		}
	}
	for _, batch := range rig.rt.advanceFlagWarMatches(match.startMs + 3) {
		for _, frame := range batch.Frames {
			if frame.Opcode == wire.OpSingleObjectSpawn {
				t.Fatal("the same corpse spawned a second key")
			}
		}
	}
	// #4711: every arena object names itself in English on its create row,
	// never by its codename.
	wantNames := map[string]string{
		"NPC_EVENT_FLAGWAR_FLAGPOLE_WHITE": "Flagpole",
		"NPC_EVENT_FLAGWAR_FLAGPOLE_RED":   "Flagpole (Red)",
		"NPC_EVENT_FLAGWAR_FLAGPOLE_BLUE":  "Flagpole (Blue)",
		"NPC_EVENT_FLAGWAR_DOOR_RED":       "Gate",
		"NPC_EVENT_FLAGWAR_DOOR_BLUE":      "Gate",
	}
	for _, object := range match.sortedObjects() {
		if object.refObjID == 0 {
			t.Fatalf("arena object %s resolved no reference in the shipped data", object.codename)
		}
		name := rig.rt.flagWarObjectDef(object).Name
		if name == "" || name == object.codename {
			t.Fatalf("arena object %s is named %q, want its English name", object.codename, name)
		}
		if want, pinned := wantNames[object.codename]; pinned && name != want {
			t.Fatalf("arena object %s is named %q, want %q", object.codename, name, want)
		}
		if row := rig.rt.flagWarObjectSpawn(object).Payload; !bytes.HasSuffix(row, append([]byte(name), 1)) {
			t.Fatalf("arena object %s create row does not end with its name %q", object.codename, name)
		}
	}
	for codename, want := range map[string]string{"NPC_EVENT_FLAGWAR_FLAG": "Flag", "NPC_EVENT_FLAGWAR_MASTERKEY": "Key"} {
		if got := rig.rt.flagWarRefName(codename, codename); got != want {
			t.Fatalf("%s is named %q, want %q", codename, got, want)
		}
	}
}

/*
================
TestFlagWarDropResetsTheScoreChannel

The native drop resets every pole channel: a carrier who starts the
score channel in the last seconds of the minute must not complete
it after the flag has fallen (the flag NPC stands AND the pole
flies was the failure shape).
================
*/
func TestFlagWarDropResetsTheScoreChannel(t *testing.T) {
	players := []*enterworld.Character{
		flagWarPlayer(11, "Alpha", 20), flagWarPlayer(12, "Bravo", 20),
		flagWarPlayer(13, "Charly", 20), flagWarPlayer(14, "Delta", 20),
	}
	rig := newFlagWarMatchRuntime(t, players...)
	match := rig.startMatch(t, players...)
	bravo := players[1] // team 1, own pole 2
	rig.rt.advanceFlagWarMatches(match.startMs + 1)

	rig.movePlayer(bravo, flagWarPoleSpawns[0])
	rig.clock.now = time.UnixMilli(match.startMs)
	rig.selectObject(t, bravo, flagWarObjectGID(flagWarSlotPole0))
	rig.rt.advanceFlagWarMatches(match.startMs + 6000) // carries since +6000
	if match.carrierID != bravo.ID {
		t.Fatal("Bravo never carried")
	}

	// At 58 s of carry, start the score channel on his own pole.
	rig.movePlayer(bravo, flagWarPoleSpawns[2])
	rig.clock.now = time.UnixMilli(match.startMs + 64000)
	rig.selectObject(t, bravo, flagWarObjectGID(flagWarSlotPole0+2))
	if match.channels[2] == nil {
		t.Fatal("no score channel")
	}

	// The sixty-second drop fires mid-channel.
	rig.rt.advanceFlagWarMatches(match.startMs + 66500)
	if match.carrierID != 0 || !match.flagLive {
		t.Fatalf("after the drop: carrier %d flagLive %v, want the flag down", match.carrierID, match.flagLive)
	}
	if match.channels[2] != nil {
		t.Fatal("the drop left the score channel running")
	}

	// The channel deadline passes: nothing completes.
	rig.rt.advanceFlagWarMatches(match.startMs + 70000)
	if match.poles[2] {
		t.Fatal("the pole flew for a score nobody carried home")
	}
	if !match.flagLive {
		t.Fatal("the dropped flag vanished when the dead channel closed")
	}
}

/*
================
TestFlagWarKillerTrophySurvivesTheDivisionLane

The fatal-blow publish holds the division lane when it reaches the
death hook; the mint lane takes that same lock. The hook must queue
the mint (the tick drains it) instead of granting inline - and the
level window reads the victim's LIVE level, not the match-start
snapshot.
================
*/
func TestFlagWarKillerTrophySurvivesTheDivisionLane(t *testing.T) {
	players := []*enterworld.Character{
		flagWarPlayer(11, "Alpha", 20), flagWarPlayer(12, "Bravo", 20),
		flagWarPlayer(13, "Charly", 20), flagWarPlayer(14, "Delta", 20),
	}
	rig := newFlagWarMatchRuntime(t, players...)
	match := rig.startMatch(t, players...)
	bravo := players[1]
	rig.rt.advanceFlagWarMatches(match.startMs + 1)
	rig.movePlayer(bravo, flagWarPoleSpawns[0])
	rig.clock.now = time.UnixMilli(match.startMs)
	rig.selectObject(t, bravo, flagWarObjectGID(flagWarSlotPole0))
	rig.rt.advanceFlagWarMatches(match.startMs + 6000)
	if match.carrierID != bravo.ID {
		t.Fatal("Bravo never carried")
	}

	// Bravo levelled on arena monsters: his live level is 35, far
	// above Alpha's 20, though the match-start snapshot says 20.
	risen := int64(35)
	bravo.Level = &risen

	done := make(chan struct{})
	go func() {
		unlock := rig.rt.lockDivision(testDivision)
		rig.rt.recordFlagWarDeath(testDivision, bravo, players[0], match.startMs+7000)
		unlock()
		close(done)
	}()
	select {
	case <-done:
	case <-time.After(3 * time.Second):
		t.Fatal("the death hook never returned under the division lane (deadlock)")
	}
	if match.carrierID != 0 || !match.flagLive {
		t.Fatal("the carrier's death did not drop the flag")
	}
	rig.rt.advanceFlagWarMatches(match.startMs + 8000)
	if got := flagWarTrophies(players[0]); got != 0 {
		t.Fatalf("a kill fifteen levels below the carrier's live level minted %d trophies, want 0", got)
	}

	// Delta carries at 20, Alpha (25) kills in-window: one trophy,
	// minted by the tick drain after the lane is free.
	delta := players[3]
	rig.movePlayer(delta, match.flagSpawn)
	rig.clock.now = time.UnixMilli(match.startMs + 9000)
	rig.selectObject(t, delta, flagWarObjectGID(flagWarSlotFlag))
	if match.carrierID != delta.ID {
		t.Fatal("Delta never picked the flag up")
	}
	near := int64(25)
	players[0].Level = &near
	unlock := rig.rt.lockDivision(testDivision)
	rig.rt.recordFlagWarDeath(testDivision, delta, players[0], match.startMs+10000)
	unlock()
	if got := flagWarTrophies(players[0]); got != 0 {
		t.Fatalf("the killer's mint landed inline on the death lane: %d trophies", got)
	}
	rig.rt.advanceFlagWarMatches(match.startMs + 11000)
	if got := flagWarTrophies(players[0]); got != 1 {
		t.Fatalf("the carrier's killer holds %d trophies, want exactly 1", got)
	}
}

/*
================
TestFlagWarStealCompletionKeepsSingleCarrier

The single-flag guard at completion: a steal that finishes while a
carrier carries (or while the dropped flag stands) only grounds
its pole. Two carriers would desync the client's one carrier mark.
The channel states are planted where the arena's own flow cannot
put two poles in the air at once; the guard itself is what is on
trial.
================
*/
func TestFlagWarStealCompletionKeepsSingleCarrier(t *testing.T) {
	players := []*enterworld.Character{
		flagWarPlayer(11, "Alpha", 20), flagWarPlayer(12, "Bravo", 20),
		flagWarPlayer(13, "Charly", 20), flagWarPlayer(14, "Delta", 20),
	}
	rig := newFlagWarMatchRuntime(t, players...)
	match := rig.startMatch(t, players...)
	rig.rt.advanceFlagWarMatches(match.startMs + 1)

	// Bravo carries for real.
	bravo := players[1]
	rig.movePlayer(bravo, flagWarPoleSpawns[0])
	rig.clock.now = time.UnixMilli(match.startMs)
	rig.selectObject(t, bravo, flagWarObjectGID(flagWarSlotPole0))
	rig.rt.advanceFlagWarMatches(match.startMs + 6000)
	if match.carrierID != bravo.ID {
		t.Fatal("Bravo never carried")
	}

	// A second steal completes into the live carry: pole grounds,
	// nobody new carries.
	match.poles[2] = true
	rig.movePlayer(players[0], flagWarPoleSpawns[2])
	match.channels[2] = &flagWarChannel{
		characterID: players[0].ID, gid: enterworld.ObjectIDForCharacter(players[0]),
		name: players[0].Name, team: 0, mode: 1, deadlineMs: match.startMs + 6500,
		startX: flagWarPoleSpawns[2].X, startZ: flagWarPoleSpawns[2].Z,
	}
	rig.rt.advanceFlagWarMatches(match.startMs + 7000)
	if match.carrierID != bravo.ID {
		t.Fatalf("carrier %d after the second steal, want Bravo still carrying", match.carrierID)
	}
	if match.poles[2] {
		t.Fatal("the grounded pole kept flying")
	}

	// And while the dropped flag stands: same story.
	rig.rt.advanceFlagWarMatches(match.startMs + 6000 + 61000)
	if !match.flagLive || match.carrierID != 0 {
		t.Fatal("the sixty-second drop never stood the flag up")
	}
	match.poles[0] = true
	rig.movePlayer(players[3], flagWarPoleSpawns[0])
	match.channels[0] = &flagWarChannel{
		characterID: players[3].ID, gid: enterworld.ObjectIDForCharacter(players[3]),
		name: players[3].Name, team: 1, mode: 1, deadlineMs: match.startMs + 68000,
		startX: flagWarPoleSpawns[0].X, startZ: flagWarPoleSpawns[0].Z,
	}
	rig.rt.advanceFlagWarMatches(match.startMs + 69000)
	if match.carrierID != 0 || !match.flagLive {
		t.Fatalf("after the steal into a standing flag: carrier %d flagLive %v, want nobody and the flag up",
			match.carrierID, match.flagLive)
	}
	if match.poles[0] {
		t.Fatal("the grounded centre pole kept flying")
	}
}

/*
================
TestFlagWarKeyBanksForTheClickersSide

Native (the key-click handler): a key click banks the
CLICKER's side and the broadcast names the clicker's side, even
when the corpse was the other side's carrier.
================
*/
func TestFlagWarKeyBanksForTheClickersSide(t *testing.T) {
	players := []*enterworld.Character{
		flagWarPlayer(11, "Alpha", 30), flagWarPlayer(12, "Bravo", 40),
		flagWarPlayer(13, "Charly", 50), flagWarPlayer(14, "Delta", 60),
	}
	rig := newFlagWarMatchRuntime(t, players...)
	match := rig.startMatch(t, players...)
	rig.rt.advanceFlagWarMatches(match.startMs + 1)

	// Side 0's key carrier dies; the key rises on side 0's anchor.
	match.keyMonsterGid[0] = 424242
	rig.rt.advanceFlagWarMatches(match.startMs + 2000)
	key := match.objects[flagWarObjectGID(flagWarSlotKey0)]
	if key == nil || !key.live {
		t.Fatal("the key NPC never rose")
	}

	rule := rig.rt.GateRule(testDivision)
	rule.Mover.Character = players[0].Name
	for _, gate := range flagWarDoors {
		if blocked, known := rule.Answer(gate.zone, true); !known || !blocked || !rule.CouldDecide(gate.zone) {
			t.Fatalf("%s should be closed at match start", gate.zone)
		}
		if blocked, _ := rule.Answer(gate.zone, false); blocked {
			t.Fatal("leaving the event cell was blocked")
		}
	}
	// Bravo (team 1) clicks the other side's key: HIS side banks it.
	rig.movePlayer(players[1], key.spawn)
	rig.pushed = map[string][]wire.Frame{}
	rig.selectObject(t, players[1], key.gid)
	for i, gate := range flagWarDoors {
		blocked, known := rule.Answer(gate.zone, true)
		if !known || blocked != (i == 0) || match.objects[flagWarObjectGID(flagWarSlotDoor0+i)].live != blocked {
			t.Fatalf("wrong gate state %s: blocked=%v known=%v", gate.zone, blocked, known)
		}
	}
	rule.Mover.Character = "NotAdmitted"
	if _, known := rule.Answer(flagWarDoors[0].zone, true); known {
		t.Fatal("applied a match gate outside the admitted population")
	}
	if match.keyTaken[0].Load() {
		t.Fatal("side 0 banked a key its players never claimed")
	}
	if !match.keyTaken[1].Load() {
		t.Fatal("the clicker's side never banked the key")
	}
	noted := false
	for _, frame := range rig.pushed[players[1].Name] {
		if frame.Opcode == wire.OpFlagWarEvent && len(frame.Payload) >= 7 &&
			frame.Payload[0] == wire.FlagWarSubtypeTag && frame.Payload[1] == wire.FlagWarMasterKey &&
			binary.LittleEndian.Uint32(frame.Payload[2:6]) == 232 && frame.Payload[6] == 1 {
			noted = true
		}
	}
	if !noted {
		t.Fatal("the master-key broadcast did not carry the clicker's team byte")
	}
}

/*
================
TestFlagWarSelectRacesTheTick

The tick (tick-publication lock only) and a player's select (the
division lane) walk the same match book. Without the match lock
this reports on the pole table and the objects map; the concurrent
map access alone would crash the world in production. Run under
-race for the teeth.
================
*/
func TestFlagWarSelectRacesTheTick(t *testing.T) {
	players := []*enterworld.Character{
		flagWarPlayer(11, "Alpha", 20), flagWarPlayer(12, "Bravo", 20),
		flagWarPlayer(13, "Charly", 20), flagWarPlayer(14, "Delta", 20),
	}
	rig := newFlagWarMatchRuntime(t, players...)
	match := rig.startMatch(t, players...)
	rig.rt.advanceFlagWarMatches(match.startMs + 1)
	rig.movePlayer(players[1], flagWarPoleSpawns[0])

	done := make(chan struct{})
	go func() {
		for i := int64(0); i < 3000; i++ {
			unlock := rig.rt.lockTickPublication()
			rig.rt.advanceFlagWarMatches(match.startMs + 2 + i*100)
			unlock()
		}
		close(done)
	}()
	for i := 0; i < 3000; i++ {
		unlock := rig.rt.lockDivision(testDivision)
		rig.rt.flagWarSelect(testDivision, players[1], flagWarObjectGID(flagWarSlotPole0))
		unlock()
	}
	<-done
}

func TestFlagWarOrdinaryKillsGrantTrophies(t *testing.T) {
	alice, bravo := flagWarPlayer(11, "Alice", 100), flagWarPlayer(12, "Bravo", 100)
	rig := newFlagWarMatchRuntimeWithItems(t, shippedItems(t), alice, bravo)
	rt := rig.rt
	rt.FlagWar.AI = true
	rt.FlagWar.MinPlayers = 1
	rt.FlagWarActors = flagWarTestRoster{rt.deps.(*enterworld.Deps).Characters.(enterworld.StaticCharacterSource)}
	m := rig.startMatch(t, alice, bravo)
	rt.recordFlagWarDeath(testDivision, bravo, alice, m.startMs+1)
	if len(m.pendingMints)+len(m.pendingKillMints) != 0 {
		t.Fatal("ordinary kills paid by default")
	}
	rt.FlagWar.KillTrophies = true
	ally, enemy := m.bots[0], m.bots[1]
	now := m.startMs + 1000
	unlock := rt.lockDivision(testDivision)
	for _, victim := range []*enterworld.Character{bravo, enemy} {
		rt.playerStruckFrames(testDivision, victim, playerStruck{fatal: true, killer: alice}, now)
	}
	unlock()
	if m.flagLive || !m.poles[0] || m.carrierID != 0 {
		t.Fatal("ordinary kill disturbed the flag")
	}
	rt.advanceFlagWarMatches(now + 1)
	rt.advanceFlagWarMatches(now + 2)
	if got := flagWarTrophies(alice); got != 1 {
		t.Fatalf("human and bot kills yielded %d trophies, want only the human kill's 1", got)
	}
	rt.recordFlagWarDeath(testDivision, ally, alice, now+3)
	rt.recordFlagWarDeath(testDivision, enemy, ally, now+3)
	rt.recordFlagWarDeath(testDivision, enemy, nil, now+3)
	m.practice = true
	rt.recordFlagWarDeath(testDivision, bravo, alice, now+3)
	if len(m.pendingMints)+len(m.pendingKillMints) != 0 {
		t.Fatalf("unexpected trophies %v", m.pendingMints)
	}
}

/*
================
TestFlagWarKillTrophyOncePerVictim
================
*/
func TestFlagWarKillTrophyOncePerVictim(t *testing.T) {
	a, b, c, d := flagWarPlayer(11, "Alice", 30), flagWarPlayer(12, "Bravo", 30), flagWarPlayer(13, "Charly", 30), flagWarPlayer(14, "Delta", 30)
	rig := newFlagWarMatchRuntime(t, a, b, c, d)
	rt := rig.rt
	rt.FlagWar.KillTrophies = true
	m := rig.startMatch(t, a, b, c, d)
	rt.recordFlagWarDeath(testDivision, b, a, m.startMs+1)
	rt.recordFlagWarDeath(testDivision, b, a, m.startMs+2)
	rt.recordFlagWarDeath(testDivision, b, c, m.startMs+3)
	rt.recordFlagWarDeath(testDivision, d, c, m.startMs+4)
	rt.advanceFlagWarMatches(m.startMs + 5)
	if flagWarTrophies(a) != 1 || flagWarTrophies(c) != 1 {
		t.Fatalf("paid %d and %d, want one each", flagWarTrophies(a), flagWarTrophies(c))
	}
}

/*
================
TestFlagWarKillTrophyAccountLimit
================
*/
func TestFlagWarKillTrophyAccountLimit(t *testing.T) {
	a, b := flagWarPlayer(11, "Alice", 30), flagWarPlayer(12, "Bravo", 30)
	a.AccountID, b.AccountID = "same", "same"
	rt := newFlagWarMatchRuntime(t, a, b).rt
	now := time.Date(2026, 1, 1, 3, 59, 0, 0, time.UTC)
	rt.earnCaps.now = func() int64 { return now.UnixMilli() }
	rt.SeedFlagWarTrophies(func(source string, day int64) map[string]int {
		if day != now.Add(-23*time.Hour-59*time.Minute).UnixMilli() {
			t.Fatal("wrong history")
		}
		return map[string]map[string]int{"flagwar-kills": {"same": 7}}[source]
	})
	// An in-flight payment holds the last place across divisions.
	_, _, cancel := rt.withinDay(a, flagWarKillLimit())
	if n, _, _ := rt.withinDay(b, flagWarKillLimit()); n != 0 {
		t.Fatal("double reservation")
	}
	cancel()
	rt.flagWarGrantTrophy(testDivision, a.Name, flagWarKillLimit())
	rt.flagWarGrantTrophy(testDivision, b.Name, flagWarKillLimit())
	if flagWarTrophies(a) != 1 || flagWarTrophies(b) != 0 || a.DailyCount(earnCapFlagWarKills, rt.earnCaps.dayStart()) != 1 {
		t.Fatal("kill cap not shared or recorded")
	}
	rt.flagWarGrantTrophy(testDivision, b.Name, earnLimit{})
	if flagWarTrophies(b) != 1 {
		t.Fatal("winner trophy blocked")
	}
	now = now.Add(time.Minute)
	rt.flagWarGrantTrophy(testDivision, b.Name, flagWarKillLimit())
	if flagWarTrophies(b) != 2 {
		t.Fatal("04:00 UTC did not reset the cap")
	}
}

/*
================
TestFlagWarWinnerTrophyAccountLimit

Two characters of one account share the day's winner trophies, a restart
opens no new allowance, and the last one says why nothing came. Without
the exchange the native trophy has no limit.
================
*/
func TestFlagWarWinnerTrophyAccountLimit(t *testing.T) {
	a, b := flagWarPlayer(11, "Alice", 30), flagWarPlayer(12, "Bravo", 30)
	a.AccountID, b.AccountID = "same", "same"
	rig := newFlagWarMatchRuntime(t, a, b)
	rt := rig.rt
	now := time.Date(2026, 1, 1, 12, 0, 0, 0, time.UTC)
	rt.earnCaps.now = func() int64 { return now.UnixMilli() }
	rt.SeedFlagWarTrophies(func(source string, _ int64) map[string]int {
		return map[string]map[string]int{"flagwar-wins": {"same": 7}}[source]
	})
	exchange := FlagWarSettings{TrophyExchange: true}
	rt.flagWarGrantTrophy(testDivision, a.Name, exchange.winLimit())
	told := len(rig.pushed[b.Name])
	rt.flagWarGrantTrophy(testDivision, b.Name, exchange.winLimit())
	if flagWarTrophies(a) != 1 || flagWarTrophies(b) != 0 {
		t.Fatalf("paid %d and %d, want the eighth only", flagWarTrophies(a), flagWarTrophies(b))
	}
	if len(rig.pushed[b.Name]) != told+1 {
		t.Fatal("the refused winner heard nothing")
	}
	rt.flagWarGrantTrophy(testDivision, a.Name, flagWarKillLimit())
	rt.flagWarGrantTrophy(testDivision, b.Name, FlagWarSettings{}.winLimit())
	if flagWarTrophies(a) != 2 || flagWarTrophies(b) != 1 {
		t.Fatal("the winner limit blocked a kill trophy or the native trophy")
	}
}
