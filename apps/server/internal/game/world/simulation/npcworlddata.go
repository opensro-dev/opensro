package simulation

// This file owns the shipped-data half of the static NPC world. npcpos.txt is
// a mixed object-position table; characterdata's exact NPC TID band decides
// which rows are NPCs. Keeping that classification beside the NPC wire owner
// prevents bootstrap from maintaining a second, hand-curated world roster.

import (
	"encoding/binary"
	"fmt"
	"math"
	"opensro.online/server/internal/data/texttable"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"unicode/utf16"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/world/alexandria"
	"opensro.online/server/internal/game/world/instance"
	"opensro.online/server/internal/game/world/pharaohtemple"
)

const (
	npcColService  = 0
	npcColRefObjID = 1
	npcColCodename = 2
	// npcColEventZone is the eventzonedata zone the reference row names
	// ("xxx" for none): a gate pulley names its gate's zone.
	npcColEventZone = 4
	npcColNameStrID = 5
	npcColCharBit   = 8
	npcColTid1      = 9
	npcColTid2      = 10
	npcColTid3      = 11
	npcColWalk      = 46
	npcColRun       = 47
	npcColScale     = 48
	npcColModel     = 52
	// npcColFortress is the reference row's fortress codename ("xxx" binds
	// nothing), read by the retail server's fortress binding. The same
	// column carries it in teleportbuilding.txt.
	npcColFortress = 55
	npcColLevel    = 57
	npcColMaxHP    = 59
	// eventzonedata.txt: a zone's codename and the world it stands in
	// (INS_FORT_JA for Jangan's gates; "xxx" names none).
	eventZoneColCodename = 2
	eventZoneColWorld    = 10
	// teleportdata.txt: a gate's building reference and the world id its
	// building and landing stand in (gameworlddata; 2 is INS_FORT_JA).
	teleportColBuildingRef = 3
	teleportColWorld       = 12
)

type npcWorldRef struct {
	refObjID uint32
	tidWord  uint16
	codename string
	nameID   string
	name     string
	model    string
	level    uint8
	maxHP    uint32
	walk     float64
	run      float64
	scale    float64
	base     string
	quest    string
	fortress string
	// zone is the event zone the row names (npcColEventZone).
	zone string
}

// LoadNpcWorldRoster projects every enabled NPC position in the shipped
// v1.150 data. Identities occupy the dedicated [200001,299999] band and are
// stable because npcpos file order is authored and deterministic. Only rows
// whose packed TID passes the native NPC class gate are admitted.
func LoadNpcWorldRoster(textdataDir string) []NpcDef {
	refs := loadNpcWorldRefs(textdataDir)
	if len(refs) == 0 {
		return nil
	}
	// Port-only, not native: Alexandria's placements are appended npcpos rows
	// in its own regions, so skipping them keeps every native NPC identity.
	// A malformed overlay loads no roster; the boot gate (alexandria.Check)
	// refuses that shard first.
	hidden, err := alexandria.Hidden(textdataDir)
	if err != nil {
		return nil
	}
	fortresses := loadSiegeFortressIDs(textdataDir)
	storeGroupsByNpc, maxStoreTabID, maxStoreGroupID := loadNpcStoreGroupIndex(textdataDir, refs)
	fixtureByCode := make(map[string]NpcDef)
	for _, row := range DefaultNpcRoster() {
		fixtureByCode[row.Codename] = row
	}

	lookups := worldNpcLookups{
		fortresses:    fortresses,
		storeGroups:   storeGroupsByNpc,
		fixtureByCode: fixtureByCode,
	}
	zoneWorlds := loadEventZoneWorlds(textdataDir)
	// Port-only, later-native (v1.696, #6137): the Daily Quest Managers'
	// stands are always in the data; the switch decides at boot.
	dailyManagers := dailyQuestManagersShown()
	positions := readNpcTabbed(filepath.Join(textdataDir, "npcpos.txt"))
	roster := make([]NpcDef, 0, len(positions))
	for _, cols := range positions {
		if len(cols) < 5 {
			continue
		}
		refID, ok := npcUint32(cols[0])
		if !ok {
			continue
		}
		ref, ok := refs[refID]
		if !ok || (!dailyManagers && isDailyQuestManager(ref.codename)) {
			continue
		}
		region, ok := npcRegion(cols[1])
		x, okX := npcFloat(cols[2])
		y, okY := npcFloat(cols[3])
		z, okZ := npcFloat(cols[4])
		if !ok || !okX || !okY || !okZ || hidden.HidesRegion(region) {
			continue
		}
		index := len(roster)
		if index >= int(domain.GroundItemGIDBase-domain.NPCGIDBase-1) {
			break
		}
		row := newWorldNpc(ref, domain.NPCGIDBase+uint32(index)+1, Spawn{RegionID: region, X: x, Y: y, Z: z}, lookups)
		row.WorldCode = zoneWorlds[ref.zone]
		roster = append(roster, row)
	}
	// Port-only, not native (#1850): Jangan's grocer under her alchemy
	// shop name, her alchemy tab replaced by its four tabs. Off (or the
	// extra goods not in force) leaves the roster exactly as authored.
	if janganAlchemyShopActive() {
		for i := range roster {
			if roster[i].Codename == janganGrocerCodename {
				applyJanganAlchemyShop(&roster[i], maxStoreTabID, maxStoreGroupID)
			}
		}
	}
	roster = appendMagicPopMachines(roster, refs, lookups)
	// Port-only switch, native content (#4810): the Ch'in Tomb boxes join
	// at their later nest positions while SRO_TOMB_TREASURE_BOXES is on.
	roster = appendTombBoxes(roster, refs, lookups)
	// Port-only (#3648, #3910): the arena manager joins at its authored
	// stands while either arena switch is on (npcstyria.go), and the
	// Battle Arena exchanger with its coin store tabs while
	// SRO_BATTLE_ARENA is on (npcbattlearena.go). Both are resolved by
	// codename from these tables (npcarenakinds.go).
	byCodename := arenaRefsByCodename(refs)
	roster = appendArenaManager(roster, byCodename, lookups)
	return appendArenaExchanger(roster, byCodename, lookups, maxStoreTabID, maxStoreGroupID)
}

/*
================
CharacterRefsByCodename

Every characterdata kind by codename: the catalogue the quest journal
resolves its NPC RefObjIDs against (SQuestInfo 0x40 names kinds,
placed or not - a scene NPC like the Flame Master has a character row
but no world placement). A codename two rows share is ambiguous and
resolves to neither, the arena index's own rule.
================
*/
func CharacterRefsByCodename(textdataDir string) map[string]uint32 {
	byCodename := arenaRefsByCodename(loadNpcWorldRefs(textdataDir))
	refs := make(map[string]uint32, len(byCodename))
	for code, ref := range byCodename {
		refs[code] = ref.refObjID
	}
	return refs
}

// loadNpcStoreGroupIndex projects the exact native lookup chain used by
// client CGlobalDataManager_FindShopGroupByNpcRefId -> CIFNPCTalk_AppendStoreTabRows:
//
//	NPC codename -> refshopgroup group -> store -> tab group -> tab rows.
//
// The menu row's storeGroupId0c is characterRefId24 (the NPC RefObjID), not
// refshopgroup column 2. The retail server reads the same field as
// [record+0x24], and client CGlobalDataManager_FindShopGroupByNpcRefId proves that field is the lookup's character
// RefObjID. The largest authored tab and tab-group ids come back with the
// index: the Jangan alchemy shop (npcjanganshop.go) numbers its
// synthesized tabs and group above them.
func loadNpcStoreGroupIndex(textdataDir string, refs map[uint32]npcWorldRef) (map[string][]NpcTalkStoreGroup, int32, int32) {
	groupCodesByNpc := make(map[string][]string)
	for _, cols := range readNpcTabbed(filepath.Join(textdataDir, "refshopgroup.txt")) {
		if len(cols) >= 5 && strings.TrimSpace(cols[0]) == "1" {
			npcCode := strings.TrimSpace(cols[4])
			groupCodesByNpc[npcCode] = append(groupCodesByNpc[npcCode], strings.TrimSpace(cols[3]))
		}
	}
	storesByGroup := make(map[string][]string)
	for _, cols := range readNpcTabbed(filepath.Join(textdataDir, "refmappingshopgroup.txt")) {
		if len(cols) >= 4 && strings.TrimSpace(cols[0]) == "1" {
			storesByGroup[strings.TrimSpace(cols[2])] = append(
				storesByGroup[strings.TrimSpace(cols[2])], strings.TrimSpace(cols[3]))
		}
	}
	tabGroupsByStore := make(map[string][]string)
	for _, cols := range readNpcTabbed(filepath.Join(textdataDir, "refmappingshopwithtab.txt")) {
		if len(cols) >= 4 && strings.TrimSpace(cols[0]) == "1" {
			tabGroupsByStore[strings.TrimSpace(cols[2])] = append(
				tabGroupsByStore[strings.TrimSpace(cols[2])], strings.TrimSpace(cols[3]))
		}
	}
	tabsByGroup := make(map[string][]NpcTalkStoreTab)
	groupMeta := make(map[string]NpcTalkStoreTab)
	// client 5D5BE0 creates one conversation row per refshoptabgroup, not per
	// refshoptab. Preserve that parent identity through the browser adapter.
	for _, cols := range readNpcTabbed(filepath.Join(textdataDir, "refshoptabgroup.txt")) {
		if len(cols) >= 5 && strings.TrimSpace(cols[0]) == "1" {
			id, ok := npcUint32(cols[2])
			if ok && id > 0 && id <= 0x7fffffff {
				groupMeta[strings.TrimSpace(cols[3])] = NpcTalkStoreTab{GroupID: int32(id), GroupLabelSymbol: strings.TrimSpace(cols[4])}
			}
		}
	}
	for _, cols := range readNpcTabbed(filepath.Join(textdataDir, "refshoptab.txt")) {
		if len(cols) < 6 || strings.TrimSpace(cols[0]) != "1" {
			continue
		}
		tabID, ok := npcUint32(cols[2])
		if !ok || tabID > 0x7fffffff {
			continue
		}
		tabGroup := strings.TrimSpace(cols[4])
		tabsByGroup[tabGroup] = append(tabsByGroup[tabGroup], NpcTalkStoreTab{
			TabID: int32(tabID), LabelSymbol: strings.TrimSpace(cols[5]),
			GroupID: groupMeta[tabGroup].GroupID, GroupLabelSymbol: groupMeta[tabGroup].GroupLabelSymbol,
		})
	}
	refIdByCode := make(map[string]uint32, len(refs))
	for _, ref := range refs {
		refIdByCode[ref.codename] = ref.refObjID
	}
	result := make(map[string][]NpcTalkStoreGroup)
	for npcCode, groupCodes := range groupCodesByNpc {
		var tabs []NpcTalkStoreTab
		for _, groupCode := range groupCodes {
			for _, storeCode := range storesByGroup[groupCode] {
				for _, tabGroup := range tabGroupsByStore[storeCode] {
					tabs = append(tabs, tabsByGroup[tabGroup]...)
				}
			}
		}
		if len(tabs) != 0 {
			result[npcCode] = []NpcTalkStoreGroup{{
				StoreGroupID: refIdByCode[npcCode], Tabs: tabs,
			}}
		}
	}
	var maxTabID, maxGroupID int32
	for _, meta := range groupMeta {
		if meta.GroupID > maxGroupID {
			maxGroupID = meta.GroupID
		}
	}
	for _, tabs := range tabsByGroup {
		for _, tab := range tabs {
			if tab.TabID > maxTabID {
				maxTabID = tab.TabID
			}
		}
	}
	return result, maxTabID, maxGroupID
}

func cloneNpcStoreGroups(groups []NpcTalkStoreGroup) []NpcTalkStoreGroup {
	out := append([]NpcTalkStoreGroup(nil), groups...)
	for index := range out {
		out[index].Tabs = append([]NpcTalkStoreTab(nil), out[index].Tabs...)
	}
	return out
}

func loadNpcWorldRefs(textdataDir string) map[uint32]npcWorldRef {
	names := make(map[string]string)
	for _, cols := range readNpcTabbed(filepath.Join(textdataDir, "textdataname.txt")) {
		if len(cols) >= 9 {
			names[strings.TrimSpace(cols[1])] = strings.TrimSpace(cols[8])
		}
	}
	// npcchat's fourth column is NOT a quest greeting. Native quest scripts
	// install SN_<NPC>_QS separately. Admit only
	// actual catalog symbols; absent greetings use the existing base speech.
	questGreetings := make(map[string]bool)
	for _, cols := range readNpcTabbed(filepath.Join(textdataDir, "textquest.txt")) {
		if len(cols) >= 3 && strings.TrimSpace(cols[0]) == "1" {
			questGreetings[strings.TrimSpace(cols[1])] = true
		}
	}
	speech := make(map[string][2]string)
	for _, cols := range readNpcTabbed(filepath.Join(textdataDir, "npcchat.txt")) {
		if len(cols) >= 4 && strings.TrimSpace(cols[0]) == "1" {
			code := strings.TrimSpace(cols[1])
			quest := "SN_" + code + "_QS"
			if !questGreetings[quest] {
				quest = ""
			}
			speech[code] = [2]string{strings.TrimSpace(cols[2]), quest}
		}
	}
	paths, _ := filepath.Glob(filepath.Join(textdataDir, "characterdata*.txt"))
	sort.Strings(paths)
	refs := make(map[uint32]npcWorldRef)
	for _, path := range paths {
		for _, cols := range readNpcTabbed(path) {
			if len(cols) <= npcColMaxHP || strings.TrimSpace(cols[npcColService]) != "1" {
				continue
			}
			charBit, ok0 := npcUint16(cols[npcColCharBit])
			tid1, ok1 := npcUint16(cols[npcColTid1])
			tid2, ok2 := npcUint16(cols[npcColTid2])
			tid3, ok3 := npcUint16(cols[npcColTid3])
			if !ok0 || !ok1 || !ok2 || !ok3 {
				continue
			}
			word := (tid1&7)<<2 | (tid2&3)<<5 | (tid3&0xf)<<7
			if charBit != 0 {
				word |= 2
			}
			// Exact CICNPC branch of GIDObject_SelectRuntimeClassAndSpawn: TID1=1,TID2=2,TID3=2.
			if word&0x7fe != 0x0146 {
				continue
			}
			refID, ok := npcUint32(cols[npcColRefObjID])
			walk, walkOK := npcFloat(cols[npcColWalk])
			run, runOK := npcFloat(cols[npcColRun])
			scale, scaleOK := npcFloat(cols[npcColScale])
			level, levelOK := npcUint16(cols[npcColLevel])
			maxHP, hpOK := npcUint32(cols[npcColMaxHP])
			if !ok || !walkOK || !runOK || !scaleOK || scale <= 0 ||
				!levelOK || level > 0xff || !hpOK {
				continue
			}
			codename := strings.TrimSpace(cols[npcColCodename])
			nameID := strings.TrimSpace(cols[npcColNameStrID])
			name := names[nameID]
			if name == "" {
				name = codename
			}
			chat := speech[codename]
			refs[refID] = npcWorldRef{
				refObjID: refID, tidWord: word, codename: codename,
				nameID: nameID, name: name, model: strings.TrimSpace(cols[npcColModel]),
				level: uint8(level), maxHP: maxHP, walk: walk, run: run, scale: scale,
				base: chat[0], quest: chat[1],
				fortress: strings.TrimSpace(cols[npcColFortress]),
				zone:     strings.TrimSpace(cols[npcColEventZone]),
			}
		}
	}
	return refs
}

/*
================
loadSiegeFortressIDs

siegefortress.txt's enabled rows: fortress codename to fortress id.
================
*/
func loadSiegeFortressIDs(textdataDir string) map[string]uint32 {
	fortresses := map[string]uint32{}
	for _, c := range readNpcTabbed(filepath.Join(textdataDir, "siegefortress.txt")) {
		if len(c) > 2 && c[0] == "1" {
			if id, ok := npcUint32(c[1]); ok {
				fortresses[c[2]] = id
			}
		}
	}
	return fortresses
}

/*
================
loadEventZoneWorlds

eventzonedata.txt's enabled zones that name a world: zone codename to
world codename. A gate pulley names its gate's zone (npcColEventZone),
so it stands in the world its gate does.
================
*/
func loadEventZoneWorlds(textdataDir string) map[string]string {
	worlds := map[string]string{}
	for _, c := range readNpcTabbed(filepath.Join(textdataDir, "eventzonedata.txt")) {
		if len(c) <= eventZoneColWorld || c[0] != "1" {
			continue
		}
		if world := strings.TrimSpace(c[eventZoneColWorld]); world != "" && world != "xxx" {
			worlds[strings.TrimSpace(c[eventZoneColCodename])] = world
		}
	}
	return worlds
}

/*
================
loadTeleportWorlds

teleportdata.txt's enabled rows with a building: building reference to
the world codename its row names. A world the catalogue does not ship is
left out; the building then stays in the field roster.
================
*/
func loadTeleportWorlds(textdataDir string) map[uint32]string {
	worlds := map[uint32]string{}
	for _, c := range readNpcTabbed(filepath.Join(textdataDir, "teleportdata.txt")) {
		if len(c) <= teleportColWorld || c[0] != "1" {
			continue
		}
		ref, okRef := npcUint32(c[teleportColBuildingRef])
		world, okWorld := npcUint16(c[teleportColWorld])
		if !okRef || !okWorld || ref == 0 {
			continue
		}
		if definition, ok := instance.Lookup(instance.DefinitionID(world)); ok {
			worlds[ref] = definition.CodeName
		}
	}
	return worlds
}

func npcUint16(value string) (uint16, bool) {
	n, err := strconv.ParseUint(strings.TrimSpace(value), 10, 16)
	return uint16(n), err == nil
}

func npcUint32(value string) (uint32, bool) {
	n, err := strconv.ParseUint(strings.TrimSpace(value), 10, 32)
	return uint32(n), err == nil
}

func npcFloat(value string) (float64, bool) {
	n, err := strconv.ParseFloat(strings.TrimSpace(value), 64)
	return n, err == nil
}

func npcRegion(value string) (uint16, bool) {
	n, err := strconv.ParseInt(strings.TrimSpace(value), 10, 17)
	if err != nil || n < -0x8000 || n > 0xffff {
		return 0, false
	}
	return uint16(n), true
}

func readNpcTabbed(path string) [][]string {
	data, err := os.ReadFile(path)
	if err != nil {
		return nil
	}
	text := string(data)
	cells := make(texttable.Cells)
	if len(data) >= 2 && data[0] == 0xff && data[1] == 0xfe {
		units := make([]uint16, 0, (len(data)-2)/2)
		for index := 2; index+1 < len(data); index += 2 {
			units = append(units, binary.LittleEndian.Uint16(data[index:index+2]))
		}
		text = string(utf16.Decode(units))
	}
	text = strings.TrimPrefix(text, "\ufeff")
	var rows [][]string
	for _, raw := range strings.Split(text, "\n") {
		line := strings.TrimRight(raw, "\r\t ")
		if line == "" || strings.HasPrefix(line, "//") {
			continue
		}
		rows = append(rows, cells.Split(line))
	}
	return rows
}

/*
================
AppendTeleportGates

client 8762E0/852F80: fixed city structures have independent identities and box
picking; their visible architecture is already in the map. Never fabricate
a character model or use teleportdata's arrival point as the source position.
================
*/
func AppendTeleportGates(dir string, roster []NpcDef) ([]NpcDef, error) {
	placed, _, err := loadTeleportBuildings(dir)
	if err != nil {
		return nil, err
	}
	result := append(append([]NpcDef(nil), roster...), placed...)
	return result, ValidateNpcRoster(result)
}

/*
================
LoadRuntimeGateKinds

The teleportbuilding rows with region zero: gate buildings no table
places, which the server raises at run time (INS_QUEST_TELEPORT, the
quest-instance and Forgotten World Hole gate, action/questgate.go). They
stand in no roster, but the browser seeds its reference mirror once per
session and drops a spawn whose reference it was not given, so their rows
must ride that mirror. The retail client reads every row from its own
teleportbuilding table and has no such gap.
================
*/
func LoadRuntimeGateKinds(dir string) ([]NpcDef, error) {
	_, runtime, err := loadTeleportBuildings(dir)
	return runtime, err
}

/*
================
loadTeleportBuildings

Parses teleportbuilding.txt once into the placed gates (a region and a
position, at their stable static-world identities) and the runtime gate
kinds (region zero: reference rows only, no identity or position).
================
*/
func loadTeleportBuildings(dir string) (placed, runtime []NpcDef, err error) {
	names := map[string]string{}
	for _, c := range readNpcTabbed(filepath.Join(dir, "textdataname.txt")) {
		if len(c) > 8 {
			names[c[1]] = c[8]
		}
	}
	fortresses := loadSiegeFortressIDs(dir)
	worlds := loadTeleportWorlds(dir)
	hidden, err := alexandria.Hidden(dir)
	if err != nil {
		return nil, nil, err
	}
	rows := readNpcTabbed(filepath.Join(dir, "teleportbuilding.txt"))
	if len(rows) == 0 {
		return nil, nil, fmt.Errorf("missing teleportbuilding table")
	}
	for index, c := range rows {
		if len(c) == 0 || c[0] != "1" {
			continue
		}
		if len(c) != 58 {
			return nil, nil, fmt.Errorf("teleportbuilding row %d shape", index+1)
		}
		// Port-only, not native: the Pharaoh Temple's desert gate objects are
		// skipped while SRO_PHARAOH_TEMPLE is off.
		if hidden.HidesBuilding(c[2]) || pharaohtemple.HidesBuilding(c[2]) {
			continue
		}
		ref, ok := npcUint32(c[1])
		region, okRegion := npcRegion(c[41])
		if !ok || !okRegion || ref == 0 {
			return nil, nil, fmt.Errorf("teleportbuilding row %d identity", index+1)
		}
		values := [5]float64{}
		for j, col := range []int{43, 44, 45, 49, 50} {
			v, valid := npcFloat(c[col])
			if !valid || math.IsNaN(v) || math.IsInf(v, 0) {
				return nil, nil, fmt.Errorf("teleportbuilding row %d coordinate", index+1)
			}
			values[j] = v
		}
		if values[3] <= 0 || values[4] <= 0 {
			return nil, nil, fmt.Errorf("teleportbuilding row %d bounds", index+1)
		}
		tid := uint16(0)
		for j, col := range []int{7, 8, 9, 10, 11, 12} {
			v, valid := npcUint16(c[col])
			if !valid {
				return nil, nil, fmt.Errorf("teleportbuilding TID")
			}
			shift := []uint{0, 1, 2, 5, 7, 11}[j]
			tid |= v << shift
		}
		if tid&0x1e != 0x10 {
			return nil, nil, fmt.Errorf("non-gate building %d", ref)
		}
		fortress := fortresses[c[npcColFortress]]
		def := NpcDef{RefObjID: ref, TidWord: tid, Codename: c[2], NameStrID: c[5], Name: names[c[5]], FortressID: fortress,
			WorldCode: worlds[ref], Teleport: &TeleportGateBounds{Radius: values[4], Height: values[3], FortressID: fortress}}
		// Region zero denotes an event/instance-created gate, not a static spawn.
		if region == 0 {
			runtime = append(runtime, def)
			continue
		}
		// Dedicated high portion of the existing static-world band. Ref identities
		// remain stable when NPC positions or other gate table rows are added.
		gid := uint32(250000) + ref
		if gid >= domain.GroundItemGIDBase {
			return nil, nil, fmt.Errorf("teleport identity overflow")
		}
		def.ObjectID, def.AuthoredSpawn = gid, true
		def.Spawn = Spawn{RegionID: region, X: values[0], Y: values[1], Z: values[2]}
		placed = append(placed, def)
	}
	return placed, runtime, nil
}
