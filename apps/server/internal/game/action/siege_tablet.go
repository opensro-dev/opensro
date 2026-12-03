/*
===========================================================================

siege_tablet.go - the fortress tablets, guard scrolls and flags: a siege summon for the user's guild

The ten tablet kinds (TID 3/3/3/6, ITEM_FORT_TABLET_*, made by the
fortress trainer) summon the fortress war's own monsters (MOB_FW_*). The
v1.150 client (CIFInventory_ExecuteItemAction 696EE8, TID4 6) sends the
use once the player picked a ground point, appending {u32 fortress,
u16 region, f32 x, y, z}: its war participation fortress and that point.
Like every item with a COOLTIME, a tablet is first refused 0x185B while
its group's reuse delay runs (every tablet declares group 0xF0); a
successful use starts it. The v1.188 server's expendable use then sends
TID4 6 to the same siege summon check as the guard scrolls, which
judges, in order:

  - no fortress war running: 0x18E2 (a guard scroll is refused 0x18EE
    the other way round)
  - the guild check with no side rule (any guild): no guild or no
    member row 2, the member's fortress role outside the item's Param5
    mask 0x18E6
  - the point farther from the user than the item's Range: 0x18D8
  - a point no monster can stand on: 0x18D9
  - Desc1 empty ("xxx") or no such monster: 5
  - the fortress's siegefortressguard.txt rows not listing that monster:
    0x18E7
  - no row of the monster's level group (characterdata column 4) for the
    user's level: 0x1811
  - an unknown fortress: 0x18D7

There is no guard-cap check (the guard scrolls' 0x18EF). The monster is
the level group's row for the user's level, raised at the point with the
user's guild as its owner (the siege object add query), so its targets
are that guild's enemies (monster.Instance.SiegeGuildID).

The guard scrolls (TID 3/3/3/7, ITEM_COS_GUARD_*: Chinese, European and
Islamic spear, bow, chakram and dagger) take the same path, with the
same tail (the client appends it for TID4 7 at 696E46 as well), with
three differences:

  - they are placed before the war: a running fortress war refuses
    0x18EE;
  - the guild check demands a fortress holder (0x18E5);
  - after the fortress lookup, the fortress's standing guards reaching
    its row's guard cap (siegefortress.txt column 9, the byte +0x7C)
    refuse 0x18EF.

The guard (COS_GUARD_*, TID 1/2/4, a CICGuard to the client) is the
level row of the scroll's param's group (COS_GUARD_CH_BOW_01_001 for
the first Chinese bow), owned by the user's guild; its spawn row names
that guild (client 855F80).

The fortress flags (TID 3/3/3/9, ITEM_FORT_AGGRESSIVE_FLAG,
_DEFENSIVE_ and _HEALING_) take the same path again: the client appends
the guard scroll's tail for TID4 9 too, and the server's TID4 9 case is
the same check without the summon list and the level row. In order:
no fortress war running 0x18E2; the guild check with no side rule; the
point out of Range 0x18D8; a point no monster can stand on 0x18D9;
Desc1 empty or no such object 5; an unknown fortress 0x18D7. The flag
(STRUCTURE_*_FLAG, TID 1/2/4/2, monster.SiegeFlag) is Desc1's own row,
raised at the point with the user's guild as its owner. It never
fights; its default skill is a standing aura the structure aura lane
(fortress_structure_aura.go) keeps on its guild's side at war, and it
falls to its enemies like any siege object.

INFERENCE: the native count walks the fortress's own siege objects; the
port counts the living guards of the user's world, where the summon
lands (a fortress world holds one fortress).

INFERENCE: the native spot test asks the navigation mesh about the point;
the port asks the monster spawn's ground sampler, the test every spawn
lands through. Natively the monster stands in the world at the point; the
port raises it in the user's own population, the world the point is in.

The raised object is a summoned siege object: the tablet monster
carries its kind's 20-minute countdown (the guards stand without
one), its guild can dismiss it (action 0x16), and its stored row is
written with the summon and released when it leaves
(fortress_siege_objects.go).

===========================================================================
*/
package action

import (
	"encoding/binary"
	"fmt"
	"math"
	"path/filepath"
	"strconv"
	"strings"

	log "github.com/sirupsen/logrus"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/instance"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/simulation"
)

const (
	// siegeTabletTailBytes is {fortress u32, region u16, x, y, z f32}.
	siegeTabletTailBytes = 18

	// Low bytes of the tablets' own refusals; the war, role, range and
	// fortress refusals are the manuals' (siege_manual.go).
	siegeTabletBadSpot        uint8 = 0xd9 // 0x18D9
	siegeTabletUnknownMonster uint8 = 0x05
	siegeTabletNotListed      uint8 = 0xe7 // 0x18E7
	siegeTabletNoLevelRow     uint8 = 0x11 // 0x1811
	siegeGuardDuringWar       uint8 = 0xee // 0x18EE
	siegeGuardCap             uint8 = 0xef // 0x18EF

	// siegeTabletNoMonster is Desc1's empty sentinel.
	siegeTabletNoMonster = "xxx"

	// siegeSummonFile is the per-fortress list of what siege items may
	// summon: Service, fortress id, monster reference id.
	siegeSummonFile = "siegefortressguard.txt"
	// siegeSummonColumns is the row's width.
	siegeSummonColumns = 3
)

// siegeTabletTypeIDs is the tablets' item type (the server's TID4 6 case),
// siegeGuardTypeIDs the guard scrolls' (its TID4 7 case) and
// siegeFlagTypeIDs the flags' (its TID4 9 case).
var (
	siegeTabletTypeIDs = [4]int64{3, 3, 3, 6}
	siegeGuardTypeIDs  = [4]int64{3, 3, 3, 7}
	siegeFlagTypeIDs   = [4]int64{3, 3, 3, 9}
)

/*
================
siegeTabletUse

What the item-use door admits: the request's fortress and point.
================
*/
type siegeTabletUse struct {
	fortress uint32
	at       simulation.Spawn
	nowMs    int64
}

/*
================
siegeSummonTable

siegefortressguard.txt's enabled rows: the monster references each
fortress's siege items may summon.
================
*/
type siegeSummonTable map[uint32]map[uint32]bool

/*
================
loadSiegeSummons
================
*/
func loadSiegeSummons(dir string) (siegeSummonTable, error) {
	rows := enterworld.ReadTextdataFile(filepath.Join(dir, siegeSummonFile))
	if len(rows) == 0 {
		return nil, fmt.Errorf("%s is absent or empty", siegeSummonFile)
	}
	table := siegeSummonTable{}
	for i, r := range rows {
		if strings.TrimSpace(r[0]) != "1" {
			continue
		}
		if len(r) < siegeSummonColumns {
			return nil, fmt.Errorf("%s row %d is truncated", siegeSummonFile, i+1)
		}
		fortressID, errFortress := strconv.ParseUint(strings.TrimSpace(r[1]), 10, 32)
		refID, errRef := strconv.ParseUint(strings.TrimSpace(r[2]), 10, 32)
		if errFortress != nil || errRef != nil {
			return nil, fmt.Errorf("%s row %d is not numeric", siegeSummonFile, i+1)
		}
		if table[uint32(fortressID)] == nil {
			table[uint32(fortressID)] = map[uint32]bool{}
		}
		table[uint32(fortressID)][uint32(refID)] = true
	}
	return table, nil
}

/*
================
admitSiegeTabletUse

The door only reads the request: the judgement reads the fortress
authority and the guild store, which must not nest inside the door.
================
*/
func admitSiegeTabletUse(tail []byte, nowMs int64) *siegeTabletUse {
	if len(tail) != siegeTabletTailBytes {
		return nil
	}
	f32 := func(at int) float64 { return float64(math.Float32frombits(binary.LittleEndian.Uint32(tail[at:]))) }
	at := simulation.Spawn{RegionID: binary.LittleEndian.Uint16(tail[4:]), X: f32(6), Y: f32(10), Z: f32(14)}
	if math.IsNaN(at.X) || math.IsNaN(at.Y) || math.IsNaN(at.Z) || math.IsInf(at.X, 0) || math.IsInf(at.Y, 0) || math.IsInf(at.Z, 0) {
		return nil
	}
	return &siegeTabletUse{fortress: binary.LittleEndian.Uint32(tail), at: at, nowMs: nowMs}
}

/*
================
finishSiegeTabletUse

Judge the tablet in the native order, spend it, then raise its monster.
A refusal spends nothing.
================
*/
func (rt *Runtime) finishSiegeTabletUse(division string, c *enterworld.Character, request wire.ItemUseRequest, ref *enterworld.ItemRef, use *siegeTabletUse, result *OpResult) {
	if group, _, has := nativeItemCooltime(ref); has && itemCooldownUntil(c, ref, group) > use.nowMs {
		*result = itemUseFailure(wire.ErrCodeItemReuseDelay)
		return
	}
	row, code := rt.judgeSiegeTablet(division, c, ref, use)
	if code != 0 {
		*result = itemUseFailure(code)
		return
	}
	if !rt.spendQueuedItemUse(c, request, ref, "item-use-siege-tablet", use.nowMs, result) {
		log.Warnf("action: siege summon for %q in %s passed its checks but its item row is gone; left unspent", c.Name, division)
		*result = itemUseFailure(wire.ErrCodeInvalidRequest)
		result.DiagnosticRefusal = "item-use: siege summon judged but its row vanished before it could be spent"
		return
	}
	spawn := simulation.QuestMonsterSpawn{Codename: row.Codename, Position: use.at, FixedPosition: true,
		SiegeGuildID: uint32(*c.GuildID), SiegeGuildName: rt.guildName(division, *c.GuildID)}
	gid, landed := rt.SpawnQuestMonsterGID(division, c, spawn)
	if !landed {
		log.Warnf("action: siege summon for %q in %s spent but %s did not land", c.Name, division, row.Codename)
	} else {
		rt.storeSiegeObject(division, domain.FortressSiegeObjectRecord{
			FortressID: use.fortress, GID: gid, Codename: row.Codename, GuildID: *c.GuildID,
			RegionID: use.at.RegionID, X: use.at.X, Y: use.at.Y, Z: use.at.Z})
	}
	rt.publishItemUseVisual(c, ref, 0, result)
}

/*
================
judgeSiegeTablet

The server's siege summon check for TID4 6 (a tablet) and 7 (a guard
scroll), and its TID4 9 flag check, in order: the row it raises, or a
refusal's low byte.
================
*/
func (rt *Runtime) judgeSiegeTablet(division string, c *enterworld.Character, ref *enterworld.ItemRef, use *siegeTabletUse) (monster.MonsterRef, uint8) {
	var none monster.MonsterRef
	guard := ref.TypeIDs == siegeGuardTypeIDs
	war := rt.Fortresses != nil && rt.Fortresses.WarActive(division)
	if guard && war {
		return none, siegeGuardDuringWar
	}
	if !guard && !war {
		return none, repairOutsideWar
	}
	if rt.Monsters == nil || rt.Fortresses == nil || c.Level == nil {
		return none, wire.ErrCodeInvalidRequest
	}
	side := siegeSideAny
	if guard {
		side = siegeSideHolder
	}
	if code := rt.siegeGuildCheck(division, c, ref, side); code != 0 {
		return none, code
	}
	world := instance.ID(domain.CharacterWorldInstance(c))
	at := monster.SpawnPoint{RegionID: use.at.RegionID, X: use.at.X, Y: use.at.Y, Z: use.at.Z}
	if !rt.withinSiegeManualRange(division, c, ref, world, at, use.nowMs) {
		return none, siegeManualOutOfRange
	}
	if !rt.Monsters.SpawnGrounds(use.at) {
		return none, siegeTabletBadSpot
	}
	if ref.AssociatedCharacterCodename == "" || ref.AssociatedCharacterCodename == siegeTabletNoMonster {
		return none, siegeTabletUnknownMonster
	}
	base, known := rt.Monsters.ReferenceByCodename(ref.AssociatedCharacterCodename)
	if !known {
		return none, siegeTabletUnknownMonster
	}
	if ref.TypeIDs == siegeFlagTypeIDs {
		if _, known := rt.Fortresses.Get(division, use.fortress); !known {
			return none, siegeManualOtherFortress
		}
		return base, 0
	}
	if !rt.siegeSummons[use.fortress][base.RefObjID] {
		return none, siegeTabletNotListed
	}
	level := *c.Level
	if level < 0 || level > math.MaxUint8 {
		return none, siegeTabletNoLevelRow
	}
	row, found := rt.Monsters.LevelReference(base.Codename, uint8(level))
	if !found {
		return none, siegeTabletNoLevelRow
	}
	record, known := rt.Fortresses.Get(division, use.fortress)
	if !known {
		return none, siegeManualOtherFortress
	}
	if guard && rt.Monsters.StandingSiegeGuards(division, world) >= int(record.MaxGuards) {
		return none, siegeGuardCap
	}
	return row, 0
}
