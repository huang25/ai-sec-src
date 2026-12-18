package service

import (
	"bytes"
	"compress/gzip"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/relaykit/types"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestReassembleOpenAIChatStreamWithToolCalls(t *testing.T) {
	body := []byte(`data: {"choices":[{"index":0,"delta":{"role":"assistant","content":"He"}}]}` + "\n" +
		`data: {"choices":[{"index":0,"delta":{"content":"llo"}}]}` + "\n" +
		`data: {"choices":[{"index":0,"delta":{"tool_calls":[{"index":0,"id":"call_1","function":{"name":"get_weather","arguments":""}}]}}]}` + "\n" +
		`data: {"choices":[{"index":0,"delta":{"tool_calls":[{"index":0,"function":{"arguments":"{\"city\":\"Beijing\"}"}}]}}]}` + "\n" +
		`data: {"choices":[{"index":0,"delta":{},"finish_reason":"tool_calls"}],"usage":{"prompt_tokens":10}}` + "\n" +
		"data: [DONE]\n")

	summary := ReassembleStreamResponse(types.RelayFormatOpenAI, body)
	require.NotNil(t, summary)
	assert.Equal(t, "Hello", summary.Content)
	require.Len(t, summary.ToolCalls, 1)
	assert.Equal(t, "call_1", summary.ToolCalls[0]["id"])
	assert.Equal(t, "get_weather", summary.ToolCalls[0]["name"])
	assert.Equal(t, `{"city":"Beijing"}`, summary.ToolCalls[0]["arguments"])
	assert.Equal(t, "tool_calls", summary.FinishReason)
	assert.EqualValues(t, 10, summary.Usage["prompt_tokens"])
}

func TestReassembleClaudeStreamAggregatesTextAndToolUse(t *testing.T) {
	body := []byte(`data: {"type":"content_block_start","index":0,"content_block":{"type":"tool_use","id":"toolu_1","name":"search"}}` + "\n" +
		`data: {"type":"content_block_delta","index":0,"delta":{"type":"input_json_delta","partial_json":"{\"q\":"}}` + "\n" +
		`data: {"type":"content_block_delta","index":0,"delta":{"type":"input_json_delta","partial_json":"1}"}}` + "\n" +
		`data: {"type":"content_block_delta","index":1,"delta":{"type":"text_delta","text":"Final answer"}}` + "\n" +
		`data: {"type":"message_delta","delta":{"stop_reason":"tool_use"},"usage":{"output_tokens":7}}` + "\n")

	summary := ReassembleStreamResponse(types.RelayFormatClaude, body)
	require.NotNil(t, summary)
	assert.Equal(t, "Final answer", summary.Content)
	require.Len(t, summary.ToolCalls, 1)
	assert.Equal(t, "toolu_1", summary.ToolCalls[0]["id"])
	assert.Equal(t, "search", summary.ToolCalls[0]["name"])
	assert.Equal(t, `{"q":1}`, summary.ToolCalls[0]["arguments"])
	assert.Equal(t, "tool_use", summary.FinishReason)
}

func TestReassembleResponsesStreamCapturesFunctionCallAndStatus(t *testing.T) {
	body := []byte(`data: {"type":"response.output_text.delta","delta":"Hi"}` + "\n" +
		`data: {"type":"response.output_item.done","item":{"type":"function_call","call_id":"call_9","name":"get_time","arguments":"{}"}}` + "\n" +
		`data: {"type":"response.completed","response":{"status":"completed","usage":{"total_tokens":3}}}` + "\n")

	summary := ReassembleStreamResponse(types.RelayFormatOpenAIResponses, body)
	require.NotNil(t, summary)
	assert.Equal(t, "Hi", summary.Content)
	require.Len(t, summary.ToolCalls, 1)
	assert.Equal(t, "call_9", summary.ToolCalls[0]["id"])
	assert.Equal(t, "get_time", summary.ToolCalls[0]["name"])
	assert.Equal(t, "completed", summary.FinishReason)
	assert.EqualValues(t, 3, summary.Usage["total_tokens"])
}

func TestReassembleGeminiStreamAggregatesPartsAndFunctionCalls(t *testing.T) {
	body := []byte(`data: {"candidates":[{"content":{"parts":[{"text":"你好"}]}}]}` + "\n" +
		`data: {"candidates":[{"content":{"parts":[{"functionCall":{"name":"lookup","args":{"city":"BJ"}}}]},"finishReason":"STOP"}],"usageMetadata":{"totalTokenCount":9}}` + "\n")

	summary := ReassembleStreamResponse(types.RelayFormatGemini, body)
	require.NotNil(t, summary)
	assert.Equal(t, "你好", summary.Content)
	require.Len(t, summary.ToolCalls, 1)
	assert.Equal(t, "lookup", summary.ToolCalls[0]["name"])
	assert.Equal(t, `{"city":"BJ"}`, summary.ToolCalls[0]["arguments"])
	assert.Equal(t, "STOP", summary.FinishReason)
}

func TestReassembleStreamIgnoresMalformedAndNonDataLines(t *testing.T) {
	body := []byte(": keep-alive\n\n" +
		"event: message\n" +
		"data: not-json\n" +
		"data: {\"choices\":[]}\n")

	summary := ReassembleStreamResponse(types.RelayFormatOpenAI, body)
	require.NotNil(t, summary)
	assert.Empty(t, summary.Content)
	assert.Empty(t, summary.ToolCalls)
}

func TestExtractFinishReasonAcrossProtocols(t *testing.T) {
	tests := []struct {
		name        string
		format      types.RelayFormat
		body        string
		wantReason  string
	}{
		{"openai stop", types.RelayFormatOpenAI, `{"choices":[{"finish_reason":"stop"}]}`, "stop"},
		{"claude end_turn", types.RelayFormatClaude, `{"stop_reason":"end_turn"}`, "end_turn"},
		{"responses status", types.RelayFormatOpenAIResponses, `{"status":"completed"}`, "completed"},
		{"gemini finishReason", types.RelayFormatGemini, `{"candidates":[{"finishReason":"STOP"}]}`, "STOP"},
		{"invalid json", types.RelayFormatOpenAI, `{`, ""},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			assert.Equal(t, test.wantReason, ExtractFinishReason(test.format, []byte(test.body)))
		})
	}
}

func TestMaybeGunzipResponseDecodesOnlyGzipPayloads(t *testing.T) {
	var compressed bytes.Buffer
	writer := gzip.NewWriter(&compressed)
	_, err := writer.Write([]byte(`{"choices":[]}`))
	require.NoError(t, err)
	require.NoError(t, writer.Close())

	decoded := MaybeGunzipResponse(compressed.Bytes())
	assert.Equal(t, `{"choices":[]}`, string(decoded))

	plain := []byte(`{"plain":true}`)
	assert.Equal(t, plain, MaybeGunzipResponse(plain))
}

func TestConversationLogRetentionCutoff(t *testing.T) {
	previous := common.ConversationLogRetentionDays
	t.Cleanup(func() { common.ConversationLogRetentionDays = previous })

	common.ConversationLogRetentionDays = 0
	assert.EqualValues(t, 0, ConversationLogRetentionCutoff(1000))

	common.ConversationLogRetentionDays = 1
	assert.EqualValues(t, 1000-86400, ConversationLogRetentionCutoff(1000))
}
