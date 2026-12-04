package enterworld

import (
	"opensro.online/server/internal/game/world/instance"
	"opensro.online/server/internal/game/world/monster"
)

// DefaultSiegeFortressDataRows is the exact enabled v1.150 projection of
// textdata/siegefortress.txt loaded by client 7F22D0 case 0x36 into
// CGlobalDataManager+0x488.
//
// The last source column is deliberately retained: client 5D8930 resolves the
// selected fortress official's effective RefObj codename and client 7D4B90
// matches it against the record's final +0x20 wstring (character data begins
// at +0x24). Dropping that column makes the 0x34 fortress-application row a
// silent no-op even though the NPC and menu render correctly.
func DefaultSiegeFortressDataRows() []SiegeFortressDataRow {
	return []SiegeFortressDataRow{
		{
			FortressID:      1,
			Icon:            "etc/fort_jangan.ddj",
			CodeName:        "FORTRESS_JANGAN",
			NameStrID:       "SN_FORTRESS_JANGAN",
			OfficialNpcCode: "NPC_CH_FORTRESS_OFFICIAL",
			RequestFee:      5000000,
			TaxTargets:      63,
		},
	}
}

// constantinopleSiegeFortressRow is the v1.696 siegefortress.txt
// Constantinople row (id 4), the projection DefaultSiegeFortressDataRows
// makes for Jangan. Port-only, not native: it joins the list only while
// SRO_FORT_CONSTANTINOPLE is on, the switch that also builds the
// fortress's regions and event zones; off is exactly the shipped list.
var constantinopleSiegeFortressRow = SiegeFortressDataRow{
	FortressID:      4,
	Icon:            "etc/fort_constantinople.ddj",
	CodeName:        "FORTRESS_CONSTANTINOPLE",
	NameStrID:       "SN_FORTRESS_CONSTANTINOPLE",
	OfficialNpcCode: "NPC_EU_FORTRESS_OFFICIAL",
	RequestFee:      5000000,
	TaxTargets:      63,
}

// banditSiegeFortressRow and hotanSiegeFortressRow are the v1.188
// siegefortress.txt rows (ids 6 and 3), projected as Jangan's. The Bandit
// row is later-native content the game ships (#3586): the import stages
// it into every build, so it joins this list unconditionally. The Hotan
// row is port-only, not native (#3886): it joins only while its switch
// is on, the switch that also builds the fortress's zones and
// structures. The Bandit row names the Chinese official, as the v1.188
// table does.
var banditSiegeFortressRow = SiegeFortressDataRow{
	FortressID:      6,
	Icon:            "etc/fort_bijeokdan.ddj",
	CodeName:        "FORTRESS_BIJEOKDAN",
	NameStrID:       "SN_FORTRESS_BIJEOKDAN",
	OfficialNpcCode: "NPC_CH_FORTRESS_OFFICIAL",
	RequestFee:      500000,
	TaxTargets:      96,
	Scale:           1,
}

var hotanSiegeFortressRow = SiegeFortressDataRow{
	FortressID:      3,
	Icon:            "etc/fort_hotan.ddj",
	CodeName:        "FORTRESS_HOTAN",
	NameStrID:       "SN_FORTRESS_HOTAN",
	OfficialNpcCode: "NPC_KT_FORTRESS_OFFICIAL",
	RequestFee:      1000000,
	TaxTargets:      63,
}

// fortressOfficialIDs is the raw characterdata codename index
// (enterworld.TextdataItems).
type fortressOfficialIDs interface {
	CharacterRefObjIDByCodename(codename string) (uint32, bool)
}

/*
================
siegeFortressRows

The shipped rows with each official's RefObjID resolved from character
data. The Bandit fortress joins unconditionally (later-native content,
#3586); each port-only fortress whose switch is on joins too, in
fortress id order as the later tables list them. The authority catalog
and the world's structures come from the built tables, not from this
projection.

The id resolves through the complete codename index, not
CharacterRefByCodename: the officials are stationary NPC rows (MaxHP
0), the full character reference refuses them, and a miss here ships
the row with no id, which leaves the fortress war window's list empty
(#4475).
================
*/
func siegeFortressRows(deps *Deps) []SiegeFortressDataRow {
	rows := DefaultSiegeFortressDataRows()
	if monster.HotanFortressEnabled() {
		rows = append(rows, hotanSiegeFortressRow)
	}
	if monster.ConstantinopleEnabled() {
		rows = append(rows, constantinopleSiegeFortressRow)
	}
	rows = append(rows, banditSiegeFortressRow)
	if deps == nil {
		return rows
	}
	characters, ok := deps.Items.(fortressOfficialIDs)
	if !ok {
		return rows
	}
	for i := range rows {
		if id, found := characters.CharacterRefObjIDByCodename(rows[i].OfficialNpcCode); found {
			rows[i].OfficialRefObjID = id
		}
	}
	return rows
}

// DefaultGameWorldDataRows projects the browser's fortress-name fields from
// the complete shipped catalog, including its native allocation inputs.
func DefaultGameWorldDataRows() []GameWorldDataRow {
	definitions := instance.Shipped()
	rows := make([]GameWorldDataRow, len(definitions))
	for i, definition := range definitions {
		rows[i] = GameWorldDataRow{GameWorldID: uint16(definition.ID), CodeName: definition.CodeName, WarName: definition.Strings[0]}
	}
	return rows
}
