import type * as Real from "./screens";

/**
 * TEMPORARY INTEGRATION BOUNDARY, removed in 3E-4 (docs/3e-4-integration-inventory.md).
 *
 * Stand-in for ./screens in the integrated build (next.config.ts). Every route there renders the
 * unavailable state first, so these are never called; they exist so the build compiles without
 * any screen.
 */
const none = () => null;

export const AccessScreen = none as unknown as typeof Real.AccessScreen;
export const AiOperationsScreen = none as unknown as typeof Real.AiOperationsScreen;
export const ApprovalDetail = none as unknown as typeof Real.ApprovalDetail;
export const ApprovalsScreen = none as unknown as typeof Real.ApprovalsScreen;
export const AuditDetail = none as unknown as typeof Real.AuditDetail;
export const AuditList = none as unknown as typeof Real.AuditList;
export const ConfigDetail = none as unknown as typeof Real.ConfigDetail;
export const ConfigList = none as unknown as typeof Real.ConfigList;
export const FinanceScreen = none as unknown as typeof Real.FinanceScreen;
export const HomeScreen = none as unknown as typeof Real.HomeScreen;
export const IncidentDetail = none as unknown as typeof Real.IncidentDetail;
export const InfrastructureScreen = none as unknown as typeof Real.InfrastructureScreen;
export const OrganizationsScreen = none as unknown as typeof Real.OrganizationsScreen;
export const RecoveryScreen = none as unknown as typeof Real.RecoveryScreen;
export const ReleasesScreen = none as unknown as typeof Real.ReleasesScreen;
export const SecurityEventDetail = none as unknown as typeof Real.SecurityEventDetail;
export const SecurityScreen = none as unknown as typeof Real.SecurityScreen;
export const StaffScreen = none as unknown as typeof Real.StaffScreen;
export const SupportScreen = none as unknown as typeof Real.SupportScreen;
export const WalkthroughsScreen = none as unknown as typeof Real.WalkthroughsScreen;
export const AuthFlow = none as unknown as typeof Real.AuthFlow;
export const Shell = none as unknown as typeof Real.Shell;
export const PreviewConsole = none as unknown as typeof Real.PreviewConsole;
