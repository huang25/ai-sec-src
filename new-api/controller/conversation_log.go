package controller

import (
	"strconv"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/service"

	"github.com/gin-gonic/gin"
)

// GetAllConversationLogs serves the admin conversation-log list. Payloads are
// omitted; the detail endpoint returns them.
func GetAllConversationLogs(c *gin.Context) {
	var filter model.ConversationLogFilter
	if err := c.ShouldBindQuery(&filter); err != nil {
		common.ApiError(c, common.NewMessage("invalid conversation log filters"))
		return
	}
	pageInfo := common.GetPageQuery(c)
	logs, total, err := model.GetConversationLogs(filter, pageInfo.GetStartIdx(), pageInfo.GetPageSize())
	if err != nil {
		common.ApiError(c, err)
		return
	}
	pageInfo.SetTotal(int(total))
	pageInfo.SetItems(logs)
	common.ApiSuccess(c, pageInfo)
}

// GetConversationLogDetail serves one full record including payloads.
func GetConversationLogDetail(c *gin.Context) {
	id, _ := strconv.Atoi(c.Param("id"))
	if id <= 0 {
		common.ApiError(c, common.NewMessage("invalid conversation log id"))
		return
	}
	log, err := model.GetConversationLogById(id)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, log)
}

// GetConversationLogTrace returns the ordered turn sequence around one
// record so the console can render a full agent trace timeline.
func GetConversationLogTrace(c *gin.Context) {
	id, _ := strconv.Atoi(c.Query("id"))
	if id <= 0 {
		common.ApiError(c, common.NewMessage("invalid conversation log id"))
		return
	}
	turns, err := model.GetConversationTrace(id)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, turns)
}

// ManualCleanupConversationLogs triggers the retention cleanup immediately
// instead of waiting for the daily task.
func ManualCleanupConversationLogs(c *gin.Context) {
	deleted, err := service.RunConversationLogCleanup(c.Request.Context())
	if err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, gin.H{"deleted_count": deleted})
}
