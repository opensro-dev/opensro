/*
===========================================================================

tombgate.go - the Gate of the Sarin Tribe opens on its schedule (#4135)

The Qin-Shi tomb's floor-4 gate (the STORE_TQ_SNAKEGATE building, its
link down to floor 5) is a schedule job on the v1.188 game server,
SCHEDULE_DEF_CHINS_TOMB. The job's start links the gate's teleport and
tells every world notice kind 0x0C10; its end clears the link and
sends 0x0C11. A cleared link is a link the gate does not have, so a
traveller outside the window is refused as for a missing link.
The v1.696 client shows the two kinds as UIIT_TQ_F4_TELEPORT_OPEN and
_CLOSE ("Gate of Sarin Tribe has opened/closed", in v1.150's own
textuisystem) on the banner and in chat (v1.696 client 0x300C cases
0xDA07B8 and 0xDA082B, a client-labelled citation); this port sends
their low bytes on v1.150's 0x3058 event notice, as the Roc's
countdowns do (roc.go), and the browser client decodes them.

The windows are the native rows for this job's define, from the
#4490 audit's vSRO record: the gate opens daily at 10:59:12 and again
at 13:59:12, for 600 seconds each (#5719). The port first ran an
owner-chosen hourly stand-in (2026-11-23), picked while the only rows
on file were another shard's, whose windows would barely ever close
the gate; the audit's rows supersede it.

The gate rides the shipped tomb's switch (SRO_QINSHI_TOMB): with the
tomb off there is no link to schedule.

===========================================================================
*/
package action

import (
	"fmt"
	"sync"
	"time"

	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/social/chat"
	"opensro.online/server/internal/game/world/instance"
	"opensro.online/server/internal/game/world/schedule"
	"opensro.online/server/internal/game/world/simulation"
)

const (
	// Port-only, custom. Offer the beta gate in four time zones.
	EnvSarinExtended  = "SRO_SARIN_EXTENDED"
	sarinBetaStart    = 5 * 3600
	sarinBetaInterval = 6 * 3600
	sarinBetaCount    = 4
	sarinBetaDuration = 20 * time.Minute
	sarinClock        = "15:04:05 UTC"
	// tombGateSource is the teleport row whose link the job sets:
	// teleportdata row 125, the teleport of building 23280,
	// STORE_TQ_SNAKEGATE (teleportbuilding). The catalogue keys a
	// source by its row's code, not its building's.
	tombGateSource = "GATE_JINSI_04x01-bldg"
	// tombGateBuildingRef is that building's ref, which the test pins.
	tombGateBuildingRef = 23280

	// The 0x3058 kinds: the low bytes of the later 0x0C10 and 0x0C11.
	tombGateKindOpened byte = 0x10
	tombGateKindClosed byte = 0x11

	// The native windows' starts, in seconds after midnight on the
	// shard's local clock (the audit record's 10:59:12 and 13:59:12),
	// and how long each opening lasts (the record's 600 s).
	tombGateFirstStartSecond  = 10*3600 + 59*60 + 12
	tombGateSecondStartSecond = 13*3600 + 59*60 + 12
	tombGateDuration          = 10 * time.Minute
)

/*
================
tombGateWindows

Port-only extended hours use UTC independently of host time and DST.
================
*/
func (g *tombGateRuntime) tombGateWindows() []schedule.Window {
	if g.extended {
		var windows [sarinBetaCount]schedule.Window
		for i := range windows {
			windows[i] = schedule.Window{Every: schedule.Daily, StartSecond: sarinBetaStart + i*sarinBetaInterval, Duration: sarinBetaDuration}
		}
		return windows[:]
	}
	return []schedule.Window{
		{Every: schedule.Daily, StartSecond: tombGateFirstStartSecond, Duration: tombGateDuration},
		{Every: schedule.Daily, StartSecond: tombGateSecondStartSecond, Duration: tombGateDuration},
	}
}

/*
================
tombGateOpenAt

Whether either of the gate's windows holds t, read on the shard's
local clock: inside one, the native job has the gate's link set.
================
*/
func (g *tombGateRuntime) tombGateOpenAt(t time.Time) bool {
	_, in := g.tombGateOpeningAt(t)
	return in
}

/*
================
tombGateOpeningAt

The start of the window holding t, in Unix milliseconds: the identity
of one opening, whose Floor 5 and Floor 6 layers every entrant shares
(tomb_instance.go). False outside every window.
================
*/
func (g *tombGateRuntime) tombGateOpeningAt(t time.Time) (int64, bool) {
	for _, window := range g.tombGateWindows() {
		if start, _, in := window.Current(t, g.loc); in {
			return start.UnixMilli(), true
		}
	}
	return 0, false
}

/*
================
tombGateRuntime

The gate's last observed state, so the tick announces each edge once,
and each division's Floor 5 layer of the opening it was opened for.
================
*/
type tombGateRuntime struct {
	extended bool
	mu       sync.Mutex
	loc      *time.Location
	known    bool
	open     bool
	// floor5 is each division's shared Floor 5 layer and the opening
	// (tombGateOpeningAt) it belongs to.
	floor5 map[string]tombOpening
}

/*
================
tombOpening

One opening's shared Floor 5 layer.
================
*/
type tombOpening struct {
	startMs int64
	lease   instance.Lease
}

/*
================
ConfigureTombGate

Turns the schedule on with the shipped tomb (SRO_QINSHI_TOMB). Off
leaves rt.tombGate nil: the gate's link, where the build carries it,
is never refused here and nothing is announced.
================
*/
func (rt *Runtime) ConfigureTombGate(enabled bool) {
	if !enabled {
		rt.tombGate = nil
		return
	}
	rt.tombGate = &tombGateRuntime{loc: time.Local}
	if SarinExtended() {
		rt.tombGate.extended = true
		rt.tombGate.loc = time.UTC
	}
}

/*
================
tombGateShut

True when source is the Sarin gate and its window is closed: the
native job has cleared the gate's link.
================
*/
func (rt *Runtime) tombGateShut(source string) bool {
	g := rt.tombGate
	if g == nil || source != tombGateSource {
		return false
	}
	return !g.tombGateOpenAt(rt.Now())
}

// SarinExtended also drives the exported shard rules.
func SarinExtended() bool { return transportSwitch(EnvSarinExtended) }

/*
================
tombGateRefusal - preserve the normal portal response and explain the schedule.
================
*/
func (rt *Runtime) tombGateRefusal() OpResult {
	g, now := rt.tombGate, rt.Now()
	var next time.Time
	var duration time.Duration
	for _, window := range g.tombGateWindows() {
		start := window.Next(now, g.loc)
		if next.IsZero() || start.Before(next) {
			next, duration = start, window.Duration
		}
	}
	text := fmt.Sprintf("Sarin Gate is closed. Floor 5 opens at %s for %d minutes (in %s).",
		next.UTC().Format(sarinClock), duration/time.Minute, next.Sub(now).Round(time.Second))
	out := portalFailure(2)
	out.Frames = append(out.Frames, wire.Frame{Opcode: chat.OpChatBroadcast, Payload: chat.EncodeChatNotice(text)})
	return out
}

/*
================
advanceTombGate

The tick step: at each window edge every division hears the gate open
or close. A server that boots inside a window announces it, as the
schedule executor starts a job whose row is current; one that boots
outside has nothing to say.
================
*/
func (rt *Runtime) advanceTombGate(int64) []simulation.DivisionFrames {
	g := rt.tombGate
	if g == nil || rt.Monsters == nil {
		return nil
	}
	in := g.tombGateOpenAt(rt.Now())
	g.mu.Lock()
	first := !g.known
	changed := first || g.open != in
	g.known, g.open = true, in
	g.mu.Unlock()
	if !changed || first && !in {
		return nil
	}
	kind := tombGateKindClosed
	if in {
		kind = tombGateKindOpened
	}
	var out []simulation.DivisionFrames
	for _, population := range rt.Monsters.OpenWorldPopulations() {
		out = append(out, simulation.DivisionFrames{DivisionID: population.Division,
			Frames: []simulation.Frame{{Opcode: opEventNotice, Payload: []byte{kind}}}})
	}
	return out
}
