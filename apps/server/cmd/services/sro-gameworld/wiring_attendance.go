/*
===========================================================================

wiring_attendance.go - the attendance ledger and calendar feed (#3255)

Port-only, not native (SRO_ATTENDANCE, off by default). On, the ledger
(platform/attendance) opens beside the shard's authority state, the
calendar feed (game/attendancefeed) keeps every entered session told of
its account's month (0x3FD2), the action runtime answers the request
(0x7FD2) for check-in and tier claims, and the application closes the
ledger at shutdown. The month is the account's (owner's decision,
2026-12-05): a character is resolved to its AccountID here, so every
character of one account reads and writes one row. Off, nothing opens, no tick hook is installed,
0x7FD2 is ignored and no frame is sent. SRO_ATTENDANCE_AUTO (wave 1
slice 9, port-only, custom, off by default) also checks the account in
at world entry (attendanceWorldBound).

===========================================================================
*/
package main

import (
	"fmt"
	"path/filepath"
	"time"

	log "github.com/sirupsen/logrus"
	"opensro.online/server/internal/data/store"
	"opensro.online/server/internal/game/action"
	"opensro.online/server/internal/game/attendancefeed"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/inventory"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/simulation"
	"opensro.online/server/internal/platform/attendance"
)

// attendanceAutoLabel names the world-entry check-in to the publication
// gate's hold report.
const attendanceAutoLabel = "attendanceAuto"

/*
================
installAttendance

Opens the ledger and builds the calendar feed over it. The application
owns the service from here, as it owns the other ledgers.
================
*/
func installAttendance(application *gameWorldApplication, gameplay *gameplayPlane, shardID string) error {
	if !action.AttendanceFromEnv() {
		return nil
	}
	dir := store.DirForShardFromEnv(shardID)
	service, err := attendance.Open(dir, time.Now)
	if err != nil {
		return fmt.Errorf("attendance: %w", err)
	}
	application.ledgers.attendance = service
	gameplay.attendance = service
	// The first schema kept a month per character (#4756, live since
	// #4830); fold those rows into their accounts before the first read.
	folded, err := service.FoldCharacterMonths(gameplay.attendanceAccount)
	if err != nil {
		return fmt.Errorf("attendance: %w", err)
	}
	if folded.Folded > 0 || folded.Kept > 0 {
		log.Infof("attendance: folded %d character months into their accounts; %d kept for an unknown character",
			folded.Folded, folded.Kept)
	}
	gameplay.attendanceFeed = attendancefeed.New(attendancefeed.Sources{
		Month: func(characterID int64) (attendance.Month, error) {
			return service.Current(gameplay.attendanceAccount(characterID))
		},
		Now: service.Now,
	})
	gameplay.items.AttendanceRequest = attendanceRequest(service, gameplay.items.GrantAttendanceReward, gameplay.items.EarnAttendanceHonor)
	gameplay.attendanceAuto = action.AttendanceAutoFromEnv()
	if gameplay.attendanceAuto {
		log.Infof("attendance: check-in at world entry on (%s, port-only, custom)", action.EnvAttendanceAuto)
	}
	log.Infof("attendance: monthly calendar on (%s, port-only, not native); ledger in %s",
		action.EnvAttendance, filepath.Join(dir, attendance.FileName))
	return nil
}

/*
================
attendanceWorldBound

Port-only, custom (wave 1 slice 9): with SRO_ATTENDANCE_AUTO a world
entry checks the account in, exactly as the window's Check Attendance
does (the same request, under the same publication gate), and sends the
month. The ledger checks an account in once per attendance day (04:00
UTC), so a later entry, a second character or a travel load adds
nothing and earns no second honor; the window's button stays. send is
the entering session's Send.
================
*/
func (game *gameplayPlane) attendanceWorldBound(send func(opcode uint16, payload []byte) error, divisionID string, character *enterworld.Character) {
	if !game.attendanceAuto || game.items.AttendanceRequest == nil {
		return
	}
	unlock := game.items.LockPublication(divisionID, attendanceAutoLabel)
	frames := game.items.AttendanceRequest(divisionID, character, nil)
	unlock()
	for _, frame := range frames {
		_ = send(frame.Opcode, frame.Payload)
	}
}

/*
================
attendanceAccount

The account of an entered character, for the feed's poll; "" (which
the ledger refuses, so the feed skips the session) when the division's
lookup does not know it. The lookup is the store's published index,
read without a door; AccountID never changes on a live record.
================
*/
func (game *gameplayPlane) attendanceAccount(characterID int64) string {
	c := game.deps.CharacterByID(game.divisionID, characterID)
	if c == nil {
		return ""
	}
	return c.AccountID
}

// attendanceGrantFunc pays one claimed tier's items, or refuses whole
// (action.Runtime.GrantAttendanceReward; tests inject a refusal).
type attendanceGrantFunc func(division string, c *enterworld.Character, items []inventory.ItemAmount) ([]wire.Frame, error)

// attendanceEarnFunc credits a new check-in's Activity Honor (wave 1,
// action.Runtime.EarnAttendanceHonor); nil earns nothing.
type attendanceEarnFunc func(c *enterworld.Character, monthKey, day int)

/*
================
attendanceRequest

Answers 0x7FD2: check-in (empty or op 0) or a continuity/accumulation
claim (op 1/2 + tier index), for the character's account. A claim marks
the tier, grants every item of it, and rolls the mark back if the grant
refuses. The account's first check-in of the day earns its honor
(earn, wave 1). Every answer is the month snapshot (claims also carry
the inventory receipts).
================
*/
func attendanceRequest(service *attendance.Service, grant attendanceGrantFunc, earn attendanceEarnFunc) action.AttendanceRequestFunc {
	return func(division string, c *enterworld.Character, payload []byte) []wire.Frame {
		if c == nil || service == nil {
			return nil
		}
		switch {
		case len(payload) == 0 || (len(payload) == 1 && payload[0] == wire.AttendanceOpCheckIn):
			month, checked, err := service.CheckIn(c.AccountID)
			if err != nil {
				return nil
			}
			if checked && earn != nil {
				monthKey, day := attendance.Today(service.Now())
				earn(c, monthKey, day)
			}
			return attendanceSnapshotFrames(month, service.Now())
		case len(payload) == 2 && (payload[0] == wire.AttendanceOpClaimContinuity || payload[0] == wire.AttendanceOpClaimAccumulation):
			claim := attendanceClaimRequest{division: division, character: c,
				continuity: payload[0] == wire.AttendanceOpClaimContinuity, tierIndex: int(payload[1])}
			return attendanceClaim(service, grant, claim)
		default:
			return nil
		}
	}
}

/*
================
attendanceClaimRequest

One tier claim: who asks, on which track, for which tier.
================
*/
type attendanceClaimRequest struct {
	division   string
	character  *enterworld.Character
	continuity bool
	tierIndex  int
}

/*
================
attendanceClaim

Marks the tier for the account, pays all its items in one grant, and on
a refused grant clears the mark again. Both a refused grant and a
failed rollback are logged: a failed rollback leaves the tier marked
received with nothing paid, which an operator must be able to find.
================
*/
func attendanceClaim(service *attendance.Service, grant attendanceGrantFunc, claim attendanceClaimRequest) []wire.Frame {
	if grant == nil {
		return nil
	}
	c := claim.character
	var month attendance.Month
	var err error
	if claim.continuity {
		month, err = service.ClaimContinuity(c.AccountID, claim.tierIndex)
	} else {
		month, err = service.ClaimAccumulation(c.AccountID, claim.tierIndex)
	}
	if err != nil {
		return nil
	}
	rewards := attendance.Rewards(claim.continuity, claim.tierIndex)
	items := make([]inventory.ItemAmount, len(rewards))
	for i, reward := range rewards {
		items[i] = inventory.ItemAmount{Codename: reward.Codename, Count: uint32(reward.Count)}
	}
	frames, grantErr := grant(claim.division, c, items)
	if grantErr == nil {
		return append(frames, attendanceSnapshotFrames(month, service.Now())...)
	}
	track := "accumulation"
	var rollbackErr error
	if claim.continuity {
		track = "continuity"
		rollbackErr = service.UnclaimContinuity(c.AccountID, month.Key, claim.tierIndex)
	} else {
		rollbackErr = service.UnclaimAccumulation(c.AccountID, month.Key, claim.tierIndex)
	}
	log.Infof("attendance: %s tier %d reward for %s refused: %v", track, claim.tierIndex, c.Name, grantErr)
	if rollbackErr != nil {
		log.Infof("attendance: %s tier %d claim rollback for %s failed: %v", track, claim.tierIndex, c.Name, rollbackErr)
	}
	return nil
}

func attendanceSnapshotFrames(month attendance.Month, now time.Time) []wire.Frame {
	return []wire.Frame{{Opcode: wire.OpAttendanceSnapshot,
		Payload: attendancefeed.Snapshot(month, now)}}
}

/*
================
attendanceTick

The calendar feed's tick hook: one paced pass over the division's
entered sessions; a snapshot goes to each session whose month changed.
================
*/
func (game *gameplayPlane) attendanceTick(ticker *simulation.Ticker, nowMs int64) []simulation.DivisionFrames {
	views := sessionViews(ticker.Source)
	sessions := make([]attendancefeed.Session, 0, len(views))
	for _, view := range views {
		if view.DivisionID != game.divisionID {
			continue
		}
		sessions = append(sessions, attendancefeed.Session{ID: view.SessionID, CharacterID: view.CharacterID})
	}
	for sessionID, payload := range game.attendanceFeed.Tick(nowMs, sessions) {
		ticker.Push.PushToSession(sessionID, []simulation.Frame{{Opcode: wire.OpAttendanceSnapshot, Payload: payload}})
	}
	return nil
}
