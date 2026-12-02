/*
===========================================================================

flag.go - the Battle Arena Flag rule: poles, carriers and the score

Port-only, not native to v1.150 (#3910 slice 5). The later client's
Capture the Flag arenas (worlds 45-47) stand poles from the reference
database's world NPC rows (data/flag_poles.tsv, written beside the
Score spots by scripts/build/import_battle_arena_spawns.py; the v1.188
and ISRO-R backups hold the same 39 rows): per 8/16/32 world one,
three or nine sets of a white centre pole flying a flag, an empty red
pole and an empty blue pole. The reference server's Flag rule, read
from its binary:

  - Every pole is a side's (red 0, blue 1) or neutral (white), and
    flies a flag or stands empty; its codename names both (FLAP_ for a
    flying pole).
  - A participant takes a flying pole's flag unless it is their own
    side's pole; the take, like a placement, runs five seconds; while
    one runs on a pole, a second actor hears "someone else is taking"
    (0x85) or "placing" (0x86). A carrier touching any flying pole,
    their own side's too, hears that they already carry one (0x89).
  - A carrier places the flag in their own side's empty pole, which
    then flies; every participant hears who placed it for which side.
  - A taken flag makes its taker the carrier: their side hears the
    taker's name, the other side that their flag was taken. A carrier
    cannot attack or use skills (the later client's
    UIIT_MGS_ARENA_FLAG_OWNER_CANT_USE_SKILL).
  - A carrier who dies, leaves, or carries for more than sixty seconds
    drops the flag where they stand: a ground flag any participant may
    take at once, unless the region manager's movement query from the
    flag to the taker comes back clipped (0x87, the later client's
    "safe zone" notice): a wall or a one-way edge stands between them.
  - Every death of a participant scores one kill for the other side.
  - A side's score is its flying poles times 1000 plus its kills (the
    later client's "One flag is 1000 Points. One Player Kill is 1
    Point"); the clock's verdict compares the two scores.
  - A touch's last test is reach: ten units plus five of slack, flat,
    in the same world. From farther the toucher is walked to the point
    ten units from the object on the line toward them, and nothing
    begins; the next touch, from there, does.
  - A take or placement lives on its pole, not on its actor: the start
    asks nothing of the actor's other actions, and the end asks only
    that the actor is still there, not where they stand. A death, a
    leave of the arena world and a carry's timeout drop end the first
    action the actor runs; the verdict ends only the first action
    running on any pole (CancelFirst), and the others hold their poles
    and their actors busy, unfinished, until the close; nothing else
    (moving, being hit, a skill) does.
  - The actor is stopped and held busy (Acting): the start stops their
    actions (the walk, the attack or skill command, the conditional
    effects) and raises their busy count; the busy player's moves are
    dropped and their selects and action commands refused, so in
    practice no second touch begins until the first action ends. Each
    end stops them again: a take's or placement's end before it
    finishes, and every clear. The count is the player's, not the
    pole's: a placement's end, a take that engaged the carrier buff
    (TakeSettled) and every clear (a death, a leave, a carry's timeout
    drop, the verdict's first) lower it by one, never below zero; a
    take whose buff failed lowers nothing, so its actor stays busy
    until a clear; the close lowers nothing. Only a new character
    object starts it at zero (ResetBusy: the relog; a teleport out of
    the arena leaves the match).

PORT INFERENCES (recorded): a ground flag is taken on touch with no
channel; an actor's actions are cleared in pole order (Cancel).

This file is the rule's state alone; the match owner
(action/battlearena_flag.go) publishes the poles and frames.

===========================================================================
*/
package battlearena

import (
	_ "embed"
	"fmt"
	"strconv"
	"strings"
)

//go:embed data/flag_poles.tsv
var flagPolesData string

// flagPoleColumns is the pole table's column count.
const flagPoleColumns = 6

// The pole owners: a side's index, or the neutral centre.
const (
	PoleOwnerRed     = 0
	PoleOwnerBlue    = 1
	PoleOwnerNeutral = 2
)

// The Flag rule's numbers.
const (
	// FlagPoints is one flying pole's worth.
	FlagPoints = 1000
	// FlagActionMs is a take's or a placement's length: the reference
	// server arms the action's end at the touch plus 0x1388 ms.
	FlagActionMs int64 = 5 * 1000
	// FlagCarryMs is the longest carry before the flag drops.
	FlagCarryMs int64 = 60 * 1000
)

// The flag kinds (the later client's characterdata 26783-26789, TID
// 1/2/2 NPC rows): each pole in its empty and flying shape, and the
// dropped flag. They are named by codename only: the variant build
// stages the rows (scripts/content/battle_arena_import.py) at identities of its
// own allocation, and the runtime resolves each by codename from the
// loaded tables (simulation.ArenaKinds).
const (
	PoleBlueCodename        = "NPC_BATTLE_ARENA_FLAGWAR_FLAGPOLE_BLUE"
	PoleBlueFlyingCodename  = "NPC_BATTLE_ARENA_FLAGWAR_FLAP_FLAGPOLE_BLUE"
	PoleRedCodename         = "NPC_BATTLE_ARENA_FLAGWAR_FLAGPOLE_RED"
	PoleRedFlyingCodename   = "NPC_BATTLE_ARENA_FLAGWAR_FLAP_FLAGPOLE_RED"
	PoleWhiteCodename       = "NPC_BATTLE_ARENA_FLAGWAR_FLAGPOLE_WHITE"
	PoleWhiteFlyingCodename = "NPC_BATTLE_ARENA_FLAGWAR_FLAP_FLAGPOLE_WHITE"
	GroundFlagCodename      = "NPC_BATTLE_ARENA_FLAGWAR_FLAG"
)

/*
================
poleKind

One pole codename's owner and shape.
================
*/
type poleKind struct {
	codename string
	owner    int
	flying   bool
}

var poleKinds = []poleKind{
	{PoleRedCodename, PoleOwnerRed, false},
	{PoleRedFlyingCodename, PoleOwnerRed, true},
	{PoleBlueCodename, PoleOwnerBlue, false},
	{PoleBlueFlyingCodename, PoleOwnerBlue, true},
	{PoleWhiteCodename, PoleOwnerNeutral, false},
	{PoleWhiteFlyingCodename, PoleOwnerNeutral, true},
}

/*
================
PoleCodename

A pole's codename for its owner and shape; empty for none.
================
*/
func PoleCodename(owner int, flying bool) string {
	for _, kind := range poleKinds {
		if kind.owner == owner && kind.flying == flying {
			return kind.codename
		}
	}
	return ""
}

/*
================
FlagKindCodenames

Every Flag-world object kind: the six pole shapes and the dropped flag.
The roster resolves these by codename at boot and refuses a table that
lacks one (simulation.ArenaKinds).
================
*/
func FlagKindCodenames() []string {
	codes := make([]string, 0, len(poleKinds)+1)
	for _, kind := range poleKinds {
		codes = append(codes, kind.codename)
	}
	return append(codes, GroundFlagCodename)
}

/*
================
PoleSpot

One authored pole: its world, owner, opening shape and place.
================
*/
type PoleSpot struct {
	World    string
	Owner    int
	Flying   bool
	RegionID uint16
	X        float64
	Y        float64
	Z        float64
}

var flagPoles = mustParsePoles(flagPolesData)

/*
================
mustParsePoles
================
*/
func mustParsePoles(data string) []PoleSpot {
	poles, err := parsePoles(data)
	if err != nil {
		panic(err)
	}
	return poles
}

/*
================
parsePoles

The table after its header line; a codename no pole kind names is a
build defect.
================
*/
func parsePoles(data string) ([]PoleSpot, error) {
	lines := strings.Split(strings.TrimSpace(data), "\n")
	var poles []PoleSpot
	for index, line := range lines {
		if index == 0 {
			continue
		}
		cols := strings.Split(line, "\t")
		if len(cols) != flagPoleColumns {
			return nil, fmt.Errorf("flag poles line %d: %d columns", index+1, len(cols))
		}
		var kind *poleKind
		for at := range poleKinds {
			if poleKinds[at].codename == cols[1] {
				kind = &poleKinds[at]
			}
		}
		if kind == nil {
			return nil, fmt.Errorf("flag poles line %d: unknown pole %q", index+1, cols[1])
		}
		numbers := make([]int, flagPoleColumns)
		for at := 2; at < flagPoleColumns; at++ {
			value, err := strconv.Atoi(cols[at])
			if err != nil {
				return nil, fmt.Errorf("flag poles line %d column %d: %w", index+1, at+1, err)
			}
			numbers[at] = value
		}
		poles = append(poles, PoleSpot{
			World: cols[0], Owner: kind.owner, Flying: kind.flying, RegionID: uint16(numbers[2]),
			X: float64(numbers[3]), Y: float64(numbers[4]), Z: float64(numbers[5]),
		})
	}
	return poles, nil
}

/*
================
PolesFor

The poles a world stands, in table order.
================
*/
func PolesFor(world World) []PoleSpot {
	var out []PoleSpot
	for _, pole := range flagPoles {
		if pole.World == world.CodeName {
			out = append(out, pole)
		}
	}
	return out
}

//============================================================================

// The flag actions.
const (
	FlagActionTake  = 1
	FlagActionPlace = 2
)

// The refusals a touch answers (the later client's 0xFF subs; 0 is
// none, and a touch that does nothing answers nothing).
const (
	RefuseTakeBusy  uint8 = 0x85
	RefusePlaceBusy uint8 = 0x86
	// RefuseSafeZone answers a ground-flag touch whose walk from the
	// flag to the taker is clipped (the client's text names a safe zone).
	RefuseSafeZone     uint8 = 0x87
	RefuseAlreadyCarry uint8 = 0x89
)

/*
================
TouchResult

What a touch did past its refusals: nothing, began a take or placement,
took a dropped flag, or found the toucher out of reach, where the
reference server walks them toward the object (the match owner's
battleArenaFlagApproach) and begins nothing.
================
*/
type TouchResult int

const (
	TouchNothing TouchResult = iota
	TouchBegun
	TouchTaken
	TouchApproach
)

/*
================
FlagPole

One pole's state: its spot, whether it flies a flag, and the take or
placement running on it: its actor, kind and due instant. The reference
server keeps the action in the pole's own record, not the actor's, so
an actor may run one on each of several poles at once.
================
*/
type FlagPole struct {
	Spot   PoleSpot
	Flying bool
	Busy   int64
	Kind   int
	DoneMs int64
}

/*
================
GroundFlag

A dropped flag: where it lies and whether it still lies there.
================
*/
type GroundFlag struct {
	RegionID uint16
	X        float64
	Y        float64
	Z        float64
	Live     bool
}

/*
================
FlagAction

A take or placement: its kind, pole and actor.
================
*/
type FlagAction struct {
	Kind  int
	Pole  int
	Actor int64
}

/*
================
FlagField

One Flag match's rule state. Not safe for concurrent use: the match
owner holds its lock around every call.
================
*/
type FlagField struct {
	Poles    []FlagPole
	Grounds  []GroundFlag
	Kills    [2]int
	carriers map[int64]int64
	// busy is each actor's busy count: the reference server's
	// per-player counter, kept on the player, not the pole.
	busy map[int64]int
}

/*
================
NewFlagField
================
*/
func NewFlagField(spots []PoleSpot) *FlagField {
	field := &FlagField{carriers: map[int64]int64{}, busy: map[int64]int{}}
	for _, spot := range spots {
		field.Poles = append(field.Poles, FlagPole{Spot: spot, Flying: spot.Flying})
	}
	return field
}

/*
================
Carrying

Whether an actor carries a flag.
================
*/
func (f *FlagField) Carrying(actor int64) bool {
	_, ok := f.carriers[actor]
	return ok
}

/*
================
Acting

Whether an actor is held busy: their busy count is above zero. The
reference server keeps the count on the player, not on the pole (one
up at a start, one down at a placement's end, a settled take and each
clear), so it can outlive every action of theirs: a take whose buff
failed, and the actions the verdict leaves running, keep it raised.
================
*/
func (f *FlagField) Acting(actor int64) bool {
	return f.busy[actor] > 0
}

/*
================
lowerBusy

One down on an actor's busy count, never below zero, as the reference
server's counter clamps itself.
================
*/
func (f *FlagField) lowerBusy(actor int64) {
	if f.busy[actor] <= 1 {
		delete(f.busy, actor)
		return
	}
	f.busy[actor]--
}

/*
================
TakeSettled

A take that engaged the carrier buff lowers its actor's busy count: the
reference server's take lowers it after the carrier record and the
notices, on the pole's take and the ground take alike (a ground taker's
count is normally already zero). A take whose engage failed returns
before it, so the caller does not call this.
================
*/
func (f *FlagField) TakeSettled(actor int64) {
	f.lowerBusy(actor)
}

/*
================
ResetBusy

An actor's character object is made anew (a relog): the reference
server zeroes the counter only when it takes a player object from its
pool, so the fresh object is not busy, whatever the old one held.
================
*/
func (f *FlagField) ResetBusy(actor int64) {
	delete(f.busy, actor)
}

/*
================
TouchPole

An actor of a side touches a pole. Returns the refusal to answer (0
for none) and what the touch did. The reference server's order: a
carrier at any pole that is not empty hears 0x89, and at an empty pole
goes on only at their own side's; anyone else goes on only at a flying
pole of the other side; then a busy pole answers 0x85 (taking) or 0x86
(placing), the actor's own action on it included; reach comes last, so
an actor out of reach (inReach false) still hears every refusal above
and is walked toward the pole instead (TouchApproach). The start asks
nothing about the actor's actions on other poles: this field lets one
actor run a take or placement on each of several at once, though the
busy hold in front of it (Acting) refuses the busy actor's selects, so
a second touch never arrives while the first action runs.
================
*/
func (f *FlagField) TouchPole(actor int64, side, pole int, inReach bool, nowMs int64) (uint8, TouchResult) {
	if pole < 0 || pole >= len(f.Poles) {
		return 0, TouchNothing
	}
	p := &f.Poles[pole]
	kind := FlagActionPlace
	if p.Flying {
		// The reference server asks about the carried flag first, so a
		// carrier hears 0x89 even at their own side's flying pole.
		if f.Carrying(actor) {
			return RefuseAlreadyCarry, TouchNothing
		}
		if p.Spot.Owner == side {
			return 0, TouchNothing // a side never takes its own pole's flag
		}
		if p.Busy != 0 {
			return RefuseTakeBusy, TouchNothing
		}
		kind = FlagActionTake
	} else {
		if p.Spot.Owner != side || !f.Carrying(actor) {
			return 0, TouchNothing
		}
		if p.Busy != 0 {
			return RefusePlaceBusy, TouchNothing
		}
	}
	if !inReach {
		return 0, TouchApproach
	}
	p.Busy, p.Kind, p.DoneMs = actor, kind, nowMs+FlagActionMs
	f.busy[actor]++
	return 0, TouchBegun
}

/*
================
TouchGround

An actor touches a dropped flag: taken at once unless the actor
carries one already (0x89), the walk from the flag to the actor is
clipped (0x87) or the actor stands out of reach (walked toward it,
TouchApproach), in that order, as the reference server asks: its walk
query runs before its reach test. walkClipped is the match owner's
movement query and inReach its reach test (action/battlearena_flag.go).
Returns the refusal and what the touch did.
================
*/
func (f *FlagField) TouchGround(actor int64, ground int, walkClipped, inReach bool, nowMs int64) (uint8, TouchResult) {
	if ground < 0 || ground >= len(f.Grounds) || !f.Grounds[ground].Live {
		return 0, TouchNothing
	}
	if f.Carrying(actor) {
		return RefuseAlreadyCarry, TouchNothing
	}
	if walkClipped {
		return RefuseSafeZone, TouchNothing
	}
	if !inReach {
		return 0, TouchApproach
	}
	f.Grounds[ground].Live = false
	f.carriers[actor] = nowMs
	return 0, TouchTaken
}

/*
================
Due

The poles whose take or placement has run its five seconds, in pole
order.
================
*/
func (f *FlagField) Due(nowMs int64) []int {
	var due []int
	for index, pole := range f.Poles {
		if pole.Busy != 0 && nowMs >= pole.DoneMs {
			due = append(due, index)
		}
	}
	return due
}

/*
================
Action

The take or placement running on a pole.
================
*/
func (f *FlagField) Action(pole int) (FlagAction, bool) {
	if pole < 0 || pole >= len(f.Poles) || f.Poles[pole].Busy == 0 {
		return FlagAction{}, false
	}
	p := f.Poles[pole]
	return FlagAction{Kind: p.Kind, Pole: pole, Actor: p.Busy}, true
}

/*
================
CancelPole

A pole's action ends unfinished: the pole frees.
================
*/
func (f *FlagField) CancelPole(pole int) {
	if pole >= 0 && pole < len(f.Poles) {
		f.Poles[pole].Busy, f.Poles[pole].Kind, f.Poles[pole].DoneMs = 0, 0, 0
	}
}

/*
================
Cancel

An actor's action ends unfinished: the reference server's clear, run
for a death, a leave and a carry's timeout drop, frees the first pole
the actor runs one on and stops there, so a second action of theirs
runs on. It lowers the actor's busy count by one whether or not it
found an action. PORT INFERENCE: the reference server walks its pole
map in key order; this field takes pole order.
================
*/
func (f *FlagField) Cancel(actor int64) {
	f.lowerBusy(actor)
	for index := range f.Poles {
		if f.Poles[index].Busy == actor {
			f.CancelPole(index)
			return
		}
	}
}

/*
================
CancelFirst

The verdict's clear: the first pole with an action running ends it
unfinished and frees, and the clear stops there. The reference
server's verdict walks the rule's pole records and returns after the
first one with an actor: that actor's busy count goes down and their
actions stop (when the actor is still found), the record is cleared,
and no later record is visited. Every other running action keeps its
pole held (0x85 or 0x86 to a second actor) and its actor busy; none
finishes, as the rule's tick no longer runs from the verdict, and the
close deletes them with the rule. Returns the freed action's actor, for
the caller to stop, and false when no action ran. PORT INFERENCE: pole
order stands for the reference server's record key order, as in
Cancel.
================
*/
func (f *FlagField) CancelFirst() (int64, bool) {
	for index := range f.Poles {
		if actor := f.Poles[index].Busy; actor != 0 {
			f.CancelPole(index)
			f.lowerBusy(actor)
			return actor, true
		}
	}
	return 0, false
}

/*
================
Complete

A pole's action finishes, as the reference server finishes it once its
actor is still found: the pole changes shape whatever else holds, a
take emptying it and a placement filling it. A take makes the actor a
carrier, keeping an earlier carry's start (the carrier record is
inserted only when absent), and its notices go out even then; a
placement ends the carry and is announced only when the actor carried
(otherwise the reference server only records a fault). Returns the
finished action, false for a pole with no action, and whether its
notices are owed.
================
*/
func (f *FlagField) Complete(pole int, nowMs int64) (FlagAction, bool, bool) {
	action, ok := f.Action(pole)
	if !ok {
		return FlagAction{}, false, false
	}
	f.CancelPole(pole)
	p := &f.Poles[pole]
	announced := true
	switch action.Kind {
	case FlagActionTake:
		p.Flying = false
		if !f.Carrying(action.Actor) {
			f.carriers[action.Actor] = nowMs
		}
	case FlagActionPlace:
		// The placement lowers its actor's busy count first, announced
		// or not; a take lowers it only once settled (TakeSettled).
		f.lowerBusy(action.Actor)
		p.Flying = true
		announced = f.Carrying(action.Actor)
		delete(f.carriers, action.Actor)
	}
	return action, true, announced
}

/*
================
Overdue

The carriers who have carried past the carry limit.
================
*/
func (f *FlagField) Overdue(nowMs int64) []int64 {
	var over []int64
	for actor, since := range f.carriers {
		if nowMs-since > FlagCarryMs {
			over = append(over, actor)
		}
	}
	return over
}

/*
================
RevokeTake

A take whose carrier buff could not be engaged did not happen: the
reference server's take returns before it records the carrier, so the
carry this take started (the one stamped sinceMs) ends, and a dropped
flag it took (ground, or -1 for a pole's take) lies again. A pole keeps
the shape the take gave it, as the reference server changes the shape
whatever the take found. Nothing for a carry that is no longer this
take's (dropped or replaced since). Returns whether the take was undone.
================
*/
func (f *FlagField) RevokeTake(actor int64, ground int, sinceMs int64) bool {
	if since, ok := f.carriers[actor]; !ok || since != sinceMs {
		return false
	}
	delete(f.carriers, actor)
	if ground >= 0 && ground < len(f.Grounds) {
		f.Grounds[ground].Live = true
	}
	return true
}

/*
================
Drop

A carrier's flag falls where they stand; any action of theirs ends.
Returns the ground flag's index, or -1 when the actor carried nothing.
================
*/
func (f *FlagField) Drop(actor int64, regionID uint16, x, y, z float64) int {
	f.Cancel(actor)
	if !f.Carrying(actor) {
		return -1
	}
	delete(f.carriers, actor)
	f.Grounds = append(f.Grounds, GroundFlag{RegionID: regionID, X: x, Y: y, Z: z, Live: true})
	return len(f.Grounds) - 1
}

/*
================
Death

A participant of a side died: the other side scores a kill.
================
*/
func (f *FlagField) Death(side int) {
	if side == 0 || side == 1 {
		f.Kills[1-side]++
	}
}

/*
================
Totals

Each side's score: its flying poles times 1000 plus its kills.
================
*/
func (f *FlagField) Totals() [2]int {
	totals := f.Kills
	for _, pole := range f.Poles {
		if pole.Flying && (pole.Spot.Owner == PoleOwnerRed || pole.Spot.Owner == PoleOwnerBlue) {
			totals[pole.Spot.Owner] += FlagPoints
		}
	}
	return totals
}
