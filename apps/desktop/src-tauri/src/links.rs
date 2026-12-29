//! Opening CV web links in the computer's default browser from the application window only.

use tauri::{State, WebviewWindow};

use crate::{native, Shell};

const MAX_URL_BYTES: usize = 2048;
const FORBIDDEN_BYTES: &[u8] = br#""\<>`^{|}"#;

fn allowed_byte(byte: u8) -> bool {
    byte.is_ascii_graphic() && !FORBIDDEN_BYTES.contains(&byte)
}

/// Only plain `https://` or `http://` web URLs with a host and no shell-unsafe characters may open.
fn openable(url: &str) -> bool {
    if url.len() > MAX_URL_BYTES {
        return false;
    }
    let Some(rest) = url
        .strip_prefix("https://")
        .or_else(|| url.strip_prefix("http://"))
    else {
        return false;
    };
    if !url.bytes().all(allowed_byte) {
        return false;
    }
    let authority = rest.split(['/', '?', '#']).next().unwrap_or("");
    if authority.is_empty() || authority.contains('@') {
        return false;
    }
    let host = match authority.split_once(':') {
        Some((name, port)) => {
            if port.is_empty() || !port.bytes().all(|byte| byte.is_ascii_digit()) {
                return false;
            }
            name
        }
        None => authority,
    };
    !host.is_empty()
        && host.contains('.')
        && !host.starts_with('.')
        && !host.ends_with('.')
        && !host.contains("..")
}

/// Opens a checked web URL in the system browser; only the application window may ask.
#[tauri::command]
pub fn open_link(
    window: WebviewWindow,
    shell: State<'_, Shell>,
    url: String,
) -> Result<(), String> {
    shell.paths_for(&window, "LINK")?;
    if !openable(&url) {
        return Err("LINK_REFUSED".into());
    }
    if !native::open_in_browser(&url) {
        return Err("LINK_FAILED".into());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::{openable, MAX_URL_BYTES};

    #[test]
    fn accepts_plain_http_and_https_web_urls() {
        for url in [
            "https://github.com/ung-vien-mau",
            "http://example.com/cv",
            "https://example.com:8080/path?tab=1#section",
            "https://example.com/@ung-vien-mau/du-an_(v1)",
            "https://vn.linkedin.com/in/ung-vien-mau",
            "https://example.com/d%E1%BB%B1-%C3%A1n",
        ] {
            assert!(openable(url), "{url}");
        }
        let prefix = "https://example.com/";
        let exact = format!("{prefix}{}", "a".repeat(MAX_URL_BYTES - prefix.len()));
        assert_eq!(exact.len(), MAX_URL_BYTES);
        assert!(openable(&exact));
    }

    #[test]
    fn refuses_unsafe_schemes_hosts_characters_and_oversized_urls() {
        for url in [
            "",
            "example.com/x",
            "HTTPS://example.com",
            "javascript:alert(1)",
            "file:///C:/Windows/win.ini",
            "mailto:ung-vien-mau@example.com",
            "tel:+84901234567",
            r"\\server\share\cv.pdf",
            "https://",
            "https:///path",
            "https://?query=1",
            "https://localhost/x",
            "https://.example.com/x",
            "https://example.com./x",
            "https://example..com/x",
            "https://user@example.com/x",
            "https://user:pass@example.com/x",
            "https://example.com:/x",
            "https://example.com:abc/x",
            "https://example.com/a b",
            "https://example.com/a\tb",
            "https://example.com/a\nb",
            "https://example.com/a\x07b",
            "https://example.com/dự-án",
            r#"https://example.com/a"b"#,
            r"https://example.com/a\b",
            "https://example.com/a<b",
            "https://example.com/a>b",
            "https://example.com/a`b",
            "https://example.com/a^b",
            "https://example.com/a{b",
            "https://example.com/a|b",
            "https://example.com/a}b",
        ] {
            assert!(!openable(url), "{url}");
        }
        let prefix = "https://example.com/";
        let too_long = format!("{prefix}{}", "a".repeat(MAX_URL_BYTES - prefix.len() + 1));
        assert!(!openable(&too_long));
    }
}
