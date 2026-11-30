//! base64 编解码（标准字母表，RFC 4648，带 `=` 补位）。
//!
//! 【为什么手写而不加 `base64` crate】新增运行时依赖需要先向人类申请（红线 12），
//! 而这段编解码逻辑各二十行、有单测向量钉死，不成比例。
//!
//! 编码/解码同居一处、共用同一份字母表——分家在两个文件里，
//! 字母表改一处漏一处的事故只是时间问题。
//! 编码器此前在 export.rs / export_html.rs / share/mod.rs 各有一份同义副本
//! （靠注释约定「改一处要改三处」防漂移），收敛后只此一份。

/// base64 编码（标准字母表 + `=` 填充）。
pub(crate) fn encode_base64(input: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(input.len().div_ceil(3) * 4);
    for chunk in input.chunks(3) {
        let b0 = chunk[0] as u32;
        let b1 = chunk.get(1).copied().unwrap_or(0) as u32;
        let b2 = chunk.get(2).copied().unwrap_or(0) as u32;
        let triple = (b0 << 16) | (b1 << 8) | b2;
        out.push(TABLE[(triple >> 18) as usize & 0x3F] as char);
        out.push(TABLE[(triple >> 12) as usize & 0x3F] as char);
        out.push(if chunk.len() > 1 {
            TABLE[(triple >> 6) as usize & 0x3F] as char
        } else {
            '='
        });
        out.push(if chunk.len() > 2 {
            TABLE[triple as usize & 0x3F] as char
        } else {
            '='
        });
    }
    out
}

/// 解码标准 base64（跳过空白，遇 `=` 即停）。
///
/// `pub(crate)` 而不是私有：`capture.rs` 解 CDP 截图返回体要用同一套逻辑。
/// 那边一度各自持有一份逐字相同的副本 —— 两份实现意味着将来只修其中一份，
/// 而这种「解码差一位」的缺陷在产物上表现为整张图/整份 PDF 损坏，极难倒查。
pub(crate) fn decode_base64(input: &str) -> Result<Vec<u8>, String> {
    // 4 个字符出 3 字节，先按上界预分配，避免几 MB 的 PDF 反复扩容
    let mut out = Vec::with_capacity(input.len() / 4 * 3 + 3);
    let mut buffer: u32 = 0;
    let mut bits: u32 = 0;

    for (index, byte) in input.bytes().enumerate() {
        if byte.is_ascii_whitespace() {
            continue;
        }
        if byte == b'=' {
            break;
        }
        let value = base64_value(byte)
            .ok_or_else(|| format!("base64 第 {index} 字节非法：0x{byte:02x}"))?;
        buffer = (buffer << 6) | u32::from(value);
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out.push(((buffer >> bits) & 0xff) as u8);
        }
    }
    Ok(out)
}

/// 标准 base64 字母表的反查。非法字符返回 None。
fn base64_value(byte: u8) -> Option<u8> {
    match byte {
        b'A'..=b'Z' => Some(byte - b'A'),
        b'a'..=b'z' => Some(byte - b'a' + 26),
        b'0'..=b'9' => Some(byte - b'0' + 52),
        b'+' => Some(62),
        b'/' => Some(63),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::{decode_base64, encode_base64};

    /* ── 编码（RFC 4648 官方向量，随 export_html.rs 副本迁入） ── */

    /// RFC 4648 第 10 节的官方测试向量。
    #[test]
    fn encodes_base64_per_rfc4648() {
        assert_eq!(encode_base64(b""), "");
        assert_eq!(encode_base64(b"f"), "Zg==");
        assert_eq!(encode_base64(b"fo"), "Zm8=");
        assert_eq!(encode_base64(b"foo"), "Zm9v");
        assert_eq!(encode_base64(b"foob"), "Zm9vYg==");
        assert_eq!(encode_base64(b"fooba"), "Zm9vYmE=");
        assert_eq!(encode_base64(b"foobar"), "Zm9vYmFy");
        // 高位字节不能被符号扩展成负数
        assert_eq!(encode_base64(&[0xff, 0xfe, 0xfd]), "//79");
    }

    /* ── 解码（随 export.rs / capture.rs 副本迁入） ── */

    /// base64：三种余数长度 + 中文多字节都要正确还原。
    #[test]
    fn decodes_base64_payloads() {
        assert_eq!(decode_base64("").expect("空串合法"), Vec::<u8>::new());
        assert_eq!(decode_base64("TWFu").expect("无填充"), b"Man".to_vec());
        assert_eq!(decode_base64("TWE=").expect("一个填充"), b"Ma".to_vec());
        assert_eq!(decode_base64("TQ==").expect("两个填充"), b"M".to_vec());
        assert_eq!(
            decode_base64("SGVsbG8sIOS4lueVjA==").expect("含中文"),
            "Hello, 世界".as_bytes().to_vec()
        );
        // CDP 返回体是单行，但换行容错不该让整份 PDF 报废
        assert_eq!(decode_base64("TWFu\n").expect("含换行"), b"Man".to_vec());
    }

    /// 非法字符必须报错而不是静默产出一份坏 PDF。
    #[test]
    fn rejects_invalid_base64() {
        let err = decode_base64("TW@u").expect_err("非法字符应报错");
        assert!(err.contains("非法"));
    }

    /// PDF 头四字节应为 %PDF —— 兜底路线落盘前的自检基准（这里只验解码链路本身）。
    #[test]
    fn decodes_pdf_magic() {
        assert_eq!(
            decode_base64("JVBERi0=").expect("PDF 魔数"),
            b"%PDF-".to_vec()
        );
    }

    /// share/mod.rs 编码副本原有的对拍（同一组向量），随迁原样保留。
    mod from_share {
        use super::super::encode_base64;

        #[test]
        fn encodes_base64_per_rfc4648() {
            assert_eq!(encode_base64(b""), "");
            assert_eq!(encode_base64(b"f"), "Zg==");
            assert_eq!(encode_base64(b"fo"), "Zm8=");
            assert_eq!(encode_base64(b"foo"), "Zm9v");
            assert_eq!(encode_base64(b"foob"), "Zm9vYg==");
            assert_eq!(encode_base64(b"fooba"), "Zm9vYmE=");
            assert_eq!(encode_base64(b"foobar"), "Zm9vYmFy");
            assert_eq!(encode_base64(&[0xff, 0xfe, 0xfd]), "//79");
        }
    }

    /// capture.rs 解码副本原有的对拍（向量是 export.rs 版的子集：无中文），
    /// 随迁原样保留——两处断言集的出入本身就是当年双副本漂移的证据。
    mod from_capture {
        use super::super::decode_base64;

        /// base64：三种余数长度 + 中文多字节都要正确还原。
        #[test]
        fn decodes_base64_payloads() {
            assert_eq!(decode_base64("").expect("空串合法"), Vec::<u8>::new());
            assert_eq!(decode_base64("TWFu").expect("无填充"), b"Man".to_vec());
            assert_eq!(decode_base64("TWE=").expect("一个填充"), b"Ma".to_vec());
            assert_eq!(decode_base64("TQ==").expect("两个填充"), b"M".to_vec());
            assert_eq!(decode_base64("TWFu\n").expect("含换行"), b"Man".to_vec());
        }

        /// 非法字符必须报错而不是静默产出一张坏图。
        #[test]
        fn rejects_invalid_base64() {
            let err = decode_base64("TW@u").expect_err("非法字符应报错");
            assert!(err.contains("非法"));
        }
    }
}
