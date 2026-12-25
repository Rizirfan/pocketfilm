use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

/// In-memory sliding-window rate limiter for authentication endpoints.
/// Bounded entry count prevents memory exhaustion from spoofed keys.
#[derive(Clone)]
pub struct AuthRateLimiter {
    inner: Arc<Mutex<HashMap<String, AttemptRecord>>>,
    max_attempts: u32,
    window: Duration,
    lockout: Duration,
    max_entries: usize,
}

struct AttemptRecord {
    count: u32,
    first_attempt: Instant,
    locked_until: Option<Instant>,
}

impl AuthRateLimiter {
    pub fn new(max_attempts: u32, window_secs: u64, lockout_secs: u64) -> Self {
        Self {
            inner: Arc::new(Mutex::new(HashMap::new())),
            max_attempts,
            window: Duration::from_secs(window_secs),
            lockout: Duration::from_secs(lockout_secs),
            max_entries: 4096,
        }
    }

    /// Returns `Ok(())` if allowed, or `Err(retry_after_secs)` if rate-limited.
    pub fn check(&self, key: &str) -> Result<(), u64> {
        let now = Instant::now();
        let mut map = match self.inner.lock() {
            Ok(g) => g,
            Err(_) => return Ok(()),
        };

        if let Some(rec) = map.get_mut(key) {
            if let Some(until) = rec.locked_until {
                if now < until {
                    return Err((until - now).as_secs().max(1));
                }
                rec.locked_until = None;
                rec.count = 0;
                rec.first_attempt = now;
            } else if now.duration_since(rec.first_attempt) > self.window {
                rec.count = 0;
                rec.first_attempt = now;
            }
        }
        Ok(())
    }

    pub fn record_failure(&self, key: &str) {
        let now = Instant::now();
        let mut map = match self.inner.lock() {
            Ok(g) => g,
            Err(_) => return,
        };

        if map.len() >= self.max_entries {
            map.retain(|_, rec| {
                rec.locked_until.map(|u| u > now).unwrap_or(false)
                    || now.duration_since(rec.first_attempt) <= self.window
            });
            if map.len() >= self.max_entries {
                map.clear();
            }
        }

        let rec = map.entry(key.to_string()).or_insert(AttemptRecord {
            count: 0,
            first_attempt: now,
            locked_until: None,
        });

        if now.duration_since(rec.first_attempt) > self.window {
            rec.count = 0;
            rec.first_attempt = now;
            rec.locked_until = None;
        }

        rec.count += 1;
        if rec.count >= self.max_attempts {
            rec.locked_until = Some(now + self.lockout);
        }
    }

    pub fn record_success(&self, key: &str) {
        if let Ok(mut map) = self.inner.lock() {
            map.remove(key);
        }
    }
}
