/*
===========================================================================

public_rules.go - the "Original vs OpenSRO" list the public API serves (P9)

Every player-facing port-only switch, read through the same function the
game reads it with, so the site shows the shard's live setting, plus the
deliberate deviations that have no switch. Operator-only switches (movement
clip telemetry, data paths, GM commands) are not player-facing and are left
out; public_rules_unlisted.go names each shard setting left out and why, and a test
keeps every setting either here or there.

===========================================================================
*/
package main

import (
	"fmt"
	"strconv"
	"time"

	"opensro.online/server/internal/agent/publicstats"
	"opensro.online/server/internal/game/action"
	"opensro.online/server/internal/game/companion"
	"opensro.online/server/internal/game/item/commerce"
	"opensro.online/server/internal/game/progression"
	"opensro.online/server/internal/game/servermission"
	"opensro.online/server/internal/game/tunables"
)

// chancePer10000PerPercent turns a chance in 10000 into a percent.
const chancePer10000PerPercent = 100

/*
================
equipSwitchOn

Whether the equipment switch scroll behind one flag is on.
================
*/
func equipSwitchOn(env string) bool {
	for _, scroll := range commerce.EquipSwitchScrolls {
		if scroll.Env == env {
			return commerce.EquipSwitchEnabledFromEnv(scroll)
		}
	}
	return false
}

/*
================
serverMissions.publicRule

The guide needs the engine's accepted configuration, even after a reload.
A nil receiver is the normal case on a vanilla shard.
================
*/
func (m *serverMissions) publicRule() publicstats.Rule {
	return publicstats.Rule{
		Flag:   servermission.EnvEnabled,
		On:     m != nil && m.engine != nil && m.engine.Configured(),
		Native: "The rotating OpenSRO community missions are unavailable.",
		Now:    "Players share a mission goal. Completing it before the daily reset unlocks a random event. Open the globe under the minimap to see the goal and event countdown.",
		Why:    "Players can join a shared activity without waiting for a full party.",
	}
}

/*
================
publicRules

Built once at boot from the runtime it describes: the switches are read
from the environment at startup, and the Magic POP entries from the state
ConfigureGacha settled (a flag whose tables were absent serves the v1.150
machine, so the page must say so).
================
*/
func publicRules(items *action.Runtime, war *jobWar) publicstats.RulesResponse {
	// One snapshot of the live tunables for the whole page.
	settings := tunables.Current()
	// A failed config load or a rejected route can leave the switch on
	// with no scheduled caravan. Do not promise its rewards or daily quest.
	if war != nil && len(war.config().Schedule) == 0 {
		war = nil
	}
	rules := worldRules(war != nil)
	rules = append(rules, siegeDungeonRule(items))
	rules = append(rules, progressionRules(settings)...)
	rules = append(rules, systemsRules(items, settings)...)
	rules = append(rules, publishedStoreRules()...)
	return publicstats.RulesResponse{
		Rules: rules,
		Honor: honorGuideFromEnv(war),
		Shop:  shopGuideFromEnv(),
		Deviations: []publicstats.Deviation{
			{Title: "Storage Ctrl+click",
				Native: "Items move between bag and storage by dragging.",
				Now:    "Ctrl+click also moves an item between bag and storage."},
			{Title: "Job alias names",
				Native: "A job alias may equal another character's name, and a new character may take a name that equals an existing job alias.",
				Now:    "Both are refused: an alias may not equal another character's name when set, and a character name may not equal an existing job alias at creation."},
			{Title: "Double-click attack",
				Native: "A second click on a monster that drifted can miss it.",
				Now:    "A second press on the same monster within half a second attacks it."},
			{Title: "Skill press while seated",
				Native: "A skill pressed while seated casts from the seat.",
				Now:    "The character stands up, then casts."},
			{Title: "Word wrap",
				Native: "Long text breaks at whatever letter reaches the edge, even mid-word.",
				Now:    "Chat, tooltips and window text break between words."},
			{Title: "Alchemy stone result",
				Native: "A successful magic or attribute stone says the item's enhancement level.",
				Now:    "It says which stat the stone changed, from the old value to the new."},
		},
	}
}

/*
================
groupedGold

A gold amount with comma thousands separators, as the rules page writes it.
================
*/
func groupedGold(gold int64) string {
	digits := strconv.FormatInt(gold, 10)
	var out []byte
	for i := range digits {
		if i > 0 && (len(digits)-i)%3 == 0 {
			out = append(out, ',')
		}
		out = append(out, digits[i])
	}
	return string(out)
}

/*
================
petInventoryPagesNow

The rules page's description of one pet kind's bag pages.
================
*/
func petInventoryPagesNow(kind string, pages uint8) string {
	slots := int(pages) * int(companion.PetInventoryPageSlots)
	return fmt.Sprintf("Every %s's bag holds at least %d pages of %d slots (%d in all). A bag that is smaller gains the slots when summoned; a lower setting never removes an item or shrinks a bag.",
		kind, pages, companion.PetInventoryPageSlots, slots)
}

// winterMissionsText is the Server Missions' rule (progression/
// winter_missions.go), shared by every mode that runs the winter event.
const winterMissionsText = "Two Server Missions fill as the whole shard plays: So-ok's exchanges complete the Snow Flake Event (18 per player online, plus 100), which gives everyone +20% EXP and skill EXP for an hour; Snow Slave kills complete the Snow Slave Hunting Event (360 per player online, plus 100), whose last hunter wins +100% EXP and skill EXP for three hours. Each hunt completed summons White Knights on 40 fixed points, and every fifth summons the Princesses."

/*
================
christmasRule

The Christmas switch's rule in the mode it runs (progression/christmas_mode.go):
the winter event (Winter Princess and Knights), or So-Ok's Christmas Gift.
================
*/
func christmasRule(now time.Time) publicstats.Rule {
	native := "No Christmas event runs: the towns stay undecorated, no event snow falls and no winter monsters come."
	if progression.ChristmasModeFromEnv() == progression.ChristmasModeDecoration {
		return publicstats.Rule{Flag: progression.EnvChristmasEvent, On: progression.ChristmasDecorationFromEnv().ActiveAt(now),
			Native: native,
			Now:    "Christmas in the towns: while the season lasts, every city wears its Christmas decoration (trees, snowmen, wreaths and gift boxes) and plays Christmas carols. No event monsters, drops or snow come with it.",
			Why:    "The later client's town decoration and the carols for the season, without an event."}
	}
	if progression.ChristmasModeFromEnv() == progression.ChristmasModeFull {
		return publicstats.Rule{Flag: progression.EnvChristmasEvent, On: progression.ChristmasEventFromEnv().ActiveAt(now),
			Native: native,
			Now:    "The full Christmas event: while it runs, the towns wear their Christmas decoration and play Christmas carols, and it snows for one hour every two hours. Half of the champions born in the open world are Snow Slaves; they leave players alone until hit or taunted, then chase their attacker with a harmless swing; every hit on one lands for 1, and every one drops a Snow flake (natively half of them). Ordinary monsters sometimes drop a Jewel Box. So-ok trades every 10 snow flakes for a winter gift, and each Jewel Box for a random gift: a buff scroll or, rarely, a party Monster Summon Scroll or a Pandora's Box (strong monsters to hunt, level 30 and up, outside towns) or Rudolph. " + winterMissionsText + " When the event ends, the snow flakes and the boxes leave every bag.",
			Why:    "The v1.188 server's winter event and the December 2006 So-Ok's Christmas Gift together, for the season."}
	}
	if progression.ChristmasModeFromEnv() == progression.ChristmasModeSoOk2006 {
		return publicstats.Rule{Flag: progression.EnvChristmasEvent, On: progression.SoOkChristmasFromEnv().ActiveAt(now),
			Native: native,
			Now:    "So-Ok's Christmas Gift: while the event runs, the towns wear their Christmas decoration and play Christmas carols, and it snows for one hour every two hours (on the even UTC hours, none at 04:00), as in the winter event. Ordinary monsters sometimes drop a Jewel Box; Santa So-Ok trades each box for a random gift: a buff scroll or, rarely, a party Monster Summon Scroll or a Pandora's Box (strong monsters to hunt, level 30 and up, outside towns) or Rudolph. When the event ends, the boxes leave every bag.",
			Why:    "The December 2006 event, rebuilt for its seasonal window."}
	}
	return publicstats.Rule{Flag: progression.EnvChristmasEvent, On: progression.ChristmasEventFromEnv().ActiveAt(now),
		Native: native,
		Now:    "Winter Princess and Knights: while the event runs, the towns wear their Christmas decoration and it snows for one hour every two hours. Half of the champions born in the open world are Snow Slaves; they leave players alone until hit or taunted, then chase their attacker with a harmless swing; every hit on one lands for 1, and every one drops a Snow flake (natively half of them). So-ok trades every 10 snow flakes for a random gift. " + winterMissionsText + " When the event ends, the snow flakes leave every bag.",
		Why:    "The v1.188 server's winter event (Server Missions 30001-30004) with the original Christmas snow and the later client's town decoration, for its seasonal window."}
}

/*
================
magicPopSealRuleNow

The Magic Pop seal rule's "Now" text, from the chances the knob names, so
the page cannot drift from the setting (owner 2026-12-06: Star 50, Moon 5,
Sun 2.5). Unset or malformed names the table chances.
================
*/
func magicPopSealRuleNow() string {
	chances, named, err := action.MagicPopSealChancesFromEnv()
	if err != nil || !named {
		return "Every Magic Pop prize wins at its table chance."
	}
	return fmt.Sprintf("A picked Seal of Star wins %s, a Seal of Moon %s and a Seal of Sun %s, at every degree. "+
		"Every other prize keeps its table chance, and a lost roll pays the same consolation as before.",
		chancePercentText(chances[0]), chancePercentText(chances[1]), chancePercentText(chances[2]))
}

/*
================
chancePercentText

A chance in 10000 as a percent with no trailing zeros: 250 is "2.5%".
================
*/
func chancePercentText(per10000 uint32) string {
	return strconv.FormatFloat(float64(per10000)/chancePer10000PerPercent, 'f', -1, 64) + "%"
}
