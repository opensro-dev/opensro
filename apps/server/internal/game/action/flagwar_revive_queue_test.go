/*
===========================================================================
flagwar_revive_queue_test.go - requested camp revival deadlines and delivery
===========================================================================
*/
package action

import (
	"testing"
	"time"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/pk"
	"opensro.online/server/internal/game/world/simulation"
)

/*
================
requestCamp

Run the request and its due operation separately so tests can inspect
the local and peer frames before they are routed. A retiring match
uses the normal town return without a wait.
================
*/
func (f *flagWarRebirthFixture) requestCamp(t *testing.T, c *enterworld.Character, choice byte) OpResult {
	t.Helper()
	r := f.rig.rt.HandleLocalRebirth(testDivision, c, []byte{choice})
	if f.rig.rt.instanceWorldRetiring(testDivision, f.match.lease) {
		return r
	}
	if flagWarAnswerSubtype(t, r) != wire.FlagWarCampWait {
		t.Fatal("no camp wait")
	}
	f.rig.clock.now = f.rig.clock.now.Add(flagWarReviveDelayMs * time.Millisecond)
	return f.rig.rt.flagWarReviveOne(f.match, f.match.participants[c.ID].registrant, f.rig.clock.NowMs())
}

/*
================
TestFlagWarRevivalWaitAndDelivery
================
*/
func TestFlagWarRevivalWaitAndDelivery(t *testing.T) {
	f := newFlagWarRebirthFixture(t)
	rt, c := f.rig.rt, f.players[0]
	f.settleCorpse(c, pk.DeathMonster)
	commit, ok := rt.prepareLocalRebirth(testDivision, c, []byte{wire.RebirthAtSpecifiedPoint})
	if !ok || flagWarAnswerSubtype(t, commit()) != wire.FlagWarCampWait || enterworld.CharacterAlive(c) {
		t.Fatal("request did not queue the corpse")
	}
	f.rig.clock.now = f.rig.clock.now.Add(30*time.Second - time.Millisecond)
	if again := rt.HandleLocalRebirth(testDivision, c, []byte{wire.RebirthAtPresentPoint}); len(again.Frames) != 0 {
		t.Fatal("repeated request re-armed the wait")
	}
	rt.advanceFlagWarMatches(f.rig.clock.NowMs())
	if enterworld.CharacterAlive(c) {
		t.Fatal("revived early")
	}
	f.rig.clock.now = f.rig.clock.now.Add(time.Millisecond)
	delete(f.rig.pushed, c.Name)
	out := rt.advanceFlagWarMatches(f.rig.clock.NowMs())
	frames := f.rig.pushed[c.Name]
	self, peers := len(frames) > 0 && frames[0].Opcode == enterworld.OpcodeResetClient, false
	for _, batch := range out {
		if batch.OnlyCharacterID == c.ID && len(batch.Frames) > 0 {
			t.Fatal("camp reset also sent as ordinary tick frames")
		}
		if batch.ExceptCharacterID == c.ID && batch.SourceGID == enterworld.ObjectIDForCharacter(c) {
			peers = true
		}
	}
	if !self || !peers || !enterworld.CharacterAlive(c) || f.world(c).Spawn != flagWarTeamSpawns[0] {
		t.Fatalf("bad camp delivery self=%v peers=%v", self, peers)
	}
	if out := rt.flagWarReviveDue(f.match, f.rig.clock.NowMs()); len(out) != 0 {
		t.Fatal("duplicate delivery")
	}
}

/*
================
TestFlagWarRevivalLapses
================
*/
func TestFlagWarRevivalLapses(t *testing.T) {
	for _, condition := range []string{"left", "revived", "end", "new-death"} {
		t.Run(condition, func(t *testing.T) {
			f := newFlagWarRebirthFixture(t)
			rt, c := f.rig.rt, f.players[0]
			f.settleCorpse(c, pk.DeathMonster)
			if flagWarAnswerSubtype(t, rt.HandleLocalRebirth(testDivision, c, []byte{wire.RebirthAtSpecifiedPoint})) != wire.FlagWarCampWait {
				t.Fatal("not queued")
			}
			switch condition {
			case "left":
				rt.ForgetCharacterSession(testDivision, c.Name, 1)
			case "revived":
				c.CurrentHP = testInt64(50)
			case "end":
				f.match.endsMs = f.rig.clock.NowMs() + 1000
			case "new-death":
				rt.recordFlagWarDeath(testDivision, c, nil, f.rig.clock.NowMs()+1)
			}
			f.rig.clock.now = f.rig.clock.now.Add(30 * time.Second)
			if out := rt.flagWarReviveDue(f.match, f.rig.clock.NowMs()); len(out) != 0 || enterworld.CharacterAlive(c) != (condition == "revived") {
				t.Fatal("stale camp return")
			}
		})
	}
}

func TestFlagWarBotRevivesInCamp(t *testing.T) {
	human := flagWarPlayer(11, "Alice", 100)
	rig := newFlagWarMatchRuntime(t, human)
	rt := rig.rt
	rt.FlagWar.AI = true
	rt.FlagWar.MinPlayers = 1
	rt.FlagWarActors = flagWarTestRoster{rt.deps.(*enterworld.Deps).Characters.(enterworld.StaticCharacterSource)}
	m := rig.startMatch(t, human)
	c := m.bots[0]
	p := m.participants[c.ID]
	p.bot.waypoint = 4
	at := flagWarPoint(978, -340)
	rig.movePlayer(c, at)
	c.CurrentHP, c.CurrentMP = testInt64(0), testInt64(0)
	now := m.startMs + 20000
	rig.clock.now = time.UnixMilli(now)
	rt.runFlagWarBots(m, now)
	if !p.bot.dead || p.reviveAt != now+flagWarReviveDelayMs {
		t.Fatal("bot did not wait for revival")
	}
	if out := rt.flagWarReviveDue(m, p.reviveAt-1); len(out) != 0 || enterworld.CharacterAlive(c) {
		t.Fatal("bot revived early")
	}
	rig.clock.now = time.UnixMilli(p.reviveAt)
	out := rt.flagWarReviveDue(m, rig.clock.NowMs())
	if !enterworld.CharacterAlive(c) || rt.LiveSpawnFor(testDivision, c) != p.camp {
		t.Fatalf("bot alive=%v at %+v, want camp %+v", enterworld.CharacterAlive(c), rt.LiveSpawnFor(testDivision, c), p.camp)
	}
	seen, corrected := false, false
	for _, batch := range out {
		for _, f := range batch.Frames {
			switch f.Opcode {
			case wire.OpObjectSourceCorrection:
				corrected = true
			case simulation.OpMovementAck, enterworld.OpcodeResetClient, wire.OpSingleObjectSpawn, wire.OpObjectDespawn:
				t.Fatalf("unexpected respawn frame: %x", f.Opcode)
			case wire.OpObjectStateRefresh:
				seen = true
			}
		}
	}
	if !seen || !corrected {
		t.Fatal("missing peer revival")
	}
	rt.runFlagWarBots(m, rig.clock.NowMs())
	if p.bot.dead || p.bot.waypoint != 0 || rt.LiveSpawnFor(testDivision, c) != p.camp {
		t.Fatal("revival did not restart the route from camp")
	}
}
