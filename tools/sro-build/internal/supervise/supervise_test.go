/*
===========================================================================

supervise_test.go - a worker and its grandchild are gone at the deadline

===========================================================================
*/
package supervise

import (
	"errors"
	"net"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strconv"
	"testing"
	"time"
)

// TestMain doubles as the worker: SUPERVISE_ROLE=parent starts a
// grandchild and sleeps; =child sleeps and writes its pid first.
func TestMain(m *testing.M) {
	switch os.Getenv("SUPERVISE_ROLE") {
	case "parent":
		child := exec.Command(os.Args[0])
		child.Env = append(os.Environ(), "SUPERVISE_ROLE=child")
		child.Start()
		time.Sleep(60 * time.Second)
		os.Exit(0)
	case "child":
		os.WriteFile(os.Getenv("SUPERVISE_PIDFILE"), []byte(strconv.Itoa(os.Getpid())), 0o644)
		time.Sleep(60 * time.Second)
		os.Exit(0)
	}
	os.Exit(m.Run())
}

/*
================
TestDeadlineKillsTheWholeTree
================
*/
func TestDeadlineKillsTheWholeTree(t *testing.T) {
	pidfile := filepath.Join(t.TempDir(), "child.pid")
	cmd := exec.Command(os.Args[0])
	cmd.Env = append(os.Environ(), "SUPERVISE_ROLE=parent", "SUPERVISE_PIDFILE="+pidfile)
	const deadline = 2 * time.Second
	result := Run(cmd, deadline)
	if !errors.Is(result.Err, ErrDeadline) {
		t.Fatalf("err = %v, want the deadline", result.Err)
	}
	if result.Took < deadline || result.Took > deadline+time.Second {
		t.Fatalf("took %v, want about %v", result.Took, deadline)
	}
	raw, err := os.ReadFile(pidfile)
	if err != nil {
		t.Fatalf("the grandchild never started: %v", err)
	}
	pid, _ := strconv.Atoi(string(raw))
	time.Sleep(200 * time.Millisecond)
	if alive(pid) {
		t.Fatalf("grandchild %d survived the deadline", pid)
	}
}

/*
================
TestUnixSocketRoundTrip

The daemon's IPC is a Unix-domain socket on every OS (Windows 10 1803+
has AF_UNIX), so no OS-specific pipe library is needed.
================
*/
func TestUnixSocketRoundTrip(t *testing.T) {
	path := filepath.Join(t.TempDir(), "sro-build.sock")
	listener, err := net.Listen("unix", path)
	if err != nil {
		t.Fatalf("listen on %s (%s): %v", path, runtime.GOOS, err)
	}
	defer listener.Close()
	go func() {
		conn, err := listener.Accept()
		if err != nil {
			return
		}
		buf := make([]byte, 16)
		n, _ := conn.Read(buf)
		conn.Write(buf[:n])
		conn.Close()
	}()
	start := time.Now()
	conn, err := net.Dial("unix", path)
	if err != nil {
		t.Fatal(err)
	}
	conn.Write([]byte("ping"))
	buf := make([]byte, 16)
	n, _ := conn.Read(buf)
	conn.Close()
	if string(buf[:n]) != "ping" {
		t.Fatalf("echo = %q", buf[:n])
	}
	t.Logf("unix socket round trip on %s: %v", runtime.GOOS, time.Since(start))
}
