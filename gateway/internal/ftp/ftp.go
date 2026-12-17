// The FTP server a camera uploads a card window to, so the bytes land in our store and not on a third party's.
// Only what a camera does — log in, change directory, send a file. Nothing here ever hands a file back.
package ftp

import (
	"bufio"
	"context"
	"crypto/subtle"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net"
	"path"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/assettrackhq/fleetsight/gateway/internal/admit"
)

// DefaultIdle closes a session that has said nothing. A camera uploading holds the control
// socket open and silent for the length of the transfer, so this is generous.
const DefaultIdle = 30 * time.Minute

// DefaultMaxBytes bounds one file. Twenty minutes of main stream is around 600 MB, which is
// the largest window the platform will ask for; the rest is room for a higher bitrate.
const DefaultMaxBytes = 1 << 30

const (
	// dataWait is how long a passive listener waits for the camera to dial it.
	dataWait = 60 * time.Second
	// dataIdle ends a transfer that stopped moving. It is per read, not per file: a long
	// window over a slow uplink keeps going as long as bytes keep coming.
	dataIdle = 2 * time.Minute
	// replyWait is how long one reply may take to reach a camera that stopped reading.
	replyWait = 30 * time.Second
	// lineMax is longer than any path a camera sends and short of a line worth reading.
	lineMax = 4 << 10
)

// Upload is one file arriving. Dir is the directory the camera changed into before
// sending, which is how a file is tied back to the request that asked for it: the
// platform puts the request id in the path of its 0x9206.
type Upload struct {
	Dir  string
	Name string
	Size int64
	At   time.Time
}

// Options is everything the receiver needs. Store and Stored are the seams: this
// package speaks FTP and nothing else — where bytes go and what they mean is the caller's.
type Options struct {
	Addr string
	// User and Pass are what the camera is told in 0x9206. Empty means any login is
	// accepted, which is a laptop convenience and a warning at boot in production.
	User, Pass string
	// PublicIP is the address PASV hands back. Behind NAT it is not the address the
	// listener is bound to; empty means the connection's own local address is used.
	PublicIP string
	// PassivePorts is the inclusive range passive listeners are opened in. Zero means the
	// operating system picks, which only works when nothing is between us and the camera.
	PassiveFrom, PassiveTo int
	// Stored is called when a file has arrived whole. A cut or refused transfer reports
	// nothing: the platform hears about it from the pull's own timeout.
	Stored func(u Upload)
	// Sink is where the bytes go. The reader is consumed once, streaming, because a
	// window off a card does not fit in memory twice.
	Store func(u Upload, r io.Reader) (int64, error)
	// MaxConns and MaxConnsPerIP cap the control sockets open at once, in total and from
	// one remote address; zero is no cap. PreAuthTimeout is how long a control socket may
	// stay open before it logs in.
	MaxConns       int
	MaxConnsPerIP  int
	PreAuthTimeout time.Duration
	// Idle closes a control socket that has said nothing for that long; zero is DefaultIdle.
	// MaxBytes is the largest file one transfer may carry; zero is DefaultMaxBytes.
	Idle     time.Duration
	MaxBytes int64
}

type Server struct {
	opts Options
	ln   net.Listener
	gate *admit.Gate

	mu       sync.Mutex
	nextPort int
	closed   bool
	// sessions is every control connection being served; wg is the same set as a count.
	// Both change only while mu is held and closed is false, so Shutdown's Wait never
	// races an Add.
	sessions map[net.Conn]struct{}
	wg       sync.WaitGroup
}

func New(o Options) *Server {
	if o.Idle <= 0 {
		o.Idle = DefaultIdle
	}
	if o.MaxBytes <= 0 {
		o.MaxBytes = DefaultMaxBytes
	}
	return &Server{opts: o, nextPort: o.PassiveFrom, gate: admit.NewGate(o.PreAuthTimeout, o.MaxConns, o.MaxConnsPerIP, time.Now)}
}

func (s *Server) ListenAndServe() error {
	ln, err := admit.Listen(s.opts.Addr)
	if err != nil {
		return err
	}
	return s.Serve(ln)
}

func (s *Server) Serve(ln net.Listener) error {
	ln = s.gate.Wrap(ln)
	s.mu.Lock()
	if s.closed {
		s.mu.Unlock()
		return ln.Close()
	}
	s.ln = ln
	s.mu.Unlock()
	for {
		conn, err := ln.Accept()
		if err != nil {
			s.mu.Lock()
			closed := s.closed
			s.mu.Unlock()
			if closed {
				return nil
			}
			return err
		}
		s.mu.Lock()
		if s.closed {
			s.mu.Unlock()
			_ = conn.Close()
			return nil
		}
		if s.sessions == nil {
			s.sessions = make(map[net.Conn]struct{})
		}
		s.sessions[conn] = struct{}{}
		s.wg.Add(1)
		s.mu.Unlock()
		go s.serve(conn)
	}
}

func (s *Server) Close() error {
	s.gate.Begin()
	s.mu.Lock()
	defer s.mu.Unlock()
	s.closed = true
	if s.ln == nil {
		return nil
	}
	return s.ln.Close()
}

// Shutdown closes the listener and waits for the sessions in progress until ctx is done,
// then closes their connections and returns ctx's error without waiting further: a session
// parked on a data connection leaves by its own deadline (dataWait, dataIdle), not by
// this close. A transfer cut that way is a partial upload like any other.
func (s *Server) Shutdown(ctx context.Context) error {
	err := s.Close()
	done := make(chan struct{})
	go func() {
		s.wg.Wait()
		close(done)
	}()
	select {
	case <-done:
		return err
	case <-ctx.Done():
	}
	s.mu.Lock()
	for conn := range s.sessions {
		_ = conn.Close()
	}
	s.mu.Unlock()
	return ctx.Err()
}

// session is one camera's control connection.
type session struct {
	srv  *Server
	conn net.Conn
	w    *bufio.Writer
	r    *bufio.Reader

	user   string
	authed bool
	dir    string
	// data is the passive listener waiting for the camera to dial in. One at a time:
	// the standard allows exactly one data connection per session.
	data net.Listener
}

func (s *Server) serve(conn net.Conn) {
	defer func() {
		s.mu.Lock()
		delete(s.sessions, conn)
		s.mu.Unlock()
		s.wg.Done()
	}()
	c := &session{
		srv:  s,
		conn: conn,
		w:    bufio.NewWriter(conn),
		r:    bufio.NewReaderSize(conn, lineMax),
		dir:  "/",
	}
	defer c.close()
	c.reply(220, "FleetSight ready")

	for {
		_ = conn.SetReadDeadline(time.Now().Add(c.srv.opts.Idle))
		// ReadSlice and not ReadString: the buffer is lineMax, and a line that does not fit
		// in it ends the session instead of growing until the process runs out of memory.
		line, err := c.r.ReadSlice('\n')
		if errors.Is(err, bufio.ErrBufferFull) {
			c.reply(500, "line too long")
			return
		}
		if err != nil {
			return
		}
		verb, arg := split(strings.TrimRight(string(line), "\r\n"))
		if !c.command(verb, arg) {
			return
		}
	}
}

// admitted lifts the gate's pre-login deadline: an upload holds the control socket silent
// for the length of the transfer.
func (c *session) admitted() { c.srv.gate.Admit(c.conn.RemoteAddr().String()) }

// command answers one line and says whether the session continues.
func (c *session) command(verb, arg string) bool {
	switch verb {
	case "USER":
		c.user = arg
		c.authed = c.srv.opts.Pass == ""
		if c.authed {
			c.admitted()
			c.reply(230, "logged in")
		} else {
			c.reply(331, "password required")
		}
	case "PASS":
		want := c.srv.opts.User == "" || c.user == c.srv.opts.User
		if want && (c.srv.opts.Pass == "" || subtle.ConstantTimeCompare([]byte(arg), []byte(c.srv.opts.Pass)) == 1) {
			c.authed = true
			c.admitted()
			c.reply(230, "logged in")
		} else {
			// The camera was configured by the platform, so a wrong password is a
			// misconfiguration worth seeing rather than an intrusion worth hiding.
			slog.Warn("ftp login refused", slog.String("user", c.user), slog.String("from", c.conn.RemoteAddr().String()))
			c.reply(530, "not logged in")
		}
	case "QUIT":
		c.reply(221, "bye")
		return false
	case "SYST":
		c.reply(215, "UNIX Type: L8")
	case "FEAT":
		c.raw("211-Features:\r\n EPSV\r\n UTF8\r\n211 End\r\n")
	case "OPTS":
		c.reply(200, "ok")
	case "NOOP":
		c.reply(200, "ok")
	case "TYPE":
		// Both are accepted and both are treated as binary: a camera that says ASCII
		// before sending an MP4 means binary, and refusing it loses the clip.
		c.reply(200, "type set to I")
	case "MODE", "STRU", "ALLO":
		c.reply(200, "ok")
	case "PWD", "XPWD":
		c.reply(257, strconv.Quote(c.dir))
	case "CWD", "XCWD":
		c.chdir(arg)
	case "CDUP", "XCUP":
		c.chdir("..")
	case "MKD", "XMKD":
		// Directories are not real here: a key is made from the path when a file lands.
		// Answering 257 is what lets a camera that insists on creating one carry on.
		c.reply(257, strconv.Quote(resolve(c.dir, arg)))
	case "PASV":
		c.passive(false)
	case "EPSV":
		c.passive(true)
	case "STOR":
		c.store(arg)
	case "REST":
		// Resuming would mean appending to an object, and object storage has no append.
		// Refusing is what makes the camera start the file again instead of writing half
		// of one twice.
		c.reply(502, "resume is not supported, send the file again")
	default:
		if !c.authed {
			c.reply(530, "not logged in")
			return true
		}
		c.reply(502, verb+" is not supported")
	}
	return true
}

// chdir takes a login and bounds the path: it is kept between commands, so a stranger or a
// run of relative CWDs would otherwise grow it without end.
func (c *session) chdir(arg string) {
	if !c.authed {
		c.reply(530, "not logged in")
		return
	}
	dir := resolve(c.dir, arg)
	if len(dir) > lineMax || strings.ContainsRune(dir, '\x00') {
		c.reply(553, "bad directory name")
		return
	}
	c.dir = dir
	c.reply(250, "directory changed to "+c.dir)
}

// passive opens the data listener and tells the camera where to dial.
func (c *session) passive(extended bool) {
	if !c.authed {
		c.reply(530, "not logged in")
		return
	}
	c.closeData()
	ln, err := c.srv.listenData()
	if err != nil {
		slog.Error("ftp passive listener", slog.Any("err", err))
		c.reply(425, "cannot open a data connection")
		return
	}
	c.data = ln
	port := ln.Addr().(*net.TCPAddr).Port
	if extended {
		c.reply(229, fmt.Sprintf("entering extended passive mode (|||%d|)", port))
		return
	}
	v4 := c.publicIP().To4()
	if v4 == nil {
		// PASV has no way to express an IPv6 address; EPSV is the answer and the camera
		// has to ask for it.
		c.reply(425, "use EPSV")
		return
	}
	c.reply(227, fmt.Sprintf("entering passive mode (%d,%d,%d,%d,%d,%d)",
		v4[0], v4[1], v4[2], v4[3], port>>8, port&0xff))
}

// publicIP is what PASV names. The configured host may be a DNS name, looked up on every
// PASV so a moved address needs no restart; without one it is the address the camera dialled.
func (c *session) publicIP() net.IP {
	host := c.srv.opts.PublicIP
	if host == "" {
		if local, ok := c.conn.LocalAddr().(*net.TCPAddr); ok {
			return local.IP
		}
		return nil
	}
	if ip := net.ParseIP(host); ip != nil {
		return ip
	}
	ips, err := net.LookupIP(host)
	if err != nil {
		slog.Error("ftp public host", slog.String("host", host), slog.Any("err", err))
		return nil
	}
	for _, ip := range ips {
		if ip.To4() != nil {
			return ip
		}
	}
	return nil
}

// store reads one file off the data connection and hands it to the caller's store.
func (c *session) store(name string) {
	if !c.authed {
		c.reply(530, "not logged in")
		return
	}
	if c.data == nil {
		c.reply(425, "use PASV first")
		return
	}
	defer c.closeData()

	clean := path.Base(strings.ReplaceAll(name, "\\", "/"))
	if clean == "." || clean == ".." || clean == "/" || clean == "" || strings.ContainsRune(clean, '\x00') {
		c.reply(553, "bad file name")
		return
	}
	up := Upload{Dir: c.dir, Name: clean, At: time.Now().UTC()}

	c.reply(150, "ready for "+clean)
	conn, err := c.accept()
	if err != nil {
		c.reply(425, "no data connection")
		return
	}
	defer conn.Close()

	n, err := c.srv.opts.Store(up, &transfer{conn: conn, left: c.srv.opts.MaxBytes})
	up.Size = n
	if errors.Is(err, errTooLarge) {
		c.reply(552, "file is larger than the gateway accepts")
		return
	}
	if err != nil {
		slog.Error("ftp upload not stored",
			slog.String("dir", up.Dir), slog.String("file", up.Name), slog.Any("err", err))
		c.reply(451, "the file could not be stored")
		return
	}
	if c.srv.opts.Stored != nil {
		c.srv.opts.Stored(up)
	}
	slog.Info("ftp upload stored",
		slog.String("dir", up.Dir), slog.String("file", up.Name), slog.Int64("bytes", n))
	c.reply(226, "stored "+clean)
}

// accept takes the data connection, and only from the host on the control connection: the
// passive ports are walked in order, so anyone else could guess one and dial it first.
func (c *session) accept() (net.Conn, error) {
	if tcp, ok := c.data.(*net.TCPListener); ok {
		_ = tcp.SetDeadline(time.Now().Add(dataWait))
	}
	want := hostOf(c.conn.RemoteAddr())
	for {
		conn, err := c.data.Accept()
		if err != nil {
			return nil, err
		}
		if hostOf(conn.RemoteAddr()).Equal(want) {
			return conn, nil
		}
		slog.Warn("ftp data connection from another host refused",
			slog.String("from", conn.RemoteAddr().String()), slog.String("control", c.conn.RemoteAddr().String()))
		_ = conn.Close()
	}
}

func hostOf(a net.Addr) net.IP {
	if tcp, ok := a.(*net.TCPAddr); ok {
		return tcp.IP
	}
	return nil
}

var errTooLarge = errors.New("file is larger than Options.MaxBytes")

// transfer is the data connection as the store reads it: each read gets dataIdle to
// arrive, and a file past left fails instead of being cut short and called complete.
type transfer struct {
	conn net.Conn
	left int64
}

func (t *transfer) Read(p []byte) (int, error) {
	if t.left <= 0 {
		var one [1]byte
		_ = t.conn.SetReadDeadline(time.Now().Add(dataIdle))
		n, err := t.conn.Read(one[:])
		if n > 0 {
			return 0, errTooLarge
		}
		if err == nil {
			return 0, io.EOF
		}
		return 0, err
	}
	if int64(len(p)) > t.left {
		p = p[:t.left]
	}
	_ = t.conn.SetReadDeadline(time.Now().Add(dataIdle))
	n, err := t.conn.Read(p)
	t.left -= int64(n)
	return n, err
}

func (c *session) closeData() {
	if c.data != nil {
		_ = c.data.Close()
		c.data = nil
	}
}

func (c *session) close() {
	c.closeData()
	_ = c.conn.Close()
}

func (c *session) reply(code int, text string) { c.raw(fmt.Sprintf("%d %s\r\n", code, text)) }

func (c *session) raw(s string) {
	_ = c.conn.SetWriteDeadline(time.Now().Add(replyWait))
	_, _ = c.w.WriteString(s)
	_ = c.w.Flush()
}

// listenData opens a passive port. With a range configured it walks it, because a camera
// behind NAT can only reach the ports somebody forwarded.
func (s *Server) listenData() (net.Listener, error) {
	host, _, _ := net.SplitHostPort(s.opts.Addr)
	if s.opts.PassiveFrom == 0 || s.opts.PassiveTo < s.opts.PassiveFrom {
		return net.Listen("tcp", net.JoinHostPort(host, "0"))
	}
	span := s.opts.PassiveTo - s.opts.PassiveFrom + 1
	s.mu.Lock()
	start := s.nextPort
	s.mu.Unlock()
	for i := 0; i < span; i++ {
		port := s.opts.PassiveFrom + ((start-s.opts.PassiveFrom+i)%span+span)%span
		ln, err := net.Listen("tcp", net.JoinHostPort(host, strconv.Itoa(port)))
		if err != nil {
			continue
		}
		s.mu.Lock()
		s.nextPort = port + 1
		s.mu.Unlock()
		return ln, nil
	}
	return nil, errors.New("no free passive port in the configured range")
}

func split(line string) (verb, arg string) {
	verb, arg, _ = strings.Cut(line, " ")
	return strings.ToUpper(strings.TrimSpace(verb)), strings.TrimSpace(arg)
}

// resolve is the camera's idea of a path made into one absolute string. Nothing is opened
// with it — it becomes part of a storage key — but a walk out of the root is still refused,
// because a key with ".." in it is a bug in whatever reads it later.
func resolve(base, arg string) string {
	if arg == "" {
		return base
	}
	arg = strings.ReplaceAll(arg, "\\", "/")
	if !strings.HasPrefix(arg, "/") {
		arg = path.Join(base, arg)
	}
	clean := path.Clean(arg)
	if !strings.HasPrefix(clean, "/") {
		clean = "/" + clean
	}
	return clean
}
