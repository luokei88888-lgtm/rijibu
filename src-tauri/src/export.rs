use std::fs;
use std::path::Path;

use crate::error::{AppError, AppResult};
use crate::vault::{now_iso, strip_tags, Entry, OpenVault};
use crate::weather::weather_plain_text;

fn weekday_cn(date: &str) -> &'static str {
    // 2026-11-30
    let parts: Vec<i32> = date
        .split('-')
        .filter_map(|s| s.parse().ok())
        .collect();
    if parts.len() != 3 {
        return "";
    }
    let (y, m, d) = (parts[0], parts[1], parts[2]);
    // Sakamoto
    let mut y = y;
    let t = [0, 3, 2, 5, 0, 3, 5, 1, 4, 6, 2, 4];
    if m < 3 {
        y -= 1;
    }
    let w = (y + y / 4 - y / 100 + y / 400 + t[(m as usize) - 1] + d) % 7;
    ["星期日", "星期一", "星期二", "星期三", "星期四", "星期五", "星期六"][w as usize]
}

pub fn format_long_date(date: &str) -> String {
    let parts: Vec<&str> = date.split('-').collect();
    if parts.len() != 3 {
        return date.to_string();
    }
    let y = parts[0];
    let m = parts[1].trim_start_matches('0');
    let d = parts[2].trim_start_matches('0');
    format!("{y}年{m}月{d}日 {}", weekday_cn(date))
}

fn sorted_entries(vault: &OpenVault, from: Option<&str>, to: Option<&str>) -> Vec<Entry> {
    let mut list: Vec<Entry> = vault
        .payload
        .entries
        .values()
        .filter(|e| e.is_written())
        .filter(|e| from.map(|f| e.date.as_str() >= f).unwrap_or(true))
        .filter(|e| to.map(|t| e.date.as_str() <= t).unwrap_or(true))
        .cloned()
        .collect();
    list.sort_by(|a, b| b.date.cmp(&a.date));
    list
}

fn html_tables_to_plain(html: &str) -> String {
    let mut out = String::new();
    let mut rest = html;
    while let Some(start) = rest.to_ascii_lowercase().find("<table") {
        out.push_str(&rest[..start]);
        if let Some(end_rel) = rest[start..].to_ascii_lowercase().find("</table>") {
            let table = &rest[start..start + end_rel + 8];
            out.push('\n');
            out.push_str(&table_plain(table));
            out.push('\n');
            rest = &rest[start + end_rel + 8..];
        } else {
            out.push_str(&rest[start..]);
            return out;
        }
    }
    out.push_str(rest);
    out
}

fn html_tables_to_markdown(html: &str) -> String {
    let mut out = String::new();
    let mut rest = html;
    while let Some(start) = rest.to_ascii_lowercase().find("<table") {
        out.push_str(&rest[..start]);
        if let Some(end_rel) = rest[start..].to_ascii_lowercase().find("</table>") {
            let table = &rest[start..start + end_rel + 8];
            out.push_str("\n\n");
            out.push_str(&table_markdown(table));
            out.push_str("\n\n");
            rest = &rest[start + end_rel + 8..];
        } else {
            out.push_str(&rest[start..]);
            return out;
        }
    }
    out.push_str(rest);
    out
}

fn extract_table_rows(table_html: &str) -> Vec<Vec<String>> {
    let mut rows = Vec::new();
    let mut rest = table_html;
    loop {
        let lower = rest.to_ascii_lowercase();
        let Some(tr_start) = lower.find("<tr") else { break };
        let after_tr = &rest[tr_start..];
        let Some(tr_gt) = after_tr.find('>') else { break };
        let body_start = tr_start + tr_gt + 1;
        let Some(tr_end) = rest[body_start..].to_ascii_lowercase().find("</tr>") else { break };
        let row_html = &rest[body_start..body_start + tr_end];
        let mut cells = Vec::new();
        let mut cell_rest = row_html;
        loop {
            let cl = cell_rest.to_ascii_lowercase();
            let td = cl.find("<td");
            let th = cl.find("<th");
            let start = match (td, th) {
                (Some(a), Some(b)) => Some(a.min(b)),
                (Some(a), None) => Some(a),
                (None, Some(b)) => Some(b),
                _ => None,
            };
            let Some(start) = start else { break };
            let name = if cl[start..].starts_with("<th") { "th" } else { "td" };
            let closer = format!("</{name}>");
            let Some(gt) = cell_rest[start..].find('>') else { break };
            let content_start = start + gt + 1;
            let Some(end) = cell_rest[content_start..].to_ascii_lowercase().find(&closer) else { break };
            let raw = &cell_rest[content_start..content_start + end];
            cells.push(cell_text(raw));
            cell_rest = &cell_rest[content_start + end + closer.len()..];
        }
        if !cells.is_empty() {
            rows.push(cells);
        }
        rest = &rest[body_start + tr_end + 5..];
    }
    rows
}

fn cell_text(html: &str) -> String {
    html_to_plain_basic(
        &html
            .replace("<br>", " ")
            .replace("<br/>", " ")
            .replace("<br />", " "),
    )
    .replace('\n', " ")
    .split_whitespace()
    .collect::<Vec<_>>()
    .join(" ")
}

fn table_plain(table_html: &str) -> String {
    let mut rows = extract_table_rows(table_html);
    for row in &mut rows {
        while row.last().map(|c| c.is_empty()).unwrap_or(false) {
            row.pop();
        }
    }
    rows.retain(|row| row.iter().any(|c| !c.is_empty()));
    if rows.is_empty() {
        return String::new();
    }
    rows.into_iter()
        .map(|row| row.join(" | "))
        .collect::<Vec<_>>()
        .join("\n")
}

fn table_markdown(table_html: &str) -> String {
    let rows = extract_table_rows(table_html);
    if rows.is_empty() {
        return String::new();
    }
    let width = rows.iter().map(|r| r.len()).max().unwrap_or(1).max(1);
    let pad = |row: &[String]| {
        let mut next = row.to_vec();
        while next.len() < width {
            next.push(String::new());
        }
        next
    };
    let line = |row: &[String]| {
        let cells = pad(row)
            .into_iter()
            .map(|c| {
                let t = c.replace('|', "\\|");
                if t.is_empty() { " ".into() } else { t }
            })
            .collect::<Vec<_>>()
            .join(" | ");
        format!("| {cells} |")
    };
    let header = line(&rows[0]);
    let rule = format!(
        "| {} |",
        (0..width).map(|_| "---").collect::<Vec<_>>().join(" | ")
    );
    let body = rows[1..].iter().map(|r| line(r)).collect::<Vec<_>>().join("\n");
    if body.is_empty() {
        format!("{header}\n{rule}")
    } else {
        format!("{header}\n{rule}\n{body}")
    }
}

fn html_to_plain_basic(html: &str) -> String {
    // Keep more line breaks than strip_tags (which collapses whitespace).
    let with = html
        .replace("<br>", "\n")
        .replace("<br/>", "\n")
        .replace("<br />", "\n")
        .replace("</p>", "\n")
        .replace("</h1>", "\n")
        .replace("</h2>", "\n")
        .replace("</li>", "\n")
        .replace("</blockquote>", "\n")
        .replace("<hr>", "\n")
        .replace("<hr/>", "\n")
        .replace("<hr />", "\n");
    let mut out = String::new();
    let mut in_tag = false;
    for ch in with.chars() {
        match ch {
            '<' => in_tag = true,
            '>' => in_tag = false,
            _ if !in_tag => out.push(ch),
            _ => {}
        }
    }
    let text = out
        .replace('\u{00a0}', " ")
        .replace("&nbsp;", " ")
        .replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"");
    let mut cleaned = String::new();
    let mut blank = 0;
    for line in text.lines() {
        let t = line.trim_end();
        if t.trim().is_empty() {
            blank += 1;
            if blank <= 2 {
                cleaned.push('\n');
            }
        } else {
            blank = 0;
            cleaned.push_str(t.trim_start());
            cleaned.push('\n');
        }
    }
    cleaned.trim().to_string()
}

fn html_to_plain(html: &str) -> String {
    html_to_plain_basic(&html_tables_to_plain(html))
}

fn escape_html(text: &str) -> String {
    text.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
}

fn safe_filename(name: &str) -> String {
    let cleaned: String = name
        .chars()
        .map(|c| match c {
            '\\' | '/' | ':' | '*' | '?' | '"' | '<' | '>' | '|' => '_',
            _ => c,
        })
        .collect();
    if cleaned.trim().is_empty() {
        "附件".into()
    } else {
        cleaned
    }
}

fn attachment_dir_for(main: &Path) -> std::path::PathBuf {
    let stem = main
        .file_stem()
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_else(|| "日记簿-导出".into());
    main.parent()
        .unwrap_or_else(|| Path::new("."))
        .join(format!("{stem}-附件"))
}

fn write_attachments(vault: &OpenVault, entries: &[Entry], dir: &Path) -> AppResult<Vec<(String, String, String)>> {
    // returns (date, original name, relative path)
    fs::create_dir_all(dir)?;
    let mut written = Vec::new();
    for e in entries {
        for att in &e.attachments {
            let (_meta, bytes) = vault.read_attachment(&att.id)?;
            let filename = format!("{}-{}", e.date, safe_filename(&att.name));
            let path = dir.join(&filename);
            fs::write(&path, bytes)?;
            written.push((e.date.clone(), att.name.clone(), filename));
        }
    }
    Ok(written)
}

pub fn export_txt(vault: &OpenVault, dest: &Path, from: Option<&str>, to: Option<&str>) -> AppResult<()> {
    let entries = sorted_entries(vault, from, to);
    let att_dir = attachment_dir_for(dest);
    let written = write_attachments(vault, &entries, &att_dir)?;
    let mut parts = vec![
        "日记簿".to_string(),
        "以下是导出的纯文本。这种文件谁打开都能看。".to_string(),
        String::new(),
    ];
    for e in &entries {
        parts.push("————————".into());
        parts.push(format_long_date(&e.date));
        if !e.weather.trim().is_empty() {
            parts.push(format!("天气：{}", weather_plain_text(&e.weather)));
        }
        parts.push(String::new());
        let body = html_to_plain(&e.html);
        if !body.is_empty() {
            parts.push(body);
        }
        for (date, name, file) in written.iter().filter(|(d, _, _)| d == &e.date) {
            let _ = date;
            parts.push(format!("［附件：{name} → {file}］"));
        }
        parts.push(String::new());
    }
    if written.is_empty() {
        let _ = fs::remove_dir(&att_dir);
    }
    let text = parts.join("\n").trim().to_string() + "\n";
    fs::write(dest, text)?;
    Ok(())
}

fn html_to_markdown(html: &str) -> String {
    let mut text = html_tables_to_markdown(html);
    let re_img = regex_lite_img(&mut text);
    let _ = re_img;
    text = replace_tag(&text, "h1", |inner| format!("# {}\n\n", strip_tags(&inner)));
    text = replace_tag(&text, "h2", |inner| format!("## {}\n\n", strip_tags(&inner)));
    text = replace_tag(&text, "blockquote", |inner| {
        html_to_plain(&inner)
            .lines()
            .map(|l| format!("> {l}"))
            .collect::<Vec<_>>()
            .join("\n")
            + "\n\n"
    });
    text = replace_tag(&text, "li", |inner| format!("- {}\n", strip_tags(&inner)));
    text = text.replace("<ul>", "\n").replace("</ul>", "\n").replace("<ol>", "\n").replace("</ol>", "\n");
    text = text.replace("<hr>", "\n\n---\n\n").replace("<hr/>", "\n\n---\n\n").replace("<hr />", "\n\n---\n\n");
    text = text.replace("<br>", "\n").replace("<br/>", "\n").replace("<br />", "\n");
    text = text.replace("</p>", "\n\n");
    text = replace_tag(&text, "strong", |inner| format!("**{}**", strip_tags(&inner)));
    text = replace_tag(&text, "b", |inner| format!("**{}**", strip_tags(&inner)));
    text = replace_tag(&text, "em", |inner| format!("*{}*", strip_tags(&inner)));
    text = replace_tag(&text, "i", |inner| format!("*{}*", strip_tags(&inner)));
    let plain = html_to_plain(&text);
    // html_to_plain already stripped remaining tags
    plain
}

fn regex_lite_img(text: &mut String) -> () {
    // Replace <img ... alt="x" ...> with ［图片：x］
    let src = text.clone();
    let mut out = String::new();
    let mut rest = src.as_str();
    while let Some(start) = rest.find("<img") {
        out.push_str(&rest[..start]);
        if let Some(end_rel) = rest[start..].find('>') {
            let tag = &rest[start..start + end_rel + 1];
            if let Some(alt) = attr(tag, "alt") {
                out.push_str(&format!("\n\n［图片：{alt}］\n\n"));
            } else {
                out.push_str("\n\n［图片］\n\n");
            }
            rest = &rest[start + end_rel + 1..];
        } else {
            out.push_str(&rest[start..]);
            rest = "";
            break;
        }
    }
    out.push_str(rest);
    *text = out;
}

fn attr(tag: &str, name: &str) -> Option<String> {
    let key = format!("{name}=\"");
    let idx = tag.find(&key)?;
    let start = idx + key.len();
    let end = tag[start..].find('"')?;
    Some(tag[start..start + end].to_string())
}

fn replace_tag(text: &str, tag: &str, mut f: impl FnMut(String) -> String) -> String {
    let open = format!("<{tag}");
    let close = format!("</{tag}>");
    let mut rest = text;
    let mut out = String::new();
    while let Some(start) = rest.find(&open) {
        out.push_str(&rest[..start]);
        let after_name = &rest[start + open.len()..];
        let Some(gt) = after_name.find('>') else {
            out.push_str(&rest[start..]);
            return out;
        };
        let inner_start = start + open.len() + gt + 1;
        if let Some(rel) = rest[inner_start..].find(&close) {
            let inner = rest[inner_start..inner_start + rel].to_string();
            out.push_str(&f(inner));
            rest = &rest[inner_start + rel + close.len()..];
        } else {
            out.push_str(&rest[start..]);
            return out;
        }
    }
    out.push_str(rest);
    out
}

pub fn export_md(vault: &OpenVault, dest: &Path, from: Option<&str>, to: Option<&str>) -> AppResult<()> {
    let entries = sorted_entries(vault, from, to);
    let att_dir = attachment_dir_for(dest);
    let written = write_attachments(vault, &entries, &att_dir)?;
    let mut parts = vec![
        "# 日记簿".into(),
        String::new(),
        "> 以下是导出的 Markdown。这种文件谁打开都能看。".into(),
        String::new(),
    ];
    for e in &entries {
        parts.push(format!("## {}", format_long_date(&e.date)));
        if !e.weather.trim().is_empty() {
            parts.push(format!("天气：{}", weather_plain_text(&e.weather)));
        }
        parts.push(String::new());
        let md = html_to_markdown(&e.html);
        if !md.is_empty() {
            parts.push(md);
            parts.push(String::new());
        }
        for (date, name, file) in written.iter().filter(|(d, _, _)| d == &e.date) {
            let _ = date;
            parts.push(format!("- 附件：[{name}]({}/{})", att_dir.file_name().unwrap().to_string_lossy(), file));
        }
        parts.push(String::new());
    }
    if written.is_empty() {
        let _ = fs::remove_dir(&att_dir);
    }
    let text = parts.join("\n").trim().to_string() + "\n";
    fs::write(dest, text)?;
    Ok(())
}

pub fn export_html(vault: &OpenVault, dest: &Path, from: Option<&str>, to: Option<&str>) -> AppResult<()> {
    let entries = sorted_entries(vault, from, to);
    let att_dir = attachment_dir_for(dest);
    let att_dirname = att_dir
        .file_name()
        .unwrap()
        .to_string_lossy()
        .to_string();
    let mut blocks = String::new();
    let mut any_att = false;
    for e in &entries {
        let mut body = e.html.clone();
        // rewrite attachment images to exported files
        let mut files_html = String::new();
        for att in &e.attachments {
            if let Ok((_meta, bytes)) = vault.read_attachment(&att.id) {
                fs::create_dir_all(&att_dir)?;
                any_att = true;
                let filename = format!("{}-{}", e.date, safe_filename(&att.name));
                fs::write(att_dir.join(&filename), &bytes)?;
                let rel = format!("{att_dirname}/{filename}");
                if att.kind == "image" {
                    let needle_id = format!("data-attachment-id=\"{}\"", att.id);
                    // replace src of the matching img if present
                    body = rewrite_img_src(&body, &att.id, &rel);
                    if !body.contains(&needle_id) && !body.contains(&rel) {
                        body.push_str(&format!(
                            "<p><img src=\"{}\" alt=\"{}\"></p>",
                            escape_html(&rel),
                            escape_html(&att.name)
                        ));
                    }
                } else {
                    files_html.push_str(&format!(
                        "<p class=\"file\">附件：<a href=\"{}\">{}</a></p>",
                        escape_html(&rel),
                        escape_html(&att.name)
                    ));
                }
            }
        }
        let weather = if e.weather.trim().is_empty() {
            String::new()
        } else {
            format!(
                "<p class=\"weather\">天气：{}</p>\n  ",
                escape_html(&weather_plain_text(&e.weather))
            )
        };
        blocks.push_str(&format!(
            "<article>\n  <h1>{}</h1>\n  {weather}<div class=\"body\">{body}</div>\n  {files_html}\n</article>\n",
            escape_html(&format_long_date(&e.date)),
        ));
    }
    if !any_att {
        let _ = fs::remove_dir(&att_dir);
    }
    if blocks.is_empty() {
        blocks = "<p>还没有日记。</p>".into();
    }
    let page = format!(
        r#"<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <title>日记簿</title>
  <style>
    body {{ margin: 0; background: #f3eee6; color: #2a251f; font: 18px/1.8 "Georgia", "Songti SC", "SimSun", serif; }}
    main {{ max-width: 40em; margin: 0 auto; padding: 3rem 1.5rem 5rem; }}
    .warn {{ font: 14px/1.6 sans-serif; color: #6b6358; margin-bottom: 3rem; }}
    article {{ margin-bottom: 4rem; padding-bottom: 3rem; border-bottom: 1px solid #e4ddd3; }}
    h1 {{ font-size: 1.05rem; font-weight: 500; margin: 0 0 .4rem; }}
    h2 {{ font-size: 1.25rem; font-weight: 600; margin: 0 0 1rem; }}
    .body img {{ max-width: 100%; height: auto; display: block; margin: 1rem 0; }}
    .body table {{ border-collapse: collapse; width: 100%; margin: 1rem 0; font-size: 0.95em; }}
    .body th, .body td {{ border: 1px solid #cfc6b8; padding: 0.4em 0.65em; vertical-align: top; }}
    .body [style*="text-align: center"] {{ text-align: center; }}
    .body [style*="text-align: right"] {{ text-align: right; }}
    .file {{ font: 14px/1.5 sans-serif; color: #6b6358; }}
  </style>
</head>
<body>
  <main>
    <p class="warn">这是从日记簿导出的网页。这种文件谁打开都能看，请妥善保存。</p>
    {blocks}
  </main>
</body>
</html>
"#
    );
    fs::write(dest, page)?;
    let _ = now_iso();
    Ok(())
}

fn rewrite_img_src(html: &str, id: &str, rel: &str) -> String {
    let marker = format!("data-attachment-id=\"{id}\"");
    let mut rest = html;
    let mut out = String::new();
    while let Some(start) = rest.find("<img") {
        out.push_str(&rest[..start]);
        if let Some(end_rel) = rest[start..].find('>') {
            let mut tag = rest[start..start + end_rel + 1].to_string();
            if tag.contains(&marker) {
                if let Some(old) = attr(&tag, "src") {
                    tag = tag.replace(&format!("src=\"{old}\""), &format!("src=\"{rel}\""));
                } else {
                    tag = tag.replace("<img", &format!("<img src=\"{rel}\""));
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

pub fn export_kind(
    vault: &OpenVault,
    kind: &str,
    dest: &Path,
    from: Option<&str>,
    to: Option<&str>,
) -> AppResult<()> {
    match kind {
        "txt" => export_txt(vault, dest, from, to),
        "md" => export_md(vault, dest, from, to),
        "html" => export_html(vault, dest, from, to),
        _ => Err(AppError::msg("不支持这种导出方式。")),
    }
}

pub fn default_export_name(kind: &str) -> String {
    let day = crate::vault::today_key();
    match kind {
        "txt" => format!("日记簿-导出-{day}.txt"),
        "md" => format!("日记簿-导出-{day}.md"),
        "html" => format!("日记簿-导出-{day}.html"),
        "backup" => format!("日记簿-备份-{day}.rijibu"),
        _ => format!("日记簿-导出-{day}"),
    }
}
