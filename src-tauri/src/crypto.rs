use aes_gcm::{
    aead::{Aead, KeyInit},
    Aes256Gcm, Nonce,
};
use argon2::{Algorithm, Argon2, Params, Version};
use rand::{rngs::OsRng, RngCore};
use zeroize::{Zeroize, ZeroizeOnDrop};

use crate::error::{AppError, AppResult};

pub const KEY_LEN: usize = 32;
pub const SALT_LEN: usize = 16;
pub const NONCE_LEN: usize = 12;
pub const TAG_LEN: usize = 16;
pub const VERIFIER_PLAIN: &[u8] = b"rijibu-ok";

/// Reasonable desktop defaults: 64 MiB, 3 iterations, 1 thread.
pub const DEFAULT_M_KIB: u32 = 64 * 1024;
pub const DEFAULT_T_COST: u32 = 3;
pub const DEFAULT_P_COST: u32 = 1;

#[derive(Clone, Zeroize, ZeroizeOnDrop)]
pub struct MasterKey(pub [u8; KEY_LEN]);

impl MasterKey {
    pub fn as_bytes(&self) -> &[u8; KEY_LEN] {
        &self.0
    }
}

#[derive(Clone, Debug)]
pub struct KdfParams {
    pub m_cost: u32,
    pub t_cost: u32,
    pub p_cost: u32,
}

impl Default for KdfParams {
    fn default() -> Self {
        Self {
            m_cost: DEFAULT_M_KIB,
            t_cost: DEFAULT_T_COST,
            p_cost: DEFAULT_P_COST,
        }
    }
}

pub fn random_bytes(len: usize) -> Vec<u8> {
    let mut buf = vec![0u8; len];
    OsRng.fill_bytes(&mut buf);
    buf
}

pub fn random_salt() -> [u8; SALT_LEN] {
    let mut salt = [0u8; SALT_LEN];
    OsRng.fill_bytes(&mut salt);
    salt
}

pub fn derive_key(password: &str, salt: &[u8], params: &KdfParams) -> AppResult<MasterKey> {
    let argon_params = Params::new(params.m_cost, params.t_cost, params.p_cost, Some(KEY_LEN))
        .map_err(|_| AppError::msg("无法根据密码生成钥匙，请再试一次。"))?;
    let argon = Argon2::new(Algorithm::Argon2id, Version::V0x13, argon_params);
    let mut key = [0u8; KEY_LEN];
    argon
        .hash_password_into(password.as_bytes(), salt, &mut key)
        .map_err(|_| AppError::msg("无法根据密码生成钥匙，请再试一次。"))?;
    Ok(MasterKey(key))
}

fn cipher(key: &MasterKey) -> AppResult<Aes256Gcm> {
    Aes256Gcm::new_from_slice(key.as_bytes())
        .map_err(|_| AppError::msg("无法打开加密。"))
}

/// Returns nonce || ciphertext+tag
pub fn encrypt(key: &MasterKey, plaintext: &[u8]) -> AppResult<Vec<u8>> {
    let cipher = cipher(key)?;
    let mut nonce_bytes = [0u8; NONCE_LEN];
    OsRng.fill_bytes(&mut nonce_bytes);
    let nonce = Nonce::from_slice(&nonce_bytes);
    let mut out = Vec::with_capacity(NONCE_LEN + plaintext.len() + TAG_LEN);
    out.extend_from_slice(&nonce_bytes);
    let ct = cipher
        .encrypt(nonce, plaintext)
        .map_err(|_| AppError::msg("保存时加密失败，请再试一次。"))?;
    out.extend_from_slice(&ct);
    Ok(out)
}

pub fn decrypt(key: &MasterKey, packed: &[u8]) -> AppResult<Vec<u8>> {
    if packed.len() < NONCE_LEN + TAG_LEN {
        return Err(AppError::WrongPassword);
    }
    let (nonce_bytes, ct) = packed.split_at(NONCE_LEN);
    let cipher = cipher(key)?;
    let nonce = Nonce::from_slice(nonce_bytes);
    cipher
        .decrypt(nonce, ct)
        .map_err(|_| AppError::WrongPassword)
}

pub fn make_verifier(key: &MasterKey) -> AppResult<Vec<u8>> {
    encrypt(key, VERIFIER_PLAIN)
}

pub fn check_verifier(key: &MasterKey, packed: &[u8]) -> AppResult<()> {
    let plain = decrypt(key, packed)?;
    if plain.as_slice() == VERIFIER_PLAIN {
        Ok(())
    } else {
        Err(AppError::WrongPassword)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn test_params() -> KdfParams {
        // Faster params for unit tests only.
        KdfParams {
            m_cost: 8 * 1024,
            t_cost: 1,
            p_cost: 1,
        }
    }

    #[test]
    fn encrypt_roundtrip_and_wrong_key_fails() {
        let salt = random_salt();
        let key = derive_key("correct-horse", &salt, &test_params()).unwrap();
        let packed = encrypt(&key, b"secret diary line").unwrap();
        let out = decrypt(&key, &packed).unwrap();
        assert_eq!(out, b"secret diary line");

        let other = derive_key("wrong-phrase", &salt, &test_params()).unwrap();
        assert!(decrypt(&other, &packed).is_err());
    }

    #[test]
    fn verifier_detects_wrong_password() {
        let salt = random_salt();
        let key = derive_key("alpha", &salt, &test_params()).unwrap();
        let ver = make_verifier(&key).unwrap();
        check_verifier(&key, &ver).unwrap();
        let other = derive_key("beta", &salt, &test_params()).unwrap();
        assert!(check_verifier(&other, &ver).is_err());
    }
}
