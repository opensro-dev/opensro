/*
===========================================================================

achievement_queue.go - achievement events noted off the tick, drained
on it (#6176)

A source that cannot open a record door where it notices the event
queues it here: the store's committed-gold observer runs under the
store's lock, and the level hook runs after another door. The tick
drains the queue once (TickHook's drainAchievements step): each
character's events, in the order they were noted, go through one
door (recordAchievements).

A queued character must still be the live record when the queue
drains: one who left the world in between loses those events, as a
native server that never saw them would.

===========================================================================
*/

package action

import (
	"sync"

	log "github.com/sirupsen/logrus"
	"opensro.online/server/internal/game/achievement"
	"opensro.online/server/internal/game/enterworld"
)

// maxQueuedAchievementEvents bounds the queue between two drains: a
// tick that stops draining (a test runtime with no ticker) cannot
// grow it without limit.
const maxQueuedAchievementEvents = 8192

// queuedAchievementEvent is one noted event, with whose it is.
type queuedAchievementEvent struct {
	division    string
	characterID int64
	event       achievement.Event
}

// achievementQueue is the runtime's pending events (Runtime field).
type achievementQueue struct {
	mu      sync.Mutex
	pending []queuedAchievementEvent
	dropped bool
}

// achievementBatch is one character's drained events.
type achievementBatch struct {
	division    string
	characterID int64
	events      []achievement.Event
}

/*
================
queueAchievementEvent

Notes one event for the next drain. Never blocks on anything but the
queue's own lock, so any lane may call it.
================
*/
func (rt *Runtime) queueAchievementEvent(division string, characterID int64, event achievement.Event) {
	q := &rt.achievementQueue
	q.mu.Lock()
	defer q.mu.Unlock()
	if len(q.pending) >= maxQueuedAchievementEvents {
		if !q.dropped {
			q.dropped = true
			log.Warn("achievements: the event queue is full; events dropped until it drains")
		}
		return
	}
	q.pending = append(q.pending, queuedAchievementEvent{division: division, characterID: characterID, event: event})
}

/*
================
drainAchievements

The tick's drain: each character's queued events through one door.
================
*/
func (rt *Runtime) drainAchievements(nowMs int64) {
	for _, batch := range rt.takeAchievementBatches() {
		c := rt.liveAchievementCharacter(batch.division, batch.characterID)
		if c == nil {
			continue
		}
		rt.recordAchievements(batch.division, c, achievementEventDoor, batch.events, nowMs)
	}
}

/*
================
takeAchievementBatches

Empties the queue into per-character batches, in first-noted order.
================
*/
func (rt *Runtime) takeAchievementBatches() []achievementBatch {
	q := &rt.achievementQueue
	q.mu.Lock()
	pending := q.pending
	q.pending = nil
	q.dropped = false
	q.mu.Unlock()
	var batches []achievementBatch
	index := map[int64]int{}
	for _, noted := range pending {
		at, ok := index[noted.characterID]
		if !ok {
			at = len(batches)
			index[noted.characterID] = at
			batches = append(batches, achievementBatch{division: noted.division, characterID: noted.characterID})
		}
		batches[at].events = append(batches[at].events, noted.event)
	}
	return batches
}

/*
================
liveAchievementCharacter

The character's live record, read under its division's lock; nil
once it left the world.
================
*/
func (rt *Runtime) liveAchievementCharacter(division string, characterID int64) *enterworld.Character {
	unlock := rt.lockDivision(division)
	defer unlock()
	return rt.findCharacterByID(division, characterID)
}
