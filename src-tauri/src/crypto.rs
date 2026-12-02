use crate::models::{LegacyRamAccount, VaultMode};
use anyhow::{anyhow, bail, Context, Result};
use argon2::{Algorithm, Argon2, Params, Version};
use chacha20poly1305::{
    aead::{Aead, KeyInit},
    XChaCha20Poly1305, XNonce,
};
use crypto_secretbox::XSalsa20Poly1305;
use rand::RngCore;
use sha2::{Digest, Sha256, Sha512};
use zeroize::Zeroizing;

/// ObsidianRBX Vault v1 binary header (24 bytes)
const VAULT_MAGIC: &[u8; 24] = b"OBSIDIANRBX_VAULT_V1\0\0\0\0";
const MODE_DPAPI: u8 = 0x01;
const MODE_PASSWORD: u8 = 0x02;

/// Dedicated DPAPI additional entropy for ObsidianRBX vaults (CurrentUser scope ONLY)
const OBSIDIAN_DPAPI_ENTROPY: &[u8] = b"ObsidianRBX::Vault::v1::CurrentUser::Entropy";

/// Exact 64-byte header from legacy Roblox Account Manager (`Cryptography.RAMHeader`)
pub const LEGACY_RAM_HEADER: &[u8; 64] =
    b"Roblox Account Manager created by ic3w0lf22 @ github.com .......";

/// Exact 56-byte DPAPI entropy from legacy Roblox Account Manager (`AccountManager.Entropy`)
const LEGACY_RAM_DPAPI_ENTROPY: &[u8; 56] =
    b"ROBLOX ACCOUNT MANAGER | :) | BROUGHT TO YOU BUY ic3w0lf";

/// Inspect vault header to detect ObsidianRBX vault encryption mode without decrypting.
pub fn inspect_vault_mode(data: &[u8]) -> Result<VaultMode> {
    if data.len() < VAULT_MAGIC.len() + 1 {
        bail!("Vault file is too short or corrupted");
    }
    if &data[..VAULT_MAGIC.len()] != VAULT_MAGIC {
        bail!("Unrecognized ObsidianRBX vault header");
    }
    match data[VAULT_MAGIC.len()] {
        MODE_DPAPI => Ok(VaultMode::Dpapi),
        MODE_PASSWORD => Ok(VaultMode::Password),
        other => bail!("Unsupported ObsidianRBX vault mode byte: {other:#x}"),
    }
}

/// Derive a 32-byte encryption key using Argon2id v1.3 (64 MiB, 3 iterations, 1 lane).
fn derive_obsidian_key(password: &[u8], salt: &[u8; 16]) -> Result<Zeroizing<[u8; 32]>> {
    let params = Params::new(65_536, 3, 1, Some(32))
        .map_err(|e| anyhow!("Invalid Argon2id parameters: {e}"))?;
    let argon2 = Argon2::new(Algorithm::Argon2id, Version::V0x13, params);
    let mut key = Zeroizing::new([0u8; 32]);
    argon2
        .hash_password_into(password, salt, &mut *key)
        .map_err(|e| anyhow!("Argon2id key derivation failed: {e}"))?;
    Ok(key)
}

/// Encrypt plaintext JSON into an ObsidianRBX Vault v1 binary blob.
pub fn encrypt_vault(plaintext: &[u8], mode: &VaultMode, password: Option<&str>) -> Result<Vec<u8>> {
    let mut out = Vec::with_capacity(VAULT_MAGIC.len() + 1 + 40 + plaintext.len() + 32);
    out.extend_from_slice(VAULT_MAGIC);

    match mode {
        VaultMode::Dpapi => {
            out.push(MODE_DPAPI);
            let protected = dpapi_protect_current_user(plaintext, OBSIDIAN_DPAPI_ENTROPY)?;
            out.extend_from_slice(&protected);
        }
        VaultMode::Password => {
            let pw = password.ok_or_else(|| anyhow!("Password is required for password vault mode"))?;
            if pw.len() < 4 {
                bail!("Master password must be at least 4 characters long");
            }
            out.push(MODE_PASSWORD);
            let mut salt = [0u8; 16];
            let mut nonce_bytes = [0u8; 24];
            rand::thread_rng().fill_bytes(&mut salt);
            rand::thread_rng().fill_bytes(&mut nonce_bytes);

            let key = derive_obsidian_key(pw.as_bytes(), &salt)?;
            let cipher = XChaCha20Poly1305::new((&*key).into());
            let ciphertext = cipher
                .encrypt(XNonce::from_slice(&nonce_bytes), plaintext)
                .map_err(|_| anyhow!("XChaCha20-Poly1305 encryption failed"))?;

            out.extend_from_slice(&salt);
            out.extend_from_slice(&nonce_bytes);
            out.extend_from_slice(&ciphertext);
        }
    }

    Ok(out)
}

/// Decrypt an ObsidianRBX Vault v1 binary blob into plaintext UTF-8 bytes.
pub fn decrypt_vault(data: &[u8], password: Option<&str>) -> Result<(VaultMode, Zeroizing<Vec<u8>>)> {
    let mode = inspect_vault_mode(data)?;
    let body = &data[VAULT_MAGIC.len() + 1..];

    match mode {
        VaultMode::Dpapi => {
            let plain = dpapi_unprotect(body, OBSIDIAN_DPAPI_ENTROPY)?;
            Ok((VaultMode::Dpapi, Zeroizing::new(plain)))
        }
        VaultMode::Password => {
            if body.len() < 16 + 24 + 16 {
                bail!("Corrupted password-encrypted vault payload");
            }
            let pw = password.ok_or_else(|| anyhow!("Master password required to unlock vault"))?;
            let salt: [u8; 16] = body[0..16].try_into().unwrap();
            let nonce_bytes = &body[16..40];
            let ciphertext = &body[40..];

            let key = derive_obsidian_key(pw.as_bytes(), &salt)?;
            let cipher = XChaCha20Poly1305::new((&*key).into());
            let plain = cipher
                .decrypt(XNonce::from_slice(nonce_bytes), ciphertext)
                .map_err(|_| anyhow!("Incorrect master password or corrupted vault"))?;
            Ok((VaultMode::Password, Zeroizing::new(plain)))
        }
    }
}

/// Check if a legacy RAM `AccountData.json` file is password-encrypted (libsodium header).
pub fn is_legacy_ram_password_locked(data: &[u8]) -> bool {
    data.len() >= LEGACY_RAM_HEADER.len() && &data[..LEGACY_RAM_HEADER.len()] == LEGACY_RAM_HEADER
}

/// Decrypt and parse a legacy Roblox Account Manager `AccountData.json` file.
/// Supports all three legacy RAM formats:
/// 1. Password-locked (`libsodium`: `RAMHeader[64] || salt[16] || nonce[24] || XSalsa20-Poly1305(SHA512(pw) -> Argon2i v1.3 Moderate)`)
/// 2. Default Windows DPAPI (`AccountManager.Entropy` 56 bytes)
/// 3. Plaintext JSON fallback
pub fn decrypt_legacy_ram_accounts(
    data: &[u8],
    password: Option<&str>,
) -> Result<(String, Vec<LegacyRamAccount>)> {
    if data.is_empty() {
        bail!("Legacy RAM AccountData.json file is empty");
    }

    if is_legacy_ram_password_locked(data) {
        let pw = password
            .filter(|s| !s.is_empty())
            .ok_or_else(|| anyhow!("PASSWORD_REQUIRED: This legacy RAM vault is password-encrypted"))?;

        if data.len() < 64 + 16 + 24 + 16 {
            bail!("Legacy password-encrypted RAM vault is truncated");
        }

        let salt = &data[64..80];
        let nonce = &data[80..104];
        let ciphertext = &data[104..];

        // Exact replication of Sodium.NET:
        // 1) byte[] hash = CryptoHash.Hash(password)  -> SHA-512 (64 bytes)
        let pw_sha512 = Zeroizing::new(Sha512::digest(pw.as_bytes()).to_vec());

        // 2) PasswordHash.ArgonHashBinary(hash, salt, StrengthArgon.Moderate=1, 32)
        //    -> Argon2i v1.3, memlimit=134,217,728 bytes (131,072 KiB), opslimit=6, p=1
        let params = Params::new(131_072, 6, 1, Some(32))
            .map_err(|e| anyhow!("Argon2i params error: {e}"))?;
        let argon2i = Argon2::new(Algorithm::Argon2i, Version::V0x13, params);
        let mut key = Zeroizing::new([0u8; 32]);
        argon2i
            .hash_password_into(&pw_sha512, salt, &mut *key)
            .map_err(|e| anyhow!("Legacy RAM Argon2i derivation failed: {e}"))?;

        // 3) SecretBox.Open(ciphertext, nonce, key) -> XSalsa20-Poly1305
        let cipher = XSalsa20Poly1305::new((&*key).into());
        let plaintext = Zeroizing::new(
            cipher
                .decrypt(nonce.into(), ciphertext)
                .map_err(|_| anyhow!("Incorrect legacy RAM vault password"))?,
        );

        let accounts: Vec<LegacyRamAccount> = serde_json::from_slice(&plaintext)
            .context("Decrypted legacy RAM vault JSON could not be parsed")?;
        return Ok(("Legacy RAM (libsodium Password)".to_string(), accounts));
    }

    // Try DPAPI with RAM's 56-byte entropy
    if let Ok(plain) = dpapi_unprotect(data, LEGACY_RAM_DPAPI_ENTROPY) {
        let plain = Zeroizing::new(plain);
        if let Ok(accounts) = serde_json::from_slice::<Vec<LegacyRamAccount>>(&plain) {
            return Ok(("Legacy RAM (Windows DPAPI)".to_string(), accounts));
        }
    }

    // Try plaintext UTF-8 JSON
    if let Ok(accounts) = serde_json::from_slice::<Vec<LegacyRamAccount>>(data) {
        return Ok(("Legacy RAM (Plaintext JSON)".to_string(), accounts));
    }

    bail!("Unable to decrypt or parse legacy AccountData.json (not a valid DPAPI, libsodium, or JSON RAM file)")
}

/// Hash a Bearer API token with SHA-256 (hex lowercase) so raw tokens are never stored in settings.
pub fn sha256_hex(input: &str) -> String {
    hex::encode(Sha256::digest(input.as_bytes()))
}

/// Generate a cryptographically random 32-byte hex Bearer token (`orb_<64 hex chars>`).
pub fn generate_api_token() -> String {
    let mut bytes = [0u8; 32];
    rand::thread_rng().fill_bytes(&mut bytes);
    format!("orb_{}", hex::encode(bytes))
}

#[cfg(windows)]
pub fn dpapi_protect_current_user(data: &[u8], entropy: &[u8]) -> Result<Vec<u8>> {
    use windows::core::PCWSTR;
    use windows::Win32::Foundation::LocalFree;
    use windows::Win32::Security::Cryptography::{
        CryptProtectData, CRYPTPROTECT_UI_FORBIDDEN, CRYPT_INTEGER_BLOB,
    };

    let in_blob = CRYPT_INTEGER_BLOB {
        cbData: data.len() as u32,
        pbData: data.as_ptr() as *mut u8,
    };
    let entropy_blob = CRYPT_INTEGER_BLOB {
        cbData: entropy.len() as u32,
        pbData: entropy.as_ptr() as *mut u8,
    };
    let mut out_blob = CRYPT_INTEGER_BLOB::default();

    unsafe {
        CryptProtectData(
            &in_blob,
            PCWSTR::null(),
            Some(&entropy_blob),
            None,
            None,
            CRYPTPROTECT_UI_FORBIDDEN, // CurrentUser scope ONLY (never LocalMachine!)
            &mut out_blob,
        )
        .map_err(|e| anyhow!("Windows DPAPI CryptProtectData failed: {e}"))?;

        let result =
            std::slice::from_raw_parts(out_blob.pbData, out_blob.cbData as usize).to_vec();
        let _ = LocalFree(windows::Win32::Foundation::HLOCAL(out_blob.pbData as _));
        Ok(result)
    }
}

#[cfg(windows)]
pub fn dpapi_unprotect(data: &[u8], entropy: &[u8]) -> Result<Vec<u8>> {
    use windows::Win32::Foundation::LocalFree;
    use windows::Win32::Security::Cryptography::{
        CryptUnprotectData, CRYPTPROTECT_UI_FORBIDDEN, CRYPT_INTEGER_BLOB,
    };

    let in_blob = CRYPT_INTEGER_BLOB {
        cbData: data.len() as u32,
        pbData: data.as_ptr() as *mut u8,
    };
    let entropy_blob = CRYPT_INTEGER_BLOB {
        cbData: entropy.len() as u32,
        pbData: entropy.as_ptr() as *mut u8,
    };
    let mut out_blob = CRYPT_INTEGER_BLOB::default();

    unsafe {
        CryptUnprotectData(
            &in_blob,
            None,
            Some(&entropy_blob),
            None,
            None,
            CRYPTPROTECT_UI_FORBIDDEN,
            &mut out_blob,
        )
        .map_err(|e| anyhow!("Windows DPAPI CryptUnprotectData failed: {e}"))?;

        let result =
            std::slice::from_raw_parts(out_blob.pbData, out_blob.cbData as usize).to_vec();
        let _ = LocalFree(windows::Win32::Foundation::HLOCAL(out_blob.pbData as _));
        Ok(result)
    }
}

#[cfg(not(windows))]
pub fn dpapi_protect_current_user(_data: &[u8], _entropy: &[u8]) -> Result<Vec<u8>> {
    bail!("Windows DPAPI is only supported on Windows")
}

#[cfg(not(windows))]
pub fn dpapi_unprotect(_data: &[u8], _entropy: &[u8]) -> Result<Vec<u8>> {
    bail!("Windows DPAPI is only supported on Windows")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn roundtrip_obsidian_password_vault() {
        let payload = br#"{"accounts":[{"username":"TestUser"}]}"#;
        let enc = encrypt_vault(payload, &VaultMode::Password, Some("SuperSecret123")).unwrap();
        assert_eq!(inspect_vault_mode(&enc).unwrap(), VaultMode::Password);
        let (mode, dec) = decrypt_vault(&enc, Some("SuperSecret123")).unwrap();
        assert_eq!(mode, VaultMode::Password);
        assert_eq!(&*dec, payload);
        assert!(decrypt_vault(&enc, Some("WrongPass")).is_err());
    }

    #[cfg(windows)]
    #[test]
    fn roundtrip_obsidian_dpapi_vault() {
        let payload = br#"{"accounts":[{"username":"DpapiUser"}]}"#;
        let enc = encrypt_vault(payload, &VaultMode::Dpapi, None).unwrap();
        assert_eq!(inspect_vault_mode(&enc).unwrap(), VaultMode::Dpapi);
        let (mode, dec) = decrypt_vault(&enc, None).unwrap();
        assert_eq!(mode, VaultMode::Dpapi);
        assert_eq!(&*dec, payload);
    }

    #[test]
    fn legacy_ram_libsodium_decryption_matches_spec() {
        let password = "RamTestPassword!";
        let json = br#"[{"Valid":true,"SecurityToken":"_|WARNING:test","Username":"Builder","UserID":12345,"Group":"Main"}]"#;
        let salt = [7u8; 16];
        let nonce = [9u8; 24];
        let pw_sha512 = Sha512::digest(password.as_bytes());
        let params = Params::new(131_072, 6, 1, Some(32)).unwrap();
        let argon2i = Argon2::new(Algorithm::Argon2i, Version::V0x13, params);
        let mut key = [0u8; 32];
        argon2i
            .hash_password_into(&pw_sha512, &salt, &mut key)
            .unwrap();
        let cipher = XSalsa20Poly1305::new((&key).into());
        let ct = cipher.encrypt((&nonce).into(), json.as_ref()).unwrap();

        let mut blob = Vec::new();
        blob.extend_from_slice(LEGACY_RAM_HEADER);
        blob.extend_from_slice(&salt);
        blob.extend_from_slice(&nonce);
        blob.extend_from_slice(&ct);

        assert!(is_legacy_ram_password_locked(&blob));
        let (fmt, accounts) = decrypt_legacy_ram_accounts(&blob, Some(password)).unwrap();
        assert!(fmt.contains("libsodium"));
        assert_eq!(accounts.len(), 1);
        assert_eq!(accounts[0].username, "Builder");
        assert_eq!(accounts[0].user_id, 12345);
        assert_eq!(accounts[0].security_token, "_|WARNING:test");
    }
}
