package middleware

import (
	"strings"
	"testing"
	"unicode/utf8"

	"github.com/QuantumNous/new-api/common"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestTruncateConversationBodyPreservesUTF8(t *testing.T) {
	originalLimit := common.ConversationLogMaxBodyKB
	t.Cleanup(func() { common.ConversationLogMaxBodyKB = originalLimit })

	const defaultLimit = 1 << 20
	tests := []struct {
		name      string
		limitKB   int
		body      string
		want      string
		byteLimit int
	}{
		{name: "empty", limitKB: 1, byteLimit: 1024},
		{name: "short Chinese", limitKB: 1, body: "课程评测", want: "课程评测", byteLimit: 1024},
		{name: "ASCII overflow", limitKB: 1, body: strings.Repeat("a", 1025), want: strings.Repeat("a", 1024), byteLimit: 1024},
		{name: "exact byte limit", limitKB: 1, body: strings.Repeat("a", 1021) + "中", want: strings.Repeat("a", 1021) + "中", byteLimit: 1024},
		{name: "complete Chinese at boundary", limitKB: 1, body: strings.Repeat("a", 1021) + "中文", want: strings.Repeat("a", 1021) + "中", byteLimit: 1024},
		{name: "split two byte character", limitKB: 1, body: strings.Repeat("a", 1023) + "é", want: strings.Repeat("a", 1023), byteLimit: 1024},
		{name: "split Chinese after first byte", limitKB: 1, body: strings.Repeat("a", 1023) + "中", want: strings.Repeat("a", 1023), byteLimit: 1024},
		{name: "split Chinese after second byte", limitKB: 1, body: strings.Repeat("a", 1022) + "中", want: strings.Repeat("a", 1022), byteLimit: 1024},
		{name: "split emoji", limitKB: 1, body: strings.Repeat("a", 1021) + "😀", want: strings.Repeat("a", 1021), byteLimit: 1024},
		{name: "default limit long Chinese", body: strings.Repeat("中", 350000), want: strings.Repeat("中", defaultLimit/3), byteLimit: defaultLimit},
		{name: "configured one MiB limit", limitKB: 1024, body: strings.Repeat("中", 350000), want: strings.Repeat("中", defaultLimit/3), byteLimit: defaultLimit},
		{name: "negative limit uses default", limitKB: -1, body: strings.Repeat("a", defaultLimit+1), want: strings.Repeat("a", defaultLimit), byteLimit: defaultLimit},
		{name: "configured two MiB limit", limitKB: 2048, body: strings.Repeat("中", 700000), want: strings.Repeat("中", (2<<20)/3), byteLimit: 2 << 20},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			common.ConversationLogMaxBodyKB = tt.limitKB
			got := truncateConversationBody([]byte(tt.body))
			require.True(t, utf8.ValidString(got), "captured text must be valid UTF-8 for database storage")
			assert.Equal(t, tt.want, got)
			assert.LessOrEqual(t, len(got), tt.byteLimit)
		})
	}
}
