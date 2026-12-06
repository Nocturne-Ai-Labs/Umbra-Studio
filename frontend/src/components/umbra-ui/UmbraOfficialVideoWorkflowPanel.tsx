'use client';

import { AutoSizePromptTextarea } from '@/components/umbra-ui/AutoSizePromptTextarea';
import { mobileOfficialVideoDraft, mobileOfficialVideoInputError } from '@/lib/mobileOfficialVideo';
import { prepareOfficialVideoResolution } from '@/lib/officialVideoResolution';
import { openUmbraSetup } from '@/lib/openUmbraSetup';
import { isUmbraRemoteClient } from '@/utils/hostOnly';

import React from 'react';
import { useVideoStudioProject } from './useVideoStudioProject';
import { VideoStudioProjectPicker } from './VideoStudioProjectPicker';
import { VideoStudioTimeline } from './VideoStudioTimeline';
import { videoShotInputIssue, projectGenerationDraft, type VideoStudioMedia } from '../../../../shared/umbra-ui/videoStudioProject';
import { Camera, FolderOpen, Save, Undo2, Redo2, Clapperboard, ExternalLink, Loader2, PanelRight, Play, RefreshCw, Upload, Wrench } from 'lucide-react';
import { UmbraSelectControl } from '@/components/ui/UmbraSelectControl';
import { pushAppSettingsToBackend, saveAppSettings } from '@/lib/appSettings';
import { cn } from '@/lib/utils';
import { useStore } from '@/store/useStore';
import { normalizeVideoRoutePolicy } from '../../../../shared/umbra-ui/videoRoutePolicy';
import type { UmbraOfficialVideoQueueOptions } from './useUmbraPowerPrompterBridge';
import { createOfficialVideoEditorDraft, configureOfficialVideoEditor, type OfficialVideoEditorDraft } from '../../../../shared/umbra-ui/officialVideoEditor';
import { UmbraMobileSettingsSection } from './UmbraMobileSettingsSection';
import { UmbraMobileWorkspaceSheet } from './UmbraMobileWorkspaceSheet';
import { useDaSiWaActive } from './UmbraCommunityVideo';
import { UmbraOfficialVideoEditor } from './UmbraOfficialVideoEditor';
import { configureOfficialH3DirectorSettings, hasOfficialH3Continuity } from '../../../../shared/umbra-ui/officialH3Director';
import { configureOfficialLtxDirectorSettings } from '../../../../shared/umbra-ui/officialLtxDirector';
import { readOfficialVideoLoraChoices, serializeOfficialVideoLoraStack, validateOfficialVideoLoraChoices } from '../../../../shared/umbra-ui/officialVideoLora';
import { readOfficialVideoReferenceDimensions } from '@/lib/umbraOfficialVideoMediaHandoff';
import { clearPendingUmbraUiMediaHandoff, normalizeUmbraUiMediaHandoff, UMBRA_UI_MEDIA_HANDOFF_EVENT, UMBRA_UI_MEDIA_HANDOFF_KEY, type UmbraUiMediaHandoff } from '@/lib/umbraUiMediaHandoff';

type OfficialWorkflowId = UmbraOfficialVideoQueueOptions['workflowId'];
interface OfficialWorkflow {
  id: OfficialWorkflowId;
  name: string;
  sourceUrl: string;
  sourceCommit: string;
  sha256: string;
  license: string;
  readiness: { ready: boolean; issues: string[] };
}
interface NativeCapture {
  workflow: Record<string, unknown>;
  promptGraph: Record<string, unknown>;
  sourceSha256: string;
  serializer: 'comfy-native-v1';
}
interface CapturedWorkflow {
  captureId: string;
  workflowId: OfficialWorkflowId;
  prompt: string;
  name: string;
}
interface UmbraOfficialVideoWorkflowPanelProps {
  phoneMode?: boolean;
  active?: boolean;
  queueConnected: boolean;
  comfyConnected: boolean;
  queueOfficialVideo: (options: UmbraOfficialVideoQueueOptions) => Promise<string>;
  preview: React.ReactNode;
  review: React.ReactNode;
  onUseAdapted: () => void;
  onPreviewJob: (id: string | null) => void;
}

const buttonClass = 'inline-flex min-h-9 items-center justify-center gap-2 rounded border border-white/15 px-3 text-[11px] font-bold text-[var(--umbra-text)] hover:bg-white/5 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--umbra-accent)] disabled:cursor-not-allowed disabled:opacity-40';
const labelClass = 'text-[10px] font-black uppercase tracking-[0.12em] text-zinc-400';
const MAX_NATIVE_EXPORT_BYTES = 16 * 1024 * 1024;
const isWorkflowId = (value: unknown): value is OfficialWorkflowId => value === 'h3-26' || value === 'h3-vsa' || value === 'ltx23-50';
const errorText = (error: unknown) => error instanceof Error ? error.message : String(error || 'Official workflow action failed.');
const draftStorageKey = (item: OfficialWorkflow, phoneMode = false) => `umbra.official-video-draft.${item.id}.${item.sha256}${phoneMode ? '.phone' : ''}`;
function restoredDraft(item: OfficialWorkflow, fallback: OfficialVideoEditorDraft, phoneMode = false): OfficialVideoEditorDraft {
  try {
    const saved = window.localStorage.getItem(draftStorageKey(item, phoneMode));
    if (!saved || saved.length > 1024 * 1024) return fallback;
    const draft = JSON.parse(saved) as OfficialVideoEditorDraft;
    if (typeof draft?.prompt !== 'string' || typeof draft.mode !== 'string' || typeof draft.seed !== 'string'
      || ![draft.width, draft.height, draft.durationSeconds, draft.frameRate].every(value => typeof value === 'number' && Number.isFinite(value))
      || !draft.values || typeof draft.values !== 'object' || Array.isArray(draft.values)
      || Object.values(draft.values).some(value => !['string', 'number', 'boolean'].includes(typeof value))
      || !Array.isArray(draft.references) || draft.references.length > 128
      || draft.references.some(reference => !reference || typeof reference.id !== 'string' || typeof reference.filename !== 'string'
        || !['image', 'video', 'audio'].includes(reference.kind) || typeof reference.prompt !== 'string'
        || ![reference.startSeconds, reference.durationSeconds].every(value => typeof value === 'number' && Number.isFinite(value)))) return fallback;
    if (draft.h3) configureOfficialH3DirectorSettings({}, draft.h3, draft);
    if (draft.ltx) configureOfficialLtxDirectorSettings({}, draft.ltx, { durationFrames: Math.round(draft.durationSeconds * draft.frameRate), frameRate: draft.frameRate });
    if (draft.loraStack) serializeOfficialVideoLoraStack(draft.loraStack);
    return { ...fallback, ...draft };
  } catch { return fallback; }
}

export function UmbraOfficialVideoWorkflowPanel({ phoneMode = false, active = true, queueConnected, comfyConnected, queueOfficialVideo, preview, review, onPreviewJob, onUseAdapted }: UmbraOfficialVideoWorkflowPanelProps) {
  const daSiWaActive = useDaSiWaActive();
  const studio = useVideoStudioProject();
  const [settingsHost, setSettingsHost] = React.useState<HTMLDivElement | null>(null);
  const [projectPickerOpen, setProjectPickerOpen] = React.useState(false);
  const [handoffTarget, setHandoffTarget] = React.useState<number | null>(null);
  const activeShot = studio.project?.shots.find(s => s.id === studio.project?.activeShotId);
  React.useEffect(() => { if (activeShot) onPreviewJob(activeShot.lastJobId || null); }, [activeShot?.id, activeShot?.lastJobId, onPreviewJob]);
  const [items, setItems] = React.useState<OfficialWorkflow[]>([]);
  const [selectedId, setSelectedId] = React.useState<OfficialWorkflowId>('h3-26');
  const [loading, setLoading] = React.useState(true);
  const [catalogError, setCatalogError] = React.useState('');
  const [actionError, setActionError] = React.useState('');
  const [setupError, setSetupError] = React.useState('');
  const [status, setStatus] = React.useState('');
  const [busy, setBusy] = React.useState<'opening' | 'capturing' | 'importing' | 'queueing' | ''>('');
  const [policySaving, setPolicySaving] = React.useState(false);
  const [loadedId, setLoadedId] = React.useState<OfficialWorkflowId | null>(null);
  const [captured, setCaptured] = React.useState<CapturedWorkflow | null>(null);
  const [workflowFile, setWorkflowFile] = React.useState<File | null>(null);
  const [apiFile, setApiFile] = React.useState<File | null>(null);
  const [reviewOpen, setReviewOpen] = React.useState(() => window.innerWidth >= 1100);
  const [editors, setEditors] = React.useState<Partial<Record<string, { sourceText: string; source: Record<string, unknown>; draft: OfficialVideoEditorDraft }>>>({});
  const [editorError, setEditorError] = React.useState('');
  const [editorRetry, setEditorRetry] = React.useState(0);
  const [settingsError, setSettingsError] = React.useState('');
  const [settingsLoading, setSettingsLoading] = React.useState(false);
  const [settingsRetry, setSettingsRetry] = React.useState(0);
  const [nodeCatalog, setNodeCatalog] = React.useState<Record<string, unknown>>({});
  const [mediaBusy, setMediaBusy] = React.useState(false);
  const [pendingHandoff, setPendingHandoff] = React.useState<UmbraUiMediaHandoff | null>(null);
  const [handoffBusy, setHandoffBusy] = React.useState(false);
  const [handoffError, setHandoffError] = React.useState('');
  const [handoffRetry, setHandoffRetry] = React.useState(0);
  const latestHandoffRef = React.useRef<UmbraUiMediaHandoff | null>(null);
  const failedHandoffRef = React.useRef('');
  const appliedHandoffAtRef = React.useRef(0);
  const backgroundLoadRef = React.useRef(false);
  const operationRef = React.useRef(false);
  const loadRequestRef = React.useRef('');
  const mountedRef = React.useRef(true);
  const reviewId = React.useId();
  const selected = items.find(item => item.id === selectedId);
  const editorKey = `${selectedId}:${phoneMode ? 'phone' : 'desktop'}`;
  const baseEditor = editors[editorKey];
  const editor = baseEditor && activeShot && activeShot.workflowId === selectedId
    ? { ...baseEditor, draft: activeShot.draft } : baseEditor;
  React.useEffect(() => { if (activeShot) setSelectedId(activeShot.workflowId); }, [activeShot?.id, activeShot?.workflowId]);
  const mobileInputError = phoneMode && editor ? mobileOfficialVideoInputError(editor.draft) : '';

  React.useEffect(() => {
    const receive = (value: unknown) => {
      const handoff = normalizeUmbraUiMediaHandoff(value);
      if (!handoff || handoff.mode !== 'video') return;
      if (handoff.createdAt <= appliedHandoffAtRef.current) return;
      if (latestHandoffRef.current && handoff.createdAt < latestHandoffRef.current.createdAt) return;
      latestHandoffRef.current = handoff;
      failedHandoffRef.current = '';
      setPendingHandoff(current => !current || handoff.createdAt >= current.createdAt ? handoff : current);
      setProjectPickerOpen(true);
      setHandoffTarget(null);
      setHandoffError('');
    };
    const onHandoff = (event: Event) => receive((event as CustomEvent).detail);
    window.addEventListener(UMBRA_UI_MEDIA_HANDOFF_EVENT, onHandoff);
    const target = window as typeof window & { __umbraPendingUmbraUiMediaHandoff?: unknown };
    if (target.__umbraPendingUmbraUiMediaHandoff) receive(target.__umbraPendingUmbraUiMediaHandoff);
    else { try { receive(JSON.parse(window.sessionStorage.getItem(UMBRA_UI_MEDIA_HANDOFF_KEY) || 'null')); } catch { /* best effort */ } }
    return () => window.removeEventListener(UMBRA_UI_MEDIA_HANDOFF_EVENT, onHandoff);
  }, []);

  React.useEffect(() => {
    if (!pendingHandoff || handoffTarget !== pendingHandoff.createdAt || !studio.project || !selected || !editor || busy || policySaving || mediaBusy) return;
    const attempt = `${pendingHandoff.createdAt}:${selectedId}:${handoffRetry}`;
    if (failedHandoffRef.current === attempt) return;
    const abort = new AbortController();
    setHandoffBusy(true);
    setHandoffError('');
    void (async () => {
      const kind = pendingHandoff.videoFrameRole === 'source_video' || pendingHandoff.h3DirectorRole === 'motion_video' ? 'video' : 'image';
      if (phoneMode && kind !== 'image') throw new Error('Mobile supports one image or a text prompt. Use desktop for video references.');
      const response = await fetch('/api/comfy/copy-media', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sourcePath: pendingHandoff.path, kind }), signal: AbortSignal.any([abort.signal, AbortSignal.timeout(30_000)]) });
      const result = await response.json();
      if (abort.signal.aborted || latestHandoffRef.current?.createdAt !== pendingHandoff.createdAt) return;
      if (!response.ok || result.success !== true || typeof result.filename !== 'string') throw new Error(String(result.error || 'The image could not be transferred to video.'));
      const dimensions = await readOfficialVideoReferenceDimensions(result.destPath, kind, abort.signal);
      if (abort.signal.aborted || latestHandoffRef.current?.createdAt !== pendingHandoff.createdAt) return;
      const project = studio.project!;
      const prompt = pendingHandoff.generation?.positivePrompt || '';
      const media: VideoStudioMedia = { id: crypto.randomUUID(), kind, filename: result.filename, name: pendingHandoff.name,
        prompt, startSeconds: 0, durationSeconds: kind === 'image' ? 1 : 2, ...dimensions };
      studio.change({ ...project, media: [...project.media, media] });
      clearPendingUmbraUiMediaHandoff(pendingHandoff);
      appliedHandoffAtRef.current = pendingHandoff.createdAt;
      setPendingHandoff(null);
      setCaptured(null);
      setStatus('Media added to the project tray.'); setHandoffTarget(null);
    })().catch(error => { if (!abort.signal.aborted) { failedHandoffRef.current = attempt; setHandoffError(errorText(error)); } })
      .finally(() => { if (!abort.signal.aborted) setHandoffBusy(false); });
    return () => { abort.abort(); setHandoffBusy(false); };
  }, [pendingHandoff, selected, selectedId, baseEditor, busy, policySaving, mediaBusy, handoffRetry, phoneMode, editorKey, handoffTarget]);

  React.useEffect(() => { setWorkflowFile(null); setApiFile(null); }, [selectedId]);

  React.useEffect(() => {
    if (!selected || baseEditor) return;
    const abort = new AbortController();
    setEditorError('');
    void fetch(`/api/video/official-workflows/${selected.id}/source`, { cache: 'no-store', signal: AbortSignal.any([abort.signal, AbortSignal.timeout(15_000)]) })
      .then(async response => {
        if (!response.ok) throw new Error(`Official source could not be loaded (${response.status}).`);
        const sourceText = await response.text();
        const source = JSON.parse(sourceText) as Record<string, unknown>;
        const initial = createOfficialVideoEditorDraft(selected.id, source);
        const fallback = phoneMode ? mobileOfficialVideoDraft(selected.id, { ...initial, prompt: '' }) : initial;
        const restored = restoredDraft(selected, fallback, phoneMode);
        const draft = phoneMode ? mobileOfficialVideoDraft(selected.id, restored) : restored;
        if (!abort.signal.aborted) setEditors(current => ({ ...current, [editorKey]: { sourceText, source, draft } }));
      }).catch(error => { if (!abort.signal.aborted) setEditorError(errorText(error)); });
    return () => abort.abort();
  }, [selected, baseEditor, phoneMode, editorKey, editorRetry]);

  React.useEffect(() => {
    if (!comfyConnected) { setNodeCatalog({}); setSettingsError(''); setSettingsLoading(false); return; }
    const abort = new AbortController();
    setSettingsLoading(true);
    setSettingsError('');
    let retryTimer: number | undefined;
    let attempts = 0;
    const loadCatalog = async () => {
      try {
        const response = await fetch('/comfy/object_info', { cache: 'no-store', signal: AbortSignal.any([abort.signal, AbortSignal.timeout(15_000)]) });
        if (!response.ok) throw new Error('Installed video settings could not be checked.');
        const catalog = await response.json();
        if (!catalog || typeof catalog !== 'object' || Array.isArray(catalog) || Object.keys(catalog).length === 0) throw new Error('ComfyUI has not supplied its available settings yet.');
        if (!abort.signal.aborted) { setNodeCatalog(catalog); setSettingsError(''); setSettingsLoading(false); }
      } catch (error) {
        if (abort.signal.aborted) return;
        if (++attempts < 10) retryTimer = window.setTimeout(() => void loadCatalog(), 3000);
        else { setSettingsError(errorText(error)); setSettingsLoading(false); }
      }
    };
    void loadCatalog();
    return () => { abort.abort(); window.clearTimeout(retryTimer); };
  }, [comfyConnected, items, settingsRetry]);

  const refresh = React.useCallback(async () => {
    setLoading(true);
    setCatalogError('');
    try {
      const response = await fetch('/api/video/official-workflows', { cache: 'no-store' });
      const payload = await response.json();
      if (!response.ok || payload?.success === false) throw new Error(String(payload?.error || 'Official workflows could not be checked.'));
      const nextItems: OfficialWorkflow[] = (Array.isArray(payload?.items) ? payload.items : [])
        .filter((item: OfficialWorkflow) => isWorkflowId(item?.id) && (!phoneMode || item.id !== 'h3-vsa'))
        .map((item: OfficialWorkflow) => ({ ...item, readiness: { ready: item.readiness?.ready === true, issues: Array.isArray(item.readiness?.issues) ? item.readiness.issues.map(String) : ['Workflow readiness could not be verified.'] } }));
      if (!mountedRef.current) return;
      setItems(nextItems);
      setSelectedId(current => nextItems.some(item => item.id === current) ? current : nextItems[0]?.id || 'h3-26');
    } catch (error) {
      if (mountedRef.current) { setCatalogError(errorText(error)); setItems([]); }
    } finally {
      if (mountedRef.current) setLoading(false);
    }
  }, [phoneMode]);

  React.useEffect(() => {
    mountedRef.current = true;
    void refresh();
    const onLoaded = (event: Event) => {
      const detail = (event as CustomEvent).detail;
      if (detail?.loadRequestId !== loadRequestRef.current) return;
      if (backgroundLoadRef.current) return;
      setBusy('');
      if (detail.ok === true && isWorkflowId(detail.workflowId)) {
        setLoadedId(detail.workflowId);
        setStatus('Opened in ComfyUI. Configure the workflow there, then return to capture it.');
      } else setActionError(String(detail?.error || 'ComfyUI could not load the official workflow.'));
    };
    window.addEventListener('umbra:official-workflow-loaded', onLoaded);
    return () => { mountedRef.current = false; window.removeEventListener('umbra:official-workflow-loaded', onLoaded); };
  }, [refresh]);

  const openComfy = () => useStore.getState().setActiveWorkspace('comfyui');
  const openWorkflow = async () => {
    if (!selected || busy) return;
    setBusy('opening'); setActionError(''); setStatus(''); setCaptured(null);
    try {
      const response = await fetch(`/api/video/official-workflows/${selected.id}/source`, { cache: 'no-store' });
      if (!response.ok) throw new Error(`Official source could not be loaded (${response.status}).`);
      const sourceText = await response.text();
      if (!sourceText.trim()) throw new Error('The official source is empty.');
      if (!mountedRef.current) return;
      const payload = { sourceText, officialWorkflowId: selected.id, workflowId: selected.id, workflowName: selected.name, sourceSha256: selected.sha256, loadRequestId: crypto.randomUUID() };
      loadRequestRef.current = payload.loadRequestId;
      // The persisted handoff is consumed only after this explicit load action.
      window.sessionStorage.setItem('umbra.pendingComfyWorkflowLoad', JSON.stringify(payload));
      openComfy();
      window.dispatchEvent(new CustomEvent('umbra:comfyui-load-workflow', { detail: payload }));
    } catch (error) { setActionError(errorText(error)); setBusy(''); }
  };

  const captureNative = async (item: OfficialWorkflow, saveLastFrame?: boolean): Promise<CapturedWorkflow> => {
      const native = await new Promise<NativeCapture>((resolve, reject) => {
        const timer = window.setTimeout(() => reject(new Error('Native capture timed out. Reload the video engine and retry.')), 21000);
        window.dispatchEvent(new CustomEvent('umbra:official-workflow-serialize', { detail: { workflowId: item.id,
          resolve: (value: NativeCapture) => { window.clearTimeout(timer); resolve(value); },
          reject: (error: unknown) => { window.clearTimeout(timer); reject(new Error(errorText(error))); },
        } }));
      });
      if (!mountedRef.current) throw new Error('The video workspace was closed.');
      if (native.serializer !== 'comfy-native-v1' || native.sourceSha256 !== item.sha256) throw new Error('Native capture does not match this official source. Reload the official workflow in ComfyUI.');
      const response = await fetch(`/api/video/official-workflows/${item.id}/capture`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...native, ...(saveLastFrame !== undefined ? { saveLastFrame } : {}) }),
      });
      const payload = await response.json();
      if (!response.ok || payload?.success === false) throw new Error(String(payload?.error || 'The configured workflow could not be captured.'));
      if (!payload?.captureId || payload.workflowId !== item.id) throw new Error('The capture response did not identify the selected official workflow.');
      return { captureId: String(payload.captureId), workflowId: item.id, prompt: String(payload.prompt || ''), name: String(payload.name || item.name) };
  };
  const captureWorkflow = async () => {
    if (!selected?.readiness.ready || loadedId !== selectedId || busy) return;
    setBusy('capturing'); setActionError(''); setStatus(''); setCaptured(null);
    try {
      const next = await captureNative(selected);
      if (mountedRef.current) { setCaptured(next); setStatus('Configured snapshot captured.'); }
    } catch (error) { if (mountedRef.current) setActionError(errorText(error)); }
    finally { if (mountedRef.current) setBusy(''); }
  };

  const importWorkflow = async () => {
    if (!selected || !workflowFile || !apiFile || busy || policySaving) return;
    setBusy('importing'); setActionError(''); setStatus(''); setCaptured(null);
    try {
      if (workflowFile.size > MAX_NATIVE_EXPORT_BYTES || apiFile.size > MAX_NATIVE_EXPORT_BYTES) throw new Error('Each native JSON export must be 16 MiB or smaller.');
      const [workflowText, apiText] = await Promise.all([workflowFile.text(), apiFile.text()]);
      if (!mountedRef.current) return;
      const response = await fetch(`/api/video/official-workflows/${selected.id}/import`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ workflowText, apiText, sourceSha256: selected.sha256 }),
      });
      const payload = await response.json();
      if (!response.ok || payload?.success === false) throw new Error(String(payload?.error || 'The native exports could not be imported.'));
      if (!payload?.captureId || payload.workflowId !== selected.id) throw new Error('The import response did not identify the selected official workflow.');
      if (mountedRef.current) { setCaptured({ captureId: String(payload.captureId), workflowId: selected.id, prompt: String(payload.prompt || ''), name: String(payload.name || selected.name) }); setStatus('Native exports imported. Review the captured snapshot before queueing.'); }
    } catch (error) { if (mountedRef.current) setActionError(errorText(error)); }
    finally { if (mountedRef.current) setBusy(''); }
  };

  const changePolicy = async (value: string) => {
    if (policySaving || busy) return;
    setPolicySaving(true); setActionError('');
    try {
      const patch = { 'video.routePolicy': normalizeVideoRoutePolicy(value) };
      await pushAppSettingsToBackend(patch);
      useStore.getState().applyAppSettings(saveAppSettings(patch));
      if (value === 'all-routes') onUseAdapted();
    } catch (error) { setActionError(errorText(error)); }
    finally { if (mountedRef.current) setPolicySaving(false); }
  };
  const queueReason = !selected?.readiness.ready ? 'Resolve the workflow readiness issues first.' : !captured ? 'Capture from ComfyUI or import native exports first.' : !queueConnected ? 'Connecting to the shared queue.' : !comfyConnected ? 'ComfyUI is not connected.' : '';
  const queueCapture = async () => {
    if (!captured || queueReason || busy || policySaving) return;
    setBusy('queueing'); setActionError(''); setStatus('');
    try { await queueOfficialVideo({ captureId: captured.captureId, workflowId: captured.workflowId, prompt: captured.prompt }); if (mountedRef.current) setStatus('Captured workflow queued.'); }
    catch (error) { if (mountedRef.current) setActionError(errorText(error)); }
    finally { if (mountedRef.current) setBusy(''); }
  };

  const prepareEditorCapture = async (): Promise<CapturedWorkflow> => {
    if (!selected || !editor) throw new Error('The official video editor is still loading.');
    if (mobileInputError) throw new Error(mobileInputError);
    setBusy('opening');
    const preparedDraft = await prepareOfficialVideoResolution({ ...(studio.project && activeShot ? projectGenerationDraft(studio.project, activeShot) : phoneMode ? mobileOfficialVideoDraft(selected.id, editor.draft) : editor.draft), saveLastFrame: editor.draft.saveLastFrame !== false }, selected.id);
    if (preparedDraft.loraStack?.some(row => row.on && row.lora !== 'None')) {
      let catalog = nodeCatalog;
      if (!readOfficialVideoLoraChoices(catalog)) {
        const response = await fetch('/comfy/object_info/DaSiWa_LTX2LoraLoader', { cache: 'no-store', signal: AbortSignal.timeout(15000) });
        if (!response.ok) throw new Error('Could not check installed LoRAs. Reconnect ComfyUI and retry.');
        catalog = await response.json();
      }
      validateOfficialVideoLoraChoices(preparedDraft.loraStack, catalog);
    }
    if (!mountedRef.current) throw new Error('The video workspace was closed.');
    if (selected.id === 'h3-26' && hasOfficialH3Continuity(preparedDraft.h3)) {
      if (preparedDraft.resolution?.mode === 'workflow') throw new Error('Continuity needs a fixed source canvas. Use Match source settings, or choose Fixed pixels before continuing.');
      const c = preparedDraft.h3!.continuity;
      const response = await fetch('/comfy/df_h3_continuity/preflight', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ session: c.session, source_kind: c.sourceKind,
        source_id: c.sourceKind === 'video' ? c.sourceVideoId : c.sourceId, mode: preparedDraft.mode, width: preparedDraft.width, height: preparedDraft.height,
        frame_rate: preparedDraft.frameRate, duration: preparedDraft.durationSeconds, overlap_frames: c.overlapFrames }) });
      const result = await response.json();
      if (!response.ok || !result.ok) throw new Error(Array.isArray(result.issues) ? result.issues.join(' ') : result.error || 'Continuity source check failed.');
    }
    if (selected.id === 'h3-26' && preparedDraft.mode === 'REF2VA' && (!hasOfficialH3Continuity(preparedDraft.h3) || preparedDraft.h3?.continuity.useReferences) && preparedDraft.h3?.refMods.some(row => row.enabled && row.name && row.strength > 0)) {
      const response = await fetch('/comfy/dasiwa/refmods'); const library = await response.json();
      if (!response.ok || !Array.isArray(library)) throw new Error('Could not verify RefMods. Update DaSiWa nodes and refresh.');
      for (const row of preparedDraft.h3.refMods) if (row.enabled && row.strength > 0 && !library.some(item => item.name === row.name)) throw new Error(`RefMod '${row.name}' is unavailable. Select an installed RefMod or disable its slot.`);
    }
    const configuredWorkflow = configureOfficialVideoEditor(editor.source, selected.id, preparedDraft);
    const payload = { sourceText: editor.sourceText, configuredWorkflow, background: true, officialWorkflowId: selected.id,
      workflowId: selected.id, workflowName: selected.name, sourceSha256: selected.sha256, loadRequestId: crypto.randomUUID() };
    loadRequestRef.current = payload.loadRequestId;
    backgroundLoadRef.current = true;
    setBusy('opening');
    try {
      await new Promise<void>((resolve, reject) => {
        const cleanup = () => { window.clearTimeout(timer); window.removeEventListener('umbra:official-workflow-loaded', onLoaded); };
        const onLoaded = (event: Event) => {
          const detail = (event as CustomEvent).detail;
          if (detail?.loadRequestId !== payload.loadRequestId) return;
          cleanup();
          if (detail.ok === true) resolve(); else reject(new Error(String(detail.error || 'The native video engine could not prepare this workflow.')));
        };
        const timer = window.setTimeout(() => { cleanup(); reject(new Error('The native video engine did not become ready. Restart managed ComfyUI and retry.')); }, 45000);
        window.addEventListener('umbra:official-workflow-loaded', onLoaded);
        try {
          window.sessionStorage.setItem('umbra.pendingComfyWorkflowLoad', JSON.stringify(payload));
          window.dispatchEvent(new CustomEvent('umbra:comfyui-load-workflow', { detail: payload }));
        } catch (error) { cleanup(); reject(error); }
      });
      if (!mountedRef.current) throw new Error('The video workspace was closed.');
      setLoadedId(selected.id); setBusy('capturing');
      return await captureNative(selected, preparedDraft.saveLastFrame);
    } finally { backgroundLoadRef.current = false; }
  };
  const generateFromEditor = async (queue = true) => {
    if (!selected?.readiness.ready || !editor || mobileInputError || !comfyConnected || busy || policySaving || mediaBusy || handoffBusy || pendingHandoff || operationRef.current || (queue && !queueConnected)) return;
    operationRef.current = true;
    setCaptured(null); setActionError(''); setStatus('');
    try {
      await studio.save();
      const next = await prepareEditorCapture();
      if (!mountedRef.current) return;
      setCaptured(next);
      if (queue) {
        setBusy('queueing');
        if (studio.project) {
          const registered = await fetch('/api/video/projects/' + studio.project.id + '/captures', {
            method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ captureId: next.captureId }),
          });
          if (!registered.ok) throw new Error('Could not attach this generation to the project. Please retry.');
        }
        const jobId = await queueOfficialVideo({ captureId: next.captureId, workflowId: next.workflowId, prompt: studio.project && activeShot ? projectGenerationDraft(studio.project, activeShot).prompt : editor.draft.prompt || next.prompt });
        if (studio.project && activeShot) studio.change({ ...studio.project, shots: studio.project.shots.map(s => s.id === activeShot.id ? { ...s, lastJobId: jobId } : s) });
      }
      if (mountedRef.current) setStatus(queue ? 'Video queued.' : 'Native configuration verified.');
    } catch (error) { if (mountedRef.current) setActionError(errorText(error)); }
    finally { operationRef.current = false; if (mountedRef.current) setBusy(''); }
  };

  const shotInputError = activeShot ? videoShotInputIssue(activeShot) : '';
  const generateButton = <button type="button" aria-label={activeShot ? "Generate selected shot" : "Generate video"} title={shotInputError || mobileInputError || undefined} className={cn(buttonClass, 'border-[var(--umbra-accent)]', phoneMode && 'min-h-12 bg-[color-mix(in_srgb,var(--umbra-accent)_18%,var(--umbra-panel))] px-4 text-xs')} disabled={!!shotInputError || !!mobileInputError || !selected?.readiness.ready || !editor || !comfyConnected || !queueConnected || !!busy || mediaBusy || handoffBusy || !!pendingHandoff || policySaving} onClick={() => void generateFromEditor()}>{busy ? <Loader2 size={16} className="animate-spin" /> : <Play size={16} />}{phoneMode ? (busy ? 'Working…' : 'Generate') : activeShot ? 'Generate shot' : 'Generate video'}</button>;
  const verifyButton = <button type="button" className={buttonClass} disabled={!selected?.readiness.ready || !editor || !comfyConnected || !!busy || mediaBusy || handoffBusy || !!pendingHandoff || policySaving} onClick={() => void generateFromEditor(false)}><Camera size={14} />Verify video configuration</button>;
  const settingsStatus = <>
    {settingsLoading ? <p role="status" className="flex items-center gap-2 py-3 text-xs text-zinc-400"><Loader2 size={14} className="animate-spin" />Loading available settings from ComfyUI…</p> : null}
    {settingsError ? <div role="alert" className="space-y-2 py-3 text-xs text-amber-200"><p>{settingsError}</p><button type="button" className={buttonClass} disabled={settingsLoading || !comfyConnected} onClick={() => setSettingsRetry(value => value + 1)}>Retry loading settings</button></div> : null}
    {!comfyConnected ? <p role="status" className="py-3 text-xs text-zinc-400">Connect ComfyUI to load model choices and additional settings. They appear automatically.</p> : !settingsLoading && selected?.readiness.issues.some(issue => issue.startsWith('Missing installed node:')) ? <p role="status" className="py-3 text-xs text-amber-200">Some settings need missing ComfyUI nodes. Install the workflow requirements through Umbra Setup, then check readiness.</p> : null}
  </>;
  const routingControl = <UmbraSelectControl value="dasiwa-only" disabled={policySaving || !!busy} onChange={event => void changePolicy(event.target.value)} aria-label="Video routing policy" controlSize="sm" className="min-w-40 rounded border border-white/15 bg-black/20 px-2 text-[11px]">
          <option value="dasiwa-only">DaSiWa only</option><option value="all-routes">All video routes</option>
        </UmbraSelectControl>;
  const remoteClient = isUmbraRemoteClient();
  const openSetup = async (tab: 'tools' | 'models') => {
    setSetupError('');
    try { await openUmbraSetup(tab); }
    catch (error) { setSetupError(errorText(error)); }
  };
  const workflowControls = <UmbraMobileSettingsSection enabled={phoneMode} title="Workflow & setup" summary={`${loading ? 'Checking…' : catalogError ? 'Check failed' : selected?.readiness.ready ? 'Ready' : 'Setup required'} · ${selected?.name || 'Choose a workflow'}`}>
          <div className="flex items-center justify-between gap-2"><h3 className={labelClass}>Official workflows</h3><button type="button" className={buttonClass} disabled={loading || !!busy} onClick={() => void refresh()} aria-label="Refresh official workflow readiness"><RefreshCw size={13} />Check readiness</button></div>
          {loading ? <p role="status" className="flex items-center gap-2 py-3 text-xs text-zinc-400"><Loader2 size={15} className="animate-spin" />Checking official workflows…</p> : null}
          {catalogError ? <p role="alert" className="break-words text-xs text-red-300">{catalogError}</p> : null}
          {!loading && !catalogError && items.length === 0 ? <p role="status" className="py-3 text-xs text-zinc-400">No official workflows are available. Check readiness to retry.</p> : null}
          <div className="grid min-w-0 gap-2 md:grid-cols-2" role="group" aria-label="Official video workflow">
            {items.map(item => <button key={item.id} type="button" aria-pressed={selectedId === item.id} disabled={!!busy || mediaBusy} onClick={() => void (async () => {
              if (studio.project && activeShot) {
                setBusy('opening');
                try {
                  const response = await fetch('/api/video/official-workflows/' + item.id + '/source');
                  if (!response.ok) throw new Error('Could not load workflow settings.');
                  const sourceText = await response.text(), source = JSON.parse(sourceText);
                  const draft = createOfficialVideoEditorDraft(item.id, source);
                  draft.prompt = activeShot.draft.prompt;
                  if (draft.h3) draft.h3.continuity = { ...draft.h3.continuity, session: studio.project.id, capture: true, sourceId: '', sourceVideoId: '', nextPrompt: '' };
                  setEditors(current => ({ ...current, [item.id + ':' + (phoneMode ? 'phone' : 'desktop')]: { sourceText, source, draft } }));
                  studio.change({ ...studio.project, shots: studio.project.shots.map(s => s.id === activeShot.id ? { ...s, workflowId: item.id, draft } : s) });
                } catch (cause) { setActionError(errorText(cause)); return; }
                finally { setBusy(''); }
              }
              setSelectedId(item.id); setCaptured(null); setActionError(''); setStatus('');
            })()} className={cn('min-w-0 rounded border p-3 text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--umbra-accent)] disabled:opacity-50', selectedId === item.id ? 'border-[var(--umbra-accent)] bg-[color-mix(in_srgb,var(--umbra-accent)_8%,transparent)]' : 'border-white/10 bg-black/15 hover:bg-white/5')}>
              <span data-i18n-skip="" className="block break-words text-xs font-bold">{item.name}</span><span className="mt-1 block text-[10px] text-zinc-400">{item.id === 'h3-vsa' ? 'Requires Turbo LoRA + Sparse Attention / CUDA' : item.id === 'h3-26' ? 'C-MMH3-35' : 'C-LTX23-51'} · {item.readiness.ready ? 'Ready' : 'Setup required'}</span>
            </button>)}
          </div>
          {selected ? <section className="space-y-3 border-b border-white/10 pb-3" aria-label="Selected official workflow">
            <div className="flex flex-wrap items-center gap-2 text-[10px] text-zinc-400"><span>{selected.license}</span>{selected.id === 'h3-vsa' ? <span>Umbra experimental adaptation / Kablex VSA: Apache-2.0 / CUDA sol_attn required</span> : null}<span title={selected.sourceCommit}>Revision {selected.sourceCommit.slice(0, 10)}</span><span title={selected.sha256}>SHA-256 {selected.sha256.slice(0, 12)}</span><a href={selected.sourceUrl} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-8 items-center gap-1 text-[var(--umbra-accent)] hover:underline">Upstream source<ExternalLink size={12} /></a></div>
            {!selected.readiness.ready ? <div role="status" data-official-readiness-blocked="" className="space-y-1 text-xs text-amber-200"><h4 className={labelClass}>Setup required</h4>{selected.readiness.issues.map((issue, index) => <p key={`${index}:${issue}`} className="break-words">{issue}</p>)}</div> : null}
            <div className="space-y-2 text-xs text-zinc-400">
              <p>{remoteClient ? 'Open Umbra Setup on the host PC.' : 'Open Umbra Setup to install or update this workflow’s requirements.'} Use <strong>Advanced → Tools</strong> for the {selected.id === 'h3-vsa' ? 'Official DaSiWa H3 and Turbo + Sparse Attention bundles' : 'selected DaSiWa bundle'} and <strong>Advanced → Models</strong> for {selected.id === 'ltx23-50' ? 'LTX-2.3 Video support files' : selected.id === 'h3-vsa' ? 'MiniMax H3 Reference Video and Turbo + Sparse Attention weights' : 'MiniMax H3 Video'}. Restart ComfyUI after updating nodes, then select Check readiness.</p>
              {selected.id === 'h3-26' ? <p>For optional Hi-Res Regenerate, place a native H3 refiner LoRA in <code>ComfyUI/models/loras</code> and select it under Mid-generation → Upscaling.</p> : null}
              {selected.id !== 'ltx23-50' ? <p>For local text-only prompting, select <strong>DaSiWa H3 Prompt Forge Model (Optional)</strong> in Models.</p> : null}
              {!remoteClient ? <div className="flex flex-wrap gap-2">
                <button type="button" className={buttonClass} onClick={() => void openSetup('tools')}><Wrench size={13} />Open Setup Tools</button>
                <button type="button" className={buttonClass} onClick={() => void openSetup('models')}>Open Setup Models</button>
              </div> : null}
              {!remoteClient && setupError ? <p role="alert" className="break-words text-amber-200">{setupError}</p> : null}
            </div>
            {!comfyConnected ? <p className="text-xs text-zinc-400">ComfyUI is not connected. Open its workspace to use the managed controls.</p> : null}
          </section> : null}
  </UmbraMobileSettingsSection>;

  return (
    <section data-umbra-official-video="" data-phone={phoneMode ? '' : undefined} className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-[var(--umbra-panel-bg)] text-[var(--umbra-text)]">
      <header className="flex shrink-0 flex-wrap items-center gap-2 border-b border-white/10 px-3 py-2">
        <Clapperboard size={16} className="text-[var(--umbra-accent)]" /><h2 className={labelClass}>Video Studio</h2>
        <div ref={setSettingsHost} className="flex min-w-0 items-center gap-2" />
        <button title="Create a new video project or open an existing one" className={buttonClass} disabled={!!busy || mediaBusy || handoffBusy || !studio.ready} onClick={() => { void studio.refresh().catch(e => setActionError(errorText(e))); setProjectPickerOpen(true); }}><FolderOpen size={14} />{studio.project?.name || 'Create or open project'}</button><span className="flex-1" />
        {studio.project ? <>
          <button className={buttonClass} aria-label="Save video project" title={studio.error ? studio.error : studio.dirty ? "Changes save automatically" : "All project changes saved"} disabled={studio.saving || (!studio.dirty && !studio.error)} onClick={() => void studio.save().catch(() => {})}><Save size={14} />{studio.saving ? 'Saving…' : studio.error ? 'Retry save' : studio.dirty ? 'Save changes' : 'Saved'}</button>
          <button className={buttonClass} aria-label="Undo project edit" disabled={!studio.canUndo || !!busy || mediaBusy} onClick={studio.undo}><Undo2 size={14} /></button>
          <button className={buttonClass} aria-label="Redo project edit" disabled={!studio.canRedo || !!busy || mediaBusy} onClick={studio.redo}><Redo2 size={14} /></button>
        </> : null}
        {!phoneMode ? routingControl : null}
        {!phoneMode ? <button type="button" className={buttonClass} aria-expanded={reviewOpen} aria-controls={reviewId} onClick={() => setReviewOpen(!reviewOpen)}><PanelRight size={13} />Queue / Results</button> : null}
      </header>
      <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto custom-scrollbar xl:flex-row xl:overflow-hidden">
        <main className="min-h-0 min-w-0 flex-1 space-y-3 overflow-y-auto p-3 custom-scrollbar">
          {!phoneMode ? <details className="border-b border-white/10 pb-2"><summary className="cursor-pointer text-xs text-zinc-400">Workflow & setup · {selected?.name}</summary>{workflowControls}</details> : !editor ? workflowControls : null}
          {studio.error ? <p role="alert" className="text-sm text-red-300">{studio.error}<button className={buttonClass} onClick={() => void studio.save().catch(() => {})}>Retry save</button></p> : null}
          {!studio.project && editor && studio.ready ? <button className={buttonClass} onClick={() => setProjectPickerOpen(true)}><FolderOpen size={16} />Create or open a video project</button> : null}
          {studio.project ? <UmbraMobileSettingsSection enabled={phoneMode} title="Project media & timeline"><VideoStudioTimeline project={studio.project} onChange={studio.change} disabled={!!busy || mediaBusy || handoffBusy} comfyConnected={comfyConnected} onBusy={setMediaBusy} /></UmbraMobileSettingsSection> : null}
          {selected && !editor && !editorError ? <p role="status" className="flex items-center gap-2 text-xs text-zinc-400"><Loader2 size={14} className="animate-spin" />Loading video controls…</p> : null}
          {editorError && !editor ? <div role="alert" className="space-y-2 text-xs text-red-300"><p>{editorError}</p><button type="button" className={buttonClass} onClick={() => setEditorRetry(value => value + 1)}>Retry loading controls</button></div> : null}
          {handoffBusy ? <p role="status" className="text-xs text-zinc-400">Loading media into video generation…</p> : null}
          {handoffError ? <div role="alert" className="space-y-2 text-xs text-red-300"><p>{handoffError}</p><button type="button" className={buttonClass} disabled={handoffBusy || !!busy || mediaBusy} onClick={() => setHandoffRetry(current => current + 1)}>Retry media transfer</button>{phoneMode ? <button type="button" className={buttonClass} onClick={() => { if (pendingHandoff) { clearPendingUmbraUiMediaHandoff(pendingHandoff); appliedHandoffAtRef.current = pendingHandoff.createdAt; } setPendingHandoff(null); setHandoffError(''); }}>Dismiss transfer</button> : null}</div> : null}
          {editor ? <UmbraOfficialVideoEditor settingsHost={settingsHost} key={editorKey + (activeShot?.id || '')} projectMode={!!studio.project} projectPrompt={studio.project ? <label className="block min-w-0 space-y-2 py-4 text-[11px] text-zinc-400">Overall prompt · applies to every shot<AutoSizePromptTextarea placeholder="Shared style, setting or instructions for the whole project (optional)" aria-label="Project overall prompt" value={studio.project.overallPrompt} disabled={!!busy || mediaBusy || handoffBusy} onChange={event => studio.project && studio.change({ ...studio.project, overallPrompt: event.target.value })} className="min-h-28 w-full rounded border border-white/15 bg-black/25 p-2 text-xs text-[var(--umbra-text)]" /></label> : undefined} phoneMode={phoneMode} workflowControls={workflowControls} settingsStatus={settingsStatus} workflowId={selectedId} source={editor.source} draft={editor.draft} catalog={nodeCatalog} disabled={!!busy || mediaBusy || handoffBusy} comfyConnected={comfyConnected} preview={preview} onMediaBusyChange={setMediaBusy}
            onChange={updated => {
              const draft = phoneMode && !studio.project ? mobileOfficialVideoDraft(selectedId, updated) : updated;
              if (studio.project && activeShot) studio.change({ ...studio.project, shots: studio.project.shots.map(s => s.id === activeShot.id ? { ...s, draft } : s) });
              else setEditors(current => ({ ...current, [editorKey]: { ...editor, draft } }));
              if (selected) { try { window.localStorage.setItem(draftStorageKey(selected, phoneMode), JSON.stringify(draft)); } catch { /* In-memory editing works when storage is unavailable. */ } }
              setCaptured(null); setStatus(''); setActionError('');
            }} /> : !phoneMode ? <div className="min-h-44">{preview}</div> : null}
          {phoneMode ? <UmbraMobileSettingsSection enabled title="Queue & results"><div className="min-h-72">{review}</div></UmbraMobileSettingsSection> : null}
          {!phoneMode ? <details className="border-t border-white/10 py-3">
          <summary className="cursor-pointer text-[11px] text-zinc-400">Advanced workflow tools</summary>
          <p className="pt-3 text-xs text-zinc-400">Generate prepares your settings automatically. Capture is only for a workflow you edited in ComfyUI.</p>
          <div className="flex flex-wrap gap-2 py-3">{verifyButton}<button type="button" className={buttonClass} disabled={!!busy || !comfyConnected} onClick={() => void openWorkflow()}><ExternalLink size={13} />Load official workflow in ComfyUI</button><button type="button" className={buttonClass} onClick={openComfy}>Open ComfyUI</button><button type="button" className={buttonClass} disabled={!!busy || !selected?.readiness.ready || loadedId !== selectedId || !comfyConnected} onClick={() => void captureWorkflow()}><Camera size={13} />Capture from ComfyUI</button></div>
          {selected ? <section key={selected.id} className="space-y-2 py-3" aria-label="Import native ComfyUI exports">
            <h3 className={labelClass}>Import native exports</h3>
            <p className="text-[11px] text-zinc-400">Choose Workflow JSON and API JSON exported from the same configured workflow in ComfyUI. Maximum 16 MiB per file.</p>
            <div className="grid min-w-0 gap-3 md:grid-cols-2">
              <label className="min-w-0 space-y-1"><span className={labelClass}>Workflow JSON</span><input type="file" accept=".json,application/json" disabled={!!busy || policySaving} onChange={event => { setWorkflowFile(event.target.files?.[0] || null); setActionError(''); }} className="block min-w-0 w-full max-w-full rounded border border-white/15 bg-black/20 p-2 text-[11px] text-zinc-300 file:mr-2 file:rounded file:border-0 file:bg-white/10 file:px-2 file:py-1 file:text-[11px] file:text-zinc-200 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--umbra-accent)] disabled:opacity-40" /></label>
              <label className="min-w-0 space-y-1"><span className={labelClass}>API JSON</span><input type="file" accept=".json,application/json" disabled={!!busy || policySaving} onChange={event => { setApiFile(event.target.files?.[0] || null); setActionError(''); }} className="block min-w-0 w-full max-w-full rounded border border-white/15 bg-black/20 p-2 text-[11px] text-zinc-300 file:mr-2 file:rounded file:border-0 file:bg-white/10 file:px-2 file:py-1 file:text-[11px] file:text-zinc-200 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--umbra-accent)] disabled:opacity-40" /></label>
            </div>
            <button type="button" className={buttonClass} disabled={!!busy || policySaving || !workflowFile || !apiFile} onClick={() => void importWorkflow()}><Upload size={13} />Import native exports</button>
          </section> : null}
          {captured ? <button type="button" className={buttonClass} disabled={!!queueReason || !!busy || policySaving} onClick={() => void queueCapture()}><Play size={14} />Queue captured workflow</button> : null}
          </details> : null}
          {busy ? <p role="status" className="flex items-center gap-2 text-xs text-zinc-400"><Loader2 size={14} className="animate-spin" />{busy === 'opening' ? 'Opening official workflow…' : busy === 'capturing' ? 'Capturing native configuration…' : busy === 'importing' ? 'Importing native exports…' : 'Waiting for queue acknowledgement…'}</p> : null}
          {actionError ? <p role="alert" className="break-words text-xs text-red-300">{actionError}</p> : null}
          {status ? <p role="status" className="text-xs text-zinc-400">{status}</p> : null}
        </main>
        {!phoneMode ? <aside id={reviewId} hidden={!reviewOpen} aria-label="Video queue and results" className="min-h-72 min-w-0 shrink-0 border-t border-white/10 xl:w-80 xl:border-l xl:border-t-0">{review}</aside> : null}
      </div>
      <footer hidden={phoneMode} className="flex shrink-0 flex-wrap items-center gap-2 border-t border-white/10 bg-black/20 p-3">
        {generateButton}
        {activeShot ? <span className="text-xs text-zinc-400">{activeShot.name} · {activeShot.draft.durationSeconds.toFixed(2)}s</span> : null}
        {!comfyConnected ? <p className="text-[11px] text-zinc-500">ComfyUI is not connected.</p> : null}
      </footer>
      {projectPickerOpen && editor ? <VideoStudioProjectPicker currentProjectId={studio.project?.id} projects={studio.projects} transferring={!!pendingHandoff}
        onOpen={async id => { await studio.open(id); setProjectPickerOpen(false); if (pendingHandoff) setHandoffTarget(pendingHandoff.createdAt); }}
        onCreate={async name => { await studio.create(name, selectedId, editor.draft); setProjectPickerOpen(false); if (pendingHandoff) setHandoffTarget(pendingHandoff.createdAt); }}
        onClose={() => { setProjectPickerOpen(false); if (pendingHandoff) { clearPendingUmbraUiMediaHandoff(pendingHandoff); appliedHandoffAtRef.current = pendingHandoff.createdAt; setPendingHandoff(null); } }} /> : null}
      {phoneMode ? <UmbraMobileWorkspaceSheet active={active && daSiWaActive} kind="video" title="Video preview" subtitle={selected?.name} icon={<Clapperboard size={16} />} tone="fuchsia" dockAction={generateButton}>
        <div data-umbra-mobile-video-preview="" className="flex min-h-0 flex-1 flex-col">
          <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">{preview}</div>
          <div className="flex shrink-0 items-center justify-end gap-2 border-t border-white/10 p-2">{generateButton}</div>
        </div>
      </UmbraMobileWorkspaceSheet> : null}
    </section>
  );
}
