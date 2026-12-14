package stringutil_test

import (
	"testing"

	"github.com/leighmacdonald/gbans/pkg/stringutil"
	"github.com/stretchr/testify/require"
)

func TestStringChunkDelimited(t *testing.T) {
	s := `aaaaaaaaaa
bbbbbbbbbb
cccccccccc
dddddddddd
`
	v := stringutil.StringChunkDelimited(s, 30, "\n")
	require.Len(t, v, 2)
}

func TestSanitizeMarkdown(t *testing.T) {
	quote := "> **dreamki** wrote ([#246](/forums/thread/105#246)):\n> hello\n\n"
	require.Equal(t, quote, stringutil.SanitizeMarkdown(quote), "markdown syntax must survive sanitizing")

	require.NotContains(t, stringutil.SanitizeMarkdown("<script>alert(1)</script>"), "<script>")
	require.Equal(t, "a < b and c > d", stringutil.SanitizeMarkdown("a < b and c > d"))
}
