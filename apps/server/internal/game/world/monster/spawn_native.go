package monster

import "math"

// Native nest spawn (the reference server's nest hatch and its
// creation callee), independently corroborated by a second shipped
// server build.
// Every random draw is one VC CRT rand() result in 0..32767; callers pass the
// same projection used by the AI timers (SummonRandomWord). Draw order is the
// native order, so one deterministic source replays a spawn decision exactly.

// GiantMonsterSpawnRatio is the native giant-spawn ratio default;
// neither shipped server configuration overrides it.
const GiantMonsterSpawnRatio = 14

// NestHiveTickMs is the hive population callback floor: a hive
// evaluates its nests at most once per second.
const NestHiveTickMs = 1000

// NestRetryFloorMs is the lower bound for a halved nest interval.
const NestRetryFloorMs = 1000

// Native move-test result bits (the client runs the same JMX NavMesh
// walk at 412230).
const (
	// NavResultClipped: a blocked terrain edge or a side-blocked
	// object edge committed the clipped point.
	NavResultClipped uint32 = 0x00000001
	// NavResultBlocked: a failing object leg, a global edge without
	// a neighbour, or the six-call continuation limit.
	NavResultBlocked uint32 = 0x10000000
)

// NativeTypeWord is the full RefObj TypeID word the reference server classifies
// spawns on: the client-facing TidWord plus TID4 in bits 11-15.
func NativeTypeWord(ref MonsterRef) uint16 {
	return ref.TidWord | uint16(ref.TypeID4&0x1f)<<11
}

// TradeNpcMonster is the thief or hunter monster class: TID4 2
// (thief) or 3 (hunter).
func TradeNpcMonster(ref MonsterRef) bool {
	tid := NativeTypeWord(ref)
	band := tid & typeID4Mask
	return nativeMonsterClass(tid) && (band == thiefTypeID4Band || band == hunterTypeID4Band)
}

const (
	typeID4Mask       uint16 = 0xf800
	thiefTypeID4Band  uint16 = 0x1000
	hunterTypeID4Band uint16 = 0x1800
)

// nativeMonsterClass is the native class gate: bionic bit, TID1 character,
// TID2 NPC, TID3 monster. Only this class receives spawn grades and random
// headings.
func nativeMonsterClass(tid uint16) bool {
	return tid&2 != 0 && tid&0x1c == 4 && tid&0x60 == 0x40 && tid&0x780 == 0x80
}

// partyRollExcluded: monster TID4 4 never becomes a party monster.
func partyRollExcluded(tid uint16) bool {
	return nativeMonsterClass(tid) && tid&0xf800 == 0x2000
}

// staticSpawnGrade: these RefObjChar monster types are the
// spawn grade as authored; every other type starts ordinary and rolls.
func staticSpawnGrade(monsterType uint8) (uint8, bool) {
	switch monsterType {
	case 1, 3, 4, 5, 6, 7, 8:
		return monsterType, true
	}
	return 0, false
}

// NativeSpawnRoll is one attempt's spawn grade and heading decision.
type NativeSpawnRoll struct {
	// Nest carries the instance grade in RarityOverride (always set) and, for
	// a promoted champion/giant, the champion tactics row.
	Nest NestRow
	// HeadingRadians is the native float32 heading passed to creation.
	HeadingRadians float32
	// ReplaceDraw is the event replacement roll's draw
	// (ApplySpawnReplacement).
	ReplaceDraw uint32
}

// Grade is the spawn byte: low nibble monster grade, high nibble party.
func (roll NativeSpawnRoll) Grade() uint8 { return roll.Nest.RarityOverride }

// RollNativeSpawn applies the native hatch up to the creation call.
// partyArmed is the runtime nest flag armed by a qualifying party
// kill; the caller clears it when the created grade carries the
// party nibble. The
// decision is re-rolled on every attempt, including ones creation rejects.
func RollNativeSpawn(ref MonsterRef, nest NestRow, partyArmed bool, draw func() uint32) NativeSpawnRoll {
	grade := uint8(0)
	tid := NativeTypeWord(ref)
	monsterClass := nativeMonsterClass(tid)
	if monsterClass {
		if static, kept := staticSpawnGrade(ref.MonsterType); kept {
			grade = static
		} else {
			// Armed nests roll rand()%101 < 50 first; the TID4
			// exclusion is tested after that draw.
			if partyArmed && draw()%101 < 50 && !partyRollExcluded(tid) {
				grade = 0x10
			}
			// Promotion needs the tactics' champion row.
			if nest.HasChampionTactics && int(draw()%101) < nest.ChampionGenPercentage {
				if draw()%101 <= GiantMonsterSpawnRatio {
					grade = grade&0xf4 | 4
				} else {
					grade = grade&0xf1 | 1
				}
				nest = nest.PromoteToChampionTactics(grade)
			}
		}
	}
	if nest.HasControls {
		// The hatch is the activation the native tactics reset rolls
		// for: a type-2 row draws its AggressData roll here, once per
		// spawn, against the row the spawn actually carries (the
		// champion row when promoted). Other types consume no draw.
		nest.Aggressive = SightAggressive(nest.Controls, draw)
	}
	nest.HasRarityOverride = true
	nest.RarityOverride = grade
	roll := NativeSpawnRoll{Nest: nest}
	if monsterClass && ref.MonsterType != 3 {
		// rand()/32767 * 2pi + 0, each step spilled to float32.
		fraction := float32(float64(draw()) / 32767.0)
		roll.HeadingRadians = float32(float64(fraction)*6.2831854820251465 + 0.0)
	} else {
		roll.HeadingRadians = InitialDirRadians(nest.InitialDir)
	}
	// The event replacement roll draws before its region gate even
	// though the default configuration (WINTER_EVENT_2009 off) leaves the
	// replacement table empty.
	roll.ReplaceDraw = draw()
	return roll
}

/*
================
SpawnReplacement

One row of the v1.188 server's spawn replace table. The winter event
fills one: a nest spawn whose grade
nibble is Grade may become Ref at grade NewGrade, RatePercent out of at
least 100.

SoloOnly is port-only, not native: the v1.188 roll matches the low
nibble alone and keeps the party nibble, so a party champion becomes a
party replacement. A SoloOnly row never matches a spawn carrying the
party nibble; that spawn hatches as rolled.
================
*/
type SpawnReplacement struct {
	Ref         MonsterRef
	Grade       uint8
	NewGrade    uint8
	RatePercent float32
	SoloOnly    bool
}

// spawnPartyNibble is the spawn grade's party half (Grade: low nibble
// monster grade, high nibble party).
const spawnPartyNibble uint8 = 0xf0

// spawnReplaceFloor is the replace roll's lowest span: a table whose rates
// sum to 100 or less rolls out of 100.
const spawnReplaceFloor = 100

/*
================
ApplySpawnReplacement

The v1.188 nest spawn's replacement, applied only in a normal world (the
caller's gate): the roll is
ReplaceDraw / 32767 times the table's span, and the first row of the
spawn's grade whose running rate reaches it replaces the monster and the
grade's low nibble. A replacement also drops the spawn's tactics: the
hatch zeroes the tactics argument on a match, so the replaced monster
is created with no tactics row where the unreplaced spawn would have
carried the nest's (or the champion's). A monster with a tactics row of
its own (the Snow Slave, object_tactics.go) runs that row instead. ok
is false when nothing replaces.
================
*/
func ApplySpawnReplacement(roll NativeSpawnRoll, rows []SpawnReplacement) (MonsterRef, NativeSpawnRoll, bool) {
	if len(rows) == 0 {
		return MonsterRef{}, roll, false
	}
	span := float32(0)
	for _, row := range rows {
		span += row.RatePercent
	}
	if span <= spawnReplaceFloor {
		span = spawnReplaceFloor
	}
	fraction := float32(float64(roll.ReplaceDraw) / 32767.0)
	threshold := float32(float64(span) * float64(fraction))
	grade := roll.Grade()
	reached := float32(0)
	for _, row := range rows {
		if grade&0x0f != row.Grade || row.SoloOnly && grade&spawnPartyNibble != 0 {
			continue
		}
		reached += row.RatePercent
		if reached >= threshold {
			roll.Nest.RarityOverride = grade&0xf0 | row.NewGrade&0x0f
			roll.Nest = roll.Nest.WithoutTactics()
			// A monster with its own tactics row (the Snow Slave,
			// object_tactics.go) runs it in place of the nest's.
			if controls, own := ObjectTactics(row.Ref.Codename); own {
				roll.Nest = roll.Nest.WithObjectTactics(controls)
			}
			return row.Ref, roll, true
		}
	}
	return MonsterRef{}, roll, false
}

// InitialDirRadians:
// word / 65535 * 360 * float32(pi/180), stored as float32.
func InitialDirRadians(word uint16) float32 {
	return float32(float64(word) / 65535.0 * 360.0 * 0.01745329238474369)
}

// NativeSpawnPosition is the native banded offset of the creation
// call (zero minimum
// distance): the float32 nest centre moves by a banded offset. 70% of draws
// land in the outer third of the radius, 20% in the middle and 10% inside.
// moved is false when the generate radius does not exceed 1e-6; native then
// leaves the centre unchanged without drawing.
func NativeSpawnPosition(x, z, generateRadius float32, draw func() uint32) (float32, float32, bool) {
	radius := generateRadius
	if epsilon := float32(9.999999974752427e-07); radius < epsilon || radius == epsilon {
		return x, z, false
	}
	if !(1 < radius) {
		radius = 1
	}
	third := float32(float64(radius) / 3.0)
	var base float32
	switch band := draw() % 101; {
	case band < 70:
		base = float32(float64(third) + float64(third))
	case band >= 90:
		base = 0
	default:
		base = third
	}
	fraction := float32(float64(draw()) / 32767.0)
	distance := float32(float64(float32(float64(fraction)*float64(third))) + float64(base))
	angle := float32(float64(float32(float64(draw())/32767.0))*6.2831854820251465 + 0.0)
	// The native cos/sin return float32; the product is added to the
	// float32 coordinate before the single store.
	cos := float32(math.Cos(float64(angle)))
	sin := float32(math.Sin(float64(angle)))
	return float32(float64(x) + float64(cos)*float64(distance)),
		float32(float64(z) + float64(sin)*float64(distance)), true
}

// SpawnCollisionFallsBackToCentre: when the move test from the nest
// centre reports NavResultBlocked, any nonzero grade nibble spawns
// at the centre, as do the admitted COS classes. Everything else
// fails
// creation without touching the nest timer.
func SpawnCollisionFallsBackToCentre(ref MonsterRef, grade uint8) bool {
	if grade&0x0f != 0 {
		return true
	}
	tid := NativeTypeWord(ref)
	tid4 := tid >> 11
	return tid&2 != 0 && tid&0x1c == 4 && tid&0x60 == 0x40 && tid&0x780 == 0x180 && (tid4 == 3 || tid4 == 4)
}

// NestDelay: the next nest interval in milliseconds after the
// timer's spawn-speed reduction (+0C, percent), and that reduction (+10).
func NestDelay(minSec, maxSec int, ratePct float32, draw func() uint32) (intervalMs, reduceMs uint32) {
	minMs := uint32(minSec) * 1000
	maxMs := uint32(maxSec) * 1000
	delay := minMs
	if maxMs > minMs {
		fraction := float32(float64(draw()) / 32767.0)
		delay = uint32(int64(math.Trunc(float64(fraction)*float64(maxMs-minMs)))) + minMs
	}
	reduceMs = uint32(int64(math.Trunc(float64(ratePct) * float64(delay) / 100.0)))
	return delay - reduceMs, reduceMs
}

// HalvedNestInterval: a clipped creation retries after half the
// current interval, never sooner than one second.
func HalvedNestInterval(intervalMs uint32) uint32 {
	intervalMs >>= 1
	if intervalMs <= NestRetryFloorMs {
		return NestRetryFloorMs
	}
	return intervalMs
}

// HiveRespawnSelection: when a full overwrite hive loses a
// member, rand() % (members+1) chooses the next location; the extra bucket
// folds onto the last member.
func HiveRespawnSelection(members int, draw func() uint32) int {
	selected := draw() % uint32(members+1)
	if last := uint32(members - 1); selected >= last {
		selected = last
	}
	return int(selected)
}
