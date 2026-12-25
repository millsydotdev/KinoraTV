use std::{
    collections::{HashMap, VecDeque},
    future::Future,
    sync::{Arc, Mutex},
};
use tokio::sync::oneshot;

use crate::ingest::{ErrorCode, IngestError};

#[derive(Default)]
pub(crate) struct Registry {
    requests: Mutex<Requests>,
}

#[derive(Default)]
struct Requests {
    active: HashMap<String, (Arc<CommitFence>, oneshot::Sender<()>)>,
    cancelled_before_start: VecDeque<String>,
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum CommitState {
    Pending,
    Cancelled,
    Admitted,
}

/// A cancellation can win only before the blocking owner admits its mutation.
/// This fence contains no source URLs or provider credentials.
pub(crate) struct CommitFence(Mutex<CommitState>);

impl CommitFence {
    fn new() -> Self {
        Self(Mutex::new(CommitState::Pending))
    }

    pub(crate) fn admit(&self) -> bool {
        let Ok(mut state) = self.0.lock() else {
            return false;
        };
        if *state != CommitState::Pending {
            return false;
        }
        *state = CommitState::Admitted;
        true
    }

    fn cancel(&self) -> bool {
        let Ok(mut state) = self.0.lock() else {
            return false;
        };
        if *state == CommitState::Admitted {
            return false;
        }
        *state = CommitState::Cancelled;
        true
    }
}

struct Registration<'a> {
    registry: &'a Registry,
    id: String,
    token: Arc<CommitFence>,
}

impl Drop for Registration<'_> {
    fn drop(&mut self) {
        // Dropping/aborting the outer IPC future must fence a detached
        // blocking worker too, even without an explicit cancel command.
        let _ = self.token.cancel();
        if let Ok(mut requests) = self.registry.requests.lock() {
            if requests
                .active
                .get(&self.id)
                .is_some_and(|(token, _)| Arc::ptr_eq(token, &self.token))
            {
                requests.active.remove(&self.id);
            }
        }
    }
}

impl Registry {
    pub(crate) async fn with_cancellation<T, F>(
        &self,
        operation_id: Option<String>,
        request: F,
    ) -> Result<T, IngestError>
    where
        F: Future<Output = Result<T, IngestError>>,
    {
        self.with_cancellation_admission(operation_id, |_| request)
            .await
    }

    pub(crate) async fn with_cancellation_admission<T, F, Make>(
        &self,
        operation_id: Option<String>,
        make: Make,
    ) -> Result<T, IngestError>
    where
        F: Future<Output = Result<T, IngestError>>,
        Make: FnOnce(Arc<CommitFence>) -> F,
    {
        let Some(id) = operation_id else {
            // Unguarded callers have no registered cancellation operation.
            return make(Arc::new(CommitFence::new())).await;
        };
        let (registration, cancelled) = self.register(id)?;
        let request = make(registration.token.clone());
        let result = tokio::select! {
            biased;
            _ = cancelled => Err(IngestError::new(ErrorCode::Cancelled, "That setup request was cancelled.")),
            result = request => result,
        };
        drop(registration);
        result
    }

    pub(crate) fn cancel(&self, id: &str) -> bool {
        if !valid_id(id) {
            return false;
        }
        let Ok(mut requests) = self.requests.lock() else {
            return false;
        };
        if let Some((token, _)) = requests.active.get(id) {
            if !token.cancel() {
                // Commit admission won. Keep the existing request alive so
                // the IPC caller receives its actual completion result.
                return false;
            }
            if let Some((_, sender)) = requests.active.remove(id) {
                let _ = sender.send(());
            }
            return true;
        }
        if let Some(position) = requests
            .cancelled_before_start
            .iter()
            .position(|item| item == id)
        {
            requests.cancelled_before_start.remove(position);
        }
        if requests.cancelled_before_start.len() == 64 {
            requests.cancelled_before_start.pop_front();
        }
        requests.cancelled_before_start.push_back(id.to_string());
        true
    }

    fn register(
        &self,
        id: String,
    ) -> Result<(Registration<'_>, oneshot::Receiver<()>), IngestError> {
        if !valid_id(&id) {
            return Err(IngestError::new(
                ErrorCode::Internal,
                "Kinora could not start that setup request.",
            ));
        }
        let (sender, receiver) = oneshot::channel();
        let token = Arc::new(CommitFence::new());
        let mut requests = self.requests.lock().map_err(|_| {
            IngestError::new(
                ErrorCode::Internal,
                "Kinora could not start that setup request.",
            )
        })?;
        if let Some(position) = requests
            .cancelled_before_start
            .iter()
            .position(|item| item == &id)
        {
            requests.cancelled_before_start.remove(position);
            return Err(IngestError::new(
                ErrorCode::Cancelled,
                "That setup request was cancelled.",
            ));
        }
        if requests.active.contains_key(&id) {
            return Err(IngestError::new(
                ErrorCode::Busy,
                "That setup request is already running.",
            ));
        }
        requests.active.insert(id.clone(), (token.clone(), sender));
        drop(requests);
        Ok((
            Registration {
                registry: self,
                id,
                token,
            },
            receiver,
        ))
    }
}

fn valid_id(id: &str) -> bool {
    let Some((group, suffix)) = id.split_once('-') else {
        return false;
    };
    matches!(group, "playlist" | "index" | "guide" | "stalker")
        && (1..=64).contains(&suffix.len())
        && suffix
            .bytes()
            .all(|byte| byte.is_ascii_lowercase() || byte.is_ascii_digit() || byte == b'-')
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{future, sync::Arc};
    use tokio::sync::oneshot;

    #[tokio::test]
    async fn cancellation_drops_only_the_matching_request_future() {
        struct OnDrop(Option<oneshot::Sender<()>>);
        impl Drop for OnDrop {
            fn drop(&mut self) {
                if let Some(sender) = self.0.take() {
                    let _ = sender.send(());
                }
            }
        }

        let registry = Arc::new(Registry::default());
        let id = "playlist-setup-cancel-test".to_string();
        let (started_tx, started_rx) = oneshot::channel();
        let (dropped_tx, dropped_rx) = oneshot::channel();
        let task = {
            let registry = registry.clone();
            let id = id.clone();
            tokio::spawn(async move {
                registry
                    .with_cancellation(Some(id), async move {
                        let _drop = OnDrop(Some(dropped_tx));
                        let _ = started_tx.send(());
                        future::pending::<Result<(), IngestError>>().await
                    })
                    .await
            })
        };
        let other_id = "guide-another-active-request".to_string();
        let (other_started_tx, other_started_rx) = oneshot::channel();
        let (other_dropped_tx, other_dropped_rx) = oneshot::channel();
        let other_task = {
            let registry = registry.clone();
            let other_id = other_id.clone();
            tokio::spawn(async move {
                registry
                    .with_cancellation(Some(other_id), async move {
                        let _drop = OnDrop(Some(other_dropped_tx));
                        let _ = other_started_tx.send(());
                        future::pending::<Result<(), IngestError>>().await
                    })
                    .await
            })
        };

        started_rx.await.unwrap();
        other_started_rx.await.unwrap();
        assert!(registry.cancel(&id));
        assert_eq!(task.await.unwrap().unwrap_err().code, ErrorCode::Cancelled);
        dropped_rx.await.unwrap();
        assert!(!other_task.is_finished());
        assert!(registry.cancel(&other_id));
        assert_eq!(
            other_task.await.unwrap().unwrap_err().code,
            ErrorCode::Cancelled
        );
        other_dropped_rx.await.unwrap();
    }

    #[tokio::test]
    async fn rejects_invalid_or_duplicate_setup_operation_ids() {
        let registry = Arc::new(Registry::default());
        assert!(registry
            .with_cancellation(Some("https://example.com/private?token=x".into()), async {
                Ok::<_, IngestError>(())
            })
            .await
            .is_err());

        let id = "guide-setup-duplicate-test".to_string();
        let (started_tx, started_rx) = oneshot::channel();
        let (release_tx, release_rx) = oneshot::channel();
        let task = tokio::spawn({
            let registry = registry.clone();
            let id = id.clone();
            async move {
                registry
                    .with_cancellation(Some(id), async move {
                        let _ = started_tx.send(());
                        let _ = release_rx.await;
                        Ok::<_, IngestError>(())
                    })
                    .await
            }
        });
        started_rx.await.unwrap();
        assert!(registry
            .with_cancellation(Some(id.clone()), async { Ok::<_, IngestError>(()) })
            .await
            .is_err());
        assert!(registry.cancel(&id));
        let _ = release_tx.send(());
        task.await.unwrap().unwrap_err();
        assert!(registry.cancel(&id));
    }

    #[tokio::test]
    async fn remembers_a_cancel_that_arrives_before_the_fetch_command_starts() {
        let registry = Registry::default();
        let id = "index-cancel-before-start".to_string();
        assert!(registry.cancel(&id));
        let result = registry
            .with_cancellation(Some(id), async { Ok::<_, IngestError>(()) })
            .await;
        assert_eq!(result.unwrap_err().code, ErrorCode::Cancelled);
    }
}
