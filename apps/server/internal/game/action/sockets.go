/*
===========================================================================

sockets.go - socket alchemy requests against a character's bag (#3911)

Port-only, not native to v1.150, behind SRO_SOCKET_ALCHEMY; the rules are
alchemy/socket.go's. Making a socket and destroying a stone happen at once.
Putting a stone in takes as long as a strengthening, on the same clock and in
the same job slot (alchemybatch.go): a character does one alchemy at a time,
and what ends a compound (a cancel, a death, a teleport, a logout) ends an
insertion with nothing used.

Only a bag item can be worked on, so the lent skills of worn gear never
change here.

===========================================================================
*/
package action

import (
	"errors"
	"maps"
	"slices"

	log "github.com/sirupsen/logrus"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/alchemy"
	"opensro.online/server/internal/game/item/inventory"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/transport"
)

/*
================
registerSockets
================
*/
func (rt *Runtime) registerSockets(hub *transport.Hub) {
	hub.Handle(alchemy.OpSocket, func(session *transport.Session, _ uint16, payload []byte) {
		character, division, bound := enterworld.SessionCharacter(rt.deps, session)
		if bound {
			sendFrames(session, rt.HandleSocketAlchemy(division, character, payload))
		}
	})
}

/*
================
PublishedSocketStones

The loaded stones by id for the world-entry blob; nil with the setting off.
================
*/
func (rt *Runtime) PublishedSocketStones() []enterworld.SocketStonePublication {
	if rt.Alchemy == nil || rt.Alchemy.Sockets == nil {
		return nil
	}
	stones := rt.Alchemy.Sockets.Stones
	out := make([]enterworld.SocketStonePublication, 0, len(stones))
	for _, id := range slices.Sorted(maps.Keys(stones)) {
		published := enterworld.SocketStonePublication{RefObjID: id, Skills: stones[id].Skills}
		if ref, known := rt.deps.ItemReferences().ItemRefByID(id); known && ref != nil {
			published.Name, published.Icon = ref.Name, ref.Icon
		}
		out = append(out, published)
	}
	return out
}

/*
================
HandleSocketAlchemy

With the setting off nothing answers, as natively.
================
*/
func (rt *Runtime) HandleSocketAlchemy(division string, character *enterworld.Character, payload []byte) []wire.Frame {
	if character == nil || rt.Alchemy == nil || rt.Alchemy.Sockets == nil {
		return nil
	}
	request, err := alchemy.DecodeSocket(payload)
	if err != nil {
		log.Debugf("sockets: %v", err)
		return nil
	}
	unlock := rt.lockDivision(division)
	defer unlock()
	key := compoundKey{division, character.Name}
	job, busy := rt.compoundJob(key)
	if request.Action == alchemy.SocketCancel {
		if !busy || job.socket == nil {
			return nil
		}
		rt.clearCompoundJob(key)
		return []wire.Frame{alchemy.SocketStoppedFrame()}
	}
	if busy {
		return nil
	}
	if rt.bagHeldByTrade(division, character.Name) {
		return []wire.Frame{alchemy.SocketRefusedFrame(request.Action, alchemy.SocketErrSlot)}
	}
	if request.Action != alchemy.SocketInsert {
		return rt.commitSocket(character, request, nil, rt.handlerDoors())
	}
	return rt.startSocketInsert(key, character, request)
}

/*
================
bagHeldByTrade

An open stall or exchange lists bag items by slot; nothing may change them.
================
*/
func (rt *Runtime) bagHeldByTrade(division, name string) bool {
	return rt.Stalls != nil && rt.Stalls.Keeping(division, name) || rt.Exchanges != nil && rt.Exchanges.Trading(division, name)
}

/*
================
startSocketInsert

A start that would fail is refused now rather than after the wait.
================
*/
func (rt *Runtime) startSocketInsert(key compoundKey, character *enterworld.Character, request alchemy.SocketRequest) []wire.Frame {
	items := invItemsFromBag(character.Snapshot())
	if err := rt.Alchemy.CheckSocketStone(items, request.Target, request.Stone, request.Index); err != nil {
		return socketFailure(request.Action, err)
	}
	slots := alchemy.ProcessRequest{Slots: []uint8{request.Target, request.Stone}}
	rt.storeCompoundJob(key, compoundJob{
		character: character,
		socket:    &request,
		expected:  compoundExpected(items, []alchemy.ProcessRequest{slots}),
		lastMs:    rt.Now().UnixMilli(),
	})
	return nil
}

/*
================
advanceSocketInsert

One tick of a waiting insertion. Caller holds the division lock.
================
*/
func (rt *Runtime) advanceSocketInsert(key compoundKey, job compoundJob, nowMs int64) []wire.Frame {
	job, due := compoundClock(job, nowMs)
	if !due {
		rt.storeCompoundJob(key, job)
		return nil
	}
	rt.clearCompoundJob(key)
	if rt.bagHeldByTrade(key.division, key.name) {
		return []wire.Frame{alchemy.SocketRefusedFrame(job.socket.Action, alchemy.SocketErrSlot)}
	}
	return rt.commitSocket(job.character, *job.socket, job.expected, rt.tickDoors())
}

/*
================
commitSocket

One durable change of the bag. expected is what an insertion started with: a
swapped item or stone stops it.
================
*/
func (rt *Runtime) commitSocket(character *enterworld.Character, request alchemy.SocketRequest, expected map[uint8]inventory.Item, doors characterDoors) []wire.Frame {
	var frames []wire.Frame
	var err error
	committed := doors.update(character, "socket-alchemy", func() bool {
		if character.DeletePending || !enterworld.CharacterAlive(character) {
			err = alchemy.SocketErrSlot
			return false
		}
		before := invItemsFromBag(character)
		if !compoundInputsUnchanged(before, []uint8{request.Target, request.Stone}, expected) {
			err = alchemy.SocketErrMaterial
			return false
		}
		var out alchemy.SocketOutcome
		if out, err = rt.applySocket(before, request); err != nil {
			return false
		}
		frames = alchemy.SocketFrames(request.Action, request.Target, out)
		character.MissionInventory = alchemyRows(character.MissionInventory, before, out.Items)
		if rt.UpdateQuestInventory != nil {
			quest, _ := rt.UpdateQuestInventory(character)
			frames = append(frames, quest...)
		}
		return true
	})
	if !committed {
		return socketFailure(request.Action, err)
	}
	return frames
}

/*
================
applySocket
================
*/
func (rt *Runtime) applySocket(items []inventory.Item, request alchemy.SocketRequest) (alchemy.SocketOutcome, error) {
	switch request.Action {
	case alchemy.SocketMake:
		return rt.Alchemy.MakeSocket(items, request.Target, request.Index)
	case alchemy.SocketErase:
		return rt.Alchemy.ClearSocket(items, request.Target, request.Index)
	}
	return rt.Alchemy.FillSocket(items, request.Target, request.Stone, request.Index, rt.AlchemyRoll)
}

/*
================
socketFailure

An error that is no rule's refusal is logged and answered without a text.
================
*/
func socketFailure(action uint8, err error) []wire.Frame {
	refusal := alchemy.SocketErrSlot
	if err != nil && !errors.As(err, &refusal) {
		log.Warnf("sockets: action %d: %v", action, err)
	}
	return []wire.Frame{alchemy.SocketRefusedFrame(action, refusal)}
}
