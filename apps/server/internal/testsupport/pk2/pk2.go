/*
===========================================================================

pk2.go - read a v1.150 Joymax PK2 archive in place, for tests

The Go twin of scripts/core/sro_pk2.py and scripts/lib/pk2.mjs, with the
same rules. The directory is a chain of 2560-byte blocks of twenty
128-byte entries, Blowfish-encrypted (ECB, each 32-bit word byte-swapped
around the cipher); file payloads are stored plainly, so a file's bytes
are a range of the archive, read as they are. The walk keeps sro_pk2's
range, cycle and duplicate guards. Nothing here writes an archive.

Names are CP949 bytes. Only ASCII letters are case-folded, the
convention of every JMX reader here (FoldASCII).

Tests that check the port against the shipped tables read them from
here (clientdata), not from an extracted copy of the archive.

===========================================================================
*/
package pk2

import (
	"bytes"
	"encoding/binary"
	"fmt"
	"io"
	"os"
	"strings"

	"golang.org/x/crypto/blowfish" //nolint:staticcheck // SA1019: the retail PK2 directory format is Blowfish ECB, read as the client wrote it; not a security choice.
	"golang.org/x/text/encoding/korean"
)

const (
	signature = "JoyMax File Manager!\n"
	// The directory key as the v1.150 client derives it (sro_pk2.DIRECTORY_KEY).
	directoryKey     = "\x32\xce\xdd\x7c\xbc\xa8"
	rootBlock        = 256
	blockBytes       = 2560
	entryBytes       = 128
	entriesPerBlock  = 20
	nameBytes        = 81
	entryExtentStart = 106
	entrySizeStart   = entryExtentStart + 8
	entryChainStart  = entrySizeStart + 4
	cipherBlock      = 8
	wordBytes        = 4

	entryEmpty  = 0
	entryFolder = 1
	entryFile   = 2
)

// Entry is one file: its archive path (original case) and its extent.
type Entry struct {
	Path   string
	Offset uint64
	Size   uint32
}

// Archive is an archive open for reading, its directory walked.
type Archive struct {
	file  *os.File
	size  int64
	order []string
	files map[string]Entry
}

type walk struct {
	archive *Archive
	cipher  *blowfish.Cipher
	seen    map[uint64]bool
}

/*
================
FoldASCII

Lowercase ASCII letters only, leaving every other character.
================
*/
func FoldASCII(name string) string {
	return strings.Map(func(r rune) rune {
		if r >= 'A' && r <= 'Z' {
			return r + ('a' - 'A')
		}
		return r
	}, name)
}

/*
================
Open

Opens the archive at path and walks its directory. Close releases it.
================
*/
func Open(path string) (*Archive, error) {
	file, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	info, err := file.Stat()
	if err != nil {
		file.Close()
		return nil, err
	}
	archive := &Archive{file: file, size: info.Size(), files: map[string]Entry{}}
	if err := archive.readDirectory(); err != nil {
		file.Close()
		return nil, fmt.Errorf("%s: %w", path, err)
	}
	return archive, nil
}

// Close releases the archive's file.
func (a *Archive) Close() error {
	return a.file.Close()
}

// Entries are every file entry, in sro_pk2's directory order.
func (a *Archive) Entries() []Entry {
	entries := make([]Entry, 0, len(a.order))
	for _, key := range a.order {
		entries = append(entries, a.files[key])
	}
	return entries
}

/*
================
Read

The stored bytes of the file at path (ASCII case folded), or an error
wrapping os.ErrNotExist.
================
*/
func (a *Archive) Read(path string) ([]byte, error) {
	entry, ok := a.files[FoldASCII(path)]
	if !ok {
		return nil, fmt.Errorf("%s: not in %s: %w", path, a.file.Name(), os.ErrNotExist)
	}
	return a.readRange(int64(entry.Offset), int(entry.Size))
}

func (a *Archive) readRange(offset int64, length int) ([]byte, error) {
	data := make([]byte, length)
	if _, err := a.file.ReadAt(data, offset); err != nil && !(err == io.EOF && length == 0) {
		return nil, err
	}
	return data, nil
}

/*
================
readDirectory
================
*/
func (a *Archive) readDirectory() error {
	head, err := a.readRange(0, len(signature))
	if err != nil || string(head) != signature {
		return fmt.Errorf("invalid PK2 signature")
	}
	cipher, err := blowfish.NewCipher([]byte(directoryKey))
	if err != nil {
		return err
	}
	w := &walk{archive: a, cipher: cipher, seen: map[uint64]bool{}}
	return w.folder(rootBlock, "")
}

/*
================
walk.folder

A folder's chain of directory blocks, from its first.
================
*/
func (w *walk) folder(offset uint64, prefix string) error {
	for offset != 0 {
		next, err := w.block(offset, prefix)
		if err != nil {
			return err
		}
		offset = next
	}
	return nil
}

/*
================
walk.block

One directory block's entries, each subfolder walked where its entry
stands (sro_pk2's order). Returns the folder's next block, 0 at its end.
================
*/
func (w *walk) block(offset uint64, prefix string) (uint64, error) {
	if w.seen[offset] || offset < rootBlock || offset > uint64(w.archive.size-blockBytes) {
		return 0, fmt.Errorf("invalid or cyclic directory block %d", offset)
	}
	w.seen[offset] = true
	stored, err := w.archive.readRange(int64(offset), blockBytes)
	if err != nil {
		return 0, err
	}
	block := decryptBlock(w.cipher, stored)
	for index := 0; index < entriesPerBlock; index++ {
		if err := w.entry(block[index*entryBytes:(index+1)*entryBytes], prefix); err != nil {
			return 0, err
		}
	}
	return binary.LittleEndian.Uint64(block[(entriesPerBlock-1)*entryBytes+entryChainStart:]), nil
}

/*
================
walk.entry
================
*/
func (w *walk) entry(row []byte, prefix string) error {
	name, err := entryName(row)
	if err != nil || name == "" {
		return err
	}
	start := binary.LittleEndian.Uint64(row[entryExtentStart:])
	if row[0] == entryFolder {
		return w.folder(start, prefix+name+"/")
	}
	entry := Entry{Path: prefix + name, Offset: start, Size: binary.LittleEndian.Uint32(row[entrySizeStart:])}
	key := FoldASCII(entry.Path)
	if _, taken := w.archive.files[key]; taken || entry.Offset+uint64(entry.Size) > uint64(w.archive.size) {
		return fmt.Errorf("invalid or duplicate archive file %s", entry.Path)
	}
	w.archive.files[key] = entry
	w.archive.order = append(w.archive.order, key)
	return nil
}

/*
================
entryName

One entry's name, or "" for an empty entry or a "." / ".." link.
================
*/
func entryName(row []byte) (string, error) {
	kind := row[0]
	if kind != entryEmpty && kind != entryFolder && kind != entryFile {
		return "", fmt.Errorf("invalid entry type %d", kind)
	}
	raw := row[1 : 1+nameBytes]
	if end := bytes.IndexByte(raw, 0); end >= 0 {
		raw = raw[:end]
	}
	if kind == entryEmpty || string(raw) == "." || string(raw) == ".." {
		return "", nil
	}
	decoded, err := korean.EUCKR.NewDecoder().Bytes(raw)
	name := string(decoded)
	if err != nil || name == "" || strings.ContainsAny(name, `/\`) {
		return "", fmt.Errorf("invalid archive filename %q", raw)
	}
	return name, nil
}

/*
================
decryptBlock

A stored directory block in its plain form. The archive swaps the bytes
of every 32-bit word around the cipher, which reads big-endian words.
================
*/
func decryptBlock(cipher *blowfish.Cipher, stored []byte) []byte {
	plain := make([]byte, len(stored))
	swapped := make([]byte, cipherBlock)
	for offset := 0; offset < len(stored); offset += cipherBlock {
		swapWords(swapped, stored[offset:offset+cipherBlock])
		cipher.Decrypt(swapped, swapped)
		swapWords(plain[offset:offset+cipherBlock], swapped)
	}
	return plain
}

/*
================
swapWords

dst holds src with the bytes of each 32-bit word reversed.
================
*/
func swapWords(dst, src []byte) {
	for word := 0; word < len(src); word += wordBytes {
		binary.BigEndian.PutUint32(dst[word:], binary.LittleEndian.Uint32(src[word:]))
	}
}
