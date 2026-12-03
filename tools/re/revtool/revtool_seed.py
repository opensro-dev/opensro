"""
===========================================================================
revtool_seed.py - the contributor seed: BN's index + revtool's ledger

Part of revtool, shipped with it (#2830). Maintainers hold the
analysis in Binary Ninja databases that embed the retail executable
and can never leave this machine; contributors hold the retail
binary and rizin. The seed is the bridge: one xz file per target
holding only conclusions - every function's address and current
(overlay-applied) name, plus the target's JSONL evidence ledger
verbatim. No executable bytes, no decompiler text: the payload is
JSON, and `seed verify` proves no 16-byte run of the binary's
`.text` section appears in it before anyone ships it. (Names the
binary itself carries as data - its import table - are conclusions
and may of course appear; machine code may not.)

  revtool.py --db revtool.db seed build --target client
  revtool.py seed verify .state/re/revtool/seed/revtool-seed-client.xz
  revtool.py --binary SRO_Client.exe seed apply \
      .state/re/revtool/seed/revtool-seed-client.xz --rzdb SRO_Client.rzdb
  revtool.py seed publish [--dry-run]   (the pinned seeds as a release)

`apply` needs rzpipe (the pinned venv from
docs/native/REVERSE_ENGINEERING.md): it hand-defines every seed
function in rizin (`af+` with the seed name, one `afb+` block
reaching to the next function's start), saves the project (`Ps`)
and samples the result against the seed before it reports success.
Definitions are starts, names and extents - no analysis: a
contributor who wants blocks and xrefs runs rizin's analysis on
top. (Analysing each function with `af` instead was measured at
~5 ms per function and slowing; the whole client seed applies in
about a minute by hand.) `seed-manifest.json` beside this module
pins the released assets' hashes; refreshes are new release
assets, never git history.
===========================================================================
"""

import datetime
import hashlib
import json
import lzma
import os
import re
import sqlite3
import subprocess
import sys
import tempfile
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from pe_image import PEImage
from revtool_paths import DATA_DIR, DEFAULT_BINARY, project_path
import revtool_pipe

SEED_FORMAT = "sro-revtool-seed"
SEED_VERSION = 1
SEED_SIZE_LIMIT = 5_000_000
TEXT_RUN_BYTES = 16
# One rzpipe cmd() call drops commands past a few KB of text (seen
# live: a 400-command rename batch applied only its first ~150), so
# batches are capped by bytes as well as by count. rizin reads one
# command line into a 4096-byte buffer: a batch of exactly 4095 bytes
# plus rzpipe's newline lost its last character, so `af+ X @ 0x462b40`
# landed as a zero-size function at 0x462b4 (20 rows per seed,
# dogfood 2026-11-13). The cap keeps every batch well inside it.
APPLY_CHUNK_COMMANDS = 200
APPLY_CHUNK_BYTES = 3072
MANIFEST_NAME = "seed-manifest.json"
BN_NAMES_FORMAT = "sro-bn-function-names"
BN_NAMES_VERSION = 1
RIZIN_UNSAFE_RE = re.compile(r"[^A-Za-z0-9_.]")
# A BN name that is not printable ASCII is a mis-decoded string, not a label.
PRINTABLE_NAME_RE = re.compile(r"^[!-~]+$")
ANONYMOUS_NAME_RE = re.compile(r"^(?:j_)*(?:sub|nullsub)_[0-9a-fA-F]+(?:_\d+)?$")


class SeedError(Exception):
	"""A seed input or payload is not what the format promises."""


# =====================================================================
# payload build
# =====================================================================

def is_anonymous(name):
	"""True for a placeholder spelling (sub_/j_sub_/nullsub_), not a label."""
	return not name or bool(ANONYMOUS_NAME_RE.match(name))


def load_bn_names(path, target):
	"""{va: name} from a Binary Ninja name export (see module banner).

	The export is the maintainers' labels, the bulk of the RE: the
	dump-derived index alone named 1,373 of the client's 95,290
	functions while the BN database held 13,814 (2026-11-09).
	"""
	try:
		with open(path, encoding="utf-8") as fh:
			doc = json.load(fh)
	except (OSError, json.JSONDecodeError) as exc:
		raise SeedError(f"{path}: not a readable name export: {exc}") from exc
	if doc.get("format") != BN_NAMES_FORMAT or doc.get("version") != BN_NAMES_VERSION:
		raise SeedError(
			f"{path}: format {doc.get('format')!r} v{doc.get('version')!r}, "
			f"want {BN_NAMES_FORMAT!r} v{BN_NAMES_VERSION}")
	if doc.get("target") != target:
		raise SeedError(f"{path}: names for target {doc.get('target')!r}, seed is {target!r}")
	names = {}
	for row in doc.get("functions") or []:
		if not (isinstance(row, list) and len(row) == 2 and isinstance(row[0], int)
		        and isinstance(row[1], str)):
			raise SeedError(f"{path}: bad function row {row!r}")
		if PRINTABLE_NAME_RE.match(row[1]):
			names[row[0]] = row[1]
	return names


def _effective_functions(con, bn_names=None):
	"""(va, name) per function by address, and where each name came from.

	Precedence: an overlay rename (a revtool claim) over a BN name over
	the dump's name; an anonymous spelling never replaces a real one.
	BN functions the dump index lacks are added. Returns (rows, counts).
	"""
	renames = {}
	for orig, new in con.execute(
			"SELECT orig_name, new_name FROM globals "
			"WHERE kind = 'func' OR kind IS NULL"):
		renames[orig] = new
	bn_names = bn_names or {}
	counts = {"overlay": 0, "bn": 0, "dump": 0, "anonymous": 0, "bn_only": 0}
	by_va = {}
	for addr, name in con.execute("SELECT addr, name FROM functions"):
		va = int(addr, 16)
		bn = bn_names.get(va)
		if name in renames:
			by_va[va], source = renames[name], "overlay"
		elif bn and not is_anonymous(bn):
			by_va[va], source = bn, "bn"
		elif not is_anonymous(name):
			by_va[va], source = name, "dump"
		else:
			by_va[va], source = name, "anonymous"
		counts[source] += 1
	for va, bn in bn_names.items():
		if va not in by_va:
			by_va[va] = bn
			counts["bn_only"] += 1
	return [[va, by_va[va]] for va in sorted(by_va)], counts


def _ledger_lines(path):
	with open(path, encoding="utf-8") as fh:
		return [line.rstrip("\n") for line in fh if line.strip()]


def _ledger_meta(lines):
	for line in lines:
		try:
			row = json.loads(line)
		except json.JSONDecodeError:
			continue
		if isinstance(row, dict) and row.get("_t") == "_meta":
			return row
	return {}


def _sha256_file(path):
	digest = hashlib.sha256()
	with open(path, "rb") as fh:
		for chunk in iter(lambda: fh.read(1 << 20), b""):
			digest.update(chunk)
	return digest.hexdigest()


def resolve_binary_sha(con, ledger_meta, binary_path):
	"""(sha256, source) for the target binary, cross-checked.

The overlay DB's meta and the ledger's `_meta` row both record the
hash of the binary the analysis describes; an explicit binary is
hashed. Every source present must agree - a seed keyed to the
wrong binary is worse than no seed.
	"""
	sources = {}
	try:
		row = con.execute(
			"SELECT value FROM meta WHERE key = 'target_sha256'").fetchone()
	except sqlite3.Error:
		row = None
	if row:
		sources["db meta"] = row[0]
	if ledger_meta.get("target_sha256"):
		sources["ledger meta"] = ledger_meta["target_sha256"]
	if binary_path and os.path.exists(binary_path):
		sources["binary file"] = _sha256_file(binary_path)
	if not sources:
		raise SeedError(
			"no binary hash available: the DB and ledger record none "
			"and no --binary file exists")
	if len(set(sources.values())) != 1:
		detail = ", ".join(f"{k}={v}" for k, v in sorted(sources.items()))
		raise SeedError(f"binary hash sources disagree: {detail}")
	return next(iter(sources.values())), "+".join(sorted(sources))


def build_payload(con, ledger_path, binary_path, target, bn_names=None, counts_out=None):
	"""The seed payload dict for one target (see module banner)."""
	functions, counts = _effective_functions(con, bn_names)
	if counts_out is not None:
		counts_out.update(counts)
	if not functions:
		raise SeedError("the overlay DB holds no function index to seed")
	lines = _ledger_lines(ledger_path) if ledger_path else []
	sha, source = resolve_binary_sha(con, _ledger_meta(lines), binary_path)
	return {
		"format": SEED_FORMAT,
		"version": SEED_VERSION,
		"target": target,
		"binary_sha256": sha,
		"binary_sha_source": source,
		"functions": functions,
		"ledger": lines,
	}


def encode_seed(payload):
	"""Deterministic xz bytes for a payload (no timestamps anywhere)."""
	raw = json.dumps(
		payload, separators=(",", ":"), sort_keys=True,
		ensure_ascii=True).encode("utf-8")
	return lzma.compress(
		raw, format=lzma.FORMAT_XZ, preset=9 | lzma.PRESET_EXTREME)


def load_seed(path):
	"""Parse a seed file back to its payload, format-checked."""
	with open(path, "rb") as fh:
		blob = fh.read()
	try:
		raw = lzma.decompress(blob, format=lzma.FORMAT_XZ)
		payload = json.loads(raw.decode("utf-8"))
	except (lzma.LZMAError, UnicodeDecodeError, json.JSONDecodeError) as exc:
		raise SeedError(f"{path} is not a readable seed: {exc}") from exc
	if payload.get("format") != SEED_FORMAT:
		raise SeedError(f"{path}: format {payload.get('format')!r}, want {SEED_FORMAT!r}")
	if payload.get("version") != SEED_VERSION:
		raise SeedError(f"{path}: seed version {payload.get('version')!r}, want {SEED_VERSION}")
	return payload


# =====================================================================
# the no-executable-bytes scan
# =====================================================================

def _printable_runs(data, minimum):
	"""Maximal printable-ASCII runs of at least `minimum` bytes."""
	runs = []
	start = None
	for at, byte in enumerate(data):
		if 0x20 <= byte <= 0x7E:
			if start is None:
				start = at
		else:
			if start is not None and at - start >= minimum:
				runs.append(data[start:at])
			start = None
	if start is not None and len(data) - start >= minimum:
		runs.append(data[start:])
	return runs


def find_text_run(payload, text_bytes, minimum=TEXT_RUN_BYTES):
	"""A `minimum`-byte run of the binary's `.text` inside the payload.

The payload is JSON text, so any text-section run inside it is
printable; scanning the section's few maximal printable runs and
looking each up in the payload is exact and needs no window table.
	"""
	for run in _printable_runs(text_bytes, minimum):
		at = payload.find(run)
		if at >= 0:
			return run, at
		for off in range(0, len(run) - minimum + 1):
			window = run[off:off + minimum]
			at = payload.find(window)
			if at >= 0:
				return window, at
	return None


def text_section_bytes(binary_path):
	"""The binary's `.text` raw bytes (the scan's scope, #2830)."""
	image = PEImage(binary_path)
	for section in image.sections:
		if section.name == ".text":
			with open(binary_path, "rb") as fh:
				fh.seek(section.raw_offset)
				return fh.read(section.raw_size)
	raise SeedError(f"{binary_path}: no .text section to scan against")


def _text_sha256_file(binary_path):
	"""sha256 of the binary's .text, or None when it cannot be read.

	Builds are verified by .text identity (#4467): two builds of one
	target whose code sections match byte for byte take the same
	addresses everywhere the seed speaks of.
	"""
	try:
		return hashlib.sha256(text_section_bytes(binary_path)).hexdigest()
	except (SeedError, OSError):
		return None


def scan_seed(seed_path, binary_path):
	"""Text-run scan of the shipped bytes and of the payload."""
	with open(seed_path, "rb") as fh:
		blob = fh.read()
	text = text_section_bytes(binary_path)
	payload = json.dumps(
		load_seed(seed_path), separators=(",", ":"), sort_keys=True,
		ensure_ascii=True).encode("utf-8")
	for label, data in (("payload", payload), ("seed file", blob)):
		hit = find_text_run(data, text)
		if hit:
			run, at = hit
			raise SeedError(
				f"a {TEXT_RUN_BYTES}-byte run of the binary's .text appears "
				f"in the seed {label} at offset {at}: {run!r}")


# =====================================================================
# rizin apply
# =====================================================================

def open_session(binary):
	"""One rizin process, no auto-analysis (cf. revtool_rizin)."""
	return revtool_pipe.open(binary)


def _batched(pipe, commands):
	batch, size = [], 0
	for command in commands:
		if batch and (len(batch) >= APPLY_CHUNK_COMMANDS
					  or size + len(command) + 1 > APPLY_CHUNK_BYTES):
			revtool_pipe.command(pipe, "\n".join(batch))
			batch, size = [], 0
		batch.append(command)
		size += len(command) + 1
	if batch:
		revtool_pipe.command(pipe, "\n".join(batch))


def rizin_names(functions):
	"""{va: the name rizin is given}, safe for its command line and unique.

	rizin parses `@` (temporary seek), `$`, `?`, `;`, `>` and friends in
	a command, so a C++ mangled BN name (`?register_filter@?$...`) would
	cut the af+ short; anything outside [A-Za-z0-9_.] becomes `_`. It
	also refuses a second function under an existing name, and BN names
	repeat (433 names over 958 client rows, 2026-11-09: thunks such as
	j_CAllocPool_Alloc x16), so a repeat gets its address appended the
	way BN's own `sub_` spelling would.
	"""
	names = {}
	used = set()
	for va, name in sorted(functions):
		if not name or name[0].isdigit():
			name = f"sub_{va:x}"
		name = RIZIN_UNSAFE_RE.sub("_", name)
		if name in used:
			name = f"{name}_{va:x}"
		used.add(name)
		names[va] = name
	return names


def _seed_commands(functions, existing=()):
	"""af+/afb+ pairs for the seed rows, in address order.

A function rizin defined on load (`existing`: entry0 and the like)
is renamed with `afn` instead: `af+` there only prints "Cannot add
function (duplicated)", once per row, which buried the output.

Each function gets one block reaching to the next function's
start (the last reuses the previous extent, 16 at the limit):
starts and names are the seed's facts; extents are the honest
bound those facts imply. Names go through rizin_names.
	"""
	rows = sorted(functions)
	existing = set(existing)
	safe = rizin_names(rows)
	commands = []
	previous_gap = 16
	for at, (va, _seed_name) in enumerate(rows):
		if at + 1 < len(rows):
			previous_gap = rows[at + 1][0] - va
		name = safe[va]
		if va in existing:
			commands.append(f"afn {name} @ {va:#x}")
			continue
		commands.append(f"af+ {name} @ {va:#x}")
		commands.append(f"afb+ {va:#x} {va:#x} {previous_gap:#x}")
	return commands


def _repair_apply(pipe, functions, preexisting, present):
	"""Retry each seed row rizin lacks, one command at a time; remove the
	functions no seed row and no load defined.

A row can go missing because a command reached rizin damaged, and a
damaged `af+` defines a function at a wrong address; both are
repaired here and counted, never left for `index` to publish. A row
that a single, intact command still cannot define (it lies inside a
neighbour's block) stays missing and is reported by the caller.
Returns (retried, ghosts removed).
	"""
	seed = {va for va, _ in functions}
	missing = {va for va in seed if va not in present}
	# The full list's commands, so a retried block keeps its real extent
	# (to the next seed function), not a lone row's 16-byte default.
	for command in _seed_commands(functions, preexisting):
		head = command.split()
		va = int(head[-1] if head[0] in ("af+", "afn") else head[1], 16)
		if va in missing:
			revtool_pipe.command(pipe, command)
	ghosts = [va for va in present if va not in seed and va not in preexisting]
	for va in ghosts:
		revtool_pipe.command(pipe, f"af- @ {va:#x}")
	return len(missing), len(ghosts)


def apply_seed(payload, binary_path, rzdb_path, limit=0, opener=open_session, stats=None):
	"""Define the seed's functions in rizin; save the project.

Returns (defined, named, sampled_ok, sampled) counts, read back
from aflj after the definitions land: what rizin refused (an
address inside a neighbour's block) is reported, never assumed.
	The project is saved to a sibling temp file and os.replace()d
	into place under an exclusive lock file, so two applies at one
	.rzdb can never interleave writes into a corrupt project (two
	concurrent applies raced exactly that way before the lock).
	"""
	functions = payload["functions"]
	if limit:
		functions = functions[:limit]
	if stats is None:
		stats = {}
	lock_path = rzdb_path + ".lock"
	try:
		lock_fd = os.open(lock_path, os.O_CREAT | os.O_EXCL | os.O_WRONLY)
	except FileExistsError as exc:
		raise SeedError(
			f"{lock_path} exists - another apply holds {rzdb_path}") from exc
	tmp_path = f"{rzdb_path}.tmp-{os.getpid()}"
	try:
		os.write(lock_fd, f"{os.getpid()}\n".encode())
		os.close(lock_fd)
		lock_fd = None
		pipe = opener(binary_path)
		try:
			revtool_pipe.command(pipe, "e scr.color=false")
			preexisting = {row["offset"] for row in (revtool_pipe.command_json(pipe, "aflj") or [])}
			_batched(pipe, _seed_commands(functions, preexisting))
			rows = revtool_pipe.command_json(pipe, "aflj") or []
			present = {row["offset"]: row.get("name", "") for row in rows}
			stats["retried"], stats["ghosts"] = _repair_apply(
				pipe, functions, preexisting, present)
			if stats["retried"] or stats["ghosts"]:
				rows = revtool_pipe.command_json(pipe, "aflj") or []
				present = {row["offset"]: row.get("name", "") for row in rows}
			defined = [va for va, _ in functions if va in present]
			stats["preexisting"] = sum(1 for va, _ in functions if va in preexisting)
			safe = rizin_names(functions)
			stats["respelled"] = sum(1 for va, name in functions if safe[va] != name)
			named = sum(1 for va, _ in functions if present.get(va) == safe[va])
			labelled = [(va, safe[va]) for va, name in functions
						if va in present and not is_anonymous(name)]
			sample = labelled[::max(1, len(labelled) // 20)][:20] if labelled else []
			sampled_ok = sum(1 for va, name in sample if present.get(va) == name)
			revtool_pipe.command(pipe, f'Ps "{tmp_path}"')
		finally:
			revtool_pipe.close(pipe)
		if not os.path.exists(tmp_path):
			raise SeedError(f"rizin did not write {tmp_path}")
		os.replace(tmp_path, rzdb_path)
		return len(defined), named, sampled_ok, len(sample)
	finally:
		if lock_fd is not None:
			os.close(lock_fd)
		if os.path.exists(tmp_path):
			os.remove(tmp_path)
		try:
			os.remove(lock_path)
		except FileNotFoundError:
			pass


# =====================================================================
# commands
# =====================================================================

def _default_ledger(db_path):
	stem, _ = os.path.splitext(db_path)
	return stem + "_symbols.jsonl"


def _default_out(target):
	return os.path.join(DATA_DIR, "seed", f"revtool-seed-{target}.xz")


def cmd_seed_build(args, con):
	ledger = args.ledger or _default_ledger(args.db)
	if not os.path.exists(ledger):
		raise SystemExit(f"error: ledger not found: {ledger}")
	binary = args.seed_binary or args.binary
	counts = {}
	names_path = getattr(args, "names", None)
	try:
		bn_names = load_bn_names(names_path, args.target) if names_path else None
		payload = build_payload(con, ledger, binary, args.target, bn_names, counts)
	except SeedError as exc:
		raise SystemExit(f"error: {exc}") from exc
	if not names_path:
		print("warning: no --names export: the seed carries only the dump index's "
		      "names and revtool claims, not the BN labels", file=sys.stderr)
	blob = encode_seed(payload)
	if len(blob) > SEED_SIZE_LIMIT:
		raise SystemExit(
			f"error: seed is {len(blob)} bytes, over the {SEED_SIZE_LIMIT} cap")
	out = args.out or _default_out(args.target)
	os.makedirs(os.path.dirname(out), exist_ok=True)
	with open(out, "wb") as fh:
		fh.write(blob)
	scanned = "not scanned (no --binary file)"
	if binary and os.path.exists(binary):
		try:
			scan_seed(out, binary)
		except SeedError as exc:
			raise SystemExit(f"error: {exc}") from exc
		scanned = "text-run scan clean (.text)"
	print(f"seed {out}")
	print(f"  target {payload['target']}  binary {payload['binary_sha256']} "
		  f"({payload['binary_sha_source']})")
	print(f"  functions {len(payload['functions'])}  ledger lines {len(payload['ledger'])}")
	print(f"  names: claims {counts['overlay']}  bn {counts['bn']}  dump {counts['dump']}  "
	      f"anonymous {counts['anonymous']}  bn-only functions {counts['bn_only']}")
	print(f"  bytes {len(blob)} of {SEED_SIZE_LIMIT} cap  sha256 {hashlib.sha256(blob).hexdigest()}")
	print(f"  {scanned}")
	return 0


def cmd_seed_verify(args, con):
	try:
		payload = load_seed(args.seed)
	except SeedError as exc:
		raise SystemExit(f"error: {exc}") from exc
	with open(args.seed, "rb") as fh:
		blob = fh.read()
	print(f"seed {args.seed}")
	print(f"  format {payload['format']} v{payload['version']}  target {payload['target']}")
	print(f"  binary {payload['binary_sha256']} ({payload['binary_sha_source']})")
	print(f"  functions {len(payload['functions'])}  ledger lines {len(payload['ledger'])}")
	print(f"  bytes {len(blob)} of {SEED_SIZE_LIMIT} cap  sha256 {hashlib.sha256(blob).hexdigest()}")
	if len(blob) > SEED_SIZE_LIMIT:
		raise SystemExit("error: seed is over the size cap")
	manifest = args.manifest
	pin = None
	if manifest == "none":
		manifest = False
		print("  manifest: not checked (--manifest none; an unreleased build)")
	if manifest is None and os.path.exists(os.path.join(os.path.dirname(os.path.abspath(__file__)), MANIFEST_NAME)):
		manifest = os.path.join(os.path.dirname(os.path.abspath(__file__)), MANIFEST_NAME)
	if manifest:
		with open(manifest, encoding="utf-8") as fh:
			pins = {a["file"]: a for a in json.load(fh)["assets"]}
		pin = pins.get(os.path.basename(args.seed))
		if pin is None:
			print(f"  manifest: no pin for {os.path.basename(args.seed)} (unreleased seed)")
		elif pin["sha256"] != hashlib.sha256(blob).hexdigest() or pin["bytes"] != len(blob):
			raise SystemExit(
				f"error: seed bytes do not match the released pin ({pin['sha256'][:12]}, "
				f"{pin['bytes']} bytes). A downloaded seed must match it; a freshly built one "
				f"is not the released seed - verify it with --manifest none")
		else:
			print("  manifest: pin matches")
	binary = args.seed_binary or args.binary
	if binary:
		if not os.path.exists(binary):
			raise SystemExit(f"error: binary not found: {binary}")
		digest = _sha256_file(binary)
		builds = None
		if pin is not None:
			try:
				builds = asset_builds(pin)
			except SeedError as exc:
				raise SystemExit(f"error: {exc}") from exc
		how = "exact" if digest == payload["binary_sha256"] else None
		if builds is not None and how is None:
			_, how = resolve_binary_build(builds, digest, _text_sha256_file(binary))
		if how == "exact":
			extra = "hash matches"
		elif how == "text":
			extra = (f"a verified build ({digest}) with byte-identical .text; "
					 "every seed address applies")
		elif how == "mapped":
			extra = (f"a verified build ({digest}) with an address mapping; "
					 "seed apply translates the seed's addresses")
		elif how == "unmapped":
			raise SystemExit(
				f"error: binary sha256 {digest} is a verified {payload['target']} build "
				"with no published mapping yet: the seed cannot describe it. Report the "
				"hash in #4467 (client) or #4478 (server), or build a seed from your "
				"own overlay (seed build).")
		elif builds is not None:
			raise SystemExit(
				"error: " + unknown_binary_message(payload["target"], builds, digest))
		else:
			raise SystemExit(
				f"error: binary sha256 {digest} != seed {payload['binary_sha256']}")
		try:
			scan_seed(args.seed, binary)
		except SeedError as exc:
			raise SystemExit(f"error: {exc}") from exc
		print(f"  binary: {extra}, text-run scan clean (.text)")
	return 0


def cmd_seed_apply(args, con):
	try:
		payload = load_seed(args.seed)
	except SeedError as exc:
		raise SystemExit(f"error: {exc}") from exc
	binary = args.seed_binary or args.binary or DEFAULT_BINARY
	if not os.path.exists(binary):
		raise SystemExit(f"error: binary not found: {binary}")
	digest = _sha256_file(binary)
	manifest = getattr(args, "manifest", None)
	if manifest == "none":
		manifest = False
	if manifest is None and os.path.exists(os.path.join(os.path.dirname(os.path.abspath(__file__)), MANIFEST_NAME)):
		manifest = os.path.join(os.path.dirname(os.path.abspath(__file__)), MANIFEST_NAME)
	builds = None
	if manifest:
		_, assets = _manifest_pins(manifest)
		for asset in assets:
			if asset.get("file") == os.path.basename(args.seed):
				try:
					builds = asset_builds(asset)
				except SeedError as exc:
					raise SystemExit(f"error: {exc}") from exc
				break
	build, how = (None, "exact") if digest == payload["binary_sha256"] else (None, None)
	if how is None and builds is not None:
		build, how = resolve_binary_build(builds, digest, _text_sha256_file(binary))
	dropped = 0
	if how == "mapped":
		functions, dropped = translate_functions(payload["functions"], build["offsets"])
		payload = {**payload, "functions": functions}
		print(f"  binary is a verified build with an address mapping "
			  f"({build['label']}): {len(functions)} functions translated, "
			  f"{dropped} outside every mapped span and left out")
	elif how == "text":
		print(f"  binary is a verified build ({digest}) with byte-identical .text: "
			  "the seed's addresses apply unchanged")
	elif how == "unmapped":
		raise SystemExit(
			f"error: binary sha256 {digest} is a verified {payload['target']} build "
			"with no published mapping yet: the seed cannot describe it. Report the "
			"hash in #4467 (client) or #4478 (server), or build a seed from your "
			"own overlay (seed build).")
	elif how is None:
		if builds is not None:
			raise SystemExit(
				"error: " + unknown_binary_message(payload["target"], builds, digest))
		raise SystemExit(
			f"error: binary sha256 {digest} != seed {payload['binary_sha256']}; "
			"the seed only describes its own binary")
	# A bare name, and the default (the seed's name), live in DATA_DIR.
	rzdb = project_path(args.rzdb or os.path.splitext(os.path.basename(args.seed))[0] + ".rzdb")
	if os.path.exists(rzdb) and not args.force:
		raise SystemExit(f"error: {rzdb} exists; pass --force to replace it")
	started = time.monotonic()
	stats = {}
	try:
		defined, named, sampled_ok, sampled = apply_seed(
			payload, binary, rzdb, limit=args.limit, stats=stats)
	except SeedError as exc:
		raise SystemExit(f"error: {exc}") from exc
	elapsed = time.monotonic() - started
	total = min(len(payload["functions"]), args.limit) if args.limit else len(payload["functions"])
	print(f"applied {os.path.basename(args.seed)} -> {rzdb} in {elapsed:.1f}s")
	merged = f" (rizin refused {total - defined} inside neighbours)" if defined < total else ""
	print(f"  functions defined {defined} of {total} seed rows{merged}")
	if stats.get("respelled"):
		print(f"  {stats['respelled']} names respelled for rizin (unsafe characters -> _, repeats get _<va>)")
	if stats.get("preexisting"):
		print(f"  of those, {stats['preexisting']} rizin defined on load and were renamed in place")
	# The whole command, global options first: `--rzdb` after `index` is
	# refused by the rizin parser, which is how a newcomer copying the
	# apply line's shape met an argparse error (dogfood 2026-11-13).
	if stats.get("retried") or stats.get("ghosts"):
		print(f"  repaired: {stats['retried']} row(s) retried one at a time, "
		      f"{stats['ghosts']} misplaced function(s) removed")
	print("  next (the reference pass xref/strings need):")
	print(f'    revtool.py --backend rizin --binary "{binary}" --rzdb "{rzdb}" index')
	print(f"  seed names in place {named}")
	print(f"  sampled labelled names {sampled_ok} of {sampled} match")
	if sampled and sampled_ok != sampled:
		raise SystemExit("error: sampled names do not match the seed")
	record_applied_seed(rzdb, _sha256_file(args.seed), args.seed, payload, digest)
	print(f"  recorded the seed's sha beside the project ({seed_record_path(rzdb)})")
	return 0


# =====================================================================
# the applied-seed record: which seed a project came from (#4043)
#
# `seed apply` writes <rzdb>.seed.json beside the project it saved:
# the applied seed file's sha256 and the binary it describes. `index`
# and an empty `find` (revtool_rizin) compare that sha with the pin in
# seed-manifest.json and say so when they differ: a project applied
# from an older seed otherwise loads silently, and `find` answers
# "(no matches)" for names the pinned seed carries, which reads as
# "the maintainers never named it".
# =====================================================================

SEED_RECORD_FORMAT = "sro-revtool-applied-seed"
SEED_RECORD_VERSION = 1
SEED_RECORD_SUFFIX = ".seed.json"


def seed_record_path(rzdb_path):
	"""The applied-seed record that belongs to a rizin project."""
	return rzdb_path + SEED_RECORD_SUFFIX


def record_applied_seed(rzdb_path, seed_sha256, seed_file, payload, applied_binary_sha256=None):
	"""Write the applied-seed record beside a freshly applied project.

	Atomic (temp file + os.replace in the project's directory), like
	the project save itself, so a crash never leaves a torn record.
	binary_sha256 names the binary the project was applied TO (a
	verified second build under #4467 may differ from the seed's own);
	seed_binary_sha256 always names the build the seed describes.
	"""
	record = {
		"format": SEED_RECORD_FORMAT,
		"version": SEED_RECORD_VERSION,
		"seed_sha256": seed_sha256,
		"seed_file": os.path.basename(seed_file),
		"binary_sha256": applied_binary_sha256 or payload["binary_sha256"],
		"seed_binary_sha256": payload["binary_sha256"],
		"target": payload["target"],
	}
	path = seed_record_path(rzdb_path)
	fd, tmp = tempfile.mkstemp(
		dir=os.path.dirname(os.path.abspath(path)), suffix=".tmp")
	try:
		with os.fdopen(fd, "w", encoding="utf-8", newline="\n") as fh:
			json.dump(record, fh, indent=2, sort_keys=True)
			fh.write("\n")
		os.replace(tmp, path)
	except BaseException:
		if os.path.exists(tmp):
			os.remove(tmp)
		raise
	return path


def load_applied_seed(rzdb_path):
	"""The applied-seed record beside a project, or None.

	None for a project applied before records existed, a missing or
	unreadable record, or a record of another format: the staleness
	check is advisory and must never break a command over its inputs.
	"""
	if not rzdb_path:
		return None
	try:
		with open(seed_record_path(rzdb_path), encoding="utf-8") as fh:
			record = json.load(fh)
	except (OSError, ValueError):
		return None
	if not isinstance(record, dict) or record.get("format") != SEED_RECORD_FORMAT:
		return None
	if not record.get("seed_sha256") or not record.get("binary_sha256"):
		return None
	return record


def _manifest_pins(manifest_path):
	"""(tag, assets) from a seed manifest, or (None, []) when unreadable."""
	try:
		with open(manifest_path, encoding="utf-8") as fh:
			manifest = json.load(fh)
	except (OSError, ValueError):
		return None, []
	if not isinstance(manifest, dict):
		return None, []
	return manifest.get("tag"), manifest.get("assets") or []


# =====================================================================
# verified builds (#4467): one seed, several builds of its target
#
# A seed describes one build exactly. Other builds of the same target
# are pinned per asset in the manifest's builds list: the first build
# is the seed's own; a build whose text_sha256 matches the seed
# build's is byte-identical in .text, so every seed address applies
# unchanged; a build with an offsets table (spans of seed-build VAs,
# each with its signed delta) takes the seed's functions translated;
# a build with neither is known but unmapped. A build whose hash the
# maintainers have not recorded yet pins binary_sha256 null - a slot,
# never a guess. Payloads do not change: the mapping lives here.
# =====================================================================

_HEX64_RE = re.compile(r"^[0-9a-f]{64}$")


def _check_offsets(offsets, where):
	"""Normalized offsets spans, or SeedError: sorted, disjoint, sane."""
	if offsets is None:
		return None
	if not isinstance(offsets, list):
		raise SeedError(f"{where}: offsets must be a list or null")
	spans = []
	for span in offsets:
		if not isinstance(span, dict) or \
				not isinstance(span.get("from"), int) or \
				not isinstance(span.get("to"), int) or \
				not isinstance(span.get("delta"), int) or \
				span["from"] >= span["to"]:
			raise SeedError(f"{where}: bad offsets span {span!r}")
		if spans and span["from"] < spans[-1]["to"]:
			raise SeedError(f"{where}: offsets spans overlap or are unsorted at {span!r}")
		spans.append({"from": span["from"], "to": span["to"], "delta": span["delta"]})
	return spans


def asset_builds(asset):
	"""One manifest asset's verified builds, normalized and checked.

	The first build is the seed's own (its binary_sha256 is the
	asset's pin). A version-1 manifest carries no builds list: the
	seed's own build is the only one it knows.
	"""
	raw = asset.get("builds")
	if raw is None:
		return [{
			"label": f"{asset.get('target')} (the build the seed describes)",
			"binary_sha256": asset.get("binary_sha256"),
			"text_sha256": None,
			"offsets": None,
		}]
	if not isinstance(raw, list) or not raw:
		raise SeedError(f"manifest asset {asset.get('file')}: builds must be a non-empty list")
	builds = []
	for build in raw:
		where = f"manifest asset {asset.get('file')} build {build.get('label')!r}"
		if not isinstance(build, dict) or not isinstance(build.get("label"), str):
			raise SeedError(f"{where}: a build needs a label")
		for field in ("binary_sha256", "text_sha256"):
			value = build.get(field)
			if value is not None and not (isinstance(value, str) and _HEX64_RE.match(value)):
				raise SeedError(f"{where}: {field} must be a sha256 or null")
		builds.append({
			"label": build["label"],
			"binary_sha256": build.get("binary_sha256"),
			"text_sha256": build.get("text_sha256"),
			"offsets": _check_offsets(build.get("offsets"), where),
		})
	if builds[0]["binary_sha256"] != asset.get("binary_sha256"):
		raise SeedError(
			f"manifest asset {asset.get('file')}: the first build must be the seed's own "
			f"(binary_sha256 {asset.get('binary_sha256')})")
	return builds


def resolve_binary_build(builds, binary_sha256, text_sha256):
	"""(build, how) for a contributor's binary against an asset's builds.

	how is "exact" (the seed's own build), "text" (a binary whose .text
	is byte-identical to the seed build's - the code is the same, so
	every address applies), "mapped" (a known build with an offsets
	table), "unmapped" (a known build with no mapping yet) or
	"unknown" (nothing matches; build is None). Text identity is
	checked before the mapping: identical code needs no translation,
	whichever build line pinned the binary's hash.
	"""
	seed_build = builds[0]
	if binary_sha256 == seed_build["binary_sha256"]:
		return seed_build, "exact"
	if text_sha256 is not None and seed_build["text_sha256"] is not None and \
			text_sha256 == seed_build["text_sha256"]:
		return seed_build, "text"
	for build in builds[1:]:
		if build["binary_sha256"] is not None and build["binary_sha256"] == binary_sha256:
			if build["offsets"] is not None:
				return build, "mapped"
			return build, "unmapped"
	return None, "unknown"


def translate_functions(functions, offsets):
	"""Seed function rows under a build's offsets table.

	Returns (rows, dropped): a row inside a span moves by its delta;
	a row outside every span is dropped - reported, never placed at
	a guessed address.
	"""
	rows, dropped = [], 0
	for va, name in functions:
		for span in offsets:
			if span["from"] <= va < span["to"]:
				rows.append([va + span["delta"], name])
				break
		else:
			dropped += 1
	return rows, dropped


def unknown_binary_message(target, builds, binary_sha256):
	"""The refusal a contributor can act on: every known hash, and what to do."""
	known = [b for b in builds if b["binary_sha256"]]
	lines = [f"binary sha256 {binary_sha256} is not a verified {target} build."]
	for build in known:
		state = "the seed's own build" if build is builds[0] else \
			("has an address mapping" if build["offsets"] is not None else "known, no mapping published yet")
		lines.append(f"  {build['binary_sha256']}  {build['label']} ({state})")
	issue = "#4467" if target == "client" else "#4478"
	lines.append(
		"hash your copy and compare (PowerShell: Get-FileHash <exe> -Algorithm SHA256). "
		"If yours is a known build without a mapping, the seed cannot describe it yet: "
		f"report the hash in {issue}, or build a seed from your own overlay (seed build). "
		"If it matches no line above, it is not a build the maintainers hold - do not "
		"reuse addresses from another build unchecked.")
	return "\n".join(lines)


def stale_seed_warning(binary_sha256, rzdb_path, manifest_path=None):
	"""The stale-seed warning line for a project, or None when current.

	One comparison: the seed sha `seed apply` recorded beside the
	project against the manifest pin for the same binary. Silent when
	there is no record (applied before records, or not from a seed),
	no manifest, no pin for this binary, or the shas agree.
	"""
	record = load_applied_seed(rzdb_path)
	if record is None or record["binary_sha256"] != binary_sha256:
		return None
	if manifest_path is None:
		manifest_path = _default_manifest()
	if manifest_path is None:
		return None
	tag, assets = _manifest_pins(manifest_path)
	for pin in assets:
		try:
			known = [b["binary_sha256"] for b in asset_builds(pin) if b["binary_sha256"]]
		except SeedError:
			continue
		if binary_sha256 not in known:
			continue
		if pin.get("sha256") == record["seed_sha256"]:
			return None
		return (f"project seeded from {record['seed_sha256']} but the manifest "
				f"pins {tag or pin.get('file')} ({pin.get('sha256')}); "
				f"re-run seed apply")
	return None


# =====================================================================
# publish: the pinned seeds as a GitHub release (#2830)
#
# seed-manifest.json is the attestation: the bytes it pins passed the
# .text run scan at build and verify time. Publish re-checks every
# asset against its pin (hash, size, target, counts) before any gh
# call, so a rebuilt or swapped file cannot ride along; a refresh is a
# new dated release, never an overwrite of an existing asset.
# =====================================================================

def _default_manifest():
	beside = os.path.join(os.path.dirname(os.path.abspath(__file__)), MANIFEST_NAME)
	return beside if os.path.exists(beside) else None


def _run_gh(argv):
	done = subprocess.run(argv, capture_output=True, text=True)
	return done.returncode, done.stdout, done.stderr


def check_asset_against_pin(path, pin):
	"""One seed file against its manifest pin; returns (payload, sha256)."""
	payload = load_seed(path)
	with open(path, "rb") as fh:
		blob = fh.read()
	if len(blob) > SEED_SIZE_LIMIT:
		raise SeedError(f"{path} is over the {SEED_SIZE_LIMIT} byte cap")
	digest = hashlib.sha256(blob).hexdigest()
	if payload["target"] != pin["target"]:
		raise SeedError(
			f"{path}: seed target {payload['target']!r} != pin target {pin['target']!r}")
	if digest != pin["sha256"] or len(blob) != pin["bytes"]:
		raise SeedError(
			f"{path}: bytes do not match the manifest pin; rebuild the seed "
			"and update seed-manifest.json in review, then publish")
	if len(payload["functions"]) != pin["functions"] or \
			len(payload["ledger"]) != pin["ledger_lines"]:
		raise SeedError(f"{path}: function/ledger counts do not match the manifest pin")
	# The builds table rides along unverified at publish time only if
	# it parses: a malformed one must fail here, not at a contributor.
	asset_builds(pin)
	return payload, digest


def release_notes(pins):
	"""The release body: what the seeds are and how a contributor uses them."""
	lines = [
		"revtool seeds: Binary Ninja's function index (address + current name) and",
		"revtool's JSONL evidence ledger for each target binary. Conclusions only -",
		"no executable bytes and no decompiled text (`revtool.py seed verify` proves",
		"no 16-byte run of the binary's `.text` appears in a seed). A seed is keyed",
		"by its binary's SHA-256 and is useless without your own retail copy.",
		"",
		"| asset | target | functions | ledger lines | bytes | sha256 |",
		"| --- | --- | --- | --- | --- | --- |",
	]
	for pin in pins:
		lines.append(
			f"| {pin['file']} | {pin['target']} | {pin['functions']} | "
			f"{pin['ledger_lines']} | {pin['bytes']} | `{pin['sha256']}` |")
	lines += [
		"",
		"Use (with the repo checked out):",
		"",
		"    py -3 tools/re/revtool/revtool.py seed verify revtool-seed-client.xz",
		"    py -3 tools/re/revtool/revtool.py --binary SRO_Client.exe seed apply \\",
		"        revtool-seed-client.xz --rzdb SRO_Client.rzdb",
		"",
		"The repo pins these exact hashes in `tools/re/revtool/seed-manifest.json`;",
		"a download that differs is refused. The tutorial (#2823) walks the flow.",
	]
	return "\n".join(lines) + "\n"


# A seed release is a download shelf, never the repository's release:
# gh marks a new release Latest by default, which is how
# revtool-seed-2026-11-09 became the repo's Latest (#2993 follow-up).
SEED_CREATE_FLAGS = ["--latest=false"]


def publish_assets(manifest_path, seed_dir, tag, repo, run=_run_gh, dry_run=False):
	"""Verify the pinned seeds, then create (once) and fill the release.

	Returns the release URL. `run(argv)` -> (rc, stdout, stderr) is
	injected by the tests; nothing here calls gh before every asset
	matches its pin, and an asset already on the release is a refusal,
	never an overwrite.
	"""
	with open(manifest_path, encoding="utf-8") as fh:
		pins = json.load(fh)["assets"]
	if not pins:
		raise SeedError(f"{manifest_path}: no assets pinned")
	files = []
	for pin in pins:
		path = os.path.join(seed_dir, pin["file"])
		if not os.path.exists(path):
			raise SeedError(f"seed not found: {path} (build it first: seed build)")
		_, digest = check_asset_against_pin(path, pin)
		print(f"verified {pin['file']}  sha256 {digest}")
		files.append(path)
	base = ["gh", "release"]
	if dry_run:
		print(f"[dry-run] {' '.join(base + ['view', tag, '--repo', repo])}")
		print(f"[dry-run] {' '.join(base + ['create', tag, '--repo', repo, '--title', tag] + SEED_CREATE_FLAGS)}")
		print(f"[dry-run] {' '.join(base + ['upload', tag, '--repo', repo] + files)}")
		return f"https://github.com/{repo}/releases/tag/{tag}"
	rc, out, _ = run(base + ["view", tag, "--repo", repo, "--json", "assets"])
	if rc != 0:
		with tempfile.NamedTemporaryFile(
				"w", suffix=".md", delete=False, encoding="utf-8") as notes:
			notes.write(release_notes(pins))
			notes_path = notes.name
		try:
			rc, out, err = run(base + [
				"create", tag, "--repo", repo, "--title",
				f"revtool seed {tag.removeprefix('revtool-seed-')}",
				"--notes-file", notes_path] + SEED_CREATE_FLAGS)
		finally:
			os.remove(notes_path)
		if rc != 0:
			raise SeedError(f"gh release create {tag} failed: {err.strip()}")
	else:
		present = {a["name"] for a in json.loads(out)["assets"]}
		clash = present & {pin["file"] for pin in pins}
		if clash:
			raise SeedError(
				f"release {tag} already holds {sorted(clash)}; a refresh is a "
				"new dated tag, never an overwrite")
	rc, out, err = run(base + ["upload", tag, "--repo", repo] + files)
	if rc != 0:
		raise SeedError(f"gh release upload {tag} failed: {err.strip()}")
	url = f"https://github.com/{repo}/releases/tag/{tag}"
	print(f"published {url}")
	return url


def default_seed_tag(now=None):
	"""The release tag for a publish run today: revtool-seed-<UTC date>."""
	day = (now or datetime.datetime.now(datetime.timezone.utc)).date()
	return f"revtool-seed-{day.isoformat()}"


def cmd_seed_publish(args, con):
	manifest = args.manifest or _default_manifest()
	if manifest is None:
		raise SystemExit(
			f"error: no manifest: pass --manifest (no {MANIFEST_NAME} beside revtool)")
	seed_dir = args.seed_dir or os.path.join(DATA_DIR, "seed")
	tag = args.tag or default_seed_tag()
	try:
		publish_assets(manifest, seed_dir, tag, args.repo, dry_run=args.dry_run)
	except SeedError as exc:
		raise SystemExit(f"error: {exc}") from exc
	return 0
