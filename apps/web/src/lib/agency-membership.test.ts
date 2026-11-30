import { beforeEach, describe, expect, it, vi } from 'vitest';
import { gmailSetupIssues } from './agency-membership';

const requiredGmailSettings = [
  'GOOGLE_CLIENT_ID',
  'GOOGLE_CLIENT_SECRET',
  'GMAIL_OAUTH_REDIRECT_URI',
  'GMAIL_TOKEN_KEYS',
  'GMAIL_TOKEN_KEY_VERSION',
  'GMAIL_PUBSUB_TOPIC',
  'GMAIL_PUBSUB_AUDIENCE',
  'GMAIL_PUBSUB_SERVICE_ACCOUNT',
];

beforeEach(() => {
  vi.unstubAllEnvs();
  vi.stubEnv('CRM_MULTI_AGENT_ENABLED', 'false');
  vi.stubEnv('CRM_GMAIL_ENABLED', 'false');
  for (const name of requiredGmailSettings) vi.stubEnv(name, '');
});

describe('Gmail setup guidance', () => {
  it('gives actionable administrator guidance without exposing deployment flag names', () => {
    const issues = gmailSetupIssues();
    const guidance = issues.join(' ');

    expect(guidance).toContain('Verify agent record access and assignment rules');
    expect(guidance).toContain('Google OAuth client ID is missing from deployment settings.');
    expect(guidance).not.toContain('CRM_MULTI_AGENT_ENABLED');
    expect(guidance).not.toContain('CRM_GMAIL_ENABLED');
  });

  it('reports no setup issues after the rollout and required settings are enabled', () => {
    vi.stubEnv('CRM_MULTI_AGENT_ENABLED', 'true');
    vi.stubEnv('CRM_GMAIL_ENABLED', 'true');
    for (const name of requiredGmailSettings) vi.stubEnv(name, 'configured');

    expect(gmailSetupIssues()).toEqual([]);
  });
});
