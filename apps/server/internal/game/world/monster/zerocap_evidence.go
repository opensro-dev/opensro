/*
===========================================================================

zerocap_evidence.go - native caps for the nests the v1.188 shard zeroed

Generated evidence (scripts/build/import_isror_zero_caps.py) keyed like the
population evidence: codename, region and float32 anchor. restoreZeroCapNests
(catalog.go) reads it.

A row comes from one of two tables. The second VSRO shard's nest table
gives the cap of a monster on whose every live nest it agrees with the
v1.188 evidence (the Bandit Stronghold's bandits and archers). ISRO-R's
archived Tab_RefNest_Back gives the rest; its caps belong to a later, denser
balance. ISRO-R's active Tab_RefNest holds the operator's tuning (cap 5 and
radii 20 / 40 where the archive and the v1.188 data agree on the native
radii, #4149), so a row naming it stops the load.

===========================================================================
*/
package monster

import (
	_ "embed"
	"fmt"
	"strings"
)

//go:embed data/isror_zero_cap_caps.tsv
var zeroCapCapsTSV string

const (
	// zeroCapNativeTable is the only ISRO-R table a zero-cap row may come from.
	zeroCapNativeTable = "Tab_RefNest_Back"
	// zeroCapVSROTable is the second VSRO shard's nest table, as the importer
	// names it (VSRO_SOURCE).
	zeroCapVSROTable = "VSRO:Tab_RefNest"
)

/*
==================
loadZeroCapCaps
==================
*/
func loadZeroCapCaps(text string) map[populationEvidenceKey]int {
	caps := make(map[populationEvidenceKey]int)
	for lineNumber, line := range strings.Split(text, "\n") {
		line = strings.TrimSpace(line)
		if line == "" || strings.HasPrefix(line, "#") {
			continue
		}
		c := strings.Split(line, "\t")
		if len(c) != 7 {
			panic(fmt.Sprintf("zero-cap evidence line %d: expected seven columns", lineNumber+1))
		}
		key := evidenceKey(c[0], uint16(mustEvidenceUint(c[1], 16, lineNumber)), mustEvidenceFloat(c[2], lineNumber), mustEvidenceFloat(c[3], lineNumber), mustEvidenceFloat(c[4], lineNumber))
		if c[6] != zeroCapNativeTable && c[6] != zeroCapVSROTable {
			panic(fmt.Sprintf("zero-cap evidence line %d: cap from %s, not %s or %s", lineNumber+1, c[6], zeroCapNativeTable, zeroCapVSROTable))
		}
		cap := mustEvidenceInt(c[5], lineNumber)
		if cap <= 0 {
			panic("zero-cap evidence holds a non-positive cap")
		}
		if old, ok := caps[key]; ok && old != cap {
			panic("conflicting zero-cap evidence for " + c[0])
		}
		caps[key] = cap
	}
	return caps
}
