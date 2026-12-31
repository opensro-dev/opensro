/*
===========================================================================

view.go - what the client's Server Mission gauge and panel are shown

Port-only, custom (SRO_SERVER_MISSIONS). The engine's state as the
client sees it (spec §9, owner decisions F44-F49): the mission cycle,
the event instances the state keeps, and the absolute deadlines the
client counts down from serverNowMs (no per-second timer frame).

Two kinds of sync go out (the wiring sends them as wire.ServerMissionFrame):

	state     the whole view: at login, and at once after any step that
	          changed more than the mission's progress (a phase change);
	progress  the mission's count alone, after a step that only moved it;
	          the wiring sends at most one a second, the latest.

Both carry the record's Generation and Revision: the client keeps the
highest (generation, revision) it has seen and drops an older frame, so
a late progress cannot overwrite a newer phase or mission. An event's
identity exists in the state only once a mission succeeded, so nothing
here can reveal it earlier.

Names and descriptions are the operator file's, verbatim (F48), cut to
the byte budgets below so a frame stays small.

Every state sync stays inside the client decoder's bounds (its worker's
server-mission.ts: SYNC_BYTES_MAX and EVENTS_MAX): the decoder refuses a
frame past them, and a refused frame ends the session. A state is
durable, so an unbounded view would end every login and re-entry of the
division. encodeView is the one encoder of every state sync and sheds
what the panel can lose before what the gauge needs (encodeView).

===========================================================================
*/
package servermission

import (
	"bytes"
	"encoding/json"
	"math"
	"slices"
	"unicode/utf8"

	"opensro.online/server/internal/domain"
)

const (
	// SyncState and SyncProgress name the two kinds of sync frame.
	SyncState    = "state"
	SyncProgress = "progress"
	// viewNameBytesMax and viewDescriptionBytesMax cut the operator
	// file's text in a view (UTF-8, on a rune boundary).
	viewNameBytesMax        = 64
	viewDescriptionBytesMax = 512
	// viewDetailBytesMax cuts a detail row's label and value.
	viewDetailBytesMax = 64
	// viewUnitBytesMax, viewSummaryBytesMax and viewBadgeBytesMax cut a
	// counter's unit, a folded event's summary and a row's badge (the
	// client's decoder holds the same bounds).
	viewUnitBytesMax    = 16
	viewSummaryBytesMax = 64
	viewBadgeBytesMax   = 8
	// viewGuideBytesMax cuts a zone's hunting-ground codename (the
	// client's decoder holds the same bound).
	viewGuideBytesMax = 64
	// viewRegionUnits is an outdoor region's width in world units, and
	// viewDungeonRegion the region id bit of a dungeon (never a map
	// zone's). viewZoneRadiusMax bounds a zone's radius (2 km).
	viewRegionUnits   = 1920
	viewDungeonRegion = 0x8000
	viewZoneRadiusMax = 20000
	// viewBuffKeyBytesMax, viewBuffIconBytesMax and viewBuffTextBytesMax
	// bound an event buff (EventBuff): a key or an icon past its bound is
	// not cut but dropped with its buff (a cut name would name another
	// slot or no image); the title is cut as a name, the text to its own
	// budget. The client's decoder holds the same bounds.
	viewBuffKeyBytesMax  = 32
	viewBuffIconBytesMax = 128
	viewBuffTextBytesMax = 256
	// viewBytesMax and viewEventsMax are the client decoder's bounds (its
	// worker's server-mission.ts SYNC_BYTES_MAX, EVENTS_MAX): it refuses a
	// sync past either, and a refused frame ends the session.
	viewBytesMax  = 32 * 1024
	viewEventsMax = 64
	// runningRank, scheduledRank and endedRank order the events an
	// oversized view keeps (liveRank).
	runningRank   = 0
	scheduledRank = 1
	endedRank     = 2
)

/*
================
View

The state sync. Mission is the current cycle (active, or succeeded and
cooling down); Previous the cycle before it, for the last result.
================
*/
type View struct {
	Kind        string       `json:"kind"`
	Generation  int64        `json:"generation"`
	Revision    int64        `json:"revision"`
	ServerNowMs int64        `json:"serverNowMs"`
	Mission     *MissionView `json:"mission,omitempty"`
	Previous    *MissionView `json:"previous,omitempty"`
	Events      []EventView  `json:"events"`
}

/*
================
MissionView
================
*/
type MissionView struct {
	Instance    int64  `json:"instance"`
	Name        string `json:"name"`
	Description string `json:"description"`
	// Unit names what Progress counts ("items"), from the definition;
	// absent when the file sets none.
	Unit            string `json:"unit,omitempty"`
	Status          string `json:"status"`
	Progress        int64  `json:"progress"`
	Target          int64  `json:"target"`
	StartedAtMs     int64  `json:"startedAtMs"`
	ExpiresAtMs     int64  `json:"expiresAtMs"`
	EndedAtMs       int64  `json:"endedAtMs"`
	CooldownUntilMs int64  `json:"cooldownUntilMs"`
}

/*
================
EventView

One event instance. Done/Total and EndsAtMs come from the kind's
EventDisplayer (zero when the kind shows none).
================
*/
type EventView struct {
	Instance    int64  `json:"instance"`
	Mission     int64  `json:"mission"`
	Name        string `json:"name"`
	Description string `json:"description"`
	Status      string `json:"status"`
	// ScheduledAtMs is when the success scheduled it: the preparation's
	// countdown runs from it to StartAtMs.
	ScheduledAtMs int64 `json:"scheduledAtMs"`
	StartAtMs     int64 `json:"startAtMs"`
	StartedAtMs   int64 `json:"startedAtMs"`
	EndedAtMs     int64 `json:"endedAtMs"`
	Done          int64 `json:"done"`
	Total         int64 `json:"total"`
	EndsAtMs      int64 `json:"endsAtMs"`
	// Unit and Summary are the kind's counter unit and folded line
	// (EventProgress); absent when empty. A client that predates them
	// ignores the fields.
	Unit    string `json:"unit,omitempty"`
	Summary string `json:"summary,omitempty"`
	// Details are the kind's own panel lines (EventProgress.Details).
	Details []DetailView `json:"details,omitempty"`
	// Zones are the kind's world map areas (EventProgress.Zones). A
	// client that predates them ignores the field.
	Zones []ZoneView `json:"zones,omitempty"`
	// Buff is the kind's buff-board slot while it runs
	// (EventProgress.Buff); absent otherwise. A client that predates it
	// ignores the field.
	Buff *BuffView `json:"buff,omitempty"`
}

/*
================
BuffView

An event buff as the client reads it (EventBuff).
================
*/
type BuffView struct {
	Key     string `json:"key"`
	Icon    string `json:"icon"`
	Title   string `json:"title"`
	Text    string `json:"text"`
	Level   int64  `json:"level"`
	UntilMs int64  `json:"untilMs"`
}

/*
================
DetailView

One detail row as the client reads it.
================
*/
type DetailView struct {
	Label     string `json:"label"`
	Value     string `json:"value"`
	Tone      string `json:"tone"`
	UntilMs   int64  `json:"untilMs"`
	Badge     string `json:"badge,omitempty"`
	BadgeTone string `json:"badgeTone,omitempty"`
	Zone      int    `json:"zone,omitempty"`
}

/*
================
ZoneView

One map zone as the client reads it (MapZone), in whole world units,
and its hunting ground when it names one (a client that predates it
ignores the field and draws a circle of the radius).
================
*/
type ZoneView struct {
	RegionID int64  `json:"regionId"`
	X        int64  `json:"x"`
	Z        int64  `json:"z"`
	Radius   int64  `json:"radius"`
	Guide    string `json:"guide,omitempty"`
	Tone     string `json:"tone,omitempty"`
	Marker   string `json:"marker,omitempty"`
}

/*
================
ProgressView

The progress sync: the mission instance's count.
================
*/
type ProgressView struct {
	Kind        string `json:"kind"`
	Generation  int64  `json:"generation"`
	Revision    int64  `json:"revision"`
	ServerNowMs int64  `json:"serverNowMs"`
	Instance    int64  `json:"instance"`
	Progress    int64  `json:"progress"`
}

/*
================
Sync

One sync the engine publishes after a kept step: Progress true when the
step only moved the active mission's count. Payload is the frame body.
================
*/
type Sync struct {
	Division string
	Progress bool
	Payload  []byte
}

/*
================
Engine.Snapshot

The state sync for a player entering the world, at nowMs.
================
*/
func (e *Engine) Snapshot(nowMs int64) []byte {
	e.mu.Lock()
	defer e.mu.Unlock()
	return encodeView(viewOf(e.state, e.deps.Handlers, nowMs))
}

/*
================
encodeView

The view's sync body, always inside the client's bounds (viewBytesMax,
viewEventsMax). A view past them sheds, in this order and only until it
fits: the events' details (only the panel shows them), the ended events,
oldest first (the panel's history), the events' descriptions, then the
live events past what fits, scheduled ones before running ones. The
state keeps every event; only what this frame shows shrinks.
================
*/
func encodeView(v View) []byte {
	v.Events = slices.Clone(v.Events)
	if body, ok := boundedView(v); ok {
		return body
	}
	for i := range v.Events {
		v.Events[i].Details, v.Events[i].Zones, v.Events[i].Summary = nil, nil, ""
	}
	for {
		if body, ok := boundedView(v); ok {
			return body
		}
		oldest := oldestEndedEvent(v.Events)
		if oldest < 0 {
			break
		}
		v.Events = slices.Delete(v.Events, oldest, oldest+1)
	}
	for i := range v.Events {
		v.Events[i].Description = ""
	}
	slices.SortStableFunc(v.Events, func(a, b EventView) int {
		return liveRank(a.Status) - liveRank(b.Status)
	})
	v.Events = v.Events[:min(len(v.Events), viewEventsMax)]
	for {
		body, ok := boundedView(v)
		if ok || len(v.Events) == 0 {
			return body
		}
		v.Events = v.Events[:len(v.Events)-1]
	}
}

/*
================
boundedView

The view's JSON and whether it is inside the client's bounds. Text is
not HTML-escaped: the client reads JSON, and "<" escaped is six bytes.
================
*/
func boundedView(v View) ([]byte, bool) {
	var out bytes.Buffer
	encoder := json.NewEncoder(&out)
	encoder.SetEscapeHTML(false)
	if err := encoder.Encode(v); err != nil {
		return nil, false
	}
	body := bytes.TrimSuffix(out.Bytes(), []byte("\n"))
	return body, len(body) <= viewBytesMax && len(v.Events) <= viewEventsMax
}

/*
================
oldestEndedEvent

The index of the ended event that ended first; -1 when none ended.
================
*/
func oldestEndedEvent(events []EventView) int {
	oldest := -1
	for i, event := range events {
		if liveRank(event.Status) != endedRank {
			continue
		}
		if oldest < 0 || event.EndedAtMs < events[oldest].EndedAtMs {
			oldest = i
		}
	}
	return oldest
}

/*
================
liveRank

The order an oversized view keeps events in: running, then scheduled,
then ended.
================
*/
func liveRank(status string) int {
	switch status {
	case domain.ServerEventRunning:
		return runningRank
	case domain.ServerEventScheduled:
		return scheduledRank
	}
	return endedRank
}

/*
================
Engine.publishLocked

The sync of a kept step that changed the state (before is the state it
replaced): a progress sync when only the active mission's count moved,
else the whole view.
================
*/
func (e *Engine) publishLocked(before domain.ServerMissionState, nowMs int64) {
	if e.deps.Publish == nil {
		return
	}
	sync := Sync{Division: e.deps.Division}
	if progressOnly(before, e.state) {
		m := e.state.Mission
		sync.Progress = true
		sync.Payload, _ = json.Marshal(ProgressView{Kind: SyncProgress, Generation: e.state.Generation,
			Revision: e.state.Revision, ServerNowMs: nowMs, Instance: m.Instance, Progress: m.Progress})
	} else {
		sync.Payload = encodeView(viewOf(e.state, e.deps.Handlers, nowMs))
	}
	e.deps.Publish(sync)
}

/*
================
progressOnly

Whether after differs from before only in the active mission's progress
(and the bookkeeping that moves with it: the counted keys, the applied
sequence, the revision).
================
*/
func progressOnly(before, after domain.ServerMissionState) bool {
	if before.Mission == nil || after.Mission == nil || after.Mission.Status != domain.ServerMissionActive ||
		before.Mission.Progress == after.Mission.Progress {
		return false
	}
	b, a := before, after
	bm, am := *b.Mission, *a.Mission
	bm.Progress, bm.Counted, am.Counted = am.Progress, nil, nil
	b.Mission, a.Mission = &bm, &am
	b.Revision, b.AppliedSeq = a.Revision, a.AppliedSeq
	left, errLeft := json.Marshal(b)
	right, errRight := json.Marshal(a)
	return errLeft == nil && errRight == nil && string(left) == string(right)
}

/*
================
viewOf
================
*/
func viewOf(state domain.ServerMissionState, handlers Handlers, nowMs int64) View {
	v := View{Kind: SyncState, Generation: state.Generation, Revision: state.Revision, ServerNowMs: nowMs,
		Events: []EventView{}}
	if !state.Enabled {
		return v
	}
	v.Mission = missionViewOf(state.Mission)
	v.Previous = missionViewOf(state.Previous)
	for _, event := range state.Events {
		v.Events = append(v.Events, eventViewOf(event, handlers))
	}
	return v
}

/*
================
missionViewOf

The cycle's view; nil for no cycle. Its name and description come from
the cycle's frozen configuration snapshot.
================
*/
func missionViewOf(m *domain.ServerMissionCycle) *MissionView {
	if m == nil {
		return nil
	}
	v := &MissionView{Instance: m.Instance, Name: m.Definition, Status: m.Status, Progress: m.Progress,
		Target: m.Target, StartedAtMs: m.StartedAtMs, ExpiresAtMs: m.ExpiresAtMs, EndedAtMs: m.EndedAtMs,
		CooldownUntilMs: m.CooldownUntilMs}
	var snapshot Config
	if err := json.Unmarshal(m.Config, &snapshot); err == nil {
		if def, ok := snapshot.mission(m.Definition); ok {
			v.Name, v.Description, v.Unit = def.Name, def.Description, def.Unit
		}
	}
	v.Name, v.Description = cutText(v.Name, viewNameBytesMax), cutText(v.Description, viewDescriptionBytesMax)
	v.Unit = cutText(v.Unit, viewUnitBytesMax)
	return v
}

/*
================
eventViewOf

The instance's view, with its kind's progress when the kind shows one.
================
*/
func eventViewOf(event domain.ServerEvent, handlers Handlers) EventView {
	v := EventView{Instance: event.Instance, Mission: event.Mission, Name: event.Definition, Status: event.Status,
		ScheduledAtMs: event.CreatedAtMs, StartAtMs: event.StartAtMs, StartedAtMs: event.StartedAtMs, EndedAtMs: event.EndedAtMs}
	def, err := eventDefOf(event)
	if err == nil {
		v.Name, v.Description = def.Name, def.Description
		if shown, ok := handlers.Events[event.Kind].(EventDisplayer); ok && event.Status == domain.ServerEventRunning {
			v.applyProgress(shown.Display(def, event.Handler))
		}
	}
	v.Name, v.Description = cutText(v.Name, viewNameBytesMax), cutText(v.Description, viewDescriptionBytesMax)
	return v
}

/*
================
applyProgress

A running instance's progress as sent: counter, unit, summary, details,
zones and buff, each within its bound.
================
*/
func (v *EventView) applyProgress(progress EventProgress) {
	v.Done, v.Total, v.EndsAtMs = progress.Done, progress.Total, progress.EndsAtMs
	v.Unit, v.Summary = cutText(progress.Unit, viewUnitBytesMax), cutText(progress.Summary, viewSummaryBytesMax)
	zones, sentAt := zoneViewsOf(progress.Zones)
	v.Zones, v.Details = zones, detailViewsOf(progress.Details, sentAt)
	v.Buff = buffViewOf(progress.Buff)
}

/*
================
knownTone

tone when a row (or, with badge, a badge) may take it, else plain.
================
*/
func knownTone(tone string, badge bool) string {
	if IsRowTone(tone) || badge && tone == ToneInfo {
		return tone
	}
	return TonePlain
}

/*
================
knownMarker

The marker as sent: MarkerUnique or MarkerTreasure, or none for
anything else (the client's decoder holds the same closed set).
================
*/
func knownMarker(marker string) string {
	if marker == MarkerUnique || marker == MarkerTreasure {
		return marker
	}
	return ""
}

/*
================
knownZoneTone

A zone's tone as sent: a badge tone or ToneGold, else plain.
================
*/
func knownZoneTone(tone string) string {
	if tone == ToneGold {
		return tone
	}
	return knownTone(tone, true)
}

/*
================
detailViewsOf

The kind's detail rows as sent: at most DetailRowsMax, text cut, an
unknown tone plain, a negative instant none. A zone link follows its
zone to its place among the zones sent (zoneViewsOf's sentAt), and is
none when that zone is not sent.
================
*/
func detailViewsOf(rows []DetailRow, sentAt []int) []DetailView {
	if len(rows) > DetailRowsMax {
		rows = rows[:DetailRowsMax]
	}
	views := make([]DetailView, 0, len(rows))
	for _, row := range rows {
		view := DetailView{Label: cutText(row.Label, viewDetailBytesMax), Value: cutText(row.Value, viewDetailBytesMax),
			Tone: knownTone(row.Tone, false), UntilMs: max(0, row.UntilMs), Badge: cutText(row.Badge, viewBadgeBytesMax),
			BadgeTone: knownTone(row.BadgeTone, true)}
		if row.Zone >= 1 && row.Zone <= len(sentAt) {
			view.Zone = sentAt[row.Zone-1]
		}
		views = append(views, view)
	}
	if len(views) == 0 {
		return nil
	}
	return views
}

/*
================
zoneViewsOf

The kind's zones as sent, at most MapZonesMax, in whole world units: a
zone outside an outdoor region's bounds or with a radius outside
(0, viewZoneRadiusMax] is dropped, never moved. sentAt holds each given
zone's place among the sent ones, from 1; 0 for one that is not sent.
================
*/
func zoneViewsOf(zones []MapZone) (views []ZoneView, sentAt []int) {
	sentAt = make([]int, len(zones))
	for i, zone := range zones {
		if len(views) == MapZonesMax {
			break
		}
		x, z, radius := math.Round(zone.X), math.Round(zone.Z), math.Round(zone.Radius)
		if zone.RegionID&viewDungeonRegion != 0 || !(x >= 0 && x <= viewRegionUnits && z >= 0 && z <= viewRegionUnits) ||
			!(radius > 0 && radius <= viewZoneRadiusMax) {
			continue
		}
		views = append(views, ZoneView{RegionID: int64(zone.RegionID), X: int64(x), Z: int64(z), Radius: int64(radius),
			Guide: cutText(zone.Guide, viewGuideBytesMax), Tone: knownZoneTone(zone.Tone), Marker: knownMarker(zone.Marker)})
		sentAt[i] = len(views)
	}
	return views, sentAt
}

/*
================
buffViewOf

The kind's buff as sent: nil for none, or for a key or icon that is
empty or past its bound; the title and text cut, a negative level or
instant zero.
================
*/
func buffViewOf(buff *EventBuff) *BuffView {
	if buff == nil || buff.Key == "" || buff.Icon == "" || len(buff.Key) > viewBuffKeyBytesMax ||
		len(buff.Icon) > viewBuffIconBytesMax {
		return nil
	}
	return &BuffView{Key: buff.Key, Icon: buff.Icon, Title: cutText(buff.Title, viewNameBytesMax),
		Text: cutText(buff.Text, viewBuffTextBytesMax), Level: max(0, buff.Level), UntilMs: max(0, buff.UntilMs)}
}

/*
================
cutText

text cut to at most limit bytes, on a rune boundary.
================
*/
func cutText(text string, limit int) string {
	if len(text) <= limit {
		return text
	}
	cut := limit
	for cut > 0 && !utf8.RuneStart(text[cut]) {
		cut--
	}
	return text[:cut]
}
