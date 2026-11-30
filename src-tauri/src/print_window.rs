//! 打印 / 长图共用的隐藏渲染窗口生命周期：建窗 → 注入任务 → 等就绪 → 回收。
//!
//! 收敛自 `export.rs` 与 `capture.rs` 各持一份的同构副本——两边开的其实是**同一扇**
//! `print` 窗（label 同、前后端契约同），只是尺寸与就绪超时不同，故全部参数化：
//! * **窗口尺寸**由调用方给：PDF / 打印给 A4 整页（`export::PRINT_WINDOW_WIDTH/HEIGHT`），
//!   长图给「版式宽 × 视口高」（宽度直接决定 CSS 视口，见 capture 调用点注释）；
//! * **就绪超时**由调用方给（秒）：PDF 20s（`export::PRINT_READY_TIMEOUT_SECS`）、
//!   长图 60s（`capture::CAPTURE_READY_TIMEOUT_SECS`）——长图要把整篇文档一次性
//!   布局出来，没有分页可以偷懒，预算更宽。
//!
//! 留在调用方的私有件：注入任务结构体（`export::PrintJob` / `capture::CaptureJob`，
//! 字段名对齐是前后端契约）与额外的就绪通道（`export::arm_headless_done`）。

use std::sync::mpsc;
use std::time::Duration;

use serde::Serialize;
use tauri::AppHandle;

use crate::error::AppResult;

/// 前端渲染完成信号的事件名（前后端契约，前端 `render/printTemplate.ts` 负责 emit）。
pub const PRINT_READY_EVENT: &str = "PRINT_READY";

/// 打印 / 渲染窗口的 label。
///
/// **必须同步给 `src-tauri/capabilities/`**：Tauri 2 的 ACL 按窗口 label 授权，
/// 没有任何 capability 覆盖该 label 时，这扇窗口连 `plugin:event|emit` 都调不动，
/// PRINT_READY 永远发不出来（表现为每次导出都等满就绪超时）。
pub const PRINT_WINDOW_LABEL: &str = "print";

/// 注入到打印窗口的任务全局变量名。
/// **必须与 `src/render/printTemplate.ts` 的 `PRINT_JOB_GLOBAL` 逐字一致。**
pub const PRINT_JOB_GLOBAL: &str = "__MDNAONAO_PRINT_JOB__";

/// 窗口标题。打印与长图共用同一扇隐藏窗，标题只此一份（两个副本原值相同）。
///
/// 窗口本身是隐藏的，但系统打印对话框会以宿主窗口的标题作为任务名，
/// 打印队列里显示 "print" 会很奇怪；任务管理器里也不该显示 "print"。
/// （Rust 侧没有 i18n 文件，这里是产品名而非可译文案。）
const WINDOW_TITLE: &str = "MDNaonao";

/// 关掉旧窗口后、建新窗口前的让路时间（毫秒）。
/// 窗口销毁是异步排队的，紧接着用同一个 label 建窗有概率撞上「label 已存在」。
const WINDOW_RECYCLE_MS: u64 = 120;

/// 组装注入脚本。`Object.freeze` 只是表明「这是只读输入」，防不住恶意页面，
/// 但这扇窗里跑的就是我们自己的前端，要防的是无意中被改写。
pub(crate) fn build_job_script<T: Serialize>(job: &T) -> AppResult<String> {
    let json = serde_json::to_string(job)?;
    Ok(format!(
        "window.{PRINT_JOB_GLOBAL} = Object.freeze({json});"
    ))
}

/// 关掉打印 / 渲染窗口；返回「原本是否存在一扇」。幂等，可以随便多调。
pub(crate) fn close_render_window(app: &AppHandle) -> bool {
    use tauri::Manager;

    let Some(window) = app.get_webview_window(PRINT_WINDOW_LABEL) else {
        return false;
    };
    if let Err(err) = window.close() {
        tracing::warn!(%err, "关闭打印/渲染窗口失败（可能已被销毁）");
    }
    true
}

/// 建一扇隐藏的打印 / 渲染窗口并加载应用自身页面。
///
/// 三个刻意为之的选项（两份原副本一致）：
/// * `visible(false)`：导出期间主窗口不该被打扰——不抢焦点、不闪窗（M0-① 已验证隐藏窗口
///   照样能被 PrintToPdf 正确渲染并出图）；
/// * `focused(false)`：`visible(false)` 只管画不画，不管抢不抢焦点，两个都要给；
/// * `skip_taskbar(true)`：否则任务栏会闪出一个没有内容的空图标。
pub(crate) async fn open_render_window<T: Serialize>(
    app: &AppHandle,
    job: &T,
    width: f64,
    height: f64,
) -> AppResult<()> {
    use tauri::{WebviewUrl, WebviewWindowBuilder};

    // 上一次的残留（典型来源：打印对话框还没到 linger 时限）必须先清掉，
    // 否则同 label 建窗会直接失败。
    if close_render_window(app) {
        tokio::time::sleep(Duration::from_millis(WINDOW_RECYCLE_MS)).await;
    }

    let script = build_job_script(job)?;
    WebviewWindowBuilder::new(
        app,
        PRINT_WINDOW_LABEL,
        WebviewUrl::App("index.html".into()),
    )
    .title(WINDOW_TITLE)
    .inner_size(width, height)
    .visible(false)
    .focused(false)
    .skip_taskbar(true)
    .initialization_script(script)
    .build()?;

    // 任务字段（source / mode / include_toc 等）不进这条日志：两个调用方的字段集不同，
    // 而各自的「开始」日志已带全量入参，这里只钉住窗口尺寸这一公共事实。
    tracing::info!(label = PRINT_WINDOW_LABEL, width, height, "打印/渲染窗口已创建（隐藏）");
    Ok(())
}

/// 先挂 PRINT_READY 监听，返回接收端。
///
/// **必须在建窗口之前调用**：前端可能在窗口 build 返回之前就渲染完并 emit，
/// 而 Tauri 不重放事件，晚挂一步就等成超时。
pub(crate) fn arm_render_ready(app: &AppHandle) -> mpsc::Receiver<()> {
    use tauri::Listener;

    let (tx, rx) = mpsc::channel::<()>();
    // once 而不是 listen：一次导出只需要一个信号，用完自动摘除。
    // 若本次超时，这个监听会残留到下一次 emit 才被消费——那时 Sender 已随本次
    // 调用一起析构，send 失败即静默丢弃，不会抢走后续导出的信号（emit 会通知所有监听）。
    app.once(PRINT_READY_EVENT, move |_event| {
        let _ = tx.send(());
    });
    rx
}

/// 等 PRINT_READY。超时/通道断开返回 false，由调用方决定「照常继续 + warn」。
pub(crate) async fn await_render_ready(rx: mpsc::Receiver<()>, ready_timeout_secs: u64) -> bool {
    let timeout = Duration::from_secs(ready_timeout_secs);
    // 回调在主线程触发，这里必须在阻塞线程上等，否则会把主线程堵死
    match tauri::async_runtime::spawn_blocking(move || rx.recv_timeout(timeout)).await {
        Ok(Ok(())) => true,
        Ok(Err(_)) => false,
        Err(err) => {
            tracing::warn!(%err, "等待 PRINT_READY 的任务失败");
            false
        }
    }
}

/// 建窗 + 等就绪的公共前半段（export 两处调用 + capture 一处调用）。
///
/// 超时**不算失败**：只 warn 后按现状继续——半张产物总比什么都没有强，
/// 且失败模式在日志里可查。建窗失败才返回 Err（就绪与否靠返回值之外的
/// 日志体现，与合并前的行为一致）。
pub(crate) async fn prepare_render_window<T: Serialize>(
    app: &AppHandle,
    job: &T,
    width: f64,
    height: f64,
    ready_timeout_secs: u64,
) -> AppResult<()> {
    let ready_rx = arm_render_ready(app);
    open_render_window(app, job, width, height).await?;

    if await_render_ready(ready_rx, ready_timeout_secs).await {
        tracing::info!("打印/渲染窗口已就绪（PRINT_READY）");
    } else {
        tracing::warn!(
            timeout_secs = ready_timeout_secs,
            label = PRINT_WINDOW_LABEL,
            "未等到 PRINT_READY，按当前页面状态继续；\
             常见原因：渲染卡住，或 capabilities 未覆盖打印窗口 label（emit 被 ACL 拒绝）"
        );
    }
    Ok(())
}
