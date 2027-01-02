/*
===========================================================================

bootstrap.go - Package enterworld.

===========================================================================
*/

package enterworld

import (
	"fmt"
	"math"
	"slices"
	"strings"

	log "github.com/sirupsen/logrus"
	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/tunables"
	"opensro.online/server/internal/game/world/simulation"
	"opensro.online/server/internal/releaseprotocol"
)

// Stable bootstrap and wire-policy values live with the assembly they govern.
const (
	// BootstrapMode is the contract tag stamped on successful responses.
	BootstrapMode = "v150-browser-local-player-race-aware-empty-object-list"
	// BootstrapProtocolVersion is the semantic EnterWorld DTO contract, owned
	// by the release protocol so it cannot change without a new one. It is
	// independent of the Alpha blob wrapper and HELLO/WELCOME versions.
	BootstrapProtocolVersion = releaseprotocol.BootstrapContract
	// DefaultDivisionID is the divisionIdFor fallback.
	DefaultDivisionID = domain.DefaultDivisionID

	nativeResultFailure       = 0x00
	nativeResultSuccess       = 0x01
	nativeErrorInvalidRequest = 0x02
	nativeErrorCharacter      = 0x10
	// UIO_MSG_ERROR_OVERLAP: the account already has a character in the
	// world (the gateway's already-connected refusal).
	nativeErrorOverlap = 0x11

	// Earlier _AddNewChar body in the research backup @0x53f22d0 seeds
	// 45 inventory slots, zero gold/SP and level 1. The newer customized
	// bodies grant 500000 gold/2000000 SP; do not import those server edits.
	defaultStartingGold int64 = 0
	maxObjectListRows         = 1<<16 - 1
	objectListStartMode byte  = 0x01

	goldHeapSmallCodename  = "ITEM_ETC_GOLD_01"
	goldHeapMediumCodename = "ITEM_ETC_GOLD_02"
	goldHeapLargeCodename  = "ITEM_ETC_GOLD_03"
)

/*
================
Build

Build ports buildMissionBootstrap. The visual loadout is derived, the
inventory seeded, and the overlay RE-APPLIED after seeding so a first-ever
and a restored session carry the same payload shape (the Node comment
documents why: a payload whose SHAPE depends on how many times a character
has logged in makes the client take different branches on the same code
path).
================
*/
func Build(deps *Deps, request BootstrapRequest) *BootstrapResult {
	result := buildBootstrap(deps, request)
	if result.NativeResult != nativeResultSuccess {
		logRefusedEntry(request, result)
	}
	return result
}

/*
================
logRefusedEntry

Every refused entry, login and re-entry alike, as one log line: the
player sees only a native code (S2 is 0x02, which eleven refusals share),
so without this line a refusal is found only by reading the store
(#4019).
================
*/
func logRefusedEntry(request BootstrapRequest, result *BootstrapResult) {
	fields := log.Fields{"division": request.DivisionID, "character": request.CharacterName,
		"code": fmt.Sprintf("0x%02X", result.NativeErrorCode), "reason": result.Reason}
	log.WithFields(fields).Warn("enterworld: entry refused")
}

/*
================
logLeftOutOfEntry

A saved record this build cannot present (a companion, an item, a quest) is
left out of the entry and kept in the store. The character still enters: one
bad record must never keep a player out of the game.
================
*/
func logLeftOutOfEntry(divisionID, name string, cause error) {
	log.WithFields(log.Fields{"division": divisionID, "character": name, "cause": cause}).
		Warn("enterworld: a saved record was left out of the entry")
}

/*
================
presentableItems

The bag's wire rows, less any row that has no item body.
================
*/
func presentableItems(divisionID string, character *Character) []WireItem {
	rows := InventoryWireItems(character.MissionInventory)
	kept := rows[:0]
	for _, row := range rows {
		if len(BuildItemBody(row)) == 0 {
			logLeftOutOfEntry(divisionID, character.Name, fmt.Errorf("slot %d item %d has no item body", row.Slot, row.RefObjID))
			continue
		}
		kept = append(kept, row)
	}
	return kept
}

/*
================
buildBootstrap

Build's body; every return is the result Build logs when it refuses.
================
*/
func buildBootstrap(deps *Deps, request BootstrapRequest) *BootstrapResult {
	divisionID := resolveBootstrapDivision(deps, request.DivisionID)
	if divisionID == "" {
		return Failure(nativeErrorInvalidRequest, "unknownDivision")
	}
	characterName := strings.TrimSpace(request.CharacterName)
	if characterName == "" {
		return Failure(nativeErrorCharacter, "missingCharacterName")
	}

	var liveCharacter *Character
	if deps.Characters != nil {
		for _, candidate := range deps.Characters.CharactersForDivision(divisionID) {
			if candidate != nil && strings.EqualFold(candidate.Name, characterName) {
				liveCharacter = candidate
				break
			}
		}
	}
	if liveCharacter == nil {
		return Failure(nativeErrorCharacter, "characterNotFound")
	}
	request.hold.Mark("lookup")

	character := readCharacterSnapshot(deps, divisionID, liveCharacter)
	if character == nil {
		return Failure(nativeErrorCharacter, "characterNotFound")
	}
	request.hold.Mark("snapshot")
	if character.DeletePending {
		return Failure(nativeErrorInvalidRequest, "deletePending")
	}
	if candidateEntry := ResolveLocalPlayerEntry(character, deps.Roster); deps.CanEnterWorldRegion != nil &&
		!deps.CanEnterWorldRegion(character, uint16(candidateEntry.StartProfile.RegionID)) {
		return Failure(nativeErrorInvalidRequest, "areaAccessDenied")
	}

	// Creation grants the starter inventory (store.Options.DefaultInventory);
	// a record created before that seed existed gets the same grant here.
	if character.MissionInventory == nil {
		starter := StarterEquipRoster(character, deps.Roster, deps.Items, deps.EquipItemsEnabled)
		deps.Mutate(liveCharacter, "bootstrap-seed", func() {
			// A concurrent enter-world can seed between the snapshot and
			// this door; the grant rechecks under the authority write lock.
			GrantStarterInventory(liveCharacter, starter, CreationExternItems(deps.Items))
		})

		character = readCharacterSnapshot(
			deps,
			divisionID,
			liveCharacter,
		)
		if character == nil {
			return Failure(nativeErrorCharacter, "characterNotFound")
		}
		if character.DeletePending {
			return Failure(nativeErrorInvalidRequest, "deletePending")
		}
	}

	// The beta starter kit backfills every character on entry (starterkit.go),
	// and its HP/MP potions are topped up to a full stack (starterrefill.go).
	// Each is its own door, so the item ledger and the free-grant days
	// (#3307) tell a kit from a refill; the refill reads the snapshot the
	// kit left, as it did when both shared one door.
	if len(deps.StarterKit) > 0 && StarterKitMissing(character, deps.StarterKit) {
		deps.Mutate(liveCharacter, domain.GrantStarterKit, func() { GrantStarterKit(liveCharacter, deps.StarterKit) })
		if character = readCharacterSnapshot(deps, divisionID, liveCharacter); character == nil {
			return Failure(nativeErrorCharacter, "characterNotFound")
		}
	}
	if len(deps.StarterRefills) > 0 && StarterRefillShort(character, deps.StarterRefills) {
		deps.Mutate(liveCharacter, domain.GrantStarterRefill, func() { RefillStarterPotions(liveCharacter, deps.StarterRefills) })
		if character = readCharacterSnapshot(deps, divisionID, liveCharacter); character == nil {
			return Failure(nativeErrorCharacter, "characterNotFound")
		}
	}

	if deps.PrepareEntry != nil {
		if err := deps.PrepareEntry(divisionID, character.Name); err != nil {
			return Failure(nativeErrorInvalidRequest, "worldAdmission: "+err.Error())
		}
	}
	if deps.RestoreEntryEffects != nil {
		deps.RestoreEntryEffects(divisionID, character.Name)
	}
	if deps.PrepareEntry != nil || deps.RestoreEntryEffects != nil {
		// Admission can retire an expired item-owned summon. Serialize the committed
		// inventory and companion state, not the snapshot taken before restoration.
		character = readCharacterSnapshot(deps, divisionID, liveCharacter)
	}
	request.hold.Mark("prepare")
	deps.normalizeQuests(divisionID, character)
	if deps.EntryBetaSilk != nil {
		deps.EntryBetaSilk(character)
	}
	// A configured event window that has ended takes its remaining
	// boxes at this first entry after the end (halloween.go); the
	// conditional door writes only when a box row actually leaves, so
	// offline characters are covered at their next entry and nobody
	// else's record changes.
	if deps.RemoveExpiredEventBoxes != nil {
		removed := false
		deps.Update(liveCharacter, "expired-event-boxes", func() bool {
			removed = deps.RemoveExpiredEventBoxes(liveCharacter)
			return removed
		})
		if removed {
			character = readCharacterSnapshot(deps, divisionID, liveCharacter)
			if character == nil {
				return Failure(nativeErrorCharacter, "characterNotFound")
			}
		}
	}
	// Native deletes an out-of-period rental when its storage loads
	// (_DelExpiredRentItemInStorage), so the expiry takes the row at
	// the first entry past it; the conditional door writes only then.
	if deps.RemoveExpiredRentItems != nil {
		removed := false
		deps.Update(liveCharacter, "expired-rent-items", func() bool {
			removed = deps.RemoveExpiredRentItems(liveCharacter)
			return removed
		})
		if removed {
			character = readCharacterSnapshot(deps, divisionID, liveCharacter)
			if character == nil {
				return Failure(nativeErrorCharacter, "characterNotFound")
			}
		}
	}
	// World entry is where the v1.150 client learns its capacity, so slots
	// an expansion quest paid become usable here (inventory_capacity.go).
	// The port-only inventory-pages base rides the same presentation: the
	// encoded entry shows it, and the live record adopts it on encode.
	request.hold.Mark("normalize")
	presented := character.PresentInventoryExpansion()
	if deps.InventoryPages {
		presented = character.RaiseInventoryFloor(domain.InventoryPagesBase) || presented
	}
	result := buildCharacterProjection(deps, divisionID, character, request.hold, request.SessionConstants)
	if result.NativeResult == nativeResultSuccess {
		result.liveOwner = liveCharacter
		if presented {
			// Browser admission still has to encode this projection. Retain the
			// authority handle so only a successfully encoded entry adopts it.
			result.inventoryOwner = liveCharacter
		}
	}
	return result
}

/*
================
buildCharacterProjection

buildCharacterProjection assembles an already-admitted detached actor. It
never seeds or mutates the live character, so re-entry can be prepared before
an authoritative relocation/revival commits.
================
*/
func buildCharacterProjection(deps *Deps, divisionID string, character *Character, hold *simulation.HoldBreakdown, statedConstants string) *BootstrapResult {
	// Both callers pass a snapshot, so the running events' groups join the
	// entry without touching the stored record; a fresh slice keeps the
	// snapshot from sharing the record's backing array.
	if deps.EntryEventGroups != nil {
		character.EnterEventGroupIds = withEventGroups(character.EnterEventGroupIds, deps.EntryEventGroups())
	}
	entry := ResolveLocalPlayerEntry(character, deps.Roster)
	if deps.EntryPopulationLease != nil {
		lease, valid := deps.EntryPopulationLease(divisionID, character.Name)
		if !valid || uint32(lease.ID) != entryFortressWorld(&entry) {
			return Failure(nativeErrorInvalidRequest, "worldMembershipUnavailable")
		}
		entry.Population = lease
	}
	entry.WalkSpeed, entry.RunSpeed, entry.ActionSpeed = 20, 50, 100
	if deps.EntryActionSpeed != nil {
		entry.ActionSpeed = deps.EntryActionSpeed(divisionID, character.Name)
	}
	if deps.EntrySkills != nil {
		entry.SpawnSkills = deps.EntrySkills(divisionID, character.Name)
	}
	if deps.EntryMovementSpeeds != nil {
		entry.WalkSpeed, entry.RunSpeed = deps.EntryMovementSpeeds(divisionID, character.Name)
	}
	if !validEntrySkills(entry.SpawnSkills) {
		return Failure(nativeErrorInvalidRequest, "invalidEntrySkills")
	}
	if deps.CanEnterWorldRegion != nil &&
		!deps.CanEnterWorldRegion(character, uint16(entry.StartProfile.RegionID)) {
		return Failure(nativeErrorInvalidRequest, "areaAccessDenied")
	}
	saved := entry.StartProfile
	boat := uint8(0)
	if deps.BoatSurface != nil {
		boat = 1
		if character.World != nil && character.World.BoatDock != nil && character.World.BoatMooring == nil {
			if height, ok := deps.BoatSurface(simulation.Spawn{RegionID: uint16(saved.RegionID), X: saved.X, Z: saved.Z}); ok {
				if math.Abs(height-saved.Y) > .001 {
					entry.StartProfile.Y = height
					adoptEntryPlacement(deps, divisionID, character.Name, saved, &entry, false)
				}
				boat = 2
				if character.World.BoatCaptain != 0 {
					boat = 3
				}
			}
		}
	}
	lifted := boat < 2 && LiftSpawnAboveTerrain(&entry, deps.SpawnTerrainHeight, deps.SpawnSurfaceHeight)
	rescued := boat < 2 && RescueStrandedSpawn(&entry, deps.RelocateStrandedSpawn)
	if lifted || rescued {
		adoptEntryPlacement(deps, divisionID, character.Name, saved, &entry, rescued)
	}
	eventGuideStateMask := ResolveEventGuideStateMask(character)
	bubbleGuideStateMask := ResolveBubbleGuideStateMask(character)

	// Inventory, appearance, and wire rows derive from one detached snapshot.
	inventoryRows := presentableItems(divisionID, character)

	localPlayerPayload := BuildLocalPlayerEntryPayload(character, &entry, eventGuideStateMask, inventoryRows)
	hold.Mark("entry")
	objectID := ObjectIDForCharacter(character)

	equipItems := encodeEquipItems(inventoryRows)
	hold.Mark("items")
	var avatarItems []EquipItemRow
	if character.AvatarInventory != nil {
		avatarItems = encodeEquipItems(InventoryWireItems(character.AvatarInventory.Rows))
	}

	refObjSnapshot := filteredRefObjSnapshot(deps)
	magicOptionSnapshot := buildMagicOptionSnapshot(deps, character)
	// The session constants go once per session (#4421): a re-entry
	// stating the digest it holds omits both snapshots here and the
	// commerce seed at game-ready; the answer always names the digest.
	constantsDigest := sessionConstantsDigest(deps, refObjSnapshot, magicOptionSnapshot)
	omitConstants := constantsDigest != "" && statedConstants == constantsDigest

	var systemMessages interface{} = []string{}
	if deps.SystemMessages != nil {
		systemMessages = deps.SystemMessages(character)
	}

	packets := buildBootstrapPackets(deps, divisionID, character, &entry, localPlayerPayload, objectID)
	hold.Mark("packets")
	academyMember := false
	var skillSnapshot []SpawnSkillRow
	if deps.BrowserReferences == nil {
		skillSnapshot = spawnSkillSnapshot(deps.Skills)
	}
	if deps.TrainingCamps != nil {
		_, academyMember = deps.TrainingCamps.CampOfCharacter(divisionID, character.ID)
	}
	spiritSkills := entrySpiritSkills(deps, divisionID, character)
	// The switch itself is the entry's word (SpiritSocket): with it on,
	// the field is named even when nothing is lent, so the client can
	// follow the switch rather than the bag (#5933).
	if spiritSkills == nil && deps.SpiritSocket {
		spiritSkills = []uint32{}
	}
	result := &BootstrapResult{
		NativeResult:         nativeResultSuccess,
		DivisionID:           divisionID,
		Character:            character,
		AcademyMember:        academyMember,
		EventGuideStateMask:  eventGuideStateMask,
		BubbleGuideStateMask: bubbleGuideStateMask,
		RefObjSnapshot:       refObjSnapshot,
		RefSkillSnapshot:     skillSnapshot,
		SpiritSkills:         spiritSkills,
		SkillCooldowns:       entrySkillCooldowns(deps, character, spiritSkills),
		ItemCooldowns:        entryItemCooldowns(deps, character),

		MagicOptionSnapshot:     magicOptionSnapshot,
		SessionConstants:        constantsDigest,
		OmitSessionConstants:    omitConstants,
		AvatarMagicOptions:      buildAvatarMagicOptions(deps),
		SiegeItemForgeGroups:    deps.SiegeItemForgeGroups,
		SiegeFortressData:       siegeFortressRows(deps),
		SiegeStructUpgrades:     deps.SiegeStructUpgrades,
		GameWorldData:           DefaultGameWorldDataRows(),
		AvatarItems:             avatarItems,
		JobGear:                 jobGearRows(deps, character),
		JobGearOff:              !deps.JobGear && len(character.WornJobGear()) > 0,
		EquipItems:              equipItems,
		LocalPlayerEntry:        &entry,
		ChatPermissions:         ChatPermissions{},
		ChatMessages:            []string{},
		SystemMessages:          systemMessages,
		Packets:                 packets,
		UnlimitedItems:          StarterKitRefObjIDs(deps.StarterKit),
		MasteryTotalOverride:    MasteryAllowanceOverride(deps.MasteryTotalOverride, deps.BetaMasteryEarly, character),
		LevelCap:                deps.LevelCap,
		EquipmentSets:           deps.PublishedSets(),
		SocketStones:            deps.SocketStones,
		CraftRecipes:            deps.CraftRecipes,
		AwakenStones:            deps.AwakenStones,
		StorageAutoStack:        deps.StorageAutoStack,
		ChatItemLinks:           deps.ChatItemLinks,
		Boat:                    boat,
		BoatOwned:               boat != 0 && character.World != nil && character.World.BoatOwned,
		FastDenReturn:           deps.FastDenReturn,
		TradeTiers:              deps.TradeTiers,
		Consignment:             deps.Consignment,
		JobSuitHidesArmor:       deps.JobSuitHidesArmor,
		FellowRiding:            deps.FellowRiding,
		FellowLoadout:           deps.FellowLoadout,
		AttackPetExpansion:      deps.AttackPetExpansion,
		AlchemyBox:              deps.AlchemyBox,
		QuickFuse:               deps.QuickFuse,
		MoonlitThiefSuit:        deps.MoonlitThiefSuit,
		InventorySort:           deps.InventorySort,
		ReverseReturnParty:      deps.ReverseReturnParty,
		StorageTakeAll:          deps.StorageTakeAll,
		ShipwreckFrom90:         deps.ShipwreckFrom90,
		ActivityHonor:           deps.ActivityHonor,
		JobWarGuide:             deps.JobWar,
		ShardHelp:               deps.ShardHelp,
		Alexandria:              deps.Alexandria,
		BattleArena:             deps.BattleArena,
		MainMenu:                deps.MainMenu,
		PvpQueue:                deps.PvpQueue,
		GrantName:               deps.GrantName,
		RaisedGoldCaps:          deps.RaisedGoldCaps,
		StorageGoldDepositLimit: deps.StorageGoldDepositLimit,
		WideTradeGold:           deps.WideTradeGold,
		UiTuning:                UiTuningFrom(tunables.Current()),
	}
	hold.Mark("metadata")
	result.RefItemSnapshot = sceneRefItemSnapshot(deps, divisionID, character, entry.groundCodenames)
	entry.groundCodenames = nil
	hold.Mark("references")
	return result
}

/*
================
filteredRefObjSnapshot

The entry's RefObj rows: the full snapshot minus the rows the browser
already holds from the cached reference file; repeating them would
break the disjoint catalog it requires. The production constructor's
cache holder memoizes the result per BrowserReferences generation -
the snapshot's inputs (roster, NPC roster, summonable refs, monster
template) are boot-static - so a login or re-entry rebuilds the
catalogues only on the first entry (#1820). A nil holder computes on
every call, as fixtures always have. Callers receive a copy, so the
cached rows can never be mutated through a result.
================
*/
func filteredRefObjSnapshot(deps *Deps) []RefObjRow {
	cache := deps.refObjCache
	if cache == nil {
		return computeFilteredRefObjSnapshot(deps)
	}
	cache.mu.Lock()
	defer cache.mu.Unlock()
	if cache.cached && cache.refs == deps.BrowserReferences {
		return append([]RefObjRow{}, cache.rows...)
	}
	rows := computeFilteredRefObjSnapshot(deps)
	cache.refs = deps.BrowserReferences
	cache.rows = append([]RefObjRow{}, rows...)
	cache.digest = snapshotRowsDigest(rows)
	cache.cached = true
	return append([]RefObjRow{}, cache.rows...)
}

/*
================
computeFilteredRefObjSnapshot

One uncached filtered snapshot, exactly as Build computed it before
the cache existed.
================
*/
func computeFilteredRefObjSnapshot(deps *Deps) []RefObjRow {
	var refObjSnapshot []RefObjRow
	if deps.RefObjSnapshot != nil {
		refObjSnapshot = deps.RefObjSnapshot()
	}
	if deps.BrowserReferences != nil && len(deps.BrowserReferences.objectIDs) > 0 {
		own := refObjSnapshot[:0:0]
		for _, row := range refObjSnapshot {
			if !deps.BrowserReferences.objectIDs[row.RefObjID] {
				own = append(own, row)
			}
		}
		refObjSnapshot = own
	}
	if refObjSnapshot == nil {
		refObjSnapshot = []RefObjRow{}
	}
	return refObjSnapshot
}

/*
================
readCharacterSnapshot

readCharacterSnapshot detaches the full record while the authority read door
is held. Wire assembly then neither retains mutable store-owned fields nor
holds the store lock during catalog and packet work.
================
*/
func readCharacterSnapshot(deps *Deps, divisionID string, character *Character) *Character {
	var snapshot *Character
	deps.Read(divisionID, func() {
		snapshot = character.Snapshot()
	})
	return snapshot
}

/*
================
companionRefusal

Which of the restore's identity checks a summoned companion failed, for
the refusal's log line: an unknown codename, a stored id the catalogue
moved (#4019), a band no restore admits, or a GID that is not its own.
================
*/
func companionRefusal(cos *CharacterCOS, ref *CharacterRef, expectedGID uint32, gidOK, unique bool) error {
	switch {
	case ref == nil:
		return fmt.Errorf("companion %s (stored id %d): codename not in the catalogue", cos.Codename, cos.RefObjID)
	case ref.RefObjID != cos.RefObjID:
		return fmt.Errorf("companion %s: stored id %d, catalogue id %d", cos.Codename, cos.RefObjID, ref.RefObjID)
	case !restoredCOSBand(ref.TidWord >> 11):
		return fmt.Errorf("companion %s (id %d): band %d is not a companion band", cos.Codename, ref.RefObjID, ref.TidWord>>11)
	case !gidOK || cos.GID != expectedGID:
		return fmt.Errorf("companion %s (id %d): gid %d, expected %d (derivable %v)", cos.Codename, ref.RefObjID, cos.GID, expectedGID, gidOK)
	case !unique:
		return fmt.Errorf("companion %s (id %d): gid %d is held by another companion record", cos.Codename, ref.RefObjID, cos.GID)
	}
	return fmt.Errorf("companion %s (id %d) failed validation", cos.Codename, ref.RefObjID)
}

/*
================
restoredCOSBand

The companion kinds an entry presents. The captured quest monster is not one:
its quest puts it back.
================
*/
func restoredCOSBand(band uint16) bool {
	return band >= 1 && band <= domain.MercenaryBand || domain.SiegeEngineBand(band)
}

/*
================
normalizeQuests

Every scene a character gets goes through here: the login, the rebirth in
town and the replay. One that refused a record the login leaves out would
keep a dead character from ever returning to town. character is the detached
snapshot, never the saved record.
================
*/
func (d *Deps) normalizeQuests(divisionID string, character *Character) {
	if d.NormalizeEntryQuests == nil {
		return
	}
	if err := d.NormalizeEntryQuests(character); err != nil {
		logLeftOutOfEntry(divisionID, character.Name, err)
	}
}

/*
================
companionEntry

One restored companion's two rows: its record and its object. An error says
why it cannot be presented; the owner then enters without it and its record
stays saved. Refusing the entry over it kept the owner out for as long
as the record stood (#4019, live 12-06).
================
*/
func companionEntry(deps *Deps, divisionID string, character *Character, entry *LocalPlayerEntry, cos *CharacterCOS, objectID uint32) (Packet, Packet, error) {
	characters, ok := deps.Items.(CharacterRefSource)
	ref, found := (*CharacterRef)(nil), false
	if ok {
		ref, found = characters.CharacterRefByCodename(cos.Codename)
	}
	expectedGID, gidOK := CosObjectIDForCharacter(character)
	if cos != character.ActiveCOS && ref != nil {
		expectedGID, gidOK = PersistentCOSObjectID(character, ref.TidWord>>11)
	}
	if ref != nil && ref.TidWord>>11 == domain.MercenaryBand {
		expectedGID, gidOK = cos.GID, character.OwnsMercenaryID(cos.GID)
	}
	if !found || ref == nil || ref.RefObjID != cos.RefObjID || !restoredCOSBand(ref.TidWord>>11) ||
		!gidOK || cos.GID != expectedGID || character.CompanionByGID(cos.GID) != cos {
		return Packet{}, Packet{}, companionRefusal(cos, ref, expectedGID, gidOK, character.CompanionByGID(cos.GID) == cos)
	}
	record, recordErr := BuildCOSRecord(cos, ref, deps.Items)
	if recordErr != nil {
		return Packet{}, Packet{}, fmt.Errorf("companion %s: %w", cos.Codename, recordErr)
	}
	name := cos.Name
	if name == "" {
		name = ref.Name
	}
	position := wire.Position{
		RegionID: uint16(entry.StartProfile.RegionID),
		X:        float32(entry.StartProfile.X), Y: float32(entry.StartProfile.Y), Z: float32(entry.StartProfile.Z),
		Heading: uint16(entry.StartProfile.Angle),
	}
	if deps.EntryCompanionSpawn != nil {
		pose := deps.EntryCompanionSpawn(divisionID, character, cos)
		position = wire.Position{RegionID: pose.RegionID, X: float32(pose.X), Y: float32(pose.Y), Z: float32(pose.Z), Heading: pose.Angle}
	}
	actionSpeed := float32(100)
	if deps.EntryCompanionActionSpeed != nil {
		actionSpeed = deps.EntryCompanionActionSpeed(divisionID, character, cos)
	}
	ownerName, holdType, pvpState := PartyMemberName(character), uint8(0), uint8(0)
	if ref.TidWord>>11 == domain.MercenaryBand {
		ownerName, holdType, pvpState = guildNameOf(deps, divisionID, character), DressedJob(character), character.PVPState()
	}
	walk, run := ref.WalkSpeed, ref.RunSpeed
	if deps.EntryCompanionMovementSpeeds != nil {
		walk, run = deps.EntryCompanionMovementSpeeds(divisionID, character, cos)
	}
	spawnPayload := wire.EncodeCosSpawnBand2(wire.CosSpawnBand2{
		BodyStatus: cos.NativeBodyStatus,
		Band:       uint8(ref.TidWord >> 11),
		RefObjID:   cos.RefObjID,
		Gid:        cos.GID,
		Position:   position,
		Walk:       walk,
		Run:        run,
		Scale:      actionSpeed,
		Name:       name,
		OwnerName:  ownerName, HoldType: holdType, PvpState: pvpState,
		OwnerGid:      objectID,
		OwnerModelRef: CharacterModelRef(character, deps.Roster),
	})
	return NewPacket(wire.OpCosRecordCreate, record), NewPacket(OpcodeObjectListChunk, spawnPayload[:len(spawnPayload)-1]), nil
}

/*
================
guildNameOf
================
*/
func guildNameOf(deps *Deps, divisionID string, character *Character) string {
	if character.GuildID == nil || deps.Guilds == nil {
		return ""
	}
	guild, found := deps.Guilds.GuildRecord(divisionID, *character.GuildID)
	if !found {
		return ""
	}
	return guild.Name
}

/*
================
buildBootstrapPackets

buildBootstrapPackets assembles the packet sequence in the exact Node
order: SR_RESET_CLIENT (region LE u16 - retail sends it ahead of the
char-data sequence and the handler reads the loading-screen rebuild key
off it), the char-data begin/chunk/flush triplet, the server-clock gid
latch (after the flush so the local player exists before CICPlayer_SetGID
re-latches), then the object list.
================
*/
func buildBootstrapPackets(deps *Deps, divisionID string, character *Character, entry *LocalPlayerEntry, localPlayerPayload []byte, objectID uint32) []Packet {
	regionID := entry.StartProfile.RegionID
	packets := []Packet{
		NewPacket(OpcodeResetClient, []byte{byte(regionID & 0xff), byte((regionID >> 8) & 0xff)}),
		NewPacket(OpcodeMyCharacterData, nil),
		NewPacket(OpcodeMyCharacterChunk, localPlayerPayload),
		NewPacket(OpcodeMyCharacterFlush, nil),
		NewPacket(OpcodeServerClockGidLatch, BuildServerClockGidLatchPayload(objectID)),
	}
	var activeCOSRows []Packet
	var activeCOSRide *Packet
	for _, cos := range character.Companions() {
		// The server's loaded-actor restore admits a record into a built
		// world only when its alive and summoned bits are both set. A corpse stays
		// on its summoner item; login and every re-entry (rebirth, return scroll,
		// portal, GM warp) serialize the same rule. A brood actor
		// (port-only Stormbrood egg or clone, action/petbrood.go) is the
		// brood lane's transient: it never survives a logout and its GID is
		// no companion's, so it is no record to leave out with a warning.
		if !restoresAtEntry(cos) {
			continue
		}
		record, row, err := companionEntry(deps, divisionID, character, entry, cos, objectID)
		if err != nil {
			logLeftOutOfEntry(divisionID, character.Name, err)
			continue
		}
		packets = append(packets, record)
		activeCOSRows = append(activeCOSRows, row)
		if cos.Mounted {
			ride := NewPacket(wire.OpCosRideState, wire.EncodeCosRideState(objectID, true, cos.GID))
			activeCOSRide = &ride
		}
	}
	var rows []Packet
	if deps.ObjectListRows != nil {
		rows = deps.ObjectListRows(divisionID, character, entry)
	}
	rows = append(rows, activeCOSRows...)
	// The object-list start count is a LE u16 in the native protocol (the
	// same encoding mission/monstertick.go's despawn bracket writes); the
	// old hardcoded 0x00 high byte desynced the client past 255 rows
	// (NPCs + ring monsters + unbounded ground drops can cross it). At or
	// below 255 rows the bytes are identical to before. Past the u16
	// ceiling the rows clamp BEFORE both the count and the bodies emit,
	// so the two can never disagree - no multi-frame paging contract is
	// pinned, so truncate-and-log is the honest posture.
	if len(rows) > maxObjectListRows {
		log.Errorf("bootstrap: object list for division %s truncated from %d to %d rows (u16 count ceiling)", divisionID, len(rows), maxObjectListRows)
		rows = rows[:maxObjectListRows]
	}
	packets = append(packets, NewPacket(OpcodeObjectListStart, []byte{objectListStartMode, byte(len(rows) & 0xff), byte(len(rows) >> 8)}))
	packets = append(packets, rows...)
	packets = append(packets, NewPacket(OpcodeObjectListFinalize, nil))
	if activeCOSRide != nil {
		packets = append(packets, *activeCOSRide)
	}
	// The 0x3369 reset that opens this sequence emptied the board, so every
	// live window is re-raised after it. A window lives until its deadline,
	// not while its pet is out: no native eraser of a kind-3 row is reachable
	// from a COS despawn, so the row outlives a dismissed pet in session and
	// re-entry restores it the same way. Any window, live or spent, hands the
	// character to the tick sweep, which owns retirement.
	packets = append(packets, petSkillWindowPackets(deps, character, deps.clock().UnixMilli())...)
	packets = append(packets, paramJobPackets(deps, character, deps.clock().UnixMilli())...)
	packets = append(packets, countJobPackets(character, deps.clock().UnixMilli())...)
	if (len(character.PetSkillWindows) > 0 || len(character.ParamJobs) > 0) && deps.TrackTimedWindows != nil {
		deps.TrackTimedWindows(divisionID, character.Name)
	}
	// Port-only (#1849): a streak holder joins the Most Wanted sweep,
	// which sends its entry state and watches the level's lapse.
	if character.MostWanted != nil && deps.TrackMostWanted != nil {
		deps.TrackMostWanted(divisionID, character.Name)
	}
	return packets
}

/*
================
adoptEntryPlacement

The entry moved the spawn (terrain lift or stranded rescue). The client is
placed where the entry says, so the authority must hold the same position:
otherwise the next move starts from a spot the client never saw and the
record keeps the stand that was refused. Re-entry projections (revive,
return scroll) run inside their caller's transaction and leave the hook
unset; the caller placed the character itself.
================
*/
func adoptEntryPlacement(deps *Deps, divisionID, name string, saved StartProfile, entry *LocalPlayerEntry, rescued bool) {
	placed := entry.StartProfile
	fields := log.Fields{"character": name,
		"from": fmt.Sprintf("0x%04X (%.1f, %.1f, %.1f)", uint16(saved.RegionID), saved.X, saved.Y, saved.Z),
		"to":   fmt.Sprintf("0x%04X (%.1f, %.1f, %.1f)", uint16(placed.RegionID), placed.X, placed.Y, placed.Z)}
	if rescued {
		log.WithFields(fields).Warn("enterworld: stranded saved spawn; entry placed the character elsewhere")
	} else {
		log.WithFields(fields).Info("enterworld: saved spawn below terrain; entry lifted it")
	}
	if deps.AdoptEntrySpawn == nil {
		return
	}
	deps.AdoptEntrySpawn(divisionID, name, simulation.Spawn{RegionID: uint16(placed.RegionID), X: placed.X, Y: placed.Y,
		Z: placed.Z, Angle: uint16(placed.Angle)})
}

/*
================
withEventGroups

The character's event groups followed by each running one it lacks, in a
new slice; none running returns the character's own list unchanged.
================
*/
func withEventGroups(own, running []uint32) []uint32 {
	if len(running) == 0 {
		return own
	}
	out := append(make([]uint32, 0, len(own)+len(running)), own...)
	for _, group := range running {
		if !slices.Contains(out, group) {
			out = append(out, group)
		}
	}
	return out
}

/*
================
entrySpiritSkills

The skills the worn, awake Devil's Spirit lends at entry, derived from
the stored avatar rows by the runtime that owns the rule (Deps.SpiritSkills;
action/spiritability.go): the runtime-only Spirit record is not part of
the character this projection reads.
================
*/
func entrySpiritSkills(deps *Deps, divisionID string, character *Character) []uint32 {
	if deps.SpiritSkills == nil || character == nil {
		return nil
	}
	return deps.SpiritSkills(divisionID, character)
}
