//! What the page asks for now and then: git changes and the saved state.

use std::collections::HashMap;
use std::fs;
use std::io::Read;
use std::os::windows::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::OnceLock;

use serde_json::{Value, json};

const CREATE_NO_WINDOW: u32 = 0x0800_0000;

pub fn data_dir() -> PathBuf {
    if let Some(d) = std::env::var_os("CL_HOME") {
        return d.into();
    }
    static DIR: OnceLock<PathBuf> = OnceLock::new();
    DIR.get_or_init(|| in_appdata(Path::new(&std::env::var_os("APPDATA").unwrap_or_else(|| ".".into())))).clone()
}

/// The app was called Chorus Lite until 0.1.0. Its folder is renamed once; if Windows refuses (that app is still open), it is used as it is.
fn in_appdata(appdata: &Path) -> PathBuf {
    let (new, old) = (appdata.join("KiteLite"), appdata.join("ChorusLite"));
    if !new.exists() && old.exists() && fs::rename(&old, &new).is_err() {
        return old;
    }
    new
}

pub fn load_state() -> Value {
    fs::read_to_string(data_dir().join("state.json")).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or(Value::Null)
}

pub fn save_state(state: &Value) -> std::io::Result<()> {
    let dir = data_dir();
    fs::create_dir_all(&dir)?;
    let tmp = dir.join("state.tmp");
    fs::write(&tmp, serde_json::to_vec(state)?)?;
    fs::rename(tmp, dir.join("state.json"))
}

// ── git ──

fn git(cwd: &str, args: &[&str]) -> Result<String, String> {
    let out = Command::new("git")
        .arg("-C")
        .arg(cwd)
        // a repository's own settings must not start programs just because its changes are looked at
        .args(["--no-optional-locks", "-c", "core.fsmonitor=false", "-c", "core.quotepath=false"])
        .args(args)
        .creation_flags(CREATE_NO_WINDOW)
        .output()
        .map_err(|_| "Git was not found on your PATH.".to_string())?;
    if out.status.success() {
        Ok(String::from_utf8_lossy(&out.stdout).into_owned())
    } else {
        Err(String::from_utf8_lossy(&out.stderr).lines().next().unwrap_or("git failed").to_string())
    }
}

pub fn git_status(cwd: &str) -> Value {
    let status = match git(cwd, &["status", "--porcelain=v1", "-z", "-b", "-uall", "--", "."]) {
        Ok(s) => s,
        Err(e) if e.contains("not a git repository") => return json!({ "repo": false }),
        Err(e) => return json!({ "repo": false, "error": e }),
    };
    // porcelain paths are relative to the repository root, so every later call runs from there
    let root = git(cwd, &["rev-parse", "--show-toplevel"]).map(|s| s.trim().to_string()).unwrap_or_else(|_| cwd.to_string());
    let mut counts = HashMap::new();
    for line in git(cwd, &["diff", "--numstat", "--no-renames", "HEAD"]).unwrap_or_default().lines() {
        let mut f = line.splitn(3, '\t');
        if let (Some(a), Some(d), Some(p)) = (f.next(), f.next(), f.next()) {
            counts.insert(p.to_string(), (a.parse::<u64>().unwrap_or(0), d.parse::<u64>().unwrap_or(0)));
        }
    }
    let (mut branch, mut files, mut total) = (String::new(), Vec::new(), 0usize);
    let mut parts = status.split('\0');
    while let Some(entry) = parts.next() {
        if let Some(b) = entry.strip_prefix("## ") {
            branch = b.split("...").next().unwrap_or(b).to_string();
            continue;
        }
        if entry.len() < 4 {
            continue;
        }
        let (code, path) = entry.split_at(3);
        if code.starts_with('R') || code.starts_with('C') {
            parts.next(); // the old name of a rename follows on its own
        }
        total += 1;
        if files.len() < 500 {
            let (add, del) = counts.get(path).copied().unwrap_or((0, 0));
            files.push(json!({ "path": path, "code": code.trim(), "add": add, "del": del }));
        }
    }
    json!({ "repo": true, "root": root, "branch": branch, "files": files, "total": total })
}

pub fn git_diff(root: &str, path: &str, untracked: bool) -> Result<String, String> {
    const CAP: u64 = 200 * 1024;
    if untracked {
        let full = inside(root, path).ok_or("That file is not in this project.")?;
        let mut buf = Vec::new();
        fs::File::open(full).and_then(|f| f.take(CAP).read_to_end(&mut buf)).map_err(|e| e.to_string())?;
        if buf.contains(&0) {
            return Ok("Binary file".into());
        }
        return Ok(String::from_utf8_lossy(&buf).lines().map(|l| format!("+{l}\n")).collect());
    }
    let args = ["diff", "--no-ext-diff", "--no-textconv", "--no-color", "HEAD", "--", path];
    let mut text = git(root, &args).or_else(|_| git(root, &["diff", "--no-ext-diff", "--no-textconv", "--no-color", "--cached", "--", path]))?;
    if text.len() as u64 > CAP {
        let mut cut = CAP as usize;
        while !text.is_char_boundary(cut) {
            cut -= 1;
        }
        text.truncate(cut);
        text.push_str("\n… the rest of this diff is too long to show");
    }
    Ok(text)
}

/// `rel` under `root`, or nothing when it would leave the folder.
pub fn inside(root: &str, rel: &str) -> Option<PathBuf> {
    let base = fs::canonicalize(root).ok()?;
    let full = fs::canonicalize(base.join(rel)).ok()?;
    full.starts_with(&base).then_some(full)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_chorus_lite_folder_is_taken_over() {
        let dir = std::env::temp_dir().join(format!("kite-lite-data-{}", std::process::id()));
        fs::create_dir_all(dir.join("ChorusLite")).unwrap();
        fs::write(dir.join("ChorusLite/state.json"), "{}").unwrap();
        assert_eq!(in_appdata(&dir), dir.join("KiteLite"));
        assert!(dir.join("KiteLite/state.json").is_file() && !dir.join("ChorusLite").exists());
        // a new folder that is already there wins, and the old one is left alone
        fs::create_dir_all(dir.join("ChorusLite")).unwrap();
        assert_eq!(in_appdata(&dir), dir.join("KiteLite"));
        assert!(dir.join("ChorusLite").exists());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_path_cannot_leave_the_project() {
        let dir = std::env::temp_dir().join(format!("cl-test-{}", std::process::id()));
        fs::create_dir_all(dir.join("project")).unwrap();
        fs::write(dir.join("outside.txt"), "no").unwrap();
        fs::write(dir.join("project/a.txt"), "hi").unwrap();
        let root = dir.join("project");
        let root = root.to_str().unwrap();
        assert!(inside(root, "a.txt").is_some());
        assert!(inside(root, "../outside.txt").is_none());
        fs::remove_dir_all(dir).unwrap();
    }
}
