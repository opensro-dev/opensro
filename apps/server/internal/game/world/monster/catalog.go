/*
===========================================================================

catalog.go - monster templates, nests and live instance values

===========================================================================
*/

package monster

import (
	"iter"
	"math"
	"opensro.online/server/internal/game/abnormal"
	"opensro.online/server/internal/game/world/temple"
	"sort"

	"opensro.online/server/internal/domain"
)

// Port-only, custom. Arena bosses have a shared health and reward budget.
const ArenaBossDivisor = 20

// GidBase is the bottom of the monster entity-id band. Existing Go bands:
// players 100000+characterID, NPCs 200000+characterID+index (per-session),
// ground drops 300000+counter - so monsters start above all three. The old
// Node convention (210000+) is deliberately NOT carried over: it sits
// inside the Go NPC band's reachable range (200000+characterID) and would
// silently hand one gid to two entities (monster-live board seq25/seq18).
const GidBase uint32 = domain.MonsterGIDBase

/*
==================
NestRow

NestRow is one v1.150 npcpos anchor enriched by a matching v1.188
Nest/Tactics row. Numeric ids never cross that version boundary: the
adapter joins by codename, region, and the rounded anchor coordinates.
==================
*/
type NestRow struct {
	// NestID is the source Tab_RefNest dwNestID for a later population
	// (the temple triggers name nests by it); zero for v1.150 anchors.
	NestID uint32
	// WorldCode joins the source hive's GameWorldID to the authored world
	// definition by name; numeric IDs from another version are not portable.
	WorldCode string
	// PartyStripped says the nest's source world creates no party
	// monsters (party_strip.go): its party roll still disarms the nest,
	// but the monster is created without the party grade.
	PartyStripped bool
	Controls      TacticsControls
	HasControls   bool
	// Tacticsless marks an instance the spawn replace table took: the
	// reference server's hatch zeroes the tactics argument on a replace
	// match, so the actor is created with no tactics row - it never
	// latches an AggressType, sight-aggroes, or takes a target in
	// retaliation (WithoutTactics). Template nests never carry it, nor
	// does a replaced monster with its own row (WithObjectTactics).
	Tacticsless bool
	// ConditionalSkills are the nest tactics' health-band AI-skill
	// bindings (nestConditionalSkills, ai_skills.go); a promoted
	// champion instance carries its champion tactics' bindings
	// instead (PromoteToChampionTactics).
	ConditionalSkills [8]ConditionalSkill
	TargetPolicy      uint8 // native tactics+20: 0 retain, 1 latest, 2 scored
	SpawnPoint
	// EventStructID is a fortress structure's event zone (eventzonedata id):
	// the RefEventStructID its spawn row carries (CICATStruct 4FA0B0).
	EventStructID uint32
	// StartVacant is a fortress zone that starts with no structure (a
	// barricade site): its nest spawns nothing until the zone takes an
	// occupant (MonsterState.SetStructureOccupant).
	StartVacant bool
	// SanctumKeeper is a Pharaoh Temple sanctum keeper (#3787): its own
	// world opens only for the sanctum's schedule window, so the nest
	// never runs on its timer. The sanctum runtime spawns the keeper when
	// the gates open and bounds its lifetime to the window.
	SanctumKeeper bool
	// RetailEvidence reports that the server-side fields below came from a
	// matched population row. An unmatched v1.150 anchor remains passive but
	// receives the class-wide idle-wander primitive when its RefObj row has
	// nonzero walk speed; MaxCount zero in a matched row means zero.
	RetailEvidence bool
	// PolicyPinned says the population policy fields are intentionally
	// authored. RetailEvidence is provenance; resource-authored game areas set
	// PolicyPinned without pretending their rows came from the v1.188 tables.
	PolicyPinned bool
	// RarityOverride is an instance's full spawn byte: the grade the
	// native hatch rolled
	// (or a summon wave's authored grade). Template nests never carry one;
	// an instance without it inherits MonsterRef.MonsterType.
	RarityOverride    uint8
	HasRarityOverride bool
	// Radius is the Tab_RefNest nRadius containment radius.
	Radius float64
	// GenerateRadius is passed by the nest to the native spawn routine.
	GenerateRadius float64
	// ChampionGenPercentage is Tab_RefNest.nChampionGenPercentage.
	// The reference server rolls it when activating an ordinary monster slot,
	// then splits a successful promotion between champion and giant.
	ChampionGenPercentage int
	// MaxCount is the native dwMaxTotalCount live-instance cap.
	MaxCount int
	// Shared population cap across alternative nest locations. Key is a hash
	// of codename/anchor membership, not a newer-server numeric entity ID.
	// HiveMaxCount is dwOverwriteMaxTotalCount; HiveOrder is this nest's rank
	// in native hive order (ascending dwNestID).
	HiveKey      string
	HiveMaxCount int
	HiveOrder    int
	HiveDensity  HiveDensityPolicy
	// Seconds are converted to milliseconds before the native delay
	// roll samples its CRT
	// fraction. This is a millisecond interval, not an integer-second roll.
	RespawnDelayMinSec int
	RespawnDelayMaxSec int
	Respawn            bool
	// Aggressive is the activation's latched sight aggression, derived
	// from the row's AggressType by SightAggressive (types 0 and 3, plus
	// a type-2 row whose per-activation roll landed). Type 1 is passive.
	Aggressive bool
	SightRange float64
	// Raw reference-tactics +90 bits. Aggressive is a different native field;
	// never synthesize detection or acquisition cadence from that boolean.
	NativeTacticsFlags uint32
	// Champion is the tactics row named by this nest tactics' ChampionTacticsID
	// Without one, the native hatch never promotes the slot.
	HasChampionTactics bool
	ChampionTactics    ChampionTactics
	// InitialDir is Tab_RefNest.wInitialDir: the authored heading word used
	// for uniques and non-monster classes.
	InitialDir uint16
	// SpawnType is the database nest's spawn kind, carried only by the
	// temple population (the outdoor families refuse any nonzero kind at
	// import). Preserved as a fact on the nest; what the second kind
	// changes at spawn time is pinned by #1800 step 3 slice 4.
	SpawnType int
	// UniqueShare names the species whose spawn points this nest shares
	// (strint_uniques.go, SRO_STR_INT_UNIQUES). Every build of the species
	// keeps the whole anchor list in a hive of its own, and a spawn is
	// skipped while another live unique already stands on that point, so the
	// copies can be up together but never on the same ground. Empty is every
	// shipped nest.
	UniqueShare string
}

/*
==================
ChampionTactics

ChampionTactics includes the complete numeric row in Controls when sourced.
Storage coverage and runtime branch coverage are separate contracts.
A promoted champion or giant is created with this row instead of the nest's
ordinary tactics (the native hatch hands a promoted row to
creation instead of the nest's ordinary one).
==================
*/
type ChampionTactics struct {
	Controls           TacticsControls
	HasControls        bool
	Aggressive         bool
	SightRange         float64
	NativeTacticsFlags uint32
	TargetPolicy       uint8
}

/*
==================
PromoteToChampionTactics

PromoteToChampionTactics returns the nest copy a promoted instance is
created with: population fields stay, while every tactics-owned field
comes from the champion row.
==================
*/
func (nest NestRow) PromoteToChampionTactics(rarity uint8) NestRow {
	nest.HasRarityOverride = true
	nest.RarityOverride = rarity
	nest.Aggressive = nest.ChampionTactics.Aggressive
	nest.SightRange = nest.ChampionTactics.SightRange
	nest.NativeTacticsFlags = nest.ChampionTactics.NativeTacticsFlags
	nest.TargetPolicy = nest.ChampionTactics.TargetPolicy
	nest.Controls, nest.HasControls = nest.ChampionTactics.Controls, nest.ChampionTactics.HasControls
	if nest.ChampionTactics.HasControls {
		// The bindings are tactics-owned like the controls: the
		// promoted row fires its own tactics' health-band skills.
		nest.ConditionalSkills = nestConditionalSkills(nest.ChampionTactics.Controls.ID)
	}
	return nest
}

/*
==================
WithoutTactics

The nest copy a replaced instance is created with: population and
geometry fields stay, every tactics-owned field goes, and Tacticsless
records why. The reference server's hatch does the same to its own
creation arguments - on a spawn replace match it stores zero over the
tactics row it had selected (the nest's ordinary row, or the champion
row after a promotion) before the creation call makes the actor, so
the winter Snow Slave is born with no AggressType and no sight.
==================
*/
func (nest NestRow) WithoutTactics() NestRow {
	nest.Controls, nest.HasControls = TacticsControls{}, false
	nest.ConditionalSkills = [8]ConditionalSkill{}
	nest.TargetPolicy = 0
	nest.Aggressive = false
	nest.SightRange = 0
	nest.NativeTacticsFlags = 0
	nest.Tacticsless = true
	return nest
}

/*
==================
Template

Template is the immutable shipped-data population: every npcpos spawn
point whose refObjID passes the binary monster gate, joined with its
characterdata row. Built once at wiring time, shared read-only by every
division.
==================
*/
type Template struct {
	SummonRefs      []uint32
	Refs            map[uint32]MonsterRef
	Nests           []NestRow
	EvidenceMatches int
	// TempleTriggers is the staged Forgotten World in-world trigger data
	// (world/temple/trigger.go). Nil with SRO_FORGOTTEN_WORLD_ENTRY off.
	TempleTriggers *temple.Definitions
	// PillarControls is the Dimension Pillars' tactics by RefObjID,
	// attached at load only while SRO_FORGOTTEN_WORLD_ENTRY is on. A side
	// map, never a MonsterRef field: every Instance copies its Ref, so
	// the rare pillar rows must not widen the hot struct.
	PillarControls map[uint32]TacticsControls
	// TempleSummonControls is the default tactics of the pillar's Envy
	// summons by RefObjID, attached at load only while
	// SRO_FORGOTTEN_WORLD_ENTRY is on. Each row is the one the native
	// spawner reads for that kind: its own, or, inferred, its original
	// reference's (forgotten-world-envy-aggression-v1188.md claim 2). A
	// side map for the same reason as PillarControls.
	TempleSummonControls map[uint32]TacticsControls
	// EnragedScaling is the scaling the boot built the Enraged variants
	// with (enraged.go); nil when it built none (SRO_SERVER_MISSIONS).
	EnragedScaling *EnragedScaling
	// EnragedSummons maps a native summon child to the raised reference
	// an Enraged parent summons instead (enraged_summons.go); nil when the
	// boot built none.
	EnragedSummons map[uint32]uint32
	// TreasureLooks is the Treasure Rush chests' look by reference
	// (treasure_chest.go); nil when the boot built none.
	TreasureLooks map[uint32]TreasureLook
	// nestsByRegion indexes Nests by regionID for per-region
	// materialization.
	nestsByRegion map[uint16][]int
	// nestsByHive lists each overwrite hive's members in native hive order.
	nestsByHive map[string][]int
}

/*
==================
LoadTemplate

LoadTemplate builds the population template from one textdata directory
(the verified projection's textdata directory; both characterdata*.txt and npcpos.txt live there).
Empty data degrades to an empty template - simulation state over it allocates
nothing and emission stays empty, never a fault.
==================
*/
func LoadTemplate(textdataDir string) Template {
	// Evidence joins are compilation inputs. The returned template owns the
	// runtime projection; retaining these three source indexes duplicates it.
	populationEvidenceRows := combinePopulationEvidence(mustLoadPopulationEvidence(populationEvidenceTSV), mustLoadPopulationEvidence(populationSupplementTSV))
	laterDisabled := laterDisabledCodenames(populationEvidenceRows)
	populationTacticsControls := loadTacticsControls(tacticsControlsJSON)
	hiveCaps := loadHiveCaps(hiveCapsTSV)
	refs := LoadMonsterRefs(textdataDir)
	var nests []NestRow
	evidenceMatches := 0
	for _, point := range LoadSpawnPoints(textdataDir) {
		ref, ok := refs[point.RefObjID]
		if !ok {
			continue
		}
		nest := NestRow{SpawnPoint: point, WorldCode: "INS_DEFAULT"}
		if cap, ok := hiveCaps[evidenceKey(ref.Codename, point.RegionID, point.X, point.Y, point.Z)]; ok {
			nest.HiveKey, nest.HiveMaxCount, nest.HiveOrder = cap.Key, cap.Limit, cap.Order
			nest.HiveDensity = cap.Density
			nest.WorldCode = cap.WorldCode
			nest.PartyStripped = WorldCodeStripsParty(cap.WorldCode)
		}
		if evidence, matched := populationEvidenceRows[evidenceKey(
			ref.Codename,
			point.RegionID,
			point.X,
			point.Y,
			point.Z,
		)]; matched {
			nest.RetailEvidence = true
			nest.PolicyPinned = true
			nest.Radius = evidence.Radius
			nest.GenerateRadius = evidence.GenerateRadius
			nest.ChampionGenPercentage = evidence.ChampionGenPercentage
			nest.MaxCount = evidence.MaxCount
			if laterDisabled[ref.Codename] {
				// v1.150 places and requires this monster; see laterDisabledCodenames.
				nest.MaxCount = unmatchedAnchorInstanceLimit
			}
			nest.RespawnDelayMinSec = evidence.RespawnDelayMinSec
			nest.RespawnDelayMaxSec = evidence.RespawnDelayMaxSec
			nest.Respawn = evidence.Respawn
			nest.Aggressive = evidence.Aggressive
			nest.TargetPolicy = evidence.TargetPolicy
			nest.SightRange = evidence.SightRange
			nest.NativeTacticsFlags = evidence.NativeTacticsFlags
			nest.HasChampionTactics = evidence.HasChampion
			nest.ChampionTactics = evidence.Champion
			nest.InitialDir = evidence.InitialDir
			nest.SpawnType = evidence.SpawnType
			if controls, ok := populationTacticsControls[evidenceKey(ref.Codename, point.RegionID, point.X, point.Y, point.Z)]; ok {
				nest.Controls, nest.HasControls = controls.Normal, true
				nest.ConditionalSkills = nestConditionalSkills(nest.Controls.ID)
				if nest.HasChampionTactics && controls.HasChampion {
					nest.ChampionTactics.Controls, nest.ChampionTactics.HasControls = controls.Champion, true
				}
				if nest.HasChampionTactics != controls.HasChampion {
					panic("champion controls disagree with population evidence: " + ref.Codename)
				}
			} else {
				panic("population evidence lacks its complete tactics row: " + ref.Codename)
			}
			evidenceMatches++
		}
		nests = append(nests, nest)
	}
	restoreZeroCapNests(refs, nests, loadZeroCapCaps(zeroCapCapsTSV))
	template := TemplateFromParts(refs, nests)
	template.EvidenceMatches = evidenceMatches
	return template
}

/*
==================
restoreZeroCapNests

Gives a standalone nest capped at zero its native cap from the shipped
builds that keep it live.

The v1.188 evidence is one operator's shard backup. Beside the monsters it
disables everywhere (laterDisabledCodenames), it zeroes single nests of
monsters that keep live nests right beside them: the Bandit Stronghold
building's bandits and archers (regions 0x5BA0, 0x5CA0), the Stone Cave's
Nachal and Work Earth Ghost (0x8001), three KT Ong. The v1.150 client still
places every one of them, and the native ordinary hive spawns
nothing while the live count is not below its authored maximum.
A second VSRO shard and ISRO-R's archived Tab_RefNest_Back keep the
same nests, by region and anchor, with native caps (isror_zero_cap_caps.tsv;
scripts/build/import_isror_zero_caps.py says which one a monster takes); the
dungeon layer matches by its own region id. A hive member (an overwrite cap
above zero) is left alone: the overwrite hive caps it with the hive's own
limit.
==================
*/
func restoreZeroCapNests(refs map[uint32]MonsterRef, nests []NestRow, caps map[populationEvidenceKey]int) {
	for i := range nests {
		nest := &nests[i]
		if !nest.RetailEvidence || nest.MaxCount != 0 || nest.HiveMaxCount > 0 {
			continue
		}
		key := evidenceKey(refs[nest.RefObjID].Codename, nest.RegionID, nest.X, nest.Y, nest.Z)
		cap, ok := caps[key]
		if !ok {
			panic("monster: no ISRO-R cap for zero-cap nest " + key.Codename)
		}
		nest.MaxCount = cap
	}
}

/*
==================
TemplateFromParts

TemplateFromParts assembles a template from explicit refs + nest rows,
building the region and hive indexes (construction outside the package -
tests and fixtures; LoadTemplate is the production path).
==================
*/
func TemplateFromParts(refs map[uint32]MonsterRef, nests []NestRow) Template {
	template := Template{Refs: refs, Nests: make([]NestRow, 0, len(nests)), nestsByRegion: make(map[uint16][]int), nestsByHive: make(map[string][]int)}
	for _, nest := range nests {
		if nest.HasRarityOverride {
			panic("monster: template nests carry no spawn grade; the native hatch rolls it per spawn")
		}
		template.Nests = append(template.Nests, nest)
		index := len(template.Nests) - 1
		template.nestsByRegion[nest.RegionID] = append(template.nestsByRegion[nest.RegionID], index)
		if nest.HiveKey != "" {
			template.nestsByHive[nest.HiveKey] = append(template.nestsByHive[nest.HiveKey], index)
		}
	}
	for key, members := range template.nestsByHive {
		sort.SliceStable(members, func(i, j int) bool {
			return template.Nests[members[i]].HiveOrder < template.Nests[members[j]].HiveOrder
		})
		for _, index := range members {
			if template.Nests[index].WorldCode != template.Nests[members[0]].WorldCode {
				panic("monster: hive crosses world definitions")
			}
			if template.Nests[index].HiveDensity != template.Nests[members[0]].HiveDensity {
				panic("monster: hive " + key + " has inconsistent density policy")
			}
			if template.Nests[index].HiveMaxCount != template.Nests[members[0]].HiveMaxCount {
				panic("monster: overwrite hive " + key + " has inconsistent member limits")
			}
		}
	}
	return template
}

/*
==================
WithAdditionalNests

WithAdditionalNests returns a new immutable template with resource-authored
population rows appended and the region index rebuilt. The reference map is
shared read-only; nest slices and indexes are never aliased.
==================
*/
func (t Template) WithAdditionalNests(nests []NestRow) Template {
	combined := make([]NestRow, 0, len(t.Nests)+len(nests))
	combined = append(combined, t.Nests...)
	combined = append(combined, nests...)
	result := TemplateFromParts(t.Refs, combined).withTempleEntry(t)
	result.EvidenceMatches = t.EvidenceMatches
	result.SummonRefs = append([]uint32(nil), t.SummonRefs...)
	return result
}

/*
================
withTempleEntry

The Forgotten World entry's data rides beside the refs and nests: its
triggers, the pillars' tactics and the Envy summons' tactics. Every append
that rebuilds a template through TemplateFromParts must carry them from the
template it replaces, or the boot appends that run after AppendTemple wipe
them and the pillar dies with nothing to summon
(forgotten-world-entry-v1188.md claim 2).
================
*/
func (t Template) withTempleEntry(from Template) Template {
	// The Enraged scaling rides the same way (enraged.go).
	t.EnragedScaling = from.EnragedScaling
	t.EnragedSummons = from.EnragedSummons
	t.TreasureLooks = from.TreasureLooks
	t.TempleTriggers = from.TempleTriggers
	t.PillarControls = from.PillarControls
	t.TempleSummonControls = from.TempleSummonControls
	return t
}

/*
==================
CreatableRefs

Every monster reference the server can create, ordered by RefObjID: the
nests and summons, and every other row a GM's LOADMONSTER or a quest
script may name. The native client draws any characterdata monster on
demand (CICMonster_DeserializeSpawnPacket 861B00 loads its BSR), so the
browser's reference catalogue and the model bake cover this set, not the
populated one (#369). Fortress structures are their own roster.
==================
*/
func (t Template) CreatableRefs() []MonsterRef {
	refs := make([]MonsterRef, 0, len(t.Refs))
	for _, ref := range t.Refs {
		if !ref.Structure {
			refs = append(refs, ref)
		}
	}
	sort.Slice(refs, func(i, j int) bool { return refs[i].RefObjID < refs[j].RefObjID })
	return refs
}

/*
==================
SpawnableRefs

SpawnableRefs returns the monster references that actually appear in
the template's nest rows, ordered by RefObjID. This is the bootstrap
refObjSnapshot roster source: the client seeds its RefObj mirror ONCE
per session before the packet loop, so the snapshot must carry every
refObjId that can EVER stream to the session - an unseeded id arriving
on a later 0x30D7 is a silent client-side drop (WIP seq70 C contract;
there is no incremental roster seam and adding one would be
divergence).
==================
*/
func (t Template) SpawnableRefs() []MonsterRef {
	seen := make(map[uint32]bool)
	var refs []MonsterRef
	for _, id := range t.SummonRefs {
		if !seen[id] {
			seen[id] = true
			refs = append(refs, t.Refs[id])
		}
	}
	for _, nest := range t.Nests {
		if nest.InstanceLimit() == 0 {
			continue
		}
		if seen[nest.RefObjID] {
			continue
		}
		seen[nest.RefObjID] = true
		refs = append(refs, t.Refs[nest.RefObjID])
	}
	sort.Slice(refs, func(i, j int) bool { return refs[i].RefObjID < refs[j].RefObjID })
	return refs
}

/*
==================
InstanceLimit

InstanceLimit returns the authored live-instance cap for this nest. An
unmatched client anchor represents one fallback slot; an explicitly pinned
zero cap remains empty.
==================
*/
func (nest NestRow) InstanceLimit() int {
	if nest.PolicyPinned || nest.RetailEvidence {
		return nest.MaxCount
	}
	return unmatchedAnchorInstanceLimit
}

// unmatchedAnchorInstanceLimit is the live cap of a v1.150 anchor without a
// usable evidence cap: one fallback slot.
const unmatchedAnchorInstanceLimit = 1

/*
==================
NestIndexesInRegion

NestIndexesInRegion returns a copy of the immutable catalog index for one
region. Runtime population state lives in simulation; callers cannot retain
or mutate the catalog's internal index.
==================
*/
func (t Template) NestIndexesInRegion(regionID uint16) []int {
	return append([]int(nil), t.nestsByRegion[regionID]...)
}

/*
================
HiveNestIndexes

Return one overwrite hive's members in native hive order as a detached slice.
================
*/
func (t Template) HiveNestIndexes(key string) []int {
	return append([]int(nil), t.nestsByHive[key]...)
}

/*
================
HiveNestIndexAt

Expose a scalar without publishing the catalog's backing slice.
================
*/
func (t Template) HiveNestIndexAt(key string, ordinal int) int {
	return t.nestsByHive[key][ordinal]
}

/*
================
HiveNestIndexSequence

Iterate native hive order without lending mutable storage to simulation.
================
*/
func (t Template) HiveNestIndexSequence(key string) iter.Seq[int] {
	return func(yield func(int) bool) {
		for _, index := range t.nestsByHive[key] {
			if !yield(index) {
				return
			}
		}
	}
}

/*
==================
StructureOwner

The guild a camp belongs to. Immutable once made: writers replace the
pointer, never the value behind it.
==================
*/
type StructureOwner struct {
	GuildID   uint32
	GuildName string
}

/*
==================
Instance

Instance is a value snapshot of one live monster. Mutable ownership lives
in simulation.MonsterState; feature code receives copies and cannot retain
a pointer into authoritative world state.
==================
*/
type Instance struct {
	LinkedEffects *EffectSnapshot
	// Owner is the guild a headquarters (a camp) or a siege summon (a
	// guard, a tablet monster) belongs to; a camp's and a guard's spawn
	// rows name it. Nil for every other monster. It sits where the
	// padding after LinkedEffects was, so Instance keeps its size (the
	// tick's escaped copies stay in their allocation class).
	Owner         *StructureOwner
	SelfEffects   SelfEffects
	TargetEffects TargetEffects
	Help          HelpInbox
	Motion        MotionHold
	// Abnormal is the immutable abnormal-state block snapshot (nil when no
	// slot has ever been installed). Writers copy, mutate and replace it.
	Abnormal *abnormal.Block
	Gid      uint32
	Ref      MonsterRef
	// Nest is the population row the instance belongs to; Spawn is this
	// particular instance's generated home point inside Nest.GenerateRadius.
	Nest  NestRow
	Spawn SpawnPoint
	// NestDetached records removal of the live nest attachment. The authored
	// row and its creation-time home remain intact; simulation owns this flag
	// together with population capacity, independently of actor lifetime.
	NestDetached bool
	// NaturalUnique survives stuck and cross-plane releases of natural spawns.
	NaturalUnique bool
	// GMSpawned marks an instance a GM command created
	// (SpawnGMMonstersTracked). It fights and drops like any monster, but
	// its loot is conjured, not hunted: the weekly seal board never counts
	// its seal drops (#1641).
	GMSpawned bool
	// Arena marks a port-only solo-event encounter, never a global unique record.
	Arena           bool
	ConditionalUsed uint8
	// SpawnHeading is the wire heading word of the native creation heading
	// (native: random for monsters, wInitialDir for uniques).
	SpawnHeading uint16
	// TradeVariant picks a thief or hunter trade NPC's equipment
	// (TradeNpcMonster): native mob reset draws it as rand() & 0xFF,
	// the spawn-data writer sends it after the spawn grade, and
	// CICMonster_InitializeTradeEquipmentAndSkill (client
	// 861720) indexes the trade equipment table with it.
	TradeVariant uint8
	// StructureState is a fortress structure's state word (+0x764 on the
	// client; the reference server's structure state word): bit 0
	// destroyed.
	StructureState uint16
	// BodyStatus is the native body mode the spawn row carries (the
	// client reads it into +0x460 and applies it at spawn, client
	// CICMonster_ApplyInitialSpawnState 0x4F3B8B): 2 is untouchable, which
	// the attack check refuses (action monsterTargetRefusal). Zero for
	// every monster but an event box (Pandora's Box) the event sets.
	BodyStatus uint8
	// InertScenery marks a spawn that is scenery, not an actor: a Magic POP
	// summon flower never acquires, is never a candidate victim and never
	// takes damage (port-only, not native). The victim scans and the damage
	// doors read this field alone; the protected body modes (2 through 4)
	// stay the direct-attack refusal they always were
	// (action.monsterBodyProtected), so no existing monster changes.
	InertScenery bool
	// KeepsFloor holds an arena monster on the floor it spawned on
	// (LeavesFloor, floorhold.go): port-only, not native.
	KeepsFloor bool
	// CurrentHP is mutable instance state. Ref.MaxHP is only the static
	// RefObjChar base; EffectiveMaxHP applies the client-pinned rarity and
	// party-monster multipliers used by the target-status plane.
	CurrentHP uint32
	// AI +B0 accumulator; reset when the selected ssou command completes,
	// including command error, before any delayed cast release.
	DamageSinceSummon   uint32
	LastSummonCommandMs uint32
	// Identity projection of native AI target records +BC/+D0. Simulation owns
	// insertion and clearing; this is separate from the mover's active pursuit.
	Opponents [2]Opponent
	// Zero is idle; a positive deadline owns an accepted summon action.
	SummonActionUntilMs int64
	// Summoned instances have no nest slot and never respawn independently.
	SummonerGID uint32
	// Acquisition uses default tactics plus body radius; follow uses leader action range.
	SummonSightRange    float64
	SummonerFollowRange float64
	// SiegeGuildID is a siege object's owner guild (a fortress guard or
	// tablet monster, TID 1/2/4): its target query judges players
	// against this guild. Zero owns nothing, so it is hostile to nobody.
	SiegeGuildID uint32
}

/*
==================
Rarity

Rarity returns the byte consumed by CICMonster spawn. Static RefObjChar
type is the base; an evidenced population source may override both the
low monster-type nibble and high party-monster nibble per instance.
==================
*/
func (instance Instance) Rarity() uint8 {
	if instance.Nest.HasRarityOverride {
		return instance.Nest.RarityOverride
	}
	return instance.Ref.MonsterType & 0x0f
}

/*
==================
IsUnique

Whether this instance is a unique, as the one owner of the rule
(unique_nests.go) reads this instance's rarity.
==================
*/
func (instance Instance) IsUnique() bool {
	return RarityIsUnique(instance.Rarity())
}

/*
==================
Announces

Whether the shard is told of this instance's spawn and death, and its
kill is recorded: a grade-3 unique only (RarityAnnounces).
==================
*/
func (instance Instance) Announces() bool {
	return RarityAnnounces(instance.Rarity())
}

/*
==================
EffectiveMaxHP

EffectiveMaxHP returns the per-instance maximum the v1.150 target-status
client derives from RefObjChar MaxHP and the spawn rarity byte:
champion x2, giant x20, titan x100, elite x4; a high nibble of 1 then
applies the party-monster x10 multiplier. Unknown grades retain the base.
==================
*/
func (instance Instance) EffectiveMaxHP() uint32 {
	rarity := instance.Rarity()
	multiplier := uint64(1)
	switch rarity & 0x0f {
	case 1:
		multiplier = 2
	case 4:
		multiplier = 20
	case 5:
		multiplier = 100
	case 6:
		multiplier = 4
	case 7:
		// The v1.188 server's max-HP rule: grade 7, the strong event
		// monster, takes x30 (x300 as a party monster).
		multiplier = 30
	}
	if rarity>>4 == 1 {
		multiplier *= 10
	}
	scaled := uint64(instance.Ref.MaxHP) * multiplier
	if instance.ArenaBoss() {
		scaled = max(uint64(1), scaled/ArenaBossDivisor)
	}
	if scaled > math.MaxUint32 {
		return math.MaxUint32
	}
	return uint32(scaled)
}

/*
================
ArenaBoss - the arena pool selects the reference grade, before rarity rolls.
================
*/
func (instance Instance) ArenaBoss() bool {
	return instance.Arena && instance.Ref.MonsterType == gradeUnique
}
