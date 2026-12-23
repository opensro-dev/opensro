/*
===========================================================================

wiring_protocol_test.go - the oldest protocol a shard's browser routes serve

With SRO_BATTLE_ARENA on (port-only, #3910) a shard serves only from the
arena's protocol, because selecting the arena manager in town sends the
longer grant an older tab cannot read; with SRO_ATTENDANCE on (#3255)
only from the attendance protocol, because every entered session gets
the snapshot an older tab cannot read; off, it serves every protocol
the release serves.

===========================================================================
*/
package main

import (
	"testing"

	"opensro.online/server/internal/game/action"
	"opensro.online/server/internal/game/progression"
	"opensro.online/server/internal/game/sookarena"
	"opensro.online/server/internal/game/world/battlearena"
	"opensro.online/server/internal/game/world/siegedungeon"
	"opensro.online/server/internal/releaseprotocol"
)

/*
================
TestTheArenaSwitchRaisesTheShardsOldestProtocol
================
*/
func TestTheArenaSwitchRaisesTheShardsOldestProtocol(t *testing.T) {
	t.Setenv(sookarena.Env, "off")
	t.Setenv(action.EnvPvpQueue, "off")
	t.Setenv(action.EnvAttendance, "off")
	t.Setenv(battlearena.Env, "off")
	if got := shardOldestProtocol(); got != releaseprotocol.Oldest {
		t.Fatalf("arena off: oldest protocol = %d, want %d", got, releaseprotocol.Oldest)
	}
	t.Setenv(battlearena.Env, "on")
	if got, want := shardOldestProtocol(), max(releaseprotocol.Oldest, releaseprotocol.ArenaProtocol); got != want {
		t.Fatalf("arena on: oldest protocol = %d, want %d", got, want)
	}
}

/*
================
TestTheAttendanceSwitchRaisesTheShardsOldestProtocol

Off is native and serves every released protocol; on, alone or beside
the arena, cannot lower the shard's inventory protocol floor.
================
*/
func TestTheAttendanceSwitchRaisesTheShardsOldestProtocol(t *testing.T) {
	t.Setenv(sookarena.Env, "off")
	t.Setenv(battlearena.Env, "off")
	t.Setenv(action.EnvPvpQueue, "off")
	t.Setenv(action.EnvAttendance, "off")
	if got := shardOldestProtocol(); got != releaseprotocol.Oldest {
		t.Fatalf("attendance off: oldest protocol = %d, want %d", got, releaseprotocol.Oldest)
	}
	t.Setenv(action.EnvAttendance, "on")
	if got := shardOldestProtocol(); got != max(releaseprotocol.Oldest, releaseprotocol.AttendanceProtocol) {
		t.Fatalf("attendance on: oldest protocol = %d, want %d", got, max(releaseprotocol.Oldest, releaseprotocol.AttendanceProtocol))
	}
	t.Setenv(battlearena.Env, "on")
	if got := shardOldestProtocol(); got != max(releaseprotocol.Oldest, releaseprotocol.AttendanceProtocol) {
		t.Fatalf("attendance and arena on: oldest protocol = %d, want %d", got, max(releaseprotocol.Oldest, releaseprotocol.AttendanceProtocol))
	}
}

func TestRankedProtocolFloor(t *testing.T) {
	t.Setenv(sookarena.Env, "off")
	t.Setenv(action.EnvPvpQueue, "off")
	if got := shardOldestProtocol(); got != releaseprotocol.Oldest {
		t.Fatal(got)
	}
	t.Setenv(action.EnvPvpQueue, "on")
	if got := shardOldestProtocol(); got != max(releaseprotocol.PvpMeterProtocol, releaseprotocol.Oldest) {
		t.Fatal(got)
	}
}

func TestSurvivalSpawnProtocolFloor(t *testing.T) {
	t.Setenv(action.EnvPvpQueue, "off")
	t.Setenv(action.EnvAttendance, "off")
	t.Setenv(battlearena.Env, "off")
	t.Setenv(sookarena.Env, "on")
	t.Setenv(progression.EnvLevelCap, "100")
	t.Setenv(progression.EnvMaxLevel, "90")
	if got := shardOldestProtocol(); got != releaseprotocol.Oldest {
		t.Fatalf("cap 90 arena raised the protocol floor to %d", got)
	}
	for _, cap := range []string{"91", "100", ""} {
		t.Setenv(progression.EnvMaxLevel, cap)
		if got := shardOldestProtocol(); got != max(releaseprotocol.SurvivalSpawnProtocol, releaseprotocol.Oldest) || got > releaseprotocol.Current {
			t.Fatalf("max level %q (alias 100) needs scaled spawns, got protocol %d", cap, got)
		}
	}
}

/*
================
TestTheCaveSwitchRaisesTheShardsOldestProtocol

With the cave on, a tab that says the guild pays the gold is refused.
================
*/
func TestTheCaveSwitchRaisesTheShardsOldestProtocol(t *testing.T) {
	t.Setenv(sookarena.Env, "off")
	t.Setenv(action.EnvPvpQueue, "off")
	t.Setenv(action.EnvAttendance, "off")
	t.Setenv(battlearena.Env, "off")
	t.Setenv(siegedungeon.Env, "off")
	if got := shardOldestProtocol(); got != releaseprotocol.Oldest {
		t.Fatalf("cave off: oldest protocol = %d, want %d", got, releaseprotocol.Oldest)
	}
	t.Setenv(siegedungeon.Env, "on")
	if got := shardOldestProtocol(); got != max(releaseprotocol.Oldest, releaseprotocol.SiegeDungeonProtocol) || got > releaseprotocol.Current {
		t.Fatalf("cave on: oldest protocol = %d, want %d", got, releaseprotocol.SiegeDungeonProtocol)
	}
}
