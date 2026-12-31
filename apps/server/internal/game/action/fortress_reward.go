/*
===========================================================================

fortress_reward.go - the fortress war-end rewards (#4978)

Later-native (v1.188), port-only behind SRO_FORTRESS_WAR_REWARD: when a
fortress's war ends, the guild left holding it is paid from the
operator's reward table (siegefortressrewards.txt beside the other
siege textdata). One row names a fortress, a kind and an amount:

	type 1  an item (its reference id, x its count) to the holder
	        guild's master, wherever he stands; an offline master,
	        a missing master and an unknown item are skipped
	type 5  experience to the holder's members standing in the
	        fortress world: the level row's monster-experience basis
	        times the row's value, paid as the fixed amount it names
	        (GrantFixedExperience, never the shard's growth rates).
	        While the holder stands in an alliance, the alliance's
	        members present are paid instead

Any other kind pays nothing. Without the file the shard pays its own
default (port-only, custom: the wave 1 "Earn, Don't Buy" rework): one
type 5 row of value 1 for every fortress, one monster-experience basis
to each member present. It has no type 1 row: an item sent that way
would arrive without the character-bound mark. An operator's file,
even an empty one, replaces the default whole.

The payment runs once per war end, from
the war-end settle (settleFortressWar), defended fortresses included;
an unwired table (the switch off) leaves the settle byte-identical.

===========================================================================
*/
package action

import (
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"strconv"
	"strings"

	log "github.com/sirupsen/logrus"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/inventory"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/social/union"
	"opensro.online/server/internal/game/world/instance"
)

// EnvFortressWarReward is the shard switch for the war-end rewards:
// "on" pays the configured table at each war end; anything else (the
// default) pays nothing.
const EnvFortressWarReward = "SRO_FORTRESS_WAR_REWARD"

// fortressRewardFile is the operator's reward table beside the other
// siege textdata (siegefortress.txt's neighbours in the data dir).
const fortressRewardFile = "siegefortressrewards.txt"

// The reward table's kinds (its RewardTypeID column).
const (
	// FortressRewardTypeItem pays an item to the holder guild's master.
	FortressRewardTypeItem uint8 = 1
	// FortressRewardTypeExperience pays level-scaled experience to the
	// holder's members present in the fortress world.
	FortressRewardTypeExperience uint8 = 5
)

// fortressRewardColumns is the table's width: Service, FortressID,
// RewardTypeID, RewardValue, RewardCount.
const fortressRewardColumns = 5

// The shard's default row for every fortress when the operator ships no
// table (wave 1): experience, one monster-experience basis per member.
const (
	fortressRewardDefaultValue uint32 = 1
	fortressRewardDefaultCount uint32 = 1
)

/*
================
FortressRewardRow

One configured payment: its kind, its value (an item reference id for
type 1, the experience multiple for type 5) and its item count.
================
*/
type FortressRewardRow struct {
	Type  uint8
	Value uint32
	Count uint32
}

/*
================
FortressWarRewardEnabled

Whether the shard switch pays the war-end rewards.
================
*/
func FortressWarRewardEnabled() bool {
	switch strings.ToLower(strings.TrimSpace(os.Getenv(EnvFortressWarReward))) {
	case "on", "1", "true":
		return true
	}
	return false
}

/*
================
ConfigureFortressRewards

Loads the operator's reward table from the data dir into the runtime.
An absent file installs the shard's default (defaultFortressRewards); a
malformed row fails the load, as the other siege tables' loaders fail.
================
*/
func (rt *Runtime) ConfigureFortressRewards(dir string) error {
	_, err := os.Stat(filepath.Join(dir, fortressRewardFile))
	if errors.Is(err, fs.ErrNotExist) {
		rt.FortressRewardRows = rt.defaultFortressRewards()
		return nil
	}
	if err != nil {
		return fmt.Errorf("siegefortressrewards: %w", err)
	}
	rows, err := loadFortressRewards(dir)
	if err != nil {
		return err
	}
	rt.FortressRewardRows = rows
	return nil
}

/*
================
defaultFortressRewards

One experience row for every fortress the runtime serves; none without
a fortress authority.
================
*/
func (rt *Runtime) defaultFortressRewards() map[uint32][]FortressRewardRow {
	out := map[uint32][]FortressRewardRow{}
	if rt.Fortresses == nil {
		return out
	}
	for fortressID := range rt.fortressWorlds() {
		out[fortressID] = []FortressRewardRow{{
			Type: FortressRewardTypeExperience, Value: fortressRewardDefaultValue, Count: fortressRewardDefaultCount}}
	}
	return out
}

/*
================
loadFortressRewards
================
*/
func loadFortressRewards(dir string) (map[uint32][]FortressRewardRow, error) {
	out := map[uint32][]FortressRewardRow{}
	rows := enterworld.ReadTextdataFile(filepath.Join(dir, fortressRewardFile))
	for i, r := range rows {
		if r[0] != "1" {
			continue
		}
		if len(r) < fortressRewardColumns {
			return nil, fmt.Errorf("siegefortressrewards row %d is truncated", i+1)
		}
		fortress, err := strconv.ParseUint(r[1], 10, 32)
		if err != nil {
			return nil, fmt.Errorf("siegefortressrewards row %d fortress: %w", i+1, err)
		}
		kind, err := strconv.ParseUint(r[2], 10, 8)
		if err != nil {
			return nil, fmt.Errorf("siegefortressrewards row %d kind: %w", i+1, err)
		}
		value, err := strconv.ParseUint(r[3], 10, 32)
		if err != nil {
			return nil, fmt.Errorf("siegefortressrewards row %d value: %w", i+1, err)
		}
		count, err := strconv.ParseUint(r[4], 10, 32)
		if err != nil {
			return nil, fmt.Errorf("siegefortressrewards row %d count: %w", i+1, err)
		}
		out[uint32(fortress)] = append(out[uint32(fortress)], FortressRewardRow{
			Type: uint8(kind), Value: uint32(value), Count: uint32(count)})
	}
	return out, nil
}

/*
================
payFortressWarRewards

One fortress's configured payments to the guild left holding it at a
war end. Nothing wired (the switch off) or nobody holding pays
nothing, so an unconfigured shard's war end is untouched.
================
*/
func (rt *Runtime) payFortressWarRewards(division string, fortressID uint32, holder int64, world instance.ID) {
	if holder == 0 {
		return
	}
	for _, row := range rt.FortressRewardRows[fortressID] {
		switch row.Type {
		case FortressRewardTypeItem:
			rt.payFortressRewardItem(division, holder, row)
		case FortressRewardTypeExperience:
			rt.payFortressRewardExperience(division, holder, world, row)
		default:
			log.WithField("kind", row.Type).Warn("fortress war reward: unknown reward kind skipped")
		}
	}
}

/*
================
payFortressRewardItem

The item row: the configured item, x its count, to the holder guild's
master through the ordinary grant planner (operator_grant.go), so
stacking and capacity are the inventory authority's. A full bag, a stall
or a trade keeps the item until it fits (heldreward.go, owner
2026-12-25). A master who is offline, a guild without one and an item the
data does not know are skipped, never fatal to the war end.
================
*/
func (rt *Runtime) payFortressRewardItem(division string, holder int64, row FortressRewardRow) {
	if rt.Guilds == nil || row.Count == 0 {
		return
	}
	refs := rt.deps.ItemReferences()
	if refs == nil {
		return
	}
	ref, ok := refs.ItemRefByID(row.Value)
	if !ok || ref == nil {
		log.WithField("item", row.Value).Warn("fortress war reward: the reward item is not in the item data; row skipped")
		return
	}
	_, members, ok := rt.Guilds.Guild(division, holder)
	if !ok {
		return
	}
	master := ""
	for _, member := range members {
		if member.Grade == domain.GuildLeaderGrade {
			master = member.Name
			break
		}
	}
	if master == "" {
		log.WithField("guild", holder).Warn("fortress war reward: the holder guild has no master; item row skipped")
		return
	}
	grant := []inventory.ItemAmount{{Codename: ref.Codename, Count: row.Count}}
	rt.grantOrHoldReward(division, master, matchReward{grants: grant, source: "fortress-war", label: "Fortress War"})
}

/*
================
payFortressRewardExperience

The experience row: every member of the paid side standing in the
fortress world gains the level basis times the row's value. The paid
side is the holder's alliance while it stands in one, else the holder
guild alone.
================
*/
func (rt *Runtime) payFortressRewardExperience(division string, holder int64, world instance.ID, row FortressRewardRow) {
	if rt.GrantFixedExperience == nil || row.Value == 0 {
		return
	}
	levels := rt.deps.LevelData()
	if levels == nil {
		return
	}
	alliance, allied := rt.Unions.Of(division, holder)
	for _, c := range rt.worldResidents(division, world) {
		if !fortressRewardRecipient(c, holder, alliance, allied) {
			continue
		}
		basis, ok := levels.MonsterExpBasis(rewardLevel(c))
		if !ok || basis <= 0 {
			continue
		}
		rt.grantFortressRewardExperience(division, c, basis*int64(row.Value))
	}
}

/*
================
fortressRewardRecipient

Whether a resident of the fortress world is on the paid side: the
holder's alliance while it stands in one, else its own guild.
================
*/
func fortressRewardRecipient(c *enterworld.Character, holder int64, alliance domain.AllianceRecord, allied bool) bool {
	if c.GuildID == nil || *c.GuildID == 0 {
		return false
	}
	if allied {
		return union.Holds(alliance, *c.GuildID)
	}
	return *c.GuildID == holder
}

/*
================
grantFortressRewardExperience

One member's fixed payment through the progression owner inside the
character's commit door, published as a level grant publishes: the
private frames to the member, their presentation to the division.
================
*/
func (rt *Runtime) grantFortressRewardExperience(division string, c *enterworld.Character, amount int64) {
	if amount <= 0 {
		return
	}
	var frames []wire.Frame
	rt.deps.Update(c, "fortress-war-reward", func() bool {
		var changed bool
		frames, changed = rt.GrantFixedExperience(c, amount)
		return changed
	})
	if len(frames) == 0 {
		return
	}
	if rt.PushCharacterFrames != nil {
		rt.PushCharacterFrames(division, c.Name, frames)
	}
	if rt.PushDivisionPeerFrames == nil {
		return
	}
	if broadcast := wire.ProgressionBroadcastFrames(frames); len(broadcast) > 0 {
		rt.PushDivisionPeerFrames(division, c.Name, broadcast)
	}
}
