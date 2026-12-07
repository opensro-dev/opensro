/*
===========================================================================

catalog_load_test.go - loading the shipped monster tables

Monster references are classified from characterdata and joined with the
character-info ride contract, dungeon spawn points parse, and the shipped
template stays pinned (the canary).

===========================================================================
*/
package monster_test

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	. "opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/simulation"
	"opensro.online/server/internal/testsupport/clientdata"
	"opensro.online/server/internal/testsupport/gamedatatest"
)

/*
================
TestLoadMonsterRefsClassification
================
*/
// The classification filter is the arbiter-confirmed binary admit set
// (RZ seq234, closing the A8 dispute): rows with (TID1=1, TID2=2, TID3=1)
// pack to 0x00C6 and are monsters; TID3=2 is the NPC subtype; col12/TID4
// is NOT consumed by the gates, so a quest-clone row differing only in
// col12 IS a monster.
func TestLoadMonsterRefsClassification(t *testing.T) {
	dir := t.TempDir()
	rows := "" +
		// 120-column rows are not required by the loader; pad to the
		// consumed range. Column layout: 0 service, 1 id, 2 codename,
		// 8 charBit, 9-11 TID1-3, 12 unused-by-gates, 46/47/48
		// walk/run/scale, and 50 BCRadius.
		row(1, 1933, "MOB_CH_MANGNYANG", 1, 2, 1, 1, "8", "22", "100") +
		row(1, 5555, "MOB_QT_CLONE", 1, 2, 1, 0, "8", "22", "100") + // col12=0: STILL a monster (seq234)
		row(1, 7495, "NPC_EU_SMITH", 1, 2, 2, 0, "0", "0", "100") + // TID3=2: NPC
		row(0, 1934, "MOB_DISABLED", 1, 2, 1, 1, "8", "22", "100") + // service=0
		row(1, 6001, "MOB_BAD_WALK", 1, 2, 1, 1, "NaN", "22", "100") +
		row(1, 6002, "MOB_BAD_RUN", 1, 2, 1, 1, "8", "-1", "100") +
		row(1, 6003, "MOB_BAD_SCALE", 1, 2, 1, 1, "8", "22", "0") +
		rowWithMetadata(6004, "MOB_BAD_LEVEL", "256", "54") +
		rowWithMetadata(6005, "MOB_BAD_HP", "1", "not-a-number")
	if err := os.WriteFile(filepath.Join(dir, "characterdata_test.txt"), []byte(rows), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(
		filepath.Join(dir, "textdataname.txt"),
		[]byte("1\tSN_MOB_CH_MANGNYANG\t0\t0\t0\t0\t0\t0\tMangyang\n"),
		0o644,
	); err != nil {
		t.Fatal(err)
	}

	refs := LoadMonsterRefs(dir)
	if len(refs) != 2 {
		t.Fatalf("classified %d rows as monsters, want 2 (1933 + the col12=0 clone) - got %v", len(refs), refs)
	}
	if _, ok := refs[5555]; !ok {
		t.Fatal("col12=0 row excluded - the loader is still applying the retracted seq42 TID4 gate")
	}
	mangnyang, ok := refs[1933]
	if !ok {
		t.Fatal("1933 missing from the monster set")
	}
	if mangnyang.TidWord != 0x00C6 {
		t.Fatalf("TidWord = %#04x, want 0x00C6", mangnyang.TidWord)
	}
	if mangnyang.WalkSpeed != 8 || mangnyang.RunSpeed != 22 || mangnyang.ScaleDenom != 100 || mangnyang.BodyRadius != 2 {
		t.Fatalf("movement/contact data = %v/%v/%v radius %v, want 8/22/100 radius 2", mangnyang.WalkSpeed, mangnyang.RunSpeed, mangnyang.ScaleDenom, mangnyang.BodyRadius)
	}
	if mangnyang.MonsterType != 0 {
		t.Fatalf("Mangnyang monster type = %d, want ordinary type 0", mangnyang.MonsterType)
	}
	if mangnyang.Country != 0 {
		t.Fatalf("Mangnyang country = %d, want China bucket 0", mangnyang.Country)
	}
	if mangnyang.NameStrID != "SN_MOB_CH_MANGNYANG" || mangnyang.Name != "Mangyang" {
		t.Fatalf("name = %q -> %q, want SN_MOB_CH_MANGNYANG -> Mangyang", mangnyang.NameStrID, mangnyang.Name)
	}
	if mangnyang.Level != 1 || mangnyang.MaxHP != 54 ||
		mangnyang.ModelPath != `mob\china\mangnyang.bsr` {
		t.Fatalf("snapshot metadata = level %d hp %d model %q", mangnyang.Level, mangnyang.MaxHP, mangnyang.ModelPath)
	}
}

/*
================
TestLoadMonsterRefsJoinsCharacterInfoRideContract
================
*/
func TestLoadMonsterRefsJoinsCharacterInfoRideContract(t *testing.T) {
	dir := t.TempDir()
	if err := os.WriteFile(
		filepath.Join(dir, "characterdata_test.txt"),
		[]byte(row(1, 1954, "MOB_CH_TIGERWOMAN", 1, 2, 1, 1, "8", "22", "100")),
		0o644,
	); err != nil {
		t.Fatal(err)
	}
	// Retail skilleffect.txt is tabular even for its section directives. This
	// exact header shape previously made the server discard every ride row.
	const skillEffect = "#section\tcharacterInfo\n" +
		"MOB_CH_TIGERWOMAN\tMOB_TIGERWOMAN\t2.8\tnone\tres\\mob\\china\\bluetiger.bsr\n" +
		"MOB_FIXED\tMOB_FIXED\t1\tRT_FIXED\tres\\mob\\fixed.bsr\n" +
		"MOB_DUMMY\tMOB_DUMMY\t1\tRT_DUMMY\tres\\mob\\dummy.bsr\n" +
		"MOB_UNKNOWN\tMOB_UNKNOWN\t1\tRT_GUESSED\tres\\mob\\guessed.bsr\n" +
		"#section\tskillInfo\n"
	if err := os.WriteFile(filepath.Join(dir, "skilleffect.txt"), []byte(skillEffect), 0o644); err != nil {
		t.Fatal(err)
	}

	tigerGirl, ok := LoadMonsterRefs(dir)[1954]
	if !ok {
		t.Fatal("Tiger Girl ref missing")
	}
	if tigerGirl.RideModelPath != `res\mob\china\bluetiger.bsr` || tigerGirl.RiderTransformMode != 0 {
		t.Fatalf("joined Tiger Girl ride contract = %+v", tigerGirl)
	}
}

/*
================
TestLoadMonsterRefsResolvesCloneModelPathFromOriginalCodename

Clone rows (_CLON) store "xxx" in column 52 (FileName128) and inherit their
model path from column 4 (OrgObjCodeName128).
================
*/
func TestLoadMonsterRefsResolvesCloneModelPathFromOriginalCodename(t *testing.T) {
	dir := t.TempDir()
	baseLine := row(1, 1951, "MOB_CH_WHITETIGER", 1, 2, 1, 1, "11", "40", "100")
	baseCols := strings.Split(strings.TrimSuffix(baseLine, "\n"), "\t")
	baseCols[4] = "xxx"
	baseCols[52] = `mob\china\whitetiger.bsr`

	cloneLine := row(1, 2100, "MOB_CH_WHITETIGER_CLON", 1, 2, 1, 1, "11", "40", "100")
	cloneCols := strings.Split(strings.TrimSuffix(cloneLine, "\n"), "\t")
	cloneCols[4] = "MOB_CH_WHITETIGER"
	cloneCols[52] = "xxx"

	content := strings.Join(baseCols, "\t") + "\n" + strings.Join(cloneCols, "\t") + "\n"
	if err := os.WriteFile(filepath.Join(dir, "characterdata_test.txt"), []byte(content), 0o644); err != nil {
		t.Fatal(err)
	}

	refs := LoadMonsterRefs(dir)
	clone, ok := refs[2100]
	if !ok {
		t.Fatal("clone ref missing")
	}
	if clone.ModelPath != `mob\china\whitetiger.bsr` {
		t.Fatalf("clone ModelPath = %q, want %q", clone.ModelPath, `mob\china\whitetiger.bsr`)
	}
}

/*
================
TestLoadSpawnPointsParsesDungeonRegions
================
*/
// npcpos rows parse both mainland (unsigned) and dungeon (signed
// 0x8000-bit) region ids; the signed form silently dropped every dungeon
// spawn before the seq186 canary red.
func TestLoadSpawnPointsParsesDungeonRegions(t *testing.T) {
	dir := t.TempDir()
	rows := "1933\t25258\t812.68\t75.08\t392.90\n" +
		"1933\t-32767\t100.5\t-2.0\t200.5\n" + // uint16 0x8001, dungeon-sector bit set
		"1933\tnotanumber\t1\t2\t3\n" // unparseable region: skipped, not fatal
	if err := os.WriteFile(filepath.Join(dir, "npcpos.txt"), []byte(rows), 0o644); err != nil {
		t.Fatal(err)
	}

	points := LoadSpawnPoints(dir)
	if len(points) != 2 {
		t.Fatalf("parsed %d rows, want 2", len(points))
	}
	if points[0].RegionID != 25258 {
		t.Fatalf("mainland region = %d, want 25258", points[0].RegionID)
	}
	if points[1].RegionID != 0x8001 {
		t.Fatalf("dungeon region = %#04x, want 0x8001 (sign-bit form of -32767)", points[1].RegionID)
	}
}

/*
================
row
================
*/
// row builds one synthetic characterdata line with the consumed columns
// placed at their real indices.
func row(service int, id int, codename string, tid1, tid2, tid3, col12 int, walk, run, scale string) string {
	cols := make([]string, 60)
	for i := range cols {
		cols[i] = "0"
	}
	cols[0] = itoa(service)
	cols[1] = itoa(id)
	cols[2] = codename
	cols[5] = "SN_" + codename
	cols[8] = "1" // char/bionic bit (every characterdata row ships 1)
	cols[9], cols[10], cols[11], cols[12] = itoa(tid1), itoa(tid2), itoa(tid3), itoa(col12)
	cols[46], cols[47], cols[48] = walk, run, scale
	cols[50] = "2"
	cols[52] = `mob\china\mangnyang.bsr`
	cols[57] = "1"
	cols[59] = "54"
	line := cols[0]
	for _, c := range cols[1:] {
		line += "\t" + c
	}
	return line + "\n"
}

/*
================
rowWithMetadata
================
*/
func rowWithMetadata(id int, codename, level, maxHP string) string {
	line := row(1, id, codename, 1, 2, 1, 1, "8", "22", "100")
	cols := strings.Split(strings.TrimSuffix(line, "\n"), "\t")
	cols[57] = level
	cols[59] = maxHP
	return strings.Join(cols, "\t") + "\n"
}

/*
================
itoa
================
*/
func itoa(v int) string {
	if v == 0 {
		return "0"
	}
	digits := ""
	for v > 0 {
		digits = string(rune('0'+v%10)) + digits
		v /= 10
	}
	return digits
}

/*
================
TestShippedTemplateCanary
================
*/
// Canary over the shipped v1.150 tables as the verified projection
// carries them (gamedatatest, the root the shipped suites honour): the
// counts under the ARBITER-CONFIRMED classification (RZ seq234) are
// pinned exactly, so a media re-extraction or a packing regression
// fails HERE, loudly, instead of silently reshaping the population.
// Each admission band is counted under its own name: the loader has
// admitted a new band beside the monsters before (the fortress guards)
// and a total-minus-structures count silently absorbed it (#5910).
func TestShippedTemplateCanary(t *testing.T) {
	clientdata.RequireNativeGameData(t)
	dir := gamedatatest.TextdataDir(t)

	template := LoadTemplate(dir)
	monsters, structures, siegeGuards := 0, 0, 0
	for _, ref := range template.Refs {
		switch {
		case ref.Structure:
			structures++
		case SiegeGuardTidGate(ref.TidWord):
			siegeGuards++
		default:
			monsters++
		}
	}
	if monsters != 5986 {
		t.Fatalf("monster refs = %d, want 5986 (RZ seq234 admit set over shipped characterdata)", monsters)
	}
	// The fortress structures (TID 1/2/5), the unbuilt _00 sites included:
	// they stand registered with no hit points.
	if structures != 55 {
		t.Fatalf("structure refs = %d, want 55", structures)
	}
	// The fortress guards' band (TID 1/2/4), admitted beside the monsters
	// for the siege objects; counted apart so it can never again inflate
	// the monster count unnoticed.
	if siegeGuards != 3083 {
		t.Fatalf("siege guard refs = %d, want 3083", siegeGuards)
	}
	if got := len(template.Nests); got != 8753 {
		t.Fatalf("monster nest rows = %d, want 8753 (shipped npcpos)", got)
	}
	if got := template.EvidenceMatches; got != 8458 {
		t.Fatalf("combined population matches = %d, want 8458 native-float natural-key joins after the monster classifier", got)
	}
	for _, nest := range template.Nests {
		if nest.RetailEvidence && (!nest.HasControls || (nest.HasChampionTactics && !nest.ChampionTactics.HasControls)) {
			t.Fatalf("source-backed nest lost complete tactics: %+v", nest.SpawnPoint)
		}
	}
	// Every shipped unique anchor must carry the shared hive, including the
	// three half-tenth decimal spellings that formerly produced extra uniques.
	families := map[uint32][]NestRow{}
	for _, nest := range template.Nests {
		if template.Refs[nest.RefObjID].MonsterType&15 == 3 {
			families[nest.RefObjID] = append(families[nest.RefObjID], nest)
		}
	}
	for ref, nests := range families {
		if len(nests) == 0 {
			continue
		}
		for _, nest := range nests {
			if !nest.RetailEvidence || nest.HiveMaxCount != 1 || nest.HiveKey != nests[0].HiveKey {
				t.Fatalf("unique %d escaped shared policy: %+v", ref, nest)
			}
		}
		state := simulation.NewMonsterState(TemplateFromParts(template.Refs, nests))
		now := time.Unix(100, 0)
		state.SetTimeSource(func() time.Time { return now })
		state.StartDivision("audit")
		// Authored unique delays can be hours. Cross-region observation must
		// not bypass them; advance the world clock beyond every initial delay.
		now = now.Add(7 * 24 * time.Hour)
		for _, nest := range nests {
			state.StartDivision("audit")
			state.AdvancePopulation(state.CurrentTimeMillis())
			state.InstancesInRegions("audit", []uint16{nest.RegionID})
			now = now.Add(5 * time.Minute)
		}
		if got := len(state.MaterializedInstances("audit")); got != 1 {
			t.Fatalf("unique %d crossing created %d occupants", ref, got)
		}
		if got := len(state.DrainUniqueNotices("audit")); got != 1 {
			t.Fatalf("unique %d crossing emitted %d appearances", ref, got)
		}
	}
	// 178 includes MOB_DH_SOLDIEREARTHGHOST and its clone: the v1.150 client
	// places them and QNO_WC_SOLDIER_EA2_1 needs 1,600 kills, while the v1.188
	// shard backup caps every one of their nests at zero (laterDisabledCodenames).
	if got := len(template.SpawnableRefs()); got != 178 {
		t.Fatalf("spawnable refs = %d, want 178", got)
	}
	for _, codename := range []string{"MOB_DH_SOLDIEREARTHGHOST", "MOB_DH_SOLDIEREARTHGHOST_CLON"} {
		found := false
		for _, ref := range template.SpawnableRefs() {
			found = found || ref.Codename == codename
		}
		if !found {
			t.Fatalf("%s is a v1.150 quest target and must be spawnable", codename)
		}
	}
	monsterTypes := map[uint8]int{}
	for _, ref := range template.Refs {
		if ref.Structure || SiegeGuardTidGate(ref.TidWord) {
			continue
		}
		monsterTypes[ref.MonsterType]++
	}
	if monsterTypes[0] != 5967 || monsterTypes[3] != 19 || len(monsterTypes) != 2 {
		t.Fatalf("monster type distribution = %v, want 5967 ordinary / 19 unique", monsterTypes)
	}
	mangnyang, ok := template.Refs[1933]
	if !ok || mangnyang.Codename != "MOB_CH_MANGNYANG" || mangnyang.TidWord != 0x00C6 {
		t.Fatalf("1933 = %+v, want MOB_CH_MANGNYANG with TidWord 0x00C6", mangnyang)
	}
	if mangnyang.WalkSpeed != 8 || mangnyang.RunSpeed != 22 {
		t.Fatalf("1933 speeds = %v/%v, want 8/22", mangnyang.WalkSpeed, mangnyang.RunSpeed)
	}
	if mangnyang.NameStrID != "SN_MOB_CH_MANGNYANG" || mangnyang.Name != "Mangyang" ||
		mangnyang.Level != 1 || mangnyang.MaxHP != 54 || mangnyang.Country != 0 ||
		mangnyang.ModelPath != `mob\china\mangnyang.bsr` {
		t.Fatalf("1933 retail metadata = %+v", mangnyang)
	}
	scaleCanary, ok := template.Refs[7550]
	if !ok || scaleCanary.ScaleDenom != 135 {
		t.Fatalf("7550 = %+v, want shipped non-default scale denominator 135", scaleCanary)
	}
	// Dungeon spawns must be present (the seq186 red): the shipped file
	// carries 172 monster rows in sign-bit dungeon regions.
	dungeonRows := 0
	for _, nest := range template.Nests {
		if nest.RegionID&0x8000 != 0 {
			dungeonRows++
		}
	}
	if dungeonRows != 172 {
		t.Fatalf("dungeon-region nest rows = %d, want 172", dungeonRows)
	}
}

/*
================
TestShippedTemplateCarriesAISkillBindings

Slice 2 of #5697 over the same shipped population: no nest carries a
timer binding in its slots, every carried binding keys to its own
nest's tactics in the table's authored order, and Ivy's nest carries
her resolved 50-percent attack.
================
*/
func TestShippedTemplateCarriesAISkillBindings(t *testing.T) {
	dir := ""
	for _, candidate := range []string{
		clientdata.RetailTextdataDir(t),
	} {
		if _, err := os.Stat(filepath.Join(candidate, "npcpos.txt")); err == nil {
			dir = candidate
			break
		}
	}
	if dir == "" {
		t.Skip("shipped textdata not present in this checkout")
	}

	template := LoadTemplate(dir)
	ivyNests := 0
	for _, nest := range template.Nests {
		lastOffset := uint64(0)
		for _, binding := range nest.ConditionalSkills {
			if binding == (ConditionalSkill{}) {
				continue
			}
			if binding.ConditionType != 0 {
				t.Fatalf("nest %s carries a timer binding into the health-band slots: %+v", template.Refs[nest.RefObjID].Codename, binding)
			}
			if binding.SourceOffset <= lastOffset {
				t.Fatalf("nest %s bindings lost the authored order: %+v", template.Refs[nest.RefObjID].Codename, binding)
			}
			lastOffset = binding.SourceOffset
			if binding.TacticsID != nest.Controls.ID {
				t.Fatalf("nest bindings keyed by tactics %d ride tactics %d", binding.TacticsID, nest.Controls.ID)
			}
		}
		if nest.RetailEvidence && nest.Controls.ID == 26600 {
			ivyNests++
			first := nest.ConditionalSkills[0]
			if first.Codename != "MSKILL_AM_IVY_ATTACK05" || first.SkillID != 10522 || first.Data != 50 {
				t.Fatalf("Ivy nest binding = %+v, want her resolved 50-percent attack", first)
			}
		}
	}
	if ivyNests == 0 {
		t.Fatal("no evidence nest carries Ivy's tactics 26600")
	}
}

/*
================
TestShippedTemplateCarriesAISkillClasses

Slice 4 of #5697 over the same shipped population: every evidence
nest's class is its tactics' factory class (the join the selector
reads), the band and ordered uniques' nests carry their class, and
no shipped nest carries the target class - Seth and Haroeris have
no v1.150 population for their lane to bind.
================
*/
func TestShippedTemplateCarriesAISkillClasses(t *testing.T) {
	dir := clientdata.RetailTextdataDir(t)
	if _, err := os.Stat(filepath.Join(dir, "npcpos.txt")); err != nil {
		t.Skip("shipped textdata not present in this checkout")
	}
	template := LoadTemplate(dir)
	band, ordered, target := 0, 0, 0
	for _, nest := range template.Nests {
		if !nest.RetailEvidence || !nest.HasControls {
			continue
		}
		want := TacticsSkillClassFor(nest.Controls.ID)
		if got := nest.SkillClass(); got != want {
			t.Fatalf("nest %s (tactics %d) class = %d, want the factory class %d",
				template.Refs[nest.RefObjID].Codename, nest.Controls.ID, got, want)
		}
		switch want {
		case TacticsSkillClassBandSummon:
			band++
		case TacticsSkillClassOrderedSummon:
			ordered++
		case TacticsSkillClassTargetClass:
			target++
		}
	}
	if band == 0 || ordered == 0 {
		t.Fatalf("shipped A/B nests = %d/%d, want both populations present", band, ordered)
	}
	if target != 0 {
		t.Fatalf("shipped target-class nests = %d, want none (no v1.150 Seth/Haroeris population)", target)
	}
}
