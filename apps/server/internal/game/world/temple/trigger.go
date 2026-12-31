/*
===========================================================================

trigger.go - the Forgotten World in-world trigger definitions and evaluation

The staged temple-triggers.json holds the v1.188 triggers bound to worlds
63-84 (forgotten-world-triggers-v1188.md claim 1). This file owns their
plain shapes, the loader, and the pure evaluation: which triggers one kill
or entrance fires and what each action names. The action lane owns the
per-layer state (counters, the fired set, delayed actions) and performs the
actions.

===========================================================================
*/
package temple

import (
	"encoding/json"
	"fmt"
	"math"
	"os"
	"sort"
)

// ChanceSpanMillionths is the native LOAD_MONSTER chance denominator: the
// loader stores FLOAT_INPUT as trunc(value x 1,000,000) capped here, and
// one roll spans 1..1,000,000 (trigger-load-monster-v1188.md).
const ChanceSpanMillionths uint32 = 1_000_000

// maxSpawnRarity is the last row of the native spawn's HP multiplier table,
// 0..8 (trigger-load-monster-v1188.md). The port's monster spawn reads the
// same nine rows (monster.Instance.EffectiveMaxHP), so a row above it has
// no meaning here and stops boot rather than being guessed at.
const maxSpawnRarity = 8

/*
================
Millionths

One FLOAT_INPUT probability as the native loader stores it: trunc(value x
1,000,000), capped at the roll's span, read through the column's float32
type so a value whose float32 form truncates lower (0.0007 stores 699,
not 700) matches the original (trigger-load-monster-v1188.md). The
LOAD_MONSTER rows and the pillar trigger's row share it.
================
*/
func Millionths(probability float64) uint32 {
	chance := uint32(math.Trunc(float64(float32(probability)) * float64(ChanceSpanMillionths)))
	if chance > ChanceSpanMillionths {
		return ChanceSpanMillionths
	}
	return chance
}

// EventKind is the trigger event that starts an evaluation.
type EventKind uint8

const (
	// EventMonsterKill fires when a monster dies in the layer.
	EventMonsterKill EventKind = iota + 1
	// EventWorldEntrance fires when a character enters the layer.
	EventWorldEntrance
)

// ConditionKind narrows a trigger to one kill.
type ConditionKind uint8

const (
	// ConditionNone admits every event of the trigger's kind.
	ConditionNone ConditionKind = iota
	// ConditionHiveKill counts kills of a hive and fires at its total.
	ConditionHiveKill
	// ConditionMonsterKill admits one monster codename.
	ConditionMonsterKill
)

// ActionKind is one ordered action a trigger performs.
type ActionKind uint8

const (
	// ActionActiveNest enables one dormant nest in the event's layer.
	ActionActiveNest ActionKind = iota + 1
	// ActionSwitchEventZone opens or closes one gate event zone.
	ActionSwitchEventZone
	// ActionMessageNotifyWindow shows a notice in the notify window.
	ActionMessageNotifyWindow
	// ActionMessageSystemWindow writes a system line to the chat window.
	ActionMessageSystemWindow
	// ActionLoadMonster spawns a monster beside the target player.
	ActionLoadMonster
)

// TargetKind names who receives one action.
type TargetKind uint8

const (
	// TargetAll is every player in the layer.
	TargetAll TargetKind = iota + 1
	// TargetEventUser is the player whose kill or entry fired the trigger.
	TargetEventUser
	// TargetRandom is one random player in the layer.
	TargetRandom
)

/*
================
Action

One trigger action. Only the fields its Kind reads carry a value; the
others stay zero. Rarity is LOAD_MONSTER's NUM_INPUT_1, the spawn rarity
(the low nibble): it picks the monster's HP multiplier, its tactics list
and the blocked-point rule. ChanceMillionths is its FLOAT_INPUT as the
native loader stores it, trunc(value x 1,000,000) capped at 1,000,000: one
roll per action run, never one per monster (trigger-load-monster-v1188.md).
================
*/
type Action struct {
	Kind             ActionKind
	DelayMs          int64
	Nest             uint32
	Zone             string
	Open             bool
	Text             string
	Target           TargetKind
	Codename         string
	Count            int
	Rarity           uint8
	ChanceMillionths uint32
}

/*
================
Condition

One trigger condition. Hive is the hive id for ConditionHiveKill;
Codename is the monster codename for ConditionMonsterKill.
================
*/
type Condition struct {
	Kind     ConditionKind
	Hive     uint32
	Codename string
}

/*
================
Trigger

One staged trigger: its authored id and codename, whether it may fire more
than once per layer, its event, its condition (zero Kind for none) and its
ordered actions.
================
*/
type Trigger struct {
	ID        uint32
	CodeName  string
	Repeat    bool
	Event     EventKind
	Condition Condition
	Actions   []Action
}

/*
================
Hive

A hive's nest ids and its kill total, the sum of the nests' max counts
(forgotten-world-triggers-v1188.md claim 3).
================
*/
type Hive struct {
	Nests []uint32
	Total int
}

/*
================
Zone

One active gate event zone: its eventzonedata id, codename, structure kind
and the authored OBJECT parameters (claim 5).
================
*/
type Zone struct {
	ID        uint32
	Name      string
	Structure string
	Param1    int
	Param2    int
}

/*
================
Definitions

The immutable staged trigger data. worlds is keyed by world id 63-84;
nestHives maps every nest a referenced hive holds to its hive.
================
*/
type Definitions struct {
	worlds    map[int][]Trigger
	hives     map[uint32]Hive
	zones     map[string]Zone
	nestHives map[uint32]uint32
	active    map[uint32]bool
	notices   []string
}

// The staged file's wire shape. Strings name the kinds so a data change is
// readable in review and refused by name when this port does not know it.
type stagedFile struct {
	Format       string                     `json:"format"`
	SourceSHA256 string                     `json:"sourceSHA256"`
	Worlds       map[string][]stagedTrigger `json:"worlds"`
	Hives        map[string]stagedHive      `json:"hives"`
	Zones        map[string]stagedZone      `json:"zones"`
	ActiveNests  []uint32                   `json:"activeNests"`
	Notices      []string                   `json:"notices"`
}

type stagedTrigger struct {
	ID        uint32           `json:"id"`
	CodeName  string           `json:"codeName"`
	Repeat    bool             `json:"repeat"`
	Event     string           `json:"event"`
	Condition *stagedCondition `json:"condition"`
	Actions   []stagedAction   `json:"actions"`
}

type stagedCondition struct {
	Kind     string `json:"kind"`
	Hive     uint32 `json:"hive"`
	CodeName string `json:"codeName"`
}

type stagedAction struct {
	Kind        string  `json:"kind"`
	DelayMs     int64   `json:"delayMs"`
	Nest        uint32  `json:"nest"`
	Zone        string  `json:"zone"`
	Open        bool    `json:"open"`
	Text        string  `json:"text"`
	Target      string  `json:"target"`
	CodeName    string  `json:"codeName"`
	Count       int     `json:"count"`
	Rarity      *int    `json:"rarity"`
	Probability float64 `json:"probability"`
}

type stagedHive struct {
	Nests []uint32 `json:"nests"`
	Total int      `json:"total"`
}

type stagedZone struct {
	ID        uint32 `json:"id"`
	Structure string `json:"structure"`
	Param1    int    `json:"param1"`
	Param2    int    `json:"param2"`
}

var eventNames = map[string]EventKind{
	"MONSTER_KILL":   EventMonsterKill,
	"WORLD_ENTRANCE": EventWorldEntrance,
}

var conditionNames = map[string]ConditionKind{
	"HIVE_KILL":    ConditionHiveKill,
	"MONSTER_KILL": ConditionMonsterKill,
}

var actionNames = map[string]ActionKind{
	"ACTIVE_NEST":           ActionActiveNest,
	"SWITCH_EVENTZONE":      ActionSwitchEventZone,
	"MESSAGE_NOTIFY_WINDOW": ActionMessageNotifyWindow,
	"MESSAGE_SYSTEM_WINDOW": ActionMessageSystemWindow,
	"LOAD_MONSTER":          ActionLoadMonster,
}

var targetNames = map[string]TargetKind{
	"ALL":        TargetAll,
	"EVENT_USER": TargetEventUser,
	"RANDOM":     TargetRandom,
}

/*
================
LoadDefinitions

Reads the staged trigger file. Off is the caller's decision; this function
is only called with the entry switch on. Every action, condition, hive,
zone, nest and target is checked by name, so a data change this port does
not know stops boot instead of being dropped.
================
*/
func LoadDefinitions(path string) (*Definitions, error) {
	data, err := os.ReadFile(path)
	if err != nil {
		return nil, fmt.Errorf("temple triggers: %w", err)
	}
	var file stagedFile
	if err := json.Unmarshal(data, &file); err != nil {
		return nil, fmt.Errorf("temple triggers: %w", err)
	}
	if file.Format != "opensro-temple-trigger-source-v1" {
		return nil, fmt.Errorf("temple triggers: %s is not a trigger projection", path)
	}
	defs := &Definitions{
		worlds:    make(map[int][]Trigger, len(file.Worlds)),
		hives:     make(map[uint32]Hive, len(file.Hives)),
		zones:     make(map[string]Zone, len(file.Zones)),
		nestHives: make(map[uint32]uint32),
		active:    make(map[uint32]bool, len(file.ActiveNests)),
		notices:   append([]string(nil), file.Notices...),
	}
	for key, rows := range file.Worlds {
		var world int
		if _, err := fmt.Sscanf(key, "%d", &world); err != nil || world < FirstWorldID || world > LastWorldID {
			return nil, fmt.Errorf("temple triggers: unknown world %q", key)
		}
		triggers := make([]Trigger, 0, len(rows))
		for _, row := range rows {
			trigger, err := row.build()
			if err != nil {
				return nil, fmt.Errorf("temple triggers: %s: world %d trigger %d: %w", path, world, row.ID, err)
			}
			triggers = append(triggers, trigger)
		}
		defs.worlds[world] = triggers
	}
	for world := FirstWorldID; world <= LastWorldID; world++ {
		if len(defs.worlds[world]) == 0 {
			return nil, fmt.Errorf("temple triggers: world %d has no triggers", world)
		}
	}
	for key, row := range file.Hives {
		var id uint32
		if _, err := fmt.Sscanf(key, "%d", &id); err != nil || id == 0 || len(row.Nests) == 0 || row.Total <= 0 {
			return nil, fmt.Errorf("temple triggers: hive %q is invalid", key)
		}
		hive := Hive{Nests: append([]uint32(nil), row.Nests...), Total: row.Total}
		defs.hives[id] = hive
		for _, nest := range hive.Nests {
			if nest == 0 {
				return nil, fmt.Errorf("temple triggers: hive %d has an empty nest", id)
			}
			if other, seen := defs.nestHives[nest]; seen && other != id {
				return nil, fmt.Errorf("temple triggers: nest %d is in hives %d and %d", nest, other, id)
			}
			defs.nestHives[nest] = id
		}
	}
	for name, row := range file.Zones {
		if name == "" || row.ID == 0 || row.Structure == "" || row.Param1 != 4 || row.Param2 != 2 {
			return nil, fmt.Errorf("temple triggers: zone %q is invalid", name)
		}
		defs.zones[name] = Zone{ID: row.ID, Name: name, Structure: row.Structure, Param1: row.Param1, Param2: row.Param2}
	}
	for _, nest := range file.ActiveNests {
		defs.active[nest] = true
	}
	if err := defs.validate(); err != nil {
		return nil, err
	}
	return defs, nil
}

/*
================
build

Converts one staged trigger and refuses every unknown kind, target and
parameter.
================
*/
func (row stagedTrigger) build() (Trigger, error) {
	event, known := eventNames[row.Event]
	if !known {
		return Trigger{}, fmt.Errorf("unsupported event %q", row.Event)
	}
	trigger := Trigger{ID: row.ID, CodeName: row.CodeName, Repeat: row.Repeat, Event: event}
	if trigger.ID == 0 || trigger.CodeName == "" {
		return Trigger{}, fmt.Errorf("empty identity")
	}
	if row.Condition != nil {
		kind, known := conditionNames[row.Condition.Kind]
		if !known {
			return Trigger{}, fmt.Errorf("unsupported condition %q", row.Condition.Kind)
		}
		trigger.Condition.Kind = kind
		switch kind {
		case ConditionHiveKill:
			if row.Condition.Hive == 0 {
				return Trigger{}, fmt.Errorf("hive condition names no hive")
			}
			trigger.Condition.Hive = row.Condition.Hive
		case ConditionMonsterKill:
			if row.Condition.CodeName == "" {
				return Trigger{}, fmt.Errorf("monster condition names no codename")
			}
			trigger.Condition.Codename = row.Condition.CodeName
		}
	}
	if len(row.Actions) == 0 {
		return Trigger{}, fmt.Errorf("no actions")
	}
	for _, staged := range row.Actions {
		kind, known := actionNames[staged.Kind]
		if !known {
			return Trigger{}, fmt.Errorf("unsupported action %q", staged.Kind)
		}
		action := Action{Kind: kind, DelayMs: staged.DelayMs}
		target, targetKnown := targetNames[staged.Target]
		switch kind {
		case ActionActiveNest:
			if staged.Nest == 0 {
				return Trigger{}, fmt.Errorf("active-nest action names no nest")
			}
			action.Nest = staged.Nest
		case ActionSwitchEventZone:
			if staged.Zone == "" {
				return Trigger{}, fmt.Errorf("event-zone action names no zone")
			}
			action.Zone, action.Open = staged.Zone, staged.Open
		case ActionMessageNotifyWindow, ActionMessageSystemWindow:
			if staged.Text == "" || !targetKnown {
				return Trigger{}, fmt.Errorf("message action has no text or target")
			}
			action.Text, action.Target = staged.Text, target
		case ActionLoadMonster:
			// A staged file older than the rarity field carries
			// "unused" instead, which json.Unmarshal drops silently;
			// without this refusal every rarity-1 and rarity-6 ghost
			// would spawn as a rank-and-file one.
			if staged.Rarity == nil {
				return Trigger{}, fmt.Errorf("load-monster action has no rarity (the staged file predates it; rebuild temple-triggers.json)")
			}
			// A negative count is a corrupt projection rather than a
			// native value: the execute converts to the byte first, but
			// no shipped row is negative, so boot names it instead of
			// wrapping it.
			if staged.CodeName == "" || staged.Count < 0 || !targetKnown ||
				staged.Probability < 0 || staged.Probability > 1 ||
				*staged.Rarity < 0 || *staged.Rarity > maxSpawnRarity {
				return Trigger{}, fmt.Errorf("load-monster action is invalid")
			}
			action.Codename, action.Count, action.Target = staged.CodeName, staged.Count, target
			action.Rarity = uint8(*staged.Rarity)
			action.ChanceMillionths = Millionths(staged.Probability)
		}
		if action.DelayMs < 0 {
			return Trigger{}, fmt.Errorf("negative action delay")
		}
		trigger.Actions = append(trigger.Actions, action)
	}
	return trigger, nil
}

/*
================
validate

Cross-references the staged rows: every hive and zone an action names
exists, every active nest is one the projection lists, and every condition
hive is a defined hive.
================
*/
func (d *Definitions) validate() error {
	for world, triggers := range d.worlds {
		for _, trigger := range triggers {
			if trigger.Condition.Kind == ConditionHiveKill {
				if _, ok := d.hives[trigger.Condition.Hive]; !ok {
					return fmt.Errorf("temple triggers: world %d trigger %d names unknown hive %d", world, trigger.ID, trigger.Condition.Hive)
				}
			}
			for _, action := range trigger.Actions {
				switch action.Kind {
				case ActionActiveNest:
					if !d.active[action.Nest] {
						return fmt.Errorf("temple triggers: world %d trigger %d names unknown nest %d", world, trigger.ID, action.Nest)
					}
				case ActionSwitchEventZone:
					if _, ok := d.zones[action.Zone]; !ok {
						return fmt.Errorf("temple triggers: world %d trigger %d names unknown zone %s", world, trigger.ID, action.Zone)
					}
				case ActionMessageNotifyWindow, ActionMessageSystemWindow:
					if !containsString(d.notices, action.Text) {
						return fmt.Errorf("temple triggers: world %d trigger %d names unknown notice %s", world, trigger.ID, action.Text)
					}
				}
			}
		}
	}
	return nil
}

/*
================
containsString
================
*/
func containsString(values []string, want string) bool {
	for _, value := range values {
		if value == want {
			return true
		}
	}
	return false
}

/*
================
World

The triggers bound to world id, in staged order. A world outside the temple
band has none.
================
*/
func (d *Definitions) World(id int) []Trigger {
	return d.worlds[id]
}

/*
================
Hive

The hive one nest belongs to, and whether the staged data holds it.
================
*/
func (d *Definitions) Hive(nestID uint32) (Hive, bool) {
	hiveID, ok := d.nestHives[nestID]
	if !ok {
		return Hive{}, false
	}
	return d.hives[hiveID], true
}

/*
================
Zone

One gate zone by codename.
================
*/
func (d *Definitions) Zone(name string) (Zone, bool) {
	zone, ok := d.zones[name]
	return zone, ok
}

/*
================
Notices

The UIIT keys the message actions name, sorted.
================
*/
func (d *Definitions) Notices() []string {
	out := append([]string(nil), d.notices...)
	sort.Strings(out)
	return out
}

/*
================
ActiveNests

Every nest an ACTIVE_NEST action names, sorted. The boot loader checks that
the staged population holds each one.
================
*/
func (d *Definitions) ActiveNests() []uint32 {
	out := make([]uint32, 0, len(d.active))
	for nest := range d.active {
		out = append(out, nest)
	}
	sort.Slice(out, func(i, j int) bool { return out[i] < out[j] })
	return out
}

/*
================
Hives

Every referenced hive by id, copied. The boot loader checks that the
staged population holds each hive's nests.
================
*/
func (d *Definitions) Hives() map[uint32]Hive {
	out := make(map[uint32]Hive, len(d.hives))
	for id, hive := range d.hives {
		out[id] = Hive{Nests: append([]uint32(nil), hive.Nests...), Total: hive.Total}
	}
	return out
}

/*
================
WorldsForZone

Every world whose triggers switch the named gate zone, in world order.
The tier worlds share geography, so one zone serves several worlds; a
zone no trigger switches reports none.
================
*/
func (d *Definitions) WorldsForZone(name string) []int {
	seen := make(map[int]bool)
	for world, triggers := range d.worlds {
		for _, trigger := range triggers {
			for _, action := range trigger.Actions {
				if action.Kind == ActionSwitchEventZone && action.Zone == name {
					seen[world] = true
					break
				}
			}
		}
	}
	out := make([]int, 0, len(seen))
	for world := range seen {
		out = append(out, world)
	}
	sort.Ints(out)
	return out
}

/*
================
Zones

Every gate zone by codename, copied. The boot loader checks each
structure kind against the monster references.
================
*/
func (d *Definitions) Zones() map[string]Zone {
	out := make(map[string]Zone, len(d.zones))
	for name, zone := range d.zones {
		out[name] = zone
	}
	return out
}

/*
================
Codenames

Every monster codename the staged data names: the MONSTER_KILL conditions
and the LOAD_MONSTER actions. The boot loader checks them against the
monster template.
================
*/
func (d *Definitions) Codenames() []string {
	seen := make(map[string]bool)
	for _, triggers := range d.worlds {
		for _, trigger := range triggers {
			if trigger.Condition.Kind == ConditionMonsterKill {
				seen[trigger.Condition.Codename] = true
			}
			for _, action := range trigger.Actions {
				if action.Kind == ActionLoadMonster {
					seen[action.Codename] = true
				}
			}
		}
	}
	out := make([]string, 0, len(seen))
	for code := range seen {
		out = append(out, code)
	}
	sort.Strings(out)
	return out
}

/*
================
KillEvent

One kill the layer's trigger state evaluates: the monster's codename and
the nest it came from (zero for a summoned or detached monster).
================
*/
type KillEvent struct {
	Codename string
	NestID   uint32
}

/*
================
FireKill

The triggers one kill fires, in authored order. counts is the layer's
per-hive kill counter: the killed nest's hive goes up by one, once per
kill, and a HIVE_KILL condition is true when its counter reaches the
hive's total (claim 3). A MONSTER_KILL condition matches the codename. A
trigger with neither condition fires on every kill.
================
*/
func (d *Definitions) FireKill(world int, event KillEvent, counts map[uint32]int) []*Trigger {
	hiveID, hiveKnown := d.nestHives[event.NestID]
	if hiveKnown {
		counts[hiveID]++
	}
	var out []*Trigger
	for index := range d.worlds[world] {
		trigger := &d.worlds[world][index]
		if trigger.Event != EventMonsterKill || !d.conditionMet(trigger, event, counts, hiveID, hiveKnown) {
			continue
		}
		out = append(out, trigger)
	}
	return out
}

/*
================
GateReminder

Report the first kill and the last guard left in an authored gate group.
Read the same counter as FireKill, without changing trigger eligibility.
================
*/
func (d *Definitions) GateReminder(world int, nest uint32, counts map[uint32]int) int {
	hive, found := d.nestHives[nest]
	if !found {
		return 0
	}
	left := d.hives[hive].Total - counts[hive]
	if left <= 0 || (counts[hive] != 1 && left != 1) {
		return 0
	}
	for i := range d.worlds[world] {
		trigger := &d.worlds[world][i]
		if trigger.Condition.Kind == ConditionHiveKill && trigger.Condition.Hive == hive && trigger.opensGate() {
			return left
		}
	}
	return 0
}

/*
================
opensGate

Only a switch to the open state identifies a gate group.
================
*/
func (t *Trigger) opensGate() bool {
	for _, action := range t.Actions {
		if action.Kind == ActionSwitchEventZone && action.Open {
			return true
		}
	}
	return false
}

/*
================
FireEntrance

The WORLD_ENTRANCE triggers one entry fires, in authored order.
================
*/
func (d *Definitions) FireEntrance(world int) []*Trigger {
	var out []*Trigger
	for index := range d.worlds[world] {
		trigger := &d.worlds[world][index]
		if trigger.Event == EventWorldEntrance {
			out = append(out, trigger)
		}
	}
	return out
}

/*
================
conditionMet
================
*/
func (d *Definitions) conditionMet(trigger *Trigger, event KillEvent, counts map[uint32]int, hiveID uint32, hiveKnown bool) bool {
	switch trigger.Condition.Kind {
	case ConditionNone:
		return true
	case ConditionMonsterKill:
		return event.Codename == trigger.Condition.Codename
	case ConditionHiveKill:
		if !hiveKnown || hiveID != trigger.Condition.Hive {
			return false
		}
		hive, ok := d.hives[hiveID]
		return ok && counts[hiveID] >= hive.Total
	}
	return false
}
