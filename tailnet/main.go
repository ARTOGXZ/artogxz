// aeva-tailnet: Tailscale running from the drive, for Aeva's phone access.
//
// It joins the user's tailnet as its own device (tsnet: no install, no admin rights, no
// system service), serves http://<its Tailscale IP> (always) and https://<name>.<tailnet>.ts.net
// with Tailscale's certificate (when MagicDNS and HTTPS are on in the tailnet), and passes
// each request on to Aeva's phone server on 127.0.0.1. Plain HTTP is only reachable inside
// the tailnet, where WireGuard already encrypts it; HTTPS adds the phone microphone (browsers
// allow it only on secure pages).
//
// Everything secret is kept in one file on the drive, encrypted with a key Aeva derives
// from the vault (AES-256-GCM): the device's Tailscale state (its keys) and the HTTPS
// certificate. The key arrives on standard input (never on the command line or in the
// environment, where other programs could see it). Tailscale's own working folder is a
// temporary folder on this computer, removed when the program stops. Log uploading to
// Tailscale is left out of the build (ts_omit_logtail).
//
// Aeva talks to it over standard input and output:
//
//	in:  the first line is the key (64 hex characters); when input closes, it stops.
//	out: one JSON object per line: {"event":"status", ...} or {"event":"error", ...}.
package main

import (
	"bufio"
	"context"
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"log"
	"net/http"
	"net/http/httputil"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"tailscale.com/ipn"
	"tailscale.com/tsnet"
)

var magic = []byte("ATN1")
var aad = []byte("aeva tailnet state v1")

// The encrypted file: the Tailscale state and the certificate files.
type blob struct {
	State map[string][]byte `json:"state"`
	Certs map[string][]byte `json:"certs"`
}

type vaultStore struct {
	mu   sync.Mutex
	path string
	aead cipher.AEAD
	data blob
}

func newStore(path string, key []byte) (*vaultStore, error) {
	block, err := aes.NewCipher(key)
	if err != nil {
		return nil, err
	}
	aead, err := cipher.NewGCM(block)
	if err != nil {
		return nil, err
	}
	s := &vaultStore{path: path, aead: aead, data: blob{State: map[string][]byte{}, Certs: map[string][]byte{}}}
	raw, err := os.ReadFile(path)
	if errors.Is(err, os.ErrNotExist) {
		return s, nil
	}
	if err != nil {
		return nil, err
	}
	if len(raw) < len(magic)+aead.NonceSize()+aead.Overhead() || string(raw[:len(magic)]) != string(magic) {
		return nil, errors.New("the saved Tailscale state is not in Aeva's format")
	}
	nonce := raw[len(magic) : len(magic)+aead.NonceSize()]
	plain, err := aead.Open(nil, nonce, raw[len(magic)+aead.NonceSize():], aad)
	if err != nil {
		return nil, errors.New("the saved Tailscale state can't be opened with this vault")
	}
	if err := json.Unmarshal(plain, &s.data); err != nil {
		return nil, err
	}
	if s.data.State == nil {
		s.data.State = map[string][]byte{}
	}
	if s.data.Certs == nil {
		s.data.Certs = map[string][]byte{}
	}
	return s, nil
}

// save writes the whole file again, atomically. Callers hold mu.
func (s *vaultStore) save() error {
	plain, err := json.Marshal(s.data)
	if err != nil {
		return err
	}
	nonce := make([]byte, s.aead.NonceSize())
	if _, err := rand.Read(nonce); err != nil {
		return err
	}
	out := append(append(append([]byte{}, magic...), nonce...), s.aead.Seal(nil, nonce, plain, aad)...)
	tmp := s.path + ".tmp"
	if err := os.WriteFile(tmp, out, 0600); err != nil {
		return err
	}
	return os.Rename(tmp, s.path)
}

func (s *vaultStore) ReadState(id ipn.StateKey) ([]byte, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	v, ok := s.data.State[string(id)]
	if !ok {
		return nil, ipn.ErrStateNotExist
	}
	return append([]byte{}, v...), nil
}

func (s *vaultStore) WriteState(id ipn.StateKey, bs []byte) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if bs == nil {
		delete(s.data.State, string(id))
	} else {
		s.data.State[string(id)] = append([]byte{}, bs...)
	}
	return s.save()
}

// The certificate files tsnet keeps in <work>/certs: copied in before it starts, and
// saved back (encrypted) when they change.
func (s *vaultStore) restoreCerts(dir string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if err := os.MkdirAll(dir, 0700); err != nil {
		return err
	}
	for name, b := range s.data.Certs {
		if name != filepath.Base(name) || strings.HasPrefix(name, ".") {
			continue
		}
		if err := os.WriteFile(filepath.Join(dir, name), b, 0600); err != nil {
			return err
		}
	}
	return nil
}

func (s *vaultStore) keepCerts(dir string) error {
	entries, err := os.ReadDir(dir)
	if err != nil {
		return nil // no certificates yet
	}
	found := map[string][]byte{}
	for _, e := range entries {
		if e.IsDir() || strings.HasSuffix(e.Name(), ".tmp") {
			continue
		}
		b, err := os.ReadFile(filepath.Join(dir, e.Name()))
		if err == nil {
			found[e.Name()] = b
		}
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	same := len(found) == len(s.data.Certs)
	for k, v := range found {
		if string(s.data.Certs[k]) != string(v) {
			same = false
		}
	}
	if same {
		return nil
	}
	s.data.Certs = found
	return s.save()
}

var outMu sync.Mutex

func emit(v map[string]any) {
	outMu.Lock()
	defer outMu.Unlock()
	b, _ := json.Marshal(v)
	fmt.Println(string(b))
}

func fail(msg string) {
	emit(map[string]any{"event": "error", "message": msg})
	os.Exit(1)
}

func main() {
	statePath := flag.String("state", "", "the encrypted state file (on the drive)")
	name := flag.String("name", "aeva", "this device's name in the tailnet")
	target := flag.String("to", "http://127.0.0.1:8765", "Aeva's phone server")
	control := flag.String("control", "", "control server (tests only)")
	flag.Parse()
	log.SetOutput(io.Discard)

	u, err := url.Parse(*target)
	if err != nil || u.Scheme != "http" || (u.Hostname() != "127.0.0.1" && u.Hostname() != "localhost") {
		fail("the target must be Aeva on this computer (http://127.0.0.1:port)")
	}
	in := bufio.NewReader(os.Stdin)
	line, err := in.ReadString('\n')
	if err != nil {
		fail("no key given")
	}
	key, err := hex.DecodeString(strings.TrimSpace(line))
	if err != nil || len(key) != 32 {
		fail("the key must be 32 bytes")
	}
	store, err := newStore(*statePath, key)
	for i := range key {
		key[i] = 0
	}
	if err != nil {
		fail(err.Error())
	}

	work, err := os.MkdirTemp("", "aeva-tailnet-")
	if err != nil {
		fail(err.Error())
	}
	certs := filepath.Join(work, "certs")
	cleanup := func() {
		_ = store.keepCerts(certs)
		_ = os.RemoveAll(work)
	}
	if err := store.restoreCerts(certs); err != nil {
		cleanup()
		fail(err.Error())
	}

	srv := &tsnet.Server{Dir: work, Hostname: *name, Store: store, Logf: func(string, ...any) {}, UserLogf: func(string, ...any) {}}
	if *control != "" {
		srv.ControlURL = *control
	}
	if err := srv.Start(); err != nil {
		cleanup()
		fail(err.Error())
	}
	proxy := &httputil.ReverseProxy{
		Rewrite: func(r *httputil.ProxyRequest) {
			r.SetURL(u)
			r.Out.Host = r.In.Host // Aeva checks that the name is its own
		},
		FlushInterval: -1, // answers stream as they are written
	}
	// Plain HTTP on the device's Tailscale address, so it works without any tailnet setting.
	go func() {
		if ln, err := srv.Listen("tcp", ":80"); err == nil {
			_ = http.Serve(ln, proxy)
		}
	}()
	// HTTPS starts once the device is signed in (ListenTLS waits for that). If MagicDNS or
	// HTTPS certificates are off in the tailnet, say so and try again every 20 s.
	var problemMu sync.Mutex
	problem := ""
	setProblem := func(p string) { problemMu.Lock(); problem = p; problemMu.Unlock() }
	go func() {
		for {
			ln, err := srv.ListenTLS("tcp", ":443")
			if err == nil {
				setProblem("")
				_ = http.Serve(ln, proxy)
				return
			}
			msg := err.Error()
			switch {
			case strings.Contains(msg, "MagicDNS"):
				msg = "magicdns-off"
			case strings.Contains(msg, "enable HTTPS"):
				msg = "https-off"
			}
			setProblem(msg)
			time.Sleep(20 * time.Second)
		}
	}()

	// Stop when Aeva closes our input (it quit, or turned this off).
	done := make(chan struct{})
	go func() { _, _ = io.Copy(io.Discard, in); close(done) }()

	lc, err := srv.LocalClient()
	if err != nil {
		srv.Close()
		cleanup()
		fail(err.Error())
	}
	last := ""
	tick := time.NewTicker(2 * time.Second)
	saveCerts := time.NewTicker(time.Minute)
	defer tick.Stop()
	defer saveCerts.Stop()
	for {
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		st, err := lc.StatusWithoutPeers(ctx)
		cancel()
		if err == nil {
			ev := map[string]any{"event": "status", "state": st.BackendState, "authURL": st.AuthURL}
			if st.Self != nil {
				ev["name"] = strings.TrimSuffix(st.Self.DNSName, ".")
			}
			for _, ip := range st.TailscaleIPs {
				if ip.Is4() {
					ev["ip"] = ip.String()
					break
				}
			}
			ev["https"] = len(srv.CertDomains()) > 0
			problemMu.Lock()
			if problem != "" {
				ev["problem"] = problem
			}
			problemMu.Unlock()
			b, _ := json.Marshal(ev)
			if string(b) != last {
				last = string(b)
				emit(ev)
			}
		}
		select {
		case <-done:
			srv.Close()
			cleanup()
			return
		case <-saveCerts.C:
			_ = store.keepCerts(certs)
		case <-tick.C:
		}
	}
}
