/*
===========================================================================

portonly.go - the GameWorld job's shard settings

Each setting the deployment chooses reaches the GameWorld job as one Nomad
variable. The table that names them and holds the owner-approved
deployment defaults is shardsettings.Settings (internal/config/
shardsettings): the operator's value wins, otherwise the table's default.
The deployment validates the captured beta settings before Nomad mutations.
The GameWorld keeps its existing parsers, including their legacy fallbacks.

Settings the deployment computes itself (the beta mastery policy file,
the parsed stack sizes) are filled in
deployment.go; the table still holds their defaults for the job file and
the catalogue build.

===========================================================================
*/
package main

import (
	"errors"
	"fmt"
	"os"
	"strings"

	"opensro.online/server/internal/config/shardsettings"
	"opensro.online/server/internal/game/action"
	"opensro.online/server/internal/game/progression"
	"opensro.online/server/internal/game/quest"
)

/*
================
portOnlySettings

The table-filled settings' values, keyed by Nomad variable.
================
*/
type portOnlySettings map[string]any

/*
================
portOnlySettingsFromEnv

The deployer's values as written, each unset one at its deployment
default.
================
*/
func portOnlySettingsFromEnv() portOnlySettings {
	return portOnlySettings(shardsettings.JobVariables(os.Getenv, map[string]any{}))
}

/*
================
validate

Checks the captured deployment values without reading the environment again.
The table chooses validation; gameplay owners keep their numeric limits and
compound syntax. Built settings retain their separate deployment policy.
================
*/
func (settings portOnlySettings) validate() error {
	var failures []error
	for _, setting := range shardsettings.Settings {
		if setting.Source != shardsettings.FromTable || setting.Validation == shardsettings.ValueUnchecked {
			continue
		}
		raw, ok := settings[setting.NomadVar].(string)
		if !ok {
			failures = append(failures, fmt.Errorf("%s: resolved Nomad variable %s must be a string",
				setting.Env, setting.NomadVar))
			continue
		}
		var err error
		switch setting.Validation {
		case shardsettings.ValueSwitch:
			switch strings.ToLower(strings.TrimSpace(raw)) {
			case "on", "off", "1", "0", "true", "false":
			default:
				err = fmt.Errorf("must be on, off, 1, 0, true or false")
			}
		case shardsettings.ValueBetaGrowth:
			_, err = progression.ParseBetaGrowthSetting(setting.Env, raw)
		case shardsettings.ValueBetaDropMix:
			_, err = progression.ParseDropMix(raw)
		case shardsettings.ValueBetaSilk:
			_, err = action.ParseBetaSilk(raw)
		case shardsettings.ValueBetaGrowthBands:
			_, err = progression.ParseGrowthBands(raw)
		case shardsettings.ValueHwanKnob:
			_, err = quest.HwanKnobsFromEnv(func(name string) string {
				if name == setting.Env {
					return raw
				}
				return ""
			})
		default:
			err = fmt.Errorf("unknown validation kind %d", setting.Validation)
		}
		if err != nil {
			failures = append(failures, fmt.Errorf("%s=%q: %w", setting.Env, raw, err))
		}
	}
	return errors.Join(failures...)
}

/*
================
webTransportPublic

Whether the captured settings switch WebTransport public, read with
the GameWorld's own spellings (transport.WebTransportPublicEnabled):
on/1/true, anything else - an unset value sits at its off default -
keeps the loopback posture.
================
*/
func (settings portOnlySettings) webTransportPublic() bool {
	raw, _ := settings["webtransport_public"].(string)
	switch strings.ToLower(strings.TrimSpace(raw)) {
	case "on", "1", "true":
		return true
	}
	return false
}

/*
================
maintenanceMessage

The captured maintenance-message switch, which the Agent job takes as
well (agentVariables): the Agent and the GameWorld must answer the same
refusal code in one window, so both read this one value.
================
*/
func (settings portOnlySettings) maintenanceMessage() string {
	raw, _ := settings["maintenance_message"].(string)
	return raw
}

/*
================
comingSoonShards

The captured coming-soon switch, which only the Agent job takes
(agentVariables): the Agent lists announced-but-unopened shards on the
title server list (#3925); the GameWorld has no list to mark.
================
*/
func (settings portOnlySettings) comingSoonShards() string {
	raw, _ := settings["coming_soon_shards"].(string)
	return raw
}

/*
================
jobVariables

Adds the settings to the GameWorld job's variables as its one shard_env
map (shardsettings.JobEnv, opensro-ops #683): the job declares no
variable per row, and Nomad refuses an undeclared one.
================
*/
func (settings portOnlySettings) jobVariables(variables map[string]any) map[string]any {
	variables[shardsettings.JobEnvVariable] = shardsettings.JobEnv(settings)
	return variables
}
