package main

import (
	"bytes"
	"os"
	"path/filepath"
	"testing"

	"tailscale.com/ipn"
)

func key(b byte) []byte { return bytes.Repeat([]byte{b}, 32) }

func TestStoreRoundTripAndEncryption(t *testing.T) {
	dir := t.TempDir()
	p := filepath.Join(dir, "tailnet.enc")
	s, err := newStore(p, key(1))
	if err != nil {
		t.Fatal(err)
	}
	if _, err := s.ReadState("_machinekey"); err != ipn.ErrStateNotExist {
		t.Fatalf("empty store: %v", err)
	}
	if err := s.WriteState("_machinekey", []byte("privkey:SECRET-MACHINE-KEY")); err != nil {
		t.Fatal(err)
	}
	raw, _ := os.ReadFile(p)
	if bytes.Contains(raw, []byte("SECRET")) || bytes.Contains(raw, []byte("machinekey")) {
		t.Fatal("state is readable on disk")
	}
	if !bytes.HasPrefix(raw, []byte("ATN1")) {
		t.Fatal("missing format marker")
	}
	again, err := newStore(p, key(1))
	if err != nil {
		t.Fatal(err)
	}
	v, err := again.ReadState("_machinekey")
	if err != nil || string(v) != "privkey:SECRET-MACHINE-KEY" {
		t.Fatalf("read back %q %v", v, err)
	}
	if _, err := newStore(p, key(2)); err == nil {
		t.Fatal("opened with the wrong key")
	}
	if err := again.WriteState("_machinekey", nil); err != nil {
		t.Fatal(err)
	}
	if _, err := again.ReadState("_machinekey"); err != ipn.ErrStateNotExist {
		t.Fatal("not deleted")
	}
}

func TestCertsTravelEncrypted(t *testing.T) {
	dir := t.TempDir()
	p := filepath.Join(dir, "tailnet.enc")
	s, _ := newStore(p, key(3))
	certs := filepath.Join(dir, "work1", "certs")
	os.MkdirAll(certs, 0700)
	os.WriteFile(filepath.Join(certs, "aeva.tail1.ts.net.key"), []byte("-----BEGIN EC PRIVATE KEY----- CERTKEY"), 0600)
	os.WriteFile(filepath.Join(certs, "aeva.tail1.ts.net.crt"), []byte("CERT"), 0644)
	if err := s.keepCerts(certs); err != nil {
		t.Fatal(err)
	}
	raw, _ := os.ReadFile(p)
	if bytes.Contains(raw, []byte("CERTKEY")) {
		t.Fatal("certificate key readable on disk")
	}
	// Another computer: a fresh work folder gets the same files back.
	s2, err := newStore(p, key(3))
	if err != nil {
		t.Fatal(err)
	}
	other := filepath.Join(dir, "work2", "certs")
	if err := s2.restoreCerts(other); err != nil {
		t.Fatal(err)
	}
	b, err := os.ReadFile(filepath.Join(other, "aeva.tail1.ts.net.key"))
	if err != nil || !bytes.Contains(b, []byte("CERTKEY")) {
		t.Fatalf("not restored: %v", err)
	}
	// Names that could escape the folder are ignored.
	s2.data.Certs["../evil"] = []byte("x")
	if err := s2.restoreCerts(filepath.Join(dir, "work3", "certs")); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(filepath.Join(dir, "work3", "evil")); err == nil {
		t.Fatal("wrote outside the folder")
	}
}
