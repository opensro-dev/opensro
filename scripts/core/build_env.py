"""
===========================================================================

build_env.py - the build's settings: resolved once, read through here

A setting is a name whose value decides what the build writes: a shard
switch (apps/server shardsettings.go, the server's one registry, with its
Default), a build-only switch or value (scripts/data/build-settings.json,
with its default), or a source, a file or folder an importer reads
(build-settings.json, kind "source"). No other environment variable is a
build input: worker counts, the rebuild lock's hand-off, output roots and
probe options steer how the build runs and are keyed by nothing.

The environment used to be the input itself, and every cache guessed
which of its variables mattered: six owners kept eleven lists (the static
SRO_ spelling scan, the speed list, the ignore lists, the source-name
regex, the knob lines...), and each incident added a row to one of them.
SRO_CENSUS_JOBS, SRO_GAME_ROOT, carriage returns, path spellings and
SRO_FORGOTTEN_WORLD_ENTRY each reran a staging's steps for nothing
(r204l, 2026-12-03). Now:

- resolve() turns the environment, the deployed profile and the defaults
  into one document: every row's trimmed value, else its default, and
  every shard row's deployed word. It is the one resolver: every process
  of a build inherits the same environment and resolves the same
  answers, and Node asks this module (main, --resolve) instead of keeping
  a second copy of the rules (buildSettings.mjs).
- A name with no row is refused where it is read, naming the reader: a
  new setting cannot key nothing, or everything, by accident.
- While a variant step runs, every row it reads is heard (start_hearing):
  the step is keyed by those rows' answers and nothing else. A child
  process appends its reads to the file HEARD_ENV names, so a step's
  children are heard too (Python here, Node in buildSettings.mjs).
- A process resolves each environment once (settings): the document is
  kept under the SRO_* values and the registry's, profile's and table's
  size and mtime, so an edit in place is seen and a read costs a lookup.
- A process-pool worker reads no setting (pool_worker): its parent
  resolves and passes the value, since no step hears a worker.
- Each build says which resolution it runs under, in one line (describe).
- check:build-settings holds the one-reader rule: no other module reads a
  setting's variable, none reads one at module level or behind a cache,
  and every process pool refuses its workers' reads.

===========================================================================
"""
from __future__ import annotations

import hashlib
import json
import os
import re
import shutil
import sys
import tempfile
from pathlib import Path

from core.sro_paths import MAIN_CHECKOUT_ROOT, REPO_ROOT, server_source_root

SWITCH_ON = ("1", "on", "true")
SWITCH_OFF = ("0", "off", "false")

# The sources the importers share, by the name each is read under.
V1696_ROOT_ENV = "SRO_V1696_ROOT"
VSRO_ROOT_ENV = "SRO_VSRO_ROOT"
AVATARS_ZIP_ENV = "SRO_AVATARS_ZIP"
# Where an operator keeps the v1.696 client when SRO_V1696_ROOT is unset.
V1696_INPUT_ROOT = MAIN_CHECKOUT_ROOT.parent / "inputs" / "sro_1696"

# The deployed profile and the registry holding every shard setting's Default.
SHARD_PROFILE = Path("config") / "shard-settings.json"
SHARD_REGISTRY = Path("internal") / "config" / "shardsettings" / "shardsettings.go"
REGISTRY_ROW = re.compile(r'\{\s*Env:\s*"(SRO_\w+)"(?=[^}]*?Default:\s*"([^"]*)")([^}]*)\}')
REQUIRES = re.compile(r'\bRequires:\s*"(SRO_\w+)"')
MIN_LEVEL = re.compile(r'\bMinLevel:\s*(\d+)')
# The build-only rows: {"rows": {NAME: {"kind", "default", "why"}}}.
BUILD_ROWS = REPO_ROOT / "scripts" / "data" / "build-settings.json"

# The file a hearing parent's children append their reads to.
HEARD_ENV = "SRO_SETTINGS_HEARD"
# The sink's layout, heardSettings.mjs's: a run scratch folder of this
# prefix (runTemp.mjs, which sweeps the shape after a killed run) holding
# this file (SINK_PREFIX, HEARD_FILE).
HEARD_FOLDER_PREFIX = "sro-heard-"
HEARD_FILE = "heard.txt"
SETTINGS_FORMAT = "sro-build-settings"
SETTINGS_VERSION = 1
# The command line that prints this environment's document (main).
RESOLVE_ARGUMENT = "--resolve"

# A row's kind: a value (a switch is a value read as a word), or a
# source, keyed by whether it is named; its content is keyed by the
# variant stamp's sources part, never by the path's spelling.
VALUE_KIND = "value"
SOURCE_KIND = "source"
ROW_KINDS = (VALUE_KIND, SOURCE_KIND)
# The table's block of variables that steer how the build runs: read
# raw where they are used, refused here, keyed by nothing.
RUN_BLOCK = "run"
# What a named source answers to a key: the same whatever the path.
NAMED_SOURCE = "names a source"

# What a resolution reads of the environment: the settings' own names.
SETTING_PREFIX = "SRO_"
# Documents a process keeps; past it the memo starts over (a test suite
# resolves many environments, a build a handful).
MEMO_LIMIT = 64
# How much of the settings digest a build's line shows.
DIGEST_SHOWN = 12

# The kinds of read a step is keyed by: a row's value, and a shard
# switch's deployed word (deployed_switch).
SETTING_READ = "flag"
DEPLOYED_READ = "deployed"
# One heard read in a sink file: "<kind> <name>" TAB "<reader>".
HEARD_SEPARATOR = "\t"
# The reader of a read made by a child, in front of its own file:function.
CHILD_READER = "child "
UNKNOWN_READER = "?"

_rows = {}
_documents = {}
# Whether this process is a pool worker (pool_worker): it reads no setting.
_process = {"pool_worker": False}
# {"<kind> <name>": "<file>:<function>" of its first reader} while a
# variant step runs, else None; the sink its children append to.
_heard = {"reads": None, "sink": None, "answering": 0}


# ================
# rows
#
# Every setting by name: the shard registry's rows and the build-only
# rows, once per server tree and state of both files. A name in both is
# refused: one owner each.
# ================
def rows(server_root=None):
	return tree_rows(server_tree(server_root))["all"]


def shard_rows(server_root=None):
	return tree_rows(server_tree(server_root))["shard"]


def tree_rows(server):
	key = (str(server), file_stamp(Path(server) / SHARD_REGISTRY), file_stamp(BUILD_ROWS))
	if key not in _rows:
		shard = registry_rows(server)
		_rows[key] = {"all": merged_rows(shard, build_rows()), "shard": shard}
	return _rows[key]


# ================
# server_tree
#
# The server tree a read resolves against: the caller's, else the path
# owner's (sro_paths.server_source_root) for env.
# ================
def server_tree(server_root=None, env=None):
	return Path(server_root) if server_root else server_source_root(environment(env))


# ================
# file_stamp
#
# A file's size and mtime, or None when it is missing: what a memo of
# its content keys on. Quiet: no step reads it (answering).
# ================
def file_stamp(path):
	_heard["answering"] += 1
	try:
		stat = os.stat(path)
	except OSError:
		return None
	finally:
		_heard["answering"] -= 1
	return stat.st_size, stat.st_mtime_ns


def registry_rows(server_root):
	text = quiet(Path(server_root) / SHARD_REGISTRY)
	return {name: registry_row(default, fields) for name, default, fields in REGISTRY_ROW.findall(text)}


# ================
# registry_row
#
# Only content rows carry pairing or reachability information.
# ================
def registry_row(default, fields):
	row = {"kind": VALUE_KIND, "default": default}
	if dependency := REQUIRES.search(fields):
		row["requires"] = dependency.group(1)
	if level := MIN_LEVEL.search(fields):
		row["minLevel"] = int(level.group(1))
	return row


# ================
# content_rules
#
# Include the rules in the existing JSON settings document. A level
# threshold is advisory only, never a reason to discard a world.
# ================
def content_rules(shard):
	return {
		name: {key: row[key] for key in ("requires", "minLevel") if key in row}
		for name, row in shard.items() if "requires" in row or "minLevel" in row
	}


# ================
# require_content
#
# Call only for a selected import. Go through switch so the incremental
# build hears the dependency even when the answer comes from a default.
# ================
def require_content(name, env=None):
	required = settings(env)["content"].get(name, {}).get("requires")
	if required and not switch(required, env):
		raise ValueError(f"{name} requires {required}")


def build_rows():
	table = json.loads(quiet(BUILD_ROWS))["rows"]
	for name, row in table.items():
		if row.get("kind") not in ROW_KINDS:
			raise ValueError(f"{BUILD_ROWS.name}: {name} has kind {row.get('kind')!r}, not one of {ROW_KINDS}")
	return table


def merged_rows(registry, build):
	both = sorted(set(registry) & set(build))
	if both:
		raise ValueError(f"{', '.join(both)}: a row in both shardsettings.go and {BUILD_ROWS.name}; keep one")
	return {**registry, **build}


# ================
# resolve
#
# The settings document of an environment: each row's trimmed value,
# else its default ("" for an unnamed source), and each shard row's
# deployed word: its value, else the deployed profile's, else its
# Default (#2024). A build decides what it builds from the value, never
# from the deployed word, or a native build would build variant content.
# ================
def resolve(env=None, server_root=None):
	env = environment(env)
	server = server_tree(server_root, env)
	table = rows(server)
	profile = json.loads(quiet(server / SHARD_PROFILE))
	values = {name: env.get(name, "").strip() or row.get("default", "") for name, row in table.items()}
	shard = shard_rows(server)
	deployed = {name: deployed_value(name, env, profile, shard[name]["default"]) for name in shard}
	kinds = {name: row["kind"] for name, row in table.items()}
	answers = {f"{SETTING_READ} {name}": value_answer(value, kinds[name]) for name, value in values.items()}
	answers.update({f"{DEPLOYED_READ} {name}": word for name, word in deployed.items()})
	files = {"registry": str(server / SHARD_REGISTRY), "profile": str(server / SHARD_PROFILE), "table": str(BUILD_ROWS)}
	return {
		"format": SETTINGS_FORMAT, "version": SETTINGS_VERSION, "values": values, "deployed": deployed, "kinds": kinds,
		"answers": answers, "digest": answers_digest(answers), "files": files, "content": content_rules(shard),
	}


# ================
# answers_digest
#
# The sha256 of every answer, "read NUL answer" lines in read order: the
# key of a unit that may have read any setting (an opaque lane, the
# client test cache), and the digest a build's line shows. Node takes
# it from the document (buildSettings.mjs settingsDigest).
# ================
def answers_digest(answers):
	digest = hashlib.sha256()
	for read in sorted(answers):
		digest.update(f"{read}\0{answers[read]}\n".encode("utf-8"))
	return digest.hexdigest()


def value_answer(value, kind):
	"""What a value read answers to a key: a named source answers that, never where."""
	return NAMED_SOURCE if value and kind == SOURCE_KIND else value


def deployed_value(name, env, profile, default):
	word = env.get(name, "").strip()
	if word:
		return word
	return profile[name].strip() if isinstance(profile.get(name), str) else default


# ================
# settings
#
# The document a read answers from: the caller's environment's, else
# the process's, resolved once per process for each state of what a
# resolution reads (document_key). Read it, never change it: every
# caller of one environment shares it. Each read resolved afresh
# re-parsed the registry, the profile and the table.
# ================
def settings(env=None, server_root=None):
	refuse_in_pool()
	env = environment(env)
	server = server_tree(server_root, env)
	key = document_key(env, server)
	if key not in _documents:
		if len(_documents) >= MEMO_LIMIT:
			_documents.clear()
		_documents[key] = resolve(env, server)
	return _documents[key]


# ================
# document_key
#
# What a resolution depends on: the server tree, the registry's, the
# profile's and the table's size and mtime, and every SRO_* value.
# ================
def document_key(env, server):
	files = tuple(file_stamp(path) for path in (server / SHARD_REGISTRY, server / SHARD_PROFILE, BUILD_ROWS))
	values = tuple(sorted((name, value) for name, value in env.items() if name.startswith(SETTING_PREFIX)))
	return str(server), files, values


# ================
# pool_worker / refuse_in_pool
#
# A process pool's initializer (Pool(..., initializer=build_env.pool_worker)):
# its workers read no setting. No step hears a worker, and a pool worker
# may never run its exit handlers: the parent resolves the value and
# passes it with the job. check:build-settings holds every product pool
# to it.
# ================
def pool_worker():
	_process["pool_worker"] = True


def refuse_in_pool():
	if _process["pool_worker"]:
		raise RuntimeError(
			f"{reader()} reads a setting in a pool worker: resolve it in the parent and pass it with the job"
		)


# ================
# describe
#
# A build's one line about its settings: how many rows, the digest a
# moved answer moves, and the files the answers came from.
# ================
def describe(document):
	values, deployed, files = document["values"], document["deployed"], document["files"]
	return (
		f"settings: {len(values)} rows ({len(deployed)} shard, {len(values) - len(deployed)} build-only), "
		f"digest {document['digest'][:DIGEST_SHOWN]}; registry {files['registry']}, "
		f"profile {files['profile']}, table {files['table']}"
	)


# ================
# start_hearing / stop_hearing
#
# The reads one variant step makes (variant_recorder.record_run): its
# own, and its children's through the sink HEARD_ENV names.
# ================
def start_hearing():
	if _heard["reads"] is not None:
		raise RuntimeError("build_env is hearing a step already")
	sink = Path(tempfile.mkdtemp(prefix=HEARD_FOLDER_PREFIX)) / HEARD_FILE
	sink.touch()
	_heard.update({"reads": {}, "sink": str(sink)})
	os.environ[HEARD_ENV] = str(sink)


def stop_hearing():
	reads, sink = _heard["reads"] or {}, _heard["sink"]
	_heard.update({"reads": None, "sink": None})
	os.environ.pop(HEARD_ENV, None)
	if sink is None:
		return reads
	for read, reader in sink_reads(sink):
		reads.setdefault(read, CHILD_READER + reader)
	shutil.rmtree(Path(sink).parent, ignore_errors=True)
	return reads


def sink_reads(sink):
	lines = Path(sink).read_text(encoding="utf-8").splitlines()
	return [tuple(line.split(HEARD_SEPARATOR, 1)) for line in lines if HEARD_SEPARATOR in line]


# ================
# hear
#
# One read into the record, with the first function outside this
# module that made it; in a child of a hearing step, one line appended
# to its sink at once (a pool worker may never run its exit handlers).
# ================
def hear(kind, name):
	read = f"{kind} {name}"
	reads = _heard["reads"]
	if reads is not None:
		reads.setdefault(read, reader())
		return
	sink = os.environ.get(HEARD_ENV)
	if sink:
		with open(sink, "a", encoding="utf-8") as handle:
			handle.write(f"{read}{HEARD_SEPARATOR}{reader()}\n")


def reader():
	frame = sys._getframe(1)
	while frame is not None and frame.f_code.co_filename == __file__:
		frame = frame.f_back
	return UNKNOWN_READER if frame is None else f"{Path(frame.f_code.co_filename).name}:{frame.f_code.co_name}"


# ================
# quiet / answering
#
# This module's own reads of the registry, the profile and the settled
# document. They are no step's input, the answers are (hear), so the
# variant recorder leaves them out of a step's reads while answering()
# says so. Read whole, one row moving reran every step that read any row
# (2026-12-03).
# ================
def quiet(path):
	_heard["answering"] += 1
	try:
		return Path(path).read_text(encoding="utf-8")
	finally:
		_heard["answering"] -= 1


def answering():
	return _heard["answering"] > 0


# ================
# environment
#
# The mapping a resolution looks in: the caller's, else the process's.
# ================
def environment(env=None):
	return os.environ if env is None else env


# ================
# known
#
# Refuses a name the document has no row for, naming who asked: such a
# name would key nothing, or every step, by accident.
# ================
def known(name, document):
	if name in document["values"]:
		return
	if name in run_rows():
		raise ValueError(
			f"{name} is read by {reader()} through the settings reader, but it steers how the build runs and keys "
			f"nothing ({BUILD_ROWS.name} {RUN_BLOCK!r}): read it where it is used"
		)
	raise ValueError(
		f"{name} is read by {reader()} and is no setting: add its row to "
		f"scripts/data/build-settings.json (or apps/server shardsettings.go)"
	)


# ================
# run_rows
#
# The variables that steer how the build runs and key nothing (the
# table's run block): never a setting, so never an answer.
# ================
def run_rows():
	return json.loads(quiet(BUILD_ROWS)).get(RUN_BLOCK, {})


# ================
# setting
#
# A setting's value: its trimmed variable, else its default; "" for an
# unnamed source.
# ================
def setting(name, env=None, server_root=None):
	document = settings(env, server_root)
	known(name, document)
	hear(SETTING_READ, name)
	return document["values"][name]


# ================
# switch_word
#
# A switch word as a bool, or refused.
# ================
def switch_word(name, word):
	word = word.strip().lower()
	if word in SWITCH_ON:
		return True
	if word in SWITCH_OFF:
		return False
	raise ValueError(f"{name} must be one of {', '.join(SWITCH_ON + SWITCH_OFF)} or unset, not {word!r}")


# ================
# switch
#
# Whether a switch is on for this build: its value, else its default. A
# switch with neither is refused: a default the build cannot see must
# stop it.
# ================
def switch(name, env=None, server_root=None):
	word = setting(name, env, server_root)
	if not word:
		raise ValueError(f"{name} has no default: give its row one")
	return switch_word(name, word)


# ================
# deployed_switch
#
# Whether the deployed shard has a switch on: its value, else the
# deployed profile's, else the registry's Default (#2024).
# ================
def deployed_switch(name, env=None, server_root=None):
	document = settings(env, server_root)
	known(name, document)
	hear(DEPLOYED_READ, name)
	word = document["deployed"].get(name)
	if word is None:
		raise ValueError(f"{name} is no shard setting: only shardsettings.go rows are deployed")
	return switch_word(name, word)


# ================
# read_answer
#
# What a heard read ("flag NAME", "deployed NAME") answers in a
# document (resolve's answers): the part of a step's key it decides. A
# source answers whether it is named, never where (its content is keyed
# by the stamp's sources part); a read the document lacks answers None.
# ================
def read_answer(read, document):
	return document["answers"].get(read)


# ================
# path_setting
#
# A source as a Path; None when unnamed.
# ================
def path_setting(name, env=None):
	value = setting(name, env)
	return Path(value) if value else None


# ================
# require_path
#
# A source that must be named; need says what it is for.
# ================
def require_path(name, need, env=None):
	value = path_setting(name, env)
	if value is None:
		raise SystemExit(f"set {name} to {need}.")
	return value


# ================
# v1696_input_root
#
# The v1.696 client folder: SRO_V1696_ROOT, else the operator's inputs.
# ================
def v1696_input_root(env=None):
	return path_setting(V1696_ROOT_ENV, env) or V1696_INPUT_ROOT


# ================
# log
#
# The build's console line: printed and flushed at once, so a step's
# progress interleaves in order with the processes it spawns.
# ================
def log(message):
	print(message, flush=True)


# ================
# main
#
# --resolve prints this environment's settings document: how Node reads
# the one resolution (buildSettings.mjs).
# ================
def main():
	if sys.argv[1:] != [RESOLVE_ARGUMENT]:
		raise SystemExit(f"usage: build_env.py {RESOLVE_ARGUMENT}")
	sys.stdout.write(json.dumps(resolve(), sort_keys=True))
	return 0


if __name__ == "__main__":
	raise SystemExit(main())
