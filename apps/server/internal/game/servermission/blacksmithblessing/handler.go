/*
===========================================================================

handler.go - Blacksmith's Blessing, a reinforcement bonus reward event

Port-only, custom (SRO_SERVER_MISSIONS). A mission's success may unlock
this event (kind blacksmith-blessing). While an instance runs, every
equipment reinforcement in its division (an elixir, or a Magic Cube
supplying one) gets bonusPercentagePoints added to its final chance
(alchemy.ReinforceBonus.Event, after the whole native calculation; a 0%
chance stays 0%, the sum stops at 100%). Stones, Devil's Spirits and
every other alchemy are untouched. Nothing is given to a character:
the bonus is the division's (Board), read at each attempt's own
instant, so every character online or arriving later has it, through
teleports, instances, deaths and reconnections, and offline time never
pauses it.

Several instances may run at once (two successes inside one run): the
bonus is the highest in force, never a sum (owner 2026-12-14), and the
players see one buff (EventBuff, keyed by the kind) until the last ends.
The kind words its own lifecycle lines (EventLifecycleNotices) so an
overlap reads true:

  - the first instance: the engine's "has started!" and the bonus line;
  - another instance while one runs: "increased to" when its bonus is
    higher, else "extended by" when it ends later, else nothing;
  - expiration reminders only from the instance that ends the window;
  - "has ended." only when no instance remains in force.

A cancellation is silent, as for every kind (the engine's policy); its
instance leaves the board and the others go on. A restart does not end
it: the kept window and bonus are all it needs (Resume).

With expBonusPercent (owner 2026-12-21), the blessing also raises the
EXP and SP of every monster kill in its division by that percent of the
kill's own award (action.KillExpEvent, reward_group.go), the highest in
force, as the reinforcement bonus.

===========================================================================
*/
package blacksmithblessing

import (
	"encoding/json"
	"errors"
	"fmt"

	"opensro.online/server/internal/game/servermission"
)

const (
	// Kind is the event kind's name.
	Kind = "blacksmith-blessing"
	// EnvBlessing lets the shard draw the event ("on", "1", "true").
	EnvBlessing = "SRO_BLACKSMITH_BLESSING"
	// BuffIcon is the buff's icon: the v1.696 HUD's event buff for a
	// raised reinforcement success (text UIIT_STT_EVENT_PROBABILITY_UP,
	// "Reinforcement success / %d%% increased"), published by the
	// v1.696 interface import (BUFF_ICON_ART) and used by nothing else.
	// Owner's choice B01 (2026-12-14).
	BuffIcon = "v1696/icon/etc/event_probability_up.ddj"
	// detailBonusLabel and the buff text name the bonus the way the
	// owner's specification does.
	detailBonusLabel = "Reinforcement bonus"
	detailBonusValue = "+%d pp"
	// summaryText is the folded event's line in the panel.
	summaryText    = "+%d pp reinforcement"
	textBuff       = "Equipment reinforcement success rates are increased by %s."
	detailExpLabel = "EXP and SP bonus"
	detailExpValue = "+%d%%"
	textBuffExp    = " EXP and SP from monsters are increased by %d%%."
	// The kind's lines (ASCII only: the game font has no em dash).
	textStartBonus = "Equipment reinforcement success rates increased by %s for %s!"
	textStartExp   = "EXP and SP from monsters increased by %d%% for %s!"
	textIncrease   = "%s increased to %s for %s!"
	textExtend     = "%s extended by %s!"
	textExtendAt   = "%s extended by %s at %s!"
	textEndsIn     = "%s ends in %s!"
	// msPerHalfMinute rounds a span to the nearest minute.
	msPerHalfMinute = msPerMinute / 2
)

// presentationStart is the start lines' (the engine's start category);
// presentationReminder the reminders' (its reminder category).
var (
	presentationStart    = servermission.Presentation{Chat: true, Center: true}
	presentationReminder = servermission.Presentation{Chat: true}
)

/*
================
Handler

Board is the shard's bonus board (one per process, keyed by division);
Validate runs without it. Off keeps the event out of the draw
(EnvBlessing).
================
*/
type Handler struct {
	Board *Board
	Off   bool
}

/*
================
Handler.Available
================
*/
func (h Handler) Available() bool { return !h.Off }

/*
================
state

What an instance keeps: its window, its bonus, and how many of its
reminder leads (longest first) are done (sent or skipped).
================
*/
type state struct {
	StartedAtMs   int64 `json:"startedAtMs"`
	EndsAtMs      int64 `json:"endsAtMs"`
	Bonus         int   `json:"bonus"`
	ExpBonus      int   `json:"expBonus,omitempty"`
	RemindersDone int   `json:"remindersDone,omitempty"`
}

/*
================
Handler.Validate
================
*/
func (Handler) Validate(def servermission.EventDef) error {
	_, err := settingsOf(def)
	return err
}

/*
================
Handler.OwnsLifecycleNotices
================
*/
func (Handler) OwnsLifecycleNotices() bool { return true }

/*
================
Handler.Start

Keeps the instance's window and bonus, says what it changes for the
players, and enters the board once the state is kept.
================
*/
func (h Handler) Start(run *servermission.EventRun) error {
	if h.Board == nil {
		return errors.New("blacksmith-blessing: no bonus board")
	}
	set, err := settingsOf(run.Def)
	if err != nil {
		return err
	}
	st := state{StartedAtMs: run.NowMs, EndsAtMs: run.NowMs + set.durationMs, Bonus: set.bonus, ExpBonus: set.expBonus}
	if run.State, err = json.Marshal(st); err != nil {
		return err
	}
	h.announceStart(run, st)
	h.enter(run, st)
	return nil
}

/*
================
Handler.Resume

After a restart the blessing goes on to the end it already had, silently:
the time the server was down is not given back. A reminder whose time
passed meanwhile is skipped, as the engine does for its own (F8).
================
*/
func (h Handler) Resume(run *servermission.EventRun) bool {
	var st state
	if h.Board == nil || json.Unmarshal(run.State, &st) != nil || run.NowMs >= st.EndsAtMs {
		return false
	}
	set, err := settingsOf(run.Def)
	if err != nil {
		return false
	}
	st.RemindersDone = max(st.RemindersDone, set.dueReminder(st.EndsAtMs, run.NowMs)+1)
	data, err := json.Marshal(st)
	if err != nil {
		return false
	}
	run.State = data
	h.enter(run, st)
	return true
}

/*
================
Handler.enter

The instance enters the board once its running state is kept.
================
*/
func (h Handler) enter(run *servermission.EventRun, st state) {
	board, division := h.Board, run.Division
	entry := Entry{Instance: run.Instance, StartedAtMs: st.StartedAtMs, EndsAtMs: st.EndsAtMs, Bonus: st.Bonus, ExpBonus: st.ExpBonus}
	run.Do(func() { board.Add(division, entry) })
}

/*
================
Handler.announceStart

The first instance in force announces the start; a later one only what
it changes: a higher bonus, else a later end.
================
*/
func (h Handler) announceStart(run *servermission.EventRun, st state) {
	others := h.Board.InForce(run.Division, run.NowMs, run.Instance)
	duration := minutesText(st.EndsAtMs - st.StartedAtMs)
	if len(others) == 0 {
		run.AnnounceStart()
		run.Announce(fmt.Sprintf(textStartBonus, pointsText(st.Bonus), duration), presentationStart)
		if st.ExpBonus > 0 {
			run.Announce(fmt.Sprintf(textStartExp, st.ExpBonus, duration), presentationStart)
		}
		return
	}
	if st.ExpBonus > strongestExp(others) {
		run.Announce(fmt.Sprintf(textStartExp, st.ExpBonus, duration), presentationStart)
	}
	bonus, end := strongest(others)
	switch {
	case st.Bonus > bonus:
		run.Announce(fmt.Sprintf(textIncrease, run.Def.Name, pointsText(st.Bonus), duration), presentationStart)
	case st.EndsAtMs > end && st.Bonus < bonus:
		run.Announce(fmt.Sprintf(textExtendAt, run.Def.Name, minutesText(st.EndsAtMs-end), pointsText(st.Bonus)), presentationStart)
	case st.EndsAtMs > end:
		run.Announce(fmt.Sprintf(textExtend, run.Def.Name, minutesText(st.EndsAtMs-end)), presentationStart)
	}
}

/*
================
Handler.Advance

Ends the instance at its end (announcing it only when no instance
remains in force), else sends its due reminder.
================
*/
func (h Handler) Advance(run *servermission.EventRun) (bool, error) {
	var st state
	if err := json.Unmarshal(run.State, &st); err != nil {
		return false, fmt.Errorf("%s state: %w", Kind, err)
	}
	if run.NowMs >= st.EndsAtMs {
		if h.endsWindow(run, st) {
			run.AnnounceEnd()
		}
		h.leave(run)
		return true, nil
	}
	set, err := settingsOf(run.Def)
	if err != nil {
		return false, err
	}
	return false, h.remind(run, &st, set)
}

/*
================
Handler.remind

The reminder that is due (only the latest when the step came late; the
earlier ones are skipped, as the engine does for its own), announced
only when this instance ends the effective window.
================
*/
func (h Handler) remind(run *servermission.EventRun, st *state, set settings) error {
	due := set.dueReminder(st.EndsAtMs, run.NowMs)
	if due < st.RemindersDone {
		return nil
	}
	st.RemindersDone = due + 1
	data, err := json.Marshal(st)
	if err != nil {
		return err
	}
	run.State = data
	if h.endsWindow(run, *st) {
		run.Announce(fmt.Sprintf(textEndsIn, run.Def.Name, minutesText(int64(set.reminders[due])*msPerMinute)), presentationReminder)
	}
	return nil
}

/*
================
Handler.endsWindow

Whether no other instance on the board ends after this one (an equal
end goes to the higher instance id), so exactly one instance speaks for
the window's reminders and its end, even when several end in one step.
An instance that ended earlier and is not removed yet ends before this
one, so it never silences it.
================
*/
func (h Handler) endsWindow(run *servermission.EventRun, st state) bool {
	if h.Board == nil {
		return true
	}
	for _, e := range h.Board.Others(run.Division, run.Instance) {
		if e.EndsAtMs > st.EndsAtMs || e.EndsAtMs == st.EndsAtMs && e.Instance > run.Instance {
			return false
		}
	}
	return true
}

/*
================
Handler.Cancel

The instance leaves the board once its cancellation is kept; the
others go on. Silent, as every cancellation.
================
*/
func (h Handler) Cancel(run *servermission.EventRun, _ string) {
	h.leave(run)
}

/*
================
Handler.leave
================
*/
func (h Handler) leave(run *servermission.EventRun) {
	if h.Board == nil {
		return
	}
	board, division, instance, now := h.Board, run.Division, run.Instance, run.NowMs
	run.Do(func() { board.Remove(division, instance, now) })
}

/*
================
Handler.Display

The panel's bonus line, the gauge's end (the engine's time-based gauge),
and the buff-board slot.
================
*/
func (Handler) Display(def servermission.EventDef, raw json.RawMessage) servermission.EventProgress {
	var st state
	if err := json.Unmarshal(raw, &st); err != nil {
		return servermission.EventProgress{}
	}
	details := []servermission.DetailRow{
		{Label: detailBonusLabel, Value: fmt.Sprintf(detailBonusValue, st.Bonus), Tone: servermission.ToneGood},
	}
	text := fmt.Sprintf(textBuff, pointsText(st.Bonus))
	if st.ExpBonus > 0 {
		details = append(details, servermission.DetailRow{Label: detailExpLabel, Value: fmt.Sprintf(detailExpValue, st.ExpBonus), Tone: servermission.ToneGood})
		text += fmt.Sprintf(textBuffExp, st.ExpBonus)
	}
	return servermission.EventProgress{
		EndsAtMs: st.EndsAtMs,
		Summary:  fmt.Sprintf(summaryText, st.Bonus),
		Details:  details,
		Buff: &servermission.EventBuff{Key: Kind, Icon: BuffIcon, Title: def.Name,
			Text: text, Level: int64(st.Bonus), UntilMs: st.EndsAtMs},
	}
}

/*
================
strongest

The highest bonus among entries and the latest end.
================
*/
func strongest(entries []Entry) (int, int64) {
	bonus, end := 0, int64(0)
	for _, e := range entries {
		bonus, end = max(bonus, e.Bonus), max(end, e.EndsAtMs)
	}
	return bonus, end
}

/*
================
strongestExp

The highest kill EXP bonus among entries.
================
*/
func strongestExp(entries []Entry) int {
	bonus := 0
	for _, e := range entries {
		bonus = max(bonus, e.ExpBonus)
	}
	return bonus
}

/*
================
pointsText
================
*/
func pointsText(points int) string {
	if points == 1 {
		return "1 percentage point"
	}
	return fmt.Sprintf("%d percentage points", points)
}

/*
================
minutesText

A span as whole minutes, the nearest one and never under one.
================
*/
func minutesText(ms int64) string {
	minutes := max(1, (ms+msPerHalfMinute)/msPerMinute)
	if minutes == 1 {
		return "1 minute"
	}
	return fmt.Sprintf("%d minutes", minutes)
}
