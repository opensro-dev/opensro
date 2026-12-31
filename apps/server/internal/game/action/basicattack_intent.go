// Shared pursuit and cast state owned by the action command slot.
package action

import "opensro.online/server/internal/game/world/simulation"

/*
==================
basicAttackIntent

basicAttackIntent is the authoritative continuation of one native engage
command. The wire command chooses the target once; subsequent ticks keep
approaching and striking until a superseding command or invalid state
clears the intent. SupportCast walks into reach for one support cast.
FollowTarget instead retains Trace pursuit without opening combat. All
three share one slot so a superseding command cannot leave a second owner.
==================
*/
type basicAttackIntent struct {
	PriorBasic     uint32                // same-target basic order displaced by a combo, zero otherwise
	Deferred       *deferredObjectAction // immutable command admitted behind a committed cast
	FollowTarget   bool                  // persistent Trace pursuit, with no combat action
	FollowCaravan  bool                  // keep player sessions separate from the event animal
	FollowSession  uint64                // prevents a reconnected target inheriting old pursuit
	SupportCast    bool                  // a player-targeted heal, cure or resurrection waiting for reach
	CaptureCast    bool                  // a Monster Mask waiting to reach its corpse
	SingleCast     bool                  // executes the explicit sequence before any authored basic continuation
	ItemSkill      bool                  // the single cast is an item's own skill, never learned (itemSkillCast)
	ResumeBasic    bool                  // transition resolves the current weapon after the explicit action closes
	ResumeNotified bool                  // the skill-to-basic count transition has reached the actor
	ComboRootID    uint32                // nonzero only after a root stage commits; never supplied by the client
	ChainPercent   float32               // action percent captured when the chain root committed; zero until then
	DivisionID     string
	CharacterName  string
	TargetGid      uint32
	SkillID        uint32
	ActionReach    simulation.ActionReach
	CooldownMs     int64
	NextActionMs   int64
	// WaitUntilMs is the first tick at which the full evaluation may
	// act again, stamped by the evaluation itself when it settles
	// into the swing wait (#3101). The tick skips the intent while
	// nowMs < WaitUntilMs instead of re-resolving its whole combat
	// context to arrive at the same wait. Zero - every fresh,
	// promoted or replaced intent - always evaluates.
	WaitUntilMs int64

	// ApproachTargetSample is the live target pose from which the most recent
	// player movement goal was authored. It belongs to this attack intent; the
	// monster's private movement-plan destination must never cross this
	// boundary. HasApproach records that a goal was issued even after the
	// player reaches it, so a slowly moving target cannot restart one tiny leg
	// per simulation tick.
	ApproachTargetSample     simulation.Spawn
	ApproachIssuedAtMs       int64
	HasApproach              bool
	ApproachMovementRevision uint64
	// StructureContact: the approach ended blocked against the targeted
	// structure, its footing the contact (approachesStructure); a new leg clears it.
	StructureContact bool
}
