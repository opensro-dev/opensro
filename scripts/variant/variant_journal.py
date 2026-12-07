"""
===========================================================================

variant_journal.py - the variant step journal: its keys and its records

variant_steps.py keeps a journal of the last successful build, one entry
per step: the step's key, the summary it returned and its recorded
effect. This module owns what that record is made of and how it is
digested, apart from any build: where the journal lies, a step's key
from its parts, the digest of its arguments, the chain of the effects
before it, the tree those effects leave, and an older journal read as
this code keys it. The runner (variant_steps.py) owns when each is
taken. Split out of variant_steps.py on the journal/runner boundary
(#5087).

===========================================================================
"""
from __future__ import annotations

import hashlib
import json
from pathlib import Path

from core import key_refusal
from core.sro_paths import tree_state_root
from variant import variant_blobs
from variant import variant_codec
from variant import variant_stamp
from variant.variant_code import SETTING_COMPONENTS

JOURNAL_FORMAT = "sro-variant-steps"
# 2: a step's code is what it ran, keyed by repository-relative path (#4251).
# The runner's own code is no step's input; a change to what the journal
# means bumps this instead, and an older journal starts the record over.
JOURNAL_VERSION = 2
JOURNAL_NAME = "variant-steps.json"
JOURNAL_FIELD = "journal"
# The keying a step's recorded reads carry when its Node scripts are keyed
# by what it reaches (scriptReach.mjs); a record without it keyed them whole.
REACH_KEYING = "reach"
# The chain every build starts from: the empty tree, in this format.
EMPTY_STATE = hashlib.sha256(f"sro-variant-steps/{JOURNAL_VERSION}".encode("ascii")).hexdigest()
# A step's key parts, in the order its key digests them. Only a step that
# asked the published-identity pin has PIN_PART (Runner.key_parts), so
# every other step keeps the key it had.
KEY_PARTS = ("arguments", "later", "code", "sources", "state")
# The name the shared key refusal (core/key_refusal.py) reports for this
# builder: variant_keys composes its parts and digests them here (#5569).
KEY_BUILDER = "variant_keys"
PIN_PART = "pin"
PIN_PREFIX = "pin:"
# The part that names the tree in front of a step: unknown for a step
# judged before the steps ahead of it settle.
STATE_PART = "state"
# What a removed file's effect row digests as.
NO_BLOB = "-"
# How a value the journal's JSON cannot hold is keyed.
PATH_MARKER = "@path"
SET_MARKER = "@set"
# What moved in an entry that was journaled without its key parts.
NOT_JOURNALED = "result not journaled"
# What moved in the code of an entry journaled before its code components
# were kept (moved_code): the digest moved and nothing says which row.
CODE_NOT_ITEMIZED = "journaled before code components were kept: the next build that runs this step itemizes it"
# How a log line shows a flag that is not set.
UNSET_SHOWN = "unset"
# Argument values that key as themselves.
PLAIN_TYPES = (bool, int, float, str)


# ================
# journal_path
# ================
def journal_path(variant_root: Path) -> Path:
	return tree_state_root(variant_root) / JOURNAL_NAME


#============================================================================
# Effects and the chain
#============================================================================


# ================
# effect_digest
# ================
def effect_digest(rows: list[list]) -> str:
	digest = hashlib.sha256()
	for relative, sha in rows:
		digest.update(f"{relative}\0{sha or NO_BLOB}\n".encode("utf-8"))
	return digest.hexdigest()


# ================
# chain
#
# The tree state's running name: each step's effect folded into the
# last, so a prefix that came back identical names identically.
# ================
def chain(state: str, rows: list[list]) -> str:
	return hashlib.sha256(f"{state}\0{effect_digest(rows)}".encode("ascii")).hexdigest()


# ================
# effects_state
#
# ({relative path: sha} the entries' effects leave, each path's owning
# entry index): a row with a sha lays the file, one with None removes it.
# ================
def effects_state(entries: list[dict]) -> tuple[dict[str, str], dict[str, int]]:
	state: dict[str, str] = {}
	owners: dict[str, int] = {}
	rows = [(index, relative, sha) for index, entry in enumerate(entries) for relative, sha in entry["effect"]]
	for index, relative, sha in rows:
		lay_row(state, owners, index, relative, sha)
	return state, owners


# ================
# lay_row
# ================
def lay_row(state: dict, owners: dict, index: int, relative: str, sha: str | None) -> None:
	if sha is None:
		state.pop(relative, None)
		owners.pop(relative, None)
		return
	state[relative] = sha
	owners[relative] = index


#============================================================================
# Keys
#============================================================================


# ================
# parts_key
#
# A step's key from its name and its key parts, in a fixed order.
# ================
def parts_key(name: str, parts: dict) -> str:
	# A part keys what the step read, never where (#5569).
	for part in KEY_PARTS:
		key_refusal.refuse_key_part(KEY_BUILDER, parts[part])
	if PIN_PART in parts:
		key_refusal.refuse_key_part(KEY_BUILDER, parts[PIN_PART])
	ordered = [name] + [parts[part] for part in KEY_PARTS]
	if PIN_PART in parts:
		ordered.append(PIN_PREFIX + parts[PIN_PART])
	return hashlib.sha256("\0".join(ordered).encode("utf-8")).hexdigest()


# ================
# moved_parts
#
# The names of the key parts that differ between an entry's recorded
# parts and what they are now, apart from those in skip; an entry
# journaled without its parts says so instead.
# ================
def moved_parts(was: dict, now: dict, skip=()) -> list[str]:
	if not was:
		return [NOT_JOURNALED]
	return [name for name in now if name not in skip and was.get(name) != now[name]]


# ================
# moved_code
#
# What moved between a step's journaled code components and what they
# are now, one line a component: a file whose keyed content differs, one
# that joined or left the closure, a flag whose key differs, with its
# value then and now. was and now are {"parts": components, "values":
# flag values} (variant_code.code_key_parts, flag_values); an entry
# journaled before the components were kept says so.
# ================
def moved_code(was: dict | None, now: dict) -> list[str]:
	if not was or not isinstance(was.get("parts"), dict):
		return [CODE_NOT_ITEMIZED]
	names = sorted(set(was["parts"]) | set(now["parts"]))
	return [component_change(name, was, now) for name in names if was["parts"].get(name) != now["parts"].get(name)]


# ================
# component_change
# ================
def component_change(name: str, was: dict, now: dict) -> str:
	"""One moved code component, said for a person."""
	if name.startswith(SETTING_COMPONENTS):
		return f"{name}: {shown_value((was.get('values') or {}).get(name))} -> {shown_value((now.get('values') or {}).get(name))}"
	if name not in was["parts"]:
		return f"{name}: joined the closure"
	if name not in now["parts"]:
		return f"{name}: left the closure"
	return f"{name}: content"


# ================
# shown_value
# ================
def shown_value(value) -> str:
	"""A flag's value as a log line shows it: quoted, or unset."""
	return UNSET_SHOWN if value is None else repr(value)


# ================
# arguments_digest
#
# A step's own arguments by value, so a flag the builder reads for it
# (the shops' port_stock) keys the step that receives it. Bytes key by
# content, sets in order. A path never keys as its absolute text: it
# keys relative to the first of `roots` that holds it (the variant, the
# checkout, a registered source root), so the same freeze in a different
# checkout, or the same sources under a different folder, keys the same
# (#4337: avatars-v1696 went stale on arguments when the freeze checkout
# moved). What a path's content is belongs to the sources key, which
# fingerprints what the step actually read. A path under no root keys
# by its name alone.
#
# path_text replaces that rule with another text for a path: a journal
# from before it keyed a path by its absolute text, and is checked as it
# was written (Runner.legacy_digest).
# ================
def arguments_digest(values, roots=(), path_text=None) -> str:
	if path_text is None:
		path_text = lambda value: relative_argument_path(value, roots)
	return hashlib.sha256(json.dumps(plain_argument(values, path_text), sort_keys=True).encode("utf-8")).hexdigest()


# ================
# plain_argument
#
# One argument value as JSON holds it; a type the key cannot hold is
# refused (variant_codec.Unrecordable).
# ================
def plain_argument(value, path_text):
	if isinstance(value, Path):
		return {PATH_MARKER: path_text(value)}
	if isinstance(value, bytes):
		return {variant_blobs.BYTES_MARKER: hashlib.sha256(value).hexdigest()}
	if isinstance(value, (tuple, list)):
		return [plain_argument(item, path_text) for item in value]
	if isinstance(value, (set, frozenset)):
		return {SET_MARKER: sorted(json.dumps(plain_argument(item, path_text), sort_keys=True) for item in value)}
	if isinstance(value, dict):
		return {str(key): plain_argument(item, path_text) for key, item in value.items()}
	if value is None or isinstance(value, PLAIN_TYPES):
		return value
	raise variant_codec.Unrecordable(f"a step argument of type {type(value).__name__}")


# ================
# relative_argument_path
#
# A path argument's key text: relative to the root that holds it, or
# its final name when no root does.
# ================
def relative_argument_path(value: Path, roots) -> str:
	resolved = value.resolve()
	holders = [Path(root).resolve() for root in roots]
	holder = next((root for root in holders if resolved == root or root in resolved.parents), None)
	return value.name if holder is None else resolved.relative_to(holder).as_posix()


#============================================================================
# An older journal, as this code keys it
#============================================================================


# ================
# portable_journal
#
# A journal's arguments and steps as this code keys them. A source root
# inside the staging (the stage 1 import) is named relative to it, so a
# staging copied or restored under another folder keeps its record: the
# r-3e603747c staging read "no usable journal: every step runs" one
# folder over, with every byte in place (#4337).
#
# A journal written before that named its staging by absolute path. Its
# own variant argument says where the staging was, so its roots under it
# are renamed, and each keeps the text its step's key was taken with
# (rootKeys): the key is checked as it was written, against the root
# where it is now.
# ================
def portable_journal(arguments: dict, entries: list[dict]) -> tuple[dict, list[dict]]:
	staging = variant_stamp.recorded_staging(arguments)
	if staging is None:
		return arguments, entries
	moved = [portable_entry(entry, staging) for entry in entries]
	return {name: variant_stamp.portable_text(text, staging) for name, text in arguments.items()}, moved


# ================
# portable_entry
# ================
def portable_entry(entry: dict, staging: Path) -> dict:
	"""One older entry with the source roots it read named relative to the staging."""
	reads = entry.get("reads")
	if not isinstance(reads, dict) or not reads.get("roots"):
		return entry
	keys = {variant_stamp.portable_text(root, staging): root for root in reads["roots"]}
	return {**entry, "reads": {
		**reads, "roots": sorted(keys),
		"rootKeys": {portable: root for portable, root in keys.items() if portable != root},
	}}
