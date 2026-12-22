/*
===========================================================================

notices.go - the engine's announcements

Port-only, custom (SRO_SERVER_MISSIONS). The engine emits typed notices;
the wiring turns them into frames (cmd/services/sro-gameworld). Each
category carries the presentation the spec's notification table asks
for (spec §8, D41-D42): whether the line goes to the chat log and
whether it also takes the centre of the screen. Notices are emitted only
after the state that produced them is kept, and the state records what
was sent, so a retried step or a restart never repeats one; a stale one
(a reminder whose time passed while the server was down) is skipped.

The English lines are illustrative copy (spec §7).

===========================================================================
*/
package servermission

import "fmt"

/*
================
Category
================
*/
type Category uint8

const (
	CategoryMissionStart Category = iota + 1
	CategoryMissionSuccess
	CategoryMissionFailed
	CategoryEventReminder
	CategoryEventStart
	CategoryEventEnd
	// CategoryEvent is an event handler's own notice (EventRun.Announce),
	// with the presentation the handler gives.
	CategoryEvent
)

/*
================
Presentation
================
*/
type Presentation struct {
	Chat, Center bool
	// Log is the bottom-right message log alone: no banner, no chat
	// window (an Enraged kill's ranking, owner 2026-12-22).
	Log bool
}

/*
================
Notice
================
*/
type Notice struct {
	Division     string
	Category     Category
	Text         string
	Presentation Presentation
}

// categoryPresentation is the spec's table (§8) for the engine's own
// categories; the event kinds' categories (spawn, kill, expiry) come with
// their handlers.
var categoryPresentation = map[Category]Presentation{
	CategoryMissionStart:   {Chat: true, Center: true},
	CategoryMissionSuccess: {Chat: true, Center: true},
	CategoryMissionFailed:  {Chat: true},
	CategoryEventReminder:  {Chat: true},
	CategoryEventStart:     {Chat: true, Center: true},
	CategoryEventEnd:       {Chat: true},
}

// The lines.
const (
	textMissionStart   = "New Server Mission: %s (0/%d). Time limit: %s."
	textMissionSuccess = "Server Mission complete: %s! Reward event: %s, in %s."
	textMissionFailed  = "Server Mission failed: %s (%d/%d)."
	textEventReminder  = "%s starts in %s."
	textEventStart     = "%s has started!"
	textEventEnd       = "%s has ended."
)

/*
================
step.notify
================
*/
func (s *step) notify(category Category, format string, args ...any) {
	s.notices = append(s.notices, Notice{Division: s.e.deps.Division, Category: category,
		Text: fmt.Sprintf(format, args...), Presentation: categoryPresentation[category]})
}

/*
================
spanText

A duration as players read it: whole hours, or minutes under two hours.
================
*/
func spanText(ms int64) string {
	minutes := (ms + msPerMinute - 1) / msPerMinute
	switch {
	case minutes >= 120 && minutes%60 == 0:
		return fmt.Sprintf("%d h", minutes/60)
	case minutes == 1:
		return "1 min"
	}
	return fmt.Sprintf("%d min", minutes)
}
