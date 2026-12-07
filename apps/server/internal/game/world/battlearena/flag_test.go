/*
===========================================================================

flag_test.go - the Flag rule's poles, carriers and score

Port-only (#3910 slice 5): the rule state alone (flag.go). The match
owner's frames are action/battlearena_flag_test.go's.

===========================================================================
*/
package battlearena

import "testing"

const (
	flagRed  = PoleOwnerRed
	flagBlue = PoleOwnerBlue
)

/*
================
smallFlagField

The 8-player world's field: the white centre pole flying, the red and
blue poles empty, in the table's order.
================
*/
func smallFlagField(t *testing.T) (*FlagField, int, int, int) {
	t.Helper()
	world, ok := WorldFor(RuleFlag, SizeSmall)
	if !ok {
		t.Fatal("no small Flag world")
	}
	field := NewFlagField(PolesFor(world))
	white, red, blue := -1, -1, -1
	for index, pole := range field.Poles {
		switch pole.Spot.Owner {
		case PoleOwnerNeutral:
			white = index
		case PoleOwnerRed:
			red = index
		case PoleOwnerBlue:
			blue = index
		}
	}
	if white < 0 || red < 0 || blue < 0 {
		t.Fatalf("small Flag world poles = %+v, want one white, red and blue", field.Poles)
	}
	return field, white, red, blue
}

/*
================
TestFlagWorldsStandTheirPoleSets

One, three and nine sets per world: every white pole flies, every
side's pole stands empty, and each pole names its reference row.
================
*/
func TestFlagWorldsStandTheirPoleSets(t *testing.T) {
	want := map[int]int{SizeSmall: 1, SizeMedium: 3, SizeLarge: 9}
	for size, sets := range want {
		world, ok := WorldFor(RuleFlag, size)
		if !ok {
			t.Fatalf("size %d: no Flag world", size)
		}
		counts := map[int]int{}
		for _, pole := range PolesFor(world) {
			counts[pole.Owner]++
			if pole.Flying != (pole.Owner == PoleOwnerNeutral) {
				t.Fatalf("%s: owner %d flying=%v at the opening", world.CodeName, pole.Owner, pole.Flying)
			}
			if codename := PoleCodename(pole.Owner, pole.Flying); codename == "" {
				t.Fatalf("%s: owner %d has no pole kind", world.CodeName, pole.Owner)
			}
		}
		for _, owner := range []int{PoleOwnerRed, PoleOwnerBlue, PoleOwnerNeutral} {
			if counts[owner] != sets {
				t.Fatalf("%s: %d poles of owner %d, want %d", world.CodeName, counts[owner], owner, sets)
			}
		}
	}
}

/*
================
TestTakeAndPlaceRunFiveSeconds

Red takes the centre flag, carries it to the red pole and places it:
the pole flies and red leads by a flag. Each action is due at five
seconds (the reference server's 0x1388 ms), not before.
================
*/
func TestTakeAndPlaceRunFiveSeconds(t *testing.T) {
	const fiveSeconds = 5000
	field, white, red, _ := smallFlagField(t)
	const actor int64 = 7
	if refusal, begun := field.TouchPole(actor, flagRed, white, true, 0); refusal != 0 || begun != TouchBegun {
		t.Fatalf("take: refusal %#x begun %v", refusal, begun)
	}
	if due := field.Due(fiveSeconds - 1); len(due) != 0 {
		t.Fatal("the take finished before its five seconds")
	}
	if due := field.Due(fiveSeconds); len(due) != 1 {
		t.Fatal("the take was not due at five seconds")
	}
	if _, ok, _ := field.Complete(white, FlagActionMs); !ok || !field.Carrying(actor) || field.Poles[white].Flying {
		t.Fatal("the finished take made no carrier or left the centre flying")
	}
	if refusal, begun := field.TouchPole(actor, flagRed, red, true, FlagActionMs); refusal != 0 || begun != TouchBegun {
		t.Fatalf("place: refusal %#x begun %v", refusal, begun)
	}
	if _, ok, _ := field.Complete(red, 2*FlagActionMs); !ok || field.Carrying(actor) || !field.Poles[red].Flying {
		t.Fatal("the finished placement left the carry or the red pole empty")
	}
	if totals := field.Totals(); totals != [2]int{FlagPoints, 0} {
		t.Fatalf("totals = %v, want red ahead by one flag", totals)
	}
	if Verdict(field.Totals()) != OutcomeSideA {
		t.Fatal("red's flag does not win the verdict")
	}
}

/*
================
TestPoleTouchesTheRuleRefuses

A side never takes its own pole's flag; a second actor on a busy pole
hears 0x85 (taking) or 0x86 (placing); a carrier takes no second flag;
placing needs the carry and the actor's own empty pole.
================
*/
func TestPoleTouchesTheRuleRefuses(t *testing.T) {
	field, white, red, blue := smallFlagField(t)
	const first, second, third int64 = 1, 2, 3
	field.TouchPole(first, flagRed, white, true, 0)
	if refusal, begun := field.TouchPole(second, flagBlue, white, true, 0); refusal != RefuseTakeBusy || begun != TouchNothing {
		t.Fatalf("busy take: refusal %#x begun %v, want 0x85", refusal, begun)
	}
	field.Complete(white, FlagActionMs)
	if refusal, begun := field.TouchPole(first, flagRed, blue, true, FlagActionMs); refusal != 0 || begun != TouchNothing {
		t.Fatal("an empty enemy pole answered a touch")
	}
	if refusal, begun := field.TouchPole(second, flagBlue, red, true, FlagActionMs); refusal != 0 || begun != TouchNothing {
		t.Fatal("a placement began without a carry")
	}
	field.TouchPole(first, flagRed, red, true, FlagActionMs)
	field.carriers[third] = FlagActionMs // a second red carrier reaching the same pole
	if refusal, begun := field.TouchPole(third, flagRed, red, true, FlagActionMs); refusal != RefusePlaceBusy || begun != TouchNothing {
		t.Fatalf("busy placement: refusal %#x begun %v, want 0x86", refusal, begun)
	}
	field.Complete(red, 2*FlagActionMs)
	if refusal, _ := field.TouchPole(second, flagBlue, red, true, 2*FlagActionMs); refusal != 0 {
		t.Fatal("blue's take of red's flying pole was refused")
	}
	if refusal, begun := field.TouchPole(first, flagRed, red, true, 2*FlagActionMs); refusal != 0 || begun != TouchNothing {
		t.Fatal("red took its own pole's flag")
	}
	if refusal, begun := field.TouchPole(third, flagRed, white, true, 2*FlagActionMs); refusal != 0 || begun != TouchNothing {
		t.Fatal("the emptied centre answered a touch")
	}
	field.Poles[white].Flying = true
	if refusal, begun := field.TouchPole(third, flagRed, white, true, 2*FlagActionMs); refusal != RefuseAlreadyCarry || begun != TouchNothing {
		t.Fatalf("a carrier's take: refusal %#x begun %v, want 0x89", refusal, begun)
	}
}

/*
================
TestDropsAndGroundFlags

A carrier past sixty seconds drops; the ground flag is taken at once,
except over a clipped walk or by a carrier. A cancelled take frees its
pole and changes nothing.
================
*/
func TestDropsAndGroundFlags(t *testing.T) {
	field, white, _, _ := smallFlagField(t)
	const carrier, other int64 = 1, 2
	field.TouchPole(carrier, flagRed, white, true, 0)
	field.Complete(white, FlagActionMs)
	if over := field.Overdue(FlagActionMs + FlagCarryMs); len(over) != 0 {
		t.Fatal("the carry dropped at exactly sixty seconds")
	}
	if over := field.Overdue(FlagActionMs + FlagCarryMs + 1); len(over) != 1 || over[0] != carrier {
		t.Fatalf("overdue = %v, want the carrier", over)
	}
	ground := field.Drop(carrier, 31194, 10, 0, 20)
	if ground < 0 || field.Carrying(carrier) || !field.Grounds[ground].Live {
		t.Fatal("the drop left the carry or no ground flag")
	}
	if field.Drop(carrier, 31194, 0, 0, 0) != -1 {
		t.Fatal("a second drop from a non-carrier made a flag")
	}
	if refusal, taken := field.TouchGround(other, ground, true, true, 0); refusal != RefuseSafeZone || taken != TouchNothing {
		t.Fatalf("clipped walk: refusal %#x taken %v, want 0x87", refusal, taken)
	}
	if refusal, taken := field.TouchGround(other, ground, false, true, 0); refusal != 0 || taken != TouchTaken || !field.Carrying(other) {
		t.Fatal("the ground flag was not taken at once")
	}
	if refusal, taken := field.TouchGround(carrier, ground, false, true, 0); refusal != 0 || taken != TouchNothing {
		t.Fatal("a taken ground flag answered again")
	}

	field2, white2, _, _ := smallFlagField(t)
	field2.TouchPole(carrier, flagRed, white2, true, 0)
	field2.Cancel(carrier)
	if field2.Poles[white2].Busy != 0 || !field2.Poles[white2].Flying || len(field2.Due(FlagActionMs)) != 0 {
		t.Fatal("a cancelled take left its pole busy or emptied")
	}
}

/*
================
TestKillsScoreForTheOtherSide

Every death scores one kill for the other side; a flag outweighs any
handful of kills; equal scores draw.
================
*/
func TestKillsScoreForTheOtherSide(t *testing.T) {
	field, _, red, _ := smallFlagField(t)
	field.Death(flagRed)
	field.Death(flagRed)
	field.Death(flagBlue)
	if field.Kills != [2]int{1, 2} {
		t.Fatalf("kills = %v, want red 1 blue 2", field.Kills)
	}
	if Verdict(field.Totals()) != OutcomeSideB {
		t.Fatal("blue's extra kill does not win")
	}
	field.Poles[red].Flying = true
	if field.Totals() != [2]int{FlagPoints + 1, 2} || Verdict(field.Totals()) != OutcomeSideA {
		t.Fatalf("totals = %v, want red's flag ahead", field.Totals())
	}
	draw := NewFlagField(nil)
	if Verdict(draw.Totals()) != OutcomeDraw {
		t.Fatal("an empty field does not draw")
	}
}

/*
================
TestCarrierAtAnyFlyingPoleHearsAlreadyCarrying

A carrier touching a flying pole hears 0x89 first, even at their own
side's pole, which a side never takes from.
================
*/
func TestCarrierAtAnyFlyingPoleHearsAlreadyCarrying(t *testing.T) {
	field, white, red, _ := smallFlagField(t)
	const actor int64 = 7
	field.TouchPole(actor, flagRed, white, true, 0)
	field.Complete(white, FlagActionMs)
	field.TouchPole(actor, flagRed, red, true, FlagActionMs)
	field.Complete(red, 2*FlagActionMs)
	// Red's pole flies now; a second red carrier comes by.
	const second int64 = 8
	if !field.Poles[red].Flying {
		t.Fatal("setup: red's pole is not flying")
	}
	field.carriers[second] = 2 * FlagActionMs // carrying since now
	if refusal, begun := field.TouchPole(second, flagRed, red, true, 2*FlagActionMs); refusal != RefuseAlreadyCarry || begun != TouchNothing {
		t.Fatalf("a carrier at their own flying pole: refusal %#x begun %v, want 0x89", refusal, begun)
	}
}

/*
================
mediumWhitePoles

The 16-player world's field and two of its white centre poles.
================
*/
func mediumWhitePoles(t *testing.T) (*FlagField, int, int) {
	t.Helper()
	world, ok := WorldFor(RuleFlag, SizeMedium)
	if !ok {
		t.Fatal("no medium Flag world")
	}
	field := NewFlagField(PolesFor(world))
	var whites []int
	for index, pole := range field.Poles {
		if pole.Spot.Owner == PoleOwnerNeutral {
			whites = append(whites, index)
		}
	}
	if len(whites) < 2 {
		t.Fatalf("medium Flag world has %d white poles, want at least two", len(whites))
	}
	return field, whites[0], whites[1]
}

/*
================
TestOutOfReachTouchApproaches

Out of reach, a touch that passes every refusal walks its toucher
toward the object (TouchApproach) and begins nothing; a refusal still
answers instead, and a touch the rule ignores walks no one.
================
*/
func TestOutOfReachTouchApproaches(t *testing.T) {
	field, white, red, _ := smallFlagField(t)
	const actor, other int64 = 1, 2
	if refusal, result := field.TouchPole(actor, flagRed, white, false, 0); refusal != 0 || result != TouchApproach {
		t.Fatalf("a free pole out of reach: refusal %#x result %v, want an approach", refusal, result)
	}
	if field.Poles[white].Busy != 0 {
		t.Fatal("an out-of-reach touch began a take")
	}
	if refusal, result := field.TouchPole(actor, flagRed, red, false, 0); refusal != 0 || result != TouchNothing {
		t.Fatalf("an empty pole without a carry out of reach: refusal %#x result %v, want nothing", refusal, result)
	}
	field.TouchPole(actor, flagRed, white, true, 0)
	if refusal, result := field.TouchPole(other, flagBlue, white, false, 0); refusal != RefuseTakeBusy || result != TouchNothing {
		t.Fatalf("a busy pole out of reach: refusal %#x result %v, want 0x85 and no approach", refusal, result)
	}
	field.Grounds = append(field.Grounds, GroundFlag{Live: true})
	if refusal, result := field.TouchGround(other, 0, false, false, 0); refusal != 0 || result != TouchApproach || field.Carrying(other) {
		t.Fatalf("a ground flag out of reach: refusal %#x result %v, want an approach", refusal, result)
	}
	if refusal, result := field.TouchGround(other, 0, true, false, 0); refusal != RefuseSafeZone || result != TouchNothing {
		t.Fatalf("a clipped walk out of reach: refusal %#x result %v, want 0x87", refusal, result)
	}
}

/*
================
TestOneActorRunsActionsOnSeveralPoles

The reference server keeps a take in its pole's record and its start
asks nothing of the actor's other actions: one actor begins takes on
two flying poles, both finish and both poles empty. The second take
leaves the carry the first began as it was.
================
*/
func TestOneActorRunsActionsOnSeveralPoles(t *testing.T) {
	field, first, second := mediumWhitePoles(t)
	const actor int64 = 7
	field.TouchPole(actor, flagRed, first, true, 0)
	if refusal, result := field.TouchPole(actor, flagRed, second, true, 100); refusal != 0 || result != TouchBegun {
		t.Fatalf("a second take by the same actor: refusal %#x result %v, want begun", refusal, result)
	}
	if due := field.Due(FlagActionMs + 100); len(due) != 2 {
		t.Fatalf("due poles = %v, want both", due)
	}
	if _, ok, announced := field.Complete(first, FlagActionMs); !ok || !announced {
		t.Fatal("the first take did not finish")
	}
	if _, ok, announced := field.Complete(second, FlagActionMs+100); !ok || !announced {
		t.Fatal("the second take did not finish while its actor carried")
	}
	if field.Poles[first].Flying || field.Poles[second].Flying || !field.Carrying(actor) {
		t.Fatal("the two takes did not empty both poles")
	}
	if over := field.Overdue(FlagActionMs + FlagCarryMs + 1); len(over) != 1 {
		t.Fatal("the second take restarted the first one's carry")
	}
}

/*
================
TestCancelEndsTheFirstActionOnly

A death or a leave ends the first action its actor runs and stops: a
second one runs on and finishes.
================
*/
func TestCancelEndsTheFirstActionOnly(t *testing.T) {
	field, first, second := mediumWhitePoles(t)
	const actor int64 = 7
	field.TouchPole(actor, flagRed, first, true, 0)
	field.TouchPole(actor, flagRed, second, true, 0)
	field.Cancel(actor)
	if field.Poles[first].Busy != 0 || field.Poles[second].Busy != actor {
		t.Fatalf("after one cancel: busy %d and %d, want only the first freed",
			field.Poles[first].Busy, field.Poles[second].Busy)
	}
	if due := field.Due(FlagActionMs); len(due) != 1 || due[0] != second {
		t.Fatalf("due poles = %v, want the second", due)
	}
}

/*
================
TestPlacementWithoutACarryStillFillsThePole

The reference server changes a finished action's pole whatever else
holds: a placement whose actor no longer carries (their flag went into
another pole first) fills its pole all the same, unannounced.
================
*/
func TestPlacementWithoutACarryStillFillsThePole(t *testing.T) {
	field, _, red, _ := smallFlagField(t)
	const actor int64 = 7
	field.carriers[actor] = 0
	field.TouchPole(actor, flagRed, red, true, 0)
	delete(field.carriers, actor) // placed elsewhere meanwhile
	if _, ok, announced := field.Complete(red, FlagActionMs); !ok || announced || !field.Poles[red].Flying {
		t.Fatalf("a placement without a carry: ok %v announced %v flying %v, want filled unannounced",
			ok, announced, field.Poles[red].Flying)
	}
}

/*
================
TestVerdictClearEndsOnlyTheFirstAction

The verdict's clear frees the first pole with an action running and
names its actor; a take on a later pole keeps running, holds its pole
against a second actor (0x85) and its actor busy, and a second clear
takes it next.
================
*/
func TestVerdictClearEndsOnlyTheFirstAction(t *testing.T) {
	field, first, second := mediumWhitePoles(t)
	const firstActor, secondActor, third int64 = 31, 32, 33
	field.TouchPole(firstActor, flagRed, first, true, 0)
	field.TouchPole(secondActor, flagBlue, second, true, 0)
	if actor, ok := field.CancelFirst(); !ok || actor != firstActor {
		t.Fatalf("the clear named %d (%v), want the first pole's actor %d", actor, ok, firstActor)
	}
	if field.Acting(firstActor) || field.Poles[first].Busy != 0 {
		t.Fatal("the first pole's action survived the clear")
	}
	if !field.Acting(secondActor) {
		t.Fatal("the clear ended the later pole's action too")
	}
	if refusal, begun := field.TouchPole(third, flagRed, second, true, 0); refusal != RefuseTakeBusy || begun != TouchNothing {
		t.Fatalf("the held pole answered %#x %v, want 0x85", refusal, begun)
	}
	if actor, ok := field.CancelFirst(); !ok || actor != secondActor {
		t.Fatalf("the second clear named %d (%v), want %d", actor, ok, secondActor)
	}
	if _, ok := field.CancelFirst(); ok {
		t.Fatal("a clear with nothing running named an actor")
	}
}

/*
================
TestFlagBusyCountIsThePlayers

The busy count lives on the player, not the pole: a take that ends
leaves it raised until it settles; a clear lowers it by one even with
no action to end, never below zero; a placement's end lowers it; and a
new player object (ResetBusy) starts at zero.
================
*/
func TestFlagBusyCountIsThePlayers(t *testing.T) {
	field, white, red, _ := smallFlagField(t)
	const actor int64 = 41
	field.TouchPole(actor, flagRed, white, true, 0)
	if _, ok, _ := field.Complete(white, FlagActionMs); !ok {
		t.Fatal("the take did not complete")
	}
	if !field.Acting(actor) {
		t.Fatal("the take's end lowered the count before the take settled")
	}
	field.TakeSettled(actor)
	if field.Acting(actor) {
		t.Fatal("a settled take left its actor busy")
	}
	field.Cancel(actor)
	field.TouchPole(actor, flagRed, red, true, 0)
	if !field.Acting(actor) {
		t.Fatal("a clear below zero kept the next start from raising the count")
	}
	field.Complete(red, 2*FlagActionMs)
	if field.Acting(actor) {
		t.Fatal("the placement's end left its actor busy")
	}
	field.Poles[white].Flying = true
	if _, begun := field.TouchPole(actor, flagRed, white, true, 0); begun != TouchBegun {
		t.Fatal("the second take did not begin")
	}
	field.Cancel(actor)
	if field.Acting(actor) || field.Poles[white].Busy != 0 {
		t.Fatal("the clear did not end the action and lower the count")
	}
	field.TouchPole(actor, flagRed, white, true, 0)
	field.ResetBusy(actor)
	if field.Acting(actor) {
		t.Fatal("a new player object kept the old count")
	}
}
