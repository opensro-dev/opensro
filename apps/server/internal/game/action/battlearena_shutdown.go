/*
===========================================================================

battlearena_shutdown.go - the Battle Arena when the server stops

Every arena state lives in this process: the registration book, the
matches, their sides, points and flags. Only the fighter's record
carries anything across a restart, and of the arena's only where they
stand (an arena layer's world and pose) and the transfer's return
anchor. A layer itself never survives the process
(simulation/monster_archive.go: nothing outlives it).

The reference game server keeps its arena in memory too, and its stop
runs nothing of it: the arena manager is a static object whose
destructor only frees its maps, and nothing tells the clients or the
shard manager. A fighter's session ends as a logout inside an arena
world does, and the record keeps the field point the arena transfer
took them from (the reference server never saves an arena world into
the record). So the stop sends no end, no result and no reward, and
moves nobody:

  - no window, application or match survives: the scheduler stops, the
    book is emptied and a late application is refused;
  - every running match is dropped as it stands, decided or not: nobody
    hears anything and nobody is paid;
  - every fighter stays where they stand until their session ends; the
    next entry is the recovery, as after a crash: recoverBattleArena
    sends a record on an arena field to its return anchor (the field
    point), and clearStrandedInstanceReturn (instance_world.go) drops
    the anchor of a record already home.

The operator's way to end a match early is not a stop: the reference
servers' game-end command is the scheduled close itself (the end to the
whole server, then the evacuation), and the port has no such command.

===========================================================================
*/

package action

import (
	log "github.com/sirupsen/logrus"
)

/*
================
ShutdownBattleArena

The server's stop, called once before the sessions drain. It holds
every division's publication gate, as a tick step does, so no tick
step or request runs beside it; afterwards the arena's tick step and
its applications answer nothing. It sends no frame and moves no
character. Safe with the switch off, and when called again.
================
*/
func (rt *Runtime) ShutdownBattleArena() {
	event := rt.battleArena
	if event == nil {
		return
	}
	release := rt.lockTickPublication()
	defer release()
	if !event.draining.CompareAndSwap(false, true) {
		return
	}
	dropped := event.book.Clear()
	event.matches.mu.Lock()
	matches := event.matches.list
	event.matches.list = nil
	event.matches.mu.Unlock()
	if dropped > 0 || len(matches) > 0 {
		log.WithFields(log.Fields{"matches": len(matches), "applications": dropped}).Info("battle arena: stopped with the server")
	}
}
