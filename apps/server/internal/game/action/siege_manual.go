/*
===========================================================================

siege_manual.go - the barricade and camp manuals of a fortress war

The two siege manuals (TID 3/3/3/8, ITEM_FORT_MANUAL_BARRICADE and
ITEM_FORT_MANUAL_BATTLECAMP) raise a structure on the event zone the user
targets. The v1.150 client appends {fortress, zone} to the use:
its war-participation fortress, then the targeted structure's zone
(client 696F8A). Like every item with a COOLTIME, a manual is first
refused 0x185B while its group's reuse delay runs on the character (both
manuals declare group 0: 30 s after a barricade, 30 min after a camp);
a successful use starts it. The v1.188 server's expendable use then sends
TID4 8 to its siege summon check, which judges, in order:

  - no fortress war running: 0x18E2
  - an unknown zone, or a zone whose structure has no reference: 2
  - the user farther from the zone than the item's Range (server ref
    +0x224, itemdata column 94): 0x18D8
  - the zone's structure is a barricade (1/2/5/6) or a headquarters
    site (1/2/5/5), else 0x18D6
  - the guild check: no guild 2; a barricade needs a guild that
    holds a fortress (0x18E5), a camp a guild that holds none (0x18E3);
    no member row 2; the member's fortress role outside the item's
    Param5 mask (server ref +0x320, column 126) 0x18E6

A barricade is then placed by the siege engine placement: the zone of
another fortress 0x18D7, the fortress's barricade cap reached (row
+0x7D) 0x18EF, a barricade already standing on the zone 0x18F4; the
zone's own authored barricade stands, owned by the user's guild
(QUERY_SIEGE_STRUCT_ADD), as the 0x71E1 construction raises it. A camp
is built by the siege summon: the zone of another fortress 0x18D7, the
guild's camp already standing in this fortress 0x18E8, the site taken
0x18F1, then the site's first upgrade target (siegestructupgradedata:
HEADQUARTERS_00 becomes _01, which the site's nest already names),
refused 0x18E3 to the holder's side; the camp belongs to the user's
guild.

While a guild's camp stands, its members revive at it
(fortress_revival.go). The camps go when the war ends.

A destroyed camp no longer counts. The reference server's headquarters
destruction looks the fallen camp's codename up in
siegestructupgradedata and queues its third column on the same zone
(STRUCTURE_HEADQUARTERS_01 becomes STRUCTURE_HEADQUARTERS_00, the site)
with owner guild 0, the camp manual's own structure-add queue with the
guild left empty. The guild's headquarters search (a headquarters type
test, then the structure record's owner guild) then finds no camp of the
guild: its members revive at a field gate and 0x18E8 no longer refuses.

INFERENCE: the port does not stand the hit-point-less headquarters site
as an object (enterworld/fortress_structures.go), so a vacant site zone
is the native standing site, and a site whose camp the upgrade table
does not name (the native 2) gets no nest at all. 0x18F1 (the site's
vfunc +0x124) refuses a zone where a camp already stands. Natively the
zone is measured from the user without a world test; a user outside the
zone's fortress world is out of range.

===========================================================================
*/
package action

import (
	"encoding/binary"
	"sort"
	"sync"

	log "github.com/sirupsen/logrus"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/instance"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/simulation"
)

const (
	// siegeManualTailBytes is the {fortress u32, zone u32} the client appends.
	siegeManualTailBytes = 8

	// Low bytes of the manuals' refusals (0x18xx); the war and role
	// refusals are the repair kit's (fortress_repair.go).
	siegeManualNotSiegeStructure uint8 = 0xd6 // 0x18D6
	siegeManualOtherFortress     uint8 = 0xd7 // 0x18D7
	siegeManualOutOfRange        uint8 = 0xd8 // 0x18D8
	siegeManualDefenderCamp      uint8 = 0xe3 // 0x18E3
	siegeManualNoFortress        uint8 = 0xe5 // 0x18E5
	siegeManualGuildCampStands   uint8 = 0xe8 // 0x18E8
	siegeManualBarricadeCap      uint8 = 0xef // 0x18EF
	siegeManualSiteTaken         uint8 = 0xf1 // 0x18F1
	siegeManualBarricadeStands   uint8 = 0xf4 // 0x18F4
)

// siegeManualTypeIDs is the manuals' item type (the server's TID4 8 case).
var siegeManualTypeIDs = [4]int64{3, 3, 3, 8}

/*
================
siegeManualUse

What the item-use door admits: the request's fortress and zone.
================
*/
type siegeManualUse struct {
	fortress uint32
	zone     uint32
	nowMs    int64
}

/*
================
siegeManualPlan

The structure a judged manual raises.
================
*/
type siegeManualPlan struct {
	fortressID uint32
	world      instance.ID
	zone       uint32
	refObjID   uint32
	guild      int64
	camp       bool
}

/*
================
admitSiegeManualUse

The door only reads the request: the judgement reads the fortress
authority and the guild store, which must not nest inside the door.
================
*/
func admitSiegeManualUse(tail []byte, nowMs int64) *siegeManualUse {
	if len(tail) != siegeManualTailBytes {
		return nil
	}
	return &siegeManualUse{fortress: binary.LittleEndian.Uint32(tail), zone: binary.LittleEndian.Uint32(tail[4:]), nowMs: nowMs}
}

/*
================
finishSiegeManualUse

Judge the manual in the native order, spend it, then raise the structure.
A refusal spends nothing.
================
*/
func (rt *Runtime) finishSiegeManualUse(division string, c *enterworld.Character, request wire.ItemUseRequest, ref *enterworld.ItemRef, use *siegeManualUse, result *OpResult) {
	// The v1.188 server's use handler gates every item with a COOLTIME
	// before its own case: 0x185B while the character's group still runs
	// (the manuals declare group 0 in Param4/Desc4, so each manual type
	// runs its own clock).
	if group, _, has := nativeItemCooltime(ref); has && itemCooldownUntil(c, ref, group) > use.nowMs {
		*result = itemUseFailure(wire.ErrCodeItemReuseDelay)
		return
	}
	plan, code := rt.judgeSiegeManual(division, c, ref, use)
	if code != 0 {
		*result = itemUseFailure(code)
		return
	}
	if !rt.spendQueuedItemUse(c, request, ref, "item-use-siege-manual", use.nowMs, result) {
		log.Warnf("action: siege manual for %q in %s passed its checks but its item row is gone; left unspent", c.Name, division)
		*result = itemUseFailure(wire.ErrCodeInvalidRequest)
		result.DiagnosticRefusal = "item-use: siege manual judged but its row vanished before it could be spent"
		return
	}
	rt.raiseSiegeStructure(division, plan, use.nowMs)
	rt.publishItemUseVisual(c, ref, 0, result)
}

/*
================
judgeSiegeManual

The server's siege summon check and the placement it calls, in order.
================
*/
func (rt *Runtime) judgeSiegeManual(division string, c *enterworld.Character, ref *enterworld.ItemRef, use *siegeManualUse) (siegeManualPlan, uint8) {
	var none siegeManualPlan
	if rt.Fortresses == nil || !rt.Fortresses.WarActive(division) {
		return none, repairOutsideWar
	}
	if rt.Monsters == nil {
		return none, wire.ErrCodeInvalidRequest
	}
	fortressID, world, site, at, found := rt.siegeZone(division, use.zone)
	if !found {
		return none, wire.ErrCodeInvalidRequest
	}
	if !rt.withinSiegeManualRange(division, c, ref, world, at, use.nowMs) {
		return none, siegeManualOutOfRange
	}
	if site.RefObjID == 0 {
		return none, wire.ErrCodeInvalidRequest
	}
	camp := site.TypeID4 == structureKindHeadquarters
	if !camp && site.TypeID4 != structureKindBarricade {
		return none, siegeManualNotSiegeStructure
	}
	side := siegeSideHolder
	if camp {
		side = siegeSideAttacker
	}
	if code := rt.siegeGuildCheck(division, c, ref, side); code != 0 {
		return none, code
	}
	guild := *c.GuildID
	record, known := rt.Fortresses.Get(division, use.fortress)
	if !known || fortressID != use.fortress {
		return none, siegeManualOtherFortress
	}
	plan := siegeManualPlan{fortressID: fortressID, world: world, zone: use.zone, refObjID: site.RefObjID, guild: guild, camp: camp}
	if site.MaxHP == 0 {
		// A level-0 site base (STRUCTURE_HEADQUARTERS_00) raises its first
		// upgrade target, the camp.
		target, ok := rt.structureUpgradeTarget(site, 0)
		if !ok {
			return none, wire.ErrCodeInvalidRequest
		}
		plan.refObjID = target.RefObjID
	}
	standing, stands := rt.structureOnZone(division, world, use.zone)
	// A level-0 base is the empty site, not a structure standing on it.
	stands = stands && standing.StructureState&structureDestroyedMask == 0 && standing.Ref.MaxHP != 0
	if !camp {
		if rt.Monsters.StandingStructures(division, world, structureKindBarricade) >= int(record.MaxBarricades) {
			return none, siegeManualBarricadeCap
		}
		if stands {
			return none, siegeManualBarricadeStands
		}
		return plan, 0
	}
	if _, has := rt.guildCamp(division, fortressID, guild); has {
		return none, siegeManualGuildCampStands
	}
	if stands {
		return none, siegeManualSiteTaken
	}
	if rt.fortressDefender(division, record, guild) {
		return none, siegeManualDefenderCamp
	}
	return plan, 0
}

/*
================
siegeZone

The fortress whose world holds zone, that world, the zone's authored
structure and its point.
================
*/
func (rt *Runtime) siegeZone(division string, zone uint32) (uint32, instance.ID, monster.MonsterRef, monster.SpawnPoint, bool) {
	for fortressID, world := range rt.fortressWorlds() {
		site, _, found := rt.Monsters.StructureZone(division, world, zone)
		if !found {
			continue
		}
		at, _ := rt.Monsters.StructureSite(division, world, zone)
		return fortressID, world, site, at, true
	}
	return 0, 0, monster.MonsterRef{}, monster.SpawnPoint{}, false
}

/*
================
withinSiegeManualRange

The native test: the zone's point no farther from the user than the
item's Range.
================
*/
func (rt *Runtime) withinSiegeManualRange(division string, c *enterworld.Character, ref *enterworld.ItemRef, world instance.ID, at monster.SpawnPoint, nowMs int64) bool {
	if instance.ID(domain.CharacterWorldInstance(c)).Definition() != world.Definition() {
		return false
	}
	from, _ := rt.liveNav(simulation.WorldKey(division, c.Name), c, nowMs)
	distance := monster.NativeActorDistance(monster.Pose{RegionID: from.RegionID, X: from.X, Y: from.Y, Z: from.Z},
		monster.Pose{RegionID: at.RegionID, X: at.X, Y: at.Y, Z: at.Z})
	return distance <= float32(uint16(ref.NativeFields.Get("actionRange23c")))
}

// The guild side a siege item's check demands (the side byte the v1.188
// server passes its guild check): any guild (a tablet), a fortress
// holder (a barricade, a guard scroll) or a guild holding none (a camp).
const (
	siegeSideAny uint8 = iota
	siegeSideHolder
	siegeSideAttacker
)

/*
================
siegeGuildCheck

The server's guild side check (its published name calls it a cooldown
timer): no guild 2, the side byte's holder rule, then the member's
fortress role must be in the item's mask.
================
*/
func (rt *Runtime) siegeGuildCheck(division string, c *enterworld.Character, ref *enterworld.ItemRef, side uint8) uint8 {
	if c.GuildID == nil || *c.GuildID == 0 || rt.Guilds == nil {
		return wire.ErrCodeInvalidRequest
	}
	guild := *c.GuildID
	holds := false
	for _, record := range rt.Fortresses.Records(division) {
		holds = holds || record.Holder() == guild
	}
	if side == siegeSideHolder && !holds {
		return siegeManualNoFortress
	}
	if side == siegeSideAttacker && holds {
		return siegeManualDefenderCamp
	}
	_, members, ok := rt.Guilds.Guild(division, guild)
	if !ok {
		return wire.ErrCodeInvalidRequest
	}
	for _, member := range members {
		if member.CharID != c.ID {
			continue
		}
		if member.FortressRole&uint8(ref.NativeFields.Get("itemParam5_2ac")) == 0 {
			return repairWrongRole
		}
		return 0
	}
	return wire.ErrCodeInvalidRequest
}

/*
================
raiseSiegeStructure

QUERY_SIEGE_STRUCT_ADD's result: the structure stands at full hit
points, its row is stored with the guild that raised it, and the
fortress world gets its roster.
================
*/
func (rt *Runtime) raiseSiegeStructure(division string, plan siegeManualPlan, nowMs int64) {
	// Named before the spawn, so the camp's first row already carries its guild.
	if plan.camp {
		rt.nameCampOwner(division, plan.world, plan.zone, plan.guild)
	}
	if !rt.Monsters.SetStructureOccupant(division, plan.world, plan.zone, plan.refObjID, nowMs) {
		log.Warnf("action: siege manual in %s spent but zone %d took no structure", division, plan.zone)
		return
	}
	built, _ := rt.structureOnZone(division, plan.world, plan.zone)
	rt.storeStructureRow(division, domain.FortressStructureRecord{FortressID: plan.fortressID, EventStructID: plan.zone,
		RefObjID: plan.refObjID, OwnerGuildID: plan.guild, HP: built.CurrentHP})
	ledger := &rt.fortressBarricades
	if plan.camp {
		ledger = &rt.fortressCamps
	}
	ledger.set(fortressCampKey{division, plan.fortressID, plan.zone}, plan.guild)
	rt.pushStructureRoster(division, plan.fortressID, plan.world)
}

/*
================
nameCampOwner

A camp's spawn row names the guild that raised it, id and name, as the
v1.188 siege object's spawn writer sends them.
================
*/
func (rt *Runtime) nameCampOwner(division string, world instance.ID, zone uint32, guild int64) {
	rt.Monsters.SetStructureOwner(division, world, zone, uint32(guild), rt.guildName(division, guild))
}

/*
================
guildName

A guild's name, empty when the store does not know it.
================
*/
func (rt *Runtime) guildName(division string, guild int64) string {
	if store := rt.guildStore(); store != nil {
		if record, ok := store.GuildRecord(division, guild); ok {
			return record.Name
		}
	}
	return ""
}

//============================================================================

/*
================
fortressCampKey
================
*/
type fortressCampKey struct {
	division string
	fortress uint32
	zone     uint32
}

/*
================
fortressCampLedger

The guild that placed each camp, by zone. The camp itself is the zone's
structure, which the monster state owns; a zone keeps its entry until
the war ends or another camp replaces a destroyed one. A second ledger
keeps each standing barricade's builder the same way, until the
barricade goes.
================
*/
type fortressCampLedger struct {
	mu     sync.Mutex
	owners map[fortressCampKey]int64
}

/*
================
fortressCampLedger.set
================
*/
func (l *fortressCampLedger) set(key fortressCampKey, guild int64) {
	l.mu.Lock()
	defer l.mu.Unlock()
	if l.owners == nil {
		l.owners = map[fortressCampKey]int64{}
	}
	l.owners[key] = guild
}

/*
================
fortressCampLedger.owner

The guild whose camp is on the zone, or 0.
================
*/
func (l *fortressCampLedger) owner(key fortressCampKey) int64 {
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.owners[key]
}

/*
================
fortressCampLedger.zones

One fortress's camp zones and their guilds, in zone order.
================
*/
func (l *fortressCampLedger) zones(division string, fortressID uint32) []fortressCampKey {
	l.mu.Lock()
	defer l.mu.Unlock()
	var out []fortressCampKey
	for key := range l.owners {
		if key.division == division && key.fortress == fortressID {
			out = append(out, key)
		}
	}
	sort.Slice(out, func(i, j int) bool { return out[i].zone < out[j].zone })
	return out
}

/*
================
fortressCampLedger.drop
================
*/
func (l *fortressCampLedger) drop(key fortressCampKey) {
	l.mu.Lock()
	defer l.mu.Unlock()
	delete(l.owners, key)
}

/*
================
guildCamp

The guild's standing camp in a fortress world (the native camp search
walks the fortress's structures for a headquarters the guild owns, as
the attackers' revival position does). A destroyed camp is skipped: the
reference server turns it back into the guild-less site (file banner).
================
*/
func (rt *Runtime) guildCamp(division string, fortressID uint32, guild int64) (monster.Instance, bool) {
	world, known := rt.fortressWorlds()[fortressID]
	if !known || guild == 0 || rt.Monsters == nil {
		return monster.Instance{}, false
	}
	for _, key := range rt.fortressCamps.zones(division, fortressID) {
		if rt.fortressCamps.owner(key) != guild {
			continue
		}
		row, ok := rt.structureOnZone(division, world, key.zone)
		if ok && row.Ref.TypeID4 == structureKindHeadquarters && row.StructureState&structureDestroyedMask == 0 {
			return row, true
		}
	}
	return monster.Instance{}, false
}

/*
================
siteBase

The level-0 base a zone's nest names (a headquarters site or defensive
position, no hit points), or 0 for a nest naming anything else. A site
whose structure goes takes this base back: the native camp removal
re-queues the site as HEADQUARTERS_00, owner 0.
================
*/
func (rt *Runtime) siteBase(division string, world instance.ID, zone uint32) uint32 {
	if site, _, found := rt.Monsters.StructureZone(division, world, zone); found && site.MaxHP == 0 {
		return site.RefObjID
	}
	return 0
}

/*
================
clearFortressCamps

A capture and a war's end reset every camp of the fortress to its
empty site (the native _SiegeFortressTempFinished and
_SiegeFortressFinished both run it): the camp's ledger entry goes, its
zone takes back its level-0 base (or empties, for a nest that names the
camp), and the site is stored as a structure row of no guild.
================
*/
func (rt *Runtime) clearFortressCamps(division string, fortressID uint32, world instance.ID, nowMs int64) {
	for _, key := range rt.fortressCamps.zones(division, fortressID) {
		rt.fortressCamps.drop(key)
		base := rt.siteBase(division, world, key.zone)
		if rt.Monsters.SetStructureOccupant(division, world, key.zone, base, nowMs) {
			rt.storeStructureRow(division, domain.FortressStructureRecord{FortressID: fortressID, EventStructID: key.zone, RefObjID: base})
		}
	}
}
