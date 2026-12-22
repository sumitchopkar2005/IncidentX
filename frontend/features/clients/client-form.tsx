'use client';

import { Field, Input, Select, Switch, Textarea } from '@/components/ui';

export interface ClientDraft {
  name: string;
  code: string;
  industry: string;
  description: string;
  contactPerson: string;
  contactEmail: string;
  contactPhone: string;
  active: boolean;
}

export const EMPTY_CLIENT_DRAFT: ClientDraft = {
  name: '',
  code: '',
  industry: '',
  description: '',
  contactPerson: '',
  contactEmail: '',
  contactPhone: '',
  active: true,
};

export function ClientFields({ draft, onChange, codeDisabled = false }: { draft: ClientDraft; onChange: (next: ClientDraft) => void; codeDisabled?: boolean }) {
  const set = <K extends keyof ClientDraft>(key: K, value: ClientDraft[K]) => onChange({ ...draft, [key]: value });
  return (
    <div className="space-y-3.5">
      <div className="grid gap-3.5 sm:grid-cols-2">
        <Field label="Client name" htmlFor="client-name" required><Input id="client-name" value={draft.name} onChange={(e) => set('name', e.target.value)} placeholder="Alpha Financial Group" /></Field>
        <Field label="Client code" htmlFor="client-code" required hint="2–20 characters: letters, numbers, hyphen or underscore. Used by webhook payloads.">
          <Input id="client-code" value={draft.code} onChange={(e) => set('code', e.target.value.toUpperCase())} placeholder="ALPHA" disabled={codeDisabled} className="font-mono uppercase" />
        </Field>
      </div>
      <div className="grid gap-3.5 sm:grid-cols-2">
        <Field label="Industry" htmlFor="client-industry" required><Input id="client-industry" value={draft.industry} onChange={(e) => set('industry', e.target.value)} placeholder="Financial Services" /></Field>
        <Field label="Status" htmlFor="client-active" hint="Inactive clients cannot receive new incidents. Historical records are preserved.">
          <div className="flex h-9 items-center gap-2 rounded-md border border-input px-3">
            <Switch id="client-active" checked={draft.active} onCheckedChange={(checked) => set('active', checked)} />
            <span className="text-xs">{draft.active ? 'Active' : 'Inactive'}</span>
          </div>
        </Field>
      </div>
      <div className="grid gap-3.5 sm:grid-cols-3">
        <Field label="Contact person" htmlFor="client-contact" required><Input id="client-contact" value={draft.contactPerson} onChange={(e) => set('contactPerson', e.target.value)} placeholder="Full name" /></Field>
        <Field label="Contact email" htmlFor="client-email" required><Input id="client-email" type="email" value={draft.contactEmail} onChange={(e) => set('contactEmail', e.target.value)} placeholder="contact@client.example" /></Field>
        <Field label="Contact phone" htmlFor="client-phone"><Input id="client-phone" value={draft.contactPhone} onChange={(e) => set('contactPhone', e.target.value)} placeholder="+1-555-0100" /></Field>
      </div>
      <Field label="Description" htmlFor="client-description"><Textarea id="client-description" rows={3} value={draft.description} onChange={(e) => set('description', e.target.value)} placeholder="Services, operating context, and support notes…" /></Field>
    </div>
  );
}

export function clientPayload(draft: ClientDraft) {
  return {
    name: draft.name.trim(),
    code: draft.code.trim().toUpperCase(),
    industry: draft.industry.trim(),
    description: draft.description.trim() || null,
    contactPerson: draft.contactPerson.trim(),
    contactEmail: draft.contactEmail.trim(),
    contactPhone: draft.contactPhone.trim() || null,
    active: draft.active,
  };
}
