/*
===========================================================================

config.go - the job war data file: schedule, routes, rules, rewards

Package jobwar holds the event's pure rules: no action, simulation or cmd
import. This file owns the operator's strict data file (SRO_JOB_WAR_FILE),
parsed like the EventBot file: one bad field refuses the whole file and the
error names the field. Unknown keys refuse, every number has a range, and a
goods codename the item catalogue does not know refuses. Absent keys take
Defaults(); the file may be as small as one route.

Port-only, not native.

===========================================================================
*/
package jobwar

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"
)

// The ranges a number must stay inside: outside them it is a typo, not a plan.
const (
	minSpeed, maxSpeed          = 10.0, 200.0
	maxRadius                   = 100000.0
	maxSeconds                  = 3600
	maxVictimCooldownS          = 24 * 3600
	maxMinutes                  = 24 * 60
	maxAnnounceEntries          = 16
	maxPct                      = 100
	maxHeaps                    = 300
	maxGoodsQty                 = 1000
	maxLoadsPerRun              = 1000
	maxKillCap                  = 1000
	maxDailyRunCap              = 1000
	maxPartyMinutes             = 24 * 60
	maxReward             int64 = 1_000_000_000
	maxDailyGoldCap       int64 = 1_000_000_000_000
	scheduleClock               = "15:04"
	daysDaily                   = "daily"
	defaultRouteSpeed           = 35.0
	defaultFerryWaitS           = 20
	defaultFerryGraceS          = 60
	defaultArrivalS             = 60
	defaultHunterBaseMin        = 11
	defaultHunterBonusMin       = 14
)

var weekdayNames = map[string]time.Weekday{
	"sun": time.Sunday, "mon": time.Monday, "tue": time.Tuesday, "wed": time.Wednesday,
	"thu": time.Thursday, "fri": time.Friday, "sat": time.Saturday,
}

/*
================
Reward

One payout: gold, job experience and honor points (paid through Activity
Honor, SRO_ACTIVITY_HONOR; with it off only the gold and job experience).
================
*/
type Reward struct {
	Gold, JobExp, Honor int64
}

/*
================
Rewards

The reward table, one row per paying outcome.
================
*/
type Rewards struct {
	HunterBase, HunterBonus, HunterKill, ThiefKill Reward
	ThiefSale                                      ThiefSaleReward
}

/*
================
ThiefSaleReward

The thieves' sale reward (thiefsales.go; owner, 2026-12-01): gold and
honor points per star of the run's goods sold, each capped per character
per run (0: no cap). Native trade rewards and job EXP are untouched.
================
*/
type ThiefSaleReward struct {
	GoldPerStar, HonorPerStar int64
	GoldCap, HonorCap         int64
}

/*
================
RouteConfig

One route's walk and timing. File is the waypoint list, validated by the
route tool at load, not here. Title is the road's name for players
(optional; RouteTitle supplies the default).
================
*/
type RouteConfig struct {
	File, Title                           string
	Speed                                 float64
	FerryWaitS, FerryGraceS, ArrivalS     int
	HunterBaseMinutes, HunterBonusMinutes int
}

/*
================
LoadConfig

The load cycle: how damage becomes goods heaps.
================
*/
type LoadConfig struct {
	DamagePct, GroupWindowS, MinContributionPct, Heaps, HeapsMax, GoodsQty, CooldownS, MaxLoadsPerRun int
	// GoodsLifetimeS is how long a heap the caravan sheds lies on the
	// ground before it despawns (port-only: the event's goods only; every
	// other trade good keeps its native itemdata lifetime).
	GoodsLifetimeS int
	Area           bool
	Goods          []string
}

/*
================
GoodsCatalogue

The item catalogue as the config reads it: whether a codename exists and
its stack cap (0: unknown, not checked). The server passes its own; a
test may pass nil, which accepts every codename.
================
*/
type GoodsCatalogue func(codename string) (maxStack int, ok bool)

/*
================
Slot

One schedule row. At is the offset since local midnight; nil Days is daily.
================
*/
type Slot struct {
	At    time.Duration
	Days  []time.Weekday
	Route string
}

/*
================
Config

The parsed, validated data file.
================
*/
type Config struct {
	Schedule                     []Slot
	AnnounceMinutes              []int
	Radius                       float64
	Routes                       map[string]RouteConfig
	Load                         LoadConfig
	TeleportCooldownS            int
	KillCap, KillVictimCooldownS int
	// SaleWindowMinutes is how long after the arrival a sale of the run's
	// goods still earns; PartyMinutes how long a thief must have stood in
	// the seller's party for its sale to be shared (thiefsales.go).
	SaleWindowMinutes, PartyMinutes int
	DailyGoldCap                    int64
	// DailyRunCap is how many runs a day one character is rewarded in
	// (port-only, owner 2026-11-30: 3); 0 is no cap.
	DailyRunCap int
	Rewards     Rewards
}

/*
================
Defaults

The values an absent key takes. Rewards are zero: the event pays nothing
until the operator says so. Schedule and Routes are empty; a usable file
names at least one route.
================
*/
func Defaults() Config {
	return Config{
		AnnounceMinutes: []int{10, 5, 1},
		Radius:          600,
		Load: LoadConfig{
			DamagePct: 10, GroupWindowS: 30, MinContributionPct: 5, Heaps: 3, HeapsMax: 8,
			GoodsQty: 20, CooldownS: 45, MaxLoadsPerRun: 0, GoodsLifetimeS: 300, Area: true,
			Goods: []string{
				"ITEM_ETC_TRADE_WC_01", "ITEM_ETC_TRADE_WC_02", "ITEM_ETC_TRADE_WC_03",
				"ITEM_ETC_TRADE_WC_04", "ITEM_ETC_TRADE_WC_05", "ITEM_ETC_TRADE_WC_06",
				"ITEM_ETC_TRADE_WC_07",
			},
		},
		TeleportCooldownS: 60,
		KillCap:           5, KillVictimCooldownS: 300,
		SaleWindowMinutes: 60, PartyMinutes: 5,
	}
}

// File shapes: decoded over the defaults so an absent key keeps its value.

type fileReward struct {
	Gold   int64 `json:"gold"`
	JobExp int64 `json:"jobExp"`
	Honor  int64 `json:"honor"`
}

type fileRewards struct {
	HunterBase  fileReward `json:"hunterBase"`
	HunterBonus fileReward `json:"hunterBonus"`
	HunterKill  fileReward `json:"hunterKill"`
	ThiefKill   fileReward `json:"thiefKill"`
	ThiefSale   struct {
		GoldPerStar  int64 `json:"goldPerStar"`
		HonorPerStar int64 `json:"honorPerStar"`
		GoldCap      int64 `json:"goldCap"`
		HonorCap     int64 `json:"honorCap"`
	} `json:"thiefSale"`
}

type fileRoute struct {
	File               string  `json:"file"`
	Title              string  `json:"title"`
	Speed              float64 `json:"speed"`
	FerryWaitS         int     `json:"ferryWaitS"`
	FerryGraceS        int     `json:"ferryGraceS"`
	ArrivalS           int     `json:"arrivalS"`
	HunterBaseMinutes  int     `json:"hunterBaseMinutes"`
	HunterBonusMinutes int     `json:"hunterBonusMinutes"`
}

type fileLoad struct {
	DamagePct          int      `json:"damagePct"`
	GroupWindowS       int      `json:"groupWindowS"`
	MinContributionPct int      `json:"minContributionPct"`
	Heaps              int      `json:"heaps"`
	HeapsMax           int      `json:"heapsMax"`
	GoodsQty           int      `json:"goodsQty"`
	CooldownS          int      `json:"cooldownS"`
	MaxLoadsPerRun     int      `json:"maxLoadsPerRun"`
	GoodsLifetimeS     int      `json:"goodsLifetimeS"`
	Area               bool     `json:"area"`
	Goods              []string `json:"goods"`
}

type fileSlot struct {
	At    string          `json:"at"`
	Days  json.RawMessage `json:"days"`
	Route string          `json:"route"`
}

type fileConfig struct {
	Schedule        []fileSlot                 `json:"schedule"`
	AnnounceMinutes []int                      `json:"announceMinutes"`
	Radius          float64                    `json:"radius"`
	Routes          map[string]json.RawMessage `json:"routes"`
	Load            fileLoad                   `json:"load"`
	Teleport        struct {
		CooldownS int `json:"cooldownS"`
	} `json:"teleport"`
	Kills struct {
		Cap             int `json:"cap"`
		VictimCooldownS int `json:"victimCooldownS"`
	} `json:"kills"`
	ThiefSales struct {
		PartyMinutes      int `json:"partyMinutes"`
		SaleWindowMinutes int `json:"saleWindowMinutes"`
	} `json:"thiefSales"`
	DailyGoldCap int64       `json:"dailyGoldCap"`
	DailyRunCap  int         `json:"dailyRunCap"`
	Rewards      fileRewards `json:"rewards"`
}

/*
================
decodeStrict

Decodes one JSON value into out: unknown keys refuse, and so does
anything after the value.
================
*/
func decodeStrict(data []byte, out any) error {
	dec := json.NewDecoder(bytes.NewReader(data))
	dec.DisallowUnknownFields()
	if err := dec.Decode(out); err != nil {
		return err
	}
	if _, err := dec.Token(); !errors.Is(err, io.EOF) {
		return errors.New("trailing data after the JSON value")
	}
	return nil
}

// inRange refuses a number outside [lo, hi], naming the field.
func inRange(field string, v, lo, hi int) error {
	if v < lo || v > hi {
		return fmt.Errorf("%s = %d, want %d..%d", field, v, lo, hi)
	}
	return nil
}

func inRange64(field string, v, lo, hi int64) error {
	if v < lo || v > hi {
		return fmt.Errorf("%s = %d, want %d..%d", field, v, lo, hi)
	}
	return nil
}

// inRangeFloat also refuses NaN and the infinities.
func inRangeFloat(field string, v, lo, hi float64) error {
	if math.IsNaN(v) || math.IsInf(v, 0) || v < lo || v > hi {
		return fmt.Errorf("%s = %v, want %v..%v", field, v, lo, hi)
	}
	return nil
}

/*
================
ParseConfig

Parses and validates the data file. goods is the item catalogue (each
codename must exist, and goodsQty fit its stack); the caller always
passes the server's, only a test may pass nil, which accepts every
codename.
One bad field refuses the whole file; the error names it.
================
*/
func ParseConfig(data []byte, goods GoodsCatalogue) (Config, error) {
	def := Defaults()
	raw := fileConfig{
		AnnounceMinutes: def.AnnounceMinutes,
		Radius:          def.Radius,
		Load: fileLoad{
			DamagePct: def.Load.DamagePct, GroupWindowS: def.Load.GroupWindowS,
			MinContributionPct: def.Load.MinContributionPct, Heaps: def.Load.Heaps,
			HeapsMax: def.Load.HeapsMax, GoodsQty: def.Load.GoodsQty, CooldownS: def.Load.CooldownS,
			MaxLoadsPerRun: def.Load.MaxLoadsPerRun, GoodsLifetimeS: def.Load.GoodsLifetimeS, Area: def.Load.Area,
			Goods: def.Load.Goods,
		},
	}
	raw.Teleport.CooldownS = def.TeleportCooldownS
	raw.Kills.Cap, raw.Kills.VictimCooldownS = def.KillCap, def.KillVictimCooldownS
	raw.ThiefSales.PartyMinutes, raw.ThiefSales.SaleWindowMinutes = def.PartyMinutes, def.SaleWindowMinutes
	if err := decodeStrict(data, &raw); err != nil {
		return Config{}, fmt.Errorf("jobwar config: %w", err)
	}
	cfg := Config{
		AnnounceMinutes: raw.AnnounceMinutes, Radius: raw.Radius,
		Load: LoadConfig{
			DamagePct: raw.Load.DamagePct, GroupWindowS: raw.Load.GroupWindowS,
			MinContributionPct: raw.Load.MinContributionPct, Heaps: raw.Load.Heaps,
			HeapsMax: raw.Load.HeapsMax, GoodsQty: raw.Load.GoodsQty, CooldownS: raw.Load.CooldownS,
			MaxLoadsPerRun: raw.Load.MaxLoadsPerRun, GoodsLifetimeS: raw.Load.GoodsLifetimeS, Area: raw.Load.Area,
			Goods: raw.Load.Goods,
		},
		TeleportCooldownS: raw.Teleport.CooldownS,
		KillCap:           raw.Kills.Cap, KillVictimCooldownS: raw.Kills.VictimCooldownS,
		SaleWindowMinutes: raw.ThiefSales.SaleWindowMinutes, PartyMinutes: raw.ThiefSales.PartyMinutes,
		DailyGoldCap: raw.DailyGoldCap,
		DailyRunCap:  raw.DailyRunCap,
		Rewards: Rewards{
			HunterBase: Reward(raw.Rewards.HunterBase), HunterBonus: Reward(raw.Rewards.HunterBonus),
			HunterKill: Reward(raw.Rewards.HunterKill), ThiefKill: Reward(raw.Rewards.ThiefKill),
			ThiefSale: ThiefSaleReward{
				GoldPerStar: raw.Rewards.ThiefSale.GoldPerStar, HonorPerStar: raw.Rewards.ThiefSale.HonorPerStar,
				GoldCap: raw.Rewards.ThiefSale.GoldCap, HonorCap: raw.Rewards.ThiefSale.HonorCap,
			},
		},
	}
	if err := parseRoutes(&cfg, raw.Routes); err != nil {
		return Config{}, fmt.Errorf("jobwar config: %w", err)
	}
	if err := parseSchedule(&cfg, raw.Schedule); err != nil {
		return Config{}, fmt.Errorf("jobwar config: %w", err)
	}
	if err := validate(&cfg, goods); err != nil {
		return Config{}, fmt.Errorf("jobwar config: %w", err)
	}
	return cfg, nil
}

/*
================
parseRoutes

Each route decodes over the route defaults, strictly.
================
*/
func parseRoutes(cfg *Config, routes map[string]json.RawMessage) error {
	if len(routes) == 0 {
		return errors.New("routes: at least one route is required")
	}
	cfg.Routes = make(map[string]RouteConfig, len(routes))
	for name, body := range routes {
		route := fileRoute{
			Speed: defaultRouteSpeed, FerryWaitS: defaultFerryWaitS, FerryGraceS: defaultFerryGraceS,
			ArrivalS: defaultArrivalS, HunterBaseMinutes: defaultHunterBaseMin, HunterBonusMinutes: defaultHunterBonusMin,
		}
		if err := decodeStrict(body, &route); err != nil {
			return fmt.Errorf("routes[%q]: %w", name, err)
		}
		title, err := parseRouteTitle(body)
		if err != nil {
			return fmt.Errorf("routes[%q].%w", name, err)
		}
		route.Title = title
		cfg.Routes[name] = RouteConfig(route)
	}
	return nil
}

/*
================
parseSchedule

"at" is HH:MM server-local, "days" is "daily" (or absent) or a list of
three-letter weekdays.
================
*/
func parseSchedule(cfg *Config, slots []fileSlot) error {
	for i, slot := range slots {
		at, err := time.Parse(scheduleClock, slot.At)
		if err != nil {
			return fmt.Errorf("schedule[%d].at = %q, want HH:MM", i, slot.At)
		}
		out := Slot{At: time.Duration(at.Hour())*time.Hour + time.Duration(at.Minute())*time.Minute, Route: slot.Route}
		if _, ok := cfg.Routes[slot.Route]; !ok {
			return fmt.Errorf("schedule[%d].route = %q, not in routes", i, slot.Route)
		}
		days, err := parseDays(slot.Days)
		if err != nil {
			return fmt.Errorf("schedule[%d].days: %w", i, err)
		}
		out.Days = days
		cfg.Schedule = append(cfg.Schedule, out)
	}
	return nil
}

func parseDays(raw json.RawMessage) ([]time.Weekday, error) {
	if len(raw) == 0 {
		return nil, nil
	}
	var word string
	if json.Unmarshal(raw, &word) == nil {
		if word != daysDaily {
			return nil, fmt.Errorf("%q, want \"daily\" or a list of weekdays", word)
		}
		return nil, nil
	}
	var names []string
	if err := json.Unmarshal(raw, &names); err != nil || len(names) == 0 {
		return nil, errors.New("want \"daily\" or a non-empty list of weekdays")
	}
	days := make([]time.Weekday, 0, len(names))
	for _, name := range names {
		day, ok := weekdayNames[strings.ToLower(name)]
		if !ok {
			return nil, fmt.Errorf("unknown weekday %q", name)
		}
		days = append(days, day)
	}
	return days, nil
}

type intCheck struct {
	field  string
	v      int
	lo, hi int
}

/*
================
validate

Every range and cross-field rule, first failure wins.
================
*/
func validate(cfg *Config, goods GoodsCatalogue) error {
	if err := inRangeFloat("radius", cfg.Radius, math.SmallestNonzeroFloat64, maxRadius); err != nil {
		return fmt.Errorf("%w (must be > 0)", err)
	}
	if len(cfg.AnnounceMinutes) > maxAnnounceEntries {
		return fmt.Errorf("announceMinutes has %d entries, want at most %d", len(cfg.AnnounceMinutes), maxAnnounceEntries)
	}
	for i, m := range cfg.AnnounceMinutes {
		if err := inRange(fmt.Sprintf("announceMinutes[%d]", i), m, 1, maxMinutes); err != nil {
			return err
		}
	}
	for name, r := range cfg.Routes {
		if err := validateRoute(name, r); err != nil {
			return err
		}
	}
	l := cfg.Load
	checks := []intCheck{
		{"load.damagePct", l.DamagePct, 1, maxPct}, {"load.groupWindowS", l.GroupWindowS, 1, maxSeconds},
		{"load.minContributionPct", l.MinContributionPct, 0, maxPct}, {"load.heaps", l.Heaps, 1, maxHeaps},
		{"load.heapsMax", l.HeapsMax, l.Heaps, maxHeaps}, {"load.goodsQty", l.GoodsQty, 1, maxGoodsQty},
		{"load.cooldownS", l.CooldownS, 1, maxSeconds}, {"load.maxLoadsPerRun", l.MaxLoadsPerRun, 0, maxLoadsPerRun},
		{"load.goodsLifetimeS", l.GoodsLifetimeS, 1, maxSeconds},
		{"teleport.cooldownS", cfg.TeleportCooldownS, 0, maxSeconds},
		{"kills.cap", cfg.KillCap, 1, maxKillCap}, {"kills.victimCooldownS", cfg.KillVictimCooldownS, 0, maxVictimCooldownS},
		{"thiefSales.saleWindowMinutes", cfg.SaleWindowMinutes, 1, maxMinutes},
		{"thiefSales.partyMinutes", cfg.PartyMinutes, 0, maxPartyMinutes},
	}
	for _, c := range checks {
		if err := inRange(c.field, c.v, c.lo, c.hi); err != nil {
			return err
		}
	}
	if len(l.Goods) == 0 {
		return errors.New("load.goods: at least one codename is required")
	}
	for i, codename := range l.Goods {
		if goods == nil {
			continue
		}
		stack, ok := goods(codename)
		if !ok {
			return fmt.Errorf("load.goods[%d] = %q, not in the item catalogue", i, codename)
		}
		// A heap is one ground stack: it can never hold more than the
		// good's stack cap (the native pickup fills one slot with it).
		if stack > 0 && l.GoodsQty > stack {
			return fmt.Errorf("load.goodsQty = %d, above the stack of %d of load.goods[%d] = %q", l.GoodsQty, stack, i, codename)
		}
	}
	if err := inRange64("dailyGoldCap", cfg.DailyGoldCap, 0, maxDailyGoldCap); err != nil {
		return err
	}
	if err := inRange("dailyRunCap", cfg.DailyRunCap, 0, maxDailyRunCap); err != nil {
		return err
	}
	return validateRewards(cfg.Rewards)
}

func validateRoute(name string, r RouteConfig) error {
	p := fmt.Sprintf("routes[%q].", name)
	if r.File == "" {
		return fmt.Errorf("%sfile is required", p)
	}
	if err := inRangeFloat(p+"speed", r.Speed, minSpeed, maxSpeed); err != nil {
		return err
	}
	checks := []intCheck{
		{"ferryWaitS", r.FerryWaitS, 0, maxSeconds}, {"ferryGraceS", r.FerryGraceS, 0, maxSeconds},
		{"arrivalS", r.ArrivalS, 0, maxSeconds}, {"hunterBaseMinutes", r.HunterBaseMinutes, 1, maxMinutes},
		{"hunterBonusMinutes", r.HunterBonusMinutes, 1, maxMinutes},
	}
	for _, c := range checks {
		if err := inRange(p+c.field, c.v, c.lo, c.hi); err != nil {
			return err
		}
	}
	if r.HunterBonusMinutes < r.HunterBaseMinutes {
		return fmt.Errorf("%shunterBonusMinutes = %d, must be >= hunterBaseMinutes (%d)", p, r.HunterBonusMinutes, r.HunterBaseMinutes)
	}
	return nil
}

func validateRewards(r Rewards) error {
	rows := []struct {
		name string
		r    Reward
	}{
		{"hunterBase", r.HunterBase}, {"hunterBonus", r.HunterBonus}, {"hunterKill", r.HunterKill},
		{"thiefKill", r.ThiefKill},
	}
	for _, row := range rows {
		fields := []struct {
			name string
			v    int64
		}{{"gold", row.r.Gold}, {"jobExp", row.r.JobExp}, {"honor", row.r.Honor}}
		for _, f := range fields {
			if err := inRange64("rewards."+row.name+"."+f.name, f.v, 0, maxReward); err != nil {
				return err
			}
		}
	}
	sale := []struct {
		name string
		v    int64
	}{
		{"goldPerStar", r.ThiefSale.GoldPerStar}, {"honorPerStar", r.ThiefSale.HonorPerStar},
		{"goldCap", r.ThiefSale.GoldCap}, {"honorCap", r.ThiefSale.HonorCap},
	}
	for _, f := range sale {
		if err := inRange64("rewards.thiefSale."+f.name, f.v, 0, maxReward); err != nil {
			return err
		}
	}
	return nil
}

/*
================
parseRouteTitle

A route's optional "title", trimmed. Absent is "" (RouteTitle supplies
the default); present, it must hold more than blanks: a title players
would read as nothing is a typo, not a plan.
================
*/
func parseRouteTitle(body json.RawMessage) (string, error) {
	var probe struct {
		Title *string `json:"title"`
	}
	if err := json.Unmarshal(body, &probe); err != nil {
		return "", err
	}
	if probe.Title == nil {
		return "", nil
	}
	title := strings.TrimSpace(*probe.Title)
	if title == "" {
		return "", errors.New("title is blank; leave it out for the default")
	}
	return title, nil
}

/*
================
RouteTitle

The road's name as players read it: the route's title, or the route key
name with its dashes turned into spaces and each word capitalised
("donwhang-hotan" reads "Donwhang Hotan").
================
*/
func RouteTitle(name string, rc RouteConfig) string {
	if rc.Title != "" {
		return rc.Title
	}
	words := strings.Fields(strings.ReplaceAll(name, "-", " "))
	for i, w := range words {
		first, size := utf8.DecodeRuneInString(w)
		words[i] = string(unicode.ToUpper(first)) + w[size:]
	}
	return strings.Join(words, " ")
}
