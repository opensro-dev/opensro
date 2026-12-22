/*
===========================================================================

params.go - the Treasure Rush's definition block

Port-only, custom (SRO_SERVER_MISSIONS). The event's params, frozen with
every instance by the engine's snapshot, and their validation. The
chests' bodies (HP, model, size, ring) are the exception: the chest
references are built at boot (monster/treasure_chest.go) and published
to the client once, so a file whose chests differ from the boot's is
refused until a restart applies it (BootChests).

Nothing is said twice: the waves start every waveIntervalMinutes from
the event's start (wave 1 at once), the event lasts durationMinutes,
and a wave's size is the sum of its rarities' counts.

Units are the owner's: metres, minutes, seconds. One metre is ten world
units (worldUnitsPerMetre).

===========================================================================
*/
package treasurerush

import (
	"encoding/json"
	"fmt"

	"opensro.online/server/internal/game/servermission"
	"opensro.online/server/internal/game/world/monster"
)

// Kind is the event kind an operator file names.
const Kind = "treasure-rush"

// worldUnitsPerMetre: ten world units are one in-game metre (skill
// ranges read 180 units as 18 m).
const worldUnitsPerMetre = 10

// Bounds of the params, wide enough for any tuning, narrow enough to
// refuse a typo.
const (
	maxDurationMinutes = 24 * 60
	// maxWaves keeps the panel within servermission.DetailRowsMax: one
	// wave row, one row per revealed region, one next-wave row.
	maxWaves           = servermission.DetailRowsMax - 2
	maxIntervalMinutes = 12 * 60
	// maxReservationSeconds stays under the native ground lifetime
	// (grounditem.FixtureLifetime, 180 s): a reserved drop must outlive
	// its reservation.
	maxReservationSeconds = 120
	maxRegions            = 64
	maxRegionNameBytes    = 24
	maxAttempts           = 1000
	maxRetrySeconds       = 600
	maxRetryWindowSeconds = 1800
	maxSpacingMetres      = 500
	maxPerWave            = 40
	// maxGroundsPerWave bounds huntingGrounds.perWave.
	maxGroundsPerWave = 8
	// maxZoneRadiusMetres bounds mapZone.radiusMetres (the Enraged
	// hunt's bound).
	maxZoneRadiusMetres = 2000
	maxWaveChests       = 60
	maxChestHP          = 1000
	maxDraws            = 8
	maxModelScale       = 4
	maxRingSlot         = 3
	maxLootEntries      = 64
	maxLootQuantity     = 9999
	maxPools            = 8
	maxPoolItems        = 32
	maxLootWeight       = 1000000
	// maxChestHonor bounds the Activity Honor one chest pays its winner.
	maxChestHonor = 100
)

/*
================
Params
================
*/
type Params struct {
	DurationMinutes     int            `json:"durationMinutes"`
	Waves               int            `json:"waves"`
	WaveIntervalMinutes int            `json:"waveIntervalMinutes"`
	ReservationSeconds  int            `json:"reservationSeconds"`
	Regions             []RegionParams `json:"regions"`
	Spawn               SpawnParams    `json:"spawn"`
	Chests              ChestsParams   `json:"chests"`
	// Pools names lists of items a loot entry may hand out one of,
	// uniformly (LootEntry.Pool; owner, 2026-12-22).
	Pools map[string][]string `json:"pools,omitempty"`
	// HuntingGrounds, when set, places each wave in hunting grounds
	// rather than anywhere in one region (owner, 2026-12-22).
	HuntingGrounds *HuntingGroundsParams `json:"huntingGrounds"`
	// MapZone, with HuntingGrounds, marks each ground with chests left
	// on the world map (absent: none).
	MapZone *MapZoneParams `json:"mapZone"`
}

/*
================
MapZoneParams

The circle an old client draws around a ground's standing chests; a
client with the world map guide tints the ground itself.
================
*/
type MapZoneParams struct {
	RadiusMetres int `json:"radiusMetres"`
}

/*
================
HuntingGroundsParams

A wave draws PerWave hunting grounds (a region and an ordinary monster
nesting in it) among every region's, and deals its chests evenly over
them: the wave size must split evenly.
================
*/
type HuntingGroundsParams struct {
	PerWave int `json:"perWave"`
}

/*
================
RegionParams

One area a wave may fall on: Name is what players read ("Hotan");
Field is the regioninfo.txt #FIELD section that holds its ground, as
the client spells it ("호탄필드").
================
*/
type RegionParams struct {
	Name  string `json:"name"`
	Field string `json:"field"`
}

/*
================
SpawnParams

The search's bound and its retries (the Enraged hunt's), and the least
distance between two chests of one event.
================
*/
type SpawnParams struct {
	MaxAttempts        int `json:"maxAttempts"`
	RetrySeconds       int `json:"retrySeconds"`
	RetryWindowSeconds int `json:"retryWindowSeconds"`
	MinSpacingMetres   int `json:"minSpacingMetres"`
}

/*
================
ChestsParams
================
*/
type ChestsParams struct {
	Bronze ChestParams `json:"bronze"`
	Silver ChestParams `json:"silver"`
	Golden ChestParams `json:"golden"`
}

/*
================
ChestParams

One rarity: how many stand in each wave, the hits it takes, how many
items it holds, the monster row whose model it wears and at what size,
its ground ring, its reward table, and the Activity Honor its winner
earns (0: none; paid only while SRO_ACTIVITY_HONOR is on).
================
*/
type ChestParams struct {
	PerWave    int         `json:"perWave"`
	HP         int         `json:"hp"`
	Draws      int         `json:"draws"`
	Model      string      `json:"model"`
	ModelScale float64     `json:"modelScale"`
	Ring       *RingParams `json:"ring"`
	Loot       []LootEntry `json:"loot"`
	Honor      int         `json:"honor"`
}

/*
================
RingParams

A native selection ring texture (slot 0..3: grey, green, blue, orange)
and the RGB it is multiplied by, as the Enraged ring.
================
*/
type RingParams struct {
	Slot uint8      `json:"slot"`
	Tint [3]float64 `json:"tint"`
}

/*
================
LootEntry

One reward a chest may hold: the item's codename, or a pool (one of
Params.Pools) whose models it hands out one of, uniformly; how many;
and its weight in the draw. A pool weighs its entry's weight whatever
its size, and the model drawn comes at the entry's quantity.
================
*/
type LootEntry struct {
	Codename string `json:"codename,omitempty"`
	Pool     string `json:"pool,omitempty"`
	Quantity int    `json:"quantity"`
	Weight   int    `json:"weight"`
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
Params.chest

The params of one rarity.
================
*/
func (p Params) chest(rarity monster.TreasureRarity) ChestParams {
	switch rarity {
	case monster.TreasureBronze:
		return p.Chests.Bronze
	case monster.TreasureSilver:
		return p.Chests.Silver
	}
	return p.Chests.Golden
}

/*
================
Params.waveSize
================
*/
func (p Params) waveSize() int {
	return p.Chests.Bronze.PerWave + p.Chests.Silver.PerWave + p.Chests.Golden.PerWave
}

/*
================
Params.validate

Everything but the fields, the items and the boot's chests, which need
the world (Handler.Validate).
================
*/
func (p Params) validate() error {
	checks := []struct {
		field       string
		v, min, max int
	}{
		{"durationMinutes", p.DurationMinutes, 1, maxDurationMinutes},
		{"waves", p.Waves, 1, maxWaves},
		{"waveIntervalMinutes", p.WaveIntervalMinutes, 1, maxIntervalMinutes},
		{"reservationSeconds", p.ReservationSeconds, 0, maxReservationSeconds},
		{"regions", len(p.Regions), 1, maxRegions},
		{"spawn.maxAttempts", p.Spawn.MaxAttempts, 1, maxAttempts},
		{"spawn.retrySeconds", p.Spawn.RetrySeconds, 1, maxRetrySeconds},
		{"spawn.retryWindowSeconds", p.Spawn.RetryWindowSeconds, 0, maxRetryWindowSeconds},
		{"spawn.minSpacingMetres", p.Spawn.MinSpacingMetres, 0, maxSpacingMetres},
	}
	for _, c := range checks {
		if c.v < c.min || c.v > c.max {
			return fmt.Errorf("%s %d is outside [%d, %d]", c.field, c.v, c.min, c.max)
		}
	}
	// Every wave starts while the event runs: the last one strictly
	// before its end, so its chests can be found at all.
	if last := (p.Waves - 1) * p.WaveIntervalMinutes; last >= p.DurationMinutes {
		return fmt.Errorf("wave %d would start at minute %d, at or after the event's end (durationMinutes %d)", p.Waves, last, p.DurationMinutes)
	}
	if err := p.validateRegions(); err != nil {
		return err
	}
	if err := p.validatePools(); err != nil {
		return err
	}
	for _, rarity := range monster.TreasureRarities {
		if err := p.chest(rarity).validate(rarity.Key(), p.Pools); err != nil {
			return err
		}
	}
	if size := p.waveSize(); size < 1 || size > maxWaveChests {
		return fmt.Errorf("a wave holds %d chests; it must hold 1 to %d", size, maxWaveChests)
	}
	return p.validateHuntingGrounds()
}

/*
================
Params.validateHuntingGrounds
================
*/
func (p Params) validateHuntingGrounds() error {
	if p.MapZone != nil && (p.HuntingGrounds == nil || p.MapZone.RadiusMetres < 1 || p.MapZone.RadiusMetres > maxZoneRadiusMetres) {
		return fmt.Errorf("mapZone needs huntingGrounds and a radiusMetres in [1, %d]", maxZoneRadiusMetres)
	}
	if p.HuntingGrounds == nil {
		return nil
	}
	if per := p.HuntingGrounds.PerWave; per < 1 || per > maxGroundsPerWave {
		return fmt.Errorf("huntingGrounds.perWave %d is outside [1, %d]", per, maxGroundsPerWave)
	}
	if p.waveSize()%p.HuntingGrounds.PerWave != 0 {
		return fmt.Errorf("huntingGrounds.perWave %d does not split the wave's %d chests evenly", p.HuntingGrounds.PerWave, p.waveSize())
	}
	return nil
}

/*
================
Params.validateRegions
================
*/
func (p Params) validateRegions() error {
	names, fields := map[string]bool{}, map[string]bool{}
	for i, region := range p.Regions {
		if region.Name == "" || len(region.Name) > maxRegionNameBytes || region.Field == "" {
			return fmt.Errorf("regions[%d] needs a name (at most %d bytes) and a field", i, maxRegionNameBytes)
		}
		if names[region.Name] || fields[region.Field] {
			return fmt.Errorf("regions[%d] repeats the name %q or the field %q", i, region.Name, region.Field)
		}
		names[region.Name], fields[region.Field] = true, true
	}
	return nil
}

/*
================
ChestParams.validate
================
*/
func (c ChestParams) validate(key string, pools map[string][]string) error {
	checks := []struct {
		field       string
		v, min, max int
	}{
		{"perWave", c.PerWave, 0, maxPerWave},
		{"hp", c.HP, 1, maxChestHP},
		{"draws", c.Draws, 1, maxDraws},
		{"loot", len(c.Loot), 1, maxLootEntries},
		{"honor", c.Honor, 0, maxChestHonor},
	}
	for _, check := range checks {
		if check.v < check.min || check.v > check.max {
			return fmt.Errorf("chests.%s.%s %d is outside [%d, %d]", key, check.field, check.v, check.min, check.max)
		}
	}
	if c.Model == "" || c.ModelScale <= 0 || c.ModelScale > maxModelScale {
		return fmt.Errorf("chests.%s needs a model and a modelScale in (0, %d]", key, maxModelScale)
	}
	if c.Ring != nil && !c.Ring.valid() {
		return fmt.Errorf("chests.%s.ring: slot 0..%d and a tint in [0, 1]", key, maxRingSlot)
	}
	// Drawn without replacement: a chest holding more draws than its
	// table has distinct items could never be filled.
	if c.Draws > len(c.Loot) {
		return fmt.Errorf("chests.%s draws %d items from a table of %d", key, c.Draws, len(c.Loot))
	}
	return validateLoot(key, c.Loot, pools)
}

/*
================
RingParams.valid
================
*/
func (r RingParams) valid() bool {
	if r.Slot > maxRingSlot {
		return false
	}
	for _, channel := range r.Tint {
		if channel < 0 || channel > 1 {
			return false
		}
	}
	return true
}

/*
================
validateLoot

Every entry names a distinct item or pool, a quantity and a positive
weight.
================
*/
func validateLoot(key string, entries []LootEntry, pools map[string][]string) error {
	seen := map[string]bool{}
	for i, entry := range entries {
		if (entry.Codename == "") == (entry.Pool == "") {
			return fmt.Errorf("chests.%s.loot[%d] names a codename or a pool, not both and not neither", key, i)
		}
		if _, known := pools[entry.Pool]; entry.Pool != "" && !known {
			return fmt.Errorf("chests.%s.loot[%d] names no pool %q", key, i, entry.Pool)
		}
		name := entry.name()
		if seen[name] {
			return fmt.Errorf("chests.%s.loot[%d] names %q twice or empty", key, i, name)
		}
		seen[name] = true
		if entry.Quantity < 1 || entry.Quantity > maxLootQuantity || entry.Weight < 1 || entry.Weight > maxLootWeight {
			return fmt.Errorf("chests.%s.loot[%d] (%s): quantity 1..%d and weight 1..%d", key, i, entry.name(), maxLootQuantity, maxLootWeight)
		}
	}
	return nil
}

/*
================
LootEntry.name

The entry's identity in its table: its codename, or "pool <name>".
================
*/
func (e LootEntry) name() string {
	if e.Pool != "" {
		return "pool " + e.Pool
	}
	return e.Codename
}

/*
================
LootEntry.models

The items the entry may hand out: its codename, or its pool's models.
================
*/
func (e LootEntry) models(pools map[string][]string) []string {
	if e.Pool != "" {
		return pools[e.Pool]
	}
	return []string{e.Codename}
}

/*
================
Params.validatePools

Each pool is named and holds 1 to maxPoolItems distinct items.
================
*/
func (p Params) validatePools() error {
	if len(p.Pools) > maxPools {
		return fmt.Errorf("pools holds %d pools; at most %d", len(p.Pools), maxPools)
	}
	for name, models := range p.Pools {
		if name == "" || len(models) < 1 || len(models) > maxPoolItems {
			return fmt.Errorf("pools.%s holds %d items; a named pool holds 1 to %d", name, len(models), maxPoolItems)
		}
		if err := validatePoolModels(name, models); err != nil {
			return err
		}
	}
	return nil
}

/*
================
validatePoolModels
================
*/
func validatePoolModels(name string, models []string) error {
	seen := map[string]bool{}
	for _, model := range models {
		if model == "" || seen[model] {
			return fmt.Errorf("pools.%s names %q twice or empty", name, model)
		}
		seen[model] = true
	}
	return nil
}

/*
================
Params.bootChests

The chest references the params ask the boot to build.
================
*/
func (p Params) bootChests() []monster.TreasureChestSpec {
	specs := make([]monster.TreasureChestSpec, 0, len(monster.TreasureRarities))
	for _, rarity := range monster.TreasureRarities {
		c := p.chest(rarity)
		spec := monster.TreasureChestSpec{Rarity: rarity, Name: chestName(rarity), MaxHP: uint32(c.HP),
			Model: c.Model, ModelScale: c.ModelScale}
		if c.Ring != nil {
			spec.Ring = monster.TreasureRing{Shown: true, Slot: c.Ring.Slot, Tint: c.Ring.Tint}
		}
		specs = append(specs, spec)
	}
	return specs
}

/*
================
chestName

The chest's name over its head and in its target window.
================
*/
func chestName(rarity monster.TreasureRarity) string {
	switch rarity {
	case monster.TreasureBronze:
		return "Bronze Treasure Chest"
	case monster.TreasureSilver:
		return "Silver Treasure Chest"
	}
	return "Golden Treasure Chest"
}

/*
================
sameChests

The boot keeps a chest's size as a float32 (TreasureLook), so sizes
compare at that precision: 1.2 read back is 1.2000000476837158.
================
*/
func sameChests(a, b []monster.TreasureChestSpec) bool {
	if len(a) != len(b) {
		return false
	}
	for i := range a {
		x, y := a[i], b[i]
		x.ModelScale, y.ModelScale = float64(float32(x.ModelScale)), float64(float32(y.ModelScale))
		if x != y {
			return false
		}
	}
	return true
}

/*
================
BootChests

The chest references the boot builds, read from the operator file
before the engine opens (enterworld bootstrap): the ones every enabled
Treasure Rush definition names. Nil when none does; an error when two
disagree or one does not parse or validate, since the boot cannot build
two sets of chests.
================
*/
func BootChests(file []byte) ([]monster.TreasureChestSpec, error) {
	var config struct {
		Events []servermission.EventDef `json:"events"`
	}
	if err := json.Unmarshal(file, &config); err != nil {
		return nil, fmt.Errorf("server missions file: %w", err)
	}
	var out []monster.TreasureChestSpec
	for _, def := range config.Events {
		if def.Kind != Kind || def.Disabled {
			continue
		}
		params, err := paramsOf(def)
		if err != nil {
			return nil, err
		}
		if err := params.validate(); err != nil {
			return nil, fmt.Errorf("%s: %w", def.ID, err)
		}
		chests := params.bootChests()
		if out != nil && !sameChests(out, chests) {
			return nil, fmt.Errorf("%s: its chests differ from another Treasure Rush's", def.ID)
		}
		out = chests
	}
	return out, nil
}
