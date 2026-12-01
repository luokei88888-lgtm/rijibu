//! Civil Chinese lunar calendar, 1900–2100.
//! Same month table and 1900-01-31 = 正月初一 epoch as the approved proto.
//! Checked: 2026-11-30 = 十月廿二, 2025-11-30 = 十月十一.

use chrono::NaiveDate;

const LUNAR_INFO: [u32; 201] = [
    0x04bd8, 0x04ae0, 0x0a570, 0x054d5, 0x0d260, 0x0d950, 0x16554, 0x056a0, 0x09ad0, 0x055d2,
    0x04ae0, 0x0a5b6, 0x0a4d0, 0x0d250, 0x1d255, 0x0b540, 0x0d6a0, 0x0ada2, 0x095b0, 0x14977,
    0x04970, 0x0a4b0, 0x0b4b5, 0x06a50, 0x06d40, 0x1ab54, 0x02b60, 0x09570, 0x052f2, 0x04970,
    0x06566, 0x0d4a0, 0x0ea50, 0x06e95, 0x05ad0, 0x02b60, 0x186e3, 0x092e0, 0x1c8d7, 0x0c950,
    0x0d4a0, 0x1d8a6, 0x0b550, 0x056a0, 0x1a5b4, 0x025d0, 0x092d0, 0x0d2b2, 0x0a950, 0x0b557,
    0x06ca0, 0x0b550, 0x15355, 0x04da0, 0x0a5b0, 0x14573, 0x052b0, 0x0a9a8, 0x0e950, 0x06aa0,
    0x0aea6, 0x0ab50, 0x04b60, 0x0aae4, 0x0a570, 0x05260, 0x0f263, 0x0d950, 0x05b57, 0x056a0,
    0x096d0, 0x04dd5, 0x04ad0, 0x0a4d0, 0x0d4d4, 0x0d250, 0x0d558, 0x0b540, 0x0b6a0, 0x195a6,
    0x095b0, 0x049b0, 0x0a974, 0x0a4b0, 0x0b27a, 0x06a50, 0x06d40, 0x0af46, 0x0ab60, 0x09570,
    0x04af5, 0x04970, 0x064b0, 0x074a3, 0x0ea50, 0x06b58, 0x055c0, 0x0ab60, 0x096d5, 0x092e0,
    0x0c960, 0x0d954, 0x0d4a0, 0x0da50, 0x07552, 0x056a0, 0x0abb7, 0x025d0, 0x092d0, 0x0cab5,
    0x0a950, 0x0b4a0, 0x0baa4, 0x0ad50, 0x055d9, 0x04ba0, 0x0a5b0, 0x15176, 0x052b0, 0x0a930,
    0x07954, 0x06aa0, 0x0ad50, 0x05b52, 0x04b60, 0x0a6e6, 0x0a4e0, 0x0d260, 0x0ea65, 0x0d530,
    0x05aa0, 0x076a3, 0x096d0, 0x04afb, 0x04ad0, 0x0a4d0, 0x1d0b6, 0x0d250, 0x0d520, 0x0dd45,
    0x0b5a0, 0x056d0, 0x055b2, 0x049b0, 0x0a577, 0x0a4b0, 0x0aa50, 0x1b255, 0x06d20, 0x0ada0,
    0x14b63, 0x09370, 0x049f8, 0x04970, 0x064b0, 0x168a6, 0x0ea50, 0x06b20, 0x1a6c4, 0x0aae0,
    0x0a2e0, 0x0d2e3, 0x0c960, 0x0d557, 0x0d4a0, 0x0da50, 0x05d55, 0x056a0, 0x0a6d0, 0x055d4,
    0x052d0, 0x0a9b8, 0x0a950, 0x0b4a0, 0x0b6a6, 0x0ad50, 0x055a0, 0x0aba4, 0x0a5b0, 0x052b0,
    0x0b273, 0x06930, 0x07337, 0x06aa0, 0x0ad50, 0x14b55, 0x04b60, 0x0a570, 0x054e4, 0x0d160,
    0x0e968, 0x0d520, 0x0daa0, 0x16aa6, 0x056d0, 0x04ae0, 0x0a9d4, 0x0a2d0, 0x0d150, 0x0f252,
    0x0d520,
];

const MONTHS: [&str; 12] = ["正", "二", "三", "四", "五", "六", "七", "八", "九", "十", "冬", "腊"];
const DAYS: [&str; 30] = [
    "初一", "初二", "初三", "初四", "初五", "初六", "初七", "初八", "初九", "初十",
    "十一", "十二", "十三", "十四", "十五", "十六", "十七", "十八", "十九", "二十",
    "廿一", "廿二", "廿三", "廿四", "廿五", "廿六", "廿七", "廿八", "廿九", "三十",
];

fn info(year: i32) -> Option<u32> {
    let index = year - 1900;
    if index < 0 || index as usize >= LUNAR_INFO.len() {
        None
    } else {
        Some(LUNAR_INFO[index as usize])
    }
}

fn leap_month(year: i32) -> u32 {
    info(year).map(|raw| raw & 0xf).unwrap_or(0)
}

fn leap_days(year: i32) -> u32 {
    if leap_month(year) == 0 {
        return 0;
    }
    match info(year) {
        Some(raw) if raw & 0x10000 != 0 => 30,
        Some(_) => 29,
        None => 0,
    }
}

fn month_days(year: i32, month: u32) -> u32 {
    match info(year) {
        Some(raw) if raw & (0x10000 >> month) != 0 => 30,
        Some(_) => 29,
        None => 0,
    }
}

fn year_days(year: i32) -> u32 {
    let Some(raw) = info(year) else {
        return 0;
    };
    let mut total = 348u32;
    let mut bit = 0x8000u32;
    while bit > 0x8 {
        if raw & bit != 0 {
            total += 1;
        }
        bit >>= 1;
    }
    total + leap_days(year)
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LunarDate {
    pub year: i32,
    pub month: u32,
    pub day: u32,
    pub leap: bool,
}

pub fn solar_to_lunar(year: i32, month: u32, day: u32) -> Option<LunarDate> {
    let _ = info(year)?;
    let date = NaiveDate::from_ymd_opt(year, month, day)?;
    let epoch = NaiveDate::from_ymd_opt(1900, 1, 31)?;
    let offset = date.signed_duration_since(epoch).num_days();
    if offset < 0 {
        return None;
    }
    let mut remain = offset;
    let mut lunar_year = 1900;
    for y in 1900..=2100 {
        let days = year_days(y) as i64;
        if remain < days {
            lunar_year = y;
            break;
        }
        remain -= days;
    }
    let leap = leap_month(lunar_year);
    let mut is_leap = false;
    let mut month_index = 1u32;
    while month_index < 13 {
        let days = if leap > 0 && month_index == leap + 1 && !is_leap {
            month_index -= 1;
            is_leap = true;
            leap_days(lunar_year)
        } else {
            month_days(lunar_year, month_index)
        };
        if is_leap && month_index == leap + 1 {
            is_leap = false;
        }
        if remain < days as i64 {
            break;
        }
        remain -= days as i64;
        month_index += 1;
    }
    Some(LunarDate {
        year: lunar_year,
        month: month_index,
        day: (remain + 1) as u32,
        leap: is_leap,
    })
}

pub fn format_lunar_date(date_key: &str) -> Option<String> {
    let mut parts = date_key.split('-');
    let year: i32 = parts.next()?.parse().ok()?;
    let month: u32 = parts.next()?.parse().ok()?;
    let day: u32 = parts.next()?.parse().ok()?;
    if parts.next().is_some() {
        return None;
    }
    let lunar = solar_to_lunar(year, month, day)?;
    if lunar.month < 1 || lunar.month > 12 || lunar.day < 1 || lunar.day > 30 {
        return None;
    }
    let month_name = MONTHS.get((lunar.month - 1) as usize)?;
    let day_name = DAYS.get((lunar.day - 1) as usize)?;
    let leap = if lunar.leap { "闰" } else { "" };
    Some(format!("{leap}{month_name}月{day_name}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn known_dates_match_proto() {
        assert_eq!(format_lunar_date("2026-11-30").as_deref(), Some("十月廿二"));
        assert_eq!(format_lunar_date("2025-11-30").as_deref(), Some("十月十一"));
        assert_eq!(format_lunar_date("1900-01-31").as_deref(), Some("正月初一"));
    }
}
