//nolint:testpackage // Exercise the unexported service wiring for active users.
package forum

import (
	"context"
	"errors"
	"strings"
	"testing"

	"github.com/leighmacdonald/gbans/internal/domain/person"
	rolesv1 "github.com/leighmacdonald/gbans/internal/roles/v1"
	"github.com/leighmacdonald/steamid/v4/steamid"
	"github.com/stretchr/testify/require"
	"google.golang.org/protobuf/types/known/emptypb"
)

// principal mimics the authenticated principal the tracker receives, which only
// carries the steam id: GetName falls back to the id and the avatar is empty.
type principal struct {
	sid steamid.SteamID
}

func (p principal) GetName() string                      { return p.sid.String() }
func (p principal) GetAvatar() person.Avatar             { return "" }
func (p principal) GetSteamID() steamid.SteamID          { return p.sid }
func (p principal) GetPermissions() []rolesv1.Permission { return nil }
func (p principal) Path() string                         { return "/profile/" + p.sid.String() }

type stubPersons struct {
	profiles map[steamid.SteamID]person.Core
}

func (s stubPersons) GetOrCreatePersonBySteamID(_ context.Context, sid steamid.SteamID) (person.Core, error) {
	profile, ok := s.profiles[sid]
	if !ok {
		return person.Core{}, errStubMissingProfile
	}

	return profile, nil
}

func (s stubPersons) EnsurePerson(context.Context, steamid.SteamID) error { return nil }

var errStubMissingProfile = errors.New("missing profile")

func TestActiveUsersUsesStoredProfile(t *testing.T) {
	t.Parallel()

	sid := steamid.New(76561198044052046)
	service := Service{forums: Forums{
		tracker: NewTracker(),
		persons: stubPersons{profiles: map[steamid.SteamID]person.Core{
			sid: {SteamID: sid, Name: "Kaiga", Avatarhash: "abchash"},
		}},
	}}
	service.forums.Touch(principal{sid: sid})

	resp, err := service.ActiveUsers(t.Context(), &emptypb.Empty{})
	require.NoError(t, err)
	require.Len(t, resp.GetUserActivity(), 1)

	user := resp.GetUserActivity()[0]
	require.Equal(t, sid.Int64(), user.GetSteamId())
	require.Equal(t, "Kaiga", user.GetPersonaName())
	require.Equal(t, "abchash", user.GetAvatarHash())
	require.NotNil(t, user.GetCreatedOn())
}

func TestActiveUsersSkipsUnknownProfiles(t *testing.T) {
	t.Parallel()

	service := Service{forums: Forums{tracker: NewTracker(), persons: stubPersons{}}}
	service.forums.Touch(principal{sid: steamid.New(76561198044052046)})

	resp, err := service.ActiveUsers(t.Context(), &emptypb.Empty{})
	require.NoError(t, err)
	require.Empty(t, resp.GetUserActivity())
}

func TestVisibleUserThreadsDropsForbiddenAndStopsAtLimit(t *testing.T) {
	t.Parallel()

	activities := []UserThreadActivity{
		{ForumThreadID: 1, RequiredPermission: rolesv1.Permission_PERMISSION_FORUM_READ},
		{ForumThreadID: 2, RequiredPermission: rolesv1.Permission_PERMISSION_FORUM_EDIT},
		{ForumThreadID: 3, RequiredPermission: rolesv1.Permission_PERMISSION_FORUM_READ},
		{ForumThreadID: 4, RequiredPermission: rolesv1.Permission_PERMISSION_UNSPECIFIED},
		{ForumThreadID: 5, RequiredPermission: rolesv1.Permission_PERMISSION_FORUM_EDIT},
		{ForumThreadID: 6, RequiredPermission: rolesv1.Permission_PERMISSION_FORUM_READ},
	}
	canRead := func(required rolesv1.Permission) bool {
		return required != rolesv1.Permission_PERMISSION_FORUM_EDIT
	}

	visible := visibleUserThreads(activities, canRead, 3)
	require.Len(t, visible, 3)

	for idx, expectedID := range []int32{1, 3, 4} {
		require.Equal(t, expectedID, visible[idx].ForumThreadID)
	}
}

func TestForumExcerptFlattensMarkdown(t *testing.T) {
	t.Parallel()

	require.Equal(t, "hello there", forumExcerpt("> **hello**\n\nthere"))
	require.Len(t, []rune(forumExcerpt(strings.Repeat("a", 500))), 161) // 160 chars + ellipsis
	require.Equal(t, "short", forumExcerpt("  short  "))
	require.Equal(t, "Failed to authenticate", forumExcerpt("```\nFailed to authenticate\n```"))
	require.Equal(t, "see the clip", forumExcerpt("see the [clip](https://example.com/x.mp4)"))
}
