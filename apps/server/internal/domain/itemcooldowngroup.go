/*
===========================================================================

itemcooldowngroup.go - the port's own item reuse groups

Native item cooldown groups occupy the low byte. A port rule that times
items the client data gives no reuse clock takes a group above it, in the
same saved map (Character.ItemGroupCooldowns). 0x100 is the combat pet
death lock (cosband.go) and 0x101 the Fellow revival (action/fellow_combat.go).

===========================================================================
*/

package domain

const (
	// ReverseReturnCooldownGroup times every reverse return
	// (action/reverselimits.go). The entry sends it, and the client draws
	// it on the scroll's icon (item-cooldowns.ts).
	ReverseReturnCooldownGroup uint32 = 0x102
	// ReverseMapCooldownGroup times the reverse return to a map point. It
	// stays on the server: the scroll's other destinations are still open.
	ReverseMapCooldownGroup uint32 = 0x103
)
