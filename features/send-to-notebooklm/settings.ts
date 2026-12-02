import { storage } from 'wxt/utils/storage';

export interface NotebookLmTarget {
  id: string;
  title: string;
}

export interface NotebookLmSettings {
  /** Email of the Google account to use; null uses the browser's default account. */
  account: string | null;
  /** Notebook to add sources to; null creates a new notebook, named after the page, each time. */
  target: NotebookLmTarget | null;
  openAfterSend: boolean;
}

export const DEFAULT_NOTEBOOKLM_SETTINGS: NotebookLmSettings = {
  account: null,
  target: null,
  openAfterSend: false,
};

export const notebookLmSettingsItem = storage.defineItem<Partial<NotebookLmSettings>>('sync:notebookLmSettings', {
  fallback: {},
});

export async function getNotebookLmSettings(): Promise<NotebookLmSettings> {
  return { ...DEFAULT_NOTEBOOKLM_SETTINGS, ...(await notebookLmSettingsItem.getValue()) };
}

export async function updateNotebookLmSettings(patch: Partial<NotebookLmSettings>): Promise<void> {
  await notebookLmSettingsItem.setValue({ ...(await notebookLmSettingsItem.getValue()), ...patch });
}
