# Native protected media QA

This standalone entry is explicitly bundled into a disposable copy of the built
app. Product routes and the Release gate do not import it.

It generates a synthetic 60-second WAV, encrypts it through the real Rust/JSI file
API, removes only that newly generated plaintext source, and serves bounded,
authenticated Rust range reads through the product native read lease to the
actual AVFoundation/Media3 view. Range bytes are compared with the synthetic tone
before delivery. File keys stay inside the QA process; reports contain fixed
event names and byte offsets/lengths only.

Use the native Play and progress controls, then capture screenshots/time labels
before and after playback and seek. The report alone proves neither playback nor
seek: prebuffering also causes reads. Tap **Reject next range**, seek to an
uncached position and verify authentication failure closes playback. Repeat with
a fresh QA process to check explicit close and background cleanup. The UI must
not claim playback passed merely because a read was authenticated.

This fixture reads an owned encrypted local file, not HTTP/object storage. It
does not exercise logged-in attachment upload/download, physical-device audio,
or microphone permissions. Keep those acceptance items separate. No execution
result is claimed by adding this source.

The iOS UI target selects AVKit's `Play/Pause` and `Current position` IDs
(the separate volume slider is not the timeline), requires elapsed-time advance,
and asserts a seek reaches 35–55 seconds. It also checks background closure and
uses **Start with corrupted ciphertext** for a fresh fixture whose first real
Rust range authentication must fail before any plaintext handoff. The older
**Reject next range** control remains useful for manual mid-playback checks;
full prebuffering can make that path inconclusive, so it is not equated with the
deterministic first-range test. Per-fixture `report.json` files retain only
bounded event names/ranges. Actual execution status is in the validation log.

Android 合成源使用与产品附件相同的文件句柄 writeBytes 并核对文件长度，避免直接 File.write 的短写让夹具准备失败。准备失败与坏密文认证拒绝分开记录；前者不能算篡改测试通过。诊断仅保留固定阶段、长度和错误类型，不包含密钥、正文或完整异常信息。
