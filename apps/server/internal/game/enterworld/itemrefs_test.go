package enterworld

import (
	"fmt"
	"opensro.online/server/internal/testsupport/clientdata"
	"opensro.online/server/internal/testsupport/gamedatatest"
	"strings"
	"testing"
)

func TestProjectedConsumableNames(t *testing.T) {
	clientdata.RequireGameData(t)
	dir := gamedatatest.TextdataDir(t)
	items := NewTextdataItems(dir)
	for _, tc := range []struct {
		codename string
		id       uint32
		name     string
	}{
		{"ITEM_ETC_HP_POTION_05", 8, "HP recovery potion (X-large)"},
		{"ITEM_ETC_MP_POTION_05", 15, "MP recovery potion (X-large)"},
		{"ITEM_ETC_CURE_RANDOM_01", 10368, "Purification pill (small)"},
		{"ITEM_ETC_CURE_RANDOM_02", 10369, "Purification pill (medium)"},
		{"ITEM_ETC_CURE_RANDOM_03", 10370, "Purification pill (large)"},
		{"ITEM_ETC_CURE_RANDOM_04", 10371, "Purification pill (X-large)"},
	} {
		t.Run(tc.codename, func(t *testing.T) {
			ref, ok := items.ItemRefByCodename(tc.codename)
			if !ok {
				t.Fatal("projected item missing")
			}
			if ref.RefObjID != tc.id || ref.Name != tc.name {
				t.Fatalf("projected item title: got id %d name %q, want id %d name %q", ref.RefObjID, ref.Name, tc.id, tc.name)
			}
		})
	}
}

// TestRegularElixirIconsArePerType pins the four regular (A-grade)
// reinforcement elixirs to their own icons (#3216). itemdata_5000.txt:1519-1522
// references the one shared archemy_reinforce_recipe_a.ddj for all four, and
// no media ships that base-name art, so each regular elixir draws its type's
// shipped B-grade art (the rows at 1523-1526). Before the per-item rewrite
// every row resolved to the one shared ddj and the four drew the same icon.
/*
================
TestRegularElixirIconsArePerType
================
*/
func TestRegularElixirIconsArePerType(t *testing.T) {
	clientdata.RequireGameData(t)
	items := NewTextdataItems(gamedatatest.TextdataDir(t))
	regular := []struct {
		codename string
		id       uint32
		icon     string
	}{
		{"ITEM_ETC_ARCHEMY_REINFORCE_RECIPE_WEAPON_A", 3675, `item\etc\archemy_reinforce_recipe_weapon_b.ddj`},
		{"ITEM_ETC_ARCHEMY_REINFORCE_RECIPE_SHIELD_A", 3676, `item\etc\archemy_reinforce_recipe_shield_b.ddj`},
		{"ITEM_ETC_ARCHEMY_REINFORCE_RECIPE_ARMOR_A", 3677, `item\etc\archemy_reinforce_recipe_armor_b.ddj`},
		{"ITEM_ETC_ARCHEMY_REINFORCE_RECIPE_ACCESSARY_A", 3678, `item\etc\archemy_reinforce_recipe_accessary_b.ddj`},
	}
	drawn := map[string]string{}
	for _, row := range regular {
		ref, ok := items.ItemRefByCodename(row.codename)
		if !ok {
			t.Fatalf("regular elixir missing: %s", row.codename)
		}
		if ref.RefObjID != row.id {
			t.Fatalf("%s: refObjId = %d, want %d", row.codename, ref.RefObjID, row.id)
		}
		if ref.Icon != row.icon {
			t.Fatalf("%s: icon = %q, want its own %q", row.codename, ref.Icon, row.icon)
		}
		if other, dup := drawn[ref.Icon]; dup {
			t.Fatalf("%s and %s draw the same icon %q", other, row.codename, ref.Icon)
		}
		drawn[ref.Icon] = row.codename
	}
	// The B-grade rows keep the per-type icons they already had; the rewrite
	// touches only the four dangling A-grade references.
	for _, row := range []struct {
		codename string
		icon     string
	}{
		{"ITEM_ETC_ARCHEMY_REINFORCE_RECIPE_WEAPON_B", `item\etc\archemy_reinforce_recipe_weapon_b.ddj`},
		{"ITEM_ETC_ARCHEMY_REINFORCE_RECIPE_SHIELD_B", `item\etc\archemy_reinforce_recipe_shield_b.ddj`},
		{"ITEM_ETC_ARCHEMY_REINFORCE_RECIPE_ARMOR_B", `item\etc\archemy_reinforce_recipe_armor_b.ddj`},
		{"ITEM_ETC_ARCHEMY_REINFORCE_RECIPE_ACCESSARY_B", `item\etc\archemy_reinforce_recipe_accessary_b.ddj`},
	} {
		ref, ok := items.ItemRefByCodename(row.codename)
		if !ok {
			t.Fatalf("B-grade elixir missing: %s", row.codename)
		}
		if ref.Icon != row.icon {
			t.Fatalf("%s: icon = %q, want its authored %q", row.codename, ref.Icon, row.icon)
		}
	}
}

// TestItemCommandReferencesCarryDisplayNames pins the GM console helper's
// catalogue: every /MAKEITEM row names the item's English title beside its
// codename, and the blade row the helper tests use keeps both.
/*
================
TestItemCommandReferencesCarryDisplayNames
================
*/
func TestItemCommandReferencesCarryDisplayNames(t *testing.T) {
	clientdata.RequireGameData(t)
	items := NewTextdataItems(gamedatatest.TextdataDir(t))
	rows := items.ItemCommandReferences()
	if len(rows) == 0 {
		t.Fatal("no item command references loaded")
	}
	found := false
	for _, row := range rows {
		if strings.TrimSpace(row.Name) == "" {
			t.Errorf("item command row without a display name: %d %s", row.RefObjID, row.Codename)
		}
		if row.Codename == "ITEM_CH_BLADE_01_A" {
			found = true
			if row.RefObjID != 107 || row.Name != "Copper Blade" {
				t.Errorf("blade command row: got id %d name %q, want id 107 name Copper Blade", row.RefObjID, row.Name)
			}
		}
	}
	if !found {
		t.Fatal("blade command row missing")
	}
}

// projectedItemRows is the native projection's item corpus: the 8439
// retail rows plus the 120 pet gear rows (collar, harness and charm, each
// plain, star, moon and sun, degrees 1-10: ids 30100-30339).
const projectedItemRows = 8439 + 120

/*
================
TestEveryProjectedItemHasDisplayName
================
*/
func TestEveryProjectedItemHasDisplayName(t *testing.T) {
	clientdata.RequireNativeGameData(t)
	dir := gamedatatest.TextdataDir(t)
	items := NewTextdataItems(dir)
	if items.Len() != projectedItemRows {
		t.Fatalf("item corpus changed: %d, want %d", items.Len(), projectedItemRows)
	}
	for _, ref := range items.byCodename {
		name := strings.TrimSpace(ref.Name)
		if name == "" || name == "-" || name == "0" || strings.EqualFold(name, "xxx") {
			t.Errorf("missing title: %d %s -> %s", ref.RefObjID, ref.Codename, ref.NameStrID)
		}
	}
}

func TestTooltipAvatarTrailingFields(t *testing.T) {
	fields := make([]string, 160)
	fields[118], fields[156] = "99", "77"
	fields[158], fields[159] = "4", "1"
	values := buildItemNativeFields(fields)
	if values.Get("maxMagicOptions51c") != 4 || values.Get("avatarAttachment51d") != 1 || values.Get("itemParam20_2e8") != 77 {
		t.Fatalf("trailing avatar fields displaced: %v", values)
	}
	fields[158], fields[159] = "260", "256"
	values = buildItemNativeFields(fields)
	if values.Get("maxMagicOptions51c") != 4 || values.Get("avatarAttachment51d") != 0 {
		t.Fatal("native byte-store semantics not preserved")
	}
	if _, present := buildItemNativeFields(fields[:158]).Lookup("maxMagicOptions51c"); present {
		t.Fatal("missing native metadata manufactured")
	}
}

func TestNativeFieldsCanPickProjection(t *testing.T) {
	fields := make([]string, 60)
	for i := range fields {
		fields[i] = "0"
	}
	if v, present := buildItemNativeFields(fields).Lookup("canPick"); !present || v != 0 {
		t.Fatalf("canPick zero: %v/%v", v, present)
	}
	fields[21] = "1"
	if v, present := buildItemNativeFields(fields).Lookup("canPick"); !present || v != 1 {
		t.Fatalf("canPick one: %v/%v", v, present)
	}
	if _, present := buildItemNativeFields(fields[:18]).Lookup("canPick"); present {
		t.Fatal("absent canPick column manufactured")
	}
}

// buildItemRef must lift the equip-requirement media columns
// (14, 32..39, 58/59/60, 64) into the typed ItemRef fields the equip
// gates read, and default absent columns to their pass values (country 3,
// sex 2, stat floors 0, quad types -1).
func TestBuildItemRefRequirementColumns(t *testing.T) {
	fields := make([]string, 160)
	for i := range fields {
		fields[i] = "0"
	}
	fields[1] = "3417"
	fields[2] = "ITEM_CH_SWORD_03_A"
	fields[5] = "SN_ITEM_CH_SWORD_03_A"
	fields[6] = "SN_ITEM_CH_SWORD_03_A_TT_DESC"
	fields[120], fields[124], fields[156] = "25", "10", "77"
	fields[128] = "2"
	fields[9], fields[10], fields[11], fields[12] = "3", "1", "6", "2"
	fields[7] = "1"    // CashItem: a mall item
	fields[14] = "0"   // country: China
	fields[17] = "1"   // independent of trade/buy permission and shop membership
	fields[24] = "129" // CanUse is a bitfield; preserve additional authored flags.
	// The typed requirement quad, interleaved types/values (32..39): the
	// CH shape - type 1 (character level) at slot 1, the rest empty.
	fields[32], fields[33] = "1", "16"
	fields[34], fields[35] = "-1", "0"
	fields[36], fields[37] = "-1", "0"
	fields[38], fields[39] = "-1", "0"
	fields[58] = "2"    // requiredSex: unisex
	fields[59] = "7"    // reqStr
	fields[60] = "9"    // reqInt
	fields[64] = "87.0" // Dur_U: durability-bearing class (razed gate marker)
	fields[53], fields[54], fields[55] = "item/drop.bsr", "item\\china\\sword_03.ddj", "item/other.bsr"

	ref := buildItemRef(fields, map[string]string{})
	if ref == nil || ref.NativeFields.Get("canSell") != 1 || ref.NativeFields.Get("canUse") != 129 {
		t.Fatal("native sale permission column missing")
	}
	if ref.NativeFields.Get("cashItem") != 1 || !ref.CashItem {
		t.Fatal("CashItem (token 7) is not published to the client")
	}
	if ref == nil {
		t.Fatal("buildItemRef returned nil for a well-formed row")
	}
	if ref.DescriptionSymbol != "SN_ITEM_CH_SWORD_03_A_TT_DESC" || ref.NativeFields.Get("itemParam2_2a0") != 25 || ref.NativeFields.Get("itemParam4_2a8") != 10 || ref.NativeFields.Get("itemParam20_2e8") != 77 || ref.NativeFields.Get("itemParam6_2b0") != 2 {
		t.Fatalf("tooltip projection incomplete: %+v", ref)
	}
	if ref.Icon != "item\\china\\sword_03.ddj" {
		t.Fatalf("item icon = %q, want exact AssocFileIcon column 54", ref.Icon)
	}
	if ref.Country != 0 || ref.RequiredSex != 2 || ref.RequiredStr != 7 || ref.RequiredInt != 9 {
		t.Fatalf("requirement columns = country %d, sex %d, str %d, int %d; want 0/2/7/9",
			ref.Country, ref.RequiredSex, ref.RequiredStr, ref.RequiredInt)
	}
	if ref.ReqQuadTypes != [4]int64{1, -1, -1, -1} || ref.ReqQuadValues != [4]int64{16, 0, 0, 0} {
		t.Fatalf("requirement quad = %v/%v, want [1 -1 -1 -1]/[16 0 0 0]", ref.ReqQuadTypes, ref.ReqQuadValues)
	}
	if ref.MaxDurability != 87 {
		t.Fatalf("MaxDurability = %d, want 87 (Dur_U column 64)", ref.MaxDurability)
	}

	// The full typed quad (columns 32..39) must ride the numeric native-field
	// projection under its offset-stable RefItemData names.
	wantRecord := map[string]float64{
		"reqLevelType1": 1, "requiredLevel": 16,
		"reqLevelType2": -1, "requiredLevel2": 0,
		"reqLevelType3": -1, "requiredLevel3": 0,
		"reqLevelType4": -1, "requiredLevel4": 0,
	}
	for key, want := range wantRecord {
		got, present := ref.NativeFields.Lookup(key)
		if !present || got != want {
			t.Errorf("Record[%q] = %v (present=%v), want %v", key, got, present, want)
		}
	}
}

// The EU armor shape: mastery type dwords in the quad (513 Warrior at
// slot 1 with the tier level; caster multi-type rows fill later slots).
func TestBuildItemRefMasteryQuad(t *testing.T) {
	fields := make([]string, 160)
	for i := range fields {
		fields[i] = "0"
	}
	fields[1] = "13100"
	fields[2] = "ITEM_EU_M_HEAVY_05_BA_A"
	fields[5] = "SN_ITEM_EU_M_HEAVY_05_BA_A"
	fields[9], fields[10], fields[11], fields[12] = "3", "1", "11", "3"
	fields[32], fields[33] = "513", "35"
	fields[34], fields[35] = "-1", "0"
	fields[36], fields[37] = "-1", "0"
	fields[38], fields[39] = "-1", "0"

	ref := buildItemRef(fields, map[string]string{})
	if ref == nil {
		t.Fatal("buildItemRef returned nil")
	}
	if ref.ReqQuadTypes != [4]int64{513, -1, -1, -1} || ref.ReqQuadValues != [4]int64{35, 0, 0, 0} {
		t.Fatalf("mastery quad = %v/%v, want [513 -1 -1 -1]/[35 0 0 0]", ref.ReqQuadTypes, ref.ReqQuadValues)
	}
}

/*
================
TestBuildItemRefFortressRoleMask

The fortress role mask is Param5, column 126 (#5325), not column 124:
the shipped hammer rows carry -1 in 124 and 35 (0x23) in 126.
================
*/
func TestBuildItemRefFortressRoleMask(t *testing.T) {
	fields := make([]string, 160)
	for i := range fields {
		fields[i] = "0"
	}
	fields[1] = "19227"
	fields[2] = "ITEM_FORT_FORTRESS_HAMMER_06"
	fields[5] = "SN_ITEM_FORT_FORTRESS_HAMMER_06"
	fields[9], fields[10], fields[11], fields[12] = "3", "1", "6", "16"
	fields[124] = "-1"
	fields[126] = "35"

	ref := buildItemRef(fields, map[string]string{})
	if ref == nil {
		t.Fatal("buildItemRef returned nil")
	}
	if ref.FortressRoleMask != 0x23 {
		t.Fatalf("FortressRoleMask = %d, want 35 (column 126)", ref.FortressRoleMask)
	}
}

/*
================
TestShippedFortressWeaponsCarryRoleMask

Every shipped hammer and axe (TID 3.1.6.16) names commander, deputy and
engineer: mask 0x23 read from the real itemdata.
================
*/
func TestShippedFortressWeaponsCarryRoleMask(t *testing.T) {
	clientdata.RequireGameData(t)
	items := NewTextdataItems(gamedatatest.TextdataDir(t))
	const shippedMask = 0x23
	count := 0
	for _, family := range []string{"ITEM_FORT_FORTRESS_HAMMER_", "ITEM_FORT_FORTRESS_AXE_"} {
		for tier := 6; tier <= 12; tier++ {
			codename := fmt.Sprintf("%s%02d", family, tier)
			ref, ok := items.ItemRefByCodename(codename)
			if !ok || ref == nil {
				t.Fatalf("%s missing from the shipped itemdata", codename)
			}
			if ref.FortressRoleMask != shippedMask {
				t.Errorf("%s: FortressRoleMask = %#x, want %#x", codename, ref.FortressRoleMask, shippedMask)
			}
			count++
		}
	}
	if count != 14 {
		t.Fatalf("checked %d fortress weapons, want 14", count)
	}
}

/*
================
TestBuildItemRefDecayTime

RefObjCommon DecayTime rides column 13, in milliseconds (the v1.150
trade goods row ITEM_ETC_TRADE_CH_05 carries 1800000); an empty or
negative cell leaves DecayTimeMs 0 so the ground sweep falls back.
================
*/
func TestBuildItemRefDecayTime(t *testing.T) {
	for _, tc := range []struct {
		cell string
		want int64
	}{{"1800000", 1800000}, {"180000", 180000}, {"", 0}, {"-1", 0}} {
		fields := make([]string, 160)
		for i := range fields {
			fields[i] = "0"
		}
		fields[1] = "7570"
		fields[2] = "ITEM_ETC_TRADE_CH_05"
		fields[9], fields[10], fields[11], fields[12] = "3", "3", "8", "2"
		fields[13] = tc.cell
		fields[14] = "3"

		ref := buildItemRef(fields, map[string]string{})
		if ref == nil {
			t.Fatal("buildItemRef returned nil")
		}
		if ref.DecayTimeMs != tc.want {
			t.Fatalf("DecayTime cell %q: DecayTimeMs = %d, want %d", tc.cell, ref.DecayTimeMs, tc.want)
		}
		if ref.Country != 3 {
			t.Fatalf("Country = %d, want 3 (column 14 beside DecayTime)", ref.Country)
		}
	}
}

// Common potion recovery values ride the v1.150 media columns consumed by
// the native item-use path. Keep them as typed server-only fields so gameplay
// can apply the authoritative values from the typed numeric field projection.
func TestBuildItemRefPotionRecoveryColumns(t *testing.T) {
	fields := make([]string, 160)
	for i := range fields {
		fields[i] = "0"
	}
	fields[1] = "9999"
	fields[2] = "ITEM_ETC_HP_POTION_TEST"
	fields[5] = "SN_ITEM_ETC_HP_POTION_TEST"
	fields[9], fields[10], fields[11], fields[12] = "3", "3", "1", "1"
	fields[118] = "120"
	fields[120] = "12.5"
	fields[122] = "80"
	fields[124] = "7.5"

	ref := buildItemRef(fields, map[string]string{})
	if ref == nil {
		t.Fatal("buildItemRef returned nil")
	}
	if ref.RecoveryHP != 120 || ref.RecoveryHPPercent != 12.5 ||
		ref.RecoveryMP != 80 || ref.RecoveryMPPercent != 7.5 {
		t.Fatalf("recovery columns = HP %v/%v%% MP %v/%v%%; want 120/12.5/80/7.5",
			ref.RecoveryHP, ref.RecoveryHPPercent, ref.RecoveryMP, ref.RecoveryMPPercent)
	}

	for _, key := range []string{"recoveryHP", "recoveryHPPercent", "recoveryMP", "recoveryMPPercent"} {
		if _, present := ref.NativeFields.Lookup(key); present {
			t.Errorf("NativeFields[%q] unexpectedly present; recovery fields are typed/server-only", key)
		}
	}
}

// TestRealTextdataBladeRow pins the itemdata loader against the extracted
// v1.150 data: the measured copper blade (refObjId 107) and its native fields.
func TestRealTextdataBladeRow(t *testing.T) {
	t.Parallel()
	items := sharedShippedItems(t)
	row, ok := items.ItemRefByCodename("ITEM_CH_BLADE_01_A")
	if !ok {
		t.Fatal("itemdata lacks ITEM_CH_BLADE_01_A")
	}
	if row.RefObjID != 107 {
		t.Errorf("blade refObjId = %d, want 107", row.RefObjID)
	}
	if row.TypeFlags() != 0x1b2c {
		t.Errorf("blade typeFlags = %#x, want 0x1b2c", row.TypeFlags())
	}
	if row.Name != "Copper Blade" {
		t.Errorf("blade name = %q", row.Name)
	}
	if row.NativeFields.Get("varianceIntMin1c0") != float64(69) || row.NativeFields.Get("maxDurability") != float64(84) || row.NativeFields.Get("sellPrice") != float64(427) {
		t.Errorf("blade native fields diverge: dur_l=%v maxDur=%v sell=%v",
			row.NativeFields.Get("varianceIntMin1c0"), row.NativeFields.Get("maxDurability"), row.NativeFields.Get("sellPrice"))
	}
}

// A truncated row (the 13-field minimum) keeps the pass defaults.
func TestBuildItemRefRequirementDefaults(t *testing.T) {
	fields := make([]string, 13)
	for i := range fields {
		fields[i] = "0"
	}
	fields[1] = "42"
	fields[2] = "ITEM_CH_TEST_SHORT_ROW"

	ref := buildItemRef(fields, map[string]string{})
	if ref == nil {
		t.Fatal("buildItemRef returned nil for the minimal row")
	}
	if ref.Country != 3 || ref.RequiredSex != 2 || ref.RequiredStr != 0 || ref.RequiredInt != 0 {
		t.Fatalf("defaults = country %d, sex %d, str %d, int %d; want 3/2/0/0",
			ref.Country, ref.RequiredSex, ref.RequiredStr, ref.RequiredInt)
	}
	if ref.ReqQuadTypes != [4]int64{-1, -1, -1, -1} {
		t.Fatalf("quad type defaults = %v, want all -1 (empty slots)", ref.ReqQuadTypes)
	}
}

func TestBuildItemRefRejectsIDsOutsideWireWidth(t *testing.T) {
	for _, id := range []string{"-1", "4294967296"} {
		fields := make([]string, 13)
		fields[1] = id
		fields[2] = "ITEM_HOSTILE_ID"
		if ref := buildItemRef(fields, nil); ref != nil {
			t.Fatalf("buildItemRef(%s) = %+v, want refusal", id, ref)
		}
	}
}

func TestShippedSwordCombatColumnsStayPinned(t *testing.T) {
	t.Parallel()
	items := sharedShippedItems(t)

	ref, ok := items.ItemRefByCodename("ITEM_CH_SWORD_01_A")
	if !ok || ref == nil || ref.Combat == nil {
		t.Fatalf("shipped sword combat ref = %+v/%v, want a complete typed row", ref, ok)
	}
	if ref.RefObjID != 71 || ref.TypeIDs != [4]int64{3, 1, 6, 2} {
		t.Fatalf("shipped sword identity = id %d types %v, want 71/[3 1 6 2]",
			ref.RefObjID, ref.TypeIDs)
	}
	got := ref.Combat
	if got.ActionRange != 6 ||
		got.PhysicalAttack.Minimum != (ItemStatRange{Min: 15, Max: 16, PerPlus: 2.4000001}) ||
		got.PhysicalAttack.Maximum != (ItemStatRange{Min: 16, Max: 18, PerPlus: 2.4000001}) ||
		got.MagicalAttack.Minimum != (ItemStatRange{Min: 25, Max: 26, PerPlus: 4.0999999}) ||
		got.MagicalAttack.Maximum != (ItemStatRange{Min: 28, Max: 31, PerPlus: 4.0999999}) ||
		got.HitRate != (ItemStatRange{Min: 24, Max: 30}) ||
		got.CriticalRate != (ItemStatRange{Min: 3, Max: 15}) {
		t.Fatalf("shipped sword combat columns moved: %+v", *got)
	}
}

func TestCombatColumnsAreAllOrNone(t *testing.T) {
	fields := make([]string, 118)
	for index := range fields {
		fields[index] = "0"
	}
	fields[1] = "71"
	fields[2] = "ITEM_CH_SWORD_01_A"
	fields[9], fields[10], fields[11], fields[12] = "3", "1", "6", "2"
	fields[113] = "not-a-number"

	ref := buildItemRef(fields, nil)
	if ref == nil {
		t.Fatal("ordinary item identity unexpectedly rejected")
	}
	if ref.Combat != nil {
		t.Fatalf("partial combat row became authoritative: %+v", *ref.Combat)
	}
}

// These are explicit product translations in the generated projection. The raw
// v1.150 source has blank English cells; do not assert this against the oracle.
func TestProjectedSpeedScrollNames(t *testing.T) {
	items := sharedShippedItems(t)
	for _, row := range []struct {
		id         uint32
		code, name string
	}{
		{9263, "ITEM_MALL_MOVE_SPEED_UP_50", "Moving Speed Scroll (50%)"},
		{9264, "ITEM_MALL_MOVE_SPEED_UP_100", "Moving Speed Scroll (100%)"},
		{24198, "ITEM_ETC_SPEED_UP_BASIC", "Beginner's Moving Speed Scroll"},
	} {
		byID, ok := items.ItemRefByID(row.id)
		if !ok || byID.Name != row.name || byID.DescriptionSymbol != "SN_"+row.code+"_TT_DESC" {
			t.Fatalf("incomplete scroll reference %d: %+v", row.id, byID)
		}
		byCode, ok := items.ItemRefByCodename(row.code)
		if !ok || byCode != byID {
			t.Fatalf("GM and inventory reference owners disagree for %s", row.code)
		}
	}
	item, _ := items.ItemRefByID(9264)
	if item.Icon != "item\\etc\\mall_move_speed_up_100.ddj" && item.Icon != "item/etc/mall_move_speed_up_100.ddj" {
		t.Fatalf("retail scroll icon replaced: %q", item.Icon)
	}
}

func TestReturnScrollDestinationIsTextAuthority(t *testing.T) {
	fields := make([]string, 160)
	fields[1], fields[2] = "61", "ITEM_ETC_SCROLL_RETURN_01"
	fields[9], fields[10], fields[11], fields[12] = "3", "3", "3", "1"
	fields[118], fields[120], fields[122], fields[123] = "30000", "1", "-1", "RESURRECT"
	ref := buildItemRef(fields, nil)
	if ref.ReturnDestination != "RESURRECT" || ref.NativeFields.Get("itemParam1_29c") != 30000 || ref.NativeFields.Get("itemParam3_2a4") != -1 {
		t.Fatal("return destination inferred from numeric or name fields")
	}
}

// The two drop gates read bits 0 and 1 of the one clamped CanDrop byte
// (column 20): the native loader clears the byte when CanTrade
// (column 16) is 0 and CanDrop is exactly 1. Every other combination
// passes through untouched.
func TestBuildItemRefCanDropColumns(t *testing.T) {
	for _, row := range []struct {
		trade, drop         string
		canDrop, deathDrops bool
	}{
		{"1", "0", false, false},
		{"1", "1", true, false},
		{"1", "2", false, true},
		{"1", "3", true, true},
		{"0", "0", false, false},
		{"0", "1", false, false}, // the clamp: authored droppable-only, barred
		{"0", "2", false, true},
		{"0", "3", true, true}, // the clamp fires on exactly 1, never on 3
	} {
		fields := make([]string, 160)
		for i := range fields {
			fields[i] = "0"
		}
		fields[1] = "3630"
		fields[2] = "ITEM_ETC_HP_POTION_01"
		fields[9], fields[10], fields[11], fields[12] = "3", "3", "1", "1"
		fields[16] = row.trade
		fields[20] = row.drop

		ref := buildItemRef(fields, nil)
		if ref == nil {
			t.Fatalf("trade %s drop %s: buildItemRef returned nil", row.trade, row.drop)
		}
		if ref.CanDrop != row.canDrop || ref.CanDropOnDeath != row.deathDrops {
			t.Fatalf("trade %s drop %s: CanDrop %v CanDropOnDeath %v, want %v/%v",
				row.trade, row.drop, ref.CanDrop, ref.CanDropOnDeath, row.canDrop, row.deathDrops)
		}
	}
}
