use serde::Deserialize;
use std::io::Read;
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

const MESSAGE_ID_MAX: usize = 400;
const WEB_URL_MAX: usize = 2000;
const TEXT_MAX: usize = 300;
const FAILED: &str = "failed";
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
const OUTLOOK_WAIT: Duration = Duration::from_secs(30);

#[derive(Deserialize, Debug, Default)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct MailRequest {
    message_id: Option<String>,
    web_url: Option<String>,
    subject: Option<String>,
    from: Option<String>,
}

#[derive(Debug, PartialEq, Eq)]
struct Mail {
    message_id: Option<String>,
    web_url: Option<String>,
    subject: String,
    sender: String,
}

#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
#[derive(Debug, PartialEq, Eq, Clone, Copy)]
pub enum Opened {
    AppleMail,
    Outlook,
    Web,
    WebFallback,
}

impl Opened {
    fn word(self) -> &'static str {
        match self {
            Opened::AppleMail => "mail",
            Opened::Outlook => "outlook",
            Opened::Web => "web",
            Opened::WebFallback => "web_fallback",
        }
    }
}

#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
#[derive(Debug, PartialEq, Eq, Clone, Copy)]
enum MailApp {
    AppleMail,
    Outlook,
    Other,
}

#[tauri::command]
pub async fn mail_open(request: MailRequest) -> Result<&'static str, String> {
    let mail = checked(request).ok_or_else(|| FAILED.to_string())?;
    tauri::async_runtime::spawn_blocking(move || open(&mail))
        .await
        .map_err(|_| FAILED.to_string())?
        .map(Opened::word)
        .ok_or_else(|| FAILED.to_string())
}

fn checked(request: MailRequest) -> Option<Mail> {
    let message_id = match request.message_id {
        Some(raw) => Some(message_id(&raw)?),
        None => None,
    };
    let web_url = match request.web_url {
        Some(raw) => Some(web_url(&raw)?),
        None => None,
    };
    if message_id.is_none() && web_url.is_none() {
        return None;
    }
    Some(Mail {
        message_id,
        web_url,
        subject: plain_text(request.subject.as_deref().unwrap_or("")),
        sender: sender_address(request.from.as_deref().unwrap_or("")),
    })
}

fn is_atext(c: char) -> bool {
    c.is_ascii_alphanumeric() || "!#$%&'*+/=?^_`{|}~-.".contains(c)
}

fn message_id(raw: &str) -> Option<String> {
    let trimmed = raw.trim();
    let bare = trimmed
        .strip_prefix('<')
        .and_then(|inner| inner.strip_suffix('>'))
        .unwrap_or(trimmed);
    if bare.len() > MESSAGE_ID_MAX || bare.starts_with('-') {
        return None;
    }
    let (left, right) = bare.split_once('@')?;
    let left_ok = (1..=200).contains(&left.len()) && left.chars().all(is_atext);
    let right_ok = if let Some(literal) = right
        .strip_prefix('[')
        .and_then(|inner| inner.strip_suffix(']'))
    {
        (1..=200).contains(&literal.len())
            && literal.chars().all(|c| matches!(c, '!'..='Z' | '^'..='~'))
    } else {
        (1..=200).contains(&right.len()) && right.chars().all(is_atext)
    };
    (left_ok && right_ok).then(|| bare.to_string())
}

fn web_url(raw: &str) -> Option<String> {
    if raw.len() > WEB_URL_MAX {
        return None;
    }
    let url = tauri::Url::parse(raw.trim()).ok()?;
    let plain = url.scheme() == "https"
        && url.host_str().is_some_and(|host| !host.is_empty())
        && url.username().is_empty()
        && url.password().is_none();
    plain.then(|| url.to_string())
}

fn plain_text(raw: &str) -> String {
    let spaced: String = raw
        .chars()
        .map(|c| if c.is_control() { ' ' } else { c })
        .collect();
    spaced.trim().chars().take(TEXT_MAX).collect()
}

fn sender_address(raw: &str) -> String {
    let text = plain_text(raw);
    let inner = match (text.rfind('<'), text.rfind('>')) {
        (Some(start), Some(end)) if start < end => &text[start + 1..end],
        _ => text.as_str(),
    };
    let address = inner.trim();
    let looks_like = address.split_once('@').is_some_and(|(local, domain)| {
        !local.is_empty() && domain.contains('.') && !address.contains(char::is_whitespace)
    });
    if looks_like {
        address.to_string()
    } else {
        String::new()
    }
}

#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
fn apple_mail_url(id: &str) -> String {
    use percent_encoding::{utf8_percent_encode, AsciiSet, NON_ALPHANUMERIC};
    const KEPT: &AsciiSet = &NON_ALPHANUMERIC
        .remove(b'@')
        .remove(b'.')
        .remove(b'-')
        .remove(b'_');
    format!("message://%3C{}%3E", utf8_percent_encode(id, KEPT))
}

#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
fn mail_app_of(bundle_id: &str) -> MailApp {
    match bundle_id.to_ascii_lowercase().as_str() {
        "com.apple.mail" => MailApp::AppleMail,
        "com.microsoft.outlook" => MailApp::Outlook,
        _ => MailApp::Other,
    }
}

fn open(mail: &Mail) -> Option<Opened> {
    #[cfg(target_os = "macos")]
    if let Some(id) = mail.message_id.as_deref() {
        match macos::default_mail_app().map(|bundle| mail_app_of(&bundle)) {
            Some(MailApp::AppleMail) => {
                if open_url(&apple_mail_url(id)) {
                    return Some(Opened::AppleMail);
                }
            }
            Some(MailApp::Outlook) if !macos::is_new_outlook() => {
                if macos::outlook_open(id, &mail.subject, &mail.sender) {
                    return Some(Opened::Outlook);
                }
                return web(mail, Opened::WebFallback);
            }
            _ => {}
        }
    }
    web(mail, Opened::Web)
}

fn web(mail: &Mail, opened: Opened) -> Option<Opened> {
    let url = mail.web_url.as_deref()?;
    open_url(url).then_some(opened)
}

fn open_url(url: &str) -> bool {
    tauri_plugin_opener::open_url(url, None::<&str>).is_ok()
}

#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
fn run_for(program: &str, args: &[&str], wait: Duration) -> Option<String> {
    let mut child = Command::new(program)
        .args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .ok()?;
    let started = Instant::now();
    let status = loop {
        match child.try_wait() {
            Ok(Some(status)) => break status,
            Ok(None) if started.elapsed() < wait => std::thread::sleep(Duration::from_millis(100)),
            _ => {
                let _ = child.kill();
                let _ = child.wait();
                return None;
            }
        }
    };
    let mut out = String::new();
    child.stdout.take()?.read_to_string(&mut out).ok()?;
    status.success().then(|| out.trim().to_string())
}

#[cfg(target_os = "macos")]
mod macos {
    use super::{run_for, OUTLOOK_WAIT};
    use objc2_app_kit::NSWorkspace;
    use objc2_foundation::{NSBundle, NSString, NSURL};
    use std::time::Duration;

    pub fn default_mail_app() -> Option<String> {
        let link = NSURL::URLWithString(&NSString::from_str("mailto:"))?;
        let workspace = NSWorkspace::sharedWorkspace();
        let app = workspace.URLForApplicationToOpenURL(&link)?;
        let bundle = NSBundle::bundleWithURL(&app)?;
        bundle.bundleIdentifier().map(|id| id.to_string())
    }

    pub fn is_new_outlook() -> bool {
        run_for(
            "/usr/bin/defaults",
            &["read", "com.microsoft.Outlook", "IsRunningNewOutlook"],
            Duration::from_secs(5),
        )
        .is_some_and(|value| value == "1")
    }

    const OUTLOOK_SCRIPT: &str = r#"on run argv
	set wantedId to item 2 of argv
	set wantedSubject to item 3 of argv
	set wantedSender to item 4 of argv
	if wantedSubject is "" then return "missing"
	set needle to "<" & wantedId & ">"
	tell application id "com.microsoft.Outlook"
		set candidates to {}
		try
			set candidates to (every message whose subject is wantedSubject)
		end try
		repeat with candidate in candidates
			try
				if (headers of candidate) contains needle then
					open candidate
					activate
					return "found"
				end if
			end try
		end repeat
		if wantedSender is not "" then
			set fromSender to {}
			repeat with candidate in candidates
				try
					if (address of (sender of candidate)) is wantedSender then set end of fromSender to (contents of candidate)
				end try
			end repeat
			if (count of fromSender) is 1 then
				open (item 1 of fromSender)
				activate
				return "found"
			end if
		end if
	end tell
	return "missing"
end run"#;

    pub fn outlook_open(id: &str, subject: &str, sender: &str) -> bool {
        run_for(
            "/usr/bin/osascript",
            &["-e", OUTLOOK_SCRIPT, "fauve", id, subject, sender],
            OUTLOOK_WAIT,
        )
        .is_some_and(|answer| answer == "found")
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const GMAIL_ID: &str = "CAJ8x+Yq=abc_123.def@mail.gmail.com";

    #[test]
    fn reads_a_message_id_with_or_without_brackets() {
        assert_eq!(message_id(GMAIL_ID).as_deref(), Some(GMAIL_ID));
        assert_eq!(
            message_id(&format!(" <{GMAIL_ID}> ")).as_deref(),
            Some(GMAIL_ID)
        );
        assert_eq!(
            message_id("abc@[127.0.0.1]").as_deref(),
            Some("abc@[127.0.0.1]")
        );
    }

    #[test]
    fn refuses_what_is_not_a_message_id() {
        let long = format!("{}@example.com", "a".repeat(201));
        for bad in [
            "",
            "no-at-sign",
            "a@b@c",
            "@x.example",
            "abc@",
            "a b@example.com",
            "a\"b@example.com",
            "a\\b@example.com",
            "a<b@example.com",
            "<<a@example.com>>",
            "-oops@example.com",
            "a\n@example.com",
            "a@[b\\c]",
            "a@exa mple.com",
            "é@example.com",
            long.as_str(),
        ] {
            assert_eq!(message_id(bad), None, "{bad:?}");
        }
    }

    #[test]
    fn keeps_only_a_plain_https_link() {
        assert_eq!(
            web_url("https://mail.google.com/mail/u/0/#inbox/abc").as_deref(),
            Some("https://mail.google.com/mail/u/0/#inbox/abc")
        );
        let long = format!("https://example.com/{}", "a".repeat(2000));
        for bad in [
            "http://mail.google.com/",
            "mailto:a@example.com",
            "javascript:alert(1)",
            "message://%3Ca@b%3E",
            "file:///etc/passwd",
            "https://user:pass@mail.google.com/",
            "not a url",
            long.as_str(),
        ] {
            assert_eq!(web_url(bad), None, "{bad:?}");
        }
    }

    #[test]
    fn needs_an_id_or_a_link_and_refuses_a_bad_one() {
        assert!(checked(MailRequest::default()).is_none());
        assert!(checked(MailRequest {
            message_id: Some("nope".into()),
            web_url: Some("https://mail.google.com/".into()),
            ..MailRequest::default()
        })
        .is_none());
        assert!(checked(MailRequest {
            message_id: Some(GMAIL_ID.into()),
            web_url: Some("mailto:a@example.com".into()),
            ..MailRequest::default()
        })
        .is_none());
        assert_eq!(
            checked(MailRequest {
                message_id: Some(format!("<{GMAIL_ID}>")),
                web_url: None,
                subject: Some("Invoice\noverdue".into()),
                from: Some("Billing <billing@example.com>".into()),
            }),
            Some(Mail {
                message_id: Some(GMAIL_ID.into()),
                web_url: None,
                subject: "Invoice overdue".into(),
                sender: "billing@example.com".into(),
            })
        );
    }

    #[test]
    fn refuses_unknown_fields() {
        let parsed: Result<MailRequest, _> =
            serde_json::from_str(r#"{"messageId":"a@b","url":"file:///"}"#);
        assert!(parsed.is_err());
    }

    #[test]
    fn reads_the_sender_address_only() {
        assert_eq!(sender_address("Ann <ann@example.com>"), "ann@example.com");
        assert_eq!(sender_address("ann@example.com"), "ann@example.com");
        assert_eq!(sender_address("Ann Example"), "");
        assert_eq!(sender_address("<not an address>"), "");
    }

    #[test]
    fn encodes_the_apple_mail_url() {
        assert_eq!(
            apple_mail_url(GMAIL_ID),
            "message://%3CCAJ8x%2BYq%3Dabc_123.def@mail.gmail.com%3E"
        );
        assert_eq!(
            apple_mail_url("a'b/c@[1.2.3.4]"),
            "message://%3Ca%27b%2Fc@%5B1.2.3.4%5D%3E"
        );
    }

    #[test]
    fn knows_the_two_mail_apps_by_bundle_id() {
        assert_eq!(mail_app_of("com.apple.mail"), MailApp::AppleMail);
        assert_eq!(mail_app_of("com.microsoft.Outlook"), MailApp::Outlook);
        assert_eq!(mail_app_of("com.readdle.smartemail-Mac"), MailApp::Other);
    }

    #[cfg(unix)]
    #[test]
    fn runs_a_program_without_a_shell_and_stops_a_slow_one() {
        assert_eq!(
            run_for("/bin/echo", &["$(id)", ";", "ok"], Duration::from_secs(5)).as_deref(),
            Some("$(id) ; ok")
        );
        let started = Instant::now();
        assert_eq!(
            run_for("/bin/sleep", &["5"], Duration::from_millis(200)),
            None
        );
        assert!(started.elapsed() < Duration::from_secs(3));
        assert_eq!(run_for("/bin/false", &[], Duration::from_secs(5)), None);
    }
}
