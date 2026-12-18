package model

import (
	"context"
	"os"
	"testing"

	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/driver/postgres"
	"gorm.io/gorm"
	"gorm.io/gorm/schema"
)

// setupConversationLogTest swaps the global DB for a fresh dialect-local
// database with a test table prefix, so the real conversation_logs table is
// never touched. The PostgreSQL dialect runs only when TEST_POSTGRES_DSN is
// configured; MySQL keeps the same contract via TEST_MYSQL_DSN coverage in the
// shared migration matrix.
func setupConversationLogTest(t *testing.T, dsn string, usePostgres bool) {
	t.Helper()
	originalDB := DB
	t.Cleanup(func() { DB = originalDB })

	config := &gorm.Config{NamingStrategy: schema.NamingStrategy{TablePrefix: "convlog_test_"}}
	var err error
	if usePostgres {
		DB, err = gorm.Open(postgres.Open(dsn), config)
	} else {
		DB, err = gorm.Open(sqlite.Open(":memory:"), config)
	}
	require.NoError(t, err)
	require.NoError(t, DB.AutoMigrate(&ConversationLog{}))
}

func seedConversationLogs(t *testing.T) {
	t.Helper()
	rows := []*ConversationLog{
		{RequestId: "req-a", ConversationId: "conv-1", UserId: 1, TokenId: 11, TokenName: "agent", ModelName: "gpt-4o", CreatedAt: 1000, RequestBody: "req-a-body", ResponseBody: "resp-a"},
		{RequestId: "req-b", ConversationId: "conv-1", UserId: 1, TokenId: 11, TokenName: "agent", ModelName: "gpt-4o", CreatedAt: 1010, RequestBody: "req-b-body", ResponseBody: "resp-b"},
		{RequestId: "req-c", ConversationId: "", UserId: 2, TokenId: 22, TokenName: "other", ModelName: "claude-3", CreatedAt: 5000, RequestBody: "req-c-body", ResponseBody: "resp-c"},
		{RequestId: "req-old", ConversationId: "", UserId: 1, TokenId: 11, TokenName: "agent", ModelName: "gpt-4o", CreatedAt: 100, RequestBody: "old", ResponseBody: "old"},
	}
	for _, row := range rows {
		require.NoError(t, CreateConversationLog(row))
	}
}

func exerciseConversationLogModel(t *testing.T) {
	seedConversationLogs(t)

	logs, total, err := GetConversationLogs(ConversationLogFilter{ConversationId: "conv-1"}, 0, 10)
	require.NoError(t, err)
	require.EqualValues(t, 2, total)
	require.Len(t, logs, 2)
	// The list view must not carry the payload columns.
	for _, row := range logs {
		assert.Empty(t, row.RequestBody)
		assert.Empty(t, row.ResponseBody)
	}

	logs, total, err = GetConversationLogs(ConversationLogFilter{RequestId: "req-c"}, 0, 10)
	require.NoError(t, err)
	require.EqualValues(t, 1, total)
	assert.Equal(t, "claude-3", logs[0].ModelName)

	detail, err := GetConversationLogById(logs[0].Id)
	require.NoError(t, err)
	require.NotNil(t, detail)
	assert.Equal(t, "req-c-body", detail.RequestBody)
	assert.Equal(t, "resp-c", detail.ResponseBody)

	// Explicit conversation id groups exactly the matching turns.
	trace, err := GetConversationTrace(logs[0].Id)
	require.NoError(t, err)
	require.Len(t, trace, 1)
	assert.Equal(t, "req-c", trace[0].RequestId)

	first, err := GetConversationLogById(1)
	require.NoError(t, err)
	require.NotNil(t, first)
	trace, err = GetConversationTrace(first.Id)
	require.NoError(t, err)
	require.Len(t, trace, 2)
	assert.Equal(t, "req-a", trace[0].RequestId)
	assert.Equal(t, "req-b", trace[1].RequestId)

	// Retention cleanup removes only expired records.
	ctx := context.Background()
	remaining, err := CountOldConversationLogs(ctx, 1000)
	require.NoError(t, err)
	require.EqualValues(t, 1, remaining)

	deleted, err := CleanupExpiredConversationLogs(ctx, 1000)
	require.NoError(t, err)
	assert.EqualValues(t, 1, deleted)

	remaining, err = CountOldConversationLogs(ctx, 1000)
	require.NoError(t, err)
	assert.EqualValues(t, 0, remaining)

	_, total, err = GetConversationLogs(ConversationLogFilter{}, 0, 10)
	require.NoError(t, err)
	assert.EqualValues(t, 3, total)
}

func TestConversationLogModelOnSQLite(t *testing.T) {
	setupConversationLogTest(t, "", false)
	exerciseConversationLogModel(t)
}

func TestConversationLogModelOnPostgres(t *testing.T) {
	dsn := os.Getenv("TEST_POSTGRES_DSN")
	if dsn == "" {
		t.Skip("TEST_POSTGRES_DSN is not configured")
	}
	setupConversationLogTest(t, dsn, true)
	exerciseConversationLogModel(t)
}
