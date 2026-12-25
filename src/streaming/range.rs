use crate::error::{AppError, AppResult};

/// Inclusive byte range `[start, end]`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ByteRange {
    pub start: u64,
    pub end: u64,
}

impl ByteRange {
    pub fn len(&self) -> u64 {
        self.end - self.start + 1
    }
}

/// Parses a single HTTP `Range: bytes=...` header according to RFC 9110.
/// Returns `Ok(None)` when no Range header is present.
/// Returns `Err(AppError::RangeNotSatisfiable)` when the requested range is out of bounds.
pub fn parse_range_header(header_value: Option<&str>, total_len: u64) -> AppResult<Option<ByteRange>> {
    let Some(raw) = header_value else {
        return Ok(None);
    };
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Ok(None);
    }

    let spec = trimmed
        .strip_prefix("bytes=")
        .ok_or_else(|| AppError::RangeNotSatisfiable(total_len))?;

    // Only single-range requests are needed for video seeking; pick the first range cleanly.
    let first = spec.split(',').next().unwrap_or("").trim();
    let (start_str, end_str) = first
        .split_once('-')
        .ok_or_else(|| AppError::RangeNotSatisfiable(total_len))?;

    if total_len == 0 {
        return Err(AppError::RangeNotSatisfiable(0));
    }

    let start_str = start_str.trim();
    let end_str = end_str.trim();

    if start_str.is_empty() {
        // Suffix range: bytes=-500
        let suffix: u64 = end_str
            .parse()
            .map_err(|_| AppError::RangeNotSatisfiable(total_len))?;
        if suffix == 0 {
            return Err(AppError::RangeNotSatisfiable(total_len));
        }
        let start = total_len.saturating_sub(suffix);
        return Ok(Some(ByteRange {
            start,
            end: total_len - 1,
        }));
    }

    let start: u64 = start_str
        .parse()
        .map_err(|_| AppError::RangeNotSatisfiable(total_len))?;
    if start >= total_len {
        return Err(AppError::RangeNotSatisfiable(total_len));
    }

    let end = if end_str.is_empty() {
        total_len - 1
    } else {
        let parsed_end: u64 = end_str
            .parse()
            .map_err(|_| AppError::RangeNotSatisfiable(total_len))?;
        if parsed_end < start {
            return Err(AppError::RangeNotSatisfiable(total_len));
        }
        parsed_end.min(total_len - 1)
    };

    Ok(Some(ByteRange { start, end }))
}
