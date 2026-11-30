//! 文件系统小工具：相对路径补全、原子写、围栏标记解析、Windows 路径归一化比较键。
//!
//! 收敛自 files.rs / export_html.rs / obsidian.rs / settings.rs / shell_integ.rs 的
//! 逐字/近逐字副本；有行为差异的两组（路径比较键、原子写的重量级变体）保留双变体，
//! 差异记录在各自 doc——先逐对 diff 过，不盲目统一。

use std::ffi::OsString;
use std::fs;
use std::io::Write as _;
use std::path::{Path, PathBuf};

use crate::error::{AppError, AppResult};

/// 相对路径按当前工作目录补全；不做 `canonicalize`——它会返回 `\\?\C:\…`
/// 这种 UNC 前缀，explorer 与前端展示都不认。
pub(crate) fn to_absolute(path: &Path) -> PathBuf {
    if path.is_absolute() {
        return path.to_path_buf();
    }
    std::env::current_dir()
        .map(|cwd| cwd.join(path))
        .unwrap_or_else(|_| path.to_path_buf())
}

/// 写临时文件并强制落盘。`sync_all` 不能省：`write_all` 只保证数据进了内核页缓存，
/// 之后 rename 再断电，磁盘上仍可能是一个长度为 0 的文件。
fn write_all_synced(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    let mut file = fs::File::create(path)?;
    file.write_all(bytes)?;
    file.sync_all()
}

/// 原子写文件：先写同目录下的 `<name>.tmp`，`sync_all` 落盘后再 `rename` 覆盖目标。
///
/// 为什么必须这样：直接 `File::create` + `write_all` 会先把目标文件截断为 0 字节，
/// 此刻断电/崩溃就得到一个空的 `settings.json`——用户所有偏好归零。
/// Windows 上 [`std::fs::rename`] 走 `MoveFileExW(MOVEFILE_REPLACE_EXISTING)`，
/// 同卷内是原子替换：读者要么看到旧内容，要么看到新内容，不会看到半截文件。
/// 临时文件与目标同目录，保证同卷（跨卷 rename 会退化成复制，失去原子性）。
pub(crate) fn write_atomic(path: &Path, bytes: &[u8]) -> AppResult<()> {
    let dir = path
        .parent()
        .ok_or_else(|| AppError::config(format!("目标路径没有父目录：{}", path.display())))?;
    fs::create_dir_all(dir)?;

    let file_name = path
        .file_name()
        .ok_or_else(|| AppError::config(format!("目标路径不是文件：{}", path.display())))?;
    let mut tmp_name = file_name.to_os_string();
    tmp_name.push(".tmp");
    let tmp = dir.join(tmp_name);

    if let Err(err) = write_all_synced(&tmp, bytes) {
        let _ = fs::remove_file(&tmp);
        return Err(err.into());
    }

    if let Err(err) = fs::rename(&tmp, path) {
        // rename 失败要清掉临时文件，否则用户目录里会残留 settings.json.tmp
        let _ = fs::remove_file(&tmp);
        return Err(err.into());
    }

    Ok(())
}

/// 原子写的轻量变体：写 `<目标><tmp_suffix>` 后 rename 覆盖，失败清掉临时文件。
///
/// 与 [`write_atomic`] 的差异（保留双变体，勿合并）：不 `sync_all`、不建父目录、
/// 临时后缀由调用方指定——`obsidian` 刻意用 `.mdnaonao-tmp`，让失败残留物在用户的
/// Vault 里一眼可认领。导出/导入产物的丢弃成本低，不值得付 fsync 的系统调用。
/// 合并自 export_html.rs 与 obsidian.rs 两份逐字同构的副本。
pub(crate) fn write_atomic_with_suffix(
    target: &Path,
    bytes: &[u8],
    tmp_suffix: &str,
) -> AppResult<()> {
    let mut tmp: OsString = target.as_os_str().to_os_string();
    tmp.push(tmp_suffix);
    let tmp = PathBuf::from(tmp);

    std::fs::write(&tmp, bytes)?;
    if let Err(err) = std::fs::rename(&tmp, target) {
        // rename 失败要把临时文件收掉，否则用户的目录里会攒出一堆 .tmp
        let _ = std::fs::remove_file(&tmp);
        return Err(AppError::Io(err));
    }
    Ok(())
}

/// Windows 路径归一化比较键：分隔符统一成 `\` + 全小写。**只用于比较**，不回写。
///
/// 两个语义更强的变体**留在原模块**（行为差异，刻意不合并）：
/// * `files::path_key`：额外裁掉尾部 `\`（`D:\a\` 与 `D:\a` 在最近列表里是同一条）；
/// * `obsidian::normalize_key`：消化 `.`/`..` 且保留 UNC `\\` 前缀（附件引用比对要）。
///
/// 逐对 diff 过：把任何一侧的语义并进来都会改变另一侧的判定结果。
pub(crate) fn normalize_win_path(path: &Path) -> String {
    path.to_string_lossy().replace('/', "\\").to_lowercase()
}

/// 围栏代码块起止标记：行首最多 3 个空格 + 连续 ≥3 个 `` ` `` 或 `~`。
pub(crate) fn fence_marker(line: &str) -> Option<(char, usize)> {
    let body = line.trim_start_matches(' ');
    if line.len() - body.len() > 3 {
        return None;
    }
    let marker = body.chars().next()?;
    if marker != '`' && marker != '~' {
        return None;
    }
    let width = body.chars().take_while(|ch| *ch == marker).count();
    (width >= 3).then_some((marker, width))
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 原子写：能覆盖已有文件，且不留下 `.tmp` 残渣。（随 settings.rs 迁入）
    #[test]
    fn write_atomic_replaces_existing_and_leaves_no_temp() {
        let dir = std::env::temp_dir().join(format!(
            "mdnaonao-settings-test-{}-{:?}",
            std::process::id(),
            std::thread::current().id()
        ));
        let target = dir.join("settings.json");

        write_atomic(&target, b"old").expect("首次写入应成功");
        assert_eq!(fs::read(&target).expect("应能读回"), b"old");

        write_atomic(&target, b"new-and-longer").expect("覆盖写入应成功");
        assert_eq!(fs::read(&target).expect("应能读回"), b"new-and-longer");
        assert!(
            !dir.join("settings.json.tmp").exists(),
            "临时文件必须已被 rename 消耗掉"
        );

        let _ = fs::remove_dir_all(&dir);
    }
}
