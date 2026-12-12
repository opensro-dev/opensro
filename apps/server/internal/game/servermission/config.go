/*
===========================================================================

config.go - the Server Mission Engine's operator file

Port-only, custom (SRO_SERVER_MISSIONS). The file lists the mission and
event definitions and the cycle timings. It is decoded strictly (an
unknown field is an error), defaults are filled in, and every definition
is checked by the handler of its kind, so a file that loads is one the
engine can run. A bad file never changes what is running: at boot it
leaves the engine without a configuration (no new cycle starts), and a
reload that fails keeps the configuration in force (the owner's F3).

A configuration takes effect at the next mission cycle: a cycle keeps
the snapshot it started with (domain.ServerMissionCycle.Config), and an
event instance keeps its own definition (domain.ServerEvent.Config).

===========================================================================
*/
package servermission

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"sort"
	"unicode/utf8"
)

const (
	// defaultCooldownMinutes is the cooldown after a success (spec D1-D10:
	// the next mission four hours after the success).
	defaultCooldownMinutes = 240
	// defaultValidityMinutes is a mission's validity (24 hours).
	defaultValidityMinutes = 1440
	// defaultPreparationMinutes is an event's delay after the success.
	defaultPreparationMinutes = 10
	// maxCooldownMinutes, maxValidityMinutes and maxPreparationMinutes
	// bound the timings to a week, which no cycle needs to pass.
	maxCooldownMinutes    = 10_080
	maxValidityMinutes    = 10_080
	maxPreparationMinutes = 10_080
	// maxReminderMinutes bounds one reminder's lead to a day.
	maxReminderMinutes = 1440
	// maxTarget bounds a mission's objective count.
	maxTarget = 1_000_000
	// maxIDBytes and maxNameRunes keep ids short for the GM line and names
	// inside one notice line (chat.MaxChatNoticeUnits is 100).
	maxIDBytes   = 32
	maxNameRunes = 40
	// maxDescriptionRunes bounds a definition's description.
	maxDescriptionRunes = 200
	msPerMinute         = 60_000
)

// defaultReminderMinutes are the reminders before an event (spec §8: 5
// and 1 minute).
var defaultReminderMinutes = []int{5, 1}

/*
================
Config

The decoded file, defaults filled in.
================
*/
type Config struct {
	CooldownMinutes int          `json:"cooldownMinutes,omitempty"`
	ReminderMinutes []int        `json:"reminderMinutes"`
	Missions        []MissionDef `json:"missions"`
	Events          []EventDef   `json:"events"`
}

/*
================
MissionDef

One mission definition. Params is the objective handler's own block.
================
*/
type MissionDef struct {
	ID              string          `json:"id"`
	Kind            string          `json:"kind"`
	Name            string          `json:"name"`
	Description     string          `json:"description,omitempty"`
	Disabled        bool            `json:"disabled,omitempty"`
	ValidityMinutes int             `json:"validityMinutes,omitempty"`
	Target          int64           `json:"target"`
	Params          json.RawMessage `json:"params,omitempty"`
}

/*
================
EventDef

One event definition. PreparationMinutes is a pointer so 0 (start at the
success) differs from "unset" (the default). Params is the event
handler's own block.
================
*/
type EventDef struct {
	ID                 string          `json:"id"`
	Kind               string          `json:"kind"`
	Name               string          `json:"name"`
	Description        string          `json:"description,omitempty"`
	Disabled           bool            `json:"disabled,omitempty"`
	PreparationMinutes *int            `json:"preparationMinutes,omitempty"`
	Params             json.RawMessage `json:"params,omitempty"`
}

/*
================
eventSnapshot

What an event instance keeps of the configuration: its definition and
the reminder leads in force when it was scheduled.
================
*/
type eventSnapshot struct {
	Def             EventDef `json:"def"`
	ReminderMinutes []int    `json:"reminderMinutes"`
}

/*
================
ParseConfig

Decodes and validates a file against the registered handlers.
================
*/
func ParseConfig(data []byte, handlers Handlers) (*Config, error) {
	var config Config
	if err := decodeStrict(data, &config); err != nil {
		return nil, fmt.Errorf("server missions file: %w", err)
	}
	config.fillDefaults()
	if err := config.validate(handlers); err != nil {
		return nil, fmt.Errorf("server missions file: %w", err)
	}
	return &config, nil
}

/*
================
Config.fillDefaults
================
*/
func (c *Config) fillDefaults() {
	if c.CooldownMinutes == 0 {
		c.CooldownMinutes = defaultCooldownMinutes
	}
	if c.ReminderMinutes == nil {
		c.ReminderMinutes = append([]int(nil), defaultReminderMinutes...)
	}
	// Longest lead first: the reminders read in the order they fire.
	sort.Sort(sort.Reverse(sort.IntSlice(c.ReminderMinutes)))
	for i := range c.Missions {
		if c.Missions[i].ValidityMinutes == 0 {
			c.Missions[i].ValidityMinutes = defaultValidityMinutes
		}
	}
	for i := range c.Events {
		if c.Events[i].PreparationMinutes == nil {
			minutes := defaultPreparationMinutes
			c.Events[i].PreparationMinutes = &minutes
		}
	}
}

/*
================
Config.validate

The timings in range, ids unique across missions and events (so a GM
line names one thing), names short, kinds registered and each definition
accepted by its handler, and at least one enabled mission and event.
================
*/
func (c *Config) validate(handlers Handlers) error {
	if err := inRange("cooldownMinutes", c.CooldownMinutes, 1, maxCooldownMinutes); err != nil {
		return err
	}
	if err := validateReminders(c.ReminderMinutes); err != nil {
		return err
	}
	ids := map[string]bool{}
	enabledMissions := 0
	for i, def := range c.Missions {
		if err := validateMission(def, handlers, ids); err != nil {
			return fmt.Errorf("missions[%d]: %w", i, err)
		}
		if !def.Disabled {
			enabledMissions++
		}
	}
	enabledEvents := 0
	for i, def := range c.Events {
		if err := validateEvent(def, handlers, ids); err != nil {
			return fmt.Errorf("events[%d]: %w", i, err)
		}
		if !def.Disabled {
			enabledEvents++
		}
	}
	if enabledMissions == 0 {
		return errors.New("no enabled mission")
	}
	if enabledEvents == 0 {
		return errors.New("no enabled event")
	}
	return nil
}

/*
================
validateReminders
================
*/
func validateReminders(minutes []int) error {
	seen := map[int]bool{}
	for _, lead := range minutes {
		if err := inRange("reminderMinutes", lead, 1, maxReminderMinutes); err != nil {
			return err
		}
		if seen[lead] {
			return fmt.Errorf("reminderMinutes repeats %d", lead)
		}
		seen[lead] = true
	}
	return nil
}

/*
================
validateMission
================
*/
func validateMission(def MissionDef, handlers Handlers, ids map[string]bool) error {
	if err := validateIdentity(def.ID, def.Name, def.Description, ids); err != nil {
		return err
	}
	if err := inRange("validityMinutes", def.ValidityMinutes, 1, maxValidityMinutes); err != nil {
		return err
	}
	if def.Target < 1 || def.Target > maxTarget {
		return fmt.Errorf("target = %d, want 1..%d", def.Target, maxTarget)
	}
	handler, ok := handlers.Missions[def.Kind]
	if !ok {
		return fmt.Errorf("unknown mission kind %q", def.Kind)
	}
	return handler.Validate(def)
}

/*
================
validateEvent
================
*/
func validateEvent(def EventDef, handlers Handlers, ids map[string]bool) error {
	if err := validateIdentity(def.ID, def.Name, def.Description, ids); err != nil {
		return err
	}
	if err := inRange("preparationMinutes", *def.PreparationMinutes, 0, maxPreparationMinutes); err != nil {
		return err
	}
	handler, ok := handlers.Events[def.Kind]
	if !ok {
		return fmt.Errorf("unknown event kind %q", def.Kind)
	}
	return handler.Validate(def)
}

/*
================
validateIdentity

An id of lowercase letters, digits, '-' and '_', unique in the file; a
name and description within their bounds.
================
*/
func validateIdentity(id, name, description string, ids map[string]bool) error {
	if id == "" || len(id) > maxIDBytes {
		return fmt.Errorf("id %q: want 1..%d bytes", id, maxIDBytes)
	}
	for _, r := range id {
		if !(r >= 'a' && r <= 'z' || r >= '0' && r <= '9' || r == '-' || r == '_') {
			return fmt.Errorf("id %q: only a-z, 0-9, '-' and '_'", id)
		}
	}
	if ids[id] {
		return fmt.Errorf("id %q is used twice", id)
	}
	ids[id] = true
	if n := utf8.RuneCountInString(name); n == 0 || n > maxNameRunes {
		return fmt.Errorf("%s: name must have 1..%d characters", id, maxNameRunes)
	}
	if utf8.RuneCountInString(description) > maxDescriptionRunes {
		return fmt.Errorf("%s: description longer than %d characters", id, maxDescriptionRunes)
	}
	return nil
}

/*
================
Config.mission

The definition with the id, enabled or not.
================
*/
func (c *Config) mission(id string) (MissionDef, bool) {
	for _, def := range c.Missions {
		if def.ID == id {
			return def, true
		}
	}
	return MissionDef{}, false
}

/*
================
Config.enabledMissionIDs and Config.enabledEventIDs

The enabled ids in file order: the draw's candidates.
================
*/
func (c *Config) enabledMissionIDs() []string {
	var ids []string
	for _, def := range c.Missions {
		if !def.Disabled {
			ids = append(ids, def.ID)
		}
	}
	return ids
}

func (c *Config) enabledEventIDs() []string {
	var ids []string
	for _, def := range c.Events {
		if !def.Disabled {
			ids = append(ids, def.ID)
		}
	}
	return ids
}

/*
================
Config.event
================
*/
func (c *Config) event(id string) (EventDef, bool) {
	for _, def := range c.Events {
		if def.ID == id {
			return def, true
		}
	}
	return EventDef{}, false
}

/*
================
decodeStrict

One JSON value, no unknown field, nothing after it.
================
*/
func decodeStrict(data []byte, out any) error {
	return DecodeStrict(data, out)
}

/*
================
DecodeStrict

One JSON value, no unknown field and nothing after it: the rule for the
operator file and for every kind's params.
================
*/
func DecodeStrict(data []byte, out any) error {
	dec := json.NewDecoder(bytes.NewReader(data))
	dec.DisallowUnknownFields()
	if err := dec.Decode(out); err != nil {
		return err
	}
	if _, err := dec.Token(); !errors.Is(err, io.EOF) {
		return errors.New("trailing data after the JSON value")
	}
	return nil
}

/*
================
inRange
================
*/
func inRange(field string, v, lo, hi int) error {
	if v < lo || v > hi {
		return fmt.Errorf("%s = %d, want %d..%d", field, v, lo, hi)
	}
	return nil
}
