package rpc_test

import (
	"context"
	"net/http"
	"net/http/httptest"
	"testing"

	"connectrpc.com/connect"
	"github.com/leighmacdonald/gbans/internal/domain/person"
	rolesv1 "github.com/leighmacdonald/gbans/internal/roles/v1"
	"github.com/leighmacdonald/gbans/internal/rpc"
	"github.com/leighmacdonald/steamid/v4/steamid"
	"github.com/stretchr/testify/require"
)

type testUser struct {
	sid steamid.SteamID
}

func (u testUser) GetName() string                      { return "Tester" }
func (u testUser) GetAvatar() person.Avatar             { return "abc" }
func (u testUser) GetSteamID() steamid.SteamID          { return u.sid }
func (u testUser) GetPermissions() []rolesv1.Permission { return nil }
func (u testUser) Path() string                         { return "/profile/" + u.sid.String() }

func authenticatedRequest(t *testing.T, mw *rpc.Middleware, user testUser, procedure string) *http.Request {
	t.Helper()

	token, fingerprint, errToken := mw.MakeUserToken(user)
	require.NoError(t, errToken)

	req := httptest.NewRequestWithContext(context.Background(), http.MethodPost,
		"https://example.com/"+procedure, nil)
	req.AddCookie(&http.Cookie{
		Name: rpc.JWTCookieName, Value: token, Secure: true, HttpOnly: true, SameSite: http.SameSiteStrictMode,
	})
	req.AddCookie(&http.Cookie{
		Name: rpc.FingerprintCookieName, Value: fingerprint, Secure: true, HttpOnly: true, SameSite: http.SameSiteStrictMode,
	})

	return req
}

// A logged in user that lacks the required permission must be reported as
// permission denied, not as unauthenticated: clients treat the latter as an
// expired session and ask the user to log in again.
func TestAuthenticateDeniedPermissionIsNotUnauthenticated(t *testing.T) {
	t.Parallel()

	const procedure = "forum.v1.ForumService/ThreadEdit"

	resolver := fakeRoleResolver{perms: []rolesv1.Permission{
		rolesv1.Permission_PERMISSION_FORUM_READ,
		rolesv1.Permission_PERMISSION_FORUM_WRITE,
	}}
	mw := rpc.NewMiddleware("Test", "secret", resolver)
	mw.UserRoute("/"+procedure, rpc.NewRoleAuth(resolver).WithOneOf(rolesv1.Permission_PERMISSION_FORUM_EDIT))

	req := authenticatedRequest(t, mw, testUser{sid: steamid.New(76561198000123456)}, procedure)

	_, errAuth := mw.Authenticate(context.Background(), req)
	require.Error(t, errAuth)
	require.Equal(t, connect.CodePermissionDenied, connect.CodeOf(errAuth))
}

func TestAuthenticateAllowedPermissionSucceeds(t *testing.T) {
	t.Parallel()

	const procedure = "forum.v1.ForumService/ThreadReplyCreate"

	resolver := fakeRoleResolver{perms: []rolesv1.Permission{rolesv1.Permission_PERMISSION_FORUM_WRITE}}
	mw := rpc.NewMiddleware("Test", "secret", resolver)
	mw.UserRoute("/"+procedure, rpc.NewRoleAuth(resolver).WithOneOf(rolesv1.Permission_PERMISSION_FORUM_WRITE))

	req := authenticatedRequest(t, mw, testUser{sid: steamid.New(76561198000123457)}, procedure)

	info, errAuth := mw.Authenticate(context.Background(), req)
	require.NoError(t, errAuth)

	user, ok := info.(rpc.UserInfo)
	require.True(t, ok)
	sid := user.GetSteamID()
	require.Equal(t, int64(76561198000123457), sid.Int64())
}
