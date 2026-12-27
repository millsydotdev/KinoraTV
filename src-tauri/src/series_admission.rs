//! Native-issued, single-use series tickets. Allocation alone cannot mutate DVR.
use std::sync::Mutex;

const MAX_TICKET: u64 = (1 << 53) - 1;

#[derive(Default)]
struct Tickets {
    issued: u64,
    retired: u64,
}

#[derive(Default)]
pub struct SeriesAdmission(Mutex<Tickets>);

impl SeriesAdmission {
    pub fn issue(&self) -> Option<u64> {
        let mut tickets = self.0.lock().ok()?;
        if tickets.issued == MAX_TICKET {
            return None;
        }
        tickets.issued += 1;
        Some(tickets.issued)
    }

    pub fn retire(&self, ticket: u64) -> bool {
        let Ok(mut tickets) = self.0.lock() else {
            return false;
        };
        if ticket == 0 || ticket > MAX_TICKET {
            return false;
        }
        // A renderer may hold a ticket from before a native restart.
        // Fence it here as well, so it can never be issued again.
        tickets.issued = tickets.issued.max(ticket);
        tickets.retired = tickets.retired.max(ticket);
        true
    }

    pub fn run<T>(&self, ticket: u64, action: impl FnOnce() -> T) -> Option<T> {
        let mut tickets = self.0.lock().ok()?;
        if ticket == 0 || ticket != tickets.issued || ticket <= tickets.retired {
            return None;
        }
        tickets.retired = ticket;
        // Retirement waits for the admitted durable operation to finish.
        let result = action();
        drop(tickets);
        Some(result)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{
        sync::{mpsc, Arc},
        time::Duration,
    };

    #[test]
    fn late_allocation_is_inert_and_retired_tickets_cannot_run() {
        let gate = SeriesAdmission::default();
        let old = gate.issue().unwrap();
        assert!(gate.retire(old));
        let late = gate.issue().unwrap();
        assert_eq!(gate.run(old, || 1), None);
        assert_eq!(gate.run(late, || 2), Some(2));
        assert_eq!(gate.run(late, || 3), None);
        assert!(gate.retire(late + 1));
        assert_eq!(gate.issue(), Some(late + 2));
        assert!(!gate.retire(MAX_TICKET + 1));
    }

    #[test]
    fn retirement_waits_for_running_mutation() {
        let gate = Arc::new(SeriesAdmission::default());
        let ticket = gate.issue().unwrap();
        let (started, ready) = mpsc::channel();
        let (finish, wait) = mpsc::channel();
        let running = gate.clone();
        let task = std::thread::spawn(move || {
            running.run(ticket, || {
                started.send(()).unwrap();
                wait.recv().unwrap();
            })
        });
        ready.recv().unwrap();
        let (retiring, entered) = mpsc::channel();
        let (done, receipt) = mpsc::channel();
        let retiring_gate = gate.clone();
        let retire = std::thread::spawn(move || {
            retiring.send(()).unwrap();
            done.send(retiring_gate.retire(ticket)).unwrap();
        });
        entered.recv().unwrap();
        assert!(receipt.recv_timeout(Duration::from_millis(50)).is_err());
        finish.send(()).unwrap();
        assert!(receipt.recv_timeout(Duration::from_secs(5)).unwrap());
        task.join().unwrap().unwrap();
        retire.join().unwrap();
        assert_eq!(gate.run(ticket, || 1), None);
    }
}
