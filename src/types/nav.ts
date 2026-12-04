export type NavTab =
  | 'overview'
  | 'live'
  | 'qbite-infra'
  | 'topology'
  | 'inbox'
  | 'triage'
  | 'scenarios'
  | 'incidents'
  | 'investigation'
  | 'root-cause'
  | 'copilot'
  | 'runbooks'
  | 'recovery'
  | 'approvals'
  | 'tickets'
  | 'audit'
  | 'scorecard'
  | 'analytics'
  | 'history'
  | 'integration'
  | 'settings'
  | 'logs'
  | 'health';

export interface NavNavigateOptions {
  severityFilter?: string;
  categoryFilter?: string;
  statusFilter?: string;
  ticketId?: string;
}

