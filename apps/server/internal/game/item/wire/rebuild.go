/*
===========================================================================

rebuild.go - private refund prompt for the beta mastery migration

Older tabs can still follow the plain All chat instruction.

===========================================================================
*/
package wire

const (
	NoPendingRebuild = "No pending mastery reset to confirm."
	RebuildCommand   = "/rebuild confirm"
	RebuildPrompt    = "SP locked. Stop auto-training first. Type " + RebuildCommand + " in All chat to unlock."
)
