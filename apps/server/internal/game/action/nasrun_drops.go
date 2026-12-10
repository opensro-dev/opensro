/*
===========================================================================

nasrun_drops.go - Devil's Spirit lucky drops paid in a unique's settlement

Port-only, not native (#3456 step 3d), on with both SRO_NASRUN and
SRO_NASRUN_UNIQUE_DROPS, beside the unique-kill honor (nasrun_tokens.go,
the token award until the #5860 fold). The owner picked the odds (2026-11-16,
#3456): on a unique kill, each eligible contributor rolls for a Devil's
Spirit (10 % easy, 20 % hard) and for Sabakun's jewel (90 %), under
normal loot rights. The odds are game/nasrun/drops.go; this file rolls
them and puts what was won in the winner's bag.

It runs inside the same door as the honor plan (settleMonsterInsideDoor),
on the same roster (nasrunTokenEarners), so a contributor the honor
award skips - a second character of the account, a kill past the level
band, a GM-spawned or arena kill - cannot roll either. Nothing is
saved: each roll is independent, there is no cap, and a winner whose
bag cannot hold the prize keeps neither (planInventoryGrant refuses a
full bag as for quest rewards). One skip is not silent: a present
contributor past the level band is told the lucky drop did not roll
for them (#4828; the owner kept the band and asked for the notice).
Off, the default, is native.

===========================================================================
*/
package action

import (
	"fmt"

	log "github.com/sirupsen/logrus"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/gacha"
	"opensro.online/server/internal/game/item/inventory"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/nasrun"
	"opensro.online/server/internal/game/world/simulation"
)

// The prizes, the rows scripts/content/nasrun_import.py stages: the plain
// A grade Spirits the token shop sells in both sexes, and Sabakun's
// jewel. Inferred: the owner's table names "the Spirit" as one prize,
// and the six A rows share one price, so the drop grants the plain row
// of the winner's sex - a usable Spirit at the same value - and leaves
// the colours to the shop.
const (
	nasrunDropSpiritMale   = "ITEM_MALL_AVATAR_M_NASRUN"
	nasrunDropSpiritFemale = "ITEM_MALL_AVATAR_W_NASRUN"
	nasrunDropJewel        = "ITEM_ETC_NASRUN_ARCHEMY_UPGRADE_STONE"
)

// The win notices travel as the native subtype-7 chat notice, through
// sookBanner, like the token award's.
const (
	nasrunSpiritDropNotice = "Lucky drop: a Devil's Spirit is in your bag."
	nasrunJewelDropNotice  = "Lucky drop: Sabakun's Jewel is in your bag."
)

// nasrunBandNotice tells a present contributor past the level band why
// no lucky drop rolled for them (#4828); the band it names is
// nasrun.TokenLevelBand.
const nasrunBandNotice = "You are more than %d levels above this unique, so its lucky drop did not roll for you."

/*
================
payNasrunLuckyDropsInsideDoor

Rolls each eligible contributor's lucky drops for a fatal unique hit
and grants what was won: the winner's grant frames and notice on the
reply, the others' as recipient frames. Same door, same roster and
same exclusions as planNasrunUniqueHonor. A present contributor
the band leaves out gets the band notice instead of a roll (#4828).
================
*/
func (rt *Runtime) payNasrunLuckyDropsInsideDoor(division string, actor *enterworld.Character, roster rewardRoster, impact simulation.MonsterDamageResult, at simulation.Spawn, arena bool, now int64) ([]wire.Frame, []RecipientFrames) {
	if !rt.NasrunUniqueRewards || arena || !impact.Fatal || impact.Instance.GMSpawned {
		return nil, nil
	}
	spiritBps, jewelBps, ok := nasrun.LuckyDropOdds(impact.Instance.Ref.BaseCodename())
	if !ok {
		return nil, nil
	}
	roll := dropRoller{rt}
	var actorFrames []wire.Frame
	var others []RecipientFrames
	earners, bandSkipped := rt.nasrunTokenEarners(division, roster, impact, at, now)
	for _, skipped := range bandSkipped {
		frame := sookBanner(fmt.Sprintf(nasrunBandNotice, nasrun.TokenLevelBand))
		if skipped.character == actor {
			actorFrames = append(actorFrames, frame)
		} else {
			others = append(others, RecipientFrames{CharacterID: skipped.character.ID, Frames: []wire.Frame{frame}})
		}
	}
	for _, earner := range earners {
		c := earner.character
		var grant []inventory.ItemAmount
		var notices []string
		if roll.Float() < float64(spiritBps)/float64(nasrun.DropBps) {
			grant = append(grant, inventory.ItemAmount{Codename: nasrunSpiritFor(c), Count: 1})
			notices = append(notices, nasrunSpiritDropNotice)
		}
		if roll.Float() < float64(jewelBps)/float64(nasrun.DropBps) {
			grant = append(grant, inventory.ItemAmount{Codename: nasrunDropJewel, Count: 1})
			notices = append(notices, nasrunJewelDropNotice)
		}
		if card := rt.luckyGachaCard(roll); card != nil {
			grant = append(grant, card...)
			notices = append(notices, luckyGachaCardNotice)
		}
		if len(grant) == 0 {
			continue
		}
		rows, frames, err := rt.PlanQuestInventory(c, nil, grant)
		if err != nil {
			// A full bag (or, with the import off, an unresolved row)
			// keeps the prize unrolled-for: the notice never travels
			// for an item that did not land.
			log.WithField("character", c.Name).WithField("monster", impact.Instance.Ref.Codename).
				Info("nasrun lucky drop: grant refused")
			continue
		}
		c.MissionInventory = rows
		for _, notice := range notices {
			frames = append(frames, sookBanner(notice))
		}
		if c == actor {
			actorFrames = append(actorFrames, frames...)
		} else {
			others = append(others, RecipientFrames{CharacterID: c.ID, Frames: frames})
		}
	}
	return actorFrames, others
}

/*
================
nasrunSpiritFor

The plain A grade Spirit of the winner's sex.
================
*/
func nasrunSpiritFor(c *enterworld.Character) string {
	if enterworld.ResolveCharacterGenderIndex(c) == enterworld.GenderFemale {
		return nasrunDropSpiritFemale
	}
	return nasrunDropSpiritMale
}

/*
================
LuckyDrop

One lucky drop a unique kill can put in a contributor's bag: the item
(Alt the other sex's row, for the Spirit) and its chance per kill.
================
*/
type LuckyDrop struct {
	Codename string
	Alt      string
	Chance   float64
}

/*
================
UniqueLuckyDrops

The lucky drops payNasrunLuckyDropsInsideDoor rolls for each eligible
contributor of a kill of baseCodename: the Spirit and Sabakun's jewel
at the unique's odds, and with cardsOn (SRO_GACHA_EARN_SOURCES) the
bound Gacha Card. None for a monster outside the token table.
================
*/
func UniqueLuckyDrops(baseCodename string, cardsOn bool) []LuckyDrop {
	spiritBps, jewelBps, ok := nasrun.LuckyDropOdds(baseCodename)
	if !ok {
		return nil
	}
	drops := []LuckyDrop{
		{Codename: nasrunDropSpiritMale, Alt: nasrunDropSpiritFemale, Chance: float64(spiritBps) / nasrun.DropBps},
		{Codename: nasrunDropJewel, Chance: float64(jewelBps) / nasrun.DropBps},
	}
	if cardsOn {
		drops = append(drops, LuckyDrop{Codename: gacha.CardCodename, Chance: float64(luckyGachaCardBps) / nasrun.DropBps})
	}
	return drops
}
