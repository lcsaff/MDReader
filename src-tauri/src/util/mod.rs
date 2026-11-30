//! 跨模块公用纯工具：不依赖业务状态、两个以上模块各自持有一份副本的小函数。
//!
//! 收敛进来的前提是副本行为逐对 diff 过：一致才合并；有差异的参数化或保留双变体，
//! 差异写进函数 doc。搬移只动位置与 import，不改逻辑。

pub mod b64;
pub mod fs;

use crate::error::{AppError, AppResult};

/// 在阻塞线程池上跑 `task`（[`tauri::async_runtime::spawn_blocking`] 的错误映射封装）。
///
/// 【为什么收这一处】JoinError（阻塞任务 panic / 线程池调度失败）漏掉映射就会把
/// `JoinError` 的 `Display` 直接漏给前端；此前十几个调用点各手抄一遍
/// `.map_err(|err| AppError::native(format!("…：{err}")))`，是否记日志全凭手误。
///
/// 约定：失败时先 `tracing::error!` 留底（阻塞任务 panic 是必须留痕的事故），
/// 再映射成 `"{what}：{err}"` 的 [`AppError`]——`what` 由调用方给，用户可见的
/// 错误文案逐字不变。
///
/// 返回值是 `task` 的原样返回，两种闭包形态通吃：
/// 闭包回 `AppResult<T>` 就 `.await?` 解掉外层、把内层结果交回调用方；
/// 闭包回纯 `T` 就直接 `.await`，本身就是 `AppResult<T>`。
pub(crate) async fn run_blocking<T, F>(what: &str, task: F) -> AppResult<T>
where
    F: FnOnce() -> T + Send + 'static,
    T: Send + 'static,
{
    tauri::async_runtime::spawn_blocking(task).await.map_err(|err| {
        tracing::error!(%err, "{what}");
        AppError::native(format!("{what}：{err}"))
    })
}
