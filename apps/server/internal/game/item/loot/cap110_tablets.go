/*
===========================================================================
cap110_tablets.go - the degree-10 tablets that join the degree-10 gear.

Port-only, not native to v1.150. From monster level 90 the original drop
table's tablet row names the degree-10 class, and ISRO-R's assignment table
fills it with 28 usable tablets at the weights of their degree-9 twins. The
committed catalogue leaves them out because v1.150 has no degree-10 gear to
use their stones on (generate_loot_catalog.py,
"material-degree-has-no-client-equipment"), so the pick stepped down to a
degree-9 tablet. The cap-110 data brings that gear, and with it the reason
to leave them out is gone.

Degree 11 stays empty: the original assigns no tablet above degree 10. A
monster of level 101 and up names that class, and this server's consumable
pick then steps down to degree 10 (selectConsumable), as it stepped down to
degree 9 before. The original steps down for equipment only and drops no
tablet there.
===========================================================================
*/
package loot

import (
	"fmt"
	"maps"
	"strings"
)

const (
	// tabletFamily is the catalogue's consumable family of the tablets.
	tabletFamily = 7
	// degree9TabletGroup and degree10TabletGroup are the two degrees' drop
	// classes: a tablet class is its degree less one.
	degree9TabletGroup  = 8
	degree10TabletGroup = 9
	// The codename endings that tell the two degrees' twins apart.
	degree9TabletSuffix  = "_09"
	degree10TabletSuffix = "_10"
)

/*
================
joinDegree10Tablets

A copy of base whose degree-10 tablet class holds the twin of every degree-9
tablet, at the same weight, count and admission. base is never changed: its
families are shared with the native catalogue.
================
*/
func joinDegree10Tablets(base consumableCatalog) (consumableCatalog, error) {
	family := base.families[tabletFamily]
	native := family.buckets[equipmentKey{0, degree9TabletGroup, false}]
	key := equipmentKey{0, degree10TabletGroup, false}
	if native == nil || family.buckets[key] != nil {
		return consumableCatalog{}, fmt.Errorf("degree 10 tablets: the native catalogue's tablet classes are not the expected ones")
	}
	twins := &equipmentBucket{weights: native.weights, alternatives: native.alternatives,
		refs: make([]equipmentRef, 0, len(native.refs))}
	for _, ref := range native.refs {
		stem, found := strings.CutSuffix(ref.Codename, degree9TabletSuffix)
		if !found {
			return consumableCatalog{}, fmt.Errorf("degree 10 tablets: %s is no degree 9 tablet", ref.Codename)
		}
		ref.Codename, ref.Group = stem+degree10TabletSuffix, degree10TabletGroup
		twins.refs = append(twins.refs, ref)
	}
	family.buckets = maps.Clone(family.buckets)
	family.buckets[key] = twins
	next := base
	next.families = maps.Clone(base.families)
	next.families[tabletFamily] = family
	return next, nil
}
