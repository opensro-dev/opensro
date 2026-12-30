/*
===========================================================================

params.go - the Enraged Unique Hunt's definition block

Port-only, custom (SRO_SERVER_MISSIONS). The event's params, frozen with
every instance by the engine's snapshot (F3), and their validation. The
scaling block is the exception: the Enraged references are built at boot
(monster/enraged.go) and published to the client once, so a file whose
scaling differs from the boot's is refused until a restart applies it.

Units are the owner's: metres, minutes, seconds. One metre is ten world
units (worldUnitsPerMetre).

===========================================================================
*/
package enragedhunt

import (
	"encoding/json"
	"fmt"
	"maps"
	"math"
	"reflect"
	"slices"
	"strconv"

	"opensro.online/server/internal/game/servermission"
	"opensro.online/server/internal/game/world/monster"
)

// Kind is the event kind an operator file names.
const Kind = "enraged-unique-hunt"

// worldUnitsPerMetre: ten world units are one in-game metre (skill
// ranges read 180 units as 18 m; caravanai.UnitsPerMeter, pvpduel.go).
const worldUnitsPerMetre = 10

// Bounds of the params, wide enough for any tuning, narrow enough to
// refuse a typo.
const (
	maxWaves           = 16
	maxPerWave         = 8
	maxWaveMinutes     = 24 * 60
	maxLifetimeMinutes = 24 * 60
	maxAttempts        = 1000
	maxRetrySeconds    = 600
	maxRetryWindowMin  = 60
	maxLeashMetres     = 2000
	maxMapZoneMetres   = 2000
	maxReturnSeconds   = 600
	maxReturnAttempts  = 20
	maxPoolSize        = 256
	// maxHuntingFields bounds huntingGrounds.fields (the five shipped
	// fields, with room).
	maxHuntingFields = 8
	// maxScheduleSpawns bounds schedule.spawns, as maxWaves bounds the
	// waves.
	maxScheduleSpawns     = 16
	maxDebuffSeconds      = 3600
	maxDebuffWord         = 1 << 16
	millisecondsPerSecond = 1000
)

/*
================
Params

The event's block. Waves are relative to the event's start (the end of
its preparation); each asks for so many STR and INT uniques, all
distinct. SpawnPoints names the uniques whose native open-world spawn
points the hunt reuses (owner, 2026-12-13); HuntingGrounds, instead, the
fields whose hunting grounds it draws in (owner, 2026-12-21); neither,
any open-world nest of an ordinary monster anchors the draw.
================
*/
type Params struct {
	LifetimeMinutes int    `json:"lifetimeMinutes"`
	Waves           []Wave `json:"waves,omitempty"`
	// Schedule, instead of Waves, fields one unique at a time
	// (ScheduleParams).
	Schedule       *ScheduleParams       `json:"schedule,omitempty"`
	StrPool        []string              `json:"strPool"`
	IntPool        []string              `json:"intPool"`
	SpawnPoints    []string              `json:"spawnPoints"`
	HuntingGrounds *HuntingGroundsParams `json:"huntingGrounds"`
	Scaling        ScalingParams         `json:"scaling"`
	Spawn          SpawnParams           `json:"spawn"`
	Leash          LeashParams           `json:"leash"`
	Auras          AuraParams            `json:"auras"`
	Ring           *RingParams           `json:"ring"`
	Emblem         *EmblemParams         `json:"emblem"`
	Aura           *AuraEffectParams     `json:"aura"`
	MapZone        *MapZoneParams        `json:"mapZone"`
	DebuffArea     *DebuffAreaParams     `json:"debuffArea,omitempty"`
	// Rewards ranks each unique's best entries (rewards.go); nil keeps
	// the native single winner.
	Rewards *RewardsParams `json:"rewards,omitempty"`
}

/*
================
RingParams

Port-only, custom (owner): the ground ring each build stands on, a
native selection ring texture (slot 0..3: grey, green, blue, orange) and
the RGB it is multiplied by: red for STR, blue for INT. Absent: no ring.
Like the scaling it is published on the references at boot, so a change
needs a restart.
================
*/
type RingParams struct {
	StrSlot uint8      `json:"strSlot"`
	StrTint [3]float64 `json:"strTint"`
	IntSlot uint8      `json:"intSlot"`
	IntTint [3]float64 `json:"intTint"`
}

/*
================
EmblemParams

Port-only, custom (owner): the native icon each build wears left of its
overhead name, in place of the "[STR]"/"[INT]" prefix, and beside its
target window's grade with the build's label in strColor / intColor (RGB
in [0, 1]). Textures are client archive paths ("Media/...ddj") the
client must have published; while one is missing the client keeps the
full name. Absent: no emblem. Published on the references at boot, so a
change needs a restart.
================
*/
type EmblemParams struct {
	StrTexture string     `json:"strTexture"`
	StrColor   [3]float64 `json:"strColor"`
	IntTexture string     `json:"intTexture"`
	IntColor   [3]float64 `json:"intColor"`
}

/*
================
AuraEffectParams

Port-only, custom (owner): the permanent tinted effect each build wears,
red for STR and blue for INT. Effect is a client effect resource path.
Absent: no aura. Published on the references at boot.
================
*/
type AuraEffectParams struct {
	Effect  string     `json:"effect"`
	StrTint [3]float64 `json:"strTint"`
	IntTint [3]float64 `json:"intTint"`
}

/*
================
MapZoneParams

Port-only, custom (owner, 2026-12-21): the area each living unique
marks on the client's world map (zone.go), never on or near its own
point: its hunting ground's guide tile, or for a spawn-point hunt the
middle of its map block. RadiusMetres sizes the blocks (it covers the
block and the leash) and travels for older clients. Absent: no zone.
================
*/
type MapZoneParams struct {
	RadiusMetres int `json:"radiusMetres"`
}

/*
================
HuntingGroundsParams

Port-only, custom (owner, 2026-12-21): the hunt's uniques appear in the
hunting grounds of these regioninfo.txt #FIELD sections (named by their
Korean section names, as Treasure Rush's regions): a monster drawn
uniformly among the ordinary ones nesting there, then one of its nests,
then a point around it. Exclusive with SpawnPoints.
================
*/
type HuntingGroundsParams struct {
	Fields []string `json:"fields"`
}

/*
================
ScheduleParams

Port-only, custom (owner, Phase 4, 2026-12-22): Spawns uniques, one every
EveryMinutes from the event's start, STR and INT in turn from a random
first build. No unique and, over hunting grounds, no field twice in the
event; each spawn stands on its own, whatever became of the last.
================
*/
type ScheduleParams struct {
	Spawns       int `json:"spawns"`
	EveryMinutes int `json:"everyMinutes"`
}

/*
================
Wave
================
*/
type Wave struct {
	AtMinutes int `json:"atMinutes"`
	Str       int `json:"str"`
	Int       int `json:"int"`
}

/*
================
ScalingParams

F13: the reference unique per level cap (codenames, keyed by the cap as
a string) and the multipliers. ModelScales, optional, gives a base unique
(by codename) its own size factor in place of ModelScale.
================
*/
type ScalingParams struct {
	References     map[string]string  `json:"references"`
	HP             float64            `json:"hp"`
	PhysicalAttack float64            `json:"physicalAttack"`
	MagicalAttack  float64            `json:"magicalAttack"`
	Defense        float64            `json:"defense"`
	ModelScale     float64            `json:"modelScale"`
	ModelScales    map[string]float64 `json:"modelScales,omitempty"`
}

/*
================
DebuffAreaParams

Port-only, custom (#6718): the area an Enraged unique casts in
combat, every intervalSeconds (drawn between the two), putting one debuff
drawn from debuffs on each player inside. Each names its native strength
words (monster.EnragedDebuffKinds). Published with the scaling at boot, so a
change needs a restart. Absent or not enabled: no area.
================
*/
type DebuffAreaParams struct {
	Enabled         bool                `json:"enabled"`
	IntervalSeconds [2]int              `json:"intervalSeconds"`
	DurationSeconds int                 `json:"durationSeconds"`
	Chance          int                 `json:"chance"`
	Grade           int                 `json:"grade"`
	RadiusMetres    float64             `json:"radiusMetres"`
	Debuffs         map[string][]uint32 `json:"debuffs"`
}

/*
================
SpawnParams

F15 and F15.1: the attempt bound of one search, and the retries. The
500 m separation between uniques was dropped (owner, Phase 3.3): only
the world's own spawn rules judge a point.
================
*/
type SpawnParams struct {
	MaxAttempts        int `json:"maxAttempts"`
	RetrySeconds       int `json:"retrySeconds"`
	RetryWindowMinutes int `json:"retryWindowMinutes"`
}

/*
================
LeashParams

F16 and F41: the movement radius, and the walk home: ReturnAttempts
windows of ReturnSeconds (3 x 30 s), after which a unique still away is
teleported to its validated spawn point. Nothing else changes: its HP,
its contributions and its deadline stand, and an expiry or a
cancellation wins over a pending teleport.
================
*/
type LeashParams struct {
	RadiusMetres   int `json:"radiusMetres"`
	ReturnSeconds  int `json:"returnSeconds"`
	ReturnAttempts int `json:"returnAttempts"`
}

/*
================
AuraParams

F34: the looping effect each build wears, as the skill whose looping
stage the client plays (zero: none). The selection waits for the owner's
visual approval.
================
*/
type AuraParams struct {
	StrSkillID uint32 `json:"strSkillId"`
	IntSkillID uint32 `json:"intSkillId"`
}

/*
================
paramsOf
================
*/
func paramsOf(def servermission.EventDef) (Params, error) {
	var params Params
	if err := servermission.DecodeStrict(def.Params, &params); err != nil {
		return params, fmt.Errorf("%s: %s params: %w", def.ID, Kind, err)
	}
	return params, nil
}

/*
================
Params.validate

Everything but the variants and the boot scaling, which need the world
(Handler.Validate).
================
*/
func (p Params) validate() error {
	checks := []struct {
		field  string
		v, max int
		min    int
	}{
		{"lifetimeMinutes", p.LifetimeMinutes, maxLifetimeMinutes, 1},
		{"spawn.maxAttempts", p.Spawn.MaxAttempts, maxAttempts, 1},
		{"spawn.retrySeconds", p.Spawn.RetrySeconds, maxRetrySeconds, 1},
		{"spawn.retryWindowMinutes", p.Spawn.RetryWindowMinutes, maxRetryWindowMin, 0},
		{"leash.radiusMetres", p.Leash.RadiusMetres, maxLeashMetres, 1},
		{"leash.returnSeconds", p.Leash.ReturnSeconds, maxReturnSeconds, 1},
		{"leash.returnAttempts", p.Leash.ReturnAttempts, maxReturnAttempts, 1},
		{"waves", len(p.Waves), maxWaves, 0},
		{"strPool", len(p.StrPool), maxPoolSize, 0},
		{"intPool", len(p.IntPool), maxPoolSize, 0},
		{"spawnPoints", len(p.SpawnPoints), maxPoolSize, 0},
	}
	for _, c := range checks {
		if c.v < c.min || c.v > c.max {
			return fmt.Errorf("%s %d is outside [%d, %d]", c.field, c.v, c.min, c.max)
		}
	}
	for i, wave := range p.Waves {
		if err := wave.validate(i); err != nil {
			return err
		}
	}
	if err := distinct("strPool", p.StrPool); err != nil {
		return err
	}
	if err := distinct("intPool", p.IntPool); err != nil {
		return err
	}
	if err := distinct("spawnPoints", p.SpawnPoints); err != nil {
		return err
	}
	if err := p.validateHuntingGrounds(); err != nil {
		return err
	}
	if err := p.Rewards.validate(); err != nil {
		return err
	}
	if err := p.validateSchedule(); err != nil {
		return err
	}
	if err := p.validateWaves(); err != nil {
		return err
	}
	least := p.Leash.RadiusMetres + minBlockReachMetres
	if z := p.MapZone; z != nil && (z.RadiusMetres < least || z.RadiusMetres > maxMapZoneMetres) {
		return fmt.Errorf("mapZone.radiusMetres %d is outside [leash.radiusMetres %d + %d, %d]", z.RadiusMetres,
			p.Leash.RadiusMetres, minBlockReachMetres, maxMapZoneMetres)
	}
	_, err := p.bootScaling()
	return err
}

/*
================
Params.validateWaves

F12/F3: never fewer uniques than the waves ask for, refused, not
trimmed. One wave never fields one unique twice (owner, 2026-12-13); the
next wave may field it again. A schedule has no waves.
================
*/
func (p Params) validateWaves() error {
	if p.Schedule != nil {
		return nil
	}
	str, intl := p.demand()
	if str+intl == 0 {
		return fmt.Errorf("the waves ask for no unique")
	}
	for i, wave := range p.Waves {
		if !waveFillable(p.StrPool, p.IntPool, wave.Str, wave.Int) {
			return fmt.Errorf("waves[%d] asks for %d STR and %d INT distinct uniques; the pools hold too few", i, wave.Str, wave.Int)
		}
	}
	return nil
}

/*
================
Params.validateSchedule

Waves or a schedule, never both. A schedule needs its spawns' uniques,
distinct over the event whichever build comes first, and over hunting
grounds as many fields.
================
*/
func (p Params) validateSchedule() error {
	s := p.Schedule
	if s == nil {
		if len(p.Waves) == 0 {
			return fmt.Errorf("neither waves nor a schedule")
		}
		return nil
	}
	if len(p.Waves) > 0 {
		return fmt.Errorf("waves and schedule are exclusive")
	}
	if s.Spawns < 1 || s.Spawns > maxScheduleSpawns {
		return fmt.Errorf("schedule.spawns %d is outside [1, %d]", s.Spawns, maxScheduleSpawns)
	}
	if s.EveryMinutes < 0 || (s.Spawns-1)*s.EveryMinutes > maxWaveMinutes {
		return fmt.Errorf("schedule.everyMinutes %d is outside [0, %d / spawns]", s.EveryMinutes, maxWaveMinutes)
	}
	more, fewer := (s.Spawns+1)/2, s.Spawns/2
	if !waveFillable(p.StrPool, p.IntPool, more, fewer) || !waveFillable(p.StrPool, p.IntPool, fewer, more) {
		return fmt.Errorf("schedule.spawns %d asks for more distinct uniques than the pools hold", s.Spawns)
	}
	if fields := p.huntingFields(); fields != nil && len(fields) < s.Spawns {
		return fmt.Errorf("schedule.spawns %d needs as many hunting fields; %d are named", s.Spawns, len(fields))
	}
	return nil
}

/*
================
Params.waveCount

The waves the event fields: its waves, or its schedule's spawns.
================
*/
func (p Params) waveCount() int {
	if p.Schedule != nil {
		return p.Schedule.Spawns
	}
	return len(p.Waves)
}

/*
================
Params.huntingFields

The fields a search draws in; none without hunting grounds.
================
*/
func (p Params) huntingFields() []string {
	if p.HuntingGrounds == nil {
		return nil
	}
	return p.HuntingGrounds.Fields
}

/*
================
Params.validateHuntingGrounds

The hunting grounds' fields: one to maxHuntingFields distinct names, and
never beside spawn points (one source of points).
================
*/
func (p Params) validateHuntingGrounds() error {
	grounds := p.HuntingGrounds
	if grounds == nil {
		return nil
	}
	if len(p.SpawnPoints) > 0 {
		return fmt.Errorf("spawnPoints and huntingGrounds are exclusive")
	}
	if n := len(grounds.Fields); n < 1 || n > maxHuntingFields {
		return fmt.Errorf("huntingGrounds.fields %d is outside [1, %d]", n, maxHuntingFields)
	}
	return distinct("huntingGrounds.fields", grounds.Fields)
}

/*
================
Params.bootScaling

What the boot builds the references with: the scaling and the ring.
================
*/
func (p Params) bootScaling() (*monster.EnragedScaling, error) {
	out, err := p.Scaling.monsterScaling()
	if err != nil {
		return nil, err
	}
	if p.Ring != nil {
		out.Ring = monster.EnragedRing{Shown: true, STRSlot: p.Ring.StrSlot, INTSlot: p.Ring.IntSlot,
			STR: p.Ring.StrTint, INT: p.Ring.IntTint}
	}
	if p.Emblem != nil {
		out.Emblem = monster.EnragedEmblem{Shown: true, STRTexture: p.Emblem.StrTexture,
			INTTexture: p.Emblem.IntTexture, STR: p.Emblem.StrColor, INT: p.Emblem.IntColor}
	}
	if p.Aura != nil {
		out.Aura = monster.EnragedAura{Shown: true, Effect: p.Aura.Effect, STR: p.Aura.StrTint, INT: p.Aura.IntTint}
	}
	if p.DebuffArea != nil {
		area, err := p.DebuffArea.monsterArea()
		if err != nil {
			return nil, err
		}
		// Judged even while off, so switching it on never surprises.
		if err := area.Validate(); err != nil {
			return nil, err
		}
		if p.DebuffArea.Enabled {
			out.DebuffArea = area
		}
	}
	if err := out.Validate(); err != nil {
		return nil, err
	}
	return out, nil
}

/*
================
DebuffAreaParams.monsterArea

The block in the world's units; monster.EnragedDebuffArea.Validate judges
the rest.
================
*/
func (p DebuffAreaParams) monsterArea() (*monster.EnragedDebuffArea, error) {
	for _, v := range []int{p.IntervalSeconds[0], p.IntervalSeconds[1], p.DurationSeconds} {
		if v < 0 || v > maxDebuffSeconds {
			return nil, fmt.Errorf("debuffArea: %d is outside [0, %d]", v, maxDebuffSeconds)
		}
	}
	if p.Chance < 0 || uint64(p.Chance) > math.MaxUint32 {
		return nil, fmt.Errorf("debuffArea.chance %d is out of range", p.Chance)
	}
	if p.Grade < 0 || p.Grade > math.MaxUint8 {
		return nil, fmt.Errorf("debuffArea.grade %d is not a grade", p.Grade)
	}
	out := &monster.EnragedDebuffArea{
		MinIntervalMs: int64(p.IntervalSeconds[0]) * millisecondsPerSecond,
		MaxIntervalMs: int64(p.IntervalSeconds[1]) * millisecondsPerSecond,
		DurationMs:    uint32(p.DurationSeconds) * millisecondsPerSecond, Chance: uint32(p.Chance), Grade: uint8(p.Grade),
		Radius: p.RadiusMetres * worldUnitsPerMetre,
	}
	for _, name := range slices.Sorted(maps.Keys(p.Debuffs)) {
		words := p.Debuffs[name]
		if len(words) > 0 && slices.Max(words) > maxDebuffWord {
			return nil, fmt.Errorf("debuffArea.debuffs: %s has a value over %d", name, maxDebuffWord)
		}
		out.Debuffs = append(out.Debuffs, monster.EnragedDebuff{Name: name, Words: words})
	}
	return out, nil
}

/*
================
Wave.validate
================
*/
func (w Wave) validate(index int) error {
	if w.AtMinutes < 0 || w.AtMinutes > maxWaveMinutes {
		return fmt.Errorf("waves[%d].atMinutes %d is outside [0, %d]", index, w.AtMinutes, maxWaveMinutes)
	}
	if w.Str < 0 || w.Int < 0 || w.Str > maxPerWave || w.Int > maxPerWave {
		return fmt.Errorf("waves[%d] asks for %d STR and %d INT (at most %d each)", index, w.Str, w.Int, maxPerWave)
	}
	return nil
}

/*
================
Params.demand

How many STR and INT uniques the waves ask for in all.
================
*/
func (p Params) demand() (int, int) {
	var str, intl int
	for _, wave := range p.Waves {
		str += wave.Str
		intl += wave.Int
	}
	return str, intl
}

/*
================
distinct
================
*/
func distinct(field string, pool []string) error {
	seen := map[string]bool{}
	for _, codename := range pool {
		if codename == "" || seen[codename] {
			return fmt.Errorf("%s names %q twice or empty", field, codename)
		}
		seen[codename] = true
	}
	return nil
}

/*
================
ScalingParams.monsterScaling

The boot builder's form (monster.EnragedScaling).
================
*/
func (p ScalingParams) monsterScaling() (*monster.EnragedScaling, error) {
	out := &monster.EnragedScaling{References: map[uint8]string{}, HP: p.HP, PhysicalAttack: p.PhysicalAttack,
		MagicalAttack: p.MagicalAttack, Defense: p.Defense, ModelScale: p.ModelScale,
		ModelScales: p.ModelScales}
	for key, codename := range p.References {
		cap, err := strconv.ParseUint(key, 10, 8)
		if err != nil || cap == 0 || codename == "" {
			return nil, fmt.Errorf("scaling.references: %q -> %q is not a level cap and a codename", key, codename)
		}
		out.References[uint8(cap)] = codename
	}
	if err := out.Validate(); err != nil {
		return nil, err
	}
	return out, nil
}

/*
================
sameScaling

Whether two scalings build the same references.
================
*/
func sameScaling(a, b *monster.EnragedScaling) bool {
	if a == nil || b == nil {
		return a == b
	}
	if a.HP != b.HP || a.PhysicalAttack != b.PhysicalAttack || a.MagicalAttack != b.MagicalAttack ||
		a.Defense != b.Defense || a.ModelScale != b.ModelScale || !maps.Equal(a.ModelScales, b.ModelScales) ||
		a.Ring != b.Ring || a.Emblem != b.Emblem || a.Aura != b.Aura ||
		!reflect.DeepEqual(a.DebuffArea, b.DebuffArea) || len(a.References) != len(b.References) {
		return false
	}
	caps := make([]uint8, 0, len(a.References))
	for cap := range a.References {
		caps = append(caps, cap)
	}
	slices.Sort(caps)
	for _, cap := range caps {
		if a.References[cap] != b.References[cap] {
			return false
		}
	}
	return true
}

/*
================
BootScaling

The scaling the boot builds the Enraged references with, read from the
operator file before the engine opens (enterworld bootstrap): the one
every enabled Enraged Unique Hunt definition names. Nil when none does;
an error when two disagree or one does not parse, since the boot cannot
build two sets of references.
================
*/
func BootScaling(file []byte) (*monster.EnragedScaling, error) {
	var config struct {
		Events []servermission.EventDef `json:"events"`
	}
	if err := json.Unmarshal(file, &config); err != nil {
		return nil, fmt.Errorf("server missions file: %w", err)
	}
	var out *monster.EnragedScaling
	for _, def := range config.Events {
		if def.Kind != Kind || def.Disabled {
			continue
		}
		params, err := paramsOf(def)
		if err != nil {
			return nil, err
		}
		scaling, err := params.bootScaling()
		if err != nil {
			return nil, fmt.Errorf("%s: %w", def.ID, err)
		}
		if out != nil && !sameScaling(out, scaling) {
			return nil, fmt.Errorf("%s: its scaling differs from another Enraged Unique Hunt's", def.ID)
		}
		out = scaling
	}
	return out, nil
}
