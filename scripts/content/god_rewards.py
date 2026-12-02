"""
===========================================================================

god_rewards.py - the Forgotten World's database rewards, joined to a variant (#4892)

Port-only, not native: the switch is SRO_CAP110_TEMPLE's. The committed
evidence (scripts/data/god/rewards-source.json, import_god_rewards.py)
holds every enabled rule the pinned retail v1.188 shard authors for the
MOB_GOD_ bosses and treasure boxes
(forgotten-world-drops-v1188.md claims 1 and 2). This keeps the rules
whose items the variant installs and writes them as god-rewards.txt, in
the shape of cap110-rewards.txt, which the server joins at startup
(loot/god.go):

	the three areas' treasure boxes     their area's talisman group
	MOB_GOD_TOGUI_TOGUIELDER_*          ITEM_TALISMAN_TOGUI_DROPGROUP
	MOB_GOD_FLAME_COWKING_*             ITEM_TALISMAN_FLAME_DROPGROUP
	MOB_GOD_GHOST_UNDINE_*              groups 8 and 9 (talismans), 10
	                                    (the two ITEM_*_SHIELD_11_SET_A_RARE
	                                    pieces) and 11 (the sixteen
	                                    ITEM_*_*_11_SET_B_RARE weapons and
	                                    shields)

A group keeps the members the variant installs, at their authored weights;
a rule whose group keeps none is left out and listed in the summary. The
degree-11 set pieces come from SRO_CAP110_ITEMS, so the Shipwreck boss's
eight shield/weapon rules join wherever those pieces are installed; the
talismans' 44 join wherever the temple stages them. With nothing kept, no
file is written and the bosses drop only what the native passes roll.

The 32 ITEM_TALISMAN_* members are TypeID 3/3/12/5, a kind the v1.150
client never had; temple_talisman_import stages them (#4898) while
SRO_CAP110_TEMPLE is on, in a layer before this join runs, so their four
groups keep their members wherever the temple is installed. A tree
without them leaves those 44 rules waiting.

===========================================================================
"""
import json
from pathlib import Path

from content import roc_rewards
from core.prepare_client_resources import write_atomically
from core.sro_paths import SCRIPTS_DATA

SOURCE = SCRIPTS_DATA / "god" / "rewards-source.json"
SOURCE_FORMAT = "opensro-god-rewards-source-v1"
# The pinned retail v1.188 shard the evidence was read from.
SOURCE_SHA256 = "b4d85a043ebce36c8704768dce0dfa63ff9418c8489241d8441b7902e28fa37a"
REWARDS_FILE = "god-rewards.txt"
REWARDS_VERSION = 1
# Source groups are offset into a range neither the native groups, the
# cap110 overlay's (1000000 up) nor the Roc's (2000000 up) use.
GROUP_BASE = 3000000
LABEL = "Forgotten World"


# ================
# project_rewards
#
# The rules the installed items can serve, and what waits. A rule the
# server cannot represent (a rent code, random parameters, options on
# anything but an ETC item) refuses rather than ship another reward.
# A distinct rule draws each member once (loot.assigned), so it waits
# until the variant installs as many members as it draws.
# ================
def project_rewards(source, installed):
	if source.get("format") != SOURCE_FORMAT or source.get("sha256") != SOURCE_SHA256:
		raise ValueError(f"{SOURCE.name} is not the pinned {SOURCE_FORMAT}")
	rules = {"Version": REWARDS_VERSION, "Fixed": [], "Random": [], "Groups": {}}
	waiting = []
	rules["Fixed"] = roc_rewards.project_fixed(source["fixed"], installed, waiting, LABEL)
	for row in source["random"]:
		what = f"{row['monster']}/group {row['group']}"
		roc_rewards.checked_rule(row["min"], row["max"], row["probability"], what, LABEL)
		if row["params"] != [0, 0]:
			raise ValueError(f"{LABEL} reward carries random parameters: {what}")
		members = [{"Codename": member["codename"], "Probability": member["probability"]}
			for member in source["groups"].get(str(row["group"]), []) if member["codename"] in installed]
		if not members or (row["distinct"] and len(members) < row["max"]):
			waiting.append(what)
			continue
		group = GROUP_BASE + row["group"]
		rules["Groups"][str(group)] = members
		rules["Random"].append({"Monster": row["monster"], "Group": group, "Distinct": row["distinct"],
			"Min": row["min"], "Max": row["max"], "Probability": row["probability"]})
	return rules, waiting


# ================
# remove_rewards
# ================
def remove_rewards(text_root):
	(Path(text_root) / REWARDS_FILE).unlink(missing_ok=True)


# ================
# add_rewards
#
# Writes god-rewards.txt from the committed evidence, or removes it when
# no rule has its items. Returns the marker's summary.
# ================
def add_rewards(text_root):
	source = json.loads(SOURCE.read_text(encoding="utf-8"))
	installed = roc_rewards.installed_items(Path(text_root))
	rules, waiting = project_rewards(source, installed)
	if not rules["Fixed"] and not rules["Random"]:
		remove_rewards(text_root)
	else:
		write_atomically(Path(text_root) / REWARDS_FILE, (json.dumps(rules) + "\n").encode())
	return {"fixed": len(rules["Fixed"]), "random": len(rules["Random"]),
		"members": sum(len(members) for members in rules["Groups"].values()), "waiting": waiting,
		"sourceSHA256": source["sha256"]}
