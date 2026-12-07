/*
===========================================================================

tokens.go - the unique-kill honor table of the Devil's Spirit source

Port-only, not native (#3456 step 3a). No source this build reads has a
Spirit economy: the later clients sell the Spirit for silk. The owner
picked an earned path instead (2026-11-16): points per eligible
contributor and a daily cap. The points were a character token balance
until #5860 folded them into Activity Honor (owner, 2026-12-07): the
kill now credits the honor source nasrun-unique at these amounts
(1 token became 1 honor point), balances on characters were dropped,
and the goods price in honor. The daily cap is counted in the honor
ledger by the source, not in a character field.

This file holds only the rules, as plain functions of their inputs:
which uniques pay and how much, the daily cap and its day, and the
level band. The award itself runs after the kill settlement
(action/nasrun_tokens.go). Every number is the owner's picked default,
named so a later change is one value.

===========================================================================
*/
package nasrun

import (
	"strings"
	"time"
)

const (
	// TokensEasy and TokensHard are one eligible contributor's honor
	// award for an easy or a hard unique (the token amounts of #3456,
	// 1 token = 1 honor point under the #5860 fold).
	TokensEasy = 1
	TokensHard = 2
	// TokenDailyCap is the most honor one character earns from unique
	// kills in one token day, counted in the honor ledger by the source.
	TokenDailyCap = 10
	// TokenLevelBand: a contributor more than this many levels above the
	// unique earns nothing. Inferred (the owner's rule is "within the
	// unique's level band"; no source states a band): ten levels, the
	// width of a v1.150 hunting band, so a capped character cannot farm
	// the starter uniques.
	TokenLevelBand = 10
	// tokenDayResetHour is the UTC hour a token day starts: the shard's
	// quiet hour, as the other daily caps (progression.HalloweenDayKey).
	tokenDayResetHour = 4
	secondsPerDay     = 24 * 60 * 60
)

// easyUniques and hardUniques are the codename families of the owner's
// table, matched with their _L2/_L3 rows. Captain Ivy is MOB_AM_IVY,
// Cerberus MOB_EU_KERBEROS, Lord Yarkan MOB_TK_BONELORD and Demon
// Shaitan MOB_RM_TAHOMET; "the Jangan cave uniques" are the Qin-Shi
// tomb's guardians and snakes.
var (
	easyUniques = []string{"MOB_CH_TIGERWOMAN", "MOB_OA_URUCHI", "MOB_EU_KERBEROS", "MOB_AM_IVY"}
	hardUniques = []string{
		"MOB_KK_ISYUTARU", "MOB_TK_BONELORD", "MOB_RM_TAHOMET",
		"MOB_TQ_NORTHGUARDIAN", "MOB_TQ_SOUTHGUARDIAN", "MOB_TQ_WESTGUARDIAN", "MOB_TQ_EASTGUARDIAN",
		"MOB_TQ_BLACKSNAKE", "MOB_TQ_WHITESNAKE",
	}
)

/*
================
UniqueTokens

The award one eligible contributor earns for killing the unique named
codename: TokensHard, TokensEasy, or 0 for a monster outside the table.
A family matches its base row and its _L2/_L3 rows only, so a longer
codename sharing a prefix (another monster) never matches.
================
*/
func UniqueTokens(codename string) int64 {
	if inFamily(codename, hardUniques) {
		return TokensHard
	}
	if inFamily(codename, easyUniques) {
		return TokensEasy
	}
	return 0
}

/*
================
inFamily
================
*/
func inFamily(codename string, families []string) bool {
	for _, base := range families {
		if codename == base {
			return true
		}
		if rest, ok := strings.CutPrefix(codename, base); ok && (rest == "_L2" || rest == "_L3") {
			return true
		}
	}
	return false
}

/*
================
TokenDay

The token day containing now: days since the epoch, shifted so a day
starts at tokenDayResetHour UTC.
================
*/
func TokenDay(now time.Time) int64 {
	return (now.Unix() - tokenDayResetHour*60*60) / secondsPerDay
}

/*
================
WithinTokenBand

Whether a contributor of level earns from a unique of uniqueLevel.
================
*/
func WithinTokenBand(level, uniqueLevel int64) bool {
	return level <= uniqueLevel+TokenLevelBand
}

/*
================
TokenDayWindow

The millisecond window [fromMs, toMs) of token day day, for the honor
ledger count that enforces TokenDailyCap (#5860).
================
*/
func TokenDayWindow(day int64) (fromMs, toMs int64) {
	start := (day*secondsPerDay + tokenDayResetHour*60*60) * 1000
	return start, start + secondsPerDay*1000
}
