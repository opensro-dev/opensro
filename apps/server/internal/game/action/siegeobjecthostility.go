/*
===========================================================================

siegeobjecthostility.go - whom a fortress guard or tablet monster fights

A siege object (TID 1/2/4: the guards and tablet monsters a guild
summons) judges a player by its owner guild, not by the ordinary monster
rule. The monster leg's target selector 5 asks here because the guild,
union, guild-war, murderer and fortress-war facts live in this owner.

===========================================================================
*/

package action

/*
================
SiegeObjectHostile

The reference server's siege-object hostility toward a player. While a
fortress war runs, the player must pass the body-status test
(bodyAdmits) and is hostile unless it stands in the owner guild or its
union. In peace a player outside the owner guild and its union is
hostile only as a murderer or when its guild is at guild war with the
owner. A siege object without an owner guild is hostile to nobody (the
native rule finds no guild and answers no).
================
*/
func (rt *Runtime) SiegeObjectHostile(division string, ownerGuildID, playerGID uint32, bodyAdmits bool) bool {
	war := rt.Fortresses.WarActive(division)
	if ownerGuildID == 0 || (war && !bodyAdmits) {
		return false
	}
	player := rt.findCharacterByGid(division, playerGID)
	if player == nil {
		return false
	}
	owner := int64(ownerGuildID)
	var guild int64
	if player.GuildID != nil {
		guild = *player.GuildID
	}
	if guild == owner || rt.Unions.Allied(division, owner, guild) {
		return false
	}
	if war || murderer(player) {
		return true
	}
	_, atWar := rt.GuildWars.Find(division, owner, guild)
	return atWar
}
