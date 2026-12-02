package chat

import (
	"bytes"
	"context"
	"crypto/ed25519"
	"errors"
	"time"

	chatdb "github.com/openimsdk/chat/pkg/common/db/table/chat"
	"github.com/openimsdk/chat/pkg/common/mctx"
	"github.com/openimsdk/chat/pkg/eerrs"
	chatpb "github.com/openimsdk/chat/pkg/protocol/chat"
	"github.com/openimsdk/tools/errs"
	"google.golang.org/protobuf/proto"
)

func (o *chatSvr) E2EEAccountRekey(ctx context.Context, req *chatpb.E2EEAccountRekeyReq) (*chatpb.E2EEAccountRekeyResp, error) {
	userID, _, err := mctx.Check(ctx)
	if err != nil {
		return nil, err
	}
	if err := req.Check(); err != nil {
		return nil, err
	}
	account, err := o.encryptionAccountSnapshot(ctx, userID)
	if err != nil {
		return nil, err
	}
	if err := o.e2ee.TouchActiveDevice(ctx, userID, req.DeviceID); err != nil {
		return nil, err
	}
	mutation, err := newE2EEAccountMutation(userID, chatdb.E2EEMutationRekey, req, account)
	if err != nil {
		return nil, err
	}
	done, err := acceptedE2EEMutation(account, mutation.ID)
	if err != nil {
		return nil, err
	}
	if !done {
		if req.KeyVersion != account.BackupKeyVersion+1 {
			return nil, eerrs.ErrKeyVersionStale
		}
		if len(account.AMKPublicKey) != ed25519.PublicKeySize || !ed25519.Verify(account.AMKPublicKey, req.SskPub, req.SskSig) {
			return nil, errs.ErrArgs.WrapMsg("invalid new signing key signature")
		}
		devices, err := o.e2ee.FindDevices(ctx, []string{userID})
		if err != nil {
			return nil, err
		}
		active := make(map[string]chatdb.E2EEDevice)
		for _, device := range devices {
			err := o.e2ee.CheckActiveDevice(ctx, userID, device.DeviceID)
			if errors.Is(err, eerrs.ErrDeviceRevoked) {
				continue
			}
			if err != nil {
				return nil, err
			}
			active[device.DeviceID] = device
		}
		if len(active) != len(req.Certificates)+1 {
			return nil, eerrs.ErrKeyVersionStale.WrapMsg("active device list changed")
		}
		self, ok := active[req.DeviceID]
		if !ok {
			return nil, eerrs.ErrDeviceRevoked
		}
		if err := chatpb.VerifyE2EEDeviceCertificate(req.SskPub, req.SelfCert, userID, self.DeviceID, self.DSKPublicKey, self.EncryptionPublicKey, req.SelfIssuedAt); err != nil {
			return nil, err
		}
		plan := chatdb.E2EEAccountRekeyPlan{
			KeyVersion: req.KeyVersion, SSKPublicKey: req.SskPub, SSKSignature: req.SskSig, WrappedSSK: req.WrappedSSK, WrappedBackupKey: req.WrappedBackupKey,
			Certificates: []chatdb.E2EERekeyCertificate{{DeviceID: self.DeviceID, Certificate: req.SelfCert}}, Shares: []chatdb.E2EEKeyShare{},
		}
		for _, certificate := range req.Certificates {
			device, ok := active[certificate.DeviceID]
			if !ok {
				return nil, eerrs.ErrDeviceRevoked
			}
			if err := chatpb.VerifyE2EEDeviceCertificate(req.SskPub, certificate.Cert, userID, device.DeviceID, device.DSKPublicKey, device.EncryptionPublicKey, certificate.IssuedAt); err != nil {
				return nil, err
			}
			plan.Certificates = append(plan.Certificates, chatdb.E2EERekeyCertificate{DeviceID: device.DeviceID, Certificate: certificate.Cert})
		}
		senderAuthority, err := proto.Marshal(&chatpb.E2EEPublicDirectoryEntry{
			UserID: userID, AmkPub: account.AMKPublicKey, AmkVersion: account.AMKVersion, SskPub: req.SskPub, SskSig: req.SskSig,
			Devices: []*chatpb.E2EEPublicDevice{{DeviceID: self.DeviceID, DskPub: self.DSKPublicKey, EncPub: self.EncryptionPublicKey, Cert: req.SelfCert, Status: 1}},
		})
		if err != nil {
			return nil, errs.Wrap(err)
		}
		for _, share := range req.Shares {
			target, ok := active[share.DeviceID]
			if !ok {
				return nil, eerrs.ErrDeviceRevoked
			}
			if err := chatpb.VerifyE2EEKeyShare(userID, self.DeviceID, target.DeviceID, req.KeyVersion, target.EncryptionPublicKey, self.DSKPublicKey, share.Data); err != nil {
				return nil, err
			}
			plan.Shares = append(plan.Shares, chatdb.E2EEKeyShare{UserID: userID, DeviceID: target.DeviceID, KeyVersion: req.KeyVersion,
				SenderAuthority: senderAuthority, SenderDevice: self.DeviceID, Data: share.Data, SSKPublicKey: req.SskPub, SSKSignature: req.SskSig, CreatedAt: time.Now().UTC()})
		}
		mutation.RequiresRekey = true
		mutation.Rekeys = []chatdb.E2EEAccountRekeyPlan{plan}
		if err := o.e2ee.RunAccountMutation(ctx, userID, mutation); err != nil {
			return nil, err
		}
	}
	o.wakeRosterNotices()
	if err := o.invalidateEncryptionDirectory(ctx, userID); err != nil {
		return nil, err
	}
	return &chatpb.E2EEAccountRekeyResp{KeyVersion: req.KeyVersion}, nil
}

func (o *chatSvr) E2EEKeySharePull(ctx context.Context, req *chatpb.E2EEKeySharePullReq) (*chatpb.E2EEKeySharePullResp, error) {
	userID, _, err := mctx.Check(ctx)
	if err != nil {
		return nil, err
	}
	if err := req.Check(); err != nil {
		return nil, err
	}
	if err := o.e2ee.RecoverAccountMutations(ctx, userID); err != nil {
		return nil, err
	}
	if err := o.e2ee.TouchActiveDevice(ctx, userID, req.DeviceID); err != nil {
		return nil, err
	}
	account, err := o.encryptionAccountSnapshot(ctx, userID)
	if err != nil {
		return nil, err
	}
	if req.AfterVersion > account.BackupKeyVersion {
		return nil, errs.ErrArgs.WrapMsg("cannot read after a future key share")
	}
	for _, version := range req.AcknowledgedVersions {
		if version > account.BackupKeyVersion {
			return nil, errs.ErrArgs.WrapMsg("cannot acknowledge a future key share")
		}
	}
	shares, err := o.e2ee.PullKeyShares(ctx, userID, req.DeviceID, req.AcknowledgedVersions, req.AfterVersion)
	if err != nil {
		return nil, err
	}
	result := &chatpb.E2EEKeySharePullResp{Shares: make([]*chatpb.E2EEKeyShareItem, 0, len(shares))}
	for _, share := range shares {
		var sender *chatpb.E2EEPublicDirectoryEntry
		if len(share.SenderAuthority) > 0 {
			sender = &chatpb.E2EEPublicDirectoryEntry{}
			if err := proto.Unmarshal(share.SenderAuthority, sender); err != nil {
				return nil, errs.Wrap(err)
			}
			// Earlier snapshots omitted the account generation. Only the same
			// root can inherit today's generation; preserve all signed material.
			if sender.AmkVersion == 0 && bytes.Equal(sender.AmkPub, account.AMKPublicKey) {
				sender.AmkVersion = account.AMKVersion
			}
		}
		result.Shares = append(result.Shares, &chatpb.E2EEKeyShareItem{KeyVersion: share.KeyVersion, SenderDeviceID: share.SenderDevice,
			Sender: sender, Data: share.Data, SskPub: share.SSKPublicKey, SskSig: share.SSKSignature})
	}
	return result, nil
}
