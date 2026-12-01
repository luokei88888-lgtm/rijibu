//! Allowlist sanitizer for diary HTML.
//! Keeps typography, text-align, images, and tables; drops scripts and handlers.

const ALLOWED: &[&str] = &[
    "p", "br", "h1", "h2", "strong", "b", "em", "i", "ul", "ol", "li", "blockquote", "hr",
    "img", "table", "thead", "tbody", "tfoot", "tr", "th", "td", "colgroup", "col", "div",
];

const VOID: &[&str] = &["br", "hr", "img", "col"];

const DROP_WITH_CONTENT: &[&str] = &[
    "script", "style", "iframe", "object", "embed", "link", "meta", "noscript", "svg", "form",
    "input", "textarea", "button", "select",
];

pub fn sanitize_html(html: &str) -> String {
    let rewritten = rewrite_images(html);
    filter_html(&rewritten)
}

fn rewrite_images(html: &str) -> String {
    let mut rest = html;
    let mut out = String::new();
    while let Some(start) = rest.find("<img") {
        out.push_str(&rest[..start]);
        if let Some(end_rel) = rest[start..].find('>') {
            let mut tag = rest[start..start + end_rel + 1].to_string();
            if let Some(id) = raw_attr(&tag, "data-attachment-id") {
                if let Some(src) = raw_attr(&tag, "src") {
                    if src.starts_with("data:") || src.starts_with("blob:") {
                        tag = tag.replace(&format!("src=\"{src}\""), &format!("src=\"attachment:{id}\""));
                        tag = tag.replace(&format!("src='{src}'"), &format!("src=\"attachment:{id}\""));
                    }
                } else {
                    tag = tag.replace("<img", &format!("<img src=\"attachment:{id}\""));
                }
            }
            out.push_str(&tag);
            rest = &rest[start + end_rel + 1..];
        } else {
            out.push_str(&rest[start..]);
            return out;
        }
    }
    out.push_str(rest);
    out
}

fn filter_html(html: &str) -> String {
    let bytes = html.as_bytes();
    let mut i = 0;
    let mut out = String::new();
    while i < bytes.len() {
        if bytes[i] == b'<' {
            if html[i..].starts_with("<!--") {
                if let Some(end) = html[i + 4..].find("-->") {
                    i = i + 4 + end + 3;
                    continue;
                }
                break;
            }
            let rest = &html[i..];
            let close_rel = match rest.find('>') {
                Some(v) => v,
                None => {
                    out.push_str(&escape_text(&html[i..]));
                    break;
                }
            };
            let raw_tag = &rest[..=close_rel];
            i += close_rel + 1;
            let is_close = raw_tag.starts_with("</");
            let name = tag_name(raw_tag);
            if name.is_empty() {
                continue;
            }
            if DROP_WITH_CONTENT.contains(&name.as_str()) {
                if !is_close && !raw_tag.ends_with("/>") && !VOID.contains(&name.as_str()) {
                    let closer = format!("</{name}");
                    if let Some(end) = html[i..].to_ascii_lowercase().find(&closer) {
                        if let Some(gt) = html[i + end..].find('>') {
                            i = i + end + gt + 1;
                        } else {
                            i = html.len();
                        }
                    } else {
                        i = html.len();
                    }
                }
                continue;
            }
            if !ALLOWED.contains(&name.as_str()) {
                continue;
            }
            if is_close {
                out.push_str("</");
                out.push_str(&name);
                out.push('>');
                continue;
            }
            if name == "div" {
                let class = raw_attr(raw_tag, "class").unwrap_or_default();
                if class.split_whitespace().all(|c| c != "tableWrapper") {
                    continue;
                }
            }
            let self_close = raw_tag.ends_with("/>") || VOID.contains(&name.as_str());
            out.push('<');
            out.push_str(&name);
            out.push_str(&allowed_attrs(raw_tag, &name));
            if self_close && VOID.contains(&name.as_str()) {
                out.push_str(" />");
            } else {
                out.push('>');
            }
        } else {
            let next = html[i..].find('<').unwrap_or(html.len() - i);
            out.push_str(&html[i..i + next]);
            i += next;
        }
    }
    out
}

fn tag_name(tag: &str) -> String {
    let body = tag.trim_start_matches('<').trim_start_matches('/').trim_end_matches('>').trim_end_matches('/');
    let name = body.split(|c: char| c.is_whitespace()).next().unwrap_or("");
    name.trim().to_ascii_lowercase()
}

fn raw_attr(tag: &str, name: &str) -> Option<String> {
    let lower = tag.to_ascii_lowercase();
    let key_dq = format!("{name}=\"");
    let key_sq = format!("{name}='");
    if let Some(idx) = lower.find(&key_dq) {
        let start = idx + key_dq.len();
        let end = tag[start..].find('"')?;
        return Some(tag[start..start + end].to_string());
    }
    if let Some(idx) = lower.find(&key_sq) {
        let start = idx + key_sq.len();
        let end = tag[start..].find('\'')?;
        return Some(tag[start..start + end].to_string());
    }
    None
}

fn allowed_attrs(tag: &str, name: &str) -> String {
    let mut out = String::new();
    if matches!(name, "p" | "h1" | "h2" | "li" | "blockquote" | "td" | "th" | "div") {
        if let Some(style) = raw_attr(tag, "style") {
            if let Some(clean) = sanitize_style(&style) {
                out.push_str(&format!(" style=\"{clean}\""));
            }
        }
        if let Some(align) = raw_attr(tag, "data-text-align") {
            if matches!(align.as_str(), "left" | "center" | "right") {
                out.push_str(&format!(" data-text-align=\"{align}\""));
            }
        }
    }
    if matches!(name, "td" | "th") {
        if let Some(v) = raw_attr(tag, "colspan") {
            if is_small_int(&v) {
                out.push_str(&format!(" colspan=\"{v}\""));
            }
        }
        if let Some(v) = raw_attr(tag, "rowspan") {
            if is_small_int(&v) {
                out.push_str(&format!(" rowspan=\"{v}\""));
            }
        }
        if let Some(v) = raw_attr(tag, "colwidth") {
            if is_safe_colwidth(&v) {
                out.push_str(&format!(" colwidth=\"{}\"", escape_attr(&v)));
            }
        }
    }
    if name == "col" {
        if let Some(v) = raw_attr(tag, "span") {
            if is_small_int(&v) {
                out.push_str(&format!(" span=\"{v}\""));
            }
        }
    }
    if name == "div" {
        if let Some(class) = raw_attr(tag, "class") {
            if class.split_whitespace().any(|c| c == "tableWrapper") {
                out.push_str(" class=\"tableWrapper\"");
            }
        }
    }
    if name == "img" {
        if let Some(id) = raw_attr(tag, "data-attachment-id") {
            if is_safe_id(&id) {
                out.push_str(&format!(" data-attachment-id=\"{}\"", escape_attr(&id)));
            }
        }
        if let Some(src) = raw_attr(tag, "src") {
            if is_safe_src(&src) {
                out.push_str(&format!(" src=\"{}\"", escape_attr(&src)));
            }
        }
        if let Some(alt) = raw_attr(tag, "alt") {
            out.push_str(&format!(" alt=\"{}\"", escape_attr(&alt)));
        }
    }
    out
}

fn sanitize_style(style: &str) -> Option<String> {
    for part in style.split(';') {
        let part = part.trim();
        if part.is_empty() {
            continue;
        }
        let (k, v) = part.split_once(':')?;
        if k.trim().eq_ignore_ascii_case("text-align") {
            let v = v.trim().to_ascii_lowercase();
            if matches!(v.as_str(), "left" | "center" | "right") {
                return Some(format!("text-align: {v}"));
            }
        }
    }
    None
}

fn is_small_int(v: &str) -> bool {
    let t = v.trim();
    if t.is_empty() || t.len() > 3 {
        return false;
    }
    t.chars().all(|c| c.is_ascii_digit()) && t.parse::<u16>().map(|n| n >= 1 && n <= 99).unwrap_or(false)
}

fn is_safe_colwidth(v: &str) -> bool {
    !v.is_empty()
        && v.len() < 80
        && v.chars().all(|c| c.is_ascii_digit() || c == ',' || c == ' ' || c == '.')
}

fn is_safe_id(v: &str) -> bool {
    !v.is_empty()
        && v.len() < 80
        && v.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

fn is_safe_src(v: &str) -> bool {
    let t = v.trim();
    if t.is_empty() || t.len() > 200 {
        return false;
    }
    let lower = t.to_ascii_lowercase();
    if lower.starts_with("javascript:") || lower.starts_with("data:") || lower.starts_with("blob:") {
        return false;
    }
    t.starts_with("attachment:") || t.starts_with("http://") || t.starts_with("https://")
}

fn escape_attr(v: &str) -> String {
    v.replace('&', "&amp;")
        .replace('"', "&quot;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
}

fn escape_text(v: &str) -> String {
    v.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keeps_text_align_and_tables() {
        let html = r#"<p style="text-align: center">居中的一句</p><table><tbody><tr><td colspan="1" rowspan="1">窗边的茶</td><td></td><td></td></tr><tr><td></td><td></td><td></td></tr><tr><td></td><td></td><td></td></tr></tbody></table>"#;
        let out = sanitize_html(html);
        assert!(out.contains("text-align: center"), "{out}");
        assert!(out.contains("<table>"), "{out}");
        assert!(out.contains("<tbody>"), "{out}");
        assert!(out.contains("<tr>"), "{out}");
        assert!(out.contains("<td"), "{out}");
        assert!(out.contains("窗边的茶"), "{out}");
        assert!(out.contains("colspan=\"1\""), "{out}");
    }

    #[test]
    fn drops_scripts_and_handlers() {
        let html = r#"<p onclick="alert(1)" style="text-align: right; color: red">安全</p><script>alert(1)</script><p>还在</p>"#;
        let out = sanitize_html(html);
        assert!(out.contains("text-align: right"), "{out}");
        assert!(out.contains("安全"), "{out}");
        assert!(out.contains("还在"), "{out}");
        assert!(!out.to_ascii_lowercase().contains("script"), "{out}");
        assert!(!out.contains("onclick"), "{out}");
        assert!(!out.contains("alert"), "{out}");
        assert!(!out.contains("color"), "{out}");
    }

    #[test]
    fn rewrites_blob_image_and_keeps_attachment() {
        let html = r#"<p>图</p><img src="blob:https://local/abc" data-attachment-id="att-1" alt="花">"#;
        let out = sanitize_html(html);
        assert!(out.contains("src=\"attachment:att-1\""), "{out}");
        assert!(out.contains("data-attachment-id=\"att-1\""), "{out}");
        assert!(!out.contains("blob:"), "{out}");
    }
}
