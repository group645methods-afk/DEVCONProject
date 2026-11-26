import { useEffect, useState } from 'react';
import { CheckCircle2, RotateCcw, Save, Sparkles, UserCog } from 'lucide-react';
import { Button, Card, CardHeader, PageHeader, Toggle, useToast } from '@/components/ui';
import { useAdminStore } from '@/store/AdminStore';
import type { SystemSettings } from '@/types';
import { cn } from '@/utils';

/** Layout config for the toggles. ON/OFF values come from the API (`settings`). */
const GROUPS: { title: string; icon: typeof UserCog; settings: { key: keyof SystemSettings; label: string; description: string }[] }[] = [
  {
    title: 'Accounts & registration',
    icon: UserCog,
    settings: [
      { key: 'allowSelfRegistration', label: 'Allow Self-Registration', description: 'Let new users create their own accounts from the sign-up page.' },
      { key: 'requireApprovalForNewAccounts', label: 'Require Approval for New Accounts', description: 'New accounts stay pending until an administrator approves them.' },
    ],
  },
  {
    title: 'Lesson tools',
    icon: Sparkles,
    settings: [
      { key: 'enableAiDeckDrafting', label: 'Enable AI Deck Drafting', description: 'Allow generating a first-draft slide deck from a lesson outline.' },
      { key: 'allowInteractiveHtmlExport', label: 'Allow Interactive HTML Export', description: 'Let lessons be exported as standalone interactive HTML pages.' },
    ],
  },
];

export default function SettingsPage() {
  const { settings, saveSettings } = useAdminStore();
  const notify = useToast();
  const [draft, setDraft] = useState<SystemSettings>(settings);
  const [saved, setSaved] = useState(false);
  const [saving, setSaving] = useState(false);

  // Sync the draft when settings arrive from the API.
  useEffect(() => setDraft(settings), [settings]);

  const dirty = (Object.keys(draft) as (keyof SystemSettings)[]).some((k) => draft[k] !== settings[k]);

  const save = async () => {
    setSaving(true);
    const ok = await saveSettings(draft);
    setSaving(false);
    if (ok) {
      setSaved(true);
      notify('Settings saved.');
    }
  };

  return (
    <>
      <PageHeader
        title="System Settings"
        description="Global configuration that applies to every chapter."
        actions={
          <>
            <Button variant="secondary" icon={RotateCcw} disabled={!dirty} onClick={() => setDraft(settings)}>
              Discard
            </Button>
            <Button icon={Save} disabled={!dirty || saving} onClick={save}>
              Save Settings
            </Button>
          </>
        }
      />

      {saved && !dirty && (
        <div className="mb-6 flex items-center gap-3 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800" role="status">
          <CheckCircle2 className="h-5 w-5 shrink-0 text-emerald-600" />
          Settings saved.
        </div>
      )}
      {dirty && (
        <div className="mb-6 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800" role="status">
          You have unsaved changes.
        </div>
      )}

      <div className="space-y-6">
        {GROUPS.map(({ title, icon: Icon, settings: defs }) => (
          <Card key={title}>
            <CardHeader
              title={
                <span className="flex items-center gap-2">
                  <Icon className="h-[18px] w-[18px] text-brand-600" /> {title}
                </span>
              }
            />
            <ul className="divide-y divide-gray-100">
              {defs.map((def) => {
                const on = draft[def.key];
                return (
                  <li key={def.key} className="flex items-center justify-between gap-6 px-5 py-4">
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-gray-900">{def.label}</p>
                      <p className="mt-0.5 text-sm text-gray-500">{def.description}</p>
                    </div>
                    <div className="flex shrink-0 items-center gap-3">
                      <span className={cn('w-7 text-right text-xs font-semibold', on ? 'text-brand-700' : 'text-gray-400')}>{on ? 'ON' : 'OFF'}</span>
                      <Toggle checked={on} label={def.label} onChange={(v) => setDraft((d) => ({ ...d, [def.key]: v }))} />
                    </div>
                  </li>
                );
              })}
            </ul>
          </Card>
        ))}
      </div>
    </>
  );
}
