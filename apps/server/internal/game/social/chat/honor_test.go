/*
===========================================================================

honor_test.go - the /honor balance line

"/honor" in any case answers the speaker's permanent balance, weekly score
and honor day; extra words answer the usage; any other line is not the command.

===========================================================================
*/
package chat_test

import (
	"bytes"
	"math"
	"testing"
	"time"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/social/chat"
)

/*
================
TestHonorCommandAnswersTheBalance
================
*/
func TestHonorCommandAnswersTheBalance(t *testing.T) {
	character := &enterworld.Character{ID: 7, Name: "Hero"}
	asked := 0
	standing := func(c *enterworld.Character) chat.HonorStanding {
		asked++
		if c.ID != 7 {
			t.Fatalf("standing asked for %d", c.ID)
		}
		return chat.HonorStanding{Permanent: 1500, Weekly: 300}
	}
	for _, line := range []string{"/honor", "/HONOR", "  /Honor  "} {
		answer, handled := chat.HonorCommand(character, line, standing)
		if !handled || answer != "Activity Honor: 1500 (this week: 300)." {
			t.Fatalf("%q answered %q (handled %v)", line, answer, handled)
		}
	}
	if answer, handled := chat.HonorCommand(character, "/honor please", standing); !handled || answer != "Usage: /honor" {
		t.Fatalf("extra words answered %q (handled %v)", answer, handled)
	}
	for _, line := range []string{"honor", "/honors", "hello /honor", ""} {
		if _, handled := chat.HonorCommand(character, line, standing); handled {
			t.Fatalf("%q was taken as the command", line)
		}
	}
	if asked != 3 {
		t.Fatalf("standing read %d times, want 3", asked)
	}
}

/*
================
TestHonorCommandAnswersToday

The honor day against its limit and the time to the next one, rounded up to
the minute; without a limit only what was earned. The longest answer still
fits a status line.
================
*/
func TestHonorCommandAnswersToday(t *testing.T) {
	const (
		statusLine = 100
		billion    = 1_000_000_000
	)
	for _, row := range []struct {
		standing chat.HonorStanding
		want     string
	}{
		{chat.HonorStanding{Permanent: 607, Weekly: 44, Today: 25, DayLimit: 40, Limited: true, ResetIn: 6*time.Hour + 44*time.Minute + time.Second, TodayKnown: true},
			"Activity Honor: 607 (this week: 44). Today: 25 of 40, resets in 6 h 45 min."},
		{chat.HonorStanding{Permanent: 607, Weekly: 44, Today: 25, ResetIn: time.Millisecond, TodayKnown: true},
			"Activity Honor: 607 (this week: 44). Today: 25, resets in 0 h 1 min."},
		{chat.HonorStanding{Permanent: 1234567, Weekly: 12345, Today: 1000, DayLimit: 1000, Limited: true, ResetIn: 24 * time.Hour, TodayKnown: true},
			"Activity Honor: 1234567 (this week: 12345). Today: 1000 of 1000, resets in 24 h 0 min."},
		{chat.HonorStanding{Permanent: 607, Limited: true, ResetIn: time.Hour, TodayKnown: true},
			"Activity Honor: 607 (this week: 0). Today: 0 of 0, resets in 1 h 0 min."},
		{chat.HonorStanding{Permanent: billion, Weekly: billion, Today: billion, DayLimit: billion, Limited: true, ResetIn: 24*time.Hour - time.Minute, TodayKnown: true},
			"Activity Honor: 1000000000. Today: 1000000000 of 1000000000, resets in 23 h 59 min."},
		{chat.HonorStanding{Permanent: math.MaxInt64, Weekly: 1, Today: math.MaxInt64, DayLimit: math.MaxInt64, Limited: true, ResetIn: time.Hour, TodayKnown: true},
			"Activity Honor: 9223372036854775807 (this week: 1)."},
	} {
		answer, _ := chat.HonorCommand(&enterworld.Character{}, "/honor", func(*enterworld.Character) chat.HonorStanding { return row.standing })
		if answer != row.want || len(answer) > statusLine {
			t.Fatalf("answered %q, want %q", answer, row.want)
		}
	}
}

/*
================
TestHonorAnswerIsAStatusLine

The /honor answer rides the status channel, as the award and purchase
lines do: the message log of the one player it is sent to, never a
named chat line from "Honor" that a player could click and whisper
(owner, 2026-12-11), and never the shard notice banner.
================
*/
func TestHonorAnswerIsAStatusLine(t *testing.T) {
	const answer = "Activity Honor: 1500 (this week: 300)."
	body := chat.HonorAnswer(answer)
	if _, _, _, named := chat.DecodeChatBroadcastNamed(body); named {
		t.Fatalf("the answer decodes as a named chat line: % x", body)
	}
	if !bytes.Equal(body, wire.StatusNotificationFrame(answer).Payload) || body[0] != wire.StatusNoticeChannel {
		t.Fatalf("answer body % x, want the status line", body)
	}
}
