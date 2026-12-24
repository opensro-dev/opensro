/*
===========================================================================

caravan.go - the action owner's side of trade caravan ambushes

The caravan package holds the registry and the native formulas; this file
supplies what only the runtime can: the trader, the transport and its
cargo, the population the bandits join and the tick that drives them. A
caravan is registered when a transport carrying goods is summoned or cargo
enters a transport; each fire validates the trader and vehicle again, so
a stale registration simply drops out.

===========================================================================
*/

package action

import (
	"fmt"

	log "github.com/sirupsen/logrus"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/caravan"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world"
	"opensro.online/server/internal/game/world/instance"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/simulation"
)

// cargoGoodsWildcard is the reference server's any-trade-goods query word 0x046C:
// TID 3.3.8 with a zero (wildcard) TID4.
const cargoGoodsWildcard uint16 = 0x046c

// cargoSpecialGoods is 0x146C: 3.3.8.2, the goods the x1.55 rating counts.
const cargoSpecialGoods uint16 = 0x146c

/*
================
caravanRoll
================
*/
func (rt *Runtime) caravanRoll() caravan.Roll {
	return caravan.Roll(rt.CaravanRoll)
}

/*
================
registerCaravan

The reference server registers a caravan through its callers: a summoned transport
already carrying goods, cargo picked up or loaded into a vehicle
(the item-move result). INFERENCE: v1.150 also loads a transport by buying into it or
moving goods from the bag, which the v1.188 caller list does not name;
registering there too is safe because an existing caravan keeps its timer
and every fire revalidates the cargo.
================
*/
func (rt *Runtime) registerCaravan(division string, c *enterworld.Character) {
	if c == nil || !vehicleCarriesGoods(rt, c) {
		return
	}
	rt.caravanMu.Lock()
	defer rt.caravanMu.Unlock()
	if err := rt.caravans.Register(division, c.Name, rt.caravanRoll()); err != nil {
		log.Warnf("caravan: register %s: %v", c.Name, err)
	}
}

/*
================
registerCaravanForMove

The cargo moves that put goods into a transport.
================
*/
func (rt *Runtime) registerCaravanForMove(division string, c *enterworld.Character, movement uint8) {
	switch movement {
	case wire.MoveTypeCosPickup, wire.MoveTypeCosShopBuy, wire.MoveTypePlayerToCos:
		rt.registerCaravan(division, c)
	}
}

/*
================
advanceCaravans

The reference server's caravan tick: advance every caravan by the elapsed time,
then fire the due ones outside the registry lock (they take division
locks) and drop those that no longer validate.
================
*/
func (rt *Runtime) advanceCaravans(nowMs int64) {
	due, err := rt.dueCaravans(nowMs)
	if err != nil {
		log.Warnf("caravan: timer draw: %v", err)
	}
	for _, entry := range due {
		if rt.fireCaravan(entry, nowMs) {
			continue
		}
		rt.caravanMu.Lock()
		rt.caravans.Remove(entry.Division, entry.Character)
		rt.caravanMu.Unlock()
	}
}

/*
================
dueCaravans
================
*/
func (rt *Runtime) dueCaravans(nowMs int64) ([]caravan.Entry, error) {
	rt.caravanMu.Lock()
	defer rt.caravanMu.Unlock()
	delta := int64(0)
	if rt.caravanTickMs != 0 && nowMs > rt.caravanTickMs {
		delta = nowMs - rt.caravanTickMs
	}
	rt.caravanTickMs = nowMs
	return rt.caravans.Due(delta, rt.caravanRoll())
}

/*
================
fireCaravan

The reference server's per-caravan tick after the timer: validate the trader and vehicle
and, when the vehicle stands in a battlefield region, spawn the
bandits. False removes the caravan.
================
*/
func (rt *Runtime) fireCaravan(entry caravan.Entry, nowMs int64) bool {
	c := rt.findCharacter(entry.Division, entry.Character)
	if c == nil || rt.Monsters == nil {
		return false
	}
	unlock := rt.lockDivision(entry.Division)
	defer unlock()
	if !enterworld.CharacterAlive(c) || !vehicleCarriesGoods(rt, c) {
		return false
	}
	vehicle := rt.cosLiveSpawn(entry.Division, c, nowMs)
	if battlefield, known := world.RegionPlayerCombat(vehicle.RegionID); !known || !battlefield {
		return true
	}
	if err := rt.spawnCaravanBandits(entry.Division, c, vehicle, nowMs); err != nil {
		log.Warnf("caravan: bandits for %s: %v", c.Name, err)
	}
	if rt.takeHonorAmbush(c) {
		// Port-only, not native (#3530): the honor run's rolled ambush
		// meets the caravan on the same road, beside the native pack.
		if err := rt.spawnHonorAmbush(entry.Division, c, vehicle, nowMs); err != nil {
			log.Warnf("caravan: honor ambush for %s: %v", c.Name, err)
		}
	}
	return true
}

/*
================
spawnHonorAmbush

The honor run's bandit pack (#3530): honorAmbushBandits more bandits
of the caravan's own tables around the vehicle, through the native
pack spawn - real monsters of the fight the native ambush already
fights, so a caravan that cannot fight them loses its cargo the
native way (the death drop), and the honor ledger pays nothing for
them: the ambush is a run's risk, never a score.
================
*/
func (rt *Runtime) spawnHonorAmbush(division string, c *enterworld.Character, vehicle simulation.Spawn, nowMs int64) error {
	return rt.spawnBanditPack(division, c, vehicle, nowMs, honorAmbushBandits)
}

/*
================
spawnCaravanBandits

The reference server's bandit spawn, in native draw order: the tier and star
rating from the cargo, the bandit count (capped by the shard's setting),
the tactics, then per bandit its level, reference, heading and champion
roll.
================
*/
func (rt *Runtime) spawnCaravanBandits(division string, c *enterworld.Character, vehicle simulation.Spawn, nowMs int64) error {
	if rt.CaravanAmbushOff {
		return nil
	}
	roll := rt.caravanRoll()
	// Port-only, not native with SRO_TRADE_TIERS: from cargo gold
	// (tradetiers.go); the pack reads its own tier (spawnBanditPack).
	_, stars := rt.caravanTier(c)
	count, err := caravan.SpawnCount(stars, roll)
	if err != nil || count == 0 {
		return err
	}
	// Port-only, not native: the shard may cap an ambush (caravan/banditcap.go).
	// The reference server draws each bandit's level, reference, heading and champion roll
	// inside the loop and nothing after it, so stopping early leaves every
	// remaining bandit's draws exactly where they fall natively.
	count = caravan.CappedSpawnCount(count, rt.CaravanBanditCap)
	if rt.CaravanStarAmbush {
		// Port-only, not native: the fixed per-star table replaces the
		// rolled and capped count (caravan/starambush.go). The native roll
		// above still ran, so every bandit's draws fall where natively.
		count = caravan.StarAmbushCount(stars)
	}
	return rt.spawnBanditPack(division, c, vehicle, nowMs, count)
}

/*
================
spawnBanditPack

count bandits of the caravan's own tables around the vehicle: the
tier and tactics from the cargo and job, then per bandit its level,
reference, heading and champion roll, in that order. The native
ambush (spawnCaravanBandits) and the honor run's (spawnHonorAmbush)
share it; the population lease admits both or neither.
================
*/
func (rt *Runtime) spawnBanditPack(division string, c *enterworld.Character, vehicle simulation.Spawn, nowMs int64, count int) error {
	tier, _ := rt.caravanTier(c)
	lease, admitted := rt.EntryPopulationLease(division, c.Name)
	if !admitted {
		return nil
	}
	player := rt.liveSpawn(simulation.WorldKey(division, c.Name), c, nowMs)
	request := simulation.CaravanBanditSpawn{Division: division, Population: lease, Vehicle: vehicle, NowMs: nowMs}
	_, err := rt.drawBandits(request, player.RegionID, c.Job.Type, tier, characterLevelByte(c), maxMasteryByte(c), count)
	return err
}

// JobWarAmbush uses the cargo owner's job family. The hunters escorting
// the event never supply a player vehicle, cargo or a settlement identity.
func (rt *Runtime) JobWarAmbush(division string, at simulation.Spawn, tier uint8, nowMs int64, wave *simulation.CaravanRaid) (int, error) {
	if rt.Monsters == nil || tier == 0 {
		return 0, nil
	}
	lease, ok := rt.Monsters.PopulationLease(division, instance.ID(domain.DefaultWorldInstance))
	if !ok {
		return 0, nil
	}
	count := caravan.CappedSpawnCount(caravan.StarAmbushCount(uint32(tier)), rt.CaravanBanditCap)
	request := simulation.CaravanBanditSpawn{Division: division, Population: lease, Vehicle: at, NowMs: nowMs, EventWave: wave}
	return rt.drawBandits(request, at.RegionID, domain.JobTrader, tier, monster.JobWarActorLevel, monster.JobWarActorLevel, count)
}

// drawBandits shares the native draw order and collision-aware placement.
func (rt *Runtime) drawBandits(request simulation.CaravanBanditSpawn, region uint16, job, tier, base, mastery uint8, count int) (int, error) {
	spawned := 0
	roll := rt.caravanRoll()
	tacticsID, err := caravan.TacticsID(job, roll)
	if err != nil {
		return spawned, err
	}
	tactics, ok := monster.CaravanTactics(tacticsID)
	if !ok {
		return spawned, nil
	}
	tables := rt.Monsters.BanditTables()
	zone, known := world.RegionCaravanZone(region)
	if !known {
		return spawned, fmt.Errorf("caravan region %#x has no continent evidence", region)
	}
	for range count {
		level, err := caravan.BanditLevel(tier, base, mastery, roll)
		if err != nil {
			return spawned, err
		}
		var drawErr error
		ref, found := tables.Pick(caravan.Thieves(job), zone, level, func() uint32 {
			var value uint32
			value, drawErr = roll()
			return value
		})
		if drawErr != nil {
			return spawned, drawErr
		}
		if !found {
			continue
		}
		heading, err := caravan.HeadingRadians(roll)
		if err != nil {
			return spawned, err
		}
		rarity, err := caravan.ChampionRarity(roll)
		if err != nil {
			return spawned, err
		}
		request.Ref, request.HeadingRadians, request.Tactics, request.Rarity = ref, heading, tactics, rarity
		if rt.Monsters.SpawnCaravanBandit(request) {
			spawned++
		}
	}
	return spawned, nil
}

/*
================
caravanCargoValue

The reference server's cargo value over the active transport.
================
*/
func (rt *Runtime) caravanCargoValue(c *enterworld.Character) uint32 {
	ref, ok := rt.cosCharacterRef(c)
	if !ok {
		return 0
	}
	levels, ok := rt.deps.LevelData().(interface {
		WithdrawalGoldBasis(level int64) (int64, bool)
	})
	if !ok {
		return 0
	}
	maxLevel := int64(1)
	if c.MaxLevel != nil {
		maxLevel = *c.MaxLevel
	}
	gold, found := levels.WithdrawalGoldBasis(caravan.CargoLevel(maxLevel))
	if !found {
		return 0
	}
	// v1.150 transports all carry rarity 0, the native fallback to the
	// vehicle's inventory size.
	capacity := caravan.CargoCapacity(ref.Parameters.MonsterType&0x0f, uint16(ref.InventoryCapacity))
	return caravan.CargoValue(cargoGoodsCount(c), capacity, caravan.BaseDeathExp(gold))
}

/*
================
transportBagCapacity

The native size of a transport's cargo bag for its owner (#4490 U11-01):
the owner's-level size of the row, before the pet-inventory-pages
deviation raises it. Without the level gold basis the authored size
stands, as it did before the rule was ported.
================
*/
func (rt *Runtime) transportBagCapacity(c *enterworld.Character, ref *enterworld.CharacterRef) uint8 {
	if ref == nil || ref.InventoryCapacity == 0 {
		return 0
	}
	levels, ok := rt.deps.LevelData().(interface {
		WithdrawalGoldBasis(level int64) (int64, bool)
	})
	if !ok {
		return ref.InventoryCapacity
	}
	level := int64(1)
	if c != nil && c.Level != nil {
		level = *c.Level
	}
	gold, found := levels.WithdrawalGoldBasis(level)
	if !found {
		return ref.InventoryCapacity
	}
	return enterworld.NativeTransportBagCapacity(ref, gold)
}

/*
================
vehicleCarriesGoods

The reference server's vehicle check: a summoned transport (isVehicleCOS) whose
cargo holds any trade goods.
================
*/
func vehicleCarriesGoods(rt *Runtime, c *enterworld.Character) bool {
	pet := c.ActiveCOS
	if pet == nil || !pet.Summoned || pet.Container == nil {
		return false
	}
	ref, ok := rt.cosReferenceVerdict(pet)
	if !ok || !isVehicleCOS(ref.TidWord) {
		return false
	}
	return cargoHolds(c, cargoGoodsWildcard)
}

/*
================
isVehicleCOS

The reference server's transport test: a COS transport, TID 1.2.3 with TID4 2.
================
*/
func isVehicleCOS(tid uint16) bool {
	return tid&2 != 0 && tid&0x1c == 4 && tid&0x60 == 0x40 && tid&0x780 == 0x180 && tid&0xf800 == 0x1000
}

/*
================
cargoHolds

The reference server's TID-matching storage query: every zero TID component of the
query matches anything.
================
*/
func cargoHolds(c *enterworld.Character, query uint16) bool {
	if c.ActiveCOS == nil || c.ActiveCOS.Container == nil {
		return false
	}
	for _, row := range c.ActiveCOS.Container.Rows {
		if tidMatches(row.TypeFlags, query) {
			return true
		}
	}
	return false
}

/*
================
tidMatches
================
*/
func tidMatches(flags, query uint16) bool {
	for _, field := range [...]uint16{0x1c, 0x60, 0x780, 0xf800} {
		if want := query & field; want != 0 && flags&field != want {
			return false
		}
	}
	return true
}

/*
================
cargoGoodsCount

The reference server's cargo total: the stack count of every trade
goods row (TID 3.3.8.x) in the transport.
================
*/
func cargoGoodsCount(c *enterworld.Character) uint32 {
	// A vehicle without a bag (a riding horse) carries no goods. Reading
	// its missing bag panicked a trader's shop open (0x7338).
	if c.ActiveCOS == nil || c.ActiveCOS.Container == nil {
		return 0
	}
	total := int64(0)
	for _, row := range c.ActiveCOS.Container.Rows {
		if row.TypeFlags&2 == 0 && tidMatches(row.TypeFlags, cargoGoodsWildcard) && row.StackCount > 0 {
			total += row.StackCount
		}
	}
	return uint32(min(total, int64(^uint32(0))))
}

/*
================
characterLevelByte
================
*/
func characterLevelByte(c *enterworld.Character) uint8 {
	if c.Level == nil || *c.Level < 1 {
		return 1
	}
	return uint8(min(*c.Level, 255))
}

/*
================
maxMasteryByte

The reference server's maximum mastery level: the highest mastery level.
================
*/
func maxMasteryByte(c *enterworld.Character) uint8 {
	best := int64(0)
	for _, mastery := range c.Masteries {
		best = max(best, mastery.Level)
	}
	return uint8(min(best, 255))
}
