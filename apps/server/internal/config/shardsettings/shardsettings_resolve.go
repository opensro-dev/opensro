/*
===========================================================================

shardsettings_resolve.go - resolving a setting's deployed value

How one row of the registry (shardsettings.go) becomes a deployment's
value: the operator's word else the default, the lookup by environment
name, and the maps the GameWorld job's variables are built from.
shardsettings.go owns what settings exist; this file owns what they
resolve to.

===========================================================================
*/
package shardsettings

import "strings"

/*
================
Value

The operator's value for a setting, else its deployment default.
================
*/
func (s Setting) Value(getenv func(string) string) string {
	if v := strings.TrimSpace(getenv(s.Env)); v != "" {
		return v
	}
	return s.Default
}

/*
================
Lookup

The setting named by its environment variable. A name outside the table
is a programming error.
================
*/
func Lookup(env string) Setting {
	for _, s := range Settings {
		if s.Env == env {
			return s
		}
	}
	panic("shardsettings: no setting " + env)
}

/*
================
JobVariables

Adds every table-filled setting to the GameWorld job's variables.
================
*/
func JobVariables(getenv func(string) string, variables map[string]any) map[string]any {
	for _, s := range Settings {
		if s.Source == FromTable {
			variables[s.NomadVar] = s.Value(getenv)
		}
	}
	return variables
}

/*
================
JobEnv

The table-filled values (JobVariables' map, keyed by Nomad variable) as
the GameWorld's environment, name to value: the job's JobEnvVariable.
================
*/
func JobEnv(values map[string]any) map[string]string {
	env := map[string]string{}
	for _, s := range Settings {
		if s.Source != FromTable {
			continue
		}
		if value, ok := values[s.NomadVar].(string); ok {
			env[s.Env] = value
		}
	}
	return env
}

/*
================
ApplyCatalogueDefaults

For each setting the catalogue reads that the operator left unset, sets
its deployment default through setenv, so the catalogue's readers (the
same parsers the GameWorld uses) see what a default deploy runs. Returns
the names it filled.
================
*/
func ApplyCatalogueDefaults(getenv func(string) string, setenv func(string, string) error) ([]string, error) {
	var filled []string
	for _, s := range Settings {
		if !s.Catalogue || strings.TrimSpace(getenv(s.Env)) != "" || s.Default == "" {
			continue
		}
		if err := setenv(s.Env, s.Default); err != nil {
			return filled, err
		}
		filled = append(filled, s.Env)
	}
	return filled, nil
}
