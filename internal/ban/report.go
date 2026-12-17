package ban

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"strings"
	"time"

	"github.com/leighmacdonald/gbans/internal/ban/reason"
	"github.com/leighmacdonald/gbans/internal/config/link"
	"github.com/leighmacdonald/gbans/internal/database"
	"github.com/leighmacdonald/gbans/internal/demo"
	personDomain "github.com/leighmacdonald/gbans/internal/domain/person"
	"github.com/leighmacdonald/gbans/internal/httphelper"
	"github.com/leighmacdonald/gbans/internal/notification"
	"github.com/leighmacdonald/gbans/internal/person"
	rolesv1 "github.com/leighmacdonald/gbans/internal/roles/v1"
	"github.com/leighmacdonald/gbans/internal/rpc"
	"github.com/leighmacdonald/gbans/internal/thirdparty"
	"github.com/leighmacdonald/gbans/pkg/sliceutil"
	"github.com/leighmacdonald/steamid/v4/steamid"
)

var (
	ErrReportStateUpdate = errors.New("failed to update report state")
	ErrReportExists      = errors.New("duplicate user report")
)

type RequestMessageBodyMD struct {
	BodyMD string
}

type ReportQueryFilter struct {
	httphelper.SourceIDField

	Deleted bool
}

type RequestReportStatusUpdate struct {
	Status                ReportStatus
	CloseOtherOpenReports bool
	OtherReportsMessage   string
}

type RequestReportCreate struct {
	SourceID        steamid.SteamID
	TargetID        steamid.SteamID
	Description     string
	Reason          reason.Reason
	ReasonText      string
	DemoID          int32
	DemoTick        int32
	PersonMessageID int64
}

type ReportStatus int

const (
	qAnyStatus ReportStatus = iota - 1
	Opened
	NeedMoreInfo
	ClosedWithoutAction
	ClosedWithAction
)

func (status ReportStatus) String() string {
	switch status {
	case ClosedWithoutAction:
		return "Closed without action"
	case ClosedWithAction:
		return "Closed with action"
	case Opened:
		return "Opened"
	default:
		return "Need more information"
	}
}

func (status ReportStatus) IsClosed() bool {
	return status == ClosedWithoutAction || status == ClosedWithAction
}

func defaultOtherReportStatusMessage(status ReportStatus) string {
	return fmt.Sprintf("[Automatic Message] This report has been closed with the same status as another report against this player: %s.", status)
}

type Report struct {
	ReportID        int32
	SourceID        steamid.SteamID
	TargetID        steamid.SteamID
	Description     string
	ReportStatus    ReportStatus
	Reason          reason.Reason
	ReasonText      string
	Deleted         bool
	DemoTick        int32
	DemoID          int32
	PersonMessageID int64
	CreatedOn       time.Time
	UpdatedOn       time.Time
}

func (report Report) Path() string {
	return fmt.Sprintf("/report/%d", report.ReportID)
}

func NewReport() Report {
	return Report{
		ReportID:     0,
		SourceID:     steamid.SteamID{},
		Description:  "",
		ReportStatus: 0,
		CreatedOn:    time.Now(),
		UpdatedOn:    time.Now(),
		DemoTick:     -1,
		DemoID:       0,
	}
}

type ReportWithAuthor struct {
	Report

	Author  personDomain.Core
	Subject personDomain.Core
}

type ReportMessage struct {
	ReportID        int32
	ReportMessageID int32
	AuthorID        steamid.SteamID
	MessageMD       string
	Deleted         bool
	CreatedOn       time.Time
	UpdatedOn       time.Time
	Personaname     string
	Avatarhash      string

	// AnonPersonaname/AnonAvatarhash hold the per-issue anonymous persona
	// assigned to the author. Populated for moderator viewers as a reference
	// to what the message looks like to non-moderators, or used as the
	// display identity itself when the message is anonymized.
	AnonPersonaname string
	AnonAvatarhash  string
}

func (m ReportMessage) Path() string {
	return fmt.Sprintf("/report/%d#%d", m.ReportID, m.ReportMessageID)
}

func NewReportMessage(reportID int32, authorID steamid.SteamID, messageMD string) ReportMessage {
	now := time.Now()

	return ReportMessage{
		ReportID:  reportID,
		AuthorID:  authorID,
		MessageMD: messageMD,
		Deleted:   false,
		CreatedOn: now,
		UpdatedOn: now,
	}
}

type ReportMeta struct {
	TotalOpen   int
	TotalClosed int
	Open        int
	NeedInfo    int
	Open1Day    int
	Open3Days   int
	OpenWeek    int
	OpenNew     int
}

// reportModeratorPerms are the permissions that mark a user as a moderator
// for reports: they see de-anonymized replies and the assigned aliases.
// Note PERMISSION_REPORT_READ is deliberately excluded: the default "user"
// role grants it to every player, so it cannot distinguish staff.
//
//nolint:gochecknoglobals // Static permission set.
var reportModeratorPerms = []rolesv1.Permission{
	rolesv1.Permission_PERMISSION_REPORT_WRITE,
	rolesv1.Permission_PERMISSION_REPORT_ADMIN,
}

type Reports struct {
	repository ReportRepository
	persons    *person.Persons
	demos      demo.Demos
	tfAPI      thirdparty.APIProvider
	notif      notification.Notifier
	logChannel string
	roleAuth   *rpc.RoleAuth
	anonmod    Anonmod
}

func NewReports(repo ReportRepository, persons *person.Persons, demos demo.Demos, tfAPI thirdparty.APIProvider,
	notif notification.Notifier, logChannel string, roleAuth *rpc.RoleAuth, anonmod Anonmod,
) Reports {
	return Reports{
		repository: repo,
		persons:    persons,
		demos:      demos,
		tfAPI:      tfAPI,
		notif:      notif,
		logChannel: logChannel,
		roleAuth:   roleAuth,
		anonmod:    anonmod,
	}
}

func (r Reports) MetaStats(ctx context.Context) error {
	reports, errReports := r.Reports(ctx)
	if errReports != nil {
		return errReports
	}

	var (
		now  = time.Now()
		meta ReportMeta
	)

	for _, report := range reports {
		if report.ReportStatus == ClosedWithAction || report.ReportStatus == ClosedWithoutAction {
			meta.TotalClosed++

			continue
		}

		meta.TotalOpen++

		if report.ReportStatus == NeedMoreInfo {
			meta.NeedInfo++
		} else {
			meta.Open++
		}

		switch {
		case now.Sub(report.CreatedOn) > time.Hour*24*7:
			meta.OpenWeek++
		case now.Sub(report.CreatedOn) > time.Hour*24*3:
			meta.Open3Days++
		case now.Sub(report.CreatedOn) > time.Hour*24:
			meta.Open1Day++
		default:
			meta.OpenNew++
		}
	}

	go r.notif.Send(notification.NewDiscord(
		r.logChannel,
		ReportStatsMessage(meta, "/admin/reports")))

	return nil
}

func (r Reports) addAuthorsToReports(ctx context.Context, reports []Report) ([]ReportWithAuthor, error) {
	if len(reports) == 0 {
		return []ReportWithAuthor{}, nil
	}

	var peopleIDs steamid.Collection //nolint:prealloc
	for _, report := range reports {
		peopleIDs = append(peopleIDs, report.SourceID, report.TargetID)
	}

	people, errAuthors := r.persons.BySteamIDs(ctx, sliceutil.Uniq(peopleIDs))
	if errAuthors != nil {
		return nil, errAuthors
	}

	peopleMap := people.AsMap()
	userReports := make([]ReportWithAuthor, len(reports))

	for i, report := range reports {
		userReports[i] = ReportWithAuthor{
			Author:  peopleMap[report.SourceID].Core(),
			Report:  report,
			Subject: peopleMap[report.TargetID].Core(),
		}
	}

	return userReports, nil
}

func (r Reports) SetReportStatus(
	ctx context.Context,
	reportID int32,
	user personDomain.BaseUser,
	req RequestReportStatusUpdate,
) (ReportWithAuthor, error) {
	if req.CloseOtherOpenReports {
		if !req.Status.IsClosed() {
			return ReportWithAuthor{}, fmt.Errorf("%w: only closed statuses can close other reports", httphelper.ErrParamInvalid)
		}

		if !r.roleAuth.HasPermissionForSteamID(ctx, user.GetSteamID(), rolesv1.Permission_PERMISSION_REPORT_ADMIN) {
			return ReportWithAuthor{}, rpc.ErrPermission
		}
	}

	report, errGet := r.Report(ctx, user, reportID)
	if errGet != nil {
		return report, errGet
	}

	statusChanged := report.ReportStatus != req.Status
	if !statusChanged && !req.CloseOtherOpenReports {
		return report, nil
	}

	if statusChanged {
		updated, errUpdate := r.updateReportStatus(ctx, report, user, req.Status)
		if errUpdate != nil {
			return updated, errUpdate
		}

		report = updated
	}

	if !req.CloseOtherOpenReports {
		return report, nil
	}

	others, errOthers := r.repository.GetOpenReportsBySubject(ctx, report.Subject.SteamID, report.ReportID)
	if errOthers != nil {
		if errors.Is(errOthers, database.ErrNoResult) {
			return report, nil
		}

		return report, errOthers
	}

	if len(others) == 0 {
		return report, nil
	}

	otherReports, errAuthors := r.addAuthorsToReports(ctx, others)
	if errAuthors != nil {
		return report, errAuthors
	}

	message := strings.TrimSpace(req.OtherReportsMessage)
	if message == "" {
		message = defaultOtherReportStatusMessage(req.Status)
	}

	for _, other := range otherReports {
		if _, errUpdate := r.updateReportStatus(ctx, other, user, req.Status); errUpdate != nil {
			return report, errUpdate
		}

		if _, errMessage := r.CreateMessage(ctx, other.ReportID, user, RequestMessageBodyMD{BodyMD: message}); errMessage != nil {
			return report, errMessage
		}
	}

	return report, nil
}

func (r Reports) updateReportStatus(
	ctx context.Context,
	report ReportWithAuthor,
	user personDomain.BaseUser,
	status ReportStatus,
) (ReportWithAuthor, error) {
	fromStatus := report.ReportStatus
	report.ReportStatus = status

	if errSave := r.repository.SaveReport(ctx, &report.Report); errSave != nil {
		return report, errSave
	}

	go r.notif.Send(notification.NewDiscord(
		r.logChannel,
		ReportStatusChangeMessage(report, fromStatus, user)))

	go r.notif.Send(notification.NewSiteGroupNotificationWithAuthor(
		[]rolesv1.Permission{rolesv1.Permission_PERMISSION_BAN_READ},
		notification.Info,
		fmt.Sprintf("A report status has changed: %s -> %s", fromStatus, status),
		link.Path(report),
		user,
	))

	go r.notif.Send(notification.NewSiteUser(
		[]steamid.SteamID{report.Author.SteamID},
		notification.Info,
		fmt.Sprintf("Your report status has changed: %s -> %s", fromStatus, status),
		link.Path(report),
	))

	slog.Info("Report status changed",
		slog.Int64("report_id", int64(report.ReportID)),
		slog.String("to_status", report.ReportStatus.String()))

	return report, nil
}

func (r Reports) BySteamID(ctx context.Context, steamID steamid.SteamID) ([]ReportWithAuthor, error) {
	if !steamID.Valid() {
		return nil, steamid.ErrInvalidSID
	}

	reports, errReports := r.repository.GetReports(ctx, steamID)
	if errReports != nil {
		if errors.Is(errReports, database.ErrNoResult) {
			return []ReportWithAuthor{}, nil
		}

		return nil, errReports
	}

	return r.addAuthorsToReports(ctx, reports)
}

func (r Reports) Reports(ctx context.Context) ([]ReportWithAuthor, error) {
	reports, errReports := r.repository.GetReports(ctx, steamid.SteamID{})
	if errReports != nil {
		if errors.Is(errReports, database.ErrNoResult) {
			return []ReportWithAuthor{}, nil
		}

		return nil, errReports
	}

	return r.addAuthorsToReports(ctx, reports)
}

func (r Reports) Report(ctx context.Context, curUser personDomain.BaseUser, reportID int32) (ReportWithAuthor, error) {
	report, err := r.repository.GetReport(ctx, reportID)
	if err != nil {
		return ReportWithAuthor{}, err
	}

	author, errAuthor := r.persons.BySteamID(ctx, report.SourceID)
	if errAuthor != nil {
		return ReportWithAuthor{}, errAuthor
	}

	// Only allow users with admin permissions or the author to view.
	if !r.roleAuth.HasPermissionForSteamID(ctx, curUser.GetSteamID(), rolesv1.Permission_PERMISSION_REPORT_ADMIN) && !author.SteamID.Equal(curUser.GetSteamID()) {
		return ReportWithAuthor{}, rpc.ErrPermission
	}

	target, errTarget := r.persons.BySteamID(ctx, report.TargetID)
	if errTarget != nil {
		return ReportWithAuthor{}, errTarget
	}

	return ReportWithAuthor{
		Author:  author.Core(),
		Subject: target.Core(),
		Report:  report,
	}, nil
}

// OtherOpenReports returns unresolved reports filed against the reported
// player (subject), excluding excludeReportID. Reports filed by other users
// are only visible to users with report admin permission.
func (r Reports) OtherOpenReports(
	ctx context.Context,
	curUser personDomain.BaseUser,
	subjectID steamid.SteamID,
	excludeReportID int32,
) ([]ReportWithAuthor, error) {
	if !r.roleAuth.HasPermissionForSteamID(ctx, curUser.GetSteamID(), rolesv1.Permission_PERMISSION_REPORT_ADMIN) {
		return []ReportWithAuthor{}, nil
	}

	reports, errReports := r.repository.GetOpenReportsBySubject(ctx, subjectID, excludeReportID)
	if errReports != nil {
		if errors.Is(errReports, database.ErrNoResult) {
			return []ReportWithAuthor{}, nil
		}

		return nil, errReports
	}

	if len(reports) == 0 {
		return []ReportWithAuthor{}, nil
	}

	return r.addAuthorsToReports(ctx, reports)
}

func (r Reports) ReportBySteamID(ctx context.Context, authorID steamid.SteamID, steamID steamid.SteamID) (Report, error) {
	return r.repository.GetReportBySteamID(ctx, authorID, steamID)
}

// Messages returns the messages for a report. When the anonymized moderator
// feature is enabled, moderator authored messages are anonymized for
// non-moderator viewers, while moderator viewers keep the real author and
// are shown the assigned persona for reference.
func (r Reports) Messages(ctx context.Context, reportID int32, viewer personDomain.BaseUser) ([]ReportMessage, error) {
	messages, errMessages := r.repository.GetReportMessages(ctx, reportID)
	if errMessages != nil {
		return nil, errMessages
	}

	if !r.anonmod.Enabled() {
		return messages, nil
	}

	viewerIsMod := r.roleAuth.HasPermissionForSteamID(ctx, viewer.GetSteamID(), reportModeratorPerms...)

	modCache := make(map[steamid.SteamID]bool)
	isModAuthor := func(author steamid.SteamID) bool {
		if cached, ok := modCache[author]; ok {
			return cached
		}

		isMod := r.roleAuth.HasPermissionForSteamID(ctx, author, reportModeratorPerms...)
		modCache[author] = isMod

		return isMod
	}

	for i := range messages {
		msg := &messages[i]

		if !msg.AuthorID.Valid() || !isModAuthor(msg.AuthorID) {
			continue
		}

		identity, errIdentity := r.anonmod.Identity(ctx, AnonmodIssueTypeReport, reportID, msg.AuthorID)
		if errIdentity != nil {
			// Fail closed: a missing persona must never leak the real author.
			return nil, errIdentity
		}

		if viewerIsMod {
			msg.AnonPersonaname = identity.AnonName
			msg.AnonAvatarhash = identity.AnonAvatarHash

			continue
		}

		msg.AuthorID = steamid.SteamID{}
		msg.Personaname = identity.AnonName
		msg.Avatarhash = identity.AnonAvatarHash
	}

	return messages, nil
}

func (r Reports) MessageByID(ctx context.Context, reportMessageID int32) (ReportMessage, error) {
	return r.repository.GetReportMessageByID(ctx, reportMessageID)
}

func (r Reports) DropMessage(ctx context.Context, curUser personDomain.BaseUser, reportMessageID int32) error {
	existing, errExist := r.repository.GetReportMessageByID(ctx, reportMessageID)
	if errExist != nil {
		return errExist
	}

	if !r.roleAuth.HasPermissionForSteamID(ctx, curUser.GetSteamID(), rolesv1.Permission_PERMISSION_REPORT_ADMIN) && !existing.AuthorID.Equal(curUser.GetSteamID()) {
		return rpc.ErrPermission
	}

	if err := r.repository.DropReportMessage(ctx, &existing); err != nil {
		return err
	}

	go r.notif.Send(notification.NewDiscord(r.logChannel,
		DeleteReportMessage(existing, curUser)))

	slog.Info("Deleted report message", slog.Int("report_message_id", int(reportMessageID)))

	return nil
}

func (r Reports) Drop(ctx context.Context, report *Report) error {
	return r.repository.DropReport(ctx, report)
}

func (r Reports) Save(ctx context.Context, currentUser personDomain.BaseUser, req RequestReportCreate) (ReportWithAuthor, error) {
	if req.Description == "" || len(req.Description) < 10 {
		return ReportWithAuthor{}, fmt.Errorf("%w: description", httphelper.ErrParamInvalid)
	}

	// Server initiated requests will have a sourceID set by the server
	// Web based reports the source should not be set, the reporter will be taken from the
	// current session information instead to avoid forging.
	if !req.SourceID.Valid() {
		req.SourceID = currentUser.GetSteamID()
	}

	if !req.SourceID.Valid() {
		return ReportWithAuthor{}, fmt.Errorf("%w: source_id", httphelper.ErrParamInvalid)
	}

	if !req.TargetID.Valid() {
		return ReportWithAuthor{}, fmt.Errorf("%w: target_id", httphelper.ErrParamInvalid)
	}

	if req.SourceID.Int64() == req.TargetID.Int64() {
		return ReportWithAuthor{}, fmt.Errorf("%w: cannot report self", httphelper.ErrParamInvalid)
	}

	personSource, errSource := r.persons.GetOrCreatePersonBySteamID(ctx, req.SourceID)
	if errSource != nil {
		return ReportWithAuthor{}, errSource
	}

	personTarget, errTarget := r.persons.GetOrCreatePersonBySteamID(ctx, req.TargetID)
	if errTarget != nil {
		return ReportWithAuthor{}, errTarget
	}

	// Ensure the user doesn't already have an open report against the user
	existing, errReports := r.ReportBySteamID(ctx, personSource.SteamID, req.TargetID)
	if errReports != nil {
		if !errors.Is(errReports, database.ErrNoResult) {
			return ReportWithAuthor{}, errReports
		}
	}

	if existing.ReportID > 0 {
		return ReportWithAuthor{}, ErrReportExists
	}
	var demo *demo.File
	if req.DemoID > 0 {
		foundDemo, errDemo := r.demos.GetDemoByID(ctx, req.DemoID)
		if errDemo != nil {
			return ReportWithAuthor{}, errDemo
		}
		demo = foundDemo
	}

	// TODO encapsulate all operations in single tx
	report := NewReport()
	report.SourceID = req.SourceID
	report.ReportStatus = Opened
	report.Description = req.Description
	report.TargetID = req.TargetID
	report.Reason = req.Reason
	report.ReasonText = req.ReasonText
	report.DemoID = req.DemoID
	report.DemoTick = req.DemoTick
	report.PersonMessageID = req.PersonMessageID

	if err := r.repository.SaveReport(ctx, &report); err != nil {
		return ReportWithAuthor{}, err
	}

	slog.Info("New report created", slog.Int64("report_id", int64(report.ReportID)))

	if demo != nil && demo.DemoID > 0 && !demo.Archive {
		if errMark := r.demos.MarkArchived(ctx, demo); errMark != nil {
			slog.Error("Failed to mark demo as archived", slog.String("error", errMark.Error()))
		}
	}

	newReport, errReport := r.Report(ctx, currentUser, report.ReportID)
	if errReport != nil {
		return ReportWithAuthor{}, errReport
	}

	go r.notif.Send(notification.NewDiscord(r.logChannel, newInGameReportResponse(newReport)))
	go r.notif.Send(notification.NewSiteGroupNotificationWithAuthor(
		[]rolesv1.Permission{rolesv1.Permission_PERMISSION_BAN_READ},
		notification.Info,
		fmt.Sprintf("A new report was created. Author: %s, Target: %s", currentUser.GetName(), personTarget.GetName()),
		link.Path(newReport),
		currentUser,
	))

	return newReport, nil
}

func (r Reports) EditMessage(ctx context.Context, reportMessageID int32, curUser personDomain.BaseUser, req RequestMessageBodyMD) (ReportMessage, error) {
	if reportMessageID <= 0 {
		return ReportMessage{}, httphelper.ErrParamInvalid
	}

	existing, errExist := r.MessageByID(ctx, reportMessageID)
	if errExist != nil {
		return ReportMessage{}, errExist
	}

	if !r.roleAuth.HasPermissionForSteamID(ctx, curUser.GetSteamID(), rolesv1.Permission_PERMISSION_REPORT_ADMIN) && !existing.AuthorID.Equal(curUser.GetSteamID()) {
		return ReportMessage{}, rpc.ErrPermission
	}

	req.BodyMD = strings.TrimSpace(req.BodyMD)

	if req.BodyMD == "" {
		return ReportMessage{}, httphelper.ErrInvalidParameter
	}

	if req.BodyMD == existing.MessageMD {
		return ReportMessage{}, database.ErrDuplicate // TODO replace
	}

	existing.MessageMD = req.BodyMD

	if errSave := r.repository.SaveReportMessage(ctx, &existing); errSave != nil {
		return ReportMessage{}, errSave
	}

	r.notif.Send(notification.NewDiscord(r.logChannel,
		EditReportMessageResponse(req.BodyMD, existing.MessageMD,
			link.Path(existing), curUser, link.Path(curUser))))

	slog.Info("Report message edited", slog.Int("report_message_id", int(reportMessageID)))

	return r.MessageByID(ctx, reportMessageID)
}

func (r Reports) CreateMessage(ctx context.Context, reportID int32, curUser personDomain.BaseUser, req RequestMessageBodyMD) (ReportMessage, error) {
	req.BodyMD = strings.TrimSpace(req.BodyMD)

	if req.BodyMD == "" {
		return ReportMessage{}, httphelper.ErrParamInvalid
	}

	report, errReport := r.Report(ctx, curUser, reportID)
	if errReport != nil {
		return ReportMessage{}, errReport
	}

	msg := NewReportMessage(reportID, curUser.GetSteamID(), req.BodyMD)
	if err := r.repository.SaveReportMessage(ctx, &msg); err != nil {
		return ReportMessage{}, err
	}

	report.UpdatedOn = time.Now()

	if errSave := r.repository.SaveReport(ctx, &report.Report); errSave != nil {
		return ReportMessage{}, errSave
	}

	go r.notif.Send(notification.NewDiscord(r.logChannel, NewReportMessageResponse(report, msg, curUser)))

	r.notif.Send(notification.NewSiteGroupNotificationWithAuthor(
		[]rolesv1.Permission{rolesv1.Permission_PERMISSION_BAN_READ},
		notification.Info,
		"A new report reply has been posted. Author: "+curUser.GetName(),
		link.Path(report),
		curUser,
	))

	if report.Author.SteamID != curUser.GetSteamID() {
		r.notif.Send(notification.NewSiteUser(
			[]steamid.SteamID{report.Author.SteamID},
			notification.Info,
			"A new report reply has been posted",
			link.Path(report),
		))
	}

	sid := curUser.GetSteamID()
	slog.Info("New report message created",
		slog.Int64("report_id", int64(reportID)), slog.String("steam_id", sid.String()))

	// Moderators see the persona their reply is publicly displayed under.
	if r.anonmod.Enabled() && r.roleAuth.HasPermissionForSteamID(ctx, sid, reportModeratorPerms...) {
		if identity, errIdentity := r.anonmod.Identity(ctx, AnonmodIssueTypeReport, reportID, sid); errIdentity == nil {
			msg.AnonPersonaname = identity.AnonName
			msg.AnonAvatarhash = identity.AnonAvatarHash
		}
	}

	return msg, nil
}
