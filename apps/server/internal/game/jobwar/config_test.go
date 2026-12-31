/*
===========================================================================

config_test.go - the job war data file: strict parse, defaults, refusals

===========================================================================
*/
package jobwar

import (
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
	"time"
)

func knownWC(codename string) (int, bool) {
	return 40, strings.HasPrefix(codename, "ITEM_ETC_TRADE_WC_")
}

const oneRoute = `"routes": {"r": {"file": "routes/r.json"}}`

func TestParseConfigExample(t *testing.T) {
	raw, err := os.ReadFile("testdata/jobwar.json")
	if err != nil {
		t.Fatal(err)
	}
	cfg, err := ParseConfig(raw, knownWC)
	if err != nil {
		t.Fatal(err)
	}
	if cfg.Routes["donwhang-hotan"].HunterBaseMinutes != 11 || cfg.Routes["donwhang-hotan"].Title != "Donwhang to Hotan" || cfg.Radius != 600 || cfg.PartyMinutes != 5 {
		t.Fatalf("example values: %+v", cfg)
	}
	if len(cfg.Schedule) != 2 || cfg.Schedule[0].At != 20*time.Hour || cfg.Schedule[0].Days != nil {
		t.Fatalf("daily slot: %+v", cfg.Schedule)
	}
	if want := []time.Weekday{time.Saturday, time.Sunday}; !reflect.DeepEqual(cfg.Schedule[1].Days, want) ||
		cfg.Schedule[1].At != 21*time.Hour+30*time.Minute {
		t.Fatalf("weekend slot: %+v", cfg.Schedule[1])
	}
	wantSale := ThiefSaleReward{GoldPerStar: 12_000_000, HonorPerStar: 2, GoldCap: 160_000_000, HonorCap: 20}
	if cfg.Rewards.ThiefSale != wantSale || cfg.SaleWindowMinutes != 60 || cfg.DailyGoldCap != 5000000 {
		t.Fatalf("rewards: %+v", cfg.Rewards)
	}
}

func TestParseConfigRefusesWholeFile(t *testing.T) {
	cases := []struct{ name, body, field string }{
		{"unknown goods", `{` + oneRoute + `,"load":{"goods":["NOPE"]}}`, "load.goods"},
		{"unknown key", `{` + oneRoute + `,"bogus":1}`, "bogus"},
		{"unknown nested key", `{` + oneRoute + `,"kills":{"capp":1}}`, "capp"},
		{"bonus below base", `{"routes":{"r":{"file":"f","hunterBaseMinutes":14,"hunterBonusMinutes":11}}}`, "hunterBonusMinutes"},
		{"radius zero", `{` + oneRoute + `,"radius":0}`, "radius"},
		{"no route", `{}`, "routes"},
		{"route without file", `{"routes":{"r":{}}}`, "file"},
		{"empty title", `{"routes":{"r":{"file":"f","title":""}}}`, "title"},
		{"blank title", `{"routes":{"r":{"file":"f","title":"  \t "}}}`, "title"},
		{"speed low", `{"routes":{"r":{"file":"f","speed":9}}}`, "speed"},
		{"speed high", `{"routes":{"r":{"file":"f","speed":201}}}`, "speed"},
		{"int range", `{` + oneRoute + `,"kills":{"cap":0}}`, "kills.cap"},
		{"negative reward", `{` + oneRoute + `,"rewards":{"thiefKill":{"gold":-1}}}`, "rewards.thiefKill.gold"},
		{"negative daily run cap", `{` + oneRoute + `,"dailyRunCap":-1}`, "dailyRunCap"},
		{"slot unknown route", `{` + oneRoute + `,"schedule":[{"at":"20:00","days":"daily","route":"zz"}]}`, "schedule[0].route"},
		{"slot bad time", `{` + oneRoute + `,"schedule":[{"at":"25:00","days":"daily","route":"r"}]}`, "schedule[0].at"},
		{"slot bad day", `{` + oneRoute + `,"schedule":[{"at":"20:00","days":["funday"],"route":"r"}]}`, "schedule[0].days"},
		{"slot bad days type", `{` + oneRoute + `,"schedule":[{"at":"20:00","days":"weekly","route":"r"}]}`, "schedule[0].days"},
		{"announce range", `{` + oneRoute + `,"announceMinutes":[0]}`, "announceMinutes"},
		{"heap past its stack", `{` + oneRoute + `,"load":{"goodsQty":41}}`, "load.goodsQty"},
		{"too many heaps", `{` + oneRoute + `,"load":{"heaps":301,"heapsMax":301}}`, "load.heaps"},
		{"no goods lifetime", `{` + oneRoute + `,"load":{"goodsLifetimeS":0}}`, "load.goodsLifetimeS"},
		{"trailing data", `{` + oneRoute + `} {}`, "trailing"},
	}
	for _, c := range cases {
		_, err := ParseConfig([]byte(c.body), knownWC)
		if err == nil {
			t.Errorf("%s: accepted", c.name)
		} else if !strings.Contains(err.Error(), c.field) {
			t.Errorf("%s: error %q does not name %q", c.name, err, c.field)
		}
	}
}

func TestParseConfigDefaults(t *testing.T) {
	cfg, err := ParseConfig([]byte(`{`+oneRoute+`}`), knownWC)
	if err != nil {
		t.Fatal(err)
	}
	want := Defaults()
	want.Routes = map[string]RouteConfig{"r": {
		File: "routes/r.json", Speed: 35, FerryWaitS: 20, FerryGraceS: 60, ArrivalS: 60,
		HunterBaseMinutes: 11, HunterBonusMinutes: 14,
	}}
	if !reflect.DeepEqual(cfg, want) {
		t.Fatalf("got  %+v\nwant %+v", cfg, want)
	}
	d := Defaults()
	if d.Radius != 600 || d.KillCap != 5 || d.KillVictimCooldownS != 300 || d.PartyMinutes != 5 ||
		d.SaleWindowMinutes != 60 || d.TeleportCooldownS != 60 || d.Load.DamagePct != 10 || d.Load.Heaps != 3 ||
		d.Load.HeapsMax != 8 || d.Load.GoodsQty != 20 || d.Load.CooldownS != 45 || d.Load.GoodsLifetimeS != 300 ||
		!d.Load.Area || d.Rewards != (Rewards{}) {
		t.Fatalf("defaults drifted: %+v", d)
	}
	if _, ok := knownWC(d.Load.Goods[0]); !ok || len(d.Load.Goods) != 7 {
		t.Fatalf("default goods: %v", d.Load.Goods)
	}
}

/*
================
TestRouteTitle

A route's "title" is what players read, trimmed; without one, the route
key with its dashes turned into spaces, each word capitalised.
================
*/
func TestRouteTitle(t *testing.T) {
	cfg, err := ParseConfig([]byte(`{"routes": {"donwhang-hotan": {"file": "routes/a.json", "title": "  Donwhang to Hotan "},
		"jangan-west-gate": {"file": "routes/b.json"}}}`), knownWC)
	if err != nil {
		t.Fatal(err)
	}
	if got := RouteTitle("donwhang-hotan", cfg.Routes["donwhang-hotan"]); got != "Donwhang to Hotan" {
		t.Fatalf("titled route = %q", got)
	}
	if got := RouteTitle("jangan-west-gate", cfg.Routes["jangan-west-gate"]); got != "Jangan West Gate" {
		t.Fatalf("untitled route = %q, want the key title-cased", got)
	}
}

/*
================
TestParseConfigDailyRunCap

dailyRunCap is read as given; left out, it is 0 (no cap).
================
*/
func TestParseConfigDailyRunCap(t *testing.T) {
	cfg, err := ParseConfig([]byte(`{`+oneRoute+`,"dailyRunCap":3}`), knownWC)
	if err != nil {
		t.Fatal(err)
	}
	if cfg.DailyRunCap != 3 {
		t.Fatalf("dailyRunCap = %d, want 3", cfg.DailyRunCap)
	}
	cfg, err = ParseConfig([]byte(`{`+oneRoute+`}`), knownWC)
	if err != nil {
		t.Fatal(err)
	}
	if cfg.DailyRunCap != 0 {
		t.Fatalf("default dailyRunCap = %d, want 0", cfg.DailyRunCap)
	}
}

/*
================
TestShippedConfigIsTheOwners

The shipped data file (config/jobwar/jobwar.json, the one SRO_JOB_WAR
on loads with no SRO_JOB_WAR_FILE) runs Donwhang to Hotan every day at
14:00 and 20:00 (owner, 2026-12-10; v1 shipped none, 2026-11-30) and
carries the owner's
rewards and caps (job EXP doubled and a 30 s arrival, owner
2026-11-30) and its loads.
================
*/
func TestShippedConfigIsTheOwners(t *testing.T) {
	raw, err := os.ReadFile(filepath.Join("..", "..", "..", "config", "jobwar", "jobwar.json"))
	if err != nil {
		t.Fatal(err)
	}
	cfg, err := ParseConfig(raw, knownWC)
	if err != nil {
		t.Fatal(err)
	}
	wantAt := []time.Duration{14 * time.Hour, 20 * time.Hour}
	if len(cfg.Schedule) != len(wantAt) {
		t.Fatalf("schedule = %+v, want daily runs at 14:00 and 20:00", cfg.Schedule)
	}
	for i, slot := range cfg.Schedule {
		if slot.At != wantAt[i] || len(slot.Days) != 0 || slot.Route != "donwhang-hotan" {
			t.Fatalf("slot %d = %+v, want daily donwhang-hotan at %v", i, slot, wantAt[i])
		}
	}
	// A load is two full transports (owner, 2026-12-01): 234 heaps of 40,
	// 9,360 goods, at most 3 loads a run, 90 s immune after each, its goods
	// on the ground 5 minutes.
	l := cfg.Load
	if l.Heaps != 234 || l.HeapsMax != 234 || l.GoodsQty != 40 || l.Heaps*l.GoodsQty != 9360 ||
		l.MaxLoadsPerRun != 3 || l.CooldownS != 90 || l.GoodsLifetimeS != 300 {
		t.Fatalf("load = %+v", l)
	}
	if cfg.KillCap != 10 || cfg.DailyRunCap != 3 {
		t.Fatalf("kill cap %d, daily run cap %d; want 10 and 3", cfg.KillCap, cfg.DailyRunCap)
	}
	want := Rewards{
		HunterBase:  Reward{Gold: 100_000_000, JobExp: 4000, Honor: 10},
		HunterBonus: Reward{JobExp: 2000},
		HunterKill:  Reward{Gold: 10_000_000},
		ThiefKill:   Reward{Gold: 10_000_000},
		ThiefSale:   ThiefSaleReward{GoldPerStar: 12_000_000, HonorPerStar: 1, GoldCap: 160_000_000, HonorCap: 10},
	}
	if cfg.Rewards != want {
		t.Fatalf("rewards = %+v, want %+v", cfg.Rewards, want)
	}
	// The Behemoth leaves 30 s after its arrival (owner, 2026-11-30).
	if got := cfg.Routes["donwhang-hotan"].ArrivalS; got != 30 {
		t.Fatalf("arrivalS = %d, want 30", got)
	}
}
