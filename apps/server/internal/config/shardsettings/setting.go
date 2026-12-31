/*
===========================================================================

setting.go - the shape of a shard setting row

What every row of the table (shardsettings.go) holds: its environment
name, the GameWorld job's Nomad variable, the deployment default, whether
the catalogue reads it, who fills the job variable, the parser the
deployer applies and the row's origin (origin.go). Also the job variable
that carries every table-filled value.

===========================================================================
*/
package shardsettings

// The GameWorld job's variable that carries every table-filled setting
// as environment name to value (opensro-ops #683, gameworld.nomad.hcl
// merges it into the task's env).
const JobEnvVariable = "shard_env"

/*
================
Source

Who fills a setting's job variable.
================
*/
type Source int

const (
	// FromTable: sro-nomad passes the operator's value, else Default.
	FromTable Source = iota
	// Built: sro-nomad computes the value itself (a state file or a parsed
	// list); the table still holds the default the job file and the
	// catalogue use.
	Built
)

/*
================
ValueValidation

The gameplay-owned parser the deployer applies to an effective job value.
These beta controls are port-only, not native. Validation never chooses a
default or changes the setting's value.
================
*/
type ValueValidation int

const (
	// ValueUnchecked: the deployer passes the value as it is.
	ValueUnchecked ValueValidation = iota
	// ValueSwitch is an on/off switch (on, off, 1, 0, true, false).
	ValueSwitch
	// ValueBetaGrowth is progression.ParseBetaGrowthSetting's rate.
	ValueBetaGrowth
	// ValueBetaDropMix is progression.ParseDropMix's family list.
	ValueBetaDropMix
	// ValueBetaSilk is action.ParseBetaSilk's silk clock value.
	ValueBetaSilk
	// ValueBetaGrowthBands is progression.ParseGrowthBands's band list.
	ValueBetaGrowthBands
	// ValueHwanKnob is quest.HwanKnobsFromEnv's parser for the setting's own
	// variable (the Blue Berserk quest knobs).
	ValueHwanKnob
)

/*
================
Setting

One shard setting. Catalogue marks the settings sro-catalogue reads (what
the site publishes depends on them); the rest are server only. Origin
says which spec a change to the row is held to (#5934).
================
*/
type Setting struct {
	Env        string
	NomadVar   string
	Default    string
	Catalogue  bool
	Source     Source
	Validation ValueValidation
	Origin     Origin
	// Requires names the other switch an enabled content loader needs.
	// MinLevel is advisory. Imported content above the cap stays loaded.
	Requires string
	MinLevel int64
}
