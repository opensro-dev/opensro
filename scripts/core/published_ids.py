"""
===========================================================================

published_ids.py - the ids a release published stay with their codes

A character's bag stores an item's reference id, its skill list stores
skill ids, its pets name their COS characters by id. The variant build
numbers every imported row afresh (build_alexandria_variant.clear_content
removes the importers' markers with the tree, #3815), and each importer
numbers above what it finds in the tree being built. Fresh numbering is
stable only while every flag and source stays the same: a flag that adds
rows to an early importer (SRO_ROC's set armour) moves every later
importer's ids, and an id a player holds would name another item.

This module owns the one rule every allocator follows, the rule the
character allocators already kept for monsters (#3850):

	a published id stays with its code;
	a published id whose code this import does not stage stays reserved,
	unless a row already in the tree holds it;
	a new code takes an id above every reserved one.

"Published" is what a release shipped: data/published-identities.json,
codename -> id per map, written by pin_published_identities.py from the
catalogue live serves. It is checked in, so a release built in a fresh
staging keeps the ids the last one shipped, and a flag turned off keeps
its ids reserved until it comes back.

Items and characters share one id space (_RefObjCommon: itemdata,
characterdata and teleportbuilding rows), so an object allocator reserves
both maps; skills are their own space.

A released id may have shipped under two codes: r202 shipped the Arabia
monsters 50327-50331 and five pet scrolls on the same ids, and the client
keeps one object per id (#3994). The pin records the decision once
(settle_shared): the item, which a player can hold, keeps the id, and the
character moves into the pin's "former" map, code -> the ids it left. The
character is numbered afresh above every released id, and the website
catalogue names the old id as its formerIds, so a shared link to the old
page still finds it. A former id is never handed out again: it stays
pinned under the item that kept it, and new ids only go above the pin.

Every release refreshes the pin with the ids it shipped, so the variant
steps that allocate cannot be keyed by the pin's bytes: that reran 27 of
52 steps on every release whatever else changed (#4337). What a step
learns of the pin goes through PinView and is recorded (start_recording):
the id of a code it asks about, who holds an id it tests, the pin's top
id when it hands out a fresh one, or, for anything else (iterating it),
the whole pin. observation_key asks the same questions of the pin now, so
a step reruns exactly when an answer it used would differ.

===========================================================================
"""
from __future__ import annotations

import functools
import hashlib
import json
from collections.abc import Mapping, Set
from pathlib import Path

from vsro import import_vsro_alexandria as tables
from core import game_tree
from core import build_env
from core.sro_paths import REPO_ROOT, SCRIPTS_DATA

# The pin a release refreshes (pin_published_identities.py).
PIN = SCRIPTS_DATA / "published-identities.json"
# The pin file a build reads (build-settings.json; its default is PIN,
# from the checkout). PIN_NONE reads none: the Python tests' choice
# (test/python/script_paths.py), as a fixture tree holds none of the
# published rows, so the real pin would reserve all of them and move
# every fixture id.
PIN_VARIABLE = "SRO_PUBLISHED_IDENTITIES"
PIN_NONE = "none"
PIN_FORMAT = "opensro-published-identities-v1"
# The pin's map of codes moved off a released id: map -> code -> [ids].
FORMER = "former"

# The pin's maps, by id space.
OBJECTS = ("characters", "items")
# The tables of the object id space (_RefObjCommon), by file name prefix.
# itemdata.txt and characterdata.txt are manifests and hold no row ids.
OBJECT_TABLES = ("itemdata_", "characterdata_", "teleportbuilding")
SKILLS = ("skills",)
# The tables of the skill id space, by file name prefix; skilldata.txt is their
# manifest.
SKILL_TABLES = ("skilldata_",)
MAPS = OBJECTS + SKILLS

# The wire width of a reference id (cap110_skills.MAX_ID, the same bound).
MAX_ID = 0xFFFFFFFF
# How many colliding codes a collide refusal names before counting the rest.
COLLISIONS_NAMED = 12
# An object table row: its service flag, its id, its code name. A skill row has
# its group before the code name.
ID_COLUMN = 1
CODE_COLUMN = 2
SKILL_CODE_COLUMN = 3
# The suffix of a table file (object_rows).
TABLE_SUFFIX = ".txt"
# An id two maps pin is shared: one character and one item (settle_shared).
SHARED_HOLDERS = 2


#============================================================================
# What a variant step learned of the pin
#============================================================================

# The space a direct read of the file (read_pin, former_ids) falls under:
# it learned the whole pin, so its step keys by the file's bytes.
ALL_SPACES = "*"
# The questions whose answers name the whole pin.
WHOLE_KINDS = frozenset({"whole", "file"})
# (space, kind, argument) of each question asked while a step runs, or
# None when no step records (start_recording).
_observed: set | None = None


# ================
# space_name
# ================
def space_name(maps) -> str:
	return ",".join(maps)


# ================
# note
# ================
def note(space: str, kind: str, argument=None):
	if _observed is not None:
		_observed.add((space, kind, argument))


# ================
# start_recording / stop_recording
#
# Around one variant step (variant_recorder.record_run). stop_recording
# gives the questions it asked, sorted, as JSON-ready lists.
# ================
def start_recording():
	global _observed
	_observed = set()


def stop_recording() -> list[list]:
	global _observed
	seen, _observed = _observed or set(), None
	return [list(row) for row in sorted(seen, key=observation_order)]


def observation_order(row):
	"""(space, kind, argument) in a stable order: the argument may be a number or text."""
	space, kind, argument = row
	return space, kind, str(argument)


# ================
# observation_key
#
# The answers the pin gives now to the questions a step asked (the rows
# stop_recording gave): equal keys mean every answer the step used is
# the same. None when it read the whole pin: its step keys by the file.
# One view a space for the whole call: a view a row read the pin file
# again and inverted it for every holder asked, 48 of explain's 66 s on
# the release staging (#5204 item 12). One call reads one pin, so
# nothing it keeps can go stale.
# ================
def observation_key(rows) -> str | None:
	if any(kind in WHOLE_KINDS for _, kind, _ in rows):
		return None
	digest = hashlib.sha256()
	views: dict[str, PinView] = {}
	for space, kind, argument in rows:
		if space not in views:
			views[space] = PinView(merged_pin(tuple(space.split(","))), None)
		answer = pin_answer(views[space], kind, argument)
		digest.update(json.dumps([space, kind, argument, answer]).encode("utf-8") + b"\n")
	return digest.hexdigest()


# ================
# pin_answer
#
# What one recorded question (kind, argument) answers of a view now.
# ================
def pin_answer(view: PinView, kind: str, argument):
	if kind == "code":
		return view.get(argument)
	if kind == "holder":
		return view.holder(argument)
	if kind == "top":
		return view.top()
	if kind == "any":
		return bool(view)
	if kind == "below":
		return view.below(argument)
	raise KeyError(kind)


# ================
# PinView
#
# A pin space's codename -> id map that records what is asked of it:
# a code's id, an id's holder, the top id, whether it is empty. Anything
# else a Mapping offers (iteration, its length, items) is the whole pin.
# space None records nothing (observation_key's own asking, and maps a
# caller built itself).
# ================
class PinView(Mapping):
	def __init__(self, ids: dict, space: str | None):
		self.ids = ids
		self.space = space
		self.holders = None

	def ask(self, kind, argument=None):
		if self.space is not None:
			note(self.space, kind, argument)

	def __getitem__(self, code):
		self.ask("code", code)
		return self.ids[code]

	def get(self, code, default=None):
		self.ask("code", code)
		return self.ids.get(code, default)

	def __contains__(self, code):
		self.ask("code", code)
		return code in self.ids

	def __iter__(self):
		self.ask("whole")
		return iter(self.ids)

	def __len__(self):
		self.ask("whole")
		return len(self.ids)

	def __bool__(self):
		self.ask("any")
		return bool(self.ids)

	# ================
	# holder
	#
	# The code that holds identity, or None.
	# ================
	def holder(self, identity):
		self.ask("holder", identity)
		if self.holders is None:
			self.holders = {value: code for code, value in self.ids.items()}
		return self.holders.get(identity)

	# ================
	# top
	#
	# The highest pinned id, 0 when none: the floor every fresh id is above.
	# ================
	def top(self):
		self.ask("top")
		return max(self.ids.values(), default=0)

	# ================
	# below
	#
	# The pinned ids under limit, sorted: a band (the gate buildings',
	# variant_gates.BUILDING_ID_LIMIT) a release seldom adds to, where the
	# top id moves every release.
	# ================
	def below(self, limit):
		self.ask("below", limit)
		return sorted(identity for identity in self.ids.values() if identity < limit)


# ================
# as_view
#
# A pinned argument as a PinView: published's own, or a plain map a
# caller built (tests), which records nothing.
# ================
def as_view(pinned):
	return pinned if isinstance(pinned, PinView) else PinView(dict(pinned or {}), None)


# ================
# Reserved
#
# The released ids of every pinned code an allocator does not stage, less
# those a row in the tree already holds (overlay's held). A membership
# test asks the pin who holds that one id; iterating it is the whole pin.
# ================
class Reserved(Set):
	def __init__(self, pin: PinView, staged, occupied):
		self.pin = pin
		self.staged = frozenset(staged)
		self.occupied = frozenset(occupied)

	@classmethod
	def _from_iterable(cls, iterable):
		return set(iterable)

	def __contains__(self, identity):
		code = self.pin.holder(identity)
		return code is not None and code not in self.staged and identity not in self.occupied

	def materialized(self) -> set:
		return {identity for code, identity in self.pin.items() if code not in self.staged} - self.occupied

	def __iter__(self):
		return iter(self.materialized())

	def __len__(self):
		return len(self.materialized())


# ================
# Taken
#
# An allocator's taken ids: its own set plus the pin's Reserved, without
# reading the whole pin. max is exact: the pin's top id when that id is
# taken, else the own set's highest when it is at least the top (nothing
# reserved is above it), else the whole pin (the top is a staged code's
# id the allocator has not taken yet).
# ================
class Taken:
	def __init__(self, own, reserved: Reserved):
		self.own = set(own)
		self.reserved = reserved

	def __contains__(self, identity):
		return identity in self.own or identity in self.reserved

	def add(self, identity):
		self.own.add(identity)

	def __ior__(self, other):
		self.own |= set(other)
		return self

	def __and__(self, other):
		return {identity for identity in other if identity in self}

	__rand__ = __and__

	def __bool__(self):
		return bool(self.own) or len(self.reserved) > 0

	def __iter__(self):
		return iter(self.own | self.reserved.materialized())

	def max(self, default=0):
		highest = max(self.own, default=default)
		top = self.reserved.pin.top()
		if top <= highest:
			return highest
		if top in self.reserved:
			return top
		return max(highest, max(self.reserved.materialized(), default=default))


# ================
# top
#
# The highest taken id, 0 when none: Taken's exact max, or a plain set's.
# ================
def top(taken) -> int:
	return taken.max() if isinstance(taken, Taken) else max(taken, default=0)


# ================
# read_pin
#
# The pin document at path: {"release", "characters", "items", "skills",
# "former"}. A missing map reads as empty; anything else malformed refuses,
# because a pin read wrong would renumber what players hold.
# ================
def read_pin(path):
	note(ALL_SPACES, "file")
	return parse_pin(path)


# ================
# parse_pin
#
# read_pin unrecorded, for this module's own recorded readers.
# ================
def parse_pin(path, content: bytes | None = None):
	document = json.loads(Path(path).read_bytes() if content is None else content)
	if not isinstance(document, dict) or document.get("format") != PIN_FORMAT:
		raise ValueError(f"{path} is not a {PIN_FORMAT} pin")
	pin = {"release": str(document.get("release") or "")}
	for name in MAPS:
		rows = document.get(name, {})
		if not isinstance(rows, dict) or any(not valid_id(v) for v in rows.values()):
			raise ValueError(f"{path}: {name} is not a codename -> id map")
		pin[name] = rows
	former = document.get(FORMER, {})
	if not isinstance(former, dict) or any(name not in MAPS or not isinstance(rows, dict) or
			any(not isinstance(ids, list) or not ids or not all(valid_id(v) for v in ids) for ids in rows.values())
			for name, rows in former.items()):
		raise ValueError(f"{path}: {FORMER} is not a map -> codename -> [id] map")
	pin[FORMER] = former
	return pin


# ================
# valid_id
# ================
def valid_id(value):
	return type(value) is int and 0 < value <= MAX_ID


# ================
# pin_path
#
# The pin this process reads: the file PIN_VARIABLE names (PIN by
# default, a relative name from the checkout), or None for PIN_NONE.
# ================
def pin_path():
	named = build_env.setting(PIN_VARIABLE)
	if named.lower() == PIN_NONE:
		return None
	return REPO_ROOT / named


# ================
# published
#
# codename -> id over the given maps of the pin (OBJECTS or SKILLS). A code
# named under two ids, or an id under two codes, refuses: the refresh
# settles a released shared id before the pin is written (settle_shared).
# ================
def published(maps):
	return PinView(merged_pin(tuple(maps)), space_name(maps))


# ================
# merged_pin
#
# published's codename -> id map, unrecorded: observation_key re-asks a
# step's questions of it. Parsed once a process for each content of the
# pin (hashing its 1.3 MB costs 1.5 ms, parsing it 10 ms): every step and
# every key asks of the same pin, and a pin rewritten within one clock
# tick is still read again.
# ================
_MERGED: dict[tuple, dict] = {}


def merged_pin(maps):
	path = pin_path()
	if path is None or not path.exists():
		return {}
	content = path.read_bytes()
	cached = (hashlib.sha256(content).hexdigest(), maps)
	if cached not in _MERGED:
		_MERGED[cached] = read_merged(path, content, maps)
	return _MERGED[cached]


def read_merged(path, content, maps):
	pin = parse_pin(path, content)
	merged, holders = {}, {}
	for name in maps:
		merge_map(pin[name], maps, merged, holders)
	shared = {identity: codes for identity, codes in holders.items() if len(codes) > 1}
	if shared:
		identity, codes = min(shared.items())
		raise ValueError(f"published identity {identity} is pinned under {', '.join(codes)}; "
			"pin_published_identities.py settles a shared id (settle_shared)")
	return merged


# ================
# merge_map
#
# One pin map into merged (code -> id) and holders (id -> codes); a code
# two maps pin at two ids refuses.
# ================
def merge_map(rows, maps, merged, holders):
	for code, identity in rows.items():
		if merged.get(code, identity) != identity:
			raise ValueError(f"published identity {code} is pinned at two ids across {', '.join(maps)}")
		merged[code] = identity
		holders.setdefault(identity, []).append(code)


# ================
# former_ids
#
# codename -> the ids a code of the named map left (the pin's "former"
# map), sorted. The catalogue publishes them as formerIds.
# ================
def former_ids(name):
	path = pin_path()
	if path is None or not path.exists():
		return {}
	note(ALL_SPACES, "file")
	return {code: sorted(set(ids)) for code, ids in parse_pin(path)[FORMER].get(name, {}).items()}


# ================
# settle_shared
#
# The pin document with each released id that a character and an item
# both hold given to the item: the character leaves "characters" and its
# id joins its entry in "former". Any other id two codes hold refuses,
# since there is no holder to prefer (#3994).
# ================
def settle_shared(document):
	holders = {}
	for name in OBJECTS:
		for code, identity in document.get(name, {}).items():
			holders.setdefault(identity, []).append((name, code))
	former = {name: {code: list(ids) for code, ids in rows.items()} for name, rows in document.get(FORMER, {}).items()}
	characters = dict(document.get("characters", {}))
	for identity, named in sorted(holders.items()):
		if len(named) < SHARED_HOLDERS:
			continue
		if sorted(name for name, _ in named) != ["characters", "items"]:
			raise ValueError(f"published identity {identity} is pinned under {', '.join(code for _, code in named)}")
		code = next(code for name, code in named if name == "characters")
		del characters[code]
		moved = former.setdefault("characters", {}).setdefault(code, [])
		if identity not in moved:
			moved.append(identity)
	settled = {**document, "characters": characters}
	if former:
		settled[FORMER] = {name: {code: sorted(ids) for code, ids in sorted(rows.items())}
			for name, rows in sorted(former.items())}
	return settled


# ================
# occupied_objects
#
# Every object id the game tree's textdata already holds: the rows of each
# itemdata, characterdata and teleportbuilding table (_RefObjCommon is one
# id space and the client keeps one object per id). own names the shards
# the asking importer rewrites whole, which it leaves out because its
# marker retains their ids. Every object allocator asks this one owner: an
# importer that read its own table alone handed the gears stones the fox
# pets' ids, and a pet spawn read as a stone disconnected players (#3994).
# ================
def occupied_objects(tree, own=()):
	occupied = set()
	for _, row in object_rows(tree_tables(tree), own):
		occupied.add(int(row[1]))
	return occupied


# ================
# object_codes
#
# Every object codename the game tree's textdata already holds, less the
# shards own names: an importer that claims a later species asks it so a
# codename the native tables carry keeps its native row and id.
# ================
def object_codes(tree, own=()):
	return {row[CODE_COLUMN] for _, row in object_rows(tree_tables(tree), own) if len(row) > CODE_COLUMN}


# ================
# taken_objects
#
# The object ids a new object must not take: occupied_objects, and every
# released id (the pin), whose rows a later step of the build may add. A
# gate import that numbered its buildings past its own table alone put a
# Sky Temple gate on a fox pet's id, and the gate buildings sat on the
# released Halloween avatars' ids (#4004). A gate import that rewrites its
# buildings passes "teleportbuilding.txt" in own and adds its own set.
# below limits the pin's ids to those under it, for a caller that only
# tests ids in that band (the gate buildings), so its step keys by the
# band, not by every id a release adds above it (#4337).
# ================
def taken_objects(tree, own=(), below=None):
	pinned = published(OBJECTS)
	released = pinned.values() if below is None else pinned.below(below)
	return occupied_objects(tree, own) | set(released)


# ================
# shared_objects
#
# id -> codes for every object id two rows of the game tree's textdata hold.
# The variant build refuses a tree that has any (#3994).
# ================
def shared_objects(tree):
	holders = {}
	for _, row in object_rows(tree_tables(tree)):
		if len(row) > CODE_COLUMN:
			holders.setdefault(int(row[ID_COLUMN]), set()).add(row[CODE_COLUMN])
	return {identity: sorted(codes) for identity, codes in holders.items() if len(codes) > 1}


# ================
# moved_objects
#
# code -> (pinned id, built id) for every row of the game tree's textdata
# whose code the pin holds at another id. A released id is what a
# player's records name (a stored pet, an appointed gate), and an
# allocator that stepped over its own code's pinned id as taken moved it
# silently: the fox pets moved in r203r and a summoned fox locked its
# owner out (#4019). The variant build refuses a tree that has any.
# ================
def moved_objects(tree):
	pinned = published(OBJECTS)
	moved = {}
	for _, row in object_rows(tree_tables(tree)):
		if len(row) <= CODE_COLUMN or row[CODE_COLUMN] not in pinned:
			continue
		code, built = row[CODE_COLUMN], int(row[ID_COLUMN])
		if pinned[code] != built:
			moved[code] = (pinned[code], built)
	return moved


# ================
# object_rows
#
# The id rows of the object tables (id_rows).
# ================
def object_rows(tables_of, own=()):
	return id_rows(tables_of, OBJECT_TABLES, own)


# ================
# id_rows
#
# (file name, row) for every id row of the tables named by prefixes among
# tables_of ((name, read) pairs: tree_tables or folder_tables), less the
# shards own names.
# ================
def id_rows(tables_of, prefixes, own=()):
	skipped = {name.lower() for name in own}
	for name, read in tables_of:
		name = name.lower()
		if name in skipped or not name.startswith(prefixes) or not name.endswith(TABLE_SUFFIX):
			continue
		yield from ((name, row) for row in tables.table_rows(read()) if is_id_row(row))


def is_id_row(row):
	"""A table row that carries an id."""
	return len(row) > ID_COLUMN and row[ID_COLUMN].isdigit()


# ================
# tree_tables
#
# (name, read) for each file of a game tree's textdata folder
# (game_tree.TEXTDATA_FOLDER), in folded order.
# ================
def tree_tables(tree):
	for game_path in game_tree.child_files(tree, game_tree.TEXTDATA_FOLDER):
		_, _, name = game_path.rpartition("/")
		yield name, functools.partial(tree.read, game_path)


# ================
# folder_tables
#
# (name, read) for each file of a plain textdata folder (a release's
# served server textdata), in name order; nothing when it is absent.
# ================
def folder_tables(folder):
	folder = Path(folder)
	if not folder.is_dir():
		return
	for path in sorted(folder.iterdir()):
		if path.is_file():
			yield path.name, path.read_bytes


# ================
# reserved
#
# The released ids of every pinned code not in codes, less those a row in
# the tree (occupied) already holds: that row is the code's own, and
# reserving it again would refuse its own id.
# ================
def reserved(pinned, codes, occupied):
	return Reserved(as_view(pinned), codes, occupied)


# ================
# kept
#
# codename -> released id for the codes that have one.
# ================
def kept(pinned, codes):
	return {code: pinned[code] for code in codes if code in pinned}


# ================
# overlay
#
# The module rule for one allocator: the ids to add to its taken set
# (every released id of a code it does not stage, unless a row in the tree
# holds it) and its previous map with the pin laid over it (a staged code
# keeps its released id; a previous id the pin gives another code is
# dropped, so that code is numbered anew above the pin). previous and the
# result are codename -> id. allocate uses it; an allocator with its own
# numbering loop (the equipment, the skill tier, the mall avatars, the
# pets) calls it directly.
# ================
def overlay(pinned, codes, occupied, previous):
	pinned = as_view(pinned)
	own = kept(pinned, codes)
	# A staged code's own id is never reserved (Reserved leaves staged codes
	# out, and the pin holds each id under one code), so held is reserved
	# whole, asked one id at a time.
	held = reserved(pinned, codes, occupied)
	owned = set(own.values())
	merged = {code: identity for code, identity in previous.items()
		if code not in own and identity not in owned and identity not in held}
	merged.update(own)
	return held, merged


# ================
# allocate_unheld
#
# allocate, giving up a remembered id a row in the tree now holds instead of
# refusing it. A staging remembers only its own last build, so two imports
# can remember one id: in rel-758af8655 the pet skill shards sat unlisted,
# every later import numbered over them, and once listed again each
# remembered id was refused. Moving the later import keeps both rows. A
# released id is never given up: overlay lays the pin back over previous,
# and allocate_identities still refuses a pinned id a tree row holds.
# ================
def allocate_unheld(space, occupied, codes, previous, pinned=None):
	occupied = set(occupied)
	unheld = {code: identity for code, identity in previous.items() if identity not in occupied}
	return allocate(space, occupied, codes, unheld, pinned)


# ================
# collisions
#
# The previous codes a collide refusal names: each code whose id another
# previous code repeats or occupied already takes, at most COLLISIONS_NAMED.
# ================
def collisions(previous, occupied):
	seen = {}
	named = []
	for code, identity in sorted(previous.items(), key=lambda item: item[1]):
		if identity in seen or identity in occupied:
			named.append(f"{code}={identity}" + (f" (also {seen[identity]})" if identity in seen else " (already taken)"))
		seen.setdefault(identity, code)
	more = f" and {len(named) - COLLISIONS_NAMED} more" if len(named) > COLLISIONS_NAMED else ""
	return ", ".join(named[:COLLISIONS_NAMED]) + more


# ================
# allocate_identities
#
# codename -> id for codes: each code in previous keeps its id, every
# other one takes the next id above everything occupied or retained.
# Source order may insert a new code before an existing published row,
# which is why every retained id is reserved before any is handed out.
# ================
def allocate_identities(occupied, codes, previous):
	occupied = Taken(occupied.own, occupied.reserved) if isinstance(occupied, Taken) else set(occupied)
	values = list(previous.values())
	if any(type(value) is not int or not 0 < value <= MAX_ID for value in values):
		raise ValueError("invalid published identity")
	retained = set(values)
	if len(retained) != len(values) or retained & occupied:
		raise ValueError(f"published identities collide: {collisions(previous, occupied)}")
	if len(codes) != len(set(codes)):
		raise ValueError("duplicate codename")
	occupied |= retained
	# Asked only when a code takes a fresh id: the pin's top id moves every
	# release, and a step that hands out none must not key by it.
	next_id = None
	identities = {}
	for code in codes:
		if code in previous:
			identities[code] = previous[code]
			continue
		if next_id is None:
			next_id = top(occupied) + 1
		if next_id > MAX_ID:
			raise ValueError("identity space exhausted")
		identities[code] = next_id
		next_id += 1
	return identities


# ================
# allocate
#
# allocate_identities under the pin of one id space (OBJECTS or SKILLS).
# pinned overrides the pin file (tests, and callers that read it once).
# ================
def allocate(space, occupied, codes, previous, pinned=None):
	pinned = published(space) if pinned is None else pinned
	occupied = set(occupied)
	held, merged = overlay(pinned, codes, occupied, previous)
	return allocate_identities(Taken(occupied, held), codes, merged)
