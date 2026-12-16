use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::{Duration, Instant};

fn shared_state_path() -> Result<PathBuf, String> {
    let home = std::env::var_os("USERPROFILE")
        .or_else(|| std::env::var_os("HOME"))
        .ok_or_else(|| "无法定位用户主目录".to_string())?;
    let dir = PathBuf::from(home).join(".starark-workbench");
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir.join("state.json"))
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProviderModelsResult {
    pub ok: bool,
    pub status: u16,
    pub latency_ms: u128,
    pub models: Vec<String>,
    pub message: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RepoInspectResult {
    pub ok: bool,
    pub is_dir: bool,
    pub has_git: bool,
    pub has_commits: bool,
    pub branch: String,
    pub dirty_count: usize,
    pub git_user_name: String,
    pub git_user_email: String,
    pub remote_url: String,
    pub tools: Vec<String>,
    pub message: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitActionResult {
    pub ok: bool,
    pub message: String,
}

#[tauri::command]
async fn load_workbench_state() -> Result<Option<String>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let path = shared_state_path()?;
        if !path.exists() {
            return Ok(None);
        }
        let content = fs::read_to_string(path).map_err(|e| e.to_string())?;
        if content.trim().is_empty() {
            Ok(None)
        } else {
            Ok(Some(content))
        }
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn save_workbench_state(payload: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let path = shared_state_path()?;
        if payload.trim().is_empty() {
            if path.exists() {
                fs::remove_file(path).map_err(|e| e.to_string())?;
            }
            return Ok(());
        }
        fs::write(path, payload).map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
fn pick_local_folder() -> Option<String> {
    rfd::FileDialog::new()
        .pick_folder()
        .map(|p| p.to_string_lossy().to_string())
}

fn build_models_url(kind: &str, base_url: &str, api_key: &str) -> String {
    let base = base_url.trim().trim_end_matches('/');
    match kind {
        "ollama" => format!("{base}/api/tags"),
        "gemini" => format!("{base}/models?key={}", api_key.trim()),
        _ => format!("{base}/models"),
    }
}

fn parse_models(kind: &str, v: &serde_json::Value) -> Vec<String> {
    match kind {
        "ollama" => v
            .get("models")
            .and_then(|x| x.as_array())
            .map(|arr| {
                arr.iter()
                    .filter_map(|m| m.get("name").and_then(|s| s.as_str()).map(String::from))
                    .collect()
            })
            .unwrap_or_default(),
        "gemini" => v
            .get("models")
            .and_then(|x| x.as_array())
            .map(|arr| {
                arr.iter()
                    .filter_map(|m| m.get("name").and_then(|s| s.as_str()))
                    .map(|s| s.strip_prefix("models/").unwrap_or(s).to_string())
                    .collect()
            })
            .unwrap_or_default(),
        _ => v
            .get("data")
            .and_then(|x| x.as_array())
            .map(|arr| {
                arr.iter()
                    .filter_map(|m| m.get("id").and_then(|s| s.as_str()).map(String::from))
                    .collect()
            })
            .unwrap_or_default(),
    }
}

#[tauri::command]
async fn fetch_provider_models(
    kind: String,
    base_url: String,
    api_key: String,
) -> ProviderModelsResult {
    let url = build_models_url(&kind, &base_url, &api_key);
    let client = match reqwest::Client::builder()
        .timeout(Duration::from_secs(12))
        .build()
    {
        Ok(c) => c,
        Err(e) => {
            return ProviderModelsResult {
                ok: false,
                status: 0,
                latency_ms: 0,
                models: vec![],
                message: format!("HTTP 客户端初始化失败: {e}"),
            }
        }
    };

    let send_one = |target_url: &str| {
        let mut req = client.get(target_url);
        match kind.as_str() {
            "anthropic" => {
                req = req
                    .header("x-api-key", api_key.trim())
                    .header("anthropic-version", "2023-06-01");
            }
            "gemini" | "ollama" => {}
            _ => {
                if !api_key.trim().is_empty() {
                    req = req.bearer_auth(api_key.trim());
                }
            }
        }
        req.send()
    };

    let t0 = Instant::now();
    let first = send_one(&url).await;
    let mut final_resp = match first {
        Ok(r) => {
            let st = r.status().as_u16();
            let txt = r.text().await.unwrap_or_default();
            (st, txt)
        }
        Err(e) => {
            return ProviderModelsResult {
                ok: false,
                status: 0,
                latency_ms: t0.elapsed().as_millis(),
                models: vec![],
                message: format!("网络请求失败: {e}"),
            }
        }
    };

    if (kind == "openai" || kind == "anthropic")
        && (!(200..300).contains(&final_resp.0) || !final_resp.1.trim_start().starts_with('{'))
    {
        if let Ok(parsed_url) = reqwest::Url::parse(base_url.trim()) {
            if parsed_url.path() == "/" || parsed_url.path().is_empty() {
                let v1 = format!("{}/v1/models", base_url.trim().trim_end_matches('/'));
                if let Ok(r2) = send_one(&v1).await {
                    let st2 = r2.status().as_u16();
                    let txt2 = r2.text().await.unwrap_or_default();
                    if (200..300).contains(&st2) || txt2.trim_start().starts_with('{') {
                        final_resp = (st2, txt2);
                    }
                }
            }
        }
    }

    let (status, body_text) = final_resp;
    let latency_ms = t0.elapsed().as_millis();
    if !(200..300).contains(&status) {
        let detail = serde_json::from_str::<serde_json::Value>(&body_text)
            .ok()
            .and_then(|j| {
                j.get("error")
                    .and_then(|e| e.get("message").or(Some(e)))
                    .and_then(|m| m.as_str())
                    .map(String::from)
            })
            .unwrap_or_else(|| format!("HTTP {status}"));
        return ProviderModelsResult {
            ok: false,
            status,
            latency_ms,
            models: vec![],
            message: format!("HTTP {status}: {detail}"),
        };
    }
    let json: serde_json::Value = match serde_json::from_str(&body_text) {
        Ok(v) => v,
        Err(e) => {
            return ProviderModelsResult {
                ok: false,
                status,
                latency_ms,
                models: vec![],
                message: format!("响应 JSON 解析失败: {e}"),
            }
        }
    };
    let models = parse_models(&kind, &json);
    ProviderModelsResult {
        ok: true,
        status,
        latency_ms,
        message: format!("HTTP {status} · 拉取到 {} 个模型 ({}ms)", models.len(), latency_ms),
        models,
    }
}

fn check_tool(cmd: &str, args: &[&str], label: &str) -> Option<String> {
    let out = Command::new(cmd).args(args).output().ok()?;
    if !out.status.success() {
        return None;
    }
    let s = String::from_utf8_lossy(&out.stdout).lines().next()?.trim().to_string();
    Some(format!("{label}: {s}"))
}

fn git_str(dir: &str, args: &[&str]) -> Option<String> {
    let out = Command::new("git").arg("-C").arg(dir).args(args).output().ok()?;
    if !out.status.success() {
        return None;
    }
    Some(String::from_utf8_lossy(&out.stdout).trim().to_string())
}

#[tauri::command]
async fn inspect_local_repo(path: String) -> RepoInspectResult {
    tauri::async_runtime::spawn_blocking(move || {
        let trimmed = path.trim();
        let p = Path::new(trimmed);
        let mut tools = Vec::new();
        if let Some(t) = check_tool("git", &["--version"], "git") {
            tools.push(t);
        }
        if let Some(t) = check_tool("node", &["-v"], "node") {
            tools.push(t);
        }
        if let Some(t) = check_tool("cargo", &["-V"], "cargo") {
            tools.push(t);
        }

        if trimmed.is_empty() || !p.exists() || !p.is_dir() {
            return RepoInspectResult {
                ok: false,
                is_dir: false,
                has_git: false,
                has_commits: false,
                branch: String::new(),
                dirty_count: 0,
                git_user_name: String::new(),
                git_user_email: String::new(),
                remote_url: String::new(),
                tools,
                message: if trimmed.is_empty() {
                    "请选择或输入本地项目目录".to_string()
                } else {
                    format!("目录不存在: {trimmed}")
                },
            };
        }

        let has_git = p.join(".git").exists()
            || git_str(trimmed, &["rev-parse", "--is-inside-work-tree"]).as_deref() == Some("true");

        if !has_git {
            return RepoInspectResult {
                ok: true,
                is_dir: true,
                has_git: false,
                has_commits: false,
                branch: String::new(),
                dirty_count: 0,
                git_user_name: git_str(trimmed, &["config", "user.name"]).unwrap_or_default(),
                git_user_email: git_str(trimmed, &["config", "user.email"]).unwrap_or_default(),
                remote_url: String::new(),
                tools,
                message: "目录有效，但尚未初始化 Git（可直接接入或一键 git init）".to_string(),
            };
        }

        let branch = git_str(trimmed, &["symbolic-ref", "--short", "HEAD"])
            .or_else(|| git_str(trimmed, &["rev-parse", "--abbrev-ref", "HEAD"]))
            .unwrap_or_else(|| "main".to_string());
        let has_commits = git_str(trimmed, &["rev-parse", "--verify", "HEAD"]).is_some();
        let dirty_count = Command::new("git")
            .args(["-C", trimmed, "status", "--porcelain"])
            .output()
            .ok()
            .filter(|o| o.status.success())
            .map(|o| String::from_utf8_lossy(&o.stdout).lines().count())
            .unwrap_or(0);
        let git_user_name = git_str(trimmed, &["config", "user.name"]).unwrap_or_default();
        let git_user_email = git_str(trimmed, &["config", "user.email"]).unwrap_or_default();
        let remote_url = git_str(trimmed, &["remote", "get-url", "origin"]).unwrap_or_default();

        RepoInspectResult {
            ok: true,
            is_dir: true,
            has_git: true,
            has_commits,
            branch,
            dirty_count,
            git_user_name,
            git_user_email,
            remote_url,
            tools,
            message: if has_commits {
                "Git 仓库校验通过".to_string()
            } else {
                "已初始化 Git，但尚无提交记录（建议创建空初始提交以启用 worktree 隔离）".to_string()
            },
        }
    })
    .await
    .unwrap_or_else(|e| RepoInspectResult {
        ok: false,
        is_dir: false,
        has_git: false,
        has_commits: false,
        branch: String::new(),
        dirty_count: 0,
        git_user_name: String::new(),
        git_user_email: String::new(),
        remote_url: String::new(),
        tools: vec![],
        message: e.to_string(),
    })
}

#[tauri::command]
async fn setup_local_git(
    path: String,
    branch: String,
    user_name: String,
    user_email: String,
    create_initial_commit: bool,
) -> GitActionResult {
    tauri::async_runtime::spawn_blocking(move || {
        let dir = path.trim();
        if dir.is_empty() || !Path::new(dir).is_dir() {
            return GitActionResult {
                ok: false,
                message: "目录不存在".to_string(),
            };
        }
        let has_git = Path::new(dir).join(".git").exists()
            || git_str(dir, &["rev-parse", "--is-inside-work-tree"]).as_deref() == Some("true");

        if !has_git {
            let br = if branch.trim().is_empty() { "main" } else { branch.trim() };
            let res = Command::new("git").args(["-C", dir, "init", "-b", br]).output();
            match res {
                Ok(o) if o.status.success() => {}
                Ok(o) => {
                    // 兼容老版本 git 无 -b 参数
                    let fallback = Command::new("git").args(["-C", dir, "init"]).output();
                    if !matches!(fallback, Ok(f) if f.status.success()) {
                        return GitActionResult {
                            ok: false,
                            message: String::from_utf8_lossy(&o.stderr).trim().to_string(),
                        };
                    }
                }
                Err(e) => {
                    return GitActionResult {
                        ok: false,
                        message: format!("执行 git init 失败: {e}"),
                    }
                }
            }
        }

        if !user_name.trim().is_empty() {
            let _ = Command::new("git")
                .args(["-C", dir, "config", "--local", "user.name", user_name.trim()])
                .output();
        }
        if !user_email.trim().is_empty() {
            let _ = Command::new("git")
                .args(["-C", dir, "config", "--local", "user.email", user_email.trim()])
                .output();
        }

        if create_initial_commit && git_str(dir, &["rev-parse", "--verify", "HEAD"]).is_none() {
            let c = Command::new("git")
                .args(["-C", dir, "commit", "--allow-empty", "-m", "chore: initialize repository"])
                .output();
            if let Ok(o) = c {
                if !o.status.success() {
                    let err = String::from_utf8_lossy(&o.stderr).trim().to_string();
                    return GitActionResult {
                        ok: false,
                        message: if err.is_empty() { "创建初始提交失败，请先配置 user.name 和 user.email".to_string() } else { err },
                    };
                }
            }
        }

        GitActionResult {
            ok: true,
            message: "Git 配置已完成".to_string(),
        }
    })
    .await
    .unwrap_or_else(|e| GitActionResult { ok: false, message: e.to_string() })
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectFilesResult {
    pub ok: bool,
    pub files: Vec<String>,
    pub git_diff: String,
    pub message: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileContentItem {
    pub file: String,
    pub content: String,
    pub truncated: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReadFilesResult {
    pub ok: bool,
    pub items: Vec<FileContentItem>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CommandRunResult {
    pub ok: bool,
    pub exit_code: i32,
    pub stdout: String,
    pub stderr: String,
    pub duration_ms: u128,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatResult {
    pub ok: bool,
    pub status: u16,
    pub latency_ms: u128,
    pub content: String,
    pub message: String,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FilePatchInput {
    pub file: String,
    pub content: String,
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct BackupEntry {
    file: String,
    existed: bool,
    content: String,
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct BackupManifest {
    repo_path: String,
    files: Vec<BackupEntry>,
}

fn walk_project(root: &Path, dir: &Path, out: &mut Vec<String>) {
    if out.len() >= 160 {
        return;
    }
    let Ok(rd) = fs::read_dir(dir) else { return };
    for ent in rd.flatten() {
        if out.len() >= 160 {
            break;
        }
        let name = ent.file_name().to_string_lossy().to_string();
        if matches!(name.as_str(), "node_modules" | ".git" | "dist" | "build" | "target" | ".next" | ".vite" | "coverage") {
            continue;
        }
        let p = ent.path();
        if p.is_dir() {
            walk_project(root, &p, out);
        } else if let Some(ext) = p.extension().and_then(|e| e.to_str()) {
            let ext_l = ext.to_lowercase();
            if matches!(ext_l.as_str(), "ts" | "tsx" | "js" | "jsx" | "rs" | "py" | "go" | "json" | "toml" | "css" | "html" | "md") {
                if let Ok(rel) = p.strip_prefix(root) {
                    out.push(rel.to_string_lossy().replace('\\', "/"));
                }
            }
        }
    }
}

#[tauri::command]
async fn scan_project_files(path: String) -> ProjectFilesResult {
    tauri::async_runtime::spawn_blocking(move || {
        let root = Path::new(path.trim());
        if path.trim().is_empty() || !root.is_dir() {
            return ProjectFilesResult { ok: false, files: vec![], git_diff: String::new(), message: "项目目录不存在".into() };
        }
        let mut files = Vec::new();
        walk_project(root, root, &mut files);
        let git_diff = git_str(path.trim(), &["diff"]).unwrap_or_default().chars().take(12000).collect();
        ProjectFilesResult { ok: true, files, git_diff, message: String::new() }
    })
    .await
    .unwrap_or_else(|e| ProjectFilesResult { ok: false, files: vec![], git_diff: String::new(), message: e.to_string() })
}

fn safe_join(root: &Path, rel: &str) -> Option<PathBuf> {
    let rel_p = Path::new(rel);
    if rel_p.is_absolute() || rel.contains("..") {
        return None;
    }
    Some(root.join(rel_p))
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchHit {
    pub file: String,
    pub line: usize,
    pub text: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchProjectResult {
    pub ok: bool,
    pub hits: Vec<SearchHit>,
}

fn walk_search(root: &Path, dir: &Path, terms: &[String], hits: &mut Vec<SearchHit>) {
    if hits.len() >= 30 || terms.is_empty() {
        return;
    }
    let Ok(rd) = fs::read_dir(dir) else { return };
    for ent in rd.flatten() {
        if hits.len() >= 30 {
            break;
        }
        let name = ent.file_name().to_string_lossy().to_string();
        if matches!(name.as_str(), "node_modules" | ".git" | "dist" | "build" | "target" | ".next" | ".vite" | "coverage") {
            continue;
        }
        let p = ent.path();
        if p.is_dir() {
            walk_search(root, &p, terms, hits);
        } else if let Some(ext) = p.extension().and_then(|e| e.to_str()) {
            let ext_l = ext.to_lowercase();
            if matches!(ext_l.as_str(), "ts" | "tsx" | "js" | "jsx" | "rs" | "py" | "go" | "json" | "css" | "html") {
                if let Ok(raw) = fs::read_to_string(&p) {
                    if raw.len() > 160_000 {
                        continue;
                    }
                    let rel = p.strip_prefix(root).map(|r| r.to_string_lossy().replace('\\', "/")).unwrap_or_default();
                    for (idx, line) in raw.lines().enumerate() {
                        let lower = line.to_lowercase();
                        if terms.iter().any(|t| lower.contains(t)) {
                            hits.push(SearchHit { file: rel.clone(), line: idx + 1, text: line.trim().chars().take(120).collect() });
                            if hits.len() >= 30 {
                                break;
                            }
                        }
                    }
                }
            }
        }
    }
}

#[tauri::command]
async fn search_project_text(path: String, terms: Vec<String>) -> SearchProjectResult {
    tauri::async_runtime::spawn_blocking(move || {
        let root = Path::new(path.trim());
        if !root.is_dir() {
            return SearchProjectResult { ok: false, hits: vec![] };
        }
        let clean: Vec<String> = terms.into_iter().map(|t| t.trim().to_lowercase()).filter(|t| t.chars().count() >= 2).take(10).collect();
        let mut hits = Vec::new();
        walk_search(root, root, &clean, &mut hits);
        SearchProjectResult { ok: true, hits }
    })
    .await
    .unwrap_or_else(|_| SearchProjectResult { ok: false, hits: vec![] })
}

#[tauri::command]
async fn read_repo_files(path: String, files: Vec<String>) -> ReadFilesResult {
    tauri::async_runtime::spawn_blocking(move || {
        let root = Path::new(path.trim());
        let mut items = Vec::new();
        let max_chars = 160_000usize;
        for f in files.into_iter().take(8) {
            if let Some(abs) = safe_join(root, &f) {
                if abs.is_file() {
                    if let Ok(txt) = fs::read_to_string(&abs) {
                        let count = txt.chars().count();
                        let truncated = count > max_chars;
                        let content = if truncated { txt.chars().take(max_chars).collect() } else { txt };
                        items.push(FileContentItem { file: f.replace('\\', "/"), content, truncated });
                    }
                }
            }
        }
        ReadFilesResult { ok: true, items }
    })
    .await
    .unwrap_or_else(|_| ReadFilesResult { ok: false, items: vec![] })
}

fn run_repo_command_sync(path: &str, command: &str) -> CommandRunResult {
    let root = Path::new(path.trim());
    if !root.is_dir() {
        return CommandRunResult { ok: false, exit_code: 1, stdout: String::new(), stderr: "目录不存在".into(), duration_ms: 0 };
    }
    let t0 = Instant::now();
    #[cfg(windows)]
    let out = {
        use std::os::windows::process::CommandExt;
        Command::new("cmd")
            .raw_arg(format!("/S /C \"{command}\""))
            .current_dir(root)
            .output()
    };
    #[cfg(not(windows))]
    let out = Command::new("sh").args(["-c", command]).current_dir(root).output();
    match out {
        Ok(o) => CommandRunResult {
            ok: o.status.success(),
            exit_code: o.status.code().unwrap_or(1),
            stdout: String::from_utf8_lossy(&o.stdout).chars().take(8000).collect(),
            stderr: String::from_utf8_lossy(&o.stderr).chars().take(8000).collect(),
            duration_ms: t0.elapsed().as_millis(),
        },
        Err(e) => CommandRunResult {
            ok: false,
            exit_code: 1,
            stdout: String::new(),
            stderr: e.to_string(),
            duration_ms: t0.elapsed().as_millis(),
        },
    }
}

#[tauri::command]
async fn run_repo_command(path: String, command: String) -> CommandRunResult {
    tauri::async_runtime::spawn_blocking(move || run_repo_command_sync(&path, &command))
        .await
        .unwrap_or_else(|e| CommandRunResult { ok: false, exit_code: 1, stdout: String::new(), stderr: e.to_string(), duration_ms: 0 })
}

#[derive(Deserialize)]
pub struct ProviderChatMessage {
    pub role: String,
    pub content: String,
}

#[tauri::command]
async fn call_provider_chat(
    kind: String,
    base_url: String,
    api_key: String,
    model: String,
    strength: String,
    system_prompt: String,
    user_prompt: String,
    messages: Option<Vec<ProviderChatMessage>>,
) -> ChatResult {
    let client = match reqwest::Client::builder().timeout(Duration::from_secs(90)).build() {
        Ok(c) => c,
        Err(e) => return ChatResult { ok: false, status: 0, latency_ms: 0, content: String::new(), message: e.to_string() },
    };
    let base = base_url.trim().trim_end_matches('/');
    let effort = if strength == "max" { "high" } else { strength.as_str() };
    let t0 = Instant::now();

    let conv_msgs: Vec<serde_json::Value> = match messages {
        Some(list) if !list.is_empty() => list
            .into_iter()
            .map(|m| serde_json::json!({ "role": if m.role == "assistant" { "assistant" } else { "user" }, "content": m.content }))
            .collect(),
        _ => vec![serde_json::json!({ "role": "user", "content": user_prompt })],
    };

    if kind == "anthropic" {
        let body = serde_json::json!({
            "model": model, "max_tokens": 4096, "system": system_prompt,
            "messages": conv_msgs
        });
        let resp = client.post(format!("{base}/messages"))
            .header("x-api-key", api_key.trim())
            .header("anthropic-version", "2023-06-01")
            .json(&body).send().await;
        return match resp {
            Ok(r) => {
                let st = r.status().as_u16();
                let txt = r.text().await.unwrap_or_default();
                let ms = t0.elapsed().as_millis();
                if !(200..300).contains(&st) {
                    return ChatResult { ok: false, status: st, latency_ms: ms, content: String::new(), message: format!("HTTP {st}: {}", txt.chars().take(300).collect::<String>()) };
                }
                let j: serde_json::Value = serde_json::from_str(&txt).unwrap_or_default();
                let c = j.get("content").and_then(|a| a.as_array()).map(|arr| {
                    arr.iter().filter_map(|x| x.get("text").and_then(|s| s.as_str())).collect::<Vec<_>>().join("")
                }).unwrap_or_default();
                ChatResult { ok: true, status: st, latency_ms: ms, content: c, message: format!("HTTP {st} ({ms}ms)") }
            }
            Err(e) => ChatResult { ok: false, status: 0, latency_ms: t0.elapsed().as_millis(), content: String::new(), message: e.to_string() },
        };
    }

    if kind == "gemini" {
        let url = format!("{base}/models/{model}:generateContent?key={}", api_key.trim());
        let contents: Vec<serde_json::Value> = conv_msgs
            .iter()
            .map(|m| {
                let r = if m.get("role").and_then(|x| x.as_str()) == Some("assistant") { "model" } else { "user" };
                let t = m.get("content").and_then(|x| x.as_str()).unwrap_or_default();
                serde_json::json!({ "role": r, "parts": [{ "text": t }] })
            })
            .collect();
        let body = serde_json::json!({
            "systemInstruction": { "parts": [{ "text": system_prompt }] },
            "contents": contents
        });
        let resp = client.post(url).json(&body).send().await;
        return match resp {
            Ok(r) => {
                let st = r.status().as_u16();
                let txt = r.text().await.unwrap_or_default();
                let ms = t0.elapsed().as_millis();
                if !(200..300).contains(&st) {
                    return ChatResult { ok: false, status: st, latency_ms: ms, content: String::new(), message: format!("HTTP {st}: {}", txt.chars().take(300).collect::<String>()) };
                }
                let j: serde_json::Value = serde_json::from_str(&txt).unwrap_or_default();
                let c = j.pointer("/candidates/0/content/parts").and_then(|a| a.as_array()).map(|arr| {
                    arr.iter().filter_map(|x| x.get("text").and_then(|s| s.as_str())).collect::<Vec<_>>().join("")
                }).unwrap_or_default();
                ChatResult { ok: true, status: st, latency_ms: ms, content: c, message: format!("HTTP {st} ({ms}ms)") }
            }
            Err(e) => ChatResult { ok: false, status: 0, latency_ms: t0.elapsed().as_millis(), content: String::new(), message: e.to_string() },
        };
    }

    let mut full_msgs = Vec::with_capacity(conv_msgs.len() + 1);
    full_msgs.push(serde_json::json!({"role": "system", "content": system_prompt}));
    full_msgs.extend(conv_msgs);

    if kind == "ollama" {
        let body = serde_json::json!({
            "model": model, "stream": false,
            "messages": full_msgs
        });
        let resp = client.post(format!("{base}/api/chat")).json(&body).send().await;
        return match resp {
            Ok(r) => {
                let st = r.status().as_u16();
                let txt = r.text().await.unwrap_or_default();
                let ms = t0.elapsed().as_millis();
                if !(200..300).contains(&st) {
                    return ChatResult { ok: false, status: st, latency_ms: ms, content: String::new(), message: format!("HTTP {st}: {}", txt.chars().take(300).collect::<String>()) };
                }
                let j: serde_json::Value = serde_json::from_str(&txt).unwrap_or_default();
                let c = j.pointer("/message/content").and_then(|s| s.as_str()).unwrap_or_default().to_string();
                ChatResult { ok: true, status: st, latency_ms: ms, content: c, message: format!("HTTP {st} ({ms}ms)") }
            }
            Err(e) => ChatResult { ok: false, status: 0, latency_ms: t0.elapsed().as_millis(), content: String::new(), message: e.to_string() },
        };
    }

    let send_oai = |target: &str, with_effort: bool| {
        let body = if with_effort {
            serde_json::json!({
                "model": model, "reasoning_effort": effort,
                "messages": full_msgs
            })
        } else {
            serde_json::json!({
                "model": model,
                "messages": full_msgs
            })
        };
        let mut req = client.post(target).json(&body);
        if !api_key.trim().is_empty() {
            req = req.bearer_auth(api_key.trim());
        }
        req.send()
    };

    let mut target = format!("{base}/chat/completions");
    let mut res = match send_oai(&target, true).await {
        Ok(r) => (r.status().as_u16(), r.text().await.unwrap_or_default()),
        Err(e) => return ChatResult { ok: false, status: 0, latency_ms: t0.elapsed().as_millis(), content: String::new(), message: e.to_string() },
    };
    if res.0 == 404 || (!((200..300).contains(&res.0)) && !res.1.trim_start().starts_with('{')) {
        if let Ok(u) = reqwest::Url::parse(base) {
            if u.path() == "/" || u.path().is_empty() {
                target = format!("{base}/v1/chat/completions");
                if let Ok(r2) = send_oai(&target, true).await {
                    res = (r2.status().as_u16(), r2.text().await.unwrap_or_default());
                }
            }
        }
    }
    if res.0 == 400 && res.1.to_lowercase().contains("reasoning_effort") {
        if let Ok(r3) = send_oai(&target, false).await {
            res = (r3.status().as_u16(), r3.text().await.unwrap_or_default());
        }
    }
    let ms = t0.elapsed().as_millis();
    if !(200..300).contains(&res.0) {
        return ChatResult { ok: false, status: res.0, latency_ms: ms, content: String::new(), message: format!("HTTP {}: {}", res.0, res.1.chars().take(300).collect::<String>()) };
    }
    let j: serde_json::Value = serde_json::from_str(&res.1).unwrap_or_default();
    let content = j.pointer("/choices/0/message/content").and_then(|s| s.as_str()).unwrap_or_default().to_string();
    ChatResult { ok: true, status: res.0, latency_ms: ms, content, message: format!("HTTP {} ({ms}ms)", res.0) }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WebFetchResult {
    pub ok: bool,
    pub status: u16,
    pub title: String,
    pub content: String,
    pub message: String,
}

fn strip_html_text(raw: &str) -> (String, String) {
    let lower = raw.to_lowercase();
    let title = if let (Some(s), Some(e)) = (lower.find("<title>"), lower.find("</title>")) {
        if e > s + 7 {
            raw[s + 7..e].split_whitespace().collect::<Vec<_>>().join(" ")
        } else {
            String::new()
        }
    } else {
        String::new()
    };
    let mut out = String::with_capacity(raw.len().min(16384));
    let mut in_tag = false;
    let mut tag_buf = String::new();
    let mut skip_depth = false;
    for ch in raw.chars() {
        if ch == '<' {
            in_tag = true;
            tag_buf.clear();
            continue;
        }
        if ch == '>' && in_tag {
            in_tag = false;
            let t = tag_buf.trim().to_lowercase();
            if t.starts_with("script") || t.starts_with("style") {
                skip_depth = true;
            } else if t.starts_with("/script") || t.starts_with("/style") {
                skip_depth = false;
            } else if t.starts_with("/p") || t.starts_with("/div") || t.starts_with("/li") || t.starts_with("br") || t.starts_with("/h") {
                out.push('\n');
            }
            continue;
        }
        if in_tag {
            if tag_buf.len() < 32 {
                tag_buf.push(ch);
            }
        } else if !skip_depth {
            out.push(ch);
        }
    }
    let clean: String = out
        .replace("&nbsp;", " ")
        .replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .lines()
        .map(|l| l.split_whitespace().collect::<Vec<_>>().join(" "))
        .filter(|l| !l.is_empty())
        .collect::<Vec<_>>()
        .join("\n");
    let capped: String = clean.chars().take(12000).collect();
    (title, capped)
}

#[tauri::command]
async fn fetch_url_content(url: String) -> WebFetchResult {
    let trimmed = url.trim().to_string();
    if !(trimmed.starts_with("http://") || trimmed.starts_with("https://")) {
        return WebFetchResult { ok: false, status: 0, title: String::new(), content: String::new(), message: "仅支持 http:// 或 https:// 链接".into() };
    }
    let client = match reqwest::Client::builder().timeout(Duration::from_secs(15)).user_agent("StarArk-Workbench/1.0").build() {
        Ok(c) => c,
        Err(e) => return WebFetchResult { ok: false, status: 0, title: String::new(), content: String::new(), message: e.to_string() },
    };
    match client.get(&trimmed).send().await {
        Ok(r) => {
            let st = r.status().as_u16();
            let raw = r.text().await.unwrap_or_default();
            if !(200..300).contains(&st) {
                return WebFetchResult { ok: false, status: st, title: String::new(), content: String::new(), message: format!("HTTP {st}") };
            }
            let (title, content) = strip_html_text(&raw);
            let len = content.chars().count();
            WebFetchResult { ok: true, status: st, title, content, message: format!("HTTP {st} ({len} 字符)") }
        }
        Err(e) => WebFetchResult { ok: false, status: 0, title: String::new(), content: String::new(), message: e.to_string() },
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorktreeVerifyResult {
    pub ok: bool,
    pub isolated: bool,
    pub exit_code: i32,
    pub stdout: String,
    pub stderr: String,
    pub duration_ms: u128,
    pub message: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CommitResult {
    pub ok: bool,
    pub hash: String,
    pub message: String,
}

#[tauri::command]
async fn sandbox_worktree_verify(path: String, command: String, patches: Vec<FilePatchInput>) -> WorktreeVerifyResult {
    tauri::async_runtime::spawn_blocking(move || {
        let root = Path::new(path.trim());
        if !root.is_dir() {
            return WorktreeVerifyResult { ok: false, isolated: false, exit_code: 1, stdout: String::new(), stderr: "目录不存在".into(), duration_ms: 0, message: "目录不存在".into() };
        }
        let t0 = Instant::now();
        let has_commits = git_str(path.trim(), &["rev-parse", "--verify", "HEAD"]).is_some();
        if !has_commits {
            let r = run_repo_command_sync(&path, &command);
            return WorktreeVerifyResult {
                ok: r.ok,
                isolated: false,
                exit_code: r.exit_code,
                stdout: r.stdout,
                stderr: r.stderr,
                duration_ms: r.duration_ms,
                message: if r.ok { "非 Git/无提交仓库：已执行当前目录校验".into() } else { "校验命令未通过".into() },
            };
        }
        let wt_dir = std::env::temp_dir().join(format!("starark-wt-{}", std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis()).unwrap_or(0)));
        let add = Command::new("git").args(["-C", path.trim(), "worktree", "add", "--detach"]).arg(&wt_dir).arg("HEAD").output();
        if !matches!(add, Ok(ref o) if o.status.success()) {
            return WorktreeVerifyResult { ok: false, isolated: true, exit_code: 1, stdout: String::new(), stderr: "创建 worktree 失败".into(), duration_ms: t0.elapsed().as_millis(), message: "创建影子 worktree 失败".into() };
        }
        if let Some(st) = git_str(path.trim(), &["status", "--porcelain"]) {
            for line in st.lines() {
                if line.len() < 4 { continue; }
                let rel = line[3..].trim().trim_matches('"');
                if rel.is_empty() || rel.contains("node_modules") || rel.contains(".git") || rel.starts_with("dist") || rel.starts_with("target") {
                    continue;
                }
                if let (Some(src_abs), Some(dst_abs)) = (safe_join(root, rel), safe_join(&wt_dir, rel)) {
                    if src_abs.is_file() {
                        if let Some(p) = dst_abs.parent() { let _ = fs::create_dir_all(p); }
                        let _ = fs::copy(&src_abs, &dst_abs);
                    } else if src_abs.is_dir() {
                        let mut files = Vec::new();
                        walk_project(&src_abs, &src_abs, &mut files);
                        for f in files {
                            if let (Some(sa), Some(da)) = (safe_join(&src_abs, &f), safe_join(&dst_abs, &f)) {
                                if let Some(p) = da.parent() { let _ = fs::create_dir_all(p); }
                                let _ = fs::copy(sa, da);
                            }
                        }
                    }
                }
            }
        }
        for p in &patches {
            if let Some(abs) = safe_join(&wt_dir, &p.file) {
                if let Some(parent) = abs.parent() { let _ = fs::create_dir_all(parent); }
                let _ = fs::write(abs, &p.content);
            }
        }
        #[cfg(windows)]
        {
            let nm_src = root.join("node_modules");
            let nm_dst = wt_dir.join("node_modules");
            if nm_src.is_dir() && !nm_dst.exists() {
                let _ = Command::new("cmd").args(["/C", "mklink", "/J"]).arg(&nm_dst).arg(&nm_src).output();
            }
        }
        let r = run_repo_command_sync(&wt_dir.to_string_lossy(), &command);
        #[cfg(windows)]
        {
            let nm_dst = wt_dir.join("node_modules");
            if nm_dst.exists() { let _ = fs::remove_dir(&nm_dst); }
        }
        let _ = Command::new("git").args(["-C", path.trim(), "worktree", "remove", "--force"]).arg(&wt_dir).output();
        let _ = fs::remove_dir_all(&wt_dir);
        let ms = t0.elapsed().as_millis();
        WorktreeVerifyResult {
            ok: r.ok,
            isolated: true,
            exit_code: r.exit_code,
            stdout: r.stdout,
            stderr: r.stderr,
            duration_ms: ms,
            message: if r.ok { format!("Worktree 影子沙箱校验通过 ({ms}ms)") } else { "Worktree 影子沙箱校验失败".into() },
        }
    })
    .await
    .unwrap_or_else(|e| WorktreeVerifyResult { ok: false, isolated: false, exit_code: 1, stdout: String::new(), stderr: e.to_string(), duration_ms: 0, message: e.to_string() })
}

#[tauri::command]
async fn open_in_ide(path: String, file: String, line: u32, ide: String) -> GitActionResult {
    tauri::async_runtime::spawn_blocking(move || {
        let root = Path::new(path.trim());
        let target = if file.trim().is_empty() { root.to_path_buf() } else { safe_join(root, &file).unwrap_or_else(|| root.to_path_buf()) };
        let cmd = match ide.as_str() {
            "VS Code" => "code",
            "Zed" => "zed",
            _ => "cursor",
        };
        let loc = format!("{}:{line}", target.to_string_lossy());
        #[cfg(windows)]
        let has_cli = Command::new("where.exe").arg(cmd).output().map(|o| o.status.success()).unwrap_or(false);
        #[cfg(not(windows))]
        let has_cli = Command::new("which").arg(cmd).output().map(|o| o.status.success()).unwrap_or(false);

        if !has_cli {
            return GitActionResult {
                ok: false,
                message: format!("未检测到 {ide} 命令行（可在设置中切换编辑器或安装 {cmd} CLI）"),
            };
        }

        #[cfg(windows)]
        let res = if ide == "Zed" {
            Command::new("cmd").args(["/C", cmd, &loc]).spawn()
        } else {
            Command::new("cmd").args(["/C", cmd, "-g", &loc]).spawn()
        };
        #[cfg(not(windows))]
        let res = if ide == "Zed" {
            Command::new(cmd).arg(&loc).spawn()
        } else {
            Command::new(cmd).args(["-g", &loc]).spawn()
        };

        match res {
            Ok(_) => GitActionResult { ok: true, message: format!("已调用 {ide} 打开 {loc}") },
            Err(e) => GitActionResult { ok: false, message: format!("启动 {ide} 失败: {e}") },
        }
    })
    .await
    .unwrap_or_else(|e| GitActionResult { ok: false, message: e.to_string() })
}

#[tauri::command]
async fn git_commit_files(path: String, files: Vec<String>, message: String) -> CommitResult {
    tauri::async_runtime::spawn_blocking(move || {
        let dir = path.trim();
        if dir.is_empty() || message.trim().is_empty() {
            return CommitResult { ok: false, hash: String::new(), message: "缺少路径或 Commit 说明".into() };
        }
        if !files.is_empty() {
            let mut add = Command::new("git");
            add.args(["-C", dir, "add", "--"]);
            for f in &files { add.arg(f); }
            let _ = add.output();
        }
        let out = Command::new("git").args(["-C", dir, "commit", "-m", message.trim()]).output();
        match out {
            Ok(o) if o.status.success() => {
                let hash = git_str(dir, &["rev-parse", "--short", "HEAD"]).unwrap_or_default();
                CommitResult { ok: true, hash: hash.clone(), message: format!("已提交至 Git ({hash})") }
            }
            Ok(o) => CommitResult { ok: false, hash: String::new(), message: String::from_utf8_lossy(&o.stderr).trim().to_string() },
            Err(e) => CommitResult { ok: false, hash: String::new(), message: e.to_string() },
        }
    })
    .await
    .unwrap_or_else(|e| CommitResult { ok: false, hash: String::new(), message: e.to_string() })
}

#[tauri::command]
async fn apply_file_patches(path: String, task_id: String, patches: Vec<FilePatchInput>) -> GitActionResult {
    tauri::async_runtime::spawn_blocking(move || {
        let root = Path::new(path.trim());
        if !root.is_dir() {
            return GitActionResult { ok: false, message: "项目目录不存在".into() };
        }
        let Ok(state_p) = shared_state_path() else {
            return GitActionResult { ok: false, message: "无法创建备份目录".into() };
        };
        let clean_id: String = task_id.chars().map(|c| if c.is_ascii_alphanumeric() || c == '_' || c == '-' { c } else { '_' }).collect();
        let backup_dir = state_p.parent().unwrap().join("backups").join(clean_id);
        if fs::create_dir_all(&backup_dir).is_err() {
            return GitActionResult { ok: false, message: "创建备份目录失败".into() };
        }
        let mut entries = Vec::new();
        for p in &patches {
            let Some(abs) = safe_join(root, &p.file) else {
                return GitActionResult { ok: false, message: format!("非法路径: {}", p.file) };
            };
            let existed = abs.is_file();
            let prev = if existed { fs::read_to_string(&abs).unwrap_or_default() } else { String::new() };
            entries.push(BackupEntry { file: p.file.clone(), existed, content: prev });
        }
        let manifest = BackupManifest { repo_path: path.trim().to_string(), files: entries };
        if fs::write(backup_dir.join("manifest.json"), serde_json::to_string_pretty(&manifest).unwrap_or_default()).is_err() {
            return GitActionResult { ok: false, message: "写入备份清单失败".into() };
        }
        for p in &patches {
            if let Some(abs) = safe_join(root, &p.file) {
                if let Some(parent) = abs.parent() {
                    let _ = fs::create_dir_all(parent);
                }
                if let Err(e) = fs::write(&abs, &p.content) {
                    return GitActionResult { ok: false, message: format!("写入 {} 失败: {e}", p.file) };
                }
            }
        }
        GitActionResult { ok: true, message: format!("已写入 {} 个文件并保存原文件备份", patches.len()) }
    })
    .await
    .unwrap_or_else(|e| GitActionResult { ok: false, message: e.to_string() })
}

#[tauri::command]
async fn rollback_file_patches(task_id: String) -> GitActionResult {
    tauri::async_runtime::spawn_blocking(move || {
        let Ok(state_p) = shared_state_path() else {
            return GitActionResult { ok: false, message: "无法定位备份目录".into() };
        };
        let clean_id: String = task_id.chars().map(|c| if c.is_ascii_alphanumeric() || c == '_' || c == '-' { c } else { '_' }).collect();
        let manifest_p = state_p.parent().unwrap().join("backups").join(clean_id).join("manifest.json");
        let Ok(raw) = fs::read_to_string(&manifest_p) else {
            return GitActionResult { ok: false, message: "未找到备份快照".into() };
        };
        let Ok(manifest) = serde_json::from_str::<BackupManifest>(&raw) else {
            return GitActionResult { ok: false, message: "备份清单损坏".into() };
        };
        let root = Path::new(&manifest.repo_path);
        let count = manifest.files.len();
        for f in manifest.files {
            if let Some(abs) = safe_join(root, &f.file) {
                if f.existed {
                    let _ = fs::write(&abs, &f.content);
                } else if abs.is_file() {
                    let _ = fs::remove_file(&abs);
                }
            }
        }
        GitActionResult { ok: true, message: format!("已从备份还原 {count} 个文件") }
    })
    .await
    .unwrap_or_else(|e| GitActionResult { ok: false, message: e.to_string() })
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitBranchEntry {
    pub name: String,
    pub is_current: bool,
    pub is_remote: bool,
    pub upstream: String,
    pub track: String,
    pub last_commit: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitBranchConfig {
    pub remote_url: String,
    pub user_name: String,
    pub user_email: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitBranchesResult {
    pub ok: bool,
    pub has_git: bool,
    pub current: String,
    pub branches: Vec<GitBranchEntry>,
    pub config: GitBranchConfig,
    pub message: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitBranchActionResult {
    pub ok: bool,
    pub current: String,
    pub message: String,
    pub output: String,
}

fn run_git_cmd(root: &str, args: &[&str]) -> Result<String, String> {
    let out = Command::new("git")
        .arg("-C")
        .arg(root)
        .args(args)
        .output()
        .map_err(|e| format!("无法执行 git: {}", e))?;
    let stdout = String::from_utf8_lossy(&out.stdout).to_string();
    let stderr = String::from_utf8_lossy(&out.stderr).to_string();
    if out.status.success() {
        Ok(format!("{}\n{}", stdout, stderr).trim().to_string())
    } else {
        Err(if !stderr.trim().is_empty() { stderr } else { stdout }.trim().to_string())
    }
}

#[tauri::command]
async fn git_branches(path: String) -> GitBranchesResult {
    tauri::async_runtime::spawn_blocking(move || {
        let root = path.trim();
        if root.is_empty() || !Path::new(root).join(".git").exists() {
            return GitBranchesResult {
                ok: true,
                has_git: false,
                current: String::new(),
                branches: vec![],
                config: GitBranchConfig { remote_url: String::new(), user_name: String::new(), user_email: String::new() },
                message: "未初始化 Git 仓库".to_string(),
            };
        }
        let current = run_git_cmd(root, &["branch", "--show-current"]).unwrap_or_default();
        let list_out = run_git_cmd(
            root,
            &[
                "for-each-ref",
                "--sort=-committerdate",
                "--format=%(refname:short)|%(HEAD)|%(upstream:short)|%(upstream:track,nobracket)|%(subject)",
                "refs/heads",
                "refs/remotes",
            ],
        )
        .unwrap_or_default();

        let branches = list_out
            .lines()
            .map(|l| l.trim())
            .filter(|l| !l.is_empty() && !l.contains("/HEAD|"))
            .map(|line| {
                let parts: Vec<&str> = line.splitn(5, '|').collect();
                let name = parts.first().copied().unwrap_or("").to_string();
                let head = parts.get(1).copied().unwrap_or("");
                let upstream = parts.get(2).copied().unwrap_or("").to_string();
                let track = parts.get(3).copied().unwrap_or("").to_string();
                let last_commit = parts.get(4).copied().unwrap_or("").to_string();
                let is_remote = name.starts_with("origin/");
                GitBranchEntry {
                    is_current: head == "*" || name == current,
                    is_remote,
                    name,
                    upstream,
                    track,
                    last_commit,
                }
            })
            .collect();

        let config = GitBranchConfig {
            remote_url: run_git_cmd(root, &["remote", "get-url", "origin"]).unwrap_or_default(),
            user_name: run_git_cmd(root, &["config", "user.name"]).unwrap_or_default(),
            user_email: run_git_cmd(root, &["config", "user.email"]).unwrap_or_default(),
        };

        GitBranchesResult {
            ok: true,
            has_git: true,
            current,
            branches,
            config,
            message: String::new(),
        }
    })
    .await
    .unwrap_or_else(|e| GitBranchesResult {
        ok: false,
        has_git: true,
        current: String::new(),
        branches: vec![],
        config: GitBranchConfig { remote_url: String::new(), user_name: String::new(), user_email: String::new() },
        message: e.to_string(),
    })
}

#[tauri::command]
async fn git_branch_action(
    path: String,
    action: String,
    branch: Option<String>,
    new_name: Option<String>,
    force: Option<bool>,
    remote_url: Option<String>,
    user_name: Option<String>,
    user_email: Option<String>,
) -> GitBranchActionResult {
    tauri::async_runtime::spawn_blocking(move || {
        let root = path.trim();
        if root.is_empty() || !Path::new(root).join(".git").exists() {
            return GitBranchActionResult { ok: false, current: String::new(), message: "未检测到有效 Git 仓库".to_string(), output: String::new() };
        }
        let b = branch.unwrap_or_default().trim().to_string();
        let res: Result<(String, String), String> = match action.as_str() {
            "checkout" => {
                let target = b.trim_start_matches("origin/");
                run_git_cmd(root, &["checkout", target]).map(|o| (format!("已切换到分支 {}", target), o))
            }
            "create" => run_git_cmd(root, &["checkout", "-b", &b]).map(|o| (format!("已创建并切换到分支 {}", b), o)),
            "rename" => {
                let to = new_name.unwrap_or_default().trim().to_string();
                run_git_cmd(root, &["branch", "-m", &b, &to]).map(|o| (format!("已重命名为 {}", to), o))
            }
            "delete" => {
                let flag = if force.unwrap_or(false) { "-D" } else { "-d" };
                run_git_cmd(root, &["branch", flag, &b]).map(|o| (format!("已删除分支 {}", b), o))
            }
            "fetch" => run_git_cmd(root, &["fetch", "--all", "--prune"]).map(|o| ("已完成远端分支同步 (fetch)".to_string(), o)),
            "pull" => run_git_cmd(root, &["pull", "--rebase"]).map(|o| ("已完成拉取同步 (pull --rebase)".to_string(), o)),
            "push" => {
                let cur = run_git_cmd(root, &["branch", "--show-current"]).unwrap_or_else(|_| "HEAD".to_string());
                run_git_cmd(root, &["push", "-u", "origin", if cur.is_empty() { "HEAD" } else { &cur }])
                    .map(|o| (format!("已推送 {} 到远端", cur), o))
            }
            "merge-main" => {
                let target = if b.is_empty() { "main" } else { &b };
                run_git_cmd(root, &["merge", target]).map(|o| (format!("已将 {} 合并到当前分支", target), o))
            }
            "set-config" => {
                if let Some(u) = remote_url {
                    let url = u.trim();
                    if !url.is_empty() {
                        let has_origin = run_git_cmd(root, &["remote", "get-url", "origin"]).is_ok();
                        let _ = run_git_cmd(root, &["remote", if has_origin { "set-url" } else { "add" }, "origin", url]);
                    }
                }
                if let Some(un) = user_name {
                    if !un.trim().is_empty() {
                        let _ = run_git_cmd(root, &["config", "--local", "user.name", un.trim()]);
                    }
                }
                if let Some(ue) = user_email {
                    if !ue.trim().is_empty() {
                        let _ = run_git_cmd(root, &["config", "--local", "user.email", ue.trim()]);
                    }
                }
                Ok(("已保存仓库 Git 配置".to_string(), String::new()))
            }
            _ => Err(format!("不支持的操作: {}", action)),
        };

        let current = run_git_cmd(root, &["branch", "--show-current"]).unwrap_or_default();
        match res {
            Ok((message, output)) => GitBranchActionResult { ok: true, current, message, output },
            Err(err) => GitBranchActionResult { ok: false, current, message: err.clone(), output: err },
        }
    })
    .await
    .unwrap_or_else(|e| GitBranchActionResult { ok: false, current: String::new(), message: e.to_string(), output: String::new() })
}

static EMBEDDED_TITLES: std::sync::OnceLock<std::sync::Mutex<std::collections::HashMap<String, String>>> = std::sync::OnceLock::new();

fn embedded_titles() -> &'static std::sync::Mutex<std::collections::HashMap<String, String>> {
    EMBEDDED_TITLES.get_or_init(|| std::sync::Mutex::new(std::collections::HashMap::new()))
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EmbeddedBrowserMeta {
    pub url: String,
    pub title: String,
}

fn browser_label(tab_id: Option<&str>) -> String {
    match tab_id.map(|s| s.trim()).filter(|s| !s.is_empty()) {
        Some(id) => {
            let clean: String = id.chars().map(|c| if c.is_ascii_alphanumeric() || c == '-' || c == '_' { c } else { '_' }).collect();
            format!("starark-embedded-browser-{clean}")
        }
        None => "starark-embedded-browser".to_string(),
    }
}

#[tauri::command]
async fn sync_embedded_browser(
    app: tauri::AppHandle,
    tab_id: Option<String>,
    url: Option<String>,
    x: f64,
    y: f64,
    width: f64,
    height: f64,
    visible: bool,
) -> GitActionResult {
    use tauri::{LogicalPosition, LogicalSize, Manager, Rect, WebviewUrl};
    let (tx, rx) = std::sync::mpsc::channel::<GitActionResult>();
    let app_handle = app.clone();
    if let Err(e) = app.run_on_main_thread(move || {
        let label = browser_label(tab_id.as_deref());
        let safe_w = width.max(100.0);
        let safe_h = height.max(100.0);

        if !visible {
            for (wv_label, wv) in app_handle.webviews() {
                if wv_label.starts_with("starark-embedded-browser") {
                    let _ = wv.hide();
                }
            }
            let _ = tx.send(GitActionResult { ok: true, message: "hidden".to_string() });
            return;
        }

        for (wv_label, wv) in app_handle.webviews() {
            if wv_label.starts_with("starark-embedded-browser") && wv_label != label {
                let _ = wv.hide();
            }
        }

        if let Some(wv) = app_handle.get_webview(&label) {
            let _ = wv.set_bounds(Rect {
                position: LogicalPosition::new(x, y).into(),
                size: LogicalSize::new(safe_w, safe_h).into(),
            });
            if let Some(u) = url {
                if let Ok(parsed) = u.trim().parse::<tauri::Url>() {
                    let _ = wv.navigate(parsed);
                }
            }
            let _ = wv.show();
            let _ = tx.send(GitActionResult { ok: true, message: "updated".to_string() });
            return;
        }

        let Some(target_str) = url.map(|s| s.trim().to_string()).filter(|s| !s.is_empty()) else {
            let _ = tx.send(GitActionResult { ok: true, message: "waiting-url".to_string() });
            return;
        };
        let parsed = match target_str.parse::<tauri::Url>() {
            Ok(u) => u,
            Err(e) => {
                let _ = tx.send(GitActionResult { ok: false, message: format!("URL 无效: {}", e) });
                return;
            }
        };

        let Some(main_win) = app_handle.get_window("main") else {
            let _ = tx.send(GitActionResult { ok: false, message: "未找到主窗口 main".to_string() });
            return;
        };

        let builder = tauri::webview::WebviewBuilder::new(label.clone(), WebviewUrl::External(parsed))
            .on_document_title_changed(move |wv, title| {
                if let Ok(mut map) = embedded_titles().lock() {
                    map.insert(wv.label().to_string(), title);
                }
            });
        let res = match main_win.add_child(builder, LogicalPosition::new(x, y), LogicalSize::new(safe_w, safe_h)) {
            Ok(_) => GitActionResult { ok: true, message: "mounted".to_string() },
            Err(e) => GitActionResult { ok: false, message: format!("内嵌浏览器挂载失败: {}", e) },
        };
        let _ = tx.send(res);
    }) {
        return GitActionResult { ok: false, message: format!("主线程调度失败: {}", e) };
    }

    tauri::async_runtime::spawn_blocking(move || {
        rx.recv().unwrap_or_else(|_| GitActionResult { ok: false, message: "内嵌浏览器响应中断".to_string() })
    })
    .await
    .unwrap_or_else(|e| GitActionResult { ok: false, message: e.to_string() })
}

#[tauri::command]
fn control_embedded_browser(app: tauri::AppHandle, action: String, tab_id: Option<String>) -> GitActionResult {
    use tauri::Manager;
    let label = browser_label(tab_id.as_deref());
    let Some(wv) = app.get_webview(&label) else {
        return GitActionResult { ok: false, message: "内嵌浏览器尚未挂载".to_string() };
    };
    let script = match action.as_str() {
        "back" => "history.back()",
        "forward" => "history.forward()",
        "reload" => "location.reload()",
        _ => "",
    };
    if !script.is_empty() {
        let _ = wv.eval(script);
    }
    GitActionResult { ok: true, message: "ok".to_string() }
}

#[tauri::command]
fn close_embedded_browser_tab(app: tauri::AppHandle, tab_id: String) -> GitActionResult {
    use tauri::Manager;
    let label = browser_label(Some(&tab_id));
    if let Ok(mut map) = embedded_titles().lock() {
        map.remove(&label);
    }
    if let Some(wv) = app.get_webview(&label) {
        let _ = wv.close();
    }
    GitActionResult { ok: true, message: "closed".to_string() }
}

#[tauri::command]
fn get_embedded_browser_url(app: tauri::AppHandle, tab_id: Option<String>) -> String {
    use tauri::Manager;
    let label = browser_label(tab_id.as_deref());
    let Some(wv) = app.get_webview(&label) else {
        return String::new();
    };
    wv.url().map(|u| u.to_string()).unwrap_or_default()
}

#[tauri::command]
fn get_embedded_browser_meta(app: tauri::AppHandle, tab_id: Option<String>) -> EmbeddedBrowserMeta {
    use tauri::Manager;
    let label = browser_label(tab_id.as_deref());
    let Some(wv) = app.get_webview(&label) else {
        return EmbeddedBrowserMeta { url: String::new(), title: String::new() };
    };
    let url = wv.url().map(|u| u.to_string()).unwrap_or_default();
    let title = embedded_titles()
        .lock()
        .ok()
        .and_then(|m| m.get(&label).cloned())
        .unwrap_or_default();
    EmbeddedBrowserMeta { url, title }
}

#[tauri::command]
fn exec_embedded_browser_step(
    app: tauri::AppHandle,
    action: String,
    url: Option<String>,
    selector: Option<String>,
    text: Option<String>,
    value: Option<String>,
    key: Option<String>,
    delta_y: Option<f64>,
) -> GitActionResult {
    use tauri::Manager;
    let Some(wv) = app.get_webview("starark-embedded-browser") else {
        return GitActionResult { ok: false, message: "内嵌浏览器尚未挂载".to_string() };
    };

    if action == "open" {
        if let Some(u) = url {
            if let Ok(parsed) = u.trim().parse::<tauri::Url>() {
                let _ = wv.navigate(parsed);
                return GitActionResult { ok: true, message: "navigated".to_string() };
            }
        }
        return GitActionResult { ok: false, message: "URL 无效".to_string() };
    }

    let sel_json = serde_json::to_string(&selector.unwrap_or_default()).unwrap_or_else(|_| "\"\"".to_string());
    let txt_json = serde_json::to_string(&text.unwrap_or_default()).unwrap_or_else(|_| "\"\"".to_string());
    let val_json = serde_json::to_string(&value.unwrap_or_default()).unwrap_or_else(|_| "\"\"".to_string());
    let key_json = serde_json::to_string(&key.unwrap_or_else(|| "Enter".to_string())).unwrap_or_else(|_| "\"Enter\"".to_string());
    let act_json = serde_json::to_string(&action).unwrap_or_else(|_| "\"\"".to_string());
    let dy = delta_y.unwrap_or(300.0);

    let script = format!(
        r##"(() => {{
  const act = {act_json};
  const sel = {sel_json};
  const txt = {txt_json};
  const val = {val_json};
  const keyName = {key_json};
  const dy = {dy};

  let layer = document.getElementById('__starark_agent_overlay');
  if (!layer && document.body) {{
    layer = document.createElement('div');
    layer.id = '__starark_agent_overlay';
    layer.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:2147483647;overflow:hidden;';
    layer.innerHTML = '<div id="__starark_hl" style="position:fixed;border:2px solid #4268E8;background:rgba(66,104,232,0.14);border-radius:6px;transition:all 260ms ease;opacity:0;"></div><div id="__starark_cur" style="position:fixed;transition:left 280ms cubic-bezier(.22,1,.36,1),top 280ms cubic-bezier(.22,1,.36,1),opacity 180ms ease;opacity:0;left:48%;top:42%;display:flex;align-items:flex-start;"><svg width="24" height="24" viewBox="0 0 24 24" fill="#4268E8" stroke="#fff" stroke-width="2" style="filter:drop-shadow(0 2px 5px rgba(0,0,0,.4))"><path d="M4 2l15 10-6.5 1.5L9 20z"/></svg><span style="margin-left:4px;margin-top:14px;padding:2px 7px;border-radius:999px;background:#4268E8;color:#fff;font:600 11px/1.3 system-ui;box-shadow:0 2px 6px rgba(66,104,232,.45);white-space:nowrap;">Agent</span></div>';
    document.body.appendChild(layer);
  }}
  const hl = document.getElementById('__starark_hl');
  const cur = document.getElementById('__starark_cur');
  const showAtPoint = (cx, cy, rect, isClick) => {{
    if (!cur) return;
    void cur.offsetWidth;
    if (hl && rect) {{
      hl.style.left = rect.left + 'px';
      hl.style.top = rect.top + 'px';
      hl.style.width = rect.width + 'px';
      hl.style.height = rect.height + 'px';
      hl.style.opacity = '1';
    }} else if (hl) {{
      hl.style.opacity = '0';
    }}
    cur.style.left = cx + 'px';
    cur.style.top = cy + 'px';
    cur.style.opacity = '1';
    if (isClick && layer) {{
      const ring = document.createElement('div');
      ring.style.cssText = 'position:fixed;left:' + (cx - 14) + 'px;top:' + (cy - 14) + 'px;width:28px;height:28px;border:2px solid #4268E8;border-radius:9999px;background:rgba(66,104,232,0.28);transition:transform 450ms ease,opacity 450ms ease;';
      layer.appendChild(ring);
      requestAnimationFrame(() => {{ ring.style.transform = 'scale(2.1)'; ring.style.opacity = '0'; }});
      setTimeout(() => ring.remove(), 480);
    }}
    clearTimeout(window.__stararkFadeTimer);
    window.__stararkFadeTimer = setTimeout(() => {{
      if (hl) hl.style.opacity = '0';
      if (cur) cur.style.opacity = '0';
    }}, 5000);
  }};
  const showAt = (el, isClick) => {{
    if (!el) {{
      showAtPoint(Math.round(window.innerWidth * 0.5), Math.round(window.innerHeight * 0.35), null, isClick);
      return;
    }}
    const r = el.getBoundingClientRect();
    showAtPoint(Math.round(r.left + r.width / 2), Math.round(r.top + r.height / 2), r, isClick);
  }};

  const el = sel ? document.querySelector(sel) : document.activeElement;
  if (el && typeof el.scrollIntoView === 'function') {{
    el.scrollIntoView({{ block: 'center', inline: 'center' }});
  }}
  if (act === 'show_cursor') {{
    showAtPoint(Math.round(window.innerWidth * 0.5), Math.round(window.innerHeight * 0.35), null, false);
  }} else if (act === 'click') {{
    showAt(el, true);
    if (el && typeof el.focus === 'function') el.focus();
    if (el && typeof el.click === 'function') el.click();
  }} else if (act === 'hover') {{
    showAt(el, false);
    if (el) {{
      el.dispatchEvent(new MouseEvent('mouseenter', {{ bubbles: true }}));
      el.dispatchEvent(new MouseEvent('mouseover', {{ bubbles: true }}));
    }}
  }} else if (act === 'type') {{
    showAt(el, true);
    if (el && typeof el.focus === 'function') el.focus();
    if (el && 'value' in el) {{
      const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
      if (setter) setter.call(el, txt); else el.value = txt;
      el.dispatchEvent(new Event('input', {{ bubbles: true }}));
      el.dispatchEvent(new Event('change', {{ bubbles: true }}));
    }}
  }} else if (act === 'select' && el) {{
    showAt(el, false);
    if ('value' in el) {{
      el.value = val || txt;
      el.dispatchEvent(new Event('input', {{ bubbles: true }}));
      el.dispatchEvent(new Event('change', {{ bubbles: true }}));
    }}
  }} else if (act === 'press_key') {{
    const target = el || document.activeElement || document.body;
    target.dispatchEvent(new KeyboardEvent('keydown', {{ key: keyName, bubbles: true, cancelable: true }}));
    target.dispatchEvent(new KeyboardEvent('keypress', {{ key: keyName, bubbles: true, cancelable: true }}));
    target.dispatchEvent(new KeyboardEvent('keyup', {{ key: keyName, bubbles: true, cancelable: true }}));
    if (keyName === 'Enter' && target && target.form) {{
      if (typeof target.form.requestSubmit === 'function') target.form.requestSubmit();
      else target.form.submit();
    }}
  }} else if (act === 'scroll') {{
    window.scrollBy({{ top: dy, behavior: 'smooth' }});
  }}
}})();"##,
        act_json = act_json,
        sel_json = sel_json,
        txt_json = txt_json,
        val_json = val_json,
        key_json = key_json,
        dy = dy,
    );

    let _ = wv.eval(script);
    GitActionResult { ok: true, message: "ok".to_string() }
}

#[tauri::command]
fn open_native_browser_window(app: tauri::AppHandle, url: String) -> GitActionResult {
    use tauri::Manager;
    let parsed = match url.trim().parse::<tauri::Url>() {
        Ok(u) => u,
        Err(e) => {
            return GitActionResult {
                ok: false,
                message: format!("URL 无效: {}", e),
            }
        }
    };
    if let Some(win) = app.get_webview_window("starark-browser") {
        let _ = win.navigate(parsed);
        let _ = win.show();
        let _ = win.set_focus();
        return GitActionResult {
            ok: true,
            message: "已更新内置浏览器窗口地址".to_string(),
        };
    }
    match tauri::WebviewWindowBuilder::new(&app, "starark-browser", tauri::WebviewUrl::External(parsed))
        .title("StarArk 内置浏览器 (WebView2)")
        .inner_size(1200.0, 820.0)
        .build()
    {
        Ok(_) => GitActionResult {
            ok: true,
            message: "已打开内置 Chromium 浏览器窗口".to_string(),
        },
        Err(e) => GitActionResult {
            ok: false,
            message: format!("打开内置浏览器失败: {}", e),
        },
    }
}

#[tauri::command]
fn read_clipboard_text() -> Result<String, String> {
    #[cfg(target_os = "windows")]
    {
        use std::ffi::c_void;
        const CF_UNICODETEXT: u32 = 13;
        #[link(name = "user32")]
        extern "system" {
            fn OpenClipboard(hwnd: *mut c_void) -> i32;
            fn CloseClipboard() -> i32;
            fn GetClipboardData(format: u32) -> *mut c_void;
        }
        #[link(name = "kernel32")]
        extern "system" {
            fn GlobalLock(hmem: *mut c_void) -> *const u16;
            fn GlobalUnlock(hmem: *mut c_void) -> i32;
        }
        unsafe {
            if OpenClipboard(std::ptr::null_mut()) == 0 {
                return Err("无法打开剪贴板".to_string());
            }
            let handle = GetClipboardData(CF_UNICODETEXT);
            if handle.is_null() {
                CloseClipboard();
                return Ok(String::new());
            }
            let ptr = GlobalLock(handle);
            if ptr.is_null() {
                CloseClipboard();
                return Ok(String::new());
            }
            let mut len = 0usize;
            while *ptr.add(len) != 0 {
                len += 1;
            }
            let slice = std::slice::from_raw_parts(ptr, len);
            let text = String::from_utf16_lossy(slice);
            GlobalUnlock(handle);
            CloseClipboard();
            Ok(text)
        }
    }
    #[cfg(target_os = "macos")]
    {
        let out = std::process::Command::new("pbpaste")
            .output()
            .map_err(|e| e.to_string())?;
        Ok(String::from_utf8_lossy(&out.stdout).to_string())
    }
    #[cfg(all(not(target_os = "windows"), not(target_os = "macos")))]
    {
        Ok(String::new())
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            load_workbench_state,
            save_workbench_state,
            pick_local_folder,
            fetch_provider_models,
            inspect_local_repo,
            setup_local_git,
            scan_project_files,
            search_project_text,
            read_repo_files,
            run_repo_command,
            call_provider_chat,
            fetch_url_content,
            apply_file_patches,
            rollback_file_patches,
            sandbox_worktree_verify,
            open_in_ide,
            git_commit_files,
            git_branches,
            git_branch_action,
            open_native_browser_window,
            sync_embedded_browser,
            control_embedded_browser,
            close_embedded_browser_tab,
            exec_embedded_browser_step,
            get_embedded_browser_url,
            get_embedded_browser_meta,
            read_clipboard_text
        ])
        .run(tauri::generate_context!())
        .expect("error while running Agent Workbench");
}
