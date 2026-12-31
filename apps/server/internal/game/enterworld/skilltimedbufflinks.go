/*
===========================================================================

skilltimedbufflinks.go - a timed buff that links two players

lkag, lkdh, lkdr, lkdd and abnb may be authored anywhere in the program;
the native index keeps them wherever they sit, and they ride the row's
lnks, which is checked once every block is read (linksAgree).

===========================================================================
*/

package enterworld

/*
================
timedLinkWords

The kinds of link the program asks for and their words, until the row's
lnks is known.
================
*/
type timedLinkWords struct {
	threat, damage, fence, quota, scream     bool
	threatPercent, quotaPercent, screamRange uint32
	damageWords, fenceWords                  [3]uint32
}

/*
================
timedLinkWords.kinds
================
*/
func (w timedLinkWords) kinds() int {
	kinds := 0
	for _, kind := range []bool{w.threat, w.damage, w.fence, w.quota, w.scream} {
		if kind {
			kinds++
		}
	}
	return kinds
}

/*
================
timedBuff.admitLink

Group 0 is legal: the link start applies its same-group rule only to a
nonzero group (Pain Quota authors 0).
================
*/
func (b *timedBuff) admitLink(op SkillInstruction) bool {
	if b.result.Link.Present || op.Count != 4 || !b.targeted {
		return false
	}
	b.result.Link = SkillEffectLink{Present: true, Group: op.Arguments[0], MaxDistance: op.Arguments[1], MaxOutgoing: op.Arguments[2], Board: op.Arguments[3]}
	return true
}

/*
================
timedBuff.admitLinkedThreat

lkag rides the link context (the link application): the threat split
reads word 0 only (+0x47C), word 1 has no reader, and the share is formed
as authored.
================
*/
func (b *timedBuff) admitLinkedThreat(op SkillInstruction) bool {
	if b.link.threat || op.Count != 2 {
		return false
	}
	b.link.threat, b.link.threatPercent = true, op.Arguments[0]
	return true
}

/*
================
timedBuff.admitLinkPerTarget

lks2 rides an lnks that sets an outgoing count; Mana Switch authors none
(word 2 is 0), so the per-recipient count has nothing to change. A
counted link would need it ported first.
================
*/
func (b *timedBuff) admitLinkPerTarget(op SkillInstruction) bool {
	if !b.result.Link.Present || b.result.Link.PerTarget || b.result.Link.MaxOutgoing != 0 {
		return false
	}
	b.result.Link.PerTarget = true
	return true
}

/*
================
timedBuff.admitLinkedDamage

lkdh {HP percent, MP percent, cap} (+0x3E0): the mana share pays the link
source both shares as authored, each held at the cap.
================
*/
func (b *timedBuff) admitLinkedDamage(op SkillInstruction) bool {
	if b.link.damage || op.Count != 3 {
		return false
	}
	b.link.damage, b.link.damageWords = true, [3]uint32{op.Arguments[0], op.Arguments[1], op.Arguments[2]}
	return true
}

/*
================
timedBuff.admitHunt
================
*/
func (b *timedBuff) admitHunt(op SkillInstruction) bool {
	return op.Count == 0 && b.targeted
}

/*
================
timedBuff.admitLinkedFence

lkdr {mask, percent, max hits} (+0x478: three words).
================
*/
func (b *timedBuff) admitLinkedFence(op SkillInstruction) bool {
	if b.link.fence || op.Count != 3 || op.Arguments[1] == 0 || op.Arguments[1] > 100 {
		return false
	}
	b.link.fence, b.link.fenceWords = true, [3]uint32{linkFenceMask(op.Arguments[0]), op.Arguments[1], op.Arguments[2]}
	return true
}

/*
================
timedBuff.admitLinkedScream

abnb {range} (+0x41C, one word): the status blocks after it are the row's
own, rolled by the server.
================
*/
func (b *timedBuff) admitLinkedScream(op SkillInstruction) bool {
	if b.link.scream || op.Count != 1 || op.Arguments[0] == 0 {
		return false
	}
	b.link.scream, b.link.screamRange = true, op.Arguments[0]
	return true
}

/*
================
timedBuff.admitLinkedQuota

lkdd {percent} (+0x480: one word).
================
*/
func (b *timedBuff) admitLinkedQuota(op SkillInstruction) bool {
	if b.link.quota || op.Count != 1 || op.Arguments[0] == 0 || op.Arguments[0] > 100 {
		return false
	}
	b.link.quota, b.link.quotaPercent = true, op.Arguments[0]
	return true
}

/*
================
timedBuff.linksAgree

The server installs one link slot per effect (+0x478, +0x3E0, +0x480,
+0x47C, in that order); every shipped row authors one kind. A mark (hntp)
carries no kind, no write and no threat beside it. Status blocks are a
scream link's or a monster field's.
================
*/
func (b *timedBuff) linksAgree() bool {
	kinds, link := b.link.kinds(), &b.result.Link
	if kinds > 1 || (kinds == 1 || b.huntLink) && !link.Present || b.huntLink && (kinds != 0 || b.statWrites()) {
		return false
	}
	if b.link.scream && (b.statusBlocks == 0 || !b.row.Abnormal.Present()) ||
		b.statusBlocks != 0 && !b.link.scream && !b.monsterField() {
		return false
	}
	link.Hunt = b.huntLink
	b.writeLink(link)
	return !link.Present || b.linkCarries()
}

/*
================
timedBuff.writeLink
================
*/
func (b *timedBuff) writeLink(link *SkillEffectLink) {
	w := &b.link
	link.Scream, link.ScreamRange = w.scream, w.screamRange
	link.Fence, link.FenceMask, link.FencePercent, link.FenceMaxHits = w.fence, w.fenceWords[0], w.fenceWords[1], w.fenceWords[2]
	link.Quota, link.QuotaPercent = w.quota, w.quotaPercent
	link.Threat, link.ThreatPercent = w.threat, w.threatPercent
	link.Mana, link.ManaHPPercent, link.ManaPercent, link.ManaCap = w.damage, w.damageWords[0], w.damageWords[1], w.damageWords[2]
}

/*
================
timedBuff.linkCarries

A link carries only the stat blessings and lkag so far; a linked defp
would need its source-half rule checked first. The linked runtime
installs only stri/inti writes, so a threat link with blk or odar would
silently drop them and stays refused. A damage link carries lkdh alone:
the linked runtime has no rule for it beside stat writes. A fence, quota
or scream link carries its share alone, as Mana Switch does.
================
*/
func (b *timedBuff) linkCarries() bool {
	r := &b.result
	if b.defense || r.Area.Present || r.Persistent {
		return false
	}
	if r.Link.Threat {
		return !r.Block.Present && !r.IncomingReduction
	}
	return b.link.kinds() == 0 || !b.statWrites()
}
