"""
===========================================================================

import_forgotten_world_quest_evidence.py - snapshot the Forgotten World quests

Reads the v1.188 evidence for the 98 QNO_FW_* quests (#4933) and writes
scripts/data/quest/forgotten-world-source.json, which
generate_forgotten_world_quests.py compiles into the server's specs. The
snapshot is committed, so the compiler and its check run on any clone; this
importer runs only where the research inputs are, and each input is pinned
by its sha256 in the snapshot, never by its path.

What each input gives:
	- the quest bytecode dossier (--dossier): the decoded v1.188 Quest.sct,
	  one Lua chunk per quest. Every call the chunk makes is kept in order,
	  its arguments as plain values: a Lua global by its name, a number as
	  a number, the chunk's own quest id as QUEST.
	- the v1.188 SR_GameRefData folder (--sql): the refqusetreward and
	  refquestrewarditems rows, through the same reader the compiled quests'
	  SQL snapshot uses (import_quest_text_evidence.sql_rewards). It is the
	  v1.188 shard's, not ISRO-R's: their Forgotten World reward weapons
	  differ (_C_RARE here, _B_RARE there).

===========================================================================
"""
import argparse
import hashlib
import json
from pathlib import Path

from build.import_quest_text_evidence import sql_rewards

ROOT = Path(__file__).resolve().parents[2]
DATA = ROOT / "scripts/data/quest"
SNAPSHOT = DATA / "forgotten-world-source.json"
FORMAT = "sro-forgotten-world-quests-v1"
# The decoded Quest.sct (quest-bytecode-dossier.json's own "format").
DOSSIER_FORMAT = "sro-quest-bytecode-dossier-v1"
# A Forgotten World chunk's source name: @SN_<codename>.lua.
CHUNK_PREFIX, CHUNK_SUFFIX = "@SN_QNO_FW_", ".lua"
# The chunk's quest id, the first argument of every mission call.
QUEST = "QUEST"
# The census the issue records (#4933): a dossier with another count is
# not the pinned Quest.sct.
QUEST_COUNT = 98


# ================
# chunk_calls
#
# Every call of one chunk and its nested functions, in bytecode order.
# ================
def chunk_calls(node):
	calls = []
	pending = [node]
	while pending:
		current = pending.pop()
		calls.extend(current["calls"])
		pending.extend(reversed(current["children"]))
	return sorted(calls, key=lambda call: call["offset"])


# ================
# plain
#
# One call argument as a snapshot value.
# ================
def plain(value):
	if isinstance(value, float):
		return int(value) if value.is_integer() else value
	if not isinstance(value, dict):
		return value
	if "global" in value:
		return value["global"]
	if "resultOf" in value:
		return QUEST
	raise ValueError(f"unsupported call argument {value!r}")


# ================
# quest_calls
#
# The dossier's Forgotten World chunks as codename -> [[name, args...]].
# ================
def quest_calls(dossier):
	if dossier.get("format") != DOSSIER_FORMAT:
		raise SystemExit(f"not a quest bytecode dossier: {dossier.get('format')!r}")
	quests = {}
	for chunk in dossier["root"]["children"]:
		source = chunk["source"]
		if not source.startswith(CHUNK_PREFIX) or not source.endswith(CHUNK_SUFFIX):
			continue
		code = source[len("@SN_"):-len(CHUNK_SUFFIX)]
		quests[code] = [[call["target"]["global"]] + [plain(arg) for arg in call["args"]] for call in chunk_calls(chunk)]
	if len(quests) != QUEST_COUNT:
		raise SystemExit(f"the dossier holds {len(quests)} Forgotten World chunks, not {QUEST_COUNT}")
	return quests


# ================
# build
# ================
def build(dossier_path, sql):
	raw = dossier_path.read_bytes()
	dossier = json.loads(raw)
	calls = quest_calls(dossier)
	rewards = sql_rewards(calls, sql)
	missing = sorted(set(calls) - set(rewards["quests"]))
	if missing:
		raise SystemExit("no reward row for " + ", ".join(missing))
	return {
		"format": FORMAT,
		"dossierSHA256": hashlib.sha256(raw).hexdigest(),
		"questSctSHA256": dossier["sha256"],
		"refqusetrewardSHA256": rewards["refqusetrewardSHA256"],
		"refquestrewarditemsSHA256": rewards["refquestrewarditemsSHA256"],
		"quests": {code: {"calls": calls[code], "reward": rewards["quests"][code]} for code in sorted(calls)},
	}


# ================
# render
#
# The snapshot as tab-indented JSON with each call on one line, so a
# reviewer reads a quest the way its script reads.
# ================
def render(snapshot):
	lines = ["{"]
	lines += [f"\t{json.dumps(key)}: {json.dumps(value)}," for key, value in snapshot.items() if key != "quests"]
	lines.append('\t"quests": {')
	codes = list(snapshot["quests"])
	for index, code in enumerate(codes):
		quest = snapshot["quests"][code]
		calls = ",\n".join("\t\t\t\t" + json.dumps(call, ensure_ascii=False) for call in quest["calls"])
		lines.append(f"\t\t{json.dumps(code)}: {{")
		lines.append('\t\t\t"calls": [\n' + calls + "\n\t\t\t],")
		lines.append('\t\t\t"reward": ' + json.dumps(quest["reward"], ensure_ascii=False))
		lines.append("\t\t}" + ("," if index + 1 < len(codes) else ""))
	lines += ["\t}", "}"]
	return "\n".join(lines) + "\n"


# ================
# main
# ================
def main():
	parser = argparse.ArgumentParser(description=__doc__.splitlines()[3])
	parser.add_argument("--dossier", required=True, help="quest-bytecode-dossier.json of the v1.188 Quest.sct")
	parser.add_argument("--sql", required=True, help="the v1.188 SR_GameRefData directory")
	args = parser.parse_args()
	snapshot = build(Path(args.dossier), Path(args.sql))
	SNAPSHOT.write_text(render(snapshot), encoding="utf-8", newline="\n")
	print("%d quests" % len(snapshot["quests"]))


if __name__ == "__main__":
	main()
