'use client';

import { PROVIDER_PRESETS } from '@nivik/protocol';
import { Button, Pill, Select, useToast } from '@nivik/ui';
import { LockSimple, PlugsConnected, Plus } from '@phosphor-icons/react';
import { useEffect } from 'react';
import { useT } from '@/lib/i18n/provider';
import { providerHost, saveModelSettings } from '@/lib/provider-settings';
import {
  KEY_STORAGES,
  type ProviderConfig,
  useProviderKeys,
  useSettingsStore,
} from '@/lib/stores/settings-store';
import { CardHeading, RowsCard, SettingRow } from './primitives';
import { formatContextLength } from './provider-form';
import styles from './settings.module.css';

interface AiSectionProps {
  onAddProvider: () => void;
  onEditProvider: (id: string) => void;
}

export function AiSection({ onAddProvider, onEditProvider }: AiSectionProps) {
  const t = useT();
  const copy = t.settings.ai;
  const toast = useToast();
  const draft = useSettingsStore((s) => s.draft);
  const update = useSettingsStore((s) => s.update);
  const removeProvider = useSettingsStore((s) => s.removeProvider);
  const keys = useProviderKeys((s) => s.keys);

  // Adopt model edits left in an open settings tab by the earlier two-step save flow.
  useEffect(() => {
    saveModelSettings();
  }, []);

  return (
    <>
      <RowsCard>
        <CardHeading
          title={
            <>
              {copy.models}{' '}
              <span className={styles.count} title={copy.modelsCount(draft.providers.length)}>
                {draft.providers.length}
              </span>
            </>
          }
          description={copy.modelsDescription}
          action={
            <Button variant="primary" size="sm" onClick={onAddProvider}>
              <Plus size={15} weight="bold" aria-hidden="true" /> {copy.addModel}
            </Button>
          }
        />
        {draft.providers.length === 0 ? (
          <div className={styles.emptyProviders}>
            <span className={styles.emptyIcon}>
              <PlugsConnected size={20} aria-hidden="true" />
            </span>
            <h4>{copy.emptyTitle}</h4>
            <p>{copy.emptyDescription}</p>
            <Button variant="secondary" size="sm" onClick={onAddProvider}>
              <Plus size={14} weight="bold" aria-hidden="true" /> {copy.addModel}
            </Button>
          </div>
        ) : (
          <>
            {draft.providers.map((provider) => (
              <ProviderRow
                key={provider.id}
                provider={provider}
                hasKey={Boolean(keys[provider.id])}
                isDefault={provider.id === draft.defaultModel}
                isFast={provider.id === draft.fastModel}
                onSetDefault={() => {
                  update({ defaultModel: provider.id });
                  saveModelSettings();
                  toast(copy.defaultChanged(provider.name));
                }}
                onToggleFast={() => {
                  const next = provider.id === draft.fastModel ? null : provider.id;
                  update({ fastModel: next });
                  saveModelSettings();
                  toast(next ? copy.fastChanged(provider.name) : copy.fastCleared);
                }}
                onConfigure={() => onEditProvider(provider.id)}
                onRemove={() => {
                  removeProvider(provider.id);
                  saveModelSettings();
                  toast(copy.modelRemoved);
                }}
              />
            ))}
            <p className={styles.quietNote}>{copy.defaultNote}</p>
            <p className={styles.quietNote}>{copy.fastNote}</p>
          </>
        )}
      </RowsCard>

      <RowsCard>
        <CardHeading title={copy.keySecurity} description={copy.keySecurityDescription} />
        <SettingRow
          htmlFor="key-storage"
          label={copy.keyStorage}
          description={copy.keyStorageOptions[draft.keyStorage].description}
          width="form"
          control={
            <Select
              id="key-storage"
              value={draft.keyStorage}
              options={KEY_STORAGES.map((value) => ({
                value,
                label: copy.keyStorageOptions[value].label,
              }))}
              onValueChange={(keyStorage) => update({ keyStorage })}
            />
          }
        />
      </RowsCard>

      <p className={styles.note}>
        <LockSimple size={14} aria-hidden="true" />
        {draft.keyStorage === 'device' ? copy.keysNoteDevice : copy.keysNote}
      </p>
    </>
  );
}

interface ProviderRowProps {
  provider: ProviderConfig;
  hasKey: boolean;
  isDefault: boolean;
  isFast: boolean;
  onSetDefault: () => void;
  onToggleFast: () => void;
  onConfigure: () => void;
  onRemove: () => void;
}

/** "3 days ago" style stamp for a verification; `at: 0` is a result from before probing existed. */
function verifiedText(
  copy: ReturnType<typeof useT>['settings']['ai'],
  verified: NonNullable<ProviderConfig['verified']>,
  now: number,
): string {
  if (verified.at === 0) return copy.testedLegacy(verified.latencyMs);
  const days = Math.floor((now - verified.at) / 86_400_000);
  return copy.verified(verified.latencyMs, days);
}

const CAPABILITY_ORDER = ['text', 'json', 'tools', 'vision'] as const;

function ProviderRow({
  provider,
  hasKey,
  isDefault,
  isFast,
  onSetDefault,
  onToggleFast,
  onConfigure,
  onRemove,
}: ProviderRowProps) {
  const t = useT();
  const copy = t.settings.ai;
  const keyStorage = useSettingsStore((s) => s.saved.keyStorage);
  const driver =
    provider.kind === 'openai-compatible'
      ? copy.formats[provider.compatibility]
      : PROVIDER_PRESETS[provider.kind].name;

  return (
    <div className={styles.providerRow}>
      <div>
        <div className={styles.providerName}>
          {provider.name}
          {isDefault && <Pill className={styles.defaultPill}>{copy.defaultBadge}</Pill>}
          {isFast && <Pill className={styles.fastPill}>{copy.fastBadge}</Pill>}
          <Pill>
            {hasKey
              ? keyStorage === 'device'
                ? copy.keyOnDevice
                : copy.keyInSession
              : copy.keyNeeded}
          </Pill>
        </div>
        <p className={styles.providerMeta}>
          {provider.model} · {driver} · {providerHost(provider.url)}
        </p>
        <p className={styles.providerCaps}>
          {provider.verified ? verifiedText(copy, provider.verified, Date.now()) : copy.notTested}
          {provider.capabilities && (
            <>
              {' · '}
              {CAPABILITY_ORDER.filter((name) => provider.capabilities?.[name])
                .map((name) => copy.capabilityNames[name])
                .join(' · ')}
              {' · '}
              {copy.contextLength(formatContextLength(provider.capabilities.contextLength))}
            </>
          )}
        </p>
      </div>
      <div className={styles.providerActions}>
        {!isDefault && (
          <Button size="sm" variant="ghost" onClick={onSetDefault}>
            {copy.setDefault}
          </Button>
        )}
        <Button size="sm" variant="ghost" onClick={onToggleFast}>
          {isFast ? copy.clearFast : copy.setFast}
        </Button>
        <Button size="sm" onClick={onConfigure}>
          {t.common.configure}
        </Button>
        <Button size="sm" variant="ghost" onClick={onRemove}>
          {t.common.remove}
        </Button>
      </div>
    </div>
  );
}
