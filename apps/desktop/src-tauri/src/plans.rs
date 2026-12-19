//! The Budgetarks in the chosen folder, read on the user's machine into memory (ADR-0008 decision 5) by
//! `omnie-files`, each in its own short-lived process ([`crate::isolated`]), a few at a time. Nothing is
//! written anywhere. A file is read again only when it changes (its size or modification time), so opening
//! the list stays fast however many sheets the folder holds.

use std::collections::{BTreeMap, HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::time::SystemTime;

use omnie_core::overview::{Plan, small_number};
use omnie_files::limits;
use omnie_files::plan::{FileCode, plan_from_bytes};
use omnie_files::view::{WorkbookView, view_from_bytes};
use serde::Serialize;

use crate::record_file::read_bytes;

/// The spreadsheet formats a Budgetark can be kept in.
const EXTENSIONS: [&str; 5] = ["xlsx", "xlsm", "xlsb", "xls", "ods"];
/// More files than this in the folder is a folder chosen by mistake, not a set of Budgetarks.
const MAX_FILES: usize = 500;
/// How many files are read at once, each in its own process.
const READERS: usize = 4;

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct FileProblem {
    pub file: String,
    pub code: FileCode,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct PlansRead {
    pub plans: Vec<Plan>,
    pub problems: Vec<FileProblem>,
    /// Every project number in the folder, the set-aside duplicates' too, when the whole folder was read and
    /// every file's number is known; `None` otherwise. Only then is a pairing said not to be loaded.
    #[serde(skip)]
    pub loaded: Option<Vec<String>>,
}

type Stamp = (u64, Option<SystemTime>);

/// What each file gave the last time it was read.
#[derive(Debug, Default)]
pub(crate) struct PlanCache {
    files: HashMap<PathBuf, (Stamp, Result<Plan, FileCode>)>,
    /// Files that took too long the last time they were read and aren't kept yet: one more try, then kept.
    timed_out: HashSet<PathBuf>,
    /// The app's own executable, started in reading mode for each file. `None` reads in this process,
    /// which only tests do.
    reader: Option<PathBuf>,
}

/// Reads one Budgetark in this process. Only the reading process ([`crate::isolated`]) and tests call it. The pure
/// part is [`plan_from_bytes`], which the web build calls too.
pub(crate) fn read_one(path: &Path, file: &str, size: u64) -> Result<Plan, FileCode> {
    if size > limits::FILE_BYTES {
        return Err(FileCode::TooLarge);
    }
    // Only a regular file, and no more than the limit even if it grew since it was listed (`read_bytes`).
    let bytes = match read_bytes(path, limits::FILE_BYTES) {
        Ok(Some(bytes)) => bytes,
        Err(e) if e.kind() == std::io::ErrorKind::FileTooLarge => return Err(FileCode::TooLarge),
        Ok(None) | Err(_) => return Err(FileCode::Unreadable),
    };
    plan_from_bytes(bytes, file, size)
}

/// One sheet of a workbook in this process, for the sheet view. Only the reading process ([`crate::isolated`]) and tests
/// call it; the pure part is [`view_from_bytes`], which the web build calls too.
pub(crate) fn view_one(path: &Path, file: &str, size: u64, sheet: Option<usize>) -> Result<WorkbookView, FileCode> {
    if size > limits::FILE_BYTES {
        return Err(FileCode::TooLarge);
    }
    let bytes = match read_bytes(path, limits::FILE_BYTES) {
        Ok(Some(bytes)) => bytes,
        Err(e) if e.kind() == std::io::ErrorKind::FileTooLarge => return Err(FileCode::TooLarge),
        Ok(None) | Err(_) => return Err(FileCode::Unreadable),
    };
    view_from_bytes(bytes, file, size, sheet)
}

/// The path of a spreadsheet directly in `folder`, by its name as the list shows it: a plain file name of a spreadsheet the
/// folder is read for, and a regular file there. `None` for anything else (a path, `..`, a hidden or lock file, another
/// kind of file, one that isn't there), so the sheet view opens nothing outside the folder.
pub(crate) fn listed_file(folder: &Path, name: &str) -> Option<PathBuf> {
    let plain = !name.is_empty() && name != "." && name != ".." && !name.contains(['/', '\\', '\0']);
    if !plain || !is_budget_file(name) {
        return None;
    }
    let path = folder.join(name);
    let meta = fs::symlink_metadata(&path).ok()?;
    meta.file_type().is_file().then_some(path)
}

fn is_budget_file(name: &str) -> bool {
    // Hidden files, and the lock files Excel and LibreOffice leave next to an open workbook.
    if name.starts_with('.') || name.starts_with("~$") {
        return false;
    }
    Path::new(name)
        .extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| EXTENSIONS.iter().any(|x| x.eq_ignore_ascii_case(e)))
}

impl PlanCache {
    /// A cache that reads every file in a separate process of the app's own executable.
    pub(crate) fn isolated() -> PlanCache {
        PlanCache {
            files: HashMap::new(),
            timed_out: HashSet::new(),
            reader: std::env::current_exe().ok(),
        }
    }

    fn read(&self, path: &Path, name: &str, size: u64) -> Result<Plan, FileCode> {
        if size > limits::FILE_BYTES {
            return Err(FileCode::TooLarge);
        }
        match &self.reader {
            Some(exe) => crate::isolated::read_isolated(exe, path),
            // Only tests read in this process. Without its own executable to start, the app reads nothing
            // rather than read without the reading process's limits.
            #[cfg(test)]
            None => read_one(path, name, size),
            #[cfg(not(test))]
            None => {
                let _ = name;
                Err(FileCode::ReaderNotStarted)
            }
        }
    }

    /// Whether a file's result is kept until the file changes. A reader that didn't start is tried again each
    /// time (that fails at once). A file that took too long gets one more try, then is kept: each try costs the
    /// whole time limit. `timed_out` collects the files on their first time out, for the next read.
    fn keep(&self, path: &Path, result: &Result<Plan, FileCode>, timed_out: &mut HashSet<PathBuf>) -> bool {
        match result {
            Err(FileCode::ReaderNotStarted) => false,
            Err(FileCode::TookTooLong) if !self.timed_out.contains(path) => {
                timed_out.insert(path.to_owned());
                false
            }
            _ => true,
        }
    }

    /// Reads every Budgetark directly in `folder` (not its subfolders).
    pub(crate) fn load(&mut self, folder: &Path) -> PlansRead {
        let mut read = PlansRead::default();
        let Ok(entries) = fs::read_dir(folder) else {
            read.problems.push(FileProblem {
                file: folder.display().to_string(),
                code: FileCode::FolderUnreadable,
            });
            return read;
        };
        // By name first, so other files cost nothing; one past the limit is enough to know it's too many.
        let mut files: Vec<(String, PathBuf, Stamp)> = entries
            .filter_map(Result::ok)
            .filter_map(|entry| {
                let name = entry.file_name().to_str()?.to_owned();
                if !is_budget_file(&name) {
                    return None;
                }
                let meta = entry.metadata().ok()?;
                meta.is_file()
                    .then(|| (name, entry.path(), (meta.len(), meta.modified().ok())))
            })
            .take(MAX_FILES.saturating_add(1))
            .collect();
        files.sort_by(|a, b| a.0.cmp(&b.0));
        if files.len() > MAX_FILES {
            read.problems.push(FileProblem {
                file: folder.display().to_string(),
                code: FileCode::TooManyFiles,
            });
            return read;
        }

        // What changed is read again, a few files at a time; the rest comes from the cache.
        let mut slots: Vec<Option<Result<Plan, FileCode>>> = files
            .iter()
            .map(|(_, path, stamp)| match self.files.get(path) {
                Some((seen, result)) if seen == stamp && seen.1.is_some() => Some(result.clone()),
                _ => None,
            })
            .collect();
        let todo: Vec<usize> = slots
            .iter()
            .enumerate()
            .filter(|(_, s)| s.is_none())
            .map(|(i, _)| i)
            .collect();
        let this: &PlanCache = self;
        for batch in todo.chunks(READERS) {
            let read_batch: Vec<(usize, Result<Plan, FileCode>)> = std::thread::scope(|scope| {
                let handles: Vec<_> = batch
                    .iter()
                    .filter_map(|&i| files.get(i).map(|f| (i, f)))
                    .map(|(i, (name, path, stamp))| (i, scope.spawn(move || this.read(path, name, stamp.0))))
                    .collect();
                handles
                    .into_iter()
                    .map(|(i, handle)| (i, handle.join().unwrap_or(Err(FileCode::Unreadable))))
                    .collect()
            });
            for (i, result) in read_batch {
                if let Some(slot) = slots.get_mut(i) {
                    *slot = Some(result);
                }
            }
        }
        let mut results: Vec<(String, Result<Plan, FileCode>)> = Vec::with_capacity(files.len());
        let mut kept: HashMap<PathBuf, (Stamp, Result<Plan, FileCode>)> = HashMap::with_capacity(files.len());
        let mut timed_out = HashSet::new();
        for ((name, path, stamp), slot) in files.into_iter().zip(slots) {
            let result = slot.unwrap_or(Err(FileCode::Unreadable));
            if self.keep(&path, &result, &mut timed_out) {
                kept.insert(path, (stamp, result.clone()));
            }
            results.push((name, result));
        }
        // Files that are gone are forgotten.
        self.files = kept;
        self.timed_out = timed_out;

        let mut gathered = gather(results);
        gathered.problems.splice(0..0, read.problems);
        gathered
    }
}

/// Which project a number names: "001" and "1" are the same one, as pairing by number counts them.
fn number_key(number: &str) -> String {
    small_number(number).map_or_else(|| number.to_owned(), |value| value.to_string())
}

/// The plans, with every file whose project number another file also claims set aside: which one is right
/// is for a person to decide, and pairing by number must not guess. `loaded` holds every number, the set-aside
/// ones' too, when every file's number is known.
fn gather(results: Vec<(String, Result<Plan, FileCode>)>) -> PlansRead {
    let mut by_number: BTreeMap<String, usize> = BTreeMap::new();
    for (_, result) in &results {
        if let Ok(plan) = result {
            *by_number.entry(number_key(&plan.number)).or_default() += 1;
        }
    }
    let mut read = PlansRead::default();
    let mut numbers = Vec::new();
    for (name, result) in results {
        if let Ok(plan) = &result {
            numbers.push(plan.number.clone());
        }
        match result {
            Ok(plan) if by_number.get(&number_key(&plan.number)).copied().unwrap_or(0) > 1 => {
                read.problems.push(FileProblem {
                    file: name,
                    code: FileCode::DuplicateNumber,
                });
            }
            Ok(plan) => read.plans.push(plan),
            Err(code) => read.problems.push(FileProblem { file: name, code }),
        }
    }
    read.loaded = read.problems.iter().all(|p| p.code.number_known()).then_some(numbers);
    read
}

#[cfg(test)]
mod tests {
    use super::*;
    use omnie_files::budgetark::{ParseOptions, parse_budgetark};
    use omnie_files::plan::to_plan;
    use omnie_files::{Cell, Sheet};

    fn t(text: &str) -> Option<Cell> {
        Some(Cell::text(text))
    }
    fn n(text: &str) -> Option<Cell> {
        Some(Cell::number(text))
    }

    /// The smallest sheet the Budgetark parser reads, with invented figures.
    fn sheet() -> Sheet {
        Sheet {
            name: "Forside".into(),
            hidden: false,
            date1904: false,
            rows: vec![
                vec![None, t("001 - Testvej 1")],
                vec![
                    None,
                    t("Altaner"),
                    t("Budget PROJEKT"),
                    t("Revideret projekt"),
                    t("Indt./udg. til dato"),
                ],
                vec![None, t("Indtægter")],
                vec![None, t("Entreprisesum"), n("1000"), n("1100"), n("500")],
                vec![None, t("Indtægter i alt"), n("1000"), n("1100"), n("500")],
                vec![None, t("1 - Materialer"), n("600"), n("650.25"), n("300")],
                vec![None, t("Omkostninger i alt"), n("600"), n("650.25"), n("300")],
            ],
        }
    }

    fn plan(number: &str) -> Plan {
        let project = parse_budgetark(&sheet(), &ParseOptions::default()).unwrap();
        Plan {
            number: number.into(),
            ..to_plan("x.xlsx", &project)
        }
    }

    #[test]
    fn two_files_with_the_same_number_are_both_set_aside() {
        let read = gather(vec![
            ("a.xlsx".into(), Ok(plan("001"))),
            ("b.xlsx".into(), Ok(plan("001"))),
            ("c.xlsx".into(), Ok(plan("002"))),
            ("d.xlsx".into(), Err(FileCode::NotABudgetark)),
        ]);
        assert_eq!(
            read.plans.iter().map(|p| p.number.as_str()).collect::<Vec<_>>(),
            ["002"]
        );
        let codes: Vec<(&str, FileCode)> = read.problems.iter().map(|p| (p.file.as_str(), p.code)).collect();
        assert_eq!(
            codes,
            [
                ("a.xlsx", FileCode::DuplicateNumber),
                ("b.xlsx", FileCode::DuplicateNumber),
                ("d.xlsx", FileCode::NotABudgetark)
            ]
        );
        // Every number is known, the set-aside ones' too.
        assert_eq!(
            read.loaded.as_deref(),
            Some(&["001".to_owned(), "001".into(), "002".into()][..])
        );
    }

    #[test]
    fn numbers_that_name_the_same_project_are_duplicates() {
        // "001" and "1" are one project, as pairing by number counts them; "A1" is another.
        let read = gather(vec![
            ("a.xlsx".into(), Ok(plan("001"))),
            ("b.xlsx".into(), Ok(plan("1"))),
            ("c.xlsx".into(), Ok(plan("A1"))),
        ]);
        assert_eq!(read.plans.iter().map(|p| p.number.as_str()).collect::<Vec<_>>(), ["A1"]);
        assert_eq!(read.problems.len(), 2);
        assert!(read.problems.iter().all(|p| p.code == FileCode::DuplicateNumber));
    }

    #[test]
    fn a_file_whose_number_is_unknown_leaves_the_folder_unknown() {
        for code in [
            FileCode::Unreadable,
            FileCode::TookTooLong,
            FileCode::TooLarge,
            FileCode::ReaderNotStarted,
        ] {
            let read = gather(vec![("a.xlsx".into(), Ok(plan("001"))), ("b.xlsx".into(), Err(code))]);
            assert_eq!(read.loaded, None, "{code:?}");
        }
    }

    #[test]
    fn a_reader_that_wont_start_is_tried_again_not_kept() {
        let dir = std::env::temp_dir().join(format!("omnie-plans-retry-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("001.xlsx"), b"anything").unwrap();
        let mut cache = PlanCache {
            reader: Some(PathBuf::from("/nonexistent/omnie-desktop")),
            ..PlanCache::default()
        };
        let read = cache.load(&dir);
        assert_eq!(read.problems[0].code, FileCode::ReaderNotStarted);
        assert!(cache.files.is_empty(), "not kept until the file changes");
        assert_eq!(read.loaded, None);
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn a_file_that_takes_too_long_gets_one_more_try_then_is_kept() {
        let mut cache = PlanCache::default();
        let path = Path::new("/folder/001.xlsx");
        let slow: Result<Plan, FileCode> = Err(FileCode::TookTooLong);
        let mut first = HashSet::new();
        assert!(
            !cache.keep(path, &slow, &mut first),
            "the first time out is tried again"
        );
        cache.timed_out = first;
        let mut second = HashSet::new();
        assert!(
            cache.keep(path, &slow, &mut second),
            "the second is kept until the file changes"
        );
        assert!(second.is_empty());
        // A reader that won't start is always tried again; anything else is kept.
        assert!(!cache.keep(path, &Err(FileCode::ReaderNotStarted), &mut second));
        assert!(cache.keep(path, &Err(FileCode::Unreadable), &mut second));
    }

    #[test]
    fn a_folder_with_files_that_arent_workbooks_says_so_and_ignores_the_rest() {
        let dir = std::env::temp_dir().join(format!("omnie-plans-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("broken.xlsx"), b"not a workbook").unwrap();
        fs::write(dir.join("~$broken.xlsx"), b"lock").unwrap();
        fs::write(dir.join("notes.txt"), b"text").unwrap();
        let mut cache = PlanCache::default();
        let read = cache.load(&dir);
        assert!(read.plans.is_empty());
        assert_eq!(read.problems.len(), 1);
        assert_eq!(read.problems[0].file, "broken.xlsx");
        assert_ne!(read.problems[0].code, FileCode::DuplicateNumber);
        // A gone folder is a problem, not an empty list.
        fs::remove_dir_all(&dir).unwrap();
        assert_eq!(cache.load(&dir).problems[0].code, FileCode::FolderUnreadable);
    }

    #[test]
    fn only_spreadsheets_count_and_lock_files_dont() {
        for yes in ["001 - Havnegade.xlsx", "7.XLSM", "a.ods", "b.xls", "c.xlsb"] {
            assert!(is_budget_file(yes), "{yes}");
        }
        for no in [
            "~$001.xlsx",
            ".hidden.xlsx",
            "notes.txt",
            "data.csv",
            "xlsx",
            "a.xlsx.bak",
        ] {
            assert!(!is_budget_file(no), "{no}");
        }
    }

    /// The sheet view opens a spreadsheet directly in the folder by its listed name, and nothing else.
    #[test]
    fn the_sheet_view_opens_only_a_spreadsheet_directly_in_the_folder() {
        let dir = std::env::temp_dir().join(format!("omnie-plans-listed-{}", std::process::id()));
        let inner = dir.join("inner");
        fs::create_dir_all(&inner).unwrap();
        fs::write(dir.join("001 - Havnegade.xlsx"), b"x").unwrap();
        fs::write(inner.join("deep.xlsx"), b"x").unwrap();
        fs::write(dir.join("notes.txt"), b"x").unwrap();
        fs::write(dir.join("~$001.xlsx"), b"x").unwrap();
        fs::create_dir_all(dir.join("folder.xlsx")).unwrap();
        assert_eq!(
            listed_file(&dir, "001 - Havnegade.xlsx"),
            Some(dir.join("001 - Havnegade.xlsx"))
        );
        for no in [
            "inner/deep.xlsx",
            "../x.xlsx",
            "..",
            ".",
            "",
            "notes.txt",
            "~$001.xlsx",
            "missing.xlsx",
            "folder.xlsx",
            "a\\b.xlsx",
        ] {
            assert_eq!(listed_file(&dir, no), None, "{no}");
        }
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(inner.join("deep.xlsx"), dir.join("link.xlsx")).unwrap();
            assert_eq!(listed_file(&dir, "link.xlsx"), None);
        }
        fs::remove_dir_all(&dir).unwrap();
    }

    /// The review of #63: a Budgetark swapped for a FIFO after the folder was listed is refused at once as unreadable,
    /// never waited on (`read_bytes`).
    #[cfg(unix)]
    #[test]
    fn a_fifo_in_a_budgetarks_place_is_refused_never_waited_on() {
        use crate::record_file::tests::{fifo, within};
        let dir = std::env::temp_dir().join(format!("omnie-plans-fifo-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        let path = dir.join("701 Budget.xlsx");
        fifo(&path);
        let at = path.clone();
        assert_eq!(
            within(move || read_one(&at, "701 Budget.xlsx", 0).err()),
            Some(FileCode::Unreadable)
        );
        fs::remove_dir_all(&dir).unwrap();
    }
}
