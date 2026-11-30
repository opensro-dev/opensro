/*
===========================================================================

arena_shop.go - an arena bot's visit to the coin store

After the way home: the bot walks to the arena exchanger, opens its
store and buys one package, reporting the outcome.

===========================================================================
*/
package main

import (
	"context"
	"fmt"

	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/battlearena"
)

/*
================
arenaBot.shop

After the way back: the exchanger, its shop, one buy. Returns the
outcome for the report: "bought", "refused 0x.." or why it never
asked.
================
*/
func (b *arenaBot) shop(ctx context.Context) string {
	_ = waitSignal(ctx, b.ready, returnTimeout)
	if err := b.goToOfficer(ctx, battlearena.ExchangerCodename); err != nil {
		return "no exchanger: " + err.Error()
	}
	exchanger := b.world.nearest(b.selfPos(), func(o *botObject) bool { return o.Codename == battlearena.ExchangerCodename })
	if exchanger == nil {
		return "no exchanger in sight"
	}
	if _, err := b.selectObject(ctx, exchanger.Gid); err != nil {
		return "exchanger select: " + err.Error()
	}
	if err := b.send(wire.OpNpcActionRequest, encodeNpcAction(exchanger.Gid, npcShopMask)); err != nil {
		return "shop open: " + err.Error()
	}
	body, err := encodeShopBuy(b.spec.Shop.Tab, b.spec.Shop.Slot, exchanger.Gid)
	if err != nil {
		return "buy body: " + err.Error()
	}
	b.mu.Lock()
	b.itemMove = nil
	b.mu.Unlock()
	if err := b.send(wire.OpItemMoveRequest, body); err != nil {
		return "buy: " + err.Error()
	}
	answer, err := b.waitAnswer(ctx, func() []byte {
		b.mu.Lock()
		defer b.mu.Unlock()
		return b.itemMove
	})
	if err != nil {
		return "buy answer: " + err.Error()
	}
	return purchaseOutcome(answer)
}

/*
================
purchaseOutcome

The item-move answer as the report's word: result 1 bought, else the
refusal's code bytes.
================
*/
func purchaseOutcome(answer []byte) string {
	if len(answer) > 0 && answer[0] == 1 {
		return "bought"
	}
	return fmt.Sprintf("refused %x", answer)
}
