import { useState, useCallback, useEffect, useRef } from 'react';
import type { Dataset, DatasetImage } from '../types';

export interface DatasetConceptSettings {
  triggerTags: string;
  prependTags: string;
  captionMode: 'tags' | 'natural';
  modelRepo: string;
  naturalModelRepo: string;
  taggerDevice: 'auto' | 'cpu' | 'cuda';
  naturalDevice: 'auto' | 'cpu' | 'cuda';
  naturalMaxNewTokens: number;
  generalThreshold: number;
  characterThreshold: number;
  ratingThreshold: number;
  generalMcutEnabled: boolean;
  characterMcutEnabled: boolean;
  includeGeneralTags: boolean;
  includeStyleTags: boolean;
  includeCharacterTags: boolean;
  includeCopyrightTags: boolean;
  includeArtistTags: boolean;
  includeMetaTags: boolean;
  includeRatingTags: boolean;
  maxTags: number;
  preserveExisting: boolean;
  replaceUnderscoresWithSpaces: boolean;
  updatedAt?: number;
}

export interface DatasetArchiveResult {
  archivePath: string;
  archiveBytes: number;
  sourceBytes: number;
  savedBytes: number;
  compressionPercent: number;
  fileCount: number;
  directoryCount: number;
}

type DatasetActionResult = { success: true } | { success: false; error: string };

export function useDatasets() {
  const [datasets, setDatasets] = useState<Dataset[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [hasLoaded, setHasLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const listRequestSequence = useRef(0);

  const getResponseError = async (response: Response, fallback: string): Promise<string> => {
    try {
      const data = await response.json();
      return typeof data?.error === 'string' ? data.error : fallback;
    } catch {
      return fallback;
    }
  };

  // Fetch all datasets
  const fetchDatasets = useCallback(async (): Promise<Dataset[] | null> => {
    const requestSequence = ++listRequestSequence.current;
    setIsLoading(true);
    setError(null);

    try {
      const response = await fetch('/api/datasets?summary=1');
      if (!response.ok) throw new Error(await getResponseError(response, 'Failed to fetch datasets'));

      const data = await response.json();
      if (!Array.isArray(data?.datasets)) throw new Error('Invalid dataset list response');
      if (requestSequence === listRequestSequence.current) {
        setDatasets(data.datasets);
        setHasLoaded(true);
      }
      return data.datasets;
    } catch (err: any) {
      if (requestSequence === listRequestSequence.current) setError(err.message);
      return null;
    } finally {
      if (requestSequence === listRequestSequence.current) setIsLoading(false);
    }
  }, []);

  // Create new dataset
  const createDataset = useCallback(async (name: string): Promise<string | null> => {
    try {
      const response = await fetch('/api/datasets', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name }),
      });

      if (!response.ok) throw new Error(await getResponseError(response, 'Failed to create dataset'));
      const data = await response.json();
      if (!data?.success || typeof data.name !== 'string' || !data.name) throw new Error('Invalid dataset create response');
      await fetchDatasets();
      return data.name;
    } catch (err: any) {
      setError(err.message);
      return null;
    }
  }, [fetchDatasets]);

  // Delete dataset
  const deleteDataset = useCallback(async (name: string): Promise<boolean> => {
    try {
      const response = await fetch(`/api/datasets/${encodeURIComponent(name)}`, {
        method: 'DELETE',
      });

      if (!response.ok) throw new Error(await getResponseError(response, 'Failed to delete dataset'));

      await fetchDatasets();
      return true;
    } catch (err: any) {
      setError(err.message);
      return false;
    }
  }, [fetchDatasets]);

  // Rename dataset
  const renameDataset = useCallback(async (oldName: string, newName: string): Promise<string | null> => {
    try {
      const response = await fetch(`/api/datasets/${encodeURIComponent(oldName)}/rename`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ newName }),
      });

      if (!response.ok) throw new Error(await getResponseError(response, 'Failed to rename dataset'));

      const data = await response.json();
      if (typeof data?.name !== 'string' || !data.name) throw new Error('Invalid dataset rename response');
      await fetchDatasets();
      return data.name;
    } catch (err: any) {
      setError(err.message);
      return null;
    }
  }, [fetchDatasets]);

  const archiveDataset = useCallback(async (name: string): Promise<DatasetArchiveResult> => {
    setError(null);
    try {
      const response = await fetch(`/api/datasets/${encodeURIComponent(name)}/archive`, {
        method: 'POST',
      });
      if (!response.ok) throw new Error(await getResponseError(response, 'Failed to create dataset ZIP'));
      const result = await response.json() as DatasetArchiveResult;
      await fetchDatasets();
      return result;
    } catch (err: any) {
      setError(err.message);
      throw err;
    }
  }, [fetchDatasets]);

  // Delete concept folder
  const deleteConcept = useCallback(async (
    datasetName: string,
    conceptName: string
  ): Promise<boolean> => {
    try {
      const response = await fetch(
        `/api/datasets/${encodeURIComponent(datasetName)}/concept/${encodeURIComponent(conceptName)}`,
        { method: 'DELETE' }
      );

      if (!response.ok) throw new Error(await getResponseError(response, 'Failed to delete concept'));

      await fetchDatasets();
      return true;
    } catch (err: any) {
      setError(err.message);
      return false;
    }
  }, [fetchDatasets]);

  // Get images in a concept
  const getConceptImages = useCallback(async (
    datasetName: string,
    conceptFolder: string
  ): Promise<DatasetImage[] | null> => {
    try {
      const response = await fetch(
        `/api/datasets/${encodeURIComponent(datasetName)}/concept/${encodeURIComponent(conceptFolder)}/images`,
        { cache: 'no-store', signal: AbortSignal.timeout(90_000) },
      );

      if (!response.ok) throw new Error(await getResponseError(response, 'Failed to fetch images'));

      const data = await response.json();
      if (!Array.isArray(data?.images)) throw new Error('Invalid concept image response');
      return data.images;
    } catch (err: any) {
      setError(err.message);
      return null;
    }
  }, []);

  const getConceptSettings = useCallback(async (
    datasetName: string,
    conceptFolder: string
  ): Promise<DatasetConceptSettings | null> => {
    try {
      const response = await fetch(
        `/api/datasets/${encodeURIComponent(datasetName)}/concept/${encodeURIComponent(conceptFolder)}/settings`,
        { cache: 'no-store', signal: AbortSignal.timeout(15_000) }
      );
      if (!response.ok) throw new Error(await getResponseError(response, 'Failed to fetch concept settings'));
      const data = await response.json();
      if (!data?.settings || typeof data.settings !== 'object' || Array.isArray(data.settings)) throw new Error('Invalid concept settings response');
      return data.settings;
    } catch (err: any) {
      setError(err.message);
      return null;
    }
  }, []);

  const saveConceptSettings = useCallback(async (
    datasetName: string,
    conceptFolder: string,
    settings: Partial<DatasetConceptSettings>
  ): Promise<DatasetConceptSettings> => {
    try {
      const response = await fetch(
        `/api/datasets/${encodeURIComponent(datasetName)}/concept/${encodeURIComponent(conceptFolder)}/settings`,
        {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(settings),
          signal: AbortSignal.timeout(15_000),
        }
      );
      if (!response.ok) throw new Error(await getResponseError(response, 'Failed to save concept settings'));
      const data = await response.json();
      if (!data?.success || !data.settings || !Number.isFinite(data.settings.updatedAt)) throw new Error('Invalid concept settings save response');
      return data.settings;
    } catch (err: any) {
      setError(err.message);
      throw err;
    }
  }, []);

  // Save caption for an image
  const saveCaption = useCallback(async (
    datasetName: string,
    conceptFolder: string,
    imageName: string,
    caption: string,
    captionRevision: string,
  ): Promise<import('./useCaptionDraft').SavedCaption> => {
    const response = await fetch('/api/dataset/save-caption', {
      method: 'POST',
      signal: AbortSignal.timeout(30_000),
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        dataset: datasetName,
        concept: conceptFolder,
        image: imageName,
        caption,
        captionRevision,
      }),
    });
    if (!response.ok) {
      throw Object.assign(new Error(await getResponseError(response, 'Could not save caption.')), { status: response.status });
    }
    const saved = await response.json();
    if (typeof saved?.captionRevision !== 'string' || !saved.captionRevision || typeof saved.caption !== 'string') {
      throw new Error('Could not confirm the saved caption.');
    }
    return { caption: saved.caption, captionRevision: saved.captionRevision };
  }, []);

  // Move images between concepts
  const moveImages = useCallback(async (
    datasetName: string,
    images: string[],
    fromConcept: string,
    toDataset: string,
    toConcept: string
  ): Promise<DatasetActionResult> => {
    try {
      const response = await fetch('/api/datasets/move-images', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          dataset: datasetName,
          images,
          from: fromConcept,
          toDataset,
          to: toConcept,
        }),
      });

      if (!response.ok) throw new Error(await getResponseError(response, 'Failed to move images'));

      await fetchDatasets();
      return { success: true };
    } catch (err: any) {
      const message = err instanceof Error ? err.message : 'Failed to move images';
      setError(message);
      return { success: false, error: message };
    }
  }, [fetchDatasets]);

  // Delete images
  const deleteImages = useCallback(async (
    datasetName: string,
    conceptFolder: string,
    images: string[]
  ): Promise<DatasetActionResult> => {
    try {
      const response = await fetch('/api/datasets/delete-images', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          dataset: datasetName,
          concept: conceptFolder,
          images,
        }),
      });

      if (!response.ok) throw new Error(await getResponseError(response, 'Failed to delete images'));
      await fetchDatasets();
      return { success: true };
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to delete images';
      // A filesystem error can occur after some images were deleted.
      await fetchDatasets();
      setError(message);
      return { success: false, error: message };
    }
  }, [fetchDatasets]);

  // Load on mount
  useEffect(() => {
    fetchDatasets();
  }, [fetchDatasets]);

  return {
    datasets,
    isLoading,
    hasLoaded,
    error,
    fetchDatasets,
    createDataset,
    deleteDataset,
    renameDataset,
    archiveDataset,
    deleteConcept,
    getConceptImages,
    getConceptSettings,
    saveConceptSettings,
    saveCaption,
    moveImages,
    deleteImages,
  };
}
