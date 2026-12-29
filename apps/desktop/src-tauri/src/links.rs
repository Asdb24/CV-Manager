//! Opening CV web links in the computer's default browser from the application window only.

use std::net::IpAddr;

use tauri::{State, WebviewWindow};

use crate::{native, Shell};

const MAX_URL_BYTES: usize = 2048;
const MAX_HOST_BYTES: usize = 253;
const MAX_LABEL_BYTES: usize = 63;
const FORBIDDEN_BYTES: &[u8] = br#""\<>`^{|}"#;

fn allowed_byte(byte: u8) -> bool {
    byte.is_ascii_graphic() && !FORBIDDEN_BYTES.contains(&byte)
}

fn is_dns_label(label: &str) -> bool {
    !label.is_empty()
        && label.len() <= MAX_LABEL_BYTES
        && !label.starts_with('-')
        && !label.ends_with('-')
        && label
            .bytes()
            .all(|byte| byte.is_ascii_lowercase() || byte.is_ascii_digit() || byte == b'-')
}

fn is_ipv4_part(label: &str) -> bool {
    if label.is_empty() {
        return false;
    }
    if label.bytes().all(|byte| byte.is_ascii_digit()) {
        return true;
    }
    label
        .strip_prefix("0x")
        .is_some_and(|hex| hex.bytes().all(|byte| byte.is_ascii_hexdigit()))
}

fn is_ip_host(host: &str) -> bool {
    if host.parse::<IpAddr>().is_ok() {
        return true;
    }
    let Some(last) = host.rsplit('.').next() else {
        return true;
    };
    is_ipv4_part(last)
}

/// Only plain `https://` or `http://` web URLs with a public DNS host and no shell-unsafe
/// characters may open.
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
    if authority.is_empty()
        || authority.contains('@')
        || authority.contains('[')
        || authority.contains(']')
    {
        return false;
    }
    let host = match authority.split_once(':') {
        Some((name, port)) => {
            if !port.bytes().all(|byte| byte.is_ascii_digit())
                || !port.parse::<u16>().is_ok_and(|p| p > 0)
            {
                return false;
            }
            name
        }
        None => authority,
    };
    if host.is_empty() || host.len() > MAX_HOST_BYTES || !host.contains('.') {
        return false;
    }
    let lower = host.to_ascii_lowercase();
    if lower == "localhost" || lower.ends_with(".localhost") || is_ip_host(&lower) {
        return false;
    }
    lower.split('.').all(is_dns_label)
}

/// Opens a checked web URL in the system browser; only the application window may ask.
#[tauri::command]
pub async fn open_link(
    window: WebviewWindow,
    shell: State<'_, Shell>,
    url: String,
) -> Result<(), String> {
    shell.paths_for(&window, "LINK")?;
    if !openable(&url) {
        return Err("LINK_REFUSED".into());
    }
    let opened = tauri::async_runtime::spawn_blocking(move || native::open_in_browser(&url))
        .await
        .map_err(|_| "LINK_FAILED".to_string())?;
    if !opened {
        return Err("LINK_FAILED".into());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::{openable, MAX_HOST_BYTES, MAX_LABEL_BYTES, MAX_URL_BYTES};

    #[test]
    fn accepts_plain_http_and_https_web_urls() {
        for url in [
            "https://github.com/ung-vien-mau",
            "http://example.com/cv",
            "https://example.com:1/a",
            "https://example.com:8080/path?tab=1#section",
            "https://example.com:65535/a",
            "https://example.com/@ung-vien-mau/du-an_(v1)",
            "https://vn.linkedin.com/in/ung-vien-mau",
            "https://example.com/d%E1%BB%B1-%C3%A1n",
            "https://0x7f.com/x",
            "https://localhost.example.com/cv",
            "https://xn--bcher-kva.example.com/cv",
        ] {
            assert!(openable(url), "{url}");
        }
        let prefix = "https://example.com/";
        let exact = format!("{prefix}{}", "a".repeat(MAX_URL_BYTES - prefix.len()));
        assert_eq!(exact.len(), MAX_URL_BYTES);
        assert!(openable(&exact));

        let max_label = format!("https://{}.com/", "a".repeat(MAX_LABEL_BYTES));
        assert!(openable(&max_label));

        let host_253 = format!(
            "{}.{}.{}.{}.com",
            "a".repeat(63),
            "b".repeat(63),
            "c".repeat(63),
            "d".repeat(57),
        );
        assert_eq!(host_253.len(), MAX_HOST_BYTES);
        assert!(openable(&format!("https://{host_253}/")));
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
            "http://LOCALHOST/x",
            "http://sub.localhost/x",
            "https://a.LOCALHOST/x",
            "https://a.b.localhost:8080/x",
            "http://127.0.0.1:8127/live",
            "http://169.254.169.254/latest/meta-data/",
            "http://0.0.0.0/",
            "http://192.168.1.1/",
            "http://127.1/",
            "http://127.0.1/",
            "http://0177.0.0.1/",
            "http://0x7f.0.0.1/",
            "http://0X7F.0.0.1/",
            "http://127.0x.0x.0x1:8127/",
            "http://0x7f.0x.0x1/",
            "http://0x.0x.0x.0x/",
            "http://2130706433/",
            "http://0x7f000001/",
            "http://[::1]/",
            "http://[::ffff:127.0.0.1]/",
            "http://[fe80::1%25eth0]/",
            "https://.example.com/x",
            "https://example.com./x",
            "https://example..com/x",
            "https://[a.b]/",
            "https://-.-/",
            "https://-a.com/",
            "https://a-.com/",
            "https://a'b;c&d.com/",
            "https://a%00.com/",
            "https://a_b.com/",
            "https://user@example.com/x",
            "https://user:pass@example.com/x",
            "https://example.com:/x",
            "https://example.com:0/x",
            "https://example.com:65536/x",
            "https://example.com:999999999/x",
            "https://example.com:+80/x",
            "https://example.com:80:90/x",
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

        let too_long_label = format!("https://{}.com/", "a".repeat(MAX_LABEL_BYTES + 1));
        assert!(!openable(&too_long_label));

        let host_254 = format!(
            "{}.{}.{}.{}.com",
            "a".repeat(63),
            "b".repeat(63),
            "c".repeat(63),
            "d".repeat(58),
        );
        assert_eq!(host_254.len(), MAX_HOST_BYTES + 1);
        assert!(!openable(&format!("https://{host_254}/")));
    }
}
