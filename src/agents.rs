//! The agent CLIs: where they are and how to start them.
//!
//! npm installs a CLI as a `.cmd` shim. Starting through `cmd.exe` would hand a task's text to a shell, so the
//! shim is read and the program behind it is started directly, with every argument passed as it is.

use std::path::{Path, PathBuf};

use portable_pty::CommandBuilder;

pub const AGENTS: [(&str, &str); 5] =
    [("claude", "Claude Code"), ("codex", "Codex"), ("gemini", "Gemini CLI"), ("opencode", "OpenCode"), ("shell", "PowerShell")];

pub fn which(name: &str) -> Option<PathBuf> {
    let path = std::env::var_os("PATH")?;
    for dir in std::env::split_paths(&path) {
        for ext in ["exe", "cmd", "bat"] {
            let p = dir.join(format!("{name}.{ext}"));
            if p.is_file() {
                return Some(p);
            }
        }
    }
    None
}

pub struct Launch {
    pub program: PathBuf,
    pub args: Vec<String>,
    /// false: the program is reached through cmd.exe, so the page types the task in instead
    pub takes_prompt: bool,
}

/// The file an npm shim ends up running: the last quoted `%dp0%\…` path that is not node itself.
pub fn shim_target(text: &str, dir: &Path) -> Option<PathBuf> {
    text.split('"')
        .filter_map(|part| part.strip_prefix("%dp0%\\").or_else(|| part.strip_prefix("%~dp0\\")))
        .filter(|rel| !rel.eq_ignore_ascii_case("node.exe"))
        .last()
        .map(|rel| dir.join(rel))
}

pub fn resolve(agent: &str) -> Option<Launch> {
    if agent == "shell" {
        let program = which("pwsh").or_else(|| which("powershell"))?;
        return Some(Launch { program, args: vec!["-NoLogo".into()], takes_prompt: false });
    }
    let found = which(agent)?;
    let ext = |p: &Path| p.extension().and_then(|e| e.to_str()).unwrap_or("").to_ascii_lowercase();
    if ext(&found) == "exe" {
        return Some(Launch { program: found, args: vec![], takes_prompt: true });
    }
    let dir = found.parent()?.to_path_buf();
    if let Some(target) = std::fs::read_to_string(&found).ok().and_then(|t| shim_target(&t, &dir)).filter(|t| t.is_file()) {
        match ext(&target).as_str() {
            "exe" => return Some(Launch { program: target, args: vec![], takes_prompt: true }),
            "js" | "mjs" | "cjs" => {
                let local = dir.join("node.exe");
                let node = if local.is_file() { local } else { which("node")? };
                return Some(Launch { program: node, args: vec![target.to_string_lossy().into_owned()], takes_prompt: true });
            }
            _ => {}
        }
    }
    Some(Launch { program: "cmd.exe".into(), args: vec!["/d".into(), "/c".into(), found.to_string_lossy().into_owned()], takes_prompt: false })
}

/// Splits the "extra arguments" setting at spaces; double quotes keep a part together.
pub fn split_args(s: &str) -> Vec<String> {
    let (mut out, mut cur, mut quoted, mut any) = (Vec::new(), String::new(), false, false);
    for c in s.chars() {
        match c {
            '"' => {
                quoted = !quoted;
                any = true;
            }
            c if c.is_whitespace() && !quoted => {
                if any {
                    out.push(std::mem::take(&mut cur));
                    any = false;
                }
            }
            c => {
                cur.push(c);
                any = true;
            }
        }
    }
    if any {
        out.push(cur);
    }
    out
}

fn resume_args(agent: &str) -> &'static [&'static str] {
    match agent {
        "claude" | "opencode" => &["--continue"],
        "codex" => &["resume", "--last"],
        "gemini" => &["--resume", "latest"],
        _ => &[],
    }
}

/// The command for one terminal, and the task text that still has to be typed in (if it could not be passed).
pub fn command(agent: &str, cwd: &str, resume: bool, prompt: &str, extra: &str) -> Result<(CommandBuilder, String), String> {
    let launch = resolve(agent).ok_or_else(|| format!("\"{agent}\" was not found on your PATH. Install it, then restart Chorus Lite."))?;
    if !Path::new(cwd).is_dir() {
        return Err(format!("The folder {cwd} no longer exists."));
    }
    let mut cmd = CommandBuilder::new(&launch.program);
    cmd.args(&launch.args);
    let mut type_in = String::new();
    if agent != "shell" {
        cmd.args(split_args(extra));
        if resume {
            cmd.args(resume_args(agent));
        } else if !prompt.is_empty() {
            if launch.takes_prompt {
                // a task starting with "-" must not be read as an option
                let text = if prompt.starts_with('-') { format!(" {prompt}") } else { prompt.to_string() };
                match agent {
                    "gemini" => cmd.args(["-i", text.as_str()]),
                    "opencode" => cmd.args(["--prompt", text.as_str()]),
                    _ => cmd.arg(text),
                }
            } else {
                type_in = prompt.to_string();
            }
        }
    }
    cmd.cwd(cwd);
    // started from inside another agent's terminal, these would make a new Claude Code think it is a child
    for k in ["CLAUDECODE", "CLAUDE_CODE_ENTRYPOINT", "CLAUDE_CODE_SSE_PORT", "CLAUDE_CODE_SESSION_ID", "CLAUDE_CODE_CHILD_SESSION"] {
        cmd.env_remove(k);
    }
    cmd.env("TERM", "xterm-256color");
    cmd.env("COLORTERM", "truecolor");
    Ok((cmd, type_in))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_an_npm_shim() {
        let dir = Path::new("C:\\npm");
        let exe = "@ECHO off\r\n\"%dp0%\\node_modules\\a\\bin\\claude.exe\"   %*\r\n";
        assert_eq!(shim_target(exe, dir), Some(dir.join("node_modules\\a\\bin\\claude.exe")));
        let js = "IF EXIST \"%dp0%\\node.exe\" (\r\n SET \"_prog=%dp0%\\node.exe\"\r\n)\r\n\"%_prog%\"  \"%dp0%\\node_modules\\b\\cli.js\" %*";
        assert_eq!(shim_target(js, dir), Some(dir.join("node_modules\\b\\cli.js")));
    }

    #[test]
    fn splits_extra_arguments() {
        assert_eq!(split_args("  --model opus  --add-dir \"C:\\My Files\" "), ["--model", "opus", "--add-dir", "C:\\My Files"]);
        assert!(split_args("").is_empty());
    }
}
