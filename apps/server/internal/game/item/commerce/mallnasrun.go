/*
===========================================================================

mallnasrun.go - the authored Sabakun's Jewel offer beside carried Nasrun goods

The later-client Spirit and extension listings are carried reference rows.
Port-only, not native (#3348, #4360): no native build sells Sabakun's Jewel,
so the authored 30-silk offer stays where main had it, with the category
layout (SRO_MALL_CATEGORIES). SRO_NASRUN alone serves the later client's
mall as shipped, with no jewel. The unique-only rule withholds it too. This
step precedes the layout, which only badges these offers.

===========================================================================
*/
package commerce

import (
	"fmt"
	"os"
	"strings"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/nasrun"
)

// nasrunJewelSilk is the owner's authored price, not a native listing.
const nasrunJewelSilk = 30

/*
================
addNasrunMallRows

Author only with the category layout, and only when the system, item and
carried Others shelf exist. Reuse
addMallExtraRows and authorMallPackage so package IDs and free slots share
the same validation as every other authored offer.
================
*/
func addNasrunMallRows(tables map[string][][]string, categories bool, refs enterworld.ItemRefSource) error {
	if !categories || !nasrun.Enabled(os.Getenv(nasrun.Env)) || nasrun.UniqueDropsEnabled(os.Getenv) || !itemRefPresent(refs, nasrunJewel) {
		return nil
	}
	good := MallExtraGood{Tab: "MALL_PREMIUM_NASRUN_ETC", Package: "PACKAGE_" + nasrunJewel,
		Item: nasrunJewel, Silk: nasrunJewelSilk}
	mallTabs := map[string]bool{}
	for _, row := range tables["refshoptab"] {
		if len(row) >= 4 && strings.HasPrefix(row[3], "MALL_") {
			mallTabs[row[3]] = true
		}
	}
	if !mallTabs[good.Tab] {
		return nil
	}
	for _, row := range tables["refshopgoods"] {
		if len(row) >= 4 && mallTabs[row[2]] && row[3] == good.Package {
			return nil
		}
	}
	for _, row := range tables["refpackageitem"] {
		if len(row) >= 4 && row[3] == good.Package {
			good.Item = ""
		}
	}
	if err := addMallExtraRows(tables, []MallExtraGood{good}, refs); err != nil {
		return fmt.Errorf("%s: %w", nasrun.Env, err)
	}
	return nil
}
