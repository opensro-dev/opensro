/*
===========================================================================

arena_play.go - an arena bot's part inside a match

Once the shard moves the bot into its match: where it stands and which
side it fights for, fighting players and monsters, revival at its camp
and on entry, and the Flag game's takes and placements at the poles.
The bot's lifecycle, wire and walking are arena_bot.go's.

===========================================================================
*/
package main

import (
	"context"
	"fmt"
	"math"
	"slices"
	"strings"
	"time"

	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/battlearena"
)

/*
================
arenaBot.placeInMatch

Waits for the move into the match, places the bot and reads its side
from the nearest gate of the rule's worlds.
================
*/
func (b *arenaBot) placeInMatch(ctx context.Context, rule uint8) error {
	if err := waitSignal(ctx, b.ready, returnTimeout); err != nil {
		return fmt.Errorf("no re-entry into the match: %w", err)
	}
	if err := b.probePosition(ctx); err != nil {
		return err
	}
	world, side, ok := sideOf(b.selfPos(), int(rule))
	if !ok {
		return fmt.Errorf("arrived at %+v, near no gate of a rule-%d world", b.selfPos(), rule)
	}
	b.report.World, b.report.Side = world.CodeName, &side
	b.arena = world
	b.poleFlying = b.poleFlying[:0]
	for _, pole := range battlearena.PolesFor(world) {
		b.poleFlying = append(b.poleFlying, pole.Flying)
	}
	return nil
}

/*
================
nearestPolePlace

The nearest place a pole of one of these owners stands in the match's
world, of the shape wanted as the bot knows it (flying, a flag to take;
empty, a place to plant one), seen or not. A side's pole stands empty
at the start and only the white centre pole flies (flag.go), so a bot
that headed for the nearest pole of any shape walked to the other
side's empty pole and found nothing to take there.
================
*/
func nearestPolePlace(poles []battlearena.PoleSpot, flying []bool, from botPos, owners []int, wantFlying bool) (botPos, bool) {
	best, found := botPos{}, false
	for index, pole := range poles {
		if !slices.Contains(owners, pole.Owner) || index >= len(flying) || flying[index] != wantFlying {
			continue
		}
		spot := polePlace(pole)
		if !found || from.distance(spot) < from.distance(best) {
			best, found = spot, true
		}
	}
	return best, found
}

/*
================
notePoleShapes

What the bot sees standing at each pole place: a pole object of the
place's owner within flagReach of it gives the place's shape.
================
*/
func notePoleShapes(poles []battlearena.PoleSpot, flying []bool, seen []botObject) {
	for _, object := range seen {
		for owner := range battlearena.PoleOwnerNeutral + 1 {
			for _, shape := range []bool{false, true} {
				if object.Codename != battlearena.PoleCodename(owner, shape) {
					continue
				}
				for index, pole := range poles {
					if pole.Owner == owner && index < len(flying) && object.Pos.distance(polePlace(pole)) <= flagReach {
						flying[index] = shape
					}
				}
			}
		}
	}
}

/*
================
polePlace
================
*/
func polePlace(pole battlearena.PoleSpot) botPos {
	return botPos{Region: pole.RegionID, X: pole.X, Y: pole.Y, Z: pole.Z}
}

/*
================
sideOf

The rule's world whose gate is nearest the place, and that gate's
side (gate A is side 0).
================
*/
func sideOf(pos botPos, rule int) (battlearena.World, int, bool) {
	best, bestSide, bestDistance := battlearena.World{}, -1, math.Inf(1)
	for _, world := range battlearena.Worlds {
		if world.Rule != rule {
			continue
		}
		for side, gate := range world.Gates {
			distance := pos.distance(botPos{Region: gate.RegionID, X: gate.X, Y: gate.Y, Z: gate.Z})
			if distance < bestDistance {
				best, bestSide, bestDistance = world, side, distance
			}
		}
	}
	return best, bestSide, bestSide >= 0 && !math.IsInf(bestDistance, 0)
}

/*
================
arenaBot.play

Plays until the match ends, reviving when dead.
================
*/
func (b *arenaBot) play(ctx context.Context, rule uint8, skill uint32) {
	ended := func(e arenaEvent) bool { return e.Kind == "end" || e.Kind == "result" }
	start := b.eventCount()
	for ctx.Err() == nil && !b.hasEvent(start, ended) {
		if _, _, dead := b.world.self(); dead {
			b.revive(ctx)
			continue
		}
		if int(rule) == battlearena.RuleFlag {
			b.playFlag(ctx, skill)
		} else {
			b.fight(ctx, skill, true)
		}
	}
}

/*
================
arenaBot.revive

Waits out the arena's own revival; if the bot is still down, asks for
it (0x32DC at the appointed point), then places itself again.
================
*/
func (b *arenaBot) revive(ctx context.Context) {
	b.mu.Lock()
	b.report.Deaths++
	b.mu.Unlock()
	select {
	case <-ctx.Done():
		return
	case <-time.After(reviveGrace):
	}
	if _, _, dead := b.world.self(); dead {
		_ = b.send(wire.OpLocalRebirthRequest, encodeRebirth())
		if waitSignal(ctx, b.ready, arrivalTimeout) == nil {
			_ = b.probePosition(ctx)
		}
	}
}

/*
================
arenaBot.reviveOnEntry

A character that logged out dead enters dead: an arena fighter who
fell in the match's last seconds is carried home fallen (the match's
end revives nobody, as the reference server's Capture the Flag ends),
and a fallen character moves nowhere. The bot asks for the ordinary
rebirth at the appointed point, as a player answers the rebirth
window, waits for the revival, and places itself again.
================
*/
func (b *arenaBot) reviveOnEntry(ctx context.Context) error {
	if _, _, dead := b.world.self(); !dead {
		return nil
	}
	b.note("entered fallen: asking for the rebirth at the appointed point")
	drain(b.ready)
	if err := b.send(wire.OpLocalRebirthRequest, encodeRebirth()); err != nil {
		return err
	}
	deadline := time.Now().Add(answerTimeout)
	for {
		if _, _, dead := b.world.self(); !dead {
			break
		}
		select {
		case <-b.ready:
			// A revival that moves the bot re-enters it alive.
			b.world.applyLife(0, false)
		default:
		}
		if time.Now().After(deadline) {
			return fmt.Errorf("no revival after the rebirth request")
		}
		if err := pause(ctx, 100*time.Millisecond); err != nil {
			return err
		}
	}
	return b.probePosition(ctx)
}

/*
================
arenaBot.fight

One engagement: the nearest arena monster or enemy player (monsters
only when the rule scores them), attacked until it falls or leaves.
Before each attack a target beyond attackWalkReach is walked to along
the planner's route.
================
*/
func (b *arenaBot) fight(ctx context.Context, skill uint32, monsters bool) {
	side := -1
	if b.report.Side != nil {
		side = *b.report.Side
	}
	target := b.world.nearest(b.selfPos(), func(o *botObject) bool {
		if o.Kind == refKindMonster {
			return monsters
		}
		return o.Kind == refKindPlayer && o.Team != nil && side >= 0 && int(*o.Team) != side
	})
	if target == nil || skill == 0 {
		select {
		case <-ctx.Done():
		case <-time.After(attackRepeat):
		}
		return
	}
	deadline := time.Now().Add(walkLegCap)
	for ctx.Err() == nil && time.Now().Before(deadline) {
		if _, _, dead := b.world.self(); dead {
			return
		}
		current := b.world.byCodename(target.Codename)
		alive := false
		var at botPos
		for _, object := range current {
			if object.Gid == target.Gid {
				alive, at = true, object.Pos
			}
		}
		if !alive {
			return
		}
		if b.selfPos().distance(at) > attackWalkReach {
			if err := b.walkTo(ctx, at, attackWalkReach); err != nil {
				return
			}
		}
		if err := b.send(wire.OpTargetInteract, encodeAttack(skill, target.Gid)); err != nil {
			return
		}
		b.mu.Lock()
		b.report.Attacks++
		b.mu.Unlock()
		select {
		case <-ctx.Done():
		case <-time.After(attackRepeat):
		}
	}
}

/*
================
arenaBot.playFlag

One Flag move: carrying, it heads for its own side's empty pole;
otherwise for a dropped flag or a pole it may take from; with
nothing to do it fights.
================
*/
func (b *arenaBot) playFlag(ctx context.Context, skill uint32) {
	if b.report.Side == nil {
		b.fight(ctx, skill, false)
		return
	}
	side := *b.report.Side
	ownEmpty := battlearena.PoleCodename(side, false)
	var takeable []string
	var takeOwners []int
	for owner := range battlearena.PoleOwnerNeutral + 1 {
		if owner == side {
			continue
		}
		if codename := battlearena.PoleCodename(owner, true); codename != "" {
			takeable = append(takeable, codename)
			takeOwners = append(takeOwners, owner)
		}
	}
	name := b.report.Character
	b.mu.Lock()
	carrying := b.report.FlagsTaken > b.report.FlagsPlaced && !b.droppedSinceTake()
	b.mu.Unlock()
	from := b.selfPos()
	var target *botObject
	if carrying {
		target = b.world.nearest(from, func(o *botObject) bool { return o.Codename == ownEmpty })
	} else {
		target = b.world.nearest(from, func(o *botObject) bool { return o.Codename == battlearena.GroundFlagCodename })
		if target == nil {
			target = b.world.nearest(from, func(o *botObject) bool {
				for _, codename := range takeable {
					if o.Codename == codename {
						return true
					}
				}
				return false
			})
		}
	}
	if target == nil {
		// A pole is spawned in sight range only, as any NPC: head for the
		// nearest place one the bot wants stands, and look again there.
		owners, wantFlying := takeOwners, true
		if carrying {
			owners, wantFlying = []int{side}, false
		}
		poles := battlearena.PolesFor(b.arena)
		notePoleShapes(poles, b.poleFlying, b.world.byCodename(battlearena.FlagKindCodenames()...))
		if spot, ok := nearestPolePlace(poles, b.poleFlying, from, owners, wantFlying); ok && from.distance(spot) > flagReach {
			// A walk the planner has no route for returns at once: one that
			// brought the bot no closer fights instead, which paces the loop.
			before := from.distance(spot)
			err := b.walkTo(ctx, spot, flagReach)
			if err == nil && b.selfPos().distance(spot) < before-flagReach {
				return
			}
			b.noteStuck("the walk to the pole place %+v from %+v ended at %+v (%v)", spot, from, b.selfPos(), err)
		} else if ok {
			b.noteStuck("at the pole place %+v no pole is in sight (%d objects in sight)", spot, b.world.count())
		}
		b.fight(ctx, skill, false)
		return
	}
	if err := b.walkTo(ctx, target.Pos, flagReach); err != nil {
		return
	}
	mark := b.eventCount()
	if _, err := b.selectObject(ctx, target.Gid); err != nil {
		b.note("flag select %s: %v", target.Codename, err)
	}
	finished := func(e arenaEvent) bool {
		return (e.Kind == "flag-taken-ours" || e.Kind == "flag-placed") && e.Name == name
	}
	refused := func(e arenaEvent) bool {
		return strings.HasPrefix(e.Kind, "flag-") && (e.Kind == "flag-take-busy" || e.Kind == "flag-place-busy" ||
			e.Kind == "flag-safe-zone" || e.Kind == "flag-already-carrying")
	}
	deadline := time.Now().Add(flagHoldTime)
	for ctx.Err() == nil && time.Now().Before(deadline) && !b.hasEvent(mark, finished) && !b.hasEvent(mark, refused) {
		select {
		case <-ctx.Done():
		case <-b.changed:
		case <-time.After(500 * time.Millisecond):
		}
	}
	// A refusal (another fighter is taking it) leaves the pole busy for
	// the take's whole cast: asking again at once only floods refusals.
	if b.hasEvent(mark, refused) {
		select {
		case <-ctx.Done():
		case <-time.After(flagRetryPause):
		}
	}
}

/*
================
arenaBot.droppedSinceTake

Whether a drop came after the bot's last take (the caller holds mu).
================
*/
func (b *arenaBot) droppedSinceTake() bool {
	name := b.report.Character
	for index := len(b.events) - 1; index >= 0; index-- {
		event := b.events[index]
		if event.Kind == "flag-taken-ours" && event.Name == name {
			return false
		}
		if event.Kind == "flag-dropped" {
			return true
		}
	}
	return false
}
