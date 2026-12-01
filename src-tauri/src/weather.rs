/// Parse stored weather text (Unicode mark + handwritten note) for display, search, and export.
pub struct WeatherMark {
    pub label: &'static str,
    pub mark: &'static str,
}

pub const WEATHER_MARKS: &[WeatherMark] = &[
    WeatherMark { label: "晴", mark: "☀️" },
    WeatherMark { label: "少云", mark: "🌤️" },
    WeatherMark { label: "多云", mark: "⛅" },
    WeatherMark { label: "阴", mark: "☁️" },
    WeatherMark { label: "小雨", mark: "🌦️" },
    WeatherMark { label: "大雨", mark: "🌧️" },
    WeatherMark { label: "雷雨", mark: "⛈️" },
    WeatherMark { label: "雪", mark: "❄️" },
    WeatherMark { label: "雾", mark: "🌫️" },
    WeatherMark { label: "风", mark: "🌬️" },
];

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ParsedWeather {
    pub mark: String,
    pub note: String,
}

fn variants_of(mark: &str) -> Vec<String> {
    let plain = mark.replace('\u{fe0f}', "");
    if plain == mark {
        vec![mark.to_string()]
    } else {
        vec![mark.to_string(), plain]
    }
}

fn strip_mark_prefix(text: &str, mark: &str) -> Option<String> {
    for variant in variants_of(mark) {
        if let Some(rest) = text.strip_prefix(&variant) {
            return Some(rest.to_string());
        }
    }
    None
}

fn find_by_mark_prefix(text: &str) -> Option<&'static WeatherMark> {
    WEATHER_MARKS
        .iter()
        .find(|item| strip_mark_prefix(text, item.mark).is_some())
}

fn find_by_label_prefix(text: &str) -> Option<&'static WeatherMark> {
    let mut items: Vec<_> = WEATHER_MARKS.iter().collect();
    items.sort_by(|a, b| b.label.len().cmp(&a.label.len()));
    items
        .into_iter()
        .find(|item| text.starts_with(item.label))
}

fn trim_leading_sep(text: &str) -> String {
    text.trim()
        .trim_start_matches(|c: char| c.is_whitespace() || c == '，' || c == ',')
        .to_string()
}

fn trim_trailing_sep(text: &str) -> String {
    text.trim()
        .trim_end_matches(|c: char| c == '，' || c == ',')
        .trim()
        .to_string()
}

pub fn parse_weather(raw: &str) -> ParsedWeather {
    let text = raw.trim();
    if text.is_empty() {
        return ParsedWeather {
            mark: String::new(),
            note: String::new(),
        };
    }

    if let Some(by_mark) = find_by_mark_prefix(text) {
        let mut rest = strip_mark_prefix(text, by_mark.mark).unwrap_or_default();
        rest = rest.trim().to_string();
        if rest.starts_with(by_mark.label) {
            rest = rest[by_mark.label.len()..].to_string();
        }
        return ParsedWeather {
            mark: by_mark.mark.to_string(),
            note: trim_leading_sep(&rest),
        };
    }

    if let Some(by_label) = find_by_label_prefix(text) {
        let mut rest = trim_leading_sep(&text[by_label.label.len()..]);
        if let Some(after) = strip_mark_prefix(&rest, by_label.mark) {
            rest = after;
        }
        return ParsedWeather {
            mark: by_label.mark.to_string(),
            note: trim_leading_sep(&rest),
        };
    }

    for item in WEATHER_MARKS {
        for variant in variants_of(item.mark) {
            if let Some(index) = text.find(&variant) {
                let before = trim_trailing_sep(&text[..index]);
                let after = trim_leading_sep(&text[index + variant.len()..]);
                let note = if before == item.label {
                    after
                } else {
                    [before.as_str(), after.as_str()]
                        .into_iter()
                        .filter(|s| !s.is_empty())
                        .collect::<Vec<_>>()
                        .join("，")
                };
                return ParsedWeather {
                    mark: item.mark.to_string(),
                    note,
                };
            }
        }
    }

    ParsedWeather {
        mark: String::new(),
        note: text.to_string(),
    }
}

pub fn compose_weather(mark: &str, note: &str) -> String {
    let trimmed = note.trim();
    if !mark.is_empty() && !trimmed.is_empty() {
        format!("{mark} {trimmed}")
    } else if !mark.is_empty() {
        mark.to_string()
    } else {
        trimmed.to_string()
    }
}

pub fn weather_label_for(mark: &str) -> &'static str {
    WEATHER_MARKS
        .iter()
        .find(|item| item.mark == mark)
        .map(|item| item.label)
        .unwrap_or("")
}

pub fn weather_plain_text(raw: &str) -> String {
    let parsed = parse_weather(raw);
    let label = weather_label_for(&parsed.mark);
    if !label.is_empty() && !parsed.note.is_empty() {
        format!("{label}，{note}", note = parsed.note)
    } else if !label.is_empty() {
        label.to_string()
    } else {
        parsed.note
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parse_known_legacy_forms() {
        assert_eq!(
            parse_weather("☀️ 有些冷"),
            ParsedWeather {
                mark: "☀️".into(),
                note: "有些冷".into()
            }
        );
        assert_eq!(
            parse_weather("阴，有些冷"),
            ParsedWeather {
                mark: "☁️".into(),
                note: "有些冷".into()
            }
        );
        assert_eq!(
            parse_weather("多云⛅"),
            ParsedWeather {
                mark: "⛅".into(),
                note: "".into()
            }
        );
        assert_eq!(
            parse_weather("有霜"),
            ParsedWeather {
                mark: "".into(),
                note: "有霜".into()
            }
        );
        assert_eq!(parse_weather(""), ParsedWeather { mark: "".into(), note: "".into() });
    }

    #[test]
    fn compose_and_plain_text() {
        assert_eq!(compose_weather("☀️", "有些冷"), "☀️ 有些冷");
        assert_eq!(compose_weather("☀️", ""), "☀️");
        assert_eq!(compose_weather("", "有些冷"), "有些冷");
        assert_eq!(weather_plain_text("☀️ 有些冷"), "晴，有些冷");
        assert_eq!(weather_plain_text("阴，有些冷"), "阴，有些冷");
        assert_eq!(weather_plain_text("多云⛅"), "多云");
        assert_eq!(weather_plain_text("有霜"), "有霜");
    }

    #[test]
    fn click_same_mark_clears() {
        let current = parse_weather("🌧️ 下了一整天");
        assert_eq!(current.mark, "🌧️");
        assert_eq!(compose_weather("", &current.note), "下了一整天");
    }
}
