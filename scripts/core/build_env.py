"""
===========================================================================

build_env.py - the one reader of the build's switches and inputs

Every Python step reads its configuration from the environment: on/off
switches (the Jupiter, pets, mall avatar flags...) and the folders and
files it imports from (the v1.696 and VSRO clients, the avatars zip).
About forty modules each parsed their own switch, with four rules:
unset read as off even where the server's default is on, "yes" accepted
by some and read as off by others, unknown words refused by a few and
silently off elsewhere. The same variable names were spelled 31 times.

The rules, once (#5038):

- A switch is on for SWITCH_ON, off for SWITCH_OFF (trimmed, any case);
  any other word is refused, so a typo stops the build instead of
  building the native tables.
- An unset or blank switch takes its default: the shard-settings
  registry's Default (apps/server shardsettings.go, the server's one
  owner; a deployment sets every row from it), or, for a switch only the
  build reads, the default its one reader passes. A switch with neither
  is refused: a default the build cannot see must stop it.
- deployed_switch is the other question, whether the deployed shard has
  a switch on (its overlay rows stand): the explicit value, else the
  deployed profile (config/shard-settings.json), else the registry
  (#2024). A build step decides what it builds from switch, never from
  the deployed profile, or a native build would build variant content.

No switch name is written in this file: the variant code key
(variant_code.py) keys a step on every flag name its imported code
spells, and every step imports this module. The tree roots stay with
their owner, sro_paths.py; the rebuild lock's hand-off variables with
rebuild_lock.py; the worker count with build_parallelism.py.

===========================================================================
"""
from __future__ import annotations

import json
import os
import re
from pathlib import Path

from core.sro_paths import MAIN_CHECKOUT_ROOT, REPO_ROOT

SWITCH_ON = ("1", "on", "true")
SWITCH_OFF = ("0", "off", "false")

# The later clients and archives the importers read.
V1696_ROOT_ENV = "SRO_V1696_ROOT"
VSRO_ROOT_ENV = "SRO_VSRO_ROOT"
AVATARS_ZIP_ENV = "SRO_AVATARS_ZIP"
# Where an operator keeps the v1.696 client when SRO_V1696_ROOT is unset.
V1696_INPUT_ROOT = MAIN_CHECKOUT_ROOT.parent / "inputs" / "sro_1696"

SERVER_ROOT = REPO_ROOT / "apps" / "server"
# The deployed profile and the registry holding every setting's Default.
SHARD_PROFILE = Path("config") / "shard-settings.json"
SHARD_REGISTRY = Path("internal") / "config" / "shardsettings" / "shardsettings.go"
REGISTRY_ROW = re.compile(r'\{\s*Env:\s*"(SRO_\w+)"[^}]*?Default:\s*"([^"]*)"')

_registries = {}


# ================
# environment
#
# The mapping a reader looks in: the caller's, else the process's.
# ================
def environment(env=None):
	return os.environ if env is None else env


# ================
# setting
#
# A variable's value, trimmed; "" when unset.
# ================
def setting(name, env=None):
	return environment(env).get(name, "").strip()


# ================
# registry_defaults
#
# Every shard setting's Default, read once per server tree.
# ================
def registry_defaults(server_root=SERVER_ROOT):
	key = str(server_root)
	if key not in _registries:
		text = (Path(server_root) / SHARD_REGISTRY).read_text(encoding="utf-8")
		_registries[key] = dict(REGISTRY_ROW.findall(text))
	return _registries[key]


# ================
# registry_default
#
# A setting's registry Default, or None when it has no row.
# ================
def registry_default(name, server_root=SERVER_ROOT):
	return registry_defaults(server_root).get(name)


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
# Whether a switch is on for this build: its value, else the registry's
# Default, else default (a build-only switch's, from its one reader).
# ================
def switch(name, env=None, default=None, server_root=SERVER_ROOT):
	word = setting(name, env) or registry_default(name, server_root) or default
	if word is None:
		raise ValueError(f"{name} has no default: add its shard-settings row, or pass the build-only default")
	return switch_word(name, word)


# ================
# deployed_switch
#
# Whether the deployed shard has a switch on: its value, else the
# deployed profile's, else the registry's Default (#2024).
# ================
def deployed_switch(name, env=None, server_root=SERVER_ROOT):
	word = setting(name, env)
	if not word:
		profile = json.loads((Path(server_root) / SHARD_PROFILE).read_text(encoding="utf-8"))
		if isinstance(profile.get(name), str):
			word = profile[name]
		else:
			word = registry_default(name, server_root)
			if word is None:
				raise ValueError(f"{name}: no Default in shardsettings.go; the build cannot see the shard's posture")
	return switch_word(name, word)


# ================
# path_setting
#
# A variable naming a file or folder, as a Path; None when unset.
# ================
def path_setting(name, env=None):
	value = setting(name, env)
	return Path(value) if value else None


# ================
# require_path
#
# A variable that must name a file or folder; need says what it is for.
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
