package chat

import (
	"bytes"
	"context"
	"crypto/ed25519"
	"encoding/binary"
	"errors"
	"testing"

	"github.com/openimsdk/chat/pkg/common/db/database"
	chatdb "github.com/openimsdk/chat/pkg/common/db/table/chat"
	"github.com/openimsdk/chat/pkg/eerrs"
	chatpb "github.com/openimsdk/chat/pkg/protocol/chat"
	"google.golang.org/protobuf/proto"
)

var errRekeyWrite = errors.New("stop before durable operation")

type rekeyRequestStore struct {
	database.E2EEDatabaseInterface
	account      chatdb.E2EEAccount
	devices      []chatdb.E2EEDevice
	revoked      string
	plans        []chatdb.E2EEAccountMutation
	pulled       [2]string
	afterVersion int64
	shares       []chatdb.E2EEKeyShare
}

func (s *rekeyRequestStore) RecoverAccountMutations(context.Context, string) error { return nil }
func (s *rekeyRequestStore) TakeAccountSnapshot(context.Context, string) (chatdb.E2EEAccount, error) {
	return s.account, nil
}
func (s *rekeyRequestStore) FindDevices(context.Context, []string) ([]chatdb.E2EEDevice, error) {
	return s.devices, nil
}
func (s *rekeyRequestStore) CheckActiveDevice(_ context.Context, user, device string) error {
	if user != "owner" || device == s.revoked {
		return eerrs.ErrDeviceRevoked
	}
	for _, entry := range s.devices {
		if entry.DeviceID == device {
			return nil
		}
	}
	return eerrs.ErrDeviceRevoked
}
func (s *rekeyRequestStore) RunAccountMutation(_ context.Context, _ string, plan chatdb.E2EEAccountMutation) error {
	s.plans = append(s.plans, plan)
	return errRekeyWrite
}
func (s *rekeyRequestStore) PullKeyShares(_ context.Context, user, device string, _ []int64, afterVersion int64) ([]chatdb.E2EEKeyShare, error) {
	s.pulled = [2]string{user, device}
	s.afterVersion = afterVersion
	return s.shares, nil
}
func signedDeviceCertificate(ssk ed25519.PrivateKey, device string, dsk, enc []byte) []byte {
	body := []byte("xim/device-cert/v1\x00")
	for _, id := range []string{"owner", device} {
		body = binary.BigEndian.AppendUint16(body, uint16(len(id)))
		body = append(body, id...)
	}
	body = append(body, dsk...)
	body = append(body, enc...)
	body = binary.BigEndian.AppendUint64(body, 1234)
	return append(body, ed25519.Sign(ssk, body)...)
}
func rekeyRequestFixture() (*rekeyRequestStore, *chatpb.E2EEAccountRekeyReq) {
	root := ed25519.NewKeyFromSeed(bytes.Repeat([]byte{1}, 32))
	old := ed25519.NewKeyFromSeed(bytes.Repeat([]byte{2}, 32))
	next := ed25519.NewKeyFromSeed(bytes.Repeat([]byte{3}, 32))
	sender := ed25519.NewKeyFromSeed(bytes.Repeat([]byte{4}, 32))
	peer := ed25519.NewKeyFromSeed(bytes.Repeat([]byte{5}, 32))
	enc := bytes.Repeat([]byte{6}, 32)
	devices := []chatdb.E2EEDevice{{UserID: "owner", DeviceID: "phone", DSKPublicKey: sender.Public().(ed25519.PublicKey), EncryptionPublicKey: enc}, {UserID: "owner", DeviceID: "desktop", DSKPublicKey: peer.Public().(ed25519.PublicKey), EncryptionPublicKey: enc}}
	data := bytes.Repeat([]byte{7}, 113)
	data[0] = 1
	body := []byte("xim/device-key-share/v1\x00")
	for _, id := range []string{"owner", "phone", "desktop"} {
		body = binary.BigEndian.AppendUint16(body, uint16(len(id)))
		body = append(body, id...)
	}
	body = binary.BigEndian.AppendUint64(body, 2)
	body = append(body, enc...)
	body = append(body, data...)
	data = append(data, ed25519.Sign(sender, body)...)
	public := next.Public().(ed25519.PublicKey)
	req := &chatpb.E2EEAccountRekeyReq{DeviceID: "phone", KeyVersion: 2, SskPub: public, SskSig: ed25519.Sign(root, public), WrappedSSK: bytes.Repeat([]byte{8}, 77), WrappedBackupKey: bytes.Repeat([]byte{9}, 77), SelfCert: signedDeviceCertificate(next, "phone", devices[0].DSKPublicKey, enc), SelfIssuedAt: 1234, Certificates: []*chatpb.E2EERekeyCertificate{{DeviceID: "desktop", Cert: signedDeviceCertificate(next, "desktop", devices[1].DSKPublicKey, enc), IssuedAt: 1234}}, Shares: []*chatpb.E2EERekeyShare{{DeviceID: "desktop", Data: data}}}
	store := &rekeyRequestStore{account: chatdb.E2EEAccount{UserID: "owner", AMKPublicKey: root.Public().(ed25519.PublicKey), SSKPublicKey: old.Public().(ed25519.PublicKey), BackupKeyVersion: 1, Revision: 4}, devices: devices}
	return store, req
}
func TestE2EERekeyValidatesEntireRosterAndSignaturesBeforeWriting(t *testing.T) {
	for _, test := range []struct {
		name   string
		change func(*rekeyRequestStore, *chatpb.E2EEAccountRekeyReq)
	}{
		{"valid", func(*rekeyRequestStore, *chatpb.E2EEAccountRekeyReq) {}},
		{"wrong root signature", func(_ *rekeyRequestStore, r *chatpb.E2EEAccountRekeyReq) { r.SskSig[0] ^= 1 }},
		{"stale version", func(_ *rekeyRequestStore, r *chatpb.E2EEAccountRekeyReq) { r.KeyVersion = 3 }},
		{"omitted peer", func(_ *rekeyRequestStore, r *chatpb.E2EEAccountRekeyReq) { r.Certificates = nil; r.Shares = nil }},
		{"unknown peer", func(_ *rekeyRequestStore, r *chatpb.E2EEAccountRekeyReq) {
			r.Certificates[0].DeviceID = "injected"
			r.Shares[0].DeviceID = "injected"
		}},
		{"wrong self certificate", func(_ *rekeyRequestStore, r *chatpb.E2EEAccountRekeyReq) { r.SelfCert[40] ^= 1 }},
		{"wrong peer certificate", func(_ *rekeyRequestStore, r *chatpb.E2EEAccountRekeyReq) { r.Certificates[0].Cert[40] ^= 1 }},
		{"wrong share signature", func(_ *rekeyRequestStore, r *chatpb.E2EEAccountRekeyReq) { r.Shares[0].Data[150] ^= 1 }},
		{"revoked sender", func(s *rekeyRequestStore, _ *chatpb.E2EEAccountRekeyReq) { s.revoked = "phone" }},
		{"revoked recipient", func(s *rekeyRequestStore, _ *chatpb.E2EEAccountRekeyReq) { s.revoked = "desktop" }},
	} {
		t.Run(test.name, func(t *testing.T) {
			store, original := rekeyRequestFixture()
			req := proto.Clone(original).(*chatpb.E2EEAccountRekeyReq)
			test.change(store, req)
			server := chatSvr{e2ee: store}
			_, err := server.E2EEAccountRekey(fenceContext(), req)
			if test.name != "valid" {
				if err == nil || errors.Is(err, errRekeyWrite) || len(store.plans) != 0 {
					t.Fatalf("invalid request reached storage: %v", err)
				}
				return
			}
			if !errors.Is(err, errRekeyWrite) || len(store.plans) != 1 {
				t.Fatalf("valid request not accepted: %v", err)
			}
			plan := store.plans[0]
			var sender chatpb.E2EEPublicDirectoryEntry
			if err := proto.Unmarshal(plan.Rekeys[0].Shares[0].SenderAuthority, &sender); err != nil {
				t.Fatal(err)
			}
			if sender.UserID != "owner" || len(sender.Devices) != 1 || sender.Devices[0].DeviceID != req.DeviceID || !bytes.Equal(sender.Devices[0].Cert, req.SelfCert) || !bytes.Equal(sender.SskPub, req.SskPub) {
				t.Fatal("share omitted accepted sender authority")
			}
			if plan.ExpectedRevision != 4 || plan.ExpectedVersion != 1 || !plan.RequiresRekey || len(plan.Rekeys) != 1 || len(plan.Rekeys[0].Certificates) != 2 || len(plan.Rekeys[0].Shares) != 1 {
				t.Fatal("incomplete atomic rotation plan")
			}
		})
	}
}
func TestE2EEKeySharePullUsesAuthenticatedAccountAndRejectsFutureAcknowledgements(t *testing.T) {
	store, _ := rekeyRequestFixture()
	store.account.BackupKeyVersion = 2
	server := chatSvr{e2ee: store}
	response, err := server.E2EEKeySharePull(fenceContext(), &chatpb.E2EEKeySharePullReq{DeviceID: "phone", AcknowledgedVersions: []int64{2}})
	if err != nil || response.Shares == nil || store.pulled != [2]string{"owner", "phone"} {
		t.Fatalf("target scope: %v", err)
	}
	store.pulled = [2]string{}
	if _, err := server.E2EEKeySharePull(fenceContext(), &chatpb.E2EEKeySharePullReq{DeviceID: "phone", AcknowledgedVersions: []int64{3}}); err == nil || store.pulled != [2]string{} {
		t.Fatal("future acknowledgement reached store")
	}
	store.revoked = "phone"
	if _, err := server.E2EEKeySharePull(fenceContext(), &chatpb.E2EEKeySharePullReq{DeviceID: "phone"}); !errors.Is(err, eerrs.ErrDeviceRevoked) {
		t.Fatal("revoked device retrieved shares")
	}
}

func (s *rekeyRequestStore) TouchActiveDevice(ctx context.Context, user, device string) error {
	return s.CheckActiveDevice(ctx, user, device)
}

func TestE2EEKeyShareCursorUsesAuthenticatedScopeAndRejectsFutureVersion(t *testing.T) {
	store, _ := rekeyRequestFixture()
	store.account.BackupKeyVersion = 3
	server := chatSvr{e2ee: store}
	if _, err := server.E2EEKeySharePull(fenceContext(), &chatpb.E2EEKeySharePullReq{DeviceID: "phone", AfterVersion: 2}); err != nil {
		t.Fatal(err)
	}
	if store.pulled != [2]string{"owner", "phone"} || store.afterVersion != 2 {
		t.Fatal("cursor or authenticated scope was not forwarded")
	}
	store.pulled = [2]string{}
	if _, err := server.E2EEKeySharePull(fenceContext(), &chatpb.E2EEKeySharePullReq{DeviceID: "phone", AfterVersion: 4}); err == nil || store.pulled != [2]string{} {
		t.Fatal("future cursor reached the store")
	}
}
