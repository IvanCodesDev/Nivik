import { applyKeyStorageChange, loadDeviceKeys, persistKey } from '@/lib/provider-keys';
import {
  migrateSettings,
  type Settings,
  selectIsDirty,
  useProviderKeys,
  useSettingsStore,
} from '@/lib/stores/settings-store';

export function providerHost(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

/** Model actions take effect immediately; other preferences keep their normal save/discard flow. */
export function saveModelSettings() {
  const { draft, saved } = useSettingsStore.getState();
  const { providers, defaultModel, fastModel } = draft;
  if (
    defaultModel === saved.defaultModel &&
    fastModel === saved.fastModel &&
    JSON.stringify(providers) === JSON.stringify(saved.providers)
  )
    return;
  useSettingsStore.setState({ saved: { ...saved, providers, defaultModel, fastModel } });
}

/** Read the saved model and its credentials together, including changes made in another tab. */
export async function generationConfig() {
  const local = useSettingsStore.getState().saved;
  const { storage, name } = useSettingsStore.persist.getOptions();
  const record = name ? await storage?.getItem(name) : undefined;
  const settings = record ? migrateSettings(record.state, record.version ?? 0).saved : local;
  if (settings.keyStorage === 'device') return { settings, keys: await loadDeviceKeys() };

  return { settings, keys: sessionKeys(settings, local) };
}

// Session secrets belong to this tab and to the endpoint where they were entered.
function sessionKeys(settings: Settings, local: Settings) {
  const keys: Record<string, string> = {};
  const session = useProviderKeys.getState();
  for (const provider of settings.providers) {
    const key = session.keys[provider.id];
    const endpoint =
      session.endpoints[provider.id] ??
      (local.keyStorage === 'session'
        ? local.providers.find((p) => p.id === provider.id)?.url
        : undefined);
    if (key && endpoint === provider.url) keys[provider.id] = key;
  }
  return keys;
}

/** Honor the model-key storage choice before reporting the credential ready. */
export async function saveGenerationKey(
  id: string,
  endpoint: string,
  key: string,
  settings: Settings,
  remember: boolean,
) {
  await persistKey(id, key, settings.keyStorage, undefined, endpoint);
  if (!remember || settings.keyStorage === 'device') return;
  const keys = sessionKeys(settings, useSettingsStore.getState().saved);
  // The settings form can be saving a newly added model as well.
  await applyKeyStorageChange('session', 'device', { ...keys, [id]: key });
  useSettingsStore.setState((state) => {
    const saved = { ...settings, keyStorage: 'device' } as const;
    return {
      saved,
      draft: selectIsDirty(state) ? { ...state.draft, keyStorage: 'device' } : saved,
    };
  });
}
