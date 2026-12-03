/*
===========================================================================

pk2_test.go - the Go PK2 reader reads what sro_pk2.py reads

Archives written here with the client's directory cipher hold the walk
to sro_pk2's rules: nested folders, CP949 names, ASCII-only folding, a
"." link, and the cycle, duplicate and signature guards. The original
archives are read through clientdata (clientdata_test.go).

===========================================================================
*/
package pk2

import (
	"encoding/binary"
	"errors"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"

	"golang.org/x/crypto/blowfish" //nolint:staticcheck // SA1019: the retail PK2 directory format is Blowfish ECB, read as the client wrote it; not a security choice.
)

// "텍스쳐" and "검.ddj" in CP949.
const (
	koreanFolder = "\xc5\xd8\xbd\xba\xc3\xc4"
	koreanFile   = "\xb0\xcb\x2e\x64\x64\x6a"
)

type row struct {
	kind  byte
	name  string
	start uint64
	size  uint32
}

/*
================
archiveBuilder

A PK2 writer for tests: one directory block per folder. A folder row's
start is its block; a file row's is its offset among the payloads.
================
*/
type archiveBuilder struct {
	blocks   map[uint64][]row
	chains   map[uint64]uint64
	payloads []byte
	next     uint64
}

func newBuilder() *archiveBuilder {
	return &archiveBuilder{blocks: map[uint64][]row{}, chains: map[uint64]uint64{}, next: rootBlock}
}

func (b *archiveBuilder) folder() uint64 {
	offset := b.next
	b.next += blockBytes
	b.blocks[offset] = nil
	return offset
}

func (b *archiveBuilder) payload(data string) (uint64, uint32) {
	start := uint64(len(b.payloads))
	b.payloads = append(b.payloads, data...)
	return start, uint32(len(data))
}

/*
================
archiveBuilder.write

The archive written into a temp folder; returns its path.
================
*/
func (b *archiveBuilder) write(t *testing.T) string {
	t.Helper()
	cipher, err := blowfish.NewCipher([]byte(directoryKey))
	if err != nil {
		t.Fatal(err)
	}
	data := make([]byte, rootBlock, b.next)
	copy(data, signature)
	for offset := uint64(rootBlock); offset < b.next; offset += blockBytes {
		data = append(data, encryptBlock(cipher, b.plain(offset))...)
	}
	data = append(data, b.payloads...)
	path := filepath.Join(t.TempDir(), "Test.pk2")
	if err := os.WriteFile(path, data, 0o600); err != nil {
		t.Fatal(err)
	}
	return path
}

func (b *archiveBuilder) plain(offset uint64) []byte {
	block := make([]byte, blockBytes)
	for index, entry := range b.blocks[offset] {
		at := block[index*entryBytes:]
		at[0] = entry.kind
		copy(at[1:], entry.name)
		start := entry.start
		if entry.kind == entryFile {
			start += b.next
		}
		binary.LittleEndian.PutUint64(at[entryExtentStart:], start)
		binary.LittleEndian.PutUint32(at[entrySizeStart:], entry.size)
	}
	binary.LittleEndian.PutUint64(block[(entriesPerBlock-1)*entryBytes+entryChainStart:], b.chains[offset])
	return block
}

func encryptBlock(cipher *blowfish.Cipher, plain []byte) []byte {
	stored := make([]byte, len(plain))
	swapped := make([]byte, cipherBlock)
	for offset := 0; offset < len(plain); offset += cipherBlock {
		swapWords(swapped, plain[offset:offset+cipherBlock])
		cipher.Encrypt(swapped, swapped)
		swapWords(stored[offset:offset+cipherBlock], swapped)
	}
	return stored
}

/*
================
sampleArchive

root: Readme.TXT, 텍스쳐/검.ddj (with a "." link), nested/deep.bin.
================
*/
func sampleArchive(t *testing.T) string {
	b := newBuilder()
	root, korean, nested := b.folder(), b.folder(), b.folder()
	readme, readmeSize := b.payload("hello")
	sword, swordSize := b.payload("\x01\x02\x03")
	deep, deepSize := b.payload("deep bytes")
	b.blocks[root] = []row{
		{entryFile, "Readme.TXT", readme, readmeSize},
		{entryFolder, koreanFolder, korean, 0},
		{entryFolder, "nested", nested, 0},
	}
	b.blocks[korean] = []row{{entryFolder, ".", korean, 0}, {entryFile, koreanFile, sword, swordSize}}
	b.blocks[nested] = []row{{entryFile, "deep.bin", deep, deepSize}}
	return b.write(t)
}

func openOrFail(t *testing.T, path string) *Archive {
	t.Helper()
	archive, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { archive.Close() })
	return archive
}

func TestNestedFoldersReadInDirectoryOrder(t *testing.T) {
	archive := openOrFail(t, sampleArchive(t))
	var paths []string
	for _, entry := range archive.Entries() {
		paths = append(paths, entry.Path)
	}
	if want := []string{"Readme.TXT", "텍스쳐/검.ddj", "nested/deep.bin"}; !reflect.DeepEqual(paths, want) {
		t.Fatalf("paths = %q, want %q", paths, want)
	}
	for path, want := range map[string]string{"README.txt": "hello", "텍스쳐/검.DDJ": "\x01\x02\x03", "Nested/Deep.bin": "deep bytes"} {
		got, err := archive.Read(path)
		if err != nil || string(got) != want {
			t.Fatalf("Read(%q) = %q, %v; want %q", path, got, err, want)
		}
	}
}

func TestAMissingFileIsNotExist(t *testing.T) {
	archive := openOrFail(t, sampleArchive(t))
	if _, err := archive.Read("gone.txt"); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("Read(gone.txt) error = %v, want os.ErrNotExist", err)
	}
}

func TestOnlyASCIILettersFold(t *testing.T) {
	if got := FoldASCII("Dunhuang/돈황.OGG"); got != "dunhuang/돈황.ogg" {
		t.Fatalf("FoldASCII = %q", got)
	}
}

func TestRefusals(t *testing.T) {
	duplicate := newBuilder()
	root := duplicate.folder()
	first, firstSize := duplicate.payload("a")
	second, secondSize := duplicate.payload("b")
	duplicate.blocks[root] = []row{{entryFile, "Same.txt", first, firstSize}, {entryFile, "same.TXT", second, secondSize}}
	cyclic := newBuilder()
	loop := cyclic.folder()
	cyclic.blocks[loop] = []row{{entryFile, "x", 0, 0}}
	cyclic.chains[loop] = loop
	other := filepath.Join(t.TempDir(), "Other.pk2")
	if err := os.WriteFile(other, make([]byte, 4096), 0o600); err != nil {
		t.Fatal(err)
	}
	for want, path := range map[string]string{"duplicate": duplicate.write(t), "cyclic": cyclic.write(t), "signature": other} {
		if _, err := Open(path); err == nil || !strings.Contains(err.Error(), want) {
			t.Errorf("Open(%s archive) error = %v, want %q", want, err, want)
		}
	}
}
