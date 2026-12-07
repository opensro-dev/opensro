package monster

import "testing"

func TestSummonDamageGateAndBothNativeSelectors(t *testing.T) {
	a := []SummonSkill{{HPPercent: 80}, {HPPercent: 60}, {HPPercent: 40}, {HPPercent: 0}}
	i := Instance{Ref: MonsterRef{Codename: "MOB_CH_TIGERWOMAN", MaxHP: 1000}, CurrentHP: 900, DamageSinceSummon: 99}
	if _, ok := SelectSummon(i, a, 0); ok {
		t.Fatal("summoned before 10% damage")
	}
	i.DamageSinceSummon = 100
	for _, c := range []struct {
		hp    uint32
		index int
	}{{900, 0}, {800, 0}, {799, 1}, {600, 1}, {599, 2}, {400, 2}, {399, 3}, {200, 3}, {1, 3}} {
		i.CurrentHP = c.hp
		index, ok := SelectSummon(i, a, 0)
		if !ok || index != c.index {
			t.Fatalf("A hp %d = %d/%v", c.hp, index, ok)
		}
	}
	i.CurrentHP = 0
	if SummonDue(i) {
		t.Fatal("corpse summoned")
	}
	i.CurrentHP = 900
	i.SummonActionUntilMs = 1
	if SummonDue(i) {
		t.Fatal("accepted action summoned twice")
	}
	i.SummonActionUntilMs = 0
	i.Ref.Codename = "MOB_KK_ISYUTARU"
	b := make([]SummonSkill, 7)
	for _, c := range []struct {
		hp     uint32
		lo, hi int
	}{{900, 3, 3}, {799, 0, 4}, {599, 1, 5}, {399, 2, 6}, {1, 2, 6}} {
		i.CurrentHP = c.hp
		for _, roll := range []float64{0, .499999, .5, .99999} {
			want := c.lo
			if uint32(roll*32768)%1000 >= 500 {
				want = c.hi
			}
			index, ok := SelectSummon(i, b, roll)
			if !ok || index != want {
				t.Fatalf("B hp %d roll %f = %d/%v want %d", c.hp, roll, index, ok, want)
			}
		}
	}
}

func TestSummonAFirstAuthoredBandAndMissingBand(t *testing.T) {
	i := Instance{Ref: MonsterRef{Codename: "MOB_EU_KERBEROS", MaxHP: 1000}, CurrentHP: 1, DamageSinceSummon: 100}
	rows := []SummonSkill{{HPPercent: 80}, {HPPercent: 60}, {HPPercent: 40}, {HPPercent: 20}, {HPPercent: 0}, {HPPercent: 20}}
	if index, ok := SelectSummon(i, rows, 0); !ok || index != 3 {
		t.Fatalf("first row per band not preserved: %d/%v", index, ok)
	}
	if _, ok := SelectSummon(i, rows[:3], 0); ok {
		t.Fatal("missing low-health band manufactured a wave")
	}
	i.Ref.Codename = "UNKNOWN"
	if SummonDue(i) {
		t.Fatal("unbound policy guessed")
	}
}

func TestSummonDefaultTacticsNormalChampionAndOriginalFallback(t *testing.T) {
	ref := MonsterRef{Codename: "MOB_CH_MANGNYANG", BodyRadius: 6}
	draws := 0
	random := func() float64 { draws++; return 0 }
	if radius, ok := SummonedSightRange(ref, 0, random); !ok || radius != 121 {
		t.Fatalf("normal sight=%v/%v", radius, ok)
	}
	if radius, ok := SummonedSightRange(ref, 6, random); !ok || radius != 136 {
		t.Fatalf("champion sight=%v/%v", radius, ok)
	}
	if draws != 0 {
		t.Fatal("singleton tactics consumed extra entropy")
	}
	ref.OriginalCodename = ref.Codename
	ref.Codename = "UNPUBLISHED_VARIANT"
	if radius, ok := SummonedSightRange(ref, 6, random); !ok || radius != 136 {
		t.Fatal("original reference fallback lost")
	}
	ref.OriginalCodename = "UNKNOWN"
	if _, ok := SummonedSightRange(ref, 0, random); ok {
		t.Fatal("invented missing native tactics")
	}
}

func TestUniqueSummonPolicyCoversTheRigidKinds(t *testing.T) {
	for _, codename := range []string{"MOB_EU_KERBEROS_L2", "MOB_AM_IVY_L2", "MOB_TQ_BLACKSNAKE_L2", "MOB_TQ_BLACKSNAKE_L3"} {
		if UniqueSummonPolicy(codename) != SummonByHealthBand {
			t.Fatalf("%s policy = %d, want health band", codename, UniqueSummonPolicy(codename))
		}
	}
}

/*
================
TestPharaohGodsSummonByHealthBand

The Pharaoh gods dispatch their authored summon skills on the same
health-band admission as the other uniques: at ten percent batched
damage the wave is due, below it nothing fires, and a temple
look-alike without the gods' policy never fires.
================
*/
func TestPharaohGodsSummonByHealthBand(t *testing.T) {
	for _, codename := range []string{"MOB_SD_HAROERIS", "MOB_SD_SETH"} {
		i := Instance{Ref: MonsterRef{Codename: codename, MaxHP: 1000}, CurrentHP: 900, DamageSinceSummon: 99}
		if SummonDue(i) {
			t.Fatalf("%s summoned before 10%% damage", codename)
		}
		i.DamageSinceSummon = 100
		if !SummonDue(i) {
			t.Fatalf("%s did not summon at 10%% damage", codename)
		}
	}
	other := Instance{Ref: MonsterRef{Codename: "MOB_CH_MANGNYANG", MaxHP: 1000}, CurrentHP: 900, DamageSinceSummon: 100}
	if SummonDue(other) {
		t.Fatal("an ordinary monster summoned on the gods' admission")
	}
}

/*
================
TestTempleSummonPlacesAndLinkedBodies

The named landing places of the two gods (the _RefGameWorldNPC
INS_DEFAULT rows): the _DROP entry always takes the DROP point,
Haroeris's ATTACK08 takes SUMMON2 against his default SUMMON1, and
Seth's ATTACK16 takes SUMMON1 against his by-entry SUMMON1/2/3. Only
a god's own _DROP child is its linked body, standing in mode 2.
================
*/
func TestTempleSummonPlacesAndLinkedBodies(t *testing.T) {
	cases := []struct {
		parent, skill, child string
		index                int
		want                 SummonPlace
	}{
		{"MOB_SD_HAROERIS", "", "MOB_SD_HAROERIS_DROP", 0, SummonPlace{-313, 5, 0}},
		{"MOB_SD_HAROERIS", "MSKILL_SD_HAROERIS_ATTACK08", "MOB_CH_MANGNYANG", 0, SummonPlace{-300, 5, -300}},
		{"MOB_SD_HAROERIS", "MSKILL_SD_HAROERIS_ATTACK10", "MOB_CH_MANGNYANG", 1, SummonPlace{-180, 5, 20}},
		{"MOB_SD_SETH", "", "MOB_SD_SETH_DROP", 2, SummonPlace{0, 25, -460}},
		{"MOB_SD_SETH", "", "MOB_CH_MANGNYANG", 0, SummonPlace{0, 25, -350}},
		{"MOB_SD_SETH", "", "MOB_CH_MANGNYANG", 1, SummonPlace{-200, 25, -400}},
		{"MOB_SD_SETH", "", "MOB_CH_MANGNYANG", 2, SummonPlace{200, 25, -400}},
		{"MOB_SD_SETH", "", "MOB_CH_MANGNYANG", 5, SummonPlace{200, 25, -400}},
		{"MOB_SD_SETH", "MSKILL_SD_SETH_ATTACK16", "MOB_CH_MANGNYANG", 1, SummonPlace{0, 25, -350}},
	}
	for _, c := range cases {
		place, named := TempleSummonPlace(c.parent, c.skill, c.index, c.child)
		if !named || place != c.want {
			t.Fatalf("%s skill %q entry %d child %s = %+v/%v, want %+v", c.parent, c.skill, c.index, c.child, place, named, c.want)
		}
	}
	if _, named := TempleSummonPlace("MOB_CH_TIGERWOMAN", "", 0, "MOB_CH_MANGNYANG"); named {
		t.Fatal("an ordinary summoner named temple places")
	}
	if !LinkedSummonBody("MOB_SD_HAROERIS", "MOB_SD_HAROERIS_DROP") || !LinkedSummonBody("MOB_SD_SETH", "MOB_SD_SETH_DROP") {
		t.Fatal("the gods' own bodies are not linked")
	}
	if LinkedSummonBody("MOB_SD_HAROERIS", "MOB_SD_SETH_DROP") || LinkedSummonBody("MOB_SD_HAROERIS", "MOB_CH_MANGNYANG") {
		t.Fatal("a foreign child linked as a body")
	}
	if LinkedBodyStatus() != 2 {
		t.Fatal("the linked body does not stand in mode 2")
	}
}
