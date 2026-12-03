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
import sysconfig
from pathlib import Path

from core import build_env
from core import state_document

# A code key's components by name (code_key_parts): a code file by its
# location; a setting by the read the step was heard making, "flag NAME"
# for a value, "deployed NAME" for a deployed switch (build_env.hear).
FILE_COMPONENT = "file "
FLAG_COMPONENT = build_env.SETTING_READ + " "
DEPLOYED_COMPONENT = build_env.DEPLOYED_READ + " "
SETTING_COMPONENTS = (FLAG_COMPONENT, DEPLOYED_COMPONENT)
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
# A file keyed with every function that ran, in the memo keys.
ALL_FUNCTIONS = "*"
NAME_SEPARATOR = "\0"
# CONTENT_DIGESTS on disk.
CONTENT_DIGESTS_FORMAT = "sro-code-content-digests"
CONTENT_DIGESTS_FIELD = "digests"
# 2: an unseen module-level def keys as nothing (unseen_definitions); a
# digest of version 1 kept it and would key the same file differently.
# 3: each entry was [digest, flag names]. 4: the digest alone again; a
# step's settings are its heard reads, never the names its code spells.
# 5: each entry is a file's facts (code_facts): a module-level binding
# keys only when code the step kept names it (live_names).
CONTENT_DIGESTS_VERSION = 5
# A file's facts (code_facts): the digest of its kept code without its
# loose bindings, the names that code reads, and each loose binding as
# [names it binds, names it reads, its digest].
FACTS_BASE = "base"
FACTS_NAMES = "names"
FACTS_BINDINGS = "bindings"
# The statements that only bind names at load: a constant or an import
# (loose_binding judges each).
BINDING_STATEMENTS = (ast.Assign, ast.AnnAssign, ast.Import, ast.ImportFrom)
# An import that changes how the module compiles: never loose.
FUTURE_MODULE = "__future__"
# A from-import's "every public name": it binds names no tree shows.
STAR_IMPORT = "*"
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
# The facts of each keyed content, by its memo key (content_facts);
# kept between builds (load_content_digests).
CONTENT_DIGESTS: dict[str, dict] = {}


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
# code_key
#
# A digest of the step's code files, each by its location and content,
# and of the settings it was heard reading, each by its answer in the
# build's settings document: the step reruns when its code changes or a
# setting it read answers otherwise. A setting its code only spells (a
# constant of a module it imported) is no read. A file that is gone keys
# as gone.
#
# A Python file keys by its syntax tree (code_facts), not its bytes: a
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
def code_key(files: list[Path], repository_root: Path, document: dict, ran: frozenset[str] = frozenset(),
		functions: dict[str, tuple] | None = None, scripts: dict | None = None,
		heard: tuple[str, ...] | None = None) -> str:
	return parts_code_key(code_key_parts(files, repository_root, document, ran, functions, scripts, heard))


# ================
# code_key_parts
#
# What a step's code key is made of, by component: FILE_COMPONENT +
# location to the digest of that file's keyed content, in location order,
# then each heard read to its answer's digest, in read order; a record
# journaled before its reads were heard keys no setting, so it reruns
# once and is heard from then on. The key
# is a digest of exactly these rows (parts_code_key), so two builds that
# disagree on a key disagree on a row, and the row names what moved. The
# journal kept the digest alone: "stale: code" for all 55 steps of a
# staging named nothing, and three explanations of it were guesses
# (2026-12-03).
# ================
def code_key_parts(files: list[Path], repository_root: Path, document: dict, ran: frozenset[str] = frozenset(),
		functions: dict[str, tuple] | None = None, scripts: dict | None = None,
		heard: tuple[str, ...] | None = None) -> dict[str, str]:
	reached = script_reach(scripts)
	located = sorted(((code_location(path, repository_root), path) for path in files), key=lambda pair: pair[0])
	facts = {
		location: file_facts(path, reached, location in ran, None if functions is None else functions.get(location))
		for location, path in located
	}
	live = live_names([fact for fact in facts.values() if fact is not None])
	parts = {FILE_COMPONENT + location: facts_digest(fact, live) for location, fact in facts.items() if fact is not None}
	parts.update({read: setting_key(read, document) for read in sorted(heard or ())})
	return parts


# ================
# live_names
#
# Every name the code a step kept can read, over its whole closure: the
# names in each file's kept code, then, to a fixpoint, the names each
# loose binding reads once something reads a name it binds. A loose
# binding none of these names keys as nothing: #5412's sink moved a
# constant and an import in build_env.py that no step reads, and its
# whole skeleton moved the code key of all 55 steps (2026-12-04). The
# match is by name, not by module: a name read anywhere in the closure
# keeps every binding of it, which can only key too much.
# ================
def live_names(facts: list[dict]) -> set[str]:
	live = set().union(*(fact[FACTS_NAMES] for fact in facts))
	pending = [(frozenset(names), reads) for fact in facts for names, reads, _ in fact[FACTS_BINDINGS]]
	while True:
		rest = promote_bindings(live, pending)
		if len(rest) == len(pending):
			return live
		pending = rest


# ================
# promote_bindings
#
# One pass of live_names: each pending binding that binds a live name
# adds the names it reads; the others are returned, still pending.
# ================
def promote_bindings(live: set[str], pending: list) -> list:
	rest = []
	for names, reads in pending:
		if live.isdisjoint(names):
			rest.append((names, reads))
			continue
		live.update(reads)
	return rest


# ================
# facts_digest
#
# A file's part of a step's key: its kept code's digest, then the digest
# of each loose binding the closure reads (live_names), in file order.
# ================
def facts_digest(fact: dict, live: set[str]) -> str:
	kept = [digest for names, _, digest in fact[FACTS_BINDINGS] if not live.isdisjoint(names)]
	if not kept:
		return fact[FACTS_BASE]
	return text_digest(NAME_SEPARATOR.join([fact[FACTS_BASE], *kept]))


# ================
# plain_facts
# ================
def plain_facts(digest: str) -> dict:
	"""The facts of a file keyed whole: a digest, no names, no loose bindings."""
	return {FACTS_BASE: digest, FACTS_NAMES: [], FACTS_BINDINGS: []}


# ================
# setting_key
#
# A heard read's part of the key: its answer in the settings document,
# trimmed and defaulted there (build_env.resolve), a source as whether
# it is named; "" for a name the document has no row for.
# ================
def setting_key(read: str, document: dict) -> str:
	answer = build_env.read_answer(read, document)
	return "" if answer is None else text_digest(answer)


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
# content digest, a setting as its read and answer's digest.
# ================
def component_row(name: str, value: str) -> bytes:
	if name.startswith(SETTING_COMPONENTS):
		kind, _, setting = name.partition(" ")
		return f"{kind}\0{setting}\0{value}\n".encode("utf-8")
	return name[len(FILE_COMPONENT):].encode("utf-8") + b"\0" + value.encode("ascii") + b"\n"


# ================
# flag_values
# ================
def flag_values(parts: dict[str, str], document: dict) -> dict[str, str | None]:
	"""Each setting among a code key's components with its answer in document, for a person to read."""
	return {name: build_env.read_answer(name, document) for name in parts if name.startswith(SETTING_COMPONENTS)}


# ================
# file_facts
#
# One code file's facts for a step's key (code_facts). A Node module keys
# by what the step reaches of it (script_reach), and is None when the
# step reaches none of it (scriptReach.mjs): not part of what it ran.
# Every other file keys by its own content (keyed_file), or as gone.
# ================
def file_facts(path: Path, reached: dict, ran: bool, keep) -> dict | None:
	script = NOT_REACHED
	if path.suffix in SCRIPT_SUFFIXES:
		script = reached.get(str(resolved_path(str(path))), NOT_REACHED)
	if script is None:
		return None
	if script is not NOT_REACHED:
		return plain_facts(script["digest"])
	return keyed_file(path, ran, keep) or plain_facts(GONE_CONTENT)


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
# The facts of a code file's keyed content, or None for a file that is
# gone. The settings a step reads are heard (build_env.hear), never read
# off its code: a spelling scan keyed every step that imported a shared
# module on each flag that module named, so the shard profile made all
# 49 steps stale on "code" (#4337).
# ================
def keyed_file(path: Path, ran: bool, keep=None) -> dict | None:
	way = (str(path), ran, kept_marker(keep))
	if _batch is not None and way in _batch:
		return _batch[way]
	try:
		content = path.read_bytes()
	except OSError:
		keyed = None
	else:
		keyed = content_facts(path, content, ran, keep)
	if _batch is not None:
		_batch[way] = keyed
	return keyed


# ================
# content_facts
#
# A file's code_facts, computed once a build
# for each file and way it is keyed. Every step imports the same shared
# modules, and keyed them again: r205's explain parsed about 1,500 files
# 46 times over (11 s of its 23 s). The memo is keyed by the bytes' own
# hash, the suffix and the way they are keyed, which is all code_facts
# reads, so a file that changed keys afresh and an entry never goes
# stale. CONTENT_DIGESTS keeps it between builds: a warm build parses
# only what changed.
# ================
def content_facts(path: Path, content: bytes, ran: bool, keep=None) -> dict:
	memo = hashlib.sha256(
		f"{path.suffix}\0{int(ran)}\0{kept_marker(keep)}\0".encode("utf-8") + hashlib.sha256(content).digest()
	).hexdigest()
	known = CONTENT_DIGESTS.get(memo)
	if known is None:
		known = code_facts(path, content, ran, keep)
		CONTENT_DIGESTS[memo] = known
	return known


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
# code_facts
#
# What a code file keys by. A Python file is its syntax tree, which
# drops comments, blank lines and layout; when its code did not run in
# the step, the tree has its function bodies emptied (kept_tree). Its
# loose bindings (loose_binding) are taken out of that tree and keyed
# apart, each only when the step's closure reads a name it binds
# (live_names). A file that does not parse, and every other file, keys
# by its bytes.
# ================
def code_facts(path: Path, content: bytes, ran: bool, keep=None) -> dict:
	if path.suffix != PYTHON_SUFFIX:
		return plain_facts(hashlib.sha256(content).hexdigest())
	try:
		tree = ast.parse(content)
	except (SyntaxError, ValueError):
		return plain_facts(hashlib.sha256(content).hexdigest())
	return tree_facts(kept_tree(tree, ran, keep))


# ================
# kept_tree
#
# The tree of what a step answers for in one file. The recorder sees
# every function that starts (record_run), so a body it did not see
# start cannot have touched the step; no step runs Python in a child
# process (the children are Node scripts and ffmpeg, keyed as bytes).
# keep, when given, names the functions that started in a file that
# ran: the other bodies key as empty too.
# ================
def kept_tree(tree: ast.Module, ran: bool, keep) -> ast.Module:
	if ran and keep is None:
		return tree
	kept = frozenset() if not ran else frozenset(keep)
	unseen = unseen_definitions(tree, kept)
	tree.body = [node for node in tree.body if id(node) not in unseen]
	return BodyStripper(kept).visit(tree)


# ================
# tree_facts
#
# A kept tree's facts: its loose bindings taken out and digested one by
# one, the rest digested whole, and every name the rest reads.
# ================
def tree_facts(tree: ast.Module) -> dict:
	bound = binding_counts(tree, list(module_level_nodes(tree)))
	loose = [node for node in tree.body if loose_binding(node, bound)]
	held = {id(node) for node in loose}
	tree.body = [node for node in tree.body if id(node) not in held]
	bindings = [
		[sorted(binding_names(node)), sorted(names_in(node)), text_digest(ast.dump(node))] for node in loose
	]
	return {FACTS_BASE: text_digest(ast.dump(tree)), FACTS_NAMES: sorted(names_in(tree)), FACTS_BINDINGS: bindings}


# ================
# loose_binding
#
# Whether a module statement only binds names when the module loads, so
# it can matter to a step only through code that reads one of them: a
# constant (one name, bound once, a plain expression), an import whose
# names are bound once, or a bare string (the module's docstring, which
# binds nothing and is never read). An import's module runs, but a
# module of the checkout is a file of the step's closure and keys
# itself; one of the toolchain is pinned with it. A dunder, a name bound
# twice, or a value that calls anything stays in the file's own digest.
# ================
def loose_binding(node, bound: collections.Counter) -> bool:
	if is_bare_string(node):
		return True
	if not isinstance(node, BINDING_STATEMENTS):
		return False
	names = binding_names(node)
	if not names or any(name.startswith(DUNDER_PREFIX) or bound.get(name, 0) != 1 for name in names):
		return False
	if isinstance(node, ast.ImportFrom):
		return node.module != FUTURE_MODULE and all(alias.name != STAR_IMPORT for alias in node.names)
	if isinstance(node, ast.Import):
		return True
	return simple_expression(node.value)


# ================
# is_bare_string
# ================
def is_bare_string(node) -> bool:
	return isinstance(node, ast.Expr) and isinstance(node.value, ast.Constant) and isinstance(node.value.value, str)


# ================
# binding_names
#
# The names a loose-binding candidate binds; empty for a statement that
# binds anything else (a tuple, an attribute, a subscript).
# ================
def binding_names(node) -> list[str]:
	if isinstance(node, (ast.Import, ast.ImportFrom)):
		return [bound_name(alias) for alias in node.names]
	targets = node.targets if isinstance(node, ast.Assign) else [getattr(node, "target", None)]
	if not all(isinstance(target, ast.Name) for target in targets):
		return []
	return [target.id for target in targets]


# ================
# names_in
#
# Every name a node can read: names, attributes, what an import names
# and binds, global declarations, and each string that could name an
# attribute (getattr(module, "NAME"), __all__). More is safe: a name
# read keeps every binding of it.
# ================
def names_in(node) -> set[str]:
	names: set[str] = set()
	for inner in ast.walk(node):
		names.update(node_names(inner))
	return names


# ================
# node_names
# ================
def node_names(node) -> list[str]:
	if isinstance(node, ast.Name):
		return [node.id]
	if isinstance(node, ast.Attribute):
		return [node.attr]
	if isinstance(node, ast.alias):
		return [*node.name.split("."), *([node.asname] if node.asname else [])]
	if isinstance(node, (ast.Global, ast.Nonlocal)):
		return list(node.names)
	if isinstance(node, ast.Constant) and isinstance(node.value, str) and node.value.isidentifier():
		return [node.value]
	return []
