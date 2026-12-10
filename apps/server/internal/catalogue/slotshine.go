/*
===========================================================================

slotshine.go - the rare shine the game draws over a sealed item's icon

CIFSlotWithHelp loads icon_edge_rare.ddj (5548C0) and steps it
(CIFSlotWithHelp_OnStateTimer 555110, armed at 54FA60) over every icon
whose item is rare (CSOItemData_IsRare 789340): 32 cells of an 8 x 4
sheet, row by row, 40 ms a cell, looping. The catalogue names the sheet
(its WebP beside the item icons) and its grid, so the website plays the
same animation without copying the figures. The client port draws it in
apps/client-next foundation/ui/item-slot-effects.ts.

===========================================================================
*/
package catalogue

// The sheet's client path and grid (54FA60: 8 x 4 cells, 40 ms a cell).
const (
	rareShineMedia   = `item\etc\icon_edge_rare.ddj`
	rareShineColumns = 8
	rareShineRows    = 4
	rareShineStepMs  = 40
)

/*
================
SlotShine
================
*/
type SlotShine struct {
	Icon    string `json:"icon" doc:"The sheet's WebP under icons/, as an item's icon."`
	Columns int    `json:"columns" doc:"Cells per row of the sheet."`
	Rows    int    `json:"rows" doc:"Rows of cells; the animation walks them row by row, left to right."`
	StepMs  int    `json:"stepMs" doc:"Milliseconds each cell shows; the animation loops."`
}

/*
================
RareShine

The sealed (SoX) icon shine as the catalogue publishes it.
================
*/
func RareShine() *SlotShine {
	return &SlotShine{Icon: webIcon(rareShineMedia), Columns: rareShineColumns, Rows: rareShineRows, StepMs: rareShineStepMs}
}
