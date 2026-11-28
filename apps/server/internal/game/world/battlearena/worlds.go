/*
===========================================================================

worlds.go - the Battle Arena worlds, their gates and the match clock

Port-only, not native to v1.150 (#3910). The later client authors the
arena worlds (gameworlddata 45-50: native type 1, 200 layers, 30/50/100
residents for the 8/16/32 sizes), their two entry gates
(teleportdata 188-199, named by gameworldconfigdata's
REF_TELEPORT_BATTLE_ARENA_A_GATE / _B_GATE per world group) and each
group's reward factors (BATTLE_ARENA_REWARD_WIN/LOSE/DRAW). The
reference shard manager picks the world by rule and size. Both
reference databases carry the same rows.

The clock is the reference servers'. A scheduled match plays the time
its mode define's row leaves: the shard manager starts the game 300 s
into the define (after the five- and one-minute alarms at 0 s and 240 s)
and sets the play time to the define's end less that start, so the
shard database's 900 s rows play 600,000 ms (its 1,200,000 ms default
is only a match no define times). The game server begins the match
15,000 ms after the arena opens and counts its match clock from there;
the client's timer plate runs the play time from the begin. The shard
manager ends the play (the verdict) once less than 15 s of the define
remain, and the define's end closes the arena: everyone leaves then.
The end sends no {0xFF, 0xF1}: that line ("moved to the starting point
... in %d sec(s)") is the reference server's answer to a dead fighter's
revival request, which it carries out ten seconds later. Once less than
25 s of the define remain the shard manager stops the revivals: a
fighter dead then stays dead until the close.

The Score and Flag worlds register; Occupy is never fielded (the
original never runs it).

===========================================================================
*/
package battlearena

// The match clock, from the arena's open (the arm).
const (
	// StartCountdownMs is the arm to the begin.
	StartCountdownMs int64 = 15 * 1000
	// PlayMs is the begin's play time (the mode define's 900 s less the
	// 300 s before its game starts), and also the arm to the define's
	// end.
	PlayMs int64 = 600 * 1000
	// EndPlayBeforeMs is how much of the define is left when the
	// verdict comes (the shard manager's "less than 15 s" check).
	EndPlayBeforeMs int64 = 15 * 1000
	// EvacuateAfterMs is the verdict to the close at the define's end.
	EvacuateAfterMs int64 = EndPlayBeforeMs
	// ReviveAfterMs is a dead fighter's revival request to their revival
	// at their side's gate (the reference server queues the fighter at
	// the request's tick count plus 10,000; the client's notice prints
	// a fixed 10 s).
	ReviveAfterMs int64 = 10 * 1000
	// StopRevivalBeforeMs is how much of the define is left when the
	// revivals stop (the shard manager's "less than 25 s" check, its stop
	// code 0x12 to the game server): from then on the queue revives
	// nobody.
	StopRevivalBeforeMs int64 = 25 * 1000
)

// The arena worlds' authored shape (gameworlddata rows 45-50).
const (
	arenaNativeType = 1
	arenaLayerLimit = 200
)

/*
================
Gate

One side's entry gate: an authored teleportdata landing (region, x,
height, z), the height resolved again on entry like every landing.
================
*/
type Gate struct {
	CodeName string
	RegionID uint16
	X        float64
	Y        float64
	Z        float64
}

/*
================
World

One arena world: its identity, its rule and size, its resident cap,
its two gates (side 0 at A, side 1 at B), its reward factors by
result (win, lose, draw) and its ticket drop rate (percent, ticket.go).
================
*/
type World struct {
	ID          uint16
	CodeName    string
	Group       string
	Rule        int
	Size        int
	PlayerLimit uint16
	Gates       [2]Gate
	Factors     [3]float64
	// TicketDropRate is the group's BATTLE_ARENA_TICKET_DROP_RATE.
	TicketDropRate int
}

// referenceTicketDropRate is every arena group's
// BATTLE_ARENA_TICKET_DROP_RATE: 0 in the later client's
// gameworldconfigdata (v1.696 and VSRO Media) and in both reference
// shard databases, so no arena drops a ticket.
const referenceTicketDropRate = 0

// The results a participant's reward is read by.
const (
	ResultWin  = 0
	ResultLose = 1
	ResultDraw = 2
)

// Worlds are the later client's Score and Flag arena rows.
var Worlds = []World{
	{ID: 48, CodeName: "INS_ARENA_SCORE_8", Group: "GROUP_ARENA_SCORE_8_GATE", Rule: RuleScore, Size: SizeSmall, PlayerLimit: 30,
		Gates: [2]Gate{
			{CodeName: "GATE_ARENA_SCORE_8_A_GATE", RegionID: 29910, X: 408, Y: 172, Z: 108},
			{CodeName: "GATE_ARENA_SCORE_8_B_GATE", RegionID: 29910, X: 1172, Y: 172, Z: 108}},
		Factors:        [3]float64{15, 3, 5},
		TicketDropRate: referenceTicketDropRate},
	{ID: 49, CodeName: "INS_ARENA_SCORE_16", Group: "GROUP_ARENA_SCORE_16_GATE", Rule: RuleScore, Size: SizeMedium, PlayerLimit: 50,
		Gates: [2]Gate{
			{CodeName: "GATE_ARENA_SCORE_16_A_GATE", RegionID: 29397, X: 74, Y: 70, Z: 1660},
			{CodeName: "GATE_ARENA_SCORE_16_B_GATE", RegionID: 29397, X: 873, Y: 70, Z: 1660}},
		Factors:        [3]float64{20, 3, 7},
		TicketDropRate: referenceTicketDropRate},
	{ID: 50, CodeName: "INS_ARENA_SCORE_32", Group: "GROUP_ARENA_SCORE_32_GATE", Rule: RuleScore, Size: SizeLarge, PlayerLimit: 100,
		Gates: [2]Gate{
			{CodeName: "GATE_ARENA_SCORE_32_A_GATE", RegionID: 29654, X: 1684, Y: 134, Z: 962},
			{CodeName: "GATE_ARENA_SCORE_32_B_GATE", RegionID: 29399, X: 1597, Y: 134, Z: 1044}},
		Factors:        [3]float64{25, 4, 8},
		TicketDropRate: referenceTicketDropRate},
	{ID: 45, CodeName: "INS_ARENA_FLAG_8", Group: "GROUP_ARENA_FLAG_8_GATE", Rule: RuleFlag, Size: SizeSmall, PlayerLimit: 30,
		Gates: [2]Gate{
			{CodeName: "GATE_ARENA_FLAG_8_A_GATE", RegionID: 31194, X: 175, Y: 660, Z: 1486},
			{CodeName: "GATE_ARENA_FLAG_8_B_GATE", RegionID: 31195, X: 64, Y: 660, Z: 1486}},
		Factors:        [3]float64{20, 3, 7},
		TicketDropRate: referenceTicketDropRate},
	{ID: 46, CodeName: "INS_ARENA_FLAG_16", Group: "GROUP_ARENA_FLAG_16_GATE", Rule: RuleFlag, Size: SizeMedium, PlayerLimit: 50,
		Gates: [2]Gate{
			{CodeName: "GATE_ARENA_FLAG_16_A_GATE", RegionID: 31444, X: 1405, Y: 648, Z: 388},
			{CodeName: "GATE_ARENA_FLAG_16_B_GATE", RegionID: 31445, X: 883, Y: 648, Z: 161}},
		Factors:        [3]float64{25, 4, 8},
		TicketDropRate: referenceTicketDropRate},
	{ID: 47, CodeName: "INS_ARENA_FLAG_32", Group: "GROUP_ARENA_FLAG_32_GATE", Rule: RuleFlag, Size: SizeLarge, PlayerLimit: 100,
		Gates: [2]Gate{
			{CodeName: "GATE_ARENA_FLAG_32_A_GATE", RegionID: 31191, X: 319, Y: 1228, Z: 1684},
			{CodeName: "GATE_ARENA_FLAG_32_B_GATE", RegionID: 31448, X: 42, Y: 1231, Z: 1401}},
		Factors:        [3]float64{30, 5, 10},
		TicketDropRate: referenceTicketDropRate},
}

/*
================
WorldFor

The arena world for a rule and a size (the shard manager's picker).
False for a rule with no worlds here (Occupy is never fielded).
================
*/
func WorldFor(rule, size int) (World, bool) {
	for _, world := range Worlds {
		if world.Rule == rule && world.Size == size {
			return world, true
		}
	}
	return World{}, false
}

/*
================
WorldByID
================
*/
func WorldByID(id uint16) (World, bool) {
	for _, world := range Worlds {
		if world.ID == id {
			return world, true
		}
	}
	return World{}, false
}

/*
================
GateRegions

The regions every gate lands in, once each, in Worlds order. Each
arena is a walled fortress whose floor is an object-nav deck with no
walkable exit: a fighter leaves by the evacuation teleport, never on
foot. The enter-world stranded rescue reads such a deck as a trap and
would drop every arrival onto the terrain under the fortress, so the
composition root exempts these regions from it
(movement.WaterValidator.ExemptStrandedRescue), as it does the Blue
Berserk trial rooms.
================
*/
func GateRegions() []uint16 {
	seen := map[uint16]bool{}
	var regions []uint16
	for _, world := range Worlds {
		for _, gate := range world.Gates {
			if seen[gate.RegionID] {
				continue
			}
			seen[gate.RegionID] = true
			regions = append(regions, gate.RegionID)
		}
	}
	return regions
}

/*
================
RunningRules

The rules whose matches this port runs: their worlds register and the
matcher fields their buckets (flag.go is the Flag rule).
================
*/
var RunningRules = map[int]bool{RuleScore: true, RuleFlag: true}

/*
================
RunningWorlds

The worlds of the running rules, in table order.
================
*/
func RunningWorlds() []World {
	var out []World
	for _, world := range Worlds {
		if RunningRules[world.Rule] {
			out = append(out, world)
		}
	}
	return out
}

/*
================
WorldShape

A world's instance shape (the catalogue row's native type, layer and
resident limits).
================
*/
func WorldShape(world World) (nativeType uint8, layers uint16, players uint16) {
	return arenaNativeType, arenaLayerLimit, world.PlayerLimit
}
