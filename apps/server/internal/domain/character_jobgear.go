/*
===========================================================================

character_jobgear.go - the hunters' and thieves' gear a character wears

Port-only, later-native (v1.696, SRO_JOB_EQUIPMENT, #4575, schema 108). The
later client keeps these pieces in a bag beside the ordinary equipment. Which
piece goes in which slot is item/jobgear's; this file only keeps the rows.

===========================================================================
*/
package domain

// JobGear are the worn pieces, one a slot.
type JobGear []InventoryRow

/*
================
Character.WornJobGear
================
*/
func (c *Character) WornJobGear() []InventoryRow {
	if c == nil || c.JobGear == nil {
		return nil
	}
	return *c.JobGear
}

/*
================
Character.WearJobGear

Replaces the worn pieces. An empty bag is stored as none.
================
*/
func (c *Character) WearJobGear(rows []InventoryRow) {
	if len(rows) == 0 {
		c.JobGear = nil
		return
	}
	gear := JobGear(rows)
	c.JobGear = &gear
}

/*
================
stagedJobGear

The worn pieces under the same row-by-row share as the bag.
================
*/
func stagedJobGear(source, previous *Character) *JobGear {
	if source.JobGear == nil {
		return nil
	}
	rows := JobGear(stagedInventoryRows(source.WornJobGear(), previous.WornJobGear()))
	return &rows
}
