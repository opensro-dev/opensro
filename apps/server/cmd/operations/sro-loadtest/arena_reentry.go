/*
===========================================================================

arena_reentry.go - the bot's answer to a teleport's scene load

A teleport puts the session into loading until the client answers with
game-ready (0x3012). A test bot answers at once, unless a duel scenario
asked it to arrive late (arriveDelayMs, BR-261214-2055-7405): then the
named teleport's answer waits, as a slow scene load does.

===========================================================================
*/
package main

import "time"

/*
================
arenaBot.answerReentry

Ends the loading state a teleport opened (0x3012). The teleport
delayNextReentry named may wait readyDelay, as a slow scene load does;
the frame pump never blocks on it.
================
*/
func (b *arenaBot) answerReentry() {
	b.mu.Lock()
	delay := time.Duration(0)
	if b.resetGen == b.readyDelayGen {
		delay = b.readyDelay
	}
	b.mu.Unlock()
	if delay <= 0 {
		_ = b.send(opGameReady, nil)
		return
	}
	b.note("answering the arena teleport %s late", delay)
	time.AfterFunc(delay, func() { _ = b.send(opGameReady, nil) })
}

/*
================
arenaBot.delayNextReentry

The next teleport (a match's arena entry) answers delay late.
================
*/
func (b *arenaBot) delayNextReentry(delay time.Duration) {
	b.mu.Lock()
	defer b.mu.Unlock()
	b.readyDelay = delay
	b.readyDelayGen = b.resetGen + 1
}
