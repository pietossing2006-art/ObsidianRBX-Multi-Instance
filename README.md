# ObsidianRBX

A modern, hardened **Rust + Tauri v2** Roblox Account & Multi-Instance Manager designed as a clean-room replacement for legacy Roblox Account Manager.

## Highlights & Improvements Over Legacy RAM

- **Single Portable Native Binary (`obsidian-rbx.exe`)**: Built in Rust + WebView2 — no `.NET Framework 4.8`, no `libsodium.dll`, no external `handle.bin`, and no 300 MB Puppeteer/CefSharp Chromium download.
- **Hardened Vault Cryptography**:
  - Strict `CurrentUser` Windows DPAPI mode (fixing legacy RAM's `LocalMachine` scope mismatch), or
  - Master Password mode using **Argon2id v1.3** (`64 MiB`, `t=3`) + **XChaCha20-Poly1305** AEAD with atomic writes, rolling backups, idle auto-lock, and memory zeroization on lock.
- **One-Click Legacy RAM Vault Importer**: Decrypts legacy `AccountData.json` directly in pure Rust across all three legacy formats (DPAPI, `libsodium` SHA-512 → Argon2i → XSalsa20-Poly1305 password vaults, and plaintext JSON) without modifying your original RAM folder.
- **Native Win32 Engine**:
  - Holds `ROBLOX_singletonMutex` for Multi-Instance Roblox.
  - Exclusively locks `%LocalAppData%\Roblox\LocalStorage\RobloxCookies.dat` to prevent Error 773 cookie clashes.
  - Reads `RobloxPlayerBeta.exe` PEB command lines natively (`-b <BrowserTrackerID>`) to match running clients back to accounts, track memory/windows, save/restore window positions, and tile windows into an automatic grid.
  - Native Win32 ICMP ping (`IcmpSendEcho`) + `ip-api.com` region lookup in the Server Browser.
- **Modern Obsidian Dashboard**: Avatar cards & compact table toggle, live presence polling, Robux/session health checks, server browser (public/VIP, shuffle/lowest-pop join, favorites & recents), FastFlags/FPS cap manager (global + per-account overrides), account utilities (PIN unlock, display name, follow privacy, friend/block, Quick Login 6-digit code approval, session rotation), and native isolated WebView2 interactive login.
- **Hardened Local REST API**: Strictly localhost (`127.0.0.1`), SHA-256 hashed `Authorization: Bearer` tokens, properly awaited async launch responses, and granular opt-in permissions (`allowGetCookie` disabled by default).

## Running

- **Ready-to-run executable**: `src-tauri\target\release\obsidian-rbx.exe`
- **Development mode**:
  ```powershell
  npm.cmd run tauri dev
  ```
- **Run Rust unit tests**:
  ```powershell
  cd src-tauri
  cargo test
  ```
- **Rebuild standalone release binary**:
  ```powershell
  npx.cmd tauri build --no-bundle
  ```
