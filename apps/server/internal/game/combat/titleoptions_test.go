/*
===========================================================================

titleoptions_test.go - the worn title's option in the projection

The worn title's magic option lands through the v1.150 table's own
tag, keyed to the title: STR raises strength, a status resistance
fills its abnormal bucket, the all-set codename rides the option-390
treatment, and a codename this build's table cannot resolve writes
nothing. Owning without wearing changes nothing.

===========================================================================
*/
package combat

import (
	"os"
	"path/filepath"
	"testing"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/paramkeeper"
	"opensro.online/server/internal/game/title"
	"opensro.online/server/internal/testsupport/gamedatatest"
)

// The magicoption rows the fixture build carries (v1.150 spellings:
// service, param id, codename, param name, degree, then the packed
// tag at column 7 - 'str', 'hp' and 'drua' as the table packs them).
const titleMagicOptionFixture = "1\t11\tMATTR_STR\t+\t1\t0\t0\t7566450\n" +
	"1\t140\tMATTR_HP\t+\t1\t0\t0\t26736\n" +
	"1\t252\tMATTR_AVATAR_DRUA\t+\t1\t0\t0\t1685222753\n"

const titleOptionFixture = "# opensro-title-options-v1 - generated fixture\n" +
	"9001\tMATTR_STR\t30\n" +
	"9002\tMATTR_RESIST_STUN\t15\n" +
	"9003\tMATTR_RESIST_ALL_SET\t8\n" +
	"9004\tMATTR_INC_MV_SPEED_R\t18\n" +
	"9005\tMATTR_HP\t3000\n"

// titleFixture loads the fixture tables and answers a level-10
// character wearing the given title id (0 = untitled).
func titleFixture(t *testing.T, worn uint32) (*domain.Character, Catalogs) {
	t.Helper()
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, "magicoption.txt"), []byte(titleMagicOptionFixture), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "titleoptions.txt"), []byte(titleOptionFixture), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := title.InitTitleOptions(dir); err != nil {
		t.Fatal(err)
	}
	c := &domain.Character{Level: pointer(10), Strength: pointer(40), Intellect: pointer(30)}
	c.TitleID = worn
	return c, Catalogs{Items: itemRefs{}, MagicOptions: enterworld.NewTextdataMagicOptions(dir)}
}

/*
================
TestWornTitleOptionRaisesTheStat
================
*/
func TestWornTitleOptionRaisesTheStat(t *testing.T) {
	c, catalogs := titleFixture(t, 9001)
	stats, _, err := PlayerStats(c, catalogs)
	if err != nil {
		t.Fatal(err)
	}
	if stats.Strength != 70 {
		t.Fatalf("strength %v, want 40 + the worn title's 30", stats.Strength)
	}
	c.TitleID = 0
	bare, _, err := PlayerStats(c, catalogs)
	if err != nil || bare.Strength != 40 {
		t.Fatalf("untitled strength %v (%v), want 40", bare.Strength, err)
	}
}

/*
================
TestWornTitleOptionWrites

The writes themselves: the title's own source, the option pass's
channels - and nothing for the status and unresolvable codenames.
================
*/
func TestWornTitleOptionWrites(t *testing.T) {
	c, catalogs := titleFixture(t, 9001)
	writes := titleOptionWrites(c, catalogs.MagicOptions)
	if len(writes) != 1 || writes[0] != (paramkeeper.Write{Parameter: 1, Channel: paramkeeper.Flat, Source: titleOptionSource, Value: 30}) {
		t.Fatalf("STR title writes %+v", writes)
	}
	c.TitleID = 9005
	writes = titleOptionWrites(c, catalogs.MagicOptions)
	if len(writes) != 1 || writes[0].Parameter != 3 || writes[0].Value != 3000 {
		t.Fatalf("HP title writes %+v", writes)
	}
	// A status resistance is a bucket, never a keeper write.
	c.TitleID = 9002
	if writes := titleOptionWrites(c, catalogs.MagicOptions); len(writes) != 0 {
		t.Fatalf("stun title keeper writes %+v, want none", writes)
	}
	// A codename with no v1.150 row writes nothing, in the
	// projection as in the pass.
	c.TitleID = 9004
	if writes := titleOptionWrites(c, catalogs.MagicOptions); len(writes) != 0 {
		t.Fatalf("move-speed title keeper writes %+v, want none", writes)
	}
	stats, _, err := PlayerStats(c, catalogs)
	if err != nil || stats.Strength != 40 {
		t.Fatalf("move-speed title stats %v (%v), want untouched", stats.Strength, err)
	}
	// A title the option table does not carry writes nothing.
	c.TitleID = 9999
	if writes := titleOptionWrites(c, catalogs.MagicOptions); len(writes) != 0 {
		t.Fatalf("unlisted title keeper writes %+v, want none", writes)
	}
}

// deferredTitleOptions are the shipped codenames this build
// cannot apply yet (later options with no v1.150 row); the families
// and their reasons are recorded on #3502. A shipped codename
// outside this set must resolve in the v1.150 table, and wearing
// any shipped title must project without refusing.
var deferredTitleOptions = map[string]bool{
	"MATTR_INC_MV_SPEED_R":              true,
	"MATTR_CRITICAL":                    true,
	"MATTR_BLOCKRATE":                   true,
	"MATTR_REGENHPMP":                   true,
	"MATTR_SHARE_PARTY_DAMAGE_UP_TITLE": true,
	"MATTR_SELF_PARTY_DAMAGE_UP_TITLE":  true,
}

/*
================
TestShippedTitleOptionsProject
================
*/
func TestShippedTitleOptionsProject(t *testing.T) {
	dir := gamedatatest.TextdataDir(t)
	if _, err := os.Stat(filepath.Join(dir, "titleoptions.txt")); err != nil {
		t.Skip("the generated bundle predates the title option table")
	}
	if err := title.InitTitles(dir); err != nil {
		t.Fatal(err)
	}
	if err := title.InitTitleOptions(dir); err != nil {
		t.Fatal(err)
	}
	source := enterworld.NewTextdataMagicOptions(dir)
	codenames := title.OptionCodenames()
	if len(codenames) == 0 {
		t.Fatal("the shipped titleoptions.txt is absent or empty")
	}
	for _, codename := range codenames {
		if !TitleOptionApplies(codename, source) && !deferredTitleOptions[codename] {
			t.Fatalf("shipped title option %s neither applies in this build nor is a recorded deferral", codename)
		}
	}
	catalogs := Catalogs{Items: itemRefs{}, MagicOptions: source}
	for id := uint32(1); id <= 288; id++ {
		if _, ok := title.OptionOf(id); !ok {
			continue
		}
		c := &domain.Character{Level: pointer(10), Strength: pointer(40), Intellect: pointer(30)}
		c.TitleID = id
		if _, _, err := PlayerStats(c, catalogs); err != nil {
			t.Fatalf("wearing shipped title %d refused the projection: %v", id, err)
		}
	}
}

/*
================
TestWornTitleStatusResistances

The status buckets: stun into bucket 7 alone; the all-set codename
into the option-390 four buckets plus its six flat keeper params.
================
*/
func TestWornTitleStatusResistances(t *testing.T) {
	c, catalogs := titleFixture(t, 9002)
	stats, _, err := PlayerStats(c, catalogs)
	if err != nil {
		t.Fatal(err)
	}
	if stats.StatusResistance[7].Percent != 15 {
		t.Fatalf("stun bucket %v, want 15", stats.StatusResistance[7].Percent)
	}
	c.TitleID = 9003
	stats, _, err = PlayerStats(c, catalogs)
	if err != nil {
		t.Fatal(err)
	}
	for _, bucket := range []int{0, 3, 8, 15} {
		if stats.StatusResistance[bucket].Percent != 8 {
			t.Fatalf("all-set bucket %d %v, want 8", bucket, stats.StatusResistance[bucket].Percent)
		}
	}
	writes := titleOptionWrites(c, catalogs.MagicOptions)
	if len(writes) != 6 {
		t.Fatalf("all-set flat writes %+v, want the six resist params", writes)
	}
	for i, write := range writes {
		if write.Parameter != setResistParamFirst+uint16(i) || write.Source != titleOptionSource || write.Value != 8 {
			t.Fatalf("all-set write %+v", write)
		}
	}
}
