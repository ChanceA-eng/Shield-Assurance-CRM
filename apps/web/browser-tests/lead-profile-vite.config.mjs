import { fileURLToPath } from 'node:url';
import { leadResearchFacts } from '../src/lib/lead-research-facts';
import { profileSamples, sampleDossier } from './lead-profile-fixtures';

export default {
  esbuild: { jsx: 'automatic' },
  resolve: { alias: [
    { find: 'next/server', replacement: fileURLToPath(new URL('./lead-profile-next-server-fixture.ts', import.meta.url)) },
    { find: 'next/navigation', replacement: fileURLToPath(new URL('./lead-profile-navigation-fixture.ts', import.meta.url)) },
    { find: 'next/link', replacement: fileURLToPath(new URL('./policy-next-link-fixture.tsx', import.meta.url)) },
  ] },
  plugins: [{
    name: 'local-lead-profile-samples',
    configureServer(server) {
      server.middlewares.use('/api', (request, response) => {
        const url = new URL(request.url ?? '/', 'http://localhost');
        const path = url.pathname;
        const sample = profileSamples.find((item) => path.includes(item.lead.id)) ?? profileSamples[0];
        let value;
        let status = 200;
        if (request.method === 'POST' && path.endsWith('/draft-outreach')) value = {
          points: ['Confirm the requested coverage and renewal timing.', 'Review the submitted details before recommending changes.'],
          cited_signals: ['Submitted profile'], dossier_requested: false, dossier_facts_included: [],
        };
        else if (path === '/intelligence/business-research' || path.endsWith('/enrich')) {
          status = 409; value = { message: 'Research is disabled in this sample preview.' };
        }
        else if (request.method !== 'GET') {
          status = 409; value = { message: 'Sample preview only. Changes and messages are not saved or sent.' };
        }
        else if (path === '/agency/time-zone') value = { time_zone: 'America/Phoenix' };
        else if (path === '/agency/sender') value = { enabled: false, name: 'Sample agent', email: null, status: 'Preview only' };
        else if (path === '/record-contact-preference') value = { do_not_contact: false, inherited: false };
        else if (path === '/outreach/enroll') value = { enrollment: null };
        else if (path === '/outreach/profile') value = { profile: {
          interests: '', priorities: '', objections: '', next_step: '', source: '', confirmed_on: '',
          preferred_channel: 'unknown', template: 'auto',
        } };
        else if (path === '/agency/assignment') value = {
          can_assign: true, agent_user_id: null, csr_user_id: null,
          members: [{ user_id: 'sample-agent', email: 'agent@example.invalid', team_name: 'Sample agent', active: true }],
        };
        else if (path === '/intelligence/dossier') value = sampleDossier(url.searchParams.get('id') ?? '');
        else if (path.endsWith('/research-facts')) value = { facts: leadResearchFacts(sample.findings ? {
          business: { observations: [{ source: 'fmcsa_census', record_id: 'sample', source_as_of: '2026-12-10' }] },
          job: { result: { insights: [{ kind: 'fact', text: 'Reported power units: 3. This is not an employee count or proof of a current policy.',
            sources: ['fmcsa_census:sample'] }], context: [{ label: 'Operating status (reported)', value: 'Active',
            url: 'https://example.invalid/record', fetched_at: '2026-12-17T17:00:00Z' }] } },
        } : { business: null, job: null }) };
        else if (/^\/leads\/[^/]+$/.test(path)) value = { ...sample.lead, intake_event_ids: [] };
        else if (path.endsWith('/workspace')) value = { clientId: null, clientName: null };
        else if (path.endsWith('/conversation')) value = { clientId: null, items: [], nextOffset: null };
        else if (path.endsWith('/prospecting-cadence')) value = { cadence: null, can_manage: false, can_cancel: false };
        else if (path.endsWith('/tags')) value = [{ id: 'sample-tag', tag: sample.lead.source }];
        else if (path.endsWith('/collaboration')) value = {
          lead: { ...sample.lead, agent_user_id: null, revision: 1 },
          members: [{ user_id: 'sample-agent', email: 'agent@example.invalid', team_name: 'Sample agent' }], notes: [], appointments: [],
        };
        else if (['/interactions', '/tasks', '/record-assets', '/quote-options', '/communication-log', '/communication-log/delivery'].includes(path)) value = [];
        else if (path === '/questionnaires') value = url.searchParams.get('action') === 'context'
          ? { name: sample.lead.full_name, email: sample.lead.email } : [];
        else {
          status = 503; value = { message: `Sample preview does not implement ${path}.` };
        }
        response.statusCode = status;
        response.setHeader('Content-Type', 'application/json');
        response.end(JSON.stringify(value));
      });
    },
  }],
};
