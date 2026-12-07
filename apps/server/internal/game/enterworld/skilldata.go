/*
===========================================================================

skilldata.go - the skill table: loading and projecting skilldata rows

===========================================================================
*/

package enterworld

import (
	_ "embed"
	"fmt"
	"opensro.online/server/internal/data/texttable"
	"opensro.online/server/internal/game/abnormal"
	"opensro.online/server/internal/game/item/statuseffect"
	"opensro.online/server/internal/game/sookarena"
	"opensro.online/server/internal/game/world/monster"
	"os"
	"path/filepath"
	"sync"

	log "github.com/sirupsen/logrus"
)

//go:embed data/qinshi_tomb_skilldata.tsv
var qinshiTombSkillDataTSV string

// The skill-learn authority table.
//
// The native learn costs and prerequisites are NOT computed: the client
// reads them out of the shipped skilldata textdata. The client's loader
// (Client_LoadGameDataTables @0x00722f78/@0x00722fc0) feeds skilldata.txt -
// an index of shard files - plus skilldata_virtual.txt through the same
// type-1 parser, and each row lands in a CSkillData record whose info
// block starts at +0x694 (CSkillData_GetExtendedInfo returns it).
//
// The row parser is CSkillData_ParseTextRow: 117 sequential tab-field
// reads after the caller consumed the leading service flag, so parser
// read N is column N+1 of the 118-column shipped rows (verified: every
// one of the 27835 shipped rows carries exactly 118 columns). The columns
// below are the ones the learn plane needs, each pinned by a client USE
// of its info offset, not by lore:
//
//	col 1  -> info+0x00  skill id (the 0x72CB request names it)
//	col 2  -> info+0x04  group key: ActiveSkillCollection_IsSkillLearned
//	          (client @0x0084ffb0) compares it across learned skills;
//	          LearnedSkillMap_AddRecordByHost (client @0x00850aba)
//	          matches the entry to replace on upgrade
//	col 7  -> info+0x60  skill level within the group (u8):
//	          ActiveSkillCollection_IsSkillLearned's level compare,
//	          LearnedSkillMap_AddRecordByHost's prev+1 == new walk
//	          (client @0x00850ac9)
//	col 9  -> info+0x64  chain link (u32): the id of the NEXT sub-skill in
//	          a chain (1S -> 2S -> 3S -> 0). The only client read is the
//	          tooltip aggregator CSkillData_ComposeTooltipDescription
//	          (client @0x00807009), which walks the links from the learned
//	          ROOT row - the sub-rows are never learned themselves
//	col 34/35 -> info+0xa4/0xa8  required mastery ids:
//	          SkillMasteryBlock_CanLowerMastery (client @0x0085087f)
//	          walks exactly the two dwords 0xa4..0xa8
//	col 36/37 -> info+0xac/0xad  required LEVEL of that mastery (u8
//	          pair (client @0x00850889) in the same walk, compared against
//	          the character's mastery record level byte)
//	col 38/39 -> info+0xb0/0xb4  required STR/INT: the notice table's
//	          category-5 codes 3/4 are UIIT_STT_SKILL_LEARN_STR/
//	          INT_INSUFFICIENCY (CGInterface_ShowSystemNotification
//	          (client @0x0068a219/@0x0068a21e)).
//	          Shipped skilldata carries 0 in every row, so these gates
//	          only fire on custom data (same posture as itemdata
//	          ReqStr/ReqInt).
//	col 40..42 -> info+0xb8..0xc0  prerequisite skill GROUP ids:
//	          CSkillManager_CanWithdrawSkillRank (client @0x008501e6)
//	          compares
//	          these three dwords against another skill's group key
//	          (info+0x04)
//	col 43..45 -> info+0xc4..0xc6  required learned LEVEL of that group
//	          (u8 triple in the same walk)
//	col 46 -> info+0xc8  the SP cost: named by the client's own assert
//	          "pSkill->pSkillData->GetData()->m_nReq_Sp"
//	          (CIFSkillBoard_RefreshLearnedSkillCells @0x00585094)
//
// Deliberately a TABLE and not a formula: a missing file degrades LOUD
// and the learn gate refuses rather than guessing a cost (the
// leveldata.go posture).

/*
==================
SkillRequirement

SkillRequirement is one "needs X at level >= N" pair; ID 0 is the
shipped sentinel for "no requirement" (22642 of 27835 rows carry 0 in
the first mastery slot).
==================
*/
type SkillRequirement struct {
	ID    uint32
	Level int64
}

/*
==================
SkillAttack

SkillAttack is the first encoded `att` block in one v1.150 skill row.
The encoded-parameter index keeps this block, and the server's formula
helpers consume the same five-value body. Only the four values whose
server roles are pinned are named; Value5 is retained as evidence
without inventing semantics.
==================
*/
type SkillAttack struct {
	MasteryEnhancement bool               // getv MAAT; the server's mastery-rank read gates mastery scaling
	MasteryIDs         [2]uint32          // required mastery identities, not minimum training levels
	DownAttack         SkillDownAttack    // da: applied to each integer lane against motion state 8
	Parameters         SkillParameterMask // getv bindings, separate from displayed stats
	Present            bool
	Flags              uint32
	Percent            int64
	Min                int64
	Max                int64
	Value5             int64
	// ImpactCount is the number of action-result stages generated for one
	// accepted action. Retail defaults this to one, then
	// the server's impact-stage builder overrides it
	// from the encoded `cm` pair when cm[0] == 2. Sword base carries
	// `cm,2,2`; this is why one sword action owns two damage rows even though
	// it remains one cast/token/cooldown transaction.
	ImpactCount uint8
	// Atca is RefSkill+0x3BC: {mask, percent}. The server's hit-outcome
	// calculation multiplies the summed lanes by
	// (1 + percent/100) when mask shares a bit with the target's abnormal
	// mask (+0xD34). Shipped pierce rows use 0x41C0: sleep, root, slow, stun.
	Atca        bool
	AtcaMask    uint32
	AtcaPercent uint32
}

/*
================
SkillRow

SkillRow is one skilldata record's learn-plane fields.
================
*/
type SkillRow struct {
	// AssistsCompanions: a cast of this skill sends the caster's attack pets
	// onto its target (motion record +0xBD, skillassist.go).
	AssistsCompanions bool
	// Column 47, native server +C4: 0 China, 1 Europe, 3 unrestricted.
	RequiredRace    uint8
	StructureRepair SkillStructureRepair
	// Validated replacement inputs, independent from executable admission.
	// A refusal is retained instead of treating a malformed program as neutral.
	Replacement        statuseffect.ReplacementDescriptor
	ReplacementPinned  bool
	ReplacementRefusal string
	// Native cast lifecycle, distinct from voluntary buff cancellation policy.
	LinkedSkillID           uint32
	CancellationDeferred    bool
	InstantSelfEffectPinned bool   // complete non-attack self effect activation
	OffenseRefusal          string // exact first failed production gate; not a full missing-feature claim
	Knockdown               SkillKnockdown
	Reqc                    SkillReqc
	// SelectorMask is scls (0x73636C73) at RefSkill+0x380. Argument 1 is bit 0,
	// installed by the server's selector installer while that skill is active.
	SelectorMask uint32
	// ExpIncrease is expi (0x65787069, RefSkill+0x3EC): the buff writes its
	// first word to parameter 0xB9 and its second, the EXP percent an
	// attack pet's award adds, to 0xBA.
	ExpIncrease [2]uint32
	Reqi        SkillReqi
	Aura        SkillAura
	// BuffModifiers are the dru / odar blocks any buff installs.
	BuffModifiers SkillBuffModifiers
	Heal          SkillHeal
	CastGate      SkillCastGate
	Knockback     SkillKnockback
	// Abnormal is every tagRefSkill status block the server rolls.
	Abnormal abnormal.SkillParams
	Threat   SkillThreat
	// Column 19 (client info+8c). The server accepts exactly 1.
	ContinueBasicAttack bool
	NameAttackContent   bool
	ProjectileSpeed     uint32 // source column 16; world units/second, NOT milliseconds
	ActionHandler       SkillActionHandler
	Ammunition          SkillAmmunition
	CriticalModifier    SkillCriticalModifier
	PassiveCritical     SkillPassiveCritical
	PassiveParameters   SkillPassiveParameters
	PassiveDefense      SkillPassiveDefense
	BodyStatus          SkillBodyStatus
	PositionEffect      SkillPositionEffect
	MovementModifier    SkillMovementModifier
	Summon              monster.SummonSkill
	Imbue               SkillImbue
	// Wall is the Force walls' pw block (skillwall.go).
	Wall SkillWall
	// WallBypass is ck, lfst, pdmg or pdm2: the attack skips a
	// defender's wall absorb record.
	WallBypass bool
	// Ck is the ck block (+0x248): no block chance for its hits.
	Ck bool
	// CkChance is ck's kill chance (copied to the target group's
	// +0xF; the hit roll uses it).
	CkChance          uint8
	Recovery          SkillRecovery
	TimedEffect       SkillTimedEffect
	Concealment       SkillConcealment
	MonsterCapture    SkillMonsterCapture
	Duplicate         SkillDuplicate
	DamageCancel      SkillDamageCancel
	MonsterSelfEffect SkillMonsterSelfEffect
	// MonsterDummyAttack is a monster's attack that strikes nobody
	// (parseSkillMonsterDummyAttack, the winter Snow Slave's).
	MonsterDummyAttack bool
	// DeferredVital is the row's pmhp block in its deferred mode
	// (skilldeferred.go): queued on the caster at engage, self-applied
	// after the swing.
	DeferredVital SkillDeferredVital
	// MonsterStackingEffect is an event-cast persistent mom buff (skillmonsterself.go).
	MonsterStackingEffect SkillMonsterStackingEffect
	// HostileDebuff is an enemy-targeted buff instance (skillhostiledebuff.go).
	HostileDebuff        SkillHostileDebuff
	Consumption          SkillConsumption
	DirectOffensePinned  bool
	OffensiveStagePinned bool // complete executable stage; root admission also validates every link
	// StatusCast marks a damage-free hostile status program (skillstatuscast.go):
	// its single impact is a zero-damage record that only rolls statuses.
	StatusCast bool
	// CreatureStatusCast is the complete damage-free program admitted for NPC/COS AI.
	CreatureStatusCast bool
	// AreaBurst marks an untargeted caster-centred attack (skillareaburst.go):
	// no target, its victims are the hostile monsters around the caster.
	AreaBurst bool
	// FixedDamage marks a pdmg hit (skillfixeddamage.go): its single impact
	// deals the authored amount, and dmgt converts the damage into MP.
	FixedDamage SkillFixedDamage
	// RatioDamage marks a pdm2 hit (skillratiodamage.go): its impact
	// adds Percent of the target's maximum hit points.
	RatioDamage SkillRatioDamage
	// LifeSteal marks an lfst hit (skilllifesteal.go): its damage is the
	// life taken, which the caster recovers.
	LifeSteal SkillLifeSteal
	// CombatTrap is a planted hostile trap program (skilltrap.go).
	CombatTrap SkillCombatTrap
	// TrapField is a planted hostile field that pulses its statuses
	// (skilltrap.go).
	TrapField     SkillTrapField
	OffensiveArea SkillOffensiveArea
	// ActionArea is efr kind 1 (RefSkill +0x28C) on any row, recorded by the
	// parameter index: a monster's attack reads it although the player
	// offense gate refuses its row. OffensiveArea is the admitted player copy.
	ActionArea SkillOffensiveArea
	// FixTargetPosition is fitp (0x66697470, RefSkill+0x578): a shape-3
	// release takes its direction from the position stored at preparation.
	FixTargetPosition bool
	// Native encoded alcu/luck blocks feed ParamKeeper AC/AD respectively.
	AlchemyStoneBonus     uint32
	AlchemyReinforceBonus uint32
	SpawnToken            bool
	// Raw column 8, retail CSkillData_ParseTextRow (client @0x007f9451) / info+61.
	// Unlike SpawnToken, action timing distinguishes value 2 from other values.
	ActionKind            uint8
	SpawnStatus           bool
	EffectRider           bool
	HuntingPoint          bool
	StealthDuration       bool
	EffectDurationPresent bool
	HideDetectionBuff     bool
	IndefiniteBuffTimer   bool
	EffectDurationMs      uint32
	ID                    uint32
	// Codename is the row's stable string key (col 3, e.g.
	// SKILL_CH_SWORD_BASE_01). Numeric skill ids DRIFT between client
	// versions (the published 1.188 default-skill list resolves to chain
	// sub-rows and test rows in our v1.150 table - lane6 notes 3.2), so
	// anything that must name a specific row across versions resolves by
	// codename; the creation seed (defaultskills.go) is the first user.
	Codename      string
	NameSymbol    string
	Icon          string
	BuffSecondary bool // CSkillData +0x134, encoded bbuf tag (CSkillData_IndexParameterTags @0x0084b2f0 / CIFBuffViewer_AddBuff @0x006df560).
	// SpeedBuff is CSkillData hste (+0x94) or hst2 (+0x98).
	// CIFBuffViewer_ApplySpeedBuffSuppression @0x006de630 and
	// CIFMagicStateBoard_ApplySpeedBuffSuppression @0x006e2580 suppress
	// every such primary slot except the last one with a nonzero value.
	SpeedBuff SkillSpeedBuff
	// Hide is hide (+0x1F0) and Detect is dttp (+0x1EC), both [mask, level].
	// CICharactor_CollectActiveBuffsFromDecorations @0x008608a0 marks a
	// hide buff suppressed once the carrier's detection covers it.
	// Sight is dtt (+0x1E8): the viewer's own detection
	// (CICharactor_AggregateDebuffStatusEffects @0x0085cc70).
	Hide, Detect, Sight SkillStatusLevel
	// DetectRange is the radius of a shape-1 efr (+0x64, in the same
	// aggregation); 0 means the detection reaches every distance.
	DetectRange uint32
	Group       uint32
	// Level is the skill's level within its group (col 7 / info+0x60).
	Level int64
	// ChainNext is the chain link (col 9 / info+0x64): the id of the next
	// sub-skill row of a chain, 0 for none. Pointer and target always
	// share group AND level in the shipped data, and targets never carry
	// an SP cost.
	ChainNext uint32
	// ChainSub marks a row some other row's ChainNext points at. Such a
	// row is never learnable: the client resolves it from the chain ROOT
	// (tooltip walk CSkillData_ComposeTooltipDescription (client @0x00807009)) and
	// its skill board can only compose 0x72CB with the root id
	// (CIFSkillSlot_UpdateLevelUpButton @0x00588c03 ->
	// GlobalDataManager_FindGroupSkillByLevel first-match; the root is
	// first in parse order and the lowest id in all 401 shipped chain
	// sets). Computed after load, not a column.
	ChainSub bool
	// ActionCastingTimeMs is the server's normalized release interval, columns
	// 11 + 12. The server's reference-data load folds preparation
	// into casting once before any execution handler reads refSkill+74. The
	// following ActionDurationMs is recovery, not the complete action lifetime.
	// ActionCastingTimePinned distinguishes a legitimate zero from a malformed
	// or missing cell.
	ActionCastingTimeMs     uint32
	ActionCastingTimePinned bool
	// ActionDurationMs is column 13 / CSkillData info+0x74. The shipped
	// _RefSkill schema names this Action_ActionDuration; it is the recovery
	// phase after ActionCastingTimeMs, not the complete action lifetime.
	// ActionDurationPinned distinguishes a legitimate zero from a malformed
	// or missing cell.
	ActionDurationMs     uint32
	ActionDurationPinned bool
	// CoolTimeMs is column 14 / CSkillData info+0x78. The v1.150 client
	// reads this exact dword to arm the skill cooldown after an accepted
	// action; the server uses the same value as the repeat cadence of base
	// attack intent. TimingPinned distinguishes a legitimate zero from a
	// malformed/missing cell.
	CoolTimeMs uint32
	// CSkillData_ParseTextRow (client @0x007f94fb) stores column 18 at
	// info+88; CSkillCoolTimeManager_GetRemainingMsBySkill
	// (client @0x0084b0e0) reads its high byte (+8B).
	CoolTimeGroup uint8
	TimingPinned  bool
	// ActionRange is column 21. Monster default skills carry the authored
	// range here (melee examples 4..10, Bandit Archer 130). EU caster base
	// attacks author 150; zero-range basics delegate to equipped RefItem
	// range. ActionRangePinned preserves that
	// distinction from a malformed cell.
	ActionRange       float64
	ActionRangePinned bool
	// AIWeight is column 66 (RefSkill +0x164, a word): a monster's chance
	// weight for this default skill in the server's weighted choice, and a
	// summon's health band. Zero never takes part in the choice.
	AIWeight uint16
	// Column 67, RefSkill +166: AI registration and healing-threat category.
	Category uint8
	// Masteries are the two required-mastery slots (cols 34/36, 35/37).
	Masteries [2]SkillRequirement
	// ReqStr/ReqInt gate on the character's STR/INT words (cols 38/39;
	// all-zero in shipped data).
	ReqStr int64
	ReqInt int64
	// Prerequisites are the three required-group slots (cols 40+43,
	// 41+44, 42+45): the character must hold a learned skill of that
	// GROUP at that level or higher.
	Prerequisites [3]SkillRequirement
	// SPCost is m_nReq_Sp (col 46).
	SPCost int64
	// TargetRequired is RefSkill+0x97 / column 22. +0x98 is TargetType_Animal
	// (column 23), not this byte.
	TargetRequired bool
	// Targets is columns 22..32, the bytes the server's target-permission check reads.
	Targets SkillTargets
	// RequiredWeaponKinds are info+0xd8/+0xdc / columns 50/51. Values map
	// directly to the equipped weapon's TID4; 255 is the empty sentinel and
	// kind 1 is unarmed.
	RequiredWeaponKinds [2]uint8
	// Attack is the primary encoded attack block beginning at column 69.
	// Runtime currently accepts only rows whose primary block is `att`; an
	// absent or different block fails closed.
	Attack SkillAttack
	// CombatPinned is true only when target shape, both weapon-kind cells,
	// and the complete primary attack block were present and valid. It keeps
	// malformed combat-tail cells distinct from their legal zero/sentinel
	// values.
	CombatPinned bool
	// VoluntaryCancelBlocked is the encoded `nbuf` marker. The server's
	// encoded-parameter writer stores the marker body pointer at
	// record+0x35c; its effect-stop request refuses a
	// client stop while it is present unless the live effect's source
	// descriptor explicitly overrides that protection. This belongs to skill
	// data, not to a UI-provided "cancelable" flag.
	BuffCancelConfirm      bool
	BuffCancelInstance     bool
	VoluntaryCancelBlocked bool
}

/*
==================
ActionLifecycleMs

ActionLifecycleMs returns the complete authored action-actor lifetime.
The sum is widened before addition so valid u32 source cells cannot wrap.
This is the server B505/behavior deadline contract; BAN duration remains a
client presentation input and is never consulted here.
==================
*/
func (r SkillRow) ActionLifecycleMs() (uint64, bool) {
	if !r.ActionCastingTimePinned || !r.ActionDurationPinned {
		return 0, false
	}
	return uint64(r.ActionCastingTimeMs) + uint64(r.ActionDurationMs), true
}

// continueBasicAttackColumn is ref +0x90 (_RefSkill Action_AutoAttackType).
// The server's auto-command actor resumes the basic attack only
// when the byte is exactly 1 (cmp byte [ref+0x90], 1); the 2 that
// 371 retail rows author (the bow buffs among them) and 0 end the attack.
// The chain-latency reader's nonzero test only returns the borrowed chain latency.
const continueBasicAttackColumn = 19

// resumesBasicAttack is the one value the resume check accepts.
const resumesBasicAttack = 1

// skillActivityQueued is the activity (column 8) of an ordinary cast;
// the server's cast start compares ref +0x65 with 2.
const skillActivityQueued uint8 = 2

/*
==================
HaltsWalk

Whether a cast of this row stops its caster's walk: the server's cast
start calls StopMove for activity 2. Instant
activities (imbues, speed skills) run beside the walk.
==================
*/
func (r SkillRow) HaltsWalk() bool {
	return r.QueuedActivity()
}

/*
==================
QueuedActivity

Whether the row is an ordinary queued cast (activity 2). The reference
server's skill-cast command starts only these; any other activity - 0 on
every passive - is consumed there with no frame (#4152 cites the read).
==================
*/
func (r SkillRow) QueuedActivity() bool {
	return r.ActionKind == skillActivityQueued
}

/*
==================
SkillDataSource

SkillDataSource resolves skilldata rows. A nil source means the table
never loaded, which the skill-learn gate treats as "cannot price or
verify a learn" (refuse), never as "free".
==================
*/
type SkillDataSource interface {
	// SkillByID answers the row for a skill id; ok=false when the
	// shipped data has no such row, which must refuse the learn.
	SkillByID(id uint32) (SkillRow, bool)
}

// Column indices (0-based over the full 118-column row; see the header
// comment for the parser-offset derivation and use-site pins).
const (
	SkillRaceAny = 3
	// Columns 10 and 15 are retained metadata in the traced native owners:
	// infer no extra action timer. Column 14 owns reuse delay; the server folds
	// preparation into casting. The column audit records this inference's scope.
	skilldataColID              = 1
	skilldataColGroup           = 2
	skilldataColCodename        = 3
	skilldataColLevel           = 7
	skilldataColChainNext       = 9
	skilldataColActionPreparing = 11
	skilldataColActionCasting   = 12
	skilldataColActionDuration  = 13
	skilldataColCoolTimeMs      = 14
	skilldataColActionRange     = 21
	skilldataColReqMastery1     = 34
	skilldataColReqMastery2     = 35
	skilldataColReqMasteryLv1   = 36
	skilldataColReqMasteryLv2   = 37
	skilldataColReqStr          = 38
	skilldataColReqInt          = 39
	skilldataColReqGroup1       = 40
	skilldataColReqGroup2       = 41
	skilldataColReqGroup3       = 42
	skilldataColReqGroupLv1     = 43
	skilldataColReqGroupLv2     = 44
	skilldataColReqGroupLv3     = 45
	skilldataColReqSP           = 46
	skilldataColReqRace         = 47
	skilldataColTargetRequired  = 22
	skilldataColWeaponKind1     = 50
	skilldataColWeaponKind2     = 51
	skilldataColAIWeight        = 66
	skilldataColCategory        = 67
	skilldataColActionHandler   = 68
	skilldataColPrimaryTag      = 69
	skilldataColAttackFlags     = 70
	skilldataColAttackPercent   = 71
	skilldataColAttackMin       = 72
	skilldataColAttackMax       = 73
	skilldataColAttackValue5    = 74
	skilldataColEncodedTail     = 69
	skilldataMinColumns         = 47
)

// little-endian "att\0", as stored in the numeric skilldata parameter cell.
const skillAttackTag int64 = 0x00617474

// little-endian "cm\0\0". The server's encoded-parameter writer
// stores its two-value body at SkillDataRecord+0x288;
// its impact-stage builder consumes shape [2, impactCount].
const skillMultiImpactTag int64 = 0x00006d63

// multi-character constant `nbuf` as compared by the server's skill-data
// encoded-parameter parser. Its body pointer becomes record+0x35c,
// the non-forced effect-stop protection the server checks.
const skillNoVoluntaryCancelTag int64 = 0x6e627566

/*
==================
TextdataSkills

TextdataSkills is the SkillDataSource over the extracted skilldata shards.
Load lets the composition root make the table a readiness requirement;
lookups remain cached and fail closed if a non-production caller skips it.
==================
*/
type TextdataSkills struct {
	dir string
	// tomb pins the Qin-Shi tomb switch (SRO_QINSHI_TOMB) at
	// construction: the merged 232 tomb rows are instance state,
	// never a parse-time environment read, so an exported switch
	// in a developer shell cannot rewrite a table built without it.
	tomb bool

	once    sync.Once
	rows    skillStorage
	plans   map[uint32]SkillExecutionPlan
	loadErr error
	// byCodename indexes the same rows by their col-3 codename (the
	// version-stable key; see SkillRow.Codename). Codenames are unique
	// across the shipped table; a duplicate keeps the FIRST row and the
	// load logs it loud, because a silently ambiguous codename could
	// mis-seed the creation list.
	byCodename map[string]uint32
	byRank     map[skillRankKey]uint32
	// shared keeps the process-wide parse alive while this loader reads its
	// resident rows; UseBoundedCache drops it.
	shared    *TextdataSkills
	sharedKey string
}

// sharedSkillParses deduplicates identical skill projections per process.
var sharedSkillParses texttable.SharedParses[TextdataSkills]

/*
================
NewTextdataSkills

NewTextdataSkills returns a lazy loader over dir (skilldata.txt index +
shards + skilldata_virtual.txt). The tomb position is the environment's
at construction - the one ambient read left; a table built for the tomb
variant states it explicitly instead (NewTextdataSkillsWithTomb).
================
*/
func NewTextdataSkills(dir string) *TextdataSkills {
	return NewTextdataSkillsWithTomb(dir, monster.QinShiTombFromEnv() || sookarena.Enabled(os.Getenv(sookarena.Env)))
}

/*
================
NewTextdataSkillsWithTomb

The same loader with its tomb position stated at construction: the
merged tomb rows are instance state from here on; no environment read
at parse time can flip the table later (#2850).
================
*/
func NewTextdataSkillsWithTomb(dir string, tomb bool) *TextdataSkills {
	return &TextdataSkills{dir: dir, tomb: tomb}
}

/*
==================
Load

Load materializes every indexed skill shard into memory and reports an
unusable projection. Production calls this before opening network admission,
so cleanup of the extraction cache cannot break later character creation.
==================
*/
func (t *TextdataSkills) Load() error {
	t.once.Do(t.load)
	return t.loadErr
}

/*
================
SkillByID

SkillByID implements SkillDataSource.
================
*/
func (t *TextdataSkills) SkillByID(id uint32) (SkillRow, bool) {
	t.once.Do(t.load)
	row, ok := t.rows.lookup(id)
	return row, ok
}

/*
================
SkillGroupRank

The same row's group and level as SkillByID answers, without building the
row (SkillGroupRanker).
================
*/
func (t *TextdataSkills) SkillGroupRank(id uint32) (group uint32, level int64, ok bool) {
	t.once.Do(t.load)
	return t.rows.groupRank(id)
}

/*
================
SkillGroupRanker

An optional SkillDataSource capability: a skill's group and level without
its whole row. Sources that lack it are read through SkillByID.
================
*/
type SkillGroupRanker interface {
	SkillGroupRank(id uint32) (group uint32, level int64, ok bool)
}

/*
==================
SkillByCodename

SkillByCodename resolves a row by its version-stable col-3 codename;
ok=false when the shipped table has no such row (callers fail loud -
see DefaultSkillRows).
==================
*/
func (t *TextdataSkills) SkillByCodename(codename string) (SkillRow, bool) {
	t.once.Do(t.load)
	id, ok := t.byCodename[codename]
	if !ok {
		return SkillRow{}, false
	}
	return t.rows.get(id), true
}

/*
================
Len

Len reports how many skill rows loaded (0 = textdata absent).
================
*/
func (t *TextdataSkills) Len() int {
	t.once.Do(t.load)
	return t.rows.len()
}

/*
================
MaxMasteryRequirement

The highest mastery level any loaded row requires, or 0 for an empty
table. Only the optional cap-110 database tier requires above 100;
the startup pairing warning (cmd/services/sro-gameworld) reads this
to catch that tier running under the native level cap.
================
*/
func (t *TextdataSkills) MaxMasteryRequirement() int64 {
	t.once.Do(t.load)
	var highest int64
	for _, row := range t.rows.values() {
		for _, mastery := range row.Masteries {
			if mastery.ID != 0 && mastery.Level > highest {
				highest = mastery.Level
			}
		}
	}
	return highest
}

/*
================
parse
================
*/
func (t *TextdataSkills) parse(shards []string) {
	t.rows = skillStorage{}
	t.byCodename = map[string]uint32{}
	assistSets := skillAniSetAssists(t.dir)
	recordSources := map[uint32]skillRecordSource{}

	parseRows := func(table [][]string) {
		for _, fields := range table {
			if len(fields) < skilldataMinColumns {
				continue
			}
			id, ok := textdataInt(fields[skilldataColID])
			if !ok || id < 1 || id > 0xffffffff {
				continue
			}
			row := SkillRow{
				RequiredRace:           SkillRaceAny,
				ContinueBasicAttack:    textdataU32(fields[continueBasicAttackColumn]) == resumesBasicAttack,
				CancellationDeferred:   nativeSkillDefersCancellation(fields, spawnParamArity),
				NameAttackContent:      nativeNameAttackContent(fields),
				PassiveCritical:        encodedPassiveCritical(fields),
				PassiveParameters:      encodedPassiveParameters(fields),
				PassiveDefense:         encodedPassiveDefense(fields),
				Summon:                 encodedUniqueSummon(fields),
				ID:                     uint32(id),
				SpawnToken:             textdataU32(fields[8]) != 0,
				ActionKind:             uint8(textdataU32(fields[8])),
				SpawnStatus:            encodedSpawnStatus(fields),
				EffectDurationMs:       encodedEffectDuration(fields),
				EffectDurationPresent:  encodedTailContainsTag(fields, 0x64757261),
				HideDetectionBuff:      encodedPrimaryParameterEquals(fields, 0x6c6e6b73, 3, 0, false),
				IndefiniteBuffTimer:    encodedPrimaryParameterEquals(fields, tagEfr, 0, 3, true),
				BodyStatus:             encodedBodyStatus(fields),
				MovementModifier:       encodedMovementModifier(fields),
				EffectRider:            encodedEffectRider(fields),
				HuntingPoint:           encodedTailContainsTag(fields, 0x686e7470), // hntp -> +250 (client: CSkillData_IndexParameterTags @0x0084c276)
				StealthDuration:        encodedStealthDuration(fields),
				AlchemyStoneBonus:      encodedAlchemyBonus(fields, 0x616c6375),
				AlchemyReinforceBonus:  encodedAlchemyBonus(fields, 0x6c75636b),
				Codename:               fields[skilldataColCodename],
				Group:                  textdataU32(fields[skilldataColGroup]),
				Level:                  textdataNonNegative(fields[skilldataColLevel]),
				ChainNext:              textdataU32(fields[skilldataColChainNext]),
				ReqStr:                 textdataNonNegative(fields[skilldataColReqStr]),
				ReqInt:                 textdataNonNegative(fields[skilldataColReqInt]),
				SPCost:                 textdataNonNegative(fields[skilldataColReqSP]),
				RequiredWeaponKinds:    [2]uint8{0xff, 0xff},
				VoluntaryCancelBlocked: encodedTailContainsTag(fields, skillNoVoluntaryCancelTag),
				BuffSecondary:          encodedTailContainsTag(fields, 0x62627566),
				BuffCancelConfirm:      encodedTailContainsTag(fields, 0x63627566),
				BuffCancelInstance:     encodedTailContainsTag(fields, 0x6c6e6b73),
				SpeedBuff:              encodedSpeedBuff(fields),
				Abnormal:               encodedAbnormalParams(fields),
				Hide:                   encodedStatusLevel(fields, 0x68696465),
				Detect:                 encodedStatusLevel(fields, 0x64747470),
				Sight:                  encodedStatusLevel(fields, 0x647474),
				DetectRange:            encodedDetectRange(fields),
			}
			// The snts row is the skill instance the curse installs on the victim; it names the row.
			if row.Abnormal.Stone.Present {
				row.Abnormal.Stone.SkillID = row.ID
			}
			// Historical learn-only fixtures stop before the country column.
			if len(fields) > skilldataColReqRace {
				row.RequiredRace = uint8(textdataU32(fields[skilldataColReqRace]))
			}
			// Presentation columns are absent from historical learn-only fixtures.
			if len(fields) > 62 {
				row.NameSymbol, row.Icon = fields[62], fields[61]
			}
			if actionCasting, ok := textdataInt(fields[skilldataColActionCasting]); ok &&
				actionCasting >= 0 && actionCasting <= 0xffffffff {
				if preparing, valid := textdataInt(fields[skilldataColActionPreparing]); valid &&
					preparing >= 0 && preparing <= 0xffffffff {
					// Native ADD is a dword operation, including its wrap semantics.
					row.ActionCastingTimeMs = uint32(preparing) + uint32(actionCasting)
					row.ActionCastingTimePinned = true
				}
			}
			// Flight metadata is shared by player and monster cast owners. Never
			// hide it behind parseSkillOffense's player-only eligibility gates:
			// Baroi has column 15 != 0 and no equipped-arrow consumption block.
			if speed, ok := textdataInt(fields[16]); ok && speed >= 0 && speed <= 0xffffffff {
				row.ProjectileSpeed = uint32(speed)
			}
			if len(fields) > skilldataColActionHandler {
				if kind, ok := textdataInt(fields[skilldataColActionHandler]); ok && kind >= 0 && kind <= 0xff {
					row.ActionHandler = SkillActionHandler(kind)
				}
			}
			if actionDuration, ok := textdataInt(fields[skilldataColActionDuration]); ok &&
				actionDuration >= 0 && actionDuration <= 0xffffffff {
				row.ActionDurationMs = uint32(actionDuration)
				row.ActionDurationPinned = true
			}
			if coolTime, ok := textdataInt(fields[skilldataColCoolTimeMs]); ok &&
				coolTime >= 0 && coolTime <= 0xffffffff {
				row.CoolTimeMs = uint32(coolTime)
				// Column 18 is a DWORD the shard writes as signed text: a
				// group in the top bit's range (the Monster Defence Ignore
				// ranks' 0xCC000000, -872415232) arrives negative.
				coolTimeWord, _ := textdataDword(fields[18])
				row.CoolTimeGroup = uint8(coolTimeWord >> 24)
				row.TimingPinned = true
			}
			if actionRange, ok := textdataInt(fields[skilldataColActionRange]); ok &&
				actionRange >= 0 {
				row.ActionRange = float64(actionRange)
				row.ActionRangePinned = true
			}
			if weight, ok := textdataInt(fields[skilldataColAIWeight]); ok && weight >= 0 && weight <= 0xffff {
				row.AIWeight = uint16(weight)
			}
			row.Category = uint8(textdataU32(fields[skilldataColCategory]))
			if len(fields) > skilldataColAttackValue5 {
				targetRequired, targetOK := textdataInt(fields[skilldataColTargetRequired])
				weapon1, weapon1OK := textdataByte(fields[skilldataColWeaponKind1])
				weapon2, weapon2OK := textdataByte(fields[skilldataColWeaponKind2])
				// Targeting and equipment belong to the skill record, including
				// heal/buff programs whose first instruction is not att.
				if targetOK && (targetRequired == 0 || targetRequired == 1) {
					row.Targets = skillTargetsFromColumns(fields)
					row.TargetRequired = row.Targets.Required
				}
				if weapon1OK && weapon2OK {
					row.RequiredWeaponKinds = [2]uint8{weapon1, weapon2}
				}
				tag, tagOK := textdataInt(fields[skilldataColPrimaryTag])
				flags, flagsOK := textdataInt(fields[skilldataColAttackFlags])
				percent, percentOK := textdataInt(fields[skilldataColAttackPercent])
				minimum, minOK := textdataInt(fields[skilldataColAttackMin])
				maximum, maxOK := textdataInt(fields[skilldataColAttackMax])
				value5, value5OK := textdataInt(fields[skilldataColAttackValue5])

				if targetOK && (targetRequired == 0 || targetRequired == 1) &&
					weapon1OK && weapon2OK &&
					tagOK && tag == skillAttackTag &&
					flagsOK && flags >= 0 && flags <= 0xffffffff &&
					percentOK && minOK && maxOK && value5OK {
					row.RequiredWeaponKinds = [2]uint8{weapon1, weapon2}
					row.Attack = SkillAttack{
						Parameters: encodedAttackParameters(fields),
						Present:    true,
						Flags:      uint32(flags),
						Percent:    percent,
						Min:        minimum,
						Max:        maximum,
						Value5:     value5,
						// Retail initializes the generated-result count to one even
						// when no `cm` block exists.
						ImpactCount: 1,
					}
					if impactCount, valid := encodedMultiImpactCount(fields); valid {
						row.Attack.ImpactCount = impactCount
					} else if encodedTailContainsTag(fields, skillMultiImpactTag) {
						// A malformed cm block reaches the retail positive-count
						// assertion. Keep the row in the learn/catalog plane, but do
						// not publish it to combat as a silently altered one-hit action.
						row.Attack.Present = false
						row.Attack.ImpactCount = 0
						log.Warnf("bootstrap: skilldata row %d (%s) has a malformed cm impact block; combat disabled for this row", row.ID, row.Codename)
					}
					if row.Attack.Present {
						row.CombatPinned = true
					}
				}
			}
			if modifier, valid := encodedCriticalModifier(fields); valid {
				row.CriticalModifier = modifier
			} else {
				// A malformed critical block must never become an ordinary attack.
				// Retain the learn/catalog row, as with malformed multi-impact data.
				row.Attack.Present = false
				row.CombatPinned = false
			}
			parseSkillOffense(fields, &row)
			row.PositionEffect = decodeSkillPosition(fields, row)
			parseSkillRecovery(fields, &row)
			parseSkillImbue(fields, &row)
			parseSkillWall(fields, &row)
			if replacement, err := compileSkillReplacementRow(fields); err == nil {
				replacement.PackedStates = packedStatesFor(row.Codename, replacement.PackedStates)
				row.Replacement = replacement
				row.ReplacementPinned = true
			} else {
				row.ReplacementRefusal = err.Error()
			}
			row.InstantSelfEffectPinned = row.Imbue.Pinned || instantMovementSkill(fields, row)
			row.StructureRepair = compileStructureRepair(fields, row)
			parseSkillTimedEffect(fields, &row)
			projectTimedRecoveryRates(fields, &row)
			parseSkillConcealment(fields, &row)
			if row.Concealment.Pinned && row.Concealment.Hide {
				// The plain-setter projection refuses levelled hides; the
				// concealment program executes them.
				row.BodyStatus.Supported = true
			}
			parseSkillMonsterCapture(fields, &row)
			parseSkillDuplicate(fields, &row)
			parseSkillMonsterSelfEffect(fields, &row)
			parseSkillMonsterDummyAttack(fields, &row)
			parseSkillDeferredVital(fields, &row)
			parseSkillMonsterStackingEffect(fields, &row)
			if row.Codename != "" {
				if firstID, dup := t.byCodename[row.Codename]; dup && firstID != row.ID {
					log.Warnf("bootstrap: skilldata codename %q is ambiguous (ids %d and %d); keeping the first - codename lookups must not seed off ambiguous rows", row.Codename, firstID, row.ID)
				} else {
					t.byCodename[row.Codename] = row.ID
				}
			}
			row.Masteries = [2]SkillRequirement{
				{ID: textdataU32(fields[skilldataColReqMastery1]), Level: textdataNonNegative(fields[skilldataColReqMasteryLv1])},
				{ID: textdataU32(fields[skilldataColReqMastery2]), Level: textdataNonNegative(fields[skilldataColReqMasteryLv2])},
			}
			row.Attack.MasteryEnhancement = encodedTailHasParameter(fields, tagGetv, 0x4d414154)
			row.Attack.MasteryIDs = [2]uint32{row.Masteries[0].ID, row.Masteries[1].ID}
			if row.Imbue.Pinned {
				row.Imbue.Attack.MasteryEnhancement = row.Attack.MasteryEnhancement
				row.Imbue.Attack.MasteryIDs = row.Attack.MasteryIDs
			}
			row.Prerequisites = [3]SkillRequirement{
				{ID: textdataU32(fields[skilldataColReqGroup1]), Level: textdataNonNegative(fields[skilldataColReqGroupLv1])},
				{ID: textdataU32(fields[skilldataColReqGroup2]), Level: textdataNonNegative(fields[skilldataColReqGroupLv2])},
				{ID: textdataU32(fields[skilldataColReqGroup3]), Level: textdataNonNegative(fields[skilldataColReqGroupLv3])},
			}
			recordSources[row.ID] = skillRecordSource{
				key:      skillRecordKey(fields[skilldataColAnimBase], row.Codename, assistSets),
				original: textdataU32(fields[skilldataColBasicOriginal]),
			}
			t.rows.set(row.ID, row)
		}
	}
	for _, shard := range shards {
		parseRows(readTextdataFile(filepath.Join(t.dir, shard)))
	}
	if t.rows.len() == 0 {
		t.loadErr = fmt.Errorf("skilldata not found under verified projection %s", t.dir)
		log.Warnf("bootstrap: %v; skill learning will refuse every request", t.loadErr)
		return
	}
	if t.tomb {
		// Port-only, not native: append the 238 Qin-Shi Emperor Tomb monster
		// skills mapped into the v1.150 skill ID gaps (monster/qinshi_tomb.go).
		parseRows(monster.SplitTabbedText(qinshiTombSkillDataTSV))
	}
	// Chain sub-rows are the TARGETS of other rows' links. Marking them
	// needs the whole table, so it runs after every shard loaded.
	for _, row := range t.rows.values() {
		if row.ChainNext == 0 {
			continue
		}
		if target, ok := t.rows.lookup(row.ChainNext); ok {
			target.ChainSub = true
			t.rows.set(row.ChainNext, target)
		}
	}
	// CSkillDataMgr_LinkChainRoots / CSkillDataMgr_PropagateChainRoot
	// run after the complete skill map has been loaded.
	next := make(map[uint32]uint32, t.rows.len())
	for id, row := range t.rows.values() {
		next[id] = row.ChainNext
	}
	linked, err := nativeSkillCastLinks(next)
	if err != nil {
		t.loadErr = err
		t.rows = skillStorage{}
		t.byCodename = map[string]uint32{}
		return
	}
	for id, root := range linked {
		row := t.rows.get(id)
		row.LinkedSkillID = root
		t.rows.set(id, row)
	}
	t.applySkillAssists(recordSources, assistSets)
	t.plans = make(map[uint32]SkillExecutionPlan, t.rows.len())
	// Compile once after chain membership is final; no sync.Once re-entry.
	for id, row := range t.rows.values() {
		t.plans[id] = compileExecutionPlan(t.rows, row)
	}
	log.Infof("bootstrap: skilldata loaded from %s (%d skill row(s))", t.dir, t.rows.len())
}

/*
==================
SkillActionHandler

RefSkill+0x168, column 68: the handler-kind index the server's
action-handler table reads. The row reader fills the columns in order, so it is
the word before Param1 (+0x16C).
Every shipped row with a flying speed is 1 and every dura row is 3, but a
projectile may fly at speed 0 (SKILL_EU_CROSSBOW_BASE_01,
SKILL_CH_SPEAR_SHOOT_*), so the speed does not stand in for the kind.
==================
*/
type SkillActionHandler uint8

const (
	SkillActionInstant    SkillActionHandler = 0
	SkillActionProjectile SkillActionHandler = 1
	SkillActionPersistent SkillActionHandler = 3
	SkillActionContinuous SkillActionHandler = 4
)
