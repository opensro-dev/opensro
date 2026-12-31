/*
===========================================================================

named_event_zone.go - the event zone a "_r<degrees>" name stands for

The wall and gate meshes name some event zones in their own cells, with the
doorway's yaw as a suffix. The movement rule and the structure placement
read the same names, so they share the one reading here.

===========================================================================
*/
package simulation

import "strings"

/*
================
NamedEventZone

The event zone a mesh cell's own event name carries, when the name ends in
a "_r<digits>" yaw suffix (the digits may be empty: "x_r" is the zero-yaw
doorway "X"): the name without the suffix, upper case. The v1.188
server's name loader scans the name from its end over decimal digits,
accepts none, requires "r" then "_" before them, and erases from the "_"
(finding forgotten-world-named-gate-doorways-v1188.md claim 3). The upper
case is an inference: the mesh names are lower case and the _RefEventZone
codenames upper case, the shipped data only binds if the zone lookup
folds case, and the folding hash was not traced. A generic "event", a walk-in
name or any name without "_r" before the end answers "", false.
================
*/
func NamedEventZone(name string) (string, bool) {
	end := len(name)
	digits := end
	for digits > 0 && name[digits-1] >= '0' && name[digits-1] <= '9' {
		digits--
	}
	// "r" then "_" precede the digits, of which there may be none, and the
	// codename precedes the "_".
	if digits < 2 || name[digits-1] != 'r' || name[digits-2] != '_' {
		return "", false
	}
	stem := name[:digits-2]
	if stem == "" {
		return "", false
	}
	return strings.ToUpper(stem), true
}
