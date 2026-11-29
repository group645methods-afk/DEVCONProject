import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Pencil, ShieldCheck, Trash2, UserPlus } from 'lucide-react';
import { Button, Card, CardHeader, FormField, LoadError, Modal, ReasonDialog, SearchInput, Select, StatusBadge, TextArea, TextInput } from '@/components/ui';
import { EmptyRow, Table, TBody, Td, Th, THead, Tr } from '@/components/tables/Table';
import { useAsync } from '@/hooks/useAsync';
import { useAction } from '@/hooks/useAction';
import { useAdminStore } from '@/store/AdminStore';
import { useAuth } from '@/store/AuthStore';
import { eventsService } from '@/services/events';
import type { EventRow, Registration, RegistrationInput } from '@/types';
import { formatDateTime, isValidEmail, PLACEHOLDER } from '@/utils';

/** Participant records (child data). Visible only to roles with registrations.view for this event's chapter. */
export function RegistrationsTab({ event }: { event: EventRow }) {
  const { can } = useAuth();
  const { lookups } = useAdminStore();
  const { run } = useAction();
  const regs = useAsync(() => eventsService.registrations(event.id), [event.id]);
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState('');
  const [editing, setEditing] = useState<Registration | 'new' | null>(null);
  const [deleting, setDeleting] = useState<Registration | null>(null);
  const canManage = can('registrations.manage') && event.status !== 'archived';

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (regs.data ?? []).filter((r) =>
      (!status || r.status === status) &&
      (!q || r.participant_name.toLowerCase().includes(q) || r.guardian_name.toLowerCase().includes(q)));
  }, [regs.data, query, status]);

  return (
    <Card>
      <CardHeader
        title="Registrations"
        description="Participant information is restricted to authorised staff. Collect only what the event needs."
        actions={canManage && <Button icon={UserPlus} onClick={() => setEditing('new')}>Add participant</Button>}
      />
      <div className="flex flex-col gap-3 border-b border-gray-100 px-5 py-3 sm:flex-row">
        <SearchInput value={query} onChange={setQuery} placeholder="Search participant or guardian" className="sm:max-w-sm sm:flex-1" />
        <Select className="sm:w-48" aria-label="Filter by status" value={status} onChange={setStatus}
          options={[{ value: '', label: 'All statuses' }, ...lookups.registrationStatuses]} />
      </div>
      {regs.error && <div className="p-5"><LoadError error={regs.error} onRetry={regs.reload} /></div>}
      <Table>
        <THead>
          <tr><Th>Participant</Th><Th>Age</Th><Th>Guardian</Th><Th>Contact</Th><Th>Status</Th><Th>Consent</Th><Th className="text-right">Actions</Th></tr>
        </THead>
        <TBody>
          {rows.length === 0 ? (
            <EmptyRow colSpan={7} loading={regs.loading} message={(regs.data ?? []).length ? 'No registrations match' : 'No registrations yet'} />
          ) : rows.map((r) => (
            <Tr key={r.id}>
              <Td className="font-medium text-gray-900">{r.participant_name}</Td>
              <Td>{r.participant_age ?? PLACEHOLDER}</Td>
              <Td>{r.guardian_name}</Td>
              <Td className="text-gray-500">{[r.guardian_email, r.guardian_phone].filter(Boolean).join(' · ') || PLACEHOLDER}</Td>
              <Td>
                {canManage ? (
                  <Select size="sm" className="w-36" aria-label={`Status for ${r.participant_name}`} value={r.status} options={lookups.registrationStatuses}
                    onChange={async (v) => (await run(() => eventsService.setRegistrationStatus(r.id, v as Registration['status']), 'Status updated.')) && regs.reload()} />
                ) : <StatusBadge value={r.status} options={lookups.registrationStatuses} />}
              </Td>
              <Td className="whitespace-nowrap text-xs text-gray-500">
                <span className="inline-flex items-center gap-1 text-emerald-700"><ShieldCheck className="h-3.5 w-3.5" /> Given</span>
                <br />{formatDateTime(r.consent_recorded_at)}
              </Td>
              <Td>
                {canManage && (
                  <div className="flex justify-end gap-1">
                    <Button size="sm" variant="ghost" icon={Pencil} onClick={() => setEditing(r)} aria-label={`Edit ${r.participant_name}`} />
                    <Button size="sm" variant="ghost" icon={Trash2} className="text-red-600 hover:bg-red-50" onClick={() => setDeleting(r)} aria-label={`Delete ${r.participant_name}`} />
                  </div>
                )}
              </Td>
            </Tr>
          ))}
        </TBody>
      </Table>

      <RegistrationModal event={event} registration={editing} onClose={() => setEditing(null)} onSaved={regs.reload} />
      <ReasonDialog
        open={!!deleting}
        title={`Delete ${deleting?.participant_name ?? 'participant'}'s data?`}
        description="This permanently deletes the registration and its attendance records (for example, at a guardian's request). It cannot be undone."
        confirmLabel="Delete permanently"
        tone="danger"
        onCancel={() => setDeleting(null)}
        onConfirm={async (reason) => {
          const target = deleting;
          if (!target) return false;
          const ok = await run(() => eventsService.deleteRegistration(target.id, reason), 'Participant data deleted.');
          if (ok) {
            setDeleting(null);
            await regs.reload();
          }
          return ok;
        }}
      />
    </Card>
  );
}

const EMPTY: RegistrationInput = { participant_name: '', participant_age: null, guardian_name: '', guardian_email: '', guardian_phone: '', consent_given: false, notes: '' };

function RegistrationModal({ event, registration, onClose, onSaved }: {
  event: EventRow; registration: Registration | 'new' | null; onClose: () => void; onSaved: () => Promise<void>;
}) {
  const { run, busy } = useAction();
  const [v, setV] = useState<RegistrationInput>(EMPTY);
  const [age, setAge] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const existing = registration && registration !== 'new' ? registration : null;

  useEffect(() => {
    if (!registration) return;
    setErrors({});
    if (existing) {
      setV({ participant_name: existing.participant_name, participant_age: existing.participant_age, guardian_name: existing.guardian_name,
        guardian_email: existing.guardian_email ?? '', guardian_phone: existing.guardian_phone ?? '', consent_given: true, notes: existing.notes });
      setAge(existing.participant_age != null ? String(existing.participant_age) : '');
    } else {
      setV(EMPTY);
      setAge('');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [registration]);

  const set = <K extends keyof RegistrationInput>(k: K, value: RegistrationInput[K]) => setV((s) => ({ ...s, [k]: value }));

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const next: Record<string, string> = {};
    const ageNum = age ? Number(age) : null;
    if (v.participant_name.trim().length < 2) next.participant_name = 'Enter the participant’s name.';
    if (ageNum !== null && (!Number.isInteger(ageNum) || ageNum < 3 || ageNum > 21)) next.age = 'Age must be 3–21.';
    if (v.guardian_name.trim().length < 2) next.guardian_name = 'Enter the parent or guardian’s name.';
    if (!v.guardian_email.trim() && !v.guardian_phone.trim()) next.guardian_email = 'Provide an email address or a phone number.';
    if (v.guardian_email && !isValidEmail(v.guardian_email)) next.guardian_email = 'Enter a valid email address.';
    if (v.guardian_phone && !/^[0-9+() -]{6,30}$/.test(v.guardian_phone)) next.guardian_phone = 'Use digits, spaces, +, - and parentheses.';
    if (!v.consent_given) next.consent = 'Guardian consent is required.';
    setErrors(next);
    if (Object.keys(next).length) return;
    const ok = await run(() => eventsService.saveRegistration(existing?.id ?? null, event.id, { ...v, participant_age: ageNum }),
      existing ? 'Registration updated.' : 'Participant registered.');
    if (ok) {
      await onSaved();
      onClose();
    }
  };

  return (
    <Modal open={!!registration} onClose={onClose} title={existing ? 'Edit registration' : 'Add participant'}
      description="New participants are confirmed while places remain, otherwise waitlisted."
      footer={<>
        <Button variant="secondary" onClick={onClose} disabled={busy}>Cancel</Button>
        <Button type="submit" form="registration-form" disabled={busy}>{busy ? 'Saving…' : 'Save'}</Button>
      </>}>
      <form id="registration-form" onSubmit={submit} noValidate className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-3">
          <div className="sm:col-span-2">
            <FormField label="Participant name" error={errors.participant_name}>
              {(id) => <TextInput id={id} value={v.participant_name} onChange={(e) => set('participant_name', e.target.value)} maxLength={120} />}
            </FormField>
          </div>
          <FormField label="Age (optional)" error={errors.age}>
            {(id) => <TextInput id={id} type="number" min={3} max={21} value={age} onChange={(e) => setAge(e.target.value)} />}
          </FormField>
        </div>
        <FormField label="Parent or guardian name" error={errors.guardian_name}>
          {(id) => <TextInput id={id} value={v.guardian_name} onChange={(e) => set('guardian_name', e.target.value)} maxLength={120} />}
        </FormField>
        <div className="grid gap-4 sm:grid-cols-2">
          <FormField label="Guardian email" error={errors.guardian_email}>
            {(id) => <TextInput id={id} type="email" value={v.guardian_email} onChange={(e) => set('guardian_email', e.target.value)} />}
          </FormField>
          <FormField label="Guardian phone" error={errors.guardian_phone}>
            {(id) => <TextInput id={id} value={v.guardian_phone} onChange={(e) => set('guardian_phone', e.target.value)} />}
          </FormField>
        </div>
        <FormField label="Notes (optional)" hint="Only what staff need for the event. Do not record medical or other sensitive details here.">
          {(id) => <TextArea id={id} rows={2} maxLength={1000} value={v.notes} onChange={(e) => set('notes', e.target.value)} />}
        </FormField>
        {!existing && (
          <label className="flex items-start gap-3 rounded-lg border border-gray-200 p-3 text-sm text-gray-700">
            <input type="checkbox" className="mt-0.5 h-4 w-4 rounded border-gray-300 text-brand-600 focus:ring-brand-500"
              checked={v.consent_given} onChange={(e) => set('consent_given', e.target.checked)} />
            <span>
              The parent or guardian has given consent for this child to take part and for DEVCON Kids to keep these details for this event.
              {errors.consent && <span className="mt-1 block text-xs text-red-600">{errors.consent}</span>}
            </span>
          </label>
        )}
      </form>
    </Modal>
  );
}
