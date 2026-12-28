'use client';

import { UmbraSelectControl } from '@/components/ui/UmbraSelectControl';
import { UmbraTransparencyWorkspace } from './UmbraTransparencyWorkspace';
import { UmbraPinnedOutputControl, usePinnedOutputFolder } from '@/components/umbra-ui/UmbraPinnedOutputControl';
import React from 'react';
import { lazyWorkspace } from '@/lib/lazyWorkspace';

const MangaStudio = lazyWorkspace('manga-studio', async () => ({
  default: (await import('@/features/manga/MangaStudio')).MangaStudio,
}));
import { useVirtualizer } from '@tanstack/react-virtual';
import {
  BookOpen,
  AlertTriangle,
  CheckCircle2,
  Copy,
  EyeOff,
  Eraser,
  Film,
  FolderOpen,
  ImageUp,
  Layers3,
  Loader2,
  Plus,
  ScanSearch,
  Sparkles,
  Stamp,
  Trash2,
  Upload,
  Video,
  X,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { useI18n } from '@/i18n';
import { useStore } from '@/store/useStore';
import { UmbraSelect } from '@/components/ui/UmbraSelect';
import { isUmbraRemoteClient } from '@/utils/hostOnly';
import {
  fetchUmbraUiUpscaleJob,
  UmbraUiUpscaleStatusError,
  submitUmbraUiUpscaleJob,
  UMBRA_UI_UPSCALE_ACTIVE_JOB_KEY,
  UMBRA_UI_UPSCALE_HANDOFF_KEY,
  type UmbraUiUpscaleHandoff,
  type UmbraUiUpscaleJob,
} from '@/lib/umbraUiUpscale';
import type {
  UmbraQueuePlacement,
  UmbraQueueSummary,
} from '@/components/umbra-ui/useUmbraPowerPrompterBridge';
import {
  UmbraQueuePlacementControls,
  useUmbraQueuePlacement,
} from '@/components/umbra-ui/UmbraQueuePlacementControls';
import { UmbraMobileWorkspaceSheet } from '@/components/umbra-ui/UmbraMobileWorkspaceSheet';
import {
  UmbraExtrasMediaTools,
  type UmbraExtrasMediaToolMode,
} from '@/components/umbra-ui/UmbraExtrasMediaTools';
import {
  normalizeUmbraUiMediaToolsHandoff,
  UMBRA_UI_MEDIA_TOOLS_HANDOFF_EVENT,
  UMBRA_UI_MEDIA_TOOLS_HANDOFF_KEY,
} from '@/lib/umbraUiMediaToolsHandoff';
import {
  UmbraImageExportControls,
  type UmbraImageExportSettings,
} from '@/components/umbra-ui/UmbraImageExportControls';
import { browseUmbraUiMediaToolsSourceFiles, getUmbraUiHostPickedPreviewUrl } from '@/lib/umbraUiMediaTools';
import {
  usePublishUmbraQueueActivity,
  type UmbraQueueActivity,
} from '@/lib/umbraQueueActivity';
import { ScannerWorkspace } from '@/components/layout/ScannerWorkspace';
import { WaifuDiffusionWorkspace } from '@/components/layout/WaifuDiffusionWorkspace';
import {
  isUmbraUiExtrasToolAvailable,
  normalizeUmbraUiExtrasTool,
  persistUmbraUiExtrasTool,
  readPersistedUmbraUiExtrasTool,
  UMBRA_UI_EXTRAS_TOOL_EVENT,
  type UmbraUiExtrasToolId,
} from '@/lib/umbraUiExtrasNavigation';

const IMAGE_EXTENSION_PATTERN = /\.(?:avif|bmp|gif|jpe?g|png|tiff?|webp)$/i;
const MAX_UPSCALE_BATCH_ITEMS = 512;
const TERMINAL_JOB_STATUSES = new Set(['completed', 'partial', 'failed', 'canceled']);
const OUTPUT_FOLDER_STORAGE_KEY = 'umbra-ui:extras-output-folder-v2';
const UPSCALE_EXPORT_SETTINGS_KEY = 'umbra-ui:upscale-export-settings';
const inputClass = 'w-full rounded-md border border-white/10 bg-black/35 px-2.5 py-2 text-xs text-zinc-100 outline-none transition-colors focus:border-cyan-300/45';
const labelClass = 'text-[9px] font-black uppercase tracking-[0.16em] text-zinc-500';

interface StagedUpscaleSource {
  id: string;
  name: string;
  path: string;
  file?: File;
  previewUrl: string;
}

interface UmbraExtrasWorkspaceProps {
  active?: boolean;
  remoteMode?: string;
  upscaleModels: string[];
  modelName: string;
  maxDimension: number;
  onModelNameChange: (value: string) => void;
  onMaxDimensionChange: (value: number) => void;
  comfyConnected: boolean;
  queueSummary: UmbraQueueSummary;
}

type UmbraExtrasToolMode = UmbraUiExtrasToolId;

function isMediaToolMode(value: UmbraExtrasToolMode): value is UmbraExtrasMediaToolMode {
  return value === 'censor'
    || value === 'watermark'
    || value === 'video-watermark'
    || value === 'gif';
}

function ExtrasToolNavigation({
  value,
  onChange,
  remoteMode,
}: {
  value: UmbraExtrasToolMode;
  onChange: (value: UmbraExtrasToolMode) => void;
  remoteMode: string;
}) {
  const { language, t } = useI18n();
  const navigationRef = React.useRef<HTMLDivElement>(null);
  const allTools: Array<{ id: UmbraExtrasToolMode; label: string; icon: React.ReactNode }> = [
    { id: 'manga', label: 'Manga Studio', icon: <BookOpen size={12} /> },
    { id: 'upscale', label: t('extras.upscale'), icon: <ImageUp size={12} /> },
    { id: 'censor', label: t('extras.imageCensor'), icon: <EyeOff size={12} /> },
    { id: 'transparency', label: 'Transparency', icon: <Eraser size={12} /> },
    { id: 'watermark', label: t('extras.imageWatermark'), icon: <Stamp size={12} /> },
    { id: 'video-watermark', label: t('extras.videoWatermark'), icon: <Video size={12} /> },
    { id: 'gif', label: t('extras.videoToGif'), icon: <Film size={12} /> },
    { id: 'metadata-scanner', label: t('extras.metadataScanner'), icon: <ScanSearch size={12} /> },
    { id: 'visual-analysis', label: t('extras.visualAnalysis'), icon: <Sparkles size={12} /> },
  ];
  const tools = allTools.filter((tool) => isUmbraUiExtrasToolAvailable(tool.id, remoteMode));

  React.useLayoutEffect(() => {
    const navigation = navigationRef.current;
    const activeButton = navigation?.querySelector<HTMLElement>(`[data-umbra-ui-extras-tool="${value}"]`);
    if (!navigation || !activeButton) return;
    let frame = 0;
    const revealActiveButton = () => {
      window.cancelAnimationFrame(frame);
      frame = window.requestAnimationFrame(() => {
        const navigationRect = navigation.getBoundingClientRect();
        const buttonRect = activeButton.getBoundingClientRect();
        if (buttonRect.left < navigationRect.left || buttonRect.right > navigationRect.right) {
          navigation.scrollLeft += buttonRect.left - navigationRect.left - 6;
        }
      });
    };
    revealActiveButton();
    const resizeObserver = new ResizeObserver(revealActiveButton);
    resizeObserver.observe(navigation);
    navigation.querySelectorAll('button').forEach((button) => resizeObserver.observe(button));
    const modeObserver = new MutationObserver(revealActiveButton);
    modeObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-umbra-remote-mode'],
    });
    const settleInterval = window.setInterval(revealActiveButton, 120);
    const settleTimeout = window.setTimeout(() => window.clearInterval(settleInterval), 2_000);
    return () => {
      window.cancelAnimationFrame(frame);
      window.clearInterval(settleInterval);
      window.clearTimeout(settleTimeout);
      resizeObserver.disconnect();
      modeObserver.disconnect();
    };
  }, [language, remoteMode, value]);

  if (remoteMode === 'phone') {
    const selectedTool = tools.find((tool) => tool.id === value) || tools[0];
    return (
      <div data-umbra-ui-extras-tool-picker="" className="shrink-0 border-b border-white/10 bg-black/30 p-2">
        <UmbraSelect
          value={value}
          options={tools.map((tool) => ({
            value: tool.id,
            label: tool.label,
            icon: tool.icon,
          }))}
          onValueChange={(nextValue) => onChange(nextValue as UmbraExtrasToolMode)}
          ariaLabel={t('extras.toolPicker')}
          menuTitle={t('extras.toolPicker')}
          menuSubtitle={t('extras.chooseTool')}
          menuPresentation="anchored"
          leadingIcon={selectedTool.icon}
          buttonClassName="h-11 border-white/10 bg-black/30 px-3 font-black uppercase tracking-[0.08em] text-[var(--umbra-text)]"
        />
      </div>
    );
  }

  return (
    <div ref={navigationRef} data-umbra-ui-extras-tool-nav="" className="flex min-h-11 shrink-0 items-center gap-1 overflow-x-auto border-b border-white/10 bg-black/30 px-3 custom-scrollbar">
      {tools.map((tool) => (
        <button
          key={tool.id}
          type="button"
          data-umbra-ui-extras-tool={tool.id}
          aria-pressed={value === tool.id}
          onClick={() => onChange(tool.id)}
          className={cn(
            'inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md border px-3 text-[9px] font-black uppercase tracking-[0.12em] transition-colors',
            value === tool.id
              ? 'border-cyan-300/30 bg-cyan-500/[0.1] text-cyan-100'
              : 'border-transparent text-zinc-600 hover:border-white/10 hover:text-zinc-300',
          )}
        >
          {tool.icon}
          {tool.label}
        </button>
      ))}
    </div>
  );
}

function createSourceId(): string {
  try { return crypto.randomUUID(); } catch { return `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`; }
}

function buildPathPreview(path: string): string {
  return getUmbraUiHostPickedPreviewUrl(path)
    || `/api/fs/thumbnail?${new URLSearchParams({ path, size: 'small', q: '90', fit: 'cover', lane: 'umbra-ui-extras' }).toString()}`;
}

function normalizeHandoff(value: unknown): UmbraUiUpscaleHandoff[] {
  if (!value || typeof value !== 'object') return [];
  const source = value as Record<string, unknown>;
  if (Array.isArray(source.items)) {
    return source.items.flatMap((item) => normalizeHandoff(item));
  }
  const path = String(source.path || '').trim();
  if (!path || !IMAGE_EXTENSION_PATTERN.test(path)) return [];
  return [{
    path,
    name: String(source.name || path.replace(/\\/g, '/').split('/').pop() || 'Image').trim(),
    imageUrl: String(source.imageUrl || '').trim(),
    autoStart: source.autoStart === true,
    createdAt: Number(source.createdAt) || Date.now(),
  }];
}

function isTerminalJob(job: UmbraUiUpscaleJob | null): boolean {
  return !!job && TERMINAL_JOB_STATUSES.has(job.status);
}

function JobStatusIcon({ status }: { status: string }) {
  if (status === 'completed') return <CheckCircle2 size={12} className="text-emerald-300" />;
  if (status === 'failed') return <AlertTriangle size={12} className="text-red-300" />;
  return <Loader2 size={12} className="animate-spin text-cyan-300" />;
}

export function UmbraExtrasWorkspace({
  active = true,
  remoteMode = 'desktop',
  upscaleModels,
  modelName,
  maxDimension,
  onModelNameChange,
  onMaxDimensionChange,
  comfyConnected,
  queueSummary,
}: UmbraExtrasWorkspaceProps) {
  const showToast = useStore((state) => state.showToast);
  const [sources, setSources] = React.useState<StagedUpscaleSource[]>([]);
  const [selectedTool, setSelectedTool] = React.useState<UmbraExtrasToolMode>(readPersistedUmbraUiExtrasTool);
  // A desktop-only saved selection must never mount its editor on a phone.
  const activeTool = isUmbraUiExtrasToolAvailable(selectedTool, remoteMode) ? selectedTool : 'upscale';
  const setActiveTool = React.useCallback((tool: UmbraExtrasToolMode) => {
    if (isUmbraUiExtrasToolAvailable(tool, remoteMode)) setSelectedTool(tool);
  }, [remoteMode]);
  const [visitedTools, setVisitedTools] = React.useState<UmbraExtrasToolMode[]>(() => [activeTool]);
  React.useEffect(() => {
    setVisitedTools((current) => current.includes(activeTool) ? current : [...current, activeTool]);
  }, [activeTool]);
  const [job, setJob] = React.useState<UmbraUiUpscaleJob | null>(null);
  const [activeJobId, setActiveJobId] = React.useState(() => {
    try { return window.sessionStorage.getItem(UMBRA_UI_UPSCALE_ACTIVE_JOB_KEY) || ''; } catch { return ''; }
  });
  const submittedSourceIdsRef = React.useRef(new Set<string>());
  const queueActivity = React.useMemo<UmbraQueueActivity | null>(() => job ? ({
    id: `umbra-upscale:${job.id}`,
    owner: 'umbra-ui-extras-upscale',
    feature: 'upscale',
    label: job.modelName ? `Upscale - ${job.modelName}` : 'Upscale',
    detail: `${job.maxDimension}px long edge - ${job.outputFormat.toUpperCase()}`,
    status: job.status,
    total: job.total,
    completed: job.completed,
    failed: job.failed + job.items.filter((item) => item.status === 'canceled').length,
    createdAt: job.createdAt,
    updatedAt: job.updatedAt,
    placement: job.queuePlacement,
    requestId: job.id,
    cancelRequested: job.cancelRequested,
    readonly: true,
  }) : null, [job]);
  usePublishUmbraQueueActivity('umbra-ui-extras-upscale', queueActivity);
  const [submitting, setSubmitting] = React.useState(false);
  const [exportSettings, setExportSettings] = React.useState<UmbraImageExportSettings>(() => {
    const fallback: UmbraImageExportSettings = { resizeEnabled: true, longEdge: maxDimension, format: 'png', quality: 90 };
    try { return { ...fallback, ...JSON.parse(window.localStorage.getItem(UPSCALE_EXPORT_SETTINGS_KEY) || '{}'), resizeEnabled: true, longEdge: maxDimension }; } catch { return fallback; }
  });
  const { placement, setPlacement, effectivePlacement } = useUmbraQueuePlacement(queueSummary);
  const [stageProgress, setStageProgress] = React.useState({ completed: 0, total: 0 });
  const [pendingAutoStartPath, setPendingAutoStartPath] = React.useState('');
  const [pinnedOutputFolder, setPinnedOutputFolder] = usePinnedOutputFolder('upscale');
  const [outputFolder, setOutputFolder] = React.useState(() => {
    if (typeof window === 'undefined') return '';
    try { return window.localStorage.getItem(OUTPUT_FOLDER_STORAGE_KEY) || ''; } catch { return ''; }
  });
  const [browsingOutputFolder, setBrowsingOutputFolder] = React.useState(false);
  const [browsingSourceFiles, setBrowsingSourceFiles] = React.useState(false);
  const fileInputRef = React.useRef<HTMLInputElement | null>(null);
  const folderInputRef = React.useRef<HTMLInputElement | null>(null);
  const sourceListRef = React.useRef<HTMLDivElement | null>(null);
  const objectUrlsRef = React.useRef(new Set<string>());
  const modelChoices = React.useMemo(() => Array.from(new Set([modelName, ...upscaleModels].filter(Boolean))), [modelName, upscaleModels]);
  const remoteClient = isUmbraRemoteClient();
  const upscalePresetExtra = React.useMemo<Record<string, unknown>>(() => ({
    modelName,
    outputFolder,
    placement,
  }), [modelName, outputFolder, placement]);
  const applyUpscalePresetExtra = React.useCallback((value: Record<string, unknown>) => {
    const nextModel = String(value.modelName || '').trim();
    if (nextModel && modelChoices.includes(nextModel)) {
      onModelNameChange(nextModel);
    } else if (nextModel) {
      showToast(`Upscale model "${nextModel}" is not installed. The current model was kept.`, 'error');
    }
    if (!remoteClient) setOutputFolder(String(value.outputFolder || '').trim());
    const nextPlacement = String(value.placement || 'end');
    if (nextPlacement === 'next' || nextPlacement === 'end' || nextPlacement === 'interrupt') {
      setPlacement(nextPlacement as UmbraQueuePlacement);
    }
  }, [modelChoices, onModelNameChange, remoteClient, setPlacement, showToast]);

  React.useEffect(() => {
    persistUmbraUiExtrasTool(selectedTool);
  }, [selectedTool]);

  React.useEffect(() => {
    const onToolRequest = (event: Event) => {
      const detail = (event as CustomEvent<{ tool?: unknown }>).detail;
      const tool = normalizeUmbraUiExtrasTool(detail?.tool);
      if (tool) setActiveTool(tool);
    };
    window.addEventListener(UMBRA_UI_EXTRAS_TOOL_EVENT, onToolRequest);
    return () => window.removeEventListener(UMBRA_UI_EXTRAS_TOOL_EVENT, onToolRequest);
  }, [setActiveTool]);

  React.useEffect(() => {
    setExportSettings((current) => current.longEdge === maxDimension ? current : { ...current, longEdge: maxDimension });
  }, [maxDimension]);

  React.useEffect(() => {
    try { window.localStorage.setItem(UPSCALE_EXPORT_SETTINGS_KEY, JSON.stringify(exportSettings)); } catch { /* best effort */ }
  }, [exportSettings]);

  const updateExportSettings = React.useCallback((next: UmbraImageExportSettings) => {
    setExportSettings({ ...next, resizeEnabled: true });
    if (next.longEdge !== maxDimension) onMaxDimensionChange(next.longEdge);
  }, [maxDimension, onMaxDimensionChange]);

  React.useEffect(() => {
    const consume = (rawValue: unknown) => {
      const handoff = normalizeUmbraUiMediaToolsHandoff(rawValue);
      if (handoff) setActiveTool(handoff.mode);
    };
    try { consume(JSON.parse(window.sessionStorage.getItem(UMBRA_UI_MEDIA_TOOLS_HANDOFF_KEY) || 'null')); } catch { /* best effort */ }
    const onHandoff = (event: Event) => consume((event as CustomEvent).detail);
    window.addEventListener(UMBRA_UI_MEDIA_TOOLS_HANDOFF_EVENT, onHandoff);
    return () => window.removeEventListener(UMBRA_UI_MEDIA_TOOLS_HANDOFF_EVENT, onHandoff);
  }, [setActiveTool]);

  React.useEffect(() => {
    if (remoteClient) return;
    try { window.localStorage.setItem(OUTPUT_FOLDER_STORAGE_KEY, outputFolder); } catch { /* best effort */ }
  }, [outputFolder, remoteClient]);

  const browseOutputFolder = React.useCallback(async () => {
    if (remoteClient || browsingOutputFolder) return;
    setBrowsingOutputFolder(true);
    try {
      const response = await fetch('/api/umbra-ui/upscale/browse-output-folder', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ startDir: outputFolder, title: 'Select Upscale Output Folder' }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(String(payload?.error || `Folder picker failed (${response.status}).`));
      const selectedPath = String(payload?.path || '').trim();
      if (selectedPath) setOutputFolder(selectedPath);
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'Failed to open the folder picker.', 'error');
    } finally {
      setBrowsingOutputFolder(false);
    }
  }, [browsingOutputFolder, outputFolder, remoteClient, showToast]);

  const addHandoffs = React.useCallback((handoffs: UmbraUiUpscaleHandoff[]) => {
    const seenPaths = new Set(sources.map((source) => source.path).filter(Boolean));
    const unique = handoffs.filter((handoff) => {
      const key = handoff.path;
      if (!key || seenPaths.has(key)) return false;
      seenPaths.add(key);
      return true;
    });
    const availableSlots = Math.max(0, MAX_UPSCALE_BATCH_ITEMS - sources.length);
    if (unique.length > availableSlots) {
      showToast(`Upscale batches are limited to ${MAX_UPSCALE_BATCH_ITEMS} images.`, 'error');
    }
    const accepted = unique.slice(0, availableSlots);
    setSources((current) => {
      const currentPaths = new Set(current.map((source) => source.path).filter(Boolean));
      const additions = accepted.filter((handoff) => {
        const key = handoff.path;
        if (currentPaths.has(key)) return false;
        currentPaths.add(key);
        return true;
      }).slice(0, Math.max(0, MAX_UPSCALE_BATCH_ITEMS - current.length)).map((handoff) => ({
        id: createSourceId(),
        name: handoff.name,
        path: handoff.path,
        previewUrl: handoff.imageUrl || buildPathPreview(handoff.path),
      }));
      return additions.length ? [...current, ...additions] : current;
    });
    const autoStart = handoffs.find((handoff) => handoff.autoStart
      && (sources.some((source) => source.path === handoff.path)
        || accepted.includes(handoff)));
    if (autoStart) setPendingAutoStartPath(autoStart.path);
  }, [showToast, sources]);

  const browseSourceFiles = React.useCallback(async () => {
    if (remoteClient) {
      fileInputRef.current?.click();
      return;
    }
    if (browsingSourceFiles) return;
    setBrowsingSourceFiles(true);
    try {
      const paths = await browseUmbraUiMediaToolsSourceFiles('image', sources[0]?.path || outputFolder);
      addHandoffs(paths.map((path) => ({
          path,
          name: path.replace(/\\/g, '/').split('/').pop() || 'Image',
          createdAt: Date.now(),
      })));
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'Failed to select source images.', 'error');
    } finally {
      setBrowsingSourceFiles(false);
    }
  }, [addHandoffs, browsingSourceFiles, outputFolder, remoteClient, showToast, sources]);

  React.useEffect(() => {
    const consume = (rawValue: unknown) => {
      const handoffs = normalizeHandoff(rawValue);
      if (handoffs.length === 0) return;
      setActiveTool('upscale');
      addHandoffs(handoffs);
    };
    try {
      consume(JSON.parse(window.sessionStorage.getItem(UMBRA_UI_UPSCALE_HANDOFF_KEY) || 'null'));
      window.sessionStorage.removeItem(UMBRA_UI_UPSCALE_HANDOFF_KEY);
    } catch { /* best effort */ }
    const onHandoff = (event: Event) => {
      consume((event as CustomEvent).detail);
      try { window.sessionStorage.removeItem(UMBRA_UI_UPSCALE_HANDOFF_KEY); } catch { /* best effort */ }
    };
    window.addEventListener('umbra:umbra-ui-upscale-handoff', onHandoff);
    return () => window.removeEventListener('umbra:umbra-ui-upscale-handoff', onHandoff);
  }, [addHandoffs]);

  React.useEffect(() => {
    if (!activeJobId) return;
    const controller = new AbortController();
    let timer = 0;
    let failures = 0;
    const poll = async () => {
      try {
        const nextJob = await fetchUmbraUiUpscaleJob(activeJobId, controller.signal);
        if (controller.signal.aborted) return;
        failures = 0;
        setJob(nextJob);
        if (isTerminalJob(nextJob)) {
          setActiveJobId('');
          try { window.sessionStorage.removeItem(UMBRA_UI_UPSCALE_ACTIVE_JOB_KEY); } catch { /* best effort */ }
          window.dispatchEvent(new CustomEvent('umbra:umbra-ui-output-refresh'));
          const firstFailure = nextJob.items.find((item) => item.error)?.error || '';
          showToast(
            nextJob.status === 'canceled' ? 'Upscale batch canceled. Completed files were kept.' : nextJob.status === 'completed'
              ? `${nextJob.completed} image${nextJob.completed === 1 ? '' : 's'} upscaled.`
              : `Upscale failed: ${firstFailure || `${nextJob.failed} item${nextJob.failed === 1 ? '' : 's'} failed.`}`,
            nextJob.status === 'completed' || nextJob.status === 'canceled' ? 'success' : 'error',
          );
          return;
        }
        timer = window.setTimeout(poll, 1000);
      } catch (error) {
        if (controller.signal.aborted) return;
        if (error instanceof UmbraUiUpscaleStatusError && error.status === 404) {
          setActiveJobId('');
          setJob((current) => current?.id === activeJobId ? {
            ...current,
            status: 'failed',
            failed: current.total - current.completed,
            updatedAt: Date.now(),
            items: current.items.map((item) => item.status === 'completed' ? item : {
              ...item, status: 'failed', error: item.error || 'The upscale job is no longer available.',
            }),
          } : current);
          try { window.sessionStorage.removeItem(UMBRA_UI_UPSCALE_ACTIVE_JOB_KEY); } catch { /* best effort */ }
          showToast('The upscale job is no longer available. Staged inputs were kept.', 'error');
          return;
        }
        failures += 1;
        if (failures === 1) showToast('Upscale progress unavailable. Reconnecting; staged inputs were kept.', 'error');
        timer = window.setTimeout(poll, Math.min(10000, 1000 * 2 ** Math.min(failures, 3)));
      }
    };
    timer = window.setTimeout(poll, 500);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [activeJobId, showToast]);

  React.useEffect(() => () => {
    for (const url of objectUrlsRef.current) URL.revokeObjectURL(url);
    objectUrlsRef.current.clear();
  }, []);

  const addFiles = React.useCallback((files: FileList | null, preserveRelativePath = false) => {
    if (!files) return;
    const availableSlots = Math.max(0, MAX_UPSCALE_BATCH_ITEMS - sources.length);
    const next: StagedUpscaleSource[] = [];
    let supportedCount = 0;
    for (const file of Array.from(files)) {
      if (!file.type.startsWith('image/') && !IMAGE_EXTENSION_PATTERN.test(file.name)) continue;
      supportedCount += 1;
      if (next.length >= availableSlots) continue;
      const previewUrl = URL.createObjectURL(file);
      objectUrlsRef.current.add(previewUrl);
      next.push({
        id: createSourceId(),
        name: preserveRelativePath && file.webkitRelativePath ? file.webkitRelativePath : file.name,
        path: '',
        file,
        previewUrl,
      });
    }
    if (next.length > 0) setSources((current) => [...current, ...next]);
    if (supportedCount > next.length) {
      showToast(`Upscale batches are limited to ${MAX_UPSCALE_BATCH_ITEMS} images.`, 'error');
    }
    if (fileInputRef.current) fileInputRef.current.value = '';
    if (folderInputRef.current) folderInputRef.current.value = '';
  }, [showToast, sources.length]);

  const removeSource = React.useCallback((id: string) => {
    setSources((current) => {
      const removed = current.find((source) => source.id === id);
      if (removed?.previewUrl.startsWith('blob:')) {
        URL.revokeObjectURL(removed.previewUrl);
        objectUrlsRef.current.delete(removed.previewUrl);
      }
      return current.filter((source) => source.id !== id);
    });
  }, []);

  const clearSources = React.useCallback(() => {
    setSources((current) => {
      for (const source of current) {
        if (!source.previewUrl.startsWith('blob:')) continue;
        URL.revokeObjectURL(source.previewUrl);
        objectUrlsRef.current.delete(source.previewUrl);
      }
      return [];
    });
  }, []);

  const removeSubmittedSources = React.useCallback((submittedSources: StagedUpscaleSource[]) => {
    const submittedIds = new Set(submittedSources.map((source) => source.id));
    setSources((current) => {
      for (const source of current) {
        if (!submittedIds.has(source.id) || !source.previewUrl.startsWith('blob:')) continue;
        URL.revokeObjectURL(source.previewUrl);
        objectUrlsRef.current.delete(source.previewUrl);
      }
      return current.filter((source) => !submittedIds.has(source.id));
    });
  }, []);

  React.useEffect(() => {
    if (!job) return;
    const completedIds = new Set(job.items.filter((item) => item.status === 'completed').map((item) => item.clientSourceId));
    const completedSources = sources.filter((source) => submittedSourceIdsRef.current.has(source.id) && completedIds.has(source.id));
    if (completedSources.length) {
      removeSubmittedSources(completedSources);
      for (const source of completedSources) submittedSourceIdsRef.current.delete(source.id);
    }
  }, [job, removeSubmittedSources, sources]);

  const runSources = React.useCallback(async (
    selectedSources: StagedUpscaleSource[],
    requestedPlacement: UmbraQueuePlacement = effectivePlacement,
  ) => {
    if (submitting || activeJobId || selectedSources.length <= 0) return;
    if (!comfyConnected) {
      showToast('Start ComfyUI before queueing an upscale.', 'error');
      return;
    }
    const queuePlacement = queueSummary.powerPrompterActive ? requestedPlacement : 'end';
    if (queuePlacement === 'interrupt' && !window.confirm(
      'Stop the current Power Prompter image and run this upscale batch next?',
    )) return;
    setSubmitting(true);
    setStageProgress({ completed: 0, total: selectedSources.filter((source) => !!source.file).length });
    try {
      submittedSourceIdsRef.current = new Set(selectedSources.map((source) => source.id));
      const nextJob = await submitUmbraUiUpscaleJob({
        paths: selectedSources.map((source) => source.path).filter(Boolean),
        sourceIds: Object.fromEntries(selectedSources.filter((source) => source.path).map((source) => [source.path, source.id])),
        files: selectedSources.map((source) => source.file).filter((file): file is File => !!file),
        fileSourceIds: selectedSources.filter((source) => !!source.file).map((source) => source.id),
        modelName,
        maxDimension,
        outputFormat: exportSettings.format,
        quality: exportSettings.quality,
        outputFolder: remoteClient ? '' : outputFolder,
        pinnedOutputFolder,
        queuePlacement,
        onStageProgress: (completed, total) => setStageProgress({ completed, total }),
      });
      setJob(nextJob);
      setActiveJobId(nextJob.id);
      try { window.sessionStorage.setItem(UMBRA_UI_UPSCALE_ACTIVE_JOB_KEY, nextJob.id); } catch { /* best effort */ }
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'Failed to queue upscale batch.', 'error');
    } finally {
      setSubmitting(false);
      setStageProgress({ completed: 0, total: 0 });
    }
  }, [
    activeJobId,
    comfyConnected,
    effectivePlacement,
    exportSettings.format,
    exportSettings.quality,
    maxDimension,
    modelName,
    outputFolder,
    queueSummary.powerPrompterActive,
    pinnedOutputFolder,
    remoteClient,
    showToast,
    submitting,
  ]);

  React.useEffect(() => {
    if (!pendingAutoStartPath || submitting || activeJobId) return;
    const source = sources.find((candidate) => candidate.path === pendingAutoStartPath);
    if (!source) {
      setPendingAutoStartPath('');
      return;
    }
    setPendingAutoStartPath('');
    void runSources([source]);
  }, [activeJobId, pendingAutoStartPath, runSources, sources, submitting]);

  const rowVirtualizer = useVirtualizer({
    count: sources.length,
    getScrollElement: () => sourceListRef.current,
    estimateSize: () => 66,
    overscan: 8,
  });
  const progressUnits = job ? job.completed + job.failed : 0;
  const progress = job?.total ? Math.max(0, Math.min(1, progressUnits / job.total)) : 0;
  const failureMessages = React.useMemo(() => Array.from(new Set(
    (job?.items || []).map((item) => item.error.trim()).filter(Boolean),
  )), [job?.items]);

  const copyFailureDetails = React.useCallback(async () => {
    if (failureMessages.length === 0) return;
    try {
      await navigator.clipboard.writeText(failureMessages.join('\n\n'));
      showToast('Upscale failure details copied.', 'success');
    } catch {
      showToast('Could not copy the failure details.', 'error');
    }
  }, [failureMessages, showToast]);

  return (
    <div data-umbra-ui-extras="" className="col-span-2 flex min-h-0 flex-col">
      <ExtrasToolNavigation value={activeTool} onChange={setActiveTool} remoteMode={remoteMode} />
      {visitedTools.filter((tool) => tool !== 'upscale').map((tool) => (
        <div key={tool} data-extras-tool={tool} data-umbra-ui-extras-inspector={tool === 'metadata-scanner' || tool === 'visual-analysis' ? '' : undefined} className={tool === activeTool ? 'flex min-h-0 flex-1 flex-col overflow-hidden' : 'hidden'}>
          {tool === 'manga' ? <React.Suspense fallback={<div role="status">Loading Manga Studio…</div>}><MangaStudio embedded active={active && tool === activeTool} /></React.Suspense>
            : tool === 'metadata-scanner' ? <ScannerWorkspace hideHeader active={active && tool === activeTool} remoteMode={remoteMode} />
            : tool === 'visual-analysis' ? <WaifuDiffusionWorkspace hideHeader active={active && tool === activeTool} remoteMode={remoteMode} />
              : tool === 'transparency' ? <UmbraTransparencyWorkspace active={active && tool === activeTool} />
                : isMediaToolMode(tool) ? <UmbraExtrasMediaTools mode={tool} /> : null}
        </div>
      ))}
      <div data-extras-tool="upscale" className={activeTool === 'upscale' ? 'contents' : 'hidden'}>
      <div data-umbra-ui-extras-workspace="" className="grid min-h-0 flex-1 grid-cols-[minmax(280px,340px)_minmax(0,1fr)]">
      <section data-umbra-ui-extras-controls="" className="min-h-0 overflow-y-auto border-r border-white/10 bg-black/15 p-3 custom-scrollbar">
        <div className="mb-3 flex items-center gap-2">
          <ImageUp size={13} className="text-cyan-300" />
          <h2 className="text-[10px] font-black uppercase tracking-[0.16em] text-zinc-300">Upscale</h2>
          <span className="ml-auto font-mono text-[9px] text-zinc-600">{sources.length} staged</span>
        </div>

        <div className="space-y-3">
          <label className="block space-y-1.5">
            <span className={labelClass}>Upscale Model</span>
            <UmbraSelectControl value={modelName} onChange={(event) => onModelNameChange(event.target.value)} className={inputClass}>
              {modelChoices.map((model) => <option key={model} value={model}>{model}</option>)}
            </UmbraSelectControl>
          </label>
          <UmbraImageExportControls
            value={exportSettings}
            onChange={updateExportSettings}
            resizeLocked
            presetScope="upscale"
            presetLabel="Upscale Preset"
            presetExtra={upscalePresetExtra}
            onPresetExtraChange={applyUpscalePresetExtra}
          />
          <div className="rounded-md border border-amber-300/15 bg-amber-500/[0.05] px-2.5 py-2 font-mono text-[8px] leading-relaxed text-amber-100/70">
            Long Edge is the final output size. A source already larger than this value will be reduced after upscaling.
          </div>

          <UmbraPinnedOutputControl value={pinnedOutputFolder} onChange={setPinnedOutputFolder} task="Upscaled" />
          <div hidden={!!pinnedOutputFolder} className={cn('space-y-1.5', remoteClient && 'opacity-45')}>
            <div className="flex items-center gap-2">
              <span className={labelClass}>Output Folder</span>
              {!outputFolder ? <span className="ml-auto font-mono text-[8px] uppercase text-emerald-300/70">Automatic by source</span> : null}
              {remoteClient ? <span className="rounded-sm border border-white/10 px-1.5 py-0.5 font-mono text-[8px] uppercase text-zinc-600">Host only</span> : null}
            </div>
            <div className="grid grid-cols-[minmax(0,1fr)_34px_34px] gap-1.5">
              <input
                value={outputFolder || '[Source Folder]/Upscaled'}
                readOnly
                disabled={remoteClient}
                className={cn(inputClass, 'truncate font-mono text-[10px]', !outputFolder && 'text-zinc-500')}
                title={outputFolder || 'Automatic Upscaled subfolder beside each source image'}
              />
              <button
                type="button"
                onClick={() => void browseOutputFolder()}
                disabled={remoteClient || browsingOutputFolder}
                className="inline-flex h-9 w-9 items-center justify-center rounded-md border border-white/10 bg-white/[0.03] text-zinc-400 hover:border-cyan-300/30 hover:text-cyan-100 disabled:cursor-not-allowed disabled:text-zinc-700"
                title={remoteClient ? 'Choose output folders from the host PC' : 'Choose output folder'}
              >
                {browsingOutputFolder ? <Loader2 size={12} className="animate-spin" /> : <FolderOpen size={12} />}
              </button>
              <button
                type="button"
                onClick={() => setOutputFolder('')}
                disabled={remoteClient || !outputFolder}
                className="inline-flex h-9 w-9 items-center justify-center rounded-md border border-white/10 bg-white/[0.03] text-zinc-500 hover:border-red-300/25 hover:text-red-200 disabled:cursor-not-allowed disabled:text-zinc-700"
                title="Use automatic Upscaled subfolders"
              >
                <X size={12} />
              </button>
            </div>
          </div>

          <input
            ref={fileInputRef}
            type="file"
            multiple
            accept="image/*,.avif,.bmp,.gif,.jpg,.jpeg,.png,.tif,.tiff,.webp"
            onChange={(event) => addFiles(event.target.files)}
            className="hidden"
          />
          <input
            ref={(element) => {
              folderInputRef.current = element;
              if (!element) return;
              element.setAttribute('webkitdirectory', '');
              element.setAttribute('directory', '');
            }}
            type="file"
            multiple
            accept="image/*,.avif,.bmp,.gif,.jpg,.jpeg,.png,.tif,.tiff,.webp"
            onChange={(event) => addFiles(event.target.files, true)}
            className="hidden"
          />
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => void browseSourceFiles()}
              disabled={browsingSourceFiles}
              className="inline-flex h-9 items-center justify-center gap-1.5 rounded-md border border-white/10 bg-white/[0.03] text-[9px] font-black uppercase tracking-[0.12em] text-zinc-300 hover:border-cyan-300/30 hover:text-cyan-100"
            >
              {browsingSourceFiles ? <Loader2 size={11} className="animate-spin" /> : <Plus size={11} />} Add Images
            </button>
            <button
              type="button"
              onClick={() => folderInputRef.current?.click()}
              className="inline-flex h-9 items-center justify-center gap-1.5 rounded-md border border-white/10 bg-white/[0.03] text-[9px] font-black uppercase tracking-[0.12em] text-zinc-300 hover:border-cyan-300/30 hover:text-cyan-100"
            >
              <FolderOpen size={11} /> Add Folder
            </button>
            <button
              type="button"
              onClick={clearSources}
              disabled={sources.length <= 0 || submitting}
              className="col-span-2 inline-flex h-8 items-center justify-center gap-1.5 rounded-md border border-white/10 bg-white/[0.03] text-[9px] font-black uppercase tracking-[0.12em] text-zinc-500 hover:border-red-300/25 hover:text-red-200 disabled:opacity-30"
            >
              <Trash2 size={11} /> Clear
            </button>
          </div>
          <div className="space-y-2">
            <UmbraQueuePlacementControls
              queueSummary={queueSummary}
              value={placement}
              onChange={setPlacement}
              subject="upscale batch"
            />
            <button
              type="button"
              onClick={() => void runSources(sources, effectivePlacement)}
              disabled={sources.length <= 0 || submitting || !!activeJobId || !comfyConnected}
              className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-md border border-cyan-300/30 bg-cyan-500/[0.1] text-[10px] font-black uppercase tracking-[0.16em] text-cyan-100 transition-colors hover:bg-cyan-500/[0.16] disabled:cursor-not-allowed disabled:border-white/10 disabled:bg-white/[0.03] disabled:text-zinc-600"
            >
              {submitting ? <Loader2 size={13} className="animate-spin" /> : <Upload size={13} />}
              {submitting && stageProgress.total > 0
                ? `Staging ${stageProgress.completed}/${stageProgress.total}`
                : 'Run Upscale Batch'}
            </button>
          </div>
        </div>

        {job ? (
          <div className="mt-4 border-t border-white/10 pt-3">
            <div className="flex items-center gap-2">
              <JobStatusIcon status={job.status} />
              <span className="text-[9px] font-black uppercase tracking-[0.14em] text-zinc-300">Latest Job</span>
              <span className="ml-auto font-mono text-[9px] text-zinc-500">{progressUnits}/{job.total}</span>
            </div>
            <div className="mt-2 h-1 overflow-hidden bg-white/10">
              <div className="h-full bg-cyan-300 transition-[width] duration-200" style={{ width: `${progress * 100}%` }} />
            </div>
            <div className="mt-2 flex items-center justify-between font-mono text-[8px] uppercase text-zinc-600">
              <span>{job.status}</span>
              <span>{job.failed > 0 ? `${job.failed} failed` : job.modelName}</span>
            </div>
            {job.warning ? (
              <div role="status" data-umbra-ui-upscale-warning="" className="mt-3 flex items-start gap-2 rounded-md border border-amber-300/25 bg-amber-500/[0.07] p-2.5 text-amber-100/80">
                <AlertTriangle size={12} className="mt-0.5 shrink-0" />
                <p className="min-w-0 break-words font-mono text-[9px] leading-relaxed">{job.warning}</p>
              </div>
            ) : null}
            {failureMessages.length > 0 ? (
              <div data-umbra-ui-upscale-errors="" className="mt-3 rounded-md border border-red-300/25 bg-red-500/[0.07] p-2.5">
                <div className="flex items-center gap-2">
                  <AlertTriangle size={12} className="text-red-300" />
                  <span className="text-[9px] font-black uppercase tracking-[0.12em] text-red-200">Why it failed</span>
                  <button type="button" onClick={() => void copyFailureDetails()} title="Copy failure details" className="ml-auto inline-flex h-7 w-7 items-center justify-center rounded border border-red-300/15 text-red-200/70 hover:bg-red-500/10 hover:text-red-100"><Copy size={11} /></button>
                </div>
                <div className="mt-2 max-h-36 space-y-2 overflow-y-auto custom-scrollbar">
                  {failureMessages.map((message, index) => <p key={`${index}-${message}`} className="break-words font-mono text-[9px] normal-case leading-relaxed text-red-100/80">{message}</p>)}
                </div>
              </div>
            ) : null}
          </div>
        ) : null}
      </section>

      <UmbraMobileWorkspaceSheet
        active={active && activeTool === 'upscale'}
        title="Upscale Batch"
        subtitle={sources.length > 0
          ? `${sources.length} image${sources.length === 1 ? '' : 's'} staged`
          : job
            ? `${progressUnits}/${job.total} ${job.status}`
            : 'No images staged'}
        badge={sources.length > 0 ? `${sources.length}` : undefined}
        icon={<Layers3 size={14} />}
        thumbnailUrl={sources[0]?.previewUrl}
        tone="amber"
      >
        <main data-umbra-ui-extras-batch="" className="flex min-h-0 min-w-0 flex-col bg-black/20">
        <div className="flex min-h-10 items-center gap-2 border-b border-white/10 px-3">
          <Layers3 size={13} className="text-zinc-500" />
          <span className="text-[10px] font-black uppercase tracking-[0.16em] text-zinc-400">Batch</span>
          <span className="rounded-sm border border-cyan-300/20 bg-cyan-500/[0.05] px-1.5 py-0.5 text-[8px] font-black uppercase tracking-[0.1em] text-cyan-200">Serial</span>
          <span className="ml-auto font-mono text-[9px] text-zinc-600">{sources.length} images</span>
        </div>

        {sources.length > 0 ? (
          <div ref={sourceListRef} className="min-h-0 flex-1 overflow-y-auto p-3 custom-scrollbar">
            <div className="relative w-full" style={{ height: `${rowVirtualizer.getTotalSize()}px` }}>
              {rowVirtualizer.getVirtualItems().map((virtualRow) => {
                const source = sources[virtualRow.index];
                if (!source) return null;
                return (
                  <div
                    key={source.id}
                    ref={rowVirtualizer.measureElement}
                    data-index={virtualRow.index}
                    className="absolute left-0 top-0 w-full pb-1.5"
                    style={{ transform: `translateY(${virtualRow.start}px)` }}
                  >
                    <div className="flex h-[60px] items-center gap-2 border border-white/10 bg-white/[0.025] px-2">
                      <img src={source.previewUrl} alt="" className="h-11 w-14 shrink-0 object-cover bg-black/40" />
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-[9px] font-bold text-zinc-300">{source.name}</div>
                        <div className="mt-1 font-mono text-[8px] uppercase text-zinc-600">{source.file ? 'Local file' : 'Umbra output'}</div>
                      </div>
                      <button
                        type="button"
                        onClick={() => removeSource(source.id)}
                        disabled={submitting}
                        className="inline-flex h-7 w-7 shrink-0 items-center justify-center text-zinc-600 hover:text-red-200 disabled:opacity-30"
                        title="Remove image"
                      >
                        <X size={12} />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        ) : job ? (
          <div className="min-h-0 flex-1 overflow-y-auto p-3 custom-scrollbar">
            <div className="space-y-1.5">
              {job.items.map((item) => (
                <div key={item.id} className="flex min-h-12 items-center gap-2 border border-white/10 bg-white/[0.025] px-2.5">
                  <JobStatusIcon status={item.status} />
                  <div className="min-w-0 flex-1">
                    <div data-i18n-skip="" className="truncate text-[9px] font-bold text-zinc-300">{item.name}</div>
                    <div className={cn('font-mono text-[8px]', item.error ? 'break-words normal-case leading-relaxed text-red-300/80' : 'uppercase text-zinc-600')}>
                      {item.error || item.status}
                    </div>
                  </div>
                  {item.outputs[0]?.fullpath ? (
                    <img
                      src={`/api/fs/thumbnail?${new URLSearchParams({ path: item.outputs[0].fullpath, size: 'small', q: '90', fit: 'cover', lane: 'umbra-ui-extras-result' }).toString()}`}
                      alt=""
                      className="h-9 w-12 shrink-0 object-cover bg-black/40"
                    />
                  ) : null}
                </div>
              ))}
            </div>
          </div>
        ) : (
          <div className="flex min-h-0 flex-1 items-center justify-center text-zinc-700">
            <div className="text-center">
              <ImageUp size={28} className="mx-auto mb-2" />
              <div className="text-[10px] font-black uppercase tracking-[0.16em]">No images staged</div>
            </div>
          </div>
        )}
        </main>
      </UmbraMobileWorkspaceSheet>
      </div>
      </div>
    </div>
  );
}

export default UmbraExtrasWorkspace;
