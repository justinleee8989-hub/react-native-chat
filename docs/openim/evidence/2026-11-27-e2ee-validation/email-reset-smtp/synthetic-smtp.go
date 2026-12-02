// Isolated acceptance fixture. It accepts only synthetic recipients and never relays mail.
package main

import (
	"bufio"
	"crypto/sha256"
	"fmt"
	"io"
	"net"
	"net/textproto"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"time"
)

var synthetic = regexp.MustCompile(`^qa[a-z0-9]+@example\.invalid$`)

func receive(conn net.Conn, directory string) {
	defer conn.Close()
	_ = conn.SetDeadline(time.Now().Add(30 * time.Second))
	reader := textproto.NewReader(bufio.NewReader(io.LimitReader(conn, 65536)))
	writer := bufio.NewWriter(conn)
	reply := func(value string) { fmt.Fprint(writer, value+"\r\n"); _ = writer.Flush() }
	reply("220 owned-synthetic-smtp ESMTP")
	recipient := ""
	for commands := 0; commands < 30; commands++ {
		line, err := reader.ReadLine()
		if err != nil {
			return
		}
		upper := strings.ToUpper(line)
		switch {
		case strings.HasPrefix(upper, "EHLO "):
			reply("250-owned-synthetic-smtp\r\n250 SIZE 32768")
		case strings.HasPrefix(upper, "HELO "):
			reply("250 owned-synthetic-smtp")
		case strings.HasPrefix(upper, "MAIL FROM:"):
			recipient = ""
			reply("250 sender accepted")
		case strings.HasPrefix(upper, "RCPT TO:"):
			value := strings.TrimSpace(line[len("RCPT TO:"):])
			value = strings.Trim(value, "<>")
			if !synthetic.MatchString(value) || recipient != "" {
				reply("550 synthetic single recipient required")
				continue
			}
			recipient = value
			reply("250 recipient accepted")
		case upper == "DATA":
			if recipient == "" {
				reply("503 recipient required")
				continue
			}
			reply("354 end with dot")
			body, err := reader.ReadDotBytes()
			if err != nil {
				return
			}
			if len(body) > 32768 {
				reply("552 message too large")
				return
			}
			file := filepath.Join(directory, fmt.Sprintf("%x-%d.eml", sha256.Sum256([]byte(recipient)), time.Now().UnixNano()))
			f, err := os.OpenFile(file, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0600)
			if err != nil {
				reply("451 mailbox unavailable")
				return
			}
			_, writeErr := f.Write(body)
			closeErr := f.Close()
			if writeErr != nil || closeErr != nil {
				reply("451 mailbox write failed")
				return
			}
			recipient = ""
			reply("250 stored in isolated synthetic mailbox")
		case upper == "RSET":
			recipient = ""
			reply("250 reset")
		case upper == "NOOP":
			reply("250 ready")
		case upper == "QUIT":
			reply("221 closing")
			return
		default:
			reply("502 unsupported command")
		}
	}
}

func main() {
	directory := "/qa/mailbox"
	if err := os.MkdirAll(directory, 0700); err != nil {
		panic("owned mailbox unavailable")
	}
	listener, err := net.Listen("tcp", ":2525")
	if err != nil {
		panic("owned SMTP listen failed")
	}
	fmt.Println("Owned synthetic SMTP ready; no external relay or host-published port")
	slots := make(chan struct{}, 2)
	for {
		conn, err := listener.Accept()
		if err != nil {
			return
		}
		select {
		case slots <- struct{}{}:
			go func() { defer func() { <-slots }(); receive(conn, directory) }()
		default:
			conn.Close()
		}
	}
}
