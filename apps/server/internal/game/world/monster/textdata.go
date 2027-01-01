/*
===========================================================================

textdata.go - loading monster references from characterdata

Package monster owns immutable monster catalogs and behavior policy:
characterdata classification, npcpos/Nest population inputs, tactics, and
the pure mover transition model. Mutable division populations, identities,
HP, respawns, and mover commits live exclusively in simulation.MonsterState.

ROLE: the v1.150 client parses npcpos into a map that nothing reads back;
it is reference data, not a native spawn producer. The server population
keeps those v1.150 codenames and anchors, then enriches exact natural-key
matches with Nest/Hive/Tactics evidence recovered from the v1.188 shard
backup. Numeric ids never cross the version boundary.

===========================================================================
*/
package monster

import (
	"fmt"
	"maps"
	"math"
	"opensro.online/server/internal/data/texttable"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"
)

// oneDamageHitCodenames are the monsters every hit lands on for exactly 1.
// The v1.188 server's winter event registers the Snow Slave
// (MOB_EV_WINTER_SNOWMAN, the v1.696 row the Christmas import adds,
// scripts/content/winter_event_import.py) as a special target whose fixed damage
// is 1 (combat.OneDamageCap); its MaxHP 5 at level 1 makes five hits.
// The row exists only in a game root the winter import built, and only
// SRO_CHRISTMAS_EVENT spawns it (#4925), so a native game never meets it.
var oneDamageHitCodenames = map[string]bool{
	"MOB_EV_WINTER_SNOWMAN": true,
}

/*
==================
MonsterRef

MonsterRef is one characterdata row classified as a monster: the
reference identity plus the per-monster stats the create row and the
wander mover need.
==================
*/
type MonsterRef struct {
	RefObjID uint32
	// TrainingDummy is a port-only GM target, never a native monster or reward source.
	TrainingDummy bool
	// EventActor is a port-only scripted event actor (job war, jobwar.go):
	// no monster AI, status, knockdown, retaliation or kill reward; shown
	// to clients as an ownerless transport. Never a native monster row.
	EventActor bool
	// OneDamageHits: every hit on the monster lands for exactly 1
	// (oneDamageHitCodenames).
	OneDamageHits bool
	// TreasureChest is a Treasure Rush chest's rarity (treasure_chest.go;
	// port-only, custom, SRO_SERVER_MISSIONS); TreasureNone on every other
	// reference.
	TreasureChest TreasureRarity
	// DimensionPillar marks one of the seven base Dimension Pillars
	// (forgotten-world-entry-v1188.md claim 2). The pillars' tactics rows
	// ride the template's PillarControls side map, not this struct: every
	// Instance copies its Ref, so a per-pillar pointer here would tax
	// every monster's per-tick snapshot. Set at load only while
	// SRO_FORGOTTEN_WORLD_ENTRY is on (AppendTemple).
	DimensionPillar bool
	// TidWord is the packed RefObj TypeID word the client's GIDObject_SelectRuntimeClassAndSpawn
	// cascade classifies on. ARBITER-CLOSED (RZ seq42 gate + seq234
	// column ruling): the binary selects CLASS_CICMONSTER iff
	// (W & 0x7FE) == 0x0C6, W = word[RefObj+0] via
	// CGlobalDataManager::GetTIDFromObjectID (client GlobalDataManager_GetTIDFromObjectID). Every row this
	// loader classifies as a monster packs to exactly 0x00C6 (bit0 and
	// bits11-15 are never set by the packer), the canonical value for
	// create-row/refObjSnapshot emission.
	TidWord uint16
	// Structure is a fortress structure (structureTidGate).
	Structure bool
	// PharaohGearRate is the equipment multiplier of a Pharaoh Tomb monster
	// (pharaoh_tomb.go; port-only, not native). Only AppendPharaohTomb sets
	// it, from SRO_PHARAOH_TOMB_GEAR_RATE; 0 is every other monster, and 1 the
	// native rate.
	PharaohGearRate uint8
	// CostRepair and CostRevive are _RefObjCommon columns 27 and 28, the
	// reference's +0xA4 and +0xA8: a structure's full-repair price (the
	// reference server's siege-structure repair cost; its item repair reads
	// the same field) and the base a destroyed one pays first.
	CostRepair, CostRevive uint32
	// EnragedOf is the native unique an Enraged variant was built from
	// (enraged.go, Server Mission Engine, port-only); zero on every other
	// reference. The client wears that reference's model (at
	// Template.EnragedScaling's model scale), the Unique Tracker and the
	// achievements count the kill as the base's.
	//
	// Layout: every tick copies the reference and allocates Instances
	// that hold it; Instance plus its 8-byte malloc header fills the
	// 2304-byte size class exactly, so MonsterRef must not grow. The
	// Enraged fields fill padding: EnragedOf takes the slot CanRevive's
	// padding left, CanRevive and UniqueBuild sit in TypeID4's padding,
	// MagicalAttackScale in UniqueBuild's former one.
	EnragedOf uint32
	// UpgradeGold, UpgradeGuildPoints and BuildMinutes are a structure's
	// characterdata columns 110 to 112: what upgrading it costs the guild
	// member and the guild, and how long after it was made it must stand
	// before it may be upgraded again (the fortress structure upgrade).
	UpgradeGold, UpgradeGuildPoints, BuildMinutes uint32
	// ReqLevel is _RefObjCommon's ReqLevel1, characterdata column 33: the
	// level a fortress structure upgrade asks of the member raising a
	// structure to this one (40, 60 and 90 for tiers 2 to 4). Level is the
	// tier, not this.
	ReqLevel uint8
	// TypeID4 is characterdata column 12. The client classification gates
	// ignore it, but the reference server's spawn routine reads the full
	// TypeID word: monster TID4 4 (the MOB_QT_* quest monsters) never
	// becomes a party monster (the hatch's party-monster type test).
	// NativeTypeWord packs it into bits 11-15.
	TypeID4 uint8
	// CanRevive is _RefObjCommon column 23, bit 7 of the packed flags at
	// +0x8C (a structure a guild may rebuild).
	CanRevive bool
	// UniqueBuild is the permanent allocation a build-locked copy admits
	// (strint_uniques.go); UniqueBuildAny is the native rule, any attacker.
	UniqueBuild UniqueBuild
	Codename    string
	// VariantOf names the reference this one is a build-locked copy of
	// (strint_uniques.go, SRO_STR_INT_UNIQUES); empty for every shipped row.
	// Callers that ask "which unique is this" by codename (summon policy,
	// reward rules keyed on a species) read BaseCodename, so a copy keeps its
	// base's behaviour.
	VariantOf string
	// MagicalAttackScale is an Enraged variant's magical attack factor
	// (enraged.go); zero lets LevelClampAttackScale scale both lanes.
	MagicalAttackScale float32
	// HomeRadius: column 110 (Except_1) on a non-structure row (SiegeHomeRadius).
	HomeRadius uint32
	// Own characterdata OrgObjCodeName128, used by native default-tactics fallback.
	OriginalCodename string
	// NameStrID is characterdata+column 5 (the SN_MOB_* localization key);
	// Name is its English textdataname column-8 value. Native
	// CICharactor_DeserializeNameInfo stores the spawn row's explicit name
	// at CIGIDObject+0x108, while target-window fallback resolves the same
	// NameStrID from RefObjData+0x60. Keep both lanes sourced from the same
	// retail data rather than exposing the internal MOB_* codename as UI.
	NameStrID string
	Name      string
	// ModelPath / Level / MaxHP are the characterdata RefObj fields consumed
	// by the browser's +0x11c/+0x1a8/+0x1b0 mirrors. They are snapshot
	// metadata, not values inferred from a spawned instance.
	ModelPath string
	// RideModelPath / RiderTransformMode are the skilleffect.txt
	// #section characterInfo columns "ride" and "Ride Type". Native
	// SkillEffectCharacterInfo_ParseRow stores them at action-effect context
	// +0x24/+0x18; CICMonster_DeserializeSpawn constructs a linked CICRide
	// whenever +0x24 is non-null. This is a second visual resource, not a
	// characterdata RefObj link (Tiger Girl is tigerwoman.bsr riding
	// bluetiger.bsr).
	RideModelPath      string
	RiderTransformMode uint8
	Level              uint8
	MaxHP              uint32
	// RecoveryHP is the flat HP the monster's natural recovery restores
	// per four-second tick (colRecoveryHP); zero recovers nothing.
	RecoveryHP uint32
	// Country is RefObjCommon.Country (characterdata column 14): 0 China,
	// 1 Europe, 2 Islam, 3 random China/Europe. The native drop-reference builder reads this from
	// the defeated monster, not from the killer, to choose its country bucket.
	// Keeping it on the immutable monster ref prevents loot generation from
	// guessing by codename or leaking the player's race across the boundary.
	Country uint8
	// The eight RefObjChar combat parameters are columns 77..84 in the
	// shipped v1.150 characterdata. The reference server's monster
	// parameter initialisation writes the homologous fields to ParamKeeper
	// 5..12 in exactly this order.
	// CombatPinned distinguishes a real all-column snapshot from a
	// synthetic/admin ref that omitted the combat tail.
	CombatPinned    bool
	PhysicalDefense float64
	MagicalDefense  float64
	ParryRate       float64
	MagicalParry    float64
	EvasionRate     float64
	BlockRate       float64
	HitRate         float64
	CriticalRate    float64
	// ElementResist is characterdata columns 61..66 (RefObjChar +1A4..+1B8:
	// frozen, frostbite, burn, electric shock, poison, zombie). The native
	// parameter seeding stores them as parameters 1B, 1C, 1E, 1D, 1F and
	// 20; the abnormal roll reads
	// them in its own order (freeze, frostbite, shock, burn, poison, zombie).
	ElementResist [6]uint8
	// Reward/default-action tail, from the same shipped v1.150
	// characterdata row. ExpToGive is column 85. Columns 89..98 are the ten
	// default skill ids the retail GameServer chooses from for autonomous
	// attacks. RewardActionPinned is all-or-none so combat never silently
	// manufactures a reward or animation skill when a row is truncated.
	RewardActionPinned bool
	ExpToGive          uint32
	CreepType          uint32
	Knockdown          uint32
	KORecoverMs        uint32
	DefaultSkillIDs    [10]uint32
	// Boss holds a Forgotten World boss's timed and health skills; nil for
	// every other monster (ai_named_skills.go).
	Boss *BossSkills
	// MonsterType is characterdata column 15, the static RefObjChar monster-type byte. v1.150 contains
	// 5,967 normal (0) and 19 unique (3) rows. The v1.188 GameServer reads the homologous RefObj byte
	// before applying per-instance Nest/Hive promotion.
	MonsterType           uint8
	LevelClampAttackScale float32 // port-only (SRO_MOB_LEVEL_CLAMP, levelclamp.go): attack-range factor, zero is native; fills MonsterType's padding
	// WalkSpeed / RunSpeed are the per-monster +0x24c/+0x250 sources.
	// Columns 46/47 are identified by the v1.150 shipped rows (1933 =
	// 8/22, immobile NPC 7495 = 0/0) and cross-checked against the labelled
	// v1.188 server data.
	WalkSpeed float64
	RunSpeed  float64
	// ScaleDenom is the third scalar consumed by client CICharactor_DeserializeSpawnData (column 48).
	// It varies across the shipped roster and must remain per monster.
	ScaleDenom float64
	// BodyRadius is RefObjChar BCRadius (column 50, record+0xEE). The retail
	// GameServer reads it through actor vtable+0x560 and combines both actors'
	// radii with action reach before approach/range admission.
	BodyRadius float64
}

// characterdata column indices (0-based). Column->bit map ARBITER-CLOSED
// (RZ seq234, retracting seq42; the A8 dispute resolved in WIP seq99 /
// SRV seq26's favour): col 8 = char/bionic bit; cols 9/10/11 feed the
// 0x1C / 0x60 / 0x780 gate bands; col 11 is the monster(1)/NPC(2)
// discriminator, UNIQUELY forced by the two binary gates (monster
// client @0x851484 wants 0x080, NPC client @0x808a9b wants 0x100) crossed with the two
// shipped rows. col 12 (TID4) is NOT consumed by the classification
// gates.
const (
	colService     = 0
	colRefObjID    = 1
	colCodename    = 2
	colNameStrID   = 5
	colCharBit     = 8
	colTid1        = 9
	colTid2        = 10
	colTid3        = 11
	colTid4        = 12
	colCountry     = 14
	colMonsterType = 15
	// colRecoveryHP is the reference's +0xD4: the flat HP a monster's
	// natural recovery restores each four-second tick (characterdata
	// column 40). A negative value authors no recovery.
	colRecoveryHP    = 40
	colWalk          = 46
	colRun           = 47
	colScale         = 48
	colBodyRadius    = 50
	colModel         = 52
	colLevel         = 57
	colResistFrozen  = 61
	colMaxHP         = 59
	colPhysicalDef   = 77
	colMagicalDef    = 78
	colParryRate     = 79
	colMagicalParry  = 80
	colEvasionRate   = 81
	colBlockRate     = 82
	colHitRate       = 83
	colCriticalRate  = 84
	colExpToGive     = 85
	colCreepType     = 86
	colKnockdown     = 87
	colKORecoverMs   = 88
	colDefaultSkill1 = 89
	colDefaultSkillN = 98

	// _RefObjCommon's CanRevive, CostRepair and CostRevive.
	colCanRevive  = 23
	colCostRepair = 27
	colCostRevive = 28
	// _RefObjCommon's ReqLevel1, the first required-level pair's level.
	colReqLevel1 = 33

	// A structure's upgrade gold, guild points and build minutes.
	colUpgradeGold        = 110
	colUpgradeGuildPoints = 111
	colBuildMinutes       = 112
)

/*
==================
tidWordFromColumns

tidWordFromColumns packs the characterdata TypeID columns into the
RefObj TypeID word W. CITED-RZ-seq234 (arbiter ruling, triangulated: 2
binary gates x 2 shipped rows = a unique forcing):

	W = 0x02[charBit col8] | (TID1 col9)<<2 | (TID2 col10)<<5 | (TID3 col11)<<7
	MANGNYANG (1,1,2,1) -> 0x00C6 (monster); SMITH (1,1,2,2) -> 0x0146 (NPC).

==================
*/
func tidWordFromColumns(charBit, tid1, tid2, tid3 uint16) uint16 {
	word := (tid1&7)<<2 | (tid2&3)<<5 | (tid3&0xF)<<7
	if charBit != 0 {
		word |= 0x0002
	}
	return word
}

/*
==================
monsterTidGate

monsterTidGate is the exact GIDObject_SelectRuntimeClassAndSpawn (client 851420)
CLASS_CICMONSTER selection,
binary-proven and arbiter-confirmed (RZ seq42 gate + seq234 re-read):
four cmp gates (client @0x851460/0x85146b/0x851475/0x851484) combine to
(W & 0x7FE) == 0x0C6 (bit0 and bits11-15 are don't-care). Over the
confirmed packing this admits rows with (TID1=1, TID2=2, TID3=1) - the
admit-set RZ seq234 names as binding for the SRV filter.

KNOWN BAND MAP on the bits7-10 discriminator axis (A16, board
seq284/287/306 - the taxonomy is NOT complete, do not assume other
bands are empty): TID3=1 monster 0x00C6 (5,986 shipped rows) /
TID3=2 NPC 0x0146 / TID3=3 -> 0x01C6 (3,335 rows, COS-majority by
codename, class UNPINNED - no binary pin classifies them; they are
inventory, not admissible). Admission is by THIS gate only - never by
codename prefix (four MOB_*_COS rows live in the 0x01C6 band).
==================
*/
func monsterTidGate(w uint16) bool {
	return w&0x7FE == 0x00C6
}

/*
==================
structureTidGate

The fortress structures' band: TID1=1, TID2=2, TID3=5 packs to 0x02C6, the
word the reference type-flags test selects CLASS_CICATStruct by. The
reference server keeps them as character-object subclasses beside the
monsters, so they share the population owner, its targeting and its
damage; Structure marks the rows whose spawn row, behavior and damage
rules differ.
==================
*/
func structureTidGate(w uint16) bool {
	return w&0x7FE == 0x02C6
}

/*
==================
godEventZoneStructure

The Forgotten World gate rows are OBJECT event zones, not the fortress
structures' CICATStruct band: they pack as monsters but stand as immutable
zone objects (forgotten-world-triggers-v1188.md claim 5). The port decodes
them with the structure create row so a switch can open and close them, so
the prefix marks them here. Only the staged STRUCTURE_GOD_* kinds carry it.
==================
*/
func godEventZoneStructure(codename string) bool {
	return strings.HasPrefix(codename, "STRUCTURE_GOD_")
}

/*
==================
LoadMonsterRefs

LoadMonsterRefs scans every characterdata*.txt under textdataDir and
returns the rows whose packed TypeID word passes the binary monster
gate, keyed by RefObjID. Rows with service flag 0 are skipped (disabled
content). Missing directory or unreadable files degrade to an empty map
- simulation state then has no catalog and emission stays empty, never a
fault (the TextdataItems loader posture).
==================
*/
func LoadMonsterRefs(textdataDir string) map[uint32]MonsterRef {
	matches, err := filepath.Glob(filepath.Join(textdataDir, "characterdata*.txt"))
	if err != nil {
		return make(map[uint32]MonsterRef)
	}
	sort.Strings(matches)
	sources := append([]string{filepath.Join(textdataDir, "textdataname.txt"),
		filepath.Join(textdataDir, "skilleffect.txt")}, matches...)
	shards := skillShardPaths(textdataDir)
	sources = append(sources, shards...)
	parsed := monsterRefParses.Get(texttable.Fingerprint(sources...), func() *map[uint32]MonsterRef {
		tables := make([][][]string, 0, len(matches))
		for _, path := range matches {
			tables = append(tables, readTabbedFile(path))
		}
		refs := parseMonsterRefTables(textdataDir, tables)
		bindBossSkills(refs, namedSkillNumbers(shards))
		return &refs
	})
	// Parsed references are immutable values; the caller owns its copied map.
	refs := maps.Clone(*parsed)
	if !ForgottenWorldEntryEnabled() {
		for id, ref := range refs {
			if strings.HasPrefix(ref.Codename, "MOB_GOD_PILLAR_") {
				delete(refs, id)
			}
		}
	}
	return refs
}

// monsterRefParses shares one parse of the same characterdata tables per
// process (texttable.SharedParses); every caller gets its own map.
var monsterRefParses texttable.SharedParses[map[uint32]MonsterRef]

/*
================
parseMonsterRefTables

Parses characterdata row tables into MonsterRef records, resolving localized
display names and ride metadata from textdataDir when present.
================
*/
func parseMonsterRefTables(textdataDir string, tables [][][]string) map[uint32]MonsterRef {
	refs := make(map[uint32]MonsterRef)
	rides := loadMonsterRideMetadata(textdataDir)
	// Every characterdata codename, served or not: the characterInfo default
	// is the first record naming a known reference (client 91B7E0).
	known := make(map[string]bool)
	// textdataname.txt is the shipped symbol table: fields[1] is the
	// SN_* symbol and fields[8] is English. This is the same column contract
	// used by bootstrap's item loader; keeping the tiny reader local avoids
	// a monster -> bootstrap package cycle.
	names := make(map[string]string)
	for _, cols := range readTabbedFile(filepath.Join(textdataDir, "textdataname.txt")) {
		if len(cols) < 9 {
			continue
		}
		symbol := strings.TrimSpace(cols[1])
		english := strings.TrimSpace(cols[8])
		if strings.HasPrefix(symbol, "SN_") && english != "" {
			names[symbol] = english
		}
	}
	for _, table := range tables {
		for _, cols := range table {
			if len(cols) > colCodename {
				known[strings.TrimSpace(cols[colCodename])] = true
			}
			if len(cols) <= colMaxHP {
				continue
			}
			if strings.TrimSpace(cols[colService]) != "1" {
				continue
			}
			charBit, ok0 := columnUint(cols, colCharBit)
			tid1, ok1 := columnUint(cols, colTid1)
			tid2, ok2 := columnUint(cols, colTid2)
			tid3, ok3 := columnUint(cols, colTid3)
			tid4, ok4 := columnUint(cols, colTid4)
			if !ok0 || !ok1 || !ok2 || !ok3 || !ok4 || tid4 > 0x1f {
				continue
			}
			word := tidWordFromColumns(charBit, tid1, tid2, tid3)
			codename := strings.TrimSpace(cols[colCodename])
			structure := structureTidGate(word) || godEventZoneStructure(codename)
			if !monsterTidGate(word) && !structure && !SiegeGuardTidGate(word) {
				continue
			}
			refObjID, ok := columnUint32(cols, colRefObjID)
			if !ok {
				continue
			}
			walk, walkOK := columnFloat(cols, colWalk)
			run, runOK := columnFloat(cols, colRun)
			scale, scaleOK := columnFloat(cols, colScale)
			bodyRadius, bodyRadiusOK := columnFloat(cols, colBodyRadius)
			if !walkOK || !runOK || !scaleOK || !bodyRadiusOK ||
				math.IsNaN(walk) || math.IsInf(walk, 0) || walk < 0 ||
				math.IsNaN(run) || math.IsInf(run, 0) || run < 0 ||
				math.IsNaN(scale) || math.IsInf(scale, 0) || scale <= 0 ||
				math.IsNaN(bodyRadius) || math.IsInf(bodyRadius, 0) || bodyRadius < 0 ||
				// A structure's body is its model's collision (its record
				// radius is zero), and so is a fortress flag's; every
				// character has a radius.
				bodyRadius == 0 && !structure && !(SiegeGuardTidGate(word) && tid4 == SiegeFlagTID4) {
				continue
			}
			level, levelOK := columnUint(cols, colLevel)
			maxHP, maxHPOK := columnUint32(cols, colMaxHP)
			country, countryOK := columnUint(cols, colCountry)
			monsterType, monsterTypeOK := columnUint(cols, colMonsterType)
			// A level-0 fortress structure (an empty defensive position, a
			// headquarters site's base) has no hit points; the v1.188 server
			// still spawns it from its registered row (SpawnRegisteredStructures).
			if !levelOK || level > 255 || !maxHPOK || maxHP == 0 && !structure ||
				!countryOK || country > 3 ||
				!monsterTypeOK || monsterType > 0x0f {
				continue
			}
			parameters := CharacterParameters(cols)
			var expToGive, creepType, knockdown, koRecoverMs uint32
			var defaultSkillIDs [10]uint32
			rewardActionPinned := len(cols) > colDefaultSkillN
			if rewardActionPinned {
				var ok bool
				expToGive, ok = columnUint32(cols, colExpToGive)
				rewardActionPinned = rewardActionPinned && ok
				creepType, ok = columnUint32(cols, colCreepType)
				rewardActionPinned = rewardActionPinned && ok
				knockdown, ok = columnUint32(cols, colKnockdown)
				rewardActionPinned = rewardActionPinned && ok
				koRecoverMs, ok = columnUint32(cols, colKORecoverMs)
				rewardActionPinned = rewardActionPinned && ok
				defaultSkillIDs, ok = characterDefaultSkills(cols)
				rewardActionPinned = rewardActionPinned && ok
			}
			nameStrID := strings.TrimSpace(cols[colNameStrID])
			displayName := names[nameStrID]
			if displayName == "" {
				// A corrupt/incomplete localization table must not produce an
				// empty length-prefixed spawn name (which suppresses the
				// native name board). Codename is a visible degradation and
				// preserves packet alignment; it is not the normal UI source.
				displayName = strings.TrimSpace(cols[colCodename])
			}
			var recoveryHP uint32
			if len(cols) > colRecoveryHP {
				recoveryHP, _ = columnUint32(cols, colRecoveryHP)
			}
			var costRepair, costRevive, upgradeGold, upgradeGuildPoints, buildMinutes, homeRadius uint32
			var canRevive bool
			var reqLevel uint32
			if structure && len(cols) > colReqLevel1 {
				reqLevel, _ = columnUint32(cols, colReqLevel1)
			}
			if structure && len(cols) > colCostRevive {
				costRepair, _ = columnUint32(cols, colCostRepair)
				costRevive, _ = columnUint32(cols, colCostRevive)
				canRevive = strings.TrimSpace(cols[colCanRevive]) == "1"
			}
			if structure && len(cols) > colBuildMinutes {
				upgradeGold, _ = columnUint32(cols, colUpgradeGold)
				upgradeGuildPoints, _ = columnUint32(cols, colUpgradeGuildPoints)
				buildMinutes, _ = columnUint32(cols, colBuildMinutes)
			}
			if !structure && len(cols) > colUpgradeGold {
				homeRadius, _ = columnUint32(cols, colUpgradeGold)
			}
			refs[refObjID] = MonsterRef{
				RefObjID:           refObjID,
				TidWord:            word,
				Structure:          structure,
				CostRepair:         costRepair,
				CostRevive:         costRevive,
				CanRevive:          canRevive,
				UpgradeGold:        upgradeGold,
				UpgradeGuildPoints: upgradeGuildPoints,
				BuildMinutes:       buildMinutes,
				HomeRadius:         homeRadius,
				ReqLevel:           uint8(reqLevel),
				TypeID4:            uint8(tid4),
				Codename:           codename,
				OneDamageHits:      oneDamageHitCodenames[codename],
				OriginalCodename:   strings.TrimSpace(cols[4]),
				NameStrID:          nameStrID,
				Name:               displayName,
				ModelPath:          strings.TrimSpace(cols[colModel]),
				Level:              uint8(level),
				MaxHP:              maxHP,
				RecoveryHP:         recoveryHP,
				Country:            uint8(country),
				CombatPinned:       parameters.CombatPinned,
				PhysicalDefense:    parameters.PhysicalDefense,
				MagicalDefense:     parameters.MagicalDefense,
				ParryRate:          parameters.ParryRate,
				MagicalParry:       parameters.MagicalParry,
				EvasionRate:        parameters.EvasionRate,
				BlockRate:          parameters.BlockRate,
				HitRate:            parameters.HitRate,
				CriticalRate:       parameters.CriticalRate,
				ElementResist:      parameters.ElementResist,
				RewardActionPinned: rewardActionPinned,
				ExpToGive:          expToGive,
				CreepType:          creepType,
				Knockdown:          knockdown,
				KORecoverMs:        koRecoverMs,
				DefaultSkillIDs:    defaultSkillIDs,
				MonsterType:        uint8(monsterType),
				WalkSpeed:          walk,
				RunSpeed:           run,
				ScaleDenom:         scale,
				BodyRadius:         bodyRadius,
			}
		}
	}
	byCodename := make(map[string]MonsterRef, len(refs))
	for _, ref := range refs {
		if ref.Codename != "" {
			byCodename[ref.Codename] = ref
		}
	}
	for id, ref := range refs {
		ref.ModelPath = resolveMonsterModelPath(ref, byCodename)
		ride := rides.resolve(ref.Codename, ref.OriginalCodename, known)
		ref.RideModelPath, ref.RiderTransformMode = ride.modelPath, ride.transformMode
		refs[id] = ref
	}
	return refs
}

/*
================
resolveMonsterModelPath

Clone and variant rows (_CLON, _L2/_L3, regional aliases) store "xxx" in
column 52 (FileName128) and inherit their model path from column 4
(OrgObjCodeName128), matching the client asset bake's resolveNpcModel chain.
================
*/
func resolveMonsterModelPath(ref MonsterRef, byCodename map[string]MonsterRef) string {
	if ref.ModelPath != "" && !strings.EqualFold(ref.ModelPath, "xxx") {
		return ref.ModelPath
	}
	visited := map[string]bool{ref.Codename: true}
	current := ref.OriginalCodename
	for current != "" && !strings.EqualFold(current, "xxx") && !visited[current] {
		visited[current] = true
		parent, ok := byCodename[current]
		if !ok {
			break
		}
		if parent.ModelPath != "" && !strings.EqualFold(parent.ModelPath, "xxx") {
			return parent.ModelPath
		}
		current = parent.OriginalCodename
	}
	return ref.ModelPath
}

/*
================
monsterRideMetadata
================
*/
type monsterRideMetadata struct {
	modelPath     string
	transformMode uint8
}

/*
================
characterInfoRides

The characterInfo records of skilleffect.txt by codename, and their file
order. A record without a ride still counts: it ends the lookup.
================
*/
type characterInfoRides struct {
	byCodename map[string]monsterRideMetadata
	order      []string
}

/*
================
resolve

CharacterInfo_FindByRefThenOriginalThenDefault (client 9171B0): the reference's
own record, else its original reference's (characterdata column 4, the
OrgObjCodeName at +0x5C), else the default, the first record in file order
whose codename names a known reference (client 91B7E0). The unique encounters'
_L2/_L3 variants have no record of their own and ride their base's mount.
The bake's media resolver (buildNpcModelAssets characterInfoResolver)
follows the same chain and refuses any drift.
================
*/
func (r characterInfoRides) resolve(codename, original string, known map[string]bool) monsterRideMetadata {
	if ride, ok := r.byCodename[codename]; ok {
		return ride
	}
	if ride, ok := r.byCodename[original]; ok {
		return ride
	}
	for _, name := range r.order {
		if known[name] {
			return r.byCodename[name]
		}
	}
	return monsterRideMetadata{}
}

// characterInfoRange is a record codename covering an inclusive numbered
// range ("NAME001~010"), registered once per name (0091B830).
var characterInfoRange = regexp.MustCompile(`^(.*?)(\d{3})~(\d{3})$`)

/*
================
characterInfoCodenames
================
*/
func characterInfoCodenames(codename string) []string {
	m := characterInfoRange.FindStringSubmatch(codename)
	if m == nil {
		return []string{codename}
	}
	start, _ := strconv.Atoi(m[2])
	end, _ := strconv.Atoi(m[3])
	var names []string
	for i := start; i <= end; i++ {
		names = append(names, fmt.Sprintf("%s%03d", m[1], i))
	}
	return names
}

/*
==================
loadMonsterRideMetadata

loadMonsterRideMetadata projects the complete native ride contract from
skilleffect.txt. The enum values are executable-authored (the static table
consumed by client stdext_hash_map_wstring_uint32_find_value at 0xf091fc): none=0, RT_FIXED=1, RT_DUMMY=2.
Unknown tokens are rejected rather than silently inventing a transform.
Records with no ride are kept: they end the client 9171B0 lookup.
==================
*/
func loadMonsterRideMetadata(textdataDir string) characterInfoRides {
	result := characterInfoRides{byCodename: make(map[string]monsterRideMetadata)}
	inCharacterInfo := false
	for _, cols := range readTabbedFile(filepath.Join(textdataDir, "skilleffect.txt")) {
		if len(cols) == 0 {
			continue
		}
		first := strings.TrimSpace(cols[0])
		if section, ok := textdataSection(cols); ok {
			inCharacterInfo = strings.EqualFold(section, "characterInfo")
			continue
		}
		if !inCharacterInfo || len(cols) < 5 {
			continue
		}
		codename := first
		if codename == "" || strings.HasPrefix(codename, "//") {
			continue
		}
		ridePath := strings.TrimSpace(cols[4])
		if ridePath == "" || strings.EqualFold(ridePath, "none") {
			result.register(codename, monsterRideMetadata{})
			continue
		}
		var mode uint8
		switch strings.ToUpper(strings.TrimSpace(cols[3])) {
		case "NONE":
			mode = 0
		case "RT_FIXED":
			mode = 1
		case "RT_DUMMY":
			mode = 2
		default:
			continue
		}
		result.register(codename, monsterRideMetadata{modelPath: ridePath, transformMode: mode})
	}
	return result
}

/*
================
register

Records the ride of one characterInfo row under every name it covers.
================
*/
func (r *characterInfoRides) register(codename string, ride monsterRideMetadata) {
	for _, name := range characterInfoCodenames(codename) {
		// client 91B7E0 overwrites a repeated record; its place in the default
		// search stays where the name first appeared.
		if _, known := r.byCodename[name]; !known {
			r.order = append(r.order, name)
		}
		r.byCodename[name] = ride
	}
}

/*
==================
textdataSection

textdataSection recognizes both section spellings shipped by the media:
"#section name" and the tabular "#section<TAB>name" form. Callers have
already split the record into columns, so inspecting cols[0] alone loses
the name in the latter (the form used by the retail skilleffect.txt).
==================
*/
func textdataSection(cols []string) (string, bool) {
	fields := strings.Fields(strings.Join(cols, "\t"))
	if len(fields) == 0 || !strings.EqualFold(fields[0], "#section") {
		return "", false
	}
	if len(fields) < 2 {
		return "", true
	}
	return fields[1], true
}

/*
================
TemplePillar

One of the seven base Dimension Pillars (forgotten-world-entry-v1188.md
claim 2). Their tactics rows are attached at load only while
SRO_FORGOTTEN_WORLD_ENTRY is on, so this is a field read for the AI hot
paths, never an environment or codename lookup.
================
*/
func (ref MonsterRef) TemplePillar() bool {
	return ref.DimensionPillar
}

/*
==================
MonsterRef.AchievementRefObjID

The reference the achievements count this monster's kill under: an
Enraged variant's base (F39), every other reference itself. The Unique
Tracker and the Kill History keep the variant's own reference.
==================
*/
func (ref MonsterRef) AchievementRefObjID() uint32 {
	if ref.EnragedOf != 0 {
		return ref.EnragedOf
	}
	return ref.RefObjID
}

/*
==================
MonsterRef.BaseCodename

The shipped codename of the species this reference belongs to: its own,
unless it is a build-locked copy (strint_uniques.go) or an Enraged
variant (enraged.go).
==================
*/
func (ref MonsterRef) BaseCodename() string {
	if ref.VariantOf != "" {
		return ref.VariantOf
	}
	return ref.Codename
}

/*
==================
RewardCodename

The codename the unique reward tables read (the seal draws, the Sun
chance, the seal pity's kill chance): an Enraged variant's base, whose
rows those tables hold (port-only, custom, SRO_SERVER_MISSIONS); every
other monster's own codename, so no native or STR/INT reward changes.
==================
*/
func (ref MonsterRef) RewardCodename() string {
	if ref.EnragedOf != 0 {
		return ref.BaseCodename()
	}
	return ref.Codename
}

/*
==================
AttackRefused

Whether a build-locked copy refuses this attacker (SRO_STR_INT_UNIQUES,
port-only). The permanent allocation decides: a strictly physical total
(strength above intelligence) is the STR build, and every other total -
balanced included - is the INT build. A balanced character therefore
attacks the INT copy and is refused by the STR one. Every shipped
reference is UniqueBuildAny and refuses nobody, so the native path is
unchanged.
==================
*/
func (ref MonsterRef) AttackRefused(strength, intellect int64) bool {
	switch ref.UniqueBuild {
	case UniqueBuildSTR:
		// Strictly physical: an allocation with more intelligence is not
		// physical, so a balanced character is refused here.
		return strength <= intellect
	case UniqueBuildINT:
		// Magical covers intelligence and balance; only a strictly physical
		// allocation is refused.
		return strength > intellect
	}
	return false
}

/*
==================
DisplayName

DisplayName returns the explicit retail name carried by monster spawn
rows. Synthetic tests and administratively injected refs may omit Name;
codename is the last-resort nonempty fallback for those rows.
==================
*/
func (ref MonsterRef) DisplayName() string {
	if name := strings.TrimSpace(ref.Name); name != "" {
		return name
	}
	return strings.TrimSpace(ref.Codename)
}

/*
================
columnUint
================
*/
func columnUint(cols []string, index int) (uint16, bool) {
	v, err := strconv.ParseUint(strings.TrimSpace(cols[index]), 10, 16)
	if err != nil {
		return 0, false
	}
	return uint16(v), true
}

/*
================
columnUint32
================
*/
func columnUint32(cols []string, index int) (uint32, bool) {
	v, err := strconv.ParseUint(strings.TrimSpace(cols[index]), 10, 32)
	if err != nil {
		return 0, false
	}
	return uint32(v), true
}

/*
================
columnFloat
================
*/
func columnFloat(cols []string, index int) (float64, bool) {
	v, err := strconv.ParseFloat(strings.TrimSpace(cols[index]), 64)
	if err != nil {
		return 0, false
	}
	return v, true
}

/*
================
nonNegativeColumnFloat
================
*/
func nonNegativeColumnFloat(cols []string, index int) (float64, bool) {
	value, ok := columnFloat(cols, index)
	if !ok || math.IsNaN(value) || math.IsInf(value, 0) || value < 0 {
		return 0, false
	}
	return value, true
}

/*
================
elementResist

elementResist returns the roll-ordered element resists. Columns are
frozen, frostbite, burn, shock, poison, zombie; burn and shock swap.
================
*/
func elementResist(cols []string) [6]uint8 {
	var out [6]uint8
	if len(cols) <= colResistFrozen+5 {
		return out
	}
	for i, column := range [6]int{0, 1, 3, 2, 4, 5} {
		v, err := strconv.Atoi(strings.TrimSpace(cols[colResistFrozen+column]))
		if err == nil && v > 0 && v <= 255 {
			out[i] = uint8(v)
		}
	}
	return out
}
