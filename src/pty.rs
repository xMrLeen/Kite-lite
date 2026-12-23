//! Terminals (ConPTY) and the one pipe their output takes into the page.
//!
//! Output is collected for a few milliseconds and sent as one batch. The next batch waits until the page has
//! taken the last one, so an agent that prints megabytes cannot fill the window with a queue of scripts.
//! With nothing to print, every thread here sleeps: no timers, no polling.

use std::collections::HashMap;
use std::io::{Read, Write};
use std::sync::mpsc::{Sender, channel};
use std::sync::{Arc, Condvar, Mutex};
use std::thread;
use std::time::{Duration, Instant};

use portable_pty::{ChildKiller, CommandBuilder, MasterPty, PtySize, native_pty_system};

const HIGH_WATER: usize = 512 * 1024;

pub enum Item {
    Data(String, Vec<u8>),
    Exit(String, u32),
}

#[derive(Default)]
struct Pending {
    items: Vec<Item>,
    bytes: usize,
    in_flight: Option<Instant>,
}

#[derive(Default)]
pub struct Outbox {
    pending: Mutex<Pending>,
    changed: Condvar,
}

impl Outbox {
    fn data(&self, sid: &str, chunk: &[u8]) {
        let mut p = self.pending.lock().unwrap();
        while p.bytes > HIGH_WATER {
            p = self.changed.wait_timeout(p, Duration::from_millis(100)).unwrap().0;
        }
        p.bytes += chunk.len();
        match p.items.last_mut() {
            Some(Item::Data(id, buf)) if id == sid => buf.extend_from_slice(chunk),
            _ => p.items.push(Item::Data(sid.to_string(), chunk.to_vec())),
        }
        self.changed.notify_all();
    }
    fn exit(&self, sid: &str, code: u32) {
        self.pending.lock().unwrap().items.push(Item::Exit(sid.to_string(), code));
        self.changed.notify_all();
    }
    /// The page has written the last batch.
    pub fn ack(&self) {
        self.pending.lock().unwrap().in_flight = None;
        self.changed.notify_all();
    }
    /// Runs on its own thread for the life of the app.
    pub fn pump(&self, send: impl Fn(Vec<Item>)) {
        loop {
            {
                let mut p = self.pending.lock().unwrap();
                while p.items.is_empty() {
                    p = self.changed.wait(p).unwrap();
                }
            }
            thread::sleep(Duration::from_millis(8));
            let batch = {
                let mut p = self.pending.lock().unwrap();
                while p.in_flight.is_some_and(|t| t.elapsed() < Duration::from_secs(1)) {
                    p = self.changed.wait_timeout(p, Duration::from_millis(50)).unwrap().0;
                }
                p.in_flight = Some(Instant::now());
                p.bytes = 0;
                std::mem::take(&mut p.items)
            };
            self.changed.notify_all();
            send(batch);
        }
    }
}

struct Term {
    master: Box<dyn MasterPty + Send>,
    input: Sender<Vec<u8>>,
    killer: Box<dyn ChildKiller + Send + Sync>,
}

#[derive(Clone, Default)]
pub struct Ptys {
    map: Arc<Mutex<HashMap<String, Term>>>,
    pub out: Arc<Outbox>,
}

fn size(cols: u16, rows: u16) -> PtySize {
    PtySize { cols: cols.clamp(2, 500), rows: rows.clamp(2, 300), pixel_width: 0, pixel_height: 0 }
}

impl Ptys {
    pub fn spawn(&self, sid: &str, cmd: CommandBuilder, cols: u16, rows: u16) -> Result<(), String> {
        let pair = native_pty_system().openpty(size(cols, rows)).map_err(|e| e.to_string())?;
        let mut child = pair.slave.spawn_command(cmd).map_err(|e| e.to_string())?;
        drop(pair.slave);
        let mut reader = pair.master.try_clone_reader().map_err(|e| e.to_string())?;
        let mut writer = pair.master.take_writer().map_err(|e| e.to_string())?;
        let (input, typed) = channel::<Vec<u8>>();
        thread::spawn(move || {
            for bytes in typed {
                if writer.write_all(&bytes).and_then(|_| writer.flush()).is_err() {
                    break;
                }
            }
        });
        let killer = child.clone_killer();
        self.map.lock().unwrap().insert(sid.to_string(), Term { master: pair.master, input, killer });

        let (out, id) = (self.out.clone(), sid.to_string());
        let reading = thread::spawn(move || {
            let mut buf = [0u8; 16 * 1024];
            while let Ok(n) = reader.read(&mut buf) {
                if n == 0 {
                    break;
                }
                out.data(&id, &buf[..n]);
            }
        });
        let (map, out, id) = (self.map.clone(), self.out.clone(), sid.to_string());
        thread::spawn(move || {
            let code = child.wait().map(|s| s.exit_code()).unwrap_or(1);
            thread::sleep(Duration::from_millis(150));
            let term = map.lock().unwrap().remove(&id);
            drop(term); // closes the pseudo console, which ends the reader
            let _ = reading.join();
            out.exit(&id, code);
        });
        Ok(())
    }

    pub fn write(&self, sid: &str, data: &str) {
        if let Some(t) = self.map.lock().unwrap().get(sid) {
            let _ = t.input.send(data.as_bytes().to_vec());
        }
    }
    pub fn resize(&self, sid: &str, cols: u16, rows: u16) {
        if let Some(t) = self.map.lock().unwrap().get(sid) {
            let _ = t.master.resize(size(cols, rows));
        }
    }
    pub fn kill(&self, sid: &str) {
        let term = self.map.lock().unwrap().remove(sid);
        if let Some(mut t) = term {
            let _ = t.killer.kill();
        }
    }
    pub fn kill_all(&self) {
        let all: Vec<Term> = self.map.lock().unwrap().drain().map(|(_, t)| t).collect();
        for mut t in all {
            let _ = t.killer.kill();
        }
    }
    pub fn running(&self) -> usize {
        self.map.lock().unwrap().len()
    }
}

pub fn base64(data: &[u8]) -> String {
    const T: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut s = String::with_capacity(data.len().div_ceil(3) * 4);
    for c in data.chunks(3) {
        let n = (c[0] as u32) << 16 | (*c.get(1).unwrap_or(&0) as u32) << 8 | *c.get(2).unwrap_or(&0) as u32;
        s.push(T[(n >> 18) as usize & 63] as char);
        s.push(T[(n >> 12) as usize & 63] as char);
        s.push(if c.len() > 1 { T[(n >> 6) as usize & 63] as char } else { '=' });
        s.push(if c.len() > 2 { T[n as usize & 63] as char } else { '=' });
    }
    s
}

#[cfg(test)]
mod tests {
    #[test]
    fn base64_matches_known_values() {
        assert_eq!(super::base64(b""), "");
        assert_eq!(super::base64(b"f"), "Zg==");
        assert_eq!(super::base64(b"fo"), "Zm8=");
        assert_eq!(super::base64(b"foo"), "Zm9v");
        assert_eq!(super::base64(b"foobar"), "Zm9vYmFy");
    }
}
