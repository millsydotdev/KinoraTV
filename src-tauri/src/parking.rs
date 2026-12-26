//! Holds at most one parked stream response or buffer when switching player engines
//! (for instance, when an address advertised as HLS answers with raw transport stream bytes).
//!
//! Many IPTV providers enforce a single-connection limit per account. When the player
//! attempts HLS on a `.m3u8` feed and discovers raw MPEG-TS or direct media, the native
//! proxy parks the already-read buffer here. When the direct player engine requests the
//! stream a moment later, it claims the parked bytes, preventing redundant connections.

use reqwest::Url;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

#[derive(Debug, Clone)]
pub struct ParkedBuffer {
    pub target: Url,
    pub body: Vec<u8>,
    pub content_type: Option<String>,
    pub parked_at: Instant,
}

struct Slot {
    _id: u64,
    stream: ParkedBuffer,
}

pub struct StreamParking {
    slot: Arc<Mutex<Option<Slot>>>,
    next_id: AtomicU64,
    ttl: Duration,
}

impl StreamParking {
    pub fn new(ttl: Duration) -> Self {
        Self {
            slot: Arc::new(Mutex::new(None)),
            next_id: AtomicU64::new(0),
            ttl,
        }
    }

    /// Parks `buffer`, closing and evicting any previously parked buffer.
    pub fn park(&self, target: Url, body: Vec<u8>, content_type: Option<String>) {
        // Dropping the handle detaches the worker; tests may retain the
        // handle to observe actual expiry completion without a timing race.
        drop(self.park_worker(target, body, content_type));
    }

    fn store_buffer(
        &self,
        target: Url,
        body: Vec<u8>,
        content_type: Option<String>,
    ) -> (u64, Instant) {
        let id = self.next_id.fetch_add(1, Ordering::Relaxed);
        let mut guard = self.slot.lock().unwrap_or_else(|p| p.into_inner());
        let parked_at = Instant::now();
        let parked = ParkedBuffer {
            target,
            body,
            content_type,
            parked_at,
        };
        *guard = Some(Slot {
            _id: id,
            stream: parked,
        });
        (id, parked_at)
    }

    fn park_worker(
        &self,
        target: Url,
        body: Vec<u8>,
        content_type: Option<String>,
    ) -> std::thread::JoinHandle<()> {
        let (id, parked_at) = self.store_buffer(target, body, content_type);
        let slot = Arc::downgrade(&self.slot);
        let ttl = self.ttl;
        std::thread::spawn(move || {
            // The expiration deadline belongs to publication, not to when
            // this background worker happens to receive its first timeslice.
            std::thread::sleep(ttl.saturating_sub(parked_at.elapsed()));
            if let Some(slot) = slot.upgrade() {
                let mut guard = slot.lock().unwrap_or_else(|p| p.into_inner());
                if guard.as_ref().is_some_and(|parked| parked._id == id) {
                    *guard = None;
                }
            }
        })
    }

    /// Takes the parked buffer if it matches `target` and has not expired past `ttl`.
    pub fn claim(&self, target: &Url) -> Option<ParkedBuffer> {
        let mut guard = self.slot.lock().unwrap_or_else(|p| p.into_inner());
        let slot = guard.take()?;
        if slot.stream.target == *target && slot.stream.parked_at.elapsed() < self.ttl {
            Some(slot.stream)
        } else {
            None
        }
    }

    /// Clears any currently parked buffer.
    pub fn clear(&self) {
        let mut guard = self.slot.lock().unwrap_or_else(|p| p.into_inner());
        *guard = None;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parks_and_claims_buffer_for_same_target() {
        let parking = StreamParking::new(Duration::from_secs(5));
        let url = Url::parse("http://example.com/live.ts").unwrap();
        let payload = vec![0x47, 0x01, 0x02, 0x03];

        parking.park(url.clone(), payload.clone(), Some("video/mp2t".into()));

        let claimed = parking.claim(&url);
        assert!(claimed.is_some());
        let claimed = claimed.unwrap();
        assert_eq!(claimed.target, url);
        assert_eq!(claimed.body, payload);
        assert_eq!(claimed.content_type.as_deref(), Some("video/mp2t"));

        // Second claim attempt should return None (already claimed)
        assert!(parking.claim(&url).is_none());
    }

    #[test]
    fn refuses_claim_for_different_target() {
        let parking = StreamParking::new(Duration::from_secs(5));
        let url1 = Url::parse("http://example.com/live1.ts").unwrap();
        let url2 = Url::parse("http://example.com/live2.ts").unwrap();

        parking.park(url1, vec![1, 2, 3], None);

        // Asking for url2 should not claim url1 and should clear slot
        assert!(parking.claim(&url2).is_none());
    }

    // Join only after bounded observation of completion. This tests actual
    // worker removal, not a claim that incidentally removes an expired slot.
    fn join_expiry(worker: std::thread::JoinHandle<()>) {
        let started = Instant::now();
        while !worker.is_finished() {
            assert!(
                started.elapsed() < Duration::from_secs(5),
                "expiry worker did not complete"
            );
            std::thread::sleep(Duration::from_millis(1));
        }
        worker.join().unwrap();
    }

    #[test]
    fn parked_stream_expires_after_ttl() {
        let parking = StreamParking::new(Duration::from_millis(50));
        let url = Url::parse("http://example.com/live.ts").unwrap();

        let started = Instant::now();
        let worker = parking.park_worker(url.clone(), vec![1, 2, 3], None);
        join_expiry(worker);

        assert!(started.elapsed() >= parking.ttl);
        assert!(parking.slot.lock().unwrap().is_none());
        assert!(parking.claim(&url).is_none());
    }

    #[test]
    fn claim_rejects_expired_buffer_even_without_a_running_expiry_worker() {
        let parking = StreamParking::new(Duration::from_millis(10));
        let url = Url::parse("http://example.com/live.ts").unwrap();
        // Use the actual publication primitive but deliberately withhold its
        // worker, modeling a scheduler which has not yet run that worker.
        let (_, parked_at) = parking.store_buffer(url.clone(), vec![1], None);
        std::thread::sleep(parking.ttl);
        assert!(parked_at.elapsed() >= parking.ttl);
        assert!(parking.slot.lock().unwrap().is_some());
        assert!(parking.claim(&url).is_none());
        assert!(parking.slot.lock().unwrap().is_none());
    }

    #[test]
    fn old_expiry_worker_cannot_clear_replacement_buffer() {
        let parking = StreamParking::new(Duration::from_millis(50));
        let url = Url::parse("http://example.com/live.ts").unwrap();
        let worker = parking.park_worker(url.clone(), vec![1], None);
        // Publish the same URL again. Withhold its own worker so this
        // assertion isolates the old worker's owner check even on busy CI.
        let (replacement_id, _) = parking.store_buffer(url, vec![2], None);
        join_expiry(worker);

        let guard = parking.slot.lock().unwrap();
        let replacement = guard.as_ref().expect("old worker cleared replacement");
        assert_eq!(replacement._id, replacement_id);
        assert_eq!(replacement.stream.body, vec![2]);
    }
}
