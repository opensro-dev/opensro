/*
===========================================================================

treasure_chest.go - a Treasure Rush chest's destruction

Port-only, custom (SRO_SERVER_MISSIONS, Treasure Rush). A chest
(monster/treasure_chest.go) is Scripted, so the native settlement pays
it nothing: no experience, no skill points, no gold, no loot table, no
quest or achievement credit, no kill honor. This file pays its contents
instead, once, to the player whose hit destroyed it (a pet's hit is its
owner's: the caller passes the owner as the actor), and the chest's
Activity Honor, if the event gives one: planned inside the door and paid
after it (payNasrunUniqueHonor), as every kill's honor, under the server
mission source, so its daily caps and its unranked rule apply.

The event names the contents (TreasureChestDestroyed); each item goes
through the same refusals as every monster drop (prepareSelectedDrop),
so no economic rule is bypassed. The drops are reserved to the winner
alone for the event's reservation (grounditem.Item.OwnerExclusive): no
party member and no member's pet takes them, and the item-share
rotation never hands them on. After that they are public, and the
ground lifetime is the native one.

The fatal door runs once per chest (simulation.ApplyDamageSequence
refuses a hit on a corpse), so two lethal hits cannot pay twice; the
event's own record refuses a second answer for one chest as well.

===========================================================================
*/
package action

import (
	"errors"
	"fmt"
	"time"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/honor"
	"opensro.online/server/internal/game/item/grounditem"
	"opensro.online/server/internal/game/item/loot"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/simulation"
)

// TreasurePilesMax bounds the ground rows one chest pick may land: a pick
// over its item's stack is split into stacks (owner, 2026-12-22: the
// Golden's two Dracos or two Gacha Cards are two items), and a table
// asking for more than this many is a typo, refused at load.
const TreasurePilesMax = 3

/*
================
TreasureChestKill

One destroyed chest, as the event is told of it. Winner is the public
name (publicName: the event announces it) of the player credited with
the final hit, "" when no player landed it.
================
*/
type TreasureChestKill struct {
	Division string
	Gid      uint32
	Winner   string
	NowMs    int64
}

/*
================
TreasureChestReward

The contents the event drew for a chest, how long its winner alone may
take them, and the Activity Honor the winner earns under HonorRef (one
ledger reference per chest). Zero: the chest pays nothing (an unknown
chest, or a destruction already answered).
================
*/
type TreasureChestReward struct {
	Items       []loot.DropItem
	Reservation time.Duration
	Honor       int64
	HonorRef    string
}

/*
================
settleTreasureChest

Runs inside the fatal hit's door, as the native settlement does.
================
*/
func (rt *Runtime) settleTreasureChest(division string, actor *enterworld.Character, impact simulation.MonsterDamageResult, pose monster.Pose, now int64) monsterSettlement {
	var out monsterSettlement
	if rt.TreasureChestDestroyed == nil {
		return out
	}
	winner := actor
	if winner != nil && winner.DeletePending {
		winner = nil
	}
	name := ""
	if winner != nil {
		name = publicName(winner)
	}
	reward := rt.TreasureChestDestroyed(TreasureChestKill{Division: division, Gid: impact.Instance.Gid, Winner: name, NowMs: now})
	if winner == nil {
		return out
	}
	if reward.Honor > 0 && reward.HonorRef != "" {
		out.uniqueHonor = append(out.uniqueHonor, killHonorPlan{character: winner, points: reward.Honor,
			ref: reward.HonorRef, source: honor.SourceServerMission})
	}
	if len(reward.Items) == 0 {
		return out
	}
	planned := rt.planTreasureChestDrops(winner, reward, simulation.Spawn{RegionID: pose.RegionID, X: pose.X, Y: pose.Y, Z: pose.Z, Angle: pose.Heading}, now)
	frames, drops, _ := rt.applyMonsterKillInsideDoor(division, winner, 0, 0, impact.Instance.Gid, planned, sealPityDelta{}, now)
	out.drops = drops
	out.actorFrames = append(out.actorFrames, frames...)
	return out
}

/*
================
planTreasureChestDrops

The ground rows of a chest's contents, each reserved to the winner. An
item the drop rules refuse is dropped from the chest, never replaced.
================
*/
func (rt *Runtime) planTreasureChestDrops(winner *enterworld.Character, reward TreasureChestReward, at simulation.Spawn, nowMs int64) []grounditem.Item {
	now := time.UnixMilli(nowMs)
	ownerJID := enterworld.ObjectIDForCharacter(winner)
	planned := make([]grounditem.Item, 0, len(reward.Items))
	for _, pick := range reward.Items {
		for _, pile := range rt.treasurePiles(pick) {
			item, ok := rt.prepareSelectedDrop(pile, at, winner.Name, now)
			if !ok {
				continue
			}
			item.OwnerJID = ownerJID
			if reward.Reservation > 0 {
				item.OwnerUntil, item.OwnerExclusive = now.Add(reward.Reservation), true
			}
			planned = append(planned, item)
		}
	}
	return planned
}

/*
================
treasurePiles

One chest pick as the stacks it lands in: the pick itself while it fits
its item's stack, else full stacks and the remainder. An unknown item
is left whole for prepareSelectedDrop to refuse.
================
*/
func (rt *Runtime) treasurePiles(pick loot.DropItem) []loot.DropItem {
	stack := rt.treasureStack(pick.Codename)
	if stack == 0 || int(pick.Count) <= stack {
		return []loot.DropItem{pick}
	}
	var piles []loot.DropItem
	for left := int(pick.Count); left > 0; left -= stack {
		pile := pick
		pile.Count = uint16(min(left, stack))
		piles = append(piles, pile)
	}
	return piles
}

/*
================
treasureStack

The item's stack, at least 1; 0 for an item the references lack.
================
*/
func (rt *Runtime) treasureStack(codename string) int {
	items := rt.deps.ItemReferences()
	if items == nil {
		return 0
	}
	ref, ok := items.ItemRefByCodename(codename)
	if !ok || ref == nil {
		return 0
	}
	return max(int(ref.NativeFields.Get("maxStack")), 1)
}

/*
================
CheckTreasureItem

Refuses a reward no chest could pay: an unknown item, a quantity over
the stacks one pick may land (TreasurePilesMax), one the shard's drop
rules refuse (elixirs, alchemy materials, degree 10 and above, shop-only
goods, the Sun rule), or one nobody may pick up (groundItemPickable: the
Gacha Card only while SRO_UNIQUE_POP_TICKET runs), so the event's table
is checked against the same rules its drops meet.
================
*/
func (rt *Runtime) CheckTreasureItem(codename string, quantity int) error {
	items := rt.deps.ItemReferences()
	if items == nil {
		return errors.New("no item references")
	}
	ref, ok := items.ItemRefByCodename(codename)
	if !ok || ref == nil {
		return errors.New("no such item")
	}
	if stack := max(int(ref.NativeFields.Get("maxStack")), 1); quantity > stack*TreasurePilesMax {
		return fmt.Errorf("quantity %d is over %d stacks of %d", quantity, TreasurePilesMax, stack)
	}
	if rt.dropRefused(ref, loot.DropItem{Codename: codename, Count: uint16(quantity)}) {
		return errors.New("this shard's drop rules refuse it")
	}
	if !rt.groundItemPickable(grounditem.Item{Codename: codename}) {
		return errors.New("nobody may pick it up on this shard")
	}
	return nil
}
