//! The central directory of a zip-based workbook (xlsx, xlsm, xlsb, ods), checked against the limits before
//! anything is inflated, as `packages/budgetark/src/xlsx.ts` does: at most 2000 entries, no entry above 32 MB
//! and 64 MB in all, as the archive declares them.
//!
//! The declarations bind: the `zip` crate, which calamine and the pre-scans read through, fails an entry as soon
//! as it inflates past its declared size. So no read of an entry inflates more than was checked here. That
//! bounds the bytes inflated, not what a reader builds from them: a few kilobytes of XML can make calamine
//! allocate gigabytes, which is what the pre-scans (`xlsx_scan.rs`, `xlsb_scan.rs`, `ods_scan.rs`) estimate,
//! refusing a file past a limit.
//! To make sure this check and `zip` look at the same directory, the archive must have exactly one, laid out
//! plainly:
//! - the directory ends where the end record begins (`offset + size == end`), and its entries fill it exactly;
//! - the end record's comment runs to the end of the file;
//! - it is on disk 0 and lists every entry there.
//!
//! `zip` prefers the directory that ends at the end record, so a file whose declared offset points elsewhere
//! (a decoy directory) is refused rather than read two ways. The archive is then opened with `zip` too, and
//! its view must agree: the same names in the same order, within the same limits.
//!
//! The directory itself is kept while calamine reads the archive: the `zip` crate keeps every entry's name,
//! comment and parsed extra fields, calamine a second copy of each name, and this crate a third. With 2,000
//! entries of long names that is tens of megabytes, and an empty 4-byte extra field becomes a 48-byte value.
//! So an entry's name, extra field and comment are each refused past [`NAME_BYTES`], [`EXTRA_BYTES`] and
//! [`COMMENT_BYTES`], which no workbook comes near, and what the directory keeps ([`Directory::cost`]) is
//! counted, before `zip` parses it, and added to each pre-scan's estimate.

use std::io::{Cursor, Read};

use crate::error::{Limit, ReadError, limits, within_memory};

/// The longest name, extra field and comment an entry may have. A workbook's entries have short names, a few
/// small extra fields and no comment.
pub(crate) const NAME_BYTES: usize = 1024;
pub(crate) const EXTRA_BYTES: usize = 4096;
pub(crate) const COMMENT_BYTES: usize = 1024;

/// What one entry of the central directory keeps while calamine has the archive open, in bytes:
///
/// - its name: the `zip` crate's key for it, calamine's path cache, and this crate's list of names, with each
///   allocation's rounding (4 bytes a byte);
/// - its comment: decoded from code page 437 (up to 3 bytes a byte) and kept as stored too (5 a byte);
/// - its extra field: each field parsed into a 48-byte `zip::ExtraField`, an empty one from 4 bytes (16 a
///   byte, with rounding);
/// - the `zip` crate's record of the entry and its slot in a map, and the slots of the path cache and the list
///   (1 KiB).
///
/// The archive is opened three times, one after another (this check, the pre-scan, calamine), so this is
/// counted once.
fn entry_cost(name: usize, extra: usize, comment: usize) -> u64 {
    let len64 = |n: usize| u64::try_from(n).unwrap_or(u64::MAX);
    len64(name)
        .saturating_mul(4)
        .saturating_add(len64(comment).saturating_mul(5))
        .saturating_add(len64(extra).saturating_mul(16))
        .saturating_add(1024)
}

/// A checked central directory.
pub(crate) struct Directory {
    /// The entries' names as the central directory lists them.
    pub(crate) names: Vec<Vec<u8>>,
    /// What the directory keeps while calamine reads the archive, in bytes: each pre-scan adds it to its
    /// estimate.
    pub(crate) cost: u64,
}

const END_OF_DIRECTORY: u32 = 0x0605_4b50;
const ZIP64_LOCATOR: u32 = 0x0706_4b50;
const DIRECTORY_ENTRY: u32 = 0x0201_4b50;

fn u16_at(b: &[u8], o: usize) -> Option<u16> {
    Some(u16::from_le_bytes([*b.get(o)?, *b.get(o.checked_add(1)?)?]))
}

fn u32_at(b: &[u8], o: usize) -> Option<u32> {
    let s = b.get(o..o.checked_add(4)?)?;
    Some(u32::from_le_bytes([*s.first()?, *s.get(1)?, *s.get(2)?, *s.get(3)?]))
}

fn corrupt() -> ReadError {
    ReadError::Corrupt("the archive's directory is broken".into())
}

/// The central directory, once every limit is checked.
pub(crate) fn scan(zip: &[u8]) -> Result<Directory, ReadError> {
    if u64::try_from(zip.len()).unwrap_or(u64::MAX) > limits::FILE_BYTES {
        return Err(ReadError::TooLarge(Limit::FileBytes));
    }
    let last = zip
        .len()
        .checked_sub(22)
        .ok_or_else(|| ReadError::Corrupt("not a zip archive".into()))?;
    let first = last.saturating_sub(0xffff);
    let eocd = (first..=last)
        .rev()
        .find(|&i| u32_at(zip, i) == Some(END_OF_DIRECTORY))
        .ok_or_else(|| ReadError::Corrupt("not a zip archive".into()))?;
    if eocd >= 20 && u32_at(zip, eocd - 20) == Some(ZIP64_LOCATOR) {
        return Err(ReadError::Corrupt("zip64 archives are not supported".into()));
    }
    let count = u16_at(zip, eocd + 10).ok_or_else(corrupt)?;
    let offset = u32_at(zip, eocd + 16).ok_or_else(corrupt)?;
    let directory_size = u32_at(zip, eocd + 12).ok_or_else(corrupt)?;
    let disk = u16_at(zip, eocd + 4).ok_or_else(corrupt)?;
    let directory_disk = u16_at(zip, eocd + 6).ok_or_else(corrupt)?;
    let on_this_disk = u16_at(zip, eocd + 8).ok_or_else(corrupt)?;
    let comment_len = usize::from(u16_at(zip, eocd + 20).ok_or_else(corrupt)?);
    // One plainly laid out directory, as every workbook writer makes: see the module's docs.
    let ends_at_end_record = u64::from(offset).checked_add(u64::from(directory_size)) == u64::try_from(eocd).ok();
    let comment_runs_to_end = eocd.checked_add(22).and_then(|e| e.checked_add(comment_len)) == Some(zip.len());
    if disk != 0 || directory_disk != 0 || on_this_disk != count || !ends_at_end_record || !comment_runs_to_end {
        return Err(ReadError::Corrupt(
            "the archive's directory isn't laid out as one plain directory".into(),
        ));
    }
    if u64::from(count) > limits::ENTRIES {
        return Err(ReadError::TooLarge(Limit::Entries));
    }
    if count == 0xffff || offset == 0xffff_ffff {
        return Err(ReadError::Corrupt("zip64 archives are not supported".into()));
    }
    let mut names = Vec::with_capacity(usize::from(count));
    let mut total: u64 = 0;
    // The archive's comment, which `zip` keeps.
    let mut cost = u64::from(u16_at(zip, eocd + 20).ok_or_else(corrupt)?);
    let mut p = usize::try_from(offset).map_err(|_| corrupt())?;
    for _ in 0..count {
        if u32_at(zip, p) != Some(DIRECTORY_ENTRY) {
            return Err(corrupt());
        }
        let flags = u16_at(zip, p + 8).ok_or_else(corrupt)?;
        if flags & 1 != 0 {
            return Err(ReadError::Encrypted);
        }
        let size = u32_at(zip, p + 24).ok_or_else(corrupt)?;
        let compressed = u32_at(zip, p + 20).ok_or_else(corrupt)?;
        if size == 0xffff_ffff || compressed == 0xffff_ffff {
            return Err(ReadError::Corrupt("zip64 archives are not supported".into()));
        }
        let name_len = usize::from(u16_at(zip, p + 28).ok_or_else(corrupt)?);
        let extra_len = usize::from(u16_at(zip, p + 30).ok_or_else(corrupt)?);
        let comment_len = usize::from(u16_at(zip, p + 32).ok_or_else(corrupt)?);
        if name_len > NAME_BYTES || extra_len > EXTRA_BYTES || comment_len > COMMENT_BYTES {
            return Err(ReadError::Corrupt(
                "an archive entry whose name, extra field or comment is longer than a workbook's".into(),
            ));
        }
        cost = cost.saturating_add(entry_cost(name_len, extra_len, comment_len));
        let name = zip.get(p + 46..p + 46 + name_len).ok_or_else(corrupt)?;
        if u64::from(size) > limits::ENTRY_BYTES {
            return Err(ReadError::TooLarge(Limit::EntryBytes));
        }
        total = total.saturating_add(u64::from(size));
        if total > limits::TOTAL_BYTES {
            return Err(ReadError::TooLarge(Limit::TotalBytes));
        }
        names.push(name.to_vec());
        p += 46 + name_len + extra_len + comment_len;
    }
    // The entries fill the directory exactly, up to the end record.
    if p != eocd {
        return Err(corrupt());
    }
    // Before the zip crate parses the directory.
    within_memory(cost)?;
    // The zip crate must see the same archive.
    let mut archive = zip::ZipArchive::new(Cursor::new(zip)).map_err(|e| ReadError::Corrupt(e.to_string()))?;
    if archive.len() != names.len() || !archive.file_names_raw().eq(names.iter().map(Vec::as_slice)) {
        return Err(ReadError::Corrupt(
            "the archive has two directories that disagree".into(),
        ));
    }
    let mut seen: u64 = 0;
    for i in 0..archive.len() {
        let size = archive
            .by_index_raw(i)
            .map_err(|e| ReadError::Corrupt(e.to_string()))?
            .size();
        if size > limits::ENTRY_BYTES {
            return Err(ReadError::TooLarge(Limit::EntryBytes));
        }
        seen = seen.saturating_add(size);
    }
    if seen > limits::TOTAL_BYTES {
        return Err(ReadError::TooLarge(Limit::TotalBytes));
    }
    Ok(Directory { names, cost })
}

/// A part's path as calamine 0.39 looks it up (`normalize_zip_path`): ASCII letters lower-cased, `\` as `/`.
pub(crate) fn normalize(path: &[u8]) -> Vec<u8> {
    path.iter()
        .map(|&b| if b == b'\\' { b'/' } else { b.to_ascii_lowercase() })
        .collect()
}

/// The parts of a checked archive, found the way calamine finds them, for the pre-scans that read what
/// calamine is about to read.
pub(crate) struct Parts<'a> {
    archive: zip::ZipArchive<Cursor<&'a [u8]>>,
    /// calamine's `ZipPathCache`: each normalized name to its entry, the last of equal names winning.
    paths: std::collections::HashMap<Vec<u8>, usize>,
}

impl<'a> Parts<'a> {
    /// Opens an archive that [`scan`] has checked.
    pub(crate) fn open(zip: &'a [u8]) -> Result<Self, ReadError> {
        let archive = zip::ZipArchive::new(Cursor::new(zip)).map_err(|e| ReadError::Corrupt(e.to_string()))?;
        let paths = archive
            .file_names_raw()
            .enumerate()
            .map(|(index, name)| (normalize(name), index))
            .collect();
        Ok(Parts { archive, paths })
    }

    fn read(&mut self, index: usize) -> Result<Vec<u8>, ReadError> {
        let options = zip::ZipReadOptions::new().enforce_header_consistency(true);
        let entry = self
            .archive
            .by_index_with_options(index, options)
            .map_err(|e| ReadError::Corrupt(e.to_string()))?;
        let mut bytes = Vec::new();
        entry
            .take(limits::ENTRY_BYTES + 1)
            .read_to_end(&mut bytes)
            .map_err(|e| ReadError::Corrupt(e.to_string()))?;
        if u64::try_from(bytes.len()).unwrap_or(u64::MAX) > limits::ENTRY_BYTES {
            return Err(ReadError::TooLarge(Limit::EntryBytes));
        }
        Ok(bytes)
    }

    /// A part by its path, as calamine's `ZipPathCache` finds it; `None` if the archive has no such part.
    pub(crate) fn part(&mut self, path: &str) -> Result<Option<Vec<u8>>, ReadError> {
        match self.paths.get(&normalize(path.as_bytes())).copied() {
            Some(index) => self.read(index).map(Some),
            None => Ok(None),
        }
    }

    /// A part by its exact name, as calamine's `zip_entry_by_name` finds it.
    pub(crate) fn exact(&mut self, name: &str) -> Result<Option<Vec<u8>>, ReadError> {
        match self.archive.index_for_name(name) {
            Some(index) => self.read(index).map(Some),
            None => Ok(None),
        }
    }
}

#[cfg(test)]
mod tests {
    use std::io::Write;

    use super::*;

    fn archive() -> Vec<u8> {
        let mut w = zip::ZipWriter::new(Cursor::new(Vec::new()));
        let options = zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Stored);
        for (name, body) in [("a.xml", &b"<a/>"[..]), ("b.xml", &b"<b/>"[..])] {
            w.start_file(name, options).unwrap();
            w.write_all(body).unwrap();
        }
        w.finish().unwrap().into_inner()
    }

    #[test]
    fn a_plain_archive_is_read_as_listed() {
        let names = scan(&archive()).unwrap().names;
        assert_eq!(names, [b"a.xml".to_vec(), b"b.xml".to_vec()]);
    }

    /// A central directory entry, as the zip format lays it out.
    fn directory_entry(name: &[u8], method: u16, crc: u32, compressed: u32, size: u32, offset: u32) -> Vec<u8> {
        let mut e = Vec::new();
        e.extend_from_slice(&DIRECTORY_ENTRY.to_le_bytes());
        for v in [20_u16, 20, 0, method, 0, 0x21] {
            e.extend_from_slice(&v.to_le_bytes());
        }
        for v in [crc, compressed, size] {
            e.extend_from_slice(&v.to_le_bytes());
        }
        for v in [u16::try_from(name.len()).unwrap(), 0, 0, 0, 0] {
            e.extend_from_slice(&v.to_le_bytes());
        }
        e.extend_from_slice(&0_u32.to_le_bytes());
        e.extend_from_slice(&offset.to_le_bytes());
        e.extend_from_slice(name);
        e
    }

    /// The review's two-directory archive. The end record declares directory A, a decoy listing the same
    /// names with nothing in them. `zip` reads directory B, which ends at the end record, and takes the gap
    /// as an archive offset that B's entries are written against, so it is a valid archive to `zip`. A
    /// padding entry first keeps every real entry past that offset.
    fn two_directories() -> Vec<u8> {
        let parts: [(&str, &[u8]); 2] = [("a.xml", b"<a/>"), ("b.xml", b"<b/>")];
        let decoy_size: usize = parts.iter().map(|(n, _)| 46 + n.len()).sum();
        let mut w = zip::ZipWriter::new(Cursor::new(Vec::new()));
        let stored = zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Stored);
        w.start_file("pad", stored).unwrap();
        w.write_all(&vec![b'p'; decoy_size + 64]).unwrap();
        for (name, body) in parts {
            w.start_file(name, stored).unwrap();
            w.write_all(body).unwrap();
        }
        let plain = w.finish().unwrap().into_inner();
        let mut archive = zip::ZipArchive::new(Cursor::new(&plain[..])).unwrap();
        let first_directory = usize::try_from(archive.central_directory_start()).unwrap();
        let mut out = plain[..first_directory].to_vec();
        let a = out.len();
        for (name, _) in parts {
            out.extend(directory_entry(name.as_bytes(), 0, 0, 0, 0, 0));
        }
        let b = out.len();
        let shift = u32::try_from(b - a).unwrap();
        for (i, _) in parts.iter().enumerate() {
            let entry = archive.by_index_raw(i + 1).unwrap();
            let offset = u32::try_from(entry.header_start()).unwrap() - shift;
            let (crc, c, u) = (
                entry.crc32(),
                u32::try_from(entry.compressed_size()).unwrap(),
                u32::try_from(entry.size()).unwrap(),
            );
            out.extend(directory_entry(entry.name_raw(), 0, crc, c, u, offset));
        }
        let size = u32::try_from(out.len() - b).unwrap();
        out.extend_from_slice(&END_OF_DIRECTORY.to_le_bytes());
        for v in [0_u16, 0, 2, 2] {
            out.extend_from_slice(&v.to_le_bytes());
        }
        out.extend_from_slice(&size.to_le_bytes());
        out.extend_from_slice(&u32::try_from(a).unwrap().to_le_bytes());
        out.extend_from_slice(&0_u16.to_le_bytes());
        out
    }

    /// `zip` reads the archive through directory B; the check is refused instead of walking decoy A.
    #[test]
    fn a_decoy_directory_is_refused() {
        let crafted = two_directories();
        let read = zip::ZipArchive::new(Cursor::new(&crafted[..])).unwrap();
        assert_eq!(read.file_names_raw().collect::<Vec<_>>(), [&b"a.xml"[..], b"b.xml"]);
        assert!(matches!(scan(&crafted), Err(ReadError::Corrupt(_))));
    }

    #[test]
    fn an_archive_shifted_without_its_offsets_or_with_bytes_after_it_is_refused() {
        let good = archive();
        let mut prefixed = b"stub".to_vec();
        prefixed.extend_from_slice(&good);
        assert!(matches!(scan(&prefixed), Err(ReadError::Corrupt(_))));
        let mut trailing = good.clone();
        trailing.push(0);
        assert!(matches!(scan(&trailing), Err(ReadError::Corrupt(_))));
    }
}
