/*
===========================================================================

wiring_christmasgifts.go - the staff report of So-ok's winter gifts

Port-only, not native. While the winter event's window is set
(SRO_CHRISTMAS_EVENT_WINDOW valid, mode winter), the economy service
answers /economy/v1/christmasgifts (platform/economy/christmasgifts.go):
per gift, how many were received and what became of them, read from the
economy snapshot, never from the live store. The switch
(SRO_CHRISTMAS_EVENT) does not gate it: the owner reads the report after
Christmas, once the event is switched off, so only removing the window
closes it. There is no flag of its own.

===========================================================================
*/
package main

import (
	log "github.com/sirupsen/logrus"
	"opensro.online/server/internal/game/progression"
	"opensro.online/server/internal/platform/economy"
)

/*
================
christmasGiftLines

The report's lines: the table's gifts in order, then the weekly gifts,
one line per codename carrying its female row.
================
*/
func christmasGiftLines(gifts []progression.HalloweenGift, weekly []progression.ChristmasWeeklyGift) []economy.ChristmasGiftLine {
	seen := map[string]bool{}
	var lines []economy.ChristmasGiftLine
	add := func(gift progression.HalloweenGift) {
		if seen[gift.Codename] {
			return
		}
		seen[gift.Codename] = true
		lines = append(lines, economy.ChristmasGiftLine{Item: gift.Codename, Female: gift.FemaleCodename})
	}
	for _, gift := range gifts {
		add(gift)
	}
	for _, week := range weekly {
		add(week.Gift)
	}
	return lines
}

/*
================
christmasGiftReportFromEnv

The report over the winter event's window, whether or not the switch is
on; false without a valid window or in another Christmas mode.
================
*/
func christmasGiftReportFromEnv() (economy.ChristmasGiftReport, bool) {
	if progression.ChristmasModeFromEnv() != progression.ChristmasModeWinter {
		return economy.ChristmasGiftReport{}, false
	}
	event := progression.ChristmasEventFromEnv()
	from, to, valid := event.Window()
	if !valid {
		return economy.ChristmasGiftReport{}, false
	}
	var weekly []progression.ChristmasWeeklyGift
	if event.WeeklyOn() {
		weekly = progression.ChristmasWeeklyGifts()
	}
	return economy.ChristmasGiftReport{Lines: christmasGiftLines(progression.ChristmasGifts(), weekly), From: from, To: to}, true
}

/*
================
wireChristmasGiftReport
================
*/
func (game *gameplayPlane) wireChristmasGiftReport(application *gameWorldApplication) {
	report, open := christmasGiftReportFromEnv()
	if !open {
		return
	}
	if application.economy == nil {
		log.Warnf("christmas gifts: the winter window is set but the economy aggregates are off (%s=0); the gift report stays closed",
			economy.EnvSnapshotHours)
		return
	}
	application.economy.SetChristmasGiftReport(report)
	log.Infof("christmas gifts: the staff gift report is open on %schristmasgifts (port-only, not native)", economy.Path)
}
