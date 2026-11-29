//! In-app Kanban Board persistence (JAB-015).
//!
//! Card status is explicit (`backlog`, `ready`, `in_progress`, `in_review`,
//! `done`) and never silently rewritten when a linked thread or PR changes.

use rusqlite::{params, Connection, OptionalExtension, Row};
use uuid::Uuid;

use super::error::StoreError;
use super::models::{BoardCardPatch, BoardCardRow, NewBoardCard};
use super::now_utc;

pub const STATUS_BACKLOG: &str = "backlog";
pub const STATUS_READY: &str = "ready";
pub const STATUS_IN_PROGRESS: &str = "in_progress";
pub const STATUS_IN_REVIEW: &str = "in_review";
pub const STATUS_DONE: &str = "done";

pub const VALID_STATUSES: &[&str] = &[
    STATUS_BACKLOG,
    STATUS_READY,
    STATUS_IN_PROGRESS,
    STATUS_IN_REVIEW,
    STATUS_DONE,
];

pub const PRIORITY_P1: &str = "P1";
pub const PRIORITY_P2: &str = "P2";
pub const PRIORITY_P3: &str = "P3";

pub const VALID_PRIORITIES: &[&str] = &[PRIORITY_P1, PRIORITY_P2, PRIORITY_P3];

/// Inclusive bounds for caller-supplied `sort_order` so a subsequent append
/// (`max + 1`) can never overflow `i64`.
pub const MIN_SORT_ORDER: i64 = 0;
pub const MAX_SORT_ORDER: i64 = 1_000_000_000;

fn validate_sort_order(order: i64) -> Result<i64, StoreError> {
    if !(MIN_SORT_ORDER..=MAX_SORT_ORDER).contains(&order) {
        return Err(StoreError::invalid(format!(
            "sortOrder must be between {MIN_SORT_ORDER} and {MAX_SORT_ORDER}"
        )));
    }
    Ok(order)
}

const COLUMNS: &str = "id, title, description, status, category, priority, \
     linked_thread_id, linked_pr_id, linked_pr_label, linked_pr_url, \
     sort_order, created_at, updated_at";

pub fn is_valid_status(status: &str) -> bool {
    VALID_STATUSES.contains(&status)
}

pub fn is_valid_priority(priority: &str) -> bool {
    VALID_PRIORITIES.contains(&priority)
}

pub(crate) fn map_board_card(row: &Row<'_>) -> rusqlite::Result<BoardCardRow> {
    Ok(BoardCardRow {
        id: row.get(0)?,
        title: row.get(1)?,
        description: row.get(2)?,
        status: row.get(3)?,
        category: row.get(4)?,
        priority: row.get(5)?,
        linked_thread_id: row.get(6)?,
        linked_pr_id: row.get(7)?,
        linked_pr_label: row.get(8)?,
        linked_pr_url: row.get(9)?,
        sort_order: row.get(10)?,
        created_at: row.get(11)?,
        updated_at: row.get(12)?,
    })
}

pub fn list_board_cards(conn: &Connection) -> Result<Vec<BoardCardRow>, StoreError> {
    let mut stmt = conn.prepare(&format!(
        "SELECT {COLUMNS} FROM board_cards ORDER BY sort_order ASC, created_at ASC, rowid ASC"
    ))?;
    let rows = stmt
        .query_map([], map_board_card)?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(rows)
}

pub fn get_board_card(conn: &Connection, id: &str) -> Result<Option<BoardCardRow>, StoreError> {
    conn.query_row(
        &format!("SELECT {COLUMNS} FROM board_cards WHERE id = ?1"),
        [id],
        map_board_card,
    )
    .optional()
    .map_err(Into::into)
}

pub fn next_board_sort_order(conn: &Connection, status: &str) -> Result<i64, StoreError> {
    let max: Option<i64> = conn.query_row(
        "SELECT MAX(sort_order) FROM board_cards WHERE status = ?1",
        [status],
        |row| row.get(0),
    )?;
    match max {
        None => Ok(0),
        Some(n) => n
            .checked_add(1)
            .ok_or_else(|| StoreError::invalid("board sortOrder overflow")),
    }
}

pub fn insert_board_card(
    conn: &Connection,
    new: &NewBoardCard,
) -> Result<BoardCardRow, StoreError> {
    let title = new.title.trim();
    if title.is_empty() {
        return Err(StoreError::invalid("a board card needs a title"));
    }
    let status = new.status.as_deref().unwrap_or(STATUS_BACKLOG);
    if !is_valid_status(status) {
        return Err(StoreError::invalid(format!(
            "invalid board status: {status}"
        )));
    }
    let priority = new.priority.as_deref().unwrap_or(PRIORITY_P2);
    if !is_valid_priority(priority) {
        return Err(StoreError::invalid(format!(
            "invalid board priority: {priority}"
        )));
    }
    let category = new
        .category
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("Dev");
    let sort_order = match new.sort_order {
        Some(order) => validate_sort_order(order)?,
        None => next_board_sort_order(conn, status)?,
    };
    let id = Uuid::new_v4().to_string();
    let at = now_utc();
    conn.execute(
        "INSERT INTO board_cards (
            id, title, description, status, category, priority,
            linked_thread_id, linked_pr_id, linked_pr_label, linked_pr_url,
            sort_order, created_at, updated_at
         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?12)",
        params![
            id,
            title,
            new.description.trim(),
            status,
            category,
            priority,
            normalize_opt(new.linked_thread_id.as_deref()),
            normalize_opt(new.linked_pr_id.as_deref()),
            normalize_opt(new.linked_pr_label.as_deref()),
            normalize_opt(new.linked_pr_url.as_deref()),
            sort_order,
            at,
        ],
    )?;
    get_board_card(conn, &id)?.ok_or_else(|| StoreError::NotFound(id))
}

pub fn update_board_card(
    conn: &Connection,
    id: &str,
    patch: &BoardCardPatch,
) -> Result<BoardCardRow, StoreError> {
    let current = get_board_card(conn, id)?.ok_or_else(|| StoreError::NotFound(id.to_string()))?;
    let title = match patch.title.as_deref() {
        Some(raw) => {
            let trimmed = raw.trim();
            if trimmed.is_empty() {
                return Err(StoreError::invalid("a board card needs a title"));
            }
            trimmed.to_string()
        }
        None => current.title,
    };
    let description = patch
        .description
        .as_deref()
        .map(|s| s.trim().to_string())
        .unwrap_or(current.description);
    let status = match patch.status.as_deref() {
        Some(raw) => {
            if !is_valid_status(raw) {
                return Err(StoreError::invalid(format!("invalid board status: {raw}")));
            }
            raw.to_string()
        }
        None => current.status.clone(),
    };
    let category = match patch.category.as_deref() {
        Some(raw) => {
            let trimmed = raw.trim();
            if trimmed.is_empty() {
                return Err(StoreError::invalid("a board card needs a category"));
            }
            trimmed.to_string()
        }
        None => current.category,
    };
    let priority = match patch.priority.as_deref() {
        Some(raw) => {
            if !is_valid_priority(raw) {
                return Err(StoreError::invalid(format!(
                    "invalid board priority: {raw}"
                )));
            }
            raw.to_string()
        }
        None => current.priority,
    };
    let linked_thread_id = match &patch.linked_thread_id {
        Some(opt) => normalize_opt(opt.as_deref()),
        None => current.linked_thread_id,
    };
    let linked_pr_id = match &patch.linked_pr_id {
        Some(opt) => normalize_opt(opt.as_deref()),
        None => current.linked_pr_id,
    };
    let linked_pr_label = match &patch.linked_pr_label {
        Some(opt) => normalize_opt(opt.as_deref()),
        None => current.linked_pr_label,
    };
    let linked_pr_url = match &patch.linked_pr_url {
        Some(opt) => normalize_opt(opt.as_deref()),
        None => current.linked_pr_url,
    };
    let sort_order = match patch.sort_order {
        Some(order) => validate_sort_order(order)?,
        None if status != current.status => next_board_sort_order(conn, &status)?,
        None => current.sort_order,
    };

    conn.execute(
        "UPDATE board_cards
            SET title = ?2,
                description = ?3,
                status = ?4,
                category = ?5,
                priority = ?6,
                linked_thread_id = ?7,
                linked_pr_id = ?8,
                linked_pr_label = ?9,
                linked_pr_url = ?10,
                sort_order = ?11,
                updated_at = ?12
          WHERE id = ?1",
        params![
            id,
            title,
            description,
            status,
            category,
            priority,
            linked_thread_id,
            linked_pr_id,
            linked_pr_label,
            linked_pr_url,
            sort_order,
            now_utc(),
        ],
    )?;
    get_board_card(conn, id)?.ok_or_else(|| StoreError::NotFound(id.to_string()))
}

pub fn delete_board_card(conn: &Connection, id: &str) -> Result<usize, StoreError> {
    Ok(conn.execute("DELETE FROM board_cards WHERE id = ?1", [id])?)
}

fn normalize_opt(raw: Option<&str>) -> Option<String> {
    raw.map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToString::to_string)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::host::store::migrate::migrate;

    fn open_mem() -> Connection {
        let mut conn = Connection::open_in_memory().unwrap();
        conn.pragma_update(None, "foreign_keys", true).unwrap();
        migrate(&mut conn).unwrap();
        conn
    }

    #[test]
    fn crud_and_explicit_unlink_round_trip() {
        let conn = open_mem();
        let created = insert_board_card(
            &conn,
            &NewBoardCard {
                title: "Plan Q4 offsite".into(),
                description: "Book venue and catering".into(),
                status: Some("ready".into()),
                category: Some("Ops".into()),
                priority: Some("P1".into()),
                linked_thread_id: Some("t-1".into()),
                linked_pr_id: Some("pr-1".into()),
                linked_pr_label: Some("org/repo#12".into()),
                linked_pr_url: Some("https://github.com/org/repo/pull/12".into()),
                sort_order: None,
            },
        )
        .unwrap();
        assert_eq!(created.status, "ready");
        assert_eq!(created.category, "Ops");
        assert_eq!(created.priority, "P1");
        assert_eq!(created.linked_thread_id.as_deref(), Some("t-1"));
        assert_eq!(created.linked_pr_id.as_deref(), Some("pr-1"));

        let listed = list_board_cards(&conn).unwrap();
        assert_eq!(listed.len(), 1);
        assert_eq!(listed[0].id, created.id);

        let moved = update_board_card(
            &conn,
            &created.id,
            &BoardCardPatch {
                status: Some("in_progress".into()),
                linked_thread_id: Some(None),
                ..Default::default()
            },
        )
        .unwrap();
        assert_eq!(moved.status, "in_progress");
        assert!(moved.linked_thread_id.is_none());
        assert_eq!(moved.linked_pr_id.as_deref(), Some("pr-1"));

        assert_eq!(delete_board_card(&conn, &created.id).unwrap(), 1);
        assert!(list_board_cards(&conn).unwrap().is_empty());
    }

    #[test]
    fn rejects_empty_title_or_unknown_status_and_priority() {
        let conn = open_mem();
        assert!(insert_board_card(
            &conn,
            &NewBoardCard {
                title: "   ".into(),
                ..Default::default()
            }
        )
        .is_err());
        assert!(insert_board_card(
            &conn,
            &NewBoardCard {
                title: "Valid".into(),
                status: Some("shipped".into()),
                ..Default::default()
            }
        )
        .is_err());
        assert!(insert_board_card(
            &conn,
            &NewBoardCard {
                title: "Valid".into(),
                priority: Some("P0".into()),
                ..Default::default()
            }
        )
        .is_err());
    }

    #[test]
    fn bounds_sort_order_and_prevents_overflow_on_append() {
        let conn = open_mem();
        for bad in [-1, MAX_SORT_ORDER + 1, i64::MAX] {
            assert!(
                insert_board_card(
                    &conn,
                    &NewBoardCard {
                        title: "Bad sort".into(),
                        sort_order: Some(bad),
                        ..Default::default()
                    }
                )
                .is_err(),
                "expected sort_order={bad} to be rejected on insert"
            );
        }

        let created = insert_board_card(
            &conn,
            &NewBoardCard {
                title: "Edge valid".into(),
                status: Some("ready".into()),
                sort_order: Some(MAX_SORT_ORDER),
                ..Default::default()
            },
        )
        .unwrap();
        assert_eq!(created.sort_order, MAX_SORT_ORDER);

        assert!(update_board_card(
            &conn,
            &created.id,
            &BoardCardPatch {
                sort_order: Some(i64::MAX),
                ..Default::default()
            }
        )
        .is_err());

        // Even if an external/legacy row had i64::MAX, next_board_sort_order
        // returns an error instead of overflowing/panicking.
        conn.execute(
            "UPDATE board_cards SET sort_order = ?2 WHERE id = ?1",
            params![created.id, i64::MAX],
        )
        .unwrap();
        assert!(next_board_sort_order(&conn, "ready").is_err());
    }
}
