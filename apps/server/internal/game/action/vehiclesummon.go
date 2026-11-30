/*
===========================================================================

vehiclesummon.go - the riding horse and transport summon's admission

The refusal order a riding horse or transport summoner (COS 1/2/3/1,
1/2/3/2) passes before the item use creates the vehicle: the quest
mask, teleport, seated, job dress, the linked character row, stealth,
the arena and region rules, the busy locks, the vehicle already out,
the suit, the murderer and the battle state. The item use (itemuse.go) asks once and sends the
refusal; the summon itself stays there.

===========================================================================
*/

package action

import (
	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/simulation"
)

// The riding and transport summoner's leading refusals, the ones the
// mercenary scroll shares: the quest operation mask's summon bit
// (0x5F), a job suit still on its dress bar (0x9D) and the restricted
// motion 0x0F beside the standing wall (busy, 5).
const (
	cosSummonQuestMask        = mercenaryQuestOperationMask
	cosSummonQuestRestricted  = mercenaryQuestRestricted
	cosSummonDressPending     = mercenaryDressPending
	cosSummonRestrictedMotion = mercenaryMotionRestricted
)

/*
================
vehicleSummonAdmission

The reference server's expendable handler admits a riding horse or a
transport summon (COS 1/2/3/1, 1/2/3/2) in this order, each refusal
the low byte of its 0x18xx code:

 1. the quest operation mask's summon bit: 0x5F;
 2. teleport mode 1: 0x69 (the v1.150 client prints nothing);
 3. seated (motion 4): busy, 5;
 4. a job suit on its dress bar: 0x9D (0xAD in a second dress state
    this port does not hold);
 5. the item's linked character row (the "_%d" level row): none, or
    not a ridable 1/2/3/1 or 1/2/3/2 row, refuses with nothing sent
    (the reference server answers busy, 5, or 0x11 for a row of
    another band; this port's caller sends nothing);
 6. stealth or invisible (body mode 6 or 7): 0x7A;
 7. a Battle Arena world: 0x79 (battleArenaVehicleSummonRefused);
 8. a thief's transport in a protected region: 0x95;
 9. a dungeon region: 0x79;
 10. the standing wall or motion 0x0F: busy, 5;
 11. the motion-change lock or a committed object action: busy, 5;
 12. a vehicle already out: 0x5C;
 13. a transport without a trader's or thief's suit: 0x49;
 14. a murderer's riding horse: 0x76;
 15. the battle state: 0x78.

Two of the reference server's steps have no port state and are not
tested: an action of kind 1 in state 4 after step 3, and a region
object's own refusal (0x79) after step 9. The Bandit Den countdown's
transport refusal is port-only (denreturn.go) and runs last. cosRef is
the linked row of an admitted summon; refusal is 0 for a refusal that
sends nothing.
================
*/
func (rt *Runtime) vehicleSummonAdmission(division string, c *enterworld.Character, ref *enterworld.ItemRef, live simulation.Spawn, nowMs int64) (*enterworld.CharacterRef, uint8, bool) {
	if rt.QuestTravelBlocks != nil && rt.QuestTravelBlocks(c)&cosSummonQuestMask != 0 {
		return nil, cosSummonQuestRestricted, false
	}
	if c.NativeTeleportMode == teleportModeBlocking {
		return nil, cosSummonTeleporting, false
	}
	motion := rt.playerMotionState(division, c, nowMs)
	if motion == simulation.MotionSitting {
		return nil, cosSummonBusy, false
	}
	if rt.jobDressPending(division, c.Name) {
		return nil, cosSummonDressPending, false
	}
	characters, ok := rt.deps.ItemReferences().(enterworld.CharacterRefSource)
	if !ok || ref.AssociatedCharacterCodename == "" {
		return nil, 0, false
	}
	cosRef, found := enterworld.SummonCharacterReference(characters, ref, (&characterEquipRequirements{character: c}).characterLevel())
	if !found || (cosRef.TidWord>>11 != cosBandRiding && cosRef.TidWord>>11 != cosBandTransport) ||
		!cosRef.CanRide || cosRef.MaxHP == 0 {
		return nil, 0, false
	}
	band := cosRef.TidWord >> 11
	if c.NativeBodyStatus == 6 || c.NativeBodyStatus == 7 {
		return nil, cosSummonPosture, false
	}
	if battleArenaVehicleSummonRefused(c) {
		return nil, errCodeArenaVehicleSummon, false
	}
	// #721, the summon side of the stolen-goods rule: a thief (job state
	// 2) cannot summon a transport in a protected region (IsBattleField
	// clear), the Thieves' Den included; the client's error 149 names
	// the Thieves' Den.
	if band == cosBandTransport && enterworld.DressedJob(c) == domain.JobThief && townRegion(live.RegionID) {
		return nil, errCodeThiefCartInTown, false
	}
	if simulation.PlaneKindOf(live.RegionID) == simulation.PlaneCave {
		return nil, wire.ErrCodeSummonInDungeon, false
	}
	if motion == simulation.MotionWall || motion == cosSummonRestrictedMotion ||
		rt.PlayerAttackLocked(division, c.Name) || rt.objectActionCommitted(division, c.Name) {
		return nil, cosSummonBusy, false
	}
	if c.ActiveCOS != nil && c.ActiveCOS.Summoned {
		return nil, wire.ErrCodeMultipleCOS, false
	}
	if band == cosBandTransport && !transportJob(c) {
		return nil, errCodeCantActivateCart, false
	}
	// A murderer may not summon a riding horse; the transport skips it.
	if band == cosBandRiding && murderer(c) {
		return nil, errCodeMurdererTransport, false
	}
	if inBattleState(c, nowMs) {
		return nil, cosSummonInBattle, false
	}
	// Port-only, not native (denreturn.go): no transport during the
	// Bandit Den countdown; the same 0x69 as the native mode-1 refusal.
	if rt.denTransportRefused(division, c, band == cosBandTransport) {
		return nil, 0x69, false
	}
	return cosRef, 0, true
}
