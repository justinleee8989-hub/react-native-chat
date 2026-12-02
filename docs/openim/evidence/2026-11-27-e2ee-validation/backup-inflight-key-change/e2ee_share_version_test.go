package chat

import (
	"bytes"
	"errors"
	"testing"

	chatdb "github.com/openimsdk/chat/pkg/common/db/table/chat"
	chatpb "github.com/openimsdk/chat/pkg/protocol/chat"
	"google.golang.org/protobuf/proto"
)

func TestE2EERekeySharePreservesAccountGeneration(t *testing.T) {
	store, request := rekeyRequestFixture()
	store.account.AMKVersion = 3
	server := chatSvr{e2ee: store}
	_, err := server.E2EEAccountRekey(fenceContext(), request)
	if !errors.Is(err, errRekeyWrite) || len(store.plans) != 1 {
		t.Fatalf("valid rotation did not reach the durable plan: %v", err)
	}
	var sender chatpb.E2EEPublicDirectoryEntry
	if err := proto.Unmarshal(store.plans[0].Rekeys[0].Shares[0].SenderAuthority, &sender); err != nil {
		t.Fatal(err)
	}
	if sender.AmkVersion != store.account.AMKVersion {
		t.Fatalf("key share sender generation = %d, want %d", sender.AmkVersion, store.account.AMKVersion)
	}
}

func TestE2EEKeyShareLegacyGenerationRequiresSameRoot(t *testing.T) {
	for _, test := range []struct {
		name     string
		version  int64
		sameRoot bool
		expected int64
	}{
		{"legacy same account", 0, true, 3},
		{"legacy different root", 0, false, 0},
		{"recorded historical generation", 2, true, 2},
	} {
		t.Run(test.name, func(t *testing.T) {
			store, request := rekeyRequestFixture()
			store.account.AMKVersion = 3
			store.account.BackupKeyVersion = 2
			root := bytes.Clone(store.account.AMKPublicKey)
			if !test.sameRoot {
				root[0] ^= 1
			}
			sender := &chatpb.E2EEPublicDirectoryEntry{
				UserID: "owner", AmkVersion: test.version, AmkPub: root, SskPub: request.SskPub, SskSig: request.SskSig,
				Devices: []*chatpb.E2EEPublicDevice{{DeviceID: request.DeviceID, Cert: request.SelfCert, Status: 1}},
			}
			authority, err := proto.Marshal(sender)
			if err != nil {
				t.Fatal(err)
			}
			store.shares = []chatdb.E2EEKeyShare{{KeyVersion: 2, SenderDevice: request.DeviceID, SenderAuthority: authority, Data: []byte{1, 2, 3}}}
			server := chatSvr{e2ee: store}
			result, err := server.E2EEKeySharePull(fenceContext(), &chatpb.E2EEKeySharePullReq{DeviceID: "desktop"})
			if err != nil || len(result.GetShares()) != 1 {
				t.Fatalf("pull: %v", err)
			}
			actual := result.Shares[0].Sender
			if actual.GetAmkVersion() != test.expected {
				t.Fatalf("sender generation = %d, want %d", actual.GetAmkVersion(), test.expected)
			}
			expected := proto.Clone(sender).(*chatpb.E2EEPublicDirectoryEntry)
			expected.AmkVersion = test.expected
			if !proto.Equal(actual, expected) || !bytes.Equal(store.shares[0].SenderAuthority, authority) || !bytes.Equal(result.Shares[0].Data, store.shares[0].Data) {
				t.Fatal("generation compatibility changed signed identity, envelope, or stored history")
			}
		})
	}
}
