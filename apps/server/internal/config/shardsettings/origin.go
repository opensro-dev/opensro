/*
===========================================================================

origin.go - where a shard setting's rule comes from (#5934)

The origin vocabulary for the settings table: the Origin type, its four
kinds and the version grammar a later-native origin must name. Setting
rows in shardsettings.go carry one; the zero value is unclassified and
only a row that predates the field may keep it (TestSettingsHaveOrigins
pins those rows in shardsettings_origin_test.go). Split out of
shardsettings.go at the 1000-line source-size gate: the table keeps its
rows, this file owns the spec vocabulary they cite.

===========================================================================
*/
package shardsettings

import "strings"

/*
================
Origin

Where a switch's rule comes from (#5934): the spec a change to the
switch is held to. The zero value is unclassified, which only a row
that predates the field may keep; TestSettingsHaveOrigins pins those
rows, and the classification follow-up shrinks its list. A new row
sets one.
================
*/
type Origin string

const (
	// OriginCustom: no version of the game has the feature; the owner's
	// approved design is the spec.
	OriginCustom Origin = "custom"
	// OriginTuning: the switch changes a native number (a rate, a cap
	// or a size); the native value is the off value.
	OriginTuning Origin = "tuning"
	// OriginPortFix: the switch covers a problem only the port has;
	// the native behaviour it restores or protects is the spec.
	OriginPortFix Origin = "port-fix"
)

// originLaterNativePrefix opens a later-native origin; what follows it
// names the original version the feature exists in (#5934), so the
// whole origin reads "later-native:v1.696".
const originLaterNativePrefix = "later-native:"

/*
================
LaterNativeOrigin

The origin of a feature a later original client or server has, its
version as the game data writes it ("v1.696"): that version's data,
layout and behaviour are the spec, cited like native evidence.
================
*/
func LaterNativeOrigin(version string) Origin {
	return Origin(originLaterNativePrefix + version)
}

/*
================
Valid

Whether an origin is one of the four #5934 kinds; a later-native one
must name its version.
================
*/
func (origin Origin) Valid() bool {
	switch origin {
	case OriginCustom, OriginTuning, OriginPortFix:
		return true
	}
	version, laterNative := strings.CutPrefix(string(origin), originLaterNativePrefix)
	return laterNative && validOriginVersion(version)
}

/*
================
validOriginVersion

A version as the game data writes it: "v", then dot-separated numbers
("v1.150", "v1.696"); no empty or lettered part.
================
*/
func validOriginVersion(version string) bool {
	if !strings.HasPrefix(version, "v") {
		return false
	}
	for _, part := range strings.Split(version[1:], ".") {
		if !originVersionPartIsNumber(part) {
			return false
		}
	}
	return true
}

/*
================
originVersionPartIsNumber

One dot-separated version part: at least one digit, digits only.
================
*/
func originVersionPartIsNumber(part string) bool {
	if part == "" {
		return false
	}
	for _, digit := range part {
		if digit < '0' || digit > '9' {
			return false
		}
	}
	return true
}
