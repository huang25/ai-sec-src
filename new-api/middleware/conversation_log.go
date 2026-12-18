package middleware

import (
	"bytes"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/relaykit/types"
	"github.com/QuantumNous/new-api/service"

	"github.com/gin-gonic/gin"
)

// conversationCaptureLimit bounds how much of a streamed response is buffered
// for auditing, so a runaway stream cannot double the per-request memory.
const conversationCaptureLimit = 8 << 20 // 8MB

// conversationLogWriter copies everything written to the client into a
// bounded buffer while keeping the original gin.ResponseWriter behavior.
type conversationLogWriter struct {
	gin.ResponseWriter
	buf *bytes.Buffer
}

func (w *conversationLogWriter) Write(data []byte) (int, error) {
	if w.buf.Len() < conversationCaptureLimit {
		w.buf.Write(data)
	}
	return w.ResponseWriter.Write(data)
}

func (w *conversationLogWriter) WriteString(data string) (int, error) {
	if w.buf.Len() < conversationCaptureLimit {
		w.buf.WriteString(data)
	}
	return w.ResponseWriter.WriteString(data)
}

// ConversationLogCapture records the client request body and the egress
// response of a text-chat relay call into conversation_logs. It is mounted
// per-route so only chat-style endpoints pay the capture cost.
func ConversationLogCapture(relayFormat types.RelayFormat) gin.HandlerFunc {
	return func(c *gin.Context) {
		if !common.ConversationLogEnabled {
			c.Next()
			return
		}
		format := relayFormat
		if format == "" {
			// The /v1 group mounts this after authentication, before rate limiting
			// and channel selection. Only text-chat POST routes capture payloads.
			if c.Request.Method != "POST" {
				c.Next()
				return
			}
			switch c.FullPath() {
			case "/v1/chat/completions", "/v1/completions":
				format = types.RelayFormatOpenAI
			case "/v1/messages":
				format = types.RelayFormatClaude
			default:
				c.Next()
				return
			}
		}

		writer := &conversationLogWriter{ResponseWriter: c.Writer, buf: &bytes.Buffer{}}
		c.Writer = writer

		start := time.Now()
		c.Next()
		useTime := time.Since(start).Milliseconds()

		requestBody := captureConversationRequestBody(c)
		responseBody := service.MaybeGunzipResponse(writer.buf.Bytes())
		isStream := strings.HasPrefix(c.Writer.Header().Get("Content-Type"), "text/event-stream")
		statusCode := c.Writer.Status()

		entry := &model.ConversationLog{
			RequestId:      c.GetString(common.RequestIdKey),
			ConversationId: extractConversationId(c),
			UserId:         c.GetInt("id"),
			TokenId:        c.GetInt("token_id"),
			TokenName:      c.GetString("token_name"),
			ModelName:      extractModelFromRequest(requestBody),
			Ip:             c.ClientIP(),
			CreatedAt:      time.Now().Unix(),
			UseTime:        int(useTime),
			RelayFormat:    string(format),
			IsStream:       isStream,
			StatusCode:     statusCode,
			RequestBody:    truncateConversationBody(requestBody),
		}

		if isStream {
			if summary := service.ReassembleStreamResponse(format, responseBody); summary != nil {
				entry.FinishReason = summary.FinishReason
				if data, err := common.Marshal(summary); err == nil {
					entry.ResponseBody = truncateConversationBody(data)
				}
			}
		} else {
			entry.FinishReason = service.ExtractFinishReason(format, responseBody)
			entry.ResponseBody = truncateConversationBody(responseBody)
		}

		service.RecordConversationLog(entry)
	}
}

// captureConversationRequestBody snapshots the stored client payload before
// BodyStorageCleanup releases it. Must run synchronously after c.Next().
func captureConversationRequestBody(c *gin.Context) []byte {
	storage, err := common.GetBodyStorage(c)
	if err != nil {
		return nil
	}
	data, err := storage.Bytes()
	if err != nil {
		return nil
	}
	return data
}

// truncateConversationBody enforces the per-field byte limit without splitting
// a UTF-8 character, which would make PostgreSQL reject the entire log entry.
func truncateConversationBody(body []byte) string {
	limit := common.ConversationLogMaxBodyKB
	if limit <= 0 {
		limit = common.DefaultConversationLogMaxBodyKB
	}
	max := limit << 10
	if len(body) > max {
		for max > 0 && !utf8.RuneStart(body[max]) {
			max--
		}
		return string(body[:max])
	}
	return string(body)
}

// extractConversationId resolves the conversation id for audit records.
// The platform gateway injects X-Conversation-Id on relayed calls, while
// direct TeleAgent clients carry X-Session-Id for the same purpose; either
// is written as-is. When neither header is present the field stays empty and
// the consumer-side heuristic grouping (message-prefix chaining) applies.
func extractConversationId(c *gin.Context) string {
	if id := strings.TrimSpace(c.GetHeader("X-Conversation-Id")); id != "" {
		return id
	}
	return strings.TrimSpace(c.GetHeader("X-Session-Id"))
}

// extractModelFromRequest reads the model name straight from the client JSON
// so the middleware stays independent of relay context keys.
func extractModelFromRequest(body []byte) string {
	var payload map[string]any
	if err := common.Unmarshal(body, &payload); err != nil {
		return ""
	}
	if model, ok := payload["model"].(string); ok {
		return model
	}
	return ""
}
