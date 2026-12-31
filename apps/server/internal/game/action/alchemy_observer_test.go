/*
===========================================================================

alchemy_observer_test.go - the reinforcement observer (SRO_SERVER_MISSIONS)

Port-only, custom. The observer sees each successful reinforcement
inside its door, once, with the item as it leaves; an identity it gives
the item is the one the bag keeps. Failures and stones never reach it.
The reply frames are the native ones with or without an observer, and
without one (the switch off) no item takes an identity.

===========================================================================
*/
package action

import (
	"reflect"
	"testing"

	"opensro.online/server/internal/game/item/alchemy"
	"opensro.online/server/internal/game/item/inventory"
)

// stampedRecord is the identity the recording observer gives.
const stampedRecord = uint64(1) << 56

/*
================
recordingObserver
================
*/
type recordingObserver struct {
	calls    int
	division string
	from     uint8
	plus     uint8
}

func (o *recordingObserver) ReinforcedInDoor(division string, from uint8, item *inventory.Item, _ int64) {
	o.calls++
	o.division, o.from, o.plus = division, from, item.Plus
	item.RecordID = stampedRecord
}

/*
================
TestReinforceObserverSeesSuccessInDoor
================
*/
func TestReinforceObserverSeesSuccessInDoor(t *testing.T) {
	native, nativeCharacter := alchemyRuntime()
	nativeFrames := native.HandleAlchemyReinforce(testDivision, nativeCharacter, []byte{2, 20, 21})
	if nativeCharacter.MissionInventory[0].RecordID != 0 {
		t.Fatal("a reinforcement without the observer gave an identity")
	}

	rt, character := alchemyRuntime()
	observer := &recordingObserver{}
	rt.ReinforceObserver = observer
	frames := rt.HandleAlchemyReinforce(testDivision, character, []byte{2, 20, 21})
	if observer.calls != 1 || observer.division != testDivision || observer.from != 0 || observer.plus != 1 {
		t.Fatalf("observer saw %+v", observer)
	}
	if !reflect.DeepEqual(frames, nativeFrames) {
		t.Fatalf("frames with the observer differ from the native ones:\n%+v\n%+v", frames, nativeFrames)
	}
	if got := character.MissionInventory[0]; got.RecordID != stampedRecord || got.Plus != 1 {
		t.Fatalf("committed row = %+v", got)
	}
	nativeRow, row := nativeCharacter.MissionInventory[0], character.MissionInventory[0]
	row.RecordID = 0
	if !reflect.DeepEqual(row, nativeRow) {
		t.Fatalf("the observer changed more than the identity:\n%+v\n%+v", row, nativeRow)
	}
}

/*
================
TestReinforceObserverSkipsFailures
================
*/
func TestReinforceObserverSkipsFailures(t *testing.T) {
	rt, character := alchemyRuntime()
	rates, err := alchemy.ParseReinforceRates("2")
	if err != nil {
		t.Fatal(err)
	}
	rt.Alchemy.Rates = rates
	rt.AlchemyRoll = func() (uint32, error) { return 99, nil }
	observer := &recordingObserver{}
	rt.ReinforceObserver = observer
	frames := rt.HandleAlchemyReinforce(testDivision, character, []byte{2, 20, 21})
	if len(frames) == 0 || frames[len(frames)-1].Opcode != alchemy.OpReinforceResult {
		t.Fatalf("no reinforcement reply: %+v", frames)
	}
	if observer.calls != 0 {
		t.Fatalf("a failed reinforcement reached the observer %d time(s)", observer.calls)
	}
	for _, row := range character.MissionInventory {
		if row.RecordID != 0 {
			t.Fatalf("a failure gave an identity: %+v", row)
		}
	}
}
