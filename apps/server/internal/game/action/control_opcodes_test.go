/*
===========================================================================

control_opcodes_test.go - each control-range number names one frame per way

The transport plane's control range (0x0006-0x00FF) holds the transport's
own extensions (internal/transport/envelope.go) and the game lanes' world
controls. Every one is a number the port chose, so nothing but this list
keeps two lanes from choosing the same one. The replay snapshot (#6074)
first took 0x000D and 0x000E, already the buyback and commerce item
reference controls: the client hands every 0x000E to its reference ingest,
and the hub's last registration wins, so the Record press would have
replaced buyback on a server with the snapshot on.

A number may name one frame towards the server and another towards the
client (0x000B is OpStreamAck up and the shop catalogue down), never two
frames the same way. A new control is added here.

===========================================================================
*/

package action

import (
	"testing"

	"opensro.online/server/internal/game/progression"
	"opensro.online/server/internal/game/social/chat"
	"opensro.online/server/internal/transport"
)

/*
================
controlOpcode

One control-range frame and the ways it travels.
================
*/
type controlOpcode struct {
	name     string
	opcode   uint16
	toServer bool
	toClient bool
}

/*
================
TestControlOpcodesNameOneFramePerWay
================
*/
func TestControlOpcodesNameOneFramePerWay(t *testing.T) {
	controls := []controlOpcode{
		{"transport.OpEnterWorld", transport.OpEnterWorld, true, false},
		{"transport.OpEnterWorldResult", transport.OpEnterWorldResult, false, true},
		{"transport.OpStructuredSidecar", transport.OpStructuredSidecar, false, true},
		{"transport.OpPredictedMove", transport.OpPredictedMove, true, false},
		{"transport.OpPredictedMoveResult", transport.OpPredictedMoveResult, false, true},
		{"transport.OpStreamAck", transport.OpStreamAck, true, false},
		{"transport.OpTransportReport", transport.OpTransportReport, true, false},
		{"transport.OpReplaySnapshotRequest", transport.OpReplaySnapshotRequest, true, false},
		{"transport.OpReplaySnapshot", transport.OpReplaySnapshot, false, true},
		{"opShopCatalog", opShopCatalog, false, true},
		{"opShopInventory", opShopInventory, false, true},
		{"opShopBuyback", opShopBuyback, true, true},
		{"opCommerceItemReferences", opCommerceItemReferences, false, true},
		{"opMallCatalog", opMallCatalog, true, true},
		{"chat.OpChatHistory", chat.OpChatHistory, true, true},
		{"opMallBalance", opMallBalance, false, true},
		{"opMallSilkHistory", opMallSilkHistory, true, true},
		{"opCrestRegister", opCrestRegister, true, true},
		{"opMarket", opMarket, true, true},
		{"progression.SkillRecallControl", progression.SkillRecallControl, false, true},
		{"opAmmoReloadPreference", opAmmoReloadPreference, true, false},
		{"opStoreCall", opStoreCall, true, true},
		{"OpBetaSilkPresence", OpBetaSilkPresence, true, false},
	}
	toServer := map[uint16]string{}
	toClient := map[uint16]string{}
	for _, control := range controls {
		if control.toServer {
			claim(t, toServer, control, "client to server")
		}
		if control.toClient {
			claim(t, toClient, control, "server to client")
		}
	}
}

/*
================
claim

Records control's number for one way, failing when another frame already
holds it that way.
================
*/
func claim(t *testing.T, way map[uint16]string, control controlOpcode, label string) {
	t.Helper()
	if held, ok := way[control.opcode]; ok {
		t.Errorf("0x%04X names both %s and %s %s", control.opcode, held, control.name, label)
		return
	}
	way[control.opcode] = control.name
}
