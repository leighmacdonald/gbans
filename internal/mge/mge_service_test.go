//nolint:testpackage // Exercise the unexported filter helper.
package mge

import (
	"testing"

	"github.com/stretchr/testify/require"
)

func TestSteamIDFilter(t *testing.T) {
	t.Parallel()

	// An unset steam id must stay empty so the repository does not filter on 0.
	require.Empty(t, steamIDFilter(0))
	require.Empty(t, steamIDFilter(-1))
	require.Equal(t, "76561198084134028", steamIDFilter(76561198084134028))
}
