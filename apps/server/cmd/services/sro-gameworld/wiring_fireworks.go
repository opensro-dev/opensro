/*
===========================================================================

wiring_fireworks.go - the firework shows on the GameWorld

Port-only, custom. SRO_FIREWORKS is "off" (the default) or the last day,
as 2027-01-03, on which players may start a show with /fireworks; the day
ends at midnight UTC. On, the chat line reaches the division's shows
(game/fireworks), a started show goes to the whole division on the next
tick, and every entry and re-entered scene hears the shows still running.
Off, nothing is wired and no frame is sent.

===========================================================================
*/
package main

import (
	"math/rand/v2"
	"os"
	"strings"
	"sync"

	log "github.com/sirupsen/logrus"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/fireworks"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/simulation"
)

const (
	// envFireworks holds "off" or the last day of the shows.
	envFireworks = "SRO_FIREWORKS"
	// fireworksOff is the native value.
	fireworksOff = "off"
	// fireworksHookName names the tick hook in slow-hook reports.
	fireworksHookName = "fireworks"
)

/*
================
fireworkShows

The division's shows and the frames of those started since the last tick.
================
*/
type fireworkShows struct {
	shows    *fireworks.Shows
	division string
	mu       sync.Mutex
	outbox   []simulation.Frame
}

/*
================
fireworksLastDay

The setting's day, "" while off.
================
*/
func fireworksLastDay() string {
	day := strings.TrimSpace(os.Getenv(envFireworks))
	if strings.EqualFold(day, fireworksOff) {
		return ""
	}
	return day
}

/*
================
openFireworks

Nil while off; a value that is neither off nor a date stops the boot.
================
*/
func openFireworks(division string) (*fireworkShows, error) {
	day := fireworksLastDay()
	if day == "" {
		return nil, nil
	}
	untilMs, err := fireworks.ParseLastDay(day)
	if err != nil {
		return nil, err
	}
	log.Infof("fireworks: /fireworks on for %s until the end of %s UTC (%s, port-only, custom)", division, day, envFireworks)
	return &fireworkShows{division: division, shows: fireworks.New(untilMs, rand.Uint32)}, nil
}

/*
================
gameplayPlane.wireFireworks

The chat line and the entry frames; nothing while off.
================
*/
func (game *gameplayPlane) wireFireworks() {
	if game.fireworks == nil {
		return
	}
	game.chat.Fireworks = game.startFireworks
	entry, reentry := game.deps.EntryEventFrames, game.deps.SceneReentryFrames
	game.deps.EntryEventFrames = func(division string, character *enterworld.Character) []enterworld.Packet {
		var packets []enterworld.Packet
		if entry != nil {
			packets = entry(division, character)
		}
		for _, frame := range game.fireworks.running(division, game.items.Now().UnixMilli()) {
			packets = append(packets, enterworld.NewPacket(frame.Opcode, frame.Payload))
		}
		return packets
	}
	game.deps.SceneReentryFrames = func(division string, character *enterworld.Character) []wire.Frame {
		var frames []wire.Frame
		if reentry != nil {
			frames = reentry(division, character)
		}
		return append(frames, game.fireworks.running(division, game.items.Now().UnixMilli())...)
	}
}

/*
================
gameplayPlane.startFireworks

One /fireworks line: the place first, then the shows' own limits. The show
carries the name chat shows: the alias of a player dressed in a job suit.
================
*/
func (game *gameplayPlane) startFireworks(division string, c *enterworld.Character) string {
	if c == nil || division != game.fireworks.division {
		return ""
	}
	request := fireworks.Request{Account: c.AccountID, NowMs: game.items.Now().UnixMilli()}
	game.deps.Read(division, func() {
		request.Name, request.GM = enterworld.PartyMemberName(c), c.GMPrivilege
		request.At, request.Refused = game.items.FireworkSpot(division, c, request.NowMs)
	})
	return game.fireworks.start(request)
}

/*
================
fireworkShows.start
================
*/
func (f *fireworkShows) start(request fireworks.Request) string {
	show, answer, started := f.shows.Start(request)
	if !started {
		return answer
	}
	frame := fireworks.Frame(show, request.NowMs)
	f.mu.Lock()
	defer f.mu.Unlock()
	f.outbox = append(f.outbox, simulation.Frame{Opcode: frame.Opcode, Payload: frame.Payload})
	return answer
}

/*
================
fireworkShows.running
================
*/
func (f *fireworkShows) running(division string, nowMs int64) []wire.Frame {
	if division != f.division {
		return nil
	}
	var frames []wire.Frame
	for _, show := range f.shows.Running(nowMs) {
		frames = append(frames, fireworks.Frame(show, nowMs))
	}
	return frames
}

/*
================
fireworkShows.tick
================
*/
func (f *fireworkShows) tick(int64) []simulation.DivisionFrames {
	f.mu.Lock()
	defer f.mu.Unlock()
	if len(f.outbox) == 0 {
		return nil
	}
	out := []simulation.DivisionFrames{{DivisionID: f.division, Frames: f.outbox}}
	f.outbox = nil
	return out
}

/*
================
fireworkHooks
================
*/
func fireworkHooks(f *fireworkShows) []simulation.NamedTickHook {
	if f == nil {
		return nil
	}
	return []simulation.NamedTickHook{{Name: fireworksHookName, Hook: f.tick}}
}
