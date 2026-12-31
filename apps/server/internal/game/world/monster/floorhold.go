/*
===========================================================================

floorhold.go - keeping an arena monster on the arena's floor

Port-only, not native. The European Military Test's floor is a deck ten
units above the ground around it, with an open rim: a walk or a push can
end below it, and nothing walks straight back up. The player then cannot
reach the monster the quest asks for. A monster that keeps its floor
refuses a move that would end below it.

===========================================================================
*/
package monster

// FloorDrop is how far below its floor a point is no longer on it. The
// arena decks are flat and stand ten units above the ground.
const FloorDrop = 5

/*
================
Instance.LeavesFloor

Whether a move from one height to another takes a monster that keeps its
floor off it. One already below is free to walk, so it is never frozen.
================
*/
func (i *Instance) LeavesFloor(fromY, toY float64) bool {
	floor := i.Spawn.Y - FloorDrop
	return i.KeepsFloor && fromY >= floor && toY < floor
}
