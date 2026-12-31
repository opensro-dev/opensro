/*
===========================================================================

switch.go - the engine's shard switch and file setting

Port-only, custom: off (the default) is native - no engine, no tick, no
notice, nothing written beyond the disabled mark (store
MarkServerMissionsDisabled) on a division that ran the engine before.

===========================================================================
*/
package servermission

import (
	"errors"
	"io/fs"
	"os"
	"strings"

	servermissionsconfig "opensro.online/server/config/servermissions"
)

const (
	// EnvEnabled is the shard switch.
	EnvEnabled = "SRO_SERVER_MISSIONS"
	// EnvFile names the operator file; unset, DefaultFile.
	EnvFile = "SRO_SERVER_MISSIONS_FILE"
	// DefaultFile is module-relative. Standalone builds carry a copy.
	DefaultFile = "config/servermissions/servermissions.json"
)

/*
================
File

The operator file the shard names: SRO_SERVER_MISSIONS_FILE, else
DefaultFile (module-relative, read from the GameWorld's working
directory).
================
*/
func File() string {
	if value := strings.TrimSpace(os.Getenv(EnvFile)); value != "" {
		return value
	}
	return DefaultFile
}

/*
================
ReadConfigFile

Boot references, mission startup and GM reload must read the same rules.
A checkout can supply the default file. Only a missing implicit default
uses the bundled copy. Never replace a broken operator override.
================
*/
func ReadConfigFile() ([]byte, error) {
	file := File()
	data, err := os.ReadFile(file)
	if !errors.Is(err, fs.ErrNotExist) || strings.TrimSpace(os.Getenv(EnvFile)) != "" {
		return data, err
	}
	return servermissionsconfig.Files.ReadFile("servermissions.json")
}

/*
================
Enabled

Absent and unknown values stay native (off).
================
*/
func Enabled(value string) bool {
	switch strings.ToLower(strings.TrimSpace(value)) {
	case "1", "true", "on":
		return true
	}
	return false
}
