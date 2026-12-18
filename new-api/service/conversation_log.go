package service

import (
	"bytes"
	"compress/gzip"
	"context"
	"fmt"
	"io"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/relaykit/types"

	"github.com/bytedance/gopkg/util/gopool"
)

// ConversationSummary is the normalized, protocol-independent view of one
// model turn stored in conversation_logs.response_body for streamed relays.
// Non-streamed relays keep the raw upstream JSON instead.
type ConversationSummary struct {
	Content      string           `json:"content,omitempty"`
	Reasoning    string           `json:"reasoning,omitempty"`
	ToolCalls    []map[string]any `json:"tool_calls,omitempty"`
	FinishReason string           `json:"finish_reason,omitempty"`
	Usage        map[string]any   `json:"usage,omitempty"`
}

type streamToolCall struct {
	id        string
	name      string
	arguments strings.Builder
}

// ReassembleStreamResponse folds a captured SSE response body (what the
// gateway sent back to the client) into a ConversationSummary. The relay
// format is the egress protocol of the request, not the upstream channel.
func ReassembleStreamResponse(relayFormat types.RelayFormat, body []byte) *ConversationSummary {
	summary := &ConversationSummary{}
	toolsByIndex := map[int]*streamToolCall{}
	claudeTools := map[int]*streamToolCall{}

	for line := range strings.SplitSeq(string(body), "\n") {
		data, ok := strings.CutPrefix(line, "data:")
		if !ok {
			continue
		}
		data = strings.TrimSpace(data)
		if data == "" || data == "[DONE]" {
			continue
		}
		var event map[string]any
		if err := common.Unmarshal([]byte(data), &event); err != nil {
			continue
		}
		switch relayFormat {
		case types.RelayFormatOpenAI:
			reassembleOpenAIChatChunk(event, summary, toolsByIndex)
		case types.RelayFormatOpenAIResponses:
			reassembleResponsesEvent(event, summary)
		case types.RelayFormatClaude:
			reassembleClaudeEvent(event, summary, claudeTools)
		case types.RelayFormatGemini:
			reassembleGeminiChunk(event, summary)
		}
	}

	for _, tc := range sortedToolValues(toolsByIndex) {
		appendToolCall(summary, tc)
	}
	// Claude tool indices follow content-block order; emit in ascending index
	// order for a stable audit trail.
	for _, tc := range sortedToolValues(claudeTools) {
		appendToolCall(summary, tc)
	}
	return summary
}

func sortedToolValues(tools map[int]*streamToolCall) []*streamToolCall {
	indices := make([]int, 0, len(tools))
	for idx := range tools {
		indices = append(indices, idx)
	}
	slices.Sort(indices)
	ordered := make([]*streamToolCall, 0, len(tools))
	for _, idx := range indices {
		ordered = append(ordered, tools[idx])
	}
	return ordered
}

func appendToolCall(summary *ConversationSummary, tc *streamToolCall) {
	summary.ToolCalls = append(summary.ToolCalls, map[string]any{
		"id":        tc.id,
		"name":      tc.name,
		"arguments": tc.arguments.String(),
	})
}

// reassembleOpenAIChatChunk folds one chat.completions SSE chunk.
func reassembleOpenAIChatChunk(event map[string]any, summary *ConversationSummary, tools map[int]*streamToolCall) {
	if usage := asMap(event["usage"]); len(usage) > 0 {
		summary.Usage = usage
	}
	choices := asSlice(event["choices"])
	if len(choices) == 0 {
		return
	}
	choice := asMap(choices[0])
	delta := asMap(choice["delta"])
	if content := asString(delta["content"]); content != "" {
		summary.Content += content
	}
	if reasoning := asString(delta["reasoning_content"]); reasoning != "" {
		summary.Reasoning += reasoning
	}
	for _, raw := range asSlice(delta["tool_calls"]) {
		call := asMap(raw)
		index := asInt(call["index"])
		tc := tools[index]
		if tc == nil {
			tc = &streamToolCall{}
			tools[index] = tc
		}
		if id := asString(call["id"]); id != "" {
			tc.id = id
		}
		fn := asMap(call["function"])
		if name := asString(fn["name"]); name != "" {
			tc.name = name
		}
		tc.arguments.WriteString(asString(fn["arguments"]))
	}
	if finish := asString(choice["finish_reason"]); finish != "" {
		summary.FinishReason = finish
	}
}

// reassembleResponsesEvent folds one Responses API SSE event. Function calls
// are taken from response.output_item.done, which carries the complete
// arguments, so argument deltas can be ignored safely.
func reassembleResponsesEvent(event map[string]any, summary *ConversationSummary) {
	switch asString(event["type"]) {
	case "response.output_text.delta":
		summary.Content += asString(event["delta"])
	case "response.function_call_arguments.delta":
		// Completed items are captured via response.output_item.done below.
	case "response.output_item.done":
		item := asMap(event["item"])
		switch asString(item["type"]) {
		case "function_call":
			summary.ToolCalls = append(summary.ToolCalls, map[string]any{
				"id":        asString(item["call_id"]),
				"name":      asString(item["name"]),
				"arguments": asString(item["arguments"]),
			})
		case "message":
			for _, raw := range asSlice(item["content"]) {
				part := asMap(raw)
				if asString(part["type"]) == "output_text" {
					summary.Content += asString(part["text"])
				}
			}
		}
	case "response.completed":
		response := asMap(event["response"])
		summary.FinishReason = asString(response["status"])
		if usage := asMap(response["usage"]); len(usage) > 0 {
			summary.Usage = usage
		}
	case "response.failed", "response.incomplete":
		response := asMap(event["response"])
		summary.FinishReason = asString(response["status"])
	}
}

// reassembleClaudeEvent folds one Messages API SSE event.
func reassembleClaudeEvent(event map[string]any, summary *ConversationSummary, tools map[int]*streamToolCall) {
	switch asString(event["type"]) {
	case "content_block_start":
		block := asMap(event["content_block"])
		if asString(block["type"]) == "tool_use" {
			index := asInt(event["index"])
			tools[index] = &streamToolCall{
				id:   asString(block["id"]),
				name: asString(block["name"]),
			}
		}
	case "content_block_delta":
		delta := asMap(event["delta"])
		switch asString(delta["type"]) {
		case "text_delta":
			summary.Content += asString(delta["text"])
		case "thinking_delta":
			summary.Reasoning += asString(delta["thinking"])
		case "input_json_delta":
			if tc := tools[asInt(event["index"])]; tc != nil {
				tc.arguments.WriteString(asString(delta["partial_json"]))
			}
		}
	case "message_delta":
		summary.FinishReason = asString(asMap(event["delta"])["stop_reason"])
		if usage := asMap(event["usage"]); len(usage) > 0 {
			summary.Usage = usage
		}
	}
}

// reassembleGeminiChunk folds one streamGenerateContent SSE chunk.
func reassembleGeminiChunk(event map[string]any, summary *ConversationSummary) {
	candidates := asSlice(event["candidates"])
	if len(candidates) == 0 {
		return
	}
	candidate := asMap(candidates[0])
	for _, raw := range asSlice(asMap(candidate["content"])["parts"]) {
		part := asMap(raw)
		if text := asString(part["text"]); text != "" {
			summary.Content += text
		}
		if fn := asMap(part["functionCall"]); len(fn) > 0 {
			args := ""
			if data, err := common.Marshal(fn["args"]); err == nil {
				args = string(data)
			}
			summary.ToolCalls = append(summary.ToolCalls, map[string]any{
				"name":      asString(fn["name"]),
				"arguments": args,
			})
		}
	}
	if finish := asString(candidate["finishReason"]); finish != "" {
		summary.FinishReason = finish
	}
	if usage := asMap(event["usageMetadata"]); len(usage) > 0 {
		summary.Usage = usage
	}
}

// ExtractFinishReason performs a best-effort finish-reason extraction from a
// non-streamed upstream JSON response so the list view can filter tool calls.
func ExtractFinishReason(relayFormat types.RelayFormat, body []byte) string {
	var payload map[string]any
	if err := common.Unmarshal(body, &payload); err != nil {
		return ""
	}
	switch relayFormat {
	case types.RelayFormatOpenAI:
		choices := asSlice(payload["choices"])
		if len(choices) > 0 {
			return asString(asMap(choices[0])["finish_reason"])
		}
	case types.RelayFormatOpenAIResponses:
		return asString(payload["status"])
	case types.RelayFormatClaude:
		return asString(payload["stop_reason"])
	case types.RelayFormatGemini:
		candidates := asSlice(payload["candidates"])
		if len(candidates) > 0 {
			return asString(asMap(candidates[0])["finishReason"])
		}
	}
	return ""
}

func asMap(v any) map[string]any {
	m, _ := v.(map[string]any)
	return m
}

func asSlice(v any) []any {
	s, _ := v.([]any)
	return s
}

func asString(v any) string {
	s, _ := v.(string)
	return s
}

func asInt(v any) int {
	switch n := v.(type) {
	case float64:
		return int(n)
	case int:
		return n
	}
	return 0
}

// RecordConversationLog persists the entry off the request path. Failures are
// logged but never break relay traffic.
func RecordConversationLog(entry *model.ConversationLog) {
	if entry == nil {
		return
	}
	gopool.Go(func() {
		if err := model.CreateConversationLog(entry); err != nil {
			common.SysError(fmt.Sprintf("failed to record conversation log: request_id=%s user_id=%d token_id=%d: %v",
				entry.RequestId, entry.UserId, entry.TokenId, err))
		}
	})
}

// ConversationLogRetentionCutoff returns the unix-second boundary below
// which records are expired, or 0 when retention is disabled.
func ConversationLogRetentionCutoff(now int64) int64 {
	days := common.ConversationLogRetentionDays
	if days <= 0 {
		return 0
	}
	return now - int64(days)*86400
}

// RunConversationLogCleanup deletes every expired record in batches.
func RunConversationLogCleanup(ctx context.Context) (int64, error) {
	cutoff := ConversationLogRetentionCutoff(time.Now().Unix())
	if cutoff == 0 {
		return 0, nil
	}
	return model.CleanupExpiredConversationLogs(ctx, cutoff)
}

// StartConversationLogCleanupTask purges expired records once a day.
func StartConversationLogCleanupTask() {
	gopool.Go(func() {
		ticker := time.NewTicker(24 * time.Hour)
		defer ticker.Stop()
		for range ticker.C {
			ctx, cancel := context.WithTimeout(context.Background(), 10*time.Minute)
			deleted, err := RunConversationLogCleanup(ctx)
			cancel()
			if err != nil {
				common.SysError("conversation log cleanup failed: " + err.Error())
				continue
			}
			if deleted > 0 {
				common.SysLog("conversation log cleanup removed " + strconv.FormatInt(deleted, 10) + " records")
			}
		}
	})
}

// MaybeGunzipResponse transparently decodes a captured response body when the
// upstream compressed it. Go's transport usually strips the encoding, but
// adaptors that forward verbatim headers can let gzip through.
func MaybeGunzipResponse(body []byte) []byte {
	if len(body) < 2 || body[0] != 0x1f || body[1] != 0x8b {
		return body
	}
	reader, err := gzip.NewReader(bytes.NewReader(body))
	if err != nil {
		return body
	}
	defer reader.Close()
	decoded, err := io.ReadAll(reader)
	if err != nil {
		return body
	}
	return decoded
}
