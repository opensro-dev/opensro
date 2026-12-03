/*
===========================================================================

battlearena.go - the Battle Arena: port-only switch and identity table

Port-only, not native. The v1.150 client has no Battle Arena; the
v1.188 reference server runs one (random, party, guild and job
matching onto the Score and Flag worlds at 8, 16 and 32 per side) and
the v1.696 client authors its ground (#3910). This leaf owns only the
switch and the identities every layer shares; the registration book,
the matcher and the rules live with their owners. It imports nothing,
so every layer may read it.

Occupy (worlds 42-44) is ground only: in the original its rule never
runs: the reference server never names the zone its occupy check
compares, and that rule's winner is always a draw; the VSRO client's
rule window (client 584C60) offers only Score and Flag.

===========================================================================
*/
package battlearena

import (
	"os"
	"strings"
)

// Env is the one switch the build import and the server both read
// (shardsettings.go): on builds the arena ground and runs the engine,
// off is native v1.150. The on values are the import's own set
// (scripts/core/build_env.py SWITCH_ON), so the two readers can never disagree.
const Env = "SRO_BATTLE_ARENA"

// The arena modes (the 0x74D3 apply's mode byte, as the reference
// server's apply path and the shard manager's matchers read it).
const (
	ModeRandom = 0
	ModeParty  = 1
	ModeGuild  = 2
	ModeJob    = 3
)

// The arena rules (the ShardManager's create message, code 6, rule
// byte; the reference server picks the rule's owner from it). RuleOccupy is named
// only to say it is not offered.
const (
	RuleOccupy = 0
	RuleScore  = 1
	RuleFlag   = 2
)

/*
================
Enabled

Enabled reports the switch's state in this process: an on value
("1", "on", "true", any case) enables the arena, anything else is
native. It is the same reading the build import makes.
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
