/*
===========================================================================

handler.go - what a mission or event kind plugs into the engine

Port-only, custom (SRO_SERVER_MISSIONS). The engine owns the lifecycle,
the deadlines, the pools, persistence and the notices; a kind owns only
its own rules:

  - a MissionHandler validates its definitions. Its objective is fed by
    producers (gameplay code) through the contribution outbox, with the
    deduplication key the kind chooses; the engine counts each key once
    per mission instance.
  - an EventHandler validates its definitions and runs an instance from
    its start to its end (Start, Advance) or its cancellation (Cancel).
    It keeps its own state in EventRun.State, persisted with the
    instance, and defers every outside effect (a spawn, a notice) through
    EventRun.Do and EventRun.Announce: the engine runs them only once the
    state that called for them is kept, so a failed save never repeats
    an effect.

A new kind registers its handler; the engine's lifecycle does not change.
The recipe and its rules (producers, deduplication keys, deferred
effects, rewards, tests) are in docs/features/SERVER_MISSIONS.md,
"Adding a mission or event kind".

===========================================================================
*/
package servermission

import "encoding/json"

/*
================
MissionHandler
================
*/
type MissionHandler interface {
	// Validate refuses a definition the kind cannot run (its Params).
	Validate(def MissionDef) error
}

/*
================
MissionAvailability

Optional on a MissionHandler: a kind whose gameplay is switched off on
this shard answers false, and its missions are left out of the draw,
refused by /mission start, and failed quietly at boot when one was
active (recovery.go). A kind without it is always available. The answer
must not change while the server runs (a switch read at boot).
================
*/
type MissionAvailability interface {
	Available() bool
}

/*
================
Handlers.missionAvailable

False only for a registered kind that says it is unavailable.
================
*/
func (h Handlers) missionAvailable(kind string) bool {
	availability, ok := h.Missions[kind].(MissionAvailability)
	return !ok || availability.Available()
}

/*
================
EventHandler

Every method runs on the engine's tick, inside the engine's step.
================
*/
type EventHandler interface {
	// Validate refuses a definition the kind cannot run (its Params).
	Validate(def EventDef) error
	// Start begins the instance at its start time. An error cancels it.
	Start(run *EventRun) error
	// Advance steps a running instance; true ends it.
	Advance(run *EventRun) (bool, error)
	// Cancel releases what a scheduled or running instance holds
	// (reason: CancelGM, CancelRestart, CancelMissedStart, CancelReset,
	// CancelStartFailed). It is called once per cancellation.
	Cancel(run *EventRun, reason string)
}

/*
================
EventAvailability

Optional on an EventHandler, MissionAvailability's twin: a kind switched
off on this shard answers false. Its events are left out of the draw,
also of a mission that began before the switch, and one that was
scheduled or running is cancelled at the boot (recovery.go).
================
*/
type EventAvailability interface {
	Available() bool
}

/*
================
Handlers.eventAvailable

False only for a registered kind that says it is unavailable.
================
*/
func (h Handlers) eventAvailable(kind string) bool {
	availability, ok := h.Events[kind].(EventAvailability)
	return !ok || availability.Available()
}

/*
================
EventResumer

An event kind whose running instance can go on after a restart
(optional): nothing it needs was lost with the process. Resume rebuilds
from run.State what lived in memory. False, before any effect, when the
instance has nothing left to run: the boot cancels it, as it does every
instance of a kind without Resume.
================
*/
type EventResumer interface {
	Resume(run *EventRun) bool
}

/*
================
EventDisplayer

An event kind that shows a running instance's progress on the client's
gauge and panel (optional; view.go). Display reads the instance's frozen
definition and its handler state and must not change either.
================
*/
type EventDisplayer interface {
	Display(def EventDef, state json.RawMessage) EventProgress
}

/*
================
EventProgress

A running instance's progress: Done of Total (a count, such as uniques
killed), and EndsAtMs when the instance ends at a known instant. Zero
fields are not shown.

Details are the kind's own lines in the client's panel, under the
event (owner, 2026-12-12): optional, at most DetailRowsMax (the view
drops the rest), never repeating the fields above. The client draws
them without knowing the kind, so a new event kind shows its own data
with no change to the engine, the sync or the client.
================
*/
type EventProgress struct {
	Done, Total, EndsAtMs int64
	// Unit names what Done counts ("alive", "chests"); Summary is the
	// one line the client shows under a folded event. Both optional.
	Unit, Summary string
	Details       []DetailRow
	// Zones, when set, are circles the client marks on its world map
	// (MapZone): where to look, never a point the kind keeps secret.
	Zones []MapZone
	// Buff, when set, puts a timed reward buff on every player's buff
	// board while the instance runs (EventBuff).
	Buff *EventBuff
}

/*
================
EventBuff

A temporary reward buff an event shows in each player's buff board
(optional): a display, never an effect. The client draws one slot per
Key whatever the number of running instances that name it; the slot
wears the strongest instance still in force (highest Level, then the
latest UntilMs), its Title and Text, a countdown to that instance's
UntilMs, and stays until the last instance of the Key ends. Icon is a
published image path: an icon below Media/icon ("item/etc/x.ddj") or
a later client's below its own tree ("v1696/icon/etc/x.ddj"). The
client draws it without knowing the kind and whatever the player's
choice to show the Server Mission UI: the buff stands for a gameplay
effect the player has.
================
*/
type EventBuff struct {
	Key     string
	Icon    string
	Title   string
	Text    string
	Level   int64
	UntilMs int64
}

/*
================
EventLifecycleNotices

Optional on an EventHandler: a kind that answers true words its own
start and end lines. The engine then sends neither its "has started!"
nor its "has ended." line for the kind's instances; the kind sends
them through EventRun.AnnounceStart and EventRun.AnnounceEnd (the
engine's own wording and presentation) when, and only when, it judges
them true - an instance that only extends another's run, or ends while
another goes on, says nothing of the kind. A kind without it keeps the
engine's lines. The answer must not change while the server runs.
================
*/
type EventLifecycleNotices interface {
	OwnsLifecycleNotices() bool
}

/*
================
ownsLifecycleNotices
================
*/
func ownsLifecycleNotices(handler EventHandler) bool {
	owner, ok := handler.(EventLifecycleNotices)
	return ok && owner.OwnsLifecycleNotices()
}

/*
================
DetailRow

One line of an event's details: Label on the left, Value on the right in
Tone's colour. UntilMs, when set, is a server instant the client counts
down to on its own clock (after Value, when there is one); no sync is
sent per second. Badge is a short tag drawn before the label in
BadgeTone's colour ("STR", "INT"); Zone, when set, is the 1-based index
of the event's MapZone the row is about, which gives the row a "Show on
map" button.
================
*/
type DetailRow struct {
	Label     string
	Value     string
	Tone      string
	UntilMs   int64
	Badge     string
	BadgeTone string
	Zone      int
}

// The tones a detail row or a badge may take (the client's closed set);
// any other value is shown plain. ToneInfo is a badge's only: a row's
// own tone stays in the first four, which every client decodes.
const (
	TonePlain = ""
	ToneGood  = "good"
	ToneBad   = "bad"
	ToneMuted = "muted"
	ToneInfo  = "info"
)

/*
================
IsRowTone

Whether tone is one a detail row's own tone may take.
================
*/
func IsRowTone(tone string) bool {
	return tone == TonePlain || tone == ToneGood || tone == ToneBad || tone == ToneMuted
}

// DetailRowsMax bounds one event's detail rows (owner, 2026-12-12).
const DetailRowsMax = 16

/*
================
MapZone

Port-only, custom (owner, 2026-12-21): a circle a running event marks
on the client's world map, as a hint of where to look. RegionID is an
outdoor region, X and Z a point in it and Radius the circle's, all in
world units (ten to the metre, a region 1920 wide). The kind draws the
circle loose enough to keep its hunt a hunt: the view never carries the
point it hides. The client draws them without knowing the kind.
Guide optionally names the monster whose hunting ground the zone stands
in (its characterdata codename): a client with the world map guide
tints that ground instead of the circle. Without a matching ground,
a MarkerUnique zone places its icon at the search circle centre. Tone
colours the zone (a badge tone: an Enraged unique's build, STR red, INT
blue; or ToneGold, a zone's only: the Treasure Rush's yellow) and
Marker names the icon its ground wears (MarkerUnique, the native unique
icon; MarkerTreasure, the native treasure box); both optional (owner,
2026-12-22).
================
*/
type MapZone struct {
	RegionID uint16
	X, Z     float64
	Radius   float64
	Guide    string
	Tone     string
	Marker   string
}

// The zone markers, a closed set: MarkerUnique wears the native unique
// icon (the target window's tw_icon_unique), MarkerTreasure the native
// treasure box (the e050618 treasure box item's icon).
const (
	MarkerUnique   = "unique"
	MarkerTreasure = "treasure"
)

// ToneGold colours a zone in the world map guide's own yellow (a zone's
// tone only, never a row's or a badge's).
const ToneGold = "gold"

// MapZonesMax bounds one event's map zones.
const MapZonesMax = 16

/*
================
Handlers

The registered kinds, by kind name.
================
*/
type Handlers struct {
	Missions map[string]MissionHandler
	Events   map[string]EventHandler
}

/*
================
EventRun

One call's view of an event instance. State is the handler's own block:
set it to change what is kept.
================
*/
type EventRun struct {
	Division    string
	Instance    int64
	Mission     int64
	Def         EventDef
	NowMs       int64
	StartAtMs   int64
	StartedAtMs int64
	State       json.RawMessage
	step        *step
}

/*
================
EventRun.Do

Defers an outside effect until the instance's new state is kept.
================
*/
func (r *EventRun) Do(effect func()) {
	r.step.effects = append(r.step.effects, effect)
}

/*
================
EventRun.Announce

Defers one event notice (its own category) until the state is kept.
================
*/
func (r *EventRun) Announce(text string, presentation Presentation) {
	r.step.notices = append(r.step.notices, Notice{Division: r.Division, Category: CategoryEvent, Text: text, Presentation: presentation})
}

/*
================
EventRun.AnnounceStart

Defers the engine's own start line for this instance ("<name> has
started!"), for a kind that owns its lifecycle lines
(EventLifecycleNotices).
================
*/
func (r *EventRun) AnnounceStart() {
	r.step.notify(CategoryEventStart, textEventStart, r.Def.Name)
}

/*
================
EventRun.AnnounceEnd

Defers the engine's own end line for this instance ("<name> has
ended."), for a kind that owns its lifecycle lines.
================
*/
func (r *EventRun) AnnounceEnd() {
	r.step.notify(CategoryEventEnd, textEventEnd, r.Def.Name)
}

/*
================
Objective

The active mission as producers see it: they tag a contribution with the
instance, so one earned for a mission that has since ended is dropped.
================
*/
type Objective struct {
	Instance    int64
	Kind        string
	Definition  string
	Target      int64
	StartedAtMs int64
	ExpiresAtMs int64
	Params      json.RawMessage
}

// Accepts rejects events timestamped before a newly published objective,
// even if their producer observes it after the reset.
func (o *Objective) Accepts(kind string, atMs int64) bool {
	return o != nil && o.Kind == kind && withinMission(atMs, o.StartedAtMs, o.ExpiresAtMs)
}

func withinMission(atMs, start, end int64) bool { return atMs >= start && atMs < end }
