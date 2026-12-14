package forum

import (
	"context"
	"errors"
	"regexp"
	"strings"
	"time"

	sq "github.com/Masterminds/squirrel"
	"github.com/leighmacdonald/gbans/internal/database"
	"github.com/leighmacdonald/steamid/v4/steamid"
)

type Repository struct {
	database.Database
}

func NewRepository(database database.Database) Repository {
	return Repository{Database: database}
}

func (f Repository) ForumCategories(ctx context.Context) ([]Category, error) {
	rows, errRows := f.QueryBuilder(ctx, f.Builder().
		Select("forum_category_id", "title", "description", "ordering", "updated_on", "created_on").
		From("forum_category").
		OrderBy("ordering"))
	if errRows != nil {
		return nil, database.Err(errRows)
	}

	defer rows.Close()

	var categories []Category

	for rows.Next() {
		var fc Category
		if errScan := rows.Scan(&fc.ForumCategoryID, &fc.Title, &fc.Description, &fc.Ordering, &fc.UpdatedOn, &fc.CreatedOn); errScan != nil {
			return nil, database.Err(errScan)
		}

		categories = append(categories, fc)
	}

	return categories, nil
}

func (f Repository) ForumCategorySave(ctx context.Context, category *Category) error {
	category.UpdatedOn = time.Now()
	if category.ForumCategoryID > 0 {
		return database.Err(f.ExecUpdateBuilder(ctx, f.Builder().
			Update("forum_category").
			SetMap(map[string]any{
				"title":       category.Title,
				"description": category.Description,
				"ordering":    category.Ordering,
				"updated_on":  category.UpdatedOn,
			}).
			Where(sq.Eq{"forum_category_id": category.ForumCategoryID})))
	}

	category.CreatedOn = category.UpdatedOn

	return database.Err(f.ExecInsertBuilderWithReturnValue(ctx, f.Builder().
		Insert("forum_category").
		SetMap(map[string]any{
			"title":       category.Title,
			"description": category.Description,
			"ordering":    category.Ordering,
			"created_on":  category.CreatedOn,
			"updated_on":  category.UpdatedOn,
		}).
		Suffix("RETURNING forum_category_id"), &category.ForumCategoryID))
}

func (f Repository) ForumCategory(ctx context.Context, categoryID int32, category *Category) error {
	row, errRow := f.QueryRowBuilder(ctx, f.Builder().
		Select("forum_category_id", "title", "description", "ordering", "created_on", "created_on").
		From("forum_category").
		Where(sq.Eq{"forum_category_id": categoryID}))
	if errRow != nil {
		return database.Err(errRow)
	}

	return database.Err(row.Scan(&category.ForumCategoryID, &category.Title, &category.Description, &category.Ordering,
		&category.CreatedOn, &category.UpdatedOn))
}

func (f Repository) ForumCategoryDelete(ctx context.Context, categoryID int32) error {
	return database.Err(f.ExecDeleteBuilder(ctx, f.Builder().
		Delete("forum_category").
		Where(sq.Eq{"forum_category_id": categoryID})))
}

func (f Repository) Forums(ctx context.Context) ([]Forum, error) {
	// The overview row summarizes the newest message in the forum, so replying to
	// an existing thread updates it just like creating a new one does.
	fromSelect := f.Builder().
		Select("s.forum_id", "s.forum_category_id", "s.title", "s.description", "s.last_thread_id",
			"s.count_threads", "s.count_messages", "s.ordering", "s.created_on", "s.updated_on", "s.required_permission",
			"a.forum_message_id", "recent_thread.forum_thread_id", "a.created_on", "t.title", "p.personaname",
			"p.avatarhash", "a.source_id").
		From("forum s").
		// Newest thread by updated_on first (cheap: only the forum's threads are
		// ordered), then the last message inside it, which avoids sorting the
		// whole message table for every forum.
		LeftJoin(`LATERAL (
				SELECT lt.forum_thread_id
				FROM forum_thread lt
				WHERE lt.forum_id = s.forum_id
				ORDER BY lt.updated_on DESC
				LIMIT 1
			) recent_thread ON TRUE`).
		LeftJoin(`LATERAL (
				SELECT m.forum_message_id, m.source_id, m.created_on
				FROM forum_message m
				WHERE m.forum_thread_id = recent_thread.forum_thread_id
				ORDER BY m.created_on DESC, m.forum_message_id DESC
				LIMIT 1
			) a ON TRUE`).
		LeftJoin("forum_thread t ON t.forum_thread_id = recent_thread.forum_thread_id").
		LeftJoin("person p ON p.steam_id = a.source_id")

	rows, errRows := f.QueryBuilder(ctx, f.Builder().
		Select("x.*").
		FromSelect(fromSelect, "x").
		OrderBy("x.ordering"))
	if errRows != nil {
		return nil, database.Err(errRows)
	}

	defer rows.Close()

	var forums []Forum

	for rows.Next() {
		var (
			lastID            *int32
			frm               Forum
			recentMessageID   *int64
			recentThreadID    *int32
			recentCreatedOn   *time.Time
			recentThreadTitle *string
			recentPersonaname *string
			recentAvatarhash  *string
			recentSourceID    *steamid.SteamID
		)

		if errScan := rows.Scan(&frm.ForumID, &frm.ForumCategoryID, &frm.Title, &frm.Description,
			&lastID, &frm.CountThreads, &frm.CountMessages,
			&frm.Ordering, &frm.CreatedOn, &frm.UpdatedOn, &frm.RequiredPermission,
			&recentMessageID, &recentThreadID, &recentCreatedOn, &recentThreadTitle,
			&recentPersonaname, &recentAvatarhash, &recentSourceID); errScan != nil {
			return nil, database.Err(errScan)
		}

		if lastID != nil {
			frm.LastThreadID = *lastID
		}

		if recentMessageID != nil && recentThreadID != nil && recentCreatedOn != nil && recentThreadTitle != nil {
			frm.RecentForumMessageID = *recentMessageID
			frm.RecentForumThreadID = *recentThreadID
			frm.RecentForumTitle = *recentThreadTitle
			frm.RecentCreatedOn = *recentCreatedOn

			if recentSourceID != nil {
				frm.RecentSourceID = recentSourceID.String()
			}

			if recentPersonaname != nil {
				frm.RecentPersonaname = *recentPersonaname
			}

			if recentAvatarhash != nil {
				frm.RecentAvatarhash = *recentAvatarhash
			}
		}

		forums = append(forums, frm)
	}

	return forums, nil
}

func (f Repository) ForumSave(ctx context.Context, forum *Forum) error {
	forum.UpdatedOn = time.Now()

	var lastThreadID *int32

	if forum.LastThreadID > 0 {
		lastThreadID = &forum.LastThreadID
	}

	if forum.ForumID > 0 {
		return database.Err(f.ExecUpdateBuilder(ctx, f.Builder().
			Update("forum").
			SetMap(map[string]any{
				"forum_category_id":   forum.ForumCategoryID,
				"title":               forum.Title,
				"description":         forum.Description,
				"last_thread_id":      lastThreadID,
				"count_threads":       forum.CountThreads,
				"count_messages":      forum.CountMessages,
				"ordering":            forum.Ordering,
				"required_permission": forum.RequiredPermission,
				"updated_on":          forum.UpdatedOn,
			}).
			Where(sq.Eq{"forum_id": forum.ForumID})))
	}

	forum.CreatedOn = time.Now()

	return database.Err(f.ExecInsertBuilderWithReturnValue(ctx, f.Builder().
		Insert("forum").
		SetMap(map[string]any{
			"forum_category_id":   forum.ForumCategoryID,
			"title":               forum.Title,
			"description":         forum.Description,
			"last_thread_id":      lastThreadID,
			"count_threads":       forum.CountThreads,
			"count_messages":      forum.CountMessages,
			"ordering":            forum.Ordering,
			"required_permission": forum.RequiredPermission,
			"created_on":          forum.CreatedOn,
			"updated_on":          forum.UpdatedOn,
		}).
		Suffix("RETURNING forum_id"), &forum.ForumID))
}

func (f Repository) Forum(ctx context.Context, forumID int32, forum *Forum) error {
	row, errRow := f.QueryRowBuilder(ctx, f.Builder().
		Select("forum_id", "forum_category_id", "title", "description", "last_thread_id",
			"count_threads", "count_messages", "ordering", "created_on", "updated_on", "required_permission").
		From("forum").
		Where(sq.Eq{"forum_id": forumID}))
	if errRow != nil {
		return database.Err(errRow)
	}

	var lastThreadID *int32
	if err := row.Scan(&forum.ForumID, &forum.ForumCategoryID, &forum.Title, &forum.Description,
		&lastThreadID, &forum.CountThreads, &forum.CountMessages, &forum.Ordering,
		&forum.CreatedOn, &forum.UpdatedOn, &forum.RequiredPermission); err != nil {
		return database.Err(err)
	}

	if lastThreadID != nil {
		forum.LastThreadID = *lastThreadID
	}

	return nil
}

func (f Repository) ForumDelete(ctx context.Context, forumID int32) error {
	return database.Err(f.ExecDeleteBuilder(ctx, f.Builder().
		Delete("forum").
		Where(sq.Eq{"forum_id": forumID})))
}

func (f Repository) ForumThreadSave(ctx context.Context, thread *Thread) error {
	thread.UpdatedOn = time.Now()
	if thread.ForumThreadID > 0 {
		return database.Err(f.ExecUpdateBuilder(ctx, f.Builder().
			Update("forum_thread").
			SetMap(map[string]any{
				"forum_id":   thread.ForumID,
				"source_id":  thread.SourceID.Int64(),
				"title":      thread.Title,
				"sticky":     thread.Sticky,
				"locked":     thread.Locked,
				"views":      thread.Views,
				"updated_on": thread.UpdatedOn,
			}).
			Where(sq.Eq{"forum_thread_id": thread.ForumThreadID})))
	}

	thread.CreatedOn = time.Now()

	if errInsert := f.ExecInsertBuilderWithReturnValue(ctx, f.Builder().
		Insert("forum_thread").
		SetMap(map[string]any{
			"forum_id":   thread.ForumID,
			"source_id":  thread.SourceID.Int64(),
			"title":      thread.Title,
			"sticky":     thread.Sticky,
			"locked":     thread.Locked,
			"views":      thread.Views,
			"created_on": thread.CreatedOn,
			"updated_on": thread.UpdatedOn,
		}).
		Suffix("RETURNING forum_thread_id"), &thread.ForumThreadID); errInsert != nil {
		return database.Err(errInsert)
	}

	return database.Err(f.ExecUpdateBuilder(ctx, f.Builder().
		Update("forum").
		Set("count_threads", sq.Expr("count_threads+1")).
		Set("last_thread_id", thread.ForumThreadID).
		Where(sq.Eq{"forum_id": thread.ForumID})))
}

func (f Repository) ForumThread(ctx context.Context, forumThreadID int32, thread *Thread) error {
	row, errRow := f.QueryRowBuilder(ctx, f.Builder().
		Select("t.forum_thread_id", "t.forum_id", "t.source_id", "t.title", "t.sticky",
			"t.locked", "t.views", "t.created_on", "t.updated_on", "p.personaname", "p.avatarhash").
		From("forum_thread t").
		LeftJoin("person p ON p.steam_id = t.source_id").
		Where(sq.Eq{"t.forum_thread_id": forumThreadID}))
	if errRow != nil {
		return database.Err(errRow)
	}

	return database.Err(row.Scan(&thread.ForumThreadID, &thread.ForumID, &thread.SourceID, &thread.Title,
		&thread.Sticky, &thread.Locked, &thread.Views, &thread.CreatedOn,
		&thread.UpdatedOn, &thread.Personaname, &thread.Avatarhash))
}

func (f Repository) ForumThreadIncrView(ctx context.Context, forumThreadID int32) error {
	return database.Err(f.ExecUpdateBuilder(ctx, f.Builder().
		Update("forum_thread").
		Set("views", sq.Expr("views+1")).
		Where(sq.Eq{"forum_thread_id": forumThreadID})))
}

func (f Repository) ForumThreadDelete(ctx context.Context, forumThreadID int32) error {
	return database.Err(f.ExecDeleteBuilder(ctx, f.Builder().
		Delete("forum_thread").
		Where(sq.Eq{"forum_thread_id": forumThreadID})))
}

func (f Repository) ForumThreads(ctx context.Context, filter ThreadQueryFilter) ([]ThreadWithSource, error) {
	if filter.ForumID <= 0 {
		return nil, ErrInvalidThread
	}

	// todo deleted archive
	constraints := sq.And{sq.Eq{"forum_id": filter.ForumID}}
	//nolint:unqueryvet
	builder := f.Builder().
		Select("t.forum_thread_id", "t.forum_id", "t.source_id", "t.title", "t.sticky",
			"t.locked", "t.views", "t.created_on", "t.updated_on", "p.personaname", "p.avatarhash",
			"a.steam_id", "a.personaname", "a.avatarhash", "a.forum_message_id", "a.created_on", "c.message_count").
		From("forum_thread t").
		LeftJoin("person p ON p.steam_id = t.source_id").
		InnerJoin(`
			LATERAL (SELECT m.*, p2.personaname, p2.avatarhash, p2.steam_id
					 FROM forum_message m
					 LEFT JOIN public.person p2 on m.source_id = p2.steam_id
                     WHERE m.forum_thread_id = t.forum_thread_id
			         ORDER BY m.forum_message_id DESC
			         LIMIT 1) a ON TRUE`).
		InnerJoin(`
			LATERAL (SELECT count(m.forum_message_id) as message_count
                     FROM forum_message m
                     WHERE m.forum_thread_id = t.forum_thread_id
					) c ON TRUE`).
		OrderBy("t.sticky DESC, a.updated_on DESC").Where(constraints)

	rows, errRows := f.QueryBuilder(ctx, builder)
	if errRows != nil {
		return nil, database.Err(errRows)
	}

	defer rows.Close()

	var threads []ThreadWithSource

	for rows.Next() {
		var (
			tws                  ThreadWithSource
			RecentForumMessageID *int64
			RecentCreatedOn      *time.Time
			RecentSteamID        *int64
			RecentPersonaname    *string
			RecentAvatarHash     *string
		)

		if errScan := rows.
			Scan(&tws.ForumThreadID, &tws.ForumID, &tws.SourceID, &tws.Title, &tws.Sticky,
				&tws.Locked, &tws.Views, &tws.CreatedOn, &tws.UpdatedOn, &tws.Personaname, &tws.Avatarhash,
				&RecentSteamID, &RecentPersonaname, &RecentAvatarHash, &RecentForumMessageID,
				&RecentCreatedOn, &tws.Replies); errScan != nil {
			return nil, database.Err(errScan)
		}

		if RecentForumMessageID != nil && RecentCreatedOn != nil && RecentSteamID != nil && RecentPersonaname != nil && RecentAvatarHash != nil {
			tws.RecentForumMessageID = *RecentForumMessageID
			tws.RecentCreatedOn = *RecentCreatedOn
			tws.RecentSteamID = *RecentSteamID
			tws.RecentPersonaname = *RecentPersonaname
			tws.RecentAvatarhash = *RecentAvatarHash
		}

		threads = append(threads, tws)
	}

	return threads, nil
}

func (f Repository) ForumIncrMessageCount(ctx context.Context, forumID int32, incr bool) error {
	builder := f.Builder().
		Update("forum").
		Where(sq.Eq{"forum_id": forumID})

	if incr {
		builder = builder.Set("count_messages", sq.Expr("count_messages+1"))
	} else {
		builder = builder.Set("count_messages", sq.Expr("count_messages-1"))
	}

	return database.Err(f.ExecUpdateBuilder(ctx, builder))
}

func (f Repository) ForumMessageSave(ctx context.Context, message *Message) error {
	message.UpdatedOn = time.Now()
	if message.ForumMessageID > 0 {
		return database.Err(f.ExecUpdateBuilder(ctx, f.Builder().
			Update("forum_message").
			SetMap(map[string]any{
				"forum_thread_id": message.ForumThreadID,
				"source_id":       message.SourceID.Int64(),
				"body_md":         message.BodyMD,
				"updated_on":      message.UpdatedOn,
			}).
			Where(sq.Eq{"forum_message_id": message.ForumMessageID})))
	}

	message.CreatedOn = time.Now()

	if errInsert := f.ExecInsertBuilderWithReturnValue(ctx, f.Builder().
		Insert("forum_message").
		SetMap(map[string]any{
			"forum_thread_id": message.ForumThreadID,
			"source_id":       message.SourceID.Int64(),
			"body_md":         message.BodyMD,
			"created_on":      message.CreatedOn,
			"updated_on":      message.UpdatedOn,
		}).
		Suffix("RETURNING forum_message_id"), &message.ForumMessageID); errInsert != nil {
		return database.Err(errInsert)
	}

	return database.Err(f.ExecUpdateBuilder(ctx, f.Builder().
		Update("forum_thread").
		Set("updated_on", message.CreatedOn).
		Where(sq.Eq{"forum_thread_id": message.ForumThreadID})))
}

func (f Repository) ForumRecentActivity(ctx context.Context, limit uint64) ([]Message, error) {
	const recentExpr = `
			LATERAL (
				SELECT m.forum_message_id,
					   m.forum_thread_id,
					   m.created_on,
					   m.updated_on,
					   p.steam_id,
					   p.personaname,
					   p.avatarhash
				FROM forum_message m
				LEFT JOIN person p on m.source_id = p.steam_id
				WHERE m.forum_thread_id = t.forum_thread_id
				ORDER BY m.forum_message_id DESC
				LIMIT 1
				) m on TRUE`

	builder := f.Builder().
		Select("t.forum_thread_id", "m.forum_message_id",
			"m.steam_id", "m.created_on", "m.updated_on", "m.personaname",
			"m.avatarhash", "s.required_permission", "t.title").
		From("forum_thread t").
		LeftJoin("forum s ON s.forum_id = t.forum_id").
		InnerJoin(recentExpr).
		OrderBy("t.updated_on DESC").
		Limit(limit)

	rows, errRows := f.QueryBuilder(ctx, builder)
	if errRows != nil {
		return nil, database.Err(errRows)
	}

	defer rows.Close()

	var messages []Message

	for rows.Next() {
		var msg Message
		if errScan := rows.Scan(&msg.ForumThreadID, &msg.ForumMessageID, &msg.SourceID,
			&msg.CreatedOn, &msg.UpdatedOn, &msg.Personaname,
			&msg.Avatarhash, &msg.RequiredPermission, &msg.Title); errScan != nil {
			return nil, database.Err(errScan)
		}

		messages = append(messages, msg)
	}

	return messages, nil
}

// forumUserRecentThreadsQuery picks each thread the player posted in once, using
// their newest message in that thread, then orders the threads by that message.
const forumUserRecentThreadsQuery = `
SELECT t.forum_thread_id, t.forum_id, f.title, t.title,
       m.forum_message_id, m.created_on, m.body_md, f.required_permission
FROM forum_thread t
INNER JOIN forum f ON f.forum_id = t.forum_id
INNER JOIN LATERAL (
    SELECT m.forum_message_id, m.created_on, m.body_md
    FROM forum_message m
    WHERE m.forum_thread_id = t.forum_thread_id AND m.source_id = $1
    ORDER BY m.created_on DESC, m.forum_message_id DESC
    LIMIT 1
) m ON TRUE
ORDER BY m.created_on DESC, m.forum_message_id DESC
LIMIT $2`

func (f Repository) ForumUserRecentThreads(ctx context.Context, sourceID steamid.SteamID, limit uint64) ([]UserThreadActivity, error) {
	if !sourceID.Valid() {
		return nil, ErrInvalidSID
	}

	rows, errRows := f.Query(ctx, forumUserRecentThreadsQuery, sourceID.Int64(), limit)
	if errRows != nil {
		return nil, database.Err(errRows)
	}

	defer rows.Close()

	activities := make([]UserThreadActivity, 0, limit)

	for rows.Next() {
		var (
			activity UserThreadActivity
			bodyMD   string
		)

		if errScan := rows.Scan(&activity.ForumThreadID, &activity.ForumID, &activity.ForumTitle, &activity.ThreadTitle,
			&activity.ForumMessageID, &activity.LastActivity, &bodyMD, &activity.RequiredPermission); errScan != nil {
			return nil, database.Err(errScan)
		}

		activity.Excerpt = forumExcerpt(bodyMD)
		activities = append(activities, activity)
	}

	return activities, nil
}

// forumExcerptLimit is the character budget for the profile activity preview.
const forumExcerptLimit = 160

// markdownLinkPattern matches markdown links and images, keeping the label.
var markdownLinkPattern = regexp.MustCompile(`!?\[([^\]]*)\]\([^)]*\)`)

// forumExcerpt flattens a message into a short single line preview: markdown
// emphasis, links, code fences and block markers are dropped and every
// whitespace run collapses.
func forumExcerpt(body string) string {
	text := markdownLinkPattern.ReplaceAllString(body, "$1")
	text = strings.NewReplacer("**", "", "__", "", "`", "", ">", "", "#", "").Replace(text)
	text = strings.Join(strings.Fields(text), " ")
	if len([]rune(text)) <= forumExcerptLimit {
		return text
	}

	return strings.TrimSpace(string([]rune(text)[:forumExcerptLimit])) + "…"
}

func (f Repository) ForumMessage(ctx context.Context, messageID int64, forumMessage *Message) error {
	row, errRow := f.QueryRowBuilder(ctx, f.Builder().
		Select("m.forum_message_id", "m.forum_thread_id", "m.source_id", "m.body_md", "m.created_on", "m.updated_on",
			"p.personaname", "p.avatarhash", "coalesce(s.forum_signature, '')").
		From("forum_message m").
		LeftJoin("person p ON p.steam_id = m.source_id").
		LeftJoin("person_settings s ON s.steam_id = m.source_id").
		Where(sq.Eq{"forum_message_id": messageID}))
	if errRow != nil {
		return database.Err(errRow)
	}

	return database.Err(row.Scan(&forumMessage.ForumMessageID, &forumMessage.ForumThreadID, &forumMessage.SourceID,
		&forumMessage.BodyMD, &forumMessage.CreatedOn, &forumMessage.UpdatedOn, &forumMessage.Personaname,
		&forumMessage.Avatarhash, &forumMessage.Signature))
}

func (f Repository) ForumMessages(ctx context.Context, filters ThreadMessagesQuery) ([]Message, error) {
	constraints := sq.And{sq.Eq{"forum_thread_id": filters.ForumThreadID}}

	builder := f.Builder().
		Select("m.forum_message_id", "m.forum_thread_id", "m.source_id", "m.body_md", "m.created_on",
			"m.updated_on", "p.personaname", "p.avatarhash", "coalesce(s.forum_signature, '')").
		From("forum_message m").
		LeftJoin("person p ON p.steam_id = m.source_id").
		LeftJoin("person_settings s ON s.steam_id = m.source_id").
		Where(constraints).
		OrderBy("m.forum_message_id")

	rows, errRows := f.QueryBuilder(ctx, builder.Where(constraints))
	if errRows != nil {
		return nil, database.Err(errRows)
	}
	defer rows.Close()

	var messages []Message

	for rows.Next() {
		var msg Message
		if errScan := rows.Scan(&msg.ForumMessageID, &msg.ForumThreadID, &msg.SourceID, &msg.BodyMD, &msg.CreatedOn, &msg.UpdatedOn,
			&msg.Personaname, &msg.Avatarhash, &msg.Signature); errScan != nil {
			return nil, database.Err(errScan)
		}

		messages = append(messages, msg)
	}

	return messages, nil
}

func (f Repository) ForumMessageDelete(ctx context.Context, messageID int64) error {
	return database.Err(f.ExecDeleteBuilder(ctx, f.Builder().
		Delete("forum_message").
		Where(sq.Eq{"forum_message_id": messageID})))
}

func (f Repository) ForumMessageVoteApply(ctx context.Context, messageVote *MessageVote) error {
	var existingVote MessageVote

	row, errRow := f.QueryRowBuilder(ctx, f.Builder().
		Select("forum_message_vote_id", "forum_message_id", "source_id", "vote", "created_on", "updated_on").
		From("forum_message_vote").
		Where(sq.And{sq.Eq{"forum_message_id": messageVote.ForumMessageID}, sq.Eq{"source_id": messageVote.SourceID.Int64()}}))
	if errRow != nil && !errors.Is(errRow, database.ErrNoResult) {
		return database.Err(errRow)
	}

	if row == nil {
		return database.ErrNoResult
	}

	if errScan := row.Scan(&existingVote.ForumMessageVoteID, &existingVote.ForumMessageID, &existingVote.SourceID,
		&existingVote.Vote, &existingVote.CreatedOn, &existingVote.UpdatedOn); errScan != nil {
		if !errors.Is(database.Err(errScan), database.ErrNoResult) {
			return database.Err(errScan)
		}
	}

	// If the vote exists and is the same vote, delete it. Otherwise, update the existing vote
	if existingVote.ForumMessageVoteID > 0 {
		if existingVote.Vote == messageVote.Vote {
			return database.Err(f.ExecDeleteBuilder(ctx, f.Builder().
				Delete("forum_message_vote").
				Where(sq.Eq{"forum_message_vote_id": existingVote.ForumMessageVoteID})))
		}

		return database.Err(f.ExecUpdateBuilder(ctx, f.Builder().
			Update("forum_message_vote").
			Set("vote", messageVote.Vote).
			Where(sq.Eq{"forum_message_vote_id": existingVote.ForumMessageVoteID})))
	}

	return database.Err(f.ExecInsertBuilderWithReturnValue(ctx, f.Builder().
		Insert("forum_message_vote").
		SetMap(map[string]any{
			"forum_message_id": messageVote.ForumMessageID,
			"source_id":        messageVote.SourceID.Int64(),
			"vote":             messageVote.Vote,
			"created_on":       messageVote.CreatedOn,
			"updated_on":       messageVote.UpdatedOn,
		}).
		Suffix("RETURNING forum_message_vote_id"), &messageVote.ForumMessageVoteID))
}

func (f Repository) ForumMessageVoteByID(ctx context.Context, messageVoteID int64, messageVote *MessageVote) error {
	row, errRow := f.QueryRowBuilder(ctx, f.Builder().
		Select("forum_message_vote_id", "forum_message_id", "source_id", "vote", "created_on", "updated_on").
		From("forum_message_vote").Where(sq.Eq{"forum_message_vote_id": messageVoteID}))
	if errRow != nil {
		return database.Err(errRow)
	}

	return database.Err(row.Scan(&messageVote.ForumMessageVoteID, &messageVote.ForumMessageID,
		&messageVote.SourceID, &messageVote.Vote, &messageVote.CreatedOn, &messageVote.UpdatedOn))
}
