/*
===========================================================================

bundle.go - the live mission library for standalone GameWorld builds

Only the production file ships. Development and one-step test missions
remain explicit operator choices.

===========================================================================
*/
package servermissionsconfig

import "embed"

// Files holds the production mission and reward definitions.
//
//go:embed servermissions.json
var Files embed.FS
