/*
===========================================================================

rewards.go - the hunt's ranked rewards block

Port-only, custom (SRO_SERVER_MISSIONS; owner, 2026-12-22). With a
rewards block, each unique's death rewards its best entries (a party,
ranked by the damage it struck as a party, or a player alone, and at
least minDamagePercent of all the damage struck) instead of the single
native winner: rank 1 takes the unique's classic loot, every lower rank
its own draw of the ordinary loot kept at its ordinaryLootPercent, every
rank its Moon and Sun seals (the seals table replaces the native Moon
and Sun draws and the pity) and its count from the Enraged Bonus Loot
table, and everything lands reserved to the entry's eligible members
for reservationSeconds (owner, Phase 4 review, 2026-12-22). Without the block a unique's death rewards as a
native one does. The settlement lives in the action runtime
(action/enraged_settlement.go); this file only checks the block and
resolves it into the units the world speaks, which ride every spawn
request so a running hunt keeps the rules it was started with.

===========================================================================
*/
package enragedhunt

import (
	"encoding/json"
	"fmt"
	"math"

	"opensro.online/server/internal/game/servermission"
	"opensro.online/server/internal/game/servermission/rewarddraw"
)

// Bounds of the block, wide enough for any tuning, narrow enough to
// refuse a typo.
const (
	// maxRewardRanks bounds bonusDraws (the owner ranks three).
	maxRewardRanks = 8
	// maxTenureSeconds bounds eligibility.partyTenureSeconds.
	maxTenureSeconds = 3600
	// maxRewardRangeMetres bounds eligibility.rangeMetres.
	maxRewardRangeMetres = 2000
	// maxDeadGraceSeconds bounds eligibility.deadGraceSeconds.
	maxDeadGraceSeconds = 3600
	// maxReservationSeconds is the native ground decay (180 s): a
	// reservation past it would outlive its items.
	maxReservationSeconds = 180
	// maxBonusEntries bounds bonusLoot.
	maxBonusEntries = 64
	// msPerSecondReward converts the block's seconds.
	msPerSecondReward = 1000
	// maxGuaranteedSeals bounds a tier's guaranteed seals per rank.
	maxGuaranteedSeals = 8
	// maxSealChances bounds a tier's extra draws per rank.
	maxSealChances = 8
	// fullPercent is every kill, every item.
	fullPercent = 100
	// basisPointsPerPercent and partsPerMillionPerPercent convert the
	// owner's percents into the world's integer units.
	basisPointsPerPercent     = 100
	partsPerMillionPerPercent = 10000
	// maxRankHonorPoints bounds a rank's Activity Honor per member.
	maxRankHonorPoints = 1000
)

/*
================
RewardsParams

The event's rewards block: who is eligible, how long the drops stay
reserved, how many bonus draws each rank makes (its length is the
number of rewarded ranks), and the bonus table with its pools.
================
*/
type RewardsParams struct {
	Eligibility        EligibilityParams   `json:"eligibility"`
	ReservationSeconds int                 `json:"reservationSeconds"`
	BonusDraws         []int               `json:"bonusDraws"`
	Pools              map[string][]string `json:"pools,omitempty"`
	BonusLoot          []rewarddraw.Entry  `json:"bonusLoot"`
	// MinDamagePercent is the share of all the damage struck (every
	// entry's, eligible or not) an entry needs to be ranked at all.
	MinDamagePercent float64 `json:"minDamagePercent"`
	// Seals, one per rank, replaces the native Moon and Sun draws and
	// the seal pity; absent, the native seals stay.
	Seals []SealRankParams `json:"seals,omitempty"`
	// OrdinaryLootPercent, one per rank, keeps each item of the rank's
	// own ordinary loot draw at that chance; rank 1's is the classic
	// loot whole (100). Absent, rank 1 alone takes loot.
	OrdinaryLootPercent []float64 `json:"ordinaryLootPercent,omitempty"`
	// HonorPoints, one per rank, is the Activity Honor an eligible member
	// of the rank earns for the unique (source enraged-unique, permanent
	// balance only, under the existing global caps; PR B), in place of the
	// Unique hunts honor. Absent, that honor stays; zeros pay none.
	HonorPoints []int64 `json:"honorPoints,omitempty"`
	// HonorMinDamagePercent is the share of its own entry's damage a
	// member strikes itself to earn HonorPoints (its pets' and damage over
	// time included), so an idle character earns none. Loot does not ask.
	HonorMinDamagePercent float64 `json:"honorMinDamagePercent,omitempty"`
	// HonorMinHealPercent is a healer's way to earn the same points: the
	// share it healed of the HP the unique took from its party's fighters.
	HonorMinHealPercent float64 `json:"honorMinHealPercent,omitempty"`
}

/*
================
SealRankParams

One rank's seals: its Sun and Moon draws.
================
*/
type SealRankParams struct {
	Sun  SealDrawParams `json:"sun"`
	Moon SealDrawParams `json:"moon"`
}

/*
================
SealDrawParams

One tier's seals for a rank: Guaranteed every kill, plus one more for
each of ChancesPercent won, every draw independent.
================
*/
type SealDrawParams struct {
	Guaranteed     int       `json:"guaranteed"`
	ChancesPercent []float64 `json:"chancesPercent,omitempty"`
}

/*
================
EligibilityParams

A ranked entry's member is rewarded when it stood in the party for
partyTenureSeconds without a break (a player alone is exempt), stands
within rangeMetres of the death on the flat, and is alive or dead for
at most deadGraceSeconds.
================
*/
type EligibilityParams struct {
	PartyTenureSeconds int `json:"partyTenureSeconds"`
	RangeMetres        int `json:"rangeMetres"`
	DeadGraceSeconds   int `json:"deadGraceSeconds"`
}

/*
================
Rewards

The block resolved for the world: milliseconds and world units. It
rides SpawnRequest.Rewards; nil is a native unique.
================
*/
type Rewards struct {
	TenureMs      int64
	RangeUnits    float64
	DeadGraceMs   int64
	ReservationMs int64
	BonusDraws    []int
	Pools         map[string][]string
	BonusLoot     []rewarddraw.Entry
	// MinShareBP is MinDamagePercent in basis points.
	MinShareBP uint32
	// Seals is one rule per rank; nil keeps the native seals.
	Seals []SealRank
	// OrdinaryKeepPPM is each rank's keep chance in parts per million;
	// nil, rank 1 alone takes loot.
	OrdinaryKeepPPM []uint32
	// HonorPoints is each rank's Activity Honor per eligible member;
	// nil, none. HonorMinShareBP and HonorMinHealBP are
	// HonorMinDamagePercent and HonorMinHealPercent in basis points.
	HonorPoints     []int64
	HonorMinShareBP uint32
	HonorMinHealBP  uint32
}

/*
================
SealRank

One rank's seals in world units.
================
*/
type SealRank struct {
	Sun, Moon SealDraw
}

/*
================
SealDraw

One tier's guaranteed seals and its extra chances in parts per million.
================
*/
type SealDraw struct {
	Guaranteed int
	ChancesPPM []uint32
}

/*
================
RewardsParams.validate

The block's shape; its items need the world (Handler.checkRewardItems).
================
*/
func (r *RewardsParams) validate() error {
	if r == nil {
		return nil
	}
	checks := []struct {
		field    string
		v        int
		min, max int
	}{
		{"rewards.eligibility.partyTenureSeconds", r.Eligibility.PartyTenureSeconds, 0, maxTenureSeconds},
		{"rewards.eligibility.rangeMetres", r.Eligibility.RangeMetres, 1, maxRewardRangeMetres},
		{"rewards.eligibility.deadGraceSeconds", r.Eligibility.DeadGraceSeconds, 0, maxDeadGraceSeconds},
		{"rewards.reservationSeconds", r.ReservationSeconds, 1, maxReservationSeconds},
		{"rewards.bonusDraws", len(r.BonusDraws), 1, maxRewardRanks},
		{"rewards.bonusLoot", len(r.BonusLoot), 1, maxBonusEntries},
	}
	for _, c := range checks {
		if c.v < c.min || c.v > c.max {
			return fmt.Errorf("%s %d is outside [%d, %d]", c.field, c.v, c.min, c.max)
		}
	}
	for rank, draws := range r.BonusDraws {
		if draws < 0 || draws > len(r.BonusLoot) {
			return fmt.Errorf("rewards.bonusDraws[%d] %d is outside [0, %d] (the table's entries)", rank, draws, len(r.BonusLoot))
		}
	}
	if err := rewarddraw.ValidatePools(r.Pools); err != nil {
		return fmt.Errorf("rewards.%w", err)
	}
	if err := rewarddraw.ValidateTable("rewards.bonusLoot", r.BonusLoot, r.Pools); err != nil {
		return err
	}
	if err := checkPercent("rewards.minDamagePercent", r.MinDamagePercent); err != nil {
		return err
	}
	if err := r.validateSeals(); err != nil {
		return err
	}
	if err := r.validateOrdinary(); err != nil {
		return err
	}
	return r.validateHonor()
}

/*
================
FileHonor

The honor rules of the operator file, for the public rules: the rewards
of the first enabled Enraged Unique Hunt that pays any honor; nil when
none does.
================
*/
func FileHonor(file []byte) (*RewardsParams, error) {
	var config struct {
		Events []servermission.EventDef `json:"events"`
	}
	if err := json.Unmarshal(file, &config); err != nil {
		return nil, fmt.Errorf("server missions file: %w", err)
	}
	for _, def := range config.Events {
		if def.Kind != Kind || def.Disabled {
			continue
		}
		params, err := paramsOf(def)
		if err != nil {
			return nil, err
		}
		if params.Rewards != nil && len(params.Rewards.HonorPoints) > 0 {
			return params.Rewards, nil
		}
	}
	return nil, nil
}

/*
================
RewardsParams.validateHonor

One amount per rank when present, each bounded, and both minimum
shares above nothing: without one every idle member would earn.
================
*/
func (r *RewardsParams) validateHonor() error {
	if r.HonorPoints == nil {
		return nil
	}
	if len(r.HonorPoints) != len(r.BonusDraws) {
		return fmt.Errorf("rewards.honorPoints has %d ranks, bonusDraws %d", len(r.HonorPoints), len(r.BonusDraws))
	}
	for rank, points := range r.HonorPoints {
		if points < 0 || points > maxRankHonorPoints {
			return fmt.Errorf("rewards.honorPoints[%d] %d is outside [0, %d]", rank, points, maxRankHonorPoints)
		}
	}
	if err := checkHonorMinimum("rewards.honorMinDamagePercent", r.HonorMinDamagePercent); err != nil {
		return err
	}
	return checkHonorMinimum("rewards.honorMinHealPercent", r.HonorMinHealPercent)
}

/*
================
checkHonorMinimum
================
*/
func checkHonorMinimum(field string, percent float64) error {
	if err := checkPercent(field, percent); err != nil {
		return err
	}
	if units(percent, basisPointsPerPercent) == 0 {
		return fmt.Errorf("%s %g: honorPoints need a minimum above 0", field, percent)
	}
	return nil
}

/*
================
RewardsParams.validateSeals

One rule per rank when present, each tier's guarantee and chances
bounded.
================
*/
func (r *RewardsParams) validateSeals() error {
	if r.Seals == nil {
		return nil
	}
	if len(r.Seals) != len(r.BonusDraws) {
		return fmt.Errorf("rewards.seals has %d ranks, bonusDraws %d", len(r.Seals), len(r.BonusDraws))
	}
	for rank, seals := range r.Seals {
		if err := seals.Sun.validate(fmt.Sprintf("rewards.seals[%d].sun", rank)); err != nil {
			return err
		}
		if err := seals.Moon.validate(fmt.Sprintf("rewards.seals[%d].moon", rank)); err != nil {
			return err
		}
	}
	return nil
}

/*
================
SealDrawParams.validate
================
*/
func (d SealDrawParams) validate(field string) error {
	if d.Guaranteed < 0 || d.Guaranteed > maxGuaranteedSeals {
		return fmt.Errorf("%s.guaranteed %d is outside [0, %d]", field, d.Guaranteed, maxGuaranteedSeals)
	}
	if len(d.ChancesPercent) > maxSealChances {
		return fmt.Errorf("%s.chancesPercent holds %d draws, at most %d", field, len(d.ChancesPercent), maxSealChances)
	}
	for i, chance := range d.ChancesPercent {
		if err := checkPercent(fmt.Sprintf("%s.chancesPercent[%d]", field, i), chance); err != nil {
			return err
		}
	}
	return nil
}

/*
================
RewardsParams.validateOrdinary

One percent per rank when present, rank 1's the classic loot whole.
================
*/
func (r *RewardsParams) validateOrdinary() error {
	if r.OrdinaryLootPercent == nil {
		return nil
	}
	if len(r.OrdinaryLootPercent) != len(r.BonusDraws) {
		return fmt.Errorf("rewards.ordinaryLootPercent has %d ranks, bonusDraws %d", len(r.OrdinaryLootPercent), len(r.BonusDraws))
	}
	if r.OrdinaryLootPercent[0] != fullPercent {
		return fmt.Errorf("rewards.ordinaryLootPercent[0] %g: rank 1 takes the classic loot whole (%d)", r.OrdinaryLootPercent[0], fullPercent)
	}
	for rank, percent := range r.OrdinaryLootPercent {
		if err := checkPercent(fmt.Sprintf("rewards.ordinaryLootPercent[%d]", rank), percent); err != nil {
			return err
		}
	}
	return nil
}

/*
================
checkPercent
================
*/
func checkPercent(field string, percent float64) error {
	if math.IsNaN(percent) || percent < 0 || percent > fullPercent {
		return fmt.Errorf("%s %g is outside [0, %d]", field, percent, fullPercent)
	}
	return nil
}

/*
================
units

percent in units of per (100 basis points, 10000 parts per million).
================
*/
func units(percent float64, per float64) uint32 {
	return uint32(math.Round(percent * per))
}

/*
================
RewardsParams.Resolve

The block in world units; nil for no block. Every spawn request carries
it; the reward simulation (sro-gameworld) reads the shipped file's.
================
*/
func (r *RewardsParams) Resolve() *Rewards {
	if r == nil {
		return nil
	}
	return &Rewards{
		TenureMs:        int64(r.Eligibility.PartyTenureSeconds) * msPerSecondReward,
		RangeUnits:      float64(r.Eligibility.RangeMetres * worldUnitsPerMetre),
		DeadGraceMs:     int64(r.Eligibility.DeadGraceSeconds) * msPerSecondReward,
		ReservationMs:   int64(r.ReservationSeconds) * msPerSecondReward,
		BonusDraws:      append([]int(nil), r.BonusDraws...),
		Pools:           r.Pools,
		BonusLoot:       append([]rewarddraw.Entry(nil), r.BonusLoot...),
		MinShareBP:      units(r.MinDamagePercent, basisPointsPerPercent),
		Seals:           r.resolveSeals(),
		OrdinaryKeepPPM: r.resolveOrdinary(),
		HonorPoints:     append([]int64(nil), r.HonorPoints...),
		HonorMinShareBP: units(r.HonorMinDamagePercent, basisPointsPerPercent),
		HonorMinHealBP:  units(r.HonorMinHealPercent, basisPointsPerPercent),
	}
}

/*
================
RewardsParams.resolveSeals
================
*/
func (r *RewardsParams) resolveSeals() []SealRank {
	if r.Seals == nil {
		return nil
	}
	out := make([]SealRank, 0, len(r.Seals))
	for _, seals := range r.Seals {
		out = append(out, SealRank{Sun: seals.Sun.resolve(), Moon: seals.Moon.resolve()})
	}
	return out
}

/*
================
SealDrawParams.resolve
================
*/
func (d SealDrawParams) resolve() SealDraw {
	out := SealDraw{Guaranteed: d.Guaranteed, ChancesPPM: []uint32{}}
	for _, chance := range d.ChancesPercent {
		out.ChancesPPM = append(out.ChancesPPM, units(chance, partsPerMillionPerPercent))
	}
	return out
}

/*
================
RewardsParams.resolveOrdinary
================
*/
func (r *RewardsParams) resolveOrdinary() []uint32 {
	if r.OrdinaryLootPercent == nil {
		return nil
	}
	out := make([]uint32, 0, len(r.OrdinaryLootPercent))
	for _, percent := range r.OrdinaryLootPercent {
		out = append(out, units(percent, partsPerMillionPerPercent))
	}
	return out
}

/*
================
Handler.checkRewardItems

Every item the bonus table may hand out, at its entry's quantity,
against the world's item rules (the drop rules any monster drop meets,
and pickability).
================
*/
func (h Handler) checkRewardItems(id string, r *RewardsParams) error {
	if r == nil {
		return nil
	}
	for _, entry := range r.BonusLoot {
		for _, model := range entry.Models(r.Pools) {
			if err := h.World.CheckItem(model, entry.Quantity); err != nil {
				return fmt.Errorf("%s: rewards.bonusLoot %s: %s: %w", id, entry.Name(), model, err)
			}
		}
	}
	return nil
}
