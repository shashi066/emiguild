'use client';

import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import { CheckCircle, Shield, Save, AlertCircle, RefreshCw, History, Package, Search, Gift, X, Pencil } from 'lucide-react';
import { AdminModalShell } from '@/components/admin/AdminModalShell';
import { decryptNumber } from '@/lib/crypto';
import { ForgeTokenGrants } from './Guess36TokenGrants';
import { DIFFICULTIES, validAscension, type AscensionSettings, type Difficulty } from '@/lib/ascension-rules';

const REWARD_TYPES = ['PERCENT_DISCOUNT', 'FIXED_DISCOUNT', 'GAMING_MINUTES', 'RACING_MINUTES', 'SQUAD_NIGHT', 'BRONZE_PASS'];
type HistoryType = 'drops' | 'sets' | 'inventory' | 'marketplace';
const AdminArmoryMarketplace = dynamic(
  () => import('@/components/admin/AdminArmoryMarketplace')
    .then((module) => module.AdminArmoryMarketplace),
  {
    loading: () => (
      <div className="loading-state">
        <div className="spinner" />
        Loading Artifact Exchange administration...
      </div>
    ),
  },
);
const INVENTORY_RARITY_ORDER: Record<string, number> = { PLATINUM: 0, GOLD: 1, SILVER: 2, BRONZE: 3 };
const ARMORY_RARITY_COLORS: Record<string, string> = {
  PLATINUM: '#c7a7ff',
  GOLD: '#f4cf58',
  SILVER: '#8edbed',
  BRONZE: '#d58a52',
};

type ArmoryConfigEditor = 'forge' | 'drops' | 'artifacts' | 'rewards' | 'ascension';

function AscensionEditor({ value, change, defaults }: { defaults: AscensionSettings; value: AscensionSettings; change: (next: AscensionSettings) => void }) {
  const [difficulty, setDifficulty] = useState<Difficulty>('easy');
  const [confirmReset, setConfirmReset] = useState(false);
  const row = (title: string, labels: string[], numbers: number[], update: (next: number[]) => void) => {
    const sum = Math.round(numbers.reduce((acc, n) => acc + n, 0) * 100) / 100;
    return <fieldset style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>
      <legend style={{ marginBottom: 8 }}>{title} <span style={{ color: sum === 100 ? 'var(--color-accent-success)' : '#ff8a8a' }}>
        {Number.isFinite(sum) ? sum : '—'}% of 100%</span></legend>
      <div style={{ display: 'grid', gap: 10, gridTemplateColumns: 'repeat(auto-fit,minmax(92px,1fr))' }}>
        {labels.map((name, i) => <label key={name}>
          <span className="form-label">{name} %</span>
          <input className="form-input" type="number" min={0} max={100} step="0.01" value={Number.isNaN(numbers[i]) ? '' : numbers[i]}
            onChange={event => update(numbers.map((old, j) => i === j ? event.target.valueAsNumber : old))} />
        </label>)}
      </div>
    </fieldset>;
  };
  const tiers = ['Bronze', 'Silver', 'Gold', 'Platinum'];
  return <>
    <label><span className="form-label">Forge mode</span>
      <select className="form-input" value={value.enabled ? 'ascension' : 'classic'}
        onChange={event => change({ ...value, enabled: event.target.value === 'ascension' })}>
        <option value="ascension">Artifact Ascension</option><option value="classic">Classic Forge</option>
      </select>
    </label>
    {value.enabled ? <>
      <label><span className="form-label">Target rarity</span>
        <select className="form-input" value={difficulty} onChange={event => setDifficulty(event.target.value as Difficulty)}>
          {DIFFICULTIES.map((name, i) => <option key={name} value={name}>{tiers[i]}</option>)}
        </select>
      </label>
      {row('Draw odds', ['No item', 'Boots', 'Gloves', 'Armor', 'Headgear'], value.weights[difficulty],
        numbers => change({ ...value, weights: { ...value.weights, [difficulty]: numbers } }))}
      <small>Each draw awards at most one piece of the selected rarity. Below 1× earns nothing. Boots start at 1×, gloves at 2×, armor at 3× and headgear at 4×.</small>
      <label><input type="checkbox" checked={value.reforgeEnabled} onChange={event => change({ ...value, reforgeEnabled: event.target.checked })} /> Allow Reforge</label>
      {value.reforgeEnabled && <label><span className="form-label">Daily Reforges per player (1–10)</span>
        <input type="number" min={1} max={10} step={1} className="form-input"
          value={Number.isNaN(value.reforgeLimit) ? '' : value.reforgeLimit}
          onChange={event => change({ ...value, reforgeLimit: event.target.valueAsNumber })} />
      </label>}
    </> : <small>Classic uses the original set and equipment weights. Each draw awards one artifact.</small>}
    {!validAscension(value) && <small role="alert">Each rarity must total 100% with up to two decimal places. Set a whole number of daily Reforges from 1 to 10.</small>}
    {confirmReset ? <div>Reset odds for all four rarities and Reforge settings?
      <button type="button" className="btn btn-ghost btn-sm" onClick={() => setConfirmReset(false)}>Cancel reset</button>
      <button type="button" className="btn btn-primary btn-sm" onClick={() => { change(defaults); setConfirmReset(false); }}>Reset draft</button>
    </div> : <button className="btn btn-ghost btn-sm" type="button" onClick={() => setConfirmReset(true)}>Restore defaults</button>}
    <small>Save to apply changes to future draws. Existing results stay the same.</small>
  </>;
}

type ArmoryConfigModalProps = {
  title: string;
  titleId: string;
  saving: boolean;
  error: string;
  saveDisabled?: boolean;
  size?: 'default' | 'wide';
  onClose: () => void;
  onSave: () => void;
  children: ReactNode;
};

function ArmoryConfigModal({
  title,
  titleId,
  saving,
  error,
  saveDisabled = false,
  size = 'default',
  onClose,
  onSave,
  children,
}: ArmoryConfigModalProps) {
  return (
    <AdminModalShell onClose={onClose} labelledBy={titleId} size={size}>
      <form
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          if (!saving && !saveDisabled) onSave();
        }}
        style={{ display: 'grid', gap: 'var(--space-lg)' }}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
          <h2 id={titleId} style={{ margin: 0, fontSize: '1.25rem' }}>{title}</h2>
          <button
            className="btn btn-ghost btn-sm"
            type="button"
            aria-label={`Close ${title}`}
            disabled={saving}
            onClick={onClose}
            style={{ flexShrink: 0, padding: 8 }}
          >
            <X size={18} />
          </button>
        </div>

        {children}

        {error && (
          <div className="alert alert-error" role="alert">
            <AlertCircle size={16} /> {error}
          </div>
        )}

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, flexWrap: 'wrap' }}>
          <button className="btn btn-ghost btn-sm" type="button" disabled={saving} onClick={onClose}>
            Cancel
          </button>
          <button className="btn btn-primary btn-sm" type="submit" disabled={saving || saveDisabled}>
            <Save size={16} /> {saving ? 'Saving...' : 'Save'}
          </button>
        </div>
      </form>
    </AdminModalShell>
  );
}

function ArmorySummaryCard({ title, onEdit, children }: { title: string; onEdit: () => void; children: ReactNode }) {
  return (
    <section
      className="card"
      style={{
        display: 'grid',
        alignContent: 'start',
        gap: 'var(--space-md)',
        minWidth: 0,
        border: '1px solid rgba(199, 183, 255, 0.28)',
        borderRadius: 8,
        boxShadow: 'inset 3px 0 0 rgba(139, 131, 255, 0.72)',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
        <h2 style={{ margin: 0, fontSize: '1.05rem' }}>{title}</h2>
        <button
          className="btn btn-ghost btn-sm"
          type="button"
          onClick={onEdit}
          style={{
            color: '#c7b7ff',
            background: 'rgba(139, 131, 255, 0.12)',
            border: '1px solid rgba(199, 183, 255, 0.34)',
          }}
        >
          <Pencil size={14} /> Edit
        </button>
      </div>
      <div style={{ display: 'grid', gap: 8, color: 'var(--color-text-secondary)', fontSize: '0.88rem' }}>
        {children}
      </div>
    </section>
  );
}

function slotTypeLabel(slotType: string) {
  return slotType.charAt(0) + slotType.slice(1).toLowerCase();
}
function rewardTypeLabel(type: string) {
  switch (type) {
    case 'PERCENT_DISCOUNT': return 'Percent discount';
    case 'FIXED_DISCOUNT': return 'Fixed discount';
    case 'GAMING_MINUTES': return 'Gaming minutes';
    case 'RACING_MINUTES': return 'Racing minutes';
    case 'SQUAD_NIGHT': return 'Squad night';
    case 'BRONZE_PASS': return 'Bronze pass';
    default: return type;
  }
}

function rewardValue(reward: any) {
  switch (reward.rewardType) {
    case 'PERCENT_DISCOUNT': return reward.discountPercentage ?? '';
    case 'FIXED_DISCOUNT': return reward.discountAmount ?? '';
    case 'GAMING_MINUTES': return reward.gamingMinutes ?? '';
    case 'RACING_MINUTES': return reward.racingMinutes ?? '';
    case 'SQUAD_NIGHT': return reward.gamingMinutes ?? 60;
    case 'BRONZE_PASS': return reward.gamingMinutes ?? 600;
    default: return '';
  }
}

function rewardUnit(type: string) {
  switch (type) {
    case 'PERCENT_DISCOUNT': return '%';
    case 'FIXED_DISCOUNT': return '₹';
    case 'GAMING_MINUTES':
    case 'RACING_MINUTES':
    case 'SQUAD_NIGHT':
    case 'BRONZE_PASS':
      return 'min';
    default:
      return '';
  }
}

function rewardDescription(type: string, value: string | number) {
  const amount = Number(value || 0);
  switch (type) {
    case 'PERCENT_DISCOUNT': return `${amount}% off booking`;
    case 'FIXED_DISCOUNT': return `₹${amount} off booking`;
    case 'GAMING_MINUTES': return `${amount} free gaming minutes`;
    case 'RACING_MINUTES': return `${amount} free racing minutes`;
    case 'SQUAD_NIGHT': return 'Squad Night: 1 Hour Gaming for You + 3 Friends';
    case 'BRONZE_PASS': return 'Bronze Pass (10 Hours)';
    default: return 'Armory reward';
  }
}

function rewardPatchFor(type: string, value: string | number) {
  const numericValue = value === '' ? null : Number(value);
  return {
    rewardType: type,
    discountPercentage: type === 'PERCENT_DISCOUNT' ? numericValue : null,
    discountAmount: type === 'FIXED_DISCOUNT' ? numericValue : null,
    gamingMinutes: ['GAMING_MINUTES', 'SQUAD_NIGHT', 'BRONZE_PASS'].includes(type) ? numericValue : null,
    racingMinutes: type === 'RACING_MINUTES' ? numericValue : null,
    minimumBookingValue: null,
    maximumDiscount: null,
    eligibleStations: '',
    description: rewardDescription(type, numericValue ?? 0),
  };
}

function getTodayIST() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
}

async function readJson(res: Response) {
  const text = await res.text();
  if (!text) return {};
  try {
    return JSON.parse(text);
  } catch {
    return {};
  }
}

function decryptArmoryAdminConfig(config: any) {
  return {
    ...config,
    sets: (config?.sets ?? []).map((set: any) => ({
      ...set,
      dropPercentage: decryptNumber(set.dropPercentage) ?? Number(set.dropPercentage ?? 0),
    })),
    artifacts: (config?.artifacts ?? []).map((artifact: any) => ({
      ...artifact,
      slotDropPercentage: decryptNumber(artifact.slotDropPercentage) ?? Number(artifact.slotDropPercentage ?? 0),
      set: artifact.set
        ? {
          ...artifact.set,
          dropPercentage: decryptNumber(artifact.set.dropPercentage) ?? Number(artifact.set.dropPercentage ?? 0),
        }
        : artifact.set,
    })),
    rewards: (config?.rewards ?? []).map((reward: any) => ({
      ...reward,
      set: reward.set
        ? {
          ...reward.set,
          dropPercentage: decryptNumber(reward.set.dropPercentage) ?? Number(reward.set.dropPercentage ?? 0),
        }
        : reward.set,
    })),
  };
}

export function AdminArmory({ defaults, initialConfig, initialError = '' }: { defaults: AscensionSettings; initialConfig?: any; initialError?: string }) {
  const decryptedInitialConfig = initialConfig ? decryptArmoryAdminConfig(initialConfig) : null;
  const [settings, setSettings] = useState<any>(decryptedInitialConfig?.settings ?? {});
  const [ascension, setAscension] = useState<AscensionSettings>(decryptedInitialConfig?.ascension ?? defaults);
  const [draftAscension, setDraftAscension] = useState<AscensionSettings>(ascension);
  const [sets, setSets] = useState<any[]>(decryptedInitialConfig?.sets ?? []);
  const [artifacts, setArtifacts] = useState<any[]>(decryptedInitialConfig?.artifacts ?? []);
  const [rewards, setRewards] = useState<any[]>(decryptedInitialConfig?.rewards ?? []);
  const [loading, setLoading] = useState(!initialConfig && !initialError);
  const [activeEditor, setActiveEditor] = useState<ArmoryConfigEditor | null>(null);
  const [editorSaving, setEditorSaving] = useState(false);
  const [editorError, setEditorError] = useState('');
  const [settingsDraft, setSettingsDraft] = useState<any>({});
  const [setsDraft, setSetsDraft] = useState<any[]>([]);
  const [artifactsDraft, setArtifactsDraft] = useState<any[]>([]);
  const [rewardsDraft, setRewardsDraft] = useState<any[]>([]);
  const [message, setMessage] = useState('');
  const [error, setError] = useState(initialError);
  const [historyDate, setHistoryDate] = useState(getTodayIST());
  const [historyType, setHistoryType] = useState<HistoryType>('drops');
  const [historyRows, setHistoryRows] = useState<any[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const historyRequestRef = useRef(0);
  const editorSavingRef = useRef(false);

  const applyConfig = useCallback((config: any) => {
    setAscension(config.ascension ?? defaults);
    setSettings(config.settings ?? {});
    setSets(config.sets ?? []);
    setArtifacts(config.artifacts ?? []);
    setRewards(config.rewards ?? []);
  }, [defaults]);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await fetch('/api/admin/armory/config');
      const data = await readJson(res);
      if (!res.ok) throw new Error(data.error || 'Failed to load Artifacts config.');
      const config = decryptArmoryAdminConfig(data);
      applyConfig(config);
    } catch (err: any) {
      setError(err.message || 'Failed to load Artifacts config.');
    } finally {
      setLoading(false);
    }
  }, [applyConfig]);

  const loadHistory = async (date: string, type: HistoryType) => {
    const requestId = ++historyRequestRef.current;
    setHistoryLoading(true);
    try {
      const query = new URLSearchParams({ date, type });
      const res = await fetch(`/api/admin/armory/history?${query}`);
      const data = await readJson(res);
      if (!res.ok) throw new Error(data.error || 'Failed to load Artifacts history.');
      if (requestId === historyRequestRef.current) setHistoryRows(data.rows ?? []);
    } catch (err: any) {
      if (requestId === historyRequestRef.current) setError(err.message || 'Failed to load Artifacts history.');
    } finally {
      if (requestId === historyRequestRef.current) setHistoryLoading(false);
    }
  };

  useEffect(() => {
    if (!initialConfig) load();
    loadHistory(getTodayIST(), 'drops');
  }, [initialConfig, load]);

  const totalDrop = sets.filter((set) => set.active).reduce((sum, set) => sum + Number(set.dropPercentage || 0), 0);
  const slotTotals = sets.reduce((map, set) => {
    map[set.id] = artifacts
      .filter((artifact) => artifact.setId === set.id && artifact.active)
      .reduce((sum, artifact) => sum + Number(artifact.slotDropPercentage || 0), 0);
    return map;
  }, {} as Record<string, number>);
  const slotWeightsOk = sets.every((set) => !set.active || slotTotals[set.id] === 100);

  const draftTotalDrop = setsDraft
    .filter((set) => set.active)
    .reduce((sum, set) => sum + Number(set.dropPercentage || 0), 0);
  const draftSlotTotals = sets.reduce((map, set) => {
    map[set.id] = artifactsDraft
      .filter((artifact) => artifact.setId === set.id && artifact.active)
      .reduce((sum, artifact) => sum + Number(artifact.slotDropPercentage || 0), 0);
    return map;
  }, {} as Record<string, number>);
  const draftSlotWeightsOk = sets.every((set) => !set.active || draftSlotTotals[set.id] === 100);

  const openEditor = (editor: ArmoryConfigEditor) => {
    if (editor === 'ascension') setDraftAscension(ascension);
    if (editor === 'forge') setSettingsDraft({ ...settings });
    if (editor === 'drops') setSetsDraft(sets.map((set) => ({ ...set })));
    if (editor === 'artifacts') {
      setArtifactsDraft(artifacts.map((artifact) => ({
        ...artifact,
        set: artifact.set ? { ...artifact.set } : artifact.set,
      })));
    }
    if (editor === 'rewards') {
      setRewardsDraft(rewards.map((reward) => ({
        ...reward,
        set: reward.set ? { ...reward.set } : reward.set,
      })));
    }
    setEditorError('');
    setActiveEditor(editor);
  };

  const closeEditor = () => {
    if (editorSavingRef.current) return;
    setActiveEditor(null);
    setEditorError('');
  };

  const saveEditor = async (patch: Partial<{ settings: any; sets: any[]; artifacts: any[]; rewards: any[] }>) => {
    if (editorSavingRef.current) return;
    editorSavingRef.current = true;
    setEditorSaving(true);
    setEditorError('');
    setError('');
    setMessage('');
    try {
      const res = await fetch('/api/admin/armory/config', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(activeEditor === 'ascension' ? { ascension: draftAscension } : {
          settings: patch.settings ?? settings,
          sets: patch.sets ?? sets,
          artifacts: patch.artifacts ?? artifacts,
          rewards: patch.rewards ?? rewards,
        }),
      });
      const data = await readJson(res);
      if (!res.ok) throw new Error(data.error || 'Failed to save Artifacts.');
      const config = decryptArmoryAdminConfig(data);
      applyConfig(config);
      setMessage('Artifacts settings saved.');
      setActiveEditor(null);
    } catch (err: any) {
      setEditorError(err.message || 'Failed to save Artifacts.');
    } finally {
      editorSavingRef.current = false;
      setEditorSaving(false);
    }
  };

  const updateSetDraft = (id: string, patch: any) => {
    setSetsDraft((rows) => rows.map((row) => row.id === id ? { ...row, ...patch } : row));
  };

  const updateArtifactDraft = (id: string, patch: any) => {
    setArtifactsDraft((rows) => rows.map((row) => row.id === id ? { ...row, ...patch } : row));
  };

  const updateRewardDraft = (setId: string, patch: any) => {
    setRewardsDraft((rows) => rows.map((row) => row.setId === setId ? { ...row, ...patch } : row));
  };

  if (loading) return <div className="loading-state"><div className="spinner" />Loading Artifacts admin...</div>;

  const tableCardStyle = { borderRadius: 8, minWidth: 0, maxWidth: '100%', overflow: 'hidden' } as const;
  const tableScrollStyle = {
    width: '100%',
    maxWidth: '100%',
    minWidth: 0,
    overflowX: 'scroll',
    overflowY: 'hidden',
    WebkitOverflowScrolling: 'touch',
    overscrollBehaviorX: 'contain',
    touchAction: 'pan-x',
    paddingBottom: 8,
  } as const;

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">
            <Shield size={26} style={{ display: 'inline', marginRight: 10, color: '#c7b7ff' }} />
            Artifacts
          </h1>
          <p className="page-subtitle">Manage artifact drops, set rewards, and counter redemption.</p>
        </div>
        <button className="btn btn-ghost btn-sm" type="button" onClick={load}>
          <RefreshCw size={15} /> Refresh
        </button>
      </div>

      {message && <div className="alert alert-success" style={{ marginBottom: 'var(--space-lg)' }}><CheckCircle size={16} /> {message}</div>}
      {error && <div className="alert alert-error" style={{ marginBottom: 'var(--space-lg)' }}><AlertCircle size={16} /> {error}</div>}

      <div style={{ display: 'grid', gap: 'var(--space-xl)' }}>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 250px), 1fr))', gap: 'var(--space-md)' }}>
          <ArmorySummaryCard title="Forge Settings" onEdit={() => openEditor('forge')}>
            <span>Forge</span>
            <strong style={{ color: settings.armory_enabled !== 'false' ? 'var(--color-accent-success)' : 'var(--color-text-muted)' }}>
              {settings.armory_enabled !== 'false' ? 'Enabled' : 'Disabled'}
            </strong>
            <small>Craft ×3 {settings.armory_craft_enabled === 'false' ? 'off' : 'on'} · Fusion {settings.armory_fusion_enabled === 'true' ? 'on' : 'off'}</small>
          </ArmorySummaryCard>

          <ArmorySummaryCard title="Forge Mode & Odds" onEdit={() => openEditor('ascension')}>
            <strong>{ascension.enabled ? 'Artifact Ascension' : 'Classic Forge'}</strong>
            {ascension.enabled && <small>4 rarity targets · {ascension.reforgeEnabled ? 'Reforge enabled' : 'Reforge off'}</small>}
          </ArmorySummaryCard>
          <ArmorySummaryCard title={ascension.enabled ? 'Classic Set Weights' : 'Drop Percentages'} onEdit={() => openEditor('drops')}>
            <strong style={{ color: totalDrop === 100 ? 'var(--color-accent-success)' : '#ff8a8a' }}>
              Active total: {totalDrop}%
            </strong>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              {sets.map((set) => (
                <span key={set.id} className="badge" style={{ opacity: set.active ? 1 : 0.55 }}>
                  {set.shortLabel}: {set.active ? `${set.dropPercentage}%` : 'Off'}
                </span>
              ))}
            </div>
          </ArmorySummaryCard>

          <ArmorySummaryCard title={ascension.enabled ? 'Availability & Classic Slot Weights' : 'Artifact Availability & Slot Weights'} onEdit={() => openEditor('artifacts')}>
            <span><strong>{artifacts.filter((artifact) => artifact.active).length}</strong> of {artifacts.length} artifacts active</span>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              {sets.map((set) => (
                <span key={set.id} className="badge" style={{ color: slotTotals[set.id] === 100 ? 'var(--color-accent-success)' : '#ff8a8a' }}>
                  {set.shortLabel}: {slotTotals[set.id] ?? 0}%
                </span>
              ))}
            </div>
            {!slotWeightsOk && <span style={{ color: '#ff8a8a' }}>One or more active sets need a 100% slot total.</span>}
          </ArmorySummaryCard>

          <ArmorySummaryCard title="Set Rewards" onEdit={() => openEditor('rewards')}>
            <span><strong>{rewards.filter((reward) => reward.active).length}</strong> of {rewards.length} rewards active</span>
            {rewards.map((reward) => (
              <span key={reward.setId} style={{ opacity: reward.active ? 1 : 0.55 }}>
                <strong>{reward.set.shortLabel ?? reward.set.name}:</strong>{' '}
                {reward.active ? (reward.description || rewardDescription(reward.rewardType, rewardValue(reward))) : 'Off'}
              </span>
            ))}
          </ArmorySummaryCard>
        </div>

        {activeEditor === 'ascension' && (
          <ArmoryConfigModal title="Forge Mode & Odds" titleId="armory-ascension-editor-title"
            saving={editorSaving} error={editorError} onClose={closeEditor}
            saveDisabled={!validAscension(draftAscension)} onSave={() => saveEditor({})}>
            <AscensionEditor defaults={defaults} value={draftAscension} change={setDraftAscension} />
          </ArmoryConfigModal>
        )}
        {activeEditor === 'forge' && (
          <ArmoryConfigModal
            title="Forge Settings"
            titleId="armory-forge-editor-title"
            saving={editorSaving}
            error={editorError}
            onClose={closeEditor}
            onSave={() => saveEditor({ settings: settingsDraft })}
          >
            <label>
              <span className="form-label">Forge Enabled</span>
              <select
                className="form-input"
                value={settingsDraft.armory_enabled ?? 'true'}
                onChange={(event) => setSettingsDraft((current: any) => ({ ...current, armory_enabled: event.target.value }))}
              >
                <option value="true">Enabled</option>
                <option value="false">Disabled</option>
              </select>
            </label>
            <label>
              <span className="form-label">Lucky Fusion Enabled</span>
              <select className="form-input" value={settingsDraft.armory_fusion_enabled ?? 'false'} onChange={(event) => setSettingsDraft((current: any) => ({ ...current, armory_fusion_enabled: event.target.value }))}>
                <option value="false">Disabled</option>
                <option value="true">Enabled</option>
              </select>
              <small>Disabling hides Lucky Fusion and stops new fusions.</small>
            </label>
            <label>
              <span className="form-label">Craft ×3</span>
              <select className="form-input" value={settingsDraft.armory_craft_enabled ?? 'true'} onChange={event => setSettingsDraft((current: any) => ({ ...current, armory_craft_enabled: event.target.value }))}>
                <option value="true">Enabled</option>
                <option value="false">Disabled</option>
              </select>
              <small>Upgrade three identical pieces to the next rarity. This setting is independent of Forge.</small>
            </label>
          </ArmoryConfigModal>
        )}

        {activeEditor === 'drops' && (
          <ArmoryConfigModal
            title="Drop Percentages"
            titleId="armory-drops-editor-title"
            size="wide"
            saving={editorSaving}
            error={editorError}
            saveDisabled={draftTotalDrop !== 100}
            onClose={closeEditor}
            onSave={() => saveEditor({ sets: setsDraft })}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
              <span style={{ color: 'var(--color-text-secondary)' }}>Active set percentages must total 100%.</span>
              <strong style={{ color: draftTotalDrop === 100 ? 'var(--color-accent-success)' : '#ff8a8a' }}>
                Active total: {draftTotalDrop}%
              </strong>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 'var(--space-md)' }}>
              {setsDraft.map((set) => (
                <div key={set.id} style={{ padding: 'var(--space-md)', border: '1px solid var(--color-border)', borderRadius: 8 }}>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10 }}>
                    <input type="checkbox" checked={set.active} onChange={(event) => updateSetDraft(set.id, { active: event.target.checked })} />
                    <strong>{set.name}</strong>
                  </label>
                  <label>
                    <span className="form-label">Drop percentage</span>
                    <input
                      className="form-input"
                      type="number"
                      min="0"
                      max="100"
                      value={set.dropPercentage}
                      onChange={(event) => updateSetDraft(set.id, { dropPercentage: Number(event.target.value) })}
                    />
                  </label>
                </div>
              ))}
            </div>
          </ArmoryConfigModal>
        )}

        {activeEditor === 'artifacts' && (
          <ArmoryConfigModal
            title={ascension.enabled ? 'Availability & Classic Slot Weights' : 'Artifact Availability & Slot Weights'}
            titleId="armory-artifacts-editor-title"
            size="wide"
            saving={editorSaving}
            error={editorError}
            saveDisabled={!draftSlotWeightsOk}
            onClose={closeEditor}
            onSave={() => saveEditor({ artifacts: artifactsDraft })}
          >
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: 10 }}>
              {artifactsDraft.map((artifact) => (
                <div key={artifact.id} style={{ display: 'grid', gap: 8, padding: 'var(--space-md)', border: '1px solid var(--color-border)', borderRadius: 8 }}>
                  <label style={{ display: 'flex', gap: 8, alignItems: 'start' }}>
                    <input type="checkbox" checked={artifact.active} onChange={(event) => updateArtifactDraft(artifact.id, { active: event.target.checked })} />
                    <span>
                      <strong>{artifact.name}</strong>
                      <span style={{ display: 'block', color: 'var(--color-text-muted)', fontSize: '0.82rem' }}>
                        {artifact.set.name} - {slotTypeLabel(artifact.slotType)}
                      </span>
                    </span>
                  </label>
                  <label>
                    <span className="form-label">Slot weight %</span>
                    <input
                      className="form-input"
                      type="number"
                      min="0"
                      max="100"
                      value={artifact.slotDropPercentage ?? 0}
                      onChange={(event) => updateArtifactDraft(artifact.id, { slotDropPercentage: Number(event.target.value) })}
                    />
                  </label>
                </div>
              ))}
            </div>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              {sets.map((set) => (
                <span key={set.id} className="badge" style={{ color: draftSlotTotals[set.id] === 100 ? 'var(--color-accent-success)' : '#ff8a8a' }}>
                  {set.shortLabel}: {draftSlotTotals[set.id] ?? 0}%
                </span>
              ))}
            </div>
            {!draftSlotWeightsOk && (
              <span style={{ color: '#ff8a8a' }}>Every active set must have slot weights totaling 100%.</span>
            )}
          </ArmoryConfigModal>
        )}

        {activeEditor === 'rewards' && (
          <ArmoryConfigModal
            title="Set Rewards"
            titleId="armory-rewards-editor-title"
            size="wide"
            saving={editorSaving}
            error={editorError}
            onClose={closeEditor}
            onSave={() => saveEditor({ rewards: rewardsDraft })}
          >
          <div style={tableScrollStyle}>
            <table style={{ width: 820, maxWidth: 'none', borderCollapse: 'collapse', textAlign: 'left' }}>
              <thead>
                <tr style={{ borderBottom: '1px solid var(--color-border)' }}>
                  <th style={{ padding: 'var(--space-sm)' }}>Set</th>
                  <th style={{ padding: 'var(--space-sm)' }}>Active</th>
                  <th style={{ padding: 'var(--space-sm)' }}>Type</th>
                  <th style={{ padding: 'var(--space-sm)' }}>Value</th>
                  <th style={{ padding: 'var(--space-sm)' }}>Weekday</th>
                  <th style={{ padding: 'var(--space-sm)' }}>Reward shown</th>
                </tr>
              </thead>
              <tbody>
                {rewardsDraft.map((reward) => {
                  const value = rewardValue(reward);
                  const preview = reward.description || rewardDescription(reward.rewardType, value);
                  return (
                    <tr key={reward.setId} style={{ borderBottom: '1px solid var(--color-border)' }}>
                      <td style={{ padding: 'var(--space-sm)' }}>
                        <strong>{reward.set.name}</strong>
                        <div style={{ fontSize: '0.78rem', color: 'var(--color-text-muted)' }}>{reward.set.rarity}</div>
                      </td>
                      <td style={{ padding: 'var(--space-sm)' }}>
                        <input type="checkbox" checked={reward.active} onChange={(e) => updateRewardDraft(reward.setId, { active: e.target.checked })} />
                      </td>
                      <td style={{ padding: 'var(--space-sm)', minWidth: 180 }}>
                        <select
                          className="form-input"
                          value={reward.rewardType}
                          onChange={(e) => updateRewardDraft(reward.setId, rewardPatchFor(e.target.value, rewardValue(reward) || 0))}
                        >
                          {REWARD_TYPES.map((type) => <option key={type} value={type}>{rewardTypeLabel(type)}</option>)}
                        </select>
                      </td>
                      <td style={{ padding: 'var(--space-sm)', minWidth: 120 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                          {rewardUnit(reward.rewardType) === '₹' && <span style={{ color: 'var(--color-text-muted)' }}>₹</span>}
                          <input
                            className="form-input"
                            type="number"
                            min="0"
                            value={value}
                            onChange={(e) => updateRewardDraft(reward.setId, rewardPatchFor(reward.rewardType, e.target.value))}
                            style={{ minWidth: 86 }}
                          />
                          {rewardUnit(reward.rewardType) !== '₹' && <span style={{ color: 'var(--color-text-muted)' }}>{rewardUnit(reward.rewardType)}</span>}
                        </div>
                      </td>
                      <td style={{ padding: 'var(--space-sm)' }}>
                        <input type="checkbox" checked={reward.weekdayOnly} onChange={(e) => updateRewardDraft(reward.setId, { weekdayOnly: e.target.checked })} />
                      </td>
                      <td style={{ padding: 'var(--space-sm)', color: 'var(--color-text-secondary)' }}>{preview}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          </ArmoryConfigModal>
        )}

        <ForgeTokenGrants enabled={settings.armory_enabled !== 'false'} />

        <div className="card" style={tableCardStyle}>
          <h2 style={{ fontSize: '1.2rem', marginBottom: 'var(--space-md)' }}>
            <History size={18} style={{ display: 'inline', marginRight: 8 }} />
            Artifacts Activity
          </h2>
          <div role="tablist" aria-label="Artifacts history type" style={{ display: 'flex', gap: 8, marginBottom: 'var(--space-md)', borderBottom: '1px solid var(--color-border)', overflowX: 'auto' }}>
            {([
              ['drops', 'Daily Drops'],
              ['sets', 'Consumed Sets'],
              ['inventory', 'User Inventory'],
              ['marketplace', 'Artifact Exchange'],
            ] as const).map(([type, label]) => (
              <button
                key={type}
                className={`btn btn-sm ${historyType === type ? 'btn-primary' : 'btn-ghost'}`}
                type="button"
                role="tab"
                aria-selected={historyType === type}
                onClick={() => {
                  if (historyType === type) return;
                  setHistoryType(type);
                  setHistoryRows([]);
                  if (type === 'drops' || type === 'sets') {
                    loadHistory(historyDate, type);
                  }
                }}
                style={{ flexShrink: 0, borderBottomLeftRadius: 0, borderBottomRightRadius: 0 }}
              >
                {label}
              </button>
            ))}
          </div>
          {historyType === 'inventory' ? (
            <UserInventoryHistory sets={sets} artifacts={artifacts} />
          ) : historyType === 'marketplace' ? (
            <AdminArmoryMarketplace />
          ) : (
            <>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 'var(--space-md)', alignItems: 'center' }}>
            <input className="form-input" type="date" value={historyDate} onChange={(e) => { setHistoryDate(e.target.value); loadHistory(e.target.value, historyType); }} style={{ maxWidth: 180 }} />
            <button className="btn btn-ghost btn-sm" type="button" disabled={historyLoading} onClick={() => loadHistory(historyDate, historyType)}>
              <RefreshCw size={14} /> Refresh
            </button>
          </div>
          {historyLoading ? (
            <div className="loading-state"><div className="spinner" />Loading history...</div>
          ) : historyRows.length === 0 ? (
            <p style={{ color: 'var(--color-text-muted)', textAlign: 'center', padding: 'var(--space-lg)' }}>
              {historyType === 'drops' ? 'No artifacts collected for this date.' : 'No sets consumed for this date.'}
            </p>
          ) : (
            <div style={tableScrollStyle}>
              <table style={{ width: historyType === 'drops' ? 600 : 720, maxWidth: 'none', borderCollapse: 'collapse', textAlign: 'left' }}>
                <thead>
                  <tr style={{ borderBottom: '1px solid var(--color-border)' }}>
                    <th style={{ padding: 'var(--space-sm)' }}>User</th>
                    {historyType === 'drops' ? (
                      <>
                        <th style={{ padding: 'var(--space-sm)' }}>Artifact</th>
                        <th style={{ padding: 'var(--space-sm)' }}>Slot</th>
                      </>
                    ) : (
                      <>
                        <th style={{ padding: 'var(--space-sm)' }}>Set</th>
                        <th style={{ padding: 'var(--space-sm)' }}>Reward</th>
                      </>
                    )}
                    <th style={{ padding: 'var(--space-sm)' }}>Time</th>
                  </tr>
                </thead>
                <tbody>
                  {historyRows.map((row) => {
                    if (historyType === 'drops') {
                      const source = row.claimDate?.includes(':admin:')
                        ? 'Admin Grant'
                        : row.claimDate?.includes(':checkin:')
                          ? 'Check-in'
                          : 'Forge';
                      return (
                        <tr key={row.id} style={{ borderBottom: '1px solid var(--color-border)' }}>
                          <td style={{ padding: 'var(--space-sm)' }}>
                            <strong>{row.user?.name ?? '—'}</strong>
                            {row.user?.email && <div style={{ fontSize: '0.78rem', color: 'var(--color-text-muted)' }}>{row.user.email}</div>}
                          </td>
                          <td style={{ padding: 'var(--space-sm)' }}>
                            <strong style={{ color: ARMORY_RARITY_COLORS[row.artifact.set.rarity] ?? 'var(--color-text-primary)' }}>{row.artifact.name}</strong>
                            <div style={{ fontSize: '0.78rem', color: ARMORY_RARITY_COLORS[row.artifact.set.rarity] ?? 'var(--color-text-muted)' }}>{row.artifact.set.rarity} · {source}</div>
                          </td>
                          <td style={{ padding: 'var(--space-sm)' }}>{slotTypeLabel(row.artifact.slotType)}</td>
                          <td style={{ padding: 'var(--space-sm)', color: 'var(--color-text-muted)', fontSize: '0.85rem' }}>
                            {new Date(row.createdAt).toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit' })}
                          </td>
                        </tr>
                      );
                    }
                    let reward: any = {};
                    try { reward = JSON.parse(row.rewardSnapshot); } catch {}
                    return (
                      <tr key={row.id} style={{ borderBottom: '1px solid var(--color-border)' }}>
                        <td style={{ padding: 'var(--space-sm)' }}>
                          <strong>{row.user?.name ?? '—'}</strong>
                          {row.user?.email && <div style={{ fontSize: '0.78rem', color: 'var(--color-text-muted)' }}>{row.user.email}</div>}
                        </td>
                        <td style={{ padding: 'var(--space-sm)' }}>
                          <strong style={{ color: ARMORY_RARITY_COLORS[reward.setRarity] ?? 'var(--color-text-primary)' }}>{row.set?.name ?? reward.source ?? 'Reward ticket'}</strong>
                          {reward.setRarity && <div style={{ fontSize: '0.78rem', color: ARMORY_RARITY_COLORS[reward.setRarity] }}>{reward.setRarity}</div>}
                        </td>
                        <td style={{ padding: 'var(--space-sm)' }}>
                          <strong>{reward.description ?? 'Reward ticket'}</strong>
                        </td>
                        <td style={{ padding: 'var(--space-sm)', color: 'var(--color-text-muted)', fontSize: '0.85rem' }}>
                          {new Date(row.claimedAt).toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit' })}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              <p style={{ marginTop: 'var(--space-sm)', fontSize: '0.8rem', color: 'var(--color-text-muted)' }}>
                {historyRows.length} {historyType === 'drops' ? `artifact${historyRows.length !== 1 ? 's' : ''} collected` : `set${historyRows.length !== 1 ? 's' : ''} consumed`} on {historyDate}
              </p>
            </div>
          )}
            </>
          )}
        </div>

      </div>
    </div>
  );
}

function UserInventoryHistory({ sets, artifacts }: { sets: any[]; artifacts: any[] }) {
  const [search, setSearch] = useState('');
  const [users, setUsers] = useState<any[]>([]);
  const [inventory, setInventory] = useState<any>(null);
  const [searching, setSearching] = useState(false);
  const [inventoryLoading, setInventoryLoading] = useState(false);
  const [error, setError] = useState('');
  const [selectedSetId, setSelectedSetId] = useState('');
  const [grantDialogOpen, setGrantDialogOpen] = useState(false);
  const [granting, setGranting] = useState(false);
  const [grantMessage, setGrantMessage] = useState('');
  const searchRequestRef = useRef(0);
  const grantButtonRef = useRef<HTMLButtonElement>(null);

  const closeGrantDialog = useCallback(() => {
    if (granting) return;
    setGrantDialogOpen(false);
    window.requestAnimationFrame(() => grantButtonRef.current?.focus());
  }, [granting]);

  useEffect(() => {
    const query = search.trim();
    const requestId = ++searchRequestRef.current;
    if (query.length < 2) {
      setUsers([]);
      setSearching(false);
      return;
    }

    setSearching(true);
    const timer = window.setTimeout(async () => {
      try {
        const params = new URLSearchParams({ type: 'users', search: query });
        const res = await fetch(`/api/admin/armory/history?${params}`);
        const data = await readJson(res);
        if (!res.ok) throw new Error(data.error || 'Failed to search users.');
        if (requestId === searchRequestRef.current) setUsers(data.users ?? []);
      } catch (err: any) {
        if (requestId === searchRequestRef.current) setError(err.message || 'Failed to search users.');
      } finally {
        if (requestId === searchRequestRef.current) setSearching(false);
      }
    }, 300);

    return () => window.clearTimeout(timer);
  }, [search]);

  useEffect(() => {
    if (!grantDialogOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') closeGrantDialog();
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [grantDialogOpen, closeGrantDialog]);

  const loadInventory = async (userId: string) => {
    setInventoryLoading(true);
    setError('');
    try {
      const params = new URLSearchParams({ type: 'inventory', userId });
      const res = await fetch(`/api/admin/armory/history?${params}`);
      const data = await readJson(res);
      if (!res.ok) throw new Error(data.error || 'Failed to load user inventory.');
      setInventory(data.inventory);
      setUsers([]);
    } catch (err: any) {
      setError(err.message || 'Failed to load user inventory.');
    } finally {
      setInventoryLoading(false);
    }
  };

  const grantArtifact = async () => {
    if (!inventory?.id || !selectedSetId) return;
    setGranting(true);
    setError('');
    setGrantMessage('');
    try {
      const res = await fetch('/api/admin/armory/grant', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId: inventory.id, setId: selectedSetId }),
      });
      const data = await readJson(res);
      if (!res.ok) throw new Error(data.error || 'Failed to grant artifact.');

      const artifact = data.grant?.artifact;
      setGrantMessage(
        artifact
          ? `${artifact.name} (${slotTypeLabel(artifact.slotType)}) was added to ${inventory.name}'s inventory.`
          : `An artifact was added to ${inventory.name}'s inventory.`,
      );
      setGrantDialogOpen(false);
      await loadInventory(inventory.id);
      window.requestAnimationFrame(() => grantButtonRef.current?.focus());
    } catch (err: any) {
      setError(err.message || 'Failed to grant artifact.');
    } finally {
      setGranting(false);
    }
  };

  const items = inventory?.armoryInventory ?? [];
  const totalItems = items.reduce((sum: number, row: any) => sum + Number(row.quantity || 0), 0);
  const quantityBySetAndSlot = new Map<string, number>(
    items.map((row: any) => [`${row.artifact.set.name}:${row.artifact.slotType}`, Number(row.quantity || 0)]),
  );
  const inventorySets = sets
    .slice()
    .sort((a: any, b: any) => {
      const rarityDifference = (INVENTORY_RARITY_ORDER[a.rarity] ?? 99) - (INVENTORY_RARITY_ORDER[b.rarity] ?? 99);
      return rarityDifference || Number(a.displayOrder || 0) - Number(b.displayOrder || 0);
    });
  const grantableSets = sets
    .filter((set: any) => set.active && ARMORY_RARITY_COLORS[set.rarity])
    .slice()
    .sort((a: any, b: any) => Number(a.displayOrder || 0) - Number(b.displayOrder || 0));
  const hasAllActiveSlots = (setId: string) => {
    const activeSlots = new Set(
      artifacts
        .filter((artifact: any) => artifact.setId === setId && artifact.active)
        .map((artifact: any) => artifact.slotType),
    );
    return ['HEADGEAR', 'ARMOR', 'GLOVES', 'BOOTS'].every((slot) => activeSlots.has(slot));
  };
  const selectedSet = grantableSets.find((set: any) => set.id === selectedSetId) ?? null;
  const selectedSetReady = selectedSet ? hasAllActiveSlots(selectedSet.id) : false;

  return (
    <div>
      <label className="form-label" htmlFor="armory-user-search">Find user</label>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, maxWidth: 520 }}>
        <Search size={18} color="var(--color-text-muted)" style={{ flexShrink: 0 }} />
        <input
          id="armory-user-search"
          className="form-input"
          type="search"
          value={search}
          placeholder="Type user name or email"
          autoComplete="off"
          onChange={(event) => {
            setSearch(event.target.value);
            setInventory(null);
            setSelectedSetId('');
            setGrantMessage('');
            setGrantDialogOpen(false);
            setError('');
          }}
          style={{ width: '100%' }}
        />
      </div>

      {error && <div style={{ color: 'var(--color-error)', marginTop: 'var(--space-sm)' }}>{error}</div>}
      {searching && <div className="loading-state" style={{ padding: 'var(--space-md)' }}><div className="spinner" />Searching users...</div>}

      {!searching && search.trim().length >= 2 && users.length > 0 && (
        <div style={{ display: 'grid', marginTop: 'var(--space-sm)', maxWidth: 620 }}>
          {users.map((user) => (
            <button
              key={user.id}
              type="button"
              onClick={() => {
                setSelectedSetId('');
                setGrantMessage('');
                loadInventory(user.id);
              }}
              style={{ display: 'grid', gap: 2, padding: '8px 4px', textAlign: 'left', color: 'var(--color-text-primary)', background: 'transparent', border: 0, borderBottom: '1px solid var(--color-border)', cursor: 'pointer' }}
            >
              <strong>{user.name}</strong>
              <span style={{ color: 'var(--color-text-muted)', fontSize: '0.8rem' }}>{user.email}</span>
            </button>
          ))}
        </div>
      )}

      {!searching && search.trim().length >= 2 && users.length === 0 && !inventory && !error && (
        <p style={{ color: 'var(--color-text-muted)', padding: 'var(--space-md) 0' }}>No matching users.</p>
      )}

      {inventoryLoading ? (
        <div className="loading-state"><div className="spinner" />Loading inventory...</div>
      ) : inventory ? (
        <div style={{ marginTop: 'var(--space-lg)' }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', paddingBottom: 'var(--space-sm)', borderBottom: '1px solid var(--color-border)' }}>
            <div>
              <strong>{inventory.name}</strong>
              <div style={{ color: 'var(--color-text-muted)', fontSize: '0.8rem' }}>{inventory.email}</div>
            </div>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, color: 'var(--color-text-secondary)', fontSize: '0.85rem' }}>
              <Package size={16} /> {totalItems} item{totalItems !== 1 ? 's' : ''}
            </span>
          </div>

          <div className="armory-grant-controls">
            <label>
              <span className="form-label">Grant artifact rarity</span>
              <select
                className="form-input"
                value={selectedSetId}
                onChange={(event) => {
                  setSelectedSetId(event.target.value);
                  setGrantMessage('');
                  setError('');
                }}
              >
                <option value="">Choose rarity</option>
                {grantableSets.map((set: any) => {
                  const ready = hasAllActiveSlots(set.id);
                  const label = set.rarity.charAt(0) + set.rarity.slice(1).toLowerCase();
                  return (
                    <option key={set.id} value={set.id} disabled={!ready}>
                      {label}{ready ? '' : ' (all four slots required)'}
                    </option>
                  );
                })}
              </select>
            </label>
            <button
              ref={grantButtonRef}
              className="btn btn-primary btn-sm"
              type="button"
              disabled={!selectedSetReady || granting}
              onClick={() => setGrantDialogOpen(true)}
            >
              <Gift size={15} /> Grant Random Artifact
            </button>
          </div>

          {grantMessage && (
            <div className="alert alert-success armory-grant-notice">
              <CheckCircle size={16} /> {grantMessage}
            </div>
          )}

          {items.length === 0 ? (
            <p style={{ color: 'var(--color-text-muted)', padding: 'var(--space-sm) 0' }}>This user has no artifacts.</p>
          ) : null}
          <div style={{ width: '100%', overflowX: 'auto' }}>
              <table style={{ width: 640, maxWidth: 'none', tableLayout: 'fixed', borderCollapse: 'collapse', textAlign: 'left' }}>
                <colgroup>
                  <col style={{ width: 220 }} />
                  <col style={{ width: 105 }} />
                  <col style={{ width: 105 }} />
                  <col style={{ width: 105 }} />
                  <col style={{ width: 105 }} />
                </colgroup>
                <thead>
                  <tr style={{ borderBottom: '1px solid var(--color-border)' }}>
                    <th style={{ padding: '8px 6px' }}>Set</th>
                    {['HEADGEAR', 'ARMOR', 'GLOVES', 'BOOTS'].map((slot) => (
                      <th key={slot} style={{ padding: '8px 4px', textAlign: 'center', fontSize: '0.78rem' }}>{slotTypeLabel(slot)}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {inventorySets.map((set: any) => (
                    <tr key={set.id} style={{ borderBottom: '1px solid var(--color-border)' }}>
                      <td style={{ padding: '9px 6px' }}>
                        <strong style={{ fontSize: '0.88rem', color: ARMORY_RARITY_COLORS[set.rarity] ?? 'var(--color-text-primary)' }}>{set.name}</strong>
                        <div style={{ color: ARMORY_RARITY_COLORS[set.rarity] ?? 'var(--color-text-muted)', fontSize: '0.72rem' }}>{set.rarity}</div>
                      </td>
                      {['HEADGEAR', 'ARMOR', 'GLOVES', 'BOOTS'].map((slot) => {
                        const quantity = quantityBySetAndSlot.get(`${set.name}:${slot}`) ?? 0;
                        return (
                          <td key={slot} style={{ padding: '9px 4px', textAlign: 'center', color: quantity ? ARMORY_RARITY_COLORS[set.rarity] ?? 'var(--color-text-primary)' : 'var(--color-text-muted)', fontWeight: quantity ? 700 : 400 }}>
                            {quantity || '—'}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
          </div>
        </div>
      ) : search.trim().length < 2 ? (
        <p style={{ color: 'var(--color-text-muted)', padding: 'var(--space-md) 0' }}>Enter at least 2 characters to search.</p>
      ) : null}

      {grantDialogOpen && inventory && selectedSet && (
        <div
          className="armory-grant-backdrop"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) closeGrantDialog();
          }}
        >
          <div
            className="armory-grant-dialog"
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="armory-grant-title"
            aria-describedby="armory-grant-description"
            style={{ borderTopColor: ARMORY_RARITY_COLORS[selectedSet.rarity] }}
          >
            <button
              className="armory-grant-close"
              type="button"
              aria-label="Close grant confirmation"
              disabled={granting}
              onClick={closeGrantDialog}
            >
              <X size={18} />
            </button>
            <Gift size={22} style={{ color: ARMORY_RARITY_COLORS[selectedSet.rarity] }} />
            <h3 id="armory-grant-title">
              Grant a random {selectedSet.rarity.charAt(0) + selectedSet.rarity.slice(1).toLowerCase()} artifact?
            </h3>
            <p id="armory-grant-description">
              One artifact will be added to <strong>{inventory.name}</strong>. This does not spend a Forge Token.
            </p>
            <div className="armory-grant-odds" aria-label="Random artifact slot odds">
              <span>Boots <strong>40%</strong></span>
              <span>Gloves <strong>30%</strong></span>
              <span>Armor <strong>20%</strong></span>
              <span>Headgear <strong>10%</strong></span>
            </div>
            <div className="armory-grant-actions">
              <button className="btn btn-ghost btn-sm" type="button" autoFocus disabled={granting} onClick={closeGrantDialog}>
                Cancel
              </button>
              <button className="btn btn-primary btn-sm" type="button" disabled={granting} onClick={grantArtifact}>
                <Gift size={15} /> {granting ? 'Granting...' : 'Grant Artifact'}
              </button>
            </div>
          </div>
        </div>
      )}

      <style jsx>{`
        .armory-grant-controls {
          display: grid;
          grid-template-columns: minmax(190px, 280px) auto;
          align-items: end;
          gap: 10px;
          padding: 14px 0;
          border-bottom: 1px solid var(--color-border);
        }
        .armory-grant-controls label {
          min-width: 0;
        }
        .armory-grant-controls .btn {
          min-height: 40px;
          justify-self: start;
        }
        .armory-grant-notice {
          margin-top: 12px;
        }
        .armory-grant-backdrop {
          position: fixed;
          inset: 0;
          z-index: 1300;
          display: grid;
          place-items: center;
          padding: 20px;
          background: rgba(0, 0, 0, 0.74);
        }
        .armory-grant-dialog {
          position: relative;
          width: min(440px, 100%);
          display: grid;
          gap: 12px;
          padding: 22px;
          border: 1px solid var(--color-border);
          border-top-width: 3px;
          border-radius: 8px;
          background: var(--color-bg-card);
          box-shadow: var(--shadow-lg);
        }
        .armory-grant-dialog h3,
        .armory-grant-dialog p {
          margin: 0;
        }
        .armory-grant-dialog h3 {
          padding-right: 32px;
          font-size: 1.08rem;
        }
        .armory-grant-dialog p {
          color: var(--color-text-secondary);
          line-height: 1.5;
        }
        .armory-grant-close {
          position: absolute;
          top: 8px;
          right: 8px;
          width: 38px;
          height: 38px;
          display: grid;
          place-items: center;
          border: 0;
          background: transparent;
          color: var(--color-text-muted);
          cursor: pointer;
        }
        .armory-grant-odds {
          display: grid;
          grid-template-columns: repeat(4, 1fr);
          border-top: 1px solid var(--color-border);
          border-bottom: 1px solid var(--color-border);
        }
        .armory-grant-odds span {
          display: grid;
          gap: 2px;
          padding: 9px 5px;
          color: var(--color-text-muted);
          font-size: 0.72rem;
          text-align: center;
        }
        .armory-grant-odds strong {
          color: var(--color-text-primary);
          font-size: 0.82rem;
        }
        .armory-grant-actions {
          display: flex;
          justify-content: flex-end;
          gap: 8px;
        }
        @media (max-width: 560px) {
          .armory-grant-controls {
            grid-template-columns: 1fr;
          }
          .armory-grant-controls .btn {
            width: 100%;
          }
          .armory-grant-odds {
            grid-template-columns: repeat(2, 1fr);
          }
        }
      `}</style>
    </div>
  );
}
