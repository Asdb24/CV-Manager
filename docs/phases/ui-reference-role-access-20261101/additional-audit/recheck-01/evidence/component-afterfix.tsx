import React from 'react';
import { createRoot } from 'react-dom/client';
import { UIProvider } from '../../../../packages/ui/src/index';
import { CandidateWorkspace } from '../../../../apps/desktop/src/candidates/workspace';
import { StaffAccounts } from '../../../../apps/desktop/src/accounts/workspace';
import { MemorySessionState } from '../../../../packages/api-client/src/session';

// Transport-only synthetic test. No HTTP server, API, DB or real account exists.
const identity = {
  instance_id: 'synthetic-instance', tenant_id: 'synthetic-tenant',
  user_id: 'synthetic-admin', session_id: 'synthetic-session',
  role: 'admin', login_name: 'synthetic-auditor-admin',
  expires_at: '2099-01-01T00:00:00Z',
};
const session = new MemorySessionState({ instanceId: identity.instance_id,
  realmKey: 'synthetic-audit', mode: 'standalone', origin: 'http://127.0.0.1:65533', timeoutMs: 1000 });
session.accept(session.ticket(), { token: 'synthetic-not-a-real-session', identity } as any);
const constraints = { password_min_characters: 12, password_max_characters: 128,
  login_min_characters: 3, login_max_characters: 32, login_pattern: '^[a-z][a-z0-9-]{2,31}$',
  page_size: 1, staff_limit: 10 };
const metadata = { identity, permissions: ['staff.manage', 'candidate.read', 'candidate.write'],
  constraints, assignable_roles: [{ value: 'admin', label: 'Quản trị' }, { value: 'recruiter', label: 'Nhân viên tuyển dụng' }] };
const calls: any[] = [];
const admin = { user_id: 'synthetic-admin', login_name: 'synthetic-auditor-admin', role: 'admin', active: true, revision: 1 };
const employee = { user_id: 'synthetic-employee', login_name: 'synthetic-second-page', role: 'recruiter', active: true, revision: 1 };
let employeeRevision = 1;
session.client = (() => ({
  GET: async (path: string, options: any) => {
    calls.push({ method: 'GET', path, after: options?.params?.query?.after ?? null });
    const data = path === '/staff/v1/access' ? structuredClone(metadata)
      : options?.params?.query?.after ? [{ ...employee, revision: employeeRevision }] : [admin];
    return { data, response: new Response(null, { status: 200 }) };
  },
  POST: async (path: string, options: any) => {
    calls.push({ method: 'POST', path, expected_revision: options.body.expected_revision, role: options.body.role, key: options.params.header['Idempotency-Key'] });
    employeeRevision = 2;
    return options.body.expected_revision === 1
      ? { error: { code: 'REVISION_CONFLICT' }, response: new Response(null, { status: 409 }) }
      : { data: { ...employee, revision: 3, role: options.body.role, active: options.body.active }, response: new Response(null, { status: 200 }) };
  },
})) as any;
const record = (id: string, name: string) => ({
  id, scope_id: `${id}-scope`, revision: 1, privacy_epoch: `${id}-epoch`, display_name: name,
  email: `${id}@synthetic.example.invalid`, phone: null,
  source_kind: 'staff_entry', source_description: 'SYNTHETIC source assertion', policy_pins: [],
  consent_expires_at: '2099-01-01T00:00:00Z', consent_status: 'active', archived_at: null,
  eligibility: { can_edit: true, can_archive: true, can_restore: false, can_withdraw: true,
    can_request_erasure: false, actual_erasure: 'later_owner_required' }, score: null,
});
const stable = record('synthetic-stable', 'SYNTHETIC Stable selected person');
const duplicate = record('synthetic-duplicate', 'SYNTHETIC Withdrawn duplicate name');
let withdrawn = false;
let failDuplicates = false;
const client = {
  metadata: async () => ({ policies: [], source_kinds: ['staff_entry'], constraints: {
    version: 'candidate-v1', name_characters: 200, email_characters: 320, phone_characters: 64,
    source_characters: 2000, reason_characters: 1000, search_characters: 200, page_size: 10,
    max_page_size: 20, duplicate_limit: 10 }, next_after: null, actual_erasure: 'later_owner_required' }),
  list: async () => {
    calls.push({ method: 'list', withdrawn });
    return { items: [stable, withdrawn ? { ...duplicate, display_name: null, email: null, source_description: null, consent_status: 'withdrawn' } : duplicate], next_after: null, limit: 10 };
  },
  get: async () => { calls.push({ method: 'get' }); return structuredClone(stable); },
  history: async () => { calls.push({ method: 'history' }); return { items: [], next_after_revision: null, limit: 10 }; },
  duplicates: async () => {
    calls.push({ method: 'duplicates', withdrawn, failDuplicates });
    if (failDuplicates) throw new Error('SYNTHETIC_DUPLICATE_TRANSPORT_UNAVAILABLE');
    return { items: withdrawn ? [] : [{ id: duplicate.id, display_name: duplicate.display_name, matched_fields: ['email'] }], limit: 10, automatic_merge: false };
  },
};
let root: ReturnType<typeof createRoot> | undefined;
const audit = {
  calls,
  mount(mode: string) {
    root?.unmount();
    document.body.innerHTML = '<div id="root"></div>';
    root = createRoot(document.getElementById('root')!);
    root.render(<UIProvider appearance="reference">{mode === 'candidate'
      ? <CandidateWorkspace session={session} client={client as any}
          access={{ configuration: { company_ui: { session_recheck_ms: 3_600_000 } } } as any}
          selectedId={stable.id} onSelect={() => {}} blocked={false} />
      : <StaffAccounts session={session} blocked={false} recheckMs={3_600_000} />}</UIProvider>);
  },
  withdrawDuplicate() { withdrawn = true; window.dispatchEvent(new Event('focus')); },
  failDuplicateRefresh() { failDuplicates = true; window.dispatchEvent(new Event('focus')); },
  async expectedDuplicates() { return client.duplicates(); },
};
(window as any).audit = audit;
