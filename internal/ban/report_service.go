package ban

import (
	"context"
	"errors"

	"connectrpc.com/connect"
	"github.com/leighmacdonald/gbans/internal/ban/reason"
	v1 "github.com/leighmacdonald/gbans/internal/ban/v1"
	"github.com/leighmacdonald/gbans/internal/ban/v1/banv1connect"
	"github.com/leighmacdonald/gbans/internal/database"
	"github.com/leighmacdonald/gbans/internal/domain/person"
	"github.com/leighmacdonald/gbans/internal/httphelper"
	"github.com/leighmacdonald/gbans/internal/opengraph"
	personv1 "github.com/leighmacdonald/gbans/internal/person/v1"
	rolesv1 "github.com/leighmacdonald/gbans/internal/roles/v1"
	"github.com/leighmacdonald/gbans/internal/rpc"
	"github.com/leighmacdonald/steamid/v4/steamid"
	"google.golang.org/protobuf/types/known/emptypb"
	"google.golang.org/protobuf/types/known/timestamppb"
)

type ReportService struct {
	// banv1connect.UnimplementedReportServiceHandler

	reports  Reports
	roleAuth *rpc.RoleAuth
}

func NewReportService(reports Reports, openGraph *opengraph.Repository, roleAuth *rpc.RoleAuth, authMiddleware *rpc.Middleware, option ...connect.HandlerOption) rpc.Service {
	pattern, handler := banv1connect.NewReportServiceHandler(ReportService{reports: reports, roleAuth: roleAuth}, option...)

	openGraph.Register("/admin/reports", opengraph.Static("Reports", "Manage player reports."))
	openGraph.Register("/report", opengraph.Static("Create Report", "Create a new player report."))
	openGraph.Register("/report/{report_id}", openGraphReportTags)

	authMiddleware.ServerUserRoute(banv1connect.ReportServiceReportCreateProcedure,
		rpc.NewServerAuthenticator(), roleAuth.WithOneOf(rolesv1.Permission_PERMISSION_REPORT_CREATE))
	authMiddleware.UserRoute(banv1connect.ReportServiceReportProcedure, roleAuth.WithOneOf(rolesv1.Permission_PERMISSION_REPORT_READ))
	authMiddleware.UserRoute(banv1connect.ReportServiceReportStatusEditProcedure,
		roleAuth.WithOneOf(rolesv1.Permission_PERMISSION_REPORT_WRITE, rolesv1.Permission_PERMISSION_REPORT_ADMIN))
	authMiddleware.UserRoute(banv1connect.ReportServiceUserReportsProcedure, roleAuth.WithOneOf(rolesv1.Permission_PERMISSION_REPORT_CREATE))
	authMiddleware.UserRoute(banv1connect.ReportServiceReportMessagesProcedure, roleAuth.WithOneOf(rolesv1.Permission_PERMISSION_REPORT_READ))
	authMiddleware.UserRoute(banv1connect.ReportServiceReportMessageCreateProcedure, roleAuth.WithOneOf(rolesv1.Permission_PERMISSION_REPORT_CREATE))
	authMiddleware.UserRoute(banv1connect.ReportServiceReportMessageEditProcedure, roleAuth.WithOneOf(rolesv1.Permission_PERMISSION_REPORT_READ))
	authMiddleware.UserRoute(banv1connect.ReportServiceReportMessageDeleteProcedure, roleAuth.WithOneOf(rolesv1.Permission_PERMISSION_REPORT_READ))
	authMiddleware.UserRoute(banv1connect.ReportServiceReportsProcedure, roleAuth.WithOneOf(rolesv1.Permission_PERMISSION_REPORT_ADMIN))

	return rpc.Service{Pattern: pattern, Handler: handler}
}

func (s ReportService) ReportCreate(ctx context.Context, req *v1.ReportCreateRequest) (*v1.ReportCreateResponse, error) {
	// A logged-in user cannot forge the reporter. The SourceMod plugin
	// authenticates as a server and supplies the reporting player explicitly.
	sourceID := steamid.New(req.GetSourceId())
	var actor person.BaseUser = person.Core{SteamID: sourceID}
	if user := rpc.UserInfoFromCtx(ctx); user != nil {
		sourceID = user.SteamID
		actor = *user
	}

	report, errReportSave := s.reports.Save(ctx, actor, RequestReportCreate{
		SourceID:        sourceID,
		TargetID:        steamid.New(req.GetTargetId()),
		Description:     req.GetDescription(),
		Reason:          reason.Reason(req.GetReason()),
		ReasonText:      req.GetReasonText(),
		DemoID:          req.GetDemoId(),
		DemoTick:        req.GetDemoTick(),
		PersonMessageID: req.GetPersonMessageId(),
	})
	if errReportSave != nil {
		if errors.Is(errReportSave, ErrReportExists) {
			return nil, connect.NewError(connect.CodeAlreadyExists, rpc.ErrExists)
		}

		return nil, connect.NewError(connect.CodeInternal, rpc.ErrInternal)
	}

	return &v1.ReportCreateResponse{Report: toReportWithAuthor(report)}, nil
}

func (s ReportService) Report(ctx context.Context, req *v1.ReportRequest) (*v1.ReportResponse, error) {
	user := rpc.UserInfoFromCtx(ctx)
	report, errReport := s.reports.Report(ctx, user, req.GetReportId())
	if errReport != nil {
		if errors.Is(errReport, database.ErrNoResult) {
			return nil, connect.NewError(connect.CodeNotFound, rpc.ErrNotFound)
		}

		return nil, connect.NewError(connect.CodeInternal, rpc.ErrInternal)
	}

	resp := &v1.ReportResponse{Report: toReportWithAuthor(report)}

	// The list is other open reports filed against the report's subject (the
	// reported player), not reports authored by the reporter.
	otherReports, errOther := s.reports.OtherOpenReports(ctx, user, report.Subject.SteamID, report.ReportID)
	if errOther != nil {
		return nil, connect.NewError(connect.CodeInternal, rpc.ErrInternal)
	}

	resp.OtherOpenReports = make([]*v1.ReportWithAuthor, len(otherReports))
	for idx, other := range otherReports {
		resp.OtherOpenReports[idx] = toReportWithAuthor(other)
	}

	return resp, nil
}

func (s ReportService) ReportStatusEdit(ctx context.Context, req *v1.ReportStatusEditRequest) (*emptypb.Empty, error) {
	user := rpc.UserInfoFromCtx(ctx)
	_, err := s.reports.SetReportStatus(ctx, req.GetReportId(), user, RequestReportStatusUpdate{
		Status:                ReportStatus(req.GetReportStatus()),
		CloseOtherOpenReports: req.GetCloseOtherOpenReports(),
		OtherReportsMessage:   req.GetOtherReportsMessage(),
	})
	if err != nil {
		if errors.Is(err, httphelper.ErrParamInvalid) {
			return nil, connect.NewError(connect.CodeInvalidArgument, rpc.ErrBadRequest)
		}

		return nil, connect.NewError(connect.CodeInternal, rpc.ErrInternal)
	}

	return &emptypb.Empty{}, nil
}

func (s ReportService) UserReports(ctx context.Context, _ *v1.UserReportsRequest) (*v1.UserReportsResponse, error) {
	user := rpc.UserInfoFromCtx(ctx)
	reports, errReports := s.reports.BySteamID(ctx, user.GetSteamID())
	if errReports != nil {
		return nil, connect.NewError(connect.CodeInternal, rpc.ErrInternal)
	}

	resp := v1.UserReportsResponse{Reports: make([]*v1.ReportWithAuthor, len(reports))}
	for idx, report := range reports {
		resp.Reports[idx] = toReportWithAuthor(report)
	}

	return &resp, nil
}

func (s ReportService) Reports(ctx context.Context, _ *emptypb.Empty) (*v1.ReportsResponse, error) {
	reports, errReports := s.reports.Reports(ctx)
	if errReports != nil {
		return nil, connect.NewError(connect.CodeInternal, rpc.ErrInternal)
	}

	resp := v1.ReportsResponse{Reports: make([]*v1.ReportWithAuthor, len(reports))}
	for idx, report := range reports {
		resp.Reports[idx] = toReportWithAuthor(report)
	}

	return &resp, nil
}

func (s ReportService) ReportMessages(ctx context.Context, req *v1.ReportMessagesRequest) (*v1.ReportMessagesResponse, error) {
	user := rpc.UserInfoFromCtx(ctx)
	report, errGetReport := s.reports.Report(ctx, user, req.GetReportId())
	if errGetReport != nil {
		if errors.Is(errGetReport, database.ErrNoResult) {
			return nil, connect.NewError(connect.CodeNotFound, rpc.ErrNotFound)
		}

		return nil, connect.NewError(connect.CodeInternal, rpc.ErrInternal)
	}

	allowed := steamid.Collection{report.SourceID, report.TargetID}
	if !s.roleAuth.HasPermission(ctx, *user, rolesv1.Permission_PERMISSION_BAN_READ) && !allowed.Contains(user.GetSteamID()) {
		return nil, connect.NewError(connect.CodePermissionDenied, rpc.ErrPermission)
	}

	reportMessages, errGetReportMessages := s.reports.Messages(ctx, req.GetReportId(), user)
	if errGetReportMessages != nil {
		return nil, connect.NewError(connect.CodeInternal, rpc.ErrInternal)
	}

	resp := v1.ReportMessagesResponse{Messages: make([]*v1.ReportMessage, len(reportMessages))}
	for idx, reportMessage := range reportMessages {
		resp.Messages[idx] = toReportMessage(reportMessage)
	}

	return &resp, nil
}

func (s ReportService) ReportMessageCreate(ctx context.Context, req *v1.ReportMessageCreateRequest) (*v1.ReportMessageCreateResponse, error) {
	user := rpc.UserInfoFromCtx(ctx)
	msg, errSave := s.reports.CreateMessage(ctx, req.GetReportId(), user, RequestMessageBodyMD{BodyMD: req.GetBodyMd()})
	if errSave != nil {
		return nil, connect.NewError(connect.CodeInternal, rpc.ErrInternal)
	}

	return &v1.ReportMessageCreateResponse{ReportMessage: toReportMessage(msg)}, nil
}

func (s ReportService) ReportMessageEdit(ctx context.Context, req *v1.ReportMessageEditRequest) (*v1.ReportMessageEditResponse, error) {
	user := rpc.UserInfoFromCtx(ctx)
	msg, errMsg := s.reports.EditMessage(ctx, req.GetReportMessageId(), user, RequestMessageBodyMD{BodyMD: req.GetBodyMd()})
	if errMsg != nil {
		return nil, connect.NewError(connect.CodeInternal, rpc.ErrInternal)
	}

	return &v1.ReportMessageEditResponse{Message: toReportMessage(msg)}, nil
}

func (s ReportService) ReportMessageDelete(ctx context.Context, req *v1.ReportMessageDeleteRequest) (*emptypb.Empty, error) {
	user := rpc.UserInfoFromCtx(ctx)
	if err := s.reports.DropMessage(ctx, user, req.GetReportMessageId()); err != nil {
		return nil, connect.NewError(connect.CodeInternal, rpc.ErrInternal)
	}

	return &emptypb.Empty{}, nil
}

func toReportMessage(msg ReportMessage) *v1.ReportMessage {
	return &v1.ReportMessage{
		ReportId:        &msg.ReportID,
		ReportMessageId: &msg.ReportMessageID,
		AuthorId:        new(msg.AuthorID.Int64()),
		MessageMd:       &msg.MessageMD,
		Deleted:         &msg.Deleted,
		CreatedOn:       timestamppb.New(msg.CreatedOn),
		UpdatedOn:       timestamppb.New(msg.UpdatedOn),
		PersonaName:     &msg.Personaname,
		AvatarHash:      &msg.Avatarhash,
		AnonPersonaName: new(msg.AnonPersonaname),
		AnonAvatarHash:  new(msg.AnonAvatarhash),
	}
}

func toReportWithAuthor(report ReportWithAuthor) *v1.ReportWithAuthor {
	return &v1.ReportWithAuthor{
		Report:  toReport(report.Report),
		Author:  toPersonCore(report.Author),
		Subject: toPersonCore(report.Subject),
	}
}

func toPersonCore(person person.Core) *personv1.PersonCore {
	return &personv1.PersonCore{
		SteamId:     new(person.SteamID.Int64()),
		Permissions: person.Permissions,
		Name:        new(person.GetName()),
		AvatarHash:  new(string(person.GetAvatar())),
		DiscordId:   new(person.GetDiscordID()),
		VacBans:     new(person.GetVACBans()),
		GameBans:    new(person.GetGameBans()),
		BanId:       &person.BanID,
		TimeCreated: timestamppb.New(person.GetTimeCreated()),
	}
}

func stringsToPermissions(perms []string) []rolesv1.Permission {
	permissions := make([]rolesv1.Permission, 0, len(perms))
	for _, perm := range perms {
		permissions = append(permissions, rolesv1.Permission(rolesv1.Permission_value[perm]))
	}

	return permissions
}

func toReport(report Report) *v1.Report {
	return &v1.Report{
		ReportId:        &report.ReportID,
		SourceId:        new(report.SourceID.Int64()),
		TargetId:        new(report.TargetID.Int64()),
		Description:     &report.Description,
		ReportStatus:    new(v1.ReportStatus(report.ReportStatus)), //nolint:gosec
		Reason:          new(v1.BanReason(report.Reason)),          //nolint:gosec
		ReasonText:      &report.ReasonText,
		Deleted:         &report.Deleted,
		DemoTick:        &report.DemoTick,
		DemoId:          &report.DemoID,
		PersonMessageId: &report.PersonMessageID,
		CreatedOn:       timestamppb.New(report.CreatedOn),
		UpdatedOn:       timestamppb.New(report.UpdatedOn),
	}
}
