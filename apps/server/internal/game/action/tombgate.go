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
	"sync"
	"time"

	"opensro.online/server/internal/game/world/instance"
	"opensro.online/server/internal/game/world/schedule"
	"opensro.online/server/internal/game/world/simulation"
)

const (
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

The gate's schedule rows: the job's two daily windows.
================
*/
func tombGateWindows() []schedule.Window {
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
func tombGateOpenAt(t time.Time, loc *time.Location) bool {
	_, in := tombGateOpeningAt(t, loc)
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
func tombGateOpeningAt(t time.Time, loc *time.Location) (int64, bool) {
	for _, window := range tombGateWindows() {
		if start, _, in := window.Current(t, loc); in {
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
	mu    sync.Mutex
	loc   *time.Location
	known bool
	open  bool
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
	return !tombGateOpenAt(rt.Now(), g.loc)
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
	in := tombGateOpenAt(rt.Now(), g.loc)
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
