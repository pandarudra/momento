//! The library: a private list of links to songs that stay where they are.
//!
//! Nothing here moves, copies or deletes a song. Each entry remembers where its file is and a
//! fingerprint of what is inside, so a file that was moved or renamed can be recognised again.

use notify::{RecommendedWatcher, RecursiveMode, Watcher};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::fs::{self, File};
use std::io::{Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::sync::mpsc::{channel, RecvTimeoutError, Sender};
use std::sync::{Mutex, RwLock};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

pub const EXTENSIONS: [&str; 8] = ["mp3", "wav", "ogg", "flac", "m4a", "aac", "opus", "webm"];
/// How long to look through the computer for a song that went missing.
const SEARCH_BUDGET: Duration = Duration::from_secs(30);

#[derive(Clone, Copy, PartialEq, Debug, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
enum Status {
    Shown,
    /// Taken out by the person. Kept so a linked folder does not bring it straight back.
    Removed,
    /// Same recording as another entry. Kept so it can step in if that file is deleted.
    Duplicate,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
struct Track {
    id: String,
    path: String,
    size: u64,
    modified: u64,
    print: u64,
    added_at: u64,
    /// Goes up whenever the file's contents change, so titles and covers are read again.
    rev: u32,
    /// Added by itself rather than as part of a linked folder.
    alone: bool,
    status: Status,
    missing: bool,
}

#[derive(Clone, Default, Serialize, Deserialize)]
struct Db {
    folders: Vec<String>,
    tracks: Vec<Track>,
}

#[derive(Default, Clone, Copy, Debug, PartialEq, Serialize)]
pub struct Summary {
    pub added: usize,
    pub known: usize,
}

#[derive(PartialEq)]
enum Outcome {
    Added,
    Known,
    Skipped,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TrackView {
    id: String,
    path: String,
    filename: String,
    added_at: u64,
    rev: u32,
    missing: bool,
}

#[derive(Serialize)]
pub struct FolderView {
    path: String,
    songs: usize,
    missing: bool,
}

#[derive(Serialize)]
pub struct LibraryView {
    tracks: Vec<TrackView>,
    folders: Vec<FolderView>,
    database: String,
}

fn is_audio(path: &Path) -> bool {
    path.extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| EXTENSIONS.contains(&e.to_ascii_lowercase().as_str()))
}

fn millis(time: SystemTime) -> u64 {
    time.duration_since(UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

/// Size and modified time, or None when there is no such file.
fn stat(path: &str) -> Option<(u64, u64)> {
    let meta = fs::metadata(path).ok().filter(|m| m.is_file())?;
    Some((meta.len(), meta.modified().map(millis).unwrap_or(0)))
}

/// FNV-1a over the size and three slices of the audio. Reading whole files would make adding a big
/// folder slow; three slices plus the exact size already tell songs apart.
fn fingerprint(path: &str, size: u64) -> Option<u64> {
    const SLICE: u64 = 16 * 1024;
    let mut file = File::open(path).ok()?;
    let mut hash = 0xcbf29ce484222325u64;
    let mut eat = |bytes: &[u8]| {
        for b in bytes {
            hash = (hash ^ u64::from(*b)).wrapping_mul(0x100000001b3);
        }
    };
    eat(&size.to_le_bytes());
    for quarter in 1..=3 {
        file.seek(SeekFrom::Start(size / 4 * quarter)).ok()?;
        let mut buf = Vec::new();
        (&mut file).take(SLICE).read_to_end(&mut buf).ok()?;
        eat(&buf);
    }
    Some(hash)
}

fn under(path: &str, folder: &str) -> bool {
    Path::new(path).starts_with(folder)
}

/// Visits every audio file below `root`. Hidden folders, bins and code folders are not music.
/// Symlinked folders are not followed, so the walk cannot loop.
fn walk(root: &Path, until: Option<Instant>, visit: &mut dyn FnMut(PathBuf)) {
    let mut todo = vec![root.to_path_buf()];
    while let Some(dir) = todo.pop() {
        if until.is_some_and(|t| Instant::now() > t) {
            return;
        }
        for entry in fs::read_dir(&dir).into_iter().flatten().flatten() {
            let name = entry.file_name();
            let name = name.to_string_lossy();
            let path = entry.path();
            let Ok(kind) = entry.file_type() else { continue };
            if name.starts_with(['.', '$']) {
                continue;
            }
            if kind.is_dir() {
                let skip = name == "node_modules" || (cfg!(target_os = "macos") && name == "Library");
                if !skip {
                    todo.push(path);
                }
            } else if is_audio(&path) {
                visit(path);
            }
        }
    }
}

impl Db {
    fn new_id(&self, print: u64) -> String {
        let base = format!("{print:016x}");
        let taken = |id: &str| self.tracks.iter().any(|t| t.id == id);
        (0..)
            .map(|n| if n == 0 { base.clone() } else { format!("{base}-{n}") })
            .find(|id| !taken(id))
            .unwrap()
    }

    /// Points an entry at its file's new home. If the whole linked folder moved, the folder follows.
    fn relocate(&mut self, index: usize, path: String, seen: (u64, u64)) {
        let old = std::mem::replace(&mut self.tracks[index].path, path.clone());
        let track = &mut self.tracks[index];
        track.missing = false;
        (track.size, track.modified) = seen;
        for folder in &mut self.folders {
            if Path::new(folder.as_str()).is_dir() {
                continue;
            }
            let Ok(rest) = Path::new(&old).strip_prefix(folder.as_str()) else { continue };
            if Path::new(&path).ends_with(rest) {
                let depth = rest.components().count();
                if let Some(root) = Path::new(&path).ancestors().nth(depth).and_then(|p| p.to_str()) {
                    *folder = root.to_string();
                }
            }
        }
    }

    /// Adds one file. `chosen` means the person picked it, rather than a folder scan finding it.
    fn link(&mut self, path: PathBuf, chosen: bool, alone: bool, id: Option<String>) -> Outcome {
        let Some(path) = path.to_str().map(str::to_string) else { return Outcome::Skipped };
        if let Some(track) = self.tracks.iter_mut().find(|t| t.path == path) {
            track.alone |= alone;
            if chosen && track.status == Status::Removed {
                track.status = Status::Shown;
                return Outcome::Added;
            }
            return Outcome::Known;
        }
        let Some(seen) = stat(&path) else { return Outcome::Skipped };
        let Some(print) = fingerprint(&path, seen.0) else { return Outcome::Skipped };
        let same = |t: &Track| t.print == print && t.size == seen.0;

        if let Some(i) = self.tracks.iter().position(|t| same(t) && t.missing) {
            self.relocate(i, path, seen);
            if chosen {
                self.tracks[i].status = Status::Shown;
            }
            return if chosen { Outcome::Added } else { Outcome::Known };
        }
        let twin = self
            .tracks
            .iter()
            .any(|t| same(t) && (t.status == Status::Shown || (!chosen && t.status == Status::Removed)));
        let id = id.filter(|id| !self.tracks.iter().any(|t| &t.id == id));
        self.tracks.push(Track {
            id: id.unwrap_or_else(|| self.new_id(print)),
            path,
            size: seen.0,
            modified: seen.1,
            print,
            added_at: millis(SystemTime::now()),
            rev: 0,
            alone,
            status: if twin { Status::Duplicate } else { Status::Shown },
            missing: false,
        });
        if twin { Outcome::Known } else { Outcome::Added }
    }

    fn link_folder(&mut self, folder: &Path) -> Summary {
        let mut sum = Summary::default();
        let Some(root) = folder.to_str().map(str::to_string) else { return sum };
        if !self.folders.iter().any(|f| under(&root, f)) {
            self.folders.retain(|f| !under(f, &root));
            self.folders.push(root);
        }
        let mut files = Vec::new();
        walk(folder, None, &mut |p| files.push(p));
        files.sort();
        for file in files {
            match self.link(file, true, false, None) {
                Outcome::Added => sum.added += 1,
                Outcome::Known => sum.known += 1,
                Outcome::Skipped => {}
            }
        }
        sum
    }

    /// Compares every link with the disk: notices edits, new songs in linked folders and moves inside them.
    fn check(&mut self) {
        for track in &mut self.tracks {
            match stat(&track.path) {
                None => track.missing = true,
                Some(seen) => {
                    track.missing = false;
                    if seen != (track.size, track.modified) {
                        if let Some(print) = fingerprint(&track.path, seen.0) {
                            track.print = print;
                        }
                        (track.size, track.modified) = seen;
                        track.rev += 1;
                    }
                }
            }
        }
        // ponytail: one lookup set, but link() is a linear scan per *new* file. Fine to ~50k songs.
        let known: HashSet<String> = self.tracks.iter().map(|t| t.path.clone()).collect();
        let mut fresh = Vec::new();
        for folder in &self.folders {
            walk(Path::new(folder), None, &mut |p| {
                if p.to_str().is_some_and(|s| !known.contains(s)) {
                    fresh.push(p);
                }
            });
        }
        for file in fresh {
            self.link(file, false, false, None);
        }
        self.promote_twins();
    }

    /// A deleted song whose copy is still around keeps playing from the copy.
    fn promote_twins(&mut self) {
        let lost: Vec<usize> =
            (0..self.tracks.len()).filter(|&i| self.tracks[i].missing && self.tracks[i].status == Status::Shown).collect();
        let mut used = HashSet::new();
        for i in lost {
            let (print, size) = (self.tracks[i].print, self.tracks[i].size);
            let twin = self.tracks.iter().position(|t| {
                t.status == Status::Duplicate && !t.missing && t.print == print && t.size == size && !used.contains(&t.path)
            });
            if let Some(j) = twin {
                let (path, seen) = (self.tracks[j].path.clone(), (size, self.tracks[j].modified));
                used.insert(path.clone());
                self.relocate(i, path, seen);
            }
        }
        self.tracks.retain(|t| t.status != Status::Duplicate || !(t.missing || used.contains(&t.path)));
    }

    fn lost(&self) -> Vec<&Track> {
        self.tracks.iter().filter(|t| t.missing && t.status == Status::Shown).collect()
    }

    /// Unlinks a folder and the songs that were only here because of it.
    fn unlink_folder(&mut self, folder: &str) {
        self.folders.retain(|f| f != folder);
        self.tracks.retain(|t| t.alone || !under(&t.path, folder));
        self.free_twins();
    }

    /// A duplicate whose original left the library becomes the song.
    fn free_twins(&mut self) {
        let mut prints: HashSet<(u64, u64)> =
            self.tracks.iter().filter(|t| t.status != Status::Duplicate).map(|t| (t.print, t.size)).collect();
        for track in &mut self.tracks {
            if track.status == Status::Duplicate && prints.insert((track.print, track.size)) {
                track.status = Status::Shown;
            }
        }
    }
}

/// Looks through `roots` for files matching any of `wanted` (size and fingerprint).
fn search(roots: &[PathBuf], wanted: &HashSet<(u64, u64)>, taken: &HashSet<String>) -> HashMap<(u64, u64), String> {
    let sizes: HashSet<u64> = wanted.iter().map(|w| w.0).collect();
    let until = Instant::now() + SEARCH_BUDGET;
    let mut found = HashMap::new();
    for root in roots {
        if found.len() == wanted.len() {
            break;
        }
        walk(root, Some(until), &mut |p| {
            let Some(path) = p.to_str().filter(|s| !taken.contains(*s)) else { return };
            let Some((size, _)) = stat(path).filter(|s| sizes.contains(&s.0)) else { return };
            let Some(print) = fingerprint(path, size) else { return };
            if wanted.contains(&(size, print)) {
                found.entry((size, print)).or_insert_with(|| path.to_string());
            }
        });
    }
    found
}

pub struct Library {
    file: PathBuf,
    /// Readers (the audio server) only ever wait for a swap, never for the disk.
    db: RwLock<Db>,
    /// Held while something is being worked out, so changes never overwrite each other.
    work: Mutex<HashSet<String>>,
    search_roots: Vec<PathBuf>,
}

impl Library {
    /// Opens the database. The first time, links the songs older versions kept in `legacy` folders,
    /// under the ids they had then, so favorites and playlists still point at them.
    pub fn open(file: PathBuf, search_roots: Vec<PathBuf>, legacy: Vec<PathBuf>) -> Self {
        let mut db = Db::default();
        match fs::read(&file) {
            Ok(bytes) => match serde_json::from_slice(&bytes) {
                Ok(saved) => db = saved,
                Err(err) => {
                    // Never overwrite a file we could not read.
                    let aside = file.with_extension("damaged.json");
                    eprintln!("library: {err}. Kept the unreadable file as {}", aside.display());
                    let _ = fs::rename(&file, aside);
                }
            },
            Err(_) => {
                for root in legacy {
                    let mut files = Vec::new();
                    walk(&root, None, &mut |p| files.push(p));
                    files.sort();
                    if files.is_empty() {
                        continue;
                    }
                    db.folders.extend(root.to_str().map(str::to_string));
                    for path in files {
                        let id = path.strip_prefix(&root).ok().map(|rel| legacy_id(&rel.with_extension("")));
                        db.link(path, true, false, id);
                    }
                }
            }
        }
        let lib = Library { file, db: RwLock::new(db.clone()), work: Mutex::default(), search_roots };
        if let Err(err) = lib.save(&db) {
            eprintln!("library: {err}");
        }
        lib
    }

    fn snapshot(&self) -> Db {
        self.db.read().unwrap().clone()
    }

    /// Written beside the old one and swapped in, so a crash or full disk cannot leave half a library.
    fn save(&self, db: &Db) -> Result<(), String> {
        let attempt = || -> std::io::Result<()> {
            if let Some(dir) = self.file.parent() {
                fs::create_dir_all(dir)?;
            }
            let temp = self.file.with_extension("tmp");
            let mut options = fs::OpenOptions::new();
            options.write(true).create(true).truncate(true);
            #[cfg(unix)]
            std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
            let mut out = options.open(&temp)?;
            out.write_all(&serde_json::to_vec(db)?)?;
            out.sync_all()?;
            fs::rename(&temp, &self.file)
        };
        attempt().map_err(|e| format!("Could not save the library: {e}"))
    }

    fn commit(&self, db: Db) -> Result<(), String> {
        self.save(&db)?;
        *self.db.write().unwrap() = db;
        Ok(())
    }

    fn change<T>(&self, edit: impl FnOnce(&mut Db) -> Result<T, String>) -> Result<T, String> {
        let _busy = self.work.lock().unwrap();
        let mut db = self.snapshot();
        let out = edit(&mut db)?;
        self.commit(db)?;
        Ok(out)
    }

    pub fn view(&self) -> LibraryView {
        let db = self.db.read().unwrap();
        let shown = || db.tracks.iter().filter(|t| t.status == Status::Shown);
        LibraryView {
            tracks: shown()
                .map(|t| TrackView {
                    id: t.id.clone(),
                    filename: Path::new(&t.path).file_name().unwrap_or_default().to_string_lossy().into_owned(),
                    path: t.path.clone(),
                    added_at: t.added_at,
                    rev: t.rev,
                    missing: t.missing,
                })
                .collect(),
            folders: db
                .folders
                .iter()
                .map(|f| FolderView {
                    path: f.clone(),
                    songs: shown().filter(|t| under(&t.path, f)).count(),
                    missing: !Path::new(f).is_dir(),
                })
                .collect(),
            database: self.file.display().to_string(),
        }
    }

    pub fn path_of(&self, id: &str) -> Option<PathBuf> {
        let db = self.db.read().unwrap();
        db.tracks.iter().find(|t| t.id == id).map(|t| PathBuf::from(&t.path))
    }

    pub fn has_folder(&self, path: &str) -> bool {
        self.db.read().unwrap().folders.iter().any(|f| f == path)
    }

    pub fn add(&self, paths: Vec<PathBuf>) -> Result<Summary, String> {
        self.change(|db| {
            let mut sum = Summary::default();
            for path in paths {
                if path.is_dir() {
                    let s = db.link_folder(&path);
                    sum.added += s.added;
                    sum.known += s.known;
                } else if is_audio(&path) {
                    match db.link(path, true, true, None) {
                        Outcome::Added => sum.added += 1,
                        Outcome::Known => sum.known += 1,
                        Outcome::Skipped => {}
                    }
                }
            }
            Ok(sum)
        })
    }

    pub fn remove_track(&self, id: &str) -> Result<(), String> {
        self.change(|db| {
            for t in db.tracks.iter_mut().filter(|t| t.id == id) {
                t.status = Status::Removed;
            }
            Ok(())
        })
    }

    pub fn remove_folder(&self, path: &str) -> Result<(), String> {
        self.change(|db| {
            db.unlink_folder(path);
            Ok(())
        })
    }

    /// The person pointed at the file themselves, so it is accepted even if its contents differ.
    pub fn locate(&self, id: &str, path: PathBuf) -> Result<(), String> {
        self.change(|db| {
            let path = path.to_str().filter(|_| is_audio(&path)).ok_or("That is not a song Momento can play.")?.to_string();
            let seen = stat(&path).ok_or("That file could not be opened.")?;
            let print = fingerprint(&path, seen.0).ok_or("That file could not be read.")?;
            if db.tracks.iter().any(|t| t.path == path && t.id != id && t.status == Status::Shown) {
                return Err("That file is already in your library as another song.".into());
            }
            db.tracks.retain(|t| t.path != path || t.id == id);
            let i = db.tracks.iter().position(|t| t.id == id).ok_or("That song is no longer in your library.")?;
            db.relocate(i, path, seen);
            db.tracks[i].print = print;
            db.tracks[i].rev += 1;
            db.tracks[i].alone = true;
            Ok(())
        })
    }

    /// Brings the library in line with the disk. Songs that vanished are looked for once per launch,
    /// or again when `thorough`. Returns whether anything changed.
    pub fn refresh(&self, thorough: bool) -> bool {
        let mut searched = self.work.lock().unwrap();
        let before = self.snapshot();
        let mut db = before.clone();
        db.check();

        if thorough {
            searched.clear();
        }
        searched.retain(|id| db.lost().iter().any(|t| &t.id == id));
        let wanted: HashSet<(u64, u64)> =
            db.lost().iter().filter(|t| !searched.contains(&t.id)).map(|t| (t.size, t.print)).collect();
        if !wanted.is_empty() {
            searched.extend(db.lost().iter().map(|t| t.id.clone()));
            let taken: HashSet<String> = db.tracks.iter().filter(|t| !t.missing).map(|t| t.path.clone()).collect();
            // Most moves are short, so start next to where the songs were.
            let mut roots: Vec<PathBuf> =
                db.lost().iter().filter_map(|t| Some(Path::new(&t.path).parent()?.to_path_buf())).collect();
            roots.sort();
            roots.dedup();
            roots.extend(self.search_roots.iter().cloned());
            let found = search(&roots, &wanted, &taken);
            for i in 0..db.tracks.len() {
                let t = &db.tracks[i];
                if !t.missing || t.status != Status::Shown {
                    continue;
                }
                if let Some((path, seen)) = found.get(&(t.size, t.print)).and_then(|p| Some((p.clone(), stat(p)?))) {
                    db.relocate(i, path, seen);
                }
            }
            db.check(); // a folder that followed its songs may hold more of them
        }

        let changed = serde_json::to_vec(&before).ok() != serde_json::to_vec(&db).ok();
        if changed {
            if let Err(err) = self.commit(db) {
                eprintln!("library: {err}");
                return false;
            }
        }
        changed
    }

    /// Linked folders with everything in them, and just the folder around each song that lives elsewhere.
    fn places(&self) -> HashMap<PathBuf, RecursiveMode> {
        let db = self.db.read().unwrap();
        let elsewhere = |t: &&Track| !db.folders.iter().any(|f| under(&t.path, f));
        let lone = db.tracks.iter().filter(elsewhere).filter_map(|t| Path::new(&t.path).parent());
        let mut places: HashMap<PathBuf, RecursiveMode> =
            lone.map(|p| (p.to_path_buf(), RecursiveMode::NonRecursive)).collect();
        places.extend(db.folders.iter().map(|f| (PathBuf::from(f), RecursiveMode::Recursive)));
        places.retain(|p, _| p.is_dir());
        places
    }
}

pub enum Nudge {
    /// Something may have changed.
    Look,
    /// Search the computer again for songs that could not be found.
    Search,
}

/// Keeps the library in step with the disk. Send a `Nudge` to make it look right away; `changed`
/// runs after every look that found something, and after every search.
pub fn keep_in_step(lib: std::sync::Arc<Library>, changed: impl Fn() + Send + 'static) -> Sender<Nudge> {
    let (tx, rx) = channel();
    let events = tx.clone();
    std::thread::spawn(move || {
        let on_event = move |event: notify::Result<notify::Event>| {
            // Reading a song is an event too; only react to things that can change the library.
            let matters = event.is_ok_and(|e| {
                !e.kind.is_access() && e.paths.iter().any(|p| is_audio(p) || p.extension().is_none() || p.is_dir())
            });
            if matters {
                let _ = events.send(Nudge::Look);
            }
        };
        let mut watcher: Option<RecommendedWatcher> = notify::recommended_watcher(on_event).ok();
        let mut watching: HashMap<PathBuf, RecursiveMode> = HashMap::new();
        let mut follow = |lib: &Library| {
            // If a folder cannot be watched (a network drive, or too many folders), the look that
            // happens whenever the window gets focus still catches up.
            let Some(w) = watcher.as_mut() else { return false };
            let wanted = lib.places();
            for gone in watching.keys().filter(|p| wanted.get(*p) != watching.get(*p)) {
                let _ = w.unwatch(gone);
            }
            watching.retain(|p, mode| wanted.get(p) == Some(mode));
            let before = watching.len();
            for (path, mode) in wanted {
                if !watching.contains_key(&path) && w.watch(&path, mode).is_ok() {
                    watching.insert(path, mode);
                }
            }
            watching.len() > before
        };
        follow(&lib);
        while let Ok(first) = rx.recv() {
            let mut thorough = matches!(first, Nudge::Search);
            // Wait for a burst (a folder being copied in) to settle, but not for ever.
            let deadline = Instant::now() + Duration::from_secs(4);
            while Instant::now() < deadline {
                match rx.recv_timeout(Duration::from_millis(400)) {
                    Ok(n) => thorough |= matches!(n, Nudge::Search),
                    Err(RecvTimeoutError::Timeout) => break,
                    Err(RecvTimeoutError::Disconnected) => return,
                }
            }
            let mut news = lib.refresh(thorough);
            // Look again after watching somewhere new, in case it changed in between.
            if follow(&lib) {
                news |= lib.refresh(false);
            }
            if news || thorough {
                changed();
            }
        }
    });
    tx
}

/// How versions before the database named a song: its path, squeezed into lowercase and dashes.
fn legacy_id(relative: &Path) -> String {
    let text = relative.to_string_lossy().to_ascii_lowercase();
    let words: Vec<&str> = text.split(|c: char| !c.is_ascii_alphanumeric()).filter(|w| !w.is_empty()).collect();
    words.join("-")
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Arc;

    struct Sandbox(PathBuf);
    impl Sandbox {
        fn new(name: &str) -> Self {
            let dir = std::env::temp_dir().join(format!("momento-test-{}-{name}", std::process::id()));
            let _ = fs::remove_dir_all(&dir);
            fs::create_dir_all(&dir).unwrap();
            Sandbox(dir)
        }
        fn song(&self, rel: &str, seed: u8) -> PathBuf {
            let path = self.0.join(rel);
            fs::create_dir_all(path.parent().unwrap()).unwrap();
            fs::write(&path, vec![seed; 50_000]).unwrap();
            path
        }
        fn mv(&self, from: &str, to: &str) {
            fs::create_dir_all(self.0.join(to).parent().unwrap()).unwrap();
            fs::rename(self.0.join(from), self.0.join(to)).unwrap();
        }
        fn open(&self) -> Library {
            Library::open(self.0.join("db/library.json"), vec![self.0.clone()], vec![self.0.join("legacy")])
        }
    }
    impl Drop for Sandbox {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }
    fn names(lib: &Library) -> Vec<String> {
        let mut out: Vec<String> =
            lib.view().tracks.iter().map(|t| format!("{}{}", t.filename, if t.missing { " (missing)" } else { "" })).collect();
        out.sort();
        out
    }
    fn only_id(lib: &Library) -> String {
        assert_eq!(lib.view().tracks.len(), 1);
        lib.view().tracks[0].id.clone()
    }

    #[test]
    fn a_song_is_linked_not_moved_and_followed_when_it_moves() {
        let s = Sandbox::new("follow");
        let song = s.song("Downloads/a.mp3", 1);
        let lib = s.open();
        assert_eq!(lib.add(vec![song.clone()]).unwrap(), Summary { added: 1, known: 0 });
        assert!(song.exists(), "adding must leave the file alone");
        let id = only_id(&lib);

        s.mv("Downloads/a.mp3", "Music/Deep/renamed.mp3");
        assert!(lib.refresh(false));
        assert_eq!(names(&lib), ["renamed.mp3"]);
        assert_eq!(only_id(&lib), id, "favorites and playlists hang off the id");
        assert_eq!(lib.path_of(&id).unwrap(), s.0.join("Music/Deep/renamed.mp3"));

        // Also when it moved while the app was closed.
        drop(lib);
        s.mv("Music/Deep/renamed.mp3", "Elsewhere/b.mp3");
        let lib = s.open();
        lib.refresh(false);
        assert_eq!(lib.path_of(&id).unwrap(), s.0.join("Elsewhere/b.mp3"));
    }

    #[test]
    fn a_deleted_song_is_kept_as_missing_and_comes_back() {
        let s = Sandbox::new("deleted");
        let song = s.song("a.mp3", 1);
        let lib = s.open();
        lib.add(vec![song.clone()]).unwrap();
        fs::remove_file(&song).unwrap();
        lib.refresh(false);
        assert_eq!(names(&lib), ["a.mp3 (missing)"]);
        assert!(!lib.refresh(false), "nothing new, nothing to report");
        s.song("a.mp3", 1);
        lib.refresh(false);
        assert_eq!(names(&lib), ["a.mp3"]);
    }

    #[test]
    fn a_linked_folder_picks_up_new_songs_and_can_itself_move() {
        let s = Sandbox::new("folder");
        s.song("Music/one.mp3", 1);
        s.song("Music/sub/two.flac", 2);
        s.song("Music/notes.txt", 3);
        let lib = s.open();
        assert_eq!(lib.add(vec![s.0.join("Music")]).unwrap().added, 2);
        s.song("Music/three.mp3", 3);
        lib.refresh(false);
        assert_eq!(names(&lib), ["one.mp3", "three.mp3", "two.flac"]);

        s.mv("Music", "Archive/My music");
        lib.refresh(false);
        assert_eq!(names(&lib), ["one.mp3", "three.mp3", "two.flac"]);
        assert!(lib.has_folder(s.0.join("Archive/My music").to_str().unwrap()), "the link follows the folder");
        assert_eq!(lib.view().folders.len(), 1);
        s.song("Archive/My music/four.mp3", 4);
        lib.refresh(false);
        assert_eq!(lib.view().tracks.len(), 4);
    }

    #[test]
    fn the_same_recording_is_listed_once() {
        let s = Sandbox::new("twins");
        let a = s.song("a.mp3", 1);
        let copy = s.song("copy of a.mp3", 1);
        let lib = s.open();
        assert_eq!(lib.add(vec![a.clone(), copy.clone()]).unwrap(), Summary { added: 1, known: 1 });
        let id = only_id(&lib);
        fs::remove_file(&a).unwrap();
        lib.refresh(false);
        assert_eq!(lib.path_of(&id).unwrap(), copy, "the copy steps in");
        assert_eq!(names(&lib), ["copy of a.mp3"]);
    }

    #[test]
    fn a_removed_song_stays_removed_until_it_is_added_again() {
        let s = Sandbox::new("removed");
        let song = s.song("Music/a.mp3", 1);
        let lib = s.open();
        lib.add(vec![s.0.join("Music")]).unwrap();
        let id = only_id(&lib);
        lib.remove_track(&id).unwrap();
        s.song("Music/copy.mp3", 1);
        lib.refresh(false);
        assert!(names(&lib).is_empty());
        assert!(song.exists());
        assert_eq!(lib.add(vec![song]).unwrap().added, 1);
        assert_eq!(only_id(&lib), id);
    }

    #[test]
    fn unlinking_a_folder_keeps_songs_added_by_themselves() {
        let s = Sandbox::new("unlink");
        let own = s.song("Music/own.mp3", 1);
        s.song("Music/other.mp3", 2);
        let lib = s.open();
        lib.add(vec![own, s.0.join("Music")]).unwrap();
        lib.remove_folder(s.0.join("Music").to_str().unwrap()).unwrap();
        lib.refresh(true);
        assert_eq!(names(&lib), ["own.mp3"]);
    }

    #[test]
    fn edits_are_noticed_and_locate_relinks() {
        let s = Sandbox::new("edit");
        let song = s.song("a.mp3", 1);
        let lib = s.open();
        lib.add(vec![song.clone()]).unwrap();
        fs::write(&song, vec![9; 60_000]).unwrap();
        lib.refresh(false);
        assert_eq!(lib.view().tracks[0].rev, 1);

        fs::remove_file(&song).unwrap();
        lib.refresh(false);
        let other = s.song("better rip.flac", 7);
        let id = only_id(&lib);
        assert!(lib.locate(&id, s.0.join("nope.mp3")).is_err());
        lib.locate(&id, other).unwrap();
        assert_eq!(names(&lib), ["better rip.flac"]);
        assert_eq!(only_id(&lib), id);
    }

    #[test]
    fn old_libraries_keep_their_ids_and_damaged_files_are_kept() {
        let s = Sandbox::new("legacy");
        s.song("legacy/kj/Aujla Szn.mp3", 1);
        let lib = s.open();
        assert_eq!(only_id(&lib), "kj-aujla-szn");
        let file = s.0.join("db/library.json");
        fs::write(&file, "{ half a fi").unwrap();
        let lib = s.open();
        assert!(names(&lib).is_empty());
        assert_eq!(fs::read_to_string(s.0.join("db/library.damaged.json")).unwrap(), "{ half a fi");
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(fs::metadata(&file).unwrap().permissions().mode() & 0o777, 0o600);
        }
    }

    #[test]
    fn the_watcher_follows_a_move_by_itself() {
        let s = Sandbox::new("watch");
        let song = s.song("Downloads/a.mp3", 1);
        s.song("Music/b.mp3", 2);
        let lib = Arc::new(s.open());
        lib.add(vec![song, s.0.join("Music")]).unwrap();
        let (told, changes) = channel();
        let _nudge = keep_in_step(lib.clone(), move || {
            let _ = told.send(());
        });
        std::thread::sleep(Duration::from_millis(300));

        let step = |what: &str, want: [&str; 2]| {
            changes.recv_timeout(Duration::from_secs(5)).unwrap_or_else(|_| panic!("{what} went unnoticed"));
            assert_eq!(names(&lib), want, "{what}");
        };
        s.mv("Downloads/a.mp3", "Desktop/z.mp3");
        step("moving a song", ["b.mp3", "z.mp3"]);
        s.mv("Desktop/z.mp3", "Pictures/y.mp3");
        step("moving it again", ["b.mp3", "y.mp3"]);
        s.mv("Music", "Songs");
        step("moving a linked folder", ["b.mp3", "y.mp3"]);
        s.mv("Songs/b.mp3", "Songs/c.mp3");
        step("renaming inside it", ["c.mp3", "y.mp3"]);
        s.mv("Songs/c.mp3", "Desktop/d.mp3");
        step("moving out of it", ["d.mp3", "y.mp3"]);
        s.mv("Desktop/d.mp3", "Desktop/e.mp3");
        step("renaming it out there", ["e.mp3", "y.mp3"]);
    }
}
