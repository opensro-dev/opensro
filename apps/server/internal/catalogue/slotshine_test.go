/*
===========================================================================

slotshine_test.go - the SoX shine names the client's sheet and its grid

===========================================================================
*/
package catalogue

import "testing"

func TestRareShineNamesTheSheetAndItsGrid(t *testing.T) {
	shine := RareShine()
	if shine.Icon != "item/etc/icon_edge_rare.webp" {
		t.Fatalf("icon = %q, want the web path of icon_edge_rare.ddj", shine.Icon)
	}
	if shine.Columns*shine.Rows != 32 || shine.StepMs != 40 {
		t.Fatalf("grid = %dx%d at %d ms, want the native 8x4 cells at 40 ms", shine.Columns, shine.Rows, shine.StepMs)
	}
}
