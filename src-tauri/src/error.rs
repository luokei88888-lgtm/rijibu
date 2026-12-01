use serde::Serialize;

#[derive(Debug, thiserror::Error)]
pub enum AppError {
    #[error("{0}")]
    Message(String),
    #[error("密码不对。")]
    WrongPassword,
    #[error("还没有打开日记。")]
    Locked,
    #[error("找不到以前的日记。")]
    VaultMissing,
    #[error("{0}")]
    Io(String),
}

impl AppError {
    pub fn msg(text: impl Into<String>) -> Self {
        Self::Message(text.into())
    }
}

impl From<std::io::Error> for AppError {
    fn from(err: std::io::Error) -> Self {
        Self::Io(match err.kind() {
            std::io::ErrorKind::NotFound => "找不到这个文件或文件夹。".to_string(),
            std::io::ErrorKind::PermissionDenied => "没有权限读写这个位置。".to_string(),
            _ => "读写文件时出了问题，请再试一次。".to_string(),
        })
    }
}

impl Serialize for AppError {
    fn serialize<S: serde::Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        serializer.serialize_str(&self.to_string())
    }
}

pub type AppResult<T> = Result<T, AppError>;
