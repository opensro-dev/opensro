"""
===========================================================================

variant_code.py - what code a variant step answers for, and its key

variant_steps.py records, while a step runs, the files and the functions
of its code that started; this module turns that record into the step's
code key as the checkout holds it now. A Python file keys by its syntax
tree, so a comment or a layout change is not code; a file the step only
imported keys with every function body emptied; a file it ran keys only
the functions that started in it. Anything finer would need a call graph
the recorder already gives for free; anything coarser reruns steps for
code they never ran (#4251, #4337).

===========================================================================
"""
from __future__ import annotations

import ast
import builtins
import collections
import contextlib
import hashlib
import re
import sysconfig
from pathlib import Path

from core import build_env
from core import state_document
from variant import variant_stamp

FLAG_LITERAL = re.compile(r"\bSRO_[A-Z0-9_]+")
# SRO_* names a step's keyed code may mention that never decide what the
# step writes key as unset, whatever the build's environment holds. The
# list is the stamp's own (variant_stamp.IGNORED_ENV: the speed variables,
# the asset build's output roots, the content caches' root): one list for
# both, so a variable the stamp leaves out can never stale a step.
#
# It was two rules. The stamp left the content caches' root out; a step's
# code key counted it, because sro_paths.py mentions it and every step
# imports sro_paths. The release tool always names that root and a bare
# shell never did, so the first build of a finished staging under the
# release tool found all 55 of its steps "stale: code" with no code moved
# (2026-12-03). Keyed as unset, not dropped: a key journaled while the
# variable was unset stays the key.
KEYED_AS_UNSET = variant_stamp.IGNORED_ENV
# What a variable that names an importer's source keys as while it names
# one (variant_stamp.names_source: SRO_VSRO_ROOT, SRO_V1696_ROOT,
# SRO_AVATARS_ZIP, a database, the nests). Where the source sits is not
# what the step builds from: the sources part keys its content. The text
# counted as code: a shell that spelled the folder with forward slashes
# and a tool that spelled it with backslashes, or that passed it as an
# argument and left the variable unset, each made every step that
# imports build_env "stale: code" (2026-12-03, all 55 again after the
# cache root was fixed). Whether the variable names a source at all still
# keys: a step pointed at no v1.696 client skips its imports, and the
# sources part only knows the roots an earlier run recorded.
NAMED_SOURCE = "names a source"
# A code key's components by name (code_key_parts): a code file by its
# location, a flag by its name.
FILE_COMPONENT = "file "
FLAG_COMPONENT = "flag "
# Where interpreter and package code lives: never a step's own code.
INSTALLED_CODE = tuple(
	str(Path(path).resolve()) for path in {sysconfig.get_path(name) for name in ("stdlib", "platstdlib", "purelib", "platlib")}
)
# How Python names code that is no file's ("<string>", "<frozen os>").
SYNTHETIC_CODE_PREFIX = "<"
PYTHON_SUFFIX = ".py"
# The Node modules a closure may key by reach (script_reach).
SCRIPT_SUFFIXES = frozenset({".mjs", ".js"})
# A file the reach has no word on: not a script, or a caller with no reach.
NOT_REACHED = object()
# What a code file that is gone keys as.
GONE_CONTENT = "gone"
# A flag left unset keys by its registry Default, marked as one.
DEFAULT_FLAG_PREFIX = "default:"
# A file keyed with every function that ran, in the memo keys.
ALL_FUNCTIONS = "*"
NAME_SEPARATOR = "\0"
# CONTENT_DIGESTS on disk.
CONTENT_DIGESTS_FORMAT = "sro-code-content-digests"
CONTENT_DIGESTS_FIELD = "digests"
# 2: an unseen module-level def keys as nothing (unseen_definitions); a
# digest of version 1 kept it and would key the same file differently.
# 3: each entry is [digest, flag names]; version 2 held the digest alone.
CONTENT_DIGESTS_VERSION = 3
# What a default or an annotation may hold and still evaluate nothing but
# plain names and values (simple_expression).
SIMPLE_EXPRESSIONS = (ast.Constant, ast.Name, ast.Attribute, ast.Subscript, ast.Tuple, ast.List, ast.Set,
	ast.Dict, ast.BinOp, ast.UnaryOp, ast.Load, ast.operator, ast.unaryop)
FUNCTION_DEFINITIONS = (ast.FunctionDef, ast.AsyncFunctionDef)
# Nodes whose insides do not run when the module loads.
FUNCTION_SCOPES = (*FUNCTION_DEFINITIONS, ast.Lambda)
# Statements that bind their own name.
DEFINITIONS = (*FUNCTION_DEFINITIONS, ast.ClassDef)
# Python calls a dunder on its own.
DUNDER_PREFIX = "__"
# A name a function declares global may be rebound when it runs: it
# counts as bound more than once.
GLOBAL_BINDINGS = 2

# Path.resolve, once a build for each path (resolved_path).
_resolved: dict[str, Path] = {}
# The memo of one batch of step keys, or None outside one (one_reading).
_batch: dict | None = None
# (digest, flag names) of each keyed content, by its memo key
# (content_digest); kept between builds (load_content_digests).
CONTENT_DIGESTS: dict[str, list] = {}


#============================================================================
# A step's code: what it ran, and what that code names
#============================================================================


# ================
# is_installed_code
#
# A file of the interpreter or of an installed package: pinned by the
# toolchain, never a step's own code.
# ================
def is_installed_code(path: str) -> bool:
	return path.startswith(SYNTHETIC_CODE_PREFIX) or path.startswith(INSTALLED_CODE)


# ================
# code_location
#
# How the journal names one code file: repository-relative inside the
# checkout, so a release built from a fresh freeze checkout keys every
# step exactly as the last one did (r204i: each new rel-<sha> checkout
# moved every key, #4251); absolute outside it.
# ================
def code_location(path: Path, repository_root: Path) -> str:
	resolved, root = resolved_path(str(path)), resolved_path(str(repository_root))
	try:
		return resolved.relative_to(root).as_posix()
	except ValueError:
		return str(resolved)


# ================
# resolved_path
#
# Path.resolve, once a build for each path: each step's key names the
# same shared modules, and r205's explain resolved 5,560 paths for 3.3 s
# (each a Windows final-path query). A build does not move its checkout.
# ================
def resolved_path(text: str) -> Path:
	known = _resolved.get(text)
	if known is None:
		known = Path(text).resolve()
		_resolved[text] = known
	return known


# ================
# code_path
#
# The file a recorded code location names under this checkout.
# ================
def code_path(location: str, repository_root: Path) -> Path:
	path = Path(location)
	return path if path.is_absolute() else repository_root / location


# ================
# text_digest
# ================
def text_digest(text: str) -> str:
	return hashlib.sha256(text.encode("utf-8")).hexdigest()


# ================
# flag_key
#
# A flag's part of the key: its value, else its registry Default. An
# unset switch builds as the registry says (build_env.switch), so a step
# reruns when that Default moves, not only when the shell's value does.
# A name that never decides the step's bytes keys as unset (KEYED_AS_UNSET),
# and one that names a source keys as that, whatever the path (NAMED_SOURCE).
#
# A value keys as its readers read it: trimmed (build_env.setting). The
# raw text was keyed, so white space no reader sees was part of every
# key. A shell loop that exported the shard settings from Python's output
# left a carriage return on each ("on\r"); seven staging builds keyed
# their steps with it, and the first build under a clean environment
# found all 55 steps "stale: code" (2026-12-03: 55 of 55 journal keys
# reproduced only with the carriage returns put back).
# ================
def flag_key(name: str, environ) -> str:
	value = None if name in KEYED_AS_UNSET else environ.get(name)
	read = "" if value is None else value.strip()
	if variant_stamp.names_source(name, read):
		return text_digest(NAMED_SOURCE)
	if read:
		return text_digest(read)
	default = build_env.registry_default(name)
	if default is not None:
		return text_digest(DEFAULT_FLAG_PREFIX + default)
	return "" if value is None else text_digest(read)


# ================
# code_key
#
# A digest of the step's code files, each by its location and content,
# and of the SRO_* flags that code names: the step reruns when its code
# changes or when a flag its keyed code names moves (a flag named only in
# a function it never ran is not its flag). A file that is gone keys as
# gone.
#
# A Python file keys by its syntax tree (code_content), not its bytes: a
# comment or a blank line is not code. ran names the files whose code the
# step ran (record_run); every other Python file in the closure was only
# imported, so its function bodies key as empty. The smoke's one-comment
# edit to alexandria_npcs.py had made 22 of 28 steps stale (#4251).
#
# functions narrows a ran file further, to the functions that started in
# it (by qualified name): a shared module keyed whole made every step
# that called one of its helpers stale when any other helper changed.
# r204n reran 23 of 28 steps for 1850 s on edits to alexandria_npcs.py,
# build_progress.py and mall_avatar_import.py functions those steps
# never called (#4337). A record without functions (journaled before
# they were kept) keys its ran files whole, as it was keyed then.
# ================
def code_key(files: list[Path], repository_root: Path, environ, ran: frozenset[str] = frozenset(),
		functions: dict[str, tuple] | None = None, scripts: dict | None = None) -> str:
	return parts_code_key(code_key_parts(files, repository_root, environ, ran, functions, scripts))


# ================
# code_key_parts
#
# What a step's code key is made of, by component: FILE_COMPONENT +
# location to the digest of that file's keyed content, in location order,
# then FLAG_COMPONENT + name to that flag's key, in name order. The key
# is a digest of exactly these rows (parts_code_key), so two builds that
# disagree on a key disagree on a row, and the row names what moved. The
# journal kept the digest alone: "stale: code" for all 55 steps of a
# staging named nothing, and three explanations of it were guesses
# (2026-12-03).
# ================
def code_key_parts(files: list[Path], repository_root: Path, environ, ran: frozenset[str] = frozenset(),
		functions: dict[str, tuple] | None = None, scripts: dict | None = None) -> dict[str, str]:
	reached = script_reach(scripts)
	located = sorted(((code_location(path, repository_root), path) for path in files), key=lambda pair: pair[0])
	keyed = [
		(location, file_key(path, reached, location in ran, None if functions is None else functions.get(location)))
		for location, path in located
	]
	kept = [(location, key) for location, key in keyed if key is not None]
	parts = {FILE_COMPONENT + location: content for location, (content, _) in kept}
	flags = sorted({name for _, (_, names) in kept for name in names})
	parts.update({FLAG_COMPONENT + name: flag_key(name, environ) for name in flags})
	return parts


# ================
# parts_code_key
# ================
def parts_code_key(parts: dict[str, str]) -> str:
	"""The code key of its components, in the order code_key_parts lays them."""
	return hashlib.sha256(b"".join(component_row(name, value) for name, value in parts.items())).hexdigest()


# ================
# component_row
#
# One component as the key digests it: a file as its location and
# content digest, a flag as its name and key.
# ================
def component_row(name: str, value: str) -> bytes:
	if name.startswith(FLAG_COMPONENT):
		return f"flag\0{name[len(FLAG_COMPONENT):]}\0{value}\n".encode("utf-8")
	return name[len(FILE_COMPONENT):].encode("utf-8") + b"\0" + value.encode("ascii") + b"\n"


# ================
# flag_values
# ================
def flag_values(parts: dict[str, str], environ) -> dict[str, str | None]:
	"""Each flag among a code key's components with its value in environ (None when unset), for a person to read."""
	names = [name[len(FLAG_COMPONENT):] for name in parts if name.startswith(FLAG_COMPONENT)]
	return {name: environ.get(name) for name in names}


# ================
# file_key
#
# One code file's part of a step's key: (its keyed content's digest, the
# flags that content names). A Node module keys by what the step reaches
# of it (script_reach), and is None when the step reaches none of it
# (scriptReach.mjs): not part of what it ran. Every other file keys by
# its own content (keyed_file), or as gone.
# ================
def file_key(path: Path, reached: dict, ran: bool, keep) -> tuple[str, list[str]] | None:
	script = NOT_REACHED
	if path.suffix in SCRIPT_SUFFIXES:
		script = reached.get(str(resolved_path(str(path))), NOT_REACHED)
	if script is None:
		return None
	if script is not NOT_REACHED:
		return script["digest"], script["flags"]
	return keyed_file(path, ran, keep) or (GONE_CONTENT, [])


# ================
# one_reading
#
# Within it, a code file is read once for each way it is keyed, however
# many step keys name it. A build keys every journaled step's code in
# one batch, and each of those keys names the same shared modules: the
# r-3e603747c checkpoint's 52 steps opened and hashed about 10,000 files
# to key some 400, and the start alone passed the five-second budget
# (#4337). The memo lives only for the batch: the next batch reads every
# file again, so an edit between two builds in one process is seen.
# ================
@contextlib.contextmanager
def one_reading():
	global _batch
	outer = _batch
	_batch = {} if outer is None else outer
	try:
		yield
	finally:
		_batch = outer


# ================
# kept_marker
# ================
def kept_marker(keep) -> str:
	"""How a memo key names the functions a file is keyed with."""
	return ALL_FUNCTIONS if keep is None else NAME_SEPARATOR.join(sorted(keep))


# ================
# keyed_file
#
# (digest of a code file's keyed content, the SRO_* flags that content
# names), or None for a file that is gone. The flags are the keyed
# code's, not the whole file's: a shared module naming a flag in a
# function this step never ran keyed every step that imported it on that
# flag, so the shard profile made all 49 steps stale on "code" (#4337).
# ================
def keyed_file(path: Path, ran: bool, keep=None) -> tuple[str, list[str]] | None:
	way = (str(path), ran, kept_marker(keep))
	if _batch is not None and way in _batch:
		return _batch[way]
	try:
		content = path.read_bytes()
	except OSError:
		keyed = None
	else:
		keyed = content_digest(path, content, ran, keep)
	if _batch is not None:
		_batch[way] = keyed
	return keyed


# ================
# content_digest
#
# (sha256 of code_content, the flags it names), computed once a build
# for each file and way it is keyed. Every step imports the same shared
# modules, and keyed them again: r205's explain parsed about 1,500 files
# 46 times over (11 s of its 23 s). The memo is keyed by the bytes' own
# hash, the suffix and the way they are keyed, which is all code_content
# reads, so a file that changed keys afresh and an entry never goes
# stale. CONTENT_DIGESTS keeps it between builds: a warm build parses
# only what changed. The flag names are kept beside the digest: taking
# them again meant parsing every file on every key, memo or not.
# ================
def content_digest(path: Path, content: bytes, ran: bool, keep=None) -> tuple[str, list[str]]:
	memo = hashlib.sha256(
		f"{path.suffix}\0{int(ran)}\0{kept_marker(keep)}\0".encode("utf-8") + hashlib.sha256(content).digest()
	).hexdigest()
	known = CONTENT_DIGESTS.get(memo)
	if known is None:
		keyed = code_content(path, content, ran, keep)
		known = [hashlib.sha256(keyed).hexdigest(), sorted(set(FLAG_LITERAL.findall(keyed.decode("utf-8", "ignore"))))]
		CONTENT_DIGESTS[memo] = known
	return known[0], known[1]


# ================
# load_content_digests / save_content_digests
#
# CONTENT_DIGESTS from and to one JSON record (state_document). A record
# that does not read starts the memo empty, which costs parses, never a
# wrong key.
# ================
def load_content_digests(path: Path) -> None:
	loaded = state_document.read_document(path, CONTENT_DIGESTS_FORMAT, CONTENT_DIGESTS_FIELD, CONTENT_DIGESTS_VERSION)
	if loaded:
		CONTENT_DIGESTS.update(loaded)


def save_content_digests(path: Path) -> None:
	path.parent.mkdir(parents=True, exist_ok=True)
	state_document.write_document(
		path, CONTENT_DIGESTS_FORMAT, CONTENT_DIGESTS_FIELD, CONTENT_DIGESTS, CONTENT_DIGESTS_VERSION
	)


# ================
# script_reach
#
# A closure's script keys (scriptReach.mjs via module_closures) by
# resolved path. A Node module keyed by what the step can reach: #4596's
# new constant and helpers in world/constants.mjs and world/io.mjs, which
# no variant step calls, re-ran 17 of them when those files keyed whole.
# Without them (a caller that has none), scripts key whole as before.
# ================
def script_reach(scripts: dict | None) -> dict:
	return {str(Path(file).resolve()): value for file, value in (scripts or {}).items()}


# ================
# frozen_functions
#
# A record's functions ({location: [qualified names]}) in a form a cache
# key can hold, or None for a record journaled before they were kept.
# ================
def frozen_functions(functions: dict | None):
	if functions is None:
		return None
	return tuple(sorted((location, tuple(names)) for location, names in functions.items()))


# ================
# BodyStripper
#
# Empties every function body but those keep names (qualified names, as
# a code object's co_qualname gives them: "f", "Class.method"), leaving
# the def itself: its name, its decorators and the defaults its arguments
# evaluate when the module loads, which is all a function the step never
# started can do. A kept function keeps its nested defs whole; a nested
# def of a function that never started cannot have started either.
# ================
class BodyStripper(ast.NodeTransformer):
	def __init__(self, keep=frozenset()):
		self.keep = keep
		self.scope = []

	# ================
	# visit_FunctionDef
	# ================
	def visit_FunctionDef(self, node):
		if ".".join(self.scope + [node.name]) in self.keep:
			return node
		node.body = [ast.Pass()]
		return node

	visit_AsyncFunctionDef = visit_FunctionDef

	# ================
	# visit_ClassDef
	# ================
	def visit_ClassDef(self, node):
		self.scope.append(node.name)
		self.generic_visit(node)
		self.scope.pop()
		return node


# ================
# unseen_definitions
#
# The module-level defs of tree that key as nothing: a function the step
# never started, that nothing at import time can reach. BodyStripper left
# its signature in the key, so adding any helper to a shared module made
# every step that used the module stale: #4944's new
# character_model_seeds in cap110_item_import.py, which no step calls,
# moved 22 steps' code keys on the way to the next release (#4337).
#
# A def stays in the key (stripped) when anything could see it without
# starting it: a decorator (it runs at import and may register the
# function), a default or annotation that evaluates more than plain
# names and values, a dunder name (Python calls those on its own), a
# builtin's name, a name the module binds more than once (the def may
# replace another binding a started function calls), or a name a
# module-level statement or class body reads (a dispatch table that a
# started function walks). Class methods always stay: their dunders and
# overrides are reached without a call site. The build's scripts look up
# no module function by a string name (no star import, no getattr on a
# module), so a def outside these cases is reached only through a call
# from a function that started, whose own body is in the key.
# ================
def unseen_definitions(tree: ast.Module, keep: frozenset) -> set[int]:
	loaded = list(module_level_nodes(tree))
	bound = binding_counts(tree, loaded)
	read = {node.id for node in loaded if isinstance(node, ast.Name) and isinstance(node.ctx, ast.Load)}
	unstarted = [node for node in tree.body if isinstance(node, FUNCTION_DEFINITIONS) and node.name not in keep]
	return {id(node) for node in unstarted if reached_only_by_call(node, bound, read)}


# ================
# simple_expression
# ================
def simple_expression(node) -> bool:
	return node is None or all(isinstance(inner, SIMPLE_EXPRESSIONS) for inner in ast.walk(node))


# ================
# module_level_nodes
#
# Every node that runs when the module loads: module statements and
# class bodies, not function bodies (a def's decorators, defaults and
# annotations are judged in reached_only_by_call).
# ================
def module_level_nodes(tree: ast.Module):
	stack = [node for node in tree.body if not isinstance(node, FUNCTION_SCOPES)]
	while stack:
		node = stack.pop()
		yield node
		stack.extend(child for child in ast.iter_child_nodes(node) if not isinstance(child, FUNCTION_SCOPES))


# ================
# bound_name
#
# The name a node that runs at load binds, or None: a name stored, a
# class (a def is no such node, module_level_nodes), an import's alias.
# ================
def bound_name(node) -> str | None:
	if isinstance(node, ast.Name):
		return None if isinstance(node.ctx, ast.Load) else node.id
	if isinstance(node, DEFINITIONS):
		return node.name
	if isinstance(node, ast.alias):
		return (node.asname or node.name).split(".")[0]
	return None


# ================
# binding_counts
#
# How many times the module binds each name: at load (loaded, the
# module-level nodes), by each module-level def, and by a function that
# declares the name global.
# ================
def binding_counts(tree: ast.Module, loaded: list) -> collections.Counter:
	names = [bound_name(node) for node in loaded]
	bound = collections.Counter(name for name in names if name is not None)
	bound.update(node.name for node in tree.body if isinstance(node, FUNCTION_DEFINITIONS))
	declared = [name for node in ast.walk(tree) if isinstance(node, ast.Global) for name in node.names]
	bound.update(declared * GLOBAL_BINDINGS)
	return bound


# ================
# evaluated_at_definition
# ================
def evaluated_at_definition(node) -> list:
	"""What a def evaluates when the module loads: its defaults, its return and argument annotations."""
	arguments = node.args
	named = [*arguments.posonlyargs, *arguments.args, *arguments.kwonlyargs, arguments.vararg, arguments.kwarg]
	annotations = [argument.annotation for argument in named if argument is not None]
	return [*arguments.defaults, *arguments.kw_defaults, node.returns, *annotations]


# ================
# reached_only_by_call
#
# Whether nothing can see a module-level def without starting it (the
# cases unseen_definitions lists).
# ================
def reached_only_by_call(node, bound: collections.Counter, read: set[str]) -> bool:
	if node.decorator_list or not all(simple_expression(value) for value in evaluated_at_definition(node)):
		return False
	if node.name.startswith(DUNDER_PREFIX) or hasattr(builtins, node.name):
		return False
	return bound.get(node.name, 0) == 1 and node.name not in read


# ================
# code_content
#
# What a code file keys by. A Python file is its syntax tree, which
# drops comments, blank lines and layout; when its code did not run in
# the step, the tree has its function bodies emptied (BodyStripper). The
# recorder sees every function that starts (record_run), so a body it
# did not see start cannot have touched the step; no step runs Python in
# a child process (the children are Node scripts and ffmpeg, keyed as
# bytes). keep, when given, names the functions that started in a file
# that ran: the other bodies key as empty too. A file that does not
# parse, and every other file, keys by its bytes.
# ================
def code_content(path: Path, content: bytes, ran: bool, keep=None) -> bytes:
	if path.suffix != PYTHON_SUFFIX:
		return content
	try:
		tree = ast.parse(content)
	except (SyntaxError, ValueError):
		return content
	if not ran or keep is not None:
		kept = frozenset() if not ran else frozenset(keep)
		unseen = unseen_definitions(tree, kept)
		tree.body = [node for node in tree.body if id(node) not in unseen]
		tree = BodyStripper(kept).visit(tree)
	return ast.dump(tree).encode("utf-8")
