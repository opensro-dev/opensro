/*
===========================================================================

notsettings.go - the job's SRO_ variables that are not shard settings

What a deployment derives (identity, paths, topology, release machinery)
rather than a rule it chooses. Settings owns the rules; this list names
everything else the GameWorld job sets, each with why it is not a
setting, so the job-file test (shardsettings_test.go) tells the two apart.

===========================================================================
*/
package shardsettings

// NotSettings are the job's other SRO_ variables: what a deployment
// derives (identity, paths, topology, release), not a rule it chooses.
// Each says why it is not in Settings; a test keeps the job file, Settings
// and this list in step.
var NotSettings = map[string]string{
	"SRO_SHARD_ID":                         "shard identity, from the catalogue",
	"SRO_SHARD_CATALOG_PATH":               "path to the shard catalogue",
	"SRO_AUTHORITY_STATE_DIR":              "path to the shard's authority store",
	"SRO_SERVER_GAME_DATA_ROOT":            "path to the released server game data",
	"SRO_SERVER_GAME_DATA_MANIFEST_DIGEST": "identity of the released server game data",
	"SRO_GM_CHARACTERS":                    "operator GM grants, from the state directory",
	"SRO_GAMEWORLD_PRIVATE_NETWORK":        "host topology",
	"SRO_CONTRIBUTORS_FILE":                "path to the operations sync's members file (opensro-ops#325)",
	"SRO_AGENT_URL":                        "the agent's address, fixed at deploy time",
	"SRO_BENCHMARK_FIXTURE_CONTROL":        "derived from the host network and namespace",
	"SRO_MOVE_PATH_GUARD":                  "movement enforcement mode, operational",
	"SRO_MOVE_CLIENT_CLIP":                 "movement enforcement mode, operational",
	"SRO_MAINTENANCE_GATE_PATH":            "release path: the maintenance gate file",
	"SRO_STANDBY_HANDOVER":                 "release machinery: the canary standby handover posture (opensro-ops#281), operational",
	"SRO_PUBLIC_API_ADDR":                  "the public API listener, per shard",
	"SRO_TRANSPORT_TLS_ID":                 "transport certificate identity",
	"SRO_RELEASE_ID":                       "release identity",
	// The store's write path (#2802, port-only): it moves the SQLite
	// commit off the store lock; what a player plays is unchanged.
	"SRO_STORE_ASYNC_COMMIT": "store write path: the asynchronous commit writer",
	// The monster leg's worker pool (#2137, port-only): it plans the leg
	// on more cores and commits in the serial order; what a player plays
	// is unchanged (#2150, the tick target).
	"SRO_MONSTER_LEG_WORKERS": "tick concurrency: the monster leg's planning workers",
	// The bug-report set (opensro-ops #213): the GameWorld hosts /report
	// beside the Agent and reads the same operator values; they shape report
	// delivery, not the game a player plays.
	"SRO_BUG_REPORT_REPLAY_DEFAULT": "bug-report delivery: replay recording default",
	"SRO_BUG_REPORT_MAX_BYTES":      "bug-report delivery: attachment size cap",
	"SRO_BUG_REPORT_DIRECTORY":      "bug-report delivery: report archive path",
}
