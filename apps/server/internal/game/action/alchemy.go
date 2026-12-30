/*
===========================================================================

alchemy.go - alchemy catalog wiring and runtime entry points

===========================================================================
*/

package action

import (
	"crypto/rand"
	"errors"
	log "github.com/sirupsen/logrus"
	"math/big"
	"os"
	"reflect"
	"sort"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/alchemy"
	"opensro.online/server/internal/game/item/inventory"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/magiccube"
	"opensro.online/server/internal/game/nasrun"
	"opensro.online/server/internal/transport"
)

/*
================
ConfigureAlchemy

ConfigureAlchemy loads the alchemy reference catalog and applies the server's
reinforcement rate/max-plus configuration to the runtime.
================
*/
func (rt *Runtime) ConfigureAlchemy(dir string) error {
	c, err := alchemy.LoadCatalog(dir, rt.deps.ItemReferences())
	if err != nil {
		return err
	}
	// Port-only, not native: unset or "off" keeps every authored chance.
	if c.Rates, err = alchemy.ReinforceRatesFromEnv(); err != nil {
		return err
	}
	if c.MaxPlus, err = alchemy.ReinforceMaxPlusFromEnv(); err != nil {
		return err
	}
	if c.NoAssimilation, err = alchemy.NoAssimilationFromEnv(); err != nil {
		return err
	}
	if c.StoneCheckFirst, err = alchemy.StoneCheckFirstFromEnv(); err != nil {
		return err
	}
	// Later-native (v1.696, #3915): the degree-12 dismantle tier.
	if c.AlchemyBox, err = alchemy.AlchemyBoxFromEnv(); err != nil {
		return err
	}
	// Port-only, not native (#3456 step 3c): Sabakun's jewel on a Spirit.
	c.Nasrun = nasrun.Enabled(os.Getenv(nasrun.Env))
	// Port-only, not native (#3906): Magic Cube in the reinforce elixir slot.
	c.MagicCube = magiccube.Enabled(os.Getenv(magiccube.Env))
	sockets, err := alchemy.SocketAlchemyFromEnv()
	if err != nil {
		return err
	}
	if sockets {
		if c.Sockets, err = c.LoadSocketRules(rt.skillIDByCodename); err != nil {
			return err
		}
	}
	recipes, err := alchemy.CraftSourcesFromEnv()
	if err != nil {
		return err
	}
	if recipes.Any() {
		if c.Crafting, err = c.LoadCraftRules(dir, recipes); err != nil {
			return err
		}
	}
	awaken, err := alchemy.AwakenStonesFromEnv()
	if err != nil {
		return err
	}
	if awaken {
		if c.Awaken, err = c.LoadAwakenRules(dir); err != nil {
			return err
		}
	}
	rt.Alchemy = c
	return nil
}

/*
================
AlchemyMagicOptionIDs

The loaded alchemy catalogue's magic option ids, sorted.
================
*/
func (rt *Runtime) AlchemyMagicOptionIDs() []uint32 {
	if rt.Alchemy == nil {
		return nil
	}
	ids := make([]uint32, 0, len(rt.Alchemy.Magic))
	for id := range rt.Alchemy.Magic {
		ids = append(ids, uint32(id))
	}
	sort.Slice(ids, func(i, j int) bool { return ids[i] < ids[j] })
	return ids
}

/*
================
secureAlchemyRoll

The live alchemy roll: a crypto-random value in 0..32767.
================
*/
func secureAlchemyRoll() (uint32, error) {
	n, err := rand.Int(rand.Reader, big.NewInt(32768))
	if err != nil {
		return 0, err
	}
	return uint32(n.Uint64()), nil
}

/*
================
registerAlchemy

Registers the alchemy request handlers on the transport hub.
================
*/
func (rt *Runtime) registerAlchemy(hub *transport.Hub) {
	rt.registerSockets(hub)
	rt.registerCrafting(hub)
	rt.registerAwakening(hub)
	for _, opcode := range []uint16{alchemy.OpCompound, alchemy.OpDissolve} {
		hub.Handle(opcode, func(session *transport.Session, opcode uint16, payload []byte) {
			character, division, bound := enterworld.SessionCharacter(rt.deps, session)
			if bound {
				sendFrames(session, rt.HandleAlchemyProcess(division, character, opcode, payload))
			}
		})
	}
	hub.Handle(alchemy.OpReinforce, func(session *transport.Session, opcode uint16, payload []byte) {
		character, division, bound := enterworld.SessionCharacter(rt.deps, session)
		if !bound {
			return
		}
		sendFrames(session, rt.HandleAlchemyReinforce(division, character, payload))
	})
	hub.Handle(alchemy.OpStone, func(session *transport.Session, opcode uint16, payload []byte) {
		character, division, bound := enterworld.SessionCharacter(rt.deps, session)
		if !bound {
			return
		}
		sendFrames(session, rt.HandleAlchemyStone(division, character, payload))
	})
}

/*
================
alchemyFailure

The answer frame for a failed alchemy request: [2][code] for a refusal the
client names, else a bare [0] (logged).
================
*/
func alchemyFailure(op uint16, err error) []wire.Frame {
	var refusal alchemy.Refusal
	if errors.As(err, &refusal) {
		return []wire.Frame{{Opcode: op, Payload: []byte{2, byte(refusal)}}}
	}
	if err != nil {
		log.Warnf("alchemy: opcode 0x%04X refused: %v", op, err)
	}
	return []wire.Frame{{Opcode: op, Payload: []byte{0}}}
}

/*
================
alchemyOutputCodenames

The manufactured item codenames (stones, elements, potion tablets) whose
references must reach the client before an alchemy grant hands one out.
================
*/
func (rt *Runtime) alchemyOutputCodenames() []string {
	var names []string
	if rt.Alchemy != nil {
		for name, ref := range rt.Alchemy.Items {
			// Potion-tablet products need references before their first B06D
			// grant just as stones/elements do; otherwise the bag decoder has
			// no identity for an item the server successfully manufactured.
			if ref.Flags&0x7fe == 0x5ec || ref.Flags == wire.PackTypeFlags(3, 3, 13, 1) {
				names = append(names, name)
			}
		}
	}
	sort.Strings(names)
	return names
}

/*
================
HandleAlchemyReinforce

HandleAlchemyReinforce shares the same division lock and durable character
door as item moves, purchases and Gacha. No live row is modified until the
complete detached outcome and ordered reply have been constructed.
================
*/
func (rt *Runtime) HandleAlchemyReinforce(division string, character *enterworld.Character, p []byte) []wire.Frame {
	slots, err := alchemy.DecodeReinforce(p)
	if err != nil {
		return alchemyFailure(alchemy.OpReinforceResult, err)
	}
	return rt.applyAlchemy(division, character, alchemy.OpReinforceResult, slots, false)
}

/*
================
HandleAlchemyStone

One magic or attribute stone request; see applyAlchemy.
================
*/
func (rt *Runtime) HandleAlchemyStone(division string, character *enterworld.Character, p []byte) []wire.Frame {
	slots, magic, err := alchemy.DecodeStone(p)
	if err != nil {
		return alchemyFailure(alchemy.OpStoneResult, err)
	}
	return rt.applyAlchemy(division, character, alchemy.OpStoneResult, slots, magic)
}

/*
================
applyAlchemy

Runs one alchemy operation on a detached bag and commits the outcome.
================
*/
func (rt *Runtime) applyAlchemy(division string, character *enterworld.Character, op uint16, slots []uint8, magic bool) []wire.Frame {
	if character == nil || rt.Alchemy == nil {
		return alchemyFailure(op, nil)
	}
	unlock := rt.lockDivision(division)
	defer unlock()
	var frames []wire.Frame
	var err error
	var outcome alchemy.Outcome
	// broken is the destroyed item's codename, read from the bag before
	// the commit: a destroyed item is not in outcome.Items (#1738).
	var broken string
	// targetItem is the reinforced item as it stands before the commit,
	// read the same way: a failure notice names it - and links it -
	// whether or not it survived (#2852, #3260).
	var targetItem inventory.Item
	committed := rt.deps.Update(character, "alchemy", func() bool {
		// Reinforcement and stones share the same living-character admission
		// as compound/dissolve. Keep this inside the inventory transaction so
		// a death between UI admission and the request cannot spend materials.
		if character.DeletePending || !enterworld.CharacterAlive(character) {
			return false
		}
		before := invItemsFromBag(character)
		reinforceBonus, stoneBonus := rt.alchemyBonuses(division, character)
		var result alchemy.Outcome
		if op == alchemy.OpReinforceResult {
			// Port-only (SRO_SERVER_MISSIONS): the reward event's bonus
			// at this attempt's own instant (alchemy_event.go).
			bonus := alchemy.ReinforceBonus{Stat: reinforceBonus, Event: rt.reinforceEventBonus(division, rt.Now().UnixMilli())}
			result, err = rt.Alchemy.Reinforce(before, slots, bonus, rt.AlchemyRoll)
		} else {
			result, err = rt.Alchemy.Stone(before, slots, magic, stoneBonus, rt.AlchemyRoll)
		}
		if err != nil {
			return false
		}
		frames = alchemy.ResultFrames(op, before, result)
		// Port-only (SRO_SERVER_MISSIONS): after the reply is built, so it
		// stays the native one; the observer may only give the item its
		// persistent identity, which no frame carries.
		if op == alchemy.OpReinforceResult {
			rt.observeReinforce(division, result)
		}
		outcome = result
		for _, item := range before {
			if item.Slot == result.Target {
				targetItem = item
				if result.Destroyed {
					broken = item.Codename
				}
			}
		}
		rt.noteAlchemy(character, op, targetItem, before, slots, result)
		character.MissionInventory = alchemyRows(character.MissionInventory, before, result.Items)
		if rt.UpdateQuestInventory != nil {
			quest, _ := rt.UpdateQuestInventory(character)
			frames = append(frames, quest...)
		}
		return true
	})
	if !committed {
		return alchemyFailure(op, err)
	}
	if op == alchemy.OpReinforceResult {
		rt.reinforceEventDone(division, outcome)
		rt.announcePlus(division, character.Name, outcome, rt.Now().UnixMilli())
		// A destroyed item the failure notice already announced folds
		// into that one line; the break line stays for the rest (#2852).
		if failAnnounced := rt.announcePlusFail(division, character, targetItem, outcome, rt.Now().UnixMilli()); !failAnnounced || !outcome.Destroyed {
			rt.announceBreak(division, character, broken, outcome, rt.Now().UnixMilli())
		}
	}
	return frames
}

/*
================
alchemyRows

Preserve the exact persisted rows outside the changed slots. Re-arming an
entire bag would otherwise normalize unrelated legacy quantity/variance
fields merely because the character performed Alchemy.
================
*/
func alchemyRows(rows []enterworld.InventoryRow, before, after []inventory.Item) []enterworld.InventoryRow {
	previous := map[int64]inventory.Item{}
	next := map[int64]inventory.Item{}
	for _, item := range before {
		previous[int64(item.Slot)] = item
	}
	for _, item := range after {
		next[int64(item.Slot)] = item
	}
	out := make([]enterworld.InventoryRow, 0, len(rows))
	for _, row := range rows {
		old, armed := previous[row.Slot]
		if !armed {
			out = append(out, row)
			continue
		}
		item, exists := next[row.Slot]
		if !exists {
			continue
		}
		if reflect.DeepEqual(old, item) {
			out = append(out, row)
		} else {
			out = append(out, rowsFromInvItems([]inventory.Item{item})[0])
		}
	}
	for _, item := range after {
		if _, exists := previous[int64(item.Slot)]; !exists {
			out = append(out, rowsFromInvItems([]inventory.Item{item})[0])
		}
	}
	return out
}
