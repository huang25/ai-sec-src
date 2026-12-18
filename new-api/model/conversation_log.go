package model

import (
	"context"
)

// ConversationLog stores the request/response payloads of text-chat relay
// calls for auditing agent usage. It is a side-channel record written by the
// conversation-log middleware; billing stays in the logs table and the two
// are correlated by request_id.
type ConversationLog struct {
	Id             int    `json:"id"`
	RequestId      string `json:"request_id" gorm:"type:varchar(64);index:idx_conv_request_id;default:''"`
	ConversationId string `json:"conversation_id" gorm:"type:varchar(128);index:idx_conv_conversation_id;default:''"`
	UserId         int    `json:"user_id" gorm:"index"`
	TokenId        int    `json:"token_id" gorm:"default:0;index"`
	TokenName      string `json:"token_name" gorm:"type:varchar(64);default:''"`
	ModelName      string `json:"model_name" gorm:"type:varchar(255);index;default:''"`
	Ip             string `json:"ip" gorm:"type:varchar(64);default:''"`
	CreatedAt      int64  `json:"created_at" gorm:"bigint;index:idx_conv_created_at,priority:1"`
	UseTime        int    `json:"use_time" gorm:"default:0"`                       // duration in milliseconds
	RelayFormat    string `json:"relay_format" gorm:"type:varchar(32);default:''"` // openai / claude / gemini / responses
	IsStream       bool   `json:"is_stream"`
	StatusCode     int    `json:"status_code" gorm:"default:0"`
	FinishReason   string `json:"finish_reason" gorm:"type:varchar(64);default:''"`
	RequestBody    string `json:"request_body" gorm:"type:text"`
	ResponseBody   string `json:"response_body" gorm:"type:text"`
}

func (ConversationLog) TableName() string {
	return "conversation_logs"
}

// ConversationTraceWindow bounds the heuristic fallback that groups records
// of one token into a trace when no explicit conversation id was supplied.
const ConversationTraceWindow = 30 * 60 // seconds

type ConversationLogFilter struct {
	RequestId      string `form:"request_id" binding:"omitempty"`
	ConversationId string `form:"conversation_id" binding:"omitempty"`
	UserId         int    `form:"user_id" binding:"omitempty,gte=1"`
	ModelName      string `form:"model_name" binding:"omitempty"`
	TokenName      string `form:"token_name" binding:"omitempty"`
	IsStream       *bool  `form:"is_stream" binding:"omitempty"`
	StartTime      int64  `form:"start_timestamp" binding:"omitempty"`
	EndTime        int64  `form:"end_timestamp" binding:"omitempty"`
}

func CreateConversationLog(log *ConversationLog) error {
	return DB.Create(log).Error
}

func GetConversationLogById(id int) (*ConversationLog, error) {
	if id <= 0 {
		return nil, nil
	}
	var log ConversationLog
	err := DB.Where("id = ?", id).First(&log).Error
	if err != nil {
		return nil, err
	}
	return &log, nil
}

func GetConversationLogs(filter ConversationLogFilter, offset, limit int) ([]*ConversationLog, int64, error) {
	tx := DB.Model(&ConversationLog{})
	if filter.RequestId != "" {
		tx = tx.Where("request_id = ?", filter.RequestId)
	}
	if filter.ConversationId != "" {
		tx = tx.Where("conversation_id = ?", filter.ConversationId)
	}
	if filter.UserId > 0 {
		tx = tx.Where("user_id = ?", filter.UserId)
	}
	if filter.ModelName != "" {
		tx = tx.Where("model_name = ?", filter.ModelName)
	}
	if filter.TokenName != "" {
		tx = tx.Where("token_name = ?", filter.TokenName)
	}
	if filter.IsStream != nil {
		tx = tx.Where("is_stream = ?", *filter.IsStream)
	}
	if filter.StartTime > 0 {
		tx = tx.Where("created_at >= ?", filter.StartTime)
	}
	if filter.EndTime > 0 {
		tx = tx.Where("created_at <= ?", filter.EndTime)
	}

	var total int64
	if err := tx.Count(&total).Error; err != nil {
		return nil, 0, err
	}

	logs := make([]*ConversationLog, 0, limit)
	// The list view never needs the two payload columns; skipping them keeps
	// responses small even for wide conversations.
	err := tx.Omit("request_body", "response_body").Order("created_at desc, id desc").Offset(offset).Limit(limit).Find(&logs).Error
	if err != nil {
		return nil, 0, err
	}
	return logs, total, nil
}

// GetConversationTrace returns the ordered turn sequence of one trace: the
// record itself plus its sibling turns. When the record carries an explicit
// conversation id, all turns sharing it are returned; otherwise records of
// the same token within the trace window around the anchor are returned as a
// heuristic grouping.
func GetConversationTrace(anchorId int) ([]*ConversationLog, error) {
	anchor, err := GetConversationLogById(anchorId)
	if err != nil {
		return nil, err
	}
	if anchor == nil {
		return []*ConversationLog{}, nil
	}

	tx := DB.Where("token_id = ?", anchor.TokenId)
	if anchor.ConversationId != "" {
		tx = tx.Where("conversation_id = ?", anchor.ConversationId)
	} else if anchor.TokenId <= 0 {
		// Without a conversation id or a usable token anchor, no reliable
		// grouping exists; return the single record as its own trace.
		return []*ConversationLog{anchor}, nil
	} else {
		tx = tx.Where("created_at BETWEEN ? AND ?", anchor.CreatedAt-ConversationTraceWindow, anchor.CreatedAt+ConversationTraceWindow)
	}
	turns := make([]*ConversationLog, 0, 8)
	if err := tx.Order("created_at asc, id asc").Find(&turns).Error; err != nil {
		return nil, err
	}
	return turns, nil
}

// CountOldConversationLogs returns how many records are older than the cutoff.
func CountOldConversationLogs(ctx context.Context, before int64) (int64, error) {
	var total int64
	if err := DB.WithContext(ctx).Model(&ConversationLog{}).Where("created_at < ?", before).Count(&total).Error; err != nil {
		return 0, err
	}
	return total, nil
}

// DeleteOldConversationLogsBatch deletes up to limit expired records in one
// statement, keeping transactions short on large tables. GORM renders
// LIMIT inside the DELETE for all three supported databases.
func DeleteOldConversationLogsBatch(ctx context.Context, before int64, limit int) (int64, error) {
	if limit <= 0 {
		limit = 100
	}
	if ctx.Err() != nil {
		return 0, ctx.Err()
	}
	result := DB.WithContext(ctx).Where("created_at < ?", before).Limit(limit).Delete(&ConversationLog{})
	if result.Error != nil {
		return 0, result.Error
	}
	return result.RowsAffected, nil
}

// CleanupExpiredConversationLogs removes every record older than the
// conversation-log retention window in batches. Returns the deleted count.
func CleanupExpiredConversationLogs(ctx context.Context, before int64) (int64, error) {
	var deleted int64
	for {
		rows, err := DeleteOldConversationLogsBatch(ctx, before, 500)
		if err != nil {
			return deleted, err
		}
		deleted += rows
		if rows == 0 {
			return deleted, nil
		}
	}
}
