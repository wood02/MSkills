//! Skill 路由匹配引擎、SKILL.md 草稿提取与规则诊断

use std::collections::{BTreeSet, HashMap, HashSet};

use regex::Regex;

use crate::app_config::{AppType, InstalledSkill};
use crate::prompt_files::prompt_file_path;
use crate::services::skill_group::SKILL_GROUP_APPS;

use super::compiler::{compile_markdown_block, max_bytes_for_app};
use super::{
    SkillRoute, SkillRouteDiagnostic, SkillRouteDraft, SkillRouteExcludes, SkillRouteMatchResult,
    SkillRouteMode, SkillRouteSimulationRequest, SkillRouteSimulationResponse, SkillRouteTriggers,
};

pub fn normalize_string_list(items: Vec<String>) -> Vec<String> {
    let mut seen = HashSet::new();
    let mut out = Vec::new();
    for item in items {
        let trimmed = item.trim().to_string();
        if trimmed.is_empty() {
            continue;
        }
        let key = trimmed.to_lowercase();
        if seen.insert(key) {
            out.push(trimmed);
        }
    }
    out
}

pub fn normalize_apps(apps: Vec<String>) -> Vec<String> {
    let normalized = normalize_string_list(apps);
    if normalized.is_empty() || normalized.iter().any(|a| a == "*") {
        return vec!["*".to_string()];
    }
    normalized.into_iter().map(|a| a.to_lowercase()).collect()
}

pub fn route_applies_to_app(route: &SkillRoute, app_str: &str) -> bool {
    if route.apps.is_empty() || route.apps.iter().any(|a| a == "*") {
        return true;
    }
    route.apps.iter().any(|a| a.eq_ignore_ascii_case(app_str))
}

fn glob_matches(pattern: &str, path: &str) -> bool {
    let p = pattern.trim().to_lowercase();
    let s = path.trim().replace('\\', "/").to_lowercase();
    if p.is_empty() || s.is_empty() {
        return false;
    }

    // Check against full path and also basename when pattern has no slash
    let target = if !p.contains('/') && s.contains('/') {
        s.rsplit('/').next().unwrap_or(&s)
    } else {
        s.as_str()
    };

    wildcard_match(p.as_bytes(), target.as_bytes())
}

fn wildcard_match(pattern: &[u8], text: &[u8]) -> bool {
    let (mut p_idx, mut t_idx) = (0usize, 0usize);
    let mut star_idx: Option<usize> = None;
    let mut match_idx = 0usize;

    while t_idx < text.len() {
        if p_idx < pattern.len() && (pattern[p_idx] == b'?' || pattern[p_idx] == text[t_idx]) {
            p_idx += 1;
            t_idx += 1;
        } else if p_idx < pattern.len() && pattern[p_idx] == b'*' {
            star_idx = Some(p_idx);
            match_idx = t_idx;
            p_idx += 1;
        } else if let Some(star) = star_idx {
            p_idx = star + 1;
            match_idx += 1;
            t_idx = match_idx;
        } else {
            return false;
        }
    }

    while p_idx < pattern.len() && pattern[p_idx] == b'*' {
        p_idx += 1;
    }

    p_idx == pattern.len()
}

fn find_keyword_hits(text_lower: &str, keywords: &[String]) -> Vec<String> {
    keywords
        .iter()
        .filter(|kw| {
            let k = kw.trim().to_lowercase();
            !k.is_empty() && text_lower.contains(&k)
        })
        .cloned()
        .collect()
}

fn find_intent_hits(text_lower: &str, intents: &[String]) -> Vec<String> {
    intents
        .iter()
        .filter(|intent| {
            let normalized = intent.trim().to_lowercase();
            if normalized.is_empty() {
                return false;
            }
            if text_lower.contains(&normalized) {
                return true;
            }
            let tokens: Vec<&str> = normalized
                .split(|c: char| !c.is_alphanumeric() && !('\u{4e00}'..='\u{9fff}').contains(&c))
                .filter(|tok| tok.chars().count() >= 2)
                .collect();
            !tokens.is_empty() && tokens.iter().all(|tok| text_lower.contains(tok))
        })
        .cloned()
        .collect()
}

fn find_glob_hits(files: &[String], globs: &[String]) -> Vec<String> {
    let mut hits = Vec::new();
    for g in globs {
        if files.iter().any(|file| glob_matches(g, file)) {
            hits.push(g.clone());
        }
    }
    hits
}

pub fn simulate_routes(
    routes: &[SkillRoute],
    skills_by_id: &HashMap<String, InstalledSkill>,
    req: &SkillRouteSimulationRequest,
) -> SkillRouteSimulationResponse {
    let prompt_lower = req.prompt.to_lowercase();
    let app_filter = req
        .app
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty() && *s != "*");

    let mut ordered: Vec<&SkillRoute> = routes.iter().filter(|r| r.enabled).collect();
    ordered.sort_by(|a, b| {
        b.priority
            .cmp(&a.priority)
            .then_with(|| a.created_at.cmp(&b.created_at))
            .then_with(|| a.id.cmp(&b.id))
    });

    let mut candidates = Vec::new();
    let mut winner: Option<SkillRouteMatchResult> = None;

    for route in ordered {
        if let Some(app_str) = app_filter {
            if !route_applies_to_app(route, app_str) {
                continue;
            }
        }

        let mut matched_reasons = Vec::new();
        let mut excluded_reasons = Vec::new();
        let mut score: i64 = 0;

        for kw in find_keyword_hits(&prompt_lower, &route.triggers.keywords) {
            matched_reasons.push(format!("关键词: {kw}"));
            score += 40;
        }
        for intent in find_intent_hits(&prompt_lower, &route.triggers.intents) {
            matched_reasons.push(format!("意图: {intent}"));
            score += 30;
        }
        for slash in &route.triggers.slash_hints {
            let trimmed = slash.trim();
            if !trimmed.is_empty() && prompt_lower.contains(&trimmed.to_lowercase()) {
                matched_reasons.push(format!("指令: {trimmed}"));
                score += 50;
            }
        }
        if let Some(pattern) = route
            .triggers
            .regex
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            if let Ok(re) = Regex::new(pattern) {
                if re.is_match(&req.prompt) {
                    matched_reasons.push(format!("正则: /{pattern}/"));
                    score += 45;
                }
            }
        }
        for g in find_glob_hits(&req.files, &route.triggers.file_globs) {
            matched_reasons.push(format!("文件: {g}"));
            score += 35;
        }

        for kw in find_keyword_hits(&prompt_lower, &route.excludes.keywords) {
            excluded_reasons.push(format!("排除关键词: {kw}"));
        }
        for intent in find_intent_hits(&prompt_lower, &route.excludes.intents) {
            excluded_reasons.push(format!("排除意图: {intent}"));
        }
        for g in find_glob_hits(&req.files, &route.excludes.file_globs) {
            excluded_reasons.push(format!("排除文件: {g}"));
        }

        let target_skill_name = skills_by_id
            .get(&route.target_skill_id)
            .map(|s| s.name.clone())
            .unwrap_or_else(|| route.target_skill_id.clone());

        let status = if matched_reasons.is_empty() {
            "skipped"
        } else if !excluded_reasons.is_empty() {
            "excluded"
        } else {
            "matched"
        };

        if status == "matched" {
            let mode_bonus = match route.mode {
                SkillRouteMode::Force => 20,
                SkillRouteMode::Prefer => 10,
                SkillRouteMode::Deny => 0,
            };
            score += route.priority + mode_bonus;
        }

        let item = SkillRouteMatchResult {
            route_id: route.id.clone(),
            route_name: route.name.clone(),
            target_skill_id: route.target_skill_id.clone(),
            target_skill_name,
            mode: route.mode.clone(),
            priority: route.priority,
            score,
            matched_reasons,
            excluded_reasons,
            status: status.to_string(),
        };

        if winner.is_none()
            && item.status == "matched"
            && !matches!(item.mode, SkillRouteMode::Deny)
        {
            winner = Some(item.clone());
        }
        if item.status != "skipped" {
            candidates.push(item);
        }
    }

    let compiled_context_preview = match &winner {
        Some(win) => format!(
            "[Skill Router Match] {} -> {} (mode={:?}, reasons={})",
            win.route_name,
            win.target_skill_name,
            win.mode,
            win.matched_reasons.join(", ")
        ),
        None => "未命中任何启用中的路由规则，Agent 将按默认 Skill 描述自主选择。".to_string(),
    };

    SkillRouteSimulationResponse {
        winner,
        candidates,
        compiled_context_preview,
    }
}

pub fn diagnose_routes(
    routes: &[SkillRoute],
    skills_by_id: &HashMap<String, InstalledSkill>,
) -> Vec<SkillRouteDiagnostic> {
    let mut diagnostics = Vec::new();
    let enabled_routes: Vec<&SkillRoute> = routes.iter().filter(|r| r.enabled).collect();

    for route in routes {
        let skill = skills_by_id.get(&route.target_skill_id);
        if skill.is_none() {
            diagnostics.push(SkillRouteDiagnostic {
                severity: "error".to_string(),
                code: "dangling_skill".to_string(),
                message: format!(
                    "规则「{}」指向的 Skill（{}）未安装或已被卸载",
                    route.name, route.target_skill_id
                ),
                route_id: Some(route.id.clone()),
                related_route_id: None,
                app: None,
            });
        }

        if let Some(pattern) = route
            .triggers
            .regex
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            if let Err(err) = Regex::new(pattern) {
                diagnostics.push(SkillRouteDiagnostic {
                    severity: "error".to_string(),
                    code: "invalid_regex".to_string(),
                    message: format!("规则「{}」正则表达式无效: {err}", route.name),
                    route_id: Some(route.id.clone()),
                    related_route_id: None,
                    app: None,
                });
            }
        }

        if route.enabled
            && route.triggers.keywords.is_empty()
            && route.triggers.intents.is_empty()
            && route.triggers.file_globs.is_empty()
            && route.triggers.slash_hints.is_empty()
            && route
                .triggers
                .regex
                .as_deref()
                .map(str::trim)
                .unwrap_or("")
                .is_empty()
        {
            diagnostics.push(SkillRouteDiagnostic {
                severity: "warning".to_string(),
                code: "empty_triggers".to_string(),
                message: format!("规则「{}」尚未配置任何触发条件", route.name),
                route_id: Some(route.id.clone()),
                related_route_id: None,
                app: None,
            });
        }

        if let (true, Some(skill)) = (route.enabled, skill) {
            if route.apps.iter().any(|a| a == "*") {
                let any_enabled = SKILL_GROUP_APPS
                    .iter()
                    .any(|app| skill.apps.is_enabled_for(app));
                if !any_enabled {
                    diagnostics.push(SkillRouteDiagnostic {
                        severity: "warning".to_string(),
                        code: "skill_disabled_all_apps".to_string(),
                        message: format!(
                            "规则「{}」的目标 Skill「{}」当前未在任何 Agent 启用",
                            route.name, skill.name
                        ),
                        route_id: Some(route.id.clone()),
                        related_route_id: None,
                        app: None,
                    });
                }
            } else {
                for app_str in &route.apps {
                    if let Ok(app) = app_str.parse::<AppType>() {
                        if !skill.apps.is_enabled_for(&app) {
                            diagnostics.push(SkillRouteDiagnostic {
                                severity: "warning".to_string(),
                                code: "skill_disabled_in_app".to_string(),
                                message: format!(
                                    "规则「{}」在 {} 生效，但「{}」尚未对该 Agent 启用",
                                    route.name,
                                    app.as_str(),
                                    skill.name
                                ),
                                route_id: Some(route.id.clone()),
                                related_route_id: None,
                                app: Some(app.as_str().to_string()),
                            });
                        }
                    }
                }
            }
        }
    }

    // 冲突检测：同一 Agent 作用域下不同目标 Skill 存在重复关键词或文件通配符
    for i in 0..enabled_routes.len() {
        for j in (i + 1)..enabled_routes.len() {
            let a = enabled_routes[i];
            let b = enabled_routes[j];
            if a.target_skill_id == b.target_skill_id {
                continue;
            }
            let apps_overlap = SKILL_GROUP_APPS.iter().any(|app| {
                route_applies_to_app(a, app.as_str()) && route_applies_to_app(b, app.as_str())
            });
            if !apps_overlap {
                continue;
            }

            let a_kw: HashSet<String> = a
                .triggers
                .keywords
                .iter()
                .map(|s| s.trim().to_lowercase())
                .filter(|s| !s.is_empty())
                .collect();
            let b_kw: HashSet<String> = b
                .triggers
                .keywords
                .iter()
                .map(|s| s.trim().to_lowercase())
                .filter(|s| !s.is_empty())
                .collect();
            let kw_overlap: Vec<String> = a_kw.intersection(&b_kw).cloned().collect();

            let a_glob: HashSet<String> = a
                .triggers
                .file_globs
                .iter()
                .map(|s| s.trim().to_lowercase())
                .filter(|s| !s.is_empty())
                .collect();
            let b_glob: HashSet<String> = b
                .triggers
                .file_globs
                .iter()
                .map(|s| s.trim().to_lowercase())
                .filter(|s| !s.is_empty())
                .collect();
            let glob_overlap: Vec<String> = a_glob.intersection(&b_glob).cloned().collect();

            if !kw_overlap.is_empty() || !glob_overlap.is_empty() {
                let mut tokens = kw_overlap;
                tokens.extend(glob_overlap);
                tokens.sort();
                diagnostics.push(SkillRouteDiagnostic {
                    severity: "warning".to_string(),
                    code: "trigger_conflict".to_string(),
                    message: format!(
                        "规则「{}」与「{}」存在重叠条件（{}），将按优先级先后匹配",
                        a.name,
                        b.name,
                        tokens.join(", ")
                    ),
                    route_id: Some(a.id.clone()),
                    related_route_id: Some(b.id.clone()),
                    app: None,
                });
            }
        }
    }

    // 编译体积检查（特别是 Antigravity 24,000 B 与 Mcode 32 KiB）
    for app in [AppType::Antigravity, AppType::Mcode] {
        let Some(limit) = max_bytes_for_app(&app) else {
            continue;
        };
        let block = compile_markdown_block(&app, routes, skills_by_id);
        let section_len = block.as_deref().map(str::len).unwrap_or(0);
        if section_len == 0 {
            continue;
        }
        let existing_len = prompt_file_path(&app)
            .ok()
            .and_then(|path| std::fs::read_to_string(path).ok())
            .map(|raw| {
                let (cleaned, _) = crate::prompt_files::extract_router_section(&raw);
                cleaned.len()
            })
            .unwrap_or(0);
        let projected = existing_len + section_len + 2;
        if projected > limit {
            diagnostics.push(SkillRouteDiagnostic {
                severity: "error".to_string(),
                code: "byte_limit_exceeded".to_string(),
                message: format!(
                    "{} 指令文件注入路由表后约 {} B，超出上限 {} B",
                    app.as_str(),
                    projected,
                    limit
                ),
                route_id: None,
                related_route_id: None,
                app: Some(app.as_str().to_string()),
            });
        } else if projected as f64 > (limit as f64) * 0.85 {
            diagnostics.push(SkillRouteDiagnostic {
                severity: "warning".to_string(),
                code: "byte_limit_near".to_string(),
                message: format!(
                    "{} 指令文件注入路由表后约 {} / {} B（已超过 85%）",
                    app.as_str(),
                    projected,
                    limit
                ),
                route_id: None,
                related_route_id: None,
                app: Some(app.as_str().to_string()),
            });
        }
    }

    diagnostics
}

pub fn extract_draft_from_skill_md(skill: &InstalledSkill, content: &str) -> SkillRouteDraft {
    let trimmed = content.trim_start_matches('\u{feff}');
    let mut description = skill.description.clone().unwrap_or_default();
    let mut body = trimmed;

    if let Some(rest) = trimmed.strip_prefix("---") {
        if let Some(end_idx) = rest.find("\n---") {
            let front = &rest[..end_idx];
            body = &rest[end_idx + 4..];
            if let Ok(val) = serde_yaml::from_str::<serde_yaml::Value>(front) {
                if let Some(desc) = val.get("description").and_then(|v| v.as_str()) {
                    description = desc.trim().to_string();
                }
            }
        }
    }

    let mut keywords = BTreeSet::new();
    let mut globs = BTreeSet::new();
    let mut slash_hints = BTreeSet::new();
    let mut intents = BTreeSet::new();
    let mut exclude_keywords = BTreeSet::new();

    // 从目录名拆出核心词（如 dutynext-release -> dutynext-release）
    let short_dir = skill
        .directory
        .rsplit(['/', '\\'])
        .next()
        .unwrap_or(&skill.directory)
        .trim();
    if !short_dir.is_empty() {
        keywords.insert(short_dir.to_string());
    }

    // 扫描 description 与正文前 60 行中的触发线索
    let combined = format!(
        "{description}\n{}",
        body.lines().take(60).collect::<Vec<_>>().join("\n")
    );

    // 1. 反引号里的扩展名/glob/命令，如 `*.tsx`, `/ship`, `package.json`
    let backtick_re = Regex::new(r"`([^`\n]{2,48})`").ok();
    if let Some(re) = &backtick_re {
        for cap in re.captures_iter(&combined) {
            let token = cap[1].trim();
            if token.starts_with('/') && !token.contains(' ') {
                slash_hints.insert(token.to_string());
            } else if token.contains('*')
                || token.starts_with('.')
                || token.ends_with(".md")
                || token.ends_with(".json")
                || token.ends_with(".rs")
                || token.ends_with(".ts")
                || token.ends_with(".tsx")
            {
                let glob = if token.starts_with('.') && !token.contains('/') {
                    format!("*{token}")
                } else {
                    token.to_string()
                };
                globs.insert(glob);
            }
        }
    }

    // 2. 引号中的触发短语（中文引号/英文双引号）
    let quoted_re = Regex::new(r#"[“"]([^"”\n]{2,32})[”"]"#).ok();
    if let Some(re) = &quoted_re {
        for cap in re.captures_iter(&combined) {
            let phrase = cap[1].trim();
            if phrase.starts_with('/') && !phrase.contains(' ') {
                slash_hints.insert(phrase.to_string());
            } else if !phrase.contains("http") && !phrase.contains('{') {
                keywords.insert(phrase.to_string());
            }
        }
    }

    // 3. 识别“触发/Use when/When/不用于/Not for”句子片段
    for line in combined.lines() {
        let l = line.trim();
        let lower = l.to_lowercase();
        if lower.contains("not for")
            || l.contains("不用于")
            || l.contains("不要用于")
            || l.contains("仅想")
        {
            let cleaned = l
                .trim_start_matches(['-', '*', ' '])
                .chars()
                .take(48)
                .collect::<String>();
            if !cleaned.is_empty() {
                exclude_keywords.insert(cleaned);
            }
            continue;
        }
        if lower.contains("use when")
            || lower.contains("when the user")
            || l.contains("触发")
            || l.contains("时用")
        {
            let cleaned = l
                .trim_start_matches(['-', '*', ' '])
                .chars()
                .take(64)
                .collect::<String>();
            if !cleaned.is_empty() {
                intents.insert(cleaned);
            }
        }
    }

    if intents.is_empty() && !description.is_empty() {
        let first_sentence = description
            .split(['。', '.', '\n'])
            .next()
            .unwrap_or(&description)
            .trim();
        if !first_sentence.is_empty() {
            intents.insert(first_sentence.chars().take(72).collect());
        }
    }

    SkillRouteDraft {
        name: format!("{} 路由", skill.name),
        target_skill_id: skill.id.clone(),
        triggers: SkillRouteTriggers {
            keywords: keywords.into_iter().take(8).collect(),
            regex: None,
            intents: intents.into_iter().take(4).collect(),
            file_globs: globs.into_iter().take(6).collect(),
            slash_hints: slash_hints.into_iter().take(4).collect(),
        },
        excludes: SkillRouteExcludes {
            keywords: exclude_keywords.into_iter().take(4).collect(),
            intents: Vec::new(),
            file_globs: Vec::new(),
        },
        note: if description.is_empty() {
            None
        } else {
            Some(description.chars().take(90).collect())
        },
        source_summary: description,
    }
}
