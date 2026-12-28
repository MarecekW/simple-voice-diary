//! Where the app keeps things, in the system's local app-data folder for its identifier (local,
//! not roaming: recordings and stored copies are this computer's, and can be large): the
//! session, one database per server and user, captures, stored copies, recording markers and
//! the lock.

use std::fs::File;
use std::path::{Path, PathBuf};

use diary_sync::rules::CaptureMarker;

pub struct Files {
    pub dir: PathBuf,
    /// Recordings made here, `<entry id>.aac`, until the server has them.
    pub captures: PathBuf,
    /// The server's stored copies, `<entry id>.m4a`, kept so entries play at once and offline.
    pub cache: PathBuf,
    /// Held across each read, change and write of the markers file: a start and a stop on two
    /// threads would otherwise each write back what the other did not see.
    markers_lock: std::sync::Mutex<()>,
}

impl Files {
    pub fn new(dir: PathBuf) -> std::io::Result<Self> {
        let captures = dir.join("captures");
        let cache = dir.join("cache");
        std::fs::create_dir_all(&captures)?;
        std::fs::create_dir_all(&cache)?;
        Ok(Self {
            dir,
            captures,
            cache,
            markers_lock: std::sync::Mutex::new(()),
        })
    }

    /// An entry's capture. An id is a UUID; anything else (from a window or a pull) names a
    /// file that cannot exist, never a path outside the folder.
    pub fn capture(&self, entry_id: &str) -> PathBuf {
        self.captures.join(format!("{}.aac", file_part(entry_id)))
    }

    pub fn cached(&self, entry_id: &str) -> PathBuf {
        self.cache.join(format!("{}.m4a", file_part(entry_id)))
    }

    /// One instance only: two on one folder would adopt each other's live recording. The
    /// lock is held as long as the file stays open.
    pub fn take_lock(&self) -> Option<File> {
        let file = File::options()
            .create(true)
            .truncate(false)
            .write(true)
            .open(self.dir.join("lock"))
            .ok()?;
        file.try_lock().ok()?;
        Some(file)
    }

    fn markers_file(&self) -> PathBuf {
        self.dir.join("recording-markers.json")
    }

    /// Recordings that have begun and are not yet entries.
    pub fn markers(&self) -> Vec<CaptureMarker> {
        std::fs::read(self.markers_file())
            .ok()
            .and_then(|data| serde_json::from_slice(&data).ok())
            .unwrap_or_default()
    }

    /// Written before a recording starts, so that after a crash the next launch knows there
    /// is a recording to recover, when it began and whose it is.
    pub fn add_marker(&self, marker: &CaptureMarker) -> std::io::Result<()> {
        let _held = self.markers_lock.lock().unwrap_or_else(|e| e.into_inner());
        let mut all: Vec<_> = self
            .markers()
            .into_iter()
            .filter(|m| m.entry_id != marker.entry_id)
            .collect();
        all.push(marker.clone());
        self.write_markers(&all)
    }

    pub fn forget_marker(&self, entry_id: &str) {
        let _held = self.markers_lock.lock().unwrap_or_else(|e| e.into_inner());
        let all = self.markers();
        let rest: Vec<_> = all
            .iter()
            .filter(|m| m.entry_id != entry_id)
            .cloned()
            .collect();
        if rest.len() != all.len() {
            let _ = self.write_markers(&rest);
        }
    }

    fn write_markers(&self, markers: &[CaptureMarker]) -> std::io::Result<()> {
        let data = serde_json::to_vec(markers).map_err(std::io::Error::other)?;
        write_whole(&self.markers_file(), &data)
    }

    /// Files in `folder` with this ending, by entry id.
    pub fn ids_in(folder: &Path, ending: &str) -> Vec<(String, PathBuf)> {
        let Ok(read) = std::fs::read_dir(folder) else {
            return Vec::new();
        };
        read.filter_map(Result::ok)
            .filter_map(|item| {
                let name = item.file_name().to_string_lossy().into_owned();
                let id = name.strip_suffix(ending)?.to_owned();
                Some((id, item.path()))
            })
            .collect()
    }
}

fn file_part(entry_id: &str) -> &str {
    let is_id = !entry_id.is_empty()
        && entry_id.len() <= 64
        && entry_id.chars().all(|c| c.is_ascii_hexdigit() || c == '-');
    if is_id { entry_id } else { "-" }
}

/// Written to a new file and moved over the old one, so a crash leaves one whole file.
pub fn write_whole(path: &Path, data: &[u8]) -> std::io::Result<()> {
    let temporary = path.with_extension("new");
    std::fs::write(&temporary, data)?;
    std::fs::rename(&temporary, path)
}

pub fn size(path: &Path) -> u64 {
    std::fs::metadata(path).map(|m| m.len()).unwrap_or(0)
}

/// When a file was last written, in ms since the epoch.
pub fn modified_ms(path: &Path) -> Option<i64> {
    let at = std::fs::metadata(path).and_then(|m| m.modified()).ok()?;
    let since = at.duration_since(std::time::UNIX_EPOCH).ok()?;
    i64::try_from(since.as_millis()).ok()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp() -> Files {
        let dir = std::env::temp_dir().join(format!(
            "files-{}-{}",
            std::process::id(),
            uuid::Uuid::now_v7()
        ));
        Files::new(dir).unwrap()
    }

    #[test]
    fn markers_are_added_replaced_and_forgotten() {
        let files = temp();
        let marker = |id: &str| CaptureMarker {
            entry_id: id.into(),
            started_at: "2026-11-27T10:00:00.000Z".into(),
            time_zone: "Europe/Bratislava".into(),
            owner: "server_user".into(),
        };
        files.add_marker(&marker("a")).unwrap();
        files.add_marker(&marker("b")).unwrap();
        files.add_marker(&marker("a")).unwrap();
        assert_eq!(files.markers().len(), 2);
        files.forget_marker("a");
        assert_eq!(files.markers(), vec![marker("b")]);
        std::fs::remove_dir_all(&files.dir).unwrap();
    }

    #[test]
    fn an_id_never_leads_outside_its_folder() {
        let files = temp();
        assert_eq!(
            files.capture("../../session").parent(),
            Some(files.captures.as_path())
        );
        assert!(
            files
                .cached("0190a1b2-0000-7000-8000-000000000001")
                .ends_with("0190a1b2-0000-7000-8000-000000000001.m4a")
        );
        std::fs::remove_dir_all(&files.dir).unwrap();
    }

    #[test]
    fn a_second_instance_cannot_take_the_lock() {
        let files = temp();
        let held = files.take_lock();
        assert!(held.is_some());
        assert!(files.take_lock().is_none());
        drop(held);
        assert!(files.take_lock().is_some());
        std::fs::remove_dir_all(&files.dir).unwrap();
    }
}
