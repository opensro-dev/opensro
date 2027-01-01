/*
===========================================================================

siegedungeon.go - the Cave of Discipline: port-only identity and rules

Port-only, not native. The Cave of Discipline is the fortress holder's
instance dungeon (#5726): the later server's world 61 (INS_SIEGE_DUNGEON),
opened per creation as a layer of at most thirty residents, which the
v1.150 client's world table never carries (its 41 rows end at the Roc),
so the port registers the row only while the switch is on, and with it
the cave's nests (monster.AppendSiegeDungeon) and its exit
(simulation.LoadSiegeDungeonExit).

This leaf owns only the identity and the authored rules: the switch,
the world row, the creation limits and the price the entry charges.
A fortress's open layer, its daily counter and who paid are the fortress
manager's state; the layer's own residents are who stands inside.
It imports nothing, so every layer may read it.

===========================================================================
*/
package siegedungeon

import (
	"os"
	"strings"
)

// Env is the one switch the server reads (shardsettings.go): on
// registers the dungeon world and runs its doors; off is native
// v1.150, whose world table has no such world.
const Env = "SRO_SIEGE_DUNGEON"

// The dungeon world (the later client's gameworlddata row 61:
// INS_SIEGE_DUNGEON, native type 1, eight layers, thirty residents a
// layer, group GROUP_SIEGE_DUNGEON). Eight layers is one open cave
// per fortress. It joins the instance catalogue only while the
// switch is on (instance.SiegeDungeonDefinitions).
const (
	WorldID       = 61
	WorldCodeName = "INS_SIEGE_DUNGEON"
	GroupCodeName = "GROUP_SIEGE_DUNGEON"
	// NativeType is the later row's world type: instanced, so no
	// layer opens at boot; a creation opens one.
	NativeType = 1
	// LayerLimit is the later row's layer count.
	LayerLimit = 8
	// PlayerLimit is the later row's resident limit; the native
	// entry refuses once the inside count reaches it (0x2849).
	PlayerLimit = 30
	// Region is the cave's region in the later client's table (32785 =
	// 0x8011, dungeon 17), the region every INS_SIEGE_DUNGEON hive row
	// binds. v1.150 ships no map for it: a build that did not import one
	// has no cave to open, whatever the switch says.
	Region uint16 = 32785

	// The landing in the entrance room, from the later world group's
	// config (GROUP_SIEGE_DUNGEON's ENTER_GATE_TARGAET_ rows). The exit
	// NPC stands beside it.
	EntryX = 1011
	EntryY = 0
	EntryZ = -862

	// The later world row's two clocks: how long an opened cave lasts, and
	// how long one stands with nobody inside.
	DurationMs    int64 = 20 * 60 * 1000
	EmptyRemainMs int64 = 20 * 60 * 1000
)

// CloseWarningsMs is the later world group's GAMEWORLD_DISAPPEARANCE_TIME
// rows: the remaining times at which the players inside are told.
var CloseWarningsMs = []int64{10 * 60 * 1000, 5 * 60 * 1000, 60 * 1000}

/*
================
Configuration

The dungeon's authored rules, from the later server's siege-dungeon
row: how often a fortress may create the cave, who may create it, and
what an entry costs. The entry conditions are the world group's own
switches (GROUP_SIEGE_DUNGEON), all on: the entry evaluates them
before any payment and tidies nothing (#5726 slice 3).
================
*/
type Configuration struct {
	// DailyCreationLimit is the creations one fortress may make in
	// a local day; the native create refuses past it (0x2843).
	DailyCreationLimit int
	// EntryGold is charged to the entrant and EntryGuildPoints to the
	// entrant's guild at an entry (native 0x280F / 0x280E when short);
	// an entrant whose latest instance entry is this layer enters again
	// free.
	EntryGold        int64
	EntryGuildPoints uint32
	// JobSuit, FreePvpCape, Ride, Transport and Stall are the world
	// group's entry conditions: each state refuses the entry
	// (native 0x2848) instead of being put away or ended.
	JobSuit     bool
	FreePvpCape bool
	Ride        bool
	Transport   bool
	Stall       bool
}

// CreatorRoles are the guild fortress roles that may create the cave
// (commander 1, deputy 2, war administrator 4; the native create
// refuses any other role, 0x283E). Role 1 is
// domain.GuildFortressRoleCommander.
var CreatorRoles = [3]uint8{1, 2, 4}

var configuration = Configuration{
	DailyCreationLimit: 2,
	EntryGold:          600_000,
	EntryGuildPoints:   3_000,
	JobSuit:            true,
	FreePvpCape:        true,
	Ride:               true,
	Transport:          true,
	Stall:              true,
}

/*
================
Config

The dungeon's authored rules; one reading for the manager doors and
the entry, so they can never disagree.
================
*/
func Config() Configuration { return configuration }

/*
================
CreatorRoleAllowed

Whether a guild fortress role may create the cave.
================
*/
func CreatorRoleAllowed(role uint8) bool {
	for _, allowed := range CreatorRoles {
		if role == allowed {
			return true
		}
	}
	return false
}

/*
================
Enabled

Enabled reports the switch's state in this process: an on value
("1", "on", "true", any case) registers the dungeon, anything else
is native.
================
*/
func Enabled() bool {
	return EnabledValue(os.Getenv(Env))
}

/*
================
EnabledValue

EnabledValue is Enabled for a caller already holding the raw value
(the composition root passes the environment through once).
================
*/
func EnabledValue(value string) bool {
	switch strings.ToLower(strings.TrimSpace(value)) {
	case "1", "on", "true":
		return true
	}
	return false
}
