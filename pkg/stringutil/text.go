// Package stringutil provides some string based helpers.
package stringutil

import (
	"crypto/rand"
	"html"
	"log/slog"
	"math/big"
	"strings"

	"github.com/microcosm-cc/bluemonday"
)

// StringChunkDelimited is used to split a multiline string into strings with a max size defined as chunkSize.
// A string of len > chunkSize will not be split.
func StringChunkDelimited(data string, chunkSize int, sep ...string) []string {
	if len(data) <= chunkSize {
		return []string{data}
	}

	var ( //nolint:prealloc
		results   []string
		curPieces []string
		curSize   int
		sepChar   = "\n"
	)

	if len(sep) > 0 {
		sepChar = sep[0]
	}

	rows := strings.Split(data, sepChar)
	for index, row := range rows {
		curLineSize := len(row) + len(sepChar) // account for \n
		if curSize+curLineSize >= chunkSize {
			results = append(results, strings.TrimSuffix(strings.Join(curPieces, sepChar), sepChar))
			curSize = 0
			curPieces = nil
		}

		curPieces = append(curPieces, row)
		curSize += curLineSize

		if index+1 == len(rows) {
			results = append(results, strings.TrimSuffix(strings.Join(curPieces, sepChar), sepChar))
		}
	}

	return results
}

func SanitizeUGC(body string) string {
	return bluemonday.UGCPolicy().Sanitize(body)
}

// SanitizeMarkdown cleans user markdown without breaking its syntax. The UGC
// policy treats its input as HTML and escapes text nodes, which turns a
// blockquote's ">" into "&gt;" and the quote renders as literal text. The tags
// the policy rejects are dropped before the remaining entities are unescaped,
// so disallowed markup still never reaches a renderer.
func SanitizeMarkdown(body string) string {
	return html.UnescapeString(SanitizeUGC(body))
}

func SecureRandomString(n int) string {
	const letters = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ-"

	ret := make([]byte, n)

	for currentChar := range n {
		num, err := rand.Int(rand.Reader, big.NewInt(int64(len(letters))))
		if err != nil {
			slog.Warn("failed to generate secure random string", "error", err)

			return ""
		}

		ret[currentChar] = letters[num.Int64()]
	}

	return string(ret)
}
