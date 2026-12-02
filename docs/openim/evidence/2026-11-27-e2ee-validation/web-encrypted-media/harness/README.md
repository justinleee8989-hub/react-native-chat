# Browser encrypted media evidence harness

This is the exact local validation harness, not a product route or reusable CI command. The driver paths identify the isolated worktree and /private/tmp fixture source used for this run; relocate these paths before replaying. It uses its own localhost server, headless Chrome profile and synthetic 60-second WAV. No real account, credentials or user media are involved. Keep generated profiles outside source control.

The worker seals real WASM chunks with dedicated input copies (the binding wipes mutable inputs), serves the product media read port, fetches actual ciphertext HTTP ranges, and verifies each plaintext range against the synthetic source. The fixed product iframe/service worker and actual HTML audio element must play, seek and close. A separate corrupted fixture must reject its first read with zero successful plaintext deliveries. Close waits for in-flight reads to settle; intentional seek/close cancellations are counted separately from authentication failures.

The test orchestrates the iframe connection itself and does not invoke mountProtectedMediaPlayer, real chat authorization or the deployed object store. Reports do not establish those acceptance items. Browser profile and ciphertext object memory are disposable; only reports, request byte ranges, harness source and a closed-player screenshot are retained here.
