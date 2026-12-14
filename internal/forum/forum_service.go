package forum

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"strconv"
	"time"

	"connectrpc.com/connect"
	"github.com/leighmacdonald/gbans/internal/database"
	v1 "github.com/leighmacdonald/gbans/internal/forum/v1"
	"github.com/leighmacdonald/gbans/internal/forum/v1/forumv1connect"
	"github.com/leighmacdonald/gbans/internal/opengraph"
	rolesv1 "github.com/leighmacdonald/gbans/internal/roles/v1"
	"github.com/leighmacdonald/gbans/internal/rpc"
	"github.com/leighmacdonald/gbans/pkg/stringutil"
	"github.com/leighmacdonald/steamid/v4/steamid"
	"google.golang.org/protobuf/types/known/emptypb"
	"google.golang.org/protobuf/types/known/timestamppb"
)

type Service struct {
	// forumv1connect.UnimplementedForumServiceHandler

	forums    Forums
	openGraph *opengraph.Repository
	roleAuth  *rpc.RoleAuth
}

func NewService(forums Forums, openGraph *opengraph.Repository, roleAuth *rpc.RoleAuth, authMiddleware *rpc.Middleware, option ...connect.HandlerOption) rpc.Service {
	svc := Service{forums: forums, openGraph: openGraph, roleAuth: roleAuth}

	pattern, handler := forumv1connect.NewForumServiceHandler(svc, option...)

	openGraph.Register("/forums", func(context.Context, *http.Request, map[string]string) (opengraph.Tags, error) {
		return opengraph.Tags{Title: "Forums", Description: "Community discussion forums."}, nil
	})
	openGraph.Register("/forums/{forum_id}", svc.openGraphForum)
	openGraph.Register("/forums/thread/{forum_thread_id}", svc.openGraphThread)

	authMiddleware.PublicRoute(forumv1connect.ForumServiceActiveUsersProcedure)
	authMiddleware.PublicRoute(forumv1connect.ForumServiceOverviewProcedure)
	authMiddleware.PublicRoute(forumv1connect.ForumServiceRecentMessagesProcedure)
	authMiddleware.UserRoute(forumv1connect.ForumServiceUserRecentThreadsProcedure,
		roleAuth.WithOneOf(rolesv1.Permission_PERMISSION_FORUM_READ))
	authMiddleware.PublicRoute(forumv1connect.ForumServiceThreadsProcedure)
	authMiddleware.UserRoute(forumv1connect.ForumServiceThreadProcedure, roleAuth.WithOneOf(rolesv1.Permission_PERMISSION_FORUM_READ))
	authMiddleware.UserRoute(forumv1connect.ForumServiceThreadDeleteProcedure, roleAuth.WithOneOf(rolesv1.Permission_PERMISSION_FORUM_EDIT))
	authMiddleware.UserRoute(forumv1connect.ForumServiceForumProcedure, roleAuth.WithOneOf(rolesv1.Permission_PERMISSION_FORUM_READ))
	authMiddleware.UserRoute(forumv1connect.ForumServiceThreadMessagesProcedure, roleAuth.WithOneOf(rolesv1.Permission_PERMISSION_FORUM_READ))
	authMiddleware.UserRoute(forumv1connect.ForumServiceThreadCreateProcedure, roleAuth.WithOneOf(rolesv1.Permission_PERMISSION_FORUM_WRITE))
	authMiddleware.UserRoute(forumv1connect.ForumServiceThreadEditProcedure, roleAuth.WithOneOf(rolesv1.Permission_PERMISSION_FORUM_EDIT))
	authMiddleware.UserRoute(forumv1connect.ForumServiceThreadReplyCreateProcedure, roleAuth.WithOneOf(rolesv1.Permission_PERMISSION_FORUM_WRITE))
	authMiddleware.UserRoute(forumv1connect.ForumServiceThreadReplyEditProcedure, roleAuth.WithOneOf(rolesv1.Permission_PERMISSION_FORUM_WRITE))
	authMiddleware.UserRoute(forumv1connect.ForumServiceThreadMessageDeleteProcedure, roleAuth.WithOneOf(rolesv1.Permission_PERMISSION_FORUM_WRITE))
	authMiddleware.UserRoute(forumv1connect.ForumServiceCategoryCreateProcedure, roleAuth.WithOneOf(rolesv1.Permission_PERMISSION_FORUM_EDIT))
	authMiddleware.UserRoute(forumv1connect.ForumServiceCategoryEditProcedure, roleAuth.WithOneOf(rolesv1.Permission_PERMISSION_FORUM_EDIT))
	authMiddleware.UserRoute(forumv1connect.ForumServiceCategoryProcedure, roleAuth.WithOneOf(rolesv1.Permission_PERMISSION_FORUM_EDIT))
	authMiddleware.UserRoute(forumv1connect.ForumServiceForumCreateProcedure, roleAuth.WithOneOf(rolesv1.Permission_PERMISSION_FORUM_EDIT))
	authMiddleware.UserRoute(forumv1connect.ForumServiceForumEditProcedure, roleAuth.WithOneOf(rolesv1.Permission_PERMISSION_FORUM_EDIT))

	return rpc.Service{Pattern: pattern, Handler: handler}
}

// canAccess reports whether the user can view content gated behind the given
// required permission. An UNSPECIFIED permission means the content is public.
func (s Service) canAccess(ctx context.Context, user *rpc.UserInfo, required rolesv1.Permission) bool {
	if required == rolesv1.Permission_PERMISSION_UNSPECIFIED {
		return true
	}

	return s.roleAuth.HasPermission(ctx, *user, required)
}

func (s Service) ActiveUsers(ctx context.Context, _ *emptypb.Empty) (*v1.ActiveUsersResponse, error) {
	current := s.forums.Current()
	resp := v1.ActiveUsersResponse{UserActivity: make([]*v1.UserActivity, 0, len(current))}

	for _, act := range current {
		sid := act.Person.GetSteamID()
		if !sid.Valid() {
			continue
		}

		// The tracker only stores the authenticated principal, whose name is usually
		// unset, so read the stored profile to show the current name and avatar.
		profile, errPerson := s.forums.persons.GetOrCreatePersonBySteamID(ctx, sid)
		if errPerson != nil {
			slog.Warn("Failed to load profile for active user",
				slog.String("steam_id", sid.String()), slog.String("error", errPerson.Error()))

			continue
		}

		avatarHash := string(profile.GetAvatar())
		resp.UserActivity = append(resp.UserActivity, &v1.UserActivity{
			SteamId:     new(profile.SteamID.Int64()),
			PersonaName: new(profile.GetName()),
			AvatarHash:  new(avatarHash),
			CreatedOn:   timestamppb.New(act.LastActivity),
		})
	}

	return &resp, nil
}

func (s Service) Overview(ctx context.Context, _ *emptypb.Empty) (*v1.OverviewResponse, error) {
	user := rpc.UserInfoFromCtx(ctx)
	s.forums.Touch(user)

	categories, errCats := s.forums.Categories(ctx)
	if errCats != nil {
		return nil, connect.NewError(connect.CodeInternal, rpc.ErrInternal)
	}

	currentForums, errForums := s.forums.Forums(ctx)
	if errForums != nil {
		return nil, connect.NewError(connect.CodeInternal, rpc.ErrInternal)
	}

	for index := range categories {
		for _, forum := range currentForums {
			if !s.canAccess(ctx, user, forum.RequiredPermission) {
				continue
			}

			if categories[index].ForumCategoryID == forum.ForumCategoryID {
				categories[index].Forums = append(categories[index].Forums, forum)
			}
		}

		if categories[index].Forums == nil {
			categories[index].Forums = []Forum{}
		}
	}

	resp := v1.OverviewResponse{Categories: make([]*v1.Category, len(categories))}
	for index, cat := range categories {
		resp.Categories[index] = toCategory(cat)
	}

	return &resp, nil
}

func (s Service) RecentMessages(ctx context.Context, _ *emptypb.Empty) (*v1.RecentMessagesResponse, error) {
	user := rpc.UserInfoFromCtx(ctx)
	messages, errThreads := s.forums.RecentActivity(ctx, 5)
	if errThreads != nil {
		return nil, connect.NewError(connect.CodeInternal, rpc.ErrInternal)
	}

	visible := make([]Message, 0, len(messages))
	for _, msg := range messages {
		if s.canAccess(ctx, user, msg.RequiredPermission) {
			visible = append(visible, msg)
		}
	}

	resp := v1.RecentMessagesResponse{Messages: make([]*v1.Message, len(visible))}
	for idx, msg := range visible {
		resp.Messages[idx] = toMessage(msg)
	}

	return &resp, nil
}

// userRecentThreadLimit is how many threads the profile page shows. The query
// over-fetches because threads in forums the viewer cannot read are dropped
// afterwards.
const userRecentThreadLimit = 5

func (s Service) UserRecentThreads(ctx context.Context, req *v1.UserRecentThreadsRequest) (*v1.UserRecentThreadsResponse, error) {
	user := rpc.UserInfoFromCtx(ctx)
	s.forums.Touch(user)

	sourceID := steamid.New(req.GetSteamId())
	activities, errActivities := s.forums.UserRecentThreads(ctx, sourceID, userRecentThreadLimit*5)
	if errActivities != nil {
		return nil, connect.NewError(connect.CodeInternal, rpc.ErrInternal)
	}

	visible := visibleUserThreads(activities, func(required rolesv1.Permission) bool {
		return s.canAccess(ctx, user, required)
	}, userRecentThreadLimit)

	resp := v1.UserRecentThreadsResponse{Threads: make([]*v1.UserThreadActivity, len(visible))}
	for idx, activity := range visible {
		resp.Threads[idx] = &v1.UserThreadActivity{
			ForumThreadId:  &activity.ForumThreadID,
			ForumId:        &activity.ForumID,
			ForumTitle:     &activity.ForumTitle,
			ThreadTitle:    &activity.ThreadTitle,
			ForumMessageId: &activity.ForumMessageID,
			LastActivity:   timestamppb.New(activity.LastActivity),
			Excerpt:        &activity.Excerpt,
		}
	}

	return &resp, nil
}

// visibleUserThreads keeps the threads the viewer may read, up to limit, so an
// over-fetched page still fills up when some threads are gated.
func visibleUserThreads(
	activities []UserThreadActivity,
	canRead func(required rolesv1.Permission) bool,
	limit int,
) []UserThreadActivity {
	visible := make([]UserThreadActivity, 0, limit)

	for _, activity := range activities {
		if !canRead(activity.RequiredPermission) {
			continue
		}

		visible = append(visible, activity)

		if len(visible) == limit {
			break
		}
	}

	return visible
}

func toMessage(msg Message) *v1.Message {
	return &v1.Message{
		ForumMessageId: &msg.ForumMessageID,
		ForumThreadId:  &msg.ForumThreadID,
		SourceId:       new(msg.SourceID.Int64()),
		BodyMd:         &msg.BodyMD,
		Title:          &msg.Title,
		Online:         &msg.Online,
		Signature:      &msg.Signature,
		PersonaName:    &msg.Personaname,
		AvatarHash:     &msg.Avatarhash,
		CreatedOn:      timestamppb.New(msg.CreatedOn),
		UpdatedOn:      timestamppb.New(msg.UpdatedOn),
	}
}

func (s Service) Threads(ctx context.Context, req *v1.ThreadsRequest) (*v1.ThreadsResponse, error) {
	user := rpc.UserInfoFromCtx(ctx)
	s.forums.Touch(user)

	threads, errThreads := s.forums.Threads(ctx, ThreadQueryFilter{ForumID: req.GetForumId()})
	if errThreads != nil {
		return nil, connect.NewError(connect.CodeInternal, rpc.ErrInternal)
	}

	var forum Forum
	if err := s.forums.Forum(ctx, req.GetForumId(), &forum); err != nil {
		return nil, connect.NewError(connect.CodeInternal, rpc.ErrInternal)
	}

	if !s.canAccess(ctx, user, forum.RequiredPermission) {
		return nil, connect.NewError(connect.CodePermissionDenied, rpc.ErrPermission)
	}

	resp := v1.ThreadsResponse{Threads: make([]*v1.ThreadWithSource, len(threads))}
	for idx, thread := range threads {
		resp.Threads[idx] = fromThreadWithSource(thread)
	}

	return &resp, nil
}

func (s Service) Thread(ctx context.Context, req *v1.ThreadRequest) (*v1.ThreadResponse, error) {
	user := rpc.UserInfoFromCtx(ctx)
	s.forums.Touch(user)

	var thread Thread
	if errThreads := s.forums.Thread(ctx, req.GetForumThreadId(), &thread); errThreads != nil {
		if errors.Is(errThreads, database.ErrNoResult) {
			return nil, connect.NewError(connect.CodeNotFound, rpc.ErrNotFound)
		}

		return nil, connect.NewError(connect.CodeInternal, rpc.ErrInternal)
	}

	if err := s.forums.ThreadIncrView(ctx, req.GetForumThreadId()); err != nil {
		slog.Error("Failed to increment thread view count", slog.String("error", err.Error()),
			slog.Int("forum_thread_id", int(req.GetForumThreadId())))
	}

	return &v1.ThreadResponse{Thread: fromThread(thread)}, nil
}

func (s Service) ThreadDelete(ctx context.Context, req *v1.ThreadDeleteRequest) (*emptypb.Empty, error) {
	var thread Thread
	if errGet := s.forums.Thread(ctx, req.GetForumThreadId(), &thread); errGet != nil {
		if errors.Is(errGet, database.ErrNoResult) {
			return nil, connect.NewError(connect.CodeNotFound, rpc.ErrNotFound)
		}

		return nil, connect.NewError(connect.CodeInternal, rpc.ErrInternal)
	}

	if errDelete := s.forums.ThreadDelete(ctx, thread.ForumThreadID); errDelete != nil {
		return nil, connect.NewError(connect.CodeInternal, rpc.ErrInternal)
	}

	var forum Forum
	if errForum := s.forums.Forum(ctx, thread.ForumID, &forum); errForum != nil {
		return nil, connect.NewError(connect.CodeInternal, rpc.ErrInternal)
	}

	forum.CountThreads--

	if errSave := s.forums.ForumSave(ctx, &forum); errSave != nil {
		return nil, connect.NewError(connect.CodeInternal, rpc.ErrInternal)
	}

	return &emptypb.Empty{}, nil
}

func (s Service) Forum(ctx context.Context, req *v1.ForumRequest) (*v1.ForumResponse, error) {
	user := rpc.UserInfoFromCtx(ctx)

	var forum Forum

	if errForum := s.forums.Forum(ctx, req.GetForumId(), &forum); errForum != nil {
		return nil, connect.NewError(connect.CodeInternal, rpc.ErrInternal)
	}

	if !s.canAccess(ctx, user, forum.RequiredPermission) {
		return nil, connect.NewError(connect.CodePermissionDenied, rpc.ErrPermission)
	}

	return &v1.ForumResponse{Forum: toForum(forum)}, nil
}

func (s Service) ThreadMessages(ctx context.Context, req *v1.ThreadMessagesRequest) (*v1.ThreadMessagesResponse, error) {
	messages, errMessages := s.forums.Messages(ctx, ThreadMessagesQuery{
		Deleted:       req.GetDeleted(),
		ForumThreadID: req.GetForumThreadId(),
	})
	if errMessages != nil {
		return nil, connect.NewError(connect.CodeInternal, rpc.ErrInternal)
	}

	activeUsers := s.forums.Current()
	resp := v1.ThreadMessagesResponse{Messages: make([]*v1.Message, len(messages))}

	for idx := range messages {
		for _, activity := range activeUsers {
			if messages[idx].SourceID == activity.Person.GetSteamID() {
				messages[idx].Online = true

				break
			}
		}

		resp.Messages[idx] = toMessage(messages[idx])
	}

	return &resp, nil
}

func (s Service) ThreadCreate(ctx context.Context, req *v1.ThreadCreateRequest) (*v1.ThreadCreateResponse, error) {
	user := rpc.UserInfoFromCtx(ctx)
	s.forums.Touch(user)

	var forum Forum
	if errForum := s.forums.Forum(ctx, req.GetForumId(), &forum); errForum != nil {
		switch {
		case errors.Is(errForum, database.ErrNoResult):
			return nil, connect.NewError(connect.CodeNotFound, rpc.ErrNotFound)
		default:
			return nil, connect.NewError(connect.CodeInternal, rpc.ErrInternal)
		}
	}

	thread := forum.NewThread(req.GetTitle(), user.GetSteamID())
	thread.Sticky = req.GetSticky()
	thread.Locked = req.GetLocked()

	if errSaveThread := s.forums.ThreadSave(ctx, &thread); errSaveThread != nil {
		return nil, connect.NewError(connect.CodeInternal, rpc.ErrInternal)
	}

	message := thread.NewMessage(user.GetSteamID(), req.GetBodyMd())
	if errSaveMessage := s.forums.MessageSave(ctx, &message); errSaveMessage != nil {
		// Drop created thread.
		// TODO transaction
		if errRollback := s.forums.ThreadDelete(ctx, thread.ForumThreadID); errRollback != nil {
			slog.Error("Failed to rollback new thread", slog.String("error", errRollback.Error()))
		}

		slog.Error("Failed to save new forum message", slog.String("error", errSaveMessage.Error()))

		return nil, connect.NewError(connect.CodeInternal, rpc.ErrInternal)
	}

	if errIncr := s.forums.ForumIncrMessageCount(ctx, forum.ForumID, true); errIncr != nil {
		return nil, connect.NewError(connect.CodeInternal, rpc.ErrInternal)
	}

	return &v1.ThreadCreateResponse{
		Thread:  fromThread(thread),
		Message: toMessage(message),
	}, nil
}

func (s Service) ThreadEdit(ctx context.Context, req *v1.ThreadEditRequest) (*v1.ThreadEditResponse, error) {
	user := rpc.UserInfoFromCtx(ctx)
	req.Title = new(stringutil.SanitizeUGC(req.GetTitle()))

	var thread Thread
	if errGet := s.forums.Thread(ctx, req.GetForumThreadId(), &thread); errGet != nil {
		if errors.Is(errGet, database.ErrNoResult) {
			return nil, connect.NewError(connect.CodeInternal, rpc.ErrInternal)
		}

		return nil, connect.NewError(connect.CodeInternal, rpc.ErrInternal)
	}

	if thread.SourceID != user.GetSteamID() && !s.roleAuth.HasPermission(ctx, *user, rolesv1.Permission_PERMISSION_FORUM_EDIT) {
		return nil, connect.NewError(connect.CodePermissionDenied, rpc.ErrPermission)
	}

	thread.Title = req.GetTitle()
	thread.Sticky = req.GetSticky()
	thread.Locked = req.GetLocked()

	if errDelete := s.forums.ThreadSave(ctx, &thread); errDelete != nil {
		return nil, connect.NewError(connect.CodeInternal, rpc.ErrInternal)
	}

	return &v1.ThreadEditResponse{Thread: fromThread(thread)}, nil
}

func (s Service) ThreadReplyCreate(ctx context.Context, req *v1.ThreadReplyCreateRequest) (*v1.ThreadReplyCreateResponse, error) {
	user := rpc.UserInfoFromCtx(ctx)
	s.forums.Touch(user)

	var thread Thread
	if errThread := s.forums.Thread(ctx, req.GetForumThreadId(), &thread); errThread != nil {
		return nil, connect.NewError(connect.CodeInternal, rpc.ErrInternal)
	}

	if thread.Locked && !s.roleAuth.HasPermission(ctx, *user, rolesv1.Permission_PERMISSION_FORUM_EDIT) {
		return nil, connect.NewError(connect.CodePermissionDenied, rpc.ErrPermission)
	}

	body := stringutil.SanitizeMarkdown(req.GetBodyMd())
	newMessage := thread.NewMessage(user.GetSteamID(), body)
	if errSave := s.forums.MessageSave(ctx, &newMessage); errSave != nil {
		return nil, connect.NewError(connect.CodeInternal, rpc.ErrInternal)
	}

	newMessage.Personaname = user.GetName()
	newMessage.Avatarhash = user.GetAvatar().Hash()
	newMessage.Online = true

	return &v1.ThreadReplyCreateResponse{Message: toMessage(newMessage)}, nil
}

func (s Service) ThreadReplyEdit(ctx context.Context, req *v1.ThreadReplyEditRequest) (*v1.ThreadReplyEditResponse, error) {
	user := rpc.UserInfoFromCtx(ctx)
	s.forums.Touch(user)

	var message Message
	if errMessage := s.forums.Message(ctx, req.GetForumMessageId(), &message); errMessage != nil {
		if errors.Is(errMessage, database.ErrNoResult) {
			return nil, connect.NewError(connect.CodeNotFound, rpc.ErrNotFound)
		}

		return nil, connect.NewError(connect.CodeInternal, rpc.ErrInternal)
	}

	if message.SourceID != user.GetSteamID() && !s.roleAuth.HasPermission(ctx, *user, rolesv1.Permission_PERMISSION_FORUM_EDIT) {
		return nil, connect.NewError(connect.CodePermissionDenied, rpc.ErrPermission)
	}

	message.BodyMD = stringutil.SanitizeMarkdown(req.GetBodyMd())

	if errSave := s.forums.MessageSave(ctx, &message); errSave != nil {
		return nil, connect.NewError(connect.CodeInternal, rpc.ErrInternal)
	}

	return &v1.ThreadReplyEditResponse{Message: toMessage(message)}, nil
}

func (s Service) ThreadMessageDelete(ctx context.Context, req *v1.ThreadMessageDeleteRequest) (*emptypb.Empty, error) {
	user := rpc.UserInfoFromCtx(ctx)

	var message Message
	if err := s.forums.Message(ctx, req.GetForumMessageId(), &message); err != nil {
		if errors.Is(err, database.ErrNoResult) {
			return nil, connect.NewError(connect.CodeNotFound, rpc.ErrNotFound)
		}

		return nil, connect.NewError(connect.CodeInternal, rpc.ErrInternal)
	}

	if message.SourceID != user.GetSteamID() && !s.roleAuth.HasPermission(ctx, *user, rolesv1.Permission_PERMISSION_FORUM_EDIT) {
		return nil, connect.NewError(connect.CodePermissionDenied, rpc.ErrPermission)
	}

	if err := s.forums.MessageDelete(ctx, req.GetForumMessageId()); err != nil {
		switch {
		case errors.Is(err, database.ErrNoResult):
			return nil, connect.NewError(connect.CodeNotFound, rpc.ErrNotFound)
		case errors.Is(err, ErrThreadLocked):
			return nil, connect.NewError(connect.CodePermissionDenied, rpc.ErrPermission)
		default:
			return nil, connect.NewError(connect.CodeInternal, rpc.ErrInternal)
		}
	}

	return &emptypb.Empty{}, nil
}

func (s Service) CategoryCreate(ctx context.Context, req *v1.CategoryCreateRequest) (*v1.CategoryCreateResponse, error) {
	category := Category{
		Title:       stringutil.SanitizeUGC(req.GetTitle()),
		Description: stringutil.SanitizeUGC(req.GetDescription()),
		Ordering:    req.GetOrdering(),
		CreatedOn:   time.Now(),
		UpdatedOn:   time.Now(),
	}

	if errSave := s.forums.CategorySave(ctx, &category); errSave != nil {
		return nil, connect.NewError(connect.CodeInternal, rpc.ErrInternal)
	}

	return &v1.CategoryCreateResponse{Category: toCategory(category)}, nil
}

func (s Service) CategoryEdit(ctx context.Context, req *v1.CategoryEditRequest) (*v1.CategoryEditResponse, error) {
	var category Category
	if errGet := s.forums.Category(ctx, req.GetForumCategoryId(), &category); errGet != nil {
		return nil, connect.NewError(connect.CodeInternal, rpc.ErrInternal)
	}

	category.Title = stringutil.SanitizeUGC(req.GetTitle())
	category.Description = stringutil.SanitizeUGC(req.GetDescription())
	category.Ordering = req.GetOrdering()

	if errSave := s.forums.CategorySave(ctx, &category); errSave != nil {
		return nil, connect.NewError(connect.CodeInternal, rpc.ErrInternal)
	}

	return &v1.CategoryEditResponse{Category: toCategory(category)}, nil
}

func (s Service) Category(ctx context.Context, req *v1.CategoryRequest) (*v1.CategoryResponse, error) {
	var category Category
	if errGet := s.forums.Category(ctx, req.GetForumCategoryId(), &category); errGet != nil {
		return nil, connect.NewError(connect.CodeInternal, rpc.ErrInternal)
	}

	return &v1.CategoryResponse{Category: toCategory(category)}, nil
}

func (s Service) ForumCreate(ctx context.Context, req *v1.ForumCreateRequest) (*v1.ForumCreateResponse, error) {
	forum := Forum{
		ForumCategoryID:    req.GetForumCategoryId(),
		Title:              stringutil.SanitizeUGC(req.GetTitle()),
		Description:        stringutil.SanitizeUGC(req.GetDescription()),
		Ordering:           req.GetOrdering(),
		RequiredPermission: req.GetRequiredPermission(),
		CreatedOn:          time.Now(),
		UpdatedOn:          time.Now(),
	}

	if errSave := s.forums.ForumSave(ctx, &forum); errSave != nil {
		return nil, connect.NewError(connect.CodeInternal, rpc.ErrInternal)
	}

	return &v1.ForumCreateResponse{Forum: toForum(forum)}, nil
}

func (s Service) ForumEdit(ctx context.Context, req *v1.ForumEditRequest) (*v1.ForumEditResponse, error) {
	var forum Forum
	if errGet := s.forums.Forum(ctx, req.GetForumId(), &forum); errGet != nil {
		return nil, connect.NewError(connect.CodeInternal, rpc.ErrInternal)
	}

	forum.ForumCategoryID = req.GetForumCategoryId()
	forum.Title = stringutil.SanitizeUGC(req.GetTitle())
	forum.Description = stringutil.SanitizeUGC(req.GetDescription())
	forum.Ordering = req.GetOrdering()
	forum.RequiredPermission = req.GetRequiredPermission()

	if errSave := s.forums.ForumSave(ctx, &forum); errSave != nil {
		return nil, connect.NewError(connect.CodeInternal, rpc.ErrInternal)
	}

	return &v1.ForumEditResponse{Forum: toForum(forum)}, nil
}

func fromThread(thread Thread) *v1.Thread {
	return &v1.Thread{
		ForumId:       &thread.ForumID,
		SourceId:      new(thread.SourceID.Int64()),
		Title:         &thread.Title,
		CreatedOn:     timestamppb.New(thread.CreatedOn),
		UpdatedOn:     timestamppb.New(thread.UpdatedOn),
		ForumThreadId: &thread.ForumThreadID,
		Sticky:        &thread.Sticky,
		Locked:        &thread.Locked,
		Replies:       &thread.Replies,
		Views:         &thread.Views,
		PersonaName:   &thread.Personaname,
		AvatarHash:    &thread.Avatarhash,
	}
}

func fromThreadWithSource(thread ThreadWithSource) *v1.ThreadWithSource {
	return &v1.ThreadWithSource{
		Thread:               fromThread(thread.Thread),
		PersonaName:          &thread.Personaname,
		AvatarHash:           &thread.Avatarhash,
		RecentForumMessageId: &thread.RecentForumMessageID,
		RecentCreatedOn:      timestamppb.New(thread.RecentCreatedOn),
		RecentSteamId:        &thread.RecentSteamID,
		RecentPersonaName:    &thread.RecentPersonaname,
		RecentAvatarHash:     &thread.RecentAvatarhash,
	}
}

func toForum(forum Forum) *v1.Forum {
	return &v1.Forum{
		ForumId:              &forum.ForumID,
		ForumCategoryId:      &forum.ForumCategoryID,
		LastThreadId:         &forum.LastThreadID,
		Title:                &forum.Title,
		Description:          &forum.Description,
		Ordering:             &forum.Ordering,
		CountThreads:         &forum.CountThreads,
		CountMessages:        &forum.CountMessages,
		RequiredPermission:   &forum.RequiredPermission,
		RecentForumThreadId:  &forum.RecentForumThreadID,
		RecentForumMessageId: &forum.RecentForumMessageID,
		RecentForumTitle:     &forum.RecentForumTitle,
		RecentSourceId:       &forum.RecentSourceID,
		RecentPersonaName:    &forum.RecentPersonaname,
		RecentAvatarHash:     &forum.RecentAvatarhash,
		RecentCreatedOn:      timestamppb.New(forum.RecentCreatedOn),
		CreatedOn:            timestamppb.New(forum.CreatedOn),
		UpdatedOn:            timestamppb.New(forum.UpdatedOn),
	}
}

func toCategory(cat Category) *v1.Category {
	v1cat := v1.Category{
		ForumCategoryId: &cat.ForumCategoryID,
		Title:           &cat.Title,
		Description:     &cat.Description,
		Ordering:        &cat.Ordering,
		CreatedOn:       timestamppb.New(cat.CreatedOn),
		UpdatedOn:       timestamppb.New(cat.UpdatedOn),
		Forums:          make([]*v1.Forum, len(cat.Forums)),
	}

	for index, forum := range cat.Forums {
		v1cat.Forums[index] = toForum(forum)
	}

	return &v1cat
}

func (s Service) openGraphForum(ctx context.Context, _ *http.Request, params map[string]string) (opengraph.Tags, error) {
	forumID, errParse := strconv.ParseInt(params["forum_id"], 10, 32)
	if errParse != nil {
		return opengraph.Tags{}, fmt.Errorf("failed to parse forum_id: %w", errParse)
	}

	var targetForum Forum
	if errGetForum := s.forums.Forum(ctx, int32(forumID), &targetForum); errGetForum != nil {
		return opengraph.Tags{}, errGetForum
	}

	// Permission gated forum contents are never resolved for crawlers.
	if targetForum.RequiredPermission != rolesv1.Permission_PERMISSION_UNSPECIFIED {
		return opengraph.Tags{
			Title:       fmt.Sprintf("Forum #%d", forumID),
			Description: "Forum discussions.",
		}, nil
	}

	return opengraph.Tags{
		Title:       targetForum.Title,
		Description: targetForum.Description,
	}, nil
}

func (s Service) openGraphThread(ctx context.Context, _ *http.Request, params map[string]string) (opengraph.Tags, error) {
	threadID, errParse := strconv.ParseInt(params["forum_thread_id"], 10, 32)
	if errParse != nil {
		return opengraph.Tags{}, fmt.Errorf("failed to parse forum_thread_id: %w", errParse)
	}

	var thread Thread
	if errGetThread := s.forums.Thread(ctx, int32(threadID), &thread); errGetThread != nil {
		return opengraph.Tags{}, errGetThread
	}

	// Threads inside permission gated forums are never resolved for crawlers,
	// only their existence and id are considered public.
	var parentForum Forum
	if errGetForum := s.forums.Forum(ctx, thread.ForumID, &parentForum); errGetForum != nil {
		return opengraph.Tags{}, errGetForum
	}

	if parentForum.RequiredPermission != rolesv1.Permission_PERMISSION_UNSPECIFIED {
		return opengraph.Tags{
			Title:       fmt.Sprintf("Thread #%d", threadID),
			Description: "Forum thread discussion.",
			Type:        "article",
		}, nil
	}

	return opengraph.Tags{
		Title:       thread.Title,
		Description: fmt.Sprintf("Discussion thread started by %s.", thread.Personaname),
		Type:        "article",
	}, nil
}
