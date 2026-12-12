/*
===========================================================================

bundle.go - the default Job War library for standalone GameWorld releases

The deployed binary runs from a Nomad task directory without a checkout.
Keep the schedule, rewards and relative route files in one filesystem.

===========================================================================
*/
package jobwarconfig

import "embed"

// Files contains the same files the route tools and local operator use.
//
//go:embed jobwar.json routes/*.json
var Files embed.FS
