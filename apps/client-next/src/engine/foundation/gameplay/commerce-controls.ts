/*
===========================================================================

commerce-controls.ts - the replacement transport's world control frames

Browser-only frames in the transport control range (below 256) that carry
state native packets cannot: commerce, and the beta public chat
transcript. The server defines the same numbers (internal/game/action:
commerce.go, buyback.go, commerce_references.go, itemmall.go;
market.go; internal/game/social/chat: wire.go; internal/game/progression:
skillrecall.go). The world session admits exactly
these after EnterWorld; a frame the gate does not know ends the session,
which is how the Item Mall catalogue disconnected every client (F10).

===========================================================================
*/

export const SHOP_CATALOG_CONTROL = 11;
export const SHOP_INVENTORY_CONTROL = 12;
export const SHOP_BUYBACK_CONTROL = 13;
export const COMMERCE_REFERENCES_CONTROL = 14;
export const MALL_CATALOG_CONTROL = 15;
// The server's replayed public transcript (chat/history.go OpChatHistory).
export const CHAT_HISTORY_CONTROL = 16;
// The beta's earned silk pushes the account's new mall balance (server
// action/betasilk.go opMallBalance; port-only, not native).
export const MALL_BALANCE_CONTROL = 17;
// The silk history inquiry and its answer (server action/itemmall.go
// opMallSilkHistory; port-only wire: the v1.150 window's Inquire handler
// is an empty stub and no packet exists. The lists themselves - Buying
// and the later client's Obtained list - are native v1.696, #3916).
export const MALL_SILK_HISTORY_CONTROL = 18;
// The crest register upload (server action/crestregister.go
// opCrestRegister; #2282): the picked crest image rides up, the verdict
// rides back.
export const CREST_UPLOAD_CONTROL = 19;
// The consignment market's requests and answers (server action/market.go
// opMarket; port-only, not native, SRO_CONSIGNMENT; #3529).
export const MARKET_CONTROL = 20;
// A skill reset scroll's kept skills and masteries (server
// progression/skillrecall.go SkillRecallControl; port-only, not native,
// SRO_SKILL_RESET_SCROLL; release protocol 20).
export const SKILL_RECALL_CONTROL = 21;
// The smallest-stack reload choice, one byte (server
// action/ammunitionpreference.go opAmmoReloadPreference; port-only,
// not native, #4527): 1 reloads the quiver from the smallest matching
// bag stack, 0 is the original's lowest bag slot. There is no answer.
export const AMMO_RELOAD_CONTROL = 22;
// The store page's questions to the shard's own program and their answers
// (server action/storecall.go opStoreCall; port-only, custom, SRO_STORE_URL).
// Only a client that asked is ever answered.
export const STORE_CALL_CONTROL = 26;

/*
================
isWorldControl
================
*/
export function isWorldControl( opcode: number ): boolean {
	return opcode === SHOP_CATALOG_CONTROL || opcode === SHOP_INVENTORY_CONTROL ||
		opcode === SHOP_BUYBACK_CONTROL || opcode === COMMERCE_REFERENCES_CONTROL || opcode === MALL_CATALOG_CONTROL ||
		opcode === CHAT_HISTORY_CONTROL || opcode === MALL_BALANCE_CONTROL || opcode === MALL_SILK_HISTORY_CONTROL ||
		opcode === CREST_UPLOAD_CONTROL || opcode === MARKET_CONTROL || opcode === SKILL_RECALL_CONTROL ||
		opcode === STORE_CALL_CONTROL;
}
