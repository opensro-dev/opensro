/*
===========================================================================

responses.go - the public read API's response shapes

These structs are the contract the community site reads (opensro-web
docs/COMMUNITY.md, section P). The handlers encode exactly these types and
GET /public/v1/schema publishes a JSON Schema generated from them
(schema.go), so the site validates against the shapes the server sends and
nothing is copied by hand. A breaking change bumps SchemaVersion.

Port-only, not native: the original has no public read API.

===========================================================================
*/
package publicstats

// SchemaVersion moves when a response shape changes incompatibly. 2: a
// unique no longer carries its respawn delay or return window. 3: a
// character row's notice fields (breakNotice, plusFailNotice) are sent
// only while their shard announcement flag is on (#4305).
const SchemaVersion = 3

// LastKill is a unique's most recent recorded kill. Build is the version
// that fell, "STR" or "INT", and absent for the normal unique.
type LastKill struct {
	At     string `json:"at"`
	Killer string `json:"killer"`
	Guild  string `json:"guild,omitempty"`
	Build  string `json:"build,omitempty"`
}

// Unique is one P1 row. When a unique returns is a secret (owner,
// 2026-10-11): the row says only whether it is up, since when, and who
// killed it last, never its nest's respawn delay.
type Unique struct {
	RefObjID  uint32    `json:"refObjId"`
	Name      string    `json:"name"`
	Level     uint8     `json:"level"`
	RegionID  uint16    `json:"regionId"`
	Alive     bool      `json:"alive"`
	SpawnedAt *string   `json:"spawnedAt"`
	LastKill  *LastKill `json:"lastKill"`
	// Copies lists every living copy, oldest first: a Ch'in Tomb Sarin
	// general stands on its Floor 3 nest and in the Floor 6 South stage
	// at once. SpawnedAt and RegionID are the oldest copy's.
	Copies []UniqueCopy `json:"copies"`
	// Versions is the STR and the INT copy while the unique last spawned
	// as that pair, each alive or dead for itself; absent for a normal one.
	Versions []UniqueVersion `json:"versions,omitempty"`
}

// UniqueVersion is one half of a pair in a P1 row. LastKill is the kill that
// ended this copy, null while it lives or when nobody killed it.
type UniqueVersion struct {
	Build    string    `json:"build"`
	Alive    bool      `json:"alive"`
	LastKill *LastKill `json:"lastKill"`
}

// UniqueCopy is one living copy of a unique in a P1 row.
type UniqueCopy struct {
	RegionID  uint16 `json:"regionId"`
	SpawnedAt string `json:"spawnedAt"`
}

// UniquesResponse is P1 GET /public/v1/uniques.
type UniquesResponse struct {
	ServerTime string   `json:"serverTime"`
	Uniques    []Unique `json:"uniques"`
}

// Kill is one P2 row, newest first. RefObjID is the normal unique's; Name
// says which version fell ("Tiger Girl (STR)").
type Kill struct {
	At       string `json:"at"`
	RefObjID uint32 `json:"refObjId"`
	Name     string `json:"name"`
	Killer   string `json:"killer"`
	Guild    string `json:"guild,omitempty"`
}

// KillsResponse is P2 GET /public/v1/uniques/kills.
type KillsResponse struct {
	Kills []Kill `json:"kills"`
}

// LeaderboardRow is one P3 row.
type LeaderboardRow struct {
	Rank     int            `json:"rank"`
	Name     string         `json:"name"`
	Guild    string         `json:"guild,omitempty"`
	Level    int64          `json:"level"`
	Race     string         `json:"race"`
	Kills    int            `json:"kills"`
	ByUnique map[string]int `json:"byUnique"`
}

// LeaderboardResponse is P3 GET /public/v1/leaderboards/uniques.
type LeaderboardResponse struct {
	Period string           `json:"period"`
	Rows   []LeaderboardRow `json:"rows"`
}

// SealBoardRow is one weekly seal board row: a job alias and the week's
// Star, Moon and Sun drops counted for it. Aliases only (#1641): no
// character name and no character id ever reach this shape.
type SealBoardRow struct {
	Rank  int    `json:"rank"`
	Alias string `json:"alias"`
	Sun   int64  `json:"sun"`
	Moon  int64  `json:"moon"`
	Star  int64  `json:"star"`
}

// SealBoardResponse is GET /public/v1/leaderboards/seals: the week's
// seal drops by job alias, Sun first. The week opens Monday 00:00 UTC;
// CountingSince is when this week's counting began (a mid-week enable
// counts from then, never backfilled), so a partial week reads as one.
type SealBoardResponse struct {
	WeekStart     string         `json:"weekStart"`
	WeekEnd       string         `json:"weekEnd"`
	CountingSince string         `json:"countingSince"`
	GeneratedAt   string         `json:"generatedAt"`
	Rows          []SealBoardRow `json:"rows"`
}

// JobHonorRow is one job honor board row (#3530): the job alias, never
// the character name; its job; its points over the window; the tier it
// holds now and the tier the next change gives it ("tonight").
type JobHonorRow struct {
	Rank    int    `json:"rank"`
	Alias   string `json:"alias"`
	Job     string `json:"job"`
	Points  int64  `json:"points"`
	Tier    string `json:"tier"`
	Tonight string `json:"tonight"`
}

// JobHonorResponse is GET /public/v1/leaderboards/job-honor. NextChange
// is the next tier change (05:00 UTC); PeriodEnd, for the previous
// period, is the change that snapshot was ranked at.
type JobHonorResponse struct {
	Job         string        `json:"job"`
	Period      string        `json:"period"`
	GeneratedAt string        `json:"generatedAt"`
	NextChange  string        `json:"nextChange"`
	PeriodEnd   string        `json:"periodEnd,omitempty"`
	DailyCap    int           `json:"dailyCap"`
	WindowDays  int           `json:"windowDays"`
	Rows        []JobHonorRow `json:"rows"`
}

// PvpBoardRow is one character on the PvP Kings board.
type PvpBoardRow struct {
	Rank   int    `json:"rank"`
	Name   string `json:"name"`
	Level  int64  `json:"level"`
	Rating int    `json:"rating"`
	Wins   int    `json:"wins"`
	Losses int    `json:"losses"`
}

// PvpBoardResponse is GET /public/v1/leaderboards/pvp: one page (from
// 0) of one mode's board, Elo down.
type PvpBoardResponse struct {
	Mode        string        `json:"mode"`
	Page        int           `json:"page"`
	PageSize    int           `json:"pageSize"`
	Pages       int           `json:"pages"`
	Total       int           `json:"total"`
	GeneratedAt string        `json:"generatedAt"`
	Rows        []PvpBoardRow `json:"rows"`
}

// LevelFirst is one P4 level milestone.
type LevelFirst struct {
	Level uint8  `json:"level"`
	Name  string `json:"name"`
	At    string `json:"at"`
}

// UniqueFirst is one P4 first kill of a unique.
type UniqueFirst struct {
	RefObjID uint32 `json:"refObjId"`
	Name     string `json:"name"`
	Killer   string `json:"killer"`
	At       string `json:"at"`
}

// FirstsResponse is P4 GET /public/v1/firsts.
type FirstsResponse struct {
	Levels  []LevelFirst  `json:"levels"`
	Uniques []UniqueFirst `json:"uniques"`
	Shard   string        `json:"shard"`
}

// CharacterSummary is one P5 search row.
type CharacterSummary struct {
	Name  string `json:"name"`
	Level int64  `json:"level"`
	Race  string `json:"race"`
	Guild string `json:"guild,omitempty"`
}

// OwnCharacter is one of an account's characters with its privacy flag
// and its item-break notice opt-in (#1738).
type OwnCharacter struct {
	Name       string `json:"name"`
	Level      int64  `json:"level"`
	Race       string `json:"race"`
	Hidden     bool   `json:"hidden"`
	GearHidden bool   `json:"gearHidden"`
	// The two notice choices are sent only while their shard flag is
	// on (#4305): a nil pointer leaves the field out of the row, and
	// the account page hides a switch whose field is absent. Wiring
	// keeps each setter nil while its flag is off, and ownCharacters
	// sends the field on exactly that condition.
	BreakNotice *bool `json:"breakNotice,omitempty"`
	// PlusFailNotice is the failed-reinforcement announcement choice in
	// its positive sense (#3682): true means the character's failed
	// high-plus attempts are announced (the stored field is the
	// opt-out, so the account page shows the plain state).
	PlusFailNotice *bool `json:"plusFailNotice,omitempty"`
}

// DeletingCharacter is one of an account's characters waiting for its
// deletion. It still holds a character slot, so the account page names it.
type DeletingCharacter struct {
	Name  string `json:"name"`
	Level int64  `json:"level"`
	Race  string `json:"race"`
	// RemovedAt is the RFC 3339 instant the wait ends; left out when the
	// record's reservation time cannot be read.
	RemovedAt string `json:"removedAt,omitempty"`
}

// OwnCharactersResponse is the website's authenticated
// GET /v1/accounts/{id}/characters (privacy.go): every live character of
// the account, hidden ones included, so /account can show each switch, and
// apart from them those waiting for their deletion.
type OwnCharactersResponse struct {
	Characters []OwnCharacter      `json:"characters"`
	Deleting   []DeletingCharacter `json:"deleting,omitempty"`
}

// ContributorTitleResponse is the website's authenticated
// GET /v1/accounts/{id}/contributor-title (privacy.go): whether the
// signed-in account carries its Contributor title and whether it hides
// it. The member's other accounts are never listed. Port-only, not
// native (#135).
type ContributorTitleResponse struct {
	Carries bool `json:"carries"`
	Hidden  bool `json:"hidden"`
}

// OwnTradeItem is one item stack a trade moved: its reference and count.
type OwnTradeItem struct {
	RefObjID uint32 `json:"refObjId"`
	Quantity uint16 `json:"quantity"`
}

// OwnTrade is one trade of the account as the named character saw it
// (trades.go): the gold it paid and received, the network commission it
// paid, and the stacks it gave and received. A hidden counterparty reads as
// "(hidden)" in otherName.
type OwnTrade struct {
	AtMs          int64          `json:"atMs"`
	Character     string         `json:"character"`
	Kind          string         `json:"kind"`
	OtherName     string         `json:"otherName"`
	GoldPaid      uint64         `json:"goldPaid"`
	GoldReceived  uint64         `json:"goldReceived"`
	Commission    uint64         `json:"commission"`
	ItemsGiven    []OwnTradeItem `json:"itemsGiven"`
	ItemsReceived []OwnTradeItem `json:"itemsReceived"`
}

// OwnTradesResponse is the website's authenticated
// GET /v1/accounts/{id}/trades (trades.go): one page, newest first. next is
// the cursor that asks for the page after it, or null on the last page.
type OwnTradesResponse struct {
	Trades []OwnTrade `json:"trades"`
	Next   *string    `json:"next"`
}

// CharactersResponse is P5 GET /public/v1/characters.
type CharactersResponse struct {
	Characters []CharacterSummary `json:"characters"`
}

// Guild is a profile's guild and the character's place in it.
type Guild struct {
	Name string `json:"name"`
	Rank string `json:"rank"`
}

// Mastery is one learned mastery.
type Mastery struct {
	RefID uint32 `json:"refId"`
	Level int64  `json:"level"`
}

// Stats are a profile's base numbers.
type Stats struct {
	Str int64 `json:"str"`
	Int int64 `json:"int"`
	HP  int64 `json:"hp"`
	MP  int64 `json:"mp"`
}

// WornItem is one equipment or avatar socket, with what the in-game item
// tooltip prints from the item itself (CIFItemTooltip, 78C5B0 -> 78BD00 ->
// 555720): the reference's ranges come from the catalogue, the roll from
// here.
type WornItem struct {
	Slot      int64  `json:"slot"`
	RefItemID uint32 `json:"refItemId"`
	Plus      int64  `json:"plus,omitempty"`
	// Variance is the item's packed white-stat roll as a decimal u64 (five
	// bits a stat, 0..31, in the order of its equipment family), as the
	// CSOItem wire carries it; absent for an item without one.
	Variance string `json:"variance,omitempty"`
	// Durability is a worn item's current durability, present even at 0 (a
	// broken item, which the tooltip prints as 0/max in red); absent on an
	// avatar socket and on an item whose reference has no durability
	// (ammunition, accessories), which can never be broken.
	Durability *int64 `json:"durability,omitempty"`
	// MagicOptions are the item's blue stats in the item's own order, each
	// the encoded u64 the CSOItem wire carries (low u16 the magicoption.txt
	// param id, high u32 the value; domain.InventoryRow) as a decimal
	// string, so the client's own tooltip code reads them unchanged.
	MagicOptions []string `json:"magicOptions,omitempty"`
}

// Look is what the 3D viewer (V1) needs to draw the character.
type Look struct {
	BodyRefObjID uint32     `json:"bodyRefObjId"`
	BodyCodename string     `json:"bodyCodename"`
	Worn         []WornItem `json:"worn"`
	Avatar       []WornItem `json:"avatar"`
}

// Profile is P6 GET /public/v1/characters/{name}.
type Profile struct {
	Name      string    `json:"name"`
	Race      string    `json:"race"`
	Gender    string    `json:"gender"`
	Level     int64     `json:"level"`
	Guild     *Guild    `json:"guild"`
	Job       string    `json:"job"`
	JobLevel  uint8     `json:"jobLevel"`
	Masteries []Mastery `json:"masteries"`
	Stats     Stats     `json:"stats"`
	Look      Look      `json:"look"`
	// GearHidden is the player's "hide my gear" choice: look keeps the
	// items, plus and sockets (the 3D view draws them, and the game shows
	// +N glows to anyone nearby) but no rolls, blue stats or durability.
	// The +N therefore stays public, here and in the rankings' gear plus.
	GearHidden  bool    `json:"gearHidden,omitempty"`
	UniqueKills int     `json:"uniqueKills"`
	LastLogin   *string `json:"lastLogin"`
	Online      bool    `json:"online"`
}

// Rule is one port-only switch and its live value.
type Rule struct {
	Flag   string `json:"flag"`
	On     bool   `json:"on"`
	Native string `json:"native"`
	Now    string `json:"now"`
	Why    string `json:"why"`
}

// Deviation is a deliberate difference that has no switch.
type Deviation struct {
	Title  string `json:"title"`
	Native string `json:"native"`
	Now    string `json:"now"`
}

// StatusTick is the last five minutes of simulation ticks: the median
// and 99th percentile durations and the percent over the tick interval.
type StatusTick struct {
	P50Ms       float64 `json:"p50Ms"`
	P99Ms       float64 `json:"p99Ms"`
	SlowPercent float64 `json:"slowPercent"`
}

// StatusPoint is one closed hour: its peak online and tick p99.
type StatusPoint struct {
	At     string  `json:"at"`
	Online int     `json:"online"`
	P99Ms  float64 `json:"p99Ms"`
}

// StatusResponse is P7 GET /public/v1/status. History holds up to 48
// hourly points, oldest first, since the GameWorld started.
type StatusResponse struct {
	Up            bool          `json:"up"`
	Online        int           `json:"online"`
	UptimeSeconds int64         `json:"uptimeSeconds"`
	Tick          StatusTick    `json:"tick"`
	History       []StatusPoint `json:"history"`
	// MasteryTotalOverride is the shard's total mastery allowance when a
	// beta setting replaces the native rule (CH 300, EU min(2 x level,
	// 240)); omitted when native. It is the value the client receives.
	MasteryTotalOverride int `json:"masteryTotalOverride,omitempty"`
	// People and UniquePlayers7d are the player census's counts:
	// people online now and unique people over the last 7 days, the
	// same clustering the operator census reads (console#9 part 4,
	// opensro-web#78). Null while the connection journal is off
	// (SRO_CONNECTION_JOURNAL), so a counted zero still prints;
	// callers show people while they are numbers and sessions
	// otherwise - the two never mix in one figure.
	People          *int `json:"people"`
	UniquePlayers7d *int `json:"uniquePlayers7d"`
}

// The schedule's event kinds (sro-gameworld's public_schedule.go publishes
// them; opensro-web labels each one).
const (
	ScheduleKindMaintenance = "maintenance"
	ScheduleKindFlagWar     = "capture-the-flag"
	// ScheduleKindFlagWarSignup is the ten-minute sign-up before a match.
	ScheduleKindFlagWarSignup = "capture-the-flag-registration"
	ScheduleKindHalloween     = "halloween"
	// ScheduleKindEventBot is one scheduled EventBot chat event
	// (sro-gameworld's event host publishes its data file's rows,
	// port-only #3533).
	ScheduleKindEventBot = "event-bot"
	// ScheduleKindChristmas is the Christmas event's window (any
	// SRO_CHRISTMAS_EVENT_MODE that runs the winter event).
	ScheduleKindChristmas = "christmas"
	// ScheduleKindStyriaClash is a Styria Clash match, or the open
	// queue (no end) while SRO_STYRIA_CLASH_SCHEDULE=queue;
	// ScheduleKindStyriaClashSignup the daily sign-up before a match.
	ScheduleKindStyriaClash       = "styria-clash"
	ScheduleKindStyriaClashSignup = "styria-clash-registration"
	// ScheduleKindBattleArenaSignup is one Battle Arena sign-up window
	// (its title names the mode and the rules); the match follows its
	// close.
	ScheduleKindBattleArenaSignup = "battle-arena-registration"
	ScheduleKindCaravan           = "job-war"
)

// ScheduleEvent is one event the server runs. Kind is one of the
// ScheduleKind constants, or "fortress" (the war) or
// "fortress-registration"; EndsAt is null for maintenance or a departure.
type ScheduleEvent struct {
	Hourly   bool    `json:"hourly,omitempty"`
	Kind     string  `json:"kind"`
	Title    string  `json:"title"`
	StartsAt string  `json:"startsAt"`
	EndsAt   *string `json:"endsAt"`
	Running  bool    `json:"running"`
}

// ScheduleResponse is P8 GET /public/v1/schedule.
type ScheduleResponse struct {
	Activity   map[string]int  `json:"activity,omitempty" doc:"Current registration counts by event and queue, when available."`
	ServerTime string          `json:"serverTime"`
	Events     []ScheduleEvent `json:"events"`
}

// FortressRow is one fortress on P11 GET /public/v1/fortresses.
type FortressRow struct {
	Fortress string  `json:"fortress" doc:"The fortress by town in lower case (\"jangan\"), as GuildRow.fortress."`
	Owner    *string `json:"owner" doc:"The occupying guild's name; null while unclaimed."`
	TaxRate  int     `json:"taxRate" doc:"The tax rate the owner set, in percent (-20 to 20)."`
}

// FortressWindow is one fortress period: the one running now, else the next.
type FortressWindow struct {
	StartsAt string  `json:"startsAt"`
	EndsAt   *string `json:"endsAt"`
	Running  bool    `json:"running"`
}

// FortressesResponse is P11 GET /public/v1/fortresses. The war state is
// shard-wide: every fortress registers and fights in the same windows.
type FortressesResponse struct {
	ServerTime   string          `json:"serverTime"`
	State        string          `json:"state" doc:"\"war\", \"registration\" or \"peace\"."`
	Registration *FortressWindow `json:"registration" doc:"Guild registration for the war: running now, else the next; null when none is scheduled."`
	War          *FortressWindow `json:"war" doc:"The fortress war: running now, else the next; null when none is scheduled."`
	Fortresses   []FortressRow   `json:"fortresses"`
}

// ChatLine is one public chat line. Kind is "chat" (ordinary beta chat,
// shard-wide), "global" (the Global Chatting item) or "notice" (an
// operator announcement, Character null). Gameplay announcements are
// not chat: they come from /public/v1/events. Profile is false when the
// character hid their profile: the site shows the name without a link.
type ChatLine struct {
	At        string  `json:"at"`
	Kind      string  `json:"kind"`
	Character *string `json:"character"`
	Profile   bool    `json:"profile"`
	Text      string  `json:"text"`
}

// ChatResponse is P10 GET /public/v1/chat: the latest public lines,
// oldest first, at most chatfeed.MaxLines. Whispers, party, guild and
// union lines never enter it; a banned or muted author's lines are gone.
type ChatResponse struct {
	Lines []ChatLine `json:"lines"`
}

// EventLine is one automated gameplay announcement, as the game's notice
// bar showed it: a seal drop, an enhancement advance, a job kill or a
// break.
type EventLine struct {
	At   string `json:"at"`
	Text string `json:"text"`
}

// EventsResponse is GET /public/v1/events: the latest announcements,
// oldest first, at most chatfeed.MaxEvents. A separate stream from chat,
// so a busy drop table never scrolls people's lines off the site.
type EventsResponse struct {
	Lines []EventLine `json:"lines"`
}

// Gear is a ranked player's worn equipment: the plus sum and highest, and
// the gear points the ranking orders by (rankings.go gearPoints).
type Gear struct {
	PlusTotal int `json:"plusTotal"`
	BestPlus  int `json:"bestPlus"`
	Points    int `json:"points"`
	// best is the strongest single piece's points, the first tie-break.
	best int
}

// RankingRow is one visible player in a ranking. ReachedAt is when the
// player reached its level, recorded only at the milestone levels (20, 30
// ... 90) and only since tracking began; otherwise null.
type RankingRow struct {
	Rank       int     `json:"rank"`
	Name       string  `json:"name"`
	Race       string  `json:"race"`
	Gender     string  `json:"gender"`
	Level      int64   `json:"level"`
	ExpPercent float64 `json:"expPercent"`
	ReachedAt  *string `json:"reachedAt"`
	Guild      string  `json:"guild,omitempty"`
	Job        string  `json:"job,omitempty"`
	JobLevel   uint8   `json:"jobLevel,omitempty"`
	JobExp     uint32  `json:"jobExp,omitempty"`
	// PKKills is the PK board's value: the native PK state's total
	// murder count (PKRecord.TotalCount), not the penalty level the
	// count feeds (#2675). Zero - and absent - for a character who
	// has never murdered.
	PKKills     int  `json:"pkKills,omitempty"`
	UniqueKills int  `json:"uniqueKills"`
	Gear        Gear `json:"gear"`
	// OnlineSeconds is the character's credited time in the world, all
	// time and for the rolling UTC week (the by=online board's keys).
	OnlineSeconds     int64 `json:"onlineSeconds,omitempty"`
	OnlineWeekSeconds int64 `json:"onlineWeekSeconds,omitempty"`
}

// RankingsResponse is GET /public/v1/rankings: one page of 50.
type RankingsResponse struct {
	By          string       `json:"by"`
	Race        *string      `json:"race"`
	Page        int          `json:"page"`
	Pages       int          `json:"pages"`
	Total       int          `json:"total"`
	GeneratedAt string       `json:"generatedAt"`
	Rows        []RankingRow `json:"rows"`
}

// RulesResponse is P9 GET /public/v1/rules.
type RulesResponse struct {
	Rules      []Rule      `json:"rules"`
	Deviations []Deviation `json:"deviations"`
	Honor      *HonorGuide `json:"honor,omitempty" doc:"The Activity Honor sources in numbers, the SRO_ACTIVITY_HONOR_REWARDS row's figures (port-only, custom, wave 1); absent while no activity is priced."`
	Shop       *ShopGuide  `json:"shop,omitempty" doc:"The gold sinks and the Honor Shop's daily caps in numbers (port-only, custom, wave 1); absent while neither runs."`
}

// ShopGuide is the earned economy's shop figures: what the gold sinks
// cost in hours of play and how much of the Honor Shop a day allows.
type ShopGuide struct {
	GoldHour  uint64         `json:"goldHour,omitempty" doc:"One hour of median level 80-90 income in gold (SRO_SHOP_GOLD_SINKS); absent while the gold sinks are off."`
	GoldSinks []GoldSinkGood `json:"goldSinks" doc:"The goods NPC shops sell for gold in their place in the Item Mall, in shelf order."`
	HonorCaps []HonorShopCap `json:"honorCaps" doc:"The Honor Shop's daily caps, per character or per account (SRO_HONOR_EARN_GOODS); empty while it is off."`
}

// GoldSinkGood is one gold sink and its price.
type GoldSinkGood struct {
	Codename string  `json:"codename" doc:"The item's codename, as the catalogue's items carry it."`
	Hours    float64 `json:"hours" doc:"The price in hours of median income."`
	Gold     uint64  `json:"gold"`
}

// HonorShopCap is one group of Honor Shop goods a character, or an
// account, may buy only so many uses of per honor day.
type HonorShopCap struct {
	PerAccount bool     `json:"perAccount,omitempty" doc:"The account's characters share the limit; absent, each character has its own."`
	Label      string   `json:"label" doc:"The goods as the refusal notice names them (\"Gacha Cards\")."`
	Limit      uint64   `json:"limit" doc:"Uses per honor day; a two-use booster fills two."`
	Codenames  []string `json:"codenames"`
}

// HonorGuide is what each activity pays in Activity Honor and the
// daily caps, from the shard's own prices and caps.
type HonorGuide struct {
	DayResetHourUTC int           `json:"dayResetHourUtc" doc:"The UTC hour an honor day starts; every daily cap restarts then."`
	Total           int64         `json:"total,omitempty" doc:"The daily cap over every source but those marked outsideTotal; absent when uncapped."`
	Sources         []HonorSource `json:"sources" doc:"The priced activities, in the rules row's order."`
}

// HonorSource is one activity that pays honor.
type HonorSource struct {
	Key          string       `json:"key" doc:"The caps key (styria, battlearena, ctf, ...; achievement- for the achievement tiers)."`
	Label        string       `json:"label" doc:"The activity as the rules row names it."`
	Cap          int64        `json:"cap,omitempty" doc:"The activity's own daily cap; absent when it has none."`
	OutsideTotal bool         `json:"outsideTotal,omitempty" doc:"True when its honor does not fill the daily total (the one-off achievements)."`
	Awards       []HonorAward `json:"awards" doc:"Each priced result, in the row's order."`
}

// HonorAward is one priced result of an activity.
type HonorAward struct {
	Key    string `json:"key" doc:"The SRO_ACTIVITY_HONOR_REWARDS key."`
	Points int64  `json:"points"`
	Text   string `json:"text" doc:"The rules row's words for it, with the points (\"6 for a win\")."`
}

// GuildsResponse is GET /public/v1/guilds: one page of 50 (guilds.go).
type GuildsResponse struct {
	Sort        string     `json:"sort" doc:"The ordering: level (default), or power - total gear points of members who are not hidden (#2675)."`
	Page        int        `json:"page" doc:"1-based page number."`
	Pages       int        `json:"pages" doc:"Pages in the full list (at least 1)."`
	Total       int        `json:"total" doc:"Guilds matching the query."`
	Query       *string    `json:"query,omitempty" doc:"The lower-cased name prefix searched for, when given."`
	GeneratedAt string     `json:"generatedAt" doc:"When this answer was built (RFC 3339, UTC)."`
	Rows        []GuildRow `json:"rows"`
}

// GuildRow is one guild on the list.
type GuildRow struct {
	Rank    int    `json:"rank" doc:"Place on the full list: level, then members, then name."`
	Name    string `json:"name"`
	Level   int    `json:"level" doc:"Guild level, 1 to 5."`
	Members int    `json:"members"`
	// GearPoints is the guild-power board's value: the gear points
	// (rankings.go's site-only score) of every member who is not
	// hidden, summed. A hidden member's gear never reaches it (#2675).
	GearPoints int      `json:"gearPoints"`
	Master     string   `json:"master" doc:"The master's name, \"a hunter\" for a master who hides, \"\" if unknown."`
	Union      []string `json:"union" doc:"The other guilds of its union, by name; empty when it has none."`
	Fortress   *string  `json:"fortress,omitempty" doc:"The fortress it holds, by town in lower case (\"jangan\")."`
	Founded    *string  `json:"founded,omitempty" doc:"When the guild was founded (RFC 3339, UTC); absent when it predates the record."`
}
