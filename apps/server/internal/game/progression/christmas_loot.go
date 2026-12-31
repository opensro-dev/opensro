/*
===========================================================================

christmas_loot.go - the winter event's snow flakes: who drops them and
what So-ok gives for them

The v1.188 server's WINTER_EVENT_2009, ported (SRO_CHRISTMAS_EVENT in
mode winter). A Snow Slave's death drops one Snow flake
(ITEM_ETC_E091216_SNOWFLAKE, imported from the v1.696 client by
scripts/content/winter_event_import.py) from the quest's own drop hook,
outside the loot tables: natively half the time (rate 50.0), here every
time (owner, 2026-11-16). So-ok
(NPC_CH_EVENT_KISAENG1, talk SN_TALK_QEV_SERVER_EVENT_QUEST_A..E) trades
flakes for gifts while the bag has room, every exchange of the click at
once, each gift rolled from the native table.

Port-only, owner decisions 2026-11-16:
  - the native exchange also takes one Pine (ITEM_ETC_E091216_PINE) per
    gift; no source of the pine survives in the server, and the client's
    own tooltip asks only "Bring 10 snow flakes to So-Ok", so the pine
    is dropped: ten flakes buy a gift;
  - the native table names v1.188 items the v1.150 data lacks; each
    present item keeps its native weight under its v1.150 name (the
    ITEM_EVENT_ copies are the MALL_ and COS_ rows); the four Edenp
    balloons (5% each) keep their own ITEM_EVENT_ rows, imported from
    the v1.696 client with their buff skills by the same switch as the
    flake (scripts/content/winter_event_import.py); the 2010 Halloween avatars
    and the degree 11 weapons (0.905% together) are left out, their
    weight spread over the rest by the roll's normalisation;
  - owner addition (2026-11-27), not in the native table: the 2005
    anniversary Dodging, Trigger and Hit (accuracy) scrolls, native
    v1.150 buff consumables, at 5 each like the table's other scrolls;
  - owner addition (2026-11-28), not in the native table: the party
    Monster Summon Scroll (ITEM_ETC_E060526_SUMMON_PARTY_SCROLL_A,
    partysummonscroll.go) and Pandora's Box
    (ITEM_ETC_E060517_MON_GENERATION_BOX, pandorabox.go), native v1.150
    rows, at 5 each;
  - owner swap (2026-11-30), not in the native table: five native rows
    give way to native v1.150 seasonal gifts at the same weights. The
    Instant Return Scroll (15) becomes three fireworks (Star shower,
    Cross Star, Chain bomb, three of one at 5 each); the Repair Hammer
    (15) the Christmas 2004 sugar loaves (red, blue, violet: 40% HP,
    MP or both, five of one at 5 each); the 20% Damage Increase and
    Absorption scrolls (5 + 5) the Unicorn summon (10); Global Chatting
    (5) the 2005 Santa Glove or Muffler, red or blue, cut for the
    wearer's sex (job-slot cosmetics, 1.25 each).
  - owner removal (2026-11-30): the Reverse Return Scroll (4.095) and
    the Scarabaeus and Ostrich ride-pet scrolls (6 each) come out: the
    mall sells all three for silk the free grant nearly gives away
    (14, 1 and 1 silk), and a gift at that price is no gift (the
    owner's drop rule). Their weight spreads over the rest by the
    roll's normalisation.

===========================================================================
*/
package progression

const (
	// ChristmasSnowflakeCodename is the winter event's token.
	ChristmasSnowflakeCodename = "ITEM_ETC_E091216_SNOWFLAKE"

	// ChristmasSnowflakesPerGift is one gift's price (the native ten;
	// the pine is not asked, see the header).
	ChristmasSnowflakesPerGift = 10

	// ChristmasSnowflakeDropPercent is a Snow Slave's chance to drop its
	// flake. Native is 50 (the quest's rate 50.0); port-only, the owner's
	// call (2026-11-16): every Snow Slave drops its flake.
	ChristmasSnowflakeDropPercent = 100

	// ChristmasSpiritStoneCodename is the Devil's Spirit magic stone
	// (MATTR_NASRUN_UMDU), the second week's gift (christmas_weekly.go),
	// staged from the v1.696 client by the winter import.
	ChristmasSpiritStoneCodename = "ITEM_MALL_NASRUN_ARCHEMY_MAGICSTONE_UMDU"

	// ChristmasLuckPotionCodename is the third week's gift, the 30-minute
	// Alchemy Lucky Potion the winter import authors (port-only: no client
	// has it).
	ChristmasLuckPotionCodename = "ITEM_ETC_E261225_REINFORCE_LUCK_POTION"

	// ChristmasSnowSlaveCodename is the hunted Snow Slave.
	ChristmasSnowSlaveCodename = "MOB_EV_WINTER_SNOWMAN"
)

// ChristmasLaterGifts are the gifts the v1.150 data lacks: the Edenp
// balloons, staged from the v1.696 client by the winter import (3/3/13/1
// rows naming SKILL_MALL_BALLOON_*_01, 30-minute dru / odar / stri / inti
// buffs). A build without them keeps the rest of the table (the boot
// check, ChristmasEvent.WithGifts).
var ChristmasLaterGifts = []string{
	"ITEM_EVENT_BALLOON_A_EDENP_DMG_ABS",
	"ITEM_EVENT_BALLOON_A_EDENP_DMG_UP",
	"ITEM_EVENT_BALLOON_B_EDENP_INT",
	"ITEM_EVENT_BALLOON_B_EDENP_STR",
}

// christmasGifts is the native table without the avatars and weapons,
// at the native weights (percent of the full native table,
// the v1.188 server's winter event table).
var christmasGifts = []HalloweenGift{
	{Codename: "ITEM_EVENT_BALLOON_A_EDENP_DMG_ABS", Count: 1, Weight: 5},
	{Codename: "ITEM_EVENT_BALLOON_A_EDENP_DMG_UP", Count: 1, Weight: 5},
	{Codename: "ITEM_EVENT_BALLOON_B_EDENP_INT", Count: 1, Weight: 5},
	{Codename: "ITEM_EVENT_BALLOON_B_EDENP_STR", Count: 1, Weight: 5},
	{Codename: "ITEM_COS_C_WILDPIG_SCROLL", Count: 1, Weight: 6},
	{Codename: "ITEM_COS_C_PEGASUS_SCROLL", Count: 1, Weight: 6},
	{Codename: "ITEM_COS_C_RUDOLPH", Count: 1, Weight: 6},
	// The owner's additions (see the header).
	{Codename: "ITEM_ETC_E051123_EVATION_SCROLL", Count: 1, Weight: 5},
	{Codename: "ITEM_ETC_E051123_AGILITY_SCROLL", Count: 1, Weight: 5},
	{Codename: "ITEM_ETC_E051123_HIT_SCROLL", Count: 1, Weight: 5},
	{Codename: "ITEM_ETC_E060526_SUMMON_PARTY_SCROLL_A", Count: 1, Weight: 5},
	{Codename: "ITEM_ETC_E060517_MON_GENERATION_BOX", Count: 1, Weight: 5},
	// The owner's 2026-11-30 swap (see the header): the Instant Return
	// Scroll's 15, the Repair Hammer's 15, the two 20% scrolls' 10 and
	// Global Chatting's 5.
	{Codename: "ITEM_ETC_FIREWORK_STAR_SHOWER", Count: 3, Weight: 5},
	{Codename: "ITEM_ETC_FIREWORK_CROSS_STAR", Count: 3, Weight: 5},
	{Codename: "ITEM_ETC_FIREWORK_CHAINBOMB", Count: 3, Weight: 5},
	{Codename: "ITEM_ETC_E041225_CANDY_RED", Count: 5, Weight: 5},
	{Codename: "ITEM_ETC_E041225_CANDY_BLUE", Count: 5, Weight: 5},
	{Codename: "ITEM_ETC_E041225_CANDY_VIOLET", Count: 5, Weight: 5},
	{Codename: "ITEM_COS_C_UNICORN", Count: 1, Weight: 10},
	{Codename: "ITEM_ETC_E051125_SANTA_MITTEN_RED_M", FemaleCodename: "ITEM_ETC_E051125_SANTA_MITTEN_RED_F", Count: 1, Weight: 1.25},
	{Codename: "ITEM_ETC_E051125_SANTA_MITTEN_BLUE_M", FemaleCodename: "ITEM_ETC_E051125_SANTA_MITTEN_BLUE_F", Count: 1, Weight: 1.25},
	{Codename: "ITEM_ETC_E051125_SANTA_MUFFLER_RED_M", FemaleCodename: "ITEM_ETC_E051125_SANTA_MUFFLER_RED_F", Count: 1, Weight: 1.25},
	{Codename: "ITEM_ETC_E051125_SANTA_MUFFLER_BLUE_M", FemaleCodename: "ITEM_ETC_E051125_SANTA_MUFFLER_BLUE_F", Count: 1, Weight: 1.25},
}

/*
================
ChristmasGifts

The default gifts So-ok rolls for ten snow flakes (ChristmasEvent.Gifts
is the table a boot keeps).
================
*/
func ChristmasGifts() []HalloweenGift {
	return christmasGifts
}

/*
================
ChristmasRewardCodenames

Every item the winter event's default tables can hand out: the snow flake
gifts, So-Ok's box gifts and the gifts of the week, each female variant
included, once each. SRO_CHRISTMAS_REWARD_STACKS raises the stackable ones
(enterworld/rewardstacks.go).
================
*/
func ChristmasRewardCodenames() []string {
	gifts := append(append([]HalloweenGift{}, christmasGifts...), soOkChristmasGifts...)
	for _, weekly := range christmasWeeklyGifts {
		gifts = append(gifts, weekly.Gift)
	}
	names := make([]string, 0, 2*len(gifts))
	for _, gift := range gifts {
		names = append(names, gift.Codename, gift.FemaleCodename)
	}
	seen := map[string]bool{}
	codenames := []string{}
	for _, name := range names {
		if name == "" || seen[name] {
			continue
		}
		seen[name] = true
		codenames = append(codenames, name)
	}
	return codenames
}
