//! `board/*`: CRUD handlers for the in-app Kanban Board (JAB-015).

use super::protocol::error::RpcError;
use super::protocol::methods::{
    BoardCardView, BoardCreateParams, BoardDeleteParams, BoardDeleteResult, BoardListResult,
    BoardUpdateParams,
};
use super::store::{BoardCardPatch, BoardCardRow, NewBoardCard, StoreError};
use super::HostSession;

impl HostSession {
    pub fn board_list(&mut self) -> Result<BoardListResult, RpcError> {
        let store = self.store_or_err()?;
        let rows = store.list_board_cards().map_err(map_board_error)?;
        Ok(BoardListResult {
            cards: rows.into_iter().map(board_card_view).collect(),
        })
    }

    pub fn board_create(&mut self, params: BoardCreateParams) -> Result<BoardCardView, RpcError> {
        let store = self.store_or_err()?;
        let row = store
            .insert_board_card(&NewBoardCard {
                title: params.title,
                description: params.description.unwrap_or_default(),
                status: params.status,
                category: params.category,
                priority: params.priority,
                linked_thread_id: params.linked_thread_id,
                linked_pr_id: params.linked_pr_id,
                linked_pr_label: params.linked_pr_label,
                linked_pr_url: params.linked_pr_url,
                sort_order: params.sort_order,
            })
            .map_err(map_board_error)?;
        Ok(board_card_view(row))
    }

    pub fn board_update(&mut self, params: BoardUpdateParams) -> Result<BoardCardView, RpcError> {
        let store = self.store_or_err()?;
        let row = store
            .update_board_card(
                &params.card_id,
                &BoardCardPatch {
                    title: params.title,
                    description: params.description,
                    status: params.status,
                    category: params.category,
                    priority: params.priority,
                    linked_thread_id: params.linked_thread_id,
                    linked_pr_id: params.linked_pr_id,
                    linked_pr_label: params.linked_pr_label,
                    linked_pr_url: params.linked_pr_url,
                    sort_order: params.sort_order,
                },
            )
            .map_err(map_board_error)?;
        Ok(board_card_view(row))
    }

    pub fn board_delete(
        &mut self,
        params: BoardDeleteParams,
    ) -> Result<BoardDeleteResult, RpcError> {
        let store = self.store_or_err()?;
        let removed = store
            .delete_board_card(&params.card_id)
            .map_err(map_board_error)?;
        if removed == 0 {
            return Err(RpcError::InvalidParams(format!(
                "board card not found: {}",
                params.card_id
            )));
        }
        Ok(BoardDeleteResult {
            card_id: params.card_id,
            deleted: true,
        })
    }
}

fn board_card_view(row: BoardCardRow) -> BoardCardView {
    BoardCardView {
        id: row.id,
        title: row.title,
        description: row.description,
        status: row.status,
        category: row.category,
        priority: row.priority,
        linked_thread_id: row.linked_thread_id,
        linked_pr_id: row.linked_pr_id,
        linked_pr_label: row.linked_pr_label,
        linked_pr_url: row.linked_pr_url,
        sort_order: row.sort_order,
        created_at: row.created_at,
        updated_at: row.updated_at,
    }
}

fn map_board_error(err: StoreError) -> RpcError {
    match err {
        StoreError::Invalid(msg) => RpcError::InvalidParams(msg),
        StoreError::NotFound(id) => RpcError::InvalidParams(format!("board card not found: {id}")),
        other => RpcError::Internal(other.to_string()),
    }
}
