import { UmbraSelectControl } from '@/components/ui/UmbraSelectControl';
import { useI18n } from '@/i18n';
import { useState, useEffect, useMemo, useRef, type DragEvent, type MouseEvent, type KeyboardEvent } from 'react';
import { Archive, Trash2, Move, Tag, Check, CheckSquare, Square, Loader2, Upload, X, Flag, Sparkles, Copy, FolderOpen, Search, ChevronRight, ChevronDown, SlidersHorizontal, RefreshCw, ArrowUpAZ, ArrowDownAZ, PanelRight, FolderTree, ZoomIn, MoreHorizontal } from 'lucide-react';
import { ContextMenu } from '@/components/ui/ContextMenu';
import type { ContextMenuItem } from '@/hooks/useContextMenu';
import { useStore } from '@/store/useStore';
import { useDropZone } from '@/lib/dnd';
import type { DroppedImage } from '@/lib/dnd/SimpleDragDrop';
import { showInFileExplorer } from '@/utils/fileExplorer';
import { isUmbraRemoteClient } from '@/utils/hostOnly';
import { DatasetTree } from './components/DatasetTree';
import { CaptionEditor } from './components/CaptionEditor';
import { DatasetLightbox } from './components/DatasetLightbox';
import { DeleteConfirmModal } from './components/DeleteConfirmModal';
import { useDatasets } from './hooks/useDatasets';
import type { DatasetConceptSettings } from './hooks/useDatasets';
import type { DatasetImage } from './types';
import { redownloadDatasetImage } from './datasetMedia';
import { DatasetRedownloadButton } from './components/DatasetRedownloadButton';
import { DatasetThumbnail } from './components/DatasetThumbnail';
import { createConceptSettingsSession, type ConceptSaveStatus } from './conceptSettingsSession';
import { browseDatasetImages, selectDatasetImageRange, type DatasetCaptionFilter, type DatasetImageSort } from './datasetBrowse';
import { DATASET_IMAGE_ACCEPT, isDatasetImageFile, isExternalDatasetFileDrag, prepareDatasetFileImport, uploadDatasetImage } from './datasetFileImport';

const DATASET_IMAGE_PAGE_SIZE = 120;
const WAIFU_MODEL_OPTIONS = [
  { id: 'SmilingWolf/wd-vit-tagger-v3', label: 'wd-vit' },
  { id: 'SmilingWolf/wd-convnext-tagger-v3', label: 'wd-convnext' },
  { id: 'SmilingWolf/wd-eva02-large-tagger-v3', label: 'wd-eva02' },
  { id: 'SmilingWolf/wd-swinv2-tagger-v3', label: 'wd-swinv2' },
  { id: 'pixai-labs/pixai-tagger-v1.0', label: 'PixAI Tagger v1.0' },
];
const NATURAL_MODEL_OPTIONS = [
  {
    id: 'prithivMLmods/Qwen2-VL-2B-Abliterated-Caption-it',
    label: 'Qwen2-VL 2B Uncensored',
  },
];

const DEFAULT_CONCEPT_SETTINGS: DatasetConceptSettings = {
  triggerTags: '',
  prependTags: '',
  captionMode: 'tags',
  modelRepo: WAIFU_MODEL_OPTIONS[0].id,
  naturalModelRepo: NATURAL_MODEL_OPTIONS[0].id,
  taggerDevice: 'auto',
  naturalDevice: 'auto',
  naturalMaxNewTokens: 192,
  generalThreshold: 0.35,
  characterThreshold: 0.85,
  ratingThreshold: 0.25,
  generalMcutEnabled: false,
  characterMcutEnabled: false,
  includeGeneralTags: true,
  includeStyleTags: true,
  includeCharacterTags: true,
  includeCopyrightTags: false,
  includeArtistTags: false,
  includeMetaTags: false,
  includeRatingTags: false,
  maxTags: 120,
  preserveExisting: false,
  replaceUnderscoresWithSpaces: false,
};

function formatArchiveBytes(value: number): string {
  const bytes = Math.max(0, Number(value) || 0);
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 ** 3) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
}

function getDroppedImageUrl(dataTransfer: DataTransfer): string {
  const uriList = dataTransfer.getData('text/uri-list');
  const plainText = dataTransfer.getData('text/plain');
  const mozUrl = dataTransfer.getData('text/x-moz-url');
  const html = dataTransfer.getData('text/html');
  const candidates = [uriList, plainText, mozUrl]
    .flatMap((value) => value.split(/\r?\n/))
    .map((value) => value.trim())
    .filter((value) => value && !value.startsWith('#'));

  const htmlMatch = html.match(/<img[^>]+src=["']([^"']+)["']/i) || html.match(/https?:\/\/[^\s"'<>]+/i);
  if (htmlMatch) {
    candidates.push(htmlMatch[1] || htmlMatch[0]);
  }

  return candidates.find((value) => /^https?:\/\//i.test(value) || /^data:image\//i.test(value)) || '';
}

function hasNativeImageDrop(dataTransfer: DataTransfer): boolean {
  const types = Array.from(dataTransfer.types || []);
  if (types.includes('application/json')) return false;
  if (Array.from(dataTransfer.files || []).some(isDatasetImageFile)) return true;
  return types.some((type) => ['Files', 'text/uri-list', 'text/plain', 'text/html', 'text/x-moz-url'].includes(type));
}

function extractNativeDroppedImages(dataTransfer: DataTransfer): DroppedImage[] {
  const images: DroppedImage[] = Array.from(dataTransfer.files || [])
    .filter(isDatasetImageFile)
    .map((file): DroppedImage => ({ kind: 'file', file, name: file.name, type: file.type }));

  const url = getDroppedImageUrl(dataTransfer);
  if (url) {
    images.push({ kind: 'url', url });
  }

  return images;
}

export function DatasetsTab() {
  const [recoveringCaptions, setRecoveringCaptions] = useState(false);
  const { t } = useI18n();
  const { showToast } = useStore();
  const {
    datasets,
    isLoading: isLoadingDatasets,
    fetchDatasets,
    deleteDataset,
    renameDataset,
    archiveDataset,
    createDataset,
    deleteConcept,
    getConceptImages,
    getConceptSettings,
    saveConceptSettings,
    saveCaption,
    moveImages,
    deleteImages,
    error: datasetError,
  } = useDatasets();

  const [selectedDataset, setSelectedDataset] = useState<string | null>(null);
  const [selectedConcept, setSelectedConcept] = useState<string | null>(null);
  const [images, setImages] = useState<DatasetImage[]>([]);
  const [visibleImageCount, setVisibleImageCount] = useState(DATASET_IMAGE_PAGE_SIZE);
  const [selectedImages, setSelectedImages] = useState<Set<string>>(new Set());
  const [focusedImage, setFocusedImage] = useState<DatasetImage | null>(null);
  const [imageQuery, setImageQuery] = useState('');
  const [captionFilter, setCaptionFilter] = useState<DatasetCaptionFilter>('all');
  const [imageSort, setImageSort] = useState<DatasetImageSort>('source');
  const [sortDescending, setSortDescending] = useState(false);
  const [tagSettingsOpen, setTagSettingsOpen] = useState(false);
  const [folderRailOpen, setFolderRailOpen] = useState(() => window.innerWidth >= 1024);
  const [captionPaneOpen, setCaptionPaneOpen] = useState(() => window.innerWidth >= 1280);
  const [folderMenu, setFolderMenu] = useState<{ x: number; y: number } | null>(null);
  const [imageContextMenu, setImageContextMenu] = useState<{ x: number; y: number; filename: string } | null>(null);
  const selectionAnchor = useRef<string | null>(null);
  const browsedImages = useMemo(() => browseDatasetImages(images, imageQuery, captionFilter, imageSort, sortDescending), [images, imageQuery, captionFilter, imageSort, sortDescending]);
  const filteredSelectionCount = browsedImages.filter(image => selectedImages.has(image.filename)).length;
  const [isLoadingImages, setIsLoadingImages] = useState(false);
  const [imageLoadError, setImageLoadError] = useState(false);
  const [repairingImages, setRepairingImages] = useState<Set<string>>(new Set());
  const repairLocks = useRef(new Set<string>());
  const conceptKey = JSON.stringify([selectedDataset, selectedConcept]);
  const activeConcept = useRef(conceptKey);
  const captionChannel = useRef<BroadcastChannel | null>(null);
  const imageLoadSequence = useRef(0);
  const imageScrollRef = useRef<HTMLDivElement | null>(null);
  activeConcept.current = conceptKey;
  const repairKey = (filename: string) => JSON.stringify([selectedDataset, selectedConcept, filename]);
  const handleRedownload = async (image: DatasetImage) => {
    if (!selectedDataset || !selectedConcept) return;
    const key = repairKey(image.filename);
    if (repairLocks.current.has(key)) return;
    repairLocks.current.add(key);
    setRepairingImages(previous => new Set(previous).add(key));
    try {
      await redownloadDatasetImage(selectedDataset, selectedConcept, image.filename);
      if (activeConcept.current === conceptKey) await loadImages(true);
      captionChannel.current?.postMessage({ conceptKey });
      showToast('Original image restored. Captions kept.', 'success');
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'Image re-download failed.', 'error');
    } finally {
      repairLocks.current.delete(key);
      setRepairingImages(previous => { const next = new Set(previous); next.delete(key); return next; });
    }
  };

  // Modal states
  const [showNewConcept, setShowNewConcept] = useState(false);
  const [renameDatasetTarget, setRenameDatasetTarget] = useState<string | null>(null);
  const [showMoveModal, setShowMoveModal] = useState(false);
  const [newName, setNewName] = useState('');
  const [moveToConcept, setMoveToConcept] = useState('');
  const [isImporting, setIsImporting] = useState(false);
  const importInProgress = useRef(false);
  const importInputRef = useRef<HTMLInputElement | null>(null);
  const externalDragDepth = useRef(0);
  const [externalDropActive, setExternalDropActive] = useState(false);
  const [importFeedback, setImportFeedback] = useState<{ text: string; error: boolean } | null>(null);
  const [createError, setCreateError] = useState<string | null>(null);
  const [isCreating, setIsCreating] = useState(false);
  const [nativeDropActive, setNativeDropActive] = useState(false);
  const [renameValue, setRenameValue] = useState('');
  const [triggerTags, setTriggerTags] = useState('');
  const [prependTags, setPrependTags] = useState('');
  const [captionMode, setCaptionMode] = useState<'tags' | 'natural'>('tags');
  const [taggerModel, setTaggerModel] = useState(WAIFU_MODEL_OPTIONS[0].id);
  const [naturalModel, setNaturalModel] = useState(NATURAL_MODEL_OPTIONS[0].id);
  const [taggerDevice, setTaggerDevice] = useState<'auto' | 'cpu' | 'cuda'>('auto');
  const [tagProgress, setTagProgress] = useState<{ total: number; completed: number; failed: number; filename: string; phase: string; concept: string } | null>(null);
  const [captionJobId, setCaptionJobId] = useState('');
  const activeCaptionJob = useRef('');
  const [naturalDevice, setNaturalDevice] = useState<'auto' | 'cpu' | 'cuda'>('auto');
  const [naturalMaxNewTokens, setNaturalMaxNewTokens] = useState(DEFAULT_CONCEPT_SETTINGS.naturalMaxNewTokens);
  const [generalThreshold, setGeneralThreshold] = useState(DEFAULT_CONCEPT_SETTINGS.generalThreshold);
  const [characterThreshold, setCharacterThreshold] = useState(DEFAULT_CONCEPT_SETTINGS.characterThreshold);
  const [ratingThreshold, setRatingThreshold] = useState(DEFAULT_CONCEPT_SETTINGS.ratingThreshold);
  const [maxTags, setMaxTags] = useState(DEFAULT_CONCEPT_SETTINGS.maxTags);
  const [generalMcutEnabled, setGeneralMcutEnabled] = useState(DEFAULT_CONCEPT_SETTINGS.generalMcutEnabled);
  const [characterMcutEnabled, setCharacterMcutEnabled] = useState(DEFAULT_CONCEPT_SETTINGS.characterMcutEnabled);
  const [includeGeneralTags, setIncludeGeneralTags] = useState(DEFAULT_CONCEPT_SETTINGS.includeGeneralTags);
  const [includeStyleTags, setIncludeStyleTags] = useState(DEFAULT_CONCEPT_SETTINGS.includeStyleTags);
  const [includeCharacterTags, setIncludeCharacterTags] = useState(DEFAULT_CONCEPT_SETTINGS.includeCharacterTags);
  const [includeCopyrightTags, setIncludeCopyrightTags] = useState(DEFAULT_CONCEPT_SETTINGS.includeCopyrightTags);
  const [includeArtistTags, setIncludeArtistTags] = useState(DEFAULT_CONCEPT_SETTINGS.includeArtistTags);
  const [includeMetaTags, setIncludeMetaTags] = useState(DEFAULT_CONCEPT_SETTINGS.includeMetaTags);
  const [includeRatingTags, setIncludeRatingTags] = useState(DEFAULT_CONCEPT_SETTINGS.includeRatingTags);
  const [conceptSettingsReadyKey, setConceptSettingsReadyKey] = useState('');
  const [conceptSettingsFailed, setConceptSettingsFailed] = useState(false);
  const [conceptSettingsRetry, setConceptSettingsRetry] = useState(0);
  const conceptSessions = useRef(new Map<string, ReturnType<typeof createConceptSettingsSession>>());
  const [conceptSaveStatus, setConceptSaveStatus] = useState<ConceptSaveStatus>({ state: 'saved' });
  const [autoTagging, setAutoTagging] = useState(false);
  const [replaceUnderscoresWithSpaces, setReplaceUnderscoresWithSpaces] = useState(false);
  const [archivingDataset, setArchivingDataset] = useState<string | null>(null);

  // Lightbox state
  const [lightboxOpen, setLightboxOpen] = useState(false);
  const [lightboxIndex, setLightboxIndex] = useState(0);
  const [flaggedForDeletion, setFlaggedForDeletion] = useState<Set<string>>(new Set());
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);

  const importDroppedImage = async (img: any, dataset: string, concept: string) => {
    if (img?.kind === 'file' && img.file instanceof File) {
      await uploadDatasetImage(img.file, dataset, concept);
      return;
    }

    if (img?.kind === 'url' && typeof img.url === 'string') {
      const response = await fetch('/api/datasets/import-image-url', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          url: img.url,
          dataset,
          concept,
        }),
      });
      if (!response.ok) {
        const data = await response.json().catch(() => null);
        throw new Error(data?.error || 'Failed to import dropped image URL');
      }
      return;
    }

    const sourcePath = img.relativePath || img.path;
    if (!sourcePath) throw new Error('Dropped image has no source path');

    const response = await fetch('/api/datasets/import-image', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sourcePath: sourcePath,
        dataset,
        concept,
      }),
    });
    if (!response.ok) {
      const data = await response.json().catch(() => null);
      throw new Error(data?.error || 'Failed to import image');
    }
  };

  const importDroppedImages = async (droppedImages: any[], skipped = 0) => {
    if (!selectedDataset || !selectedConcept || droppedImages.length === 0 || importInProgress.current) return;

    const dataset = selectedDataset;
    const concept = selectedConcept;
    const destination = dataset === concept ? dataset : `${dataset} / ${concept}`;
    importInProgress.current = true;
    setIsImporting(true);
    setImportFeedback({ text: `Importing 0 of ${droppedImages.length} images to ${destination}…`, error: false });
    try {
      let imported = 0;
      let completed = 0;
      const failures: string[] = [];
      for (const img of droppedImages) {
        try {
          await importDroppedImage(img, dataset, concept);
          imported++;
        } catch (error) {
          failures.push(error instanceof Error ? error.message : 'Image import failed');
        }
        completed++;
        setImportFeedback({ text: `Importing ${completed} of ${droppedImages.length} images to ${destination}…`, error: false });
      }
      const refreshed = await loadImages();
      await fetchDatasets();
      const summary = `Imported ${imported} of ${droppedImages.length} images to ${destination}.${skipped ? ` Skipped ${skipped} unsupported or empty file${skipped === 1 ? '' : 's'}.` : ''}`;
      if (refreshed === null && activeConcept.current === conceptKey) {
        setImportFeedback({ text: `${summary} Refresh the folder to see your images.${failures.length ? ` ${failures[0]}` : ''}`, error: true });
        return;
      }
      setImportFeedback({ text: `${summary}${failures.length ? ` ${failures.length} failed. ${failures[0]}` : ''}`, error: failures.length > 0 });
    } catch (error) {
      setImportFeedback({ text: error instanceof Error ? error.message : 'Could not refresh imported images', error: true });
    } finally {
      importInProgress.current = false;
      setIsImporting(false);
      setNativeDropActive(false);
    }
  };

  const importExternalFiles = async (files: Iterable<File>) => {
    if (importInProgress.current) {
      showToast('An import is already running. Wait for it to finish before adding more images.', 'info');
      return;
    }
    if (!selectedDataset || !selectedConcept) {
      setImportFeedback({ text: 'Choose a dataset folder first, then drop your images again.', error: true });
      setFolderRailOpen(true);
      return;
    }
    const { images: droppedImages, skipped } = prepareDatasetFileImport(files);
    if (!droppedImages.length) {
      setImportFeedback({ text: 'No supported images found. Drop PNG, JPEG, WebP, GIF, BMP or AVIF files. Open folders on your computer and select their images first.', error: true });
      return;
    }
    await importDroppedImages(droppedImages, skipped);
  };

  const handleExternalDrag = (event: DragEvent<HTMLDivElement>) => {
    if (!isExternalDatasetFileDrag(event.dataTransfer)) return;
    event.preventDefault();
    event.stopPropagation();
    event.dataTransfer.dropEffect = selectedDataset && selectedConcept && !isImporting ? 'copy' : 'none';
    if (event.type === 'dragenter') externalDragDepth.current++;
    setExternalDropActive(true);
  };

  useEffect(() => {
    const resetDrag = () => { externalDragDepth.current = 0; setExternalDropActive(false); setNativeDropActive(false); };
    window.addEventListener('dragend', resetDrag);
    window.addEventListener('blur', resetDrag);
    return () => { window.removeEventListener('dragend', resetDrag); window.removeEventListener('blur', resetDrag); };
  }, []);

  const handleNativeDragOver = (e: DragEvent<HTMLDivElement>) => {
    if (!selectedDataset || !selectedConcept || !hasNativeImageDrop(e.dataTransfer)) return false;
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = 'copy';
    setNativeDropActive(true);
    return true;
  };

  const handleNativeDrop = async (e: DragEvent<HTMLDivElement>) => {
    if (!selectedDataset || !selectedConcept || !hasNativeImageDrop(e.dataTransfer)) return false;
    e.preventDefault();
    e.stopPropagation();

    setNativeDropActive(false);
    const droppedImages = extractNativeDroppedImages(e.dataTransfer);
    await importDroppedImages(droppedImages);
    return true;
  };

  useEffect(() => {
    if ((showNewConcept || renameDatasetTarget) && datasetError) {
      setCreateError(datasetError);
    }
  }, [datasetError, showNewConcept, renameDatasetTarget]);

  // Droppable for receiving filmstrip images - COPY action
  const dropZoneResult = useDropZone({
    id: 'dataset-concept-drop',
    type: 'dataset-concept',
    actionType: 'copy',
    dataset: selectedDataset || undefined,
    concept: selectedConcept || undefined,
    onDrop: async (images: any[]) => {
      await importDroppedImages(images);
    },
    disabled: !selectedDataset || !selectedConcept,
  });

  const { setNodeRef: setDropRef, isOver, ...dropHandlers } = dropZoneResult;
  const selectedConceptSettingsKey = selectedDataset && selectedConcept
    ? `${selectedDataset}/${selectedConcept}`
    : '';

  const applyConceptSettings = (settings: Partial<DatasetConceptSettings> | null) => {
    const next = { ...DEFAULT_CONCEPT_SETTINGS, ...(settings || {}) };
    setTriggerTags(next.triggerTags || '');
    setPrependTags(next.prependTags || '');
    setCaptionMode(next.captionMode === 'natural' ? 'natural' : 'tags');
    setTaggerModel(next.modelRepo || DEFAULT_CONCEPT_SETTINGS.modelRepo);
    setNaturalModel(next.naturalModelRepo || DEFAULT_CONCEPT_SETTINGS.naturalModelRepo);
    setTaggerDevice(next.taggerDevice === 'cpu' || next.taggerDevice === 'cuda' ? next.taggerDevice : 'auto');
    setNaturalDevice(next.naturalDevice === 'cpu' || next.naturalDevice === 'cuda' ? next.naturalDevice : 'auto');
    setNaturalMaxNewTokens(Number.isFinite(Number(next.naturalMaxNewTokens))
      ? Math.max(32, Math.min(512, Math.floor(Number(next.naturalMaxNewTokens))))
      : DEFAULT_CONCEPT_SETTINGS.naturalMaxNewTokens);
    setGeneralThreshold(Number.isFinite(Number(next.generalThreshold)) ? Number(next.generalThreshold) : DEFAULT_CONCEPT_SETTINGS.generalThreshold);
    setCharacterThreshold(Number.isFinite(Number(next.characterThreshold)) ? Number(next.characterThreshold) : DEFAULT_CONCEPT_SETTINGS.characterThreshold);
    setRatingThreshold(Number.isFinite(Number(next.ratingThreshold)) ? Number(next.ratingThreshold) : DEFAULT_CONCEPT_SETTINGS.ratingThreshold);
    setMaxTags(Number.isFinite(Number(next.maxTags)) ? Math.max(1, Math.min(500, Math.floor(Number(next.maxTags)))) : DEFAULT_CONCEPT_SETTINGS.maxTags);
    setGeneralMcutEnabled(next.generalMcutEnabled === true);
    setCharacterMcutEnabled(next.characterMcutEnabled === true);
    setIncludeGeneralTags(next.includeGeneralTags !== false);
    setIncludeStyleTags(next.includeStyleTags !== false);
    setIncludeCharacterTags(next.includeCharacterTags !== false);
    setIncludeCopyrightTags(next.includeCopyrightTags === true);
    setIncludeArtistTags(next.includeArtistTags === true);
    setIncludeMetaTags(next.includeMetaTags === true);
    setIncludeRatingTags(next.includeRatingTags === true);
    setReplaceUnderscoresWithSpaces(next.replaceUnderscoresWithSpaces === true);
  };

  // Load images when concept is selected
  useEffect(() => {
    if (imageScrollRef.current) imageScrollRef.current.scrollTop = 0;
    setImages([]);
    setImageLoadError(false);
    setVisibleImageCount(DATASET_IMAGE_PAGE_SIZE);
    setSelectedImages(new Set());
    selectionAnchor.current = null;
    setImageContextMenu(null);
    setFlaggedForDeletion(new Set());
    setFocusedImage(null);
    setLightboxOpen(false);
    setShowDeleteConfirm(false);
    setShowMoveModal(false);
    setMoveToConcept('');
    if (selectedDataset && selectedConcept) {
      void loadImages();
    } else {
      setIsLoadingImages(false);
    }
    return () => { imageLoadSequence.current++; };
  }, [selectedDataset, selectedConcept]);

  useEffect(() => {
    setVisibleImageCount(DATASET_IMAGE_PAGE_SIZE);
    if (imageScrollRef.current) imageScrollRef.current.scrollTop = 0;
  }, [imageQuery, captionFilter, imageSort, sortDescending]);

  useEffect(() => {
    let cancelled = false;
    setConceptSettingsReadyKey('');
    setConceptSettingsFailed(false);

    if (!selectedDataset || !selectedConcept) {
      applyConceptSettings(DEFAULT_CONCEPT_SETTINGS);
      return () => {
        cancelled = true;
      };
    }

    const key = `${selectedDataset}/${selectedConcept}`;
    const existing = conceptSessions.current.get(key);
    if (existing) {
      applyConceptSettings(existing.draft);
      setConceptSaveStatus(existing.status);
      setConceptSettingsReadyKey(key);
      return;
    }
    void getConceptSettings(selectedDataset, selectedConcept).then((settings) => {
      if (cancelled) return;
      if (!settings) {
        setConceptSettingsFailed(true);
        return;
      }
      applyConceptSettings(settings);
      const session = createConceptSettingsSession(
        { ...DEFAULT_CONCEPT_SETTINGS, ...settings },
        value => saveConceptSettings(selectedDataset, selectedConcept, value),
        status => { if (activeConcept.current === conceptKey) setConceptSaveStatus(status); },
      );
      conceptSessions.current.set(key, session);
      setConceptSaveStatus(session.status);
      setConceptSettingsReadyKey(key);
    });

    return () => {
      cancelled = true;
    };
  }, [getConceptSettings, saveConceptSettings, selectedDataset, selectedConcept, conceptSettingsRetry]);

  useEffect(() => () => {
    for (const session of conceptSessions.current.values()) void session.flush();
  }, []);

  useEffect(() => {
    if (!selectedDataset || !selectedConcept || conceptSettingsReadyKey !== selectedConceptSettingsKey) return;

    conceptSessions.current.get(selectedConceptSettingsKey)?.update({
        triggerTags,
        prependTags,
        captionMode,
        modelRepo: taggerModel,
        naturalModelRepo: naturalModel,
        taggerDevice,
        naturalDevice,
        naturalMaxNewTokens,
        generalThreshold,
        characterThreshold,
        ratingThreshold,
        generalMcutEnabled,
        characterMcutEnabled,
        includeGeneralTags,
        includeStyleTags,
        includeCharacterTags,
        includeCopyrightTags,
        includeArtistTags,
        includeMetaTags,
        includeRatingTags,
        maxTags,
        preserveExisting: false,
        replaceUnderscoresWithSpaces,
    });
  }, [
    characterMcutEnabled,
    characterThreshold,
    captionMode,
    conceptSettingsReadyKey,
    generalMcutEnabled,
    generalThreshold,
    includeArtistTags,
    includeCharacterTags,
    includeCopyrightTags,
    includeGeneralTags,
    includeStyleTags,
    includeMetaTags,
    includeRatingTags,
    maxTags,
    taggerDevice,
    naturalDevice,
    naturalMaxNewTokens,
    naturalModel,
    prependTags,
    ratingThreshold,
    replaceUnderscoresWithSpaces,
    saveConceptSettings,
    selectedConcept,
    selectedConceptSettingsKey,
    selectedDataset,
    taggerModel,
    triggerTags,
  ]);

  const loadImages = async (background = false): Promise<DatasetImage[] | null> => {
    if (!selectedDataset || !selectedConcept || activeConcept.current !== conceptKey) return null;
    const sequence = ++imageLoadSequence.current;
    if (!background) setIsLoadingImages(true);
    setImageLoadError(false);
    try {
      const imgs = await getConceptImages(selectedDataset, selectedConcept);
      if (activeConcept.current === conceptKey && sequence === imageLoadSequence.current) {
        if (imgs === null) setImageLoadError(true);
        else {
          setImages(imgs);
          const currentNames = new Set(imgs.map(image => image.filename));
          setSelectedImages(previous => new Set([...previous].filter(name => currentNames.has(name))));
          setFlaggedForDeletion(previous => new Set([...previous].filter(name => currentNames.has(name))));
          setFocusedImage(previous => previous ? imgs.find(image => image.filename === previous.filename) || null : null);
          return imgs;
        }
      }
    } finally {
      if (activeConcept.current === conceptKey && sequence === imageLoadSequence.current) setIsLoadingImages(false);
    }
    return null;
  };

  const refreshAfterFailedDelete = async () => {
    const current = await loadImages();
    if (!current) return;
    const remaining = new Set(current.map(image => image.filename));
    setSelectedImages(previous => new Set([...previous].filter(name => remaining.has(name))));
    setFlaggedForDeletion(previous => new Set([...previous].filter(name => remaining.has(name))));
    setFocusedImage(previous => previous && remaining.has(previous.filename) ? previous : null);
  };

  // Handlers
  const handleCreateConcept = async () => {
    if (!showNewConcept || !newName.trim() || isCreating) return;
    setCreateError(null);
    setIsCreating(true);
    const created = await createDataset(newName.trim());
    setIsCreating(false);
    if (!created) {
      setCreateError(datasetError || 'Failed to create dataset folder');
      return;
    }
    setNewName('');
    setShowNewConcept(false);
    setSelectedDataset(created);
    setSelectedConcept(created);
  };

  const openRenameDataset = (name: string) => {
    setCreateError(null);
    setRenameDatasetTarget(name);
    setRenameValue(name);
  };

  const handleRenameDataset = async () => {
    if (!renameDatasetTarget || !renameValue.trim()) return;
    const nextName = renameValue.trim();
    if (nextName === renameDatasetTarget) {
      setRenameDatasetTarget(null);
      setRenameValue('');
      return;
    }
    setCreateError(null);
    setIsCreating(true);
    const sessions = [...conceptSessions.current.entries()]
      .filter(([key]) => key.startsWith(`${renameDatasetTarget}/`));
    for (const [, session] of sessions) {
      if (!await session.flush()) {
        setIsCreating(false);
        setCreateError('Save concept settings before renaming this dataset.');
        return;
      }
    }
    const renamed = await renameDataset(renameDatasetTarget, nextName);
    setIsCreating(false);
    if (!renamed) {
      setCreateError(datasetError || 'Failed to rename dataset');
      return;
    }
    if (selectedDataset === renameDatasetTarget) {
      setSelectedDataset(renamed);
    }
    for (const [key] of sessions) conceptSessions.current.delete(key);
    setRenameDatasetTarget(null);
    setRenameValue('');
  };

  const handleDeleteSelected = async () => {
    if (!selectedDataset || !selectedConcept || selectedImages.size === 0) return;

    if (!confirm(`Delete ${selectedImages.size} images?`)) return;

    const result = await deleteImages(selectedDataset, selectedConcept, Array.from(selectedImages));
    if (!result.success) {
      await refreshAfterFailedDelete();
      showToast(result.error, 'error');
      return;
    }
    if (activeConcept.current !== conceptKey) return;
    await loadImages();
    if (activeConcept.current !== conceptKey) return;
    setSelectedImages(new Set());
    setFocusedImage(null);
  };

  const handleMoveSelected = async () => {
    if (!selectedDataset || !selectedConcept || !moveToConcept || selectedImages.size === 0) return;

    const destination = otherConcepts.find(concept => JSON.stringify([concept.datasetName, concept.folder]) === moveToConcept);
    if (!destination) return;
    const result = await moveImages(selectedDataset, Array.from(selectedImages), selectedConcept, destination.datasetName, destination.folder);
    if (!result.success) {
      showToast(result.error, 'error');
      return;
    }
    if (activeConcept.current !== conceptKey) return;
    await loadImages();
    if (activeConcept.current !== conceptKey) return;
    setSelectedImages(new Set());
    setShowMoveModal(false);
    setMoveToConcept('');
  };

  useEffect(() => {
    if (!selectedDataset || !selectedConcept || typeof BroadcastChannel === 'undefined') return;
    let channel: BroadcastChannel;
    try { channel = new BroadcastChannel('umbra-caption-changed'); }
    catch { return; } // Cross-tab refresh is optional. The server still checks every revision.
    captionChannel.current = channel;
    channel.onmessage = event => {
      if (event.data?.conceptKey === conceptKey) void loadImages(true);
    };
    return () => {
      captionChannel.current = null;
      channel.close();
    };
  }, [conceptKey, selectedDataset, selectedConcept]);

  const handleSaveCaption = async (imageName: string, caption: string, revision: string) => {
    if (!selectedDataset || !selectedConcept) throw new Error('Open the original concept before saving.');
    try {
      const saved = await saveCaption(selectedDataset, selectedConcept, imageName, caption, revision);
      if (activeConcept.current === conceptKey) {
        // A listing started before this write may still be in flight.
        imageLoadSequence.current++;
        setIsLoadingImages(false);
        setImages(previous => previous.map(image => image.filename === imageName ? { ...image, ...saved } : image));
        setFocusedImage(previous => previous?.filename === imageName ? { ...previous, ...saved } : previous);
      }
      captionChannel.current?.postMessage({ conceptKey });
      return saved;
    } catch (error) {
      if ((error as { status?: number }).status === 409 && activeConcept.current === conceptKey) await loadImages(true);
      throw error;
    }
  };

  useEffect(() => {
    if (!captionJobId) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    const controller = new AbortController();
    const poll = async () => {
      try {
        const response = await fetch(`/api/datasets/caption-progress?id=${encodeURIComponent(captionJobId)}`, { signal: controller.signal });
        if (response.ok) {
          const progress = await response.json();
          if (!stopped && activeCaptionJob.current === captionJobId) setTagProgress(previous => previous ? { ...previous, ...progress } : previous);
        }
      } catch { /* The main request reports job errors. */ }
      if (!stopped) timer = setTimeout(poll, 750);
    };
    void poll();
    return () => { stopped = true; clearTimeout(timer); controller.abort(); };
  }, [captionJobId]);

  const handleBatchCaption = async (autoTag: boolean) => {
    if (!selectedDataset || !selectedConcept || images.length === 0 || autoTagging || conceptSettingsReadyKey !== selectedConceptSettingsKey) return;

    const targetImages = selectedImages.size > 0 ? Array.from(selectedImages) : [];
    if (!autoTag && !triggerTags.trim() && !prependTags.trim()) {
      showToast('Add trigger words or prepend tags first', 'error');
      return;
    }

    setAutoTagging(true);
    const progressId = crypto.randomUUID();
    setTagProgress({ total: targetImages.length || images.length, completed: 0, failed: 0, filename: '', phase: 'Preparing', concept: conceptKey });
    activeCaptionJob.current = progressId;
    setCaptionJobId(progressId);
    try {
      const session = conceptSessions.current.get(selectedConceptSettingsKey);
      if (!session || !await session.flush()) throw new Error('Save concept settings before captioning.');
      if (activeConcept.current !== conceptKey) return;
      const response = await fetch('/api/datasets/auto-tag-captions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          dataset: selectedDataset,
          concept: selectedConcept,
          images: targetImages,
          triggerTags,
          prependTags,
          autoTag,
          persistSettings: false,
          progressId,
          captionMode,
          modelRepo: taggerModel,
          naturalModelRepo: naturalModel,
          taggerDevice,
          naturalDevice,
          naturalMaxNewTokens,
          generalThreshold,
          characterThreshold,
          ratingThreshold,
          generalMcutEnabled,
          characterMcutEnabled,
          includeGeneralTags,
          includeStyleTags,
          includeCharacterTags,
          includeCopyrightTags,
          includeArtistTags,
          includeMetaTags,
          includeRatingTags,
          maxTags,
          preserveExisting: !autoTag,
          replaceUnderscoresWithSpaces,
        }),
      });
      const payload = await response.json().catch(() => null) as {
        error?: string;
        updated?: number;
        failed?: number;
        results?: Array<{ filename: string; success: boolean; caption?: string }>;
      } | null;
      if (!response.ok || payload?.error) {
        throw new Error(payload?.error || `Caption update failed (${response.status})`);
      }
      if (activeConcept.current !== conceptKey) return;

      // Bulk edits also change revision tokens. Read the committed files.
      await loadImages(true);
      captionChannel.current?.postMessage({ conceptKey });

      setTagProgress(previous => previous ? { ...previous, completed: (payload?.updated || 0) + (payload?.failed || 0), failed: payload?.failed || 0, phase: payload?.failed ? 'Finished with errors' : 'Complete', filename: '' } : previous);
      const updated = payload?.updated || 0;
      const failed = payload?.failed || 0;
      showToast(
        `Updated captions for ${updated} images${failed ? `, ${failed} failed` : ''}`,
        failed > 0 ? 'error' : 'success'
      );
    } catch (error: any) {
      setTagProgress(previous => previous ? { ...previous, phase: error?.message || 'Caption update failed' } : previous);
      showToast(error?.message || 'Caption update failed', 'error');
    } finally {
      activeCaptionJob.current = '';
      setCaptionJobId('');
      setAutoTagging(false);
    }
  };

  // Selection helpers
  const toggleImageSelect = (filename: string) => {
    selectionAnchor.current = filename;
    setSelectedImages(prev => {
      const next = new Set(prev);
      if (next.has(filename)) {
        next.delete(filename);
      } else {
        next.add(filename);
      }
      return next;
    });
  };

  const selectAll = () => setSelectedImages(new Set(browsedImages.map(image => image.filename)));
  const selectNone = () => { setSelectedImages(new Set()); selectionAnchor.current = null; };
  const focusImage = (image: DatasetImage, event: MouseEvent | KeyboardEvent) => {
    setFocusedImage(image);
    setCaptionPaneOpen(true);
    if (event.shiftKey) {
      setSelectedImages(previous => selectDatasetImageRange(browsedImages.map(item => item.filename), previous, selectionAnchor.current, image.filename, event.ctrlKey || event.metaKey));
    } else if (event.ctrlKey || event.metaKey) {
      toggleImageSelect(image.filename);
    }
    selectionAnchor.current = image.filename;
  };

  // Lightbox handlers
  const openLightbox = (index: number) => {
    setLightboxIndex(index);
    setLightboxOpen(true);
  };

  const toggleFlag = (filename: string) => {
    setFlaggedForDeletion(prev => {
      const next = new Set(prev);
      if (next.has(filename)) {
        next.delete(filename);
      } else {
        next.add(filename);
      }
      return next;
    });
  };

  const handleConfirmDelete = async () => {
    if (!selectedDataset || !selectedConcept) return;
    const deletedNames = new Set(flaggedForDeletion);
    const result = await deleteImages(selectedDataset, selectedConcept, Array.from(deletedNames));
    if (!result.success) {
      await refreshAfterFailedDelete();
      showToast(result.error, 'error');
      return;
    }
    if (activeConcept.current !== conceptKey) return;
    await loadImages();
    if (activeConcept.current !== conceptKey) return;
    setSelectedImages(previous => new Set([...previous].filter(name => !deletedNames.has(name))));
    setFlaggedForDeletion(new Set());
    setShowDeleteConfirm(false);
    setFocusedImage(null);
  };

  const handleCancelDelete = () => {
    setShowDeleteConfirm(false);
  };

  const clearFlags = () => {
    setFlaggedForDeletion(new Set());
  };

  // Get current dataset concepts for move dropdown
  const currentDataset = datasets.find(d => d.name === selectedDataset);
  const otherConcepts = [
    ...(currentDataset?.concepts.filter(c => c.folder !== selectedConcept).map(c => ({ ...c, datasetName: selectedDataset! })) || []),
    ...datasets.filter(d => d.layout === 'flat' && d.name !== selectedDataset).flatMap(d => d.concepts.map(c => ({ ...c, datasetName: d.name }))),
  ];
  const selectedConceptPath = currentDataset?.path && selectedConcept
    ? currentDataset.layout === 'flat' || selectedConcept === selectedDataset
      ? currentDataset.path
      : `${currentDataset.path.replace(/[\\/]+$/, '')}\\${selectedConcept}`
    : '';

  const copySelectedConceptPath = async () => {
    if (!selectedConceptPath) {
      showToast('Select a dataset concept first', 'error');
      return;
    }

    try {
      await navigator.clipboard.writeText(selectedConceptPath);
      showToast('Dataset path copied', 'success');
    } catch {
      showToast('Failed to copy dataset path', 'error');
    }
  };

  const openSelectedConceptPath = async () => {
    if (!selectedConceptPath) {
      showToast('Select a dataset concept first', 'error');
      return;
    }

    try {
      await showInFileExplorer(selectedConceptPath);
      showToast('Opened dataset path', 'success');
    } catch (error: any) {
      showToast(error?.message || 'Failed to open dataset path', 'error');
    }
  };

  const openDatasetArchivePath = async (archivePath: string) => {
    if (!archivePath) return;
    if (isUmbraRemoteClient()) {
      showToast('Opening ZIP paths is only available from the host PC', 'error');
      return;
    }
    try {
      await showInFileExplorer(archivePath);
      showToast('Opened dataset ZIP path', 'success');
    } catch (error: any) {
      showToast(error?.message || 'Failed to open dataset ZIP path', 'error');
    }
  };

  const createDatasetZip = async (datasetName: string) => {
    if (!datasetName || archivingDataset) return;
    setArchivingDataset(datasetName);
    try {
      const result = await archiveDataset(datasetName);
      const savings = result.compressionPercent > 0 ? t('dataset.archiveSavings', { percent: result.compressionPercent }) : '';
      showToast(
        t('dataset.archiveCreated', { name: datasetName, count: result.fileCount, size: formatArchiveBytes(result.archiveBytes), savings }),
        'success',
      );
      if (!isUmbraRemoteClient()) await openDatasetArchivePath(result.archivePath);
    } catch (error: any) {
      showToast(error?.message || 'Failed to create dataset ZIP', 'error');
    } finally {
      setArchivingDataset(null);
    }
  };

  const contextImage = images.find(image => image.filename === imageContextMenu?.filename);
  const runImageContextAction = (action: () => void) => { setImageContextMenu(null); action(); };
  const imageContextItems: ContextMenuItem[] = contextImage ? [
    { label: 'Open Preview', icon: <ZoomIn size={14} />, action: () => runImageContextAction(() => openLightbox(images.indexOf(contextImage))) },
    { label: 'Edit Caption', icon: <Tag size={14} />, action: () => runImageContextAction(() => { setFocusedImage(contextImage); setCaptionPaneOpen(true); }) },
    { label: flaggedForDeletion.has(contextImage.filename) ? 'Clear Deletion Flag' : 'Flag for Deletion', icon: <Flag size={14} />, action: () => runImageContextAction(() => toggleFlag(contextImage.filename)) },
    { separator: true },
    { label: t('dataset.moveSelected', { count: selectedImages.size }), i18nSkip: true, icon: <Move size={14} />, disabled: selectedImages.size === 0 || otherConcepts.length === 0, action: () => runImageContextAction(() => setShowMoveModal(true)) },
    { label: t('dataset.deleteSelected', { count: selectedImages.size }), i18nSkip: true, icon: <Trash2 size={14} />, danger: true, disabled: selectedImages.size === 0, action: () => runImageContextAction(() => { void handleDeleteSelected(); }) },
  ] : [];
  const openImageContext = (image: DatasetImage, x: number, y: number) => {
    if (!selectedImages.has(image.filename)) setSelectedImages(new Set([image.filename]));
    selectionAnchor.current = image.filename;
    setImageContextMenu({ x, y, filename: image.filename });
  };

  return (
    <div
      data-umbra-datasets-workspace
      className="relative flex h-full min-h-0 overflow-hidden bg-[var(--umbra-bg)] text-[var(--umbra-text)]"
      style={{ fontFamily: 'var(--font-family)' }}
      onDragEnterCapture={handleExternalDrag}
      onDragOverCapture={handleExternalDrag}
      onDragLeaveCapture={event => {
        if (!externalDragDepth.current) return;
        event.stopPropagation();
        externalDragDepth.current = Math.max(0, externalDragDepth.current - 1);
        if (!externalDragDepth.current) setExternalDropActive(false);
      }}
      onDropCapture={event => {
        if (!isExternalDatasetFileDrag(event.dataTransfer)) return;
        event.preventDefault();
        event.stopPropagation();
        externalDragDepth.current = 0;
        setExternalDropActive(false);
        void importExternalFiles(Array.from(event.dataTransfer.files));
      }}
    >
      <input ref={importInputRef} type="file" multiple accept={DATASET_IMAGE_ACCEPT} aria-label="Choose dataset images to import" className="hidden" onChange={event => {
        const files = Array.from(event.currentTarget.files || []);
        event.currentTarget.value = '';
        if (files.length) void importExternalFiles(files);
      }} />
      {externalDropActive && <div className="pointer-events-none absolute inset-1 z-[60] flex items-center justify-center rounded border-2 border-dashed border-[var(--umbra-accent)] bg-[var(--umbra-bg)]/90 p-6 backdrop-blur-sm">
        <div className="max-w-md text-center">
          <Upload size={28} className="mx-auto mb-3 text-[var(--umbra-accent)]" />
          <p className="text-sm font-semibold">{isImporting ? 'Import in progress' : selectedDataset && selectedConcept ? 'Drop images to import' : 'Choose a dataset folder first'}</p>
          <p className="mt-2 break-words text-xs text-zinc-400">{isImporting ? 'Wait for the current import to finish.' : selectedConcept ? `${selectedDataset}${selectedConcept !== selectedDataset ? ` / ${selectedConcept}` : ''}` : 'Use the folder list, then drag your images here.'}</p>
          {!isImporting && selectedConcept && <p className="mt-3 text-[11px] text-zinc-500">PNG · JPEG · WebP · GIF · BMP · AVIF</p>}
        </div>
      </div>}
      {folderRailOpen && <button type="button" aria-label="Dismiss dataset folders" onClick={() => setFolderRailOpen(false)} className="absolute inset-0 z-20 bg-black/60 lg:hidden" />}
      {captionPaneOpen && <button type="button" aria-label="Dismiss caption panel" onClick={() => setCaptionPaneOpen(false)} className="absolute inset-0 z-20 bg-black/60 xl:hidden" />}
      {/* Left sidebar - Dataset tree */}
      <div id="dataset-folder-rail" style={{ background: 'var(--umbra-bg)' }} className={`glass-panel absolute inset-y-0 left-0 z-30 w-60 shrink-0 rounded-none border-y-0 border-l-0 lg:relative lg:z-auto ${folderRailOpen ? 'flex flex-col' : 'hidden'}`}>
        <div className="flex items-center justify-between border-b border-white/10 px-3 py-2">
          <span className="flex items-center gap-2 text-[10px] font-black uppercase tracking-[0.18em] text-zinc-400"><FolderTree size={14} /> Dataset Library</span>
          <button type="button" aria-label="Close dataset folders" onClick={() => setFolderRailOpen(false)} className="umbra-icon-button rounded p-1"><X size={14} /></button>
        </div>
        <div className="min-h-0 flex-1">
        <DatasetTree
          datasets={datasets}
          selectedDataset={selectedDataset}
          selectedConcept={selectedConcept}
          onSelectDataset={(name) => {
            setSelectedDataset(name);
            setSelectedConcept(null);
          }}
          onSelectConcept={(dataset, concept) => {
            setSelectedDataset(dataset);
            setSelectedConcept(concept);
          }}
          onCreateRootConcept={() => { setCreateError(null); setShowNewConcept(true); }}
          onArchiveDataset={(dataset) => { void createDatasetZip(dataset); }}
          onOpenDatasetArchive={(archivePath) => { void openDatasetArchivePath(archivePath); }}
          onRenameDataset={openRenameDataset}
          onDeleteDataset={async (name) => {
            const kind = datasets.find(dataset => dataset.name === name)?.layout === 'flat' ? 'dataset folder' : 'dataset';
            if (confirm(`Delete ${kind} "${name}" and all its contents?`)) {
              const deleted = await deleteDataset(name);
              if (!deleted) showToast('Could not delete dataset.', 'error');
              if (deleted && selectedDataset === name) {
                setSelectedDataset(null);
                setSelectedConcept(null);
              }
            }
          }}
          onDeleteConcept={async (dataset, concept) => {
            if (confirm(`Delete dataset folder "${concept}"?`)) {
              const deleted = await deleteConcept(dataset, concept);
              if (!deleted) showToast('Could not delete concept.', 'error');
              if (deleted && selectedDataset === dataset && selectedConcept === concept) {
                setSelectedConcept(null);
              }
            }
          }}
          archivingDataset={archivingDataset}
        />
        </div>
        <div role="status" className="border-t border-white/10 px-3 py-2 text-[10px] text-zinc-500">{isLoadingDatasets ? 'Loading folders...' : `${datasets.length} folder${datasets.length === 1 ? '' : 's'}`}</div>
      </div>

      {/* Center - Image grid */}
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <header className="glass-panel flex min-h-14 shrink-0 flex-wrap items-center justify-between gap-2 rounded-none border-x-0 border-t-0 px-3 py-2">
          <div className="min-w-0 flex-1">
            <div className="flex min-w-0 items-center gap-1 text-xs text-zinc-300" aria-label="Dataset location">
              <FolderOpen size={14} className="mr-1 shrink-0 text-zinc-500" />
              <span className="truncate" title={selectedDataset || undefined}>{selectedDataset || 'Datasets'}</span>
              {selectedConcept && selectedConcept !== selectedDataset && <><ChevronRight size={12} className="shrink-0 text-zinc-600" /><span className="truncate" title={selectedConcept}>{selectedConcept}</span></>}
            </div>
            <div className="mt-1 truncate text-[11px] text-zinc-500" title={selectedConceptPath || undefined}>{selectedConcept ? `${images.length} images loaded · Drop images to import` : 'Select a dataset folder'}</div>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <button type="button" disabled={!selectedConcept || isImporting} title={selectedConcept ? 'Import images from your device, or drag them into this workspace' : 'Choose a dataset folder first'} onClick={() => importInputRef.current?.click()} className="forge-button forge-button-primary">{isImporting ? <Loader2 size={14} className="animate-spin" /> : <Upload size={14} />}Import images</button>
            {selectedConcept && <>
              <button type="button" aria-expanded={tagSettingsOpen} aria-controls="dataset-tag-settings" onClick={() => setTagSettingsOpen(value => !value)} className="forge-button"><Sparkles size={14} />Caption tools<ChevronDown size={12} className={tagSettingsOpen ? 'rotate-180' : ''} /></button>
              {images.some(image => image.captionSources) && <button type="button" disabled={autoTagging || recoveringCaptions} onClick={async () => {
                setRecoveringCaptions(true);
                try {
                  const response = await fetch('/api/datasets/recover-captions', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ dataset: selectedDataset, concept: selectedConcept }) });
                  const result = await response.json();
                  if (!response.ok) throw new Error(result.error || 'Caption recovery failed');
                  if (activeConcept.current === conceptKey) await loadImages();
                  showToast(`Recovered ${result.recovered} captions${result.errors?.length ? `; ${result.errors.length} could not be recovered: ${result.errors[0]}` : ''}`, result.errors?.length ? 'error' : 'success');
                } catch (error) { showToast(error instanceof Error ? error.message : 'Caption recovery failed', 'error'); }
                finally { setRecoveringCaptions(false); }
              }} className="forge-button"><RefreshCw size={14} />{recoveringCaptions ? 'Recovering…' : 'Recover previous captions'}</button>}
              <button type="button" aria-label="Dataset folder actions" aria-haspopup="menu" aria-expanded={!!folderMenu} title="Folder and ZIP actions" onClick={event => { const bounds = event.currentTarget.getBoundingClientRect(); setFolderMenu({ x: bounds.right, y: bounds.bottom }); }} className="forge-button forge-button-icon"><MoreHorizontal size={15} /></button>
              <span className="mx-1 h-5 w-px bg-white/10" aria-hidden="true" />
            </>}
            <button type="button" aria-label="Toggle dataset folders" aria-expanded={folderRailOpen} aria-controls="dataset-folder-rail" onClick={() => setFolderRailOpen(value => !value)} className="forge-button forge-button-icon"><FolderTree size={15} /></button>
            <button type="button" aria-label="Toggle caption panel" aria-expanded={captionPaneOpen} aria-controls="dataset-caption-panel" onClick={() => setCaptionPaneOpen(value => !value)} className="forge-button forge-button-icon"><PanelRight size={15} /></button>
            <button type="button" aria-label="Refresh dataset view" disabled={isLoadingImages || isLoadingDatasets} onClick={() => { void fetchDatasets(); if (selectedConcept) void loadImages(); }} className="forge-button forge-button-icon"><RefreshCw size={15} className={isLoadingImages || isLoadingDatasets ? 'animate-spin' : ''} /></button>
          </div>
        </header>
        {importFeedback && <div role={importFeedback.error ? 'alert' : 'status'} className={`flex shrink-0 items-center gap-2 border-b border-white/10 px-3 py-2 text-xs ${importFeedback.error ? 'bg-red-500/10 text-red-200' : 'umbra-surface-soft text-[var(--umbra-text)]'}`}>
          {isImporting ? <Loader2 size={14} className="shrink-0 animate-spin text-[var(--umbra-accent)]" /> : <Upload size={14} className="shrink-0" />}
          <span className="min-w-0 flex-1 break-words">{importFeedback.text}</span>
          {!isImporting && <button type="button" aria-label="Dismiss import status" onClick={() => setImportFeedback(null)} className="umbra-icon-button shrink-0 rounded p-1"><X size={14} /></button>}
        </div>}
        {datasetError && !selectedConcept && <div role="alert" className="flex shrink-0 items-center justify-between gap-2 border-b border-red-500/20 bg-red-500/10 px-3 py-2 text-xs text-red-200"><span>{datasetError}</span><button type="button" onClick={() => void fetchDatasets()} className="umbra-icon-button shrink-0 rounded px-2 py-1">Retry folders</button></div>}
        {selectedConcept && <div className="umbra-surface-soft flex shrink-0 flex-wrap items-center gap-2 border-b border-white/10 px-3 py-2">
          <div className="flex min-w-[160px] flex-1 items-center rounded border border-white/10 focus-within:border-[var(--umbra-accent)]">
            <Search size={13} className="ml-2 shrink-0 text-zinc-500" />
            <input aria-label="Search dataset images" value={imageQuery} onChange={event => setImageQuery(event.target.value)} placeholder="Search filenames, captions, tags..." className="h-7 min-w-0 flex-1 bg-transparent px-2 text-xs outline-none placeholder:text-zinc-600" />
            {imageQuery && <button type="button" aria-label="Clear dataset search" onClick={() => setImageQuery('')} className="umbra-icon-button mr-1 rounded p-1"><X size={12} /></button>}
          </div>
          <UmbraSelectControl value={captionFilter} aria-label="Filter dataset captions" onChange={event => setCaptionFilter(event.target.value as DatasetCaptionFilter)} className="umbra-input h-7 rounded px-2 text-xs"><option value="all">All captions</option><option value="captioned">Captioned</option><option value="uncaptioned">Uncaptioned</option></UmbraSelectControl>
          <UmbraSelectControl value={imageSort} aria-label="Sort dataset images" onChange={event => setImageSort(event.target.value as DatasetImageSort)} className="umbra-input h-7 rounded px-2 text-xs"><option value="source">Folder order</option><option value="name">Name</option></UmbraSelectControl>
          <button type="button" aria-label={sortDescending ? 'Sort dataset ascending' : 'Sort dataset descending'} onClick={() => setSortDescending(value => !value)} className="umbra-icon-button flex h-7 w-7 items-center justify-center rounded">{sortDescending ? <ArrowDownAZ size={14} /> : <ArrowUpAZ size={14} />}</button>
        </div>}
        {selectedConcept && <div className="umbra-surface-soft flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-white/10 px-3 py-2" aria-label="Image selection actions">
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" onClick={selectAll} disabled={browsedImages.length === 0} title="Select all images matching the current view, including those not yet displayed" className="forge-button"><CheckSquare size={14} />{imageQuery.trim() || captionFilter !== 'all' ? 'Select matches' : 'Select all'}</button>
            {selectedImages.size > 0 && <button type="button" onClick={selectNone} className="forge-button"><Square size={14} />Clear</button>}
            <span role="status" className="text-xs text-zinc-400">{selectedImages.size > 0 ? `${selectedImages.size} selected` : `${browsedImages.length} images`}{selectedImages.size > filteredSelectionCount ? ` · ${selectedImages.size - filteredSelectionCount} hidden by filters` : ''}</span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {selectedImages.size > 0 && <>
              <button type="button" onClick={() => setShowMoveModal(true)} disabled={otherConcepts.length === 0} className="forge-button"><Move size={14} />Move selected</button>
              <button type="button" onClick={handleDeleteSelected} className="forge-button forge-button-danger"><Trash2 size={14} />Delete selected</button>
            </>}
            {flaggedForDeletion.size > 0 && <>
              <button type="button" onClick={() => setShowDeleteConfirm(true)} className="forge-button forge-button-danger"><Flag size={14} />Review flagged ({flaggedForDeletion.size})</button>
              <button type="button" onClick={clearFlags} className="forge-button forge-button-icon" aria-label="Clear all deletion flags" title="Clear all flags"><X size={14} /></button>
            </>}
          </div>
        </div>}

        {selectedConcept && (
          <div id="dataset-tag-settings" hidden={!tagSettingsOpen} className="glass-panel custom-scrollbar max-h-[45%] shrink-0 overflow-y-auto rounded-none border-x-0 border-t-0 px-3 py-2">
            {conceptSettingsReadyKey !== selectedConceptSettingsKey && <div role="status" className="mb-2 flex items-center gap-2 text-xs text-zinc-400">
              <span>{conceptSettingsFailed ? 'Could not load concept settings.' : 'Loading concept settings...'}</span>
              {conceptSettingsFailed && <button type="button" className="umbra-icon-button rounded px-2 py-1" onClick={() => setConceptSettingsRetry(value => value + 1)}>Retry</button>}
            </div>}
            <fieldset disabled={conceptSettingsReadyKey !== selectedConceptSettingsKey} className="min-w-0 disabled:opacity-50">
              <div role="status" className="mb-3 flex min-h-6 flex-wrap items-center gap-2 text-[11px] text-zinc-400">
                <span className="mr-auto font-medium text-zinc-300">Caption generation</span>
                {conceptSettingsReadyKey !== selectedConceptSettingsKey ? null : conceptSaveStatus.state === 'error' ? <>
                  <span className="text-red-400">{conceptSaveStatus.error}</span>
                  <button type="button" className="ml-2 rounded px-2 py-1" onClick={() => void conceptSessions.current.get(selectedConceptSettingsKey)?.retry()}>Retry save</button>
                  <button type="button" className="ml-2 rounded px-2 py-1" onClick={() => {
                    if (!window.confirm('Discard unsaved concept settings and reload?')) return;
                    conceptSessions.current.delete(selectedConceptSettingsKey);
                    setConceptSettingsRetry(value => value + 1);
                  }}>Reload</button>
                </> : conceptSaveStatus.state === 'saved' ? 'Settings saved' : conceptSaveStatus.state === 'saving' ? 'Saving settings...' : 'Unsaved settings'}
              </div>
            <div className="grid grid-cols-1 items-end gap-2 xl:grid-cols-2 2xl:grid-cols-[minmax(210px,1fr)_minmax(260px,1.25fr)_220px]">
              <label className="min-w-0">
                <span className="mb-1 block text-[10px] font-black uppercase tracking-[0.16em] text-zinc-500">
                  Concept Trigger
                </span>
                <textarea
                  value={triggerTags}
                  onChange={(e) => setTriggerTags(e.target.value)}
                  placeholder="unique token for this concept..."
                  rows={3}
                  className="umbra-input min-h-20 w-full resize-none rounded px-2 py-2 text-xs leading-relaxed placeholder:text-zinc-600 focus:border-[var(--umbra-accent)] focus:outline-none"
                />
              </label>
              <label className="min-w-0">
                <span className="mb-1 block text-[10px] font-black uppercase tracking-[0.16em] text-zinc-500">
                  Prepend Tags
                </span>
                <textarea
                  value={prependTags}
                  onChange={(e) => setPrependTags(e.target.value)}
                  placeholder="best quality, style tags..."
                  rows={3}
                  className="umbra-input min-h-20 w-full resize-none rounded px-2 py-2 text-xs leading-relaxed placeholder:text-zinc-600 focus:border-[var(--umbra-accent)] focus:outline-none"
                />
              </label>
              <div className="min-w-0 space-y-1.5">
                <div className="grid grid-cols-2 gap-1">
                  <button
                    type="button"
                    onClick={() => setCaptionMode('tags')}
                    aria-pressed={captionMode === 'tags'}
                    className={`h-7 rounded border text-[10px] font-bold uppercase tracking-[0.12em] ${captionMode === 'tags' ? 'border-[var(--umbra-accent)] bg-[var(--umbra-accent-glow)] text-[var(--umbra-text)]' : 'border-white/10 text-zinc-500'}`}
                  >
                    Tag list
                  </button>
                  <button
                    type="button"
                    onClick={() => setCaptionMode('natural')}
                    aria-pressed={captionMode === 'natural'}
                    className={`h-7 rounded border text-[10px] font-bold uppercase tracking-[0.12em] ${captionMode === 'natural' ? 'border-[var(--umbra-accent)] bg-[var(--umbra-accent-glow)] text-[var(--umbra-text)]' : 'border-white/10 text-zinc-500'}`}
                  >
                    Description
                  </button>
                </div>
                <UmbraSelectControl
                  value={captionMode === 'natural' ? naturalModel : taggerModel}
                  onChange={(e) => {
                    if (captionMode === 'natural') { setNaturalModel(e.target.value); return; }
                    const pixai = e.target.value === 'pixai-labs/pixai-tagger-v1.0';
                    setTaggerModel(e.target.value);
                    setGeneralThreshold(pixai ? 0.17 : 0.35);
                    setCharacterThreshold(pixai ? 0.27 : 0.85);
                    setRatingThreshold(pixai ? 0.41 : 0.25);
                    setGeneralMcutEnabled(false);
                    setCharacterMcutEnabled(false);
                  }}
                  className="umbra-input h-8 w-full rounded px-2 text-xs focus:border-[var(--umbra-accent)] focus:outline-none"
                  title="Caption model"
                  aria-label="Caption model"
                >
                  {(captionMode === 'natural' ? NATURAL_MODEL_OPTIONS : WAIFU_MODEL_OPTIONS).map(option => (
                    <option key={option.id} value={option.id}>{option.label}</option>
                  ))}
                </UmbraSelectControl>
              </div>
              <label className="col-span-full flex flex-wrap items-center gap-2 text-xs text-zinc-400">
                Processing device
                <UmbraSelectControl
                  aria-label="Caption processing device"
                  value={captionMode === 'natural' ? naturalDevice : taggerDevice}
                  disabled={autoTagging}
                  onChange={event => (captionMode === 'natural' ? setNaturalDevice : setTaggerDevice)(event.target.value as 'auto' | 'cpu' | 'cuda')}
                  className="umbra-input h-8 w-40 rounded px-2 text-xs"
                >
                  <option value="auto">Auto</option>
                  <option value="cpu">CPU</option>
                  <option value="cuda">GPU (CUDA)</option>
                </UmbraSelectControl>
                <span>GPU requires CUDA support. CPU leaves GPU memory free.</span>
              </label>
              {tagProgress && tagProgress.concept === conceptKey && (
                <div className="col-span-full space-y-1.5 rounded border border-white/10 bg-[var(--umbra-panel)] p-2">
                  <div className="flex flex-wrap justify-between gap-2 text-xs" role="status" aria-live="polite">
                    <span>{tagProgress.phase}</span>
                    <span>{tagProgress.completed} / {tagProgress.total} processed{tagProgress.failed ? ` · ${tagProgress.failed} failed` : ''}</span>
                  </div>
                  <div role="progressbar" aria-label="Caption progress" aria-valuemin={0} aria-valuemax={tagProgress.total} aria-valuenow={tagProgress.completed} className="h-1.5 overflow-hidden rounded bg-white/10">
                    <div className="h-full bg-[var(--umbra-accent)]" style={{ width: `${tagProgress.total ? Math.min(100, tagProgress.completed / tagProgress.total * 100) : 0}%` }} />
                  </div>
                  {tagProgress.filename && <div className="truncate text-xs text-zinc-400" title={tagProgress.filename}>{tagProgress.filename}</div>}
                </div>
              )}
              <div className="col-span-full flex flex-wrap items-center justify-end gap-2">
                <span className="mr-auto text-xs text-zinc-400">{selectedImages.size ? `${selectedImages.size} selected images` : `All ${images.length} images in this folder`}</span>
                <label className="flex h-8 items-center gap-1.5 rounded border border-white/10 px-2 text-[10px] font-bold uppercase tracking-[0.12em] text-zinc-400">
                  <input
                    type="checkbox"
                    checked={replaceUnderscoresWithSpaces}
                    onChange={(e) => setReplaceUnderscoresWithSpaces(e.target.checked)}
                    disabled={captionMode === 'natural'}
                    className="h-3 w-3"
                    style={{ accentColor: 'var(--umbra-accent)' }}
                  />
                  Use spaces
                </label>
                <button
                  onClick={() => void handleBatchCaption(false)}
                  disabled={autoTagging || recoveringCaptions || images.length === 0}
                  className="umbra-icon-button h-8 rounded px-2 text-xs font-bold uppercase tracking-[0.12em] disabled:cursor-not-allowed disabled:opacity-50"
                  title="Apply trigger/prepend text without running the selected caption model"
                >
                  Apply text
                </button>
                <button
                  onClick={() => void handleBatchCaption(true)}
                  disabled={autoTagging || recoveringCaptions || images.length === 0}
                  className="flex h-8 items-center gap-1.5 rounded border border-[var(--umbra-accent)] bg-[var(--umbra-accent-glow)] px-2 text-xs font-bold uppercase tracking-[0.12em] text-[var(--umbra-text)] transition-colors hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-50"
                  title={captionMode === 'natural' ? 'Write the description to the matching .txt caption, retaining its tag paragraph' : 'Write tags to the matching .txt caption, retaining its description'}
                >
                  {autoTagging ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
                  {selectedImages.size > 0
                    ? `${captionMode === 'natural' ? 'Caption' : 'Tag'} ${selectedImages.size}`
                    : captionMode === 'natural' ? 'Caption All' : 'Tag All'}
                </button>
              </div>
            </div>
            <details className="forge-disclosure mt-3 text-xs" hidden={captionMode !== 'tags'}>
              <summary className="font-medium">Tag filters &amp; thresholds<span className="ml-auto text-[11px] font-normal text-zinc-500">Categories, confidence, limits</span></summary>
            <div className={`${captionMode === 'tags' ? 'grid' : 'hidden'} mt-2 grid-cols-2 items-end gap-2 xl:grid-cols-3 2xl:grid-cols-[repeat(6,minmax(90px,1fr))_auto_auto]`}>
              <label className="min-w-0">
                <span className="mb-1 block text-[10px] font-black uppercase tracking-[0.16em] text-zinc-500">
                  General
                </span>
                <input
                  type="number"
                  min={0}
                  max={1}
                  step={0.01}
                  value={generalThreshold}
                  onChange={(e) => setGeneralThreshold(Math.max(0, Math.min(1, Number(e.target.value) || 0)))}
                  className="umbra-input h-8 w-full rounded px-2 text-xs focus:border-[var(--umbra-accent)] focus:outline-none"
                />
              </label>
              <label className="min-w-0">
                <span className="mb-1 block text-[10px] font-black uppercase tracking-[0.16em] text-zinc-500">
                  Character
                </span>
                <input
                  type="number"
                  min={0}
                  max={1}
                  step={0.01}
                  value={characterThreshold}
                  onChange={(e) => setCharacterThreshold(Math.max(0, Math.min(1, Number(e.target.value) || 0)))}
                  className="umbra-input h-8 w-full rounded px-2 text-xs focus:border-[var(--umbra-accent)] focus:outline-none"
                />
              </label>
              <label className="min-w-0">
                <span className="mb-1 block text-[10px] font-black uppercase tracking-[0.16em] text-zinc-500">
                  Rating
                </span>
                <input
                  type="number"
                  min={0}
                  max={1}
                  step={0.01}
                  value={ratingThreshold}
                  onChange={(e) => setRatingThreshold(Math.max(0, Math.min(1, Number(e.target.value) || 0)))}
                  className="umbra-input h-8 w-full rounded px-2 text-xs focus:border-[var(--umbra-accent)] focus:outline-none"
                />
              </label>
              <label className="min-w-0">
                <span className="mb-1 block text-[10px] font-black uppercase tracking-[0.16em] text-zinc-500">
                  Max Tags
                </span>
                <input
                  type="number"
                  min={1}
                  max={500}
                  step={1}
                  value={maxTags}
                  onChange={(e) => setMaxTags(Math.max(1, Math.min(500, Math.floor(Number(e.target.value) || 1))))}
                  className="umbra-input h-8 w-full rounded px-2 text-xs focus:border-[var(--umbra-accent)] focus:outline-none"
                />
              </label>
              <label className="flex h-8 items-center gap-1.5 rounded border border-white/10 px-2 text-[10px] font-bold uppercase tracking-[0.12em] text-zinc-400">
                <input
                  type="checkbox"
                  checked={generalMcutEnabled}
                  disabled={taggerModel === 'pixai-labs/pixai-tagger-v1.0'}
                  onChange={(e) => setGeneralMcutEnabled(e.target.checked)}
                  className="h-3 w-3"
                  style={{ accentColor: 'var(--umbra-accent)' }}
                />
                General MCut
              </label>
              <label className="flex h-8 items-center gap-1.5 rounded border border-white/10 px-2 text-[10px] font-bold uppercase tracking-[0.12em] text-zinc-400">
                <input
                  type="checkbox"
                  checked={characterMcutEnabled}
                  disabled={taggerModel === 'pixai-labs/pixai-tagger-v1.0'}
                  onChange={(e) => setCharacterMcutEnabled(e.target.checked)}
                  className="h-3 w-3"
                  style={{ accentColor: 'var(--umbra-accent)' }}
                />
                Character MCut
              </label>
              <div className="h-8 min-w-[120px] rounded border border-white/10 px-2 py-1 text-[10px] uppercase tracking-[0.12em] text-zinc-500">
                <span className="block text-[9px] text-zinc-600">Scope</span>
                <span className="block truncate font-bold text-zinc-300">{selectedConcept}</span>
              </div>
              <div className="h-8 min-w-[120px] rounded border border-white/10 px-2 py-1 text-[10px] uppercase tracking-[0.12em] text-zinc-500">
                <span className="block text-[9px] text-zinc-600">Saved</span>
                <span className="block font-bold text-zinc-300">{conceptSettingsReadyKey === selectedConceptSettingsKey ? 'Concept local' : 'Loading'}</span>
              </div>
            </div>
            <div className={`${captionMode === 'tags' ? 'flex' : 'hidden'} mt-2 flex-wrap items-center gap-2`}>
              <span className="mr-1 text-[10px] font-black uppercase tracking-[0.16em] text-zinc-500">
                Tag Categories
              </span>
              {[
                ['General', includeGeneralTags, setIncludeGeneralTags],
                ['Style', includeStyleTags, setIncludeStyleTags],
                ['Character', includeCharacterTags, setIncludeCharacterTags],
                ['Copyright', includeCopyrightTags, setIncludeCopyrightTags],
                ['Artist', includeArtistTags, setIncludeArtistTags],
                ['Meta', includeMetaTags, setIncludeMetaTags],
                ['Rating', includeRatingTags, setIncludeRatingTags],
              ].map(([label, checked, setter]) => (
                <label
                  key={String(label)}
                  className={`flex h-8 items-center gap-1.5 rounded border px-2 text-[10px] font-bold uppercase tracking-[0.12em] transition-colors ${
                    checked
                      ? 'border-[var(--umbra-accent)] bg-[var(--umbra-accent-glow)] text-[var(--umbra-text)]'
                      : 'border-white/10 text-zinc-500'
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={Boolean(checked)}
                    onChange={(e) => (setter as (value: boolean) => void)(e.target.checked)}
                    className="h-3 w-3"
                    style={{ accentColor: 'var(--umbra-accent)' }}
                  />
                  {String(label)}
                </label>
              ))}
            </div>
            </details>
            {captionMode === 'natural' && (
              <div className="mt-2 flex flex-wrap items-end gap-2 rounded border border-white/10 bg-[var(--umbra-accent-glow)] p-2">

                <label className="w-32">
                  <span className="mb-1 block text-[10px] font-black uppercase tracking-[0.16em] text-zinc-500">Max tokens</span>
                  <input
                    type="number"
                    min={32}
                    max={512}
                    step={8}
                    value={naturalMaxNewTokens}
                    onChange={(e) => setNaturalMaxNewTokens(Math.max(32, Math.min(512, Math.floor(Number(e.target.value) || 32))))}
                    className="umbra-input h-8 w-full rounded px-2 text-xs"
                  />
                </label>
                <p className="min-w-0 flex-1 text-[10px] leading-relaxed text-zinc-500">
                  Saves directly beside each image as a matching .txt caption. Tags and descriptions share one file, separated by a blank line. The model loads once for the batch.
                </p>
                <div className="h-8 min-w-[120px] rounded border border-white/10 px-2 py-1 text-[10px] uppercase tracking-[0.12em] text-zinc-500">
                  <span className="block text-[9px] text-zinc-600">Saved</span>
                  <span className="block font-bold text-zinc-300">{conceptSettingsReadyKey === selectedConceptSettingsKey ? 'Concept local' : 'Unavailable'}</span>
                </div>
              </div>
            )}
            </fieldset>
          </div>
        )}

        {/* Image grid - droppable */}
        <div
          ref={(node) => { imageScrollRef.current = node; setDropRef(node); }}
          {...dropHandlers}
          onDragOver={(e) => {
            if (!handleNativeDragOver(e)) {
              dropHandlers.onDragOver(e);
            }
          }}
          onDragEnter={(e) => {
            if (!handleNativeDragOver(e)) {
              dropHandlers.onDragEnter(e);
            }
          }}
          onDragLeave={(e) => {
            if (e.relatedTarget instanceof Node && e.currentTarget.contains(e.relatedTarget)) return;
            setNativeDropActive(false);
            dropHandlers.onDragLeave(e);
          }}
          onDrop={async (e) => {
            if (!(await handleNativeDrop(e))) {
              await dropHandlers.onDrop(e);
            }
          }}
          onScroll={(event) => {
            const view = event.currentTarget;
            if (view.scrollHeight - view.scrollTop - view.clientHeight < 160) {
              setVisibleImageCount(count => Math.min(browsedImages.length, count + DATASET_IMAGE_PAGE_SIZE));
            }
          }}
          aria-label="Dataset images"
          className={`custom-scrollbar relative min-h-0 flex-1 overflow-y-auto p-3 transition-colors ${isOver || nativeDropActive ? 'bg-[var(--umbra-accent-glow)]' : ''}`}
        >
          {/* Drop overlay */}
          {(isOver || nativeDropActive) && selectedConcept && (
            <div className="absolute inset-0 z-50 flex items-center justify-center border-2 border-dashed border-[var(--umbra-accent)] bg-[var(--umbra-accent-glow)] backdrop-blur-sm pointer-events-none">
              <div className="text-center">
                <Upload className="mx-auto mb-2 h-12 w-12 animate-bounce text-[var(--umbra-accent)]" />
                <p className="font-bold text-[var(--umbra-text)]">Drop images here</p>
                <p className="text-sm text-[var(--umbra-accent)]">to add to {selectedConcept}</p>
              </div>
            </div>
          )}

          {isLoadingImages ? (
            <div role="status" className="flex h-full items-center justify-center gap-2 text-sm text-zinc-500">
              <Loader2 size={18} className="animate-spin" /> Loading concept images
            </div>
          ) : imageLoadError ? (
            <div className="flex h-full flex-col items-center justify-center gap-3 text-zinc-400">
              <p>Could not load concept images.</p>
              <button type="button" className="rounded border border-white/20 px-3 py-2 text-xs text-[var(--umbra-accent)] hover:bg-white/5" onClick={() => void loadImages()}>Retry</button>
            </div>
          ) : !selectedConcept ? (
            <div className="flex h-full flex-col items-center justify-center gap-3 text-center text-sm text-zinc-500">
              <FolderOpen size={24} />
              <p>Choose a folder to organize and caption your images</p>
              {!folderRailOpen && <button type="button" onClick={() => setFolderRailOpen(true)} className="umbra-icon-button rounded px-3 py-2 text-xs">Browse folders</button>}
            </div>
          ) : images.length === 0 ? (
            <div className="flex h-full flex-col items-center justify-center gap-3 text-center text-sm text-zinc-500">
              <Upload size={24} />
              <p>Drop images from your computer here</p>
              <button type="button" disabled={isImporting} onClick={() => importInputRef.current?.click()} className="forge-button">Browse images</button>
            </div>
          ) : browsedImages.length === 0 ? (
            <div className="flex h-full flex-col items-center justify-center gap-3 text-sm text-zinc-500"><p>No matching images</p><button type="button" className="umbra-icon-button rounded px-3 py-2 text-xs" onClick={() => { setImageQuery(''); setCaptionFilter('all'); }}>Clear filters</button></div>
          ) : (<>
            <div className="grid grid-cols-[repeat(auto-fill,minmax(128px,1fr))] gap-2">
              {browsedImages.slice(0, visibleImageCount).map(img => {
                const isSelected = selectedImages.has(img.filename);
                const isFocused = focusedImage?.filename === img.filename;
                const isFlagged = flaggedForDeletion.has(img.filename);

                return (
                  <div
                    key={img.filename}
                    data-umbra-dataset-image
                    data-selected={isFocused || isSelected}
                    className={`umbra-surface-soft group relative overflow-hidden rounded border cursor-pointer transition-colors
                               ${isFlagged ? 'ring-2 ring-red-500' : ''}
                               ${isFocused || isSelected ? 'border-[var(--umbra-accent)] bg-[var(--umbra-accent-glow)]' : 'border-white/10 hover:border-white/25'}`}
                    onContextMenu={event => { event.preventDefault(); openImageContext(img, event.clientX, event.clientY); }}
                  >
                    <div className="relative aspect-square overflow-hidden">
                    <button type="button" aria-label={`Edit caption: ${img.filename}`} aria-pressed={isFocused} className="absolute inset-0 z-10 rounded focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--umbra-accent)]" onClick={event => focusImage(img, event)} onDoubleClick={() => openLightbox(images.indexOf(img))} onKeyDown={event => {
                      if (event.key === ' ' && (event.shiftKey || event.ctrlKey || event.metaKey)) { event.preventDefault(); focusImage(img, event); }
                      if (event.key === 'F10' && event.shiftKey) { event.preventDefault(); const bounds = event.currentTarget.getBoundingClientRect(); openImageContext(img, bounds.left, bounds.top); }
                    }} />
                    {/* Checkbox */}
                    <button
                      type="button"
                      aria-label={`Select image: ${img.filename}`}
                      aria-pressed={isSelected}
                      onClick={(e) => {
                        e.stopPropagation();
                        toggleImageSelect(img.filename);
                      }}
                      className={`absolute top-2 left-2 z-20 flex h-6 w-6 items-center justify-center rounded border
                                 ${isSelected ? 'border-[var(--umbra-accent)] bg-[var(--umbra-accent)] text-[var(--umbra-bg)]' : 'border-white/20 bg-black/65'}`}
                    >
                      {isSelected && <Check size={14} />}
                    </button>

                    {/* Flag indicator */}
                    {isFlagged && (
                      <div className="absolute top-2 right-2 z-20 w-5 h-5 rounded bg-red-500 flex items-center justify-center" title="Flagged for deletion">
                        <Trash2 className="w-3 h-3 text-white" />
                      </div>
                    )}

                    <DatasetThumbnail image={img} datasetName={selectedDataset || ''} conceptFolder={selectedConcept || ''} />

                    {/* Caption indicator */}
                    {img.caption && (
                      <div className="absolute bottom-0 left-0 right-0 p-1 bg-gradient-to-t from-black/80 to-transparent">
                        <Tag className="w-3 h-3 text-green-400" />
                      </div>
                    )}
                    <div className="absolute bottom-1 right-1 z-20">
                      <DatasetRedownloadButton image={img} busy={repairingImages.has(repairKey(img.filename))} onRedownload={handleRedownload} compact />
                    </div>
                    </div>
                    <div className="flex items-center gap-1 border-t border-white/10 px-2 py-1.5">
                      <span className="min-w-0 flex-1 truncate text-[10px] text-zinc-400" title={img.filename}>{img.filename}</span>
                      <button type="button" aria-label={`Image actions: ${img.filename}`} onClick={event => { const bounds = event.currentTarget.getBoundingClientRect(); openImageContext(img, bounds.right, bounds.bottom); }} className="umbra-icon-button shrink-0 rounded p-1"><MoreHorizontal size={13} /></button>
                    </div>
                  </div>
                );
              })}
            </div>
            {visibleImageCount < browsedImages.length && (
              <button type="button" className="mt-3 w-full rounded border border-white/10 px-3 py-2 text-xs text-zinc-300 hover:bg-white/5" onClick={() => setVisibleImageCount(count => Math.min(browsedImages.length, count + DATASET_IMAGE_PAGE_SIZE))}>
                Show more images ({Math.min(visibleImageCount, browsedImages.length)} of {browsedImages.length})
              </button>
            )}
          </>)}
        </div>
      </div>

      {/* Right sidebar - Caption editor */}
      <div id="dataset-caption-panel" style={{ background: 'var(--umbra-bg)' }} className={`glass-panel absolute inset-y-0 right-0 z-30 w-80 max-w-[90vw] shrink-0 flex-col rounded-none border-y-0 border-r-0 xl:relative xl:z-auto ${captionPaneOpen ? 'flex' : 'hidden'}`}>
        <div className="flex shrink-0 items-center justify-between border-b border-white/10 px-3 py-2"><span className="text-[10px] font-black uppercase tracking-[0.18em] text-zinc-400">Image Details</span><button type="button" aria-label="Close caption panel" onClick={() => setCaptionPaneOpen(false)} className="umbra-icon-button rounded p-1"><X size={14} /></button></div>
        <div className="min-h-0 flex-1">
        <CaptionEditor
          image={focusedImage}
          datasetName={selectedDataset || ''}
          conceptFolder={selectedConcept || ''}
          onSave={handleSaveCaption}
          onRedownload={handleRedownload}
          isRedownloading={!!focusedImage && repairingImages.has(repairKey(focusedImage.filename))}
        />
        </div>
      </div>

      <ContextMenu isOpen={!!folderMenu} position={folderMenu || { x: 0, y: 0 }} onClose={() => setFolderMenu(null)} items={[
        { label: 'Copy folder path', icon: <Copy size={14} />, action: () => { setFolderMenu(null); void copySelectedConceptPath(); } },
        ...(!isUmbraRemoteClient() ? [{ label: 'Open folder', icon: <FolderOpen size={14} />, action: () => { setFolderMenu(null); void openSelectedConceptPath(); } }] : []),
        { separator: true },
        { label: currentDataset?.archive ? 'Rebuild dataset ZIP' : 'Create dataset ZIP', icon: <Archive size={14} />, disabled: !selectedDataset || !!archivingDataset, action: () => { setFolderMenu(null); if (selectedDataset) void createDatasetZip(selectedDataset); } },
        ...(currentDataset?.archive?.path && !isUmbraRemoteClient() ? [{ label: 'Open ZIP folder', icon: <FolderOpen size={14} />, action: () => { setFolderMenu(null); void openDatasetArchivePath(currentDataset.archive!.path); } }] : []),
      ]} />

      <ContextMenu isOpen={Boolean(imageContextMenu)} position={{ x: imageContextMenu?.x || 0, y: imageContextMenu?.y || 0 }} items={imageContextItems} onClose={() => setImageContextMenu(null)} />

      {/* Modals */}

      {/* Rename Dataset Modal */}
      {renameDatasetTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm">
          <div className="glass-panel w-80 border-white/10 p-4">
            <h3 className="mb-4 text-sm font-bold uppercase tracking-[0.16em] text-zinc-200">Rename {datasets.find(dataset => dataset.name === renameDatasetTarget)?.layout === 'flat' ? 'Concept Folder' : 'Dataset'}</h3>
            <input
              type="text"
              value={renameValue}
              onChange={(e) => setRenameValue(e.target.value)}
              placeholder="Dataset name..."
              autoFocus
              className="umbra-input w-full rounded px-3 py-2 text-sm placeholder:text-zinc-500 focus:border-[var(--umbra-accent)] focus:outline-none"
              onKeyDown={(e) => e.key === 'Enter' && handleRenameDataset()}
            />
            {createError && (
              <p className="mt-3 rounded border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-200">
                {createError}
              </p>
            )}
            <div className="flex justify-end gap-2 mt-4">
              <button
                onClick={() => { setRenameDatasetTarget(null); setRenameValue(''); setCreateError(null); }}
                disabled={isCreating}
                className="umbra-icon-button rounded px-4 py-2 text-xs"
              >
                Cancel
              </button>
              <button
                onClick={handleRenameDataset}
                disabled={!renameValue.trim() || isCreating}
                className="forge-button forge-button-primary
                           disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {isCreating ? 'Renaming...' : 'Rename'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* New dataset folder */}
      {showNewConcept && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm">
          <div className="glass-panel w-80 border-white/10 p-4">
            <h3 className="mb-4 text-sm font-bold uppercase tracking-[0.16em] text-zinc-200">New dataset folder</h3>
            <div className="space-y-3">
              <input
                type="text"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                aria-label="Dataset folder name" placeholder="Folder name…"
                autoFocus
                className="umbra-input w-full rounded px-3 py-2 text-sm placeholder:text-zinc-500 focus:border-[var(--umbra-accent)] focus:outline-none"
                onKeyDown={(e) => e.key === 'Enter' && handleCreateConcept()}
              />
            </div>
            <p className="text-xs text-zinc-500 mt-3">
              Folder: {newName.trim().replace(/[^a-zA-Z0-9_-]/g, '_') || 'name'}
            </p>
            {createError && (
              <p className="mt-3 rounded border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-200">
                {createError}
              </p>
            )}
            <div className="flex justify-end gap-2 mt-4">
              <button
                onClick={() => { setShowNewConcept(false); setNewName(''); setCreateError(null); }}
                disabled={isCreating}
                className="umbra-icon-button rounded px-4 py-2 text-xs"
              >
                Cancel
              </button>
              <button
                onClick={handleCreateConcept}
                disabled={!newName.trim() || isCreating}
                className="forge-button forge-button-primary
                           disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {isCreating ? 'Creating...' : 'Create'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Move Modal */}
      {showMoveModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm">
          <div className="glass-panel w-80 border-white/10 p-4">
            <h3 className="mb-4 text-sm font-bold uppercase tracking-[0.16em] text-zinc-200">Move {selectedImages.size} Images</h3>
            <UmbraSelectControl
              value={moveToConcept}
              onChange={(e) => setMoveToConcept(e.target.value)}
              className="umbra-input w-full rounded px-3 py-2 text-white focus:border-[var(--umbra-accent)] focus:outline-none"
            >
              <option value="">Select concept...</option>
              {otherConcepts.map(c => {
                const folder = c.folder;
                return (
                  <option key={`${c.datasetName}/${folder}`} value={JSON.stringify([c.datasetName, folder])}>{c.datasetName === selectedDataset ? folder : `${c.datasetName} / ${folder}`}</option>
                );
              })}
            </UmbraSelectControl>
            <div className="flex justify-end gap-2 mt-4">
              <button
                onClick={() => { setShowMoveModal(false); setMoveToConcept(''); }}
                className="umbra-icon-button rounded px-4 py-2 text-xs"
              >
                Cancel
              </button>
              <button
                onClick={handleMoveSelected}
                disabled={!moveToConcept}
                className="forge-button forge-button-primary
                           disabled:opacity-50 disabled:cursor-not-allowed"
              >
                Move
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Dataset Lightbox */}
      {lightboxOpen && images.length > 0 && selectedDataset && selectedConcept && (
        <DatasetLightbox
          images={images}
          initialIndex={lightboxIndex}
          datasetName={selectedDataset}
          conceptFolder={selectedConcept}
          flaggedForDeletion={flaggedForDeletion}
          onToggleFlag={toggleFlag}
          onClose={() => setLightboxOpen(false)}
          onSaveCaption={handleSaveCaption}
          onRedownload={handleRedownload}
          isRedownloading={filename => repairingImages.has(repairKey(filename))}
        />
      )}

      {/* Delete Confirmation Modal */}
      {showDeleteConfirm && selectedDataset && selectedConcept && (
        <DeleteConfirmModal
          images={images.filter(img => flaggedForDeletion.has(img.filename))}
          datasetName={selectedDataset}
          conceptFolder={selectedConcept}
          onConfirm={handleConfirmDelete}
          onCancel={handleCancelDelete}
        />
      )}
    </div>
  );
}
