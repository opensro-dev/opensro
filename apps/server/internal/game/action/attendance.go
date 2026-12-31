/*
===========================================================================

attendance.go - the attendance calendar's switch and request (#3255)

Port-only, not native: neither original has an attendance calendar. The
ledger is platform/attendance and the snapshot feed game/attendancefeed.
This file names the switch and answers the request (0x7FD2): with the
flag off the request is ignored; with it on, wiring installs
AttendanceRequest, which checks in or claims a tier and answers with
the month snapshot (0x3FD2). A claimed tier's items are paid here, by
GrantAttendanceReward, through the attendance-reward free-grant door.
A new check-in also earns its Activity Honor (EarnAttendanceHonor; the
wave 1 rework, port-only, custom: priced by SRO_ACTIVITY_HONOR_REWARDS'
attendance key, nothing when unpriced or with Activity Honor off).
A client that predates 0x7FD2 never sends it, so no release-protocol
bump carries it. SRO_ATTENDANCE_AUTO (wave 1 slice 9, port-only,
custom) checks the account in at world entry as well (wiring_attendance.go).

===========================================================================
*/
package action

import (
	"errors"
	"fmt"
	"os"
	"strings"

	log "github.com/sirupsen/logrus"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/honor"
	"opensro.online/server/internal/game/item/inventory"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/platform/attendance"
)

// EnvAttendance turns the port-only attendance calendar on ("on", "1",
// "true"). Off, the native default, opens no ledger and sends nothing.
const EnvAttendance = "SRO_ATTENDANCE"

// EnvAttendanceAuto checks an account in at its first world entry of
// the attendance day ("on", "1", "true"); off, the default, leaves the
// window's Check Attendance button the only way. It needs EnvAttendance.
const EnvAttendanceAuto = "SRO_ATTENDANCE_AUTO"

// attendanceHonorRef names one check-in's honor reward: the account's
// calendar day, so a second character of the account, or a repeated
// request, earns nothing twice.
const attendanceHonorRef = "%s:%d-%02d"

/*
================
AttendanceFromEnv
================
*/
func AttendanceFromEnv() bool {
	return attendanceSwitchOn(EnvAttendance)
}

/*
================
AttendanceAutoFromEnv
================
*/
func AttendanceAutoFromEnv() bool {
	return attendanceSwitchOn(EnvAttendanceAuto)
}

/*
================
attendanceSwitchOn

"on", "1" or "true"; anything else is off.
================
*/
func attendanceSwitchOn(name string) bool {
	switch strings.ToLower(strings.TrimSpace(os.Getenv(name))) {
	case "on", "1", "true":
		return true
	}
	return false
}

/*
================
HandleAttendanceCheckIn

Answers 0x7FD2. Off (AttendanceRequest nil) is native: silent. On, the
installed sink checks in or claims and returns the month snapshot; a
refused request stays silent.
================
*/
func (rt *Runtime) HandleAttendanceCheckIn(division string, c *enterworld.Character, payload []byte) OpResult {
	if rt.AttendanceRequest == nil || c == nil {
		return OpResult{}
	}
	frames := rt.AttendanceRequest(division, c, payload)
	if frames == nil {
		return OpResult{DiagnosticRefusal: "attendance request refused"}
	}
	return OpResult{Frames: frames}
}

// AttendanceRequestFunc answers one 0x7FD2: check-in or claim. Nil
// frames refuse the request silently.
type AttendanceRequestFunc func(division string, c *enterworld.Character, payload []byte) []wire.Frame

// ErrAttendanceInventoryLocked refuses a reward while a stall or an
// exchange holds the bag.
var ErrAttendanceInventoryLocked = errors.New("attendance reward: inventory locked by a stall or exchange")

/*
================
GrantAttendanceReward

Pays one claimed tier: every item of it, planned as one change through
the attendance-reward free-grant door (domain.GrantAttendanceReward).
The planner merges and splits stacks at each item's stack size; if any
item does not fit, the whole plan refuses and the bag is untouched, so
a tier is never half paid. The caller rolls its claim back on error.
With SRO_GACHA_EARN_SOURCES the tier's Gacha Cards arrive bound to the
claiming character (bindEarnedGachaCards, wave 1 slice 6).
Returns the inventory receipts.
================
*/
func (rt *Runtime) GrantAttendanceReward(division string, c *enterworld.Character, items []inventory.ItemAmount) ([]wire.Frame, error) {
	if c == nil || len(items) == 0 {
		return nil, fmt.Errorf("attendance reward: nothing to grant")
	}
	if rt.Stalls != nil && rt.Stalls.Keeping(division, c.Name) ||
		rt.Exchanges != nil && rt.Exchanges.Trading(division, c.Name) {
		return nil, ErrAttendanceInventoryLocked
	}
	var frames []wire.Frame
	var planErr error
	if !rt.deps.Update(c, domain.GrantAttendanceReward, func() bool {
		rows, receipts, err := rt.PlanQuestInventory(c, nil, rt.bindEarnedGachaCards(items))
		if err != nil {
			planErr = err
			return false
		}
		rt.issueGachaCards(c, c.MissionInventory, rows, "attendance")
		c.MissionInventory = rows
		frames = receipts
		return true
	}) {
		if planErr != nil {
			return nil, planErr
		}
		return nil, fmt.Errorf("attendance reward: grant refused")
	}
	return frames, nil
}

/*
================
attendanceRewardCodenames

Every item the attendance tiers pay, while SRO_ATTENDANCE is on, for
the static reference set (StaticRefItemCodenames): the Rewards tab
draws each item's icon and name before the player owns one, which needs
the item's reference in the browser. Off (native), nothing is added.
================
*/
func attendanceRewardCodenames() []string {
	if !AttendanceFromEnv() {
		return nil
	}
	var out []string
	for _, tiers := range [][]attendance.Tier{attendance.ContinuityTiers[:], attendance.AccumulationTiers[:]} {
		for _, tier := range tiers {
			for _, reward := range tier.Rewards {
				out = append(out, reward.Codename)
			}
		}
	}
	return out
}

/*
================
EarnAttendanceHonor

Port-only, custom (wave 1, slice 2): the Activity Honor of one new
check-in, credited to the character that checked its account in (the
attendance source, ranked, capped by SRO_ACTIVITY_HONOR_CAPS). The
caller calls it only for the account's first check-in of the day. A
refusal is logged and dropped: a check-in has nothing to retry from.
================
*/
func (rt *Runtime) EarnAttendanceHonor(c *enterworld.Character, monthKey, day int) {
	if c == nil || rt.HonorAwards == nil {
		return
	}
	_, err := rt.HonorAwards.Earn(honor.Earning{
		CharacterID: c.ID, Source: honor.SourceAttendance,
		Ref: fmt.Sprintf(attendanceHonorRef, c.AccountID, monthKey, day),
	})
	if err != nil {
		log.WithError(err).WithField("character", c.ID).Warn("attendance: check-in honor refused; dropped")
	}
}
