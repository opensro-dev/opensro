/*
===========================================================================

spoken_test.go - agents say a suited player's job alias, not their name

===========================================================================
*/
package caravanai

import (
	"context"
	"strings"
	"testing"

	"opensro.online/server/internal/domain"
)

const (
	spokenPlayer = "Myndos"
	spokenAlias  = "Nightjar"
)

/*
================
spokenWorld

A world in which spokenPlayer is online in a thief suit, shown as
spokenAlias; asked counts the Player lookups.
================
*/
func spokenWorld(chat *[]string, asked *int) WorldHooks {
	return WorldHooks{
		OnAgentChat: func(_, _ string, _ uint16, msg string) { *chat = append(*chat, msg) },
		Player: func(_, name string) (PlayerPosition, bool) {
			*asked++
			if name != spokenPlayer {
				return PlayerPosition{}, false
			}
			return PlayerPosition{ObservedPlayer: ObservedPlayer{Name: name, Shown: spokenAlias, JobType: domain.JobThief, HPPercent: 100}}, true
		},
	}
}

/*
================
TestBrainSaysTheJobAliasAndTargetsTheName

BR-261213-0742-6048: a Hunter called a suited thief by character name in
region chat. Every spoken line now uses the shown name; the decision's
target stays the character name the world resolves.
================
*/
func TestBrainSaysTheJobAliasAndTargetsTheName(t *testing.T) {
	thief := ObservedPlayer{Name: spokenPlayer, Shown: spokenAlias, JobType: domain.JobThief, HPPercent: 100, Distance: 10}
	for _, role := range []AgentRole{RoleHunter, RoleTrader} {
		dec := NewHardcodedBrain().Decide(context.Background(), Situation{AgentName: "[AI]Agent_Test", Role: role, HPPercent: 100, Players: []ObservedPlayer{thief}})
		if dec.TargetName != spokenPlayer {
			t.Fatalf("role %v targets %q, want %q", role, dec.TargetName, spokenPlayer)
		}
		if strings.Contains(dec.Dialogue, spokenPlayer) || !strings.Contains(dec.Dialogue, spokenAlias) {
			t.Fatalf("role %v says %q, want the alias %q and never %q", role, dec.Dialogue, spokenAlias, spokenPlayer)
		}
	}
	rival := thief
	rival.GoldStolen = 500
	if line := formatVendettaCallout(PersonalityCautious, rival); strings.Contains(line, spokenPlayer) {
		t.Fatalf("vendetta line %q names the character", line)
	}
	if line := formatParleyDialogue(PersonalityCautious, thief.Spoken()); strings.Contains(line, spokenPlayer) {
		t.Fatalf("parley line %q names the character", line)
	}
}

/*
================
TestAgentCallsSayTheJobAlias

A Hunter's call for help and a Trader's distress keep the attacker's
shown name; the Trader's call refreshes on every hit but looks the name
up once per attacker.
================
*/
func TestAgentCallsSayTheJobAlias(t *testing.T) {
	var chat []string
	asked := 0
	rt := NewRuntime(Config{Enabled: true}, nil, nil, spokenWorld(&chat, &asked))
	t.Cleanup(func() { _ = rt.Close() })
	rt.EnsureDivisionRoster("division")
	rt.manualRuns = true
	rt.mu.Lock()
	wei := rt.findAgentLocked("division", "[AI]Hunter_Wei")
	weiHit := wei.MaxHP * 6 / 10
	rt.mu.Unlock()
	rt.RecordPlayerAttack("division", wei.Name, spokenPlayer, weiHit, 1000)
	rt.mu.Lock()
	for _, item := range rt.outbox {
		chat = append(chat, item.text)
	}
	rt.mu.Unlock()
	joined := strings.Join(chat, "\n")
	if !strings.Contains(joined, "Hunters, to me! "+spokenAlias) || strings.Contains(joined, spokenPlayer) {
		t.Fatalf("hunter call = %q, want the alias and never the name", joined)
	}

	rt.RecordPlayerAttack("division", "[AI]Trader_Jin", spokenPlayer, 1, 2000)
	before := asked
	rt.RecordPlayerAttack("division", "[AI]Trader_Jin", spokenPlayer, 1, 2100)
	rt.mu.Lock()
	call := rt.distress["division"]
	rt.mu.Unlock()
	if call.AttackerName != spokenPlayer || call.attackerSpoken() != spokenAlias {
		t.Fatalf("distress = %+v, want attacker %q said as %q", call, spokenPlayer, spokenAlias)
	}
	if asked != before {
		t.Fatalf("a refreshed call looked the attacker up again (%d lookups)", asked-before)
	}
}

/*
================
TestHireGreetingSaysTheJobAlias
================
*/
func TestHireGreetingSaysTheJobAlias(t *testing.T) {
	var chat []string
	asked := 0
	world := spokenWorld(&chat, &asked)
	world.OnHireFee = func(_, _ string, _ int64) bool { return true }
	jangan := TownWaypoint(TownJangan)
	lookup := world.Player
	world.Player = func(division, name string) (PlayerPosition, bool) {
		p, ok := lookup(division, name)
		p.At, p.JobType = jangan, domain.JobTrader
		return p, ok
	}
	rt := NewRuntime(Config{Enabled: true}, nil, nil, world)
	t.Cleanup(func() { _ = rt.Close() })
	rt.EnsureDivisionRoster("division")
	rt.manualRuns = true
	rt.mu.Lock()
	kwan := rt.findAgentLocked("division", "[AI]Hunter_Kwan")
	kwan.RegionID, kwan.X, kwan.Y, kwan.Z = jangan.RegionID, jangan.X, jangan.Y, jangan.Z
	rt.mu.Unlock()
	if _, handled := rt.HandlePlayerCommand("division", spokenPlayer, domain.JobTrader, "!hire [AI]Hunter_Kwan", 1000); !handled {
		t.Fatal("!hire was not handled")
	}
	joined := strings.Join(chat, "\n")
	if !strings.Contains(joined, spokenAlias) || strings.Contains(joined, spokenPlayer) {
		t.Fatalf("hire greeting = %q, want the alias and never the name", joined)
	}
}

/*
================
TestFarewellToAMissingHirerSaysTheAlias

A hire that ends because the hirer is gone cannot ask the live record
for the shown name: the farewell keeps the alias seen while hired.
================
*/
func TestFarewellToAMissingHirerSaysTheAlias(t *testing.T) {
	var chat []string
	asked := 0
	world := spokenWorld(&chat, &asked)
	world.OnHireFee = func(_, _ string, _ int64) bool { return true }
	jangan := TownWaypoint(TownJangan)
	lookup := world.Player
	present := true
	world.Player = func(division, name string) (PlayerPosition, bool) {
		p, ok := lookup(division, name)
		p.At, p.JobType = jangan, domain.JobTrader
		return p, ok && present
	}
	rt := NewRuntime(Config{Enabled: true}, nil, nil, world)
	t.Cleanup(func() { _ = rt.Close() })
	rt.EnsureDivisionRoster("division")
	rt.manualRuns = true
	rt.mu.Lock()
	kwan := rt.findAgentLocked("division", "[AI]Hunter_Kwan")
	kwan.RegionID, kwan.X, kwan.Y, kwan.Z = jangan.RegionID, jangan.X, jangan.Y, jangan.Z
	rt.mu.Unlock()
	if _, handled := rt.HandlePlayerCommand("division", spokenPlayer, domain.JobTrader, "!hire [AI]Hunter_Kwan", 1000); !handled {
		t.Fatal("!hire was not handled")
	}
	chat = chat[:0]
	present = false
	rt.mu.Lock()
	rt.superviseHireLocked(kwan, 2000)
	rt.superviseHireLocked(kwan, 2000+HireLeaderMissingMs)
	hired := kwan.HiredBy
	rt.mu.Unlock()
	rt.flushOutbox("division")
	joined := strings.Join(chat, "\n")
	if hired != "" || !strings.Contains(joined, spokenAlias) || strings.Contains(joined, spokenPlayer) {
		t.Fatalf("farewell = %q (hired by %q), want the alias and never the name", joined, hired)
	}
}

/*
================
TestAgentCallsNeverNameAMissingAttacker

The world cannot answer for an attacker it has no record of, so it
cannot say whether a job alias hides the name: the call says Stranger.
An agent attacker keeps its short name.
================
*/
func TestAgentCallsNeverNameAMissingAttacker(t *testing.T) {
	var chat []string
	asked := 0
	world := spokenWorld(&chat, &asked)
	world.Player = func(string, string) (PlayerPosition, bool) { return PlayerPosition{}, false }
	rt := NewRuntime(Config{Enabled: true}, nil, nil, world)
	t.Cleanup(func() { _ = rt.Close() })
	rt.EnsureDivisionRoster("division")
	rt.manualRuns = true
	rt.mu.Lock()
	wei := rt.findAgentLocked("division", "[AI]Hunter_Wei")
	weiHit := wei.MaxHP * 6 / 10
	rt.mu.Unlock()
	rt.RecordPlayerAttack("division", wei.Name, spokenPlayer, weiHit, 1000)
	rt.mu.Lock()
	for _, item := range rt.outbox {
		chat = append(chat, item.text)
	}
	call := rt.distress["division"]
	agentCall := DistressCall{AttackerName: "[AI]Thief_Bo"}
	rt.mu.Unlock()
	joined := strings.Join(chat, "\n")
	if !strings.Contains(joined, "Hunters, to me! "+unknownAttackerSpoken) || strings.Contains(joined, spokenPlayer) {
		t.Fatalf("hunter call = %q, want %q and never the name", joined, unknownAttackerSpoken)
	}
	if got := (DistressCall{AttackerName: call.AttackerName}).attackerSpoken(); got != unknownAttackerSpoken {
		t.Fatalf("a call without a shown name says %q", got)
	}
	if got := agentCall.attackerSpoken(); got != "Bo" {
		t.Fatalf("an agent attacker is said as %q, want its short name", got)
	}
}

/*
================
TestDistressLookupPanicReleasesRoster

The tick recovers hook panics. The next hook must still be able to take
the roster lock, even if a world callback failed during the strike.
================
*/
func TestDistressLookupPanicReleasesRoster(t *testing.T) {
	rt := NewRuntime(Config{Enabled: true}, nil, nil, WorldHooks{Player: func(string, string) (PlayerPosition, bool) {
		panic("failed alias lookup")
	}})
	rt.EnsureDivisionRoster("division")
	func() {
		defer func() {
			if recover() != "failed alias lookup" {
				t.Fatal("did not reach distress lookup")
			}
		}()
		rt.RecordPlayerStrike("division", "[AI]Trader_Jin", spokenPlayer, 0, false, 2000)
	}()
	if !rt.mu.TryLock() {
		t.Fatal("distress stranded the caravan lock")
	}
	rt.mu.Unlock()
	_ = rt.Close()
}
