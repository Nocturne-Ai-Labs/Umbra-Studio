import {
  DEFAULT_POWER_PROMPTER_GENERATION_CONTROLS as sharedGenerationDefaults,
  DEFAULT_POWER_PROMPTER_SETTINGS as sharedPrompterDefaults,
} from './shared/power-prompter/powerPrompter';
import { PowerPrompterWildcardFiles } from './backend/PowerPrompterWildcardFiles';
import { PowerPrompterCatalog } from './backend/PowerPrompterCatalog';
import { getDanbooruTagClassifierDefinition } from './shared/danbooru/tagClassifiers';
import {
  captionSnapshots, flatDatasetSidecars,
  recoverLegacyDatasetCaption, saveCaptionBatch, type CaptionWrite,
} from './backend/native/CaptionRules';
import { createCaptionJobs } from './backend/DatasetTaggingProgress';
import { FizgigService } from './backend/FizgigService';
import {
  buildPowerPrompterMetadataSegments, captureOutputTagEvent, planOutputPublication, planOutputTags,
} from './backend/native/OutputMetadata';
import { stampGeneratedImageMetadata } from './backend/GeneratedImageMetadata';
import { applyImagePipelineSettings } from './shared/umbra-ui/imagePipelineSettings';
import {
  cardDocumentPlan, cardSlotSlug, prompterSettings, generationValues, videoValues, isProbablyNullFilledPPCard, normalizeDetailerStages,
  normalizeImagePipelineSettings, normalizeLoraStack, splitLegacyPromptSegments,
} from './backend/native/PrompterControls';
import { applyMossSamplingSettings, assertMossSamplingAvailable } from './shared/umbra-ui/mossSampling';
import { applyMossPromptEnhancer, assertMossPromptEnhancerAvailable } from './shared/umbra-ui/mossPromptEnhancer';
import { assertDetailerRuntimeAvailable } from './shared/umbra-ui/detailerReadiness';
import { syncUmbraMossCustomNode } from './backend/MossCustomNodeSync';
import { syncUmbraWindowsAcceptNode } from './backend/ComfyWindowsAcceptSync';
import { parseFlux3LayoutRegions } from './shared/umbra-ui/flux3Edit';
import { compileMossLayoutPrompt } from './shared/umbra-ui/mossLayout';
import { MangaStudioFiles } from './backend/MangaStudioFiles';
import { resolveHostNodeRuntimeAsync, type HostNodeRuntime } from './shared/hostNodeRuntime';
import { managedPythonPatch } from './setup/ComfyPythonRuntime';
import { createToolOperationAdmission, type ToolOperationClaim } from './backend/ToolOperationAdmission';
import { applyComfyFrontendCompatibilityPatches } from './backend/ComfyCompatibility';
import { createSetupLaunchService } from './backend/SetupLaunchService';
import { comfyPythonUpgradePending, toolPythonUpgradePending, readToolMaintenance } from './shared/toolMaintenanceLock';
import { latestToolJobs, runToolJob, type ToolActionJob } from './backend/ToolActionJobs';
import { toolBackend, toolMaintenance, toolSetup } from './backend/native/ToolActions';
import { createActionRelay } from './shared/backendActionRelay';
import { createCaptionRuntime, type WaifuTaggerRunOptions, type NaturalCaptionRunOptions } from './backend/native/CaptionRuntime';
import { taggerModelAllowed } from './backend/native/MetadataCaption';
import { createDatasetAutoTagRoutes } from './backend/routes/DatasetAutoTag';
import { createMetadataCaptionHandler } from './backend/native/MetadataCaptionRoutes';
import { addMainActionDelegation, isReturnedMainAction } from './shared/backendActionOwnership';
import { createActionLogger } from './shared/backendActionLogger';
import { normalizeVideoRoutePolicy, videoGraphPolicyIssue, type UmbraVideoRoutePolicy } from './shared/umbra-ui/videoRoutePolicy';
import { assertVideoGenerationPolicy, firstVideoPolicyIssue, queueVideoPolicyHolds, videoGenerationPolicyIssue } from './backend/native/VideoHold';
import { selectedQueueCapture } from './backend/native/OfficialQueue';
import { OfficialVideoWorkflowService, officialCaptureMetadata } from './backend/OfficialVideoWorkflowService';
import { isLastFrameVideoOutput, saveUmbraVideoLastFrame } from './backend/UmbraVideoLastFrame';
import { normalizeOfficialVideoWorkflowSelection, type OfficialVideoWorkflowSelection } from './shared/umbra-ui/officialVideoWorkflow';
import { officialCatalogRoute } from './backend/native/OfficialCatalog';
import { MINIMAX_H3_DEFAULT_VIDEO_VAE } from './shared/umbra-ui/minimaxH3Defaults';
import { planH3Director } from './backend/native/H3Director';
import {
  miniMaxH3DirectorMode, normalizeMiniMaxH3Director, normalizeMiniMaxH3Guides, normalizeMiniMaxH3Turbo,
  normalizeUmbraLtxExtendedControls, normalizeUmbraLtxExtendedSequenceMetadata, planLtxStoryboard,
} from './backend/native/VideoTimeline';
/**
 * Umbra backend entrypoint.
 *
 * This file now focuses on orchestration and route composition.
 * Pure helper domains are being extracted into backend modules to
 * reduce runtime confusion and make the packaged app easier to maintain.
 */

import { applyMiniMaxH3Acceleration, assertMiniMaxH3Installed, type MiniMaxH3AccelerationControls } from './backend/MiniMaxH3Workflow';
import { inspectManagedVideoModels } from './backend/VideoSetupReadiness';
import { createToolUpdates, toolVersionRequest } from './backend/native/ToolVersions';
import { catalogGitReader, comfyVersionSource, toolVersionTransport } from './backend/ToolVersionTransport';
import { applyAnima38TextEncoderControls, assertAnima38TextEncoderRetentionAvailable } from './backend/AnimaTextEncoderDevice';
import { extractPPApiPromptGraph, workflowMetadata, workflowCapture, workflowAssembly, workflowValidation } from './backend/native/WorkflowAssembly';
import { syncUmbraAnimaCustomNode } from './backend/AnimaCustomNodeSync';
import { applyModelLoras, resolveModelLoras } from './backend/native/ModelLoras';
import { applyIrisPipelineControls, normalizeIrisSamplingControls } from './backend/IrisPipelineControls';
import { ANIMA38_TEXT_ENCODER_DEVICE_RESOURCE, normalizeAnima38TextEncoderDevice } from './shared/umbra-ui/animaTextEncoderDevice';
import { applyUmbraUiVideoLoraStack, assertUmbraUiVideoLoraStackInstalled, resolveUmbraUiVideoLoraNames } from './backend/UmbraUiVideoLoraStack';
import { bindPPGenerationToWorkflowVideo } from './backend/UmbraUiVideoGenerationBinding';
import { createStudioCatalog } from './backend/StudioCatalogService';
import { isLongshotSubmission } from './shared/umbra-ui/longshotStudio';
import { FrameForgeService } from './backend/FrameForgeService';
import { join, basename, extname, relative, dirname, resolve, isAbsolute } from 'path';
import { configureGeneratedMediaActivity, recordGeneratedMediaOutputs } from './backend/GeneratedMediaActivity';
import { userConfigService } from './backend/UserConfigService';
import { createLegacyDatasetRoutes } from './backend/routes/DatasetLegacy';
import { datasetSelection } from './backend/native/DatasetSelection';
import { captionMediaIdentity, readCaptionRecord } from './backend/DatasetCaptionSources';
import { existsSync, mkdirSync, writeFileSync, openSync, closeSync, renameSync, rmSync, type BigIntStats } from 'fs';
import * as fs from 'fs/promises';
import { applyAnimaArtistTokenTransform } from './backend/native/CollectionCsv';
import * as os from 'os';
import { cancelComfyJobById, controlUmbraControllerJob } from './backend/UmbraQueueJobControl';
import { exec, spawn } from 'child_process';
import { positivePids, probeOutput } from './backend/ProcessProbe';
import { createHash, randomBytes, timingSafeEqual } from 'crypto';
import { RemoteFile } from './backend/RemoteFile';
import { RemoteLogin, deriveRemotePassword } from './backend/RemoteLogin';
import { gzip } from 'zlib';
import { promisify } from 'util';
import { AsyncLocalStorage } from 'async_hooks';
import { hostSelection, mediaSourceExtensions } from './backend/native/HostSelection';
import { createConnection, isIP } from 'net';
import { lookup as lookupHostname } from 'node:dns/promises';
import { ServerWebSocket } from 'bun';
import { QueueUploadReceiver, queueBatchOutcomes } from './backend/QueueUploadReceiver';
import { classifyUmbraMediaMetadata, classifyUmbraPrompt } from './shared/nsfwPrivacyClassifier';
import { serveStudioMedia, type StudioMediaRoute } from './backend/native/StudioMedia';
import { getH3ContinuitySession, H3ContinuitySessionError, isH3ContinuityId } from './backend/H3ContinuitySessionService';
import { probeVideoMetadata } from './backend/VideoMetadataProbe';
import { isGalleryMediaReadPath } from './shared/galleryMediaPath';
import { transferGalleryMediaSidecars } from './backend/GalleryTransferSidecars';
import type {
  PowerPrompterCardNode as SharedCardNode, PowerPrompterCardDocument as SharedCardDocument, PowerPrompterCardType,
  PowerPrompterSettings as SharedPrompterSettings, PowerPrompterGenerationControls as SharedGenerationControls,
  PowerPrompterModelType, PowerPrompterDetailerStage,
} from './shared/power-prompter/types';
import { compactQueueSnapshot } from './shared/power-prompter/queueSnapshotTransport';
import { canvasPngParts, writeCanvasPng } from './backend/PngTextMetadata';
import { canvasExportMetadata, canvasExportOutput, readCanvasExport } from './backend/native/CanvasExport';
import type { QueueControl } from './backend/native/BridgeReply';
import {
  PrompterBridgeRequests, uniquePrompterStrings, uniquePrompterStrings as collectPrompterRequestIds,
  confirmSocketInterrupt, settlePrompterStop,
  hasSocketRemainder, socketCancellation, socketDisconnect, socketDispatch, socketPause, socketRecipient,
  socketPlan, socketResponder, socketRole, summarizePrompterQueueMessage,
} from './backend/native/PrompterSocket';
import { DiagnosticWriter } from './backend/native/Diagnostic';
import { backendLogBuffer } from './backend/native/BackendLog';
import { createTerminalLog, formatPowerPrompterRequestId } from './backend/native/TerminalLog';
import { thumbnailOverride, normalizeMiniMaxH3VideoFrames, preferences, generationRules, normalizeGenerationBatch } from './backend/native/GenerationRules';
import { prepareLiveEdit } from './backend/native/LiveEdit';
import { prepareLiveOrder, replaceQueueRows } from './backend/native/LiveOrder';
import { groupGuard, groupSlots } from './backend/native/GroupEdit';
import {
  captureRemovalOwners, finishRemoval, normalizeBackendPromptRemovalEntries, pruneRemovalReceipts,
  removalOwnersMatch, settleRemovalReceipt, trackRemoval, type RemovalEntry as BackendPromptRemovalEntry,
} from './backend/native/PromptRemoval';
import {
  captureMutationOwner, mutationRows, mutationRemoval, mutationOrder, mutationTransfer,
} from './backend/native/GroupMutation';
import {
  revisionLayout, revisionColumns, captureRevisionOwner, revisionRestore, revisionTransfer, revisionRecovery,
} from './backend/native/GroupRevision';
import {
  groupFields, incomingGroupColumns, groupGenerationRows, stagedGroupRemoval, queuedGroupPermutation,
  groupInput, groupTarget, groupReceipt, groupReorderOwner,
} from './backend/native/GroupQueue';
import {
  groupLocator, groupOccupied, groupCleanup, groupRevisionRows, groupRevisionMetadata,
} from './backend/native/GroupPlan';
import { planQueueSnapshot } from './backend/native/QueueSnapshot';
import {
  createSavedIdentity, normalizePPQueueHistoryId, normalizePPQueueHistoryPreviewImages, normalizePPSavedQueueId,
  savedCardLayout, savedQueueNames, savedSnapshotFields,
} from './backend/native/SavedPolicy';
import { PowerPrompterHistoryStore } from './backend/PowerPrompterHistoryStore';
import {
  decodeHistoryStatuses, deriveHistoryProgress, projectQueueHistory, publicQueueHistory,
  captureHistoryFacts, type HistoryFacts, type HistoryPromptStatus as PPQueueHistoryPromptStatus,
  type HistoryStatus as PowerPrompterQueueHistoryStatus, type PublicHistory,
} from './backend/native/QueueHistory';
import { createPowerPrompterAdmissionGate, takeAdmittedQueueHead } from './backend/PowerPrompterAdmissionGate';
import type { PowerPrompterAdmissionGate } from './backend/PowerPrompterAdmissionGate';
import { bindWorkflow } from './backend/native/WorkflowBinding';
import { tileImageWorkflow } from './backend/native/InpaintGraph';
import { applyVideoTopology } from './backend/native/VideoTopology';
import { outputSegment } from './backend/native/OutputName';
import { applyGraphRoles } from './backend/native/GraphRoles';
import { ComfyPromptActivity } from './backend/ComfyPromptActivity';
import { waitForComfyHistory, waitForComfyPromptDrain } from './backend/native/ComfyQueue';
import { jobPromptId } from './backend/native/JobState';
import { PowerPrompterDispatchDelayControl, resolvePowerPrompterAdmissionDispatchDelay, waitForPowerPrompterDispatchDelay } from './backend/PowerPrompterDispatchDelay';
import { buildRemainingPowerPrompterQueueSnapshot, PowerPrompterSavedQueueStore, splitSavedPowerPrompterQueue } from './backend/PowerPrompterSavedQueue';
import { placeAddedGroup, blocksPauseRelease, pauseSettlement, hasLivePowerPrompterQueuePrompts, projectQueue, retainedQueueRequests, isPowerPrompterQueueControllerTerminalStatus } from './backend/PowerPrompterQueueLifecycle';
import {
  controllerBatch, controllerGate, controllerMarker, controllerRemoval,
  controllerResume, controllerStart, indexControllerWork,
} from './backend/native/Controller';
import {
  normalizePowerPrompterQueuePlacement, submissionFields, submissionOwner, submissionPrompts, type SubmissionOwner,
} from './backend/native/QueueSubmission';
import { planQueueControl, controlEffect, controlPause, controlReply } from './backend/native/QueueControl';
import {
  queueInsertSlot, queueControlAction, queueInterruptAction, sendQueueInterrupt, queueDispatchAction,
  queueTerminalRows, queueHistoryAction,
} from './backend/native/QueueRuntime';
import {
  runnerPrepare, runnerFinish, runnerOutput,
} from './backend/native/Runner';
import {
  runnerAdmission, runnerSettlement, runnerMessages, type AdmissionStage, type AdmissionFacts, type SettlementStage,
} from './backend/native/RunnerLifecycle';
import {
  pipelineSequence, pipelineClip, pipelineMedia, pipelineSettle, pipelineAdmission, validatePipelineGroups,
} from './backend/native/PipelineQueue';
import {
  queueControllerCursor, workTurn, workBuild, type WorkBuildStep, workMetadata, workTransport, workPublication, workProgress,
} from './backend/native/QueueWork';
import {
  normalizePowerPrompterQueueRequestOrigin, sanitizePrompterPromptLines, groupPromptLines, hasPrompterQueueWildcardReferences,
  prepareWorkflowRequest, prepareWorkflowGroups, workflowResume, workflowPreflight, insertWorkflow,
} from './backend/native/WorkflowRequest';
import { isAllowedQueueControlBrowserOriginWithDiscovery, requiresQueueControlBrowserOrigin } from './backend/QueueControlOriginPolicy';
import { corsOrigin, originSettings, tailnetRequest, publishedTailnetPeer } from './backend/native/OriginPolicy';
import { getSavedQueueAvailability } from './shared/power-prompter/savedQueue';
import { ThumbnailService } from './backend/ThumbnailService';
import { requestCivitaiPage, civitaiPageError } from './backend/CivitaiPageRequest';
import {
  catalogImageTarget, catalogPrefix, catalogStatus, catalogTimeout, searchCatalogPages,
  intakeRequest, intakeBodyLimit, intakeRoots, intakeAllowFolder, intakeDestination, intakeFailure, intakeStatus,
} from './backend/native/ModelIntake';
import {
  importWorkflowFile, listWorkflowFiles, readWorkflowFile, seedBundledWorkflowDirectory,
} from './backend/BundledWorkflowService';
import {
  orderWorkflowCatalog, scanWorkflowCatalog, workflowBridgeStatus, workflowCatalogFile, workflowFileName,
  attachUmbraUiPipelineReadiness, buildUmbraUiPipelineRegistry, getUmbraUiPipelineValidationKey,
  resolveWorkflowPipeline, type UmbraUiPipelineRegistryEntry,
} from './backend/native/WorkflowCatalog';
import { settingsManager } from './backend/settings/SettingsManager';
import { normalizeUmbraAppLanguage } from './shared/onboarding/firstRun';
import { inspectModelMetadata } from './backend/native/ModelInspection';
import { readModelMetadata } from './backend/native/ModelMetadata';
import { reconcileModelFolder, renameModelFiles } from './backend/native/ModelReconcile';
import { planRenameBatch } from './backend/native/RenamePlan';
import { publishModelInspection } from './backend/native/WorkerMutation';
import { drainBloodSessions, runBlood } from './backend/native/BloodSession';
import { serveStaticFile } from './backend/native/StaticFile';
import { deliverRemoteEvent, viewerHint, optimizeBridgeQuery } from './backend/native/MediaPolicy';
import { observedAt, TelemetryHistory } from './backend/native/Telemetry';
import { characterCollectionPlan } from './backend/native/CharacterCollection';
import { collectionResult, controlCollection, createCollectionControl, drainCollectionControls, latestCollection } from './backend/native/CollectionJob';
import { isSqliteBusy } from './backend/SqliteWriteQueue';
import { canvasUploadForm } from './backend/native/CanvasTransfer';
import { createBloodCore, prepareStudioDatabase, CoreError, type PreferenceFiles } from './backend/native/BloodCore';
import { FsWorkerService } from './backend/FsWorkerService';
import { GalleryTransferJournal } from './backend/GalleryTransferJournal';
import { galleryJobCache, galleryJobStatus, modelTransferReport } from './backend/native/GalleryJob';
import {
  createGalleryRecovery, galleryIndexDecision, planGalleryUndo, settleGalleryTransfer, trackTransferProgress,
} from './backend/native/GalleryTransferState';
import { checkGalleryUploads, planGalleryUploads, prepareGalleryUploadDirectory, publishGalleryUploads } from './backend/GalleryUploadService';
import { FsFolderSummaries, rawReadKind, rawFileGuard, readAuthorizedFile } from './backend/FsRequestPolicy';
import { fsNavigation, fsOrderValues, fsTagFolders, fsSummaryCounts } from './backend/native/FsMetadata';
import {
  galleryExecutionRoute, galleryTransferPairs, galleryTransferRoute, prepareGalleryTransfer, rawMutationPlan,
  TransferAccessError, type GalleryPairs,
} from './backend/native/FsMutation';
import { ComfyStagingRoutes } from './backend/routes/comfyStaging';
import { UmbraStagedVideoPreviewGrants } from './backend/UmbraStagedVideoPreviewGrants';
import { isCivitaiModelDownloadUrl } from './backend/ModelDownloadHttp';
import { resolveGalleryPublicDir } from './gallery/GalleryRuntimePaths';
import {
  bridgePort, bridgeProxyPlan, bridgeReady, bridgeStatus, bridgeTime, bridgeWatch, GalleryHealth,
} from './backend/native/GallerySupervisor';
import {
  GalleryRelay, GalleryRelayAuthorization, GalleryRelaySamples, galleryRelayCache, galleryRelayHeaders,
  galleryRelayRoute, galleryRelayShouldLog, galleryWatchAllowed,
} from './backend/native/GalleryRelay';
import { GalleryLifecycle } from './backend/native/GalleryLifecycle';
import { openPreviewMonitor, closePreviewMonitor, previewMediaType } from './backend/native/PreviewMonitor';
import {
  savedOutputOwner, prepareSavedFiles, indexSavedFiles, deliverSavedFiles, savedOutputPrivacy, savedOutputEvent,
} from './backend/native/PreviewOutputs';
import { attachProxySocket, forwardProxyMessage, type ProxySocketState } from './backend/ProxySocket';
import { comfyStaticCache, isComfyRootProxyPath, proxyRoute } from './backend/native/Proxy';
import { proxyTarget } from './backend/native/ProxyState';
import { localProxyAccess, proxyHttp, scopedProxyTarget } from './backend/routes/ProxyHttp';
import { getLocalServerProxyCookieHeader, getLocalServerProxyCookiePrefix } from './backend/LocalServerProxyCookies';
import { createGalleryPathAuthorizer, resolveAllowedExistingGalleryPath, resolveAllowedGalleryPath, isGalleryPathPolicyAllowed, scopedGalleryRoots, authorizeRemotePaths, currentGalleryPathPolicy } from './backend/GalleryPathAccess';
import { createRemoteFilesystemPolicy, isRemoteFilesystemRoute, remoteFilesystemNavigation, withRemoteFilesystemPolicy } from './backend/RemoteFilesystemPolicy';
import { generationMetadataChunks, embedPngGenerationMetadata, embedJpegGenerationMetadata, jpegGenerationMetadataStream } from './backend/GenerationMetadataExport';
import { resolvePowerPrompterBrowserPath } from './backend/PowerPrompterBrowserAccess';
import { readJsonObject, readRequestTextWithLimit, RequestBodyTooLargeError } from './backend/BoundedRequestBody';
import { editorSearchPage } from './backend/native/GalleryFallback';
import { canReadGalleryMetadata, editorAlbumSearchPlan, indexedSearchPages, listPolicy, inferGalleryMediaType, rankedFolders, searchPolicy, simpleSearchPolicy } from './backend/native/GalleryPolicy';
import { MediaSearch } from './backend/native/MediaSearch';
import { discoverFolders, existingTaggedPaths, inspectSearchMedia, liveMetadataMatches } from './backend/GalleryFallbackSearchMedia';
import {
  buildGalleryDownloadArchive, galleryDownloadEntries, galleryUploadEntries,
  prepareGalleryDownloadResponse, getPreparedGalleryDownload,
} from './backend/GalleryDownloadArchiveService';
import { copyFileExclusive } from './backend/FsTransferCopy';
import { AnimaModelMergeService } from './backend/AnimaModelMergeService';
import { probeAIToolkit } from './backend/AIToolkitProbe';
import { waitForBackend } from './backend/BackendReadiness';
import { createToolDiscovery, type DetectedTool } from './backend/ToolDiscovery';
import { launchReady, normalizeComfyAttentionBackend, reuseCapability } from './backend/native/ToolInstall';
import { getAIToolkitDatasetsHandoff } from './backend/AIToolkitDatasetsHandoff';
import { datasetConceptImagePath, resolveDatasetConceptPath } from './backend/DatasetConceptPath';
import { booruSearchRequest, booruAutocompleteRequest } from './backend/native/BooruQuery';
import { proxyBooruImage } from './backend/BooruTransfer';
import {
  readApiKeys,
  saveApiKeys,
  fetchDanbooruPosts,
  fetchE621Posts,
  fetchGelbooruPosts,
  fetchRule34Posts,
} from './backend/booruApi';
import type { BooruApiConfig, BooruImageResult } from './backend/booruApi';
import { BooruSourceUnavailableError, booruSourceSidecar, downloadBooruOriginal, normalizeBooruMediaUrl, resolveBooruRepairSource } from './backend/BooruDownloadService';
import { createRuntimePathHelpers } from './backend/runtimePaths';
import { createSystemStatsService } from './backend/systemStats';
import {
  UmbraUiUpscaleService,
  type UmbraUiUpscaleSource,
} from './backend/UmbraUiUpscaleService';
import {
  admitUpscaleSource, requireUpscaleSources, upscaleFolderBudget, upscaleImageName, upscaleStageName,
} from './backend/native/UpscaleService';
import {
  readUpscaleForm, requireUpscaleFolder, upscaleFolderEntry, upscaleOutputPolicy, upscalePathPolicy,
} from './backend/native/UpscaleSubmit';
import { UmbraUiUpscaleStagingStore, type UmbraUiUpscaleStagingLease } from './backend/UmbraUiUpscaleStagingStore';
import {
  UmbraUiInpaintService,
  UmbraUiInpaintCancellationError,
  type UmbraUiInpaintSettings,
  type UmbraUiInpaintSource,
} from './backend/UmbraUiInpaintService';
import { normalizeInpaintForm } from './backend/native/InpaintPreflight';
import { inpaintFields, selectInpaintPipeline } from './backend/native/InpaintJob';
import { UmbraUiCanvasProjectService } from './backend/UmbraUiCanvasProjectService';
import { projectInpaintFeatures, projectReply, resolveProjectRoute, type ProjectRequest } from './backend/native/ProjectRoute';
import { VideoStudioProjectService } from './backend/VideoStudioProjectService';
import { UmbraCanvasStudioConflictError, UmbraUiCanvasStudioProjectService } from './backend/UmbraUiCanvasStudioProjectService';
import { UmbraUiCensorReviewService } from './backend/UmbraUiCensorReviewService';
import { VideoReviewHistory, type VideoReviewJob } from './backend/native/VideoReview';
import { handleCensorReviewRoute } from './backend/routes/censorReviewRoutes';
import { MediaToolFiles } from './backend/routes/mediaToolFiles';
import { reviewTool } from './backend/native/ReviewRoutes';
import { UmbraUiCanvasWorkspaceProjectService } from './backend/UmbraUiCanvasWorkspaceProjectService';
import { UmbraUiCanvasBackgroundRemovalService } from './backend/UmbraUiCanvasBackgroundRemovalService';
import { replaceUmbraUiImageSource } from './backend/UmbraUiSourceReplacementService';
import { UmbraImageOutputReceipts } from './backend/UmbraImageOutputReceipts';
import { UmbraUiImg2ImgCompletionReceipts } from './backend/UmbraUiImg2ImgCompletionReceipts';
import {
  concatenateUmbraExtendedVideoClips,
  isUmbraExtendedVideoOutputPath,
} from './backend/UmbraUiExtendedVideoService';
import {
  applyUmbraUiImageCensor,
  applyUmbraUiWatermark,
  convertUmbraUiVideoToGif,
} from './backend/UmbraUiMediaToolsService';
import { UmbraUiMediaToolCancellation } from './backend/UmbraUiMediaToolCancellation';
import { detectUmbraUiCensorRegions } from './backend/UmbraUiCensorDetectorService';
import { imageToolForm, imageUpload, watermarkAssetStem } from './backend/native/ImageTools';
import { applyUmbraUiClipSkipToGraph, bypassDisabledUmbraUiOutputUpscale } from './backend/UmbraUiGraphControls';
import { REMOTE_CONNECTIVITY_PATH, createRemoteConnectivityStatus, isHostConnectivityProbeOrigin } from './backend/remoteConnectivity';
import {
  createTailscaleDiscovery,
  normalizeTailscalePeerIp,
  shouldRemoteSettingsRequireRestart,
} from './backend/remoteTailscaleStatus';
import {
  buildListenerOrigin,
  buildTailscaleServeOrigin,
  localFetchHost,
} from './backend/remoteNetworkAddress';
import { remoteLinks } from './backend/native/RemoteLinks';
import { listenerClass, listenerTarget, localListenerRequest } from './backend/native/Listener';
import { remoteAccessPolicy } from './backend/remoteAccessPolicy';
import {
  loadPowerPrompterCatalog,
  listPowerPrompterCsvFiles,
} from './backend/powerPrompterCsv';
import { readDatasetPreview } from './backend/datasetGeneratorPreview';
import { expandPrompterWildcardGroups } from './backend/native/PromptExpansion';
import { normalizeUmbraWildcardHoldSelections } from './backend/native/PromptProjection';
import {
  normalizePowerPrompterReceiptUid,
  readPowerPrompterReceipt,
  writePowerPrompterReceipt,
} from './backend/PowerPrompterReceiptService';
import { assertUmbraUiPinnedOutputAvailable, resolveUmbraUiPinnedOutputFolder, resolveUmbraPinnedTaskFolder } from './backend/UmbraUiPinnedOutput';
import { normalizeGalleryDirectoryPath } from './backend/GalleryDirectoryPath';
import { publishPinnedVideoOutput, resolvePinnedVideoSourcePath } from './backend/UmbraUiPinnedVideoOutput';
import {
  resolveUmbraUiPrompterOutputLayout,
} from './backend/UmbraUiPrompterOutputLayout';
import { getComfyBridgeUnavailableError } from './backend/comfyBridgeAvailability';
import { inspectToolStatus, ownedToolkitListener, ToolOwnershipCache, toolActive, toolDiscovery, toolLaunch } from './backend/native/ToolProcess';
import { startTool, stopTool, toolChildEvent } from './backend/native/ToolControl';
import { createComfyStartup, validateComfyAutoStartSetting, waitForComfyStartup, isComfyStartupTransportFailure } from './backend/comfyStartup';
import { getComfyHttpBaseUrl, getComfyWebSocketUrl, resolveComfyEndpoint } from './backend/comfyEndpoint';
import {
  trackedToolFamily, toolIdentities, toolLifecycle, stopProcessTree, stopToolRemnants,
} from './backend/comfyProcessOwnership';
import { ComfyNodeCatalogCache } from './backend/ComfyNodeCatalogCache';
import { ownedComfyEntryMatches, officialComfySessionFromEnvironment, officialComfySessionMutationIssue } from './backend/OfficialComfySession';
import { inspectActiveManagedWorkflowRuntimePackages } from './updater/ManagedDependencyStatus';
import { preferenceSections, HOST_ONLY_SERVICE_SETTING_DEFAULTS, validateHostOnlySettingChanges, preserveRemoteComfyUrl, validateFilesystemGrantRemoval } from './backend/hostOnlySettings';
import { validateAIToolkitUrl } from './shared/aiToolkitUrl';
import {
  classifyToolOwnership, comfyLaunchFlags, loadToolVersions, toolkitLaunchPlan,
} from './backend/native/ToolRuntime';
import {
  generateDataForgeWildcard,
  inspectDataForgeWildcardTags,
  listDataForgeWildcardClassifiers,
  searchDataForgeWildcardTags,
  type DataForgeWildcardGenerateRequest,
} from './backend/DataForgeWildcardGenerator';
import { ensureDefaultDanbooruTagCatalog } from './backend/DefaultDanbooruTagCatalog';
import { DanbooruTagCorpusService } from './backend/DanbooruTagCorpusService';
import { DanbooruRelatedWorkerService } from './backend/DanbooruRelatedWorkerService';

// Route handlers we're keeping (will merge later)
import * as trashRoutes from './backend/routes/trash';
import * as logRoutes from './backend/routes/logs';
import { MetadataParser } from './backend/MetadataParser';
import { isAllowedLocalServerHostname } from './shared/localServerHost';
import * as EditorDb from './backend/EditorDb';
import { fetchModelMedia } from './backend/ModelManagerMediaHttp';
import { modelMediaExtension } from './backend/native/DownloadRules';
import { ModelManagerMediaCache } from './backend/ModelManagerMediaCache';
import { LegacyLists, ListingChanged, ListingRefresh, listingStatus, progressiveRows } from './backend/native/FsListing';
import { editStudioTags, type TagEdit } from './backend/native/GalleryTags';
import { galleryPermitted } from './backend/native/GalleryHandlers';
import { GalleryDb, type GalleryFileInput, type GalleryIndexedFile } from './gallery/GalleryDb';
import {
  legacyPage, listingFolder, listRoute, searchDirectories,
} from './backend/native/FsBrowse';
import { ModelIndexWorkerService, type ModelRootDescriptor } from './backend/ModelIndexWorkerService';
import { ModelDownloadWorkerService } from './backend/ModelDownloadWorkerService';
import { ModelManagerStateDb } from './backend/ModelManagerStateDb';
import {
  reconcileModelSnapshot, modelPreviewUrl, modelSearchAttempts, hashModelFile,
} from './backend/native/ModelArtifacts';
import {
  CatalogDownloadChanges, catalogDownload, catalogLookup, prepareCatalogModel, validCatalogHistory,
} from './backend/native/CivitaiCatalog';
import { isProtectedModelManagerRoot, planModelManagerTransferTargets } from './backend/ModelManagerTransferPlan';
import { modelFileRevision, observeModelFiles, selectModelFiles, settleModelFiles } from './backend/native/ModelFiles';
import { ModelManagerFsPathLimitError, readModelManagerFsRequest } from './backend/ModelManagerFsRequest';
import { DatasetImportImageValidationError, decodeDatasetImportDataUrl, detectDatasetImportImage, fetchDatasetImportImage } from './backend/DatasetImportUrlService';
import {
  datasetEditRoute, handleDatasetEdit,
} from './backend/native/DatasetEdit';
import { inspectDatasetImportSidecars, saveDatasetImportedImage, saveDatasetImageSnapshot } from './backend/DatasetImageStore';
import { createLocalDatasetImport } from './backend/DatasetLocalImport';
import { createDatasetIntake } from './backend/DatasetIntake';
import { datasetImages } from './backend/native/DatasetCatalog';
import { listDatasetCatalog, mapBounded } from './backend/DatasetCatalog';
import { withDatasetConceptLocks } from './backend/DatasetConceptLock';
import { DatasetUploadTooLargeError, parseDatasetUploadFormData } from './backend/DatasetUpload';
import { getGalleryArchiveJob, listGalleryArchives, queueGalleryArchive } from './backend/GalleryArchiveService';
import { FirstRunService, OnboardingConflict } from './backend/FirstRunService';
import { UMBRA_MIGRATION_EXIT_CODE } from './shared/onboarding/firstRun';
import {
  AppUpdateService,
  readUmbraAppVersion,
} from './backend/AppUpdateService';
import {
  normalizeReleaseManifest, probeReleaseGit, stageReleasePackage, type ReleaseChannel,
} from './backend/ReleaseUpdate';
import { releaseCheckTimeout } from './backend/native/ReleasePolicy';
import { createAppUpdateRunner, latestReleaseStage, releaseSnapshot } from './backend/UpdatePreparation';
import {
  UMBRA_UPDATE_EXIT_CODE,
} from './shared/appUpdate';
import {
  clearUmbraShutdownMarker,
  writeUmbraShutdownMarker,
} from './shared/umbraShutdownMarker';
import {
  annotateUmbraUiPipelineCapabilities,
  validateWorkflowGraph,
  getUmbraUiResourceSelectionIssue,
  getUmbraUiRuntimeNodeExecutionError,
  listUmbraUiRequiredResourceIssues,
  resolveUmbraUiOptionalStagePolicy,
  type UmbraUiQueueResourceIssue,
} from './backend/UmbraUiPipelineCapabilities';
import {
  pipelineResourceCatalog, outputUpscaleIssue,
} from './backend/native/PipelineReadiness';
import { buildQueuePromptsNative, promptBuildResponse } from './backend/native/PromptBuild';
import { parseResolutionRequest } from './shared/power-prompter/resolutionPlan';
import { CardRuleError, planCardRules } from './backend/native/CardRules';
import { describePipelineGraph, planControlPreprocess, planPipelineCompilation, type PipelineRoute } from './backend/native/PipelineCompile';
import { composePowerPrompterDocumentPrompt } from './backend/PowerPrompterDocumentPrompt';
import { powerPrompterTrashModeForPath, resolvePowerPrompterTrashTargetPaths, runGuardedPowerPrompterTrashMutation } from './backend/PowerPrompterDeleteGuard';
import { checkTrashDocument, createTrashReconciler } from './backend/native/TrashMutation';
import { advancePowerPrompterRawWriteSession, choosePowerPrompterRawCardSaveFile, isPowerPrompterRawWriteActiveTarget, isPowerPrompterRawWritePhysicalTarget, runGuardedPowerPrompterRawWrite } from './backend/PowerPrompterRawWriteGuard';
import { assertPowerPrompterCardEditorRevision, assertPowerPrompterCardStorageRevision, assertPowerPrompterSessionCanOpen, assertPowerPrompterSessionFile, assertPowerPrompterSessionRevision, createPowerPrompterSessionGate, planPowerPrompterSessionWrite, PowerPrompterSessionConflictError, shouldReusePowerPrompterSession } from './backend/PowerPrompterSessionGate';
import { savePowerPrompterSessionRecord, commitPowerPrompterDirtySession, getPowerPrompterCanonicalStorageToken, getPowerPrompterCardStorageState, getRestorablePowerPrompterDraft, isPowerPrompterDirtyDraftAlreadySaved, parsePowerPrompterSessionRecord, type PersistedPowerPrompterDocumentSession } from './backend/PowerPrompterSessionPersistence';
import { backupCard, cardBackups, missingCard, publishCard, saveCardText, quarantineCorruptPPCardDocument, readCardSource, shouldBlockSuspiciousPPCardOverwrite } from './backend/PowerPrompterCardSafety';
import { sessionClock, sessionOpen, sessionRecovery } from './backend/native/DocumentSession';
import { mergePowerPrompterSettingsPatch } from './backend/PowerPrompterSettingsPatch';
import {
  UMBRA_UI_AUTO_PIPELINE_ID,
  normalizeUmbraUiModelFamilyKey,
  normalizeUmbraUiPipelineFeature,
  normalizeUmbraUiPipelineModelSources,
  normalizeUmbraUiPipelineSelection,
  createUmbraUiPipelineTargetId,
} from './backend/native/PipelineCatalog';
import type {
  UmbraUiPipelineDescriptor,
  UmbraUiPipelineFeature,
  UmbraUiPipelineSelection,
  UmbraUiPipelineModelSource,
  UmbraUiPipelineReadiness,
  UmbraUiPipelineResourceKind,
} from './shared/umbra-ui/pipelineTypes';
import { videoKeyframes, videoLoras, videoPath, videoTarget } from './backend/native/VideoGeometry';
import {
  UMBRA_LTX_EXTENDED_MAX_TOTAL_SECONDS,
  type UmbraLtxExtendedSequenceMetadata,
} from './shared/umbra-ui/videoExtension';
import { normalizeLtx23OmniForgeControls } from './backend/native/OmniControl';
import { buildLtx23OmniForgeWorkflow, assertLtx23OmniForgeRuntime, assertLtx23OmniForgeStagedMedia, isLtx23OmniForgeWorkflow } from './backend/Ltx23OmniForgeWorkflow';

const execAsync = promisify(exec);
const gzipAsync = promisify(gzip);

const SOURCE_DIR = import.meta.dir;
const blood = createBloodCore(SOURCE_DIR);
const ROOT_DIR = process.env.UMBRA_ROOT || import.meta.dir;
const frameForgeService = new FrameForgeService(ROOT_DIR);
const officialComfySession = officialComfySessionFromEnvironment(ROOT_DIR, SOURCE_DIR);
const canvasBackgroundRemoval = new UmbraUiCanvasBackgroundRemovalService(ROOT_DIR, SOURCE_DIR);
const censorReviewService = new UmbraUiCensorReviewService(ROOT_DIR, SOURCE_DIR);
const ROOT_PUBLIC_DIR = join(ROOT_DIR, 'public');
const SOURCE_PUBLIC_DIR = join(SOURCE_DIR, 'public');
// Always pair the built interface with this server. Older Windows installs
// may still have a top-level public tree with stale chunk names.
const PUBLIC_DIR = existsSync(join(SOURCE_PUBLIC_DIR, 'index.html')) ? SOURCE_PUBLIC_DIR : ROOT_PUBLIC_DIR;
const USER_DIR = join(ROOT_DIR, 'User');
const studioConfig = join(USER_DIR, 'Config');
const userConfig = userConfigService(USER_DIR, broadcastUiSessionUpdate);
const storageNotice = setTimeout(() => {
  console.log('[Studio] Preparing local storage. Importing an existing tag index can take several minutes. Old databases are retained.');
}, 3500);
const storage = await prepareStudioDatabase(ROOT_DIR, SOURCE_DIR).finally(() => clearTimeout(storageNotice));
// Only seed defaults on a genuine first run. A disappeared portable file
// must stay recoverable from its verified snapshot, even across a restart.
let seedAppSettings = false;
if (!existsSync(join(studioConfig, 'settings.json'))) {
  try {
    seedAppSettings = !(await blood.readPreferences(studioConfig)).files.app;
  } catch (error) {
    console.warn('[Studio] Skipping settings creation until recovery is complete.', error);
  }
}
settingsManager.initialize(seedAppSettings);
console.log(`[Studio] Blood storage ready · SQLite ${storage.sqlite} (${storage.mode})`);
const comfyStagingRoutes = new ComfyStagingRoutes({
  rootDir: ROOT_DIR, inputRoot: getComfyInputRootFast, galleryRoots: getGalleryTransferAllowedRoots,
  json, probe: probeVideoMetadata,
  grants: new UmbraStagedVideoPreviewGrants(join(USER_DIR, 'UmbraUI', 'Queue', 'staged-video-previews.json')),
});
const umbraImageOutputReceipts = new UmbraImageOutputReceipts(join(USER_DIR, 'UmbraUI', 'ImageOutputReceipts'));
await umbraImageOutputReceipts.ready().catch(error => {
  console.warn('[ImageOutputReceipts] Could not restore the last preview. The receipt index was retained.', error);
});
const umbraUiImg2ImgCompletionReceipts = new UmbraUiImg2ImgCompletionReceipts(
  join(USER_DIR, 'UmbraUI', 'ImageCompletionReceipts'),
);
const generatedMediaActivity = configureGeneratedMediaActivity(ROOT_DIR, join(USER_DIR, 'Config', 'generated-media-activity.json'), () => resolvePathCandidate(getDefaultOutputRootPath()));
const POWER_PROMPTER_RECEIPT_DIR = join(USER_DIR, 'PowerPrompter', 'Receipts');
const REMOTE_BOOTSTRAP_SETTINGS_PATH = join(USER_DIR, 'Config', 'UmbraRemote', 'settings.json');
const IS_UMBRA_DEV_MODE = process.env.UMBRA_DEV_MODE === '1';
const defaultDanbooruCatalogMigration = await ensureDefaultDanbooruTagCatalog({
  userDir: USER_DIR,
  sourceDir: SOURCE_DIR,
  runtimeRoot: ROOT_DIR,
});
if (defaultDanbooruCatalogMigration.action === 'replaced-stock') {
  console.log('[PowerPrompter] Updated the stock Danbooru tag catalog.');
} else if (defaultDanbooruCatalogMigration.action === 'installed') {
  console.log('[PowerPrompter] Installed the default Danbooru tag catalog.');
} else if (defaultDanbooruCatalogMigration.action === 'preserved-custom') {
  console.log('[PowerPrompter] Preserved the customized Danbooru tag catalog.');
} else if (defaultDanbooruCatalogMigration.action === 'missing-bundled') {
  console.warn('[PowerPrompter] The bundled Danbooru tag catalog is missing.');
}
if (defaultDanbooruCatalogMigration.removedLegacyAlias) {
  console.log('[PowerPrompter] Removed the obsolete stock Danbooru tag alias.');
}
const firstRunService = new FirstRunService(ROOT_DIR, SOURCE_DIR);
const UMBRA_SERVER_LAUNCH_ID = randomBytes(16).toString('hex');

const {
  bootstrap, clampPort, normalizeBindHost, resolveRemoteRequestAccess, resolveRemoteListenerHost,
  connectionFields, normalizeSessionTtlDays, pickRemoteConnectionUrl, isTailscaleOnlyRemoteAccess,
} = remoteAccessPolicy(generationRules(), '127.0.0.1');
const REMOTE_BOOTSTRAP_SETTINGS = bootstrap(REMOTE_BOOTSTRAP_SETTINGS_PATH);
const PORT = clampPort(process.env.UMBRA_PORT || REMOTE_BOOTSTRAP_SETTINGS.port || 8212);
const HOST = normalizeBindHost(process.env.UMBRA_HOST || process.env.HOST || REMOTE_BOOTSTRAP_SETTINGS.bindHost || '127.0.0.1');
const IS_LAN_BIND = HOST === '0.0.0.0' || HOST === '::';
const LOG_DIR = join(USER_DIR, 'Logs');
const diagnosticWriter = new DiagnosticWriter(LOG_DIR);
const CONFIG_PATH = join(USER_DIR, 'Config', 'api-keys.json');
const LEGACY_CONFIG_PATH = join(USER_DIR, 'config', 'api-keys.json');
const COMFY_OUTPUT_ROOT = 'Tools/ComfyUI/output';
const LEGACY_OUTPUT_ROOT = 'User/Outputs';

function launchFirstRunMigrationWorker(requestPath: string) {
  const workerPath = join(SOURCE_DIR, 'launcher', 'UmbraMigrationWorker.ts');
  if (!existsSync(workerPath)) {
    throw new Error('The external Umbra migration worker is missing from this build.');
  }
  const workerArgs = [workerPath, '--request', requestPath];
  const workerEnv = {
    ...process.env,
    UMBRA_ROOT: ROOT_DIR,
    UMBRA_SOURCE_ROOT: SOURCE_DIR,
  };
  return spawn(process.execPath, workerArgs, {
    cwd: SOURCE_DIR,
    detached: true,
    stdio: 'ignore',
    windowsHide: false,
    env: workerEnv,
  });
}
const TRASH_ROOT = 'User/Trash';
const fsWorkerService = new FsWorkerService({
  sourceRoot: SOURCE_DIR,
  runtimeRoot: ROOT_DIR,
  cacheDir: process.env.UMBRA_CACHE_DIR?.trim(),
  thumbnailCacheDir: process.env.UMBRA_THUMBNAIL_CACHE_DIR?.trim(),
});
const galleryFsWorkerService = new FsWorkerService({
  sourceRoot: SOURCE_DIR,
  runtimeRoot: ROOT_DIR,
  cacheDir: process.env.UMBRA_CACHE_DIR?.trim(),
  thumbnailCacheDir: process.env.UMBRA_THUMBNAIL_CACHE_DIR?.trim(),
});
const galleryRefreshWorkerService = new FsWorkerService({
  sourceRoot: SOURCE_DIR,
  runtimeRoot: ROOT_DIR,
  cacheDir: process.env.UMBRA_CACHE_DIR?.trim(),
  thumbnailCacheDir: process.env.UMBRA_THUMBNAIL_CACHE_DIR?.trim(),
});
const galleryDb = new GalleryDb(ROOT_DIR);
const modelIndexWorkerService = new ModelIndexWorkerService({
  sourceRoot: SOURCE_DIR,
});
const modelDownloadWorkerService = new ModelDownloadWorkerService({
  sourceRoot: SOURCE_DIR,
  runtimeRoot: ROOT_DIR,
});
const modelManagerStateDb = new ModelManagerStateDb(ROOT_DIR);
const danbooruTagCorpusService = new DanbooruTagCorpusService(USER_DIR, SOURCE_DIR);
await danbooruTagCorpusService.ready();
const danbooruRelatedWorkerService = new DanbooruRelatedWorkerService({
  sourceRoot: SOURCE_DIR,
  databasePath: danbooruTagCorpusService.databasePath,
});
const animaModelMergeService = new AnimaModelMergeService(async () => {
  const tool = await detectComfyUI();
  if (!tool.detected || !tool.pythonPath) throw new Error('Configure a ComfyUI installation with its Python environment first.');
  return { modelsRoot: join(tool.path, 'models'), python: tool.pythonPath, comfyRoot: tool.path };
}, join(SOURCE_DIR, 'backend', 'python', 'anima_model_merge.py'), join(USER_DIR, 'Config', 'DataForge', 'MergeJobs'));
const umbraUiUpscaleService = new UmbraUiUpscaleService({
  getComfyBaseUrl: () => getComfyProxyBaseUrl(),
  getComfyInputRoot: () => join(getComfyToolRootFast() || join(ROOT_DIR, 'Tools', 'ComfyUI'), 'input'),
  getDefaultOutputRoot: () => resolvePathCandidate(getDefaultOutputRootPath()) || join(ROOT_DIR, 'User', 'Output'),
  prepareExecution: prepareUmbraUiUpscaleExecution,
});
const umbraUiInpaintService = new UmbraUiInpaintService({
  getComfyBaseUrl: () => getComfyProxyBaseUrl(),
  getComfyInputRoot: () => join(getComfyToolRootFast() || join(ROOT_DIR, 'Tools', 'ComfyUI'), 'input'),
  getComfyOutputRoot: () => join(getComfyToolRootFast() || join(ROOT_DIR, 'Tools', 'ComfyUI'), 'output'),
  jobStatePath: join(USER_DIR, 'UmbraUI', 'inpaint-jobs.json'),
  onPreview: (preview) => broadcastUmbraUiInpaintPreview(preview),
  buildBaseWorkflow: (settings, seed) => buildUmbraUiInpaintBaseWorkflow(settings, seed),
});
await umbraUiInpaintService.ready().catch(error => {
  console.error('[Inpaint] Could not recover the job ledger.', error);
});
const umbraUiCanvasProjectService = new UmbraUiCanvasProjectService(USER_DIR);
const videoStudioProjectService = new VideoStudioProjectService(USER_DIR);
const umbraUiCanvasStudioProjectService = new UmbraUiCanvasStudioProjectService(USER_DIR);
const umbraUiCanvasWorkspaceProjectService = new UmbraUiCanvasWorkspaceProjectService(USER_DIR);
const mangaStudioFiles = new MangaStudioFiles(USER_DIR);
void fsWorkerService.warmup();
void galleryFsWorkerService.warmup();
void galleryRefreshWorkerService.warmup();

process.on('exit', () => {
  fsWorkerService.dispose();
  galleryFsWorkerService.dispose();
  galleryRefreshWorkerService.dispose();
  modelIndexWorkerService.dispose();
  modelDownloadWorkerService.dispose();
  void EditorDb.closeDatabase();
  modelManagerStateDb.close();
  void danbooruRelatedWorkerService.dispose();
  danbooruTagCorpusService.close();
  try {
    galleryDb.close();
  } catch {
    // ignore shutdown close errors
  }
});

let storedApiKeysWriteQueue: Promise<void> = Promise.resolve();

async function loadStoredApiKeys() {
  const canonical = await readApiKeys(CONFIG_PATH);
  // An existing (even empty) canonical file is authoritative after key removal.
  if (canonical !== null) return canonical;
  return LEGACY_CONFIG_PATH === CONFIG_PATH ? {} : (await readApiKeys(LEGACY_CONFIG_PATH)) ?? {};
}

async function updateStoredApiKeys(mutate: (current: BooruApiConfig) => BooruApiConfig): Promise<void> {
  const write = storedApiKeysWriteQueue.then(async () => {
    const current = await loadStoredApiKeys();
    await saveApiKeys(CONFIG_PATH, mutate(current));
  });
  storedApiKeysWriteQueue = write.catch(() => undefined);
  await write;
}

function handleBooruImageProxy(req: Request, url: URL): Promise<Response> {
  return proxyBooruImage(req, url, json);
}

async function resolveDataForgeWildcardTagCsvPath(): Promise<string> {
  const candidates = [
    join(USER_DIR, 'PowerPrompter', 'CSV', 'tags', 'UmbraDanbooruTagsv1.csv'),
    join(SOURCE_DIR, 'defaults', 'PowerPrompter', 'CSV', 'tags', 'UmbraDanbooruTagsv1.csv'),
    join(ROOT_DIR, 'resources', 'app', 'defaults', 'PowerPrompter', 'CSV', 'tags', 'UmbraDanbooruTagsv1.csv'),
  ];
  for (const candidate of candidates) if (await pathAccessible(candidate)) return candidate;
  throw new Error('Umbra Danbooru tag CSV is missing. Run the Data Forge tag generator or repair the app defaults.');
}

async function getDataForgeDanbooruAuthorization(): Promise<string> {
  const apiKeys = await loadStoredApiKeys();
  const username = String(apiKeys.danbooru?.username || '').trim();
  const apiKey = String(apiKeys.danbooru?.apiKey || '').trim();
  return username && apiKey ? `Basic ${Buffer.from(`${username}:${apiKey}`).toString('base64')}` : '';
}

function normalizeDanbooruTag(value: unknown): string {
  return String(value || '')
    .trim()
    .replace(/,/g, ' ')
    .replace(/\s+/g, '_')
    .replace(/^_+|_+$/g, '');
}

function sanitizeCsvFileName(value: unknown, fallback: string): string {
  const raw = String(value || fallback).trim() || fallback;
  const withExt = raw.toLowerCase().endsWith('.csv') ? raw : `${raw}.csv`;
  return basename(withExt).replace(/[<>:"/\\|?*\x00-\x1f]/g, '-').replace(/\s+/g, '-');
}

async function resolveDanbooruCsvScriptPath(): Promise<string> {
  const candidates = [
    join(ROOT_DIR, 'scripts', 'danbooru-character-attributes-csv.mjs'),
    join(SOURCE_DIR, 'scripts', 'danbooru-character-attributes-csv.mjs'),
    join(ROOT_DIR, 'resources', 'app', 'scripts', 'danbooru-character-attributes-csv.mjs'),
  ];
  for (const candidate of candidates) if (await pathAccessible(candidate)) return candidate;
  throw new Error('Danbooru CSV generator script was not found.');
}

type DanbooruDatasetGeneratorJob = {
  id: string;
  mode: string;
  outFile: string;
  outputPath: string;
  controlPath: string;
  args: string[];
  stdout: string;
  stderr: string;
  preview: string;
  running: boolean;
  paused: boolean;
  stopRequested: boolean;
  status: 'running' | 'paused' | 'stopping' | 'stopped' | 'completed' | 'failed';
  startedAt: number;
  finishedAt: number | null;
  exitCode: number | null;
  error: string;
  animaArtistTokens: boolean;
  tagCategory: string;
  ratePercent: number;
  progress: Record<string, any> | null;
  progressBuffer: string;
  process: ReturnType<typeof Bun.spawn> | null;
};

const danbooruDatasetGeneratorJobs = new Map<string, DanbooruDatasetGeneratorJob>();
const pendingDatasetGeneratorOutputs = new Set<string>();
const DATASET_GENERATOR_LOG_LIMIT = 64 * 1024;
const DATASET_GENERATOR_PREVIEW_LIMIT = 64 * 1024;
const collectionPreviews = new WeakMap<DanbooruDatasetGeneratorJob, Promise<void>>();

function appendDatasetGeneratorLog(previous: string, chunk: string): string {
  return (previous + chunk).slice(-DATASET_GENERATOR_LOG_LIMIT);
}

function pruneDanbooruDatasetGeneratorJobs() {
  const finished = [...danbooruDatasetGeneratorJobs.values()]
    .filter(job => !job.running)
    .sort((left, right) => (right.finishedAt || 0) - (left.finishedAt || 0));
  const now = Date.now();
  const rules = generationRules();
  for (const [rank, job] of finished.entries()) {
    if (!rules.forgeJobKeep(rank, job.finishedAt || 0, now)) danbooruDatasetGeneratorJobs.delete(job.id);
  }
}

async function buildDanbooruDatasetGeneratorCommand(body: Record<string, unknown>) {
  const plan = await characterCollectionPlan(body, normalizeDanbooruTag);
  const outputDir = join(USER_DIR, 'PowerPrompter', 'CSV', plan.mode === 'character-attributes' ? 'character tags' : 'tags');
  const outFile = join(outputDir, sanitizeCsvFileName(body.outputFileName, plan.defaultFile));
  const args = plan.args;
  if (plan.corpusAt != null) args.splice(plan.corpusAt, 0, '--corpus-path', danbooruTagCorpusService.databasePath);
  args.push('--out-file', outFile);
  return {
    mode: plan.mode, ratePercent: plan.ratePercent, outFile, outputDir, args,
    animaArtistTokens: plan.animaArtistTokens, tagCategory: plan.tagCategory,
  };
}

async function updateDanbooruDatasetGeneratorPreview(job: DanbooruDatasetGeneratorJob, final = false) {
  const prior = collectionPreviews.get(job);
  if (prior) {
    if (!final) return prior;
    await prior.catch(() => {});
  }
  const read = readCollectionPreview(job);
  collectionPreviews.set(job, read);
  try {
    await read;
  } finally {
    if (collectionPreviews.get(job) === read) collectionPreviews.delete(job);
  }
}

async function readCollectionPreview(job: DanbooruDatasetGeneratorJob) {
  const handle = await fs.open(job.outFile, 'r').catch(() => null);
  if (!handle) return;
  try {
    const buffer = Buffer.alloc(DATASET_GENERATOR_PREVIEW_LIMIT);
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
    job.preview = buffer.subarray(0, bytesRead).toString('utf8').split(/\r?\n/).slice(0, 80).join('\n');
  } finally {
    await handle.close();
  }
}

async function readGeneratorStream(stream: ReadableStream<Uint8Array> | null, onChunk: (text: string) => void) {
  if (!stream) return;
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    onChunk(decoder.decode(value, { stream: true }));
  }
  const tail = decoder.decode();
  if (tail) onChunk(tail);
}

async function runDanbooruDatasetGeneratorJob(job: DanbooruDatasetGeneratorJob) {
  const startedAt = Date.now();
  try {
    console.log(`[Booru] Dataset generator started id=${job.id}`);
    const scriptPath = await resolveDanbooruCsvScriptPath();
    await drainCollectionControls(job);
    if (job.stopRequested) {
      job.status = 'stopped';
      job.error = '';
      return;
    }
    const proc = Bun.spawn([process.execPath || 'bun', scriptPath, ...job.args], {
      cwd: ROOT_DIR,
      env: { ...process.env, UMBRA_ROOT: ROOT_DIR },
      stdout: 'pipe',
      stderr: 'pipe',
    });
    job.process = proc;
    const previewTimer = setInterval(() => {
      void updateDanbooruDatasetGeneratorPreview(job).catch(() => {});
    }, 1000);
    let exitCode: number;
    try {
      [exitCode] = await Promise.all([
        proc.exited,
        readGeneratorStream(proc.stdout, (chunk) => {
          job.stdout = appendDatasetGeneratorLog(job.stdout, chunk);
          job.progressBuffer += chunk;
          const lines = job.progressBuffer.split('\n');
          job.progressBuffer = (lines.pop() || '').slice(-DATASET_GENERATOR_LOG_LIMIT);
          for (const line of lines) {
            if (!line.startsWith('UMBRA_CSV_PROGRESS ')) continue;
            try { job.progress = JSON.parse(line.slice('UMBRA_CSV_PROGRESS '.length)); } catch { /* incomplete progress is not a job failure */ }
          }
        }),
        readGeneratorStream(proc.stderr, (chunk) => { job.stderr = appendDatasetGeneratorLog(job.stderr, chunk); }),
      ]);
    } finally {
      clearInterval(previewTimer);
    }
    job.exitCode = exitCode;
    if (collectionResult(exitCode, job.stopRequested, job.animaArtistTokens).transform && await pathAccessible(job.outFile)) {
      await applyAnimaArtistTokenTransform(job.outFile);
    }
    await updateDanbooruDatasetGeneratorPreview(job, true).catch(() => {});
    await drainCollectionControls(job);
    job.status = collectionResult(exitCode, job.stopRequested, false).status;
    if (job.status === 'stopped') {
      job.error = '';
      console.log(`[Booru] Dataset generator stopped id=${job.id} ms=${Date.now() - startedAt}`);
    } else if (job.status === 'failed') {
      job.error = job.stderr.trim() || job.stdout.trim() || `Generator exited with code ${exitCode}`;
      console.error(`[Booru] Dataset generator failed id=${job.id} exit=${exitCode} ms=${Date.now() - startedAt}: ${job.error.slice(0, 180)}`);
    } else {
      console.log(`[Booru] Dataset generator completed id=${job.id} ms=${Date.now() - startedAt}`);
    }
  } catch (error: any) {
    if (job.stopRequested) {
      job.status = 'stopped';
      job.error = '';
    } else {
      job.status = 'failed';
      job.error = error?.message || 'Danbooru Dataset Generator failed';
      console.error(`[Booru] Dataset generator failed id=${job.id} ms=${Date.now() - startedAt}: ${job.error}`);
    }
  } finally {
    job.running = false;
    job.paused = false;
    job.process = null;
    job.finishedAt = Date.now();
    await drainCollectionControls(job);
    await fs.rm(job.controlPath, { force: true }).catch(() => {});
  }
}

function serializeDanbooruDatasetGeneratorJob(job: DanbooruDatasetGeneratorJob) {
  return {
    ok: true,
    id: job.id,
    mode: job.mode,
    running: job.running,
    paused: job.paused,
    stopRequested: job.stopRequested,
    status: job.status,
    startedAt: job.startedAt,
    finishedAt: job.finishedAt,
    exitCode: job.exitCode,
    error: job.error,
    outputPath: job.outputPath,
    stdout: job.stdout,
    stderr: job.stderr,
    preview: job.preview,
    previewBrowsing: true,
    args: job.args,
    ratePercent: job.ratePercent,
    progress: job.progress,
  };
}

async function handleBooruDatasetGeneratorRun(req: Request): Promise<Response> {
  try {
    const body = await req.json().catch(() => ({})) as Record<string, unknown>;
    const command = await buildDanbooruDatasetGeneratorCommand(body);
    pruneDanbooruDatasetGeneratorJobs();
    const outputKey = normalizePathForCompare(command.outFile);
    let active = 0;
    let duplicate = pendingDatasetGeneratorOutputs.has(outputKey);
    for (const job of danbooruDatasetGeneratorJobs.values()) {
      if (!job.running) continue;
      active++;
      if (!duplicate) duplicate = normalizePathForCompare(job.outFile) === outputKey;
    }
    const admission = generationRules().forgeJobAdmission(active, pendingDatasetGeneratorOutputs.size, +duplicate);
    if (admission === 429) return json({ error: 'Too many dataset generator jobs are running.' }, 429);
    if (admission === 409) return json({ error: 'A dataset generator is already writing this output file.' }, 409);
    const id = crypto.randomUUID();
    const controlPath = join(USER_DIR, 'Temp', 'danbooru-dataset-generator', `${id}.json`);
    pendingDatasetGeneratorOutputs.add(outputKey);
    let ownsControl = false;
    try {
      await fs.mkdir(command.outputDir, { recursive: true });
      await fs.mkdir(dirname(controlPath), { recursive: true });
      await createCollectionControl(controlPath, command.ratePercent);
      ownsControl = true;
      const job: DanbooruDatasetGeneratorJob = {
        id,
        mode: command.mode,
        outFile: command.outFile,
        outputPath: toClientPath(command.outFile),
        controlPath,
        args: [...command.args, '--control-file', controlPath],
        stdout: '',
        stderr: '',
        preview: '',
        running: true,
        paused: false,
        stopRequested: false,
        status: 'running',
        startedAt: Date.now(),
        finishedAt: null,
        exitCode: null,
        error: '',
        animaArtistTokens: command.animaArtistTokens,
        tagCategory: command.tagCategory,
        ratePercent: command.ratePercent,
        progress: null,
        progressBuffer: '',
        process: null,
      };
      danbooruDatasetGeneratorJobs.set(id, job);
      ownsControl = false; // The running job now owns cleanup.
      void runDanbooruDatasetGeneratorJob(job);
      return json(serializeDanbooruDatasetGeneratorJob(job));
    } catch (error) {
      if (ownsControl) await fs.rm(controlPath, { force: true }).catch(() => undefined);
      throw error;
    } finally {
      pendingDatasetGeneratorOutputs.delete(outputKey);
    }
  } catch (error: any) {
    console.error('[Booru] Dataset generator error:', error);
    return json({ error: error?.message || 'Danbooru Dataset Generator failed' }, 500);
  }
}

async function handleBooruDatasetGeneratorStatus(url: URL): Promise<Response> {
  const id = String(url.searchParams.get('id') || '').trim();
  const job = id ? danbooruDatasetGeneratorJobs.get(id) : latestCollection(danbooruDatasetGeneratorJobs.values());
  if (!id && !job) return json({ ok: true, job: null });
  if (!job) return json({ error: 'Generator job not found' }, 404);
  if (url.searchParams.has('previewPage')) {
    try {
      const previewPage = await readDatasetPreview(job.outFile, Number(url.searchParams.get('previewPage')), String(url.searchParams.get('previewQuery') || ''));
      return json({ ok: true, id: job.id, previewPage });
    } catch (error: any) {
      return json({ ok: false, error: error?.message || 'Could not read the collection preview.' }, 409);
    }
  }
  await updateDanbooruDatasetGeneratorPreview(job).catch(() => {});
  return json(serializeDanbooruDatasetGeneratorJob(job));
}

async function handleBooruDatasetGeneratorControl(req: Request): Promise<Response> {
  try {
    const body = await req.json().catch(() => ({})) as Record<string, unknown>;
    const id = String(body.id || '').trim();
    const action = String(body.action || '').trim().toLowerCase();
    const job = danbooruDatasetGeneratorJobs.get(id);
    if (!job) return json({ error: 'Generator job not found' }, 404);
    const result = await controlCollection(job, action, body.ratePercent);
    if (result === 'invalid') return json({ error: 'Action must be pause, resume, stop, or speed.' }, 400);
    if (result === 'rate') return json({ error: 'Speed must be between 10 and 100 percent.' }, 400);
    if (result === 'stop') {
      setTimeout(() => {
        if (!job.running || !job.process) return;
        try {
          job.process.kill();
        } catch {
          // The cooperative stop may have already completed.
        }
      }, 5000);
    }

    return json(serializeDanbooruDatasetGeneratorJob(job));
  } catch (error: any) {
    return json({ error: error?.message || 'Failed to control generator job' }, 500);
  }
}

const {
  getDefaultOutputRootPath,
  getResolvedTrashStorageDir,
  normalizeOutputPathInput,
  resolvePathCandidate,
  getConfiguredExternalRoots,
  isPathInsideAllowedRoots,
  toClientPath,
  sanitizeDatasetSegment,
  sanitizeDatasetRelativePath,
  resolveDatasetPathSafe,
  resolvePath: resolveRuntimePath,
  isAbsolutePathInput,
} = createRuntimePathHelpers({
  rootDir: ROOT_DIR,
  comfyOutputRoot: COMFY_OUTPUT_ROOT,
  legacyOutputRoot: LEGACY_OUTPUT_ROOT,
  trashRoot: TRASH_ROOT,
  datasetsRelativeRoot: 'User/Datasets',
});

function resolvePath(...args: Parameters<typeof resolveRuntimePath>): ReturnType<typeof resolveRuntimePath> {
  // Legacy synchronous callers cannot grant remote access.
  return currentGalleryPathPolicy() ? null : resolveRuntimePath(...args);
}

async function resolveRequestPath(...args: Parameters<typeof resolveRuntimePath>) {
  const resolved = resolveRuntimePath(...args);
  return resolved && await isGalleryPathPolicyAllowed(resolved.fullPath) ? resolved : null;
}

const resolveDatasetConceptPathSafe = (dataset: string, concept: string) =>
  resolveDatasetConceptPath(dataset, concept, resolveDatasetPathSafe);

const legacyDatasets = createLegacyDatasetRoutes({
  datasetsDir: join(ROOT_DIR, 'User', 'Datasets'), json, readJsonObject, pathAccessible,
  resolveDatasetPathSafe, resolveDatasetConceptPathSafe, saveCaption: blood.saveCaption,
  loadStoredApiKeys, updateStoredApiKeys, maskCivitaiToken,
  fetchImage: fetchDatasetImportImage, saveImage: saveDatasetImportedImage,
});

const datasetArchiveBuilds = new Set<string>();

const MODEL_MANAGER_MEDIA_CACHE_DIR = join(USER_DIR, 'Cache', 'ModelManagerMedia');
const MODEL_SNAPSHOT_SUFFIX = '.umbra-model.json';
const MODEL_THUMB_PREFIX = '.umbra-model-thumb';
const MODEL_INSPECTION_SUFFIX = '.umbra-model-inspection.txt';
const MODEL_ARTIFACT_DIR = '.umbra';

async function pathAccessible(path: string) {
  return fs.access(path).then(() => true, () => false);
}

function datasetImageStemCollisionMessage(imageName: string, sibling: string): string {
  return `${imageName} and ${sibling} share the name before their extensions. Rename one image before editing captions.`;
}

function resolveDatasetImportSourcePath(rawPath: unknown): string | null {
  const inputPath = String(rawPath || '').trim();
  if (!inputPath || inputPath.includes('\0')) return null;
  const resolved = resolvePath(inputPath, { allowOutsideRoot: true });
  return resolved?.fullPath || null;
}

const copyLocalImageIntoDatasetConcept = createLocalDatasetImport({
  sanitizeDatasetSegment, detectDatasetImportImage, resolveAllowedGalleryPath,
  booruSourceSidecar, normalizeBooruMediaUrl, inspectDatasetImportSidecars, saveDatasetImageSnapshot,
});

const datasetIntake = createDatasetIntake({
  json, readJsonObject, resolveDatasetConceptPathSafe, resolveDatasetImportSourcePath,
  resolveAllowedGalleryPath, detectDatasetImportImage, copyLocalImageIntoDatasetConcept,
  validationError: error => error instanceof DatasetImportImageValidationError,
});

const MODEL_MANAGER_CIVITAI_TIMEOUT_MS = 20000;
const MODEL_MANAGER_ROOTS: Array<{
  key: ModelRootDescriptor['key'];
  label: string;
  path: string;
  requiresPath?: string;
}> = [
  { key: 'user', label: 'User Models', path: 'User/Models' },
  { key: 'comfyui', label: 'ComfyUI Models', path: 'Tools/ComfyUI/models' },
  {
    key: 'aitoolkit',
    label: 'AI-Toolkit Output',
    path: 'Tools/AI-Toolkit/output',
    requiresPath: 'Tools/AI-Toolkit',
  },
];

function normalizePathForCompare(input: string): string {
  const normalized = resolve(String(input || '')).replace(/\\/g, '/').replace(/\/+$/, '');
  return process.platform === 'win32' ? normalized.toLowerCase() : normalized;
}

function isPathInsideDirectory(baseDir: string, targetPath: string): boolean {
  const base = normalizePathForCompare(baseDir);
  const target = normalizePathForCompare(targetPath);
  if (!base || !target) return false;
  return target === base || target.startsWith(`${base}/`);
}

function toRecord(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  return value as Record<string, unknown>;
}

async function getModelManagerRootsResolved(): Promise<ModelRootDescriptor[]> {
  const available = await intakeRoots(MODEL_MANAGER_ROOTS,
    path => resolvePath(path, { allowOutsideRoot: true }), pathAccessible);
  return available.map(({ key, fullPath }) => {
    const root = MODEL_MANAGER_ROOTS.find(item => item.key === key)!;
    return { key: root.key, label: root.label, path: root.path, fullPath };
  });
}

async function modelRootPaths() {
  return (await getModelManagerRootsResolved()).map(root => root.fullPath);
}

async function resolveModelManagerPath(inputPath: string): Promise<{
  clientPath: string;
  fullPath: string;
} | null> {
  const normalizedInput = String(inputPath || '').trim();
  if (!normalizedInput) return null;
  const resolved = resolvePath(normalizedInput, { allowOutsideRoot: true });
  if (!resolved) return null;
  if (!await resolveAllowedExistingGalleryPath(resolved.fullPath, await modelRootPaths())) return null;
  return {
    clientPath: toClientPath(resolved.fullPath),
    fullPath: resolved.fullPath,
  };
}

async function resolveModelManagerMutationSources(
  paths: string[], mode: ModelManagerFsTransferMode | 'delete', destination = '',
) {
  const invalid = (error: string) => ({ sources: [], error });
  // These operations are host-only. Canonicalize the configured roots once.
  if (currentGalleryPathPolicy()) return invalid('Invalid source path');
  const roots = await modelRootPaths();
  const authorize = await createGalleryPathAuthorizer(roots);
  const protectedRoots = new Set<string>();
  for (const root of roots) {
    const physicalRoot = await authorize(root);
    if (!physicalRoot) return invalid('Invalid model root path');
    protectedRoots.add(normalizePathForCompare(physicalRoot));
  }
  const resolved: Array<{ clientPath: string; fullPath: string }> = [];
  const selectionPaths: string[] = [];
  for (const path of paths) {
    const input = String(path || '').trim();
    const source = input && resolvePath(input, { allowOutsideRoot: true });
    if (!source) return invalid('Invalid source path');
    const physical = await authorize(source.fullPath);
    if (!physical || !await fs.stat(source.fullPath).catch(() => null)) return invalid('Invalid source path');
    if (protectedRoots.has(normalizePathForCompare(physical))) return invalid('Model root folders cannot be modified');
    // Compare authorized parents so aliases of one directory agree. A
    // symlink leaf remains its own entry, distinct from the linked file.
    const parent = mode === 'delete' ? dirname(source.fullPath) : await authorize(dirname(source.fullPath));
    if (!parent) return invalid('Invalid model source folder');
    selectionPaths.push(normalizePathForCompare(join(parent, basename(source.fullPath))));
    resolved.push({ clientPath: toClientPath(source.fullPath), fullPath: source.fullPath });
  }
  if (destination) {
    const stat = await fs.stat(destination).catch(() => null);
    if (stat && !stat.isDirectory()) return invalid('Destination must be a folder');
  }
  const target = destination && await authorize(destination);
  if (destination && !target) return invalid('Invalid model destination folder');
  const plan = await selectModelFiles(mode, selectionPaths, target ? normalizePathForCompare(target) : '');
  if (plan.message) return invalid(plan.message);
  return { sources: plan.indices.map(i => resolved[i]), error: null };
}

function getPreferredModelSnapshotFullPath(fullPath: string): string {
  return join(dirname(fullPath), MODEL_ARTIFACT_DIR, `${basename(fullPath)}${MODEL_SNAPSHOT_SUFFIX}`);
}

function getPreferredModelInspectionReportFullPath(fullPath: string): string {
  return join(dirname(fullPath), MODEL_ARTIFACT_DIR, `${basename(fullPath)}${MODEL_INSPECTION_SUFFIX}`);
}

async function assertModelManagerArtifactPath(fullPath: string): Promise<void> {
  if (!await resolveAllowedExistingGalleryPath(fullPath, await modelRootPaths())) {
    throw new Error('Invalid model artifact path');
  }
}

async function isRegularModelArtifactDirectory(fullPath: string, roots: string[]): Promise<boolean> {
  const stat = await fs.lstat(fullPath).catch(() => null);
  if (!stat?.isDirectory() || stat.isSymbolicLink()) return false;
  const physical = await resolveAllowedExistingGalleryPath(fullPath, roots);
  if (!physical) return false;
  const physicalParent = await fs.realpath(dirname(fullPath)).catch(() => null);
  return Boolean(physicalParent && normalizePathForCompare(dirname(physical)) === normalizePathForCompare(physicalParent));
}

async function getRegularModelArtifactStat(fullPath: string, roots: string[]): Promise<BigIntStats | null> {
  if (basename(dirname(fullPath)) === MODEL_ARTIFACT_DIR
    && !await isRegularModelArtifactDirectory(dirname(fullPath), roots)) return null;
  if (!await resolveAllowedExistingGalleryPath(fullPath, roots)) return null;
  const stat = await fs.lstat(fullPath, { bigint: true }).catch(() => null);
  return stat?.isFile() && !stat.isSymbolicLink() ? stat : null;
}

function modelArtifactAccess(roots: string[]) {
  return {
    regular: (path: string) => getRegularModelArtifactStat(path, roots),
    directory: (path: string) => isRegularModelArtifactDirectory(path, roots),
  };
}

async function expandModelArtifactPaths(fullPaths: string[]): Promise<string[]> {
  const dedup = new Set<string>();
  const roots = await modelRootPaths();
  const observations = await observeModelFiles(fullPaths, modelArtifactAccess(roots));
  if (currentGalleryPathPolicy()) throw new Error('Invalid model source path');
  const authorize = await createGalleryPathAuthorizer(roots);
  for (const fullPath of fullPaths) {
    if (!await authorize(fullPath)) throw new Error('Invalid model source path');
    dedup.add(fullPath);
    for (const entry of observations.get(fullPath) ?? []) {
      if (modelFileRevision(await getRegularModelArtifactStat(entry.oldPath, roots)) !== entry.revision) {
        throw new Error('Model artifact changed before deletion');
      }
      dedup.add(entry.oldPath);
    }
  }
  return Array.from(dedup);
}

type ModelManagerTransferItem = {
  sourcePath: string;
  sourceStamp?: string;
  sourceAlias?: string;
  sourceFullPath: string;
  targetFullPath?: string;
};
class InvalidModelManagerTransferTargetError extends Error {}

async function buildModelManagerTransferItems(
  fullPaths: string[],
  destinationFullPath: string,
): Promise<ModelManagerTransferItem[]> {
  if (currentGalleryPathPolicy()) throw new InvalidModelManagerTransferTargetError('Invalid transfer scope');
  const roots = await modelRootPaths();
  const eligible = fullPaths.filter(path => roots.some(root => isPathInsideDirectory(root, path)));
  const observations = await observeModelFiles(eligible, modelArtifactAccess(roots));
  const plans = await planModelManagerTransferTargets(destinationFullPath,
    eligible.map(path => ({ path, artifacts: observations.get(path) ?? [] })));
  const authorize = await createGalleryPathAuthorizer(roots);
  const items: ModelManagerTransferItem[] = [];
  for (const item of plans) {
    // Preserve a link leaf while pinning any authorized model root alias.
    const parent = await authorize(dirname(item.sourceFullPath));
    if (!parent || !await authorize(item.sourceFullPath) || !await authorize(item.targetFullPath)) {
      throw new InvalidModelManagerTransferTargetError('Model transfer target leaves a model root');
    }
    const sourceFullPath = join(parent, basename(item.sourceFullPath));
    items.push({ ...item, sourceFullPath, sourceAlias: item.sourceFullPath !== sourceFullPath ? item.sourceFullPath : undefined,
      sourcePath: toClientPath(item.sourceFullPath) });
  }
  return items;
}

async function inspectModelManagerModelFile(modelFullPath: string) {
  const ext = extname(modelFullPath).toLowerCase();
  if (ext !== '.safetensors' && ext !== '.gguf') {
    throw new Error('Local metadata inspection supports .safetensors and .gguf files only');
  }
  const roots = await modelRootPaths();
  const revision = async (path: string) => modelFileRevision(await getRegularModelArtifactStat(path, roots));
  const source = await revision(modelFullPath);
  if (!source) throw new Error('Invalid model source path');
  const metadata = await readModelMetadata(modelFullPath);
  if (!metadata || Object.keys(metadata).length <= 0) {
    throw new Error('No embedded metadata was found in this model file');
  }
  const format = ext === '.gguf' ? 'gguf' : 'safetensors';
  const { summary, report } = await inspectModelMetadata(metadata, format);
  const artifactDir = join(dirname(modelFullPath), MODEL_ARTIFACT_DIR);
  await assertModelManagerArtifactPath(artifactDir);
  const reportPath = getPreferredModelInspectionReportFullPath(modelFullPath);
  const preferredSnapshotPath = getPreferredModelSnapshotFullPath(modelFullPath);
  await assertModelManagerArtifactPath(reportPath);
  await assertModelManagerArtifactPath(preferredSnapshotPath);
  await fs.mkdir(artifactDir, { recursive: true });
  if (!await isRegularModelArtifactDirectory(artifactDir, roots)) throw new Error('Invalid model artifact directory');
  const reportBefore = await revision(reportPath);
  const snapshotBefore = await revision(preferredSnapshotPath);
  const publish = (path: string, text: string, before: string | null) =>
    publishModelInspection(path, text, !before, async () => {
      if (!await isRegularModelArtifactDirectory(artifactDir, roots) ||
          await revision(modelFullPath) !== source || await revision(path) !== before) {
        throw new Error('Model or companion changed during inspection');
      }
    });
  let snapshot = snapshotBefore ? await readModelSnapshotPayload(preferredSnapshotPath) : null;
  if (!snapshot) {
    snapshot = {
      snapshotVersion: 1,
      source: 'local',
      model: { id: 0, name: basename(modelFullPath).replace(/\.(safetensors|gguf)$/i, '') },
      version: { id: 0, baseModel: summary.base.baseModel || summary.base.sdModelName || '' },
      file: { name: basename(modelFullPath) },
    };
  }
  snapshot.source = String(snapshot.source || 'local');
  snapshot.localInspection = {
    reportPath: toClientPath(reportPath),
    capturedAt: Date.now(),
    summary,
  };
  snapshot.localMetadata = metadata;
  if (snapshot.source === 'local') {
    snapshot.metadata = metadata;
    snapshot.model = { ...toRecord(snapshot.model), name: basename(modelFullPath).replace(/\.(safetensors|gguf)$/i, '') };
    snapshot.version = { ...toRecord(snapshot.version), baseModel: summary.base.baseModel || summary.base.sdModelName || '' };
    snapshot.file = { ...toRecord(snapshot.file), name: basename(modelFullPath) };
  } else {
    snapshot.metadata = snapshot.metadata ?? metadata;
  }
  const serialized = JSON.stringify(snapshot, null, 2);
  await publish(reportPath, report(modelFullPath), reportBefore);
  await publish(preferredSnapshotPath, serialized, snapshotBefore);
  await modelIndexWorkerService.invalidatePaths([modelFullPath, dirname(modelFullPath), reportPath, preferredSnapshotPath]);
  return {
    success: true,
    reportPath: toClientPath(reportPath),
    summary,
    rawKeyCount: summary.rawKeyCount,
  };
}

async function readModelSnapshotPayload(snapshotPath: string): Promise<Record<string, unknown> | null> {
  try {
    if (!await getRegularModelArtifactStat(snapshotPath, await modelRootPaths())) return null;
    const raw = await fs.readFile(snapshotPath, 'utf8');
    const parsed = JSON.parse(String(raw || '{}'));
    const payload = toRecord(parsed);
    return Object.keys(payload).length > 0 ? payload : null;
  } catch {
    return null;
  }
}

async function readCivitaiRecord(endpoint: string, headers: Headers) {
  const response = await fetch('https://civitai.com/api/v1/' + endpoint, {
    headers, signal: AbortSignal.timeout(MODEL_MANAGER_CIVITAI_TIMEOUT_MS),
  });
  if (!response.ok) {
    await response.body?.cancel().catch(() => {});
    return null;
  }
  return toRecord(await response.json().catch(() => ({})));
}

async function fetchCivitaiSnapshotByHash(hashValue: string) {
  const { name, status } = await catalogLookup('hash', hashValue);
  if (status !== 200) return null;
  const headers = await buildModelManagerCivitaiHeaders();
  headers.set('Content-Type', 'application/json');
  const version = await readCivitaiRecord('model-versions/by-hash/' + encodeURIComponent(name), headers);
  const parent = Number(version?.modelId);
  if (!version || !Number.isFinite(parent) || parent <= 0) return null;
  const model = await readCivitaiRecord('models/' + encodeURIComponent(String(parent)), headers);
  return model && reconcileModelSnapshot([model], [name], 'hash', name, version);
}

async function fetchCivitaiSnapshotByName(path: string, hashes: string[]) {
  const { name, search } = await catalogLookup('name', basename(path), undefined, { path, count: hashes.length });
  if (!search) return null;
  const headers = await buildModelManagerCivitaiHeaders();
  headers.set('Content-Type', 'application/json');
  const result = await readCivitaiRecord('models?' + search, headers);
  return reconcileModelSnapshot(Array.isArray(result?.items) ? result.items : [], hashes, 'name', name);
}

async function prepareModelRecoveryThumbnail(model: string, snapshot: Record<string, unknown>) {
  const url = await modelPreviewUrl(snapshot, 'repair');
  if (!url) return null;
  return modelMedia.slot(async () => {
    const { bytes, mimeType } = await fetchModelMedia(url, await getModelManagerCivitaiToken(), {
      timeoutMs: MODEL_MANAGER_CIVITAI_TIMEOUT_MS,
    });
    const extension = modelMediaExtension(mimeType, true);
    if (!extension) return null;
    return { path: join(dirname(model), MODEL_ARTIFACT_DIR, basename(model) + MODEL_THUMB_PREFIX + extension), bytes };
  });
}

function modelFileMutation(roots: string[]) {
  return {
    roots, key: normalizePathForCompare, index: modelIndexWorkerService,
    rename: (request: { oldFullPath: string; newFullPath: string; expectedRevision: string }) => fsWorkerService.rename(request),
  };
}

async function reconcileModelManagerFolder(fullPath: string, options: { recoverFromCivitai?: boolean } = {}) {
  return reconcileModelFolder(fullPath, {
    ...modelFileMutation(await modelRootPaths()),
    metadata: path => readModelMetadata(path, true),
    recovery: options.recoverFromCivitai ? {
      hash: hashModelFile, byHash: fetchCivitaiSnapshotByHash, byName: fetchCivitaiSnapshotByName,
      preview: prepareModelRecoveryThumbnail,
    } : undefined,
  });
}

async function reconcileModelManagerFolderRecursive(fullPath: string, options: { recoverFromCivitai?: boolean } = {}) {
  const rootStat = await fs.stat(fullPath);
  const rootFolder = rootStat.isDirectory() ? fullPath : dirname(fullPath);
  const folders = await modelIndexWorkerService.repairFolders(rootFolder);
  let repaired = 0;
  let recovered = 0;
  let recoveredByName = 0;
  let scanned = 0;
  for (const folder of folders) {
    const result = await reconcileModelManagerFolder(join(rootFolder, folder), options);
    repaired += Number(result.repaired || 0);
    recovered += Number(result.recovered || 0);
    recoveredByName += Number(result.recoveredByName || 0);
    scanned += Number(result.scanned || 0);
  }
  return {
    success: true,
    recursive: true,
    folders: folders.length,
    repaired,
    recovered,
    recoveredByName,
    scanned,
  };
}


function normalizeGalleryPortablePath(value: unknown): string {
  const normalized = normalizeGalleryDirectoryPath(value);
  if (!normalized) return '';
  const resolved = resolvePathCandidate(normalized);
  if (isPathInsideDirectory(ROOT_DIR, resolved)) {
    return toClientPath(resolved);
  }
  return normalized;
}

function normalizeGalleryPortablePathArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const next: string[] = [];
  const seen = new Set<string>();
  for (const entry of value) {
    const normalized = normalizeGalleryPortablePath(entry);
    if (!normalized) continue;
    const key = normalized.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    next.push(normalized);
  }
  return next;
}

function normalizeGalleryFolderThumbnails(value: unknown): Record<string, string> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const next: Record<string, string> = {};
  for (const [folderPath, imagePath] of Object.entries(value as Record<string, unknown>)) {
    const normalizedFolder = normalizeGalleryPortablePath(folderPath);
    const normalizedImage = normalizeGalleryPortablePath(imagePath);
    if (!normalizedFolder || !normalizedImage) continue;
    next[normalizedFolder] = normalizedImage;
  }
  return next;
}

function normalizeGalleryAppSettingsForStorage(settings: Record<string, unknown>): Record<string, unknown> {
  const next = { ...(settings || {}) };
  if (Object.prototype.hasOwnProperty.call(next, 'library.pinnedFolders')) {
    next['library.pinnedFolders'] = normalizeGalleryPortablePathArray(next['library.pinnedFolders']);
  }
  if (Object.prototype.hasOwnProperty.call(next, 'library.recentFolders')) {
    next['library.recentFolders'] = normalizeGalleryPortablePathArray(next['library.recentFolders']);
  }
  if (Object.prototype.hasOwnProperty.call(next, 'library.externalRoots')) {
    next['library.externalRoots'] = normalizeGalleryPortablePathArray(next['library.externalRoots']);
  }
  if (Object.prototype.hasOwnProperty.call(next, 'library.folderThumbnails')) {
    next['library.folderThumbnails'] = normalizeGalleryFolderThumbnails(next['library.folderThumbnails']);
  }
  return next;
}

function getVideoRoutePolicy(): UmbraVideoRoutePolicy {
  return normalizeVideoRoutePolicy(settingsManager.getAppSettings()['video.routePolicy']);
}

function handleVideoRoutePolicySettingChange(previous: Record<string, unknown>) {
  if (normalizeVideoRoutePolicy(previous['video.routePolicy']) === getVideoRoutePolicy()) return;
  // Changing a route policy never resumes existing jobs. A deliberate Resume
  // remains required, including after restoring the legacy routes.
  if (powerPrompterQueueControllerState.requests.some((request) => request.prompts.some((prompt) =>
    ['pending', 'submitting', 'running'].includes(prompt.status) && (prompt.generation.mediaType === 'video'
      || ['txt2vid', 'img2vid', 'ref2vid', 'vid2vid'].includes(request.pipeline?.feature))))) {
    backendPowerPrompterPauseIntentEpoch += 1;
    powerPrompterQueueControllerState.paused = true;
  }
  broadcastPowerPrompterQueueControllerSnapshot('video_route_policy_changed');
}

function normalizeAppSettingsForClient(settings: Record<string, unknown>): Record<string, unknown> {
  const normalizedSettings = normalizeGalleryAppSettingsForStorage(settings);
  return {
    ...normalizedSettings,
    ...(process.env.UMBRA_COMFY_PORT?.trim()
      ? { 'comfyui.url': getComfyHttpBaseUrl(getComfyProxyTarget()) }
      : {}),
    'video.routePolicy': normalizeVideoRoutePolicy(settings['video.routePolicy']),
    'library.defaultComfyOutputRoot': toClientPath(resolvePathCandidate(getDefaultOutputRootPath())),
  };
}

async function validateRequestedTrashStorageSetting(raw: unknown, deadline: number): Promise<string | null> {
  const configured = typeof raw === 'string' ? raw.trim() : '';
  const storageDir = configured ? resolvePathCandidate(configured) : join(ROOT_DIR, 'User', 'Trash');
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const wait = remainingPreferenceWait(deadline);
    return await Promise.race([
      trashRoutes.validateTrashStorageDirectory({ ROOT_DIR, USER_DIR }, storageDir),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new CoreError('Trash storage is busy. Retry the save.', 503)), wait);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

const {
  getSystemStats,
  getCachedSystemStats,
  refreshSystemStats,
  stopSystemStatsSampler,
} = createSystemStatsService();

// ============================================
// CORS & RESPONSE HELPERS
// ============================================
const DEFAULT_CORS_ORIGIN = buildListenerOrigin(HOST, PORT);
const corsOriginContext = new AsyncLocalStorage<string>();

function getRemoteConfiguredCorsOrigins(settings = loadRemoteConnectionSettings()): Set<string> {
  return new Set([
    ...settings.allowedOrigins,
    normalizeOrigin(settings.manualLanUrl),
    normalizeOrigin(settings.tailscaleHttpsUrl),
    normalizeOrigin(settings.reverseProxyUrl),
    normalizeOrigin(settings.publicBaseUrl),
  ].filter(Boolean));
}

function resolveCorsOrigin(rawOrigin: unknown, req?: Request): string {
  const origin = String(rawOrigin || '').trim();
  const normalized = normalizeOrigin(origin);
  if (!normalized) return '';
  const same = !!req && normalizeOrigin(req.url) === normalized;
  let visible = false, probe = false;
  if (req && !same) {
    const url = new URL(req.url);
    visible = getRequestVisibleOrigin(req, url) === normalized;
    probe = !visible && isHostConnectivityProbeOrigin(normalized, url.pathname, req.method, PORT);
  }
  return corsOrigin(origin, normalized, IS_UMBRA_DEV_MODE, IS_LAN_BIND, same, visible, probe,
    () => getRemoteConfiguredCorsOrigins().has(normalized));
}

function createCorsHeadersForOrigin(origin: string): Record<string, string> {
  return {
    'Access-Control-Allow-Origin': origin || DEFAULT_CORS_ORIGIN,
    'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Umbra-Extras-Cancel-Id',
    'Access-Control-Allow-Credentials': 'true',
    'Vary': 'Origin',
  };
}

const corsHeaders = createCorsHeadersForOrigin(DEFAULT_CORS_ORIGIN);

function getCorsHeaders(): Record<string, string> {
  return createCorsHeadersForOrigin(corsOriginContext.getStore() || DEFAULT_CORS_ORIGIN);
}

type JsonResponseInit = Omit<ResponseInit, 'headers'> & { headers?: ResponseInit['headers'] | Record<string, string | string[]> };

// Portable User/Outputs paths predate configurable output roots. Authorize
// the original location first, then the current mapping. The native reader
// opens the approved file without following a replacement symlink.
async function resolveEditorLegacy(imagePath: string): Promise<string | null> {
  const original = resolve(ROOT_DIR, imagePath + '.umbra');
  const mapped = resolvePath(imagePath + '.umbra')?.fullPath;
  const roots = getGalleryTransferAllowedRoots();
  for (const candidate of new Set([original, mapped])) {
    if (!candidate || !isPathInsideAllowedRoots(candidate)) continue;
    const allowed = await resolveAllowedGalleryPath(candidate, roots);
    if (allowed && (await fs.lstat(allowed).catch(() => null))?.isFile()) return allowed;
  }
  return null;
}

function editorStorageError(error: Error): Response {
  return isSqliteBusy(error) || (error instanceof CoreError && error.status === 503)
    ? json({ error: 'Studio storage is busy. Please retry.', retryable: true }, 503)
    : json({ error: error.message }, error instanceof CoreError ? error.status : 500);
}

function json(data: unknown, statusOrInit: number | JsonResponseInit = 200): Response {
  const init: JsonResponseInit = typeof statusOrInit === 'number'
    ? { status: statusOrInit }
    : { ...statusOrInit };

  const headers = new Headers(getCorsHeaders());
  if (init.headers) {
    const incoming = init.headers;
    if (incoming instanceof Headers) {
      incoming.forEach((value, key) => key.toLowerCase() === 'set-cookie' ? headers.append(key, value) : headers.set(key, value));
    } else if (Array.isArray(incoming)) {
      for (const [key, value] of incoming) {
        if (String(key).toLowerCase() === 'set-cookie') headers.append(String(key), String(value));
        else headers.set(String(key), String(value));
      }
    } else if (incoming && typeof incoming === 'object') {
      for (const [key, value] of Object.entries(incoming)) {
        if (value == null) continue;
        if (Array.isArray(value)) {
          for (const item of value) headers.append(String(key), String(item));
          continue;
        }
        headers.set(String(key), String(value));
      }
    }
  }
  headers.set('Content-Type', 'application/json');

  return new Response(JSON.stringify(data), {
    ...init,
    headers,
  });
}

// ============================================
// UMBRA REMOTE AUTH
// ============================================
const REMOTE_AUTH_DIR = join(USER_DIR, 'Config', 'UmbraRemote');
const REMOTE_AUTH_PATH = join(REMOTE_AUTH_DIR, 'auth.json');
const REMOTE_SETTINGS_PATH = REMOTE_BOOTSTRAP_SETTINGS_PATH;
const REMOTE_AUTH_COOKIE = 'umbra_remote_session';
const REMOTE_DEVICE_COOKIE = 'umbra_remote_device';
const REMOTE_DEVICE_TTL_MS = 180 * 24 * 60 * 60 * 1000;
const REMOTE_AUTH_PBKDF2_ITERATIONS = 210_000;
const REMOTE_PAIR_TOKEN_TTL_MS = 10 * 60 * 1000;
const REMOTE_PAIR_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;
const REMOTE_AUTH_REQUEST_MAX_BYTES = 16 * 1024;
const remoteLogin = new RemoteLogin();
const remoteSettingsFile = new RemoteFile('remote connection settings', REMOTE_SETTINGS_PATH,
  parsed => remoteSettingsFromFields(parsed as Partial<RemoteConnectionSettings>), defaultRemoteConnectionSettings);
const remoteAuthFile = new RemoteFile('auth config', REMOTE_AUTH_PATH, decodeRemoteAuthConfig, () => null);
const remoteWebSockets = new Set<ServerWebSocket<UmbraSocketData>>();
type RemoteConnectionMode = 'auto' | 'lan' | 'private-vpn' | 'reverse-proxy';

interface RemoteAuthSessionRecord {
  hash: string;
  deviceId?: string;
  createdAt: number;
  expiresAt: number;
}

interface RemoteAuthDeviceRecord {
  id: string;
  label: string;
  userAgent: string;
  remoteAddress: string;
  trusted: boolean;
  createdAt: number;
  lastSeenAt: number;
  lastAuthenticatedAt: number;
}

interface RemoteAuthPairTokenRecord {
  hash: string;
  label: string;
  createdAt: number;
  expiresAt: number;
}

interface RemoteAuthConfig {
  version: 1;
  username: string;
  salt: string;
  passwordHash: string;
  iterations: number;
  createdAt: number;
  updatedAt: number;
  sessions?: RemoteAuthSessionRecord[];
  devices?: RemoteAuthDeviceRecord[];
  pairTokens?: RemoteAuthPairTokenRecord[];
}

interface RemoteConnectionSettings {
  version: 1;
  enabled: boolean;
  bindHost: string;
  port: number;
  preferredMode: RemoteConnectionMode;
  manualLanUrl?: string;
  tailscaleHttpsUrl?: string;
  reverseProxyUrl?: string;
  publicBaseUrl?: string;
  allowedOrigins: string[];
  preferHttps: boolean;
  hideHttpWhenHttpsAvailable: boolean;
  trustProxyHeaders: boolean;
  requireRemoteAuth: boolean;
  sessionTtlDays: number;
  updatedAt: number;
}

function normalizeRemoteUrl(value: unknown, secure = false): string {
  const raw = String(value || '').trim();
  if (!raw) return '';
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'https:' && (secure || parsed.protocol !== 'http:')) return '';
    parsed.hash = '';
    parsed.pathname = parsed.pathname === '/' ? '' : parsed.pathname.replace(/\/+$/, '');
    return parsed.toString().replace(/\/$/, '');
  } catch {
    return '';
  }
}

function normalizeOrigin(value: unknown): string {
  const raw = String(value || '').trim();
  if (!raw) return '';
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
    return parsed.origin;
  } catch {
    return '';
  }
}

function normalizeAllowedOrigins(value: unknown): string[] {
  const rawValues = Array.isArray(value)
    ? value
    : String(value || '').split(/[\n,]/);
  return Array.from(new Set(rawValues.map(normalizeOrigin).filter(Boolean)));
}

function remoteSettingsFromFields(
  raw: Partial<RemoteConnectionSettings>, submittedAt?: number, restricted = false,
): RemoteConnectionSettings {
  const saved = submittedAt === undefined;
  const plan = connectionFields(raw.preferredMode, raw.enabled, raw.trustProxyHeaders, saved, restricted);
  const origins = originSettings(raw, saved, plan.custom);
  return {
    version: 1,
    enabled: plan.enabled,
    bindHost: normalizeBindHost(raw.bindHost, HOST),
    port: clampPort(raw.port || PORT, PORT),
    preferredMode: plan.preferredMode,
    manualLanUrl: origins.custom ? normalizeRemoteUrl(raw.manualLanUrl) : '',
    tailscaleHttpsUrl: normalizeRemoteUrl(raw.tailscaleHttpsUrl, true),
    reverseProxyUrl: origins.custom ? normalizeRemoteUrl(raw.reverseProxyUrl, true) : '',
    publicBaseUrl: normalizeRemoteUrl(origins.publicUrl, true),
    allowedOrigins: origins.custom ? normalizeAllowedOrigins(raw.allowedOrigins) : [],
    preferHttps: origins.preferHttps,
    hideHttpWhenHttpsAvailable: origins.hideHttpWhenHttpsAvailable,
    trustProxyHeaders: plan.trustProxyHeaders,
    requireRemoteAuth: origins.requireRemoteAuth,
    sessionTtlDays: normalizeSessionTtlDays(raw.sessionTtlDays),
    updatedAt: submittedAt ?? Number(raw.updatedAt || 0),
  };
}

function loadRemoteConnectionSettings(): RemoteConnectionSettings {
  return remoteSettingsFile.latest();
}

function defaultRemoteConnectionSettings(): RemoteConnectionSettings {
  return {
    version: 1,
    enabled: false,
    bindHost: HOST,
    port: PORT,
    preferredMode: 'auto',
    allowedOrigins: [],
    preferHttps: true,
    hideHttpWhenHttpsAvailable: true,
    trustProxyHeaders: false,
    requireRemoteAuth: true,
    sessionTtlDays: 7,
    updatedAt: 0,
  };
}

function saveRemoteConnectionSettings(settings: RemoteConnectionSettings): void {
  mkdirSync(REMOTE_AUTH_DIR, { recursive: true });
  writeFileSync(REMOTE_SETTINGS_PATH, `${JSON.stringify(settings, null, 2)}\n`, 'utf-8');
  remoteSettingsFile.published();
  revalidateRemoteWebSockets(undefined, settings);
}

type RequestIpServer = {
  requestIP?: (request: Request) => { address?: string | null } | null;
};

function normalizeIpAddress(value: unknown): string {
  const raw = String(value || '').trim().toLowerCase().replace(/^\[/, '').replace(/\]$/, '');
  if (!raw) return '';
  const withoutScope = raw.split('%')[0] || '';
  if (withoutScope.startsWith('::ffff:')) return withoutScope.slice('::ffff:'.length);
  return withoutScope;
}

function normalizeRequestHostname(value: unknown): string {
  const raw = String(value || '').trim();
  if (!raw) return '';
  try {
    return new URL(`http://${raw}`).hostname.toLowerCase();
  } catch {
    return raw.replace(/:\d+$/, '').replace(/^\[|\]$/g, '').toLowerCase();
  }
}

function isLoopbackIpAddress(value: unknown): boolean {
  return listenerClass(normalizeIpAddress(value)) === 1;
}

function getLocalNetworkAddressSet(): Set<string> {
  const values = new Set<string>(['127.0.0.1', '::1', 'localhost']);
  const interfaces = os.networkInterfaces();
  for (const entries of Object.values(interfaces)) {
    for (const entry of entries || []) {
      const address = normalizeIpAddress(entry?.address);
      if (address) values.add(address);
    }
  }
  return values;
}

function isKnownUmbraListenerHost(hostname: string, local = getLocalNetworkAddressSet): boolean {
  const host = normalizeIpAddress(hostname);
  if (host === '0.0.0.0' || isLoopbackIpAddress(host)) return true;
  const computerName = os.hostname().toLowerCase();
  return host === computerName || host === `${computerName}.local` || local().has(host);
}

function isUmbraListenerTarget(targetUrl: URL): Promise<boolean> {
  return listenerTarget(targetUrl, PORT, isKnownUmbraListenerHost, host => lookupHostname(host, { all: true }));
}

function getRequestSocketAddress(req: Request, server?: RequestIpServer): string {
  try {
    return normalizeIpAddress(server?.requestIP?.(req)?.address || '');
  } catch {
    return '';
  }
}

function isTailscaleHostname(value: unknown): boolean {
  let host = '';
  try {
    host = new URL(String(value || '')).hostname.toLowerCase();
  } catch {
    host = normalizeRequestHostname(value);
  }
  return host.endsWith('.ts.net') || isTailscaleIpAddress(host);
}

function getRequestHostCandidates(req: Request, url: URL): string[] {
  return [
    url.hostname,
    req.headers.get('host'),
    req.headers.get('x-forwarded-host')?.split(',')[0]?.trim(),
  ].filter(Boolean).map(normalizeRequestHostname);
}

function getRequestAddressCandidates(req: Request, server?: RequestIpServer): string[] {
  return [
    req.headers.get('x-forwarded-for')?.split(',')[0]?.trim(),
    req.headers.get('x-real-ip')?.trim(),
    req.headers.get('cf-connecting-ip')?.trim(),
    getRequestSocketAddress(req, server),
  ].filter(Boolean).map(normalizeIpAddress);
}

function getRequestVisibleOrigin(req: Request, url: URL): string {
  const forwardedHost = req.headers.get('x-forwarded-host')?.split(',')[0]?.trim() || '';
  const host = forwardedHost || req.headers.get('host')?.trim() || url.host;
  if (!host) return '';
  const forwardedProto = req.headers.get('x-forwarded-proto')?.split(',')[0]?.trim().replace(/:$/, '').toLowerCase() || '';
  const protocol = forwardedProto
    || url.protocol.replace(':', '') || 'http';
  return normalizeOrigin(`${protocol}://${host}`);
}

function isTailscaleRequest(req: Request, url: URL, settings: RemoteConnectionSettings | undefined, server?: RequestIpServer): boolean {
  const socket = getRequestSocketAddress(req, server);
  return tailnetRequest(socket, isTailscaleIpAddress(socket), isLoopbackIpAddress(socket),
    () => getLocalNetworkAddressSet().has(socket),
    () => getRequestHostCandidates(req, url).some(isTailscaleHostname),
    () => (settings ?? loadRemoteConnectionSettings()).trustProxyHeaders,
    () => getRequestAddressCandidates(req, server).some(isTailscaleIpAddress));
}

const tailscaleDiscovery = createTailscaleDiscovery(async command => {
  const { stdout } = await execAsync(command, { timeout: 2500, windowsHide: true });
  return stdout;
});

function isVerifiedPublishedTailscaleRequest(req: Request, url: URL, settings: RemoteConnectionSettings | undefined, server?: RequestIpServer): Promise<boolean> {
  const socket = getRequestSocketAddress(req, server);
  return publishedTailnetPeer(socket, isLoopbackIpAddress(socket),
    () => getLocalNetworkAddressSet().has(socket),
    () => isTailscaleRequest(req, url, settings, server),
    () => {
      const peer = normalizeTailscalePeerIp(socket);
      return peer && isTailscaleIpAddress(peer) ? peer : '';
    },
    peer => tailscaleDiscovery.hasPeer(peer));
}

function isPublishedRemoteRequestAllowed(req: Request, url: URL, server?: RequestIpServer): boolean {
  if (IS_UMBRA_DEV_MODE) return true;
  if (isHostRequest(req, url, server)) return true;
  return isTailscaleRequest(req, url, undefined, server);
}

function isHostRequest(req: Request, url: URL, server?: RequestIpServer): boolean {
  return localListenerRequest(req, getRequestSocketAddress(req, server), getRequestHostCandidates(req, url),
    getLocalNetworkAddressSet, isKnownUmbraListenerHost, isTailscaleHostname, isLoopbackIpAddress);
}

function isRemoteRequest(req: Request, url: URL, server?: RequestIpServer): boolean {
  return !isHostRequest(req, url, server);
}

function withRemoteAdminGuard(req: Request, url: URL, server?: RequestIpServer): Response | null {
  if (isHostRequest(req, url, server)) return null;
  return json({ error: 'Remote administration is only available from the host browser.' }, 403);
}

function withRemoteAgentGuard(req: Request, url: URL, server?: RequestIpServer): Response | null {
  if (isPublishedRemoteRequestAllowed(req, url, server)) return null;
  return json({ error: 'Umbra agent access is available only to the host and trusted Umbra Remote clients.' }, 403);
}

function buildRemoteHealthCheckUrl(rawUrl: unknown): { baseUrl: string; checkUrl: string } | null {
  const baseUrl = normalizeRemoteUrl(rawUrl);
  if (!baseUrl) return null;
  try {
    const parsed = new URL(baseUrl);
    parsed.pathname = '/api/healthz/live';
    parsed.search = '';
    parsed.hash = '';
    return { baseUrl, checkUrl: parsed.toString() };
  } catch {
    return null;
  }
}

function parseTailscaleServeEnableUrl(text: string): string {
  return String(text || '').match(/https:\/\/login\.tailscale\.com\/f\/serve\?[^\s]+/)?.[0] || '';
}

async function testRemoteUrl(rawUrl: unknown): Promise<{
  ok: boolean;
  url: string;
  checkUrl: string;
  secure: boolean;
  status: number;
  latencyMs: number;
  error?: string;
}> {
  const target = buildRemoteHealthCheckUrl(rawUrl);
  if (!target) {
    return { ok: false, url: '', checkUrl: '', secure: false, status: 0, latencyMs: 0, error: 'Enter a valid http or https URL.' };
  }
  return {
    ok: false,
    url: target.baseUrl,
    checkUrl: target.checkUrl,
    secure: new URL(target.baseUrl).protocol === 'https:',
    status: 0,
    latencyMs: 0,
    error: 'URL tests run in the browser so they measure the real client connection.',
  };
}

function isLoopbackHostname(hostname: string): boolean {
  const normalized = hostname.toLowerCase();
  return normalized === 'localhost' || normalized === '127.0.0.1' || normalized === '::1' || normalized === '[::1]';
}

function loadRemoteAuthConfig(): RemoteAuthConfig | null {
  return remoteAuthFile.latest();
}

function decodeRemoteAuthConfig(value: unknown): RemoteAuthConfig | null {
  const parsed = value as RemoteAuthConfig;
  if (!parsed || parsed.version !== 1 || !parsed.username || !parsed.salt || !parsed.passwordHash) return null;
  const isRecord = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
  // Buffer's hex decoder truncates malformed input. Saved identities must be
  // complete SHA-256 values; only an absent binding denotes a legacy session.
  const isIdentity = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{64}$/i.test(value);
  return {
    ...parsed,
    // Damaged entries must not crash admission for every host and Remote request.
    sessions: Array.isArray(parsed.sessions) ? parsed.sessions.filter(session => isRecord(session) && isIdentity(session.hash)
      && (session.deviceId === undefined || isIdentity(session.deviceId))) : [],
    devices: Array.isArray(parsed.devices) ? parsed.devices.filter(device => isRecord(device) && isIdentity(device.id))
      .map(device => ({ ...device, trusted: device.trusted === true })) : [],
    pairTokens: Array.isArray(parsed.pairTokens) ? parsed.pairTokens.filter(token => isRecord(token) && isIdentity(token.hash)) : [],
  };
}

function saveRemoteAuthConfig(config: RemoteAuthConfig): void {
  const content = `${JSON.stringify(config, null, 2)}\n`;
  mkdirSync(REMOTE_AUTH_DIR, { recursive: true });
  const temporary = `${REMOTE_AUTH_PATH}.${randomBytes(12).toString('hex')}.tmp`;
  const descriptor = openSync(temporary, 'wx', 0o600);
  let closed = false;
  try {
    writeFileSync(descriptor, content, 'utf-8');
    closeSync(descriptor);
    closed = true;
    // Keep read-modify-publish synchronous so device revocations cannot interleave.
    renameSync(temporary, REMOTE_AUTH_PATH);
    remoteAuthFile.published();
    revalidateRemoteWebSockets(config);
  } finally {
    if (!closed) { try { closeSync(descriptor); } catch { /* Preserve the original error. */ } }
    try { rmSync(temporary, { force: true }); } catch { /* Only the owned temporary file may remain. */ }
  }
}

function safeEqualHex(leftHex: string, rightHex: string): boolean {
  try {
    const left = Buffer.from(leftHex, 'hex');
    const right = Buffer.from(rightHex, 'hex');
    return left.length === right.length && timingSafeEqual(left, right);
  } catch {
    return false;
  }
}

function hashRemoteSessionToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

function hashRemotePairToken(token: string): string {
  return createHash('sha256').update(`pair:${token}`).digest('hex');
}

function parseCookieHeader(cookieHeader: string | null): Record<string, string> {
  const cookies: Record<string, string> = {};
  for (const part of String(cookieHeader || '').split(';')) {
    const index = part.indexOf('=');
    if (index <= 0) continue;
    const key = part.slice(0, index).trim();
    const value = part.slice(index + 1).trim();
    if (!key) continue;
    try { cookies[key] = decodeURIComponent(value); }
    catch { /* A malformed cookie must not fail the entire request. */ }
  }
  return cookies;
}

function getRemoteSessionToken(req: Request): string {
  return parseCookieHeader(req.headers.get('cookie'))[REMOTE_AUTH_COOKIE] || '';
}

function getRemoteDeviceToken(req: Request): string {
  return parseCookieHeader(req.headers.get('cookie'))[REMOTE_DEVICE_COOKIE] || '';
}

function removeUmbraRemoteCookies(headers: Headers): void {
  const cookie = headers.get('cookie');
  if (!cookie) return;
  const retained = cookie.split(';').map(part => part.trim()).filter(part => {
    const name = part.slice(0, part.indexOf('=') < 0 ? part.length : part.indexOf('=')).trim();
    return name !== REMOTE_AUTH_COOKIE && name !== REMOTE_DEVICE_COOKIE;
  });
  if (retained.length > 0) headers.set('cookie', retained.join('; '));
  else headers.delete('cookie');
}

function pruneRemoteSessions(config: RemoteAuthConfig, now = Date.now()): RemoteAuthConfig {
  const sessions = (config.sessions || []).filter((session) => session.expiresAt > now);
  const pairTokens = (config.pairTokens || []).filter((token) => token.expiresAt > now);
  const changed = sessions.length !== (config.sessions || []).length || pairTokens.length !== (config.pairTokens || []).length;
  return changed ? { ...config, sessions, pairTokens, updatedAt: now } : config;
}

function getRemoteLogoutRevocations(
  config: RemoteAuthConfig,
  sessionHash: string,
  deviceId: string,
  forgetDevice: boolean,
): { sessions: RemoteAuthSessionRecord[]; devices: RemoteAuthDeviceRecord[]; changed: boolean } {
  const previousSessions = config.sessions || [];
  const previousDevices = config.devices || [];
  const sessions = previousSessions.filter((session) => {
    if (sessionHash && safeEqualHex(session.hash, sessionHash)) return false;
    if (forgetDevice && deviceId && session.deviceId && safeEqualHex(session.deviceId, deviceId)) return false;
    return true;
  });
  const devices = forgetDevice && deviceId
    ? previousDevices.filter((device) => !safeEqualHex(device.id, deviceId))
    : previousDevices;
  return {
    sessions,
    devices,
    changed: sessions.length !== previousSessions.length || devices.length !== previousDevices.length,
  };
}

function getRemoteSessionTtlMs(): number {
  return normalizeSessionTtlDays(loadRemoteConnectionSettings().sessionTtlDays) * 24 * 60 * 60 * 1000;
}

function isRemoteRequestAuthenticated(req: Request, config: RemoteAuthConfig | null): boolean {
  if (!config) return true;
  const token = getRemoteSessionToken(req);
  if (!token) return false;
  return getRemoteSessionExpiry(hashRemoteSessionToken(token), config) > 0;
}

function getRemoteSessionExpiry(tokenHash: string, config: RemoteAuthConfig | null): number {
  if (!config || !tokenHash) return 0;
  const now = Date.now();
  for (const session of config.sessions || []) {
    const expiresAt = Number(session.expiresAt);
    if (!Number.isFinite(expiresAt) || expiresAt <= now || !safeEqualHex(session.hash, tokenHash)) continue;
    if (!session.deviceId || (config.devices || []).some((device) => device.trusted && safeEqualHex(device.id, session.deviceId || ''))) {
      return expiresAt;
    }
  }
  return 0;
}

function getRemoteWebSocketAuthData(
  req: Request,
  url: URL,
  server: RequestIpServer | undefined,
  config: RemoteAuthConfig | null,
  requireRemoteAuth: boolean,
) {
  const remoteClient = isRemoteRequest(req, url, server);
  const token = remoteClient ? getRemoteSessionToken(req) : '';
  const remoteSessionHash = token ? hashRemoteSessionToken(token) : '';
  return {
    remoteClient,
    remoteSessionHash,
    remoteSessionExpiresAt: !remoteClient || !requireRemoteAuth
      ? Number.POSITIVE_INFINITY
      : getRemoteSessionExpiry(remoteSessionHash, config),
  };
}

function isRemoteWebSocketAuthorized(
  ws: ServerWebSocket<UmbraSocketData>, config: RemoteAuthConfig | null, settings: RemoteConnectionSettings,
): boolean {
  if (!ws.data.remoteClient) return true;
  if (!settings.enabled) return false;
  const expiresAt = settings.requireRemoteAuth
    ? getRemoteSessionExpiry(ws.data.remoteSessionHash || '', config)
    : Number.POSITIVE_INFINITY;
  ws.data.remoteSessionExpiresAt = expiresAt;
  return expiresAt > 0;
}

function terminateUnauthorizedRemoteWebSocket(ws: ServerWebSocket<UmbraSocketData>): void {
  remoteWebSockets.delete(ws);
  try { ws.data.upstream?.close(); } catch { /* Already closed. */ }
  try { ws.terminate(); } catch { /* Already closed. */ }
}

function revalidateRemoteWebSockets(config?: RemoteAuthConfig | null, snapshot?: RemoteConnectionSettings): void {
  if (!remoteWebSockets.size) return;
  const current = config === undefined ? loadRemoteAuthConfig() : config;
  const settings = snapshot ?? loadRemoteConnectionSettings();
  for (const ws of remoteWebSockets) {
    if (isRemoteWebSocketAuthorized(ws, current, settings)) continue;
    // Revocation must also stop existing control channels and proxy relays.
    terminateUnauthorizedRemoteWebSocket(ws);
  }
}

setInterval(async () => {
  if (!remoteWebSockets.size) return;
  const [config, settings] = await Promise.all([remoteAuthFile.read(), remoteSettingsFile.read()]);
  revalidateRemoteWebSockets(remoteAuthFile.confirm(config), remoteSettingsFile.confirm(settings));
}, 60_000).unref();

function getRemoteRequestAddress(req: Request, server?: RequestIpServer): string {
  const socketAddress = getRequestSocketAddress(req, server);
  const settings = loadRemoteConnectionSettings();
  if (settings.trustProxyHeaders && socketAddress && (isLoopbackIpAddress(socketAddress) || getLocalNetworkAddressSet().has(socketAddress))) {
    const forwardedFor = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim();
    if (forwardedFor) return forwardedFor;
    const realIp = req.headers.get('x-real-ip')?.trim();
    if (realIp) return realIp;
    const cfIp = req.headers.get('cf-connecting-ip')?.trim();
    if (cfIp) return cfIp;
  }
  return socketAddress || 'direct';
}

function isSecureRemoteRequest(req: Request): boolean {
  try {
    const url = new URL(req.url);
    if (url.protocol === 'https:') return true;
  } catch {
    // Fall through to proxy/host hints.
  }
  const forwardedProto = req.headers.get('x-forwarded-proto')?.split(',')[0]?.trim().toLowerCase();
  if (forwardedProto === 'https') return true;
  const forwarded = req.headers.get('forwarded') || '';
  if (/\bproto=https\b/i.test(forwarded)) return true;
  return false;
}

function getRemoteCookieSecuritySuffix(req: Request): string {
  return isSecureRemoteRequest(req) ? '; Secure' : '';
}

function getRemoteLoginRateKey(req: Request, server?: RequestIpServer): string {
  const socketAddress = getRequestSocketAddress(req, server);
  if (isLoopbackIpAddress(socketAddress)) {
    const host = normalizeRequestHostname(req.headers.get('host'));
    const forwardedHost = normalizeRequestHostname(req.headers.get('x-forwarded-host'));
    const forwardedProto = req.headers.get('x-forwarded-proto')?.trim().toLowerCase();
    const forwardedFor = req.headers.get('x-forwarded-for')?.trim() || '';
    const peerAddress = normalizeIpAddress(forwardedFor);
    // Use Serve-shaped headers for client fairness; the separate socket limit bounds forged values.
    if (host.endsWith('.ts.net') && host === forwardedHost && forwardedProto === 'https'
      && !forwardedFor.includes(',') && isIP(peerAddress) && isTailscaleIpAddress(peerAddress)) {
      return `tailscale-serve:${peerAddress}`;
    }
  }
  return getRemoteRequestAddress(req, server);
}

function remoteSettingsChanged() {
  return json({ error: 'Remote connection settings changed. Retry the request.' }, {
    status: 503, headers: { 'Retry-After': '1' },
  });
}

function remoteLoginUnavailable(aborted: boolean) {
  if (aborted) return json({ error: 'Request canceled.' }, 499);
  return json({ error: 'Remote sign-in is busy. Try again shortly.' }, {
    status: 503, headers: { 'Retry-After': '1' },
  });
}

function remoteLoginLimited(retryAfterSeconds: number) {
  return json({ error: `Too many failed login attempts. Try again in ${retryAfterSeconds}s.`, retryAfterSeconds }, {
    status: 429, headers: { 'Retry-After': String(retryAfterSeconds) },
  });
}

function sanitizeRemoteDevice(device: RemoteAuthDeviceRecord) {
  return {
    id: device.id,
    label: device.label,
    trusted: Boolean(device.trusted),
    userAgent: device.userAgent,
    remoteAddress: device.remoteAddress,
    createdAt: device.createdAt,
    lastSeenAt: device.lastSeenAt,
    lastAuthenticatedAt: device.lastAuthenticatedAt,
  };
}

function getRemoteDeviceLabel(req: Request, requestedLabel?: unknown): string {
  const explicit = String(requestedLabel || '').trim().slice(0, 80);
  if (explicit) return explicit;
  const userAgent = req.headers.get('user-agent') || '';
  if (/iphone/i.test(userAgent)) return 'iPhone';
  if (/ipad/i.test(userAgent)) return 'iPad';
  if (/android/i.test(userAgent)) return 'Android Device';
  if (/windows/i.test(userAgent)) return 'Windows Browser';
  if (/macintosh|mac os/i.test(userAgent)) return 'Mac Browser';
  if (/linux/i.test(userAgent)) return 'Linux Browser';
  return 'Remote Browser';
}

function createRemoteDeviceCookie(token: string, req: Request): string {
  const maxAgeSeconds = Math.floor(REMOTE_DEVICE_TTL_MS / 1000);
  return `${REMOTE_DEVICE_COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSeconds}${getRemoteCookieSecuritySuffix(req)}`;
}

function createRemoteHandshake(config: RemoteAuthConfig, req: Request, requestedLabel?: unknown, server?: RequestIpServer): { deviceToken: string; deviceId: string; config: RemoteAuthConfig } {
  const now = Date.now();
  const existingToken = getRemoteDeviceToken(req);
  const deviceToken = existingToken || randomBytes(32).toString('base64url');
  const deviceId = hashRemoteSessionToken(deviceToken);
  const userAgent = String(req.headers.get('user-agent') || '').slice(0, 300);
  const remoteAddress = getRemoteRequestAddress(req, server).slice(0, 120);
  const label = getRemoteDeviceLabel(req, requestedLabel);
  const devices = [...(config.devices || [])];
  const existingIndex = devices.findIndex((device) => safeEqualHex(device.id, deviceId));
  const existing = existingIndex >= 0 ? devices[existingIndex] : null;
  const nextDevice: RemoteAuthDeviceRecord = {
    id: deviceId,
    label: existing?.label || label,
    userAgent,
    remoteAddress,
    trusted: true,
    createdAt: existing?.createdAt || now,
    lastSeenAt: now,
    lastAuthenticatedAt: now,
  };
  if (existingIndex >= 0) devices[existingIndex] = nextDevice;
  else devices.push(nextDevice);
  return {
    deviceToken,
    deviceId,
    config: {
      ...config,
      devices: devices.slice(-64),
      updatedAt: now,
    },
  };
}

function createRemoteSession(config: RemoteAuthConfig, options?: { deviceId?: string }): { token: string; config: RemoteAuthConfig } {
  const token = randomBytes(32).toString('base64url');
  const now = Date.now();
  const ttlMs = getRemoteSessionTtlMs();
  const pruned = pruneRemoteSessions(config, now);
  const session: RemoteAuthSessionRecord = {
    hash: hashRemoteSessionToken(token),
    deviceId: options?.deviceId,
    createdAt: now,
    expiresAt: now + ttlMs,
  };
  return {
    token,
    config: {
      ...pruned,
      sessions: [...(pruned.sessions || []), session].slice(-24),
      updatedAt: now,
    },
  };
}

function createRemotePairToken(config: RemoteAuthConfig, label: unknown): { token: string; expiresAt: number; config: RemoteAuthConfig } {
  const token = randomBytes(32).toString('base64url');
  const now = Date.now();
  const expiresAt = now + REMOTE_PAIR_TOKEN_TTL_MS;
  const pruned = pruneRemoteSessions(config, now);
  const pairToken: RemoteAuthPairTokenRecord = {
    hash: hashRemotePairToken(token),
    label: String(label || 'Remote device').trim().slice(0, 80) || 'Remote device',
    createdAt: now,
    expiresAt,
  };
  return {
    token,
    expiresAt,
    config: {
      ...pruned,
      pairTokens: [...(pruned.pairTokens || []), pairToken].slice(-12),
      updatedAt: now,
    },
  };
}

function consumeRemotePairToken(config: RemoteAuthConfig, token: string): { ok: boolean; changed: boolean; label?: string; config: RemoteAuthConfig } {
  const tokenHash = hashRemotePairToken(token);
  const now = Date.now();
  let matched: RemoteAuthPairTokenRecord | null = null;
  const pairTokens = (config.pairTokens || []).filter((record) => {
    if (record.expiresAt <= now) return false;
    if (safeEqualHex(record.hash, tokenHash)) {
      matched = record;
      return false;
    }
    return true;
  });
  const changed = Boolean(matched) || pairTokens.length !== (config.pairTokens || []).length;
  return {
    ok: Boolean(matched),
    changed,
    label: matched?.label,
    config: {
      ...config,
      pairTokens,
      updatedAt: changed ? now : config.updatedAt,
    },
  };
}

function isUsableRemotePairToken(config: RemoteAuthConfig, token: string): boolean {
  if (!REMOTE_PAIR_TOKEN_PATTERN.test(token)) return false;
  const tokenHash = hashRemotePairToken(token);
  const now = Date.now();
  return (config.pairTokens || []).some((record) => record.expiresAt > now && safeEqualHex(record.hash, tokenHash));
}

function createRemotePairConfirmationPage(token: string): Response {
  // Pair tokens are base64url, and this also keeps a direct call to this
  // renderer from introducing HTML into the hidden form value.
  const safeToken = encodeURIComponent(token);
  const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Pair this device | Umbra Studio</title>
  <style>
    body { margin: 0; min-height: 100vh; display: grid; place-items: center; background: #10121a; color: #f4f5fa; font: 16px system-ui, sans-serif; }
    main { width: min(100% - 40px, 420px); padding: 28px; border: 1px solid #343846; border-radius: 16px; background: #1b1e29; }
    h1 { margin: 0 0 12px; font-size: 24px; }
    p { color: #c7cbd8; line-height: 1.5; }
    button { width: 100%; margin-top: 12px; padding: 12px; border: 0; border-radius: 8px; background: #8173ed; color: #fff; font: inherit; font-weight: 700; cursor: pointer; }
  </style>
</head>
<body>
  <main>
    <h1>Pair this device</h1>
    <p>Continue only if you received this link from your Umbra Studio host.</p>
    <form method="post" action="/api/remote/auth/pair">
      <input type="hidden" name="token" value="${safeToken}">
      <button type="submit">Pair this device</button>
    </form>
  </main>
</body>
</html>`;
  return new Response(html, {
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'Referrer-Policy': 'no-referrer',
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
      'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
    },
  });
}

function createRemoteRedirectWithCookies(location: string, cookies: string[]): Response {
  const headers = new Headers();
  headers.set('Location', location);
  headers.set('Cache-Control', 'no-store');
  for (const cookie of cookies) headers.append('Set-Cookie', cookie);
  return new Response(null, { status: 303, headers });
}

function createRemoteSessionCookie(token: string, req: Request): string {
  const maxAgeSeconds = Math.floor(getRemoteSessionTtlMs() / 1000);
  return `${REMOTE_AUTH_COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSeconds}${getRemoteCookieSecuritySuffix(req)}`;
}

function clearRemoteSessionCookie(req: Request): string {
  return `${REMOTE_AUTH_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${getRemoteCookieSecuritySuffix(req)}`;
}

function clearRemoteDeviceCookie(req: Request): string {
  return `${REMOTE_DEVICE_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${getRemoteCookieSecuritySuffix(req)}`;
}

function createRemoteAuthStatus(
  req: Request, url: URL, config: RemoteAuthConfig | null, settings: RemoteConnectionSettings, server?: RequestIpServer,
) {
  const remote = isRemoteRequest(req, url, server);
  const authRequired = settings.requireRemoteAuth !== false;
  const deviceToken = getRemoteDeviceToken(req);
  const deviceId = deviceToken ? hashRemoteSessionToken(deviceToken) : '';
  const device = deviceId
    ? (config?.devices || []).find((item) => safeEqualHex(item.id, deviceId))
    : null;
  return {
    ok: true,
    remote,
    authRequired,
    configured: Boolean(config),
    authenticated: !remote || !authRequired || (config ? isRemoteRequestAuthenticated(req, config) : false),
    username: config?.username || null,
    storagePath: join('User', 'Config', 'UmbraRemote', 'auth.json'),
    device: device ? {
      trusted: Boolean(device.trusted),
      label: device.label,
      lastSeenAt: device.lastSeenAt,
      lastAuthenticatedAt: device.lastAuthenticatedAt,
    } : null,
    trustedDeviceCount: config?.devices?.filter((item) => item.trusted).length || 0,
  };
}

interface RemoteTelemetryClientStats {
  clientId: string;
  clientLabel: string;
  mode: string;
  url: string;
  remoteAddress: string;
  userAgent: string;
  viewport?: unknown;
  createdAt: number;
  lastSeenAt: number;
}

interface RemoteTransportStats {
  messagesIn: number;
  messagesOut: number;
  bytesIn: number;
  bytesOut: number;
  lastAt: number;
}

const remoteTelemetry = new TelemetryHistory<RemoteTelemetryClientStats>();
const remoteTelemetryTransport = new Map<string, RemoteTransportStats>();
const REMOTE_TELEMETRY_REQUEST_MAX_BYTES = 256 * 1024;
const REMOTE_TELEMETRY_RECENT_WINDOW_MS = 60_000;

function sanitizeTelemetryPath(value: unknown): string {
  const raw = String(value || '').trim();
  if (!raw) return '';
  try {
    const parsed = new URL(raw, buildListenerOrigin(HOST, PORT));
    return `${parsed.pathname}${parsed.search ? '?...' : ''}`.slice(0, 180);
  } catch {
    return raw.replace(/\?.*$/, '?...').slice(0, 180);
  }
}

function normalizeRemoteTelemetryViewport(value: unknown): { width: number; height: number; devicePixelRatio: number } | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const viewport = value as Record<string, unknown>;
  const width = Number(viewport.width);
  const height = Number(viewport.height);
  const devicePixelRatio = Number(viewport.devicePixelRatio);
  if (!Number.isFinite(width) || !Number.isFinite(height) || !Number.isFinite(devicePixelRatio)) return undefined;
  return { width, height, devicePixelRatio };
}

function recordRemoteTransport(endpoint: string, direction: 'in' | 'out', bytes: number): void {
  const key = endpoint || '/ws/unknown';
  const current = remoteTelemetryTransport.get(key) || {
    messagesIn: 0,
    messagesOut: 0,
    bytesIn: 0,
    bytesOut: 0,
    lastAt: 0,
  };
  if (direction === 'in') {
    current.messagesIn += 1;
    current.bytesIn += Math.max(0, Math.trunc(bytes));
  } else {
    current.messagesOut += 1;
    current.bytesOut += Math.max(0, Math.trunc(bytes));
  }
  current.lastAt = Date.now();
  remoteTelemetryTransport.set(key, current);
}

function createRemoteTelemetryClient(req: Request, payload: any, server?: RequestIpServer): RemoteTelemetryClientStats {
  const now = Date.now();
  return {
    clientId: String(payload?.clientId || randomBytes(16).toString('hex')).slice(0, 120),
    clientLabel: String(payload?.clientLabel || getRemoteDeviceLabel(req)).slice(0, 80),
    mode: String(payload?.mode || 'desktop').slice(0, 40),
    url: sanitizeTelemetryPath(payload?.url),
    remoteAddress: getRemoteRequestAddress(req, server).slice(0, 120),
    userAgent: String(req.headers.get('user-agent') || '').slice(0, 240),
    viewport: normalizeRemoteTelemetryViewport(payload?.viewport),
    createdAt: now,
    lastSeenAt: now,
  };
}

function recordRemoteTelemetryBatch(req: Request, payload: any, server?: RequestIpServer): RemoteTelemetryClientStats {
  const clientId = String(payload?.clientId || '').trim().slice(0, 120) || randomBytes(16).toString('hex');
  const now = Date.now();
  const existing = remoteTelemetry.get(clientId);
  const stats = existing ? { ...existing } : createRemoteTelemetryClient(req, { ...payload, clientId }, server);
  stats.clientLabel = String(payload?.clientLabel || stats.clientLabel || getRemoteDeviceLabel(req)).slice(0, 80);
  stats.mode = String(payload?.mode || stats.mode || 'desktop').slice(0, 40);
  stats.url = sanitizeTelemetryPath(payload?.url || stats.url);
  stats.remoteAddress = getRemoteRequestAddress(req, server).slice(0, 120);
  stats.viewport = normalizeRemoteTelemetryViewport(payload?.viewport) || stats.viewport;
  stats.lastSeenAt = now;

  const events = Array.isArray(payload?.events) ? payload.events : [];
  const report = remoteTelemetry.append(stats, now, events.length, i => {
    const rawEvent = events[i];
    const type = String(rawEvent?.type || '').trim().slice(0, 40);
    return {
      at: observedAt(now, rawEvent?.at),
      receivedAt: now,
      clientId,
      clientLabel: stats.clientLabel,
      type,
      mode: stats.mode,
      path: type === 'resource' ? sanitizeTelemetryPath(rawEvent?.name) : undefined,
      durationMs: Number(rawEvent?.durationMs ?? rawEvent?.rttMs ?? rawEvent?.frameDelayMs ?? 0) || 0,
      bytes: Number(rawEvent?.transferSize || rawEvent?.encodedBodySize || 0) || 0,
    };
  });
  if (report) {
    const recent = remoteTelemetry.snapshot(now, REMOTE_TELEMETRY_RECENT_WINDOW_MS, stats).clients[0];
    console.log(
      `[UmbraRemote] ${stats.clientLabel} ${stats.mode}: recent ping ${Math.round(recent.rttAvgMs)}ms avg/${Math.round(recent.rttMaxMs)}ms max, ` +
      `interaction ${Math.round(recent.interactionAvgMs)}ms avg/${Math.round(recent.interactionMaxMs)}ms max, ` +
      `resources ${(recent.resourceBytes / 1024 / 1024).toFixed(1)}MB over ${recent.resourceCount} samples`,
    );
  }

  return stats;
}

function createRemoteTelemetrySnapshot() {
  const now = Date.now();
  const websocketClients = {
    system: wsClients.system.size,
    logs: wsClients.logs.size,
    generation: wsClients.generation.size,
    output: wsClients.output.size,
    prompter: wsClients.prompter.size,
    uiSession: wsClients.uiSession.size,
  };
  return {
    ok: true,
    now,
    recentWindowMs: REMOTE_TELEMETRY_RECENT_WINDOW_MS,
    ...remoteTelemetry.snapshot(now, REMOTE_TELEMETRY_RECENT_WINDOW_MS),
    websocketClients,
    websocketTraffic: Array.from(remoteTelemetryTransport.entries()).map(([endpoint, stats]) => ({
      endpoint,
      ...stats,
      idleMs: now - stats.lastAt,
    })),
  };
}

function shouldBlockRemoteRequest(
  req: Request, url: URL, config: RemoteAuthConfig | null, requireSession: boolean, settings: RemoteConnectionSettings, server?: RequestIpServer,
): boolean {
  if (!requireSession || !isRemoteRequest(req, url, server)) return false;
  if (!settings.requireRemoteAuth) return false;
  return !config || !isRemoteRequestAuthenticated(req, config);
}

// ============================================
// COMFYUI BROWSER PROXY
// ============================================
function getComfyProxyTarget() {
  const isolatedPortValue = String(process.env.UMBRA_COMFY_PORT || '').trim();
  if (isolatedPortValue) {
    const isolatedPort = Number(isolatedPortValue);
    if (!Number.isInteger(isolatedPort) || isolatedPort < 1 || isolatedPort > 65535) {
      throw new Error('UMBRA_COMFY_PORT must be an integer between 1 and 65535');
    }
    if (isolatedPort === PORT) throw new Error('ComfyUI cannot use the Umbra Studio listener port.');
    return { protocol: 'http:' as const, host: '127.0.0.1', port: isolatedPort };
  }
  const settings = settingsManager.getSettings();
  const comfyDefaultPort = settings?.servers?.comfyui?.port || 8188;
  const comfyDefaultHost = settings?.servers?.comfyui?.host || '127.0.0.1';
  const comfyTarget = resolveComfyEndpoint(getAppSettingString('comfyui.url'), comfyDefaultHost, comfyDefaultPort);
  if (comfyTarget.port === PORT && isKnownUmbraListenerHost(comfyTarget.host)) {
    throw new Error('ComfyUI cannot use the Umbra Studio listener port.');
  }
  return comfyTarget;
}

function isManagedComfyTarget(target: ReturnType<typeof getComfyProxyTarget>): boolean {
  return target.protocol === 'http:' && isLoopbackIpAddress(target.host);
}
async function getOfficialComfyExecutionTarget() {
  const target = getComfyProxyTarget();
  if (typeof officialComfySession !== 'undefined' && officialComfySession) {
    const verified = await officialComfySession.target(getComfyHttpBaseUrl(target));
    if (new URL(getComfyProxyBaseUrl()).origin !== verified.baseUrl) {
      throw new Error('Configured Comfy endpoint differs from the authorized session.');
    }
    return verified;
  }
  const child = comfyProcess;
  const args = child?.spawnargs.slice() || [];
  const portIndex = args.indexOf('--port');
  const listenIndex = args.indexOf('--listen');
  const toolRoot = getComfyToolRootFast();
  const baseUrl = getComfyHttpBaseUrl(target);
  const current = () => comfyProcess === child && !comfyStopRequested;
  if (!isManagedComfyTarget(target) || !child?.pid || !current() || !isChildProcessAlive(child) || !toolRoot
    || portIndex < 0 || Number(args[portIndex + 1]) !== target.port
    || listenIndex < 0 || args[listenIndex + 1]?.replace(/^\[|\]$/g, '') !== target.host.replace(/^\[|\]$/g, '')
    || !await ownedComfyEntryMatches(toolRoot, args, current)
    || !current() || !isChildProcessAlive(child) || getComfyProxyBaseUrl() !== baseUrl
    || getComfyToolRootFast() !== toolRoot) throw new Error('Official workflows require a live ComfyUI process owned by this Umbra instance at its configured endpoint. Start it through Umbra\'s ComfyUI controls; unrelated local or external runtimes are held.');
  return { baseUrl, pid: child.pid, inputRoot: join(toolRoot, 'input'), toolRoot };
}
function sameOfficialComfyTarget(left: Awaited<ReturnType<typeof getOfficialComfyExecutionTarget>>, right: Awaited<ReturnType<typeof getOfficialComfyExecutionTarget>>) {
  return left.baseUrl === right.baseUrl && left.pid === right.pid && left.inputRoot === right.inputRoot && left.toolRoot === right.toolRoot
    && ('sessionId' in left ? left.sessionId : undefined) === ('sessionId' in right ? right.sessionId : undefined);
}
async function getOfficialComfyRuntime() {
  const target = await getOfficialComfyExecutionTarget();
  let objectInfo: Record<string, any> | null = null;
  try {
    const response = await fetch(`${target.baseUrl}/object_info`, { cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(5000) });
    if (response.ok) {
      const value = await response.json();
      if (value && typeof value === 'object' && !Array.isArray(value)) objectInfo = value;
    }
  } catch { /* Native readiness reports unavailable catalogs without fallback. */ }
  if (!sameOfficialComfyTarget(target, await getOfficialComfyExecutionTarget())) throw new Error('The owned ComfyUI endpoint changed during validation. Refresh readiness and capture again.');
  return { target, objectInfo };
}
async function compileOfficialVideoQueueCapture(document: unknown, selection: OfficialVideoWorkflowSelection) {
  const runtime = await getOfficialComfyRuntime();
  const compiled = await officialVideoWorkflows.compile(document, selection, runtime.objectInfo);
  if (!sameOfficialComfyTarget(runtime.target, await getOfficialComfyExecutionTarget())) throw new Error('The owned ComfyUI runtime changed during graph validation. Resume only after reviewing readiness.');
  return { ...compiled, officialExecutionTarget: runtime.target };
}
async function getBackendPowerPrompterTaskComfyBaseUrl(task?: BackendPowerPrompterQueueTask): Promise<string> {
  const pinned = task?.officialExecutionTarget;
  if (!pinned) {
    if (officialComfySession) throw new Error('No official capture is pinned to this temporary Comfy session.');
    return getComfyProxyBaseUrl();
  }
  try {
    const verified = await getOfficialComfyExecutionTarget();
    if (task.officialExecutionTarget !== pinned || !sameOfficialComfyTarget(pinned, verified)) throw new Error('The submitted official runtime identity changed.');
    return pinned.baseUrl;
  } catch (error) {
    const hold = `Official execution outcome is unknown: ${error instanceof Error ? error.message : String(error)} No replacement runtime will be queried or canceled. Check the original ComfyUI before resuming.`;
    if (task.loaded.readinessHold !== hold) {
      task.loaded.readinessHold = hold;
      backendPowerPrompterPauseIntentEpoch += 1;
      powerPrompterQueueControllerState.paused = true;
      broadcastPowerPrompterQueueControllerSnapshot('official_execution_outcome_unknown');
    }
    throw new Error(hold);
  }
}

function validateHostOnlyServiceSettings(
  patch: Record<string, unknown>,
  current: Record<string, unknown>,
  hostRequest: boolean,
): string | null {
  const hostOnlyError = validateHostOnlySettingChanges(patch, current, hostRequest);
  if (hostOnlyError) return hostOnlyError;
  if (Object.prototype.hasOwnProperty.call(patch, 'aitoolkit.url') && patch['aitoolkit.url'] !== current['aitoolkit.url']) {
    const toolkitUrlError = validateAIToolkitUrl(patch['aitoolkit.url']);
    if (toolkitUrlError) return toolkitUrlError;
  }
  if (Object.prototype.hasOwnProperty.call(patch, 'comfyui.url')
    && patch['comfyui.url'] !== (current['comfyui.url'] ?? HOST_ONLY_SERVICE_SETTING_DEFAULTS['comfyui.url'])) {
    const target = resolveComfyEndpoint(String(patch['comfyui.url'] || ''), '127.0.0.1', 8188);
    if (target.port === PORT && isKnownUmbraListenerHost(target.host)) {
      return 'ComfyUI cannot use the Umbra Studio listener port.';
    }
  }
  return null;
}

function getComfyToolRootFast(): string {
  if (officialComfySession) return officialComfySession.binding.toolRoot;
  const configuredPath = resolveConfiguredPath(getAppSettingString('comfyui.path'));
  if (configuredPath && existsSync(configuredPath)) return configuredPath;
  const bundledPath = join(ROOT_DIR, 'Tools', 'ComfyUI');
  if (existsSync(bundledPath)) return bundledPath;
  return '';
}

function getComfyInputRootFast(): string {
  return join(getComfyToolRootFast() || join(ROOT_DIR, 'Tools', 'ComfyUI'), 'input');
}

function getComfyProxyBaseUrl(): string {
  return getComfyHttpBaseUrl(getComfyProxyTarget());
}

function getComfyProxyWsUrl(search = ''): string {
  return getComfyWebSocketUrl(getComfyProxyTarget(), search);
}

async function probeConfiguredComfyUI(timeoutMs = 1200, request?: AbortSignal): Promise<boolean> {
  try {
    const timeout = AbortSignal.timeout(timeoutMs);
    const response = await fetch(`${getComfyProxyBaseUrl()}/queue`, {
      cache: 'no-store',
      signal: request ? AbortSignal.any([request, timeout]) : timeout,
    });
    await response.body?.cancel().catch(() => {});
    return response.ok;
  } catch {
    return false;
  }
}

async function isComfyWsTargetReachable(targetUrl: string, timeoutMs = 650): Promise<boolean> {
  try {
    const parsed = new URL(targetUrl);
    parsed.protocol = parsed.protocol === 'wss:' ? 'https:' : 'http:';
    // Reachability must not wait on CUDA allocator statistics during generation.
    parsed.pathname = '/queue';
    parsed.search = '';
    parsed.hash = '';
    const response = await fetch(parsed.toString(), {
      cache: 'no-store',
      signal: AbortSignal.timeout(timeoutMs),
    });
    return response.ok;
  } catch {
    return false;
  }
}

async function getComfyFrontendStaticRoot(): Promise<string> {
  const comfyRoot = getComfyToolRootFast();
  const candidates = [
    join(comfyRoot, 'venv', 'Lib', 'site-packages', 'comfyui_frontend_package', 'static'),
    join(comfyRoot, 'web'),
  ];
  for (const candidate of candidates) {
    try {
      if (candidate && (await fs.stat(candidate)).isDirectory()) return resolve(candidate);
    } catch {
      // Keep looking for another known ComfyUI frontend location.
    }
  }
  return '';
}

async function serveComfyStaticFile(targetPath: string, method = 'GET'): Promise<Response | null> {
  const cacheControl = comfyStaticCache(targetPath);
  if (!cacheControl) return null;

  const staticRoot = await getComfyFrontendStaticRoot();
  if (!staticRoot) return null;

  const decodedPath = decodeURIComponent(targetPath.replace(/^\/+/, ''));
  const resolvedPath = resolve(staticRoot, decodedPath);
  if (!isPathInsideDirectory(staticRoot, resolvedPath)) return new Response('Access denied', { status: 403 });
  const fileStat = await fs.stat(resolvedPath).catch(() => null);
  if (!fileStat?.isFile()) return null;

  const ext = extname(resolvedPath).toLowerCase();
  const contentType = GALLERY_STATIC_MIME_TYPES[ext] || 'application/octet-stream';
  const headers = {
    'Content-Type': contentType,
    'Cache-Control': cacheControl,
    'Content-Length': String(fileStat.size),
  };

  if (method === 'HEAD') {
    return new Response(null, { headers });
  }

  const body = await fs.readFile(resolvedPath);

  return new Response(body, { headers });
}

let lastComfyProxyWsErrorAt = 0;

function summarizeComfyProxyWsError(error: unknown): string {
  if (!error) return 'unknown websocket error';
  if (typeof error === 'string') return error;
  if (error instanceof Error) return error.message || error.name;
  const record = error as Record<string, unknown>;
  if (typeof record.message === 'string' && record.message.trim()) return record.message;
  const nestedError = record.error as Record<string, unknown> | undefined;
  if (nestedError && typeof nestedError.message === 'string' && nestedError.message.trim()) return nestedError.message;
  if (typeof record.type === 'string' && record.type.trim()) return `websocket ${record.type}`;
  return 'unknown websocket error';
}

function logComfyProxyWsError(error: unknown, targetUrl?: string) {
  const now = Date.now();
  if (now - lastComfyProxyWsErrorAt < 30000) return;
  lastComfyProxyWsErrorAt = now;
  const location = targetUrl ? ` at ${targetUrl}` : '';
  console.warn(`[ComfyProxy] Upstream websocket unavailable${location}; ComfyUI may still be starting. ${summarizeComfyProxyWsError(error)}`);
}

function rewriteComfyHtml(html: string, directExternalWsUrl = ''): string {
  const bridgeScript = `
<script>
(() => {
  const prefix = '/comfy';
  const directExternalWsUrl = ${JSON.stringify(directExternalWsUrl)};
  const comfyWebSocketTarget = new URL(directExternalWsUrl || '/comfy/ws', location.href);
  if (!directExternalWsUrl) comfyWebSocketTarget.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
  const installWorkflowDraftStorageGuard = () => {
    try {
      const draftKey = 'Comfy.Workflow.Drafts';
      const orderKey = 'Comfy.Workflow.DraftOrder';
      const overflowKey = 'Umbra.Comfy.Workflow.Drafts.overflow';
      const maxDraftChars = 2_500_000;
      const maxDraftCount = 8;
      const nativeSetItem = Storage.prototype.setItem;

      const parseJson = (value, fallback) => {
        try {
          return JSON.parse(String(value || ''));
        } catch {
          return fallback;
        }
      };

      const pruneDraftValue = (value, maxCount = maxDraftCount) => {
        const drafts = parseJson(value, null);
        if (!drafts || typeof drafts !== 'object' || Array.isArray(drafts)) return String(value || '');
        const rawOrder = parseJson(localStorage.getItem(orderKey), []);
        const orderedKeys = Array.isArray(rawOrder)
          ? rawOrder.map((entry) => String(entry || '')).filter(Boolean)
          : [];
        const allKeys = Object.keys(drafts);
        const prioritized = [
          ...orderedKeys.filter((key) => Object.prototype.hasOwnProperty.call(drafts, key)),
          ...allKeys.filter((key) => !orderedKeys.includes(key)),
        ];
        let keep = Math.max(1, Math.min(maxCount, prioritized.length));
        while (keep > 0) {
          const next = {};
          for (const key of prioritized.slice(-keep)) next[key] = drafts[key];
          const serialized = JSON.stringify(next);
          if (serialized.length <= maxDraftChars || keep === 1) return serialized;
          keep -= 1;
        }
        return '{}';
      };

      const pruneOrderValue = (value) => {
        const order = parseJson(value, []);
        return JSON.stringify(Array.isArray(order) ? order.slice(-maxDraftCount) : []);
      };

      const trySet = (storage, key, value) => {
        try {
          nativeSetItem.call(storage, key, value);
          return true;
        } catch {
          return false;
        }
      };

      Storage.prototype.setItem = function guardedComfyDraftSetItem(key, value) {
        if (this === localStorage && key === draftKey) {
          const source = String(value || '');
          const candidate = source.length > maxDraftChars ? pruneDraftValue(source) : source;
          if (trySet(this, key, candidate)) return;
          const smaller = pruneDraftValue(source, 1);
          if (trySet(this, key, smaller)) return;
          trySet(sessionStorage, overflowKey, smaller);
          return;
        }
        if (this === localStorage && key === orderKey) {
          if (trySet(this, key, pruneOrderValue(value))) return;
          return;
        }
        return nativeSetItem.call(this, key, value);
      };

      const existingDrafts = localStorage.getItem(draftKey);
      if (existingDrafts && existingDrafts.length > maxDraftChars) {
        Storage.prototype.setItem.call(localStorage, draftKey, existingDrafts);
      }
      const existingOrder = localStorage.getItem(orderKey);
      if (existingOrder) {
        Storage.prototype.setItem.call(localStorage, orderKey, existingOrder);
      }
    } catch {}
  };
  installWorkflowDraftStorageGuard();
  const shouldRewrite = (path) => (
    path === '/ws' ||
    path === '/api' || path.startsWith('/api/') ||
    path === '/assets' || path.startsWith('/assets/') ||
    path === '/scripts' || path.startsWith('/scripts/') ||
    path === '/embeddings' ||
    path === '/extensions' ||
    path === '/features' ||
    path === '/free' ||
    path === '/history' ||
    path === '/interrupt' ||
    path === '/models' ||
    path === '/object_info' ||
    path === '/prompt' ||
    path === '/queue' ||
    path === '/settings' ||
    path === '/system_stats' ||
    path === '/upload' ||
    path === '/userdata' ||
    path === '/view' ||
    path.startsWith('/view?') ||
    path.startsWith('/upload/')
  );
  const rewritePath = (value) => {
    if (typeof value !== 'string') return value;
    try {
      if (value.startsWith('ws://') || value.startsWith('wss://')) {
        const parsed = new URL(value);
        if (parsed.pathname === '/ws' && (parsed.origin === location.origin.replace(/^http/, 'ws') || parsed.hostname === location.hostname)) {
          const target = new URL(comfyWebSocketTarget);
          target.search = parsed.search || target.search;
          return target.toString();
        }
        return value;
      }
      if (value.startsWith('/comfy/')) return value;
      if (value.startsWith('/') && !value.startsWith('//') && shouldRewrite(new URL(value, location.href).pathname)) {
        return prefix + value;
      }
    } catch {}
    return value;
  };
  const nativeFetch = window.fetch.bind(window);
  window.fetch = (input, init) => {
    if (typeof input === 'string') return nativeFetch(rewritePath(input), init);
    if (input instanceof Request) {
      const rewritten = rewritePath(input.url.replace(location.origin, ''));
      if (rewritten !== input.url && rewritten.startsWith('/')) {
        return nativeFetch(new Request(location.origin + rewritten, input), init);
      }
    }
    return nativeFetch(input, init);
  };
  const NativeWebSocket = window.WebSocket;
  window.WebSocket = function UmbraComfyWebSocket(url, protocols) {
    try {
      const original = String(url || '');
      if (original.startsWith('ws://') || original.startsWith('wss://') || original.startsWith('/')) {
        const parsed = new URL(original, location.origin.replace(/^http/, 'ws'));
        if (parsed.pathname === '/ws') {
          const target = new URL(comfyWebSocketTarget);
          target.search = parsed.search || target.search;
          return protocols === undefined
            ? new NativeWebSocket(target.toString())
            : new NativeWebSocket(target.toString(), protocols);
        }
      }
    } catch {}
    return protocols === undefined ? new NativeWebSocket(url) : new NativeWebSocket(url, protocols);
  };
  window.WebSocket.prototype = NativeWebSocket.prototype;
  Object.defineProperty(window.WebSocket, 'OPEN', { value: NativeWebSocket.OPEN });
  Object.defineProperty(window.WebSocket, 'CONNECTING', { value: NativeWebSocket.CONNECTING });
  Object.defineProperty(window.WebSocket, 'CLOSING', { value: NativeWebSocket.CLOSING });
  Object.defineProperty(window.WebSocket, 'CLOSED', { value: NativeWebSocket.CLOSED });
})();
</script>`;
  const withBase = html.includes('<base ')
    ? html
    : html.replace(/<head([^>]*)>/i, `<head$1><base href="/comfy/">`);
  // Install before Comfy's own head scripts can open a direct socket or make
  // root-relative requests that bypass Umbra's access checks.
  return /<head(?:\s[^>]*)?>/i.test(withBase)
    ? withBase.replace(/<head(?:\s[^>]*)?>/i, (head) => `${head}${bridgeScript}<script type="module" src="/api/video/official-workflows/bridge.js"></script>`)
    : `${bridgeScript}<script type="module" src="/api/video/official-workflows/bridge.js"></script>${withBase}`;
}

async function proxyComfyHttp(req: Request, sourceUrl: URL, targetPath: string): Promise<Response> {
  let targetUrl: URL;
  try {
    targetUrl = new URL(`${getComfyProxyBaseUrl()}${targetPath || '/'}`);
  } catch (error) {
    return json({ error: error instanceof Error ? error.message : 'Invalid ComfyUI proxy target.' }, 502);
  }
  if (await isUmbraListenerTarget(targetUrl)) {
    return json({ error: 'ComfyUI cannot proxy back to Umbra Studio.' }, 502);
  }
  targetUrl.search = sourceUrl.search;

  return proxyHttp(req, sourceUrl, targetUrl, {
    local: false, targetPath, json, gzip: gzipAsync,
    currentOrigin: getComfyProxyBaseUrl,
    remote: () => isRemoteRequest(req, sourceUrl),
    session: officialComfySession ? async origin => officialComfySession.target(origin) : undefined,
    stripCookies: removeUmbraRemoteCookies,
    html(body) {
      const endpoint = getComfyProxyTarget();
      const direct = proxyTarget.directWs(endpoint.protocol === 'https:', isLoopbackHostname(endpoint.host));
      return rewriteComfyHtml(body, direct ? getComfyProxyWsUrl() : '');
    },
  });
}

const LOCAL_SERVER_PROXY_PREFIX = '/api/local-server-proxy/';

function parseLocalServerTargetUrl(rawUrl: unknown, expectedOrigin?: string): URL | null {
  const value = String(rawUrl || '').trim();
  if (!proxyTarget.length(value.length)) return null;
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    return null;
  }
  if (!proxyTarget.local(parsed, isAllowedLocalServerHostname, PORT, isKnownUmbraListenerHost, expectedOrigin)) return null;
  parsed.username = '';
  parsed.password = '';
  return parsed;
}

async function isRemoteLocalServerTargetAllowed(
  req: Request,
  sourceUrl: URL,
  targetUrl: URL,
  server?: RequestIpServer,
): Promise<boolean> {
  return localProxyAccess(targetUrl, {
    listener: isUmbraListenerTarget,
    remote: () => isRemoteRequest(req, sourceUrl, server),
    toolkit: () => getAppSettingString('aitoolkit.url', 'http://127.0.0.1:8675'),
    parse: value => parseLocalServerTargetUrl(value, targetUrl.origin),
    saved: () => userConfig.read('local-server-apps'),
  });
}

function normalizeLocalServerFetchUrl(targetUrl: URL): URL {
  const normalized = new URL(targetUrl.toString());
  const host = localFetchHost(normalized.hostname);
  if (host !== normalized.hostname) normalized.hostname = host;
  return normalized;
}

function base64UrlEncode(value: string): string {
  return Buffer.from(value, 'utf-8')
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

function base64UrlDecode(value: string): string | null {
  try {
    const normalized = value.replace(/-/g, '+').replace(/_/g, '/');
    const padded = normalized.padEnd(Math.ceil(normalized.length / 4) * 4, '=');
    return Buffer.from(padded, 'base64').toString('utf-8');
  } catch {
    return null;
  }
}

function createLocalServerProxyPath(targetUrl: URL): string {
  const token = base64UrlEncode(targetUrl.origin);
  return `${LOCAL_SERVER_PROXY_PREFIX}${token}${targetUrl.pathname}${targetUrl.search}${targetUrl.hash}`;
}

function parseLocalServerProxyTarget(sourceUrl: URL): { token: string; targetUrl: URL } | null {
  if (!sourceUrl.pathname.startsWith(LOCAL_SERVER_PROXY_PREFIX)) return null;
  const remainder = sourceUrl.pathname.slice(LOCAL_SERVER_PROXY_PREFIX.length);
  const slashIndex = remainder.indexOf('/');
  const token = slashIndex >= 0 ? remainder.slice(0, slashIndex) : remainder;
  if (!token) return null;
  const origin = base64UrlDecode(token);
  const originUrl = parseLocalServerTargetUrl(origin);
  if (!originUrl) return null;
  const targetPath = slashIndex >= 0 ? `/${remainder.slice(slashIndex + 1)}` : '/';
  const targetUrl = scopedProxyTarget(originUrl, targetPath, sourceUrl.search, parseLocalServerTargetUrl);
  return targetUrl ? { token, targetUrl } : null;
}

function rewriteLocalServerHtml(html: string, token: string, targetUrl: URL): string {
  const proxyRoot = `${LOCAL_SERVER_PROXY_PREFIX}${token}`;
  const cookiePrefix = getLocalServerProxyCookiePrefix(token);
  const targetOrigin = targetUrl.origin;
  const basePath = targetUrl.pathname.endsWith('/')
    ? targetUrl.pathname
    : targetUrl.pathname.replace(/[^/]*$/, '');
  const baseHref = `${proxyRoot}${basePath || '/'}`;
  const bridgeScript = `<script>
(() => {
  const proxyRoot = ${JSON.stringify(proxyRoot)};
  const cookiePrefix = ${JSON.stringify(cookiePrefix)};
  const targetOrigin = ${JSON.stringify(targetOrigin)};
  // Keep JS-managed local app cookies in the same namespace as Set-Cookie.
  let cookieOwner = document;
  let nativeCookie = null;
  while (cookieOwner && !nativeCookie) {
    const descriptor = Object.getOwnPropertyDescriptor(cookieOwner, 'cookie');
    if (descriptor && descriptor.get && descriptor.set) nativeCookie = descriptor;
    cookieOwner = Object.getPrototypeOf(cookieOwner);
  }
  if (nativeCookie) {
    try {
      Object.defineProperty(document, 'cookie', {
        configurable: true,
        get() {
          return String(nativeCookie.get.call(document) || '').split(';').flatMap((part) => {
            const pair = part.trim();
            const separator = pair.indexOf('=');
            return separator > cookiePrefix.length && pair.startsWith(cookiePrefix)
              ? [pair.slice(cookiePrefix.length)] : [];
          }).join('; ');
        },
        set(value) {
          const parts = String(value).split(';');
          const pair = (parts.shift() || '').trim();
          const separator = pair.indexOf('=');
          if (separator <= 0) return;
          const name = pair.slice(0, separator);
          if ([...name].some((char) => char.charCodeAt(0) <= 32 || char === ';' || char === '=')) return;
          let hasPath = false;
          const attributes = parts.flatMap((part) => {
            const attribute = part.trim();
            if (!attribute) return [];
            const equal = attribute.indexOf('=');
            const attributeName = (equal < 0 ? attribute : attribute.slice(0, equal)).trim().toLowerCase();
            if (attributeName === 'domain') return [];
            if (attributeName === 'path') {
              hasPath = true;
              const path = equal < 0 ? '' : attribute.slice(equal + 1).trim();
              const safePath = path.startsWith('/') && !path.includes(String.fromCharCode(92))
                && !path.split('/').some((segment) => segment === '.' || segment === '..') ? path : '/';
              return ['Path=' + proxyRoot + (safePath === '/' ? '' : safePath)];
            }
            return [attribute];
          });
          if (!hasPath && window.location.pathname === proxyRoot) attributes.push('Path=' + proxyRoot);
          nativeCookie.set.call(document, cookiePrefix + pair + (attributes.length ? '; ' + attributes.join('; ') : ''));
        },
      });
    } catch { /* Retain native cookies if this document disallows an own accessor. */ }
  }
  const toBrowserWsUrl = (path) => {
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    return protocol + '//' + window.location.host + path;
  };
  const mapUrl = (value) => {
    if (value instanceof URL) value = value.toString();
    if (typeof value !== 'string') return value;
    if (value.startsWith('/') && !value.startsWith('//')) {
      return value === proxyRoot || value.startsWith(proxyRoot + '/') ? value : proxyRoot + value;
    }
    try {
      const parsed = new URL(value, targetOrigin);
      if (parsed.origin === targetOrigin) {
        return proxyRoot + parsed.pathname + parsed.search + parsed.hash;
      }
      if (parsed.origin === window.location.origin && !parsed.pathname.startsWith(proxyRoot + '/')) {
        return proxyRoot + parsed.pathname + parsed.search + parsed.hash;
      }
    } catch {
      return value;
    }
    return value;
  };
  const mapWsUrl = (value) => {
    if (typeof value !== 'string') return value;
    try {
      if (value.startsWith('/') && !value.startsWith('//')) return toBrowserWsUrl(mapUrl(value));
      const parsed = new URL(value, window.location.href);
      const asHttpProtocol = parsed.protocol === 'wss:' ? 'https:' : parsed.protocol === 'ws:' ? 'http:' : parsed.protocol;
      const asHttpOrigin = asHttpProtocol + '//' + parsed.host;
      if (asHttpOrigin === targetOrigin || parsed.origin === window.location.origin) {
        const path = parsed.pathname.startsWith(proxyRoot + '/') ? parsed.pathname : proxyRoot + parsed.pathname;
        return toBrowserWsUrl(path + parsed.search + parsed.hash);
      }
    } catch {
      return value;
    }
    return value;
  };
  const nativeFetch = window.fetch;
  window.fetch = function(input, init) {
    if (typeof input === 'string') return nativeFetch.call(this, mapUrl(input), init);
    if (input instanceof URL) return nativeFetch.call(this, mapUrl(input.toString()), init);
    if (input instanceof Request) {
      const nextUrl = mapUrl(input.url);
      if (nextUrl !== input.url) return nativeFetch.call(this, new Request(nextUrl, input), init);
    }
    return nativeFetch.call(this, input, init);
  };
  const nativeOpen = window.XMLHttpRequest && window.XMLHttpRequest.prototype.open;
  if (nativeOpen) {
    window.XMLHttpRequest.prototype.open = function(method, url, ...rest) {
      return nativeOpen.call(this, method, mapUrl(url), ...rest);
    };
  }
  const NativeWebSocket = window.WebSocket;
  if (NativeWebSocket) {
    const ProxiedWebSocket = function(url, protocols) {
      const nextUrl = mapWsUrl(url);
      return protocols === undefined ? new NativeWebSocket(nextUrl) : new NativeWebSocket(nextUrl, protocols);
    };
    ProxiedWebSocket.prototype = NativeWebSocket.prototype;
    Object.defineProperty(ProxiedWebSocket, 'CONNECTING', { value: NativeWebSocket.CONNECTING });
    Object.defineProperty(ProxiedWebSocket, 'OPEN', { value: NativeWebSocket.OPEN });
    Object.defineProperty(ProxiedWebSocket, 'CLOSING', { value: NativeWebSocket.CLOSING });
    Object.defineProperty(ProxiedWebSocket, 'CLOSED', { value: NativeWebSocket.CLOSED });
    window.WebSocket = ProxiedWebSocket;
  }
  const nativePushState = window.history.pushState.bind(window.history);
  const nativeReplaceState = window.history.replaceState.bind(window.history);
  window.history.pushState = (state, unused, url) => nativePushState(state, unused, mapUrl(url));
  window.history.replaceState = (state, unused, url) => nativeReplaceState(state, unused, mapUrl(url));
  const rewriteNavigation = (root) => {
    const elements = [];
    if (root && root.matches && root.matches('a[href], form[action]')) elements.push(root);
    if (root && root.querySelectorAll) elements.push(...root.querySelectorAll('a[href], form[action]'));
    for (const element of elements) {
      const attribute = element.tagName === 'FORM' ? 'action' : 'href';
      const current = element.getAttribute(attribute);
      const mapped = mapUrl(current);
      if (typeof mapped === 'string' && mapped !== current) element.setAttribute(attribute, mapped);
    }
  };
  const observeNavigation = () => {
    rewriteNavigation(document);
    const observer = new MutationObserver((records) => {
      for (const record of records) {
        if (record.type === 'attributes') rewriteNavigation(record.target);
        for (const node of record.addedNodes) rewriteNavigation(node);
      }
    });
    observer.observe(document.documentElement, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ['href', 'action'],
    });
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', observeNavigation, { once: true });
  else observeNavigation();
})();
</script>`;
  let nextHtml = html.replace(/\b(src|href|action|poster)=(["'])\/(?!\/)/gi, `$1=$2${proxyRoot}/`);
  nextHtml = nextHtml.replace(/url\((["']?)\/(?!\/)/gi, `url($1${proxyRoot}/`);
  const baseTag = `<base href="${baseHref}">`;
  const hadBase = /<base\b[^>]*>/i.test(nextHtml);
  if (hadBase) nextHtml = nextHtml.replace(/<base\b[^>]*>/i, baseTag);
  return /<head([^>]*)>/i.test(nextHtml)
    ? nextHtml.replace(/<head([^>]*)>/i, `<head$1>${hadBase ? '' : baseTag}${bridgeScript}`)
    : `${baseTag}${bridgeScript}${nextHtml}`;
}

function rewriteLocalServerAssetText(body: string, token: string, css: boolean): string {
  const proxyRoot = `${LOCAL_SERVER_PROXY_PREFIX}${token}`;
  let nextBody = body.replace(/(["'`])\/_next\//g, `$1${proxyRoot}/_next/`);
  if (css) {
    nextBody = nextBody.replace(/url\((['"]?)\/_next\//gi, `url($1${proxyRoot}/_next/`);
  }
  return nextBody;
}

async function localServerHealth(rawUrl: string | null, requestSignal?: AbortSignal): Promise<Response> {
  const targetUrl = parseLocalServerTargetUrl(rawUrl);
  if (!targetUrl) return json({ ok: false, online: false, error: 'Only local/LAN http(s) URLs are allowed.' }, 400);
  const fetchUrl = normalizeLocalServerFetchUrl(targetUrl);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(new Error('Local server health check timed out.')), generationRules().proxyDeadline(1, 3));
  const signal = requestSignal ? AbortSignal.any([requestSignal, controller.signal]) : controller.signal;
  const attempt = async (method: 'HEAD' | 'GET') => fetch(fetchUrl.toString(), {
    method,
    redirect: 'manual',
    signal,
  });
  try {
    let upstream = await attempt('HEAD');
    if (generationRules().proxyRetry(upstream.status)) {
      void upstream.body?.cancel().catch(() => undefined);
      upstream = await attempt('GET');
    }
    void upstream.body?.cancel().catch(() => undefined);
    return json({ ok: true, online: true, status: upstream.status, url: targetUrl.toString() });
  } catch (error: any) {
    return json({ ok: true, online: false, error: error?.message || String(error), url: targetUrl.toString() });
  } finally {
    clearTimeout(timeout);
  }
}

async function proxyLocalServerHttp(req: Request, sourceUrl: URL, server: RequestIpServer): Promise<Response> {
  const parsed = parseLocalServerProxyTarget(sourceUrl);
  if (!parsed) return json({ error: 'Invalid local server proxy target.' }, 400);
  const { token, targetUrl } = parsed;
  if (!await isRemoteLocalServerTargetAllowed(req, sourceUrl, targetUrl, server)) {
    return json({ error: 'This local app must be configured on the host before remote access.' }, 403);
  }
  return proxyHttp(req, sourceUrl, targetUrl, {
    local: true, token, root: `${LOCAL_SERVER_PROXY_PREFIX}${token}`, json, gzip: gzipAsync,
    fetchUrl: normalizeLocalServerFetchUrl(targetUrl),
    remote: () => isRemoteRequest(req, sourceUrl),
    cors: () => resolveCorsOrigin(req.headers.get('origin'), req) || DEFAULT_CORS_ORIGIN,
    allowed: url => !!parseLocalServerTargetUrl(url.toString()),
    path: createLocalServerProxyPath,
    html: body => rewriteLocalServerHtml(body, token, targetUrl),
    asset: (body, css) => rewriteLocalServerAssetText(body, token, css),
  });
}

// ============================================
// WEBSOCKET MANAGER - INLINED (was 464 lines, now ~80)
// ============================================
const wsClients = {
  system: new Set<ServerWebSocket<unknown>>(),
  logs: new Set<ServerWebSocket<unknown>>(),
  generation: new Set<ServerWebSocket<unknown>>(),
  output: new Set<ServerWebSocket<unknown>>(),
  prompter: new Set<ServerWebSocket<unknown>>(),
  inpaintPreview: new Set<ServerWebSocket<unknown>>(),
  uiSession: new Set<ServerWebSocket<unknown>>()
};
const DEBUG_WS_LIFECYCLE = process.env.UMBRA_DEBUG_WS === '1';
const UI_SESSION_CONFIG_KEYS = new Set([
  'remote-ui-session',
  'gallery-ui-session',
  'powerprompter-ui',
]);

function logWsLifecycle(message: string): void {
  if (DEBUG_WS_LIFECYCLE) console.debug(message);
}

function broadcastUmbraUiInpaintPreview(preview: unknown): void {
  for (const ws of wsClients.inpaintPreview) {
    sendWs(ws, { type: 'umbra_ui_inpaint_preview', data: preview });
  }
}
interface PrompterClientMeta {
  compactQueueSnapshots?: boolean;
  role: 'unknown' | 'powerprompter' | 'comfy_bridge';
  source: string;
  remote: boolean;
  bridgeId?: string;
  workflowId?: string;
  workflowName?: string;
  compatible?: boolean;
  missing?: string[];
  updatedAt?: number;
}

interface PrompterBridgeCatalogEntry {
  bridgeId: string;
  workflowId: string;
  workflowName: string;
  compatible: boolean;
  missing: string[];
  updatedAt: number;
  source?: string;
}


interface PrompterSyncState {
  file: string | null;
  prompts: string[];
  activePrompt: string;
  joinedPrompt: string;
  generation: PowerPrompterGenerationControls;
  updatedAt: number;
}

const prompterClientMeta = new Map<ServerWebSocket<unknown>, PrompterClientMeta>();
interface RemotePrompterDeliveryState {
  lastPreviewAt: number;
  lastProgressAt: number;
}
const remotePrompterDeliveryState = new WeakMap<ServerWebSocket<unknown>, RemotePrompterDeliveryState>();
const REMOTE_WS_COMPRESSION_MIN_BYTES = 2048;
const prompterBridgeRequests = new PrompterBridgeRequests<ServerWebSocket<unknown>>(sendWs);
interface BackendPowerPrompterQueueTask {
  officialExecutionTarget?: Awaited<ReturnType<typeof getOfficialComfyExecutionTarget>>;
  abortController: AbortController;
  canceled: boolean;
  cancelReason: string;
  stopAfterCurrent: boolean;
  interruptCurrentRequested: boolean;
  cancelInFlightPromptIds: Set<string>;
  prompts: string[];
  promptSetIds: number[];
  promptOutputSubfolders: string[];
  promptStyleNames: string[];
  promptEntries: unknown[];
  origin: PowerPrompterQueueRequestOrigin;
  generationByPrompt: PowerPrompterGenerationControls[];
  editorSnapshot: unknown;
  restoreMetadataCache: {
    sourceHash: string;
    envelope: Record<string, unknown>;
  } | null;
  loaded: LoadedPPApiWorkflow;
  removedPromptIndices: Set<number>;
  interruptedPromptIndices: Set<number>;
  promptIds: string[];
  activePromptIndex: number;
  previewWs: WebSocket | null;
  comfyActivity: ComfyPromptActivity;
  previewReconnectTimer: ReturnType<typeof setTimeout> | null;
  previewReconnectAttempts: number;
  previewMonitorClosed: boolean;
  previewProgressSignatures: Map<string, string>;
}
const backendPowerPrompterQueueTasks = new Map<string, BackendPowerPrompterQueueTask>();
// A later explicit or safety pause supersedes a release deferred by Clear Group.
let backendPowerPrompterPauseIntentEpoch = 0;
let pendingBackendPowerPrompterPauseReleaseEpoch: number | null = null;
interface PendingPowerPrompterBatchAdmission {
  dispatchDelayRevision: number;
  sourceWs: ServerWebSocket<unknown>;
  batchRequestId: string;
  groupRequestIds: string[];
  canceled: boolean;
  cancelValidation: () => void;
  cancellation: Promise<void>;
}
const pendingPowerPrompterBatchAdmissionTokens = new Map<symbol, PendingPowerPrompterBatchAdmission>();
interface PendingUmbraUiQueueAdmission {
  wireId: string;
  sourceWs: ServerWebSocket<unknown>;
  requestId: string;
  canceled: boolean;
  cancelValidation: () => void;
  cancellation: Promise<void>;
}
const pendingUmbraUiQueueAdmissionTokens = new Map<symbol, PendingUmbraUiQueueAdmission>();
const {
  get: getRecentPowerPrompterBatchOutcome, begin: beginPowerPrompterBatch,
  remember: rememberPowerPrompterBatchOutcome, forget: clearRecentPowerPrompterBatchOutcome,
  discard: clearPowerPrompterBatchOutcomesForSocket,
} = queueBatchOutcomes<ServerWebSocket<unknown>>();
const BACKEND_PP_QUEUE_CANCELLED = 'Backend Power Prompter queue canceled.';

type PowerPrompterQueueControllerPromptStatus = 'pending' | 'submitting' | 'running' | 'completed' | 'canceled' | 'interrupted' | 'failed';
type PowerPrompterQueueControllerRequestStatus = 'pending' | 'running' | 'completed' | 'canceled' | 'interrupted' | 'failed';
type PowerPrompterQueueRequestOrigin = 'power_prompter' | 'umbra_ui';
type PowerPrompterQueuePlacement = 'next' | 'end' | 'interrupt';

interface PowerPrompterQueueControllerPrompt {
  requestId: string;
  promptIndex: number;
  prompt: string;
  promptId: string;
  seed: number;
  generation: PowerPrompterGenerationControls;
  setId: number;
  outputSubfolder: string;
  styleName: string;
  status: PowerPrompterQueueControllerPromptStatus;
  interruptionDrainConfirmed?: boolean;
  error?: string;
  startedAt?: number;
  completedAt?: number;
  updatedAt: number;
}

interface PowerPrompterQueueControllerRequest {
  dispatchDelayMs: number;
  requestId: string;
  origin: PowerPrompterQueueRequestOrigin;
  queuePlacement: PowerPrompterQueuePlacement;
  mode: string;
  activeSetId: number;
  pipelineId: string;
  pipelineName: string;
  pipeline: UmbraUiPipelineSelection;
  workflowImplementationId: string;
  workflowImplementationName: string;
  total: number;
  completed: number;
  failed: number;
  canceled: number;
  status: PowerPrompterQueueControllerRequestStatus;
  activeIndex: number;
  prompts: PowerPrompterQueueControllerPrompt[];
  createdAt: number;
  updatedAt: number;
}

interface PowerPrompterQueueControllerState {
  version: number;
  paused: boolean;
  activeRequestId: string;
  activePromptIndex: number;
  requests: PowerPrompterQueueControllerRequest[];
  updatedAt: number;
}

const powerPrompterQueueControllerState: PowerPrompterQueueControllerState = {
  version: 1,
  paused: false,
  activeRequestId: '',
  activePromptIndex: 0,
  requests: [],
  updatedAt: 0,
};
const backendPowerPrompterExecutionBlocks = new Set<string>();
const pendingPowerPrompterGroupSourceEdits = new Set<string>();
const powerPrompterDispatchDelayControl = new PowerPrompterDispatchDelayControl();

type UmbraUiVideoReviewJob = VideoReviewJob<PowerPrompterGenerationControls>;
const videoReviewHistory = new VideoReviewHistory<PowerPrompterGenerationControls>();

const UMBRA_UI_VIDEO_REVIEW_PATH = join(USER_DIR, 'UmbraUI', 'Queue', 'video-review.json');
let umbraUiVideoReviewLoaded = false;
let umbraUiVideoReviewLoadPromise: Promise<void> | null = null;
let umbraUiVideoReviewSaveTimer: ReturnType<typeof setTimeout> | null = null;
let umbraUiVideoReviewWriteChain: Promise<void> = Promise.resolve();

function isUmbraUiVideoGeneration(generation: PowerPrompterGenerationControls | null | undefined): generation is PowerPrompterGenerationControls {
  return generation?.mediaType === 'video' && generation.outputOwner === 'umbra_ui' && !!generation.video;
}

async function ensureUmbraUiVideoReviewLoaded(): Promise<void> {
  if (umbraUiVideoReviewLoaded) return;
  if (umbraUiVideoReviewLoadPromise) return umbraUiVideoReviewLoadPromise;
  umbraUiVideoReviewLoadPromise = (async () => {
    try {
      let parsed: unknown;
      try {
        parsed = JSON.parse(await fs.readFile(UMBRA_UI_VIDEO_REVIEW_PATH, 'utf-8'));
      } catch (error: any) {
        if (error?.code !== 'ENOENT') console.warn('[Umbra UI] Failed to load video review history:', error);
        umbraUiVideoReviewLoaded = true;
        return;
      }
      // A native planning failure leaves history untouched and retryable.
      await videoReviewHistory.load(parsed, normalizePPGenerationControls);
      umbraUiVideoReviewLoaded = true;
    } finally {
      umbraUiVideoReviewLoadPromise = null;
    }
  })();
  return umbraUiVideoReviewLoadPromise;
}

function scheduleUmbraUiVideoReviewSave() {
  if (umbraUiVideoReviewSaveTimer) clearTimeout(umbraUiVideoReviewSaveTimer);
  umbraUiVideoReviewSaveTimer = setTimeout(() => {
    umbraUiVideoReviewSaveTimer = null;
    const snapshot = {
      version: 1,
      updatedAt: Date.now(),
      jobs: videoReviewHistory.snapshot(),
    };
    umbraUiVideoReviewWriteChain = umbraUiVideoReviewWriteChain
      .catch(() => undefined)
      .then(async () => {
        await fs.mkdir(dirname(UMBRA_UI_VIDEO_REVIEW_PATH), { recursive: true });
        const tempPath = `${UMBRA_UI_VIDEO_REVIEW_PATH}.tmp`;
        await fs.writeFile(tempPath, JSON.stringify(snapshot, null, 2), 'utf-8');
        await fs.rename(tempPath, UMBRA_UI_VIDEO_REVIEW_PATH);
      })
      .catch((error) => console.warn('[Umbra UI] Failed to save video review history:', error));
  }, 250);
}

async function upsertUmbraUiVideoReviewPrompt(
  request: PowerPrompterQueueControllerRequest,
  prompt: PowerPrompterQueueControllerPrompt,
  outputs?: unknown[],
  append = false,
) {
  const admissionGate = ppBackendHistory.get(request.requestId)?.admissionGate;
  if (admissionGate && admissionGate.status !== 'accepted') return;
  if (!isUmbraUiVideoGeneration(prompt.generation)) return;
  try {
    await ensureUmbraUiVideoReviewLoaded();
    const capture = await videoReviewHistory.upsert({
      requestId: request.requestId, promptIndex: prompt.promptIndex, promptId: prompt.promptId, prompt: prompt.prompt,
      status: prompt.status, error: prompt.error, generation: clonePPSerializable(prompt.generation), outputs, append,
      apiWorkflowId: request.workflowImplementationId, apiWorkflowName: request.workflowImplementationName,
      createdAt: request.createdAt, updatedAt: prompt.updatedAt, startedAt: prompt.startedAt, completedAt: prompt.completedAt,
    });
    scheduleUmbraUiVideoReviewSave();
    if (capture?.generation.officialWorkflow?.captureId) {
      await videoStudioProjectService.recordOutputs(capture.generation.officialWorkflow.captureId, capture.outputs)
        .catch(error => console.warn('[Video Studio] Could not index project outputs:', error));
    }
  } catch (error) {
    console.warn('[Umbra UI] Failed to update video review history:', error);
  }
}

async function listUmbraUiVideoReviewJobs(limitRaw: unknown): Promise<UmbraUiVideoReviewJob[]> {
  await ensureUmbraUiVideoReviewLoaded();
  return (await videoReviewHistory.list(limitRaw)).map(job => ({
    ...clonePPSerializable(job),
    policyHold: videoGenerationPolicyIssue(job.generation, getVideoRoutePolicy()),
  }));
}

async function deleteUmbraUiVideoReviewJob(id: string): Promise<boolean> {
  await ensureUmbraUiVideoReviewLoaded();
  const removed = await videoReviewHistory.remove('video-remove', id);
  if (removed) scheduleUmbraUiVideoReviewSave();
  return removed > 0;
}

async function clearUmbraUiVideoReviewJobs(): Promise<number> {
  await ensureUmbraUiVideoReviewLoaded();
  const removed = await videoReviewHistory.remove('video-clear');
  if (removed) scheduleUmbraUiVideoReviewSave();
  return removed;
}

interface LoadedPPApiWorkflow {
  readinessHold?: string;
  item: PPApiWorkflowListItem;
  document: unknown;
  selectedPipeline?: UmbraUiPipelineDescriptor;
  selectedModelSource?: UmbraUiPipelineModelSource;
}

interface BackendPowerPrompterQueuedWork {
  dispatchDelayRevision?: number;
  sourceWs: ServerWebSocket<unknown> | null;
  requestId: string;
  prompts: string[];
  loaded: LoadedPPApiWorkflow;
  data: any;
  queuePlacement?: PowerPrompterQueuePlacement;
  preservePaused?: boolean;
  removedPromptIndices?: Set<number>;
  admissionGate?: PowerPrompterAdmissionGate;
}

function getQueuedVideoPolicyHold(work: BackendPowerPrompterQueuedWork): string | null {
  const state = work.data?.state || {};
  return firstVideoPolicyIssue(listPPQueueGenerationInputs(state), getVideoRoutePolicy(), work.loaded.document);
}

function getRequestVideoPolicyHolds(request: PowerPrompterQueueControllerRequest) {
  const loaded = backendPowerPrompterQueuedWork.find((work) => work.requestId === request.requestId)?.loaded
    || backendPowerPrompterQueueTasks.get(request.requestId)?.loaded;
  return queueVideoPolicyHolds(request.prompts.map(prompt => prompt.generation), getVideoRoutePolicy(),
    loaded?.document, request.pipeline?.feature, loaded?.readinessHold);
}

const backendPowerPrompterQueuedWork: BackendPowerPrompterQueuedWork[] = [];
let backendPowerPrompterQueueDrainActive = false;

let prompterSyncState: PrompterSyncState = {
  file: null,
  prompts: [],
  activePrompt: '',
  joinedPrompt: '',
  generation: {
    negativePrompt: '',
    seed: 0,
    controlAfterGenerate: 'fixed',
    seedIncrement: 1,
    steps: 20,
    cfg: 7,
    samplerName: 'euler',
    scheduler: 'normal',
    modelType: 'checkpoint',
    checkpointName: '',
    aspectRatio: 'SDXL - 1:1 square 1024x1024',
    swapDimensions: false,
    width: 1024,
    height: 1024,
    batchSize: 1,
    loras: [],
    thumbnailOverrides: {},
  },
  updatedAt: 0,
};
const compactQueueMessages = new WeakMap<object, object>();
function sendWs(ws: ServerWebSocket<unknown>, data: any): boolean {
  try {
    if (ws.readyState !== 1) return false;
    if (data?.type === 'queue_snapshot' && prompterClientMeta.get(ws)?.compactQueueSnapshots) {
      let compact = compactQueueMessages.get(data);
      if (!compact) {
        compact = { ...data, snapshot: compactQueueSnapshot(data.snapshot) };
        compactQueueMessages.set(data, compact);
      }
      data = compact;
    }
    const serialized = JSON.stringify(data);
    const eventType = String(data?.type || '').trim();
    const shouldCompress = (ws.data as any)?.remoteClient === true
      && serialized.length >= REMOTE_WS_COMPRESSION_MIN_BYTES
      && eventType !== 'generation_preview'
      && eventType !== 'comfy_generation_preview';
    if (ws.send(serialized, shouldCompress) === 0) return false;
    recordRemoteTransport(String((ws.data as any)?.endpoint || '/ws/unknown'), 'out', Buffer.byteLength(serialized));
    return true;
  } catch {
    return false;
  }
}

async function sendUiSessionSnapshotToClient(ws: ServerWebSocket<unknown>) {
  const sessions: Record<string, unknown> = {};
  for (const key of UI_SESSION_CONFIG_KEYS) {
    sessions[key] = await userConfig.read(key).catch(() => null);
  }
  sendWs(ws, {
    type: 'ui_session_state',
    sessions,
    updatedAt: Date.now(),
  });
}

function broadcastUiSessionUpdate(key: string, value: unknown) {
  const payload = {
    type: 'ui_session_update',
    key,
    value: value ?? null,
    updatedAt: Date.now(),
  };
  for (const client of wsClients.uiSession) {
    sendWs(client, payload);
  }
}

function shouldDeliverPrompterEvent(ws: ServerWebSocket<unknown>, data: any): boolean {
  if ((ws.data as any)?.remoteClient !== true) return true;
  const eventType = String(data?.type || '').trim();
  if (eventType !== 'generation_preview' && eventType !== 'job_progress') return true;

  const now = Date.now();
  const state = remotePrompterDeliveryState.get(ws) || {
    lastPreviewAt: 0,
    lastProgressAt: 0,
  };
  remotePrompterDeliveryState.set(ws, state);

  return deliverRemoteEvent(state, now, eventType === 'generation_preview', data);
}

function sendPrompterEventToClient(ws: ServerWebSocket<unknown>, data: any): boolean {
  return shouldDeliverPrompterEvent(ws, data) && sendWs(ws, data);
}

function sendPrompterEventToTargets(data: any, preferredSourceWs?: ServerWebSocket<unknown> | null) {
  if (preferredSourceWs && preferredSourceWs.readyState === 1 && prompterClientMeta.get(preferredSourceWs)?.role === 'powerprompter') {
    sendPrompterEventToClient(preferredSourceWs, data);
  }
  for (const target of getPowerPrompterTargets()) {
    if (target === preferredSourceWs) continue;
    sendPrompterEventToClient(target, data);
  }
}

function projectBackendQueue(queued: ReadonlyMap<string, BackendPowerPrompterQueuedWork>) {
  return projectQueue(powerPrompterQueueControllerState.requests, id => {
    const status = ppBackendHistory.get(id)?.admissionGate?.status;
    return status === 'pending' || status === 'rejected';
  }, {
    workers: backendPowerPrompterQueueTasks.keys(), queued: queued.keys(),
    admissions: pendingPowerPrompterBatchAdmissionTokens.size + pendingUmbraUiQueueAdmissionTokens.size,
    fallback: powerPrompterDispatchDelayControl.value,
  });
}

function getEffectiveBackendPowerPrompterDispatchDelay(): number {
  return projectBackendQueue(indexControllerWork(backendPowerPrompterQueuedWork)).delay;
}

function clonePowerPrompterQueueControllerSnapshot(
  projection: ReturnType<typeof recomputePowerPrompterQueueControllerState>, reason?: string,
) {
  const { visibleRequests, visibleActiveRequest } = projection;
  return {
    type: 'queue_snapshot',
    backendAutoDispatch: true,
    backendOwnedHistory: true,
    latestImagePreview: umbraImageOutputReceipts.latestPreview,
    dispatchDelayMs: projection.delay,
    savedQueues: {
      ...getSavedQueueAvailability(powerPrompterQueueControllerState),
      canLoad: projection.canLoad,
    },
    pendingBatchAdmissions: pendingPowerPrompterBatchAdmissionTokens.size,
    version: powerPrompterQueueControllerState.version,
    paused: powerPrompterQueueControllerState.paused,
    activeRequestId: visibleActiveRequest?.requestId || '',
    activePromptIndex: visibleActiveRequest?.activeIndex || 0,
    requests: visibleRequests.map((request) => {
      const publicRequest: Partial<PowerPrompterQueueControllerRequest> = { ...request };
      const historySummary = ppBackendHistory.get(request.requestId)?.summary;
      delete publicRequest.workflowImplementationId;
      delete publicRequest.workflowImplementationName;
      const holds = getRequestVideoPolicyHolds(request);
      return {
        ...publicRequest,
        policyHold: holds.first,
        history: historySummary ?? null,
        prompts: request.prompts.map((prompt, i) => ({ ...prompt, policyHold: holds.prompts[i] })),
      };
    }),
    updatedAt: powerPrompterQueueControllerState.updatedAt,
    ...(reason ? { reason } : {}),
  };
}

type BackendPPHistory = {
  initialCommit: Promise<PPQueueHistorySummary> | null;
  lastWrite?: Promise<void>;
  promptRemovalPending?: boolean;
  promptRemovalEpoch?: number;
  deferredPreviews?: unknown[] | Promise<unknown[]>;
  requiredRevision?: Promise<void>;
  requiredRevisionPending?: boolean;
  requiredRevisionFailed?: boolean;
  createdByAdmission?: boolean;
  admissionGate?: PowerPrompterAdmissionGate;
  ready: Promise<unknown>;
  summary: PublicHistory<PPQueueHistorySummary> | null;
  progressSignature: string;
  deleted?: boolean;
};
const ppBackendHistory = new Map<string, BackendPPHistory>();

function requireBackendPPQueueHistoryRevision(request: PowerPrompterQueueControllerRequest, history: BackendPPHistory, write: Promise<void>) {
  history.requiredRevision = write;
  history.requiredRevisionPending = true;
  history.requiredRevisionFailed = false;
  void write.then(
    () => {
      if (history.requiredRevision !== write || ppBackendHistory.get(request.requestId) !== history || history.deleted) return;
      history.requiredRevisionPending = false;
      history.progressSignature = '';
      const previews = history.deferredPreviews;
      history.deferredPreviews = undefined;
      try { persistBackendPPQueueHistoryProgress(request, previews); }
      catch (error) { reportBackendPPHistoryError(request.requestId, error); }
    },
    () => {
      if (history.requiredRevision === write) {
        history.requiredRevisionPending = false;
        history.requiredRevisionFailed = true;
      }
    },
  );
}

function isPowerPrompterGroupEditHeld(requestId: string): boolean {
  return pendingPowerPrompterGroupSourceEdits.has(requestId)
    || ppBackendHistory.get(requestId)?.admissionGate?.status === 'pending';
}

async function publishBackendPPHistory(history: BackendPPHistory, summary: PPQueueHistorySummary | null) {
  if (!summary || history.deleted) return;
  const item = await publicQueueHistory(summary);
  if (history.deleted) return;
  const changed = history.summary?.updatedAt !== item.updatedAt;
  history.summary = item;
  if (changed && (!history.admissionGate || history.admissionGate.status === 'accepted')) {
    sendPrompterEventToTargets({ type: 'queue_history_updated', item });
  }
}

function reportBackendPPHistoryError(requestId: string, error: unknown) {
  console.warn('[PowerPrompter] Queue history persistence failed:', requestId, error);
  sendPrompterEventToTargets({ type: 'queue_history_error', requestId, error: 'Queue history could not be saved. Check disk space and permissions.' });
}

function buildBackendPPHistorySnapshot(request: PowerPrompterQueueControllerRequest, state: Record<string, any>): Promise<PowerPrompterQueueSnapshot | null> {
  return normalizePPQueueSnapshot({
    ...state,
    dispatchDelayMs: request.dispatchDelayMs,
    version: 1,
    file: state.sourceFile || state.file || null,
    mode: request.mode,
    activeSetId: request.activeSetId,
    targetBridgeId: request.pipelineId,
    requestIds: request.prompts.map(() => request.requestId),
    prompts: request.prompts.map((prompt) => prompt.prompt),
    promptSetIds: request.prompts.map((prompt) => prompt.setId),
    promptOutputSubfolders: request.prompts.map((prompt) => prompt.outputSubfolder),
    promptStyleNames: request.prompts.map((prompt) => prompt.styleName),
    generation: request.prompts[0]?.generation,
    generationByPrompt: request.prompts.map((prompt) => prompt.generation),
    paused: true,
    groupSnapshots: [{
      id: request.requestId, requestId: request.requestId, mode: request.mode,
      activeSetId: request.activeSetId, promptStartIndex: 0, promptCount: request.prompts.length,
      editorSnapshot: state.editorSnapshot,
    }],
  });
}

// Snapshot facts synchronously before a deferred write. Never pass a live
// request, generated prompt text or the ComfyUI prompt ID to the projection.
function captureBackendHistoryPrompts(
  request: PowerPrompterQueueControllerRequest, queued?: ReadonlyMap<string, BackendPowerPrompterQueuedWork>,
): HistoryFacts {
  const task = backendPowerPrompterQueueTasks.get(request.requestId);
  const work = queued ? queued.get(request.requestId)
    : backendPowerPrompterQueuedWork.find((entry) => entry.requestId === request.requestId);
  return captureHistoryFacts(request.prompts, task?.removedPromptIndices, work?.removedPromptIndices);
}

function initializeBackendPPQueueHistory(request: PowerPrompterQueueControllerRequest, state: Record<string, any>, admissionGate?: PowerPrompterAdmissionGate) {
  if (request.origin !== 'power_prompter' || ppBackendHistory.has(request.requestId)) return;
  const history: BackendPPHistory = {
    initialCommit: null,
    admissionGate, ready: Promise.resolve(), summary: null, progressSignature: '',
  };
  ppBackendHistory.set(request.requestId, history);
  const name = basename(String(state.sourceFile || state.file || 'Power Prompter')).replace(/\.ppcards\.json$/i, '');
  history.initialCommit = (async () => {
    const snapshot = await buildBackendPPHistorySnapshot(request, state);
    if (!snapshot) throw new Error('The queue history snapshot could not be prepared.');
    const id = getPPQueueRequestHistoryId(request.requestId);
    if (await ppHistoryStore.summary(id)) throw new Error('A queue history entry already exists for this request ID.');
    const summary = await savePPQueueHistory(`${name} - Set ${request.activeSetId}`, snapshot, 'queued', [], request.requestId, true, captureBackendHistoryPrompts(request));
    if (!summary) throw new Error('The queue history snapshot could not be saved.');
    history.createdByAdmission = true;
    await publishBackendPPHistory(history, summary);
    return summary;
  })();
  history.ready = history.initialCommit.catch((error) => { reportBackendPPHistoryError(request.requestId, error); });
}

function persistBackendPPQueueHistoryProgress(
  request: PowerPrompterQueueControllerRequest, previews?: unknown[] | Promise<unknown[]>, forcePromptRemoval = false,
  queued?: ReadonlyMap<string, BackendPowerPrompterQueuedWork>,
) {
  const history = ppBackendHistory.get(request.requestId);
  if (!history || history.deleted) return;
  const action = queueHistoryAction(history, previews, forcePromptRemoval);
  if (action !== 'dedupe' && action !== 'write') {
    if (action === 'merge' && previews) {
      const prior = history.deferredPreviews;
      history.deferredPreviews = Promise.all([prior, previews])
        .then(([older, newer]) => normalizePPQueueHistoryPreviewImages([...(older || []), ...newer]))
        .catch(error => {
          reportBackendPPHistoryError(request.requestId, error);
          return prior || [];
        });
    }
    history.progressSignature = '';
    if (action === 'replace') history.deferredPreviews = previews;
    return;
  }
  const live = captureBackendHistoryPrompts(request, queued);
  const patch = {
    status: request.status,
    completed: request.completed, failed: request.failed, canceled: request.canceled,
  };
  if (action === 'dedupe') {
    const signature = JSON.stringify(patch) + live;
    if (history.progressSignature === signature) return;
    history.progressSignature = signature;
  }
  const write = history.ready.then(async () => {
    const data = previews ? { ...patch, previewImages: await normalizePPQueueHistoryPreviewImages(await previews) } : patch;
    const summary = await updatePPQueueHistory(getPPQueueRequestHistoryId(request.requestId), data, true, live);
    if (!summary) throw new Error('The queue history entry was not found.');
    await publishBackendPPHistory(history, summary);
  });
  history.lastWrite = write;
  history.ready = write.catch((error) => {
    history.progressSignature = '';
    reportBackendPPHistoryError(request.requestId, error);
  });
}

// Edits are the only time a running queue replaces its immutable snapshot.
function reviseBackendPPQueueHistory(request: PowerPrompterQueueControllerRequest, transform: (snapshot: PowerPrompterQueueSnapshot) => PowerPrompterQueueSnapshot | Promise<PowerPrompterQueueSnapshot>): Promise<void> | null {
  const history = ppBackendHistory.get(request.requestId);
  if (!history || history.deleted) return null;
  const live = captureBackendHistoryPrompts(request);
  const write = history.ready.then(async () => {
    const id = getPPQueueRequestHistoryId(request.requestId);
    const existing = await loadPPQueueHistory(id);
    if (!existing) throw new Error('The queue history entry was not found.');
    const summary = await updatePPQueueHistory(id, {
      snapshot: await transform(existing.snapshot),
    }, true, live);
    if (!summary) throw new Error('The queue history entry was not found.');
    await publishBackendPPHistory(history, summary);
  });
  history.ready = write.catch((error) => reportBackendPPHistoryError(request.requestId, error));
  return write;
}

function queueRequestHeld(queued: ReadonlyMap<string, BackendPowerPrompterQueuedWork>) {
  return (id: string) => backendPowerPrompterQueueTasks.has(id) || queued.has(id);
}

function recomputePowerPrompterQueueControllerState(reason?: string) {
  const now = Date.now();
  const queued = indexControllerWork(backendPowerPrompterQueuedWork);
  powerPrompterQueueControllerState.requests = retainedQueueRequests(
    powerPrompterQueueControllerState.requests, queueRequestHeld(queued),
    request => now - Math.max(0, Number(request.updatedAt) || 0),
    id => pendingPowerPrompterGroupSourceEdits.has(id),
  );
  const visibleRequestIds = new Set(powerPrompterQueueControllerState.requests.map((request) => request.requestId));
  for (const requestId of ppBackendHistory.keys()) {
    if (!visibleRequestIds.has(requestId)) ppBackendHistory.delete(requestId);
  }
  const projection = projectBackendQueue(queued);
  for (const { row, completed, failed, canceled, activeIndex, status, updatedAt } of projection.rows) {
    row.total = row.prompts.length;
    row.completed = completed;
    row.failed = failed;
    row.canceled = canceled;
    row.activeIndex = activeIndex;
    row.status = status;
    row.updatedAt = Math.max(updatedAt, row.updatedAt || row.createdAt || 0);
    persistBackendPPQueueHistoryProgress(row, undefined, false, queued);
  }
  const activeRequest = projection.active;
  powerPrompterQueueControllerState.activeRequestId = activeRequest?.requestId || '';
  powerPrompterQueueControllerState.activePromptIndex = activeRequest?.activeIndex || 0;
  powerPrompterQueueControllerState.updatedAt = now;
  if (reason) {
    appendPowerPrompterQueueLog('backend_queue_controller_snapshot', {
      reason,
      version: powerPrompterQueueControllerState.version,
      activeRequestId: powerPrompterQueueControllerState.activeRequestId,
      activePromptIndex: powerPrompterQueueControllerState.activePromptIndex,
      requestCount: powerPrompterQueueControllerState.requests.length,
    });
  }
  return projection;
}

function broadcastPowerPrompterQueueControllerSnapshot(reason: string, preferredSourceWs?: ServerWebSocket<unknown> | null) {
  powerPrompterQueueControllerState.version += 1;
  const projection = recomputePowerPrompterQueueControllerState(reason);
  sendPrompterEventToTargets({
    type: 'queue_snapshot',
    snapshot: clonePowerPrompterQueueControllerSnapshot(projection, reason),
    reason,
  }, preferredSourceWs);
}

function sendPowerPrompterQueueControllerSnapshotToClient(ws: ServerWebSocket<unknown>, reason = 'client_registered') {
  const projection = recomputePowerPrompterQueueControllerState(reason);
  sendWs(ws, {
    type: 'queue_snapshot',
    snapshot: clonePowerPrompterQueueControllerSnapshot(projection, reason),
    reason,
  });
}

function findPowerPrompterQueueControllerRequest(requestId: string): PowerPrompterQueueControllerRequest | null {
  const normalizedRequestId = String(requestId || '').trim();
  if (!normalizedRequestId) return null;
  return powerPrompterQueueControllerState.requests.find((request) => request.requestId === normalizedRequestId) || null;
}

function startPowerPrompterQueueControllerRequest(options: {
  requestId: string;
  origin?: unknown;
  queuePlacement?: unknown;
  mode?: unknown;
  activeSetId?: unknown;
  pipeline: UmbraUiPipelineSelection;
  pipelineName: string;
  workflowImplementationId: string;
  workflowImplementationName: string;
  prompts: string[];
  promptSetIds: number[];
  promptOutputSubfolders: string[];
  promptStyleNames: string[];
  generationByPrompt: PowerPrompterGenerationControls[];
  historyState?: Record<string, any>;
  admissionGate?: PowerPrompterAdmissionGate;
  preservePaused?: boolean;
  removedPromptIndices?: ReadonlySet<number>;
}, preferredSourceWs?: ServerWebSocket<unknown> | null, reason = 'request_started',
  owner?: SubmissionOwner<BackendPowerPrompterQueuedWork>,
) {
  const requestId = String(options.requestId || '').trim();
  if (!requestId) return;
  const now = Date.now();
  const activeSetId = clampPPQueueSetId(options.activeSetId ?? options.promptSetIds[0] ?? 1);
  const pipeline = normalizeUmbraUiPipelineSelection(options.pipeline);
  const prompts = submissionPrompts<PowerPrompterGenerationControls>(options, requestId, activeSetId, PP_MAX_QUEUE_SETS, now,
    () => normalizePPGenerationControls(null), normalizePromptRows);
  const origin = normalizePowerPrompterQueueRequestOrigin(options.origin);
  const selection = {
    queuePlacement: normalizePowerPrompterQueuePlacement(options.queuePlacement),
    mode: String(options.mode || 'prompt').trim() || 'prompt',
    activeSetId,
    pipelineId: createUmbraUiPipelineTargetId(pipeline),
    pipelineName: String(options.pipelineName || pipeline.modelFamily || '').trim(),
    pipeline,
    workflowImplementationId: String(options.workflowImplementationId || '').trim(),
    workflowImplementationName: String(options.workflowImplementationName || '').trim(),
  };
  const existingIndex = powerPrompterQueueControllerState.requests.findIndex((entry) => entry.requestId === requestId);
  const action = controllerStart(origin === 'power_prompter', powerPrompterQueueControllerState.requests[existingIndex],
    options.preservePaused, ppBackendHistory.get(requestId), options.admissionGate);
  const request: PowerPrompterQueueControllerRequest = {
    requestId,
    dispatchDelayMs: action.delay ?? powerPrompterDispatchDelayControl.resolve(options.historyState?.dispatchDelayMs),
    origin,
    ...selection,
    total: options.prompts.length,
    completed: 0,
    failed: 0,
    canceled: 0,
    status: 'pending',
    activeIndex: 0,
    prompts,
    createdAt: now,
    updatedAt: now,
  };
  if (owner && !submissionOwner('install', owner, backendPowerPrompterQueuedWork,
    action.replace || backendPowerPrompterQueueTasks.has(requestId), ppBackendHistory.get(requestId))) return false;
  if (action.replace) {
    powerPrompterQueueControllerState.requests[existingIndex] = request;
  } else {
    powerPrompterQueueControllerState.requests = retainedQueueRequests([
      ...powerPrompterQueueControllerState.requests,
      request,
    ], queueRequestHeld(indexControllerWork(backendPowerPrompterQueuedWork)));
  }
  if (!action.preserve) powerPrompterQueueControllerState.paused = false;
  if (action.initialize) initializeBackendPPQueueHistory(request, options.historyState || {}, options.admissionGate);
  if (action.publish) for (const prompt of request.prompts) {
    void upsertUmbraUiVideoReviewPrompt(request, prompt);
  }
  broadcastPowerPrompterQueueControllerSnapshot(reason, preferredSourceWs);
  return true;
}

function updatePowerPrompterQueueControllerPrompt(
  requestId: string,
  promptIndex: number,
  patch: Partial<PowerPrompterQueueControllerPrompt>,
  reason: string,
  preferredSourceWs?: ServerWebSocket<unknown> | null,
  controller = () => findPowerPrompterQueueControllerRequest(requestId),
) {
  const request = controller();
  if (!request) return;
  const index = Math.max(0, Math.floor(Number(promptIndex)));
  const item = request.prompts[index];
  if (!item) return;
  request.prompts[index] = {
    ...item,
    ...patch,
    promptIndex: item.promptIndex,
    requestId: item.requestId,
    updatedAt: Date.now(),
  };
  void recordUmbraUiImg2ImgPromptTerminal(request.prompts[index]);
  void upsertUmbraUiVideoReviewPrompt(request, request.prompts[index]);
  broadcastPowerPrompterQueueControllerSnapshot(reason, preferredSourceWs);
  const settlement = pauseSettlement(patch, pendingBackendPowerPrompterPauseReleaseEpoch, backendPowerPrompterPauseIntentEpoch);
  if (settlement < 0) pendingBackendPowerPrompterPauseReleaseEpoch = null;
  if (settlement > 0) releaseBackendPowerPrompterPauseWhenIdle('backend_active_prompt_settled_resumed', preferredSourceWs);
}

async function recordUmbraUiImg2ImgPromptTerminal(prompt: PowerPrompterQueueControllerPrompt): Promise<void> {
  if (prompt.promptIndex !== 0 || !isPowerPrompterQueueControllerTerminalStatus(prompt.status)) return;
  try {
    await umbraUiImg2ImgCompletionReceipts.recordTerminal({
      requestId: prompt.requestId,
      promptIndex: prompt.promptIndex,
      status: prompt.status,
      outputOwner: prompt.generation.outputOwner,
      outputMode: prompt.generation.outputMode,
    });
  } catch (error) {
    appendPowerPrompterQueueLog('umbra_ui_img2img_completion_receipt_terminal_failed', {
      requestId: prompt.requestId,
      status: prompt.status,
      error: String(error instanceof Error ? error.message : error),
    });
  }
}

function normalizePowerPrompterPromptIndices(value: unknown): number[] {
  if (!Array.isArray(value)) return [];
  return Array.from(new Set(value.filter((index): index is number => typeof index === 'number' && Number.isSafeInteger(index) && index >= 0)));
}

type AppliedPromptRemovals = {
  affectedRequestIds: string[];
  removedRequestIds: string[];
  promptRemovals: Array<{ requestId: string; promptIndices: number[] }>;
};

function prepareControllerRemovals(entries: BackendPromptRemovalEntry[]) {
  return prepareLiveEdit(entries, findPowerPrompterQueueControllerRequest, id => backendPowerPrompterQueueTasks.get(id));
}

function observeGroupMutation(requestId: string) {
  const current = () => ({
    request: findPowerPrompterQueueControllerRequest(requestId), task: backendPowerPrompterQueueTasks.get(requestId),
    history: ppBackendHistory.get(requestId), work: backendPowerPrompterQueuedWork.find(row => row.requestId === requestId),
  });
  const owner = captureMutationOwner(current());
  return (stage: Parameters<typeof owner>[0]) => owner(stage, current());
}

// Validate after the last await, then mutate and select the history write
// in the same turn. A different progress write must never acknowledge this edit.
function applyPowerPrompterQueueControllerPromptRemovals(
  changes: ReturnType<Awaited<ReturnType<typeof prepareControllerRemovals>>>,
  preferredSourceWs?: ServerWebSocket<unknown> | null,
  installed?: Map<number, PowerPrompterQueueControllerPrompt>,
): AppliedPromptRemovals {
  const affectedRequestIds = new Set<string>();
  const removedRequestIds = new Set<string>();
  const appliedRemovals: BackendPromptRemovalEntry[] = [];
  const now = Date.now();
  const actions = changes.map(controllerRemoval);
  for (let group = 0; group < changes.length; ++group) {
    const { requestId, request, task, plan } = changes[group];
    const { mask, finished } = actions[group];
    if (!mask.length) continue;
    for (let i = 0; i < mask.length; ++i) {
      const promptIndex = plan.remove[i];
      if (mask[i] & 2) task!.removedPromptIndices.add(promptIndex);
      if (mask[i] & 1) {
        const prompt = request!.prompts[promptIndex];
        request!.prompts[promptIndex] = {
          ...prompt, status: 'canceled', error: 'removed', completedAt: now, updatedAt: now,
        };
        installed?.set(promptIndex, request!.prompts[promptIndex]);
      }
    }
    affectedRequestIds.add(requestId);
    appliedRemovals.push({ requestId, promptIndices: plan.remove });
    if (finished) removedRequestIds.add(requestId);
  }

  if (affectedRequestIds.size > 0) {
    broadcastPowerPrompterQueueControllerSnapshot('prompt_removed', preferredSourceWs);
    appendPowerPrompterQueueLog('backend_queue_prompt_removed', {
      requestIds: Array.from(affectedRequestIds),
      removedRequestIds: Array.from(removedRequestIds),
      promptRemovalCount: appliedRemovals.reduce((total, entry) => total + entry.promptIndices.length, 0),
      promptRemovals: appliedRemovals,
    });
  }

  return {
    affectedRequestIds: Array.from(affectedRequestIds),
    removedRequestIds: Array.from(removedRequestIds),
    promptRemovals: appliedRemovals,
  };
}

type BackendPromptRemovalResult = AppliedPromptRemovals & {
  error?: string;
  partial?: boolean;
  failedRequestId?: string;
};
type RemovalOwners = ReturnType<typeof captureRemovalOwners>;
const inFlightBackendPromptRemovals = new Map<string, {
  operation: Promise<BackendPromptRemovalResult>; owners: RemovalOwners;
}>();
const recentBackendPromptRemovals = new Map<string, {
  result: BackendPromptRemovalResult; expiresAt: number; owners: RemovalOwners;
}>();

function currentRemovalOwners() {
  const requests = indexControllerWork(powerPrompterQueueControllerState.requests);
  const work = indexControllerWork(backendPowerPrompterQueuedWork);
  return (id: string) => ({
    request: requests.get(id), work: work.get(id), history: ppBackendHistory.get(id),
    task: backendPowerPrompterQueueTasks.get(id),
  });
}

async function applyBackendPromptRemovalsDurably(
  data: any,
  preferredSourceWs?: ServerWebSocket<unknown> | null,
): Promise<BackendPromptRemovalResult> {
  return applyNormalizedPromptRemovals(normalizeBackendPromptRemovalEntries(data), preferredSourceWs);
}

async function applyNormalizedPromptRemovals(
  entries: BackendPromptRemovalEntry[],
  preferredSourceWs?: ServerWebSocket<unknown> | null,
): Promise<BackendPromptRemovalResult> {
  const empty = (): BackendPromptRemovalResult => ({ affectedRequestIds: [], removedRequestIds: [], promptRemovals: [] });
  const enter = () => mutationRemoval('enter', {
    count: entries.length, held: backendPowerPrompterExecutionBlocks.has(liveOrderBlock),
  });
  const admission = enter();
  if (admission === 'skip') return empty();
  if (admission !== 'proceed') throw new Error('A queue reorder is still being saved. Try again after it completes.');
  const key = JSON.stringify(entries);
  const lookup = currentRemovalOwners();
  const inFlight = inFlightBackendPromptRemovals.get(key);
  if (inFlight) {
    if (!removalOwnersMatch(inFlight.owners, lookup, 'retry')) {
      throw new Error('The queue group changed during removal. Reopen Queue Manager.');
    }
    return inFlight.operation;
  }
  pruneRemovalReceipts(recentBackendPromptRemovals, Date.now());
  const recent = recentBackendPromptRemovals.get(key);
  if (recent) {
    const recorded = new Map(recent.result.promptRemovals.map(entry => [entry.requestId, new Set(entry.promptIndices)]));
    const same = removalOwnersMatch(recent.owners, lookup, 'retry');
    const changed = entries.some(entry => {
      const request = lookup(entry.requestId).request;
      return mutationRows(request?.prompts ?? [], 'replay', entry.promptIndices,
        undefined, recorded.get(entry.requestId)).replayMiss;
    });
    if (mutationRemoval('replay', { same, changed }) === 'replay') return recent.result;
  }

  // Capture before deferring acquisition. A replacement may reuse the
  // same request ID and prompt indices on the very next turn.
  const owners = captureRemovalOwners(entries, lookup);
  const selections = new Map(entries.map(({ requestId, promptIndices }) => {
    const owner = lookup(requestId);
    const pending = mutationRows(owner.request?.prompts ?? [], 'capture', promptIndices).pending;
    return [requestId, { pending, owns: captureMutationOwner(owner) }] as const;
  }));
  let detached = false;
  const pauseIntentEpochAtRemoval = backendPowerPrompterPauseIntentEpoch;
  const operation = Promise.resolve().then(async (): Promise<BackendPromptRemovalResult> => {
    const current = currentRemovalOwners();
    if (enter() !== 'proceed' || !removalOwnersMatch(owners, current, 'acquire')) {
      throw new Error('The queue group changed during removal. Reopen Queue Manager.');
    }
    function refresh(requestId: string) {
      try { refreshBackendPowerPrompterQueuedWorkFromController(requestId); }
      catch (error) {
        appendPowerPrompterQueueLog('backend_queue_prompt_remove_refresh_failed', {
          requestId, error: String(error instanceof Error ? error.message : error),
        });
      }
    }
    const result = empty();
    const powerPrompterEntries: Array<{
      entry: BackendPromptRemovalEntry;
      request: PowerPrompterQueueControllerRequest;
      history: BackendPPHistory;
      task: BackendPowerPrompterQueueTask | null;
      originalPending: Map<number, PowerPrompterQueueControllerPrompt>;
      queuedWork: BackendPowerPrompterQueuedWork | null;
      priorGate: PowerPrompterAdmissionGate | undefined;
      holdGate: PowerPrompterAdmissionGate;
    }> = [];
    const otherEntries: BackendPromptRemovalEntry[] = [];
    for (const entry of entries) {
      const owner = current(entry.requestId);
      const request = owner.request ?? null;
      const task = owner.task ?? null;
      const history = owner.history;
      const decision = mutationRemoval('reserve', {
        request, task, history, held: isPowerPrompterGroupEditHeld(entry.requestId),
      });
      if (decision === 'held') throw new Error('A queue group edit is still being saved. Refresh Queue Manager and try again.');
      if (decision === 'foreign') {
        otherEntries.push(entry);
        continue;
      }
      if (decision === 'stale' || !request) throw new Error('The queue group is no longer available. Refresh Queue Manager and try again.');
      if (decision === 'missing' || !history) throw new Error('The queue group history is unavailable. Refresh Queue Manager and try again.');
      if (decision !== 'proceed') {
        throw new Error('The queue group has an unsaved edit. Finish or repair that edit before removing prompts.');
      }
      const selection = selections.get(entry.requestId)!;
      if (!selection.owns('plan', owner)) throw new Error('The queue group changed during removal. Reopen Queue Manager.');
      const queuedWork = owner.work ?? null;
      powerPrompterEntries.push({
        entry, request, history, task,
        originalPending: selection.pending,
        queuedWork,
        priorGate: queuedWork?.admissionGate,
        holdGate: createPowerPrompterAdmissionGate(),
      });
    }

    const blockId = `remove_prompts:${crypto.randomUUID()}`;
    for (const entry of entries) pendingPowerPrompterGroupSourceEdits.add(entry.requestId);
    if (powerPrompterEntries.length > 0) backendPowerPrompterExecutionBlocks.add(blockId);
    for (const item of powerPrompterEntries) {
      item.history.promptRemovalPending = true;
      item.history.promptRemovalEpoch = (item.history.promptRemovalEpoch || 0) + 1;
      if (item.queuedWork) item.queuedWork.admissionGate = item.holdGate;
    }
    const reserved = powerPrompterEntries.map(item => ({
      ...item, epoch: item.history.promptRemovalEpoch, owns: observeGroupMutation(item.entry.requestId),
    }));
    try {
      for (const item of reserved) {
        let applied: AppliedPromptRemovals | null = null;
        let removalWrite: Promise<void> | undefined;
        let journal: ReturnType<typeof trackRemoval<PowerPrompterQueueControllerPrompt>> | undefined;
        try {
          const readPlan = await prepareControllerRemovals([item.entry]);
          const changes = readPlan();
          const selected = mutationRows(item.request.prompts, 'check', item.entry.promptIndices, item.originalPending);
          if (mutationRemoval('validate', {
            history: item.history, same: item.owns('held'), changed: selected.changed,
          }) !== 'proceed') throw new Error('The queue group changed during removal. Reopen Queue Manager.');
          const previousWrite = item.history.lastWrite;
          // Another group may have been saving while this worker added a
          // marker. Record only selected slots, on the actual applying turn.
          journal = trackRemoval(changes[0].plan.remove, item.originalPending, item.task);
          applied = applyPowerPrompterQueueControllerPromptRemovals(changes, preferredSourceWs, journal.applied);
          if (applied.affectedRequestIds.length) persistBackendPPQueueHistoryProgress(item.request, undefined, true);
          removalWrite = item.history.lastWrite;
          const write = mutationRemoval('write', {
            count: applied.affectedRequestIds.length, selected: !!removalWrite && removalWrite !== previousWrite,
          });
          if (write === 'skip') continue;
          if (write !== 'proceed' || !removalWrite) throw new Error('The prompt removal was not saved.');
          await removalWrite;
        } catch (error) {
          if (journal && mutationRemoval('recover', { applying: true, same: item.owns('cleanup') }) === 'restore') {
            journal.restore(item.request.prompts, backendPowerPrompterQueueTasks.get(item.entry.requestId));
            try {
              broadcastPowerPrompterQueueControllerSnapshot('prompt_remove_rolled_back', preferredSourceWs);
            } catch (notifyError) {
              console.warn('[PowerPrompter] Removal rollback notification failed:', item.entry.requestId, notifyError);
            }
            try {
              const previousWrite = item.history.lastWrite;
              persistBackendPPQueueHistoryProgress(item.request, undefined, true);
              const restoreWrite = item.history.lastWrite;
              if (restoreWrite && restoreWrite !== previousWrite) await restoreWrite;
            } catch (restoreError) {
              reportBackendPPHistoryError(item.entry.requestId, restoreError);
            }
          }
          settleRemovalReceipt(result, { error, requestId: item.entry.requestId });
          return result;
        }
        if (applied) {
          const commit = journal.commit(item.request.prompts, backendPowerPrompterQueueTasks.get(item.entry.requestId),
            item.owns('held'), !!item.queuedWork);
          const receipt = settleRemovalReceipt(result, { applied, commit });
          if (receipt.detached) detached = true;
          if (!receipt.refresh || !item.queuedWork) continue;
          const removed = item.queuedWork.removedPromptIndices ??= new Set<number>();
          for (const entry of applied.promptRemovals) for (const index of entry.promptIndices) removed.add(index);
          refresh(item.entry.requestId);
        }
      }
      if (otherEntries.length > 0) {
        let applied: AppliedPromptRemovals;
        try {
          const readPlan = await prepareControllerRemovals(otherEntries);
          const changes = readPlan();
          const latest = currentRemovalOwners();
          for (const [i, { requestId, request, task }] of changes.entries()) {
            const selection = selections.get(requestId)!;
            const selected = mutationRows(request?.prompts ?? [], 'check', otherEntries[i].promptIndices, selection.pending);
            if (mutationRemoval('foreign', {
              request, task, same: selection.owns('plan', latest(requestId)), changed: selected.changed,
            }) !== 'proceed') {
              result.failedRequestId = requestId;
              throw new Error('The queue group changed during removal. Reopen Queue Manager.');
            }
          }
          applied = applyPowerPrompterQueueControllerPromptRemovals(changes, preferredSourceWs);
        } catch (error) {
          settleRemovalReceipt(result, { error });
          return result;
        }
        if (settleRemovalReceipt(result, { applied }).refresh) {
          for (const requestId of applied.affectedRequestIds) refresh(requestId);
        }
      }
      return result;
    } finally {
      for (const item of reserved) {
        const finish = finishRemoval(item.history, item.epoch, item.owns('cleanup'),
          item.queuedWork?.admissionGate === item.holdGate);
        if (finish.clear) {
          item.history.promptRemovalPending = false;
          item.history.promptRemovalEpoch = (item.epoch || 0) + 1;
          item.history.progressSignature = '';
          const deferredPreviews = item.history.deferredPreviews;
          item.history.deferredPreviews = undefined;
          if (finish.flush) {
            try { persistBackendPPQueueHistoryProgress(item.request, deferredPreviews); }
            catch (error) { reportBackendPPHistoryError(item.entry.requestId, error); }
          }
        }
        if (finish.release && item.queuedWork) item.queuedWork.admissionGate = item.priorGate;
        item.holdGate.settle(true);
      }
      backendPowerPrompterExecutionBlocks.delete(blockId);
      for (const entry of entries) pendingPowerPrompterGroupSourceEdits.delete(entry.requestId);
    }
  }).then((result) => {
    const notification = mutationRemoval('notify', {
      error: !!result.error, count: result.affectedRequestIds.length,
      changed: detached, same: removalOwnersMatch(owners, currentRemovalOwners(), 'retry'),
      pause: pauseIntentEpochAtRemoval === backendPowerPrompterPauseIntentEpoch,
    });
    if (notification === 'remember' || notification === 'resume') {
      if (notification === 'resume') {
        releaseBackendPowerPrompterPauseWhenIdle('backend_prompt_remove_resumed', preferredSourceWs, pauseIntentEpochAtRemoval);
        deferBackendPowerPrompterPauseReleaseUntilPromptSettles(result.affectedRequestIds, pauseIntentEpochAtRemoval);
      }
      const expiresAt = pruneRemovalReceipts(recentBackendPromptRemovals, Date.now(), key);
      recentBackendPromptRemovals.set(key, { result, owners, expiresAt });
    }
    return result;
  }).finally(() => { inFlightBackendPromptRemovals.delete(key); });
  inFlightBackendPromptRemovals.set(key, { operation, owners });
  return operation;
}

const liveOrderBlock = 'live-queue-reorder';
// A request-order edit owns the queue. A prompt-only edit owns its selected groups.
let liveOrderPromptIds: Set<string> | null = null;
function groupOrderConflict(id: string) {
  return backendPowerPrompterExecutionBlocks.has(liveOrderBlock) && (!liveOrderPromptIds || liveOrderPromptIds.has(id));
}

// Existing worker callbacks hold these arrays by reference. Compute every
// column before replacing any so the old logical indices stay valid.
function applyGroupTaskRows(task: BackendPowerPrompterQueueTask, projection: ReturnType<typeof groupSlots>,
  rows: Pick<BackendPowerPrompterQueueTask, 'prompts' | 'promptSetIds' | 'promptOutputSubfolders'
    | 'promptStyleNames' | 'promptEntries' | 'generationByPrompt' | 'promptIds'>) {
  replaceQueueRows(task.prompts, rows.prompts);
  replaceQueueRows(task.promptSetIds, rows.promptSetIds);
  replaceQueueRows(task.promptOutputSubfolders, rows.promptOutputSubfolders);
  replaceQueueRows(task.promptStyleNames, rows.promptStyleNames);
  replaceQueueRows(task.promptEntries, rows.promptEntries);
  replaceQueueRows(task.generationByPrompt, rows.generationByPrompt);
  replaceQueueRows(task.promptIds, rows.promptIds);
  task.removedPromptIndices = projection.removed;
  task.interruptedPromptIndices = projection.interrupted;
  task.activePromptIndex = projection.workerIndex;
}

function queuedGroupData(data: Record<string, unknown>, previous: Record<string, unknown>,
  { mode, activeSetId }: Pick<PowerPrompterQueueControllerRequest, 'mode' | 'activeSetId'>,
  pipeline: UmbraUiPipelineSelection | undefined, first: number, prompts: string[],
  generationByPrompt: PowerPrompterGenerationControls[], columns: Record<string, unknown>,
  fallback?: PowerPrompterGenerationControls) {
  return {
    ...data, mode, ...(pipeline ? { pipeline } : {}),
    state: {
      ...previous,
      ...(pipeline ? { pipeline, modelFamily: pipeline.modelFamily, umbraUiFeature: pipeline.feature } : {}),
      mode, activeSetId, activeQueueSet: activeSetId,
      activePrompt: prompts[first] || '', prompts, joinedPrompt: prompts.join(', '),
      ...columns,
      generation: generationByPrompt[first] ?? fallback ?? normalizePPGenerationControls(previous.generation),
      generationByPrompt,
    },
  };
}

async function applyPowerPrompterQueueControllerReorder(
  data: any,
  preferredSourceWs?: ServerWebSocket<unknown> | null,
  historyWrites: Promise<void>[] = [],
) {
  const requestOrder = Array.isArray(data?.requestOrder)
    ? data.requestOrder.map((entry: unknown) => String(entry || '').trim()).filter(Boolean)
    : [];
  const promptOrders = Array.isArray(data?.promptOrders)
    ? data.promptOrders
      .map((entry: any) => ({
        requestId: String(entry?.requestId || '').trim(),
        promptOrder: normalizePowerPrompterPromptIndices(entry?.promptOrder),
      }))
      .filter((entry) => entry.requestId && entry.promptOrder.length > 0)
    : [];

  liveOrderPromptIds = requestOrder.length ? null : new Set(promptOrders.map(entry => entry.requestId));
  if (mutationOrder('acquire', {
    global: !liveOrderPromptIds, held: pendingPowerPrompterGroupSourceEdits.size > 0,
    overlap: !!liveOrderPromptIds && promptOrders.some(entry => isPowerPrompterGroupEditHeld(entry.requestId)),
  }) !== 'proceed') {
    throw new Error('A queue change is still being saved. Try again after it completes.');
  }
  // A worker or a history admission can change before the next controller
  // version bump. Protect the selected groups across the async permutation.
  const selected = liveOrderPromptIds ?? new Set<string>(promptOrders.map(entry => entry.requestId));
  const selectedRows = <T extends { requestId: string }>(rows: readonly T[]) => {
    const found = new Map<string, T>();
    if (selected.size) for (const row of rows) if (selected.has(row.requestId)) found.set(row.requestId, row);
    return found;
  };
  const originals = selectedRows(powerPrompterQueueControllerState.requests);
  const workBefore = selectedRows(backendPowerPrompterQueuedWork);
  const owners = promptOrders.map(({ requestId }) => captureMutationOwner({
    request: originals.get(requestId), history: ppBackendHistory.get(requestId),
    task: backendPowerPrompterQueueTasks.get(requestId), work: workBefore.get(requestId),
  }));
  const readPlan = await prepareLiveOrder(
    powerPrompterQueueControllerState, backendPowerPrompterQueuedWork, requestOrder, promptOrders, isPowerPrompterGroupEditHeld,
  );
  const { nextRequests, nextQueued, changes } = readPlan();
  const byId = selectedRows(nextRequests);
  const workById = selectedRows(nextQueued);
  for (const [i, entry] of promptOrders.entries()) {
    const request = byId.get(entry.requestId);
    const history = ppBackendHistory.get(entry.requestId);
    const changed = !owners[i]('plan', { request, history, task: backendPowerPrompterQueueTasks.get(entry.requestId),
      work: workById.get(entry.requestId) });
    const decision = groupGuard('history', { request, history, changed });
    if (decision === 'stale') throw new Error('The queue changed during reorder. Refresh Queue Manager and try again.');
    if (decision === 'pending') throw new Error('A queue reorder is still being saved. Try again after it completes.');
    if (decision === 'failed') throw new Error('The previous queue reorder could not be saved. Reopen the group editor to repair it before reordering again.');
    if (decision !== 'ready') throw new Error('Queue history is unavailable. Reopen Queue Manager.');
  }

  const projection = mutationOrder('project', {
    requests: nextRequests.some((row, i) => row !== powerPrompterQueueControllerState.requests[i]),
    work: nextQueued.some((row, i) => row !== backendPowerPrompterQueuedWork[i]),
  });
  if (projection === 'requests' || projection === 'both') powerPrompterQueueControllerState.requests = nextRequests;
  if (projection === 'work' || projection === 'both') replaceQueueRows(backendPowerPrompterQueuedWork, nextQueued);
  const changed = projection !== 'proceed' || changes.length > 0;
  for (const { request, nextPrompts, historyOrder } of changes) {
    const task = backendPowerPrompterQueueTasks.get(request.requestId);
    const projection = groupSlots('order', nextPrompts, request.activeIndex, task);
    const ordered = task ? groupGenerationRows('order', nextPrompts, task.generationByPrompt,
      undefined, undefined, PP_MAX_QUEUE_SETS) : null;
    const controls = ordered ? normalizePromptRows(ordered.generations) : [];
    const queuedWork = workById.get(request.requestId);
    const queuedColumns = queuedWork ? queuedGroupPermutation(queuedWork.data?.state, historyOrder) : null;
    const now = Date.now();
    request.prompts = nextPrompts.map((prompt, promptIndex) => ({ ...prompt, promptIndex, updatedAt: now }));
    request.activeIndex = projection.activeIndex;
    request.updatedAt = now;

    if (task && ordered) {
      applyGroupTaskRows(task, projection, {
        prompts: request.prompts.map(row => row.prompt), promptSetIds: ordered.promptSetIds,
        promptOutputSubfolders: request.prompts.map(row => String(row.outputSubfolder || '').trim()),
        promptStyleNames: request.prompts.map(row => String(row.styleName || '').trim()),
        promptEntries: historyOrder.map(i => task.promptEntries[i] ?? null),
        generationByPrompt: controls,
        promptIds: nextPrompts.map(row => task.promptIds[row.promptIndex] ?? (row.promptId || '')),
      });
    }
    if (queuedWork && queuedColumns) {
      queuedWork.data = { ...queuedWork.data, state: { ...queuedWork.data.state, ...queuedColumns } };
    }
    if (queuedWork) refreshBackendPowerPrompterQueuedWorkFromController(request.requestId, { request, work: queuedWork });
    const history = ppBackendHistory.get(request.requestId);
    const ownsRevision = groupReorderOwner(request.origin === 'power_prompter', history);
    let historyWrite: Promise<void> | null = null;
    historyWrite = reviseBackendPPQueueHistory(request, (snapshot) => {
      // A queued transform may wake after a new admission reused the ID.
      if (historyWrite && !ownsRevision(ppBackendHistory.get(request.requestId), historyWrite)) {
        throw new Error('The queue changed while preparing its reordered history snapshot.');
      }
      const reorder = <T,>(values: T[]) => historyOrder.map((index) => values[index]);
      return {
        ...snapshot,
        prompts: reorder(snapshot.prompts), requestIds: reorder(snapshot.requestIds),
        promptSetIds: reorder(snapshot.promptSetIds), promptStyleNames: reorder(snapshot.promptStyleNames),
        promptOutputSubfolders: reorder(snapshot.promptOutputSubfolders), promptSeedGroupIds: reorder(snapshot.promptSeedGroupIds),
        generationByPrompt: reorder(snapshot.generationByPrompt),
        ...(snapshot.promptEntries ? { promptEntries: reorder(snapshot.promptEntries) } : {}),
      };
    });
    const revision = mutationOrder('revision', {
      pp: request.origin === 'power_prompter', history: !!history, write: !!historyWrite,
    });
    if (revision === 'reject') throw new Error('Queue history is unavailable.');
    if (revision === 'require' && history && historyWrite) {
      historyWrites.push(historyWrite);
      requireBackendPPQueueHistoryRevision(request, history, historyWrite);
    }
  }

  if (changed) {
    broadcastPowerPrompterQueueControllerSnapshot('queue_reordered', preferredSourceWs);
    appendPowerPrompterQueueLog('backend_queue_reordered', {
      requestOrder,
      promptOrderCount: promptOrders.length,
    });
  }

  return changed;
}

interface PowerPrompterQueuePipelineBinding {
  pipeline: UmbraUiPipelineSelection;
  loaded: LoadedPPApiWorkflow;
}

async function resolvePowerPrompterQueueReplacementPipeline(
  request: PowerPrompterQueueControllerRequest,
  rawReplacement: unknown,
): Promise<PowerPrompterQueuePipelineBinding> {
  const replacement = rawReplacement && typeof rawReplacement === 'object'
    ? rawReplacement as Record<string, any>
    : {};
  const editorDocument = replacement.groupSnapshot?.editorSnapshot?.document;
  const replacementGeneration = normalizePPGenerationControls(
    replacement.generation ?? replacement.generationByPrompt?.[0],
  );
  const pipeline = normalizeUmbraUiPipelineSelection(
    replacement.pipeline ?? replacement.state?.pipeline ?? editorDocument?.pipeline,
    {
      ...request.pipeline,
      modelFamily: String(editorDocument?.modelType || request.pipeline.modelFamily || ''),
      modelSource: replacementGeneration.modelType || request.pipeline.modelSource,
    },
  );
  const pipelineState = {
    pipeline,
    modelFamily: pipeline.modelFamily,
    umbraUiFeature: pipeline.feature,
    generation: replacementGeneration,
    generationByPrompt: replacement.generationByPrompt,
  };
  const loaded = await loadRequestedPowerPrompterPipeline(pipelineState);
  await assertPPQueueExecutionReady(loaded, pipelineState);
  return { pipeline, loaded };
}

async function replacePowerPrompterQueueControllerGroup(
  requestId: string,
  rawReplacement: unknown,
  preferredSourceWs?: ServerWebSocket<unknown> | null,
  pipelineBinding?: PowerPrompterQueuePipelineBinding | null,
): Promise<{ updated: boolean; lockedPromptCount: number; request: PowerPrompterQueueControllerRequest | null; historyWrite?: Promise<void> }> {
  const normalizedRequestId = String(requestId || '').trim();
  const controller = groupLocator(() => powerPrompterQueueControllerState.requests, normalizedRequestId);
  const queue = groupLocator(() => backendPowerPrompterQueuedWork, normalizedRequestId);
  const inspect = () => ({
    request: controller().source ?? null, work: queue().source,
    task: backendPowerPrompterQueueTasks.get(normalizedRequestId), history: ppBackendHistory.get(normalizedRequestId),
  });
  const initial = inspect();
  const { request, task, work: queuedWork, history } = initial;
  if (!groupInput('replace', rawReplacement, request) || !request) return { updated: false, lockedPromptCount: 0, request: null };
  const checkReplacement = (stage: 'replace' | 'replaceApply', changed = false) => groupGuard(stage, {
    request, task, history, queued: !!queuedWork, terminal: isPowerPrompterQueueControllerTerminalStatus(request.status),
    held: pendingPowerPrompterGroupSourceEdits.has(normalizedRequestId), ordering: groupOrderConflict(normalizedRequestId), changed,
  });
  const ready = checkReplacement('replace');
  if (ready === 'stale') return { updated: false, lockedPromptCount: 0, request: null };
  if (ready === 'busy') throw new Error('The queue changed during replacement. Refresh Queue Manager and try again.');
  if (ready === 'pending') throw new Error('A queue group edit is still being saved. Reopen the queue editor after it completes.');
  if (ready !== 'ready' || !history) {
    throw new Error('The queue history is unavailable. Reopen the queue editor from the current Queue Manager state.');
  }
  const owns = captureMutationOwner(initial);

  const replacement = rawReplacement as Record<string, any>;
  const replacementGroup = replacement.groupSnapshot && typeof replacement.groupSnapshot === 'object'
    ? replacement.groupSnapshot as Record<string, any>
    : {};
  const rawPrompts = Array.isArray(replacement.prompts) ? replacement.prompts : [];
  const text = rawPrompts.map(entry => String(entry || '').trim());
  const readPlan = await prepareLiveEdit(
    [{ requestId: normalizedRequestId, promptIndices: [] }],
    () => controller().source ?? null, id => backendPowerPrompterQueueTasks.get(id), text,
  );
  const [{ plan }] = readPlan();
  const action = mutationOrder('replace', {
    same: checkReplacement('replaceApply', !owns('plan', inspect())) === 'ready', count: plan.keep.length,
  });
  if (action === 'reject') throw new Error('The queue changed during replacement. Refresh Queue Manager and try again.');
  if (action === 'empty') throw new Error('The edited group has no queueable prompts.');
  const now = Date.now();
  const layout = revisionLayout(request.prompts, plan, text, replacement, now);
  const lockedPrompts = layout.locked;
  const replacementGeneration = normalizePPGenerationControls(replacement.generation ?? replacement.generationByPrompt?.[0]);
  const fields = groupFields('replace', replacement, replacementGroup, request);
  const incoming = incomingGroupColumns(replacement, plan.keep, fields.activeSetId, PP_MAX_QUEUE_SETS,
    { generations: layout.generations, seeds: layout.seeds, base: replacementGeneration });
  const replacementGenerationByPrompt = normalizePromptRows(incoming.generations);
  const controllerGeneration = normalizePromptRows(replacementGenerationByPrompt);
  const locked = groupGenerationRows('locked', lockedPrompts, task?.generationByPrompt,
    undefined, replacementGeneration, PP_MAX_QUEUE_SETS);
  const lockedGenerationByPrompt = task ? normalizePromptRows(locked.generations) : [];
  const mode = String(fields.mode).trim() || 'selected';
  const {
    rows: nextControllerPrompts, prompts: nextPrompts, ids: nextIds, folders: nextOutputSubfolders,
    styles: nextStyleNames, promptSetIds: nextPromptSetIds,
  } = groupRevisionRows(normalizedRequestId, lockedPrompts, locked.promptSetIds, plan.keep,
    text, incoming, controllerGeneration, now);
  const projection = groupSlots('replace', lockedPrompts, request.activeIndex, task);
  request.activeIndex = projection.activeIndex;
  request.prompts = nextControllerPrompts;
  request.activeSetId = clampPPQueueSetId(fields.activeSetId ?? incoming.promptSetIds[0] ?? request.activeSetId);
  request.mode = mode;
  if (pipelineBinding) {
    request.pipeline = pipelineBinding.pipeline;
    request.pipelineId = createUmbraUiPipelineTargetId(pipelineBinding.pipeline);
    request.pipelineName = pipelineBinding.loaded.selectedPipeline?.modelFamily
      || pipelineBinding.pipeline.modelFamily;
    request.workflowImplementationId = pipelineBinding.loaded.item.id;
    request.workflowImplementationName = pipelineBinding.loaded.item.name;
  }
  request.updatedAt = now;

  const replacementEditorSnapshot = fields.editor;
  if (task) {
    if (pipelineBinding) task.loaded = pipelineBinding.loaded;
    const nextGenerationByPrompt = [...lockedGenerationByPrompt, ...replacementGenerationByPrompt];
    const metadata = groupRevisionMetadata('task', lockedPrompts, layout, task.promptEntries);
    applyGroupTaskRows(task, projection, {
      prompts: nextPrompts, promptSetIds: nextPromptSetIds, promptOutputSubfolders: nextOutputSubfolders,
      promptStyleNames: nextStyleNames, promptEntries: metadata.promptEntries,
      generationByPrompt: nextGenerationByPrompt, promptIds: nextIds,
    });
    if (replacementEditorSnapshot && typeof replacementEditorSnapshot === 'object') {
      task.editorSnapshot = replacementEditorSnapshot;
      task.restoreMetadataCache = null;
    }
  }

  if (queuedWork) {
    if (pipelineBinding) queuedWork.loaded = pipelineBinding.loaded;
    const previousState = queuedWork.data?.state && typeof queuedWork.data.state === 'object'
      ? queuedWork.data.state
      : {};
    const previousPromptEntries = Array.isArray(previousState.promptEntries) ? previousState.promptEntries : [];
    const metadata = groupRevisionMetadata('queued', lockedPrompts, layout,
      previousPromptEntries, previousState.promptSeedGroupIds);
    // A queued item may start while its revision is still pending. Give
    // the worker the updated mode, set and first pending slot immediately.
    const firstPending = lockedPrompts.length;
    const nextGenerationByPrompt = normalizePromptRows(nextControllerPrompts.map((prompt) => prompt.generation));
    queuedWork.removedPromptIndices = projection.canceled;
    queuedWork.prompts = nextPrompts;
    queuedWork.data = queuedGroupData(queuedWork.data, previousState, request, pipelineBinding?.pipeline,
      firstPending, nextPrompts, nextGenerationByPrompt, {
        promptSetIds: nextPromptSetIds, promptOutputSubfolders: nextOutputSubfolders,
        promptStyleNames: nextStyleNames, ...metadata,
        ...(replacementEditorSnapshot && typeof replacementEditorSnapshot === 'object'
          ? { editorSnapshot: replacementEditorSnapshot } : {}),
      }, replacementGeneration);
  }

  const historyPrompts = request.prompts.slice();
  const historyRequest = { ...request, prompts: historyPrompts };
  const ownsRevision = captureRevisionOwner({ request, history, task, work: queuedWork });
  const historyWrite: Promise<void> | null = reviseBackendPPQueueHistory(request, async snapshot => {
    const updated = await buildBackendPPHistorySnapshot(historyRequest, {
      ...snapshot,
      sourceFile: snapshot.file,
      ...groupRevisionMetadata('history', lockedPrompts, layout, snapshot.promptEntries, snapshot.promptSeedGroupIds),
      editorSnapshot: replacementEditorSnapshot ?? snapshot.groupSnapshots?.[0]?.editorSnapshot,
    });
    if (!updated) throw new Error('The edited queue history snapshot could not be prepared.');
    if (ownsRevision({
      request: controller().source ?? null,
      history: ppBackendHistory.get(normalizedRequestId), task: backendPowerPrompterQueueTasks.get(normalizedRequestId),
    }, historyWrite) !== 'confirm') throw new Error('The queue changed while preparing the edited history snapshot.');
    return updated;
  });
  if (!historyWrite) throw new Error('The queue history is unavailable.');
  // The worker must observe this exact edit, even if a later status-only write
  // succeeds after its snapshot write fails.
  requireBackendPPQueueHistoryRevision(request, history, historyWrite);
  broadcastPowerPrompterQueueControllerSnapshot('group_replaced', preferredSourceWs);
  appendPowerPrompterQueueLog('backend_queue_group_replaced', {
    requestId: normalizedRequestId,
    lockedPromptCount: lockedPrompts.length,
    replacementPromptCount: plan.keep.length,
    total: nextControllerPrompts.length,
    hasRuntimeTask: Boolean(task),
  });
  return { updated: true, lockedPromptCount: lockedPrompts.length, request, historyWrite };
}

function refreshBackendPowerPrompterQueuedWorkFromController(requestId: string, selected?: {
  request: PowerPrompterQueueControllerRequest; work: BackendPowerPrompterQueuedWork;
}): boolean {
  const normalizedRequestId = String(requestId || '').trim();
  const work = selected?.work ?? backendPowerPrompterQueuedWork.find(entry => entry.requestId === normalizedRequestId);
  const request = selected?.request ?? findPowerPrompterQueueControllerRequest(normalizedRequestId);
  if (!work || !request) return false;
  const task = backendPowerPrompterQueueTasks.get(normalizedRequestId);
  // Keep metadata indexed exactly like the controller until the worker starts.
  const orderedPrompts = request.prompts.every((row, i) => row.promptIndex === i)
    ? request.prompts : [...request.prompts].sort((a, b) => a.promptIndex - b.promptIndex);
  const refreshed = mutationRows(orderedPrompts, 'refresh');
  const firstPendingPrompt = orderedPrompts[refreshed.firstPending];
  if (!firstPendingPrompt) {
    cancelBackendPowerPrompterQueuedWork(normalizedRequestId, 'empty');
    return true;
  }
  const previousState = work.data?.state && typeof work.data.state === 'object' ? work.data.state : {};
  const previousGenerationByPrompt = Array.isArray(previousState.generationByPrompt) ? previousState.generationByPrompt : [];
  const previousPromptEntries = Array.isArray(previousState.promptEntries) ? previousState.promptEntries : [];
  const livePromptEntries = task?.promptEntries || previousPromptEntries;
  const queued = groupGenerationRows('refresh', orderedPrompts, task?.generationByPrompt,
    previousGenerationByPrompt, previousState.generation, PP_MAX_QUEUE_SETS);
  const generationByPrompt = normalizePromptRows(queued.generations);
  work.removedPromptIndices = refreshed.canceled;
  work.prompts = orderedPrompts.map((prompt) => prompt.prompt);
  work.data = queuedGroupData(work.data, previousState, request, request.pipeline,
    refreshed.firstPending, work.prompts, generationByPrompt, {
      promptSetIds: orderedPrompts.map(row => row.setId),
      promptOutputSubfolders: orderedPrompts.map(row => row.outputSubfolder),
      promptStyleNames: orderedPrompts.map(row => row.styleName),
      promptEntries: orderedPrompts.map(row => livePromptEntries[row.promptIndex] ?? null),
    });
  appendPowerPrompterQueueLog('backend_queue_queued_work_refreshed', {
    requestId: normalizedRequestId,
    promptCount: work.prompts.length,
  });
  return true;
}

async function addPowerPrompterQueueControllerGroup(
  rawSourceRequestId: unknown,
  rawGroup: unknown,
  preferredSourceWs?: ServerWebSocket<unknown> | null,
): Promise<{
  request: PowerPrompterQueueControllerRequest;
  promptCount: number;
  sourceCleanup: AppliedPromptRemovals;
}> {
  const sourceRequestId = String(rawSourceRequestId || '').trim();
  if (!sourceRequestId) throw new Error('Source queue group request id is required.');
  if (groupGuard('reserve', {
    held: pendingPowerPrompterGroupSourceEdits.has(sourceRequestId), history: ppBackendHistory.get(sourceRequestId),
    ordering: groupOrderConflict(sourceRequestId),
  }) !== 'ready') {
    throw new Error('The source queue group is already being edited. Reopen the queue editor from the current Queue Manager state.');
  }
  pendingPowerPrompterGroupSourceEdits.add(sourceRequestId);
  try {
    return await addPowerPrompterQueueControllerGroupReserved(sourceRequestId, rawGroup, preferredSourceWs);
  } finally {
    pendingPowerPrompterGroupSourceEdits.delete(sourceRequestId);
  }
}

async function addPowerPrompterQueueControllerGroupReserved(
  sourceRequestId: string,
  rawGroup: unknown,
  preferredSourceWs?: ServerWebSocket<unknown> | null,
): Promise<{
  request: PowerPrompterQueueControllerRequest;
  promptCount: number;
  sourceCleanup: AppliedPromptRemovals;
}> {
  const dispatchDelayRevision = powerPrompterDispatchDelayControl.revision;
  // The public entry holds the normalized nonempty source through cleanup.
  const sourceRequest = findPowerPrompterQueueControllerRequest(sourceRequestId);
  if (!groupInput('add', rawGroup, sourceRequest) || !sourceRequest) {
    throw new Error('The source queue group is no longer available.');
  }
  // Snapshot pending references. Replacement and reordering install new
  // objects, even when a row stays pending at the same logical index.
  const originalPendingPrompts = mutationRows(sourceRequest.prompts, 'capture').pending;
  const group = rawGroup as Record<string, any>;
  const requestId = String(group.requestId || crypto.randomUUID()).trim();
  const controller = groupLocator(() => powerPrompterQueueControllerState.requests, sourceRequestId, requestId);
  const queue = groupLocator(() => backendPowerPrompterQueuedWork, sourceRequestId, requestId);
  const inspect = () => {
    const requests = controller(), work = queue();
    return {
      requests, queued: work, request: requests.source ?? null, work: work.source,
      task: backendPowerPrompterQueueTasks.get(sourceRequestId), history: ppBackendHistory.get(sourceRequestId),
    };
  };
  const initial = inspect();
  const beforeValidation = captureMutationOwner(initial);
  const duplicate = (view: ReturnType<typeof inspect>) => groupOccupied(view.requests, view.queued,
    backendPowerPrompterQueueTasks.has(requestId));
  const exists = !!requestId && duplicate(initial);
  const { prompts, slots } = exists || !requestId ? { prompts: [], slots: [] } : groupPromptLines(group.prompts);
  groupTarget(requestId, exists, prompts.length);

  const rawState = group.state && typeof group.state === 'object'
    ? group.state as Record<string, unknown>
    : {};
  const pipeline = normalizeUmbraUiPipelineSelection(rawState.pipeline, sourceRequest.pipeline);
  const state: Record<string, any> = {
    ...revisionColumns(rawState, group.prompts, prompts.length, slots),
    pipeline,
    modelFamily: pipeline.modelFamily,
    umbraUiFeature: pipeline.feature,
  };
  const loaded = await loadRequestedPowerPrompterPipeline(state);
  if (!loaded.item.compatible) {
    throw new Error(`Selected generation pipeline is not compatible.${loaded.item.missing.length > 0 ? ` Missing: ${loaded.item.missing.join(', ')}` : ''}`);
  }
  await assertPPQueueExecutionReady(loaded, state);

  // Validation may outlive the source work or another admission of this ID.
  const validated = inspect();
  const { task: sourceTask, work: sourceQueuedWork, history: sourceHistory } = validated;
  const validateMove = (stage: 'move' | 'moveApply', changed = false) => groupGuard(stage, {
    request: sourceRequest, task: sourceTask, queued: !!sourceQueuedWork, history: sourceHistory,
    terminal: isPowerPrompterQueueControllerTerminalStatus(sourceRequest.status),
    ordering: groupOrderConflict(sourceRequestId), duplicate: stage === 'move' && duplicate(validated),
    changed: changed || mutationRows(sourceRequest.prompts, 'check', undefined, originalPendingPrompts).changed,
  });
  const prepared = validateMove('move', !beforeValidation('pipeline', validated));
  if (prepared === 'stale' || prepared === 'busy') {
    throw new Error('The source queue group is no longer available in the backend queue. Reopen the queue editor from the current Queue Manager state.');
  }
  if (prepared === 'duplicate') throw new Error(`Duplicate backend queue request id (${requestId}) is already queued.`);
  if (!sourceHistory || prepared === 'missing') throw new Error('The source queue history is unavailable. Reopen the queue editor.');
  if (prepared !== 'ready') throw new Error('The source queue group has an unsaved edit. Finish or repair that edit before moving its prompts.');
  state.dispatchDelayMs = resolvePowerPrompterAdmissionDispatchDelay(powerPrompterDispatchDelayControl, {
    requestedDelayMs: state.dispatchDelayMs,
    admissionRevision: dispatchDelayRevision,
    effectiveLiveDelayMs: sourceRequest.dispatchDelayMs,
    inheritQueueDispatchDelay: state.inheritQueueDispatchDelay === true,
  });
  const priorSourceAdmissionGate = sourceQueuedWork?.admissionGate;
  const sourceHoldGate = createPowerPrompterAdmissionGate();
  const newGroupGate = createPowerPrompterAdmissionGate();
  // The outer reservation owns this source through asynchronous rollback.
  // A different source can reuse the destination ID before cleanup finishes.
  const executionBlockId = `add_group:${sourceRequestId}`;
  // A source worker may already be compiling a prompt. The submit-marker wait below
  // observes this block before it can POST the next prompt to ComfyUI.
  backendPowerPrompterExecutionBlocks.add(executionBlockId);
  if (sourceQueuedWork) sourceQueuedWork.admissionGate = sourceHoldGate;
  let sourceRemovalDurable = false;
  let applyingRemoval = false;
  let sourceCleanup: AppliedPromptRemovals = {
    affectedRequestIds: [], removedRequestIds: [], promptRemovals: [],
  };
  let newQueuedWork: BackendPowerPrompterQueuedWork | null = null;
  let destination: PowerPrompterQueueControllerRequest | null = null;
  const sourcePendingPromptIndices = Array.from(originalPendingPrompts.keys());
  const appliedRows = new Map<number, PowerPrompterQueueControllerPrompt>();
  let markers: Set<number> | undefined;
  let priorMarkers: Set<number> | undefined;
  let destinationHistory: BackendPPHistory | undefined;
  const transfer = (stage: 'admission' | 'commit' | 'recover', live: ReturnType<typeof inspect>,
    source = false, active = false) => mutationTransfer(stage, {
    count: sourcePendingPromptIndices.length, source, active, worker: backendPowerPrompterQueueTasks.has(sourceRequestId),
    durable: sourceRemovalDurable, destination, current: live.requests.destination,
    history: ppBackendHistory.get(requestId), prior: destinationHistory, gate: newGroupGate, expected: newQueuedWork,
    queued: live.queued.destination, running: backendPowerPrompterQueueTasks.has(requestId),
  });
  let receipt: ReturnType<typeof groupReceipt> | undefined;
  try {
  const ownsSource = captureMutationOwner(validated);

  const fields = groupFields('add', group, state, sourceRequest);
  const { promptSetIds, promptOutputSubfolders, promptStyleNames, generations } =
    incomingGroupColumns(state, prompts.length, fields.activeSetId, PP_MAX_QUEUE_SETS);
  const generationByPrompt = normalizePromptRows(generations);
  const activeSetId = promptSetIds[0] ?? sourceRequest.activeSetId;
  const mode = fields.mode;

  startPowerPrompterQueueControllerRequest({
    requestId,
    mode, activeSetId,
    pipeline: getPowerPrompterPipelineSelection(state, loaded),
    pipelineName: loaded.selectedPipeline?.modelFamily || loaded.item.name,
    workflowImplementationId: loaded.item.id,
    workflowImplementationName: loaded.item.name,
    prompts,
    promptSetIds,
    promptOutputSubfolders,
    promptStyleNames,
    generationByPrompt,
    preservePaused: true,
    historyState: state,
    admissionGate: newGroupGate,
  }, preferredSourceWs, 'group_added');

  const request = controller('destination').destination ?? null;
  if (!request) throw new Error('Failed to add the new queue group.');
  destination = request;
  destinationHistory = ppBackendHistory.get(requestId);
  const verify = groupReceipt(request, destinationHistory, newGroupGate);
  receipt = verify;
  const matches = (released: boolean, view = controller('destination')) =>
    verify(released, view.destination, ppBackendHistory.get(requestId));
  const moving = () => {
    const live = inspect();
    if (!matches(false, live.requests)) return false;
    const ready = validateMove('moveApply', !ownsSource('held', live)) === 'ready';
    return transfer('admission', live, ready) === 'continue';
  };
  await awaitBackendPowerPrompterInitialHistory([requestId]);
  if (!moving()) {
    throw new Error('The source queue group changed while the new group was being saved. Reopen the queue editor.');
  }

  newQueuedWork = {
    sourceWs: preferredSourceWs || null,
    requestId,
    admissionGate: newGroupGate,
    prompts,
    loaded,
    data: queuedGroupData(group, state, { mode, activeSetId }, pipeline, 0, prompts, generationByPrompt,
      { promptSetIds, promptOutputSubfolders, promptStyleNames }),
  };
  // Other drain paths may already be active. Put the new work behind its gate
  // before the source removal write, so a post-commit exception cannot lose it.
  backendPowerPrompterQueuedWork.push(newQueuedWork);

  if (sourcePendingPromptIndices.length) {
    const readPlan = await prepareControllerRemovals([{
      requestId: sourceRequestId,
      promptIndices: sourcePendingPromptIndices,
    }]);
    const changes = readPlan();
    const removal = changes[0];
    // Snapshot marker ownership only on the turn that applies this exact plan.
    markers = sourceTask?.removedPromptIndices;
    const preserved = changes.length === 1 && removal.requestId === sourceRequestId
      ? stagedGroupRemoval(sourcePendingPromptIndices, removal.plan.remove, markers) : null;
    if (!moving() || !revisionTransfer('plan', sourcePendingPromptIndices.length, !!preserved)) {
      throw new Error('The source queue group changed while its prompts were being moved. Reopen the queue editor.');
    }
    priorMarkers = preserved ?? undefined;
    const previousWrite = sourceHistory.lastWrite;
    applyingRemoval = true;
    // Capture exact tombstones at installation, before synchronous
    // notification callbacks can replace them with other canceled rows.
    sourceCleanup = applyPowerPrompterQueueControllerPromptRemovals(changes, preferredSourceWs, appliedRows);
    const sourceRemovalWrite = sourceHistory.lastWrite;
    if (!revisionTransfer('write', sourcePendingPromptIndices.length, !!sourceRemovalWrite && sourceRemovalWrite !== previousWrite)) {
      throw new Error('The source queue removal was not saved.');
    }
    await sourceRemovalWrite;
  }
  sourceRemovalDurable = true;
  const committed = mutationRows(sourceRequest.prompts, 'commit', undefined, appliedRows);
  const beforeCleanup = inspect();
  const action = transfer('commit', beforeCleanup,
    ownsSource('held', beforeCleanup) && committed.removedCount === sourcePendingPromptIndices.length,
    committed.active);
  if (action === 'stale' || action === 'detach') {
    throw new Error(`Queue group ${requestId} was saved, but the source changed during its transfer. Reopen Queue Manager before retrying.`);
  }
  // A refresh may release the original source and synchronously replace
  // either owner. Resolve the exact two splices before changing either list.
  if (sourcePendingPromptIndices.length > 0 && sourceQueuedWork) {
    refreshBackendPowerPrompterQueuedWorkFromController(sourceRequestId, { request: sourceRequest, work: sourceQueuedWork });
  }
  const latest = inspect();
  const retire = action === 'retire';
  const requests = groupCleanup(latest.requests, sourceRequest, request, retire);
  const backlog = groupCleanup(latest.queued, sourceQueuedWork, newQueuedWork, retire);
  if (!requests || !backlog || !matches(false, latest.requests)
    || transfer('admission', latest, true) !== 'continue') {
    throw new Error('The new queue group changed while its admission was being published.');
  }
  if (retire) {
    sourceCleanup = {
      affectedRequestIds: Array.from(new Set([...sourceCleanup.affectedRequestIds, sourceRequestId])),
      removedRequestIds: Array.from(new Set([...sourceCleanup.removedRequestIds, sourceRequestId])),
      promptRemovals: sourceCleanup.promptRemovals,
    };
  }

  placeAddedGroup(powerPrompterQueueControllerState.requests, sourceRequestId,
    beforeCleanup.requests.first, requestId, false, requests);
  placeAddedGroup(backendPowerPrompterQueuedWork, sourceRequestId,
    beforeCleanup.queued.first, requestId, backendPowerPrompterQueueTasks.has(sourceRequestId), backlog);

  releaseBackendPowerPrompterAdmission(newGroupGate);
  broadcastPowerPrompterQueueControllerSnapshot('group_added', preferredSourceWs);
  appendPowerPrompterQueueLog('backend_queue_group_added', {
    sourceRequestId,
    requestId,
    promptCount: prompts.length,
    sourcePendingRemoved: sourceCleanup.promptRemovals.reduce((total, entry) => total + entry.promptIndices.length, 0),
    queuedBacklog: backendPowerPrompterQueuedWork.length,
  });
  void drainBackendPowerPrompterQueue().catch((error: any) => {
    appendPowerPrompterQueueLog('backend_queue_drain_failed', {
      error: String(error?.message || error || 'Failed to drain backend queue.'),
    });
  });
  if (!matches(true)) throw new Error('The new queue group changed while its admission was being published.');
  return {
    request: {
      ...request,
      prompts: request.prompts.map((prompt) => ({ ...prompt })),
    },
    promptCount: prompts.length,
    sourceCleanup,
  };
  } catch (error) {
    // Once admitted, a later notification can observe a different owner.
    // Reject the stale reply without unlinking already released work.
    if (newGroupGate.status === 'accepted' && receipt
      && !receipt(true, controller('destination').destination ?? null, ppBackendHistory.get(requestId))) throw error;
    const recovery = revisionRecovery(transfer('recover', inspect()), sourceRemovalDurable, applyingRemoval);
    if (recovery.unlink) {
      const restored = recovery.restore && revisionRestore(
        sourceRequest.prompts, sourcePendingPromptIndices, originalPendingPrompts, appliedRows,
        controller('source').source === sourceRequest
          && ppBackendHistory.get(sourceRequestId) === sourceHistory && !sourceHistory.deleted,
        backendPowerPrompterQueueTasks.get(sourceRequestId) === sourceTask && sourceTask?.removedPromptIndices === markers
          ? markers : undefined, priorMarkers,
      );
      if (restored) {
        try { broadcastPowerPrompterQueueControllerSnapshot('group_add_rolled_back', preferredSourceWs); }
        catch (notifyError) { console.warn('[PowerPrompter] Group rollback notification failed:', requestId, notifyError); }
      }
      // A conflicting gate can no longer identify our work. Remove only
      // the exact queued object we created and never delete a newer owner.
      if (newQueuedWork) {
        const slot = backendPowerPrompterQueuedWork.indexOf(newQueuedWork);
        if (slot >= 0) backendPowerPrompterQueuedWork.splice(slot, 1);
      }
      if (recovery.reject) {
        newGroupGate.settle(false);
      } else if (recovery.rollback) {
        await rollbackBackendPowerPrompterAdmission([requestId], newGroupGate);
      }
    } else {
      // The source removal and new snapshot are both committed. Keep the held
      // new work runnable even if a later in-memory refresh or log fails.
      if (recovery.requeue && newQueuedWork) {
        backendPowerPrompterQueuedWork.push(newQueuedWork);
      }
      if (recovery.release) {
        try { releaseBackendPowerPrompterAdmission(newGroupGate); }
        catch (releaseError) {
          console.warn('[PowerPrompter] Committed group admission notification failed:', requestId, releaseError);
        }
      }
      if (recovery.drain) void drainBackendPowerPrompterQueue().catch((drainError) => {
        appendPowerPrompterQueueLog('backend_queue_drain_failed', {
          error: String(drainError instanceof Error ? drainError.message : drainError),
        });
      });
      const committedRequest = controller('destination').destination ?? null;
      if (recovery.confirm && committedRequest && receipt?.(true, committedRequest, ppBackendHistory.get(requestId))) {
        return {
          request: { ...committedRequest, prompts: committedRequest.prompts.map((prompt) => ({ ...prompt })) },
          promptCount: prompts.length,
          sourceCleanup,
        };
      }
    }
    throw error;
  } finally {
    if (sourceQueuedWork?.admissionGate === sourceHoldGate) sourceQueuedWork.admissionGate = priorSourceAdmissionGate;
    sourceHoldGate.settle(true);
    backendPowerPrompterExecutionBlocks.delete(executionBlockId);
  }
}

function finishPowerPrompterQueueControllerRequest(
  requestId: string,
  status: PowerPrompterQueueControllerRequestStatus,
  reason: string,
  error?: string,
  preferredSourceWs?: ServerWebSocket<unknown> | null,
) {
  const request = findPowerPrompterQueueControllerRequest(requestId);
  if (!request) return;
  const now = Date.now();
  request.prompts = queueTerminalRows(request.prompts, status, now, error);
  request.status = status;
  request.updatedAt = now;
  for (const prompt of request.prompts) {
    void recordUmbraUiImg2ImgPromptTerminal(prompt);
    void upsertUmbraUiVideoReviewPrompt(request, prompt);
  }
  broadcastPowerPrompterQueueControllerSnapshot(reason, preferredSourceWs);
}

function failPrompterRequestsForBridge(targetWs: ServerWebSocket<unknown> | null, error: string) {
  prompterBridgeRequests.fail(targetWs, error);
}

function getPrompterMeta(ws: ServerWebSocket<unknown>): PrompterClientMeta {
  const current = prompterClientMeta.get(ws);
  if (current) return current;
  const next: PrompterClientMeta = {
    role: 'unknown',
    source: 'unknown',
    remote: (ws.data as any)?.remoteClient === true,
  };
  prompterClientMeta.set(ws, next);
  return next;
}

function getComfyPrompterTargets(): ServerWebSocket<unknown>[] {
  const targets: ServerWebSocket<unknown>[] = [];
  for (const client of wsClients.prompter) {
    if (client.readyState !== 1) continue;
    const meta = getPrompterMeta(client);
    if (meta.role === 'comfy_bridge') {
      targets.push(client);
    }
  }
  return targets;
}

function normalizePrompterBridgeCatalogEntry(data: any, fallback?: Partial<PrompterBridgeCatalogEntry>): PrompterBridgeCatalogEntry {
  const bridgeId = String(
    data?.bridgeId
    || fallback?.bridgeId
    || crypto.randomUUID()
  ).trim() || crypto.randomUUID();
  const workflowName = String(
    data?.workflowName
    || fallback?.workflowName
    || 'Comfy Workflow'
  ).trim() || 'Comfy Workflow';
  const workflowId = String(
    data?.workflowId
    || fallback?.workflowId
    || workflowName
  ).trim() || workflowName;
  const { compatible, updatedAt } = workflowBridgeStatus(data, fallback);
  const missing = uniquePrompterStrings(data?.missing ?? fallback?.missing ?? []);
  return { bridgeId, workflowId, workflowName, compatible, missing, updatedAt };
}

async function getPrompterBridgeCatalogEntries(): Promise<PrompterBridgeCatalogEntry[]> {
  let entries: PrompterBridgeCatalogEntry[] = [];
  try {
    await ensurePPApiWorkflowDir();
    entries = await scanWorkflowCatalog('bridge', await listWorkflowFiles(PP_API_WORKFLOWS_DIR),
      file => readWorkflowFile(join(PP_API_WORKFLOWS_DIR, file)),
      async (file, stat) => {
        const validation = await validatePPApiWorkflowDocument(stat.document);
        const hold = videoGraphPolicyIssue(stat.document, getVideoRoutePolicy());
        const item = workflowCatalogFile(file, validation, hold, sanitizePPApiWorkflowBaseName);
        return {
          bridgeId: PP_API_WORKFLOW_TARGET_PREFIX + item.id,
          workflowId: item.id,
          workflowName: item.name,
          compatible: item.compatible,
          missing: item.missing,
          updatedAt: stat.mtimeMs,
          source: 'api_workflow',
        };
      });
  } catch {
    // API workflow directory may not exist during very early startup.
  }
  for (const client of getComfyPrompterTargets()) {
    entries.push(normalizePrompterBridgeCatalogEntry(getPrompterMeta(client), { updatedAt: Date.now() }));
  }
  return orderWorkflowCatalog('bridge', entries, entry => entry.workflowName);
}

// A registration burst shares the filesystem scan. Resolve live bridge
// registrations after the scan, then send only to connected sockets.
let bridgeCatalogScan: Promise<PrompterBridgeCatalogEntry[]> | undefined;
function sendBridgeCatalogToClient(ws: ServerWebSocket<unknown>) {
  const respond = socketResponder(prompterClientMeta, ws, sendWs);
  const scan = bridgeCatalogScan ??= getPrompterBridgeCatalogEntries().finally(() => {
    bridgeCatalogScan = undefined;
  });
  void scan.then(items => respond({
    type: 'bridge_catalog', items, updatedAt: Date.now(),
  })).catch(error => console.warn('[PowerPrompter] Workflow catalog unavailable', error));
}

function broadcastBridgeCatalogToPowerPrompterClients() {
  for (const target of getPowerPrompterTargets()) {
    sendBridgeCatalogToClient(target);
  }
}

function resolvePrompterComfyTarget(preferredBridgeId: string): ServerWebSocket<unknown> | null {
  const preferred = String(preferredBridgeId || '').trim();
  for (const target of wsClients.prompter) {
    if (target.readyState !== 1) continue;
    const meta = prompterClientMeta.get(target);
    if (meta?.role === 'comfy_bridge' && (!preferred || String(meta.bridgeId || '').trim() === preferred)) return target;
  }
  return null;
}

function getPowerPrompterTargets(): ServerWebSocket<unknown>[] {
  const targets: ServerWebSocket<unknown>[] = [];
  for (const client of wsClients.prompter) {
    if (client.readyState !== 1) continue;
    const meta = getPrompterMeta(client);
    if (meta.role === 'powerprompter') {
      targets.push(client);
    }
  }
  return targets;
}

function broadcastPrompterSyncToComfy() {
  const payload = {
    type: 'prompter_sync',
    state: prompterSyncState,
  };
  for (const target of getComfyPrompterTargets()) {
    sendWs(target, payload);
  }
}

const UMBRA_UI_QUEUE_ADMISSION_CANCELED = Symbol('umbra_ui_queue_admission_canceled');
async function awaitUmbraUiQueueAdmissionValidation<T>(
  admission: PendingUmbraUiQueueAdmission, pending: Promise<T>,
): Promise<T | typeof UMBRA_UI_QUEUE_ADMISSION_CANCELED> {
  return Promise.race([
    pending,
    admission.cancellation.then((): typeof UMBRA_UI_QUEUE_ADMISSION_CANCELED => UMBRA_UI_QUEUE_ADMISSION_CANCELED),
  ]);
}

async function handlePrompterQueueRequest(ws: ServerWebSocket<unknown>, data: any) {
  const dispatchDelayRevision = powerPrompterDispatchDelayControl.revision;
  const { prompts, requestId, wireId, error } = prepareWorkflowRequest(data, () => crypto.randomUUID());
  if (error) {
    sendWs(ws, { type: 'queue_result', requestId: wireId, success: false, error });
    return;
  }
  const isUmbraUiRequest = normalizePowerPrompterQueueRequestOrigin(
    data?.queueOrigin ?? data?.state?.queueOrigin,
  ) === 'umbra_ui';
  const admissionToken = Symbol('umbra_ui_queue_admission');
  let cancelValidation = () => {};
  const cancellation = new Promise<void>((resolve) => { cancelValidation = resolve; });
  const admission: PendingUmbraUiQueueAdmission | null = isUmbraUiRequest
    ? { sourceWs: ws, requestId, wireId, canceled: false, cancelValidation, cancellation }
    : null;
  if (admission) {
    pendingUmbraUiQueueAdmissionTokens.set(admissionToken, admission);
    broadcastPowerPrompterQueueControllerSnapshot('umbra_ui_admission_started', ws);
  }
  try {
    const wildcards = hasPrompterQueueWildcardReferences(prompts, data?.state)
      ? admission
        ? await awaitUmbraUiQueueAdmissionValidation(admission, listPowerPrompterWildcards())
        : await listPowerPrompterWildcards()
      : [];
    if (!workflowResume(wildcards, UMBRA_UI_QUEUE_ADMISSION_CANCELED, admission)) return;
    const expansion = expandPrompterWildcardGroups([{
      prompts,
      state: data?.state,
    }], wildcards, () => admission?.canceled === true);
    const expanded = admission ? await awaitUmbraUiQueueAdmissionValidation(admission, expansion) : await expansion;
    if (!workflowResume(expanded, UMBRA_UI_QUEUE_ADMISSION_CANCELED, admission)) return;
    const [resolvedPayload] = expanded;
    const resolvedPrompts = resolvedPayload.prompts;
    data = {
      ...data,
      prompts: resolvedPrompts,
      state: resolvedPayload.state,
    };
    await handlePrompterApiWorkflowQueueRequest(ws, data, requestId, resolvedPrompts, admission, dispatchDelayRevision, wireId);
  } catch (error: any) {
    if (admission?.canceled) return;
    sendWs(ws, {
      type: 'queue_result',
      requestId: wireId,
      success: false,
      error: String(error?.message || 'Failed to enqueue generation pipeline request.'),
    });
  } finally {
    if (admission) {
      pendingUmbraUiQueueAdmissionTokens.delete(admissionToken);
      broadcastPowerPrompterQueueControllerSnapshot('umbra_ui_admission_finished', ws);
    }
  }
}

function clonePPSerializable<T>(value: T): T {
  try {
    return structuredClone(value);
  } catch {
    return JSON.parse(JSON.stringify(value ?? null));
  }
}

function ensurePPApiNodeInputs(node: any): Record<string, unknown> | null {
  if (!node || typeof node !== 'object') return null;
  if (!node.inputs || typeof node.inputs !== 'object' || Array.isArray(node.inputs)) {
    node.inputs = {};
  }
  return node.inputs as Record<string, unknown>;
}

function setPPApiNodeInput(node: any, inputName: string, value: unknown) {
  const inputs = ensurePPApiNodeInputs(node);
  if (!inputs) return;
  inputs[inputName] = value;
}

function getPPApiNodeRole(node: any): string {
  return String(node?._meta?.umbra_role || '').trim().toLowerCase();
}

function formatUmbraUiLocalDate(date = new Date()): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function sanitizeUmbraUiOutputPrefix(rawValue: unknown, fallback: string): string {
  const path = String(rawValue || '').trim();
  const leaf = path.slice(Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')) + 1) || fallback;
  return outputSegment(leaf, 'video') || fallback;
}

async function applyVideoOutput(node: any, generation: PowerPrompterGenerationControls, route: PipelineRoute) {
  if (!route.video || !generation.video) return;
  const video = generation.video;
  if (route.ui && generation.outputFolder) {
    await resolveUmbraPinnedTaskFolder(generation.outputFolder, settingsManager.getAppSettings()['library.pinnedFolders'], resolvePathCandidate, 'Video', getGalleryTransferAllowedRoots());
  }
  setPPApiNodeInput(node, 'filename_prefix', route.ui
    ? `Umbra UI/${route.outputMode}/${formatUmbraUiLocalDate()}/${sanitizeUmbraUiOutputPrefix(video.outputPrefix, 'UmbraUI_Video')}`
    : video.outputPrefix);
  if (node.class_type === 'DaSiWa_EnhancedVideoCombine') {
    setPPApiNodeInput(node, 'container', route.container);
    setPPApiNodeInput(node, 'codec', route.codec);
  } else {
    setPPApiNodeInput(node, 'format', video.format);
    setPPApiNodeInput(node, 'codec', video.codec);
  }
}

function h3AccelerationControls(video: PowerPrompterVideoControls): MiniMaxH3AccelerationControls {
  const { minimaxH3, frames, mode, frameGuideMode } = video;
  return {
    ...minimaxH3, guideFrameCount: frames,
    directorMode: minimaxH3.director.enabled ? miniMaxH3DirectorMode(mode, frameGuideMode, minimaxH3.director) : undefined,
  };
}

async function applyRoleDirector(
  node: any, generation: PowerPrompterGenerationControls, activePrompt: string,
  sizing: { samplingWidth: number; samplingHeight: number },
) {
  const video = generation.video!;
  const minimaxH3 = video.minimaxH3;
  const { directorMode, timeline, builderState } = await planH3Director(minimaxH3.director, video.mode, video.frameGuideMode);
  setPPApiNodeInput(node, 'mode', directorMode);
  setPPApiNodeInput(node, 'prompt', activePrompt);
  setPPApiNodeInput(node, 'width', sizing.samplingWidth);
  setPPApiNodeInput(node, 'height', sizing.samplingHeight);
  setPPApiNodeInput(node, 'duration', normalizeMiniMaxH3VideoFrames(video.frames) / 24);
  setPPApiNodeInput(node, 'ref_image_size', minimaxH3.referenceImageSize);
  setPPApiNodeInput(node, 'timeline_data', timeline);
  setPPApiNodeInput(node, 'builder_state', builderState);
  setPPApiNodeInput(node, 'frame_rate', 24);
}

async function compileLtx23OmniForgeGraph(generation: PowerPrompterGenerationControls, prompt: string) {
  const video = generation.video;
  const route = await planPipelineCompilation(generation, { omni: true });
  if (route.issue || !video) throw new Error(route.issue);
  const graph = await buildLtx23OmniForgeWorkflow({
    controls: video.ltx.omniForge, prompt, negativePrompt: generation.negativePrompt || '',
    width: video.width, height: video.height, frames: video.frames, fps: video.fps, seed: generation.seed,
    loraStack: video.loraStack, audioEnabled: video.ltx.audioEnabled,
  });
  applyVideoOutput(graph.output, generation, route);
  // The OmniForge output controls own encoding; the common role only supplies routing.
  graph.output.inputs.container = video.ltx.omniForge.outputEncoding.container;
  graph.output.inputs.codec = video.ltx.omniForge.outputEncoding.codec;
  return graph;
}

async function compileUmbraUiPipelineWorkflow(
  rawWorkflow: unknown,
  state: any,
  options: {
    prompt: string;
    generation: unknown;
    promptSetId: number;
    outputSubfolder: string;
    queueOrigin?: PowerPrompterQueueRequestOrigin;
    styleSeedMode?: unknown;
    selectedPipeline?: UmbraUiPipelineDescriptor;
  }
) {
  const cloned = clonePPSerializable(rawWorkflow);
  const promptGraph = extractPPApiPromptGraph(cloned);
  if (!promptGraph) {
    throw new Error('Selected generation pipeline does not contain a valid prompt graph.');
  }

  const rawGeneration = options.generation || state?.generation;
  assertVideoGenerationPolicy(rawGeneration, getVideoRoutePolicy(), promptGraph);
  const workflowDescriptor = await describePPApiWorkflow(rawWorkflow, true, promptGraph);
  const generation = normalizePPGenerationControls(await bindPPGenerationToWorkflowVideo(
    rawGeneration,
    workflowDescriptor,
    getUmbraUiVideoControlsSession,
  ));
  const activePrompt = String(options.prompt || state?.activePrompt || '').trim();
  if (isLtx23OmniForgeWorkflow(promptGraph)) {
    const graph = await compileLtx23OmniForgeGraph(generation, activePrompt);
    return { promptGraph: graph, workflowPayload: clonePPSerializable(workflowMetadata(graph, graph)) };
  }
  const activeImagePipeline = options.selectedPipeline;
  normalizeIrisSamplingControls(promptGraph, generation);
  const activeImageCapabilities = activeImagePipeline?.capabilities;
  const optionalStagePolicy = resolveUmbraUiOptionalStagePolicy(
    activeImageCapabilities,
    generation.hiresFix || {},
    Array.isArray(generation.detailerPipeline) ? generation.detailerPipeline : [],
    generation.outputUpscale || {},
  );
  const modelPrompt = await applyModelLoras(promptGraph, activePrompt);
  const promptSetId = clampPPQueueSetId(options.promptSetId ?? state?.activeQueueSet ?? state?.activeSetId ?? 1);
  const outputSubfolder = String(options.outputSubfolder || '').trim().replace(/\\/g, '/');
  const setLabel = `Set ${promptSetId}`;
  const img2img = generation.img2img || PP_DEFAULT_GENERATION_CONTROLS.img2img!;
  const route = await planPipelineCompilation(generation, {
    selected: activeImagePipeline, origin: options.queueOrigin, subfolder: outputSubfolder,
    seedMode: options.styleSeedMode || state?.styleSeedMode, sourceImageName: img2img.sourceImageName,
  });
  const requestedPinnedOutputFolder = route.pinned ? generation.outputFolder : '';
  const pinnedOutputFolder = resolveUmbraUiPinnedOutputFolder(
    requestedPinnedOutputFolder,
    settingsManager.getAppSettings()['library.pinnedFolders'],
    resolvePathCandidate,
  );
  const prompterOutputLayout = resolveUmbraUiPrompterOutputLayout({
    queueOrigin: options.queueOrigin,
    outputMode: route.layoutMode,
    promptSetId,
    outputSubfolder,
    dateFolder: formatUmbraUiLocalDate(),
    pinnedOutputFolder,
  });
  if (route.issue) throw new Error(route.issue);

  const { model: modelInputs, values: workflowResourceValues } = await bindPPWorkflow(
    workflowDescriptor.resources, generation, promptGraph, workflowDescriptor.mediaType === 'image',
  );
  if (workflowDescriptor.mediaType === 'image') applyImagePipelineSettings(promptGraph, generation.imagePipeline);

  const { videoRoleEntries, pinnedOutputFolderApplied } = await applyGraphRoles(promptGraph, {
    generation, image: img2img, imageMode: route.imageMode,
    prompt: activePrompt, modelPrompt, modelInputs, freeze: route.freeze,
    layout: prompterOutputLayout, pinned: !!pinnedOutputFolder, setLabel, subfolder: outputSubfolder,
    capabilities: activeImageCapabilities, clipSkip: route.clipSkip, policy: optionalStagePolicy,
    hires: generation.hiresFix || PP_DEFAULT_GENERATION_CONTROLS.hiresFix!,
    pipeline: activeImageCapabilities ? optionalStagePolicy.detailerPipeline : generation.detailerPipeline || PP_DEFAULT_DETAILER_PIPELINE,
    upscale: generation.outputUpscale || PP_DEFAULT_GENERATION_CONTROLS.outputUpscale!,
    date: formatUmbraUiLocalDate,
    outputFolder: async () => pinnedOutputFolder
      ? await resolveUmbraPinnedTaskFolder(requestedPinnedOutputFolder, settingsManager.getAppSettings()['library.pinnedFolders'], resolvePathCandidate, route.task, getGalleryTransferAllowedRoots())
      : `Umbra UI/${route.outputMode}`,
    videoOutput: node => applyVideoOutput(node, generation, route),
    director: (node, sizing) => applyRoleDirector(node, generation, activePrompt, sizing),
    h3Frames: normalizeMiniMaxH3VideoFrames,
  });

  const steps = workflowAssembly(workflowDescriptor.mediaType === 'image', !!generation.video,
    !!pinnedOutputFolder, pinnedOutputFolderApplied, route);
  const video = generation.video!;
  for (const step of steps) {
    switch (step) {
      case 'unsupportedPin': throw new Error('The selected TXT2IMG pipeline does not support pinned output folders.');
      case 'iris': applyIrisPipelineControls(promptGraph, generation); break;
      case 'upscale': bypassDisabledUmbraUiOutputUpscale(promptGraph); break;
      case 'sampling': applyMossSamplingSettings(promptGraph, generation.imagePipeline?.mossSampling); break;
      case 'enhancer': applyMossPromptEnhancer(promptGraph, generation.imagePipeline?.mossPromptEnhancer === true); break;
      case 'clip':
      case 'resetClip': applyUmbraUiClipSkipToGraph(promptGraph, step === 'clip' ? generation.clipSkip : 1); break;
      case 'tile': await tileImageWorkflow(promptGraph, generation.tiledVae); break;
      case 'anima':
        applyAnima38TextEncoderControls(promptGraph, () => ({
          device: normalizeAnima38TextEncoderDevice(workflowResourceValues[ANIMA38_TEXT_ENCODER_DEVICE_RESOURCE]),
          retain: settingsManager.getAppSettings()['comfyui.anima38KeepTextEncodersLoaded'] === true,
        }));
        break;
      case 'accelerate':
        await applyMiniMaxH3Acceleration(promptGraph, h3AccelerationControls(video), {
          requested: video.minimaxH3.director.enabled, found: videoRoleEntries.has('minimax_h3_director'),
        });
        break;
      case 'inpaint':
      case 'topology': {
        const prefix = step === 'inpaint'
          ? `Umbra UI/inpainting/${formatUmbraUiLocalDate()}/${sanitizeUmbraUiOutputPrefix(video.outputPrefix, 'UmbraUI_H3_Inpaint')}`
          : '';
        await applyVideoTopology(promptGraph, videoRoleEntries, video, activePrompt, prefix);
        break;
      }
      case 'loras': await applyUmbraUiVideoLoraStack(promptGraph, video.family, video.loraStack); break;
    }
  }

  return {
    promptGraph,
    workflowPayload: clonePPSerializable(workflowMetadata(cloned, promptGraph)),
  };
}

function parseComfyPromptIdFromQueueResult(value: any): string {
  return jobPromptId(value?.prompt_id ?? value?.promptId ?? value?.id ?? value?.data?.prompt_id ?? value?.response?.prompt_id);
}

function getPowerPrompterRequestMediaType(requestId: string, promptIndex: number): 'image' | 'video' | '' {
  const generation = backendPowerPrompterQueueTasks.get(requestId)?.generationByPrompt[promptIndex]
    || findPowerPrompterQueueControllerRequest(requestId)?.prompts.find((prompt) => prompt.promptIndex === promptIndex)?.generation;
  return previewMediaType(generation);
}

async function startBackendPowerPrompterPreviewMonitor(
  requestId: string,
  task: BackendPowerPrompterQueueTask,
  sourceWs?: ServerWebSocket<unknown> | null,
) {
  const pinned = task.officialExecutionTarget;
  await openPreviewMonitor(requestId, task, {
    current: () => backendPowerPrompterQueueTasks.get(requestId) === task,
    targetCurrent: () => task.officialExecutionTarget === pinned || !!(pinned && task.officialExecutionTarget
      && sameOfficialComfyTarget(pinned, task.officialExecutionTarget)),
    endpoint: () => getBackendPowerPrompterTaskComfyBaseUrl(task),
    socket: url => new WebSocket(url),
    schedule: (run, ms) => setTimeout(run, ms),
    restart: () => { void startBackendPowerPrompterPreviewMonitor(requestId, task, sourceWs); },
    mediaType: index => getPowerPrompterRequestMediaType(requestId, index),
    privacy: classifyUmbraPrompt,
    log: appendPowerPrompterQueueLog,
    progress: payload => emitPowerPrompterRuntimeTerminalLog('job_progress', payload),
    send: payload => sendPrompterEventToTargets(payload, sourceWs),
  });
}

function closeBackendPowerPrompterPreviewMonitor(task: BackendPowerPrompterQueueTask) {
  closePreviewMonitor(task);
}

async function emitBackendPowerPrompterSavedOutputs(
  settlement: 'save' | 'empty' | 'missing',
  outputs: Array<Record<string, unknown>>,
  requestId: string,
  promptIndex: number,
  promptId: string,
  promptSetId: number,
  sourceFile: string,
  metadata?: Record<string, unknown> | null,
  sourceWs?: ServerWebSocket<unknown> | null,
  generation?: PowerPrompterGenerationControls,
  signal?: AbortSignal,
  task?: BackendPowerPrompterQueueTask,
): Promise<Array<Record<string, unknown>>> {
  const live = savedOutputOwner(task, signal, promptIndex, promptId,
    () => backendPowerPrompterQueueTasks.get(requestId), () => findPowerPrompterQueueControllerRequest(requestId));
  await getBackendPowerPrompterTaskComfyBaseUrl(task);
  signal?.throwIfAborted();
  const route = runnerOutput('settlement', !live(), { settlement });
  if (route === 'stale') return [];
  if (route === 'missing') {
    throw new Error('ComfyUI completed, but Umbra UI found no saved output for this generation. Check ComfyUI history and the output folder, then try again.');
  }
  if (route === 'empty') return [];
  const publication = await planOutputPublication(outputs, generation, metadata, COMFY_OUTPUT_ROOT, promptSetId, sourceFile);
  signal?.throwIfAborted();
  const delivery = runnerOutput('delivery', !live(), {
    publish: publication.publish, folder: !!generation?.outputFolder, frame: publication.lastFrame,
  });
  if (delivery === 'stale') return [];
  const publish = delivery === 'publish' || delivery === 'publishFrames';
  const destination = publish ? await resolveUmbraPinnedTaskFolder(generation!.outputFolder!,
    settingsManager.getAppSettings()['library.pinnedFolders'], resolvePathCandidate, 'Video', getGalleryTransferAllowedRoots()) : '';
  const comfyRoot = publish || publication.lastFrame ? getComfyToolRootFast() : '';
  let frameAborted = false;
  const files = await prepareSavedFiles(publication, generation, promptIndex, delivery, live, {
    publish: async raw => {
      const sourcePath = resolvePinnedVideoSourcePath(raw, ROOT_DIR, comfyRoot);
      const fullpath = await publishPinnedVideoOutput(sourcePath, join(destination, formatUmbraUiLocalDate()), promptId, destination,
        publication.imageInpaint);
      return { sourcePath, fullpath, filename: basename(fullpath) };
    },
    video: isLastFrameVideoOutput,
    frame: async output => {
      try {
        const videoPath = resolvePinnedVideoSourcePath(output, ROOT_DIR, comfyRoot);
        const fullpath = await saveUmbraVideoLastFrame({ videoPath, comfyRoot, allowedRoots: getGalleryTransferAllowedRoots(), signal });
        return { filename: basename(fullpath), fullpath, type: 'output', mediaKind: 'images',
          format: 'image/png', nodeId: output.nodeId, lastFrameFor: videoPath };
      } catch (error) {
        if (signal?.aborted) { frameAborted = true; return; }
        const message = `Video saved, but its last frame could not be exported: ${error instanceof Error ? error.message : String(error)}`;
        output.lastFrameExportError = message;
        console.warn('[VideoLastFrame]', message);
        appendPowerPrompterQueueLog('video_last_frame_export_failed', { requestId, promptId, path: output.fullpath, error: message });
      }
    },
  });
  const { stamped: stampedOutputs, plan, base } = await indexSavedFiles(files, generation, promptIndex, promptId, metadata, {
    uid: createPowerPrompterUid,
    parse: path => MetadataParser.parse(path),
    stamp: (path, json) => stampGeneratedImageMetadata(path, 'umbra_power_prompter', json),
    write: receipt => writePowerPrompterReceipt(POWER_PROMPTER_RECEIPT_DIR, receipt),
    failed: (event, details) => appendPowerPrompterQueueLog(event, { requestId, ...details }),
  });
  if (frameAborted) signal?.throwIfAborted();
  const savedAt = Date.now();
  const notify = await deliverSavedFiles(stampedOutputs, plan, live, {
    image: async primary => {
      try {
        const resolved = primary && resolvePath(primary.fullpath);
        const stat = resolved && await fs.stat(resolved.fullPath).catch(() => null);
        if (!live()) return;
        const privacyClass = savedOutputPrivacy(classifyUmbraMediaMetadata(metadata), classifyUmbraMediaMetadata(primary),
          classifyUmbraPrompt(task?.prompts[promptIndex]));
        await umbraImageOutputReceipts.record(requestId, stampedOutputs.map(output => output.fullpath), primary ? {
          requestId, promptIndex, promptId, path: primary.fullpath, ppuid: primary.ppuid, savedAt, privacyClass,
          revision: stat ? `W/"${stat.size}-${Math.floor(stat.mtimeMs)}"` : '',
        } : undefined);
      } catch (error) {
        appendPowerPrompterQueueLog('image_output_receipt_save_failed', { requestId, error: String(error) });
      }
    },
    latest: recordGeneratedMediaOutputs,
    completion: async output => {
      try {
        return !!(await umbraUiImg2ImgCompletionReceipts.recordSaved({
          requestId, promptIndex, outputPath: output.fullpath,
          outputOwner: generation!.outputOwner, outputMode: generation!.outputMode,
        }));
      } catch (error) {
        appendPowerPrompterQueueLog('umbra_ui_img2img_completion_receipt_save_failed', {
          requestId, error: String(error instanceof Error ? error.message : error),
        });
        return true;
      }
    },
  });
  if (!notify || !live()) return stampedOutputs;
  const payload = savedOutputEvent(requestId, promptIndex, promptId,
    previewMediaType(generation) || getPowerPrompterRequestMediaType(requestId, promptIndex),
    savedAt, publication, stampedOutputs, base);
  appendPowerPrompterQueueLog('backend_queue_saved_outputs', {
    requestId,
    promptIndex,
    promptId,
    promptSetId,
    outputCount: stampedOutputs.length,
  });
  const reviewRequest = findPowerPrompterQueueControllerRequest(requestId);
  const reviewPrompt = reviewRequest?.prompts[promptIndex];
  const review = runnerOutput('review', !live(), { review: !!reviewPrompt });
  if (review === 'stale') return stampedOutputs;
  if (review === 'review' && reviewRequest && reviewPrompt) {
    void upsertUmbraUiVideoReviewPrompt(reviewRequest, reviewPrompt, stampedOutputs);
    persistBackendPPQueueHistoryProgress(reviewRequest, stampedOutputs.map((output) => ({
      path: output.fullpath, name: basename(output.fullpath), promptIndex, promptId, setId: promptSetId,
    })));
  }
  emitPowerPrompterRuntimeTerminalLog('queue_saved_outputs', payload);
  void tagPowerPrompterSavedOutputs(payload);
  sendPrompterEventToTargets(payload, sourceWs);
  return stampedOutputs;
}

function markBackendPowerPrompterQueueStopAfterCurrent(
  requestId: string, reason: string, expected?: PowerPrompterQueueControllerRequest | null,
): boolean {
  const normalizedRequestId = String(requestId || '').trim();
  const task = backendPowerPrompterQueueTasks.get(normalizedRequestId);
  const request = findPowerPrompterQueueControllerRequest(normalizedRequestId);
  if (!task || (expected !== undefined && request !== expected)) return false;
  task.stopAfterCurrent = true;
  task.cancelReason = String(reason || 'cancel').trim() || 'cancel';
  if (request) {
    request.prompts = queueTerminalRows(request.prompts, 'stop', Date.now(), task.cancelReason);
    broadcastPowerPrompterQueueControllerSnapshot('stop_after_current_requested');
  }
  appendPowerPrompterQueueLog('backend_queue_stop_after_current_requested', {
    requestId: normalizedRequestId,
    reason: task.cancelReason,
  });
  return true;
}

function cancelBackendPowerPrompterQueueTask(
  requestId: string, reason: string, expected?: Parameters<typeof controlEffect>[0],
): boolean {
  const normalizedRequestId = String(requestId || '').trim();
  const task = backendPowerPrompterQueueTasks.get(normalizedRequestId);
  if (!task) return false;
  task.canceled = true;
  task.cancelReason = String(reason || 'cancel').trim() || 'cancel';
  try {
    task.abortController.abort(task.cancelReason);
  } catch {
    // AbortController may already be aborted.
  }
  if (backendPowerPrompterQueueTasks.get(normalizedRequestId) !== task) return true;
  const activePromptId = String(task.promptIds[task.activePromptIndex] || '').trim();
  const request = findPowerPrompterQueueControllerRequest(normalizedRequestId);
  // Abort listeners run inline and can replace the active prompt or controller.
  if (expected && controlEffect(expected, task, isPowerPrompterGroupEditHeld(normalizedRequestId),
    false, request) !== 'abort') return true;
  if (queueInterruptAction('abort', task, request, task.activePromptIndex, activePromptId) === 'send') {
    void cancelBackendPowerPrompterTaskPrompt(normalizedRequestId, task, activePromptId);
  }
  finishPowerPrompterQueueControllerRequest(
    normalizedRequestId,
    task.cancelReason === 'interrupt' ? 'interrupted' : 'canceled',
    'cancel_requested',
    task.cancelReason
  );
  appendPowerPrompterQueueLog('backend_queue_cancel_requested', {
    requestId: normalizedRequestId,
    reason: task.cancelReason,
  });
  return true;
}

function cancelBackendPowerPrompterQueuedWork(requestId: string, reason: string, expected?: {
  item?: BackendPowerPrompterQueuedWork; request?: PowerPrompterQueueControllerRequest;
}): boolean {
  const normalizedRequestId = String(requestId || '').trim();
  if (!normalizedRequestId) return false;
  const index = backendPowerPrompterQueuedWork.findIndex((entry) => entry.requestId === normalizedRequestId);
  if (index < 0 || (expected && backendPowerPrompterQueuedWork[index] !== expected.item)) return false;
  const [work] = backendPowerPrompterQueuedWork.splice(index, 1);
  work?.admissionGate?.settle(false);
  if (expected && findPowerPrompterQueueControllerRequest(normalizedRequestId) !== (expected.request ?? null)) return true;
  finishPowerPrompterQueueControllerRequest(
    normalizedRequestId,
    reason === 'interrupt' ? 'interrupted' : 'canceled',
    'queued_work_canceled',
    String(reason || 'cancel').trim() || 'cancel'
  );
  appendPowerPrompterQueueLog('backend_queue_queued_work_canceled', {
    requestId: normalizedRequestId,
    reason: String(reason || 'cancel').trim() || 'cancel',
  });
  return true;
}

function releaseBackendPowerPrompterPauseWhenIdle(
  reason: string, preferredSourceWs?: ServerWebSocket<unknown> | null, epoch = backendPowerPrompterPauseIntentEpoch,
): boolean {
  if (!powerPrompterQueueControllerState.paused || epoch !== backendPowerPrompterPauseIntentEpoch) return false;
  // An orphaned queued item owns its slot until cancellation or dispatch.
  const rows = powerPrompterQueueControllerState.requests;
  const requests = indexControllerWork(rows);
  const live = rows.some(row => hasLivePowerPrompterQueuePrompts(row.prompts));
  const orphan = backendPowerPrompterQueuedWork.some(work => !requests.has(work.requestId));
  const busy = Array.from(backendPowerPrompterQueueTasks)
    .some(([id, task]) => blocksPauseRelease(task, requests.get(id)));
  const admitting = Array.from(pendingPowerPrompterBatchAdmissionTokens.values()).some(row => !row.canceled)
    || Array.from(pendingUmbraUiQueueAdmissionTokens.values()).some(row => !row.canceled);
  if (controlPause('idle', epoch === backendPowerPrompterPauseIntentEpoch, powerPrompterQueueControllerState.paused,
    { live, orphan, busy, admitting }) !== 'release') return false;
  powerPrompterQueueControllerState.paused = false;
  powerPrompterQueueControllerState.updatedAt = Date.now();
  pendingBackendPowerPrompterPauseReleaseEpoch = null;
  broadcastPowerPrompterQueueControllerSnapshot(reason, preferredSourceWs);
  return true;
}

function deferBackendPowerPrompterPauseReleaseUntilPromptSettles(
  requestIds: readonly string[], epoch = backendPowerPrompterPauseIntentEpoch,
) {
  if (!powerPrompterQueueControllerState.paused || epoch !== backendPowerPrompterPauseIntentEpoch) return;
  // An in-flight render can outlive the durable removal. Retry the idle check
  // when submitted prompts settle, before the worker waits to skip removed work.
  const requests = indexControllerWork(powerPrompterQueueControllerState.requests);
  const busy = requestIds.some((id) => {
    const task = backendPowerPrompterQueueTasks.get(id);
    return !!task && blocksPauseRelease(task, requests.get(id), true);
  });
  if (controlPause('defer', epoch === backendPowerPrompterPauseIntentEpoch, powerPrompterQueueControllerState.paused,
    { busy }) === 'defer') {
    pendingBackendPowerPrompterPauseReleaseEpoch = epoch;
  }
}

function interruptBackendPowerPrompterActivePrompt(
  requestId: string,
  reason: string,
  preferredSourceWs?: ServerWebSocket<unknown> | null,
): boolean {
  const normalizedRequestId = String(requestId || '').trim();
  const task = backendPowerPrompterQueueTasks.get(normalizedRequestId);
  if (!task) return false;
  const promptIndex = task.activePromptIndex;
  const promptId = String(task.promptIds[promptIndex] || '').trim();
  const request = findPowerPrompterQueueControllerRequest(normalizedRequestId);
  if (queueInterruptAction('mark', task, request, promptIndex, promptId) !== 'send') return false;
  task.interruptedPromptIndices.add(promptIndex);
  updatePowerPrompterQueueControllerPrompt(normalizedRequestId, promptIndex, {
    status: 'interrupted',
    interruptionDrainConfirmed: false,
    promptId,
    error: String(reason || 'interrupt').trim() || 'interrupt',
    completedAt: Date.now(),
  }, 'active_prompt_interrupted', preferredSourceWs);
  appendPowerPrompterQueueLog('backend_queue_active_prompt_interrupted', {
    requestId: normalizedRequestId,
    promptIndex,
    promptId,
    reason: String(reason || 'interrupt').trim() || 'interrupt',
  });
  return true;
}

function targetBackendPowerPrompterInterrupt(
  stage: 'direct' | 'stopAll' | 'placement', requestId: string, task: BackendPowerPrompterQueueTask,
  index: number, promptId: string, reason: string, ws?: ServerWebSocket<unknown> | null, withdrawn?: () => boolean,
) {
  return sendQueueInterrupt(stage, task, index, promptId, {
    current: () => backendPowerPrompterQueueTasks.get(requestId),
    request: () => findPowerPrompterQueueControllerRequest(requestId),
    endpoint: () => getBackendPowerPrompterTaskComfyBaseUrl(task),
    send: (url, id) => cancelComfyJobById(url, id),
    commit: () => interruptBackendPowerPrompterActivePrompt(requestId, reason, ws),
    withdrawn,
  });
}

async function cancelBackendPowerPrompterActivePromptForStopAll(
  requestId: string,
  task: BackendPowerPrompterQueueTask,
  promptIndex: number,
  promptId: string,
): Promise<boolean> {
  try {
    const result = await targetBackendPowerPrompterInterrupt('stopAll', requestId, task, promptIndex, promptId, 'stop_all');
    if (result === 'miss') {
      appendPowerPrompterQueueLog('backend_queue_stop_all_active_cancel_not_found', { requestId, promptIndex, promptId });
    }
    return result === 'done';
  } catch (error: any) {
    appendPowerPrompterQueueLog('backend_queue_stop_all_active_cancel_failed', {
      requestId, promptIndex, promptId,
      error: String(error?.message || error || 'Failed to cancel the active generation.'),
    });
    return false;
  }
}

async function cancelBackendPowerPrompterTaskPrompt(
  requestId: string,
  task: BackendPowerPrompterQueueTask,
  promptId: string,
): Promise<void> {
  if (!promptId || task.cancelInFlightPromptIds.has(promptId)) return;
  task.cancelInFlightPromptIds.add(promptId);
  try {
    if (!await cancelComfyJobById(await getBackendPowerPrompterTaskComfyBaseUrl(task), promptId)) {
      appendPowerPrompterQueueLog('backend_queue_canceled_task_prompt_not_found', { requestId, promptId });
    }
  } catch (error: any) {
    appendPowerPrompterQueueLog('backend_queue_canceled_task_prompt_cancel_failed', {
      requestId, promptId,
      error: String(error?.message || error || 'Failed to cancel the submitted generation.'),
    });
  } finally {
    task.cancelInFlightPromptIds.delete(promptId);
  }
}

function captureBackendPowerPrompterQueueControl(
  data: any, type: 'queue_cancel' | 'queue_clear_future', paused?: boolean,
) {
  return planQueueControl(type, data?.scope === 'umbra_ui_all', collectPrompterRequestIds(data?.requestIds),
    String(data?.activeRequestId || '').trim(), powerPrompterQueueControllerState.requests,
    backendPowerPrompterQueuedWork, backendPowerPrompterQueueTasks, isPowerPrompterGroupEditHeld,
    work => normalizePowerPrompterQueueRequestOrigin(work.data?.queueOrigin ?? work.data?.state?.queueOrigin), paused);
}

function applyBackendPowerPrompterQueueControl(
  data: any,
  type: 'queue_cancel' | 'queue_clear_future',
  stopAllActiveCancellations?: Array<{ requestId: string; result: Promise<boolean> }>,
  plan = captureBackendPowerPrompterQueueControl(data, type),
) {
  const affected: string[] = [];
  for (const row of plan.operations) {
    const { requestId, task, index, promptId } = row;
    const effect = (notified: boolean, request?: PowerPrompterQueueControllerRequest | null) =>
      controlEffect(row, backendPowerPrompterQueueTasks.get(requestId),
        isPowerPrompterGroupEditHeld(requestId), notified, request);
    const action = effect(false);
    if (action === 'dequeue') {
      if (cancelBackendPowerPrompterQueuedWork(requestId, plan.reason, row)) affected.push(requestId);
    } else if (action === 'abort') {
      if (cancelBackendPowerPrompterQueueTask(requestId, plan.reason, row)) affected.push(requestId);
    } else if (action === 'unconfirmed') {
      stopAllActiveCancellations?.push({ requestId, result: Promise.resolve(false) });
    } else if (action === 'stop' || action === 'interrupt') {
      if (!markBackendPowerPrompterQueueStopAfterCurrent(requestId, plan.reason, row.request ?? null)) {
        if (action === 'interrupt') stopAllActiveCancellations?.push({ requestId, result: Promise.resolve(false) });
        continue;
      }
      affected.push(requestId);
      if (action !== 'interrupt' || !task) continue;
      const request = findPowerPrompterQueueControllerRequest(requestId);
      if (effect(true, request) !== 'interrupt') {
        stopAllActiveCancellations?.push({ requestId, result: Promise.resolve(false) });
        continue;
      }
      task.interruptCurrentRequested = true;
      const decision = queueInterruptAction('stopAll', task, request, index, promptId);
      if (decision === 'send') {
        const result = cancelBackendPowerPrompterActivePromptForStopAll(requestId, task, index, promptId);
        stopAllActiveCancellations?.push({ requestId, result });
      } else if (decision === 'unconfirmed') {
        stopAllActiveCancellations?.push({ requestId, result: Promise.resolve(false) });
      }
    }
  }
  return affected;
}

// Preserve controller, worker and queue discovery order. Rebuild the view
// after awaiting cancellation writes to include work admitted in the meantime.
function backendEmergencyPlan(command: 'emergency' | 'remaining') {
  const requests = new Map(powerPrompterQueueControllerState.requests.map(row => [row.requestId, row]));
  const live = new Set<string>();
  for (const [id, row] of requests) {
    if (row.origin === 'power_prompter' && hasLivePowerPrompterQueuePrompts(row.prompts)) live.add(id);
  }
  const ids = new Set(live);
  for (const [id, task] of backendPowerPrompterQueueTasks) {
    if (task.origin === 'power_prompter') ids.add(id);
  }
  const queued = new Map<string, PowerPrompterQueueRequestOrigin>();
  for (const work of backendPowerPrompterQueuedWork) {
    const origin = normalizePowerPrompterQueueRequestOrigin(work.data?.queueOrigin ?? work.data?.state?.queueOrigin);
    queued.set(work.requestId, origin);
    if (origin === 'power_prompter') ids.add(work.requestId);
  }
  return Array.from(ids, requestId => ({
    requestId, action: queueControlAction(command, {
      request: requests.get(requestId), task: backendPowerPrompterQueueTasks.get(requestId),
      queuedOwner: queued.get(requestId), live: live.has(requestId), history: ppBackendHistory.get(requestId),
      held: isPowerPrompterGroupEditHeld(requestId),
    }),
  }));
}

async function cancelBackendPowerPrompterQueueForEmergency() {
  const plan = backendEmergencyPlan('emergency');
  const heldRequest = plan.find(row => row.action === 'blocked');
  if (heldRequest) {
    throw new Error(`Queue group ${heldRequest.requestId} is still being saved. Retry emergency shutdown after it settles.`);
  }

  const canceledBatchRequestIds = new Set<string>();
  for (const admission of pendingPowerPrompterBatchAdmissionTokens.values()) {
    if (admission.canceled) continue;
    admission.canceled = true;
    admission.cancelValidation();
    if (cancelPowerPrompterBatchBeforeAdmission(admission.sourceWs, admission.batchRequestId)) {
      canceledBatchRequestIds.add(admission.batchRequestId);
    }
  }
  for (const upload of prompterQueueUploads.cancelAllBatches()) {
    if (cancelPowerPrompterBatchBeforeAdmission(upload.client, upload.requestId)) {
      canceledBatchRequestIds.add(upload.requestId);
    }
  }

  const canceledRequestIds: string[] = [];
  const writes: Promise<void>[] = [];
  for (const { requestId, action } of plan) {
    let canceled = false;
    if (action === 'abort') {
      canceled = cancelBackendPowerPrompterQueueTask(requestId, 'emergency_shutdown');
    } else if (action === 'dequeue') {
      canceled = cancelBackendPowerPrompterQueuedWork(requestId, 'emergency_shutdown');
    } else if (action === 'finish') {
      finishPowerPrompterQueueControllerRequest(requestId, 'canceled', 'emergency_shutdown', 'emergency_shutdown');
      canceled = true;
    }
    if (!canceled) continue;
    canceledRequestIds.push(requestId);
    // The synchronous snapshot publishes this operation's own promise.
    // Do not substitute a later progress write after yielding.
    const write = ppBackendHistory.get(requestId)?.lastWrite;
    if (write) writes.push(write);
  }
  await Promise.all(writes);
  const remainingRequestIds = backendEmergencyPlan('remaining').filter(row => row.action === 'live').map(row => row.requestId);
  const result = { canceledRequestIds, canceledBatchRequestIds: Array.from(canceledBatchRequestIds), remainingRequestIds };
  appendPowerPrompterQueueLog('backend_queue_emergency_cancel', result);
  return result;
}

async function handleUmbraQueueJobControl(req: Request): Promise<Response> {
  const data = await req.json().catch(() => null) as any;
  const requestId = String(data?.requestId || '').trim();
  const action = data?.action;
  if (!requestId || (action !== 'skip' && action !== 'remove')) return json({ error: 'A job ID and valid action are required.' }, 400);
  try {
    await controlUmbraControllerJob({
      request: findPowerPrompterQueueControllerRequest(requestId),
      action,
      remove: () => applyBackendPowerPrompterQueueControl({ requestIds: [requestId] }, 'queue_cancel').length > 0,
      skip: async () => {
        const task = backendPowerPrompterQueueTasks.get(requestId);
        if (!task) return false;
        return await targetBackendPowerPrompterInterrupt('direct', requestId, task, task.activePromptIndex,
          String(data?.promptId || ''), 'interrupt') === 'done';
      },
    });
    broadcastPowerPrompterQueueControllerSnapshot('umbra_ui_job_control');
    return json({ success: true });
  } catch (error: any) {
    return json({ error: String(error?.message || error) }, 409);
  }
}

function throwIfBackendPowerPrompterQueueCanceled(task: BackendPowerPrompterQueueTask) {
  if (!task.canceled && !task.abortController.signal.aborted) return;
  throw new Error(`${BACKEND_PP_QUEUE_CANCELLED} Reason: ${task.cancelReason || 'cancel'}`);
}

function throwBackendWorkerChanged(task: BackendPowerPrompterQueueTask): never {
  throwIfBackendPowerPrompterQueueCanceled(task);
  throw new Error(`${BACKEND_PP_QUEUE_CANCELLED} Reason: worker_changed`);
}

async function waitForBackendPowerPrompterQueueResume(
  task: BackendPowerPrompterQueueTask,
  requestId: string,
  sourceWs?: ServerWebSocket<unknown> | null,
  shouldStopWaiting?: () => boolean,
) {
  let announced = false;
  while (true) {
    const action = controllerResume(task, backendPowerPrompterQueueTasks.get(requestId) !== task,
      powerPrompterQueueControllerState.paused, backendPowerPrompterExecutionBlocks.size > 0, announced);
    if (action === 'cancel') throwBackendWorkerChanged(task);
    if (action === 'ready') return;
    if (action === 'resume') {
      appendPowerPrompterQueueLog('backend_queue_resumed', { requestId });
      broadcastPowerPrompterQueueControllerSnapshot('request_resumed', sourceWs);
      return;
    }
    if (shouldStopWaiting?.()) return;
    if (action === 'announce') {
      announced = true;
      appendPowerPrompterQueueLog('backend_queue_waiting_for_resume', { requestId });
      broadcastPowerPrompterQueueControllerSnapshot('request_paused', sourceWs);
    }
    await Bun.sleep(500);
  }
}

async function waitForVideoPolicyEligibility(
  task: BackendPowerPrompterQueueTask, requestId: string, generation: unknown,
  graph: unknown, sourceWs?: ServerWebSocket<unknown> | null,
  pending?: { index: number; row?: PowerPrompterQueueControllerPrompt },
  controller = () => findPowerPrompterQueueControllerRequest(requestId),
) {
  let announced = false;
  while (videoGenerationPolicyIssue(generation, getVideoRoutePolicy(), graph)) {
    const request = controller();
    const action = queueDispatchAction('compiled', task, pending?.index ?? task.activePromptIndex, {
      workerChanged: backendPowerPrompterQueueTasks.get(requestId) !== task || !request,
      rowChanged: !!pending && request?.prompts[pending.index] !== pending.row,
    });
    if (action === 'cancel') throwBackendWorkerChanged(task);
    if (action !== 'ready') return;
    if (!announced) {
      announced = true;
      broadcastPowerPrompterQueueControllerSnapshot('video_policy_held', sourceWs);
    }
    await Bun.sleep(500);
  }
  await waitForBackendPowerPrompterQueueResume(task, requestId, sourceWs);
}

async function waitForDurablePowerPrompterSubmitMarker(
  task: BackendPowerPrompterQueueTask,
  requestId: string,
  sourceWs?: ServerWebSocket<unknown> | null,
  controller = () => findPowerPrompterQueueControllerRequest(requestId),
) {
  if (task.origin !== 'power_prompter') return null;
  while (true) {
    const request = controller();
    const history = ppBackendHistory.get(requestId);
    const requiredRevision = history?.requiredRevision;
    const promptRemovalEpoch = history?.promptRemovalEpoch || 0;
    const decide = (stage: Parameters<typeof controllerMarker>[0]) => controllerMarker(stage, task, {
      stale: backendPowerPrompterQueueTasks.get(requestId) !== task,
      request: !!request, history: !!history,
      current: ppBackendHistory.get(requestId) === history
        && controller() === request,
      revision: history?.requiredRevision === requiredRevision,
      epoch: (history?.promptRemovalEpoch || 0) === promptRemovalEpoch,
      removing: !!history?.promptRemovalPending,
    });
    try {
      let action = decide('read');
      if (action === 'cancel') throwBackendWorkerChanged(task);
      if (action === 'missing') throw new Error('Queue history is unavailable.');
      if (action === 'revision') {
        if (requiredRevision) await requiredRevision;
        action = decide('revision');
      }
      if (action === 'write') {
        persistBackendPPQueueHistoryProgress(request!);
        const write = history!.lastWrite;
        if (!write) throw new Error('Queue submission status was not saved.');
        await write;
        await waitForBackendPowerPrompterQueueResume(task, requestId, sourceWs);
        action = decide('written');
      }
      if (action === 'cancel') throwBackendWorkerChanged(task);
      if (action === 'stop') return null;
      if (action === 'ready') return { requiredRevision, promptRemovalEpoch };
      if (action === 'wait') {
        await waitForBackendPowerPrompterQueueResume(task, requestId, sourceWs);
        // Avoid starving the writer if an edit is still settling after resume.
        if (history?.promptRemovalPending && !task.stopAfterCurrent) await Bun.sleep(25);
      }
    } catch (error) {
      const action = decide('error');
      if (action === 'cancel') throwBackendWorkerChanged(task);
      if (action === 'stop') return null;
      if (action === 'retry') continue;
      if (history) history.progressSignature = '';
      backendPowerPrompterPauseIntentEpoch += 1;
      powerPrompterQueueControllerState.paused = true;
      broadcastPowerPrompterQueueControllerSnapshot('submit_waiting_for_history', sourceWs);
      appendPowerPrompterQueueLog('backend_queue_submit_waiting_for_history', {
        requestId,
        error: String(error instanceof Error ? error.message : error),
      });
      await waitForBackendPowerPrompterQueueResume(task, requestId, sourceWs);
    }
  }
}

async function replacePersistedPPQueueGroup(
  requestId: string,
  replacement: unknown,
  preferredSourceWs?: ServerWebSocket<unknown> | null,
): Promise<{
  snapshot: PowerPrompterQueueSnapshot | null;
  requestId: string;
  replacementRequestId: string;
  promptCount: number;
  runtimeUpdated: boolean;
  lockedPromptCount?: number;
  request?: PowerPrompterQueueControllerRequest | null;
}> {
  const owns = observeGroupMutation(requestId);
  const checkPipeline = (changed = false) => groupGuard('pipeline', {
    held: isPowerPrompterGroupEditHeld(requestId), ordering: groupOrderConflict(requestId), changed,
  });
  if (checkPipeline() !== 'ready') {
    throw new Error('The queue group is being moved. Reopen the queue editor after the move completes.');
  }
  const request = findPowerPrompterQueueControllerRequest(requestId);
  const pipelineBinding = request
    ? await resolvePowerPrompterQueueReplacementPipeline(request, replacement)
    : null;
  const pipeline = checkPipeline(!owns('pipeline'));
  if (pipeline === 'busy') {
    throw new Error('The queue group is being moved. Reopen the queue editor after the move completes.');
  }
  if (pipeline !== 'ready') {
    throw new Error('The queue group changed while checking its pipeline. Refresh Queue Manager.');
  }
  const owner = captureRevisionOwner({
    request, history: ppBackendHistory.get(requestId), task: backendPowerPrompterQueueTasks.get(requestId),
    work: backendPowerPrompterQueuedWork.find(work => work.requestId === requestId),
  });
  const runtimeUpdate = await replacePowerPrompterQueueControllerGroup(
    requestId,
    replacement,
    preferredSourceWs,
    pipelineBinding,
  );
  const runtimeUpdated = runtimeUpdate.updated;
  let current = runtimeUpdate.request;
  if (runtimeUpdated) {
    let failed = false;
    let error: unknown;
    try {
      if (!runtimeUpdate.historyWrite) throw new Error('The queue history revision was not scheduled.');
      await runtimeUpdate.historyWrite;
    } catch (cause) {
      failed = true;
      error = cause;
    }
    current = findPowerPrompterQueueControllerRequest(requestId);
    const reply = owner({
      request: current, history: ppBackendHistory.get(requestId), task: backendPowerPrompterQueueTasks.get(requestId),
    }, runtimeUpdate.historyWrite, failed);
    if (reply === 'stale') throw new Error('The queue group changed while saving. Refresh Queue Manager.', { cause: error });
    if (reply === 'pause') {
      // Only this exact revision can pause a queue after a late rejection.
      backendPowerPrompterPauseIntentEpoch += 1;
      powerPrompterQueueControllerState.paused = true;
      broadcastPowerPrompterQueueControllerSnapshot('group_replace_history_failed', preferredSourceWs);
      throw new Error('The edited queue group could not be saved. The queue is paused; retry the edit before resuming.', { cause: error });
    }
  }
  const promptCount = findPowerPrompterQueueControllerRequest(requestId)?.prompts.length || 0;
  appendPowerPrompterQueueLog('backend_queue_group_replace_runtime_only', {
    requestId,
    promptCount,
    runtimeUpdated,
  });
  return {
    snapshot: null,
    requestId,
    replacementRequestId: requestId,
    promptCount,
    runtimeUpdated,
    lockedPromptCount: runtimeUpdate.lockedPromptCount,
    request: current
      ? {
          ...current,
          prompts: current.prompts.map((prompt) => ({ ...prompt })),
        }
      : null,
  };
}

function createPowerPrompterUid(prefix = 'pp'): string {
  return `${prefix}_${randomBytes(16).toString('hex')}`;
}

function normalizePowerPrompterPromptEntries(rawEntries: unknown, promptCount: number): unknown[] {
  const entries = Array.isArray(rawEntries) ? rawEntries : [];
  return Array.from({ length: Math.max(0, promptCount) }, (_, index) => {
    const entry = entries[index];
    return entry && typeof entry === 'object' ? entry : null;
  });
}

async function getPowerPrompterRestoreMetadata(
  task: BackendPowerPrompterQueueTask,
): Promise<Record<string, unknown> | undefined> {
  if (!task.editorSnapshot || typeof task.editorSnapshot !== 'object') return undefined;
  const json = JSON.stringify(task.editorSnapshot);
  if (!json) return undefined;
  const sourceHash = createHash('sha256').update(json).digest('hex');
  if (task.restoreMetadataCache?.sourceHash === sourceHash) {
    return task.restoreMetadataCache.envelope;
  }
  const compressed = await gzipAsync(Buffer.from(json, 'utf8'), { level: 9 });
  const envelope: Record<string, unknown> = {
    version: 1,
    encoding: 'gzip-base64',
    sha256: sourceHash,
    uncompressedBytes: Buffer.byteLength(json, 'utf8'),
    compressedBytes: compressed.length,
    data: compressed.toString('base64'),
  };
  task.restoreMetadataCache = { sourceHash, envelope };
  return envelope;
}

interface BackendUmbraLtxExtendedSession {
  sessionId: string;
  clipCount: number;
  totalDurationSeconds: number;
}

function readBackendUmbraLtxExtendedSession(
  generations: PowerPrompterGenerationControls[],
): BackendUmbraLtxExtendedSession | null {
  return pipelineSequence(generations, UMBRA_LTX_EXTENDED_MAX_TOTAL_SECONDS);
}

function sanitizeUmbraExtendedSessionName(value: unknown): string {
  return String(value || '')
    .trim()
    .replace(/[^a-z0-9_-]+/gi, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80) || 'extended-video';
}

function injectUmbraExtendedContinuationPreview(
  promptGraph: Record<string, any>,
  frameCount: number,
  sessionId: string,
  clipIndex: number,
): string {
  const decodeEntry = Object.entries(promptGraph).find(([, node]) => (
    getPPApiNodeRole(node) === 'video_decode'
  ));
  if (!decodeEntry) {
    throw new Error('The LTX pipeline has no decoded video output for Umbra Extended continuation.');
  }
  const sessionName = sanitizeUmbraExtendedSessionName(sessionId);
  const selectNodeId = `umbra_extended_select_${clipIndex + 1}`;
  const previewNodeId = `umbra_extended_preview_${clipIndex + 1}`;
  promptGraph[selectNodeId] = {
    class_type: 'ImageFromBatch',
    inputs: {
      image: [decodeEntry[0], 0],
      batch_index: Math.max(0, frameCount - 1),
      length: 1,
    },
    _meta: {
      title: `Umbra Extended continuation ${clipIndex + 1}`,
      umbra_role: 'extended_continuation_select',
      umbra_extended_session: sessionName,
    },
  };
  promptGraph[previewNodeId] = {
    class_type: 'PreviewImage',
    inputs: {
      images: [selectNodeId, 0],
    },
    _meta: {
      title: `Umbra Extended continuation preview ${clipIndex + 1}`,
      umbra_role: 'extended_continuation_preview',
      umbra_extended_session: sessionName,
    },
  };
  return previewNodeId;
}

function resolveUmbraExtendedOutputAbsolutePath(output: Record<string, unknown>): string {
  const rawPath = String(output.fullpath || output.fullPath || output.path || '').trim();
  if (!rawPath) return '';
  return isAbsolute(rawPath) ? resolve(rawPath) : resolve(ROOT_DIR, rawPath);
}

async function stageUmbraExtendedContinuationFrame(options: {
  outputs: Array<Record<string, unknown>>;
  previewNodeId: string;
  sessionId: string;
  clipIndex: number;
}): Promise<string> {
  const preview = pipelineMedia(options.outputs, options.previewNodeId);
  if (!preview) {
    throw new Error(`Umbra Extended clip ${options.clipIndex + 1} did not publish its continuation frame.`);
  }
  const sourcePath = resolveUmbraExtendedOutputAbsolutePath(preview);
  if (!sourcePath || !await Bun.file(sourcePath).exists()) {
    throw new Error(`Umbra Extended continuation frame is missing for clip ${options.clipIndex + 1}.`);
  }
  const sessionName = sanitizeUmbraExtendedSessionName(options.sessionId);
  const relativeDirectory = join('UmbraExtended', sessionName);
  const inputDirectory = join(getComfyInputRootFast(), relativeDirectory);
  const filename = `clip-${String(options.clipIndex + 1).padStart(2, '0')}-last.png`;
  await fs.mkdir(inputDirectory, { recursive: true });
  await fs.copyFile(sourcePath, join(inputDirectory, filename));
  return join(relativeDirectory, filename).replace(/\\/g, '/');
}

async function finalizeUmbraExtendedVideo(options: {
  session: BackendUmbraLtxExtendedSession;
  requestId: string;
  clipPaths: string[];
  sourceWs: ServerWebSocket<unknown> | null;
  signal?: AbortSignal;
  task?: BackendPowerPrompterQueueTask;
}): Promise<string> {
  const checkOwner = () => {
    options.signal?.throwIfAborted();
    if (options.task && backendPowerPrompterQueueTasks.get(options.requestId) !== options.task) {
      throwBackendWorkerChanged(options.task);
    }
  };
  checkOwner();
  const assembly = pipelineClip('finalize', options.session.clipCount, options.clipPaths.length);
  if (assembly === 'incomplete') {
    throw new Error(`Umbra Extended completed ${options.clipPaths.length} of ${options.session.clipCount} clips.`);
  }
  const firstPath = options.clipPaths[0];
  const outputDirectory = dirname(options.clipPaths[options.clipPaths.length - 1] || firstPath);
  const sessionName = sanitizeUmbraExtendedSessionName(options.session.sessionId);
  const outputPath = join(outputDirectory, `Umbra_Extended_${sessionName}.mp4`);
  const workDirectory = join(USER_DIR, 'UmbraUI', 'Queue', 'Extended', sessionName);
  const temporaryOutput = join(outputDirectory, `.Umbra_Extended_${sessionName}_${crypto.randomUUID()}.mp4`);
  try {
    if (assembly === 'copy') {
      await fs.copyFile(options.clipPaths[0], temporaryOutput);
    } else {
      await concatenateUmbraExtendedVideoClips({
        comfyRoot: getComfyToolRootFast() || join(ROOT_DIR, 'Tools', 'ComfyUI'),
        clipPaths: options.clipPaths,
        outputPath: temporaryOutput,
        workDirectory,
        signal: options.signal,
      });
    }
    checkOwner();
    await fs.rename(temporaryOutput, outputPath);
  } finally {
    await fs.rm(temporaryOutput, { force: true }).catch(() => undefined);
  }
  checkOwner();
  const portablePath = toClientPath(outputPath);
  recordGeneratedMediaOutputs([{ path: outputPath }]);
  const reviewRequest = findPowerPrompterQueueControllerRequest(options.requestId);
  const finalPrompt = reviewRequest?.prompts[options.session.clipCount - 1];
  if (reviewRequest && finalPrompt) {
    await upsertUmbraUiVideoReviewPrompt(reviewRequest, finalPrompt, [
      {
        id: `${portablePath}:extended-final`,
        filename: basename(outputPath),
        fullpath: portablePath,
        mediaKind: 'extended_final',
      },
    ], true);
  }
  checkOwner();
  sendPrompterEventToTargets({
    type: 'queue_saved_outputs',
    requestId: options.requestId,
    promptIndex: options.session.clipCount - 1,
    promptId: finalPrompt?.promptId || '',
    mediaType: 'video',
    source: 'backend_pipeline',
    extended: {
      sessionId: options.session.sessionId,
      clipCount: options.session.clipCount,
      totalDurationSeconds: options.session.totalDurationSeconds,
    },
    outputs: [{
      id: `${portablePath}:extended-final`,
      filename: basename(outputPath),
      fullpath: portablePath,
      mediaKind: 'extended_final',
    }],
  }, options.sourceWs);
  appendPowerPrompterQueueLog('backend_queue_extended_video_completed', {
    requestId: options.requestId,
    sessionId: options.session.sessionId,
    clipCount: options.session.clipCount,
    outputPath: portablePath,
  });
  return portablePath;
}

async function runBackendPowerPrompterPipelineQueue(
  sourceWs: ServerWebSocket<unknown> | null,
  requestId: string,
  prompts: string[],
  loaded: LoadedPPApiWorkflow,
  data: any,
  removedPromptIndices: ReadonlySet<number> = new Set(),
) {
  const state = data?.state && typeof data.state === 'object' ? data.state : {};
  const fields = submissionFields(data, state, loaded);
  const { promptSetIds, promptOutputSubfolders, promptStyleNames, generations } =
    incomingGroupColumns(state, prompts.length, fields.activeSetId, PP_MAX_QUEUE_SETS, undefined, 'submission');
  const start = runnerPrepare(promptOutputSubfolders, state.restoredSavedQueue === true, !!officialCaptureMetadata(loaded.document));
  const promptEntries = normalizePowerPrompterPromptEntries(state.promptEntries, prompts.length);
  const generationByPrompt = normalizePromptRows(generations);
  let extendedSession: BackendUmbraLtxExtendedSession | null = null;
  const promptIds: string[] = [];
  const completedIds = new Set<string>();
  const task: BackendPowerPrompterQueueTask = {
    abortController: new AbortController(),
    canceled: false,
    cancelReason: '',
    stopAfterCurrent: false,
    interruptCurrentRequested: false,
    cancelInFlightPromptIds: new Set<string>(),
    prompts,
    promptSetIds,
    promptOutputSubfolders,
    promptStyleNames,
    promptEntries,
    origin: fields.origin,
    generationByPrompt,
    editorSnapshot: state.editorSnapshot && typeof state.editorSnapshot === 'object' ? state.editorSnapshot : null,
    restoreMetadataCache: null,
    loaded,
    removedPromptIndices: new Set(removedPromptIndices),
    interruptedPromptIndices: new Set<number>(),
    promptIds: prompts.map(() => ''),
    activePromptIndex: 0,
    previewWs: null,
    comfyActivity: new ComfyPromptActivity(),
    previewReconnectTimer: null,
    previewReconnectAttempts: 0,
    previewMonitorClosed: false,
    previewProgressSignatures: new Map<string, string>(),
  };
  let queueAcceptedSent = false;
  const counts = { failed: 0, completed: 0, interrupted: 0 };
  let extendedImg2VideoPipeline: LoadedPPApiWorkflow | null = null;
  let extendedContinuationImageName = '';
  const extendedClipPaths: string[] = [];
  const stale = () => backendPowerPrompterQueueTasks.get(requestId) !== task;
  const readController = queueControllerCursor(requestId, powerPrompterQueueControllerState);
  const finish = (stage: 'stopped' | 'tail' | 'done' | 'error', message = ''): boolean => {
    const event = runnerFinish(stage, task, counts, stale(), message.includes(BACKEND_PP_QUEUE_CANCELLED));
    if (event.outcome === 'stale') return true;
    if (event.outcome === 'continue') return false;
    const wire = runnerMessages(event, requestId, counts, prompts.length, promptIds, task.cancelReason, message);
    for (const action of event.sequence) {
      if (stale()) break;
      switch (action) {
        case 'controller':
          finishPowerPrompterQueueControllerRequest(requestId, event.status, event.controller, wire.detail, sourceWs);
          break;
        case 'idle': sendPrompterEventToTargets(wire.idle, sourceWs); break;
        case 'failure': sendPrompterEventToTargets(wire.failure, sourceWs); break;
        case 'log': appendPowerPrompterQueueLog(event.log, wire.log); break;
      }
    }
    return true;
  };

  const finishBeforeNextPromptIfStopped = () => finish('stopped');
  const failUncertainSubmission = (promptIndex: number, cause: unknown): never => {
    backendPowerPrompterPauseIntentEpoch += 1;
    powerPrompterQueueControllerState.paused = true;
    broadcastPowerPrompterQueueControllerSnapshot('submission_outcome_unknown', sourceWs);
    const detail = String(cause instanceof Error ? cause.message : cause || 'No prompt ID was returned.');
    appendPowerPrompterQueueLog('backend_queue_submission_outcome_unknown', { requestId, promptIndex, error: detail });
    throw new Error(`ComfyUI did not confirm whether the generation was queued. The queue is paused; check ComfyUI before resuming. ${detail}`);
  };
  backendPowerPrompterQueueTasks.set(requestId, task);
  try {
    if (start.monitor) void startBackendPowerPrompterPreviewMonitor(requestId, task, sourceWs);
    appendPowerPrompterQueueLog('backend_queue_start', {
      requestId,
      promptCount: prompts.length,
      apiWorkflowId: loaded.item.id,
      apiWorkflowName: loaded.item.name,
    });
    startPowerPrompterQueueControllerRequest({
      requestId,
      origin: fields.origin,
      queuePlacement: fields.queuePlacement,
      mode: fields.mode,
      activeSetId: promptSetIds[0] ?? fields.activeSetId,
      pipeline: getPowerPrompterPipelineSelection(state, loaded),
      pipelineName: fields.pipelineName,
      workflowImplementationId: loaded.item.id,
      workflowImplementationName: loaded.item.name,
      prompts,
      promptSetIds,
      promptOutputSubfolders,
      promptStyleNames,
      generationByPrompt,
      historyState: state,
      preservePaused: true,
      removedPromptIndices: task.removedPromptIndices,
    }, sourceWs);
    extendedSession = start.session ? readBackendUmbraLtxExtendedSession(generationByPrompt) : null;
    if (extendedSession) {
      const opening = pipelineClip('open', extendedSession.clipCount, 0, '', task.loaded.selectedPipeline?.feature);
      if (opening === 'unsupported') {
        throw new Error('Umbra Extended must begin with a locked LTX-2.3 text-to-video or image-to-video pipeline.');
      }
      if (opening === 'reuse') extendedImg2VideoPipeline = task.loaded;
      if (opening === 'load') {
        extendedImg2VideoPipeline = (
          await resolveUmbraUiPipeline('img2vid', 'LTX-2.3', generationByPrompt[0]?.modelType || 'checkpoint')
        ).loaded;
      }
    }
    promptLoop: for (let index = 0; index < prompts.length; index += 1) {
      let stage = 0;
      turn: for (;;) {
        const step = workTurn(stage, task, index, stale());
        stage = step.stage;
        switch (step.action) {
          case 'cancel': throwBackendWorkerChanged(task);
          case 'stop': finishBeforeNextPromptIfStopped(); return;
          case 'end': break promptLoop;
          case 'interrupt': throw new Error(`${BACKEND_PP_QUEUE_CANCELLED} Reason: stop_all`);
          case 'skip':
            task.activePromptIndex = index;
            appendPowerPrompterQueueLog('backend_queue_prompt_skipped_removed', {
              requestId, promptIndex: index, total: prompts.length,
            });
            continue promptLoop;
          case 'dispatch':
            task.activePromptIndex = index;
            break turn;
          case 'resume':
            await waitForBackendPowerPrompterQueueResume(task, requestId, sourceWs);
            break;
          case 'priority':
            await drainBackendPowerPrompterPriorityWork();
            break;
          case 'delayFirst':
          case 'delay': {
            const shouldStopWaiting = () => {
              throwIfBackendPowerPrompterQueueCanceled(task);
              return queueDispatchAction('delay', task, index, { workerChanged: stale() }) !== 'ready';
            };
            await waitForPowerPrompterDispatchDelay({
              getDelayMs: () => readController()?.dispatchDelayMs ?? 0,
              shouldStop: shouldStopWaiting,
              waitUntilRunnable: () => waitForBackendPowerPrompterQueueResume(task, requestId, sourceWs, shouldStopWaiting),
              runPriorityWork: () => drainBackendPowerPrompterPriorityWork(step.action === 'delayFirst'
                ? normalizePowerPrompterQueuePlacement(data?.queuePlacement ?? state.queuePlacement) : undefined),
            });
            break;
          }
          default: throw new Error('Invalid prompt turn.');
        }
      }
      // A live edit can replace the pending row while validation, graph
      // compilation or restore metadata is awaiting I/O.
      const compiling = readController()?.prompts[index];
      const prompt = prompts[index] || '';
      let generation = generationByPrompt[index] || normalizePPGenerationControls(state.generation);
      let activePipeline = task.loaded;
      const clip = pipelineClip('clip', extendedSession?.clipCount ?? 0, index, extendedContinuationImageName);
      if (clip === 'incomplete') throw new Error('Umbra Extended sequence changed during dispatch.');
      if (clip === 'missingFrame') {
        throw new Error(`Umbra Extended cannot start clip ${index + 1} because clip ${index} has no continuation frame.`);
      }
      if (clip === 'continue' || clip === 'continuePreview') {
        generation = clonePPSerializable(generation);
        generation.outputMode = 'txt2vid';
        generation.video = {
          ...generation.video!,
          mode: 'image_to_video',
          frameGuideMode: 'first',
          sourceImagePath: '',
          sourceImageName: extendedContinuationImageName,
          middleImagePath: '',
          middleImageName: '',
          lastImagePath: '',
          lastImageName: '',
          sourceWidth: generation.video!.width,
          sourceHeight: generation.video!.height,
          ltx: {
            ...generation.video!.ltx,
            keyframes: [],
            storyboard: {
              ...generation.video!.ltx.storyboard,
              enabled: false,
            },
          },
        };
        activePipeline = extendedImg2VideoPipeline!;
      }
      normalizeIrisSamplingControls(extractPPApiPromptGraph(activePipeline.document) || {}, generation);
      let queuedWorkflow: Awaited<ReturnType<typeof compileUmbraUiPipelineWorkflow>> & { officialProvenance?: Record<string, unknown>; officialExecutionTarget?: Awaited<ReturnType<typeof getOfficialComfyExecutionTarget>> };
      const holdOfficial = (error: unknown) => {
        activePipeline.readinessHold = `Official workflow held: ${error instanceof Error ? error.message : String(error)}`;
        backendPowerPrompterPauseIntentEpoch += 1;
        powerPrompterQueueControllerState.paused = true;
        broadcastPowerPrompterQueueControllerSnapshot('official_workflow_readiness_held', sourceWs);
        return waitForBackendPowerPrompterQueueResume(task, requestId, sourceWs);
      };
      const prepare = (phase: WorkBuildStep,
        options: { policy?: boolean; provenance?: boolean; forge?: boolean } = {}) => {
        const current = readController();
        const plan = workBuild(phase, task, index, {
          stale: stale() || !current, changed: current?.prompts[index] !== compiling,
          official: (phase === 'eligible' || phase === 'recovery') && !!officialCaptureMetadata(activePipeline.document),
          video: generation.mediaType === 'video', held: !!activePipeline.readinessHold,
          ...options,
        });
        if (plan.action === 'cancel') throwBackendWorkerChanged(task);
        if (plan.action === 'interrupt') throw new Error(`${BACKEND_PP_QUEUE_CANCELLED} Reason: stop_all`);
        if (plan.action === 'stop') finishBeforeNextPromptIfStopped();
        if (plan.action === 'recompile') index -= 1;
        if (plan.clearHold) {
          delete activePipeline.readinessHold;
          broadcastPowerPrompterQueueControllerSnapshot('official_workflow_ready', sourceWs);
        }
        return plan.action;
      };
      while (true) {
        await waitForVideoPolicyEligibility(task, requestId, generation, activePipeline.document, sourceWs,
          { index, row: compiling }, readController);
        let action = prepare('eligible');
        try {
          let context: Awaited<ReturnType<typeof createPPQueueValidationContext>>;
          compilingGraph: for (;;) {
            switch (action) {
              case 'stop': return;
              case 'skip':
              case 'recompile': continue promptLoop;
              case 'context':
                context = await createPPQueueValidationContext(Date.now() - 15_000);
                action = prepare('context');
                break;
              case 'validate':
                await assertPPApiWorkflowExecutionReady(activePipeline, generation, context!);
                action = prepare('validated');
                break;
              case 'official':
                queuedWorkflow = await compileOfficialVideoQueueCapture(activePipeline.document, generation.officialWorkflow!);
                break compilingGraph;
              case 'compile':
                queuedWorkflow = await compileUmbraUiPipelineWorkflow(activePipeline.document, state, {
                  prompt, generation, promptSetId: promptSetIds[index] ?? 1,
                  outputSubfolder: promptOutputSubfolders[index] || '', queueOrigin: task.origin,
                  styleSeedMode: state.styleSeedMode, selectedPipeline: activePipeline.selectedPipeline,
                });
                break compilingGraph;
              default: throw new Error('Invalid pipeline compilation step.');
            }
          }
          break;
        } catch (error) {
          const recovery = prepare('recovery', {
            policy: !!videoGenerationPolicyIssue(generation, getVideoRoutePolicy(), activePipeline.document),
          });
          if (recovery === 'stop') return;
          if (recovery === 'skip' || recovery === 'recompile') continue promptLoop;
          if (recovery === 'retry') continue;
          if (recovery === 'hold') {
            await holdOfficial(error);
            continue;
          }
          throw error;
        }
      }
      const runtimeFacts = {
        provenance: !!queuedWorkflow.officialProvenance,
        forge: generation.mediaType === 'video' && !queuedWorkflow.officialProvenance && isLtx23OmniForgeWorkflow(queuedWorkflow.promptGraph),
      };
      let runtimeStep: WorkBuildStep = 'runtime';
      let objectInfo: Awaited<ReturnType<typeof getPPComfyObjectInfoForValidation>>;
      runtime: for (;;) {
        switch (prepare(runtimeStep, runtimeFacts)) {
          case 'stop': return;
          case 'skip':
          case 'recompile': continue promptLoop;
          case 'ready': break runtime;
          case 'objects':
            objectInfo = await getPPComfyObjectInfoForValidation();
            runtimeStep = 'objects';
            break;
          case 'videoLoras':
            await resolveUmbraUiVideoLoraNames(queuedWorkflow.promptGraph, objectInfo!);
            runtimeStep = 'loras';
            break;
          case 'imageLoras':
            await resolveModelLoras(queuedWorkflow.promptGraph, objectInfo!);
            runtimeStep = 'loras';
            break;
          case 'imageChecks':
            assertAnima38TextEncoderRetentionAvailable(queuedWorkflow.promptGraph, objectInfo!);
            assertMossPromptEnhancerAvailable(queuedWorkflow.promptGraph, objectInfo!);
            assertMossSamplingAvailable(queuedWorkflow.promptGraph, objectInfo!);
            assertDetailerRuntimeAvailable(queuedWorkflow.promptGraph, objectInfo!);
            break runtime;
          case 'forgeRuntime':
            await assertLtx23OmniForgeRuntime(queuedWorkflow.promptGraph as Awaited<ReturnType<typeof buildLtx23OmniForgeWorkflow>>, objectInfo!);
            runtimeStep = 'forge';
            break;
          case 'forgeMedia':
            await assertLtx23OmniForgeStagedMedia(queuedWorkflow.promptGraph as Awaited<ReturnType<typeof buildLtx23OmniForgeWorkflow>>, getComfyInputRootFast());
            runtimeStep = 'verified';
            break;
          default: throw new Error('Invalid runtime validation step.');
        }
      }
      const continuationPreviewNodeId = extendedSession && (clip === 'preview' || clip === 'continuePreview')
        ? injectUmbraExtendedContinuationPreview(
          queuedWorkflow.promptGraph,
          generation.video?.frames || 1,
          extendedSession.sessionId,
          index,
        )
        : '';
      const sourceFile = state.sourceFile ? String(state.sourceFile) : '';
      const promptSetId = promptSetIds[index] ?? 1;
      const outputSubfolder = promptOutputSubfolders[index] || '';
      const styleName = promptStyleNames[index] || '';
      const pipeline = getPowerPrompterPipelineSelection(state, activePipeline);
      const restore = await getPowerPrompterRestoreMetadata(task);
      const restored = prepare('verified');
      if (restored === 'stop') return;
      if (restored === 'skip' || restored === 'recompile') continue promptLoop;
      const segments = await buildPowerPrompterMetadataSegments(
        task.promptEntries[index],
        task.editorSnapshot,
        prompt,
      );
      const metadata = workMetadata(queuedWorkflow.promptGraph, prompt, task.promptEntries[index], segments,
        restore, sourceFile, queuedWorkflow.officialProvenance);
      const extraPngInfo: Record<string, unknown> = {
        ...metadata.provenance,
        workflow: queuedWorkflow.workflowPayload,
        prompt: queuedWorkflow.promptGraph,
        umbra_api_workflow: queuedWorkflow.promptGraph,
        umbra_power_prompter: {
          version: 2,
          source: task.origin,
          queueBackend: 'umbra_ui_pipeline',
          generationUid: createPowerPrompterUid('ppgen'),
          requestId,
          promptIndex: index,
          promptCount: prompts.length,
          promptSetId,
          setId: promptSetId,
          prompt,
          ...metadata.before,
          negativePrompt: generation.negativePrompt || '',
          generation,
          detailerPipeline: Array.isArray(generation.detailerPipeline)
            ? generation.detailerPipeline.map((stage) => ({ ...stage }))
            : [],
          pipeline,
          pipelineId: createUmbraUiPipelineTargetId(pipeline),
          pipelineName: activePipeline.selectedPipeline?.modelFamily || '',
          apiWorkflowId: activePipeline.item.id,
          apiWorkflowName: activePipeline.item.name,
          apiWorkflowFileName: activePipeline.item.fileName,
          outputSubfolder,
          styleName,
          sourceFile,
          source_file: sourceFile,
          segments,
          ...metadata.after,
          wildcardResolutions: metadata.wildcardResolutions,
          ...metadata.restore,
        },
        ...metadata.source,
      };
      if (task.interruptCurrentRequested) {
        throw new Error(`${BACKEND_PP_QUEUE_CANCELLED} Reason: stop_all`);
      }
      await waitForVideoPolicyEligibility(task, requestId, generation, queuedWorkflow.promptGraph, sourceWs, { index, row: compiling }, readController);
      let marker: Awaited<ReturnType<typeof waitForDurablePowerPrompterSubmitMarker>> = null;
      let pinned: Extract<typeof queuedWorkflow.officialExecutionTarget, { sessionId: string }> | null = null;
      const advance = (stage: AdmissionStage, facts: Partial<AdmissionFacts> = {}) => {
        const controller = readController();
        const plan = runnerAdmission(stage, task, index, {
          stale: stale() || !controller, changed: controller?.prompts[index] !== compiling,
          history: ppBackendHistory.get(requestId), marker, official: !!queuedWorkflow.officialExecutionTarget,
          blocked: backendPowerPrompterExecutionBlocks.size > 0, paused: powerPrompterQueueControllerState.paused, ...facts,
        });
        if (plan.verifyPolicy) assertVideoGenerationPolicy(generation, getVideoRoutePolicy(), queuedWorkflow.promptGraph);
        return plan;
      };
      const displaySeed = Math.max(0, Math.floor(Number(generation.seed) || 0));
      let plan = advance('compiled');
      // No promise boundary from the final intent and identity checks through
      // the claim to POST. Every asynchronous operation resumes at a new gate.
      admission: while (true) {
        switch (plan.action) {
          case 'cancel': throwBackendWorkerChanged(task);
          case 'interrupt': throw new Error(`${BACKEND_PP_QUEUE_CANCELLED} Reason: stop_all`);
          case 'stop': finishBeforeNextPromptIfStopped(); return;
          case 'skip': continue promptLoop;
          case 'recompile': index -= 1; continue promptLoop;
          case 'submitting':
            updatePowerPrompterQueueControllerPrompt(requestId, index, {
              status: 'submitting', startedAt: Date.now(),
              seed: displaySeed,
            }, 'prompt_submitting', sourceWs, readController);
            // The first write and a retry wait on the same durability barrier.
          case 'marker':
            marker = await waitForDurablePowerPrompterSubmitMarker(task, requestId, sourceWs, readController);
            plan = advance('marker');
            break;
          case 'policy':
            await waitForVideoPolicyEligibility(task, requestId, generation, queuedWorkflow.promptGraph, sourceWs, undefined, readController);
            plan = advance('eligible');
            break;
          case 'target':
          case 'refresh':
            try {
              if (plan.action === 'refresh') {
                const refreshed = await compileOfficialVideoQueueCapture(activePipeline.document, generation.officialWorkflow!);
                if (JSON.stringify(refreshed.promptGraph) !== JSON.stringify(queuedWorkflow.promptGraph)) throw new Error('The native graph changed while this job was held. Cancel it and review a new capture.');
                queuedWorkflow.officialExecutionTarget = refreshed.officialExecutionTarget;
              }
              if (!sameOfficialComfyTarget(queuedWorkflow.officialExecutionTarget!, await getOfficialComfyExecutionTarget())) throw new Error('The owned runtime or endpoint changed after this native graph was validated. Restore that runtime before resuming this capture.');
              if (stale()) throwBackendWorkerChanged(task);
              delete activePipeline.readinessHold;
            } catch (error) {
              plan = advance('targetFailure');
              if (plan.action === 'hold') {
                await holdOfficial(error);
                plan = advance('resumed');
              }
              break;
            }
          case 'validated':
            plan = advance('validated');
            break;
          case 'bind': {
            const target = queuedWorkflow.officialExecutionTarget;
            const monitor = advance('monitor', {
              replace: !!target && !!task.officialExecutionTarget && !sameOfficialComfyTarget(task.officialExecutionTarget, target),
            });
            if (monitor.reset) {
              closeBackendPowerPrompterPreviewMonitor(task);
              task.previewMonitorClosed = false;
            }
            if (monitor.bind) {
              task.officialExecutionTarget = target;
              void startBackendPowerPrompterPreviewMonitor(requestId, task, sourceWs);
            }
            pinned = target && 'sessionId' in target ? target : null;
            plan = advance('bound', {
              session: typeof officialComfySession !== 'undefined' && !!officialComfySession, pinned: !!pinned,
            });
            break;
          }
          case 'deny': throw new Error('This temporary Comfy session accepts only its validated official workflow capture. Other jobs remain held.');
          case 'inspect': {
            const response = await fetch(`${pinned!.baseUrl}/queue`, { redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(5000) });
            if (!response.ok) throw new Error('Existing Comfy queue could not be checked. This session has not submitted.');
            const queue = await response.json() as { queue_running?: unknown[]; queue_pending?: unknown[] };
            plan = advance('queue', { running: queue?.queue_running, pending: queue?.queue_pending });
            break;
          }
          case 'busy': throw new Error('Existing Comfy is busy. Wait for its other jobs; this session has not submitted.');
          case 'verify': {
            const verified = await getOfficialComfyExecutionTarget();
            plan = advance('identity');
            if (plan.action === 'confirm') plan = advance('confirmed', {
              same: task.officialExecutionTarget === pinned, verified: sameOfficialComfyTarget(pinned!, verified),
            });
            break;
          }
          case 'changed': throw new Error('Existing Comfy identity changed before submission.');
          case 'claim': officialComfySession!.claimSingleSubmission(pinned!.sessionId); break admission;
          case 'post': break admission;
          default: throw new Error('Invalid submission transition.');
        }
      }

      let response: Response;
      try {
        const transport = workTransport(!!queuedWorkflow.officialExecutionTarget);
        response = await fetch(`${queuedWorkflow.officialExecutionTarget?.baseUrl || getComfyProxyBaseUrl()}/prompt`, {
          method: 'POST',
          redirect: transport.redirect,
          headers: { 'Content-Type': 'application/json' },
          signal: AbortSignal.timeout(30_000),
          body: JSON.stringify({
            client_id: `umbra-backend-powerprompter-${requestId}`,
            prompt: queuedWorkflow.promptGraph,
            extra_data: {
              extra_pnginfo: extraPngInfo,
              // Official workflows own their preview decoder nodes. Core TAESD
              // cannot initialize every community tiny VAE (including taeh3).
              preview_method: transport.preview,
            },
          }),
        });
      } catch (error) {
        failUncertainSubmission(index, error);
      }
      const reply = pipelineSettle(response);
      if (reply !== 'decode') {
        if (reply !== 'rejected') {
          failUncertainSubmission(index, `ComfyUI returned ${response.status} without a confirmed prompt ID.`);
        }
        const detail = await response.text().catch(() => '');
        throw new Error(detail || `ComfyUI rejected the compiled generation pipeline (${response.status}).`);
      }
      const payload = await response.json().catch((error) => failUncertainSubmission(index, error));
      const promptId = parseComfyPromptIdFromQueueResult(payload);
      // The POST can outlive its worker. Resolve a confirmed ID before
      // propagating cancellation, and never retry an unconfirmed submission.
      const afterPost = (stage: SettlementStage,
        extra?: { available?: boolean; success?: boolean; outputs?: number }) => {
        const plan = runnerSettlement(stage, task, index, {
          promptId, duplicate: completedIds.has(promptId), extended: !!extendedSession, stale: stale(),
          preview: !!continuationPreviewNodeId, sent: queueAcceptedSent, required: generation.outputOwner === 'umbra_ui',
          ...extra,
        });
        if (plan.action === 'abort') throwBackendWorkerChanged(task);
        if (plan.record) {
          promptIds[index] = promptId;
          task.promptIds[index] = promptId;
        }
        if (plan.seen) completedIds.add(promptId);
        return plan;
      };
      const receipt = afterPost('identifier').action;
      if (receipt === 'unknown') failUncertainSubmission(index, 'The submission response contained no prompt ID.');
      if (receipt === 'duplicate') failUncertainSubmission(index, 'The submission returned a previously settled prompt ID.');
      if (receipt === 'cancel') {
        await cancelBackendPowerPrompterTaskPrompt(requestId, task, promptId);
        throwBackendWorkerChanged(task);
      }
      if (receipt === 'stopAll') {
        await cancelBackendPowerPrompterActivePromptForStopAll(requestId, task, index, promptId);
      }
      const publish = afterPost('publish');
      if (publish.accept) {
        queueAcceptedSent = true;
        sendPrompterEventToTargets({
          type: 'queue_result',
          requestId,
          success: true,
          queued: prompts.length,
          total: prompts.length,
          promptIds: prompts.map((_, promptIndex) => promptIds[promptIndex] || ''),
          promptSeeds: generationByPrompt.map((entry) => entry.seed),
          backendOwned: true,
        }, sourceWs);
      }
      const publication = workPublication(task, index, promptId, stale(), publish.action === 'interrupted');
      if (publication === 'abort') throwBackendWorkerChanged(task);
      const currentReceipt = () => workPublication(task, index, promptId, stale()) !== 'abort';
      if (publication === 'interrupted') {
        updatePowerPrompterQueueControllerPrompt(requestId, index, {
          status: 'interrupted',
          interruptionDrainConfirmed: false,
          promptId,
          error: 'interrupt',
          completedAt: Date.now(),
        }, 'prompt_interrupted_after_submit', sourceWs, readController);
      } else {
        updatePowerPrompterQueueControllerPrompt(requestId, index, {
          status: 'running',
          promptId,
          seed: displaySeed,
          startedAt: Date.now(),
        }, 'prompt_running', sourceWs, readController);
      }
      if (!currentReceipt()) throwBackendWorkerChanged(task);
      appendPowerPrompterQueueLog('backend_queue_prompt_submitted', {
        requestId,
        promptIndex: index,
        promptId,
        total: prompts.length,
      });
      const target = {
        prompt: promptId, signal: task.abortController.signal,
        getBaseUrl: () => getBackendPowerPrompterTaskComfyBaseUrl(task),
      };
      await waitForComfyPromptDrain({
        ...target, activity: task.comfyActivity,
        checkCanceled: () => { if (!currentReceipt()) throwBackendWorkerChanged(task); },
        onHold: () => {
          if (!currentReceipt()) return;
          backendPowerPrompterPauseIntentEpoch += 1;
          powerPrompterQueueControllerState.paused = true;
          broadcastPowerPrompterQueueControllerSnapshot('execution_outcome_unknown');
        },
        onHeartbeat: () => {
          if (afterPost('heartbeat').action !== 'running') return;
          updatePowerPrompterQueueControllerPrompt(requestId, index, {
            status: 'running',
            promptId,
            seed: displaySeed,
          }, 'prompt_heartbeat', sourceWs, readController);
        },
      });
      const historyOutcome = afterPost('drain').action === 'skipHistory'
        ? { success: false, outputs: [], error: '' } : await waitForComfyHistory(target);
      // A replacement worker may own the request by the time history resolves.
      const result = afterPost('history', { success: historyOutcome.success, outputs: historyOutcome.outputs.length });
      const settlement = result.action;
      if (settlement === 'ignore') continue;
      const progress = (outcome: 'completed' | 'failed' | 'interrupted') => {
        const event = workProgress(counts, task, index, promptId, outcome, stale(), !!extendedSession, historyOutcome.error);
        if (!event) throwBackendWorkerChanged(task);
        const { status, position, patch, log, fatal } = event;
        updatePowerPrompterQueueControllerPrompt(requestId, index, {
          status, ...patch, completedAt: Date.now(),
        }, `prompt_${status}`, sourceWs, readController);
        if (!currentReceipt()) throwBackendWorkerChanged(task);
        sendPrompterEventToTargets({
          type: 'queue_progress', requestId, promptIndex: index, prompt, promptId,
          seed: generation.seed, completed: position, total: prompts.length,
          ...event.progress, source: 'backend_pipeline',
        }, sourceWs);
        if (!currentReceipt()) throwBackendWorkerChanged(task);
        if (log) appendPowerPrompterQueueLog(log.name, {
          requestId, promptIndex: index, promptId, total: prompts.length, ...log.fields,
        });
        if (fatal) throw new Error(fatal);
      };
      if (settlement === 'interrupt' || settlement === 'fail') {
        progress(settlement === 'interrupt' ? 'interrupted' : 'failed');
        continue;
      }
      if (result.reportMissing) {
        appendPowerPrompterQueueLog('backend_queue_saved_outputs_missing', { promptId, error: historyOutcome.error });
      }
      if (settlement !== 'save' && settlement !== 'empty' && settlement !== 'missing') {
        throw new Error('Invalid output settlement.');
      }
      const savedOutputs = await emitBackendPowerPrompterSavedOutputs(
        settlement, historyOutcome.outputs,
        requestId,
        index,
        promptId,
        promptSetIds[index] ?? 1,
        state.sourceFile ? String(state.sourceFile) : '',
        extraPngInfo,
        sourceWs,
        generation,
        task.abortController.signal,
        task,
      );
      const next = afterPost('outputs').action;
      if (next === 'interrupt') {
        progress('interrupted');
        continue;
      }
      if (next === 'video' && extendedSession) {
        const videoOutput = pipelineMedia(savedOutputs, isUmbraExtendedVideoOutputPath);
        const videoPath = videoOutput ? resolveUmbraExtendedOutputAbsolutePath(videoOutput) : '';
        const media = afterPost('video', { available: !!videoPath && await Bun.file(videoPath).exists() });
        if (media.action === 'interrupt') {
          progress('interrupted');
          continue;
        }
        if (media.action === 'missingVideo') {
          throw new Error(`Umbra Extended clip ${index + 1} completed without a saved video output.`);
        }
        if (media.appendClip) extendedClipPaths.push(videoPath);
        if (media.action === 'stage') {
          extendedContinuationImageName = await stageUmbraExtendedContinuationFrame({
            outputs: savedOutputs,
            previewNodeId: continuationPreviewNodeId,
            sessionId: extendedSession.sessionId,
            clipIndex: index,
          });
        }
      }
      // An interrupt may cross the continuation-frame save. The saved-output
      // receipt stands, but the row cannot complete a second time.
      if (afterPost('completion').action === 'interrupt') {
        progress('interrupted');
        continue;
      }
      progress('completed');
    }

    if (finish('tail')) return;

    const assembly = () => {
      const decision = runnerSettlement('assembly', task, task.activePromptIndex, {
        extended: !!extendedSession, failed: counts.failed, stale: stale(),
      }).action;
      if (decision === 'abort') throwBackendWorkerChanged(task);
      return decision;
    };
    if (assembly() === 'assemble' && extendedSession) {
      await finalizeUmbraExtendedVideo({
        session: extendedSession,
        requestId,
        clipPaths: extendedClipPaths,
        sourceWs,
        signal: task.abortController.signal,
        task,
      });
      assembly();
    }

    finish('done');
  } catch (error: any) {
    finish('error', String(error?.message || error || 'Backend queue failed.'));
  } finally {
    try { closeBackendPowerPrompterPreviewMonitor(task); }
    finally { if (!stale()) backendPowerPrompterQueueTasks.delete(requestId); }
  }
}

function interruptBackendPowerPrompterQueueForPlacement(work: BackendPowerPrompterQueuedWork) {
  if (work.queuePlacement !== 'interrupt') return;
  for (const [activeRequestId, activeTask] of backendPowerPrompterQueueTasks.entries()) {
    const activeRequest = findPowerPrompterQueueControllerRequest(activeRequestId);
    const index = activeTask.activePromptIndex;
    const id = String(activeTask.promptIds[index] || '').trim();
    if (queueInterruptAction('placement', activeTask, activeRequest, index, id) === 'skip') continue;
    void interruptBackendPowerPrompterPromptForPlacement(
      activeRequestId, 'umbra_ui_interrupt', work.sourceWs,
      () => !backendPowerPrompterQueuedWork.includes(work),
    ).catch((error: any) => {
      appendPowerPrompterQueueLog('backend_queue_comfy_interrupt_failed', {
        requestId: activeRequestId,
        error: String(error?.message || error || 'Failed to interrupt ComfyUI.'),
      });
    });
    break;
  }
}

function enqueueBackendPowerPrompterQueueWork(work: BackendPowerPrompterQueuedWork): boolean {
  const requestId = String(work.requestId || '').trim();
  const state = work.data?.state && typeof work.data.state === 'object' ? work.data.state : {};
  const fields = submissionFields(work.data, state, work.loaded, work, powerPrompterQueueControllerState.paused);
  const dispatchDelayMs = resolvePowerPrompterAdmissionDispatchDelay(powerPrompterDispatchDelayControl, {
    powerPrompter: fields.origin === 'power_prompter',
    requestedDelayMs: state.dispatchDelayMs,
    admissionRevision: work.dispatchDelayRevision,
    effectiveLiveDelayMs: getEffectiveBackendPowerPrompterDispatchDelay,
    restoredSavedQueue: state.restoredSavedQueue === true,
    inheritQueueDispatchDelay: state.inheritQueueDispatchDelay === true,
  });
  const normalizedWork: BackendPowerPrompterQueuedWork = {
    ...work,
    data: { ...work.data, state: { ...state, dispatchDelayMs } },
    requestId,
    prompts: work.prompts.map((entry) => String(entry || '').trim()).filter(Boolean),
    queuePlacement: fields.queuePlacement,
  };
  const insertion = queueInsertSlot(backendPowerPrompterQueuedWork, requestId, fields.queuePlacement,
    backendPowerPrompterQueueTasks.has(requestId), !!findPowerPrompterQueueControllerRequest(requestId),
    normalizedWork.admissionGate?.status === 'rejected');
  if (insertion < 0) return false;
  const owner = {
    requestId, work: normalizedWork, slot: insertion,
    gate: normalizedWork.admissionGate, history: ppBackendHistory.get(requestId),
  };
  backendPowerPrompterQueuedWork.splice(insertion, 0, normalizedWork);
  const { promptSetIds, promptOutputSubfolders, promptStyleNames, generations } =
    incomingGroupColumns(state, work.prompts.length, fields.activeSetId, PP_MAX_QUEUE_SETS, undefined, 'submission');
  const generationByPrompt = normalizePromptRows(generations);
  const started = startPowerPrompterQueueControllerRequest({
    requestId,
    origin: fields.origin,
    queuePlacement: fields.queuePlacement,
    mode: fields.mode,
    activeSetId: promptSetIds[0] ?? fields.activeSetId,
    pipeline: getPowerPrompterPipelineSelection(state, work.loaded),
    pipelineName: fields.pipelineName,
    workflowImplementationId: work.loaded.item.id,
    workflowImplementationName: work.loaded.item.name,
    prompts: work.prompts,
    promptSetIds,
    promptOutputSubfolders,
    promptStyleNames,
    generationByPrompt,
    historyState: { ...state, dispatchDelayMs },
    admissionGate: normalizedWork.admissionGate,
    preservePaused: fields.preservePaused,
  }, work.sourceWs, 'request_enqueued', owner);
  if (!started) return false;
  if (submissionOwner('interrupt', owner, backendPowerPrompterQueuedWork)) {
    interruptBackendPowerPrompterQueueForPlacement(normalizedWork);
  }
  emitPowerPrompterTerminalLine(`Backend enqueued group req=${formatPowerPrompterRequestId(requestId)} prompts=${work.prompts.length} backlog=${backendPowerPrompterQueuedWork.length}`);
  void drainBackendPowerPrompterQueue().catch((error: any) => {
    appendPowerPrompterQueueLog('backend_queue_drain_failed', {
      error: String(error?.message || error || 'Failed to drain backend queue.'),
    });
  });
  return true;
}

async function runBackendPowerPrompterQueuedWork(next: BackendPowerPrompterQueuedWork): Promise<void> {
  if (backendPowerPrompterQueueTasks.has(next.requestId)) return;
  emitPowerPrompterTerminalLine(`Backend starting group req=${formatPowerPrompterRequestId(next.requestId)} prompts=${next.prompts.length} remaining=${backendPowerPrompterQueuedWork.length}`);
  const request = findPowerPrompterQueueControllerRequest(next.requestId);
  if (request && isPowerPrompterQueueControllerTerminalStatus(request.status)) {
    emitPowerPrompterTerminalLine(`Backend skipped terminal group req=${formatPowerPrompterRequestId(next.requestId)} status=${request.status}`);
    return;
  }
  await runBackendPowerPrompterPipelineQueue(next.sourceWs, next.requestId, next.prompts, next.loaded, next.data, next.removedPromptIndices);
}

function takeBackendPowerPrompterWork(before: PowerPrompterQueuePlacement | '' = '') {
  return takeAdmittedQueueHead(backendPowerPrompterQueuedWork,
    work => normalizePowerPrompterQueuePlacement(work.queuePlacement ?? work.data?.queuePlacement),
    work => !!getQueuedVideoPolicyHold(work), before);
}

async function drainBackendPowerPrompterPriorityWork(beforePlacement?: PowerPrompterQueuePlacement): Promise<void> {
  while (backendPowerPrompterQueuedWork.length > 0) {
    const next = await takeBackendPowerPrompterWork(beforePlacement ?? 'end');
    if (!next) return;
    await runBackendPowerPrompterQueuedWork(next);
  }
}

function hasRemainingBackendPowerPrompterWork(): boolean {
  return powerPrompterQueueControllerState.requests.some((request) => (
    request.origin === 'power_prompter'
    && request.prompts.some((prompt) => (
      prompt.status === 'pending' || prompt.status === 'submitting' || prompt.status === 'running'
    ))
  ));
}

function hasRunningBackendPowerPrompterWork(): boolean {
  return powerPrompterQueueControllerState.requests.some((request) => (
    request.origin === 'power_prompter'
    && request.prompts.some((prompt) => prompt.status === 'submitting' || prompt.status === 'running')
  ));
}

async function interruptBackendPowerPrompterPromptForPlacement(
  requestId: string,
  reason: string,
  preferredSourceWs?: ServerWebSocket<unknown> | null,
  isCanceled: () => boolean = () => false,
): Promise<boolean> {
  const task = backendPowerPrompterQueueTasks.get(requestId);
  if (!task) return false;
  const index = task.activePromptIndex;
  const submissionDeadline = Date.now() + 15_000;
  let promptId = '';
  while (true) {
    const request = findPowerPrompterQueueControllerRequest(requestId);
    promptId = String(task.promptIds[index] || '').trim();
    const action = queueInterruptAction('placement', task, request, index, promptId,
      backendPowerPrompterQueueTasks.get(requestId) !== task, isCanceled(), Date.now() >= submissionDeadline);
    if (action === 'send') break;
    if (action === 'timeout') {
      throw new Error('Timed out waiting for the Power Prompter submission before targeted cancellation.');
    }
    if (action !== 'wait') return false;
    await Bun.sleep(25);
  }
  return await targetBackendPowerPrompterInterrupt('placement', requestId, task, index, promptId,
    reason, preferredSourceWs, isCanceled) === 'done';
}

async function interruptRunningBackendPowerPrompterForUmbraUi(
  reason: string,
  isCanceled: () => boolean = () => false,
): Promise<void> {
  const interrupts: Promise<boolean>[] = [];
  for (const [requestId, task] of backendPowerPrompterQueueTasks) {
    const index = task.activePromptIndex;
    const request = findPowerPrompterQueueControllerRequest(requestId);
    const id = String(task.promptIds[index] || '').trim();
    if (queueInterruptAction('placement', task, request, index, id) === 'skip') continue;
    interrupts.push(interruptBackendPowerPrompterPromptForPlacement(requestId, reason, null, isCanceled));
  }
  await Promise.all(interrupts);
}

async function prepareUmbraUiUpscaleExecution(context: {
  jobId: string;
  queuePlacement: 'next' | 'end' | 'interrupt';
  isCanceled: () => boolean;
}): Promise<() => void> {
  const placement = normalizePowerPrompterQueuePlacement(context.queuePlacement);
  const blockId = `umbra-ui-upscale:${context.jobId}`;

  if (placement === 'end') {
    while (hasRemainingBackendPowerPrompterWork() && !context.isCanceled()) await Bun.sleep(250);
  }

  if (context.isCanceled()) return () => {};

  backendPowerPrompterExecutionBlocks.add(blockId);
  broadcastPowerPrompterQueueControllerSnapshot('umbra_ui_upscale_hold');
  try {
    if (placement === 'interrupt') {
      await interruptRunningBackendPowerPrompterForUmbraUi('umbra_ui_upscale_interrupt', context.isCanceled);
    }
    while (hasRunningBackendPowerPrompterWork() && !context.isCanceled()) await Bun.sleep(100);
  } catch (error) {
    backendPowerPrompterExecutionBlocks.delete(blockId);
    broadcastPowerPrompterQueueControllerSnapshot('umbra_ui_upscale_hold_failed');
    throw error;
  }

  return () => {
    if (!backendPowerPrompterExecutionBlocks.delete(blockId)) return;
    broadcastPowerPrompterQueueControllerSnapshot('umbra_ui_upscale_released');
    void drainBackendPowerPrompterQueue().catch((error: any) => {
      appendPowerPrompterQueueLog('backend_queue_drain_failed_after_upscale', {
        jobId: context.jobId,
        error: String(error?.message || error || 'Failed to resume the backend queue.'),
      });
    });
  };
}

async function drainBackendPowerPrompterQueue() {
  if (backendPowerPrompterQueueDrainActive) return;
  backendPowerPrompterQueueDrainActive = true;
  try {
    while (backendPowerPrompterQueuedWork.length > 0) {
      const next = await takeBackendPowerPrompterWork();
      if (!next) {
        broadcastPowerPrompterQueueControllerSnapshot('video_policy_held');
        break;
      }
      await runBackendPowerPrompterQueuedWork(next);
    }
  } finally {
    backendPowerPrompterQueueDrainActive = false;
  }
}

async function awaitBackendPowerPrompterInitialHistory(requestIds: string[], gate?: PowerPrompterAdmissionGate) {
  // Settle every write before any cleanup, even when an earlier one failed.
  const owners = requestIds.map(id => ppBackendHistory.get(id));
  const commits = owners.map(history => history?.initialCommit);
  const results = await Promise.allSettled(commits.map((commit, i) =>
    commit || Promise.reject(new Error(`Queue history was not initialized for ${requestIds[i]}.`))));
  const failure = results.find((result): result is PromiseRejectedResult => result.status === 'rejected');
  if (failure) throw failure.reason;
  // Run in the caller's continuation, without another yield before acknowledgment.
  return () => {
    if (!gate) return;
    const { savedAdmission } = generationRules();
    for (let i = 0; i < requestIds.length; i++) {
      const current = ppBackendHistory.get(requestIds[i]);
      const same = current === owners[i] && current?.initialCommit === commits[i];
      const flags = +same | (+!!current?.deleted << 1) | (+(current?.admissionGate === gate) << 2);
      if (!savedAdmission(4, flags, 0, 0)) throw new Error('Queue history changed before admission completed.');
    }
  };
}

async function rollbackBackendPowerPrompterAdmission(requestIds: string[], gate: PowerPrompterAdmissionGate) {
  if (!controllerGate('reject', gate)) return;
  gate.settle(false);
  const ids = new Set(requestIds);
  const own = new Set<string>();
  const foreign = new Set<string>();
  // Compact in place to keep the shared array and placement order intact.
  let keep = 0;
  for (const work of backendPowerPrompterQueuedWork) {
    if (ids.has(work.requestId)) {
      if (work.admissionGate === gate) {
        own.add(work.requestId);
        continue;
      }
      foreign.add(work.requestId);
    }
    backendPowerPrompterQueuedWork[keep++] = work;
  }
  backendPowerPrompterQueuedWork.length = keep;
  const discarded = new Set<string>();
  const histories = new Map<string, BackendPPHistory>();
  for (const id of ids) {
    const history = ppBackendHistory.get(id);
    if (!controllerGate('discard', gate, { history, work: own.has(id), foreign: foreign.has(id),
      running: backendPowerPrompterQueueTasks.has(id) })) continue;
    discarded.add(id);
    if (history) {
      history.deleted = true;
      ppBackendHistory.delete(id);
      histories.set(id, history);
    }
  }
  powerPrompterQueueControllerState.requests = powerPrompterQueueControllerState.requests
    .filter(request => !discarded.has(request.requestId));
  broadcastPowerPrompterQueueControllerSnapshot('admission_rolled_back');
  await Promise.allSettled(Array.from(histories.values(), history => history.ready));
  for (const [requestId, history] of histories) {
    // Work can acquire this ID while writes or earlier deletes are pending.
    if (!controllerGate('delete', gate, { history: ppBackendHistory.get(requestId),
      work: backendPowerPrompterQueuedWork.some(row => row.requestId === requestId),
      current: !!findPowerPrompterQueueControllerRequest(requestId),
      running: backendPowerPrompterQueueTasks.has(requestId), created: history.createdByAdmission === true })) continue;
    try {
      await ppHistoryStore.delete(getPPQueueRequestHistoryId(requestId));
      sendPrompterEventToTargets({ type: 'queue_history_deleted', id: getPPQueueRequestHistoryId(requestId) });
    } catch (error) {
      reportBackendPPHistoryError(requestId, error);
    }
  }
}

function releaseBackendPowerPrompterAdmission(gate: PowerPrompterAdmissionGate) {
  if (!controllerGate('release', gate)) return;
  gate.settle(true);
  const requests = indexControllerWork(powerPrompterQueueControllerState.requests);
  for (const work of backendPowerPrompterQueuedWork) {
    const history = ppBackendHistory.get(work.requestId);
    if (!controllerGate('publish', gate, { history, work: work.admissionGate === gate,
      running: backendPowerPrompterQueueTasks.has(work.requestId) })) continue;
    const request = requests.get(work.requestId);
    if (request) for (const prompt of request.prompts) void upsertUmbraUiVideoReviewPrompt(request, prompt);
    const summary = history?.summary;
    if (summary) sendPrompterEventToTargets({ type: 'queue_history_updated', item: summary });
    interruptBackendPowerPrompterQueueForPlacement(work);
  }
}

function sendPowerPrompterBatchAck(ws: ServerWebSocket<unknown>, payload: {
  requestId: string; success: boolean; canceled?: boolean; [key: string]: unknown;
}): boolean {
  const outcome = pipelineAdmission('ack', {
    previous: getRecentPowerPrompterBatchOutcome(ws, payload.requestId), success: payload.success,
  });
  if (outcome !== 'accepted' && outcome !== 'rejected') return false;
  rememberPowerPrompterBatchOutcome(ws, payload.requestId, outcome);
  return sendWs(ws, { type: 'queue_batch_forwarded', ...payload });
}

function cancelPowerPrompterBatchBeforeAdmission(ws: ServerWebSocket<unknown>, batchRequestId: string): boolean {
  if (pipelineAdmission('cancel', {
    id: batchRequestId, previous: getRecentPowerPrompterBatchOutcome(ws, batchRequestId),
  }) !== 'cancel') return false;
  rememberPowerPrompterBatchOutcome(ws, batchRequestId, 'canceled');
  sendWs(ws, {
    type: 'queue_batch_forwarded', requestId: batchRequestId,
    success: false, canceled: true, acceptedRequestIds: [],
    error: 'Queue batch canceled by queue control.',
  });
  return true;
}

const POWER_PROMPTER_BATCH_ADMISSION_CANCELED = Symbol('power_prompter_batch_admission_canceled');
async function awaitPowerPrompterBatchValidation<T>(
  admission: PendingPowerPrompterBatchAdmission, pending: Promise<T>,
): Promise<T | typeof POWER_PROMPTER_BATCH_ADMISSION_CANCELED> {
  return Promise.race([
    pending,
    admission.cancellation.then((): typeof POWER_PROMPTER_BATCH_ADMISSION_CANCELED => POWER_PROMPTER_BATCH_ADMISSION_CANCELED),
  ]);
}

async function handlePrompterApiWorkflowQueueBatchRequest(
  ws: ServerWebSocket<unknown>,
  data: any,
  batchRequestId: string,
) {
  // Reserve synchronously, before wildcard or pipeline validation can await.
  // Batch request IDs are client supplied and may collide, so use a unique token.
  const admissionToken = Symbol('power_prompter_batch_admission');
  let cancelValidation = () => {};
  const cancellation = new Promise<void>((resolve) => { cancelValidation = resolve; });
  const admission: PendingPowerPrompterBatchAdmission = {
    dispatchDelayRevision: powerPrompterDispatchDelayControl.revision,
    sourceWs: ws,
    batchRequestId,
    groupRequestIds: collectPrompterRequestIds(Array.isArray(data?.groups)
      ? data.groups.map((group: any) => group?.requestId)
      : []),
    canceled: false,
    cancelValidation,
    cancellation,
  };
  pendingPowerPrompterBatchAdmissionTokens.set(admissionToken, admission);
  broadcastPowerPrompterQueueControllerSnapshot('batch_admission_started', ws);
  try {
    await processPrompterApiWorkflowQueueBatchRequest(ws, data, batchRequestId, admission);
  } finally {
    pendingPowerPrompterBatchAdmissionTokens.delete(admissionToken);
    broadcastPowerPrompterQueueControllerSnapshot('batch_admission_finished', ws);
  }
}

async function processPrompterApiWorkflowQueueBatchRequest(
  ws: ServerWebSocket<unknown>,
  data: any,
  batchRequestId: string,
  admission: PendingPowerPrompterBatchAdmission,
) {
  const rawGroups = Array.isArray(data?.groups) ? data.groups : [];
  const wildcards = rawGroups.some((group: any) => hasPrompterQueueWildcardReferences(group?.prompts, group?.state))
    ? await awaitPowerPrompterBatchValidation(admission, listPowerPrompterWildcards())
    : [];
  if (!workflowResume(wildcards, POWER_PROMPTER_BATCH_ADMISSION_CANCELED, admission)) return;
  const preparedGroups = prepareWorkflowGroups(rawGroups, data?.mode);
  const expanded = await awaitPowerPrompterBatchValidation(
    admission, expandPrompterWildcardGroups(preparedGroups, wildcards, () => admission.canceled),
  );
  if (!workflowResume(expanded, POWER_PROMPTER_BATCH_ADMISSION_CANCELED, admission)) return;
  const groups = expanded;

  const occupancy = () => ({
    active: backendPowerPrompterQueueTasks, queued: backendPowerPrompterQueuedWork,
    recorded: powerPrompterQueueControllerState.requests,
  });
  const initial = workflowPreflight(groups, occupancy());
  if (initial.action === 'empty') {
    sendPowerPrompterBatchAck(ws, {
      requestId: batchRequestId,
      success: false,
      error: 'No queue groups were provided.',
      acceptedRequestIds: [],
    });
    return;
  }

  const rejectDuplicateRequests = (conflicts: ReadonlyMap<string, string>) => {
    const duplicateRequestIds = Array.from(conflicts.keys());
    sendPowerPrompterBatchAck(ws, {
      requestId: batchRequestId,
      success: false,
      duplicate: true,
      error: `Duplicate backend queue request id (${duplicateRequestIds[0]}) is already queued or recorded.`,
      acceptedRequestIds: [],
      duplicateRequestIds,
    });
  };
  if (initial.action === 'duplicate') return rejectDuplicateRequests(initial.duplicates);

  let resolvedGroups: Array<{
    group: typeof groups[number];
    loaded: LoadedPPApiWorkflow;
  }> = [];
  try {
    const validationStartedAt = Date.now();
    const resolved = await awaitPowerPrompterBatchValidation(admission, validatePipelineGroups(
      groups, () => admission.canceled,
      group => loadRequestedPowerPrompterPipeline(group.state),
      () => createPPQueueValidationContext(validationStartedAt),
      (loaded, group, context) => assertPPQueueExecutionReady(loaded, group.state, context),
    ));
    if (!workflowResume(resolved, POWER_PROMPTER_BATCH_ADMISSION_CANCELED, admission, true)) return;
    resolvedGroups = resolved;
  } catch (error: any) {
    if (admission.canceled) return;
    sendPowerPrompterBatchAck(ws, {
      requestId: batchRequestId,
      success: false,
      error: String(error?.message || error || 'Failed to resolve the selected generation pipeline.'),
      acceptedRequestIds: [],
    });
    return;
  }
  if (admission.canceled) return;
  const preflight = workflowPreflight(groups, occupancy(), resolvedGroups);
  if (preflight.action === 'incompatible') {
    const incompatible = resolvedGroups[preflight.incompatible];
    sendPowerPrompterBatchAck(ws, {
      requestId: batchRequestId,
      success: false,
      error: `Selected generation pipeline is not compatible.${incompatible.loaded.item.missing.length > 0 ? ` Missing: ${incompatible.loaded.item.missing.join(', ')}` : ''}`,
      acceptedRequestIds: [],
    });
    return;
  }

  // Validation awaits permit another batch to acquire these IDs. Recheck at
  // the admission boundary; the enqueue loop below must remain synchronous.
  if (admission.canceled) return;
  if (preflight.action === 'duplicate') return rejectDuplicateRequests(preflight.duplicates);
  const admissionGate = createPowerPrompterAdmissionGate();
  const acceptedRequestIds: string[] = [];
  let admissionError: unknown = null;
  for (const { group, loaded } of resolvedGroups) {
    const insertion = insertWorkflow(admissionGate, group.requestId,
      () => enqueueBackendPowerPrompterQueueWork({
        dispatchDelayRevision: admission.dispatchDelayRevision,
        admissionGate,
        sourceWs: ws,
        requestId: group.requestId,
        prompts: group.prompts,
        loaded,
        data: {
          ...data,
          mode: group.mode,
          prompts: group.prompts,
          state: group.state,
          apiWorkflowId: loaded.item.id,
          pipeline: getUmbraUiPipelineRequestFromQueueState(group.state),
        },
      }), backendPowerPrompterQueuedWork, ppBackendHistory);
    if (insertion.accepted) acceptedRequestIds.push(group.requestId);
    if (insertion.error) {
      admissionError = insertion.error;
      break;
    }
  }

  try {
    const verifyHistory = await awaitBackendPowerPrompterInitialHistory(acceptedRequestIds, admissionGate);
    verifyHistory();
  } catch (error) {
    admissionError = error || new Error('Queue history could not be saved.');
  }
  const decision = pipelineAdmission('history', {
    previous: getRecentPowerPrompterBatchOutcome(ws, batchRequestId),
    canceled: admission.canceled, failed: !!admissionError, rejected: admissionGate.status === 'rejected',
    connected: ws.readyState === 1, expected: resolvedGroups.length, accepted: acceptedRequestIds.length,
  });
  if (decision !== 'ack') {
    await rollbackBackendPowerPrompterAdmission(acceptedRequestIds, admissionGate);
    if (decision === 'rollback' && !admission.canceled) sendPowerPrompterBatchAck(ws, {
      requestId: batchRequestId,
      success: false,
      error: String((admissionError as any)?.message || admissionError || 'Queue admission was canceled before its history was saved.'),
      acceptedRequestIds: [],
    });
    return;
  }

  const ackSent = sendPowerPrompterBatchAck(ws, {
    requestId: batchRequestId,
    success: true,
    targetRole: 'backend_pipeline',
    acceptedRequestIds,
    groupCount: acceptedRequestIds.length,
  });
  if (pipelineAdmission('delivery', { sent: ackSent }) !== 'release') {
    clearRecentPowerPrompterBatchOutcome(ws, batchRequestId);
    await rollbackBackendPowerPrompterAdmission(acceptedRequestIds, admissionGate);
    return;
  }
  releaseBackendPowerPrompterAdmission(admissionGate);
  broadcastPowerPrompterQueueControllerSnapshot('batch_request_enqueued', ws);
}

async function handlePrompterApiWorkflowQueueRequest(
  ws: ServerWebSocket<unknown>,
  data: any,
  requestId: string,
  prompts: string[],
  admission: PendingUmbraUiQueueAdmission | null = null,
  dispatchDelayRevision = powerPrompterDispatchDelayControl.revision,
  wireId = requestId,
) {
  let loaded: LoadedPPApiWorkflow;
  try {
    const validationStartedAt = Date.now();
    const pendingLoad = loadRequestedPowerPrompterPipeline(data?.state);
    const loadedResult = admission
      ? await awaitUmbraUiQueueAdmissionValidation(admission, pendingLoad)
      : await pendingLoad;
    if (!workflowResume(loadedResult, UMBRA_UI_QUEUE_ADMISSION_CANCELED, admission)) return;
    loaded = loadedResult;
    const pendingReady = assertPPQueueExecutionReady(loaded, data?.state, undefined, validationStartedAt);
    const readyResult = admission
      ? await awaitUmbraUiQueueAdmissionValidation(admission, pendingReady)
      : await pendingReady;
    if (!workflowResume(readyResult, UMBRA_UI_QUEUE_ADMISSION_CANCELED, admission)) return;
  } catch (error: any) {
    if (admission?.canceled) return;
    sendWs(ws, {
      type: 'queue_result',
      requestId: wireId,
      success: false,
      error: String(error?.message || error || 'Failed to resolve the selected generation pipeline.'),
    });
    return;
  }
  const preflight = workflowPreflight([{ requestId, prompts }], {
    active: backendPowerPrompterQueueTasks, queued: backendPowerPrompterQueuedWork,
    recorded: powerPrompterQueueControllerState.requests,
  }, [{ loaded }], { origin: data?.queueOrigin ?? data?.state?.queueOrigin });
  if (preflight.action === 'incompatible') {
    sendWs(ws, {
      type: 'queue_result',
      requestId: wireId,
      success: false,
      error: `Selected generation pipeline is not compatible.${loaded.item.missing.length > 0 ? ` Missing: ${loaded.item.missing.join(', ')}` : ''}`,
    });
    return;
  }

  if (preflight.action === 'duplicate') {
    const duplicateLocation = preflight.duplicates.get(requestId);
    emitPowerPrompterTerminalLine(`Backend rejected duplicate group req=${formatPowerPrompterRequestId(requestId)} location=${duplicateLocation}`);
    sendWs(ws, {
      type: 'queue_forwarded',
      requestId: wireId,
      success: false,
      duplicate: true,
      error: `Duplicate backend queue request id (${requestId}) is already ${duplicateLocation}.`,
      targetRole: 'backend_pipeline',
    });
    return;
  }

  if (admission?.canceled) return;
  const admissionGate = preflight.action === 'gated' ? createPowerPrompterAdmissionGate() : null;
  const { accepted: enqueued, error: insertionError } = insertWorkflow(admissionGate, requestId,
    () => enqueueBackendPowerPrompterQueueWork({
      dispatchDelayRevision,
      ...(admissionGate ? { admissionGate } : {}),
      sourceWs: ws,
      requestId,
      prompts,
      loaded,
      data: {
        ...data,
        apiWorkflowId: loaded.item.id,
        pipeline: getUmbraUiPipelineRequestFromQueueState(data?.state),
      },
    }), backendPowerPrompterQueuedWork, ppBackendHistory);
  if (!enqueued) {
    admissionGate?.settle(false);
    sendWs(ws, { type: 'queue_forwarded', requestId: wireId, success: false,
      targetRole: 'backend_pipeline', error: 'Backend queue request could not be enqueued.' });
    return;
  }
  if (admissionGate) {
    let admissionError: unknown = insertionError;
    try {
      const verifyHistory = await awaitBackendPowerPrompterInitialHistory([requestId], admissionGate);
      verifyHistory();
    } catch (error) {
      admissionError = error || new Error('Queue history could not be saved.');
    }
    const decision = pipelineAdmission('history', {
      failed: !!admissionError, canceled: admission?.canceled, rejected: admissionGate.status === 'rejected',
      connected: ws.readyState === 1, expected: 1, accepted: 1,
    });
    if (decision !== 'ack') {
      await rollbackBackendPowerPrompterAdmission([requestId], admissionGate);
      if (decision === 'rollback' && !admission?.canceled) sendWs(ws, {
        type: 'queue_forwarded', requestId: wireId, success: false, targetRole: 'backend_pipeline',
        error: String((admissionError as any)?.message || admissionError || 'Queue admission was canceled before its history was saved.'),
      });
      return;
    }
  }
  const ackSent = sendWs(ws, {
    type: 'queue_forwarded', requestId: wireId, success: true, targetRole: 'backend_pipeline',
  });
  if (admissionGate) {
    if (pipelineAdmission('delivery', { sent: ackSent }) !== 'release') {
      await rollbackBackendPowerPrompterAdmission([requestId], admissionGate);
      return;
    }
    releaseBackendPowerPrompterAdmission(admissionGate);
  }
}

function cancelPendingPowerPrompterBatchesForControl(
  ws: ServerWebSocket<unknown>, data: any, type: 'queue_cancel' | 'queue_clear_future',
): { canceledBatchRequestIds: string[]; canceledGroupRequestIds: string[]; error?: string } {
  const cancelPendingBatchRequestId = String(data?.cancelPendingBatchRequestId || '').trim();
  const batch = controllerBatch(pendingPowerPrompterBatchAdmissionTokens.values(),
    type === 'queue_clear_future', ws, cancelPendingBatchRequestId, new Set(collectPrompterRequestIds(data?.requestIds)));
  if (batch.error === 'invalid') {
    return {
      canceledBatchRequestIds: [], canceledGroupRequestIds: [],
      error: 'Invalid pending batch request id.',
    };
  }
  if (batch.error === 'partial') {
    return {
      canceledBatchRequestIds: [], canceledGroupRequestIds: [],
      error: 'A pending batch is atomic. Select every group in that batch, or retry after admission settles.',
    };
  }
  const canceledBatchRequestIds = new Set<string>();
  const canceledGroupRequestIds = new Set<string>();
  for (const admission of batch.selected) {
    if (admission.canceled) continue;
    admission.canceled = true;
    admission.cancelValidation();
    if (cancelPowerPrompterBatchBeforeAdmission(admission.sourceWs, admission.batchRequestId)) {
      canceledBatchRequestIds.add(admission.batchRequestId);
      for (const id of admission.groupRequestIds) canceledGroupRequestIds.add(id);
    }
  }

  if (batch.clear) {
    for (const upload of prompterQueueUploads.cancelAllBatches()) {
      if (cancelPowerPrompterBatchBeforeAdmission(upload.client, upload.requestId)) {
        canceledBatchRequestIds.add(upload.requestId);
      }
    }
  }
  if (batch.named) {
    prompterQueueUploads.cancel(ws, cancelPendingBatchRequestId);
    if (cancelPowerPrompterBatchBeforeAdmission(ws, cancelPendingBatchRequestId)) {
      canceledBatchRequestIds.add(cancelPendingBatchRequestId);
    }
  }
  return {
    canceledBatchRequestIds: Array.from(canceledBatchRequestIds),
    canceledGroupRequestIds: Array.from(canceledGroupRequestIds),
  };
}

function cancelPendingUmbraUiQueueAdmissionsForStopAll(): string[] {
  const requestIds = new Set<string>();
  for (const admission of pendingUmbraUiQueueAdmissionTokens.values()) {
    if (admission.canceled) continue;
    admission.canceled = true;
    admission.cancelValidation();
    sendWs(admission.sourceWs, {
      type: 'queue_result',
      requestId: admission.wireId,
      success: false,
      canceled: true,
      error: 'Umbra UI queue request canceled by Stop All.',
    });
    requestIds.add(admission.requestId);
  }
  return Array.from(requestIds);
}

function forwardPrompterBridgeRequest(
  ws: ServerWebSocket<unknown>, data: any, plan: ReturnType<typeof socketPlan<ServerWebSocket<unknown>>>,
) {
  prompterBridgeRequests.forward(plan, ws, data,
    () => getComfyBridgeUnavailableError(plan.bridgeId, getAppSettings()['ui.language']),
    (target, payload) => {
      if (plan.catalog || !isBackendDiagnosticLoggingEnabled()) return;
      const meta = getPrompterMeta(target);
      appendPowerPrompterQueueLog(plan.mutation ? 'queue_mutation_forwarded' : 'queue_control_forwarded', {
        ...summarizePrompterQueueMessage({ ...payload, queueTargetType: data?.queueTargetType }, truncateLogText),
        targetBridgeId: plan.bridgeId || meta.bridgeId || '', targetSource: meta.source,
        backendAffectedRequestIds: [], ...(plan.mutation ? { backendPromptRemovals: [] } : {}),
      });
    });
}

function forwardPrompterQueueControl(
  ws: ServerWebSocket<unknown>,
  data: any,
  type: QueueControl
) {
  const plan = socketPlan(type, data, resolvePrompterComfyTarget, parsePPApiWorkflowId);
  const { route, requestId } = plan;
  if (route === 'offline' || route === 'forward') {
    forwardPrompterBridgeRequest(ws, data, plan);
    return;
  }
  if (route === 'interrupt') {
    const activeRequestId = String(data?.activeRequestId || '').trim();
    const expectedPromptId = String(data?.promptId || '').trim();
    const respond = socketResponder(prompterClientMeta, ws, sendWs);
    void (async () => {
      const task = backendPowerPrompterQueueTasks.get(activeRequestId);
      const promptId = expectedPromptId;
      const result = task && await targetBackendPowerPrompterInterrupt('direct', activeRequestId, task,
        task.activePromptIndex, promptId, 'interrupt', ws);
      confirmSocketInterrupt(result);
      respond({
        type: 'queue_interrupt_result', requestId, activeRequestId, promptId,
        success: true, requestIds: [activeRequestId], backendHandled: true,
      });
    })().catch((error: any) => {
      respond({
        type: 'queue_interrupt_result', requestId, success: false, backendHandled: true,
        error: String(error?.message || error || 'Failed to cancel the generation.'),
      });
    });
    return;
  }
  if (route === 'stopAll') {
    const pendingRequestIds = cancelPendingUmbraUiQueueAdmissionsForStopAll();
    const backendActiveCancellations: Array<{ requestId: string; result: Promise<boolean> }> = [];
    const backendRequestIds = Array.from(new Set([
      ...applyBackendPowerPrompterQueueControl(data, 'queue_cancel', backendActiveCancellations),
      ...pendingRequestIds,
    ]));
    const inpaintJobIds = umbraUiInpaintService.listActiveJobIds();
    const upscaleJobIds = umbraUiUpscaleService.listActiveJobIds();
    const respond = socketResponder(prompterClientMeta, ws, sendWs);
    void (async () => {
      const targets = [
        ...inpaintJobIds.map((jobId) => ({ kind: 'inpaint', jobId, cancel: () => umbraUiInpaintService.cancel(jobId) })),
        ...upscaleJobIds.map((jobId) => ({ kind: 'upscale', jobId, cancel: () => umbraUiUpscaleService.stop(jobId) })),
      ];
      const affected = backendRequestIds.length + inpaintJobIds.length + upscaleJobIds.length;
      const result = await settlePrompterStop(targets, backendActiveCancellations, affected);
      respond({
        type: 'queue_cancel_result', requestId, ...result, backendHandled: true, cancelRequested: true,
        requestIds: backendRequestIds, inpaintJobIds, upscaleJobIds,
      });
    })().catch((error: any) => {
      respond({
        type: 'queue_cancel_result', requestId, success: false, backendHandled: true,
        requestIds: backendRequestIds, inpaintJobIds, upscaleJobIds,
        error: String(error?.message || error || 'Failed to stop Umbra UI jobs.'),
      });
    });
    return;
  }
  if (route === 'pause' || route === 'resume') {
    const { paused, drain, reason } = socketPause(route);
    const intent = ++backendPowerPrompterPauseIntentEpoch;
    pendingBackendPowerPrompterPauseReleaseEpoch = null;
    powerPrompterQueueControllerState.paused = paused;
    powerPrompterQueueControllerState.updatedAt = Date.now();
    broadcastPowerPrompterQueueControllerSnapshot(reason, ws);
    if (controlReply(intent === backendPowerPrompterPauseIntentEpoch, powerPrompterQueueControllerState.paused,
      { drain }) === 'drain') {
      void drainBackendPowerPrompterQueue().catch((error) => console.error('Queue resume failed', error));
    }
    sendWs(ws, {
      type: 'queue_pause_result',
      requestId,
      success: true,
      paused,
      backendHandled: true,
    });
    return;
  }
  if ((route !== 'cancel' || type !== 'queue_cancel') && (route !== 'clear' || type !== 'queue_clear_future')) return;
  const intent = backendPowerPrompterPauseIntentEpoch;
  const pendingBatchControl = cancelPendingPowerPrompterBatchesForControl(ws, data, type);
  if (pendingBatchControl.error) {
    const failure = socketCancellation(route, requestId, data?.activeRequestId, [], [],
      false, false, pendingBatchControl.error);
    sendWs(ws, failure.response(false));
    return;
  }
  const control = captureBackendPowerPrompterQueueControl(data, type, powerPrompterQueueControllerState.paused);
  const backendAffectedRequestIds = applyBackendPowerPrompterQueueControl(data, type, undefined, control);
  const affectedRequestIds = Array.from(new Set([
    ...backendAffectedRequestIds,
    ...pendingBatchControl.canceledGroupRequestIds,
  ]));
  const noSubmittedPrompt = control.noSubmitted(backendAffectedRequestIds, pendingBatchControl.canceledBatchRequestIds.length > 0);
  const decision = socketCancellation(route, requestId, data?.activeRequestId, affectedRequestIds,
    pendingBatchControl.canceledBatchRequestIds, powerPrompterQueueControllerState.paused, noSubmittedPrompt);
  const follow = controlReply(intent === backendPowerPrompterPauseIntentEpoch,
    powerPrompterQueueControllerState.paused, decision);
  if (follow === 'cancel') {
    releaseBackendPowerPrompterPauseWhenIdle('backend_cancel_resumed', ws, intent);
    deferBackendPowerPrompterPauseReleaseUntilPromptSettles(backendAffectedRequestIds, intent);
  } else if (follow === 'clear') {
    const requests = powerPrompterQueueControllerState.requests;
    const cleared = control.cleared(backendAffectedRequestIds, requests, backendPowerPrompterQueuedWork,
      backendPowerPrompterQueueTasks);
    const live = hasSocketRemainder(cleared, requests, backendPowerPrompterQueuedWork,
      backendPowerPrompterQueueTasks, hasLivePowerPrompterQueuePrompts);
    if (controlPause('clear', intent === backendPowerPrompterPauseIntentEpoch,
      powerPrompterQueueControllerState.paused, { live }) === 'release') {
      powerPrompterQueueControllerState.paused = false;
      powerPrompterQueueControllerState.updatedAt = Date.now();
      pendingBackendPowerPrompterPauseReleaseEpoch = null;
      broadcastPowerPrompterQueueControllerSnapshot('backend_clear_future_resumed', ws);
    }
  }
  sendWs(ws, decision.response(powerPrompterQueueControllerState.paused));
}

function updateBackendPowerPrompterDispatchDelay(value: unknown): number {
  const dispatchDelayMs = powerPrompterDispatchDelayControl.update(value);
  for (const request of powerPrompterQueueControllerState.requests) {
    if (request.origin !== 'power_prompter' || !hasLivePowerPrompterQueuePrompts(request.prompts)) continue;
    request.dispatchDelayMs = dispatchDelayMs;
    // Worker startup preserves this controller value. Keep replay metadata in
    // agreement too; paused saves read the controller without waiting on I/O.
    reviseBackendPPQueueHistory(request, (snapshot) => ({ ...snapshot, dispatchDelayMs }));
  }
  broadcastPowerPrompterQueueControllerSnapshot('dispatch_delay_updated');
  return dispatchDelayMs;
}

async function handleBackendLiveOrder(ws: ServerWebSocket<unknown>, data: any, requestId: string) {
  const reply = (success: boolean, applied: boolean, error?: string) => sendWs(ws, {
    type: 'queue_reorder_result', requestId, success, applied, backendHandled: true,
    ...(error ? { error } : {}),
  });
  if (groupGuard('order', {
    ordering: backendPowerPrompterExecutionBlocks.has(liveOrderBlock), held: inFlightBackendPromptRemovals.size > 0,
  }) !== 'ready') {
    reply(false, false, 'A queue change is still being saved. Try again after it completes.');
    return;
  }
  const writes: Promise<void>[] = [];
  backendPowerPrompterExecutionBlocks.add(liveOrderBlock);
  try {
    let applied = false;
    let applyError: string | undefined;
    try {
      applied = await applyPowerPrompterQueueControllerReorder(data, ws, writes);
    } catch (error) {
      applyError = String(error instanceof Error ? error.message : error);
    }
    // A late projection or notification error cannot release dispatch
    // while a previous group's matching revision is still pending.
    const outcomes = await Promise.allSettled(writes);
    const failure = outcomes.find(result => result.status === 'rejected');
    const settle = mutationOrder('settle', {
      failed: !!failure, thrown: applyError !== undefined, count: writes.length,
    });
    if (settle === 'failed' || settle === 'partial') {
      reply(false, settle === 'partial', applyError);
      return;
    }
    if (settle !== 'pause' || !failure) {
      reply(true, applied);
      return;
    }
    applied = applied || writes.length > 0;
    backendPowerPrompterPauseIntentEpoch += 1;
    powerPrompterQueueControllerState.paused = true;
    broadcastPowerPrompterQueueControllerSnapshot('queue_reorder_history_failed', ws);
    reply(false, applied, 'The reordered queue could not be saved. The queue is paused. Reopen the group editor to repair it before resuming.');
    appendPowerPrompterQueueLog('backend_queue_reorder_history_failed', {
      requestId, error: String(failure.reason instanceof Error ? failure.reason.message : failure.reason),
    });
  } finally {
    liveOrderPromptIds = null;
    backendPowerPrompterExecutionBlocks.delete(liveOrderBlock);
  }
}

function forwardPrompterQueueMessageToComfyTarget(
  ws: ServerWebSocket<unknown>,
  data: any,
  type: 'queue_delay_update' | 'queue_reorder' | 'queue_prompt_remove'
) {
  const plan = socketPlan(type, data, resolvePrompterComfyTarget, parsePPApiWorkflowId);
  const { route, requestId } = plan;
  if (route === 'remove') {
    const respond = socketResponder(prompterClientMeta, ws, sendWs);
    void applyBackendPromptRemovalsDurably(data, ws).then((result) => {
      const applied = result.affectedRequestIds.length > 0;
      respond({
        type: 'queue_prompt_remove_result', requestId,
        success: applied && !result.error,
        applied, backendHandled: true,
        paused: powerPrompterQueueControllerState.paused,
        removedRequestIds: result.removedRequestIds,
        promptRemovals: result.promptRemovals,
        ...(result.partial ? { partial: true } : {}),
        ...(result.failedRequestId ? { failedRequestId: result.failedRequestId } : {}),
        ...(result.error || !applied ? { error: result.error || 'No matching backend pipeline queued prompt was found.' } : {}),
      });
    }, (error) => {
      respond({
        type: 'queue_prompt_remove_result', requestId,
        success: false, applied: false, backendHandled: true,
        removedRequestIds: [], promptRemovals: [],
        error: String(error instanceof Error ? error.message : error),
      });
    });
    return;
  }
  if (route === 'order') {
    void handleBackendLiveOrder(ws, data, requestId).catch(error => reportBackendPPHistoryError(requestId, error));
    return;
  }

  if (route === 'delay') {
    try {
      const dispatchDelayMs = updateBackendPowerPrompterDispatchDelay(data?.dispatchDelayMs);
      sendWs(ws, { type: 'queue_delay_result', requestId, success: true, backendHandled: true, dispatchDelayMs });
    } catch (error) {
      sendWs(ws, { type: 'queue_delay_result', requestId, success: false, backendHandled: true,
        error: String(error instanceof Error ? error.message : error) });
    }
    return;
  }
  forwardPrompterBridgeRequest(ws, data, plan);
}

const prompterQueueUploads = new QueueUploadReceiver<ServerWebSocket<unknown>>((ws, error) => {
  if (error.type === 'queue_batch_forwarded') sendPowerPrompterBatchAck(ws, error);
  else sendWs(ws, error);
}, undefined, beginPowerPrompterBatch);

function handlePrompterMessage(ws: ServerWebSocket<unknown>, data: any) {
  const type = String(data?.type || '').trim();
  if (!type) return;
  const meta = getPrompterMeta(ws);
  const dispatch = socketDispatch(type, meta, data);
  const { route, requestedRole, registration } = dispatch;
  if (route === 'ignore') return;
  if (dispatch.upload) {
    const payload = prompterQueueUploads.receive(ws, data);
    if (payload instanceof Promise) {
      void payload.then(value => {
        if (value && ws.readyState === 1 && prompterClientMeta.get(ws) === meta) handlePrompterMessage(ws, value);
      }).catch(error => console.warn('[PowerPrompter] Deferred queue submission failed:', error));
    } else if (payload) handlePrompterMessage(ws, payload);
    return;
  }

  if (route === 'ping') {
    sendWs(ws, { type: 'pong' });
    return;
  }

  if (route === 'reject') {
    sendWs(ws, { type: 'register_rejected', role: requestedRole, error: 'ComfyUI bridge registration is only available from the host.' });
    return;
  }
  if (registration) {
    const next: PrompterClientMeta = {
      remote: meta.remote, role: requestedRole, source: String(data?.source || 'unknown'),
      compactQueueSnapshots: registration.compact,
    };
    if (registration.hydrate) {
      Object.assign(next, normalizePrompterBridgeCatalogEntry(data, registration.reuse ? meta : undefined));
    }
    const action = socketRole(meta, next);
    if (action.drop) {
      prompterBridgeRequests.drop(ws);
      prompterQueueUploads.discard(ws);
      clearPowerPrompterBatchOutcomesForSocket(ws);
    }
    if (action.fail) failPrompterRequestsForBridge(ws, 'ComfyUI bridge disconnected before the request completed.');
    prompterClientMeta.set(ws, next);
    sendWs(ws, { type: 'registered', role: next.role, source: next.source });
    if (action.bridge) sendWs(ws, { type: 'prompter_sync', state: prompterSyncState });
    if (action.catalog) broadcastBridgeCatalogToPowerPrompterClients();
    if (action.client) {
      if (!action.catalog) sendBridgeCatalogToClient(ws);
      sendPowerPrompterQueueControllerSnapshotToClient(ws);
      const respond = socketResponder(prompterClientMeta, ws, sendWs);
      void ensurePowerPrompterDocumentSession()
        .then(() => respond(powerPrompterDocumentMessage('client_registered')))
        .catch(() => undefined);
    }
    return;
  }

  if (route === 'document_request') {
    const respond = socketResponder(prompterClientMeta, ws, sendWs);
    void ensurePowerPrompterDocumentSession(String(data?.file || '').trim() || null)
      .then((session) => {
        respond(powerPrompterDocumentMessage('document_requested', session));
      })
      .catch((error: any) => {
        respond({ type: 'document_error', error: error?.message || 'Failed to load Power Prompter document session' });
      });
    return;
  }

  if (route === 'document_open') {
    const respond = socketResponder(prompterClientMeta, ws, sendWs);
    void openPowerPrompterDocumentSession(String(data?.file || '').trim(), {
      sourceClientId: String(data?.clientId || '').trim(),
      preferredSourceWs: ws,
      reason: 'document_opened',
    }).catch((error: any) => {
      respond({ type: 'document_error', error: error?.message || 'Failed to open Power Prompter document' });
    });
    return;
  }

  if (dispatch.document) {
    const respond = socketResponder(prompterClientMeta, ws, sendWs);
    const { save, resultType, reason, defaultIntent } = dispatch.document;
    void updatePowerPrompterDocumentSession(String(data?.file || '').trim(), data?.document, {
      save,
      expectedRevision: data?.expectedRevision,
      intent: String(data?.intent || defaultIntent).trim(),
      sourceClientId: String(data?.clientId || '').trim(),
      preferredSourceWs: ws,
      reason,
    }).then((session) => {
      respond({ type: resultType, success: true, session });
    }).catch((error: any) => {
      respond({ type: resultType, success: false, error: error?.message || 'Failed to update Power Prompter document' });
    });
    return;
  }

  if (dispatch.catalog) {
    sendBridgeCatalogToClient(ws);
    if (dispatch.snapshot) sendPowerPrompterQueueControllerSnapshotToClient(ws, 'bridge_catalog_request');
    return;
  }

  if (route === 'bridge') {
    const next = { ...meta, ...normalizePrompterBridgeCatalogEntry(data, meta) };
    if (socketRole(meta, next).fail) failPrompterRequestsForBridge(ws, 'ComfyUI bridge disconnected before the request completed.');
    prompterClientMeta.set(ws, next);
    broadcastBridgeCatalogToPowerPrompterClients();
    return;
  }

  if (dispatch.sync) {
    prompterSyncState = {
      ...dispatch.sync,
      prompts: sanitizePrompterPromptLines(dispatch.sync.prompts),
      generation: normalizePPGenerationControls(dispatch.sync.generation),
      updatedAt: Date.now(),
    };
    broadcastPrompterSyncToComfy();
    return;
  }

  if (dispatch.queue) {
    const respond = socketResponder(prompterClientMeta, ws, sendWs);
    const payload = dispatch.queue;
    void handlePrompterQueueRequest(ws, payload).catch((error: any) => {
      respond({
        type: 'queue_result',
        requestId: String(payload?.requestId || ''),
        success: false,
        error: String(error?.message || 'Failed to prepare generation pipeline request.'),
      });
    });
    return;
  }

  if (route === 'batch') {
    const requestId = String(data?.requestId || crypto.randomUUID());
    if (!beginPowerPrompterBatch(ws, requestId)) return;
    void handlePrompterApiWorkflowQueueBatchRequest(ws, data, requestId).catch((error: any) => {
      sendPowerPrompterBatchAck(ws, {
        requestId,
        success: false,
        error: String(error?.message || 'Failed to enqueue generation pipeline batch.'),
        acceptedRequestIds: [],
      });
    });
    return;
  }

  if (route === 'control') {
    forwardPrompterQueueControl(ws, data, type as QueueControl);
    return;
  }
  if (route === 'mutation') {
    forwardPrompterQueueMessageToComfyTarget(ws, data, type as Parameters<typeof forwardPrompterQueueMessageToComfyTarget>[2]);
    return;
  }
  if (dispatch.lookup) {
    forwardPrompterBridgeRequest(ws, data, socketPlan(type, data, resolvePrompterComfyTarget, parsePPApiWorkflowId));
    return;
  }

  if (route !== 'reply') return;
  const reply = prompterBridgeRequests.delivery(ws, type, data);
  if (!reply) return;
  const { requestId, event } = reply;
  const destination = socketRecipient(reply, data);
  let outgoing = data;
  if (destination.media) {
    const { promptIndex, sensitive, classify } = destination.media;
    outgoing = { ...data, mediaType: getPowerPrompterRequestMediaType(requestId, promptIndex) };
    if (sensitive) outgoing.privacyClass = 'nsfw';
    if (classify) {
      const prompt = backendPowerPrompterQueueTasks.get(requestId)?.prompts[promptIndex]
        ?? findPowerPrompterQueueControllerRequest(requestId)?.prompts[promptIndex]?.prompt
        ?? data?.prompt;
      outgoing.privacyClass = classifyUmbraPrompt(prompt);
    }
  }
  if (event && isBackendDiagnosticLoggingEnabled()) {
    appendPowerPrompterQueueLog(event + '_from_bridge', {
      ...summarizePrompterQueueMessage(data, truncateLogText),
      bridgeId: meta.bridgeId || '',
      bridgeSource: meta.source,
      ...(reply.backend ? { backendHandledRequestIds: [] } : {}),
    });
  }
  if (destination.terminal) emitPowerPrompterRuntimeTerminalLog(type, data);
  if (destination.saved) {
    recordGeneratedMediaOutputs(Array.isArray(data.outputs) ? data.outputs : []);
    void tagPowerPrompterSavedOutputs(data);
  }
  if (destination.direct) sendWs(destination.direct, outgoing);
  if (destination.broadcast) {
    for (const target of getPowerPrompterTargets()) {
      if (target !== reply.source) sendWs(target, outgoing);
    }
  }
}

let systemBroadcastTimer: Timer | null = null;
let pendingOutputChangeTimer: Timer | null = null;
const pendingOutputChangePaths = new Set<string>();
const pendingOutputChangeReasons = new Set<string>();

function flushPendingOutputChanges() {
  if (pendingOutputChangeTimer) {
    clearTimeout(pendingOutputChangeTimer);
    pendingOutputChangeTimer = null;
  }
  if (pendingOutputChangePaths.size <= 0) return;

  const paths = Array.from(pendingOutputChangePaths);
  const reasons = Array.from(pendingOutputChangeReasons);
  pendingOutputChangePaths.clear();
  pendingOutputChangeReasons.clear();

  const primaryReason = reasons[0] || 'invalidate';
  const msg = JSON.stringify({
    type: 'output_paths_changed',
    data: {
      paths,
      reason: primaryReason,
      reasons,
      at: Date.now(),
    },
  });

  for (const ws of wsClients.output) {
    try { if (ws.readyState === 1) ws.send(msg); } catch { }
  }
}

function queueOutputPathsChanged(
  paths: Array<string | null | undefined>,
  reason = 'invalidate',
) {
  for (const rawPath of paths) {
    const normalized = normalizeFsListPathKey(String(rawPath || ''));
    if (!normalized) continue;
    pendingOutputChangePaths.add(normalized);
  }
  if (pendingOutputChangePaths.size <= 0) return;
  pendingOutputChangeReasons.add(String(reason || 'invalidate'));

  if (pendingOutputChangeTimer) return;
  pendingOutputChangeTimer = setTimeout(() => {
    flushPendingOutputChanges();
  }, 120);
}

function startSystemBroadcast() {
  if (systemBroadcastTimer) return;

  const broadcast = async () => {
    if (wsClients.system.size === 0) {
      systemBroadcastTimer = null;
      return;
    }

    try {
      const stats = await getSystemStats();
      const msg = JSON.stringify({ type: 'system_stats', data: stats });
      for (const ws of wsClients.system) {
        try { if (ws.readyState === 1) ws.send(msg); } catch { }
      }
    } catch { }

    systemBroadcastTimer = setTimeout(broadcast, 2000);
  };

  broadcast();
}

const { push: queueBackendLog, flush: flushLogBuffer } = backendLogBuffer(message => {
  for (const ws of wsClients.logs) {
    try { if (ws.readyState === 1) ws.send(message); } catch {}
  }
}, undefined, () => wsClients.logs.size > 0);

function broadcastToClients(type: string, data: any) {
  if (type === 'backend_log' && data.backend) {
    return queueBackendLog(data.backend, data.stream || 'stdout', data.message);
  }
  const msg = JSON.stringify({ type, data });
  const clients = type.startsWith('log') ? wsClients.logs : wsClients.system;
  for (const ws of clients) {
    try { if (ws.readyState === 1) ws.send(msg); } catch {}
  }
}

function handleWsConnection(ws: ServerWebSocket<unknown>, endpoint: string) {
  if (endpoint === '/ws/system') {
    wsClients.system.add(ws);
    logWsLifecycle(`[WS] System client connected (${wsClients.system.size} total)`);
    Promise.resolve(getSystemStats()).then(stats => {
      try { ws.send(JSON.stringify({ type: 'system_stats', data: stats })); } catch { }
    });
    startSystemBroadcast();
  } else if (endpoint === '/ws/logs') {
    wsClients.logs.add(ws);
    logWsLifecycle(`[WS] Logs client connected (${wsClients.logs.size} total)`);
  } else if (endpoint === '/ws/generation') {
    wsClients.generation.add(ws);
    logWsLifecycle(`[WS] Generation client connected (${wsClients.generation.size} total)`);
  } else if (endpoint === '/ws/output') {
    wsClients.output.add(ws);
    logWsLifecycle(`[WS] Output client connected (${wsClients.output.size} total)`);
  } else if (endpoint === '/ws/prompter') {
    wsClients.prompter.add(ws);
    prompterClientMeta.set(ws, {
      role: 'unknown',
      source: 'unknown',
      remote: (ws.data as any)?.remoteClient === true,
    });
    logWsLifecycle(`[WS] Prompter client connected (${wsClients.prompter.size} total)`);
  } else if (endpoint === '/ws/comfy-preview') {
    // Retired endpoint: preserve the existing immediate-close behavior.
    try { ws.close(); } catch {}
    return;
  } else if (endpoint === '/ws/inpaint-preview') {
    wsClients.inpaintPreview.add(ws);
    logWsLifecycle(`[WS] Inpaint preview client connected (${wsClients.inpaintPreview.size} total)`);
  } else if (endpoint === '/ws/ui-session') {
    wsClients.uiSession.add(ws);
    logWsLifecycle(`[WS] UI session client connected (${wsClients.uiSession.size} total)`);
    void sendUiSessionSnapshotToClient(ws).catch(() => undefined);
  }
}

function handleWsDisconnection(ws: ServerWebSocket<unknown>, endpoint: string) {
  const action = socketDisconnect(endpoint, wsClients.system.size, wsClients.system.has(ws),
    !!systemBroadcastTimer, prompterClientMeta.get(ws)?.role);
  if (!action) return;
  const clients = wsClients[action.group];
  clients.delete(ws);
  if (action.label) logWsLifecycle(`[WS] ${action.label} client disconnected (${clients.size} remaining)`);
  if (action.stopTimer && systemBroadcastTimer) {
    clearTimeout(systemBroadcastTimer);
    systemBroadcastTimer = null;
  }
  if (action.forget) prompterClientMeta.delete(ws);
  if (action.fail) failPrompterRequestsForBridge(ws, 'ComfyUI bridge disconnected before the request completed.');
  if (action.drop) prompterBridgeRequests.drop(ws);
  if (action.catalog) broadcastBridgeCatalogToPowerPrompterClients();
}

// ============================================
// BACKEND LAUNCHER - SIMPLIFIED (was 328 lines in separate file)
// ============================================
import type { ChildProcess } from 'child_process';

let comfyProcess: ChildProcess | null = null;
let galleryBridgeProcess: ChildProcess | null = null;
const fizgigService = new FizgigService(ROOT_DIR);
let aitoolkitProcess: ChildProcess | null = null;
let aitoolkitLaunchedPort: number | null = null;
let comfyStartTime: number | null = null;
let galleryBridgeStartTime: number | null = null;
let aitoolkitStartTime: number | null = null;
let comfyProcessTelemetryTimer: NodeJS.Timeout | null = null;
let galleryProcessTelemetryTimer: NodeJS.Timeout | null = null;

interface ComfyLaunchCapability {
  key: string;
  supportsCorsHeader: boolean;
  supportsDisableAutoLaunch: boolean;
  supportsPreviewMethod: boolean;
  checkedAt: number;
}

let comfyLaunchCapabilityCache: ComfyLaunchCapability | null = null;
let comfySageAvailabilityCache: { key: string; available: boolean; checkedAt: number } | null = null;
let aitoolkitNodeCapabilityCache: (HostNodeRuntime & { checkedAt: number }) | null = null;
let aitoolkitNodeCheck: Promise<HostNodeRuntime> | null = null;

const IS_WINDOWS = process.platform === 'win32';
const TOOLS_DIR = join(ROOT_DIR, 'Tools');
const GALLERY_IN_PROCESS_WORKSPACE_URL = '/gallery/index.html';
// The Gallery worker is an internal service. Remote browsers enter through the
// main process, which admits the request before proxying heavy Gallery work.
const GALLERY_BRIDGE_HOST = '127.0.0.1';
const GALLERY_BRIDGE_TOKEN = randomBytes(32).toString('base64url');
const GALLERY_BRIDGE_PORT = bridgePort(PORT, process.env.UMBRA_GALLERY_PORT);
const GALLERY_BRIDGE_AUTO_RECOVERY_ENABLED = process.env.UMBRA_DISABLE_GALLERY_AUTO_RECOVERY !== '1';
const GALLERY_BRIDGE_SERVER_ENTRY_CANDIDATES = [
  join(ROOT_DIR, 'resources', 'app', 'gallery', 'GalleryServer.ts'),
  join(ROOT_DIR, 'gallery', 'GalleryServer.ts'),
  join(SOURCE_DIR, 'gallery', 'GalleryServer.ts'),
];
const GALLERY_STATIC_MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
};

async function resolveGalleryBridgeServerEntry(): Promise<string> {
  for (const candidate of new Set(GALLERY_BRIDGE_SERVER_ENTRY_CANDIDATES)) {
    if (await fs.stat(candidate).then(info => info.isFile(), () => false)) return candidate;
  }
  return GALLERY_BRIDGE_SERVER_ENTRY_CANDIDATES[1];
}

const GALLERY_BRIDGE_SERVER_ENTRY = await resolveGalleryBridgeServerEntry();
const GALLERY_PUBLIC_DIR = await resolveGalleryPublicDir(ROOT_DIR, dirname(GALLERY_BRIDGE_SERVER_ENTRY));
let galleryBridgeDesired = false;
let galleryBridgeAutoStartSuppressed = false;
let galleryBridgeStopEpoch = 0;
let galleryBridgeWatchdogTimer: NodeJS.Timeout | null = null;
let galleryBridgeWatchdogFailures = 0;
let galleryBridgeOwnerRevision = 0;
let galleryBridgeLastRecoverySuppressedLogAt = 0;
const galleryHealth = new GalleryHealth();
let isShuttingDown = false;

function getGalleryBridgeHostForClient(): string {
  return GALLERY_BRIDGE_HOST;
}

function getGalleryBridgeBaseUrl(): string {
  return `http://${getGalleryBridgeHostForClient()}:${GALLERY_BRIDGE_PORT}`;
}

function getGalleryWorkspaceUrl(): string {
  return `${getGalleryBridgeBaseUrl()}/index.html`;
}

function getPrivateLanUrls(port: number, includeVpn = true): string[] {
  const urls: string[] = [];
  const interfaces = os.networkInterfaces();
  for (const entries of Object.values(interfaces)) {
    for (const entry of entries || []) {
      if (!entry || entry.internal || entry.family !== 'IPv4') continue;
      const address = String(entry.address || '').trim();
      if (!address) continue;
      if (listenerClass(address) & (includeVpn ? 10 : 8)) {
        urls.push(`http://${address}:${port}`);
      }
    }
  }
  return Array.from(new Set(urls));
}

function isTailscaleIpAddress(address: string): boolean {
  const normalized = normalizeIpAddress(address);
  return listenerClass(normalized) === 2 || listenerClass(normalizeIpAddress(normalized)) === 4;
}

function isGalleryBridgeHealthy(options?: { allowCached?: boolean }): Promise<boolean> {
  return galleryHealth.read(async () => {
    const response = await fetch(getGalleryBridgeBaseUrl() + '/health', {
      method: 'GET',
      headers: { 'x-umbra-gallery-bridge-token': GALLERY_BRIDGE_TOKEN },
      signal: AbortSignal.timeout(bridgeTime('health')),
    });
    if (!response.ok) {
      void response.body?.cancel().catch(() => undefined);
      return false;
    }
    const payload = await response.json().catch(() => null) as any;
    const expectedBridgeUrl = 'http://127.0.0.1:' + PORT;
    const state = bridgeReady(payload, ROOT_DIR, GALLERY_PUBLIC_DIR, expectedBridgeUrl, normalizePathForCompare);
    if (state === 'wrong-root') {
      appendBackendLifecycleLog('gallery', 'health_rejected_wrong_root', {
        bridgeRoot: String(payload.rootDir || '').trim() || null,
        expectedRoot: ROOT_DIR,
        bridgeUrl: String(payload.bridgeUrl || '').trim() || null,
        expectedBridgeUrl,
        bridgePublicDir: String(payload.publicDir || '').trim() || null,
        expectedPublicDir: GALLERY_PUBLIC_DIR,
      });
    }
    return state === 'accepted';
  }, options?.allowCached);
}

function setGalleryBridgeOwner(proc: ChildProcess | null) {
  galleryBridgeOwnerRevision++;
  galleryHealth.invalidate();
  galleryBridgeProcess = proc;
  galleryBridgeStartTime = proc ? Date.now() : null;
  if (!proc) clearGalleryProcessTelemetry();
  else galleryRelay.reset();
}

function clearGalleryBridgeWatchdog() {
  if (!galleryBridgeWatchdogTimer) return;
  clearInterval(galleryBridgeWatchdogTimer);
  galleryBridgeWatchdogTimer = null;
}

function logGalleryRecoverySuppressed(reason: string, source: string) {
  const now = Date.now();
  if (!galleryRelayShouldLog(now - galleryBridgeLastRecoverySuppressedLogAt)) return;
  galleryBridgeLastRecoverySuppressedLogAt = now;
  appendBackendLifecycleLog('gallery', 'auto_recovery_suppressed', {
    reason,
    source,
    trackedPid: galleryBridgeProcess?.pid ?? null,
    failureCount: galleryBridgeWatchdogFailures,
    note: 'Gallery bridge auto recovery is disabled; use Neural Hub controls to stop or restart it manually.',
  });
}

function scheduleGalleryBridgeSelfHeal(reason: string, expectedPid = galleryBridgeProcess?.pid ?? null) {
  void galleryLifecycle.schedule(reason, expectedPid, galleryBridgeWatchdogFailures);
}

function startGalleryBridgeWatchdog() {
  clearGalleryBridgeWatchdog();
  if (!GALLERY_BRIDGE_AUTO_RECOVERY_ENABLED) {
    appendBackendLifecycleLog('gallery', 'watchdog_disabled', {
      note: 'Gallery bridge auto recovery is disabled; health checks will not restart the gallery bridge.',
    });
    return;
  }
  const timer = setInterval(async () => {
    const active = () => galleryBridgeWatchdogTimer === timer && galleryBridgeDesired && !isShuttingDown && !galleryLifecycle.recovering;
    if (bridgeWatch(active(), true) !== 'probe') return;
    const stamp = galleryBridgeStamp();
    const healthy = await isGalleryBridgeHealthy();
    const processRunning = isChildProcessAlive(stamp.owner);
    const decision = bridgeWatch(active(), galleryLifecycle.current(stamp), healthy, processRunning, galleryBridgeWatchdogFailures);
    if (decision === 'ignore') return;
    if (decision === 'clear') {
      galleryBridgeWatchdogFailures = 0;
      return;
    }

    galleryBridgeWatchdogFailures += 1;
    appendBackendLifecycleLog('gallery', 'health_check_failed', {
      trackedPid: galleryBridgeProcess?.pid ?? null,
      processRunning,
      failureCount: galleryBridgeWatchdogFailures,
      threshold: 3,
    });

    if (decision === 'recover') {
      scheduleGalleryBridgeSelfHeal(processRunning ? 'health_check_failed' : 'process_missing');
    }
  }, bridgeTime('watchdog'));
  galleryBridgeWatchdogTimer = timer;
  timer.unref?.();
}
const toolActionJobs = new Map<string, ToolActionJob>();
const toolOperations = createToolOperationAdmission(tool => readToolMaintenance(ROOT_DIR, tool));
function toolBusy(tool: string) {
  return { success: false, error: `${tool} is busy with another tool operation.`, busy: true, activeAction: toolOperations.get(tool) };
}


function isChildProcessAlive(proc: ChildProcess | null): boolean {
  if (!proc) return false;
  if (proc.exitCode !== null || proc.signalCode !== null) return false;
  const pid = proc.pid;
  if (!pid) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

type DurableBackend = 'comfyui' | 'gallery' | 'aitoolkit';

interface ProcessSnapshot {
  pid: number;
  name?: string;
  workingSetBytes?: number;
  privateBytes?: number;
  virtualBytes?: number;
  commandLine?: string;
}

function truncateLogText(value: unknown, maxLength = 4000): string {
  const text = String(value ?? '');
  return text.length > maxLength ? `${text.slice(0, maxLength)}... [truncated ${text.length - maxLength} chars]` : text;
}

function appendBackendLifecycleLog(backend: DurableBackend, event: string, details: Record<string, unknown> = {}) {
  if (!isBackendDiagnosticLoggingEnabled()) return;
  diagnosticWriter.json('backend-process-lifecycle', {
    timestamp: new Date().toISOString(),
    backend,
    event,
    ...details,
  });
}

function appendBackendRouteTimingLog(method: string, routePath: string, status: number, durationMs: number) {
  if (!isBackendDiagnosticLoggingEnabled()) return;
  if (!generationRules().traceRoute(status, durationMs)) return;
  diagnosticWriter.json('backend-route-timing', {
    timestamp: new Date().toISOString(),
    method,
    path: routePath,
    status,
    durationMs,
  });
}

function appendGalleryProgressiveListLog(details: Record<string, unknown>) {
  if (!isBackendDiagnosticLoggingEnabled()) return;
  diagnosticWriter.json('gallery-list-progressive', {
    timestamp: new Date().toISOString(),
    event: 'gallery_list_progressive',
    ...details,
  });
}

function appendBackendStreamLog(backend: DurableBackend, stream: 'stdout' | 'stderr' | 'lifecycle', message: string) {
  if (!isBackendDiagnosticLoggingEnabled()) return;
  const clean = truncateLogText(stripAnsi(message).trimEnd(), 12000);
  if (!clean) return;
  const line = `[${new Date().toISOString()}] [${stream}] ${clean}\n`;
  diagnosticWriter.enqueue(`${backend}-backend`, line);
}

const prompterTerminal = createTerminalLog(emitPowerPrompterTerminalLine, stripAnsi, truncateLogText);
const { allowComfy: shouldEmitComfyProcessLine, runtime: emitPowerPrompterRuntimeTerminalLog } = prompterTerminal;

function appendPowerPrompterQueueLog(event: string, details: Record<string, unknown> = {}) {
  if (!isBackendDiagnosticLoggingEnabled()) return;
  diagnosticWriter.json('powerprompter-queue', {
    timestamp: new Date().toISOString(),
    event,
    ...details,
  });
  prompterTerminal.queue(event, details);
}

function emitPowerPrompterTerminalLine(message: string) {
  const clean = stripAnsi(String(message || '').trim());
  if (!clean) return;
  console.log(`\x1b[35m[PowerPrompter]\x1b[0m ${clean}`);
}

async function tagPowerPrompterSavedOutputs(data: any) {
  const outputs: unknown[] = Array.isArray(data?.outputs) ? data.outputs : [];
  if (!outputs.length) return;
  try {
    const event = captureOutputTagEvent(data);
    const resolved: { file: GalleryFileInput; item: Record<string, unknown> }[] = [];
    // Resolve only through the host's allowed roots. Preserve order across
    // bounded asynchronous stat batches, including repeated file paths.
    for (let offset = 0; offset < outputs.length; offset += 8) {
      const page = await Promise.all(outputs.slice(offset, offset + 8).map(async output => {
        const item = output && typeof output === 'object' ? output as Record<string, unknown> : {};
        const match = await resolvePowerPrompterSavedOutputForGallery(item);
        return match && { file: match.file, item };
      }));
      for (const match of page) if (match) resolved.push(match);
    }
    if (!resolved.length) return;
    const plan = await planOutputTags(event, resolved, PP_MAX_QUEUE_SETS);
    for (const { folder, files } of plan.folders) {
      await galleryDb.indexFolderFiles(folder, files);
    }
    let taggedCount = 0;
    for (const { tags, paths } of plan.batches) {
      const uids = await galleryDb.resolveUidsForPaths(paths);
      if (!uids.length) continue;
      const tagged = await galleryDb.addTagsToFiles(uids, tags);
      taggedCount += tagged.size * tags.length;
    }
    prompterTerminal.tagged(plan.eventSetTag, taggedCount);
  } catch (error) {
    console.warn('[PowerPrompter] Failed to auto-tag saved outputs:', error);
  }
}

async function resolvePowerPrompterSavedOutputForGallery(output: Record<string, unknown>): Promise<{ file: GalleryFileInput } | null> {
  const explicitPath = String(output.fullpath || output.fullPath || output.path || '').trim();
  const filename = String(output.filename || output.name || '').trim();
  const subfolder = normalizeOutputPathInput(String(output.subfolder || '').trim());
  const candidate = explicitPath
    || (filename ? normalizeOutputPathInput(`${getDefaultOutputRootPath()}${subfolder ? `/${subfolder}` : ''}/${filename}`) : '');
  if (!candidate) return null;

  const resolved = resolvePath(candidate);
  if (!resolved || !isPathInsideAllowedRoots(resolved.fullPath)) return null;

  let stats: Awaited<ReturnType<typeof fs.stat>>;
  try {
    stats = await fs.stat(resolved.fullPath);
  } catch {
    return null;
  }
  if (!stats.isFile()) return null;

  const clientPath = normalizeOutputPathInput(toClientPath(resolved.fullPath));
  const folderPath = normalizeOutputPathInput(dirname(clientPath).replace(/\\/g, '/'));
  if (!clientPath || !folderPath || folderPath === '.') return null;

  return {
    file: {
      path: clientPath,
      folderPath,
      name: filename || basename(clientPath),
      type: inferGalleryMediaType(clientPath, output.type),
      size: Math.max(0, Number(stats.size || 0)),
      createdMs: Math.max(0, Math.floor(Number(stats.birthtimeMs || stats.ctimeMs || stats.mtimeMs || Date.now()))),
      modifiedMs: Math.max(0, Math.floor(Number(stats.mtimeMs || Date.now()))),
    },
  };
}

function appendPowerPrompterDiagnosticsLog(event: string, details: Record<string, unknown> = {}) {
  if (!isBackendDiagnosticLoggingEnabled()) return;
  diagnosticWriter.json('powerprompter-diagnostics', {
    timestamp: new Date().toISOString(),
    event,
    ...details,
  });
  prompterTerminal.diagnostic(event, details);
}

function uniquePositivePids(pids: Array<number | null | undefined>): number[] {
  return Array.from(new Set(
    pids
      .map((pid) => Number(pid))
      .filter((pid) => Number.isFinite(pid) && pid > 0)
  ));
}

function sleep(ms: number) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function isPortOpen(port: number, timeoutMs = 1000): Promise<boolean> {
  const normalizedPort = Math.floor(Number(port));
  if (!Number.isFinite(normalizedPort) || normalizedPort < 1 || normalizedPort > 65535) {
    return Promise.resolve(false);
  }

  return new Promise((resolveOpen) => {
    let settled = false;
    let socket: ReturnType<typeof createConnection> | null = null;
    const finish = (open: boolean) => {
      if (settled) return;
      settled = true;
      if (socket) {
        socket.removeAllListeners();
        socket.destroy();
      }
      resolveOpen(open);
    };

    try {
      socket = createConnection({ host: '127.0.0.1', port: normalizedPort });
      socket.setTimeout(Math.max(100, Math.floor(Number(timeoutMs) || 1000)));
      socket.once('connect', () => finish(true));
      socket.once('timeout', () => finish(false));
      socket.once('error', () => finish(false));
    } catch {
      finish(false);
    }
  });
}

async function getComfySignatureNeedles(): Promise<string[]> {
  const tool = await detectComfyUI();
  const needles = new Set<string>();

  const cwdRaw = String(tool.path || '').trim();
  if (cwdRaw) {
    const normalizedCwd = resolve(cwdRaw).replace(/\\/g, '/').toLowerCase();
    if (normalizedCwd) needles.add(`${normalizedCwd}/main.py`);
  }

  const mainArgRaw = String(tool.mainScript || '').trim();
  if (mainArgRaw) {
    const resolvedMain = isAbsolute(mainArgRaw)
      ? resolve(mainArgRaw)
      : resolve(cwdRaw || ROOT_DIR, mainArgRaw);
    const normalizedMain = resolvedMain.replace(/\\/g, '/').toLowerCase();
    if (normalizedMain) needles.add(normalizedMain);
  }

  return Array.from(needles).filter((entry) => entry.length > 0);
}

async function listWindowsPidsByCommandNeedles(needles: string[]): Promise<number[]> {
  if (needles.length === 0) return [];
  const quotedNeedles = needles
    .map((entry) => `'${entry.replace(/'/g, "''")}'`)
    .join(', ');
  const script = `
$needles = @(${quotedNeedles})
$matches = @()
Get-CimInstance Win32_Process -ErrorAction SilentlyContinue | ForEach-Object {
  $candidatePid = [int]$_.ProcessId
  if ($candidatePid -le 0 -or $candidatePid -eq $PID) { return }
  $cmd = [string]$_.CommandLine
  if ([string]::IsNullOrWhiteSpace($cmd)) { return }
  $scan = $cmd.ToLowerInvariant().Replace('\\','/')
  $matched = $false
  foreach ($needle in $needles) {
    if ($needle -and $scan.Contains($needle)) { $matched = $true; break }
  }
  if ($matched) { $matches += $candidatePid }
}
$matches | Sort-Object -Unique | ForEach-Object { Write-Output $_ }
`;
  return positivePids(await probeOutput('powershell', ['-NoProfile', '-NonInteractive', '-Command', script], 3000));
}

async function listPosixPidsByCommandNeedles(needles: string[]): Promise<number[]> {
  if (needles.length === 0) return [];
  const output = await probeOutput('ps', ['-eo', 'pid=,args=']);
  if (!output?.trim()) return [];
  const matches = new Set<number>();
  for (const rawLine of output.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const firstSpace = line.indexOf(' ');
    if (firstSpace <= 0) continue;
    const pid = Number(line.slice(0, firstSpace).trim());
    if (!Number.isFinite(pid) || pid <= 0) continue;
    const cmd = line.slice(firstSpace + 1).toLowerCase().replace(/\\/g, '/');
    if (needles.some((needle) => cmd.includes(needle))) {
      matches.add(pid);
    }
  }
  return Array.from(matches);
}

async function listComfyPidsBySignature(): Promise<number[]> {
  const needles = await getComfySignatureNeedles();
  return IS_WINDOWS ? listWindowsPidsByCommandNeedles(needles) : listPosixPidsByCommandNeedles(needles);
}

async function listPidsByPort(port: number): Promise<number[]> {
  if (!Number.isInteger(port) || port < 1 || port > 65535) return [];
  if (!IS_WINDOWS) return positivePids(await probeOutput('lsof', ['-nP', `-iTCP:${port}`, '-sTCP:LISTEN', '-t']));
  const script = `Get-NetTCPConnection -LocalPort ${port} -State Listen -ErrorAction SilentlyContinue |
    Select-Object -ExpandProperty OwningProcess -Unique`;
  return positivePids(await probeOutput('powershell', ['-NoProfile', '-NonInteractive', '-Command', script]));
}

async function getProcessParentMap(): Promise<Map<number, number>> {
  const parents = new Map<number, number>();
  if (IS_WINDOWS) {
    const output = await probeOutput('powershell', [
      '-NoProfile', '-NonInteractive', '-Command',
      'Get-CimInstance Win32_Process | Select-Object ProcessId, ParentProcessId | ConvertTo-Json -Compress',
    ]);
    for (const row of parsePowerShellJsonArray<{ ProcessId: number; ParentProcessId: number }>(output || '')) {
      if (Number.isInteger(row.ProcessId) && Number.isInteger(row.ParentProcessId)) {
        parents.set(row.ProcessId, row.ParentProcessId);
      }
    }
  } else {
    const output = await probeOutput('ps', ['-e', '-o', 'pid=,ppid=']);
    for (const line of (output || '').split(/\r?\n/)) {
      const match = line.trim().match(/^(\d+)\s+(\d+)$/);
      if (match) parents.set(Number(match[1]), Number(match[2]));
    }
  }
  return parents;
}

function isAIToolkitListenerOwned(port: number): Promise<boolean> {
  return ownedToolkitListener(port, {
    tracked: () => aitoolkitProcess, launchedPort: () => aitoolkitLaunchedPort, live: isChildProcessAlive,
    listeners: listPidsByPort, parents: getProcessParentMap, family: trackedToolFamily,
  });
}

type BackendProcessOwnershipKind = 'owned' | 'external-compatible' | 'unknown-port' | 'stopped';

interface ComfyProcessOwnershipSnapshot {
  port: number;
  trackedPid: number | null;
  trackedAlive: boolean;
  signaturePids: number[];
  portPids: number[];
  ownedPids: number[];
  externalPids: number[];
  unknownPortPids: number[];
  portOpen: boolean;
  kind: BackendProcessOwnershipKind;
}

const comfyOwnership = new ToolOwnershipCache(
  () => getComfyProxyTarget().port, () => comfyProcess, isChildProcessAlive, sampleComfyOwnership,
);
function getComfyProcessOwnershipSnapshot(options: { force?: boolean } = {}): Promise<ComfyProcessOwnershipSnapshot> {
  return comfyOwnership.read(options.force);
}

async function sampleComfyOwnership(port: number, tracked: ChildProcess | null): Promise<ComfyProcessOwnershipSnapshot> {
  const trackedPid = tracked?.pid ?? null;
  const trackedAlive = isChildProcessAlive(tracked);
  const [signatures, listeners] = await Promise.all([listComfyPidsBySignature(), listPidsByPort(port)]);
  const signaturePids = signatures.filter(pid => pid !== process.pid);
  const portPids = listeners.filter(pid => pid !== process.pid);
  const parents = trackedAlive && signaturePids.some(pid => pid !== trackedPid)
    ? await getProcessParentMap() : new Map<number, number>();
  const ownedPids = await trackedToolFamily(trackedPid, trackedAlive, signaturePids, parents);
  const status = await classifyToolOwnership(trackedAlive, signaturePids, portPids, ownedPids);
  return { port, trackedPid, trackedAlive, signaturePids, portPids, ownedPids, ...status };
}

function parsePowerShellJsonArray<T>(stdout: string): T[] {
  const trimmed = stdout.trim();
  if (!trimmed) return [];
  try {
    const parsed = JSON.parse(trimmed);
    return Array.isArray(parsed) ? parsed : [parsed];
  } catch {
    return [];
  }
}

async function getWindowsProcessSnapshots(pids: number[]): Promise<ProcessSnapshot[]> {
  const uniquePids = uniquePositivePids(pids);
  if (uniquePids.length === 0) return [];
  const quotedPids = uniquePids.join(', ');
  const script = `
$targetPids = @(${quotedPids})
Get-CimInstance Win32_Process -ErrorAction SilentlyContinue | Where-Object {
  $targetPids -contains [int]$_.ProcessId
} | ForEach-Object {
  [pscustomobject]@{
    pid = [int]$_.ProcessId
    name = [string]$_.Name
    workingSetBytes = [int64]$_.WorkingSetSize
    privateBytes = [int64]$_.PrivatePageCount
    virtualBytes = [int64]$_.VirtualSize
    commandLine = [string]$_.CommandLine
  }
} | ConvertTo-Json -Compress
`;
  const result = await probeOutput('powershell', ['-NoProfile', '-NonInteractive', '-Command', script], 1500);
  return parsePowerShellJsonArray<ProcessSnapshot>(result || '');
}

async function getPosixProcessSnapshots(pids: number[]): Promise<ProcessSnapshot[]> {
  const uniquePids = uniquePositivePids(pids);
  if (uniquePids.length === 0) return [];
  const result = await probeOutput('ps', ['-o', 'pid=,rss=,vsz=,comm=,args=', '-p', uniquePids.join(',')]);
  return (result || '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line): ProcessSnapshot | null => {
      const match = line.match(/^(\d+)\s+(\d+)\s+(\d+)\s+(\S+)\s*(.*)$/);
      if (!match) return null;
      return {
        pid: Number(match[1]),
        workingSetBytes: Number(match[2]) * 1024,
        virtualBytes: Number(match[3]) * 1024,
        name: match[4],
        commandLine: match[5] || undefined,
      };
    })
    .filter((entry): entry is ProcessSnapshot => Boolean(entry));
}

async function getProcessSnapshots(pids: number[]): Promise<ProcessSnapshot[]> {
  const snapshots = await (IS_WINDOWS ? getWindowsProcessSnapshots(pids) : getPosixProcessSnapshots(pids));
  return snapshots.map((entry) => ({
    ...entry,
    commandLine: entry.commandLine ? truncateLogText(entry.commandLine, 1000) : entry.commandLine,
  }));
}

function logBackendProcessSnapshot(
  backend: DurableBackend,
  reason: string,
  pids: Array<number | null | undefined>,
  extraDetails: Record<string, unknown> = {}
) {
  const uniquePids = uniquePositivePids(pids);
  if (!isBackendDiagnosticLoggingEnabled()) return;
  void getProcessSnapshots(uniquePids).then(processes => {
    if (!isBackendDiagnosticLoggingEnabled()) return;
    appendBackendLifecycleLog(backend, 'process_snapshot', {
      reason, pids: uniquePids, processes, ...extraDetails,
    });
  }).catch(() => { /* An unavailable diagnostic must not interrupt the tool. */ });
}

function clearComfyProcessTelemetry() {
  if (!comfyProcessTelemetryTimer) return;
  clearInterval(comfyProcessTelemetryTimer);
  comfyProcessTelemetryTimer = null;
}

function clearGalleryProcessTelemetry() {
  if (!galleryProcessTelemetryTimer) return;
  clearInterval(galleryProcessTelemetryTimer);
  galleryProcessTelemetryTimer = null;
}

function startComfyProcessTelemetry() {
  clearComfyProcessTelemetry();
  const capture = async (reason: string) => {
    if (!comfyProcess || !isBackendDiagnosticLoggingEnabled()) return;
    const tracked = comfyProcess;
    const pids = uniquePositivePids([tracked.pid, ...await listComfyPidsBySignature()]);
    if (tracked !== comfyProcess) return;
    if (pids.length === 0) return;
    logBackendProcessSnapshot('comfyui', reason, pids, {
      trackedPid: comfyProcess?.pid ?? null,
      uptimeMs: comfyStartTime ? Date.now() - comfyStartTime : null,
    });
  };
  const postStartTimer = setTimeout(() => capture('post_start'), 2500);
  (postStartTimer as any).unref?.();
  if (!isBackendDiagnosticLoggingEnabled()) return;
  comfyProcessTelemetryTimer = setInterval(() => capture('interval'), 60000);
  (comfyProcessTelemetryTimer as any).unref?.();
}

function startGalleryProcessTelemetry() {
  clearGalleryProcessTelemetry();
  if (!isBackendDiagnosticLoggingEnabled()) return;
  const tracked = galleryBridgeProcess;
  const capture = (reason: string) => {
    if (!galleryBridgeProcess?.pid || tracked !== galleryBridgeProcess) return;
    logBackendProcessSnapshot('gallery', reason, [galleryBridgeProcess.pid], {
      trackedPid: galleryBridgeProcess.pid,
      uptimeMs: galleryBridgeStartTime ? Date.now() - galleryBridgeStartTime : null,
    });
  };
  const postStartTimer = setTimeout(() => capture('post_start'), 2500);
  (postStartTimer as any).unref?.();
  galleryProcessTelemetryTimer = setInterval(() => capture('interval'), 60000);
  (galleryProcessTelemetryTimer as any).unref?.();
}

function invalidateComfyLaunchCapabilityCache() {
  comfyLaunchCapabilityCache = null;
  comfySageAvailabilityCache = null;
}

function stripAnsi(text: string): string {
  return text.replace(/\x1B\[[0-?]*[ -/]*[@-~]/g, '');
}

function createToolAction(action: string, args: string[], tool?: 'comfyui' | 'aitoolkit', claim?: ToolOperationClaim) {
  return runToolJob(toolActionJobs, action, tool, claim, {
    spawn: () => spawn(process.execPath || 'bun', ['setup-tools.ts', ...args], {
      cwd: SOURCE_DIR,
      env: { ...process.env, UMBRA_ROOT: ROOT_DIR },
      stdio: ['ignore', 'pipe', 'pipe']
    }),
    broadcast: broadcastToClients,
    useSage() {
      void updateInternalPreferences({ 'comfyui.attentionBackend': 'sage' }).catch(error => {
        console.warn('[ComfyUI] Failed to set Sage attention as default after install:', error);
      });
    },
    invalidate() {
      toolVersions.invalidate();
      if (tool === 'comfyui') {
        invalidateComfyLaunchCapabilityCache();
        if (!isChildProcessAlive(comfyProcess)) {
          comfyProcess = null;
          comfyStartTime = null;
        }
      } else if (tool === 'aitoolkit') {
        aitoolkitNodeCapabilityCache = null;
        aitoolkitNodeCheck = null;
        if (!isChildProcessAlive(aitoolkitProcess)) {
          aitoolkitProcess = null;
          aitoolkitLaunchedPort = null;
          aitoolkitStartTime = null;
        }
      }
    },
  });
}

function controlBackend(operation: 'start' | 'stop' | 'stopAll', req: Request, path: string,
  server: { timeout(req: Request, seconds: number): unknown }) {
  return toolBackend(operation, path, req, {
    extendTimeout: () => server.timeout(req, 0), // Cold imports may exceed the normal HTTP idle timeout.
    allowGallery: () => { galleryBridgeAutoStartSuppressed = false; },
    startComfy: startComfyUI, startToolkit: startAIToolkit, startGallery: startGalleryBridge,
    stopComfy: stopComfyUI, stopToolkit: stopAIToolkit, stopGallery: stopGalleryBridge,
    log: appendPowerPrompterQueueLog,
    print: line => console.log(line),
  }, json);
}

// ============================================
// TOOL AUTO-DETECTION
// ============================================

function getAppSettings(): Record<string, unknown> {
  return settingsManager.getAppSettings();
}

function getAppSettingString(key: string, fallback = ''): string {
  const value = getAppSettings()[key];
  if (typeof value !== 'string') return fallback;
  return value.trim();
}

function isBackendDiagnosticLoggingEnabled(): boolean {
  if (process.env.UMBRA_DIAGNOSTICS === '1' || process.env.UMBRA_DIAGNOSTICS === 'true') return true;
  return getAppSettings()['advanced.diagnosticLogging'] === true;
}

function resolveConfiguredPath(input: string): string {
  if (!input) return '';
  if (input.startsWith('~')) {
    const home = process.env.HOME || process.env.USERPROFILE || '';
    return home ? join(home, input.slice(1)) : input;
  }
  if (isAbsolute(input)) return input;
  return resolve(ROOT_DIR, input);
}

const { detectComfyUI, detectAIToolkit, detectAllTools, applyComfySecurityLevelSetting } = createToolDiscovery({
  tools: TOOLS_DIR, windows: IS_WINDOWS,
  configured: name => resolveConfiguredPath(getAppSettingString(name + '.path')),
  securityLevel: () => getAppSettings()['comfyui.securityLevel'],
});

function parseHostPortFromUrl(urlValue: string, fallbackHost: string, fallbackPort: number): { host: string; port: number } {
  const trimmed = String(urlValue || '').trim();
  if (!trimmed) return { host: fallbackHost, port: fallbackPort };

  try {
    const withProtocol = trimmed.includes('://') ? trimmed : `http://${trimmed}`;
    const parsed = new URL(withProtocol);
    const host = parsed.hostname || fallbackHost;
    const parsedPort = Number(parsed.port);
    const port = Number.isFinite(parsedPort) && parsedPort > 0 ? parsedPort : fallbackPort;
    return { host, port };
  } catch {
    return { host: fallbackHost, port: fallbackPort };
  }
}

async function getAIToolkitNodeCapability(launch = false): Promise<HostNodeRuntime> {
  const cached = aitoolkitNodeCapabilityCache;
  if (cached && reuseCapability('node', cached.available, launch, Date.now() - cached.checkedAt)) {
    return cached;
  }
  if (aitoolkitNodeCheck) return aitoolkitNodeCheck;
  const task = resolveHostNodeRuntimeAsync();
  aitoolkitNodeCheck = task;
  try {
    const capability = await task;
    if (aitoolkitNodeCheck === task) aitoolkitNodeCapabilityCache = { ...capability, checkedAt: Date.now() };
    return capability;
  } finally {
    if (aitoolkitNodeCheck === task) aitoolkitNodeCheck = null;
  }
}

const datasetCaptionProgress = createCaptionJobs();

async function runCommandCapture(command: string, args: string[], cwd: string, onStdout?: (chunk: string) => void): Promise<{
  code: number | null;
  stdout: string;
  stderr: string;
  error?: string;
}> {
  return new Promise((resolve) => {
    let stdout = '';
    let stderr = '';
    let settled = false;

    try {
      const proc = spawn(command, args, {
        cwd,
        env: { ...process.env },
        stdio: ['ignore', 'pipe', 'pipe'],
      });

      proc.stdout?.setEncoding('utf8');
      proc.stderr?.setEncoding('utf8');
      proc.stdout?.on('data', (chunk) => {
        stdout += String(chunk ?? '');
        onStdout?.(String(chunk ?? ''));
      });
      proc.stderr?.on('data', (chunk) => {
        stderr += String(chunk ?? '');
      });

      proc.on('error', (err: any) => {
        if (settled) return;
        settled = true;
        resolve({
          code: null,
          stdout,
          stderr,
          error: err?.message || 'Spawn failed',
        });
      });

      proc.on('close', (code) => {
        if (settled) return;
        settled = true;
        resolve({ code, stdout, stderr });
      });
    } catch (error: any) {
      resolve({
        code: null,
        stdout,
        stderr,
        error: error?.message || 'Spawn failed',
      });
    }
  });
}

const captionRuntime = createCaptionRuntime({
  root: ROOT_DIR, source: SOURCE_DIR, user: USER_DIR, tools: TOOLS_DIR, windows: IS_WINDOWS,
  configured: () => process.env.UMBRA_PYTHON || '',
  waifuRoot: () => process.env.UMBRA_WAIFU_MODEL_ROOT || '',
  captionRoot: () => process.env.UMBRA_CAPTION_MODEL_ROOT || '',
  which: command => !!Bun.which(command),
  capture: runCommandCapture,
}, { has: taggerModelAllowed });
const datasetAutoTagRoutes = createDatasetAutoTagRoutes({
  root: ROOT_DIR, json, readJsonObject, resolveDatasetPathSafe, resolveDatasetConceptPathSafe,
  pathAccessible, describe: datasetImageStemCollisionMessage, progress: datasetCaptionProgress,
  tag: captionRuntime.runTaggerBatch, natural: runNaturalCaptioner,
  python: captionRuntime.getPythonCommandCandidates, notify: broadcastToClients,
  catalog: async () => {
    if (ppCatalog.index.length === 0) await indexPowerPrompterCSVs();
    return ppCatalog.index;
  },
});
const handleMetadataCaption = createMetadataCaptionHandler({
  user: USER_DIR, root: ROOT_DIR, resolvePath, isAbsolutePathInput, json,
  caption: runNaturalCaptioner, tag: runWaifuTagger,
});

async function runWaifuTagger(options: WaifuTaggerRunOptions): Promise<any> {
  const startedAt = Date.now();
  const image = basename(options.imagePath);
  console.log(`[WaifuTagger] Started image="${image}" model="${options.modelRepo}"`);
  try {
    const parsed = await captionRuntime.tag(options);
    const count = Array.isArray(parsed?.tags) ? parsed.tags.length
      : Array.isArray(parsed?.generalTags) ? parsed.generalTags.length : Number(parsed?.tagCount || 0);
    console.log(`[WaifuTagger] Completed image="${image}" tags=${Number.isFinite(count) ? count : 0} ms=${Date.now() - startedAt}`);
    return parsed;
  } catch (error: any) {
    if (error?.message?.startsWith('Waifu tagger failed.')) console.error(`[WaifuTagger] Failed image="${image}" ms=${Date.now() - startedAt}`);
    throw error;
  }
}

async function runNaturalCaptioner(options: NaturalCaptionRunOptions): Promise<any> {
  const startedAt = Date.now();
  const count = options.imagePaths.length;
  try {
    const parsed = await captionRuntime.caption(options);
    console.log(`[NaturalCaption] Completed images=${count} model="${options.modelRepo}" device=${parsed.device || options.device} ms=${Date.now() - startedAt}`);
    return parsed;
  } catch (error: any) {
    if (error?.message?.startsWith('Natural captioner failed.')) console.error(`[NaturalCaption] Failed images=${count} ms=${Date.now() - startedAt}`);
    throw error;
  }
}

function getComfyLaunchReady(comfy: DetectedTool): boolean {
  const active = toolOperations.get('comfyui');
  // Discovery verifies these files asynchronously. Installed runtimes do
  // not depend on installer history or dependency-cache hashes.
  return launchReady(!!active && active.action !== 'launch', !!officialComfySession,
    isManagedComfyTarget(getComfyProxyTarget()), comfy);
}

async function probeLocalTool<T>(
  action: 'comfy' | 'sage' | 'git' | 'gpu' | 'torch',
  toolPath = '',
  comfy?: DetectedTool,
): Promise<T | null> {
  // Only server-discovered installations reach this helper. Blood fixes
  // each executable, argument list, output ceiling and time budget.
  const absolute = toolPath ? resolve(toolPath) : '';
  const directory = IS_WINDOWS ? absolute.replaceAll('\\', '/') : absolute;
  const environment = comfy?.pythonPath ? basename(dirname(dirname(comfy.pythonPath))) : 'venv';
  const nested = Boolean(comfy?.mainScript && resolve(comfy.mainScript) === join(absolute, 'source', 'main.py'));
  try {
    return await runBlood<T | null>('tool-probe', { action, directory, environment, nested },
      { lane: action, timeoutMs: 15_000 });
  } catch { return null; }
}

async function resolveComfyLaunchCapability(comfy: DetectedTool): Promise<ComfyLaunchCapability | null> {
  if (!comfy.detected || !comfy.pythonPath || !comfy.mainScript || !comfy.path) return null;
  const key = comfy.pythonPath + '|' + comfy.mainScript;
  if (comfyLaunchCapabilityCache?.key === key) return comfyLaunchCapabilityCache;
  const flags = await probeLocalTool<Omit<ComfyLaunchCapability, 'key' | 'checkedAt'>>('comfy', comfy.path, comfy);
  const resolved: ComfyLaunchCapability = {
    key, checkedAt: Date.now(),
    supportsCorsHeader: flags?.supportsCorsHeader ?? true,
    supportsDisableAutoLaunch: flags?.supportsDisableAutoLaunch ?? true,
    supportsPreviewMethod: flags?.supportsPreviewMethod ?? true,
  };
  comfyLaunchCapabilityCache = resolved;
  if (!resolved.supportsCorsHeader) console.warn('[ComfyUI] Launching without --enable-cors-header.');
  if (!resolved.supportsDisableAutoLaunch) console.warn('[ComfyUI] Launching without --disable-auto-launch.');
  if (!resolved.supportsPreviewMethod) console.warn('[ComfyUI] Canvas sampling previews are unavailable.');
  return resolved;
}

async function isComfySageAttentionAvailable(comfy: DetectedTool): Promise<boolean> {
  if (!comfy.detected || !comfy.pythonPath || !comfy.path) return false;
  const key = comfy.pythonPath + '|' + comfy.path;
  if (comfySageAvailabilityCache?.key === key
    && reuseCapability('sage', comfySageAvailabilityCache.available, true, Date.now() - comfySageAvailabilityCache.checkedAt)) {
    return comfySageAvailabilityCache.available;
  }
  const available = await probeLocalTool<boolean>('sage', comfy.path, comfy) === true;
  comfySageAvailabilityCache = { key, available, checkedAt: Date.now() };
  return available;
}

// ============================================
// UPDATE CHECKING SYSTEM
// ============================================

const versionTransport = toolVersionTransport(
  (url, init) => fetch(url, init),
  error => console.log('[UpdateCheck] Failed to fetch PyTorch versions:', error),
);
const toolVersions = createToolUpdates({
  now: () => Date.now(),
  skip: () => process.env.UMBRA_SKIP_UPDATE_CHECK === '1',
  detect: detectAllTools,
  comfy: detectComfyUI,
  accessible: pathAccessible,
  blackwell: () => probeLocalTool<boolean>('gpu'),
  local: (probe, path) => probeLocalTool<string>(probe, path),
  wheels: versionTransport.wheels,
  latest: versionTransport.latest,
  log: line => console.log(line),
});

const comfyVersionRoot = resolve(join(ROOT_DIR, 'Tools', 'ComfyUI'));
const runCatalogGit = catalogGitReader(ROOT_DIR);
const comfyVersions = {
  portableRoot: comfyVersionRoot,
  async catalog(limit: number) {
    const comfy = await detectComfyUI();
    const path = comfy.path ? resolve(comfy.path) : comfyVersionRoot;
    const local = await fs.access(join(path, '.git')).then(() => true, () => false);
    return loadToolVersions({ ...comfyVersionSource, portablePath: comfyVersionRoot },
      path, local, limit, runCatalogGit, versionTransport.commits);
  },
  claim: toolOperations.claim,
  busy: toolBusy,
  status: getBackendStatusAsync,
  invalidate: toolVersions.invalidate,
  launch: createToolAction,
};

type GitCommandResult = {
  ok: boolean;
  code: number;
  stdout: string;
  stderr: string;
};

async function runGitCommand(args: string[], cwd = ROOT_DIR): Promise<GitCommandResult> {
  try {
    const proc = Bun.spawn(['git', '-C', cwd, ...args], {
      stdout: 'pipe',
      stderr: 'pipe',
      env: process.env,
    });
    const [code, stdout, stderr] = await Promise.all([
      proc.exited,
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
    ]);
    return {
      ok: code === 0,
      code,
      stdout: stdout.trim(),
      stderr: stderr.trim(),
    };
  } catch (error: any) {
    return {
      ok: false,
      code: -1,
      stdout: '',
      stderr: error?.message || 'Failed to run git command',
    };
  }
}

async function isGitInstalled(): Promise<boolean> {
  try {
    const proc = Bun.spawn(['git', '--version'], { stdout: 'ignore', stderr: 'ignore', env: process.env });
    const code = await proc.exited;
    return code === 0;
  } catch {
    return false;
  }
}

const APP_UPDATE_PROTECTED_PATHS = Object.freeze([
  'User/',
  'Tools/',
]);

const DEFAULT_RELEASE_FEED_URL = String(process.env.UMBRA_RELEASE_FEED_URL || '').trim();

let cachedAppVersion: string | null = null;

function getCurrentAppVersion(): string {
  if (cachedAppVersion) return cachedAppVersion;
  cachedAppVersion = readUmbraAppVersion(ROOT_DIR, SOURCE_DIR);
  return cachedAppVersion;
}

const appUpdateService = new AppUpdateService(ROOT_DIR, getCurrentAppVersion());
const STANDALONE_UPDATER_PORT = clampPort(process.env.UMBRA_UPDATER_PORT || 8214, 8214);
const setupLaunch = createSetupLaunchService({
  root: ROOT_DIR, source: SOURCE_DIR, appPort: PORT, appHost: HOST,
  updaterPort: STANDALONE_UPDATER_PORT, development: IS_UMBRA_DEV_MODE,
  maintenance: () => !!(readToolMaintenance(ROOT_DIR, 'comfyui') || readToolMaintenance(ROOT_DIR, 'aitoolkit')),
});

function getEffectiveReleaseFeedUrl(configuredFeedUrl: string, channel: ReleaseChannel): string {
  const candidate = (configuredFeedUrl || DEFAULT_RELEASE_FEED_URL || '').trim();
  if (!candidate) return '';
  return candidate.replace(/\{channel\}/gi, channel);
}

async function fetchReleaseManifest(channel: ReleaseChannel, configuredFeedUrl: string) {
  const feedUrl = getEffectiveReleaseFeedUrl(configuredFeedUrl, channel);
  if (!feedUrl) {
    return {
      ok: false as const,
      feedUrl: '',
      error: 'Release feed URL is not configured.',
    };
  }

  let response: Response;
  try {
    response = await fetch(feedUrl, {
      signal: AbortSignal.timeout(releaseCheckTimeout),
      headers: {
        Accept: 'application/json',
        'Cache-Control': 'no-cache',
      },
    });
  } catch (error: any) {
    return {
      ok: false as const,
      feedUrl,
      error: error?.message || 'Failed to contact release feed.',
    };
  }

  if (!response.ok) {
    let detail = '';
    try {
      detail = (await response.text()).slice(0, 200).trim();
    } catch {
      detail = '';
    }
    return {
      ok: false as const,
      feedUrl,
      error: detail
        ? `Release feed returned ${response.status}: ${detail}`
        : `Release feed returned ${response.status}.`,
    };
  }

  try {
    const payload = await response.json();
    const manifest = normalizeReleaseManifest(payload, feedUrl, channel);
    return {
      ok: true as const,
      feedUrl,
      manifest,
    };
  } catch (error: any) {
    return {
      ok: false as const,
      feedUrl,
      error: error?.message || 'Release feed JSON is invalid.',
    };
  }
}

async function getLatestReleaseStagingInfo() {
  const stagingRoot = join(USER_DIR, 'Config', 'UpdateStaging');
  try {
    const entries = await fs.readdir(stagingRoot, { withFileTypes: true });
    return await latestReleaseStage(stagingRoot, entries, async path => {
      const entry = await fs.lstat(path);
      return entry.isDirectory() ? entry.mtimeMs : NaN;
    });
  } catch {
    return null;
  }
}

function getAppUpdateProtectionSummary() {
  const appSettings = settingsManager.getAppSettings() as Record<string, unknown>;
  const configuredMode = appSettings['appUpdate.mode'] === 'release' ? 'release' : 'source';
  const configuredChannel: ReleaseChannel = appSettings['appUpdate.releaseChannel'] === 'beta' ? 'beta' : 'stable';
  const configuredFeedUrl = typeof appSettings['appUpdate.feedUrl'] === 'string'
    ? String(appSettings['appUpdate.feedUrl'] || '').trim()
    : '';
  return {
    updateStrategy: configuredMode === 'release' ? 'release-channel' : 'git-pull-source',
    updaterMode: configuredMode,
    releaseChannel: configuredChannel,
    releaseFeedUrl: configuredFeedUrl,
    releaseUpdaterImplemented: false,
    preservesUserData: true,
    preservesInstalledTools: true,
    protectedPaths: [...APP_UPDATE_PROTECTED_PATHS],
  };
}

async function createAppUpdateSafetyBackup(status?: Record<string, unknown>) {
  const backupDir = join(USER_DIR, 'Config', 'UpdateBackups');
  await fs.mkdir(backupDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const backupPath = join(backupDir, `app-update-${stamp}.json`);
  const payload = {
    createdAt: new Date().toISOString(),
    rootDir: ROOT_DIR,
    protection: getAppUpdateProtectionSummary(),
    gitStatus: status || null,
    settingsBundle: await loadUserSettingsBundleSnapshot(),
  };
  await fs.writeFile(backupPath, JSON.stringify(payload, null, 2), { encoding: 'utf-8', flag: 'wx' });
  return backupPath;
}

async function getAppUpdateSnapshot(refresh: boolean) {
  const protection = getAppUpdateProtectionSummary();
  if (protection.updaterMode === 'release') {
    const current = getCurrentAppVersion();
    const feed = await fetchReleaseManifest(protection.releaseChannel, protection.releaseFeedUrl);
    return releaseSnapshot(protection, current, feed, await getLatestReleaseStagingInfo(), await isGitInstalled());
  }
  const facts = await probeReleaseGit(refresh, { installed: isGitInstalled, run: runGitCommand });
  return { status: { ...protection, currentVersion: getCurrentAppVersion(), ...facts } };
}

const runAppUpdate = createAppUpdateRunner({
  json, source: getAppUpdateProtectionSummary, snapshot: getAppUpdateSnapshot, backup: createAppUpdateSafetyBackup,
  stage: (manifest, status) => stageReleasePackage(
    join(USER_DIR, 'Config', 'UpdateStaging'), manifest, getAppUpdateProtectionSummary(), status,
  ),
  pull: () => runGitCommand(['pull', '--ff-only']),
});

// Allow isolated, offline integration runs to skip remote version lookups.
if (process.env.UMBRA_SKIP_UPDATE_CHECK !== '1') {
  setTimeout(() => {
    if (!isShuttingDown) void toolVersions.updates(false, false).catch(console.error);
  }, 5000);
}


// Polling an endpoint requires no installation scan, interpreter probe or launch plan.
function getAIToolkitTarget() {
  const aitoolkitUrlSetting = getAppSettingString('aitoolkit.url', 'http://127.0.0.1:8675');
  const aitoolkitTarget = parseHostPortFromUrl(aitoolkitUrlSetting, '127.0.0.1', 8675);
  let aitoolkitUrl = `http://${aitoolkitTarget.host}:${aitoolkitTarget.port}/`;
  try {
    aitoolkitUrl = new URL(aitoolkitUrlSetting || aitoolkitUrl).toString();
  } catch {
    // Use the normalized fallback URL above.
  }

  return { ...aitoolkitTarget, url: aitoolkitUrl };
}

async function probeConfiguredAIToolkit(config: ReturnType<typeof getAIToolkitTarget>, signal?: AbortSignal): Promise<boolean> {
  if (await probeAIToolkit(config.url, fetch, 1200, undefined, signal)) return true;
  const token = String(process.env.AI_TOOLKIT_AUTH || '');
  // The auth token belongs to the Umbra-managed process. A compatible server
  // already occupying the configured port must never receive it.
  const local = isLoopbackHostname(config.host);
  const owned = !signal?.aborted && token && local && await isAIToolkitListenerOwned(config.port);
  const flags = +!!signal?.aborted | (+!!token << 1) | (+local << 2) | (+!!owned << 3);
  if (!generationRules().toolProbe(0, flags, 0) || config.url !== getAIToolkitTarget().url) return false;
  return probeAIToolkit(config.url, fetch, 1200, token, signal);
}

let comfyStopRequested = false;
let comfyStartupTransportError: string | null = null;
const comfyLifecycle = toolLifecycle(() => toolBusy('comfyui'));
const toolkitLifecycle = toolLifecycle(() => toolBusy('aitoolkit'));
const comfyStartup = createComfyStartup(() => comfyLifecycle.start(startComfyUIProcess));
const startComfyUI = () => comfyStartup.start();

async function startComfyUIProcess(current: () => boolean) {
  if (comfyPythonUpgradePending(ROOT_DIR)) return { success: false, error: 'ComfyUI Python upgrade was interrupted. Run Update Python 3.13 in Umbra Setup to recover the previous environment before launching.' };
  const claim = toolOperations.claim('comfyui', 'launch');
  if (!claim) return toolBusy('comfyui');
  try {
    let expected = comfyProcess;
    let endpoint!: ReturnType<typeof getComfyProxyTarget>;
    let selected!: DetectedTool, attention!: string, vram: unknown;
    let capability: ComfyLaunchCapability | null, sage!: boolean;
    let config!: ComfyChildConfig, ownership!: ComfyProcessOwnershipSnapshot, unresolved!: boolean;
    return await startTool({
      toolkit: false, current, shutdown: () => isShuttingDown, same: () => comfyProcess === expected,
      owner: () => ({
        official: !!officialComfySession, alive: !officialComfySession && isChildProcessAlive(expected), handle: !!expected,
      }),
      async session() {
        const target = await getOfficialComfyExecutionTarget();
        return { success: true, message: 'Using the explicit existing-runtime test session; lifecycle control is disabled.', running: true,
          ownership: 'external-compatible', pid: target.pid, port: new URL(target.baseUrl).port };
      },
      tracked: () => waitForComfyStartup({
        probe: () => probeConfiguredComfyUI(),
        active: () => toolActive(current(), comfyProcess === expected, isChildProcessAlive(expected), comfyStopRequested),
        failure: () => comfyStartupTransportError,
      }),
      clear() {
        console.warn('\x1b[36m[ComfyUI]\x1b[0m Clearing stale tracked process handle before relaunch.');
        clearComfyProcessTelemetry();
        expected = comfyProcess = null;
        comfyStartTime = null;
      },
      target: () => isManagedComfyTarget(endpoint = getComfyProxyTarget()),
      port: () => endpoint.port, probe: () => probeConfiguredComfyUI(),
      async detect() {
        selected = await detectComfyUI();
        return { installed: getComfyLaunchReady(selected), path: !!selected.pythonPath, entry: !!selected.mainScript };
      },
      async prepare() {
        attention = normalizeComfyAttentionBackend(getAppSettings()['comfyui.attentionBackend']);
        vram = getAppSettings()['comfyui.vramMode'];
        [capability, sage] = await Promise.all([
          resolveComfyLaunchCapability(selected),
          attention === 'default' ? isComfySageAttentionAvailable(selected) : false,
        ]);
        return 'launch';
      },
      async inventory() {
        const host = endpoint.host.replace(/^\[|\]$/g, '');
        const flags = await comfyLaunchFlags(host, endpoint.port, DEFAULT_CORS_ORIGIN, vram, attention, sage, capability);
        config = {
          port: endpoint.port, executable: selected.pythonPath!, cwd: selected.path,
          args: [selected.mainScript!, ...flags],
        };
        ownership = await getComfyProcessOwnershipSnapshot({ force: true });
        // A live socket must still block a duplicate when lsof is unavailable.
        unresolved = !ownership.portOpen && await isPortOpen(ownership.port, 350);
      },
      async verify() {
        const verified = await detectComfyUI();
        const target = getComfyProxyTarget();
        return toolDiscovery({
          toolkit: false, pending: comfyPythonUpgradePending(ROOT_DIR), target: isManagedComfyTarget(target),
          port: target.port === endpoint.port && ownership.port === endpoint.port, address: target.host === endpoint.host,
          path: verified.path === selected.path, interpreter: verified.pythonPath === selected.pythonPath,
          script: verified.mainScript === selected.mainScript, ready: getComfyLaunchReady(verified),
          vram: vram === getAppSettings()['comfyui.vramMode'],
          attention: attention === normalizeComfyAttentionBackend(getAppSettings()['comfyui.attentionBackend']),
          owner: ownership.kind, unresolved,
        });
      },
      report(adopted) {
        appendBackendLifecycleLog('comfyui', adopted ? 'start_adopted_external_compatible' : 'start_blocked_unknown_port_owner',
          ownership as unknown as Record<string, unknown>);
        if (!adopted) logBackendProcessSnapshot('comfyui', 'unknown_port_owner', ownership.unknownPortPids, { port: ownership.port });
        return ownership;
      },
      configure: () => prepareComfyChild(config),
      launch: () => launchComfyChild(config, current),
    });
  } catch (error: any) {
    const message = String(error?.message || 'Failed to launch ComfyUI');
    console.error(`[ComfyUI] startComfyUI failed: ${message}`, error);
    appendBackendLifecycleLog('comfyui', 'start_failed', {
      message,
      stack: error?.stack,
    });
    return { success: false, error: message };
  } finally { claim.release(); }
}

type ComfyChildConfig = { port: number; executable: string; cwd: string; args: string[] };

async function prepareComfyChild(config: ComfyChildConfig) {
  if (settingsManager.getAppSettings()['comfyui.anima38KeepTextEncodersLoaded'] === true) {
    try {
      syncUmbraAnimaCustomNode(ROOT_DIR, join(config.cwd, 'custom_nodes'));
    } catch (error) {
      return { success: false, error: `Could not install the Anima 3.8B encoder-retention node: ${error instanceof Error ? error.message : String(error)}` };
    }
  }

  try {
    syncUmbraWindowsAcceptNode(ROOT_DIR, join(config.cwd, 'custom_nodes'));
    syncUmbraMossCustomNode(ROOT_DIR, join(config.cwd, 'custom_nodes'));
  } catch (error) {
    return { success: false, error: `Could not install bundled ComfyUI compatibility: ${error instanceof Error ? error.message : String(error)}` };
  }
  await applyComfyFrontendCompatibilityPatches(config.cwd || '');

  const securityApply = await applyComfySecurityLevelSetting(config.cwd || '');
  if (!securityApply.applied && securityApply.error) {
    console.warn(`\x1b[36m[ComfyUI]\x1b[0m Failed to apply security_level before launch: ${securityApply.error}`);
  }
}

async function launchComfyChild(config: ComfyChildConfig, current: () => boolean) {
  console.log('\x1b[36m[ComfyUI]\x1b[0m Starting...');
  console.log('\x1b[36m[ComfyUI]\x1b[0m Command:', config.executable, config.args.join(' '));
  console.log('\x1b[36m[ComfyUI]\x1b[0m CWD:', config.cwd);
  appendBackendLifecycleLog('comfyui', 'start_requested', {
    executable: config.executable,
    args: config.args,
    cwd: config.cwd,
    port: config.port,
  });
  appendBackendStreamLog('comfyui', 'lifecycle', `Starting: ${config.executable} ${config.args.join(' ')}`);

  // Node-pack logs can contain Unicode even on Windows legacy code pages.
  const comfyEnv: NodeJS.ProcessEnv = { ...process.env, PYTHONUNBUFFERED: '1', PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8' };
  const configuredExternalOutput = resolveConfiguredPath(String(settingsManager.getAppSettings()['comfyui.externalOutputPath'] || '').trim());
  if (configuredExternalOutput) {
    comfyEnv.UMBRA_EXTERNAL_OUTPUT_DIR = resolvePathCandidate(configuredExternalOutput);
  }

  if (toolLaunch('spawn', { current: current(), shutdown: isShuttingDown }) !== 'continue') return { success: false, error: 'ComfyUI launch was canceled.' };
  comfyStopRequested = false;
  comfyProcess = spawn(config.executable, config.args, {
    cwd: config.cwd,
    env: comfyEnv,
    stdio: ['ignore', 'pipe', 'pipe']
  });
  comfyOwnership.invalidate();
  comfyStartTime = Date.now();
  appendBackendLifecycleLog('comfyui', 'started', {
    pid: comfyProcess.pid ?? null,
    executable: config.executable,
    args: config.args,
    cwd: config.cwd,
    port: config.port,
  });
  startComfyProcessTelemetry();

  const launchedProcess = comfyProcess;
  comfyStartupTransportError = null;
  comfyProcess.on('error', (err) => {
    if (!toolChildEvent(false, 'error', comfyProcess === launchedProcess)) return;
    console.error(`\x1b[36m[COMFYUI]\x1b[0m \x1b[31mSpawn error: ${err.message}\x1b[0m`);
    appendBackendLifecycleLog('comfyui', 'spawn_error', {
      pid: comfyProcess?.pid ?? null,
      message: err.message,
      stack: err.stack,
    });
    comfyStartup.fail(`ComfyUI failed to start: ${err.message}`);
    appendBackendStreamLog('comfyui', 'stderr', `Spawn error: ${err.message}`);
    broadcastToClients('backend_log', { backend: 'comfyui', stream: 'stderr', message: `Spawn error: ${err.message}` });
    failPrompterRequestsForBridge(null, `ComfyUI failed to start: ${err.message}`);
    broadcastBridgeCatalogToPowerPrompterClients();
    clearComfyProcessTelemetry();
    comfyProcess = null;
    comfyStartTime = null;
    comfyOwnership.invalidate();
  });

  comfyProcess.stdout?.on('data', (data) => {
    if (!toolChildEvent(false, 'output', comfyProcess === launchedProcess)) return;
    const lines = data.toString().trim().split(/\r?\n|\r/);
    lines.forEach((line: string) => {
      if (line.trim()) {
        if (!shouldEmitComfyProcessLine('stdout', line)) return;
        console.log(`\x1b[36m[COMFYUI]\x1b[0m ${line}`);
        appendBackendStreamLog('comfyui', 'stdout', line);
        broadcastToClients('backend_log', { backend: 'comfyui', stream: 'stdout', message: line });
      }
    });
  });

  comfyProcess.stderr?.on('data', (data) => {
    if (!toolChildEvent(false, 'output', comfyProcess === launchedProcess)) return;
    const lines = data.toString().trim().split(/\r?\n|\r/);
    lines.forEach((line: string) => {
      if (line.trim()) {
        if (isComfyStartupTransportFailure(line)) {
          comfyStartupTransportError = 'ComfyUI could not start its HTTP listener. Stop ComfyUI and launch it again; see the ComfyUI log for the socket error.';
          comfyStartup.fail(comfyStartupTransportError);
        }
        if (!shouldEmitComfyProcessLine('stderr', line)) return;
        console.error(`\x1b[36m[COMFYUI]\x1b[0m \x1b[31m${line}\x1b[0m`);
        appendBackendStreamLog('comfyui', 'stderr', line);
        broadcastToClients('backend_log', { backend: 'comfyui', stream: 'stderr', message: line });
      }
    });
  });

  comfyProcess.on('exit', (code, signal) => {
    const event = toolChildEvent(false, 'exit', comfyProcess === launchedProcess, comfyStopRequested, code, signal);
    if (!event) return;
    const uptimeMs = comfyStartTime ? Date.now() - comfyStartTime : null;
    const trackedPid = comfyProcess?.pid ?? null;
    const message = `Process exited with code ${code}${signal ? ` signal ${signal}` : ''}`;
    if (event & 2) comfyStartup.fail(message);
    console.log(`\x1b[36m[COMFYUI]\x1b[0m ${message}`);
    appendBackendLifecycleLog('comfyui', 'exit', {
      pid: trackedPid,
      code,
      signal,
      uptimeMs,
    });
    appendBackendStreamLog('comfyui', 'lifecycle', message);
    broadcastToClients('backend_log', { backend: 'comfyui', stream: 'stderr', message });
    failPrompterRequestsForBridge(null, `ComfyUI exited before queued work completed (code ${code ?? 'unknown'}).`);
    broadcastBridgeCatalogToPowerPrompterClients();
    flushLogBuffer('comfyui_stdout');
    flushLogBuffer('comfyui_stderr');
    clearComfyProcessTelemetry();
    comfyProcess = null;
    comfyStartTime = null;
    comfyOwnership.invalidate();
  });

  await new Promise<void>((resolve, reject) => {
    comfyProcess.once('spawn', resolve);
    comfyProcess.once('error', reject);
  });
  const ready = await waitForComfyStartup({
    probe: () => probeConfiguredComfyUI(),
    active: () => toolActive(current(), comfyProcess === launchedProcess, isChildProcessAlive(launchedProcess), comfyStopRequested),
    failure: () => comfyStartupTransportError,
  });
  appendBackendLifecycleLog('comfyui', ready.success ? 'ready' : 'startup_not_ready', {
    pid: launchedProcess.pid ?? null, error: ready.error,
  });
  await forceRefreshBackendControlPlaneStatus().catch((error) => {
    console.warn('[ComfyUI] Could not refresh status after startup:', error);
  });
  // A stop, exit or replacement can arrive during the final status refresh.
  const running = isChildProcessAlive(launchedProcess);
  if (ready.success && !toolActive(current() && !isShuttingDown, comfyProcess === launchedProcess, running, comfyStopRequested)) {
    return { success: false, error: 'ComfyUI startup was stopped or its process exited before the server became ready.', running, healthy: false };
  }
  return { ...ready, running, healthy: ready.success };
}

function stopComfyUI() {
  return comfyLifecycle.stop(async current => {
    const claim = toolOperations.claim('comfyui', 'stop');
    if (!claim) return toolBusy('comfyui');
    try { return await stopComfyUIProcess(current); } finally { claim.release(); }
  });
}

async function stopComfyUIProcess(current: () => boolean) {
  if (officialComfySession) return { success: false, error: 'Lifecycle control is disabled for the explicit existing-runtime session. Cancel only the acknowledged Umbra job.', ownership: 'external-compatible' };
  comfyStopRequested = true;
  comfyStartup.clearError();
  const endpoint = getComfyProxyTarget();
  return stopTool<ChildProcess>({
    toolkit: false, current, local: isManagedComfyTarget(endpoint), port: endpoint.port,
    child: () => comfyProcess, alive: isChildProcessAlive, probe: () => probeConfiguredComfyUI(), open: isPortOpen,
    ownership: () => getComfyProcessOwnershipSnapshot({ force: true }),
    identities: toolIdentities, parents: getProcessParentMap, family: trackedToolFamily,
    signatures: listComfyPidsBySignature, remnants: stopToolRemnants, sleep,
    terminate: (child, valid) => stopProcessTree(child, 'ComfyUI', valid),
    clear() {
      comfyProcess = null;
      comfyStartTime = null;
      clearComfyProcessTelemetry();
    },
    invalidate: () => comfyOwnership.invalidate(),
    uptime: () => comfyStartTime ? Date.now() - comfyStartTime : null,
    log: (event, details) => appendBackendLifecycleLog('comfyui', event, details),
    snapshot: (pids, details) => logBackendProcessSnapshot('comfyui', 'before_stop', pids, details),
  });
}

function startAIToolkit() {
  return toolkitLifecycle.start(startAIToolkitWithClaim);
}

async function startAIToolkitWithClaim(current: () => boolean) {
  const claim = toolOperations.claim('aitoolkit', 'launch');
  if (!claim) return toolBusy('aitoolkit');
  try { return await startAIToolkitProcess(current); } finally { claim.release(); }
}

async function startAIToolkitProcess(current: () => boolean) {
  if (toolPythonUpgradePending(ROOT_DIR, 'aitoolkit')) return { success: false, error: 'AI Toolkit Python upgrade was interrupted. Use Update Python 3.12 in Umbra Setup to recover before launching.' };
  try {
    let expected = aitoolkitProcess;
    let target!: ReturnType<typeof getAIToolkitTarget>;
    let selected!: DetectedTool, config!: ToolkitChildConfig, nodeCapability!: HostNodeRuntime;
    let toolRoot!: string, plan!: Awaited<ReturnType<typeof toolkitLaunchPlan>>;
    return await startTool({
      toolkit: true, current, shutdown: () => isShuttingDown, same: () => aitoolkitProcess === expected,
      owner: () => ({ alive: isChildProcessAlive(expected), handle: !!expected }),
      tracked: async () => ({
        success: true, message: 'AI-Toolkit is already running', running: true,
        healthy: await probeConfiguredAIToolkit(getAIToolkitTarget()),
      }),
      clear() { expected = null; clearToolkitChild(); },
      target() {
        target = getAIToolkitTarget();
        return isLoopbackHostname(target.host);
      },
      port: () => target.port, probe: () => probeConfiguredAIToolkit(target),
      async detect() {
        selected = await detectAIToolkit();
        config = {
          port: target.port, cwd: selected.uiPath || '',
          executable: IS_WINDOWS ? 'node.exe' : 'node', launchHost: '127.0.0.1', args: [],
        };
        return { installed: selected.detected, path: !!config.cwd, entry: selected.detected };
      },
      listener: () => isPortOpen(config.port, 700),
      async prepare() {
        nodeCapability = await getAIToolkitNodeCapability(true);
        toolRoot = dirname(config.cwd);
        plan = await toolkitLaunchPlan(toolRoot, config.port, nodeCapability.available,
          managedPythonPatch('3.12'), () => current() && !isShuttingDown);
        return plan.state;
      },
      version: () => nodeCapability.version,
      async verify() {
        const verified = await detectAIToolkit();
        const endpoint = getAIToolkitTarget();
        return toolDiscovery({
          toolkit: true, pending: toolPythonUpgradePending(ROOT_DIR, 'aitoolkit'), target: verified.detected,
          port: endpoint.port === target.port, address: endpoint.host === target.host && endpoint.url === target.url,
          path: verified.uiPath === config.cwd, interpreter: verified.pythonPath === selected.pythonPath,
        });
      },
      launch() {
        config.args = [join(config.cwd, 'node_modules', 'concurrently', 'dist', 'bin', 'concurrently.js'), ...plan.args];
        return launchToolkitChild(config, nodeCapability, toolRoot, current);
      },
    });
  } catch (error: any) {
    const message = String(error?.message || 'Failed to launch AI-Toolkit');
    appendBackendLifecycleLog('aitoolkit', 'start_failed', { message, stack: error?.stack });
    return { success: false, error: message };
  }
}

type ToolkitChildConfig = ComfyChildConfig & { launchHost: string };

function clearToolkitChild() {
  aitoolkitProcess = null;
  aitoolkitLaunchedPort = null;
  aitoolkitStartTime = null;
}

function launchToolkitChild(config: ToolkitChildConfig, nodeCapability: HostNodeRuntime, toolRoot: string, current: () => boolean) {
  const venvBin = IS_WINDOWS ? join(toolRoot, 'venv', 'Scripts') : join(toolRoot, 'venv', 'bin');
  const localNodeBin = join(config.cwd, 'node_modules', '.bin');
  const inheritedPath = String(nodeCapability.env.PATH || '');
  const path = [venvBin, localNodeBin, inheritedPath].filter(Boolean).join(IS_WINDOWS ? ';' : ':');

  console.log('\x1b[32m[AI-Toolkit]\x1b[0m Starting...');
  appendBackendLifecycleLog('aitoolkit', 'start_requested', {
    executable: config.executable,
    args: config.args,
    cwd: config.cwd,
    port: config.port,
    nodeVersion: nodeCapability.version,
  });
  appendBackendStreamLog('aitoolkit', 'lifecycle', `Starting: ${config.executable} ${config.args.join(' ')}`);

  if (toolLaunch('spawn', { current: current(), shutdown: isShuttingDown }) !== 'continue') return { success: false, error: 'AI-Toolkit launch was canceled.' };
  const spawnedProcess = spawn(nodeCapability.executable, config.args, {
    cwd: config.cwd,
    shell: false,
    windowsHide: true,
    env: {
      ...nodeCapability.env,
      PORT: String(config.port),
      HOSTNAME: config.launchHost,
      VIRTUAL_ENV: join(toolRoot, 'venv'),
      PATH: path,
      Path: path,
      PYTHONUNBUFFERED: '1',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  aitoolkitProcess = spawnedProcess;
  aitoolkitLaunchedPort = config.port;
  aitoolkitStartTime = Date.now();
  appendBackendLifecycleLog('aitoolkit', 'started', {
    pid: spawnedProcess.pid ?? null,
    cwd: config.cwd,
    port: config.port,
  });

  spawnedProcess.on('error', (error) => {
    if (!toolChildEvent(true, 'error', aitoolkitProcess === spawnedProcess)) return;
    const message = `Spawn error: ${error.message}`;
    console.error(`\x1b[32m[AI-TOOLKIT]\x1b[0m \x1b[31m${message}\x1b[0m`);
    appendBackendLifecycleLog('aitoolkit', 'spawn_error', {
      pid: spawnedProcess.pid ?? null,
      message: error.message,
      stack: error.stack,
    });
    appendBackendStreamLog('aitoolkit', 'stderr', message);
    broadcastToClients('backend_log', { backend: 'aitoolkit', stream: 'stderr', message });
    if (aitoolkitProcess === spawnedProcess) clearToolkitChild();
  });

  const pipeOutput = (stream: 'stdout' | 'stderr', chunk: unknown) => {
    if (!toolChildEvent(true, 'output', aitoolkitProcess === spawnedProcess)) return;
    const lines = String(chunk ?? '').split(/\r?\n|\r/).map((line) => line.trim()).filter(Boolean);
    for (const line of lines) {
      if (stream === 'stderr') console.error(`\x1b[32m[AI-TOOLKIT]\x1b[0m \x1b[31m${line}\x1b[0m`);
      else console.log(`\x1b[32m[AI-TOOLKIT]\x1b[0m ${line}`);
      appendBackendStreamLog('aitoolkit', stream, line);
      broadcastToClients('backend_log', { backend: 'aitoolkit', stream, message: line });
    }
  };
  spawnedProcess.stdout?.on('data', (chunk) => pipeOutput('stdout', chunk));
  spawnedProcess.stderr?.on('data', (chunk) => pipeOutput('stderr', chunk));
  spawnedProcess.on('exit', (code, signal) => {
    const event = toolChildEvent(true, 'exit', aitoolkitProcess === spawnedProcess, false, code, signal);
    if (!event) return;
    const message = `Process exited with code ${code ?? 'unknown'}${signal ? ` (${signal})` : ''}`;
    console.log(`\x1b[32m[AI-TOOLKIT]\x1b[0m ${message}`);
    appendBackendLifecycleLog('aitoolkit', 'exited', {
      pid: spawnedProcess.pid ?? null,
      code,
      signal,
    });
    appendBackendStreamLog('aitoolkit', event & 4 ? 'lifecycle' : 'stderr', message);
    broadcastToClients('backend_log', { backend: 'aitoolkit', stream: event & 4 ? 'stdout' : 'stderr', message });
    if (aitoolkitProcess === spawnedProcess) clearToolkitChild();
  });

  return { success: true, message: 'AI-Toolkit starting', running: true, healthy: false, port: config.port };
}

function stopAIToolkit() {
  return toolkitLifecycle.stop(async current => {
    const claim = toolOperations.claim('aitoolkit', 'stop');
    if (!claim) return toolBusy('aitoolkit');
    try { return await stopAIToolkitProcess(current); } finally { claim.release(); }
  });
}

async function stopAIToolkitProcess(current: () => boolean) {
  const config = getAIToolkitTarget();
  return stopTool<ChildProcess>({
    toolkit: true, current, local: isLoopbackHostname(config.host), port: config.port,
    child: () => aitoolkitProcess, alive: isChildProcessAlive, probe: () => probeConfiguredAIToolkit(config),
    open: isPortOpen, sleep, clear: clearToolkitChild,
    terminate: (child, valid) => stopProcessTree(child, 'AI-Toolkit', valid),
    uptime: () => aitoolkitStartTime ? Date.now() - aitoolkitStartTime : null,
    log: (event, details) => appendBackendLifecycleLog('aitoolkit', event, details),
  });
}

function galleryBridgeStamp() {
  return {
    owner: galleryBridgeProcess, epoch: galleryBridgeStopEpoch, revision: galleryBridgeOwnerRevision,
    desired: galleryBridgeDesired, shutdown: isShuttingDown,
  };
}

const galleryLifecycle = new GalleryLifecycle<ChildProcess>({
  state: galleryBridgeStamp,
  host: getGalleryBridgeHostForClient(), port: GALLERY_BRIDGE_PORT,
  workspace: getGalleryWorkspaceUrl(), fallback: GALLERY_IN_PROCESS_WORKSPACE_URL,
  entry: GALLERY_BRIDGE_SERVER_ENTRY, enabled: GALLERY_BRIDGE_AUTO_RECOVERY_ENABLED,
  alive: isChildProcessAlive, healthy: fresh => isGalleryBridgeHealthy({ allowCached: !fresh }),
  listeners: async () => (await listPidsByPort(GALLERY_BRIDGE_PORT)).filter(pid => pid !== process.pid),
  hasEntry: () => fs.stat(GALLERY_BRIDGE_SERVER_ENTRY).then(info => info.isFile(), () => false),
  launch: launchGalleryBridge,
  release: () => setGalleryBridgeOwner(null),
  onRunning: healthy => {
    galleryBridgeDesired = true;
    if (healthy) galleryBridgeWatchdogFailures = 0;
    startGalleryBridgeWatchdog();
  },
  onStop: () => {
    galleryBridgeStopEpoch += 1;
    galleryHealth.invalidate();
    galleryBridgeDesired = false;
    galleryBridgeAutoStartSuppressed = true;
    clearGalleryBridgeWatchdog();
  },
  onRestart: () => {
    galleryRelay.reset();
    galleryBridgeWatchdogFailures = 0;
  },
  refresh: refreshGalleryBridgeStatusCache,
  terminate: (child, current) => stopProcessTree(child, 'Gallery bridge', current),
  log: (event, details) => appendBackendLifecycleLog('gallery', event, details),
  snapshot: (event, proc, details) => logBackendProcessSnapshot('gallery', event, [proc?.pid], details),
  suppressed: logGalleryRecoverySuppressed,
  sleep, now: () => performance.now(),
  uptime: () => galleryBridgeStartTime ? Date.now() - galleryBridgeStartTime : null,
});

const galleryRelay = new GalleryRelay({
  state: galleryBridgeStamp,
  current: stamp => galleryLifecycle.current(stamp),
  running: () => isChildProcessAlive(galleryBridgeProcess),
  suppressed: () => galleryBridgeAutoStartSuppressed,
  healthy: fresh => isGalleryBridgeHealthy({ allowCached: !fresh }),
  start: () => galleryLifecycle.startForRelay(),
  recover: () => scheduleGalleryBridgeSelfHeal('proxy_failure'),
  now: () => Date.now(),
});
const gallerySamples = new GalleryRelaySamples(galleryBridgeStamp, stamp => galleryLifecycle.current(stamp));

function startGalleryBridge() { return galleryLifecycle.start(); }
function stopGalleryBridge() { return galleryLifecycle.stop(); }
function stopOwnedGalleryChild(proc: ChildProcess | null) { return galleryLifecycle.stopChild(proc); }

function launchGalleryBridge(): ChildProcess {
  const bunBin = process.execPath || 'bun';
  galleryBridgeDesired = true;
  appendBackendLifecycleLog('gallery', 'start_requested', {
    executable: bunBin,
    args: [GALLERY_BRIDGE_SERVER_ENTRY],
    cwd: ROOT_DIR,
    host: GALLERY_BRIDGE_HOST,
    port: GALLERY_BRIDGE_PORT,
  });
  appendBackendStreamLog('gallery', 'lifecycle', `Starting: ${bunBin} ${GALLERY_BRIDGE_SERVER_ENTRY}`);
  const proc = spawn(bunBin, [GALLERY_BRIDGE_SERVER_ENTRY], {
    cwd: ROOT_DIR,
    env: {
      ...process.env,
      UMBRA_ROOT: ROOT_DIR,
      UMBRA_BRIDGE_URL: `http://127.0.0.1:${PORT}`,
      UMBRA_GALLERY_HOST: GALLERY_BRIDGE_HOST,
      UMBRA_GALLERY_BRIDGE_TOKEN: GALLERY_BRIDGE_TOKEN,
      UMBRA_GALLERY_PARENT_PIPE: '1',
      UMBRA_GALLERY_PORT: String(GALLERY_BRIDGE_PORT),
      UMBRA_DIAGNOSTICS: isBackendDiagnosticLoggingEnabled() ? '1' : '',
    },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  proc.stdin?.on('error', () => { /* Gallery is already exiting. */ });
  setGalleryBridgeOwner(proc);
  const revision = galleryBridgeOwnerRevision;
  const acceptsOutput = () => galleryBridgeProcess === proc || (!galleryBridgeProcess && galleryBridgeOwnerRevision === revision + 1);
  appendBackendLifecycleLog('gallery', 'started', {
    pid: proc.pid ?? null,
    executable: bunBin,
    args: [GALLERY_BRIDGE_SERVER_ENTRY],
    cwd: ROOT_DIR,
    host: GALLERY_BRIDGE_HOST,
    port: GALLERY_BRIDGE_PORT,
  });
  startGalleryProcessTelemetry();

  proc.on('error', (err) => {
    if (!galleryLifecycle.childEvent(proc, 'spawn_error', galleryBridgeWatchdogFailures)) {
      appendBackendLifecycleLog('gallery', 'stale_spawn_error_ignored', {
        pid: proc.pid ?? null,
        trackedPid: galleryBridgeProcess?.pid ?? null,
        message: err.message,
      });
      return;
    }
    const message = `Spawn error: ${err.message}`;
    console.error(`\x1b[33m[GALLERY]\x1b[0m \x1b[31m${message}\x1b[0m`);
    appendBackendLifecycleLog('gallery', 'spawn_error', {
      pid: proc.pid ?? null,
      message: err.message,
      stack: err.stack,
    });
    appendBackendStreamLog('gallery', 'stderr', message);
    broadcastToClients('backend_log', { backend: 'gallery', stream: 'stderr', message });
  });

  const galleryActionRelay = createActionRelay({
    diagnostics: isBackendDiagnosticLoggingEnabled,
    sink: line => { if (acceptsOutput()) console.log(line); },
    diagnostic: (line) => {
      if (!acceptsOutput()) return;
      if (isBackendDiagnosticLoggingEnabled()) console.log(`\x1b[33m[GALLERY]\x1b[0m ${line}`);
      appendBackendStreamLog('gallery', 'stdout', line);
      broadcastToClients('backend_log', { backend: 'gallery', stream: 'stdout', message: line });
    },
  });
  proc.stdout?.on('data', (data) => { if (acceptsOutput()) galleryActionRelay.write(data); });
  proc.stdout?.on('end', () => galleryActionRelay.end());
  proc.stdout?.on('close', () => galleryActionRelay.end());

  proc.stderr?.on('data', (data) => {
    if (!acceptsOutput()) return;
    const lines = String(data || '').split('\n');
    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line) continue;
      console.error(`\x1b[33m[GALLERY]\x1b[0m \x1b[31m${line}\x1b[0m`);
      appendBackendStreamLog('gallery', 'stderr', line);
      broadcastToClients('backend_log', { backend: 'gallery', stream: 'stderr', message: line });
    }
  });

  proc.on('exit', (code, signal) => {
    const exitingPid = proc.pid ?? null;
    const trackedPid = galleryBridgeProcess?.pid ?? null;
    const uptimeMs = galleryBridgeStartTime ? Date.now() - galleryBridgeStartTime : null;
    if (!galleryLifecycle.childEvent(proc, 'exit', galleryBridgeWatchdogFailures)) {
      appendBackendLifecycleLog('gallery', 'stale_exit_ignored', { pid: exitingPid, trackedPid, code, signal });
      return;
    }
    const message = `Process exited with code ${code}${signal ? ` signal ${signal}` : ''}`;
    console.log(`\x1b[33m[GALLERY]\x1b[0m ${message}`);
    appendBackendLifecycleLog('gallery', 'exit', {
      pid: exitingPid,
      trackedPid,
      stale: false,
      code,
      signal,
      uptimeMs,
    });
    appendBackendStreamLog('gallery', 'lifecycle', message);
    broadcastToClients('backend_log', { backend: 'gallery', stream: 'stderr', message });
    flushLogBuffer('gallery_stdout');
    flushLogBuffer('gallery_stderr');
  });
  return proc;
}

async function getGalleryStatusAsync(options?: { allowCached?: boolean }) {
  const sample = await gallerySamples.probe(() => isGalleryBridgeHealthy(options));
  const current = galleryLifecycle.current(sample.stamp);
  const healthy = current && sample.healthy;
  const processRunning = isChildProcessAlive(galleryBridgeProcess);
  const state = bridgeStatus(galleryBridgeDesired, processRunning, healthy, galleryBridgeStartTime);
  if (state.recover && current) {
    scheduleGalleryBridgeSelfHeal('status_process_missing');
  }
  return {
    running: state.running,
    healthy,
    pid: processRunning ? (galleryBridgeProcess?.pid ?? null) : null,
    uptime: state.uptime,
    host: getGalleryBridgeHostForClient(),
    port: GALLERY_BRIDGE_PORT,
    url: state.workspace ? getGalleryWorkspaceUrl() : GALLERY_IN_PROCESS_WORKSPACE_URL,
    mode: state.mode,
    bridgeEntry: GALLERY_BRIDGE_SERVER_ENTRY,
    fallbackUrl: GALLERY_IN_PROCESS_WORKSPACE_URL,
    publicDir: GALLERY_PUBLIC_DIR,
  };
}

async function proxyGalleryBridgeFsGet(
  req: Request,
  sourceUrl: URL,
  targetPath: string,
  fallback: () => Promise<Response> | Response,
  server?: RequestIpServer,
): Promise<Response> {
  if (req.signal.aborted) return new Response(null, { status: 499 });
  const epoch = galleryBridgeStopEpoch;
  const { plan, paths, timeout } = bridgeProxyPlan(targetPath, sourceUrl.searchParams);
  if (!(await areGalleryBridgePathsAllowed(paths))) return galleryRelayCache(json({ error: 'Access denied' }, 403));
  const startedAt = performance.now();
  const traceProxy = (event: string, payload: Record<string, unknown>, thresholdMs = 250) => {
    if (!isBackendDiagnosticLoggingEnabled()) return;
    const durationMs = Math.round((performance.now() - startedAt) * 10) / 10;
    if (durationMs < thresholdMs && !payload.error && !payload.fallback) return;
    try {
      console.info(`[GalleryBridgeProxy] ${JSON.stringify({
        event,
        targetPath,
        sourcePath: sourceUrl.pathname,
        folderPath: sourceUrl.searchParams.get('path') || '',
        ...payload,
        durationMs,
        sampledAt: new Date().toISOString(),
      })}`);
    } catch {
      // Best-effort diagnostics only.
    }
  };
  let signal: AbortSignal | undefined;
  let optimized = false;
  const { action, upstream, error } = await galleryRelay.request(epoch, req.signal, plan, () => {
    const target = new URL(getGalleryBridgeBaseUrl() + targetPath);
    target.search = sourceUrl.search;
    optimized = applyRemoteGalleryBridgeFsOptimization(req, sourceUrl, targetPath, target, server);
    signal = AbortSignal.any([req.signal, AbortSignal.timeout(timeout)]);
    return fetch(target.toString(), {
      method: 'GET', signal,
      headers: galleryRelayHeaders(req, GALLERY_BRIDGE_TOKEN, addMainActionDelegation),
    });
  }, () => signal?.reason?.name === 'TimeoutError');
  if (action === 'cancel' || req.signal.aborted) {
    void upstream?.body?.cancel().catch(() => undefined);
    return new Response(null, { status: 499 });
  }
  if (upstream) {
    const headers = new Headers(upstream.headers);
    headers.set('X-Gallery-Proxy-Ms', String(Math.round((performance.now() - startedAt) * 10) / 10));
    if (optimized) headers.set('X-Umbra-Remote-Optimized', '1');
    traceProxy('proxy_success', {
      status: upstream.status,
      core: headers.get('X-Gallery-Core') || '',
      bridgeMs: headers.get('X-Gallery-Bridge-Ms') || '',
    }, 500);
    return galleryRelayCache(new Response(upstream.body, { status: upstream.status, headers }));
  }
  if (action === 'timeout') {
    traceProxy('proxy_timeout', { error: error?.message || String(error) }, 0);
    return galleryRelayCache(json({ error: 'Gallery worker timed out. Retry this request.' }, 504));
  }
  if (action === 'expired') {
    return galleryRelayCache(json({ error: 'Gallery listing expired. Refresh the folder to retry.' }, 409));
  }
  const response = await fallback();
  if (req.signal.aborted) {
    void response.body?.cancel().catch(() => undefined);
    return new Response(null, { status: 499 });
  }
  if (action !== 'watch') response.headers.set('X-Gallery-Fallback', action);
  if (action === 'bridge-backoff') {
    traceProxy('fallback_backoff', { status: response.status, fallback: true }, 0);
  } else if (action === 'bridge-error') {
    traceProxy('proxy_error_fallback', {
      status: response.status, error: error?.message || String(error || 'Bridge unavailable'),
      failures: galleryRelay.failures, fallback: true,
    }, 0);
  }
  return galleryRelayCache(response, true);
}

function getGalleryBridgeAllowedRoots(): string[] {
  return scopedGalleryRoots([ROOT_DIR, getResolvedTrashStorageDir(), ...getConfiguredExternalRoots().map(resolvePathCandidate)]);
}

const galleryAuthorization = new GalleryRelayAuthorization<Awaited<ReturnType<typeof createGalleryPathAuthorizer>>>();

async function areGalleryBridgePathsAllowed(paths: string[]): Promise<boolean> {
  const requested = paths.filter(path => String(path || '').trim());
  if (!requested.length) return true;
  let authorize: Awaited<ReturnType<typeof createGalleryPathAuthorizer>>;
  try {
    authorize = await galleryAuthorization.read(getGalleryBridgeAllowedRoots(), !!currentGalleryPathPolicy(),
      createGalleryPathAuthorizer);
  } catch {
    return false;
  }
  return !!authorize && galleryPermitted(requested, resolveGalleryBridgeInputPath, authorize);
}

function resolveGalleryBridgeInputPath(input: unknown): string {
  const raw = String(input || '').trim();
  if (!raw) return '';
  return resolveRuntimePath(raw, { allowOutsideRoot: true })?.fullPath || '';
}

async function proxyGalleryBridgeFsPost(
  req: Request,
  targetPath: string,
  deleting: boolean,
): Promise<Response> {
  const epoch = galleryBridgeStopEpoch;
  const body = await req.arrayBuffer();
  let pathValue = '';
  try {
    const payload = JSON.parse(new TextDecoder().decode(body)) as { path?: unknown };
    pathValue = String(payload.path || '');
  } catch {
    // The worker returns the established invalid-payload response.
  }
  if (!(await areGalleryBridgePathsAllowed([pathValue]))) {
    return galleryRelayCache(json({ error: 'Access denied' }, 403));
  }
  const requestedRoot = deleting ? resolveGalleryBridgeInputPath(pathValue) : '';
  const target = getGalleryBridgeBaseUrl() + targetPath;
  try {
    const { action, upstream } = await galleryRelay.request(epoch, req.signal, null, () => fetch(target, {
      method: 'POST', body,
      headers: galleryRelayHeaders(req, GALLERY_BRIDGE_TOKEN, addMainActionDelegation),
      signal: AbortSignal.timeout(bridgeTime('post')),
    }));
    if (action === 'cancel') return new Response(null, { status: 499 });
    if (action === 'bridge-stopped') {
      return galleryRelayCache(json({ error: 'Gallery bridge is stopped. Start it before using this action.' }, 503));
    }
    if (!upstream) throw new Error('Gallery bridge request failed');
    const headers = new Headers(upstream.headers);
    headers.set('X-Gallery-Proxy-Ms', '0');
    const response = galleryRelayCache(new Response(upstream.body, { status: upstream.status, headers }), true);
    if (response.ok && requestedRoot) {
      try {
        const result = toRecord(await response.clone().json());
        const deleted = Array.isArray(result.deleted) ? result.deleted : [];
        const confirmedPaths = deleted
          .filter((entry): entry is string => typeof entry === 'string' && Boolean(entry.trim()))
          .map(resolveGalleryBridgeInputPath)
          .filter((entry) => entry && isPathInsideDirectory(requestedRoot, entry)
            && normalizePathForCompare(entry) !== normalizePathForCompare(requestedRoot));
        const permitted = currentGalleryPathPolicy() ? await authorizeRemotePaths(confirmedPaths) : null;
        await generatedMediaActivity.forgetFolders(confirmedPaths.filter((_, index) => !permitted || permitted[index]));
      } catch (error) {
        console.warn('[Gallery] Could not retire activity for deleted empty folders', error);
      }
    }
    return response;
  } catch (error: any) {
    return galleryRelayCache(json({ error: error?.message || 'Gallery bridge request failed', target }, 502));
  }
}

async function getBackendStatusAsync(backend: 'comfyui' | 'aitoolkit', portTimeoutMs = 3000) {
  const toolkit = backend === 'aitoolkit' ? getAIToolkitTarget() : null;
  const comfy = toolkit ? null : getComfyProxyTarget();
  const local = toolkit ? isLoopbackHostname(toolkit.host) : isManagedComfyTarget(comfy!);
  const proc = toolkit ? aitoolkitProcess : comfyProcess;
  const port = (toolkit ?? comfy!).port;
  return inspectToolStatus({
    mode: toolkit ? 'toolkit' : local ? 'managed' : 'external', local, port,
    pid: proc?.pid ?? null, start: toolkit ? aitoolkitStartTime : comfyStartTime, running: isChildProcessAlive(proc),
    reachable: () => isPortOpen(port, portTimeoutMs),
    health: () => toolkit ? probeConfiguredAIToolkit(toolkit) : probeConfiguredComfyUI(portTimeoutMs),
    ownership: getComfyProcessOwnershipSnapshot, age: () => comfyOwnership.age(),
  });
}

const BACKEND_STATUS_REFRESH_MS = 15000;
const BACKEND_STATUS_STALE_MS = 30000;
const DEFAULT_BACKEND_STATUS = { running: false, healthy: false, pid: null, uptime: 0 };
let backendStatusSamplerTimer: NodeJS.Timeout | null = null;
let backendStatusRefreshInFlight: Promise<void> | null = null;
let cachedBackendControlPlane = {
  sampledAt: '',
  sampleAgeMs: 0,
  stale: true,
  refreshing: false,
  backends: {
    comfyui: DEFAULT_BACKEND_STATUS as any,
    aitoolkit: DEFAULT_BACKEND_STATUS as any,
    gallery: {
      running: false,
      healthy: false,
      pid: null,
      uptime: 0,
      host: getGalleryBridgeHostForClient(),
      port: GALLERY_BRIDGE_PORT,
      url: GALLERY_IN_PROCESS_WORKSPACE_URL,
      mode: 'in-process-fallback',
      bridgeEntry: GALLERY_BRIDGE_SERVER_ENTRY,
      fallbackUrl: GALLERY_IN_PROCESS_WORKSPACE_URL,
      publicDir: GALLERY_PUBLIC_DIR,
    } as any,
  },
};

function withBackendStatusFreshness() {
  const sampledAtMs = cachedBackendControlPlane.sampledAt
    ? Date.parse(cachedBackendControlPlane.sampledAt)
    : 0;
  const sampleAgeMs = Number.isFinite(sampledAtMs) && sampledAtMs > 0
    ? Math.max(0, Date.now() - sampledAtMs)
    : 0;
  return {
    ...cachedBackendControlPlane,
    sampleAgeMs,
    stale: !sampledAtMs || sampleAgeMs > BACKEND_STATUS_STALE_MS,
    refreshing: Boolean(backendStatusRefreshInFlight),
  };
}

function refreshBackendControlPlaneStatus(): Promise<void> {
  if (backendStatusRefreshInFlight) return backendStatusRefreshInFlight;
  backendStatusRefreshInFlight = (async () => {
    const safeStatus = async <T,>(promise: Promise<T>, fallback: T): Promise<T> => {
      try {
        return await promise;
      } catch {
        return fallback;
      }
    };
    const galleryStamp = gallerySamples.begin();
    const [comfyui, aitoolkit, gallery] = await Promise.all([
      safeStatus(getBackendStatusAsync('comfyui', 900), cachedBackendControlPlane.backends.comfyui || DEFAULT_BACKEND_STATUS),
      safeStatus(getBackendStatusAsync('aitoolkit', 900), cachedBackendControlPlane.backends.aitoolkit || DEFAULT_BACKEND_STATUS),
      safeStatus(getGalleryStatusAsync(), cachedBackendControlPlane.backends.gallery),
    ]);
    cachedBackendControlPlane = {
      sampledAt: new Date().toISOString(),
      sampleAgeMs: 0,
      stale: false,
      refreshing: false,
      backends: {
        comfyui,
        aitoolkit,
        gallery: gallerySamples.commit(galleryStamp) ? gallery : cachedBackendControlPlane.backends.gallery,
      },
    };
  })();
  backendStatusRefreshInFlight
    .catch((error) => {
      console.warn('[Status] Backend status sampler warning:', error);
    })
    .finally(() => {
      backendStatusRefreshInFlight = null;
    });
  return backendStatusRefreshInFlight;
}

async function refreshGalleryBridgeStatusCache(): Promise<void> {
  const sample = gallerySamples.begin();
  const gallery = await getGalleryStatusAsync({ allowCached: false });
  if (!gallerySamples.commit(sample)) return;
  cachedBackendControlPlane = {
    ...cachedBackendControlPlane,
    backends: {
      ...cachedBackendControlPlane.backends,
      gallery,
    },
  };
}

async function forceRefreshBackendControlPlaneStatus(): Promise<void> {
  const activeRefresh = backendStatusRefreshInFlight;
  if (activeRefresh) {
    try {
      await activeRefresh;
    } catch {
      // A forced refresh below gets one clean attempt after a failed sampler pass.
    }
    if (backendStatusRefreshInFlight === activeRefresh) {
      backendStatusRefreshInFlight = null;
    }
  }
  await refreshBackendControlPlaneStatus();
}

function getCachedBackendControlPlaneStatus() {
  const status = withBackendStatusFreshness();
  if (status.stale || status.sampleAgeMs >= BACKEND_STATUS_REFRESH_MS) {
    void refreshBackendControlPlaneStatus();
  }
  return status;
}

function stopBackendStatusSampler() {
  if (!backendStatusSamplerTimer) return;
  clearInterval(backendStatusSamplerTimer);
  backendStatusSamplerTimer = null;
}

// ============================================
// POWER PROMPTER SERVICE
// ============================================

type PowerPrompterSettings = Pick<SharedPrompterSettings,
  'colors' | 'fuzzySensitivity' | 'enabledCSVs' | 'editorMode' | 'queueDiversity' |
  'queuePromptLimit' | 'queueShuffleEnabled' | 'queueShuffleSeed' | 'generationCompleteSoundEnabled' |
  'generationCompleteSoundStyle' | 'generationCompleteSoundVolume'> & {
    queueTraversalMode: SharedPrompterSettings['queueTraversalMode'] | 'hybrid';
  };

interface UmbraUserSettingsBundle {
  schemaVersion: number;
  exportedAt: string;
  appSettings: Record<string, unknown>;
  powerPrompterSettings: PowerPrompterSettings;
  themeSettings?: Record<string, unknown> | null;
}

// One gate covers read, validation, merge and publication for every preference API.
const preferenceGate = createPowerPrompterSessionGate();
const trashSettingsGuard = trashRoutes.createTrashSettingsGuard();
const ppListDirectory = join(USER_DIR, 'Config');
async function ppListResponse(action: 'favorites' | 'add' | 'remove' | 'selection' | 'select', file?: string, value?: unknown) {
  const directory = process.platform === 'win32' ? ppListDirectory.replaceAll('\\', '/') : ppListDirectory;
  try {
    const result = await runBlood<Record<string, unknown>>('prompter-lists', { directory, action, file, value },
      { lane: action === 'selection' || action === 'select' ? 'selections' : 'favorites' });
    return json(action === 'select' ? { success: true, ...result } : result);
  } catch (error) {
    if (!(error instanceof CoreError)) throw error;
    return json({ success: false, error: error.message }, error.status);
  }
}
const PP_SESSION_STATE_PATH = join(USER_DIR, 'Config', 'powerprompter-session.json');
const PP_CARD_BACKUP_DIR = join(USER_DIR, 'PowerPrompter', 'Backups', 'PPCards');
const PP_CSV_TAGS_DIR = join(USER_DIR, 'PowerPrompter', 'CSV', 'tags');
const PP_CSV_CHARS_DIR = join(USER_DIR, 'PowerPrompter', 'CSV', 'character tags');
const PP_WILDCARDS_DIR = join(USER_DIR, 'PowerPrompter', 'Wildcards');
const PP_DEFAULT_WILDCARDS_DIR = join(ROOT_DIR, 'defaults', 'PowerPrompter', 'Wildcards');

const ppWildcardFiles = new PowerPrompterWildcardFiles(PP_WILDCARDS_DIR, PP_DEFAULT_WILDCARDS_DIR);

const listPowerPrompterWildcards = () => ppWildcardFiles.catalog();

const PP_QUEUE_DIR = join(USER_DIR, 'PowerPrompter', 'Queue');
const savedQueueStore = new PowerPrompterSavedQueueStore(PP_QUEUE_DIR);
let ppQueueStateRevision = 0;
const PP_QUEUE_HISTORY_DIR = join(PP_QUEUE_DIR, 'History');
const PP_PROMPTS_ROOT_ABS = join(USER_DIR, 'PowerPrompter', 'Prompts');
const PP_API_WORKFLOWS_DIR = join(USER_DIR, 'PowerPrompter', 'API Workflows');
const officialVideoWorkflows = new OfficialVideoWorkflowService(join(SOURCE_DIR, 'defaults', 'PowerPrompter', 'Official Workflows', 'DaSiWa'), PP_API_WORKFLOWS_DIR, getComfyInputRootFast, join(USER_DIR, 'PowerPrompter', 'Official Native Exports'), async (graph, id) => {
  const target = await getOfficialComfyExecutionTarget();
  const dependencies = await inspectActiveManagedWorkflowRuntimePackages(SOURCE_DIR, target.toolRoot, id, new Set(Object.values(graph).map(node => node.class_type)));
  const holds = dependencies.filter(dependency => dependency.status !== 'present');
  if (holds.length) throw new Error(`Official active-branch dependency readiness is held: ${holds.map(dependency => dependency.detail).join(' ')}`);
  if (!sameOfficialComfyTarget(target, await getOfficialComfyExecutionTarget())) throw new Error('The official Comfy runtime changed during conditional dependency verification. Refresh readiness.');
});
const PP_BUNDLED_API_WORKFLOWS_DIR = join(SOURCE_DIR, 'defaults', 'PowerPrompter', 'API Workflows');
const PP_API_WORKFLOW_TARGET_PREFIX = 'api-workflow:';
const PP_CARD_DOC_EXT = '.ppcards.json';
const PP_MAX_QUEUE_SETS = 10;
type PowerPrompterMediaType = 'image' | 'video';
type PowerPrompterVideoFamily = 'wan22' | 'ltx23' | 'ltx25' | 'minimax_h3';
type PowerPrompterVideoMode = 'text_to_video' | 'image_to_video' | 'reference_to_video' | 'video_to_video';
type PowerPrompterVideoControls = ReturnType<typeof normalizePPVideoControls>;

interface PowerPrompterGenerationControls extends Omit<SharedGenerationControls, 'clipSkip' | 'resolutionSplit'> {
  clipSkip?: number;
  officialWorkflow?: OfficialVideoWorkflowSelection;
  mediaType?: PowerPrompterMediaType;
  outputOwner?: 'power_prompter' | 'umbra_ui';
  outputMode?: 'txt2img' | 'img2img' | 'ref2img' | 'img2vid' | 'ref2vid' | 'txt2vid' | 'vid2vid' | 'inpainting' | 'extras';
  outputFolder?: string;
  img2img?: {
    sourceImagePath: string;
    sourceImageName: string;
    denoise: number;
  };
  video?: PowerPrompterVideoControls;
  videoSequence?: UmbraLtxExtendedSequenceMetadata;
  umbraUiDetailStages?: {
    person: boolean;
    face: boolean;
    eyes: boolean;
    hands: boolean;
  };
}
// Isolate server defaults from any edits to shared presets. The server
// owns the img2img and tiled VAE fallbacks.
const PP_DEFAULT_GENERATION_CONTROLS = {
  ...structuredClone(sharedGenerationDefaults),
  img2img: { sourceImagePath: '', sourceImageName: '', denoise: 0.3 },
  tiledVae: { enabled: false, tileSize: 512, overlap: 64 },
};
const PP_DEFAULT_DETAILER_PIPELINE = PP_DEFAULT_GENERATION_CONTROLS.detailerPipeline!;

interface PPFavorite {
  tag: string;
  category: number;
  extra?: string;
  type: 'tag' | 'character';
  addedAt: number;
}

function normalizePPSettingsPayload(rawSettings: unknown): PowerPrompterSettings {
  const settings = (rawSettings && typeof rawSettings === 'object' && !Array.isArray(rawSettings))
    ? { ...rawSettings } as Partial<PowerPrompterSettings> & Record<string, unknown>
    : {};
  // Do not expose retired Agent options from legacy settings.
  delete settings.agentEnhanceCompletePrompts;
  delete settings.agentInstructionId;
  return {
    ...settings,
    colors: { ...sharedPrompterDefaults.colors, ...(settings.colors || {}) },
    enabledCSVs: uniquePrompterStrings(settings.enabledCSVs),
    ...prompterSettings(settings),
  };
}

function loadedTheme(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function themeRevision(bundle: UmbraUserSettingsBundle): string {
  return createHash('sha256').update(JSON.stringify(bundle.themeSettings ?? null)).digest('hex');
}

function preferenceObject(data: string): Record<string, unknown> {
  return data ? JSON.parse(data.replace(/^\uFEFF/, '')) : {};
}

function remainingPreferenceWait(deadline: number) {
  const remaining = Math.floor(deadline - performance.now());
  // Retire expired requests before additional file reads and native calls
  // multiply the cost of waiting by queue depth.
  if (remaining < 1) throw new CoreError('Studio storage is busy. Retry the save.', 503);
  return remaining;
}

async function readPreferences(deadline: number) {
  const snapshot = await blood.readPreferences(studioConfig, remainingPreferenceWait(deadline));
  settingsManager.assertCurrent(snapshot.files.app);
  const bundleFile = preferenceObject(snapshot.files.bundle);
  // The portable app and prompter files can have more recent values than a
  // previous export. Only the theme comes from the bundle.
  const bundle: UmbraUserSettingsBundle = {
    schemaVersion: 1, exportedAt: new Date().toISOString(),
    appSettings: settingsManager.getAppSettings(),
    powerPrompterSettings: normalizePPSettingsPayload(preferenceObject(snapshot.files.prompter)),
    themeSettings: loadedTheme(bundleFile.themeSettings),
  };
  return { ...snapshot, bundle, deadline };
}

function withPreferences<T>(action: (current: Awaited<ReturnType<typeof readPreferences>>) => T | Promise<T>,
  deadline = performance.now() + 4000): Promise<T> {
  // Measure from submission. A competing writer cannot consume a fresh
  // four-second lock budget for every settings request waiting behind it.
  return preferenceGate(async () => action(await readPreferences(deadline)));
}

function loadUserSettingsBundleSnapshot(): Promise<UmbraUserSettingsBundle> {
  return withPreferences(current => current.bundle);
}

async function commitPreferences(
  current: Awaited<ReturnType<typeof readPreferences>>,
  changes: Partial<UmbraUserSettingsBundle>,
): Promise<UmbraUserSettingsBundle> {
  // Already-normalized sections belong to this request's snapshot. Reuse
  // them until the native revision check confirms the pending transaction.
  const next = {
    ...current.bundle, exportedAt: new Date().toISOString(),
    powerPrompterSettings: changes.powerPrompterSettings ?? current.bundle.powerPrompterSettings,
    themeSettings: Object.hasOwn(changes, 'themeSettings') ? loadedTheme(changes.themeSettings) : current.bundle.themeSettings,
  };
  const staged = changes.appSettings && Object.keys(changes.appSettings).length
    ? settingsManager.prepareAppSettings(changes.appSettings, current.files.app) : null;
  const writes: Partial<PreferenceFiles> = {};
  if (staged) {
    next.appSettings = staged.app;
    writes.app = staged.raw;
  }
  if (changes.powerPrompterSettings) writes.prompter = JSON.stringify(next.powerPrompterSettings, null, 2);
  writes.bundle = JSON.stringify(next, null, 2);
  const result = await blood.commitPreferences(studioConfig, current.revision, writes, remainingPreferenceWait(current.deadline));
  if (!result.saved) throw new Error('Unable to confirm the settings transaction.');
  staged?.publish();
  trashSettingsGuard.published(changes);
  return next;
}

function updateInternalPreferences(appSettings: Record<string, unknown>) {
  return withPreferences(current => commitPreferences(current, { appSettings }));
}

function clampPPQueueSetId(rawSetId: unknown): number {
  return generationRules().prompterSet(Number(rawSetId), PP_MAX_QUEUE_SETS, 0);
}

function normalizePPThumbnailOverrideKey(rawKey: unknown): string {
  return String(rawKey || '')
    .trim()
    .replace(/\\/g, '/')
    .replace(/^\/+/, '')
    .toLowerCase();
}

function normalizePPThumbnailOverrideValues(rawValue: unknown): string[] {
  const values = new Set<string>();
  const limit = generationRules().controlLimit(1);
  for (const entry of Array.isArray(rawValue) ? rawValue : [rawValue]) {
    const value = String(entry || '').trim();
    if (value && thumbnailOverride(value)) values.add(value);
    if (values.size === limit) break;
  }
  return [...values];
}

function normalizePPThumbnailOverrides(rawOverrides: unknown): Record<string, string[]> {
  if (!rawOverrides || typeof rawOverrides !== 'object' || Array.isArray(rawOverrides)) return {};
  const normalized = new Map<string, string[]>();
  const limit = generationRules().controlLimit(2);
  for (const [rawKey, rawValue] of Object.entries(rawOverrides as Record<string, unknown>)) {
    const key = normalizePPThumbnailOverrideKey(rawKey);
    if (!key) continue;
    const values = normalizePPThumbnailOverrideValues(rawValue);
    if (values.length === 0) continue;
    if (key !== '__proto__') normalized.set(key, values);
    if (normalized.size >= limit) break;
  }
  return Object.fromEntries(normalized);
}

function normalizePPWorkflowResources(rawResources: unknown): Record<string, string> {
  if (!rawResources || typeof rawResources !== 'object' || Array.isArray(rawResources)) return {};
  const normalized = new Map<string, string>();
  const limit = generationRules().controlLimit(3);
  for (const [rawId, rawValue] of Object.entries(rawResources as Record<string, unknown>)) {
    const id = String(rawId || '').trim().slice(0, 240);
    const value = String(rawValue || '').trim().replace(/\\/g, '/').slice(0, 4096);
    if (!id || !value) continue;
    if (id !== '__proto__') normalized.set(id, value);
    if (normalized.size >= limit) break;
  }
  return Object.fromEntries(normalized);
}

function bindPPWorkflow(
  descriptors: PPApiWorkflowResourceSelector[],
  generation: PowerPrompterGenerationControls,
  graph?: Record<string, unknown>,
  check = false,
) {
  const model = preferences.modelType(generation.modelType ?? (generation as any).model_type);
  return bindWorkflow(descriptors, normalizePPWorkflowResources(generation.workflowResources),
    model, String(generation.checkpointName || '').trim(), graph, check);
}

const baseSigmas = '1.0, 0.99375, 0.9875, 0.98125, 0.975, 0.909375, 0.725, 0.421875, 0.0';
const refineSigmas = '0.85, 0.7250, 0.4219, 0.0';

function normalizePPVideoControls(rawVideo: unknown) {
  const video = rawVideo && typeof rawVideo === 'object' ? rawVideo as Record<string, any> : {};
  const kind = preferences.family(video.family);
  const wan = video.wan && typeof video.wan === 'object' ? video.wan as Record<string, any> : {};
  const ltx = video.ltx && typeof video.ltx === 'object' ? video.ltx as Record<string, any> : {};
  const ltx25 = video.ltx25 && typeof video.ltx25 === 'object' ? video.ltx25 as Record<string, any> : {};
  const minimaxH3 = video.minimaxH3 && typeof video.minimaxH3 === 'object' ? video.minimaxH3 as Record<string, any> : {};
  const h3Director = normalizeMiniMaxH3Director(minimaxH3.director);
  const postprocess = video.postprocess && typeof video.postprocess === 'object'
    ? video.postprocess as Record<string, any>
    : {};
  const values = videoValues(kind, [
    wan.steps,
    video.frames, video.fps, video.denoise, video.seed, video.decodeTileSize, video.decodeOverlap,
    video.temporalTileSize, video.temporalOverlap,
    postprocess.interpolationMultiplier, postprocess.upscaleScale, postprocess.maxDimension,
    wan.highLoraStrength, wan.lowLoraStrength, wan.splitStep, wan.cfg, wan.shift,
    ltx.distilledLoraStrength, ltx.promptLoraStrength, ltx.baseCfg, ltx.refineCfg, ltx.imageStrength,
    ltx.imageCompression,
    ltx25.baseCfg, ltx25.refineCfg, ltx25.promptEnhanceMaxLength, ltx25.promptEnhanceTemperature,
    ltx25.promptEnhanceTopK, ltx25.promptEnhanceTopP, ltx25.promptEnhanceMinP,
    ltx25.promptEnhanceRepetitionPenalty, ltx25.promptEnhancePresencePenalty, ltx25.imageStrength,
    ltx25.imageCompression,
    minimaxH3.shiftVideo, minimaxH3.shiftAudio, minimaxH3.easyCacheReuseThreshold,
    minimaxH3.easyCacheStartPercent, minimaxH3.easyCacheEndPercent, minimaxH3.steps,
  ]);
  const steps = values[0];
  const normalizedFrames = values[1];
  const normalizedFps = values[2];
  const timeline = planLtxStoryboard(ltx.storyboard, normalizedFps, normalizedFrames);
  const { storyboard } = timeline;
  const extended = normalizeUmbraLtxExtendedControls(ltx.extended);
  const omniForge = normalizeLtx23OmniForgeControls(ltx.omniForge);
  const features = preferences.features(kind, omniForge.enabled, storyboard.enabled, extended.enabled);
  omniForge.enabled = features.omni;
  storyboard.enabled = features.storyboard;
  extended.enabled = features.extended;
  const { family, mode: resolvedMode, guide: frameGuideMode, useSource, useTimeline } =
    preferences.video(kind, video.mode, video.frameGuideMode, storyboard.enabled && timeline.enabled, h3Director.enabled);
  const resolvedFrames = useTimeline ? timeline.frames : normalizedFrames;
  const upscale = preferences.upscale(postprocess.upscaleMode);
  return {
    family,
    loraStack: videoLoras(video.loraStack),
    mode: resolvedMode,
    frameGuideMode,
    sourceImagePath: videoPath(video.sourceImagePath),
    sourceImageName: videoPath(video.sourceImageName),
    middleImagePath: videoPath(video.middleImagePath),
    middleImageName: videoPath(video.middleImageName),
    lastImagePath: videoPath(video.lastImagePath),
    lastImageName: videoPath(video.lastImageName),
    sourceVideoPath: videoPath(video.sourceVideoPath),
    sourceVideoName: videoPath(video.sourceVideoName),
    denoise: values[3],
    preserveSourceAudio: video.preserveSourceAudio !== false,
    sourceAudioPath: videoPath(video.sourceAudioPath),
    sourceAudioName: videoPath(video.sourceAudioName),
    ...videoTarget(video, useSource),
    frames: resolvedFrames,
    fps: normalizedFps,
    seed: values[4],
    seedMode: preferences.seedMode(video.seedMode),
    seedIncrement: preferences.seedIncrement(video.seedIncrement),
    outputPrefix: String(video.outputPrefix || 'video/Umbra').trim().replace(/\\/g, '/').replace(/^\/+/, '') || 'video/Umbra',
    format: preferences.format(video.format),
    codec: preferences.codec(video.codec),
    decodeMode: preferences.decode(video.decodeMode),
    decodeTileSize: values[5],
    decodeOverlap: values[6],
    temporalTileSize: values[7],
    temporalOverlap: values[8],
    postprocess: {
      interpolationEnabled: postprocess.interpolationEnabled === true,
      interpolationModel: videoPath(postprocess.interpolationModel),
      interpolationMultiplier: values[9],
      upscaleMode: upscale === 'rtx' ? 'none' as const : upscale,
      upscaleModel: videoPath(postprocess.upscaleModel),
      upscaleScale: values[10],
      maxDimension: values[11],
      rtxVsrEnabled: postprocess.rtxVsrEnabled === true || upscale === 'rtx',
      rtxQuality: preferences.quality(postprocess.rtxQuality),
    },
    wan: {
      highModel: videoPath(wan.highModel),
      lowModel: videoPath(wan.lowModel),
      highLora: videoPath(wan.highLora),
      lowLora: videoPath(wan.lowLora),
      highLoraStrength: values[12],
      lowLoraStrength: values[13],
      textEncoder: videoPath(wan.textEncoder),
      vae: videoPath(wan.vae),
      clipVision: videoPath(wan.clipVision),
      steps,
      splitStep: values[14],
      cfg: values[15],
      shift: values[16],
      highSamplerName: String(wan.highSamplerName || 'euler').trim(),
      highScheduler: String(wan.highScheduler || 'simple').trim(),
      lowSamplerName: String(wan.lowSamplerName || 'euler').trim(),
      lowScheduler: String(wan.lowScheduler || 'simple').trim(),
    },
    ltx: {
      checkpoint: videoPath(ltx.checkpoint),
      textEncoder: videoPath(ltx.textEncoder),
      distilledLora: videoPath(ltx.distilledLora),
      distilledLoraStrength: values[17],
      promptLora: videoPath(ltx.promptLora),
      promptLoraStrength: values[18],
      latentUpscaleModel: videoPath(ltx.latentUpscaleModel),
      audioVae: videoPath(ltx.audioVae),
      baseCfg: values[19],
      refineCfg: values[20],
      baseSamplerName: String(ltx.baseSamplerName || 'euler').trim(),
      refineSamplerName: String(ltx.refineSamplerName || 'euler').trim(),
      baseSigmas: String(ltx.baseSigmas || baseSigmas).trim(),
      refineSigmas: String(ltx.refineSigmas || refineSigmas).trim(),
      twoStage: ltx.twoStage !== false,
      audioEnabled: ltx.audioEnabled !== false,
      promptEnhance: ltx.promptEnhance === true,
      imageStrength: values[21],
      imageCompression: values[22],
      keyframes: videoKeyframes(ltx.keyframes, resolvedFrames, 'ltx'),
      storyboard,
      extended,
      omniForge,
    },
    ltx25: {
      model: videoPath(ltx25.model),
      textEncoder: videoPath(ltx25.textEncoder),
      videoVae: videoPath(ltx25.videoVae),
      audioVae: videoPath(ltx25.audioVae),
      latentUpscaleModel: videoPath(ltx25.latentUpscaleModel),
      promptEnhanceModel: videoPath(ltx25.promptEnhanceModel),
      baseCfg: values[23],
      refineCfg: values[24],
      baseSamplerName: String(ltx25.baseSamplerName || 'euler_ancestral').trim(),
      refineSamplerName: String(ltx25.refineSamplerName || 'euler_ancestral').trim(),
      baseSigmas: String(ltx25.baseSigmas || baseSigmas).trim(),
      refineSigmas: String(ltx25.refineSigmas || refineSigmas).trim(),
      twoStage: ltx25.twoStage !== false,
      audioEnabled: ltx25.audioEnabled !== false,
      promptEnhance: ltx25.promptEnhance === true,
      promptEnhanceSampling: ltx25.promptEnhanceSampling !== false,
      promptEnhanceMaxLength: values[25],
      promptEnhanceTemperature: values[26],
      promptEnhanceTopK: values[27],
      promptEnhanceTopP: values[28],
      promptEnhanceMinP: values[29],
      promptEnhanceRepetitionPenalty: values[30],
      promptEnhancePresencePenalty: values[31],
      promptEnhanceThinking: ltx25.promptEnhanceThinking === true,
      imageStrength: values[32],
      imageCompression: values[33],
      keyframes: videoKeyframes(ltx25.keyframes, resolvedFrames, 'ltx25'),
    },
    minimaxH3: {
      model: videoPath(minimaxH3.model),
      textEncoder: videoPath(minimaxH3.textEncoder),
      videoVae: String(minimaxH3.videoVae ?? MINIMAX_H3_DEFAULT_VIDEO_VAE).trim().replace(/\\/g, '/'),
      audioVae: videoPath(minimaxH3.audioVae),
      shiftVideo: values[34],
      shiftAudio: values[35],
      referenceImageSize: preferences.refSize(minimaxH3.referenceImageSize),
      referenceNotes: [0, 1, 2].map((index) => String(Array.isArray(minimaxH3.referenceNotes) ? minimaxH3.referenceNotes[index] || '' : '').trim().slice(0, 500)) as [string, string, string],
      guides: normalizeMiniMaxH3Guides(minimaxH3.guides),
      director: h3Director,
      ...normalizeMiniMaxH3Turbo(minimaxH3),
      sageAttention: preferences.attention(minimaxH3.sageAttention),
      allowCompile: minimaxH3.allowCompile === true,
      easyCacheEnabled: minimaxH3.easyCacheEnabled === true,
      easyCacheReuseThreshold: values[36],
      easyCacheStartPercent: values[37],
      easyCacheEndPercent: values[38],
      steps: values[39],
      scheduler: String(minimaxH3.scheduler || '').trim() || 'simple',
      samplerName: String(minimaxH3.samplerName || '').trim() || 'res_multistep',
    },
  };
}

function normalizePPDetailerPipeline(rawPipeline: unknown, rawLegacyStages: unknown): PowerPrompterDetailerStage[] {
  return normalizeDetailerStages(rawPipeline, rawLegacyStages, PP_DEFAULT_DETAILER_PIPELINE);
}

function normalizePromptRows(rows: readonly unknown[]): PowerPrompterGenerationControls[] {
  return normalizeGenerationBatch(rows, normalizePPGenerationControls, PP_DEFAULT_GENERATION_CONTROLS.seed);
}

function normalizePPGenerationControls(rawControls: unknown): PowerPrompterGenerationControls {
  const controls = (rawControls && typeof rawControls === 'object')
    ? rawControls as Partial<PowerPrompterGenerationControls> & { loras?: unknown }
    : {};
  const swapRaw = controls.swapDimensions as unknown;
  const swapDimensions = swapRaw === true || String(swapRaw || '').trim().toLowerCase() === 'on';
  const rawDetailStages = (controls as any).umbraUiDetailStages;
  const detailStages = rawDetailStages && typeof rawDetailStages === 'object'
    ? rawDetailStages as Record<string, unknown>
    : {};
  const defaultHiresFix = PP_DEFAULT_GENERATION_CONTROLS.hiresFix!;
  const rawHiresFix = (controls as any).hiresFix;
  const hiresFix = rawHiresFix && typeof rawHiresFix === 'object'
    ? rawHiresFix as Record<string, unknown>
    : {};
  const defaultOutputUpscale = PP_DEFAULT_GENERATION_CONTROLS.outputUpscale!;
  const rawOutputUpscale = (controls as any).outputUpscale;
  const outputUpscale = rawOutputUpscale && typeof rawOutputUpscale === 'object'
    ? rawOutputUpscale as Record<string, unknown>
    : {};
  const rawTiledVae = (controls as any).tiledVae;
  const tiledVae = rawTiledVae && typeof rawTiledVae === 'object'
    ? rawTiledVae as Record<string, unknown>
    : {};
  const outputMode = preferences.outputMode((controls as any).outputMode);
  const values = generationValues(controls, PP_DEFAULT_GENERATION_CONTROLS);
  return {
    mediaType: preferences.mediaType((controls as any).mediaType),
    outputOwner: preferences.outputOwner((controls as any).outputOwner),
    outputMode,
    outputFolder: String((controls as any).outputFolder || '').trim().replace(/\\/g, '/').slice(0, 4096),
    img2img: {
      sourceImagePath: String((controls as any).img2img?.sourceImagePath || '').trim().replace(/\\/g, '/'),
      sourceImageName: String((controls as any).img2img?.sourceImageName || '').trim().replace(/\\/g, '/'),
      denoise: values.denoise,
    },
    video: normalizePPVideoControls((controls as any).video),
    ...((controls as any).officialWorkflow != null ? { officialWorkflow: normalizeOfficialVideoWorkflowSelection((controls as any).officialWorkflow) || (controls as any).officialWorkflow } : {}),
    videoSequence: normalizeUmbraLtxExtendedSequenceMetadata((controls as any).videoSequence),
    hiresFix: {
      enabled: hiresFix.enabled === true,
      upscaler: String(hiresFix.upscaler || defaultHiresFix.upscaler).trim() || defaultHiresFix.upscaler,
      resizeMode: preferences.resize(hiresFix.resizeMode),
      scaleBy: values.scaleBy,
      targetWidth: values.targetWidth,
      targetHeight: values.targetHeight,
      steps: values.hiresSteps,
      denoise: values.hiresDenoise,
      cfg: values.hiresCfg,
      samplerName: String(hiresFix.samplerName || defaultHiresFix.samplerName).trim() || defaultHiresFix.samplerName,
      scheduler: String(hiresFix.scheduler || defaultHiresFix.scheduler).trim() || defaultHiresFix.scheduler,
    },
    detailerPipeline: normalizePPDetailerPipeline((controls as any).detailerPipeline, rawDetailStages),
    outputUpscale: {
      enabled: outputUpscale.enabled === true,
      modelName: String(outputUpscale.modelName || defaultOutputUpscale.modelName).trim().replace(/\\/g, '/') || defaultOutputUpscale.modelName,
      maxDimension: values.maxDimension,
    },
    tiledVae: {
      enabled: tiledVae.enabled === true,
      tileSize: values.tileSize,
      overlap: values.overlap,
    },
    negativePrompt: String((controls as any).negativePrompt || '').trim(),
    seed: values.seed,
    controlAfterGenerate: preferences.seedMode(controls.controlAfterGenerate),
    seedIncrement: values.seedIncrement,
    steps: values.steps,
    cfg: values.cfg,
    clipSkip: values.clipSkip,
    samplerName: String((controls as any).samplerName || PP_DEFAULT_GENERATION_CONTROLS.samplerName).trim() || PP_DEFAULT_GENERATION_CONTROLS.samplerName,
    scheduler: String((controls as any).scheduler || PP_DEFAULT_GENERATION_CONTROLS.scheduler).trim() || PP_DEFAULT_GENERATION_CONTROLS.scheduler,
    modelType: preferences.modelType((controls as any).modelType ?? (controls as any).model_type),
    checkpointName: String((controls as any).checkpointName || '').trim().replace(/\\/g, '/'),
    imagePipeline: normalizeImagePipelineSettings(controls.imagePipeline),
    workflowResources: normalizePPWorkflowResources((controls as any).workflowResources),
    aspectRatio: preferences.aspect(controls.aspectRatio, PP_DEFAULT_GENERATION_CONTROLS.aspectRatio),
    swapDimensions,
    width: values.width,
    height: values.height,
    batchSize: values.batchSize,
    loras: normalizeLoraStack(controls.loras, PP_MAX_QUEUE_SETS),
    thumbnailOverrides: normalizePPThumbnailOverrides((controls as any).thumbnailOverrides),
    umbraUiDetailStages: {
      person: detailStages.person !== false,
      face: detailStages.face !== false,
      eyes: detailStages.eyes !== false,
      hands: detailStages.hands !== false,
    },
  };
}

let umbraUiVideoControlsSession: PowerPrompterVideoControls | null = null;

async function getUmbraUiVideoControlsSession(): Promise<PowerPrompterVideoControls> {
  if (umbraUiVideoControlsSession) return normalizePPVideoControls(umbraUiVideoControlsSession);
  const { value: stored } = (await userConfig.request('video-read')).body;
  // A save may have completed while the initial read was in flight.
  if (umbraUiVideoControlsSession) return normalizePPVideoControls(umbraUiVideoControlsSession);
  if (stored !== null) {
    umbraUiVideoControlsSession = normalizePPVideoControls(stored);
    return normalizePPVideoControls(umbraUiVideoControlsSession);
  }
  umbraUiVideoControlsSession = normalizePPVideoControls(getVideoRoutePolicy() === 'dasiwa-only' ? {
    family: 'minimax_h3', mode: 'text_to_video', fps: 24, frames: 121,
    minimaxH3: { director: { enabled: true } },
  } : null);
  return normalizePPVideoControls(umbraUiVideoControlsSession);
}

async function saveUmbraUiVideoControlsSession(rawVideo: unknown): Promise<PowerPrompterVideoControls> {
  if (!rawVideo || typeof rawVideo !== 'object' || Array.isArray(rawVideo)) throw new Error('Expected video controls');
  const normalized = normalizePPVideoControls(rawVideo);
  await userConfig.request('video-write', undefined, normalized);
  umbraUiVideoControlsSession = normalized;
  return normalizePPVideoControls(normalized);
}

async function buildUmbraUiInpaintBaseWorkflow(settings: UmbraUiInpaintSettings, seed: number) {
  const mossLayout = settings.mossLayout === true;
  if (mossLayout && (normalizeUmbraUiModelFamilyKey(settings.modelFamily) !== 'mossimage' || !settings.sourceFreeGeneration)) {
    throw new Error('MOSS layout mode requires source-free MOSS generation.');
  }
  const loaded = mossLayout
    ? (await resolveUmbraUiPipeline('txt2img', settings.modelFamily, settings.modelSource)).loaded
    : await loadBundledUmbraUiWorkflowById(settings.workflowId);
  if (!loaded) throw new Error('The selected Umbra image workflow could not be loaded.');
  const selectedPipeline = await selectInpaintPipeline(settings, loaded.item);
  const executionTarget: LoadedPPApiWorkflow = {
    ...loaded,
    selectedPipeline,
    selectedModelSource: settings.modelSource,
  };
  const prompt = mossLayout ? compileMossLayoutPrompt(settings.prompt, settings.layoutRegions || [], {
    x: settings.generationRegionX, y: settings.generationRegionY,
    width: settings.generationRegionWidth, height: settings.generationRegionHeight,
  }, settings) : settings.prompt;
  const generation = {
    mediaType: 'image',
    outputOwner: 'umbra_ui',
    outputMode: 'inpainting',
    modelFamily: settings.modelFamily,
    negativePrompt: settings.negativePrompt,
    seed,
    controlAfterGenerate: settings.seedMode,
    seedIncrement: settings.seedIncrement,
    steps: settings.steps,
    cfg: settings.cfg,
    clipSkip: settings.clipSkip,
    samplerName: settings.samplerName,
    scheduler: settings.scheduler,
    modelType: settings.modelSource,
    checkpointName: settings.checkpointName,
    imagePipeline: normalizeImagePipelineSettings(settings.imagePipeline),
    workflowResources: { ...(settings.workflowResources || {}) },
    aspectRatio: 'custom',
    swapDimensions: false,
    width: settings.width,
    height: settings.height,
    batchSize: 1,
    loras: (settings.loras || [])
      .filter((lora) => lora.enabled !== false)
      .map((lora) => ({
        id: lora.id,
        name: lora.name,
        strengthModel: lora.strengthModel,
        strengthClip: lora.strengthClip,
        enabled: true,
        queueEnabled: true,
        queueSetIds: [1],
      })),
    hiresFix: settings.hiresFix
      ? { ...settings.hiresFix }
      : { ...PP_DEFAULT_GENERATION_CONTROLS.hiresFix!, enabled: false },
    detailerPipeline: (settings.detailerPipeline || []).map((stage) => ({ ...stage })),
    outputUpscale: {
      enabled: false,
      modelName: 'RealESRGAN_x4plus.safetensors',
      maxDimension: 3840,
    },
    tiledVae: settings.tiledVae ? { ...settings.tiledVae } : undefined,
  };
  const state = {
    sourceFile: '',
    activePrompt: prompt,
    prompts: [prompt],
    joinedPrompt: prompt,
    activeQueueSet: 1,
    activeSetId: 1,
    generation,
  };
  normalizeIrisSamplingControls(extractPPApiPromptGraph(loaded.document) || {}, generation);
  await assertPPApiWorkflowExecutionReady(executionTarget, generation);
  const compiled = await compileUmbraUiPipelineWorkflow(loaded.document, state, {
    prompt,
    generation,
    promptSetId: 1,
    outputSubfolder: '',
    styleSeedMode: 'different',
    selectedPipeline,
  });
  const objectInfo = await getPPComfyObjectInfoForValidation();
  await resolveModelLoras(compiled.promptGraph, objectInfo);
  assertAnima38TextEncoderRetentionAvailable(compiled.promptGraph, objectInfo);
  assertMossPromptEnhancerAvailable(compiled.promptGraph, objectInfo);
  assertMossSamplingAvailable(compiled.promptGraph, objectInfo);
  assertDetailerRuntimeAvailable(compiled.promptGraph, objectInfo);
  return compiled;
}

const UMBRA_UI_INPAINT_IMAGE_EXTENSIONS = new Set(['.avif', '.bmp', '.jpeg', '.jpg', '.png', '.tif', '.tiff', '.webp']);

function imageFileSource(file: File): UmbraUiInpaintSource {
  return { name: file.name, read: () => file.arrayBuffer() };
}

function imageToolHandler<T extends object>(
  header: string, failure: string,
  plan: (form: Pick<FormData, 'get'>, image: File) => Promise<T | { issue: string }>,
  run: (source: UmbraUiInpaintSource, settings: T) => ReturnType<typeof umbraUiInpaintService.preprocessControl>,
  fallback: (settings: T) => string,
) {
  return async (req: Request): Promise<Response> => {
    try {
      const form = await req.formData();
      const image = form.get('image') as File;
      const settings = await plan(form, image);
      if ('issue' in settings) return json({ success: false, error: settings.issue }, 400);
      const { bytes, contentType, output } = await run(imageFileSource(image), settings);
      return new Response(Buffer.from(bytes), { headers: {
        'Content-Type': contentType,
        'Cache-Control': 'no-store',
        [header]: encodeURIComponent(output.filename || fallback(settings)),
      } });
    } catch (error) {
      return json({ success: false, error: String((error as Error)?.message || error || failure) }, 500);
    }
  };
}

const handleUmbraUiControlPreprocess = imageToolHandler(
  'X-Umbra-Control-Filename', 'Control preprocessing failed.',
  (form, image) => planControlPreprocess(form, image, UMBRA_UI_INPAINT_IMAGE_EXTENSIONS),
  (source, settings) => umbraUiInpaintService.preprocessControl(source, settings),
  settings => `control-${settings.controlType}.png`,
);
const handleUmbraUiLayerUpscale = imageToolHandler(
  'X-Umbra-Upscale-Filename', 'Layer upscale failed.',
  (form, image) => reviewTool('layer', form, image),
  (source, settings) => umbraUiInpaintService.upscaleLayer(source, settings),
  () => 'upscaled-layer.png',
);
const handleUmbraUiBackgroundRemoval = imageToolHandler(
  'X-Umbra-Background-Filename', 'Background removal failed.',
  (form, image) => reviewTool('background', form, image),
  (source, settings) => umbraUiInpaintService.removeBackground(source, settings),
  () => 'character-cutout.png',
);

async function handleUmbraCanvasCpuBackgroundRemoval(req: Request): Promise<Response> {
  try {
    const form = await req.formData();
    const image = form.get('image');
    const settings = await reviewTool('cpu', form, image);
    if ('issue' in settings) return json({ success: false, error: settings.issue }, 400);
    const result = await canvasBackgroundRemoval.remove({
      requestId: String(req.headers.get('X-Umbra-Canvas-Request') || ''),
      image: image as File,
      signal: req.signal,
    });
    return new Response(result.bytes, { headers: {
      'Content-Type': 'image/png',
      'Cache-Control': 'no-store',
      'X-Umbra-Background-Filename': result.filename,
      'X-Umbra-Background-Provider': result.provider,
      'X-Umbra-Background-Mask': 'soft',
    } });
  } catch (error) {
    return json({ success: false, error: String((error as Error)?.message || error || 'Canvas background removal failed.') }, (error as Error)?.name === 'AbortError' ? 499 : 500);
  }
}

async function handleUmbraUiInpaintSubmit(req: Request): Promise<Response> {
  try {
    const form = await req.formData();
    const sourceFile = form.get('source') as any;
    const maskFile = form.get('mask') as any;
    const admission = await reviewTool('inpaint', form, sourceFile, maskFile);
    if ('issue' in admission) return json({ success: false, error: admission.issue }, 400);
    const modelFamily = String(form.get('modelFamily') || '').trim();
    const modelSource = normalizeUmbraUiPipelineModelSources(form.get('modelSource') || 'checkpoint')[0] || 'checkpoint';
    const resolvedPipeline = await resolveUmbraUiPipeline('inpainting', modelFamily, modelSource);
    const { settings: normalized, controlLayers, referenceLayers, resolutionIssue } = await normalizeInpaintForm(
      form, resolvedPipeline.pipeline, UMBRA_UI_INPAINT_IMAGE_EXTENSIONS,
    );
    const parseInpaintJsonField = (name: string, fallback: unknown) => {
      try {
        const parsed = JSON.parse(String(form.get(name) || ''));
        return parsed === null || parsed === undefined ? fallback : parsed;
      } catch {
        return fallback;
      }
    };
    const { hiresFix, issue, ...fields } = await inpaintFields(
      form, PP_DEFAULT_GENERATION_CONTROLS.hiresFix!, parseInpaintJsonField,
    );
    const detailerPipeline = normalizePPDetailerPipeline(
      parseInpaintJsonField('detailerPipeline', []),
      undefined,
    );
    const optionalStagePolicy = resolveUmbraUiOptionalStagePolicy(
      resolvedPipeline.pipeline.capabilities,
      hiresFix,
      detailerPipeline,
      { enabled: false },
    );
    if (resolutionIssue) throw new Error(resolutionIssue);
    const settings: UmbraUiInpaintSettings = {
      ...normalized,
      ...fields,
      layoutRegions: parseFlux3LayoutRegions(JSON.parse(String(form.get('layoutRegions') || '[]'))),
      outputFolder: await resolveUmbraPinnedTaskFolder(form.get('pinnedOutputFolder'), settingsManager.getAppSettings()['library.pinnedFolders'], resolvePathCandidate, form.get('outputTask') === 'canvas' ? 'canvas' : 'inpainting', getGalleryTransferAllowedRoots())
        || (form.get('outputTask') === 'canvas' ? 'Umbra UI/canvas' : ''),
      workflowId: resolvedPipeline.loaded.item.id,
      modelFamily: resolvedPipeline.pipeline.modelFamily,
      modelSource,
      inpaintAdapter: resolvedPipeline.pipeline.inpaintAdapter
        || (modelSource === 'checkpoint' ? 'classic_conditioning' : 'native_edit'),
      adapterModelName: String(resolvedPipeline.pipeline.defaults?.adapterModelName || '').trim(),
      imagePipeline: normalizeImagePipelineSettings(parseInpaintJsonField('imagePipeline', {})),
      hiresFix: {
        ...hiresFix,
        enabled: optionalStagePolicy.hiresFix.enabled,
        resizeMode: optionalStagePolicy.hiresFix.resizeMode || 'scale',
      },
      detailerPipeline: optionalStagePolicy.detailerPipeline.map((stage) => ({ ...stage }) as Record<string, unknown>),
      controlLayers,
      referenceLayers,
    };
    if (issue) throw new Error(issue);

    const job = await umbraUiInpaintService.submit(imageFileSource(sourceFile), imageFileSource(maskFile), settings);
    return json({ success: true, job });
  } catch (error: any) {
    return json({ success: false, error: String(error?.message || error || 'Failed to queue inpaint job.') }, 400);
  }
}

async function listUmbraUiInpaintModels(): Promise<string[]> {
  const root = getComfyToolRootFast();
  return root ? modelIndexWorkerService.inpaint(join(root, 'models', 'inpaint')) : [];
}

function handleUmbraUiInpaintJob(path: string): Response {
  const jobId = decodeURIComponent(path.slice('/api/umbra-ui/inpaint/jobs/'.length)).trim();
  if (!jobId) return json({ success: false, error: 'Inpaint job id is required.' }, 400);
  const job = umbraUiInpaintService.getJob(jobId);
  if (!job) return json({ success: false, error: 'Inpaint job was not found.' }, 404);
  return json({ success: true, job: { ...job, preview: umbraUiInpaintService.getPreview(jobId) } });
}

async function handleUmbraUiInpaintJobCancel(path: string): Promise<Response> {
  const suffix = path.slice('/api/umbra-ui/inpaint/jobs/'.length);
  const jobId = decodeURIComponent(suffix.replace(/\/cancel$/, '')).trim();
  if (!jobId) return json({ success: false, error: 'Inpaint job id is required.' }, 400);
  try {
    const job = await umbraUiInpaintService.cancel(jobId);
    if (!job) return json({ success: false, error: 'Inpaint job was not found.' }, 404);
    return json({ success: true, job });
  } catch (error: any) {
    if (error instanceof UmbraUiInpaintCancellationError) {
      return json({ success: false, error: error.message, job: error.job }, 409);
    }
    throw error;
  }
}

async function handleProjectRequest(req: Request, route: ProjectRequest): Promise<Response> {
  const { action, projectId: id, resource, thumbnail } = route;
  const studio = umbraUiCanvasStudioProjectService;
  const canvas = umbraUiCanvasWorkspaceProjectService;
  const paint = umbraUiCanvasProjectService;
  if (action === 'inpaintModels') {
    const info = await getPPComfyObjectInfoForValidation();
    const features = projectInpaintFeatures(info);
    return json({ success: true, verified: !!info, models: await listUmbraUiInpaintModels(), features });
  }
  if (action === 'canvasAsset') return handleUmbraUiCanvasWorkspaceProjectAsset(id, resource, thumbnail);
  if (action === 'inpaintAsset') return handleUmbraUiInpaintProjectAsset(id, resource, thumbnail);
  if (action === 'canvasThumbnail') return canvasAssetResponse(() => canvas.resolveThumbnail(id), false, 'image/png');

  const optionalBody = async () => await req.json().catch(() => ({})) as Record<string, unknown>;
  async function execute() {
    switch (action) {
      case 'studioList': return studio.list();
      case 'studioGet': return studio.get(id);
      case 'studioSave': return studio.save(id, ((await req.json()) as { project?: unknown })?.project);
      case 'studioDelete': return studio.delete(id);
      case 'studioRevisions': return studio.listRevisions(id);
      case 'studioRestore': return studio.restoreRevision(id, resource);
      case 'canvasList': return canvas.list();
      case 'canvasGet': return canvas.get(id);
      case 'canvasSave': {
        const upload = await canvasUploadForm(req, true);
        return canvas.save(id, upload.document, upload.assets, upload.thumbnail);
      }
      case 'canvasDelete': return canvas.delete(id);
      case 'canvasFork': {
        const body = await optionalBody();
        return canvas.fork(id, body.name, body.serverRevision);
      }
      case 'canvasRestoreList': return canvas.listRestorePoints(id);
      case 'canvasRestoreCreate': return canvas.createRestorePoint(id, (await optionalBody()).name);
      case 'canvasRestoreDelete': return canvas.deleteRestorePoint(id, resource);
      case 'canvasRestore': return canvas.restoreRestorePoint(id, resource, (await req.json() as Record<string, unknown>).serverRevision);
      case 'inpaintList': return paint.list();
      case 'inpaintGet': return paint.get(id);
      case 'inpaintSave': {
        const upload = await canvasUploadForm(req, false);
        return paint.save(id, upload.document, upload.assets);
      }
      case 'inpaintDelete': return paint.delete(id);
      case 'inpaintSnapshots': return paint.listSnapshots(id);
      case 'inpaintSnapshotCreate': return paint.createSnapshot(id, (await optionalBody()).name);
      case 'inpaintSnapshotDelete': return paint.deleteSnapshot(id, resource);
      case 'inpaintSnapshotRestore': return paint.restoreSnapshot(id, resource);
    }
  }
  try {
    const { body, status } = projectReply(action, await execute());
    return json(body, status);
  } catch (error: any) {
    const { body, status } = projectReply(action, error, {
      conflict: error instanceof UmbraCanvasStudioConflictError, missing: error?.code === 'ENOENT',
      stale: error?.status === 409, coreStatus: error instanceof CoreError ? error.status : 0,
    });
    return json(body, status);
  }
}

function canvasAssetHandler(service: typeof umbraUiCanvasProjectService | typeof umbraUiCanvasWorkspaceProjectService) {
  return (projectId: string, filename: string, thumbnailMode = false) =>
    canvasAssetResponse(() => service.resolveAsset(projectId, filename), thumbnailMode);
}

const handleUmbraUiInpaintProjectAsset = canvasAssetHandler(umbraUiCanvasProjectService);
const handleUmbraUiCanvasWorkspaceProjectAsset = canvasAssetHandler(umbraUiCanvasWorkspaceProjectService);

async function canvasAssetResponse(
  resolveAsset: () => Promise<{ path: string; size: number } | null>, thumbnailMode: boolean, contentType?: string,
): Promise<Response> {
  try {
    const asset = await resolveAsset();
    if (!asset) return new Response('Not found', { status: 404 });
    if (thumbnailMode) {
      const thumbnail = await thumbnailService.generateThumbnail(asset.path, {
        size: 'small',
        quality: 82,
        format: 'webp',
      });
      if (thumbnail) {
        return new Response(new Uint8Array(thumbnail), {
          headers: {
            'Cache-Control': 'private, max-age=86400',
            'Content-Length': String(thumbnail.byteLength),
            'Content-Type': 'image/webp',
          },
        });
      }
    }
    return new Response(Bun.file(asset.path), {
      headers: {
        'Cache-Control': 'private, max-age=0, must-revalidate',
        'Content-Length': String(asset.size),
        ...(contentType && { 'Content-Type': contentType }),
      },
    });
  } catch {
    return new Response('Not found', { status: 404 });
  }
}

const UMBRA_UI_REPLACED_SOURCE_RECOVERY_ROOT = join(USER_DIR, 'Recovery', 'Replaced Sources');

function getUmbraUiReplaceableMediaRoots(): string[] {
  const roots = [
    resolvePathCandidate(getDefaultOutputRootPath()),
    resolvePathCandidate(LEGACY_OUTPUT_ROOT),
    resolve(USER_DIR, 'Outputs'),
    ...getConfiguredExternalRoots().map((root) => resolvePathCandidate(root)),
  ];
  return Array.from(new Set(roots.map((root) => resolve(root))));
}

async function handleUmbraUiReplaceImageSource(req: Request): Promise<Response> {
  try {
    const body = await req.json() as Record<string, unknown>;
    const original = resolvePath(String(body.originalPath || '').trim());
    const result = resolvePath(String(body.resultPath || '').trim());
    if (!original || !result) {
      return json({ success: false, error: 'The original or completed image path is not available to Umbra.' }, 403);
    }

    const replaced = await replaceUmbraUiImageSource({
      originalPath: original.fullPath,
      resultPath: result.fullPath,
      recoveryRoot: UMBRA_UI_REPLACED_SOURCE_RECOVERY_ROOT,
      allowedRoots: getUmbraUiReplaceableMediaRoots(),
    });
    const replacementStat = await fs.stat(replaced.originalPath);
    const replacementCreatedMs = Number.isFinite(replacementStat.birthtimeMs) && replacementStat.birthtimeMs > 0
      ? replacementStat.birthtimeMs
      : (replacementStat.ctimeMs || replacementStat.mtimeMs);
    const replacementRevision = [
      Math.max(0, Math.trunc(replacementCreatedMs)),
      Math.max(0, Math.trunc(replacementStat.mtimeMs)),
      Math.max(0, Math.trunc(replacementStat.ctimeMs)),
      Math.max(0, Math.trunc(replacementStat.size)),
    ].join('-');
    await thumbnailService.clearCacheForPaths([replaced.originalPath]).catch(() => undefined);
    invalidateFsListCacheForPaths([
      toClientPath(replaced.originalPath),
      toClientPath(dirname(replaced.originalPath)),
    ], 'umbra-ui-source-replaced');

    return json({
      success: true,
      path: toClientPath(replaced.originalPath),
      backupPath: toClientPath(replaced.recoveryPath),
      converted: replaced.converted,
      createdMs: replacementCreatedMs,
      modifiedMs: replacementStat.mtimeMs,
      size: replacementStat.size,
      revision: replacementRevision,
    });
  } catch (error: any) {
    return json({
      success: false,
      error: String(error?.message || error || 'Failed to replace the original image.'),
    }, 400);
  }
}

async function handleUmbraUiCanvasSave(req: Request): Promise<Response> {
  try {
    const form = await req.formData();
    const upload = await readCanvasExport(form);
    if ('error' in upload) return json({ success: false, error: upload.error }, upload.status);
    const { png, metadata } = upload;
    const { inpaintMetadata, parameters } = canvasExportMetadata(
      metadata, normalizePPWorkflowResources(metadata.workflowResources), Date.now(),
    );
    const parts = canvasPngParts(png, JSON.stringify(inpaintMetadata), parameters);

    const configuredOutput = resolveConfiguredPath(String(settingsManager.getAppSettings()['comfyui.externalOutputPath'] || '').trim());
    const outputRoot = configuredOutput || resolvePathCandidate(getDefaultOutputRootPath());
    const dateFolder = formatUmbraUiLocalDate();
    const { outputTask, requestedName } = canvasExportOutput(form.get('name'), inpaintMetadata.documentName, form.get('outputTask'));
    const pinnedFolder = await resolveUmbraPinnedTaskFolder(form.get('pinnedOutputFolder'), settingsManager.getAppSettings()['library.pinnedFolders'], resolvePathCandidate, outputTask, getGalleryTransferAllowedRoots());
    const outputFolder = pinnedFolder ? join(pinnedFolder, dateFolder) : join(outputRoot, 'Umbra UI', outputTask, dateFolder);
    await fs.mkdir(outputFolder, { recursive: true });
    const filename = `${requestedName}_${Date.now()}_${randomBytes(3).toString('hex')}.png`;
    const fullPath = join(outputFolder, filename);
    const temporaryPath = `${fullPath}.tmp`;
    await writeCanvasPng(temporaryPath, parts);
    await fs.rename(temporaryPath, fullPath);
    recordGeneratedMediaOutputs([{ path: fullPath }]);
    return json({ success: true, path: toClientPath(fullPath), filename });
  } catch (error: any) {
    return json({ success: false, error: String(error?.message || error || 'Failed to save the canvas to Gallery.') }, 400);
  }
}

const UMBRA_UI_UPSCALE_UPLOAD_ROOT = join(USER_DIR, 'Temp', 'UmbraUiUpscale');
const umbraUiUpscaleStagingStore = new UmbraUiUpscaleStagingStore(UMBRA_UI_UPSCALE_UPLOAD_ROOT);
const { images: UMBRA_UI_MEDIA_TOOL_IMAGE_EXTENSIONS, videos: UMBRA_UI_MEDIA_TOOL_VIDEO_EXTENSIONS } = mediaSourceExtensions();
const UMBRA_UI_MEDIA_TOOL_SOURCE_EXTENSIONS = new Set([
  ...UMBRA_UI_MEDIA_TOOL_IMAGE_EXTENSIONS,
  ...UMBRA_UI_MEDIA_TOOL_VIDEO_EXTENSIONS,
]);
const UMBRA_UI_MEDIA_TOOL_FILE_EXTENSIONS = new Set([...UMBRA_UI_MEDIA_TOOL_SOURCE_EXTENSIONS, '.gif']);
const mediaToolFiles = new MediaToolFiles(
  UMBRA_UI_MEDIA_TOOL_FILE_EXTENSIONS, path => toClientPath(path), path => resolveGalleryMediaReadPath(path),
);
const UMBRA_UI_MEDIA_TOOL_TEMP_ROOT = join(USER_DIR, 'Temp', 'UmbraUiMediaTools');
const UMBRA_UI_WATERMARK_ASSET_ROOT = join(USER_DIR, 'UmbraUI', 'Watermarks');
const UMBRA_UI_MEDIA_TOOL_MAX_WATERMARK_BYTES = 64 * 1024 * 1024;
const umbraUiMediaToolCancellation = new UmbraUiMediaToolCancellation();

function umbraUiMediaToolCancelOwner(req: Request, hostRequest: boolean): string {
  if (hostRequest) return 'host';
  const session = getRemoteSessionToken(req);
  return session ? `remote:${hashRemoteSessionToken(session)}` : 'remote:anonymous';
}

async function handleUmbraUiMediaToolCancel(req: Request, owner: string): Promise<Response> {
  const body = await readJsonObject(req, false, 1024);
  const id = typeof body?.id === 'string' ? body.id : '';
  if (!UmbraUiMediaToolCancellation.validId(id)) {
    return json({ success: false, error: 'Invalid media cancel ID.' }, 400);
  }
  umbraUiMediaToolCancellation.cancel(id, owner);
  return json({ success: true });
}

// Preserve the legacy host-only authorization boundary for media-tool
// paths while canonicalizing through the asynchronous Gallery resolver.
async function resolveMediaToolPath(path: string, roots: string[]): Promise<string | null> {
  if (currentGalleryPathPolicy()) return null;
  return resolveAllowedGalleryPath(path, roots);
}

async function resolveUmbraUiWatermarkAssetPath(value: unknown): Promise<string> {
  const rawPath = String(value || '').trim();
  if (!rawPath) return '';
  const resolvedPath = isAbsolute(rawPath) ? resolve(rawPath) : resolve(ROOT_DIR, rawPath);
  const assetRoot = resolve(UMBRA_UI_WATERMARK_ASSET_ROOT);
  const physicalPath = await resolveMediaToolPath(resolvedPath, [assetRoot]);
  if (!physicalPath) throw new Error('The saved watermark is outside the Umbra UI watermark library.');
  if (!await fs.stat(physicalPath).then(stat => stat.isFile()).catch(() => false)) {
    throw new Error('The saved watermark file is missing. Choose it again or update the preset.');
  }
  if (!UMBRA_UI_MEDIA_TOOL_IMAGE_EXTENSIONS.has(extname(physicalPath).toLowerCase())) {
    throw new Error('The saved watermark uses an unsupported image format.');
  }
  return physicalPath;
}

async function handleUmbraUiWatermarkAssetUpload(req: Request): Promise<Response> {
  try {
    const form = await parseDatasetUploadFormData(req, UMBRA_UI_MEDIA_TOOL_MAX_WATERMARK_BYTES + 1024 * 1024);
    const watermark = imageUpload(form.get('watermark'));
    const stem = await watermarkAssetStem(watermark);
    if (!watermark) throw new Error('Choose a watermark image to save.');
    const extension = extname(watermark.name).toLowerCase();
    const filename = `${stem}-${Date.now()}-${randomBytes(3).toString('hex')}${extension}`;
    const outputPath = join(UMBRA_UI_WATERMARK_ASSET_ROOT, filename);
    await fs.mkdir(UMBRA_UI_WATERMARK_ASSET_ROOT, { recursive: true });
    await fs.writeFile(outputPath, Buffer.from(await watermark.arrayBuffer()));
    const clientPath = toClientPath(outputPath);
    return json({
      success: true,
      path: clientPath,
      filename,
      previewUrl: `/api/fs/image?${new URLSearchParams({ path: clientPath }).toString()}`,
    });
  } catch (error: any) {
    if (error instanceof DatasetUploadTooLargeError) {
      return json({ success: false, error: 'The watermark image exceeds the 64 MB limit.' }, 413);
    }
    return json({ success: false, error: String(error?.message || error || 'Failed to save watermark asset.') }, 400);
  }
}

async function resolveUmbraUiMediaToolOutputFolder(
  value: unknown,
  allowExternal: boolean,
  sourcePath: string,
  automaticSubfolder: 'Censored' | 'Watermarked' | 'GIF',
  pinnedOutputFolder?: unknown,
): Promise<string> {
  const pinned = await resolveUmbraPinnedTaskFolder(pinnedOutputFolder, settingsManager.getAppSettings()['library.pinnedFolders'], resolvePathCandidate, automaticSubfolder, getGalleryTransferAllowedRoots());
  if (pinned) return pinned;
  const rawPath = String(value || '').trim();
  if (!rawPath) {
    const sourceFolder = sourcePath && await fs.stat(sourcePath).catch(() => null) ? dirname(sourcePath) : '';
    const fallbackRoot = resolvePathCandidate(getDefaultOutputRootPath()) || join(ROOT_DIR, 'User', 'Output');
    const automaticFolder = join(sourceFolder || fallbackRoot, automaticSubfolder);
    await fs.mkdir(automaticFolder, { recursive: true });
    return automaticFolder;
  }
  const resolved = resolvePath(rawPath, { allowOutsideRoot: true });
  if (!resolved) {
    throw new Error('The selected output destination is not available to this client.');
  }
  if (allowExternal && (!await fs.stat(resolved.fullPath).then(stat => stat.isDirectory()).catch(() => false))) {
    throw new Error('The selected output destination does not exist.');
  }
  const physicalPath = allowExternal
    ? await fs.realpath(resolved.fullPath)
    : await resolveMediaToolPath(resolved.fullPath, getGalleryTransferAllowedRoots());
  if (!physicalPath) throw new Error('The selected output destination is not available to this client.');
  if (!await fs.stat(physicalPath).then(stat => stat.isDirectory()).catch(() => false)) throw new Error('The selected output destination does not exist.');
  return physicalPath;
}

async function publishUmbraUiMediaToolSequencePath(
  outputFolder: string,
  prefix: 'image-sequence' | 'video-sequence' | 'gif-sequence',
  extension: '.gif' | '.jpg' | '.mp4' | '.png' | '.webp',
  requestedSequence: number,
  renderedPath: string,
  signal?: AbortSignal,
): Promise<{ outputPath: string; filename: string; stat: BigIntStats }> {
  signal?.throwIfAborted();
  const rendered = await fs.stat(renderedPath);
  const { mediaJobSequence } = generationRules();
  const slot = (previous: number) => mediaJobSequence(requestedSequence, previous, +rendered.isFile(), rendered.size);
  let sequence = slot(0);
  if (sequence < 0) throw new Error('The media tool did not produce a complete output file.');
  while (sequence > 0) {
    signal?.throwIfAborted();
    const filename = `${prefix}-${String(sequence).padStart(4, '0')}${extension}`;
    const outputPath = join(outputFolder, filename);
    try {
      const stat = await copyFileExclusive(renderedPath, outputPath, () => signal?.throwIfAborted());
      if (signal?.aborted) {
        await removeUmbraUiMediaToolOutputIfUnchanged({ outputPath, stat });
        signal.throwIfAborted();
      }
      return { outputPath, filename, stat };
    } catch (error: any) {
      if (error?.code !== 'EEXIST') throw error;
      sequence = slot(sequence);
    }
  }
  throw new Error('Could not reserve a sequence filename in the selected destination.');
}

async function removeUmbraUiMediaToolOutputIfUnchanged(output: { outputPath: string; stat: BigIntStats }): Promise<void> {
  const current = await fs.lstat(output.outputPath, { bigint: true }).catch(() => null);
  if (current?.dev === output.stat.dev && current?.ino === output.stat.ino
    && current?.size === output.stat.size && current?.mtimeNs === output.stat.mtimeNs) {
    await fs.unlink(output.outputPath).catch(() => undefined);
  }
}

async function resolveUmbraUiMediaToolSourcePath(value: unknown, supportedExtensions: Set<string>, allowExternal = false): Promise<string> {
  const rawPath = String(value || '').trim();
  if (!rawPath) return '';
  const resolved = resolvePath(rawPath, { allowOutsideRoot: true });
  if (!resolved) {
    throw new Error('The selected Gallery source is outside Umbra Studio folders.');
  }
  if (allowExternal && (!await fs.stat(resolved.fullPath).then(stat => stat.isFile()).catch(() => false))) {
    throw new Error(`The selected Gallery source was not found: ${rawPath}`);
  }
  const physicalPath = allowExternal
    ? await fs.realpath(resolved.fullPath)
    : await resolveMediaToolPath(resolved.fullPath, getGalleryTransferAllowedRoots());
  if (!physicalPath) throw new Error('The selected Gallery source is outside Umbra Studio folders.');
  if (!await fs.stat(physicalPath).then(stat => stat.isFile()).catch(() => false)) throw new Error(`The selected Gallery source was not found: ${rawPath}`);
  if (!supportedExtensions.has(extname(physicalPath).toLowerCase())) {
    throw new Error(`Unsupported media source: ${basename(physicalPath)}`);
  }
  return physicalPath;
}

const handleUmbraUiWatermark = mediaJobHandler('watermark', 'Watermarked', UMBRA_UI_MEDIA_TOOL_SOURCE_EXTENSIONS,
  'Watermark', 'Failed to apply watermark.');
const handleUmbraUiImageCensor = mediaJobHandler('censor', 'Censored', UMBRA_UI_MEDIA_TOOL_IMAGE_EXTENSIONS,
  'Censor', 'Failed to censor image.');
const handleUmbraUiVideoToGif = mediaJobHandler('gif', 'GIF', UMBRA_UI_MEDIA_TOOL_VIDEO_EXTENSIONS,
  'GIF conversion', 'Failed to convert video to GIF.');

function mediaJobHandler(
  kind: 'watermark' | 'censor' | 'gif', folder: 'Watermarked' | 'Censored' | 'GIF',
  extensions: Set<string>, label: string, failure: string,
) {
  return async (req: Request, allowExternal: boolean, owner?: string): Promise<Response> => {
    const workDirectory = join(UMBRA_UI_MEDIA_TOOL_TEMP_ROOT, `${Date.now()}-${randomBytes(5).toString('hex')}`);
    let reserved: { outputPath: string; stat: BigIntStats } | undefined;
    let lease: ReturnType<typeof umbraUiMediaToolCancellation.register> | undefined;
    try {
      // Censor has request cancellation only. Acquire a header lease before
      // reading the body so a concurrent cancellation cannot miss the upload.
      const header = req.headers.get('x-umbra-extras-cancel-id');
      if (owner !== undefined && header !== null) lease = umbraUiMediaToolCancellation.register(header, owner, req.signal);
      (lease?.signal || req.signal).throwIfAborted();
      const form = await req.formData();
      if (owner !== undefined) {
        const body = form.get('cancelId');
        const decision = generationRules().mediaJobLease(+(header !== null),
          body === null ? 0 : typeof body === 'string' ? 1 : 2, +(body === header));
        if (decision < 0) return json({ success: false, error: 'Invalid media cancel ID.' }, 400);
        if (decision === 1) lease = umbraUiMediaToolCancellation.register(body as string, owner, req.signal);
      }
      const signal = lease?.signal || req.signal;
      signal.throwIfAborted();
      const source = imageUpload(form.get('source'));
      const galleryPath = await resolveUmbraUiMediaToolSourcePath(form.get('sourcePath'), extensions, allowExternal);
      const assetKey = kind === 'watermark' ? 'watermark' : 'overlay';
      const asset = kind === 'gif' ? undefined : imageUpload(form.get(assetKey));
      const needsAsset = kind === 'watermark' || (kind === 'censor' && String(form.get('mode') || '').trim().toLowerCase() === 'overlay');
      const savedPath = needsAsset ? await resolveUmbraUiWatermarkAssetPath(form.get(`${assetKey}Path`)) : '';
      const plan = await imageToolForm(kind, form, source, galleryPath, asset, savedPath);
      signal.throwIfAborted();
      await fs.mkdir(workDirectory, { recursive: true });
      const stage = async (key: string, upload: File | undefined, fallback: string) => {
        if (!upload) return fallback;
        const path = join(workDirectory, `${key}${extname(upload.name).toLowerCase()}`);
        await fs.writeFile(path, Buffer.from(await upload.arrayBuffer()), { signal });
        return path;
      };
      const sourcePath = await stage('source', source, galleryPath);
      const assetPath = kind === 'watermark' || plan.mode === 'overlay' ? await stage(assetKey, asset, savedPath) : '';
      signal.throwIfAborted();
      const outputFolder = await resolveUmbraUiMediaToolOutputFolder(
        form.get('outputFolder'), allowExternal, galleryPath, folder, form.get('pinnedOutputFolder'),
      );
      signal.throwIfAborted();
      const extension = plan.outputExtension;
      const renderedPath = join(workDirectory, `rendered${extension}`);
      const input = { sourcePath, outputPath: renderedPath, signal };
      const encoder = { comfyRoot: join(ROOT_DIR, 'Tools', 'ComfyUI'), workDirectory };
      const number = (field: string) => Number(form.get(field));
      const exportSettings = {
        resizeEnabled: plan.resizeEnabled, longEdge: number('longEdge'), format: plan.format, quality: number('quality'),
      };
      let mediaType: 'gif' | 'image' | 'video';
      let review: { censored: boolean; galleryTags: string[]; warnings: string[];
        detections: Awaited<ReturnType<typeof detectUmbraUiCensorRegions>> } | undefined;
      if (kind === 'gif') {
        await convertUmbraUiVideoToGif({ ...encoder, ...input, width: number('width') });
        mediaType = 'gif';
      } else if (kind === 'watermark') {
        mediaType = await applyUmbraUiWatermark({
          ...encoder, ...input, watermarkPath: assetPath, exportSettings, outputWidth: number('outputWidth'),
          placement: { x: number('x'), y: number('y'), scale: number('scale'), opacity: number('opacity') },
        });
      } else {
        let warnings: string[] = [];
        const detections = plan.autoDetect ? await detectUmbraUiCensorRegions({
          rootDir: ROOT_DIR, sourceDir: SOURCE_DIR, sourcePath, targets: plan.targets,
          threshold: form.has('detectionThreshold') ? number('detectionThreshold') : undefined,
          padding: form.has('detectionPadding') ? number('detectionPadding') : undefined,
          onWarnings: values => { warnings = values; },
        }) : [];
        const censored = await applyUmbraUiImageCensor({
          ...input, mode: plan.mode, overlayPath: plan.mode === 'overlay' ? assetPath : undefined,
          regions: plan.regions, autoRegions: detections, mosaicSize: number('mosaicSize'), exportSettings,
        });
        mediaType = 'image';
        review = { censored, galleryTags: [censored ? 'censored' : 'uncensored'], warnings, detections };
      }
      signal.throwIfAborted();
      const prefix = extension === '.gif' ? 'gif-sequence' : extension === '.mp4' ? 'video-sequence' : 'image-sequence';
      const published = await publishUmbraUiMediaToolSequencePath(
        outputFolder, prefix, extension, number('sequenceNumber'), renderedPath, signal,
      );
      reserved = published;
      signal.throwIfAborted();
      const { outputPath, filename } = published;
      if (review) {
        const stat = await fs.stat(outputPath);
        signal.throwIfAborted();
        await galleryDb.upsertFolderFiles(dirname(outputPath), [{
          path: outputPath, folderPath: dirname(outputPath), name: filename, type: 'image',
          size: stat.size, createdMs: stat.birthtimeMs || stat.mtimeMs, modifiedMs: stat.mtimeMs,
        }], review.galleryTags);
      }
      recordGeneratedMediaOutputs([{ path: outputPath }]);
      reserved = undefined;
      const links = await mediaToolFiles.links(outputPath, allowExternal);
      return json({ success: true, path: toClientPath(outputPath), filename, mediaType, ...links, ...review });
    } catch (error: any) {
      console.error(`[UmbraUI Media Tools] ${label} failed:`, error);
      return json({ success: false, error: String(error?.message || error || failure) }, 400);
    } finally {
      if (reserved) await removeUmbraUiMediaToolOutputIfUnchanged(reserved);
      await fs.rm(workDirectory, { recursive: true, force: true }).catch(() => undefined);
      lease?.release();
    }
  };
}

async function collectUmbraUiUpscaleFolderFiles(folderPath: string, maximum: number): Promise<string[]> {
  const results: string[] = [];
  const pending = [folderPath];
  while (pending.length > 0) {
    const current = pending.pop()!;
    const entries = await fs.readdir(current, { withFileTypes: true });
    entries.sort((left, right) => left.name.localeCompare(right.name, undefined, { sensitivity: 'base', numeric: true }));
    for (let index = entries.length - 1; index >= 0; index -= 1) {
      const entry = entries[index];
      const action = upscaleFolderEntry(entry.isSymbolicLink(), entry.isDirectory(), entry.isFile(), upscaleImageName(entry.name));
      if (action === 'skip') continue;
      const fullPath = join(current, entry.name);
      if (action === 'descend') {
        pending.push(fullPath);
        continue;
      }
      results.push(fullPath);
      if (results.length > maximum) {
        throw new Error(`Upscale folders are limited to ${maximum} images per job.`);
      }
    }
  }
  return results.sort((left, right) => left.localeCompare(right, undefined, { sensitivity: 'base', numeric: true }));
}

async function handleNativeMediaFileBrowse(req: Request): Promise<Response> {
  try {
    const body = await req.json().catch(() => ({})) as Record<string, unknown>;
    const fallback = resolvePathCandidate(getDefaultOutputRootPath()) || ROOT_DIR;
    const paths = await hostSelection.files(body, fallback, req.signal);
    return json(await mediaToolFiles.hostPreviews(paths, req.signal));
  } catch (error: any) {
    return json({ error: String(error?.message || error || 'File picker failed.') }, 500);
  }
}

async function handleNativeFolderBrowse(req: Request, defaultTitle: string): Promise<Response> {
  try {
    const body = await req.json().catch(() => ({})) as Record<string, unknown>;
    const resolveStart = (path: string) => resolvePath(path, { allowOutsideRoot: true })?.fullPath;
    const fallback = resolveStart(getDefaultOutputRootPath()) || join(ROOT_DIR, COMFY_OUTPUT_ROOT);
    return json({ path: await hostSelection.folder(body, defaultTitle, fallback, resolveStart, req.signal) });
  } catch (error: any) {
    console.error('[Native Folder Picker] Failed:', error);
    return json({ error: String(error?.message || error || 'Folder picker failed.') }, 500);
  }
}

async function handleUmbraUiUpscaleStage(req: Request): Promise<Response> {
  try {
    const form = await req.formData();
    const folder = umbraUiUpscaleStagingStore.batchFolder(form.get('batchId'));
    if (!folder) return json({ success: false, error: 'Invalid upscale staging batch.' }, 400);
    const { batchId, path: batchFolder } = folder;
    const file = form.get('file') as any;
    const safeName = await upscaleStageName(file, Number(form.get('index')));
    const displayName = String(form.get('displayName') || file.name).trim().slice(0, 500) || file.name;
    const targetPath = resolve(join(batchFolder, safeName));
    const rel = relative(batchFolder, targetPath);
    if (!rel || rel.startsWith('..') || isAbsolute(rel)) throw new Error('Invalid upscale staging path.');
    await umbraUiUpscaleStagingStore.write(targetPath, Buffer.from(await file.arrayBuffer()));
    return json({ success: true, batchId, staged: { path: toClientPath(targetPath), name: displayName } });
  } catch (error: any) {
    return json({ success: false, error: String(error?.message || error || 'Failed to stage upscale image.') }, 400);
  }
}

async function handleUmbraUiUpscaleStageCleanup(req: Request): Promise<Response> {
  try {
    const body = await req.json().catch(() => ({})) as Record<string, unknown>;
    const folder = umbraUiUpscaleStagingStore.batchFolder(body.batchId);
    if (!folder) return json({ success: false, error: 'Invalid upscale staging batch.' }, 400);
    await umbraUiUpscaleStagingStore.cleanupBatch(folder.path);
    return json({ success: true });
  } catch (error: any) {
    return json({ success: false, error: String(error?.message || error || 'Failed to clean upscale staging files.') }, 400);
  }
}

async function handleUmbraUiUpscaleSubmit(req: Request, allowCustomOutputFolder: boolean): Promise<Response> {
  let stagingLeases = new Map<string, UmbraUiUpscaleStagingLease>();
  let accepted = false;
  try {
    const form = await req.formData();
    const requestedOutputFolder = String(form.get('outputFolder') || '').trim();
    let outputFolder = await resolveUmbraPinnedTaskFolder(form.get('pinnedOutputFolder'), settingsManager.getAppSettings()['library.pinnedFolders'], resolvePathCandidate, 'Upscaled', getGalleryTransferAllowedRoots());
    const outputPolicy = upscaleOutputPolicy(requestedOutputFolder, !!outputFolder, allowCustomOutputFolder,
      isAbsolutePathInput(requestedOutputFolder));
    if (outputPolicy === 'forbidden') {
      return json({ success: false, error: 'Custom upscale output folders can only be selected from the host PC.' }, 403);
    }
    if (outputPolicy === 'custom') {
      outputFolder = resolve(requestedOutputFolder);
      if (!(await fs.stat(outputFolder).catch(() => null))?.isDirectory()) {
        throw new Error('The selected upscale output folder is unavailable.');
      }
    }
    const { paths, folders, staged, files, settings } = await readUpscaleForm(form);

    const sources: UmbraUiUpscaleSource[] = [];
    const seenPaths = new Set<string>();
    const stagedPaths: string[] = [];
    const uploadRoot = resolve(UMBRA_UI_UPSCALE_UPLOAD_ROOT);
    const authorizeSourcePath = allowCustomOutputFolder
      ? null
      : await createGalleryPathAuthorizer(getGalleryTransferAllowedRoots());
    const addPathSource = async (fullPathInput: string, displayName = '', temporary = false, clientSourceId = '') => {
      let fullPath = resolve(fullPathInput);
      const requestedRelative = relative(uploadRoot, fullPath);
      const requestedStaged = !!requestedRelative && !requestedRelative.startsWith('..') && !isAbsolute(requestedRelative);
      const policy = upscalePathPolicy(temporary, requestedStaged, !!authorizeSourcePath, fullPathInput);
      if (policy === 'authorize') {
        const authorized = await authorizeSourcePath!(fullPath);
        if (!authorized) throw new Error(`Upscale source is outside Umbra's allowed folders: ${fullPathInput}`);
        fullPath = authorized;
      } else if (policy === 'realpath') {
        fullPath = await fs.realpath(fullPath);
      }
      const uploadRelative = relative(uploadRoot, fullPath);
      const key = process.platform === 'win32' ? fullPath.toLowerCase() : fullPath;
      const verdict = admitUpscaleSource('path', {
        name: fullPath, display: fullPathInput, count: sources.length, seen: seenPaths.has(key),
        present: !!(await fs.stat(fullPath).catch(() => null))?.isFile(),
        staged: !!uploadRelative && !uploadRelative.startsWith('..') && !isAbsolute(uploadRelative),
      });
      if (verdict === 'skip') return;
      const isStagedUpload = verdict === 'lease';
      seenPaths.add(key);
      if (isStagedUpload) stagedPaths.push(fullPath);
      sources.push({
        name: displayName || basename(fullPath),
        clientSourceId,
        // Preserve the absolute source for automatic output placement. A client-relative
        // path would resolve from resources/app in packaged builds.
        sourcePath: isStagedUpload ? '' : fullPath,
        ...(isStagedUpload ? {
          read: () => stagingLeases.get(fullPath)!.read(),
          cleanup: () => stagingLeases.get(fullPath)!.cleanup(),
        } : { read: () => fs.readFile(fullPath) }),
      });
    };
    for (const { path: rawPath, clientSourceId } of paths) {
      const resolved = resolvePath(rawPath, { allowOutsideRoot: true });
      if (!resolved) {
        throw new Error(`Upscale source is outside Umbra's allowed folders: ${rawPath}`);
      }
      await addPathSource(resolved.fullPath, '', false, clientSourceId);
    }
    for (const rawFolder of folders) {
      const resolved = resolvePath(rawFolder, { allowOutsideRoot: true });
      const folderPath = resolved && authorizeSourcePath ? await authorizeSourcePath(resolved.fullPath) : resolved?.fullPath;
      const directory = !!folderPath && !!(await fs.stat(folderPath).catch(() => null))?.isDirectory();
      requireUpscaleFolder(folderPath, directory, rawFolder);
      const folderFiles = await collectUmbraUiUpscaleFolderFiles(folderPath, upscaleFolderBudget(sources.length));
      for (const folderFile of folderFiles) await addPathSource(folderFile);
    }
    for (const entry of staged) {
      const stagedPath = isAbsolute(entry.path)
        ? entry.path
        : resolvePath(entry.path, { allowOutsideRoot: true })?.fullPath || '';
      if (!stagedPath) throw new Error(`Staged upscale source was not found: ${entry.path}`);
      await addPathSource(stagedPath, entry.name, true, entry.clientSourceId);
    }
    for (const file of files) {
      admitUpscaleSource('file', { name: file.name, count: sources.length });
      sources.push({ name: file.name, read: () => file.arrayBuffer() });
    }
    requireUpscaleSources(sources.length, true);

    stagingLeases = await umbraUiUpscaleStagingStore.claim(stagedPaths);
    const job = await umbraUiUpscaleService.submit(sources, { ...settings, outputFolder });
    accepted = true;
    return json({ success: true, job });
  } catch (error: any) {
    if (!accepted) {
      for (const lease of stagingLeases.values()) await lease.release();
    }
    return json({ success: false, error: String(error?.message || error || 'Failed to queue upscale job.') }, 400);
  }
}

function handleUmbraUiUpscaleJob(path: string): Response {
  const jobId = decodeURIComponent(path.slice('/api/umbra-ui/upscale/jobs/'.length)).trim();
  if (!jobId) return json({ success: false, error: 'Upscale job id is required.' }, 400);
  const job = umbraUiUpscaleService.getJob(jobId);
  if (!job) return json({ success: false, error: 'Upscale job was not found.' }, 404);
  return json({ success: true, job });
}

function toIsoString(value: unknown, fallback: string): string {
  const candidate = String(value || '').trim();
  if (!candidate) return fallback;
  const parsed = Date.parse(candidate);
  return Number.isFinite(parsed) ? new Date(parsed).toISOString() : fallback;
}

function createPPCardId(): string {
  try {
    return crypto.randomUUID();
  } catch {
    return `pp-card-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
  }
}

function createPPSlotId(type: PowerPrompterCardType, label?: string): string {
  const normalizedLabel = cardSlotSlug(String(label || type)) || String(type);
  try {
    return `pp-slot-${normalizedLabel}-${crypto.randomUUID()}`;
  } catch {
    return `pp-slot-${normalizedLabel}-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
  }
}

function createPPCardNode(
  type: PowerPrompterCardType,
  label: string,
  text: string,
  order: number,
  nowIso = new Date().toISOString(),
  slotId?: string
): PowerPrompterCardNode {
  const resolvedLabel = String(label || '').trim() || (type === 'custom' ? 'Custom' : type[0].toUpperCase() + type.slice(1));
  return {
    id: createPPCardId(),
    slotId: String(slotId || '').trim() || createPPSlotId(type, resolvedLabel),
    type,
    label: resolvedLabel,
    variantName: '',
    variantTags: [],
    skipVariant: false,
    text: String(text || ''),
    randomEnabled: false,
    randomSetIds: [],
    queueEnabled: true,
    queueSetIds: [1],
    queueSetOrders: { '1': order },
    queueTraversalRole: 'cycle',
    queueCycleWeights: {},
    wildcardRerolls: 1,
    wildcardHoldSelections: {},
    wildcardContextEnabled: false,
    chainLinks: [],
    blockLinks: [],
    order,
    createdAt: nowIso,
    updatedAt: nowIso,
  };
}

function createDefaultPPCardDocument(filePath: string | null): PowerPrompterCardDocument {
  const nowIso = new Date().toISOString();
  return {
    version: 1,
    file: filePath,
    createdAt: nowIso,
    updatedAt: nowIso,
    modelType: '',
    modelColor: '#38bdf8',
    pipeline: normalizeUmbraUiPipelineSelection(null),
    activeQueueSet: 1,
    styleSeedMode: 'same',
    generation: normalizePPGenerationControls(null),
    cards: [
      createPPCardNode('character', 'Character', '', 0, nowIso),
      createPPCardNode('location', 'Location', '', 1, nowIso),
      createPPCardNode('expression', 'Expression', '', 2, nowIso),
      createPPCardNode('action', 'Action', '', 3, nowIso),
      createPPCardNode('style', 'Style', '', 4, nowIso),
    ],
    deletedCardGroups: {},
  };
}

async function normalizePPCardDocument(rawDoc: unknown, filePath: string | null): Promise<PowerPrompterCardDocument> {
  const nowIso = new Date().toISOString();
  if (!rawDoc || typeof rawDoc !== 'object') return createDefaultPPCardDocument(filePath);

  const doc = rawDoc as Partial<PowerPrompterCardDocument>;
  const activeQueueSet = clampPPQueueSetId(doc.activeQueueSet);
  const rawCards = Array.isArray(doc.cards) ? doc.cards : [];
  const inputs = Array.from(rawCards, entry => {
    const card = (entry || {}) as Partial<PowerPrompterCardNode>;
    return {
      card, id: String(card.id || '').trim() || createPPCardId(), createdAt: toIsoString(card.createdAt, nowIso),
    };
  });
  const rules = await planCardRules(inputs, activeQueueSet, PP_MAX_QUEUE_SETS);
  const layout = await savedCardLayout(inputs, rules, doc.modelType, doc.modelColor);
  const plan = cardDocumentPlan(inputs.length, layout, doc.styleSeedMode, doc.deletedCardGroups);
  const normalizedCards: PowerPrompterCardNode[] = inputs.map(({ card, id, createdAt }, idx) => {
    const rule = rules[idx];
    const type = rule.type;
    const resolvedLabel = layout.labels[idx];
    return {
      id,
      slotId: String(card.slotId || '').trim() || createPPSlotId(type, resolvedLabel),
      type,
      utilityKind: rule.utilityKind,
      label: resolvedLabel,
      variantName: layout.variants[idx],
      variantTags: rule.variantTags,
      skipVariant: (card as any).skipVariant === true,
      text: String(card.text || ''),
      randomEnabled: card.randomEnabled === true,
      randomSetIds: rule.randomSetIds,
      queueEnabled: rule.queueEnabled,
      queueSetIds: rule.queueSetIds,
      queueSetOrders: rule.queueSetOrders,
      queueTraversalRole: rule.queueTraversalRole,
      queueCycleWeights: rule.queueCycleWeights,
      wildcardRerolls: rule.wildcardRerolls,
      wildcardHoldSelections: normalizeUmbraWildcardHoldSelections((card as any).wildcardHoldSelections),
      wildcardContextEnabled: (card as any).wildcardContextEnabled === true,
      chainLinks: rule.chainLinks,
      blockLinks: rule.blockLinks,
      order: idx,
      createdAt,
      updatedAt: toIsoString(card.updatedAt, nowIso),
    };
  });

  // The layout plan refers to original slots, including for duplicate IDs.
  // Generate fresh UUIDs only after all the slot IDs have been allocated.
  if (layout.duplicates.length) {
    const reserved = new Set(inputs.map(input => input.id));
    for (const index of layout.duplicates) {
      let id = createPPCardId();
      while (reserved.has(id)) id = createPPCardId();
      reserved.add(id);
      normalizedCards[index].id = id;
    }
  }
  const sorted = plan.useDefaults ? createDefaultPPCardDocument(filePath).cards : layout.indices.map((index, order) => {
    const card = normalizedCards[index];
    card.order = order;
    return card;
  });

  const generation = normalizePPGenerationControls(doc.generation);
  const legacyModelFamily = layout.model;
  const pipeline = normalizeUmbraUiPipelineSelection((doc as any).pipeline, {
    feature: 'txt2img',
    modelFamily: legacyModelFamily,
    modelSource: generation.modelType,
  });

  return {
    version: 1,
    file: filePath,
    createdAt: toIsoString(doc.createdAt, nowIso),
    updatedAt: toIsoString(doc.updatedAt, nowIso),
    modelType: pipeline.modelFamily,
    modelColor: layout.color,
    pipeline,
    activeQueueSet,
    styleSeedMode: plan.styleSeedMode,
    generation,
    cards: sorted,
    deletedCardGroups: plan.deletedCardGroups,
  };
}

function parsePPCardJson(raw: string): unknown {
  return JSON.parse(String(raw || '').replace(/^\uFEFF/, ''));
}

function importLegacyPromptToPPCardDocument(text: string, filePath: string | null): PowerPrompterCardDocument {
  const baseDoc = createDefaultPPCardDocument(filePath);
  const segments = splitLegacyPromptSegments(text);
  const nowIso = new Date().toISOString();
  const cards = baseDoc.cards.map((card, idx) => ({ ...card, text: segments[idx] || '', updatedAt: nowIso }));

  if (segments.length > cards.length) {
    const firstNewCard = cards.length;
    for (let idx = firstNewCard; idx < segments.length; idx += 1) {
      cards.push(createPPCardNode('custom', `Custom ${idx - firstNewCard + 1}`, segments[idx], idx, nowIso));
    }
  }

  return { ...baseDoc, updatedAt: nowIso, generation: normalizePPGenerationControls(baseDoc.generation), cards };
}

async function resolvePPPromptFile(filePath: string): Promise<{ filePath: string; fullPath: string; sidecarPath: string } | null> {
  const normalizedPath = String(filePath || '').replace(/\\/g, '/').trim();
  const isTxt = normalizedPath.toLowerCase().endsWith('.txt');
  const isJsonDoc = normalizedPath.toLowerCase().endsWith('.ppcards.json');
  if (!normalizedPath || (!isTxt && !isJsonDoc)) return null;

  const resolved = await resolveRequestPath(normalizedPath);
  if (!resolved) return null;

  const relativeFromPrompts = relative(PP_PROMPTS_ROOT_ABS, resolved.fullPath).replace(/\\/g, '/');
  if (!relativeFromPrompts || relativeFromPrompts.startsWith('..') || isAbsolute(relativeFromPrompts)) {
    return null;
  }

  return {
    filePath: resolved.relativePath.replace(/\\/g, '/'),
    fullPath: resolved.fullPath,
    sidecarPath: isJsonDoc ? resolved.fullPath : `${resolved.fullPath}${PP_CARD_DOC_EXT}`,
  };
}

async function loadPPCardDocumentForFile(filePath: string): Promise<{ document: PowerPrompterCardDocument; fromSidecar: boolean; healed: boolean; }> {
  const resolved = await resolvePPPromptFile(filePath);
  if (!resolved) {
    throw new Error('Invalid Power Prompter file path');
  }
  const isJsonDoc = resolved.fullPath.toLowerCase().endsWith(PP_CARD_DOC_EXT);

  const source = await readCardSource(resolved.sidecarPath).catch(missingCard);
  if (source) {
    try {
      const parsed = parsePPCardJson(source.bytes.toString('utf8'));
      const normalized = await normalizePPCardDocument(parsed, resolved.filePath);
      return {
        document: normalized,
        fromSidecar: true,
        healed: false,
      };
    } catch (error) {
      if (error instanceof CardRuleError) throw error;
      console.warn('[PowerPrompter] Failed to read card document:', error);
      const healed = await healPPCardDocumentFromBackup(resolved.filePath, resolved.sidecarPath, source);
      if (healed) {
        return {
          document: healed,
          fromSidecar: true,
          healed: true,
        };
      }
      if (isJsonDoc) {
        await quarantineCorruptPPCardDocument(resolved.sidecarPath, 'load-parse-failed', source);
        throw new Error('Power Prompter card file is corrupt and no valid backup was found.');
      }
      console.warn('[PowerPrompter] Falling back to legacy text import after sidecar read failure.');
    }
  }

  if (isJsonDoc) {
    return {
      document: createDefaultPPCardDocument(resolved.filePath),
      fromSidecar: false,
      healed: false,
    };
  }

  const text = (await fs.readFile(resolved.fullPath, 'utf-8').catch(missingCard)) ?? '';
  return {
    document: importLegacyPromptToPPCardDocument(text, resolved.filePath),
    fromSidecar: false,
    healed: false,
  };
}

interface PPCardDocumentSaveOptions {
  forceOverwrite?: boolean;
  expectedStorage?: {
    file: string; token: string | null; mode: 'create' | 'detached' | 'card'; dirty?: boolean;
  };
}

interface PPCardDocumentSafetySummary {
  cardCount: number;
  nonEmptyCardCount: number;
  serializedBytes: number;
}

function summarizePPCardDocumentForSafety(document: PowerPrompterCardDocument, serializedBytes?: number): PPCardDocumentSafetySummary {
  const cards = Array.isArray(document.cards) ? document.cards : [];
  return {
    cardCount: cards.length,
    nonEmptyCardCount: cards.filter((card) => String(card?.text || '').trim().length > 0).length,
    serializedBytes: Number.isFinite(Number(serializedBytes)) && Number(serializedBytes) >= 0
      ? Math.floor(Number(serializedBytes))
      : Buffer.byteLength(JSON.stringify(document), 'utf8'),
  };
}

function getPPCardBackupBucket(filePath: string): string {
  const normalized = String(filePath || '').replace(/\\/g, '/').trim() || 'card';
  const base = basename(normalized).replace(/\.ppcards\.json$/i, '').replace(/\.txt$/i, '') || 'card';
  const safeBase = outputSegment(base, 'backup') || 'card';
  const hash = createHash('sha1').update(normalized).digest('hex').slice(0, 10);
  return `${safeBase}-${hash}`;
}

async function findLatestValidPPCardBackup(filePath: string): Promise<{ raw: string; document: PowerPrompterCardDocument; backupPath: string } | null> {
  const bucketDir = join(PP_CARD_BACKUP_DIR, getPPCardBackupBucket(filePath));
  const sorted = await cardBackups(bucketDir, false).catch(() => []);
  for (const backupPath of sorted) {
    try {
      const raw = (await readCardSource(backupPath)).bytes.toString('utf8');
      if (isProbablyNullFilledPPCard(raw)) continue;
      const document = await normalizePPCardDocument(parsePPCardJson(raw), filePath);
      if (!Array.isArray(document.cards) || document.cards.length <= 0) continue;
      return { raw, document, backupPath };
    } catch (error) {
      if (error instanceof CardRuleError) throw error;
      // Keep walking older backups; one bad backup should not block recovery.
    }
  }

  return null;
}

async function healPPCardDocumentFromBackup(
  filePath: string, targetPath: string, source: Awaited<ReturnType<typeof readCardSource>>,
): Promise<PowerPrompterCardDocument | null> {
  const backup = await findLatestValidPPCardBackup(filePath);
  if (!backup) return null;

  const serialized = JSON.stringify(backup.document, null, 2);
  await quarantineCorruptPPCardDocument(targetPath, 'healed-from-backup', source, serialized);
  console.warn('[PowerPrompter] Healed corrupt ppcard from backup', {
    file: filePath,
    backup: backup.backupPath,
  });
  return backup.document;
}

async function savePPCardDocumentForFile(
  filePath: string,
  document: unknown,
  options: PPCardDocumentSaveOptions = {}
): Promise<PowerPrompterCardDocument> {
  const resolved = await resolvePPPromptFile(filePath);
  if (!resolved) {
    throw new Error('Invalid Power Prompter file path');
  }

  const normalizedDoc = await normalizePPCardDocument(document, resolved.filePath);
  const nextSerialized = JSON.stringify(normalizedDoc, null, 2);
  const nextSummary = summarizePPCardDocumentForSafety(normalizedDoc, Buffer.byteLength(nextSerialized, 'utf8'));
  let existingRawForBackup: string | null = null;

  const previous = await readCardSource(resolved.sidecarPath).catch(missingCard);
  const existingRaw = previous?.bytes.toString('utf8') ?? null;
  if (existingRaw !== null) {
    let existingSummary: PPCardDocumentSafetySummary | null = null;
    try {
      const existingDoc = await normalizePPCardDocument(parsePPCardJson(existingRaw), resolved.filePath);
      existingRawForBackup = existingRaw;
      existingSummary = summarizePPCardDocumentForSafety(existingDoc, Buffer.byteLength(existingRaw, 'utf8'));
    } catch (error) {
      if (error instanceof CardRuleError) throw error;
      const existingBytes = previous!.bytes.length;
      existingSummary = {
        cardCount: 0,
        nonEmptyCardCount: 0,
        serializedBytes: existingBytes,
      };
    }

    if (!options.forceOverwrite && shouldBlockSuspiciousPPCardOverwrite(existingSummary, nextSummary)) {
      console.warn('[PowerPrompter] Blocked suspicious ppcard overwrite', {
        file: resolved.filePath,
        existing: existingSummary,
        next: nextSummary,
      });
      throw new Error('Refusing to overwrite a large Power Prompter card file with a tiny/default document. Reload the card before saving, or use an explicit replace action.');
    }
  }

  if (existingRawForBackup && existingRawForBackup !== nextSerialized) {
    await backupCard(join(PP_CARD_BACKUP_DIR, getPPCardBackupBucket(resolved.filePath)), existingRawForBackup).catch(error => {
      console.warn('[PowerPrompter] Failed to create ppcard backup before save:', error);
    });
  }
  // The native publisher rechecks the captured identity and content after staging.
  const expected = options.expectedStorage;
  if (expected) {
    assertPowerPrompterSessionFile(expected.file, resolved.filePath);
    const current = await getPowerPrompterCanonicalStorageToken(resolved);
    planPowerPrompterSessionWrite('commit', {
      intent: expected.mode === 'create' ? 'create-card' : '', active: expected.mode === 'card',
      force: options.forceOverwrite === true, dirty: expected.dirty, present: !!current, same: current === expected.token,
    });
  }
  try {
    await publishCard(resolved.sidecarPath, nextSerialized, expected?.mode === 'create' ? null : previous);
  } catch (error) {
    if (error instanceof CoreError && error.status === 409) {
      throw new PowerPrompterSessionConflictError(error.message);
    }
    throw error;
  }
  return normalizedDoc;
}

async function syncLegacyPPTextMirror(filePath: string, document: PowerPrompterCardDocument): Promise<void> {
  const resolved = await resolvePPPromptFile(filePath);
  if (!resolved || !resolved.fullPath.toLowerCase().endsWith('.txt')) return;
  try {
    await saveCardText(resolved.fullPath, composePowerPrompterDocumentPrompt(document));
  } catch (error) {
    // The sidecar is authoritative and was already committed. Keep the save successful.
    console.warn('[PowerPrompter] Failed to update legacy text mirror:', resolved.filePath, error);
  }
}

interface PowerPrompterDocumentSession {
  version: 1;
  file: string | null;
  document: PowerPrompterCardDocument | null;
  composedPrompt: string;
  revision: number;
  dirty: boolean;
  lastSavedAt: number;
  updatedAt: number;
  sourceClientId: string;
}

let powerPrompterDocumentSession: PowerPrompterDocumentSession = {
  version: 1,
  file: null,
  document: null,
  composedPrompt: '',
  revision: 0,
  dirty: false,
  lastSavedAt: 0,
  updatedAt: 0,
  sourceClientId: '',
};
let powerPrompterSessionStorageToken: string | null = null;
const mutatePowerPrompterDocumentSession = createPowerPrompterSessionGate();

function powerPrompterDocumentMessage(reason = 'snapshot', source = powerPrompterDocumentSession) {
  return {
    type: 'document_state',
    reason,
    // Every mutation publishes a normalized document. This object goes
    // straight to JSON serialization and is never handed to a writer.
    session: { ...source },
  };
}

async function readPersistedPowerPrompterDocumentSession(): Promise<PersistedPowerPrompterDocumentSession | null> {
  let raw: string;
  try {
    raw = await fs.readFile(PP_SESSION_STATE_PATH, 'utf-8');
  } catch (error: any) {
    if (error?.code === 'ENOENT') return null;
    throw new PowerPrompterSessionConflictError('The saved Power Prompter session could not be read. Its file was left untouched.');
  }
  try {
    const parsed = await parsePowerPrompterSessionRecord(JSON.parse(raw));
    if (parsed) return parsed;
  } catch {
    // Keep an invalid or incomplete recovery record for manual inspection.
  }
  throw new PowerPrompterSessionConflictError('The saved Power Prompter session is invalid. Its file was left untouched.');
}

async function persistPowerPrompterDocumentSessionSummary(
  session = powerPrompterDocumentSession,
  storageToken?: string | null,
): Promise<void> {
  await savePowerPrompterSessionRecord(PP_SESSION_STATE_PATH, session, storageToken);
}

/** Called while holding the session gate, including direct /session/open requests. */
async function restorePowerPrompterDirtySessionUnlocked(): Promise<PersistedPowerPrompterDocumentSession | null> {
  if (powerPrompterDocumentSession.document) return null;
  const persisted = await readPersistedPowerPrompterDocumentSession();
  if (!persisted?.dirty || !persisted.file) return persisted;
  const resolved = await resolvePPPromptFile(persisted.file);
  if (!resolved || resolved.filePath !== persisted.file) {
    throw new PowerPrompterSessionConflictError('A recovered Power Prompter draft has an invalid card path. The draft remains in the session file.');
  }
  const storageToken = await getPowerPrompterCanonicalStorageToken(resolved);
  const draft = getRestorablePowerPrompterDraft(persisted, resolved.filePath, storageToken);
  let alreadySaved: PowerPrompterCardDocument | null = null;
  if (!draft && storageToken?.startsWith('card:')) {
    try {
      const raw = await fs.readFile(resolved.sidecarPath, 'utf-8');
      const canonical = parsePPCardJson(raw);
      if (isPowerPrompterDirtyDraftAlreadySaved(persisted, resolved.filePath, canonical)) {
        alreadySaved = await normalizePPCardDocument(canonical, resolved.filePath);
      }
    } catch (error) {
      if (error instanceof CardRuleError) throw error;
      // Keep the dirty record when the card cannot be read or compared safely.
    }
  }
  const document = alreadySaved ?? (draft ? await normalizePPCardDocument(draft, resolved.filePath) : null);
  // Normalization can yield. A changed canonical file cannot be rebound to
  // an old draft, and an earlier comparison cannot retire that draft.
  const latest = document ? await getPowerPrompterCanonicalStorageToken(resolved) : null;
  const restore = sessionRecovery('commit', persisted, resolved.filePath, {
    present: !!latest, same: latest === storageToken, draft: !!draft, saved: !!alreadySaved,
  });
  if (!document || restore === 'stop') {
    throw new PowerPrompterSessionConflictError('A recovered Power Prompter draft conflicts with the card on disk. The draft remains in the session file.');
  }
  powerPrompterDocumentSession = {
    version: 1,
    file: resolved.filePath,
    document,
    composedPrompt: composePowerPrompterDocumentPrompt(document),
    ...sessionClock(restore === 'clean' ? 'save' : 'restore', persisted),
    sourceClientId: '',
  };
  powerPrompterSessionStorageToken = storageToken;
  if (restore === 'clean') await persistPowerPrompterDocumentSessionSummary().catch(() => undefined);
  broadcastPowerPrompterDocumentSession(restore === 'clean' ? 'document_restored_after_save' : 'document_restored');
  return persisted;
}

function broadcastPowerPrompterDocumentSession(reason: string, preferredSourceWs?: ServerWebSocket<unknown> | null): void {
  sendPrompterEventToTargets(powerPrompterDocumentMessage(reason), preferredSourceWs);
}

async function openPowerPrompterDocumentSessionUnlocked(
  filePath: string,
  options: { sourceClientId?: string; preferredSourceWs?: ServerWebSocket<unknown> | null; reason?: string } = {}
): Promise<PowerPrompterDocumentSession> {
  await restorePowerPrompterDirtySessionUnlocked();
  const resolved = await resolvePPPromptFile(filePath);
  if (!resolved) throw new Error('Invalid Power Prompter file path');
  const isOpenFile = shouldReusePowerPrompterSession(
    powerPrompterDocumentSession.file, resolved.filePath, !!powerPrompterDocumentSession.document,
  );
  const current = powerPrompterDocumentSession;
  if (sessionOpen('inspect', isOpenFile, current.dirty) === 'reuse') return current;
  const before = await getPowerPrompterCanonicalStorageToken(resolved);
  const read = sessionOpen('read', isOpenFile, current.dirty, before, powerPrompterSessionStorageToken);
  if (read === 'conflict') throw new PowerPrompterSessionConflictError('The card file is missing. Its open session was preserved.');
  if (read === 'reuse') return current;
  assertPowerPrompterSessionCanOpen(current.file, resolved.filePath, current.dirty);
  let loaded = await loadPPCardDocumentForFile(resolved.filePath);
  let storageToken = await getPowerPrompterCanonicalStorageToken(resolved);
  let binding = sessionOpen('verify', isOpenFile, current.dirty, storageToken, before, loaded.healed);
  if (binding === 'reread') {
    const repaired = storageToken;
    loaded = await loadPPCardDocumentForFile(resolved.filePath);
    storageToken = await getPowerPrompterCanonicalStorageToken(resolved);
    binding = sessionOpen('verify', isOpenFile, current.dirty, storageToken, repaired);
  }
  if (binding !== 'bind') throw new PowerPrompterSessionConflictError('The card changed on disk. Reload it before saving.');
  const normalized = loaded.document;
  powerPrompterDocumentSession = {
    version: 1,
    file: normalized.file,
    document: normalized,
    composedPrompt: composePowerPrompterDocumentPrompt(normalized),
    ...sessionClock('save', current),
    sourceClientId: String(options.sourceClientId || '').trim(),
  };
  powerPrompterSessionStorageToken = storageToken;
  await persistPowerPrompterDocumentSessionSummary().catch(() => undefined);
  broadcastPowerPrompterDocumentSession(options.reason || 'document_opened', options.preferredSourceWs);
  return powerPrompterDocumentSession;
}

function openPowerPrompterDocumentSession(
  filePath: string,
  options: { sourceClientId?: string; preferredSourceWs?: ServerWebSocket<unknown> | null; reason?: string } = {}
): Promise<PowerPrompterDocumentSession> {
  return mutatePowerPrompterDocumentSession(() => openPowerPrompterDocumentSessionUnlocked(filePath, options));
}

async function ensurePowerPrompterDocumentSession(filePath?: string | null): Promise<PowerPrompterDocumentSession> {
  return mutatePowerPrompterDocumentSession(async () => {
    const persisted = await restorePowerPrompterDirtySessionUnlocked();
    const requestedFile = String(filePath || '').trim().replace(/\\/g, '/');
    if (requestedFile) {
      const resolved = await resolvePPPromptFile(requestedFile);
      if (!resolved) throw new Error('Invalid Power Prompter file path');
      if (!shouldReusePowerPrompterSession(powerPrompterDocumentSession.file, resolved.filePath, !!powerPrompterDocumentSession.document)) {
        const loaded = await loadPPCardDocumentForFile(resolved.filePath);
        const document = loaded.document;
        const now = Date.now();
        return {
          version: 1,
          file: resolved.filePath,
          document,
          composedPrompt: composePowerPrompterDocumentPrompt(document),
          ...sessionClock('preview', powerPrompterDocumentSession, now),
          sourceClientId: '',
        };
      }
      return powerPrompterDocumentSession;
    }

    if (powerPrompterDocumentSession.file && powerPrompterDocumentSession.document) {
      return powerPrompterDocumentSession;
    }

    const persistedFile = persisted?.file ? await resolvePPPromptFile(persisted.file) : null;
    const storage = persistedFile ? await getPowerPrompterCanonicalStorageToken(persistedFile) : null;
    if (persistedFile && sessionRecovery('selection', persisted, persistedFile.filePath, { present: !!storage }) === 'open') {
      return openPowerPrompterDocumentSessionUnlocked(persistedFile.filePath, { reason: 'document_restored' });
    }

    try {
      const preferences = await userConfig.read('powerprompter-ui') as Record<string, unknown> | null;
      const preferredFile = preferences && typeof preferences === 'object'
        ? String(preferences.currentFile || '').trim().replace(/\\/g, '/')
        : '';
      if (preferredFile) {
        return openPowerPrompterDocumentSessionUnlocked(preferredFile, { reason: 'document_restored_from_ui' });
      }
    } catch {
      // Ignore malformed legacy UI config; the session can still start empty.
    }

    return powerPrompterDocumentSession;
  });
}

async function updatePowerPrompterDocumentSession(
  filePath: string,
  document: unknown,
  options: {
    save?: boolean;
    expectedRevision?: unknown;
    intent?: string;
    forceOverwrite?: boolean;
    sourceClientId?: string;
    preferredSourceWs?: ServerWebSocket<unknown> | null;
    reason?: string;
  } = {}
): Promise<PowerPrompterDocumentSession> {
  return mutatePowerPrompterDocumentSession(async () => {
    await restorePowerPrompterDirtySessionUnlocked();
    const resolved = await resolvePPPromptFile(filePath);
    if (!resolved) throw new Error('Invalid Power Prompter file path');
    assertPowerPrompterSessionFile(powerPrompterDocumentSession.file, resolved.filePath);
    assertPowerPrompterSessionRevision(powerPrompterDocumentSession.revision, options.expectedRevision);
    const normalized = await normalizePPCardDocument(document, resolved.filePath);
    const current = powerPrompterDocumentSession;
    const now = Date.now();
    const token = await getPowerPrompterCanonicalStorageToken(resolved);
    const forceOverwrite = options.forceOverwrite === true;
    const plan = planPowerPrompterSessionWrite('update', {
      save: !!options.save, force: forceOverwrite, dirty: current.dirty, intent: String(options.intent || '').trim(),
      present: !!token, same: token === powerPrompterSessionStorageToken,
    });
    const timing = sessionClock(plan === 'draft' ? 'edit' : 'save', current, now);
    let savedDocument = normalized;
    let nextToken = token;
    if (plan === 'card') {
      savedDocument = await savePPCardDocumentForFile(resolved.filePath, normalized, {
        forceOverwrite, expectedStorage: { file: resolved.filePath, token, dirty: current.dirty, mode: plan },
      });
      // Capture the canonical identity before awaiting unrelated mirror I/O.
      nextToken = await getPowerPrompterCanonicalStorageToken(resolved);
      await syncLegacyPPTextMirror(resolved.filePath, savedDocument);
    }

    const nextSession: PowerPrompterDocumentSession = {
      version: 1,
      file: savedDocument.file || resolved.filePath,
      document: savedDocument,
      composedPrompt: composePowerPrompterDocumentPrompt(savedDocument),
      ...timing,
      sourceClientId: String(options.sourceClientId || '').trim(),
    };
    if (plan === 'draft') {
      // A live edit is acknowledged only after its full draft is recoverable.
      await commitPowerPrompterDirtySession(
        nextSession,
        token!,
        persistPowerPrompterDocumentSessionSummary,
        (session, token) => {
          powerPrompterDocumentSession = session;
          powerPrompterSessionStorageToken = token;
        },
      );
    } else {
      powerPrompterSessionStorageToken = nextToken;
      powerPrompterDocumentSession = nextSession;
      // The card file is already durable. A stale dirty draft cannot replay after
      // this write because its captured storage token no longer matches.
      await persistPowerPrompterDocumentSessionSummary().catch(() => undefined);
    }
    broadcastPowerPrompterDocumentSession(options.reason || (timing.dirty ? 'document_updated' : 'document_saved'), options.preferredSourceWs);
    return powerPrompterDocumentSession;
  });
}

async function publishPowerPrompterRawWrite(document: PowerPrompterCardDocument, reason: string): Promise<number> {
  const now = Date.now();
  const resolved = powerPrompterDocumentSession.file ? await resolvePPPromptFile(powerPrompterDocumentSession.file) : null;
  powerPrompterDocumentSession = advancePowerPrompterRawWriteSession(
    powerPrompterDocumentSession,
    now,
    { document, composedPrompt: composePowerPrompterDocumentPrompt(document) },
  );
  powerPrompterSessionStorageToken = resolved ? await getPowerPrompterCanonicalStorageToken(resolved) : null;
  await persistPowerPrompterDocumentSessionSummary().catch(() => undefined);
  broadcastPowerPrompterDocumentSession(reason);
  return powerPrompterDocumentSession.revision;
}

interface ClearPowerPrompterDocumentSessionOptions {
  expectedFile: string;
  expectedRevision: unknown;
  sourceClientId?: string;
  preferredSourceWs?: ServerWebSocket<unknown> | null;
  reason?: string;
}

async function clearPowerPrompterDocumentSessionUnlocked(options: ClearPowerPrompterDocumentSessionOptions): Promise<PowerPrompterDocumentSession> {
  await restorePowerPrompterDirtySessionUnlocked();
  const resolved = await resolvePPPromptFile(options.expectedFile);
  if (!resolved) throw new Error('Invalid Power Prompter file path');
  assertPowerPrompterSessionFile(powerPrompterDocumentSession.file, resolved.filePath);
  assertPowerPrompterSessionRevision(powerPrompterDocumentSession.revision, options.expectedRevision);
  const now = Date.now();
  const nextSession: PowerPrompterDocumentSession = {
    version: 1,
    file: null,
    document: null,
    composedPrompt: '',
    ...sessionClock('clear', powerPrompterDocumentSession, now),
    sourceClientId: String(options.sourceClientId || '').trim(),
  };
  // Clear has no canonical card write to invalidate an older draft.
  await persistPowerPrompterDocumentSessionSummary(nextSession);
  powerPrompterDocumentSession = nextSession;
  powerPrompterSessionStorageToken = null;
  broadcastPowerPrompterDocumentSession(options.reason || 'document_cleared', options.preferredSourceWs);
  return powerPrompterDocumentSession;
}

function clearPowerPrompterDocumentSession(options: ClearPowerPrompterDocumentSessionOptions): Promise<PowerPrompterDocumentSession> {
  return mutatePowerPrompterDocumentSession(() => clearPowerPrompterDocumentSessionUnlocked(options));
}

async function getPowerPrompterCardStorageRevision(resolved: { fullPath: string; sidecarPath: string }): Promise<string> {
  return (await getPowerPrompterCardStorageState(resolved)).revision;
}

async function loadPowerPrompterCardWithStorageRevision(resolved: { filePath: string; fullPath: string; sidecarPath: string }) {
  const before = await getPowerPrompterCardStorageState(resolved);
  if (!before.token) {
    throw new PowerPrompterSessionConflictError('The card file is missing. Refresh the file list before editing it.');
  }
  const loaded = await loadPPCardDocumentForFile(resolved.filePath);
  const after = await getPowerPrompterCardStorageState(resolved);
  if (sessionOpen('verify', false, false, after.token, before.token) !== 'bind') throw new PowerPrompterSessionConflictError();
  return { ...loaded, sessionRevision: null, storageRevision: after.revision };
}

async function readPowerPrompterCardForEditor(filePath: string) {
  if (!powerPrompterDocumentSession.document) {
    await mutatePowerPrompterDocumentSession(restorePowerPrompterDirtySessionUnlocked);
  }
  const resolved = await resolvePPPromptFile(filePath);
  if (!resolved) throw new Error('Invalid Power Prompter file path');
  if (powerPrompterDocumentSession.file !== resolved.filePath) {
    const detached = await loadPowerPrompterCardWithStorageRevision(resolved);
    // Another client may have opened and edited the same card without
    // touching its backing file during this read. Prefer the gated draft.
    if (!shouldReusePowerPrompterSession(powerPrompterDocumentSession.file, resolved.filePath, !!powerPrompterDocumentSession.document)) {
      return detached;
    }
  }
  return mutatePowerPrompterDocumentSession(async () => {
    if (shouldReusePowerPrompterSession(powerPrompterDocumentSession.file, resolved.filePath, !!powerPrompterDocumentSession.document)) {
      return {
        document: powerPrompterDocumentSession.document,
        fromSidecar: !powerPrompterDocumentSession.dirty,
        healed: false,
        sessionRevision: powerPrompterDocumentSession.revision,
        storageRevision: null,
      };
    }
    return loadPowerPrompterCardWithStorageRevision(resolved);
  });
}

async function savePowerPrompterCardFromEditor(
  filePath: string,
  document: unknown,
  options: { intent: string; expectedRevision: unknown; expectedStorageRevision: unknown; forceOverwrite: boolean; sourceClientId?: string },
) {
  return mutatePowerPrompterDocumentSession(async () => {
    await restorePowerPrompterDirtySessionUnlocked();
    const resolved = await resolvePPPromptFile(filePath);
    if (!resolved) throw new Error('Invalid Power Prompter file path');
    const current = powerPrompterDocumentSession;
    const active = shouldReusePowerPrompterSession(current.file, resolved.filePath, !!current.document);
    const { token, revision } = await getPowerPrompterCardStorageState(resolved);
    const mode = planPowerPrompterSessionWrite('editor', { intent: options.intent, active, present: !!token });
    assertPowerPrompterCardEditorRevision(current.file, resolved.filePath, !!current.document, current.revision, options.expectedRevision);
    if (mode === 'detached') {
      if (!token) throw new PowerPrompterSessionConflictError('The card file is missing. Refresh the file list before editing it.');
      assertPowerPrompterCardStorageRevision(revision, options.expectedStorageRevision);
    } else if (mode === 'card') {
      planPowerPrompterSessionWrite('commit', {
        active: true, force: options.forceOverwrite, present: !!token, same: token === powerPrompterSessionStorageToken,
      });
    } else if (mode !== 'create') throw new PowerPrompterSessionConflictError();
    // Validate that the next revision is representable before publishing
    // a card. A malformed recovered clock must never fail after the write.
    const timing = active ? sessionClock('save', current) : null;
    const saved = await savePPCardDocumentForFile(resolved.filePath, document, {
      forceOverwrite: options.forceOverwrite, expectedStorage: { file: resolved.filePath, token, mode },
    });
    const savedToken = active ? await getPowerPrompterCanonicalStorageToken(resolved) : null;
    await syncLegacyPPTextMirror(resolved.filePath, saved);
    if (!timing) return { document: saved, sessionRevision: null };

    powerPrompterDocumentSession = {
      version: 1,
      file: resolved.filePath,
      document: saved,
      composedPrompt: composePowerPrompterDocumentPrompt(saved),
      ...timing,
      sourceClientId: String(options.sourceClientId || 'sidebar-card-operation').trim(),
    };
    powerPrompterSessionStorageToken = savedToken;
    await persistPowerPrompterDocumentSessionSummary().catch(() => undefined);
    broadcastPowerPrompterDocumentSession('document_saved');
    return { document: saved, sessionRevision: powerPrompterDocumentSession.revision };
  });
}

interface PPApiWorkflowListItem {
  policyHold?: string | null;
  id: string;
  fileName: string;
  name: string;
  compatible: boolean;
  missing: string[];
  runtimeNodes: UmbraUiPipelineReadiness['runtime']['nodes'];
  mediaType: PowerPrompterMediaType;
  modelFamily?: string;
  umbraUiPipelines?: UmbraUiPipelineDescriptor[];
  resources: PPApiWorkflowResourceSelector[];
  videoFamily?: PowerPrompterVideoFamily;
  videoMode?: PowerPrompterVideoMode;
  updatedAt: number;
  size: number;
}

type PPApiWorkflowResourceKind = UmbraUiPipelineResourceKind;

interface PPApiWorkflowResourceSelector {
  id: string;
  label: string;
  kind: PPApiWorkflowResourceKind;
  nodeId: string;
  inputName: string;
  required: boolean;
  defaultValue: string;
  options: string[];
  order: number;
}

function sanitizePPApiWorkflowBaseName(rawName: unknown): string {
  const source = String(rawName || '').trim();
  const withoutExt = source.replace(/\.json$/i, '');
  const cleaned = outputSegment(withoutExt, 'workflow');
  return cleaned || `api-workflow-${Date.now()}`;
}

function parsePPApiWorkflowId(rawId: unknown): string {
  const normalized = String(rawId || '').trim();
  if (!normalized) return '';
  if (normalized.startsWith(PP_API_WORKFLOW_TARGET_PREFIX)) {
    return normalized.slice(PP_API_WORKFLOW_TARGET_PREFIX.length).trim();
  }
  return normalized;
}

function ensurePPApiWorkflowDir() {
  return seedBundledWorkflowDirectory(PP_BUNDLED_API_WORKFLOWS_DIR, PP_API_WORKFLOWS_DIR);
}

function resolvePPApiWorkflowFilePath(rawId: unknown): string | null {
  return resolvePPApiWorkflowFilePathInDirectory(rawId, PP_API_WORKFLOWS_DIR);
}

function resolvePPApiWorkflowFilePathInDirectory(rawId: unknown, directory: string): string | null {
  const fileName = workflowFileName(parsePPApiWorkflowId(rawId));
  if (!fileName) return null;
  const fullPath = join(directory, fileName);
  const rel = relative(directory, fullPath).replace(/\\/g, '/');
  if (!rel || rel.startsWith('..') || rel.includes('/')) return null;
  return fullPath;
}

function resolveBundledUmbraUiWorkflowFilePath(rawId: unknown): string | null {
  const fullPath = resolvePPApiWorkflowFilePathInDirectory(rawId, PP_BUNDLED_API_WORKFLOWS_DIR);
  if (!fullPath || !/^\[Umbra UI\].+\.json$/i.test(basename(fullPath))) return null;
  return fullPath;
}

type PPWorkflowDescription = Pick<PPApiWorkflowListItem,
  'mediaType' | 'modelFamily' | 'umbraUiPipelines' | 'resources' | 'videoFamily' | 'videoMode'>;

async function describePPApiWorkflow(
  rawDoc: unknown,
  includeResources = false,
  graph?: Record<string, unknown> | null,
): Promise<PPWorkflowDescription> {
  if (officialCaptureMetadata(rawDoc)) {
    const description = officialVideoWorkflows.describe(rawDoc);
    return { mediaType: 'video', modelFamily: description.name, resources: [], videoFamily: description.videoFamily, videoMode: description.videoMode };
  }
  const promptGraph = graph === undefined ? extractPPApiPromptGraph(rawDoc) : graph;
  if (!promptGraph) return { mediaType: 'image', resources: [] };
  return describePipelineGraph(promptGraph, includeResources);
}

const ppComfyNodeCatalog = new ComfyNodeCatalogCache(() => {
  const target = getComfyProxyTarget();
  const args = comfyProcess?.spawnargs ?? [];
  const portArg = args.indexOf('--port');
  const listenArg = args.indexOf('--listen');
  const owned = !comfyStopRequested && isManagedComfyTarget(target) && isChildProcessAlive(comfyProcess)
    && portArg >= 0 && Number(args[portArg + 1]) === target.port
    && listenArg >= 0 && args[listenArg + 1]?.replace(/^\[|\]$/g, '') === target.host.replace(/^\[|\]$/g, '');
  return { baseUrl: getComfyHttpBaseUrl(target), processId: owned ? `${comfyProcess!.pid}:${comfyStartTime}` : '' };
}, async (baseUrl, signal) => {
  const response = await fetch(`${baseUrl}/object_info`, { cache: 'no-store', signal });
  if (!response.ok) {
    await response.body?.cancel().catch(() => {});
    throw new Error(`ComfyUI catalog returned ${response.status}.`);
  }
  return response.json().catch(() => ({}));
});

const studioCatalog = createStudioCatalog({
  nodes: ppComfyNodeCatalog, fetch: (target, options) => fetch(target, options),
  snapshot: fetchCivitaiSnapshotByHash,
});

function getPPComfyObjectInfoForValidation(freshSince?: number) {
  return ppComfyNodeCatalog.read(freshSince);
}

interface PPApiWorkflowValidation {
  ok: boolean;
  missing: string[];
  graph: UmbraUiPipelineReadiness['graph'];
  runtimeNodes: UmbraUiPipelineReadiness['runtime']['nodes'];
  pipelineGraphIssues: Record<string, string[]>;
}

async function validatePPApiWorkflowDocument(
  rawDoc: unknown,
  availableComfyClassTypes: Set<string> | null = null,
  miniMaxH3Acceleration: MiniMaxH3AccelerationControls = {},
  profile?: PPWorkflowDescription,
  capabilities?: Awaited<ReturnType<typeof annotateUmbraUiPipelineCapabilities>>,
  originalGraph = extractPPApiPromptGraph(rawDoc),
): Promise<PPApiWorkflowValidation> {
  const promptGraph = originalGraph ? structuredClone(originalGraph) : null;
  if (!promptGraph) {
    return {
      ok: false,
      missing: ['prompt graph'],
      graph: { status: 'invalid', issues: ['prompt graph'] },
      runtimeNodes: { status: availableComfyClassTypes ? 'ready' : 'unverified', missing: [] },
      pipelineGraphIssues: {},
    };
  }
  const rewritten = await applyMiniMaxH3Acceleration(promptGraph, miniMaxH3Acceleration);
  const descriptor = profile ?? await describePPApiWorkflow(rawDoc, false, originalGraph);
  const video = descriptor.mediaType === 'video';
  return validateWorkflowGraph(promptGraph, descriptor.umbraUiPipelines || [], getUmbraUiPipelineValidationKey, {
    video, available: availableComfyClassTypes, roles: video ? Object.values(promptGraph).map(getPPApiNodeRole) : [],
  }, rewritten ? undefined : capabilities);
}

function formatUmbraUiQueueResourceIssue(issue: UmbraUiQueueResourceIssue): string {
  if (issue.type === 'selection_required') {
    return `${issue.label} selection is required before this pipeline can run.`;
  }
  if (issue.type === 'ambiguous') {
    return `${issue.label} "${issue.value}" is ambiguous. Choose an exact relative path${issue.matches.length > 0 ? ` (${issue.matches.join(', ')})` : ''}.`;
  }
  if (issue.type === 'missing') {
    if (issue.value === MINIMAX_H3_DEFAULT_VIDEO_VAE) {
      return 'MiniMax H3 INT8 Video VAE is not installed. Install MiniMax H3 INT8 Video VAE in Umbra Setup > Models, then refresh the catalog. An installed FP16 VAE can still be selected manually.';
    }
    return `${issue.label} "${issue.value}" is not installed in ComfyUI.`;
  }
  return `${issue.label} "${issue.value}" could not be verified against the live ComfyUI resource catalog.`;
}

async function createPPQueueValidationContext(freshSince = Date.now()) {
  // A catalog fetched while resolving this submission already includes its staged resources.
  const objectInfo = await getPPComfyObjectInfoForValidation(freshSince);
  return {
    availableClassTypes: objectInfo ? new Set(Object.keys(objectInfo)) : null,
    objectInfo,
    catalog: pipelineResourceCatalog(objectInfo),
    assertCurrent() {
      if (objectInfo && !ppComfyNodeCatalog.isCurrent(objectInfo)) {
        throw new Error('The ComfyUI node catalog changed during validation. Please retry.');
      }
    },
    // Share metadata only within this validation pass. Each generation
    // still validates its own model bindings and rebuilt H3/Omni graph.
    profiles: new WeakMap<LoadedPPApiWorkflow, {
      document: unknown; profile: PPWorkflowDescription; omni: boolean; checked: boolean;
    }>(),
  };
}

async function assertPPQueueExecutionReady(
  loaded: LoadedPPApiWorkflow,
  state: unknown,
  context?: Awaited<ReturnType<typeof createPPQueueValidationContext>>,
  freshSince = Date.now(),
) {
  const generations = listPPQueueGenerationInputs(state);
  const hold = firstVideoPolicyIssue(generations, getVideoRoutePolicy(), loaded.document);
  if (hold) throw new Error(hold);
  const validationContext = context || (officialCaptureMetadata(loaded.document) ? undefined : await createPPQueueValidationContext(freshSince));
  for (let index = 0; index < generations.length; index += 1) {
    if (index % 32 === 0) await new Promise<void>((resolve) => setTimeout(resolve, 0));
    await assertPPApiWorkflowExecutionReady(loaded, generations[index], validationContext);
  }
}

async function assertPPApiWorkflowExecutionReady(
  loaded: LoadedPPApiWorkflow,
  generationInput: unknown,
  context?: Awaited<ReturnType<typeof createPPQueueValidationContext>>,
): Promise<void> {
  assertVideoGenerationPolicy(generationInput, getVideoRoutePolicy(), loaded.document);
  const document = loaded.document;
  const requested = (generationInput as any)?.officialWorkflow;
  const captured = !!officialCaptureMetadata(document);
  const selection = requested != null || captured ? normalizeOfficialVideoWorkflowSelection(requested) : null;
  const route = workflowCapture(requested != null, captured, !!selection);
  if (route === 'reject') throw new Error('Official video jobs require an intact native capture and selection. No adapted fallback is available.');
  if (route === 'capture') {
    await compileOfficialVideoQueueCapture(document, selection!);
    return;
  }

  const validationContext = context || await createPPQueueValidationContext();
  const { profiles, availableClassTypes, objectInfo, catalog } = validationContext;
  let entry = profiles.get(loaded);
  if (!entry || entry.document !== document) {
    const graph = extractPPApiPromptGraph(document);
    const profile = await describePPApiWorkflow(document, false, graph);
    entry = { document, profile, omni: isLtx23OmniForgeWorkflow(graph || {}), checked: false };
    profiles.set(loaded, entry);
  }
  const generation = normalizePPGenerationControls(await bindPPGenerationToWorkflowVideo(
    generationInput, entry.profile, getUmbraUiVideoControlsSession,
  ));
  const current = () => {
    if (loaded.document !== document) throw new Error('The selected pipeline changed during validation. Please retry.');
    validationContext.assertCurrent();
  };
  const steps = workflowValidation(entry.omni, entry.checked,
    loaded.item.mediaType === 'image', !!loaded.selectedPipeline, generation);
  const video = generation.video!;
  for (const check of steps) {
    switch (check) {
      case 'omni': {
        const graph = await compileLtx23OmniForgeGraph(generation, 'Video generation');
        await assertLtx23OmniForgeRuntime(graph, objectInfo || {});
        await assertLtx23OmniForgeStagedMedia(graph, getComfyInputRootFast());
        const validation = await validatePPApiWorkflowDocument(graph, availableClassTypes);
        if (!validation.ok) throw new Error(`LTX OmniForge graph is invalid: ${validation.graph.issues.join(', ')}.`);
        break;
      }
      case 'omniLoras':
        current();
        await assertUmbraUiVideoLoraStackInstalled('ltx23', generation.video.loraStack, objectInfo);
        current();
        break;
      case 'graph':
      case 'acceleratedGraph': {
        const controls = check === 'acceleratedGraph' ? h3AccelerationControls(video) : {};
        const validation = await validatePPApiWorkflowDocument(document, availableClassTypes, controls, entry.profile);
        if (!validation.ok) {
          throw new Error(`Selected generation pipeline has an invalid graph: ${validation.graph.issues.join(', ') || 'unknown graph issue'}.`);
        }
        const nodeError = getUmbraUiRuntimeNodeExecutionError(validation.runtimeNodes);
        if (nodeError) throw new Error(nodeError);
        if (check === 'graph') entry.checked = true;
        break;
      }
      case 'h3': await assertMiniMaxH3Installed(video.minimaxH3, objectInfo); break;
      case 'loras': await assertUmbraUiVideoLoraStackInstalled(video.family, video.loraStack, objectInfo); break;
      case 'pin':
        await assertUmbraUiPinnedOutputAvailable(
          generation.outputFolder, settingsManager.getAppSettings()['library.pinnedFolders'],
          resolvePathCandidate, getGalleryTransferAllowedRoots(),
        );
        break;
      case 'resources': {
        const { values } = await bindPPWorkflow(loaded.item.resources, generation);
        current();
        const [issue] = listUmbraUiRequiredResourceIssues(loaded.item.resources, values, catalog);
        if (issue) throw new Error(formatUmbraUiQueueResourceIssue(issue));
        break;
      }
      case 'model': {
        const issue = getUmbraUiResourceSelectionIssue('primary-model', 'Primary model',
          loaded.selectedModelSource || generation.modelType, generation.checkpointName, catalog);
        if (issue) throw new Error(formatUmbraUiQueueResourceIssue(issue));
        break;
      }
      case 'upscale': {
        const issue = outputUpscaleIssue(loaded.selectedPipeline?.capabilities?.finalModelUpscale, generation.outputUpscale, catalog);
        if (issue) throw new Error(formatUmbraUiQueueResourceIssue(issue));
        break;
      }
    }
  }
}

function listPPQueueGenerationInputs(stateInput: unknown): unknown[] {
  const state = stateInput && typeof stateInput === 'object' ? stateInput as Record<string, unknown> : {};
  const generations = Array.isArray(state.generationByPrompt) ? state.generationByPrompt : [];
  return generations.length > 0 ? generations : [state.generation];
}

async function projectPPApiWorkflow(
  fileName: string,
  stat: NonNullable<Awaited<ReturnType<typeof readWorkflowFile>>>,
  objectInfo: Record<string, unknown> | null,
  classes: Set<string> | null,
): Promise<PPApiWorkflowListItem> {
  const parsed = stat.document;
  const graph = extractPPApiPromptGraph(parsed);
  const profile = await describePPApiWorkflow(parsed, true, graph);
  const capabilities = graph && profile.umbraUiPipelines
    ? await annotateUmbraUiPipelineCapabilities(graph, profile.umbraUiPipelines)
    : undefined;
  const validation = await validatePPApiWorkflowDocument(parsed, classes, {}, profile, capabilities, graph);
  const descriptor = attachUmbraUiPipelineReadiness(profile, validation, objectInfo);
  const hold = videoGraphPolicyIssue(parsed, getVideoRoutePolicy());
  return {
    ...workflowCatalogFile(fileName, validation, hold, sanitizePPApiWorkflowBaseName),
    runtimeNodes: validation.runtimeNodes,
    ...descriptor,
    updatedAt: stat.mtimeMs,
    size: stat.size,
  };
}

async function loadPPApiWorkflowFromFilePath(fullPath: string | null): Promise<LoadedPPApiWorkflow | null> {
  if (!fullPath) return null;
  const stat = await readWorkflowFile(fullPath);
  if (!stat) return null;
  const objectInfo = await getPPComfyObjectInfoForValidation();
  const classes = objectInfo ? new Set(Object.keys(objectInfo)) : null;
  const item = await projectPPApiWorkflow(basename(fullPath), stat, objectInfo, classes);
  return { item, document: stat.document };
}

async function loadPPApiWorkflowById(rawId: unknown): Promise<LoadedPPApiWorkflow | null> {
  return loadPPApiWorkflowFromFilePath(resolvePPApiWorkflowFilePath(rawId));
}

async function loadBundledUmbraUiWorkflowById(rawId: unknown): Promise<LoadedPPApiWorkflow | null> {
  return loadPPApiWorkflowFromFilePath(resolveBundledUmbraUiWorkflowFilePath(rawId));
}

async function listPPApiWorkflowsFromDirectory(
  directory: string,
  include: (fileName: string) => boolean = () => true,
): Promise<PPApiWorkflowListItem[]> {
  const entries = (await listWorkflowFiles(directory)).filter(include);
  if (!entries.length) return [];
  const objectInfo = await getPPComfyObjectInfoForValidation();
  const classes = objectInfo ? new Set(Object.keys(objectInfo)) : null;
  const items = await scanWorkflowCatalog('file', entries,
    file => readWorkflowFile(join(directory, file)),
    (file, stat) => projectPPApiWorkflow(file, stat, objectInfo, classes),
    officialCaptureMetadata);
  return orderWorkflowCatalog('file', items, item => item.name);
}

async function listPPApiWorkflows(): Promise<PPApiWorkflowListItem[]> {
  await ensurePPApiWorkflowDir();
  return listPPApiWorkflowsFromDirectory(PP_API_WORKFLOWS_DIR);
}

async function listBundledUmbraUiWorkflows(): Promise<PPApiWorkflowListItem[]> {
  return listPPApiWorkflowsFromDirectory(
    PP_BUNDLED_API_WORKFLOWS_DIR,
    (fileName) => /^\[Umbra UI\].+\.json$/i.test(fileName),
  );
}

async function listUmbraUiPipelines(): Promise<UmbraUiPipelineRegistryEntry[]> {
  return buildUmbraUiPipelineRegistry(await listBundledUmbraUiWorkflows());
}

async function resolveUmbraUiPipeline(
  featureInput: unknown,
  modelFamilyInput: unknown,
  modelSourceInput: unknown,
  restorePolicyHeld = false,
): Promise<{
  pipeline: UmbraUiPipelineRegistryEntry;
  loaded: LoadedPPApiWorkflow;
}> {
  return resolveWorkflowPipeline(featureInput, modelFamilyInput, modelSourceInput, restorePolicyHeld,
    listUmbraUiPipelines, loadBundledUmbraUiWorkflowById);
}

function getUmbraUiPipelineRequestFromQueueState(stateInput: unknown): {
  feature: UmbraUiPipelineFeature | null;
  modelFamily: string;
  modelSource: PowerPrompterModelType;
} {
  const state = stateInput && typeof stateInput === 'object' ? stateInput as Record<string, unknown> : {};
  const generation = Array.isArray(state.generationByPrompt) && state.generationByPrompt[0] && typeof state.generationByPrompt[0] === 'object'
    ? state.generationByPrompt[0] as Record<string, unknown>
    : state.generation && typeof state.generation === 'object'
      ? state.generation as Record<string, unknown>
      : {};
  const pipeline = normalizeUmbraUiPipelineSelection(state.pipeline, {
    feature: normalizeUmbraUiPipelineFeature(state.umbraUiFeature || state.pipelineFeature) || 'txt2img',
    modelFamily: String(state.modelFamily || state.ppcardModelType || state.documentModelType || ''),
    modelSource: preferences.modelType(generation.modelType ?? generation.model_type),
  });
  return {
    feature: normalizeUmbraUiPipelineFeature(
      pipeline.feature
      || state.umbraUiFeature
      || state.pipelineFeature
      || generation.outputMode
      || (String(generation.mediaType || '').trim().toLowerCase() === 'video' ? (generation as any)?.video?.mode : 'txt2img'),
    ),
    modelFamily: String(
      pipeline.modelFamily
      || state.modelFamily
      || state.ppcardModelType
      || state.documentModelType
      || (generation as any).modelFamily
      || '',
    ).trim(),
    modelSource: preferences.modelType(pipeline.modelSource || (generation.modelType ?? generation.model_type)),
  };
}

function getPowerPrompterPipelineSelection(
  stateInput: unknown,
  loaded?: LoadedPPApiWorkflow | null,
): UmbraUiPipelineSelection {
  if (loaded && officialCaptureMetadata(loaded.document)) {
    const description = officialVideoWorkflows.describe(loaded.document);
    return normalizeUmbraUiPipelineSelection({ feature: description.videoMode === 'reference_to_video' ? 'ref2vid' : description.videoMode === 'image_to_video' ? 'img2vid' : 'txt2vid', modelFamily: description.name, modelSource: 'unet' });
  }
  const request = getUmbraUiPipelineRequestFromQueueState(stateInput);
  return normalizeUmbraUiPipelineSelection({
    feature: loaded?.selectedPipeline?.feature || request.feature || 'txt2img',
    modelFamily: loaded?.selectedPipeline?.modelFamily || request.modelFamily,
    modelFamilyKey: loaded?.selectedPipeline?.modelFamilyKey,
    modelSource: loaded?.selectedModelSource || request.modelSource,
  });
}

async function loadRequestedPowerPrompterPipeline(state: unknown, restorePolicyHeld = false): Promise<LoadedPPApiWorkflow> {
  const generations = listPPQueueGenerationInputs(state);
  const selected = selectedQueueCapture(generations);
  if (selected) {
    const document = await officialVideoWorkflows.load(selected);
    const description = officialVideoWorkflows.describe(document);
    return { document, item: { id: selected.captureId, fileName: `${selected.captureId}.json`, name: description.name, compatible: true, missing: [], runtimeNodes: { status: 'unverified', missing: [] }, mediaType: 'video', modelFamily: description.name, resources: [], videoFamily: description.videoFamily, videoMode: description.videoMode, updatedAt: (document as any).umbra_official_workflow.capturedAt, size: Buffer.byteLength(JSON.stringify(document)) } };
  }
  const request = getUmbraUiPipelineRequestFromQueueState(state);
  const resolved = await resolveUmbraUiPipeline(request.feature, request.modelFamily, request.modelSource, restorePolicyHeld);
  return resolved.loaded;
}


// Server-normalized cards always have a variant name. Persisted deleted groups
// remain opaque until the document importer checks their version.
interface PowerPrompterCardNode extends SharedCardNode {
  variantName: string;
}

interface PowerPrompterCardDocument extends Omit<SharedCardDocument, 'generation' | 'deletedCardGroups'> {
  generation: PowerPrompterGenerationControls;
  cards: PowerPrompterCardNode[];
  deletedCardGroups?: Record<string, unknown>;
}

type PowerPrompterQueueMode = 'prompt' | 'selected' | 'variants';
type PowerPrompterQueueTargetType = 'pipeline';

interface PowerPrompterQueueSnapshot {
  version: 1;
  snapshotSchemaVersion?: number;
  savedAt: number;
  file: string | null;
  mode: PowerPrompterQueueMode;
  activeSetId: number;
  queueTargetType: PowerPrompterQueueTargetType;
  targetBridgeId: string;
  requestIds: string[];
  prompts: string[];
  promptEntries?: unknown[];
  promptSetIds: number[];
  promptOutputSubfolders: string[];
  promptStyleNames: string[];
  promptSeedGroupIds: string[];
  generation: PowerPrompterGenerationControls;
  generationByPrompt: PowerPrompterGenerationControls[];
  randomApplied: boolean;
  paused: boolean;
  dispatchDelayMs: number;
  groupSnapshots?: PowerPrompterQueueGroupSnapshot[];
}

interface PowerPrompterQueueGroupSnapshot {
  id: string;
  requestId: string;
  label?: string;
  mode?: PowerPrompterQueueMode;
  activeSetId?: number;
  promptStartIndex: number;
  promptCount: number;
  promptIndices?: number[];
  editorSnapshot?: unknown;
  targetBridgeId?: string;
  file?: string | null;
  dispatchDelayMs?: number;
}

interface PowerPrompterSavedQueueDocument {
  version: 1;
  id: string;
  name: string;
  savedAt: number;
  snapshot: PowerPrompterQueueSnapshot;
}

interface PowerPrompterQueueHistoryPreviewImage {
  id: string;
  path: string;
  name: string;
  type: 'image' | 'video' | 'gif';
  mediaKind?: string;
  promptIndex?: number;
  promptId?: string;
  setId?: number;
  modified?: number;
}

interface PowerPrompterQueueHistoryDocument {
  version: 1;
  id: string;
  requestId?: string;
  backendOwned?: boolean;
  name: string;
  createdAt: number;
  updatedAt: number;
  file: string | null;
  mode: PowerPrompterQueueMode;
  activeSetId: number;
  promptCount: number;
  completed: number;
  failed: number;
  canceled: number;
  promptStatuses?: PPQueueHistoryPromptStatus[];
  status: PowerPrompterQueueHistoryStatus;
  outputFolders: string[];
  previewImages: PowerPrompterQueueHistoryPreviewImage[];
  hasEditorSnapshot: boolean;
  snapshot: PowerPrompterQueueSnapshot;
}

let ppCatalog = new PowerPrompterCatalog();
let ppIndexingPromise: Promise<void> | null = null;

function normalizePPQueueMode(rawMode: unknown): PowerPrompterQueueMode {
  const normalized = String(rawMode || '').trim().toLowerCase();
  if (normalized === 'selected' || normalized === 'variants') return normalized;
  return 'prompt';
}

function hasPPQueueEditorSnapshot(rawSnapshot: unknown): boolean {
  if (!rawSnapshot || typeof rawSnapshot !== 'object') return false;
  const groupSnapshots = (rawSnapshot as any).groupSnapshots;
  return Array.isArray(groupSnapshots)
    && groupSnapshots.some((entry: any) => !!entry?.editorSnapshot && typeof entry.editorSnapshot === 'object');
}

async function normalizePPQueueSnapshot(rawSnapshot: unknown): Promise<PowerPrompterQueueSnapshot | null> {
  if (!rawSnapshot || typeof rawSnapshot !== 'object') return null;
  const snapshot = rawSnapshot as Partial<PowerPrompterQueueSnapshot>;
  const plan = await planQueueSnapshot(snapshot, PP_MAX_QUEUE_SETS);
  if (!plan) return null;
  const { prompts, sourceIndices, activeSetId, mode, promptSetIds, promptSeedGroupIds, requestIds, groupSnapshots } = plan;
  const fields = await savedSnapshotFields(snapshot, sourceIndices, prompts, groupSnapshots.length > 0);
  const { promptEntries, promptOutputSubfolders, promptStyleNames } = fields;
  const fallbackGeneration = normalizePPGenerationControls(
    (snapshot as any).generation ?? (snapshot.generationByPrompt || [])[sourceIndices[0]]
  );
  const generationByPrompt = normalizePromptRows(sourceIndices.map((sourceIndex) =>
    (snapshot.generationByPrompt || [])[sourceIndex] ?? fallbackGeneration
  ));
  const generation = generationByPrompt[0] || fallbackGeneration;
  return {
    version: 1,
    ...(fields.schema != null ? { snapshotSchemaVersion: fields.schema } : {}),
    savedAt: Number(snapshot.savedAt) || Date.now(),
    file: fields.file,
    mode,
    activeSetId,
    queueTargetType: 'pipeline',
    targetBridgeId: fields.targetBridgeId,
    requestIds,
    prompts,
    ...(promptEntries ? { promptEntries } : {}),
    promptSetIds,
    promptOutputSubfolders,
    promptStyleNames,
    promptSeedGroupIds,
    generation,
    generationByPrompt,
    randomApplied: snapshot.randomApplied === true,
    paused: snapshot.paused === true,
    dispatchDelayMs: fields.dispatchDelayMs,
    ...(groupSnapshots.length > 0 ? { groupSnapshots } : {}),
  };
}

async function normalizePPSavedQueueDocument(rawDocument: unknown, id: string): Promise<PowerPrompterSavedQueueDocument | null> {
  if (!rawDocument || typeof rawDocument !== 'object') return null;
  const document = rawDocument as Partial<PowerPrompterSavedQueueDocument> & { snapshot?: unknown };
  const snapshot = await normalizePPQueueSnapshot(document.snapshot ?? rawDocument);
  if (!snapshot) return null;
  // Only the validated leaf controls a portable document's identity.
  if (!id) return null;
  const [name] = await savedQueueNames([document.name || id]);
  return {
    version: 1,
    id,
    name,
    savedAt: Number(document.savedAt) || Date.now(),
    snapshot: {
      ...snapshot,
      paused: true,
    },
  };
}

async function listPPSavedQueues() {
  const items = await savedQueueStore.list();
  const names = await savedQueueNames(items.map(item => item.name));
  return items.map((item, i) => ({ ...item, name: names[i] }));
}

async function loadPPSavedQueue(id: unknown): Promise<PowerPrompterSavedQueueDocument | null> {
  const normalizedId = await normalizePPSavedQueueId(id);
  const document = await savedQueueStore.load(normalizedId);
  return normalizePPSavedQueueDocument(document, normalizedId);
}

async function savePPSavedQueue(name: unknown, snapshot: unknown): Promise<PowerPrompterSavedQueueDocument | null> {
  const normalizedSnapshot = await normalizePPQueueSnapshot(snapshot);
  if (!normalizedSnapshot) return null;
  const { name: safeName, id } = await createSavedIdentity(name, crypto.randomUUID().slice(0, 8));
  const document: PowerPrompterSavedQueueDocument = {
    version: 1,
    id,
    name: safeName,
    savedAt: Date.now(),
    snapshot: {
      ...normalizedSnapshot,
      savedAt: Date.now(),
      paused: true,
    },
  };
  await savedQueueStore.save(document);
  return document;
}

async function capturePausedPowerPrompterQueue() {
  const availability = getSavedQueueAvailability(powerPrompterQueueControllerState);
  if (!availability.canSave) throw new Error(availability.reason);
  const version = powerPrompterQueueControllerState.version;
  const snapshots = new Map<string, Record<string, any>>();
  for (const request of powerPrompterQueueControllerState.requests) {
    if (request.origin !== 'power_prompter' || !request.prompts.some((prompt) => prompt.status === 'pending')) continue;
    const queueHistory = ppBackendHistory.get(request.requestId);
    const unsavedEditError = 'A queue group edit could not be saved. Repair the group before saving the queue.';
    if (queueHistory?.requiredRevisionFailed) throw new Error(unsavedEditError);
    try {
      // `ready` reports write failures but resolves them. A failed required
      // revision must not produce a saved queue with stale prompt metadata.
      await queueHistory?.requiredRevision;
    } catch {
      throw new Error(unsavedEditError);
    }
    await queueHistory?.ready;
    if (queueHistory?.requiredRevisionFailed) throw new Error(unsavedEditError);
    const history = await loadPPQueueHistory(getPPQueueRequestHistoryId(request.requestId));
    if (history) snapshots.set(request.requestId, history.snapshot);
  }
  if (version !== powerPrompterQueueControllerState.version) throw new Error('The queue changed while preparing the save. Please try again.');
  const snapshot = await buildRemainingPowerPrompterQueueSnapshot(powerPrompterQueueControllerState, snapshots);
  if (version !== powerPrompterQueueControllerState.version) throw new Error('The queue changed while preparing the save. Please try again.');
  return snapshot;
}

function assertSavedQueueCanLoad() {
  const pending = pendingPowerPrompterBatchAdmissionTokens.size + pendingUmbraUiQueueAdmissionTokens.size;
  const busy = powerPrompterQueueControllerState.requests.some(request =>
    request.prompts.some(prompt => ['pending', 'submitting', 'running'].includes(prompt.status)));
  const decision = generationRules().savedAdmission(0, +(pending > 0) | (+busy << 1), 0, 0);
  if (decision === 1) {
    throw new Error('Wait for pending queue admission before loading a saved Power Prompter queue.');
  }
  if (decision === 2) {
    throw new Error('Finish or clear the current queue before loading a saved Power Prompter queue.');
  }
}

async function restoreSavedPowerPrompterQueue(id: unknown) {
  const dispatchDelayRevision = powerPrompterDispatchDelayControl.revision;
  assertSavedQueueCanLoad();
  const document = await loadPPSavedQueue(id);
  if (!document) throw new Error('Saved queue not found.');
  const groups = await splitSavedPowerPrompterQueue(document.snapshot);
  const prepared: BackendPowerPrompterQueuedWork[] = [];
  const validationContext = await createPPQueueValidationContext();
  for (const group of groups) {
    const loaded = await loadRequestedPowerPrompterPipeline(group.state, true);
    const policyHold = firstVideoPolicyIssue(listPPQueueGenerationInputs(group.state), getVideoRoutePolicy(), loaded.document);
    // Restore legacy saved work as paused/held without executing it, changing
    // its route, or requiring unavailable legacy runtime dependencies.
    if (!policyHold) {
      if (!loaded.item.compatible) throw new Error(`Saved queue pipeline is unavailable: ${loaded.item.name}`);
      try { await assertPPQueueExecutionReady(loaded, group.state, validationContext); }
      catch (error) {
        if (!officialCaptureMetadata(loaded.document)) throw error;
        loaded.readinessHold = `Official workflow held: ${error instanceof Error ? error.message : String(error)}`;
      }
    }
    prepared.push({
      dispatchDelayRevision,
      sourceWs: null, requestId: crypto.randomUUID(), loaded, prompts: group.prompts, preservePaused: true,
      data: { mode: group.mode, queueOrigin: 'power_prompter', queuePlacement: 'end', state: group.state },
    });
  }
  // Validate every group before committing any work; a failed load leaves the live queue alone.
  assertSavedQueueCanLoad();
  const wasPaused = powerPrompterQueueControllerState.paused;
  const admissionGate = createPowerPrompterAdmissionGate();
  const acceptedRequestIds: string[] = [];
  const { savedAdmission } = generationRules();
  const pauseEpoch = ++backendPowerPrompterPauseIntentEpoch;
  powerPrompterQueueControllerState.paused = true;
  const finishPause = (loaded: boolean) => {
    const owns = backendPowerPrompterPauseIntentEpoch === pauseEpoch;
    const pause = savedAdmission(3, +owns | (+loaded << 1) | (+wasPaused << 2), 0, 0);
    if (pause) powerPrompterQueueControllerState.paused = pause === 2;
    if (!powerPrompterQueueControllerState.paused) {
      void drainBackendPowerPrompterQueue().catch(error => console.error('Queue resume failed', error));
    }
  };
  let admissionError: unknown = null;
  for (const work of prepared) {
    let inserted = false;
    try {
      inserted = enqueueBackendPowerPrompterQueueWork({ ...work, admissionGate });
    } catch (error) {
      admissionError = error || new Error('Saved queue admission failed.');
    }
    const queued = !inserted && backendPowerPrompterQueuedWork.some(item =>
      item.requestId === work.requestId && item.admissionGate === admissionGate);
    const history = !inserted && ppBackendHistory.get(work.requestId)?.admissionGate === admissionGate;
    const action = savedAdmission(1, +inserted | (+queued << 1) | (+history << 2), 0, 0);
    if (action) acceptedRequestIds.push(work.requestId);
    if (action !== 1) {
      admissionError ??= new Error('A saved queue group could not be loaded. Please try again.');
      break;
    }
  }
  try {
    const verifyHistory = await awaitBackendPowerPrompterInitialHistory(acceptedRequestIds, admissionGate);
    verifyHistory();
  } catch (error) {
    admissionError ??= error || new Error('Queue history could not be saved.');
  }
  const flags = +!!admissionError | (+(admissionGate.status !== 'pending') << 1);
  if (!savedAdmission(2, flags, prepared.length, acceptedRequestIds.length)) {
    try {
      await rollbackBackendPowerPrompterAdmission(acceptedRequestIds, admissionGate);
    } finally {
      finishPause(false);
      broadcastPowerPrompterQueueControllerSnapshot('saved_queue_load_failed');
    }
    throw admissionError || new Error('Saved queue loading was canceled before its history was saved.');
  }
  releaseBackendPowerPrompterAdmission(admissionGate);
  finishPause(true);
  broadcastPowerPrompterQueueControllerSnapshot('saved_queue_loaded');
  return { id: document.id, name: document.name, promptCount: document.snapshot.prompts.length, requestIds: prepared.map((work) => work.requestId) };
}

async function createPPQueueHistoryId(rawName: unknown): Promise<string> {
  const stamp = new Date().toISOString().replace(/[-:TZ.]/g, '').slice(0, 14);
  const suffix = typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID().slice(0, 8)
    : Math.random().toString(36).slice(2, 10);
  return (await createSavedIdentity(rawName, suffix, stamp)).id;
}

type PPQueueHistorySummary = Omit<PowerPrompterQueueHistoryDocument, 'version' | 'snapshot' | 'promptStatuses'> & {
  promptStatusCodes?: string;
};
type PPStoredHistory = PPQueueHistorySummary & { snapshot: PowerPrompterQueueSnapshot };

function summarizePPQueueHistoryDocument({ snapshot: _snapshot, ...summary }: PPStoredHistory): PPQueueHistorySummary {
  return summary;
}

async function normalizePPQueueHistoryDocument(rawDocument: unknown, fallbackId?: string, live?: HistoryFacts): Promise<PPStoredHistory | null> {
  if (!rawDocument || typeof rawDocument !== 'object') return null;
  const document = rawDocument as Partial<PowerPrompterQueueHistoryDocument> & { snapshot?: unknown; promptStatusCodes?: unknown };
  const snapshot = await normalizePPQueueSnapshot(document.snapshot ?? rawDocument);
  if (!snapshot) return null;
  const rawName = document.name || snapshot.file || 'Queue History';
  const id = await normalizePPQueueHistoryId(document.id || fallbackId || await createPPQueueHistoryId(rawName));
  if (!id) return null;
  const [name] = await savedQueueNames([rawName]);
  const folders = Array.isArray(document.outputFolders) ? document.outputFolders : snapshot.promptOutputSubfolders;
  const createdAt = Number(document.createdAt) || snapshot.savedAt || Date.now();
  const progress = await deriveHistoryProgress(snapshot.prompts.length, {
    ...document, promptStatuses: document.promptStatuses ?? document.promptStatusCodes,
  }, {
    live, now: Number(document.updatedAt) || createdAt,
    outputFolders: folders.map((entry) => String(entry || '').trim()).filter(Boolean),
  });
  return {
    id, name, createdAt,
    requestId: String(document.requestId || '').trim() || undefined,
    backendOwned: document.backendOwned === true,
    file: typeof document.file === 'string' ? String(document.file).trim() || null : snapshot.file,
    mode: normalizePPQueueMode(document.mode || snapshot.mode),
    activeSetId: clampPPQueueSetId(document.activeSetId ?? snapshot.activeSetId),
    ...progress,
    previewImages: await normalizePPQueueHistoryPreviewImages(document.previewImages),
    hasEditorSnapshot: document.hasEditorSnapshot === true || hasPPQueueEditorSnapshot(snapshot),
    snapshot: { ...snapshot, paused: true },
  };
}

const ppHistoryStore = new PowerPrompterHistoryStore<PPQueueHistorySummary, PowerPrompterQueueSnapshot>({
  directory: PP_QUEUE_HISTORY_DIR,
  normalizeLegacy: normalizePPQueueHistoryDocument,
  summarize: summarizePPQueueHistoryDocument,
});
const ppHistoryBootStartedAt = Date.now();

function getPPQueueRequestHistoryId(requestId: string): string {
  return `request-${createHash('sha256').update(requestId).digest('hex')}`;
}

async function listPPQueueHistory() {
  const items = await ppHistoryStore.manifests();
  const projected = await projectQueueHistory(items, ppHistoryBootStartedAt, ppBackendHistory.keys());
  const stale = projected.filter((row) => row.stale);
  if (!stale.length) return projected.map((row) => row.item);
  for (let offset = 0; offset < stale.length; offset += 8) {
    await Promise.all(stale.slice(offset, offset + 8).map(async ({ item, index }) => {
      // Recheck the latest manifest under the per-ID lock. A history refresh
      // must not interrupt a job that finished or became live after listing.
      items[index] = await updatePPQueueHistory(item.id, { status: 'interrupted' }, true, undefined, true) || items[index];
    }));
  }
  // Preserve the first projection's ordering when recoveries give
  // previously distinct records identical timestamps.
  const ordered = projected.map(({ index }) => items[index]);
  return (await projectQueueHistory(ordered)).map((row) => row.item);
}

async function loadPPQueueHistory(id: unknown): Promise<PowerPrompterQueueHistoryDocument | null> {
  const key = await normalizePPQueueHistoryId(id);
  if (!key) return null;
  const document = await ppHistoryStore.load(key);
  if (!document) return null;
  const { promptStatusCodes, ...summary } = document;
  const promptStatuses = await decodeHistoryStatuses(promptStatusCodes, document.snapshot.prompts.length);
  return { ...summary, ...(promptStatuses ? { promptStatuses } : {}), version: 1 };
}

async function savePPQueueHistory(name: unknown, snapshot: unknown, status?: unknown, previewImages?: unknown, requestIdRaw?: unknown, backendOwned = false, live?: HistoryFacts): Promise<PPQueueHistorySummary | null> {
  const raw = snapshot && typeof snapshot === 'object' ? snapshot as Partial<PowerPrompterQueueSnapshot> : {};
  const requestId = String(requestIdRaw || raw.requestIds?.[0] || '').trim();
  const id = requestId ? getPPQueueRequestHistoryId(requestId) : await createPPQueueHistoryId(name);
  const summary = await ppHistoryStore.create(id, () => normalizePPQueueHistoryDocument({
    id, name, snapshot, status, previewImages, requestId, backendOwned,
  }, id, live));
  if (summary && backendOwned && !summary.backendOwned) {
    const canonical = await normalizePPQueueHistoryDocument({ ...summary, name, snapshot, requestId, backendOwned: true }, id, live);
    if (canonical) return ppHistoryStore.update(id, () => summarizePPQueueHistoryDocument(canonical), canonical.snapshot);
  }
  return summary;
}

async function updatePPQueueHistory(id: unknown, patch: unknown, backendOwned = false, live?: HistoryFacts, recovering = false): Promise<PPQueueHistorySummary | null> {
  const key = await normalizePPQueueHistoryId(id);
  if (!key) return null;
  const payload = patch && typeof patch === 'object' ? patch as Partial<PowerPrompterQueueHistoryDocument> : {};
  // Refuse a protected snapshot before doing expensive normalization.
  // Progress-only patches need just the read under the per-ID lock below.
  let snapshot: PowerPrompterQueueSnapshot | undefined;
  if (payload.snapshot) {
    const current = await ppHistoryStore.summary(key);
    if (!current || (current.backendOwned && !backendOwned)) return current;
    snapshot = (await normalizePPQueueSnapshot(payload.snapshot)) || undefined;
  }
  return ppHistoryStore.update(key, async (existing) => {
    if (existing.backendOwned && !backendOwned) return null;
    if (recovering && !(await projectQueueHistory([existing], ppHistoryBootStartedAt, ppBackendHistory.keys()))[0].stale) return null;
    const folders = Array.isArray(payload.outputFolders)
      ? payload.outputFolders.map(String) : snapshot?.promptOutputSubfolders.filter(Boolean);
    const progress = await deriveHistoryProgress(snapshot?.prompts.length ?? existing.promptCount, payload, {
      previous: existing, live, outputFolders: folders,
    });
    const name = payload.name !== undefined ? (await savedQueueNames([payload.name]))[0] : existing.name;
    const previewImages = payload.previewImages === undefined ? existing.previewImages : await normalizePPQueueHistoryPreviewImages([
      ...existing.previewImages, ...(Array.isArray(payload.previewImages) ? payload.previewImages : []),
    ]);
    if (recovering && ppBackendHistory.has(existing.requestId || '')) return null;
    return {
      ...existing, ...progress,
      name,
      file: snapshot ? snapshot.file : existing.file,
      mode: snapshot ? snapshot.mode : existing.mode,
      activeSetId: snapshot ? snapshot.activeSetId : existing.activeSetId,
      outputFolders: folders ? progress.outputFolders : existing.outputFolders,
      previewImages,
      hasEditorSnapshot: snapshot ? hasPPQueueEditorSnapshot(snapshot) : existing.hasEditorSnapshot,
    };
  }, snapshot);
}

async function deletePPQueueHistory(id: unknown): Promise<boolean> {
  const key = await normalizePPQueueHistoryId(id);
  if (!key) return false;
  const hasLiveTask = Array.from(backendPowerPrompterQueueTasks.keys()).some((requestId) =>
    getPPQueueRequestHistoryId(requestId) === key);
  const activeHistoryEntry = Array.from(ppBackendHistory.entries()).find(([requestId]) => getPPQueueRequestHistoryId(requestId) === key);
  const request = activeHistoryEntry ? findPowerPrompterQueueControllerRequest(activeHistoryEntry[0]) : null;
  if (hasLivePowerPrompterQueuePrompts(request?.prompts)
    || hasLiveTask) {
    throw new Error('Finish or remove the live queue group before deleting its history.');
  }
  const history = activeHistoryEntry?.[1];
  if (history) history.deleted = true;
  try {
    const deleted = await ppHistoryStore.delete(key);
    if (history) history.summary = null;
    sendPrompterEventToTargets({ type: 'queue_history_deleted', id: key });
    return deleted;
  } catch (error) {
    if (history) history.deleted = false;
    throw error;
  }
}

async function loadPPSettings(): Promise<PowerPrompterSettings> {
  return (await loadUserSettingsBundleSnapshot()).powerPrompterSettings;
}

async function savePPSettingsWithBundle(settings: unknown, patch: boolean): Promise<PowerPrompterSettings> {
  return withPreferences(async current => {
    const next = patch
      ? mergePowerPrompterSettingsPatch(current.bundle.powerPrompterSettings as unknown as Record<string, unknown>, settings)
      : settings;
    const committed = await commitPreferences(current, { powerPrompterSettings: normalizePPSettingsPayload(next) });
    return committed.powerPrompterSettings;
  });
}

async function indexPowerPrompterCSVs() {
  if (ppIndexingPromise) {
    await ppIndexingPromise;
    return;
  }

  ppIndexingPromise = (async () => {
    console.log('[PowerPrompter] Indexing CSVs...');
    const catalog = await loadPowerPrompterCatalog(PP_CSV_TAGS_DIR, PP_CSV_CHARS_DIR);
    ppCatalog = new PowerPrompterCatalog(catalog.index, catalog.browse);
    await ppCatalog.preload();
    console.log(`[PowerPrompter] Indexed ${ppCatalog.index.length} items`);
  })().finally(() => {
    ppIndexingPromise = null;
  });

  await ppIndexingPromise;
}

// ============================================
// SERVICES INIT
// ============================================
const thumbnailService = new ThumbnailService();

    // No database - output browser reads directly from filesystem
const PP_STARTUP_INDEX_DELAY_MS = Math.max(
  0,
  Math.floor(Number(process.env.UMBRA_PP_STARTUP_INDEX_DELAY_MS) || 120_000),
);
setTimeout(() => {
  void indexPowerPrompterCSVs().catch((error) => {
    console.warn('[PowerPrompter] Startup index warning:', error);
  });
}, PP_STARTUP_INDEX_DELAY_MS);

// Route context for handlers
const routeContext = {
  ROOT_DIR,
  USER_DIR,
  corsHeaders,
  thumbnailService,
  broadcastToClients,
  fsWorkerService,
  getTrashDir: () => getResolvedTrashStorageDir(),
  getExternalRoots: () => getConfiguredExternalRoots().map(resolvePathCandidate),
  resolvePath
};

setInterval(() => {
  trashRoutes.runTrashCleanup(routeContext).catch((err) => {
    console.warn('[Trash] Scheduled cleanup warning:', err);
  });
}, 60_000);

// ============================================
// FILE SYSTEM ROUTES
// ============================================

const FS_LIST_DEBUG = String(process.env.UMBRA_FS_LIST_DEBUG || '').trim() === '1';
const FS_LIST_PROGRESSIVE_SLOW_LOG_MS = Math.max(80, Math.floor(Number(process.env.UMBRA_FS_LIST_PROGRESSIVE_SLOW_MS) || 250));
const FS_LIST_PROGRESSIVE_SAMPLE_RATE = Math.max(0, Math.min(1, Number(process.env.UMBRA_FS_LIST_PROGRESSIVE_SAMPLE_RATE) || 0.08));
const legacyLists = new LegacyLists();
const fsFolderSummaries = new FsFolderSummaries();

const listingRefresh = new ListingRefresh({
  resolve: path => {
    const file = resolveRuntimePath(path);
    return file && isPathInsideAllowedRoots(file.fullPath) ? file.fullPath : undefined;
  },
  folder: path => resolveAllowedGalleryPath(path, getGalleryTransferAllowedRoots()),
  authorize: paths => authorizeRemotePaths(paths),
  stat: async items => (await galleryRefreshWorkerService.statFiles({ items }))?.files ?? [],
  index: (folder, files) => galleryDb.indexFolderFiles(folder, files),
  log: appendGalleryProgressiveListLog,
  debug: FS_LIST_DEBUG,
  slow: FS_LIST_PROGRESSIVE_SLOW_LOG_MS,
});

function normalizeFsListPathKey(inputPath: string): string {
  let normalized = String(inputPath || '').replace(/\\/g, '/').replace(/\/+/g, '/').trim();
  if (!normalized) return '';
  if (normalized.length > 1 && /\/+$/.test(normalized) && !/^[a-zA-Z]:\/$/.test(normalized)) {
    normalized = normalized.replace(/\/+$/, '');
  }
  return normalized;
}

function fsInvalidationTargets(paths: Array<string | null | undefined>) {
  const targets = new Set<string>();
  for (const rawPath of paths) {
    const normalized = normalizeFsListPathKey(String(rawPath || ''));
    if (!normalized) continue;
    for (const ancestor of collectFsListPathAncestors(normalized)) {
      targets.add(ancestor);
    }
  }
  return targets;
}

// The same folder can have different casing in server notifications and
// Windows client requests. Keep the original strings for resolving paths.
function fsInvalidationMatcher(targets: Set<string>) {
  const keyOf = (path: string) => process.platform === 'win32' ? path.toLowerCase() : path;
  const keys = Array.from(targets, keyOf);
  return (path: string) => {
    const key = keyOf(path);
    const parent = key.endsWith('/') ? key : key + '/';
    return keys.some(target => key === target || key.startsWith(target.endsWith('/') ? target : target + '/') || target.startsWith(parent));
  };
}

function invalidateFsFolderSummaryForPaths(paths: Array<string | null | undefined>) {
  dropCachedSummaries(fsInvalidationMatcher(fsInvalidationTargets(paths)));
}

function dropCachedSummaries(matches: (key: string) => boolean) {
  fsFolderSummaries.invalidate(matches);
}

function collectFsListPathAncestors(pathValue: string): string[] {
  const normalized = normalizeFsListPathKey(pathValue);
  if (!normalized) return [];
  const ancestors = new Set<string>();
  ancestors.add(normalized);
  const parts = normalized.split('/').filter(Boolean);
  for (let idx = parts.length - 1; idx > 0; idx -= 1) {
    const parent = parts.slice(0, idx).join('/');
    if (!parent) continue;
    ancestors.add(parent);
    if (/^[a-zA-Z]:$/.test(parent)) break;
  }
  return Array.from(ancestors);
}

function invalidateFsListCacheForPaths(
  paths: Array<string | null | undefined>,
  reason = 'invalidate',
) {
  // Notify subscribers of changed ancestors without treating every
  // descendant of the library root as a replaced directory.
  const changed = new Set(paths.map(path => normalizeFsListPathKey(path || '')).filter(Boolean));
  applyFsInvalidationTargets(fsInvalidationTargets(paths), reason, changed, false, changed);
}

function applyFsInvalidationTargets(targets: Set<string>, reason: string, prefixes = targets, all = false, physical = targets) {
  if (targets.size === 0 && !all) return;
  const matches = all ? () => true : fsInvalidationMatcher(prefixes);
  dropCachedSummaries(matches);
  legacyLists.invalidate(matches);
  listingRefresh.invalidate(matches);
  const invalidateFullPaths = Array.from(physical)
    .map((target) => resolveRuntimePath(target)?.fullPath || '')
    .filter(Boolean);
  if (invalidateFullPaths.length > 0) {
    // Trees and summaries have a different worker from progressive pages.
    void fsWorkerService.invalidatePaths({ paths: invalidateFullPaths });
    void galleryFsWorkerService.invalidatePaths({ paths: invalidateFullPaths });
  }

  queueOutputPathsChanged(Array.from(targets), reason);
}

const reconcileTrashMutation = createTrashReconciler({
  trash: TRASH_ROOT,
  output: () => getDefaultOutputRootPath(),
  move: pairs => galleryDb.transferRecords('move', pairs),
  remove: paths => galleryDb.removeRecordsForPaths(paths),
  invalidate: (targets, matches, all) => applyFsInvalidationTargets(targets, 'trash-mutation', matches, all),
});

async function handleTrashMutationWithCacheInvalidation(
  req: Request,
  url: URL,
  handler: (request: Request, parsedUrl: URL, context: any) => Promise<Response>,
): Promise<Response> {
  const text = await req.clone().text().catch(() => '');
  const perform = async (request = req, hints = text) => {
    const response = await handler(request, url, routeContext);
    return reconcileTrashMutation(url.pathname, hints, response);
  };
  const mode = powerPrompterTrashModeForPath(url.pathname);
  if (!mode) return perform();
  let input: Record<string, unknown> = {};
  try {
    const body = JSON.parse(text);
    if (body && typeof body === 'object' && !Array.isArray(body)) input = body;
  } catch { /* The route returns the existing invalid-JSON response. */ }
  const requestedPaths = Array.isArray(input.paths)
    ? input.paths.filter((value): value is string => typeof value === 'string' && !/[\uD800-\uDFFF]/u.test(value))
      .map(value => value.trim()).filter(Boolean)
    : [];
  if (!requestedPaths.length) return perform();
  const initialTargets = await resolvePowerPrompterTrashTargetPaths(requestedPaths, resolvePath);
  const initialRoot = await fs.realpath(PP_PROMPTS_ROOT_ABS).catch(() => PP_PROMPTS_ROOT_ABS);
  const gate = await checkTrashDocument(initialTargets, [PP_PROMPTS_ROOT_ABS, initialRoot], []);
  if (!gate.gated) return perform();

  return mutatePowerPrompterDocumentSession(async () => {
    await restorePowerPrompterDirtySessionUnlocked();
    const targets = await resolvePowerPrompterTrashTargetPaths(requestedPaths, resolvePath);
    const activeFile = powerPrompterDocumentSession.file;
    const activeResolved = activeFile ? await resolvePPPromptFile(activeFile) : null;
    const activeRealPath = activeResolved ? await fs.realpath(activeResolved.fullPath).catch(() => null) : null;
    const activePaths = activeResolved
      ? [activeResolved.fullPath, ...(activeRealPath && activeRealPath !== activeResolved.fullPath ? [activeRealPath] : [])]
      : [];
    const guard = await checkTrashDocument(targets, [], activePaths);
    const protectedPaths = guard.protected.map(index => targets[index].requestedPath);
    const primaryPaths = guard.primary.map(index => targets[index].requestedPath);

    return runGuardedPowerPrompterTrashMutation({
      mode,
      requestedPaths,
      protectedPaths,
      primaryPaths,
      currentRevision: powerPrompterDocumentSession.revision,
      expectedRevision: input.expectedRevision,
      conflictHeaders: getCorsHeaders(),
      perform: (allowedPaths) => {
        if (allowedPaths.length === requestedPaths.length) return perform();
        const hints = JSON.stringify({ ...input, paths: allowedPaths });
        return perform(new Request(req.url, {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: hints,
        }), hints);
      },
      clearSession: async () => {
        if (!activeFile) return;
        await clearPowerPrompterDocumentSessionUnlocked({
          expectedFile: activeFile,
          expectedRevision: input.expectedRevision,
          sourceClientId: '',
          reason: 'document_deleted',
        });
      },
    });
  }).catch((error) => {
    if (error instanceof PowerPrompterSessionConflictError) {
      return json({ error: error.message }, 409);
    }
    throw error;
  });
}

async function handleFsList(url: URL, signal?: AbortSignal, retry = true): Promise<Response> {
  if (signal?.aborted) return new Response(null, { status: 499 });
  const requestStartedAt = Date.now();
  const path = url.searchParams.get('path');
  const limit = parseInt(url.searchParams.get('limit') || '0', 10);
  const offset = parseInt(url.searchParams.get('offset') || '0', 10);
  const inputPath = (path || '').trim();
  const defaultOutputRoot = getDefaultOutputRootPath();
  const targetPath = inputPath ? normalizeOutputPathInput(inputPath) : defaultOutputRoot;
  const route = listRoute(url.searchParams, targetPath,
    [defaultOutputRoot, COMFY_OUTPUT_ROOT, LEGACY_OUTPUT_ROOT], TRASH_ROOT);
  const { filter, recursive, isTrashPath, isTrashRoot } = route;

  try {
    const resolved = resolveRuntimePath(targetPath);
    if (!resolved) return json({ error: 'Invalid path' }, 400);

    const fullPath = await resolvePowerPrompterBrowserPath(
      resolved.fullPath, filter, PP_PROMPTS_ROOT_ABS, getGalleryTransferAllowedRoots(),
    );
    if (!fullPath) {
      return json({ error: 'Access denied' }, 403);
    }

    if (isTrashPath) {
      try {
        await trashRoutes.runTrashCleanup(routeContext);
      } catch (cleanupErr) {
        console.warn('[FS List] Trash cleanup warning:', cleanupErr);
      }
    }

    const stat = await listingFolder(fullPath, route.create, signal);
    const status = listingStatus(stat, false, signal);
    if (status === 499) return new Response(null, { status });
    if (status) return json({ error: status === 404 ? 'Path does not exist' : 'Path is not a directory' }, status);
    // A changed alias must never reuse a cache entry or ongoing scan from
    // its former physical folder. JSON also keeps literal pipes unambiguous.
    const cacheKey = route.cache
      ? JSON.stringify([normalizeFsListPathKey(targetPath), fullPath, filter || '', recursive])
      : '';
    const { base, cacheHit, scanMs, singleFlightWaitMs } = await legacyLists.read(cacheKey, () => fsWorkerService.list({
      fullPath,
      targetPath,
      filter,
      isTrashPath,
      isTrashRoot,
      recursive,
      trashMetadataPath: isTrashPath ? join(ROOT_DIR, 'User', 'Config', 'trash-metadata.json') : undefined,
    }), signal);
    signal?.throwIfAborted();
    const payload = legacyPage(base, limit, offset);
    if (FS_LIST_DEBUG) {
      console.debug('[FS List]', { path: targetPath, cacheHit, total: base.total, scanMs, singleFlightWaitMs, elapsedMs: Date.now() - requestStartedAt });
      return json({ ...payload, debug: { cacheHit, scanMs, singleFlightWaitMs, ...(!cacheHit ? { totalFiles: base.total } : {}) } });
    }
    return json(payload);

  } catch (error: any) {
    if (signal?.aborted) return new Response(null, { status: 499 });
    // Re-resolve and reauthorize after a rename instead of repeating a
    // stale physical request. Never loop indefinitely on a busy folder.
    if (retry && error instanceof ListingChanged) return handleFsList(url, signal, false);
    console.error('[FS List] Error:', error);
    return json({ error: error.message }, 500);
  }
}

async function handleFsListProgressive(url: URL, signal?: AbortSignal): Promise<Response> {
  if (signal?.aborted) return new Response(null, { status: 499 });
  const requestStartedAt = Date.now();
  const path = url.searchParams.get('path');
  const policy = listPolicy(url.searchParams, true);
  const { limit, cursor, force, snapshot, requestedBy: sortBy, requestedOrder: sortOrder } = policy;
  const inputPath = (path || '').trim();
  const defaultOutputRoot = getDefaultOutputRootPath();
  const targetPath = inputPath ? normalizeOutputPathInput(inputPath) : defaultOutputRoot;
  const route = listRoute(url.searchParams, targetPath,
    [defaultOutputRoot, COMFY_OUTPUT_ROOT, LEGACY_OUTPUT_ROOT], TRASH_ROOT, policy.legacy);
  if (route.legacy) return handleFsList(url, signal);

  const normalizedFolderPath = normalizeOutputPathInput(targetPath);
  const missing = () => {
    invalidateFsFolderSummaryForPaths([normalizedFolderPath]);
    return json({ path: normalizedFolderPath, folders: [], files: [], done: true,
      nextCursor: null, total: 0, missing: true, sortBy, sortOrder });
  };
  let view: ReturnType<typeof listingRefresh.begin> | undefined;
  try {
    const resolved = resolveRuntimePath(targetPath);
    if (!resolved) return json({ error: 'Invalid path' }, 400);

    const fullPath = await resolveAllowedGalleryPath(resolved.fullPath, getGalleryTransferAllowedRoots());
    if (!fullPath) {
      return json({ error: 'Access denied' }, 403);
    }

    const stat = await listingFolder(fullPath, route.create, signal);
    const status = listingStatus(stat, true, signal);
    if (status === 499) return new Response(null, { status });
    if (status === 200) return missing();
    if (status) return json({ error: 'Path is not a directory' }, status);
    if (force) {
      invalidateFsFolderSummaryForPaths([targetPath]);
      listingRefresh.invalidate(fsInvalidationMatcher(new Set([normalizeFsListPathKey(targetPath)])));
    }
    view = listingRefresh.begin(normalizedFolderPath, fullPath);

    const workerStartedAt = Date.now();
    signal?.throwIfAborted();
    const result = await galleryFsWorkerService.listProgressive({
      fullPath,
      targetPath,
      limit,
      cursor,
      force,
      snapshot,
      sortBy: policy.sortBy,
      sortOrder: policy.sortOrder,
    }, signal);
    signal?.throwIfAborted();
    const workerMs = Date.now() - workerStartedAt;
    const files = Array.isArray((result as any)?.files) ? (result as any).files : [];
    const folders = Array.isArray((result as any)?.folders) ? (result as any).folders : [];
    const { rows: augmentedFiles, refresh, indexedCount, dbMs, augmentMs } = await progressiveRows(
      normalizedFolderPath, files, policy, normalizeOutputPathInput,
      (folder, paths) => galleryDb.getFolderFilesByPaths(folder, paths), signal,
    );
    signal?.throwIfAborted();
    listingRefresh.schedule(view, refresh);
    const elapsedMs = Date.now() - requestStartedAt;
    const workerDebug = ((result as any)?.debug && typeof (result as any).debug === 'object')
      ? (result as any).debug
      : {};
    const serviceDebug = ((result as any)?.__serviceDebug && typeof (result as any).__serviceDebug === 'object')
      ? (result as any).__serviceDebug
      : {};
    const shouldLog = FS_LIST_DEBUG
      || elapsedMs >= FS_LIST_PROGRESSIVE_SLOW_LOG_MS
      || workerMs >= FS_LIST_PROGRESSIVE_SLOW_LOG_MS
      || dbMs >= FS_LIST_PROGRESSIVE_SLOW_LOG_MS
      || Math.random() < FS_LIST_PROGRESSIVE_SAMPLE_RATE;

    if (shouldLog) {
      appendGalleryProgressiveListLog({
        path: normalizedFolderPath,
        cursor,
        limit,
        sortBy: sortBy || undefined,
        sortOrder: sortOrder || undefined,
        status: 200,
        elapsedMs,
        workerMs,
        statMs: 0,
        dbMs,
        augmentMs,
        fileCount: files.length,
        folderCount: folders.length,
        indexedCount,
        nextCursor: (result as any)?.nextCursor ?? null,
        done: (result as any)?.done === true,
        total: Number((result as any)?.total ?? 0),
        worker: {
          seedSource: workerDebug.seedSource,
          seedMs: workerDebug.seedMs,
          seedBuildMs: workerDebug.seedBuildMs,
          seedWaitMs: workerDebug.seedWaitMs,
          totalEntries: workerDebug.totalEntries,
          totalMedia: workerDebug.totalMedia,
          chunkEntries: workerDebug.chunkEntries,
          elapsedMs: workerDebug.elapsedMs,
        },
        workerService: {
          elapsedMs: serviceDebug.elapsedMs,
          ensureMs: serviceDebug.ensureMs,
          writeMs: serviceDebug.writeMs,
          responseWaitMs: serviceDebug.responseWaitMs,
          spawned: serviceDebug.spawned,
        },
      });
    }

    const { __serviceDebug: _serviceDebug, ...publicResult } = (result as any) || {};
    return json({
      ...publicResult,
      path: normalizedFolderPath,
      files: augmentedFiles,
    });
  } catch (error: any) {
    if (signal?.aborted) return new Response(null, { status: 499 });
    const code = String(error?.code || '').trim().toUpperCase();
    if (code === 'ENOENT' || code === 'ENOTDIR') return missing();
    appendGalleryProgressiveListLog({
      path: normalizeOutputPathInput(String(path || '').trim() || getDefaultOutputRootPath()),
      cursor,
      limit,
      sortBy: sortBy || undefined,
      sortOrder: sortOrder || undefined,
      status: 500,
      elapsedMs: Date.now() - requestStartedAt,
      error: String(error?.message || error || 'Unknown error'),
    });
    console.error('[FS List Progressive] Error:', error);
    return json({ error: error.message }, 500);
  } finally {
    if (view) listingRefresh.finish(view);
  }
}

async function statListingFolder(path: string) {
  return fs.stat(path).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return null;
    throw error;
  });
}

async function handleFsReorder(req: Request): Promise<Response> {
  try {
    const payload = await readJsonObject(req);
    if (!payload) return json({ error: 'Expected a JSON object.' }, 400);
    const folderPathRaw = String(payload.path || '').trim();
    if (!folderPathRaw) return json({ error: 'Missing folder path' }, 400);

    const normalizedFolderPath = normalizeOutputPathInput(folderPathRaw);
    const resolved = await resolveRequestPath(normalizedFolderPath);
    if (!resolved) return json({ error: 'Invalid path' }, 400);

    const { fullPath } = resolved;
    if (!isPathInsideAllowedRoots(fullPath)) return json({ error: 'Access denied' }, 403);
    if (!(await statListingFolder(fullPath))?.isDirectory()) {
      return json({ error: 'Path is not a directory' }, 400);
    }

    const paths = await fsOrderValues(payload.orderedPaths);
    const fallback = await fsOrderValues(payload.orderedUids);
    const count = await galleryDb.reorderSelection(normalizedFolderPath, paths, fallback, LEGACY_OUTPUT_ROOT, getDefaultOutputRootPath());
    if (count === null) return json({ error: 'No valid ordered items resolved for reorder' }, 400);
    return json({ success: true, path: normalizedFolderPath, count });
  } catch (error: any) {
    console.error('[FS Reorder] Error:', error);
    return json({ error: error?.message || 'Failed to persist custom order' }, error instanceof CoreError ? error.status : 500);
  }
}

async function handleFsTags(kind: TagEdit, req: Request, url: URL, server: RequestIpServer): Promise<Response> {
  try {
    const result = await editStudioTags(kind, await readJsonObject(req), galleryDb, normalizeOutputPathInput,
      isRemoteRequest(req, url, server) ? areGalleryBridgePathsAllowed : undefined);
    return result.error ? json({ error: result.error }, result.status) : json(result);
  } catch (error: any) {
    console.error('[FS Tags]', kind, error);
    return json({ error: error?.message || `Failed to ${kind} tags` }, error instanceof CoreError ? error.status : 500);
  }
}

async function handleFsSearch(url: URL, signal?: AbortSignal): Promise<Response> {
  if (signal?.aborted) return new Response(null, { status: 499 });
  const startedAt = Date.now();
  const policy = searchPolicy(url.searchParams, true);
  const { query, sortBy, sortOrder, fileLimit, folderLimit, maxFolders, maxDurationMs } = policy;
  if (!policy.eligible) {
    return json({ query, files: [], folders: [], scannedFolders: 0, done: true, sortBy, sortOrder });
  }

  const search = new MediaSearch<GalleryIndexedFile>('editor', query, { sortBy, sortOrder, limit: fileLimit }, signal);
  try {
    const resolvedRoots = await searchDirectories(url.searchParams, getDefaultOutputRootPath(),
      normalizeOutputPathInput, resolveRuntimePath, getGalleryTransferAllowedRoots(), signal);

    if (resolvedRoots.length === 0) {
      return json({ query, files: [], folders: [], scannedFolders: 0, done: true, sortBy, sortOrder });
    }

    const authorizeSearchFile = await createGalleryPathAuthorizer(resolvedRoots.map((root) => root.fullPath));
    const clientRoots = resolvedRoots.map(root => root.clientRootPath);
    const indexedCapped = await indexedSearchPages(policy, () => Date.now() - startedAt,
      (size, offset) => galleryDb.searchFiles(clientRoots, query, size, offset),
      async (indexedFiles, batches) => {
        const matchingFiles = new Set(await search.files(indexedFiles));
        for (const batch of batches(indexedFiles)) {
          const matches = batch.flatMap(file => {
            if (!matchingFiles.has(file)) return [];
            const path = normalizeOutputPathInput(String(file?.path || ''));
            const resolved = resolveRuntimePath(path);
            return resolved ? [{ absolute: resolved.fullPath, path, folderPath: normalizeOutputPathInput(file.folderPath), file }] : [];
          });
          const live: GalleryIndexedFile[] = [];
          for (const { index, input } of await inspectSearchMedia(matches, authorizeSearchFile, signal)) {
            const { file } = matches[index];
            const { size, createdMs, modifiedMs } = input;
            live.push(search.refreshed(file, { size, createdMs, modifiedMs }));
          }
          await search.merge(live);
        }
      }, signal);

    const discovery = await discoverFolders({
      roots: resolvedRoots, query, maxFolders, folderLimit, authorize: authorizeSearchFile,
      deadline: startedAt + maxDurationMs, signal,
      async onMedia(folder, inputs) {
        signal?.throwIfAborted();
        await search.merge(await search.files(await galleryDb.indexFolderFiles(folder, inputs)));
      },
    });
    const { scannedFolders } = discovery;
    const capped = indexedCapped || discovery.capped;

    signal?.throwIfAborted();
    const files = search.results;
    const folders = await rankedFolders(discovery.folders, folderLimit, signal);

    return json({
      query,
      files,
      folders,
      scannedFolders,
      done: !capped,
      sortBy,
      sortOrder,
    });
  } catch (error: any) {
    if (signal?.aborted) return new Response(null, { status: 499 });
    console.error('[FS Search] Error:', error);
    return json({ error: error?.message || 'Gallery search failed' }, 500);
  } finally {
    await search.close();
  }
}

async function handleFsSearchSuggestions(url: URL, signal?: AbortSignal): Promise<Response> {
  if (signal?.aborted) return new Response(null, { status: 499 });
  const { query, limit, eligible } = simpleSearchPolicy(url.searchParams, true);
  if (!eligible) {
    return json({ query, suggestions: [] });
  }

  try {
    const roots = await searchDirectories(url.searchParams, getDefaultOutputRootPath(),
      normalizeOutputPathInput, resolveRuntimePath, getGalleryTransferAllowedRoots(), signal);
    const suggestions = roots.length
      ? await galleryDb.searchSuggestions(roots.map(root => root.clientRootPath), query, limit) : [];
    signal?.throwIfAborted();
    return json({ query, suggestions });
  } catch (error: any) {
    if (signal?.aborted) return new Response(null, { status: 499 });
    console.error('[FS Search Suggestions] Error:', error);
    return json({ error: error?.message || 'Gallery search suggestions failed' }, 500);
  }
}

async function handleFsMetadataSearch(url: URL, signal?: AbortSignal): Promise<Response> {
  const pathValue = normalizeOutputPathInput(url.searchParams.get('path') || '');
  const { query, limit, eligible } = simpleSearchPolicy(url.searchParams);
  if (!eligible) return json({ query, folderPath: pathValue, matches: [], total: 0 });
  if (!pathValue) return json({ error: 'Missing path' }, 400);

  try {
    const resolved = resolveRuntimePath(pathValue);
    if (!resolved) return json({ error: 'Invalid path' }, 400);
    const fullPath = await resolveAllowedGalleryPath(resolved.fullPath, getGalleryTransferAllowedRoots());
    if (!fullPath) return json({ error: 'Access denied' }, 403);
    const folderStat = await fs.stat(fullPath);
    if (!folderStat.isDirectory()) return json({ error: 'Path is not a directory' }, 400);

    const authorizeMatch = await createGalleryPathAuthorizer([fullPath]);
    const startedAt = Date.now();
    const matches = await liveMetadataMatches({
      limit, signal, resolve: path => resolveRuntimePath(path)?.fullPath, authorize: authorizeMatch,
      expired: () => Date.now() - startedAt >= 5000,
      fetch: (size, offset) => galleryDb.searchFolderMetadata(pathValue, query, size, offset),
    });
    if (!matches) return json({ error: 'Metadata search timed out; refine the query' }, 503);
    return json({ query, folderPath: pathValue, matches, total: matches.length });
  } catch (error: any) {
    if (signal?.aborted) return new Response(null, { status: 499 });
    return json({ error: error?.message || 'Failed to search metadata' }, 400);
  }
}

async function handleFsTagsSummary(url: URL): Promise<Response> {
  try {
    const { folders, limit } = await fsTagFolders(url.searchParams, LEGACY_OUTPUT_ROOT, getDefaultOutputRootPath(),
      resolveRuntimePath, () => createGalleryPathAuthorizer(getGalleryTransferAllowedRoots()));
    const tags = await galleryDb.tagSummaryForFolders(folders, limit);
    return json({ folders, tags });
  } catch (error: any) {
    console.error('[FS Tags Summary] Error:', error);
    return json({ error: error?.message || 'Failed to load gallery tags' }, error instanceof CoreError ? error.status : 500);
  }
}

function isRemoteGalleryImageOptimizationEnabled(req: Request, url: URL, server?: RequestIpServer): boolean {
  if (url.searchParams.get('original') === '1') return false;
  return (isRemoteRequest(req, url, server) || viewerHint(url))
    && getAppSettings()['remote.galleryViewerOriginals'] !== true;
}

function applyRemoteGalleryBridgeFsOptimization(
  req: Request,
  sourceUrl: URL,
  targetPath: string,
  targetUrl: URL,
  server?: RequestIpServer,
): boolean {
  return isRemoteGalleryImageOptimizationEnabled(req, sourceUrl, server)
    && optimizeBridgeQuery(targetPath, targetUrl.searchParams);
}

async function isRemoteMainMediaReadAllowed(req: Request, url: URL, path: string, server?: RequestIpServer): Promise<boolean> {
  if (!isRemoteRequest(req, url, server)) return true;
  const resolved = resolveRuntimePath(path, { allowOutsideRoot: true });
  if (!resolved) return false;
  const authorize = await createGalleryPathAuthorizer(getGalleryBridgeAllowedRoots()).catch(() => null);
  return Boolean(authorize && await authorize(resolved.fullPath));
}

async function resolveGalleryMediaReadPath(path: string): Promise<string | null> {
  const resolved = resolveRuntimePath(path);
  if (!resolved || !isGalleryMediaReadPath(resolved.fullPath)) return null;
  return resolveAllowedGalleryPath(resolved.fullPath, getGalleryTransferAllowedRoots());
}

async function handleFsMedia(route: StudioMediaRoute, req: Request, url: URL, server?: RequestIpServer): Promise<Response> {
  const path = url.searchParams.get('path');
  if (!path) return new Response('Path parameter required', { status: 400 });
  if (!(await isRemoteMainMediaReadAllowed(req, url, path, server))) return new Response('Access denied', { status: 403 });
  try {
    const fullPath = await resolveGalleryMediaReadPath(path);
    if (!fullPath) return new Response('Invalid media path', { status: 403 });
    const remote = route !== 'preview' && isRemoteGalleryImageOptimizationEnabled(req, url, server);
    return await serveStudioMedia(route, req, url.searchParams, path, fullPath, remote, thumbnailService);
  } catch (error) {
    console.error('[FS Media]', route, error);
    const message = route === 'image' ? 'Failed to serve image' : 'Failed to generate ' + route;
    return new Response(message, { status: 500 });
  }
}

async function handleGalleryArchives(req: Request, url: URL): Promise<Response> {
  try {
    if (url.pathname.endsWith('/status')) {
      const job = getGalleryArchiveJob(url.searchParams.get('id') || '');
      return job ? json(job) : json({ error: 'Archive job is no longer available. Check the folder before trying again.' }, 404);
    }
    const body = req.method === 'POST' ? await readJsonObject(req) : null;
    if (req.method === 'POST' && !body) return json({ error: 'Expected a JSON object.' }, 400);
    if (body?.path !== undefined && typeof body.path !== 'string') return json({ error: 'Archive path must be a string.' }, 400);
    const requestedPath = (typeof body?.path === 'string' ? body.path : url.searchParams.get('path') || '').trim();
    if (!requestedPath) return json({ error: 'Select a Gallery folder' }, 400);
    const path = normalizeOutputPathInput(requestedPath);
    if (!path || path === TRASH_ROOT || path.startsWith(`${TRASH_ROOT}/`)) return json({ error: 'Select a normal Gallery folder' }, 400);
    const resolved = resolveRuntimePath(path);
    if (!resolved) return json({ error: 'Invalid archive path' }, 403);
    const physicalPath = await resolveAllowedGalleryPath(resolved.fullPath, [
      ROOT_DIR, getResolvedTrashStorageDir(), ...getConfiguredExternalRoots().map(resolvePathCandidate),
    ]);
    if (!physicalPath) return json({ error: 'Export path resolves outside allowed roots' }, 403);
    if (url.pathname.endsWith('/download')) {
      if (extname(resolved.fullPath).toLowerCase() !== '.zip' || !(await fs.stat(physicalPath)).isFile()) return json({ error: 'Select a ZIP file' }, 400);
      return new Response(Bun.file(physicalPath), { headers: {
        'Content-Type': 'application/zip',
        'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(basename(resolved.fullPath))}`,
        'Cache-Control': 'no-store',
      } });
    }
    try {
      if (!(await fs.stat(physicalPath)).isDirectory()) return json({ error: 'Select a folder' }, 400);
      if (req.method === 'POST') return json(queueGalleryArchive(physicalPath, path), 202);
      return json({ archives: await listGalleryArchives(physicalPath, path) });
    } catch (error) {
      // Fresh installs have no ComfyUI output folder until their first output.
      if (req.method === 'GET' && (error as NodeJS.ErrnoException).code === 'ENOENT') return json({ archives: [] });
      throw error;
    }
  } catch (error) {
    return json({ error: error instanceof Error ? error.message : 'Archive operation failed' }, 400);
  }
}

async function readArchiveDownloadOptions(req: Request): Promise<{ paths: string[]; keepMetadata: boolean } | null> {
  try {
    const contentType = (req.headers.get('content-type') || '').toLowerCase();
    let paths: unknown;
    let metadata: unknown;
    if (contentType.includes('multipart/form-data') || contentType.includes('application/x-www-form-urlencoded')) {
      const formData = await req.formData();
      const rawPaths = formData.get('paths');
      if (typeof rawPaths !== 'string') return null;
      paths = JSON.parse(rawPaths);
      metadata = formData.get('metadata') ?? undefined;
    } else {
      const body = await readJsonObject(req);
      if (!body) return null;
      paths = body.paths;
      metadata = body.metadata;
    }
    if (!Array.isArray(paths) || !paths.every((path): path is string => typeof path === 'string')) return null;
    if (metadata !== undefined && typeof metadata !== 'string') return null;
    return { paths, keepMetadata: typeof metadata !== 'string' || metadata.toLowerCase() !== 'strip' };
  } catch {
    return null;
  }
}

async function handleFsDownloadZip(req: Request, jpeg = false): Promise<Response> {
  try {
    const options = await readArchiveDownloadOptions(req);
    if (!options) return json({ error: 'Expected an array of file paths.' }, 400);
    const { keepMetadata } = options;
    const selected = await galleryDownloadEntries({
      paths: options.paths, signal: req.signal, resolve: resolveRuntimePath, media: isGalleryMediaReadPath,
      authorize: () => createGalleryPathAuthorizer([
        ROOT_DIR, getResolvedTrashStorageDir(), ...getConfiguredExternalRoots().map(resolvePathCandidate),
      ]),
      jpeg: jpeg ? async physicalPath => {
        const sharp = (await import('sharp')).default;
        let image = sharp(physicalPath, { animated: false }).rotate();
        image = keepMetadata ? image.withMetadata() : image;
        const encoded = image.jpeg({ quality: 94, mozjpeg: true, chromaSubsampling: '4:4:4' });
        return keepMetadata
          ? jpegGenerationMetadataStream(encoded, MetadataParser.parse(physicalPath, { throwOnReadError: /\.(png|jpe?g)$/i.test(physicalPath) }))
          : encoded;
      } : undefined,
    });
    if ('error' in selected) return json({ error: selected.error }, selected.status);
    const label = !jpeg ? 'originals' : keepMetadata ? 'jpeg-metadata' : 'jpeg-clean';
    const archive = await buildGalleryDownloadArchive(join(USER_DIR, 'Temp', 'Downloads'), label, selected.entries, req.signal);
    return prepareGalleryDownloadResponse(req, archive, label);
  } catch (error: any) {
    console.error(jpeg ? '[ImageJpegZip] Error:' : '[ImageZip] Error:', error);
    return json({ error: error?.message || (jpeg ? 'Failed to create JPEG zip download' : 'Failed to create zip download') }, 500);
  }
}

async function handleFsMetadata(req: Request, url: URL, server?: RequestIpServer): Promise<Response> {
  const path = url.searchParams.get('path');
  if (!path) return json({ error: 'Path parameter required' }, 400);
  if (!(await isRemoteMainMediaReadAllowed(req, url, path, server))) return json({ error: 'Access denied' }, 403);

  try {
    const fullPath = await resolveGalleryMediaReadPath(path);
    if (!fullPath) return json({ error: 'Invalid media path' }, 403);
    const stat = await fs.stat(fullPath).catch(() => null);
    if (!stat) return json({ error: 'File not found' }, 404);
    const parsed = (await MetadataParser.parse(fullPath)) || {};
    const parsedPowerPrompter = (parsed as any).umbra_power_prompter;
    const parsedPpuid = normalizePowerPrompterReceiptUid(parsedPowerPrompter?.ppuid);
    if (parsedPpuid && parsedPowerPrompter && typeof parsedPowerPrompter === 'object') {
      await writePowerPrompterReceipt(POWER_PROMPTER_RECEIPT_DIR, {
        ppuid: parsedPpuid,
        outputPath: fullPath,
        savedAt: String(parsedPowerPrompter.savedAt || stat.mtime.toISOString()),
        metadata: parsedPowerPrompter as Record<string, unknown>,
      }).catch((error: any) => {
        console.warn('[PowerPrompterReceipt] Failed to backfill receipt:', error?.message || error);
      });
    }
    let imageMetadata: any = {};
    try {
      const sharp = (await import('sharp')).default;
      imageMetadata = await sharp(fullPath).metadata();
    } catch {
      imageMetadata = {};
    }

    return json({
      type: /\.(mp4|webm|mov|avi|mkv|m4v|flv|wmv|gif)$/i.test(fullPath) ? 'video' : 'image',
      name: basename(fullPath),
      size: stat.size,
      modified: stat.mtime.toISOString(),
      format: (parsed as any).format ?? imageMetadata.format,
      exif: imageMetadata.exif,
      ...parsed,
      width: imageMetadata.autoOrient?.width ?? imageMetadata.width ?? (parsed as any).width,
      height: imageMetadata.autoOrient?.height ?? imageMetadata.height ?? (parsed as any).height,
    });
  } catch (error: any) {
    console.error('[Metadata] Error:', error);
    return json({ error: error.message }, 500);
  }
}

async function handlePowerPrompterReceiptLookup(url: URL): Promise<Response> {
  const requestedPpuid = String(url.searchParams.get('ppuid') || '').trim();
  const ppuid = normalizePowerPrompterReceiptUid(requestedPpuid);
  if (!ppuid) {
    return json({ error: 'Enter a valid Power Prompter UID beginning with pp_.' }, 400);
  }

  const receipt = await readPowerPrompterReceipt(POWER_PROMPTER_RECEIPT_DIR, ppuid);
  if (!receipt) {
    return json({
      error: 'No Power Prompter state was found for that PPUID. For older images, open its Gallery details once to index it, then try again.',
    }, 404);
  }

  return json({
    success: true,
    ppuid: receipt.ppuid,
    outputPath: receipt.outputPath,
    savedAt: receipt.savedAt,
    metadata: {
      type: 'image',
      umbra_power_prompter: receipt.metadata,
    },
  });
}

async function handleFsRead(url: URL, signal?: AbortSignal): Promise<Response> {
  const path = url.searchParams.get('path');
  if (!path) return new Response('Path parameter required', { status: 400 });

  try {
    const resolved = resolveRuntimePath(path);
    if (!resolved) return new Response('Invalid path', { status: 403 });

    const fullPath = await resolveAllowedGalleryPath(resolved.fullPath, getGalleryTransferAllowedRoots());
    if (!fullPath) return new Response('Invalid path', { status: 403 });
    const kind = await rawReadKind(fullPath);
    if (kind === 'prompt') {
      if (!await resolveAllowedGalleryPath(fullPath, [join(USER_DIR, 'PowerPrompter')])) return new Response('Invalid path', { status: 403 });
    } else if (kind !== 'media') {
      return new Response('Unsupported file read type', { status: 403 });
    }
    return await readAuthorizedFile(fullPath, signal);
  } catch (error: any) {
    console.error('[Read] Error:', error);
    return new Response('Failed to read file', { status: 500 });
  }
}

async function getPowerPrompterRawWriteActivePaths(): Promise<{ file: string | null; sidecar: string | null }> {
  const active = powerPrompterDocumentSession.file ? await resolvePPPromptFile(powerPrompterDocumentSession.file) : null;
  if (!active) return { file: null, sidecar: null };
  const roots = [PP_PROMPTS_ROOT_ABS];
  const [file, sidecar] = await Promise.all([
    resolveAllowedGalleryPath(active.fullPath, roots),
    resolveAllowedGalleryPath(active.sidecarPath, roots),
  ]);
  return { file, sidecar };
}

// The prompt document lock serializes Studio clients. Revalidate the
// physical path under that lock, immediately before the revision gate.
async function assertPromptWritePath(path: string, fullPath: string, kind: 'card' | 'text') {
  const [current, root] = await Promise.all([
    resolveAllowedGalleryPath(path, [PP_PROMPTS_ROOT_ABS]),
    resolveAllowedGalleryPath(PP_PROMPTS_ROOT_ABS, [PP_PROMPTS_ROOT_ABS]),
  ]);
  if (!current || !root || !isPowerPrompterRawWritePhysicalTarget(path, current, PP_PROMPTS_ROOT_ABS, root)
    || !isPowerPrompterRawWriteActiveTarget(fullPath, current, null)) {
    throw new PowerPrompterSessionConflictError('The Power Prompter ' + kind + ' path changed. Reload it before writing.');
  }
}

async function handleFsWrite(req: Request): Promise<Response> {
  try {
    const { path: filePath, content, encoding, expectedRevision, expectedStorageRevision } = await req.json() as {
      path: string;
      content?: string;
      encoding?: 'utf8' | 'base64';
      expectedRevision?: unknown;
      expectedStorageRevision?: unknown;
    };
    if (!filePath) return json({ error: 'Path required' }, 400);

    const resolved = resolveRuntimePath(filePath);
    if (!resolved) return json({ error: 'Invalid path' }, 400);

    const fullPath = await resolveAllowedGalleryPath(resolved.fullPath, getGalleryTransferAllowedRoots());
    if (!fullPath) return json({ error: 'Invalid path' }, 403);
    const { kind, prompt, logical: logicalFilePath } = await rawMutationPlan(resolved.relativePath, encoding === 'base64');
    if (prompt) {
      const physicalRoot = await resolveAllowedGalleryPath(PP_PROMPTS_ROOT_ABS, [PP_PROMPTS_ROOT_ABS]);
      if (!physicalRoot || !isPowerPrompterRawWritePhysicalTarget(resolved.fullPath, fullPath, PP_PROMPTS_ROOT_ABS, physicalRoot)) {
        return json({ error: 'Power Prompter writes require a canonical path inside Prompts.' }, 403);
      }
    }
    if (kind === 'card') {
      if (encoding === 'base64') {
        return json({ error: 'Power Prompter card writes must use JSON text.' }, 400);
      }
      const logical = await resolvePPPromptFile(logicalFilePath);
      if (!logical) return json({ error: 'Invalid Power Prompter card path' }, 400);
      const authorized = await resolveAllowedGalleryPath(logical.sidecarPath, [PP_PROMPTS_ROOT_ABS]);
      if (!authorized || !isPowerPrompterRawWriteActiveTarget(fullPath, authorized, null)) {
        return json({ error: 'Power Prompter card path changed or is outside Prompts.' }, 403);
      }
      let parsed: unknown;
      try {
        parsed = JSON.parse(String(content ?? ''));
      } catch (error: any) {
        return json({ error: error?.message || 'Invalid Power Prompter card JSON' }, 400);
      }
      try {
        return await mutatePowerPrompterDocumentSession(async () => {
          await restorePowerPrompterDirtySessionUnlocked();
          await assertPromptWritePath(logical.sidecarPath, fullPath, 'card');
          const activePaths = await getPowerPrompterRawWriteActivePaths();
          const active = isPowerPrompterRawWriteActiveTarget(fullPath, activePaths.file, activePaths.sidecar);
          const storageRevision = active ? 'missing' : await getPowerPrompterCardStorageRevision(logical);
          await assertPromptWritePath(logical.sidecarPath, fullPath, 'card');
          const outcome = await runGuardedPowerPrompterRawWrite({
            kind: 'card',
            active,
            currentRevision: powerPrompterDocumentSession.revision,
            expectedRevision,
            storageRevision,
            expectedStorageRevision,
            write: async () => {
              const saveFile = choosePowerPrompterRawCardSaveFile(active, powerPrompterDocumentSession.file, logical.filePath);
              const saved = await savePPCardDocumentForFile(saveFile, parsed, { forceOverwrite: false });
              await syncLegacyPPTextMirror(saveFile, saved);
              return saved;
            },
            publishActiveWrite: (saved) => publishPowerPrompterRawWrite(saved, 'document_saved'),
          });
          return json({
            success: true,
            path: resolved.relativePath,
            guarded: true,
            sessionRevision: outcome.sessionRevision,
          });
        });
      } catch (error: any) {
        return json({ error: error?.message || 'Failed to save Power Prompter card document' }, error instanceof PowerPrompterSessionConflictError ? 409 : 400);
      }
    }

    if (kind === 'denied') {
      return json({ error: 'Unsupported file write type' }, 403);
    }
    if (kind === 'text' && !await resolveAllowedGalleryPath(fullPath, [join(USER_DIR, 'PowerPrompter', 'Prompts')])) {
      return json({ error: 'Text writes must stay in Power Prompter prompts' }, 403);
    }

    if (kind === 'text') {
      try {
        return await mutatePowerPrompterDocumentSession(async () => {
          await restorePowerPrompterDirtySessionUnlocked();
          await assertPromptWritePath(resolved.fullPath, fullPath, 'text');
          const activePaths = await getPowerPrompterRawWriteActivePaths();
          const active = isPowerPrompterRawWriteActiveTarget(fullPath, activePaths.file, null);
          const storageRevision = active ? 'missing' : await getPowerPrompterCardStorageRevision({
            fullPath,
            sidecarPath: `${fullPath}${PP_CARD_DOC_EXT}`,
          });
          await assertPromptWritePath(resolved.fullPath, fullPath, 'text');
          const guard = await rawFileGuard(fullPath, false);
          const outcome = await runGuardedPowerPrompterRawWrite({
            kind: 'text',
            textHasCardSidecar: guard.sidecar,
            textHasOtherHardlinks: guard.linked,
            active,
            currentRevision: powerPrompterDocumentSession.revision,
            expectedRevision,
            storageRevision,
            expectedStorageRevision,
            write: () => fsWorkerService.write({ fullPath, content: content ?? '', encoding: 'utf8' }),
            publishActiveWrite: async () => { throw new Error('Active Power Prompter text writes are not supported.'); },
          });
          return json({ success: true, path: filePath, guarded: true, sessionRevision: outcome.sessionRevision });
        });
      } catch (error: any) {
        if (error instanceof PowerPrompterSessionConflictError) {
          return json({ error: error.message }, 409);
        }
        throw error;
      }
    }

    if (currentGalleryPathPolicy() && (await rawFileGuard(fullPath, true)).linked) {
      return json({ error: 'Remote writes cannot overwrite a multiply linked file.' }, 403);
    }
    await fsWorkerService.write({
      fullPath,
      content: content ?? '',
      encoding: 'base64',
    });
    return json({ success: true, path: filePath });
  } catch (error: any) {
    console.error('[FS Write] Error:', error);
    return json({ error: error.message }, 500);
  }
}

async function handleFsReveal(req: Request, server?: RequestIpServer): Promise<Response> {
  try {
    const requestUrl = new URL(req.url);
    if (isRemoteRequest(req, requestUrl, server)) {
      return json({ error: 'Opening File Explorer is only available from the host PC.' }, 403);
    }
    const body = await req.json() as { path?: string };
    const targetPath = body.path;
    if (!targetPath) return json({ error: 'Path required' }, 400);

    const resolved = resolvePath(targetPath);
    if (!resolved) return json({ error: 'Invalid path' }, 400);

    return await revealValidatedHostPath(resolved.fullPath);
  } catch (error: any) {
    console.error('[FS Reveal] Error:', error);
    return json({ error: error.message || 'Failed to reveal path' }, 500);
  }
}

// Call only after checking the original HTTP request's host identity.
async function revealValidatedHostPath(fullPath: string): Promise<Response> {
  const allowedPath = await resolveAllowedGalleryPath(fullPath, getGalleryTransferAllowedRoots());
  if (!allowedPath) return json({ error: 'Access denied' }, 403);
  const targetStat = await fs.stat(allowedPath).catch(() => null);
  if (!targetStat) return json({ error: 'File not found' }, 404);
  const opened = await hostSelection.reveal(allowedPath, targetStat);
  if (!opened.opened) return json({ error: 'Failed to open file explorer' }, 500);
  return json({ success: true, highlighted: opened.highlighted, fullPath: allowedPath });
}

async function handleLocalServerOpenFolder(req: Request, server?: RequestIpServer): Promise<Response> {
  try {
    const requestUrl = new URL(req.url);
    if (isRemoteRequest(req, requestUrl, server)) {
      return json({ error: 'Opening local server app folders is only available from the host PC.' }, 403);
    }
    const body = await req.json().catch(() => ({})) as { path?: string };
    const rawPath = String(body.path || '').trim();
    if (!rawPath) return json({ error: 'Path required' }, 400);
    if (!isAbsolute(rawPath)) return json({ error: 'Use an absolute folder path.' }, 400);
    const fullPath = resolve(rawPath);
    const targetStat = await fs.stat(fullPath).catch(() => null);
    if (!targetStat) return json({ error: 'Folder not found' }, 404);
    if (!targetStat.isDirectory()) return json({ error: 'Local server app path must be a folder.' }, 400);
    const opened = await hostSelection.reveal(fullPath, targetStat);
    if (!opened.opened) return json({ error: 'Failed to open app folder' }, 500);
    return json({ success: true, fullPath });
  } catch (error: any) {
    console.error('[Local Servers] Open folder error:', error);
    return json({ error: error.message || 'Failed to open app folder' }, 500);
  }
}

async function handleH3PromptForgeModelFolder(req: Request, server?: RequestIpServer): Promise<Response> {
  const requestUrl = new URL(req.url);
  if (!isHostRequest(req, requestUrl, server)) {
    return json({ error: 'Opening the Prompt Forge model folder is only available from the host PC.' }, 403);
  }

  const comfyRoot = getComfyToolRootFast();
  if (!comfyRoot || !await pathAccessible(join(comfyRoot, 'main.py'))) {
    return json({ error: 'Install the managed ComfyUI server before opening its model folder.' }, 404);
  }

  try {
    const modelFolder = join(comfyRoot, 'models', 'llm');
    await fs.mkdir(modelFolder, { recursive: true });
    const opened = await hostSelection.reveal(modelFolder, await fs.stat(modelFolder));
    if (!opened.opened) return json({ error: 'Failed to open the Prompt Forge model folder.' }, 500);
    return json({ success: true, fullPath: modelFolder });
  } catch (error: any) {
    return json({ error: error?.message || 'Failed to open the Prompt Forge model folder.' }, 500);
  }
}

const modelDownloadChanges = new CatalogDownloadChanges(paths => modelIndexWorkerService.invalidatePaths(paths));

async function ensureModelManagerRootsExist() {
  const roots = await getModelManagerRootsResolved();
  for (const root of roots) {
    if (!root.fullPath) continue;
    try {
      await fs.mkdir(root.fullPath, { recursive: true });
    } catch {
      // best effort
    }
  }
}

async function handleModelManagerRoots(): Promise<Response> {
  try {
    await ensureModelManagerRootsExist();
    const roots = await getModelManagerRootsResolved();
    const result = await modelIndexWorkerService.getRoots(roots);
    return json(result);
  } catch (error: any) {
    console.error('[ModelManager] roots error:', error);
    return json({ error: error?.message || 'Failed to load model roots' }, 500);
  }
}

async function handleModelManagerTree(url: URL): Promise<Response> {
  try {
    await ensureModelManagerRootsExist();
    const rawPath = String(url.searchParams.get('path') || MODEL_MANAGER_ROOTS[0].path).trim();
    const resolved = await resolveModelManagerPath(rawPath);
    if (!resolved) return json({ error: 'Invalid model path' }, 400);
    const folder = await fs.stat(resolved.fullPath).catch(() => null);
    if (!folder) return json({ error: 'Model folder not found' }, 404);
    if (!folder.isDirectory()) return json({ error: 'Model path is not a folder' }, 400);
    const payload = await modelIndexWorkerService.tree({
      path: resolved.clientPath,
      fullPath: resolved.fullPath,
    });
    return json(payload);
  } catch (error: any) {
    console.error('[ModelManager] tree error:', error);
    return json({ error: error?.message || 'Failed to load model tree' }, 500);
  }
}

async function handleModelManagerList(url: URL): Promise<Response> {
  try {
    await ensureModelManagerRootsExist();
    const rawPath = String(url.searchParams.get('path') || MODEL_MANAGER_ROOTS[0].path).trim();
    const resolved = await resolveModelManagerPath(rawPath);
    if (!resolved) return json({ error: 'Invalid model path' }, 400);
    const folder = await fs.stat(resolved.fullPath).catch(() => null);
    if (!folder) return json({ error: 'Model folder not found' }, 404);
    if (!folder.isDirectory()) return json({ error: 'Model path is not a folder' }, 400);
    if (url.searchParams.get('recursive') === '1') {
      await assertModelManagerArtifactPath(resolved.fullPath);
      const payload = await modelIndexWorkerService.recursive({
        path: resolved.clientPath,
        fullPath: resolved.fullPath,
      });
      return json(payload);
    }
    const payload = await modelIndexWorkerService.list({
      path: resolved.clientPath,
      fullPath: resolved.fullPath,
      includeMetadata: url.searchParams.get('fast') !== '1',
    });
    return json(payload);
  } catch (error: any) {
    console.error('[ModelManager] list error:', error);
    return json({ error: error?.message || 'Failed to load model list' }, 500);
  }
}

async function handleModelManagerReconcile(req: Request): Promise<Response> {
  try {
    const body = await req.json().catch(() => ({})) as { path?: string; recoverFromCivitai?: boolean; recursive?: boolean };
    const rawPath = String(body.path || MODEL_MANAGER_ROOTS[0].path).trim();
    const resolved = await resolveModelManagerPath(rawPath);
    if (!resolved) return json({ error: 'Invalid model path' }, 400);
    const options = {
      recoverFromCivitai: body.recoverFromCivitai === true,
    };
    const result = body.recursive === true
      ? await reconcileModelManagerFolderRecursive(resolved.fullPath, options)
      : await reconcileModelManagerFolder(resolved.fullPath, options);
    return json(result);
  } catch (error: any) {
    console.error('[ModelManager] reconcile error:', error);
    return json({ error: error?.message || 'Failed to reconcile model metadata' }, 500);
  }
}

async function handleModelManagerInspect(req: Request): Promise<Response> {
  try {
    const body = await req.json().catch(() => ({})) as { path?: string };
    const rawPath = String(body.path || '').trim();
    const resolved = await resolveModelManagerPath(rawPath);
    if (!resolved) return json({ error: 'Invalid model path' }, 400);
    const stat = await fs.stat(resolved.fullPath).catch(() => null);
    if (!stat?.isFile()) return json({ error: 'Select a model file to inspect' }, 400);
    const result = await inspectModelManagerModelFile(resolved.fullPath);
    return json(result);
  } catch (error: any) {
    console.error('[ModelManager] inspect error:', error);
    return json({ error: error?.message || 'Failed to inspect model metadata' }, 500);
  }
}


async function executeModelManagerTransfer(
  mode: ModelManagerFsTransferMode, paths: string[], destination: string, destinationFullPath: string,
  items: ModelManagerTransferItem[], progress?: { onProgress: (progress: any) => void },
) {
  const payload = { items, destination, destinationFullPath };
  const changed = new Set<string>([destinationFullPath]);
  for (const item of items) {
    changed.add(item.sourceFullPath);
    changed.add(dirname(item.sourceFullPath));
    if (item.sourceAlias) {
      changed.add(item.sourceAlias);
      changed.add(dirname(item.sourceAlias));
    }
    if (item.targetFullPath) changed.add(item.targetFullPath);
  }
  try {
    const execution = (mode === 'move'
      ? await fsWorkerService.move({ ...payload, transferMode: 'default' }, progress)
      : await fsWorkerService.copy(payload, progress)) as { results?: unknown; totalUnits?: number };
    const plan = await settleModelFiles(mode, paths, items, execution?.results);
    return { execution, plan };
  } finally {
    // Worker failure may mean a partial transfer. Invalidate only authorized
    // paths from the original plan, including source folder listing caches.
    await modelIndexWorkerService.invalidatePaths([...changed]);
  }
}

async function runModelManagerFsTransferJob(job: ModelManagerFsTransferJob) {
  const { id, mode, items, destination } = job;
  const action = mode === 'copy' ? 'Copy' : 'Move';
  const context = `paths=${items.length} destination="${destination}" job=${id}`;
  console.log(`[ModelManager] ${action} started ${context}`);
  try {
    const progressOptions = {
      onProgress: (progress: any) => {
        const totalUnits = Number(progress?.totalUnits || job.totalUnits);
        const completed = generationRules().modelTransferProgress(
          +(modelManagerFsTransferJobs.get(job.id) === job && job.status === 'running'),
          job.totalUnits, job.completedUnits, totalUnits, Number(progress?.completedUnits ?? job.completedUnits));
        if (completed < 0) return;
        job.totalUnits = totalUnits;
        job.completedUnits = completed;
        job.currentPath = String(progress?.currentPath || '');
      },
    };

    const { execution, plan } = await executeModelManagerTransfer(
      mode, job.paths, destination, job.destinationFullPath, items, progressOptions,
    );
    const units = generationRules().modelTransferUnits(job.totalUnits, execution?.totalUnits ?? 0, items.length);
    job.completedUnits = job.totalUnits = units;
    job.results = plan.results;
    job.confirmed = plan.confirmed;
    job.successfulPaths = plan.successfulPaths;
    job.status = plan.message ? 'failed' : 'completed';
    if (plan.message) job.error = plan.message;
    console.log(`[ModelManager] ${action} ${job.status} ${context} success=${plan.confirmed} ms=${Date.now() - job.startedAt}`);
  } catch (error: any) {
    job.status = 'failed';
    job.error = error?.message || `${action} failed`;
    console.error(`[ModelManager] ${action} failed ${context} ms=${Date.now() - job.startedAt}:`, error);
  } finally {
    job.finishedAt = Date.now();
    modelTransferCache.finish(job);
  }
}

function handleModelManagerFsTransferStatus(url: URL): Response {
  const jobId = String(url.searchParams.get('jobId') || '').trim();
  if (!jobId) return json({ error: 'jobId required' }, 400);

  const job = modelTransferCache.get(jobId);
  if (!job) return json({ error: 'Transfer job not found' }, 404);

  return json({ success: true, job: modelTransferReport(job) });
}

function modelMutationResponse(mode: ModelManagerFsTransferMode | 'delete', execution: object,
  plan: Awaited<ReturnType<typeof settleModelFiles>>) {
  const count = { move: 'moved', copy: 'copied', delete: 'deleted' }[mode];
  return json({
    ...execution, success: !plan.message, results: plan.results, [count]: plan.confirmed,
    ...(plan.message ? { error: plan.message } : {}),
  }, plan.message ? 409 : 200);
}

function handleModelManagerFsMove(req: Request) {
  return handleModelManagerTransfer(req, 'move');
}

function handleModelManagerFsCopy(req: Request) {
  return handleModelManagerTransfer(req, 'copy');
}

async function handleModelManagerTransfer(req: Request, mode: ModelManagerFsTransferMode): Promise<Response> {
  try {
    const body = await readModelManagerFsRequest(req);
    const paths = body?.paths || [];
    if (!paths.length || !body?.destination) return json({ error: 'Missing parameters' }, 400);
    const destination = await resolveModelManagerPath(body.destination);
    if (!destination) return json({ error: 'Invalid destination path' }, 400);

    const { sources, error } = await resolveModelManagerMutationSources(paths, mode, destination.fullPath);
    if (error) return json({ error }, 400);
    const items = await buildModelManagerTransferItems(sources.map(row => row.fullPath), destination.fullPath);
    if (!items.length) return json({ error: 'No valid source paths' }, 400);

    const requested = sources.map(row => row.clientPath);
    if (body.trackProgress) {
      const job = createModelManagerFsTransferJob(mode, requested, destination.clientPath, destination.fullPath, items);
      void runModelManagerFsTransferJob(job);
      return json({ success: true, jobId: job.id, job: modelTransferReport(job, true) });
    }

    const startedAt = Date.now();
    const { execution, plan } = await executeModelManagerTransfer(
      mode, requested, destination.clientPath, destination.fullPath, items,
    );
    console.log(`[ModelManager] ${mode} completed paths=${items.length} success=${plan.confirmed} destination="${destination.clientPath}" ms=${Date.now() - startedAt}`);
    return modelMutationResponse(mode, execution, plan);
  } catch (error: any) {
    console.error(`[ModelManager] ${mode} error:`, error);
    return json({ error: error?.message || (mode === 'move' ? 'Move failed' : 'Copy failed') }, error instanceof RequestBodyTooLargeError ? 413
      : error instanceof ModelManagerFsPathLimitError ? 400
      : error instanceof InvalidModelManagerTransferTargetError ? 403 : 500);
  }
}

async function handleModelManagerFsRename(req: Request): Promise<Response> {
  try {
    const body = await req.json() as { path?: string; oldPath?: string; newName?: string; name?: string };
    const sourceRaw = String(body.path || body.oldPath || '').trim();
    const newName = String(body.newName || body.name || '').trim();
    if (!sourceRaw || !newName) return json({ error: 'Missing parameters' }, 400);
    if (newName.includes('/') || newName.includes('\\') || newName === '.' || newName === '..') {
      return json({ error: 'Invalid file/folder name' }, 400);
    }

    const source = await resolveModelManagerPath(sourceRaw);
    if (!source) return json({ error: 'Invalid source path' }, 400);
    const modelRoots = await modelRootPaths();
    if (await isProtectedModelManagerRoot(source.fullPath, modelRoots)) {
      return json({ error: 'Model root folders cannot be renamed' }, 400);
    }

    const targetFullPath = resolve(dirname(source.fullPath), newName);
    const result = await renameModelFiles(source.fullPath, targetFullPath, modelFileMutation(modelRoots));
    if (!('renamed' in result)) return json({ error: result.message }, result.status);
    return json({
      success: result.status === 200,
      path: source.clientPath,
      newPath: toClientPath(targetFullPath),
      ...(result.message ? { error: result.message } : {}),
    }, result.status);
  } catch (error: any) {
    console.error('[ModelManager] rename error:', error);
    return json({ error: error?.message || 'Rename failed' }, 500);
  }
}

async function handleModelManagerFsDelete(req: Request): Promise<Response> {
  try {
    const body = await readModelManagerFsRequest(req);
    const paths = body?.paths || [];
    if (paths.length <= 0) return json({ error: 'Missing parameters' }, 400);

    const sourceResolution = await resolveModelManagerMutationSources(paths, 'delete');
    if (sourceResolution.error) return json({ error: sourceResolution.error }, 400);
    const resolvedItems = sourceResolution.sources;
    const artifactPaths = await expandModelArtifactPaths(resolvedItems.map((entry) => entry.fullPath));
    const items = artifactPaths.map((fullPath) => ({
      path: toClientPath(fullPath),
      fullPath,
    }));
    if (items.length <= 0) return json({ error: 'No valid paths' }, 400);

    try {
      const execution = await fsWorkerService.delete({ items, force: true }) as { results?: unknown };
      const plan = await settleModelFiles('delete', resolvedItems.map(row => row.clientPath),
        items.map(row => ({ sourcePath: row.path })), execution?.results);
      return modelMutationResponse('delete', execution, plan);
    } finally {
      await modelIndexWorkerService.invalidatePaths([...new Set(items.flatMap(row => [row.fullPath, dirname(row.fullPath)]))]);
    }
  } catch (error: any) {
    console.error('[ModelManager] delete error:', error);
    return json({ error: error?.message || 'Delete failed' }, error instanceof RequestBodyTooLargeError ? 413
      : error instanceof ModelManagerFsPathLimitError ? 400 : 500);
  }
}

async function handleModelManagerFsMkdir(req: Request): Promise<Response> {
  try {
    const body = await req.json() as { path?: string };
    const pathRaw = String(body.path || '').trim();
    if (!pathRaw) return json({ error: 'Missing path' }, 400);
    const destination = await resolveModelManagerPath(pathRaw);
    if (!destination) return json({ error: 'Invalid path' }, 400);
    await fsWorkerService.mkdir({ fullPath: destination.fullPath });
    await modelIndexWorkerService.invalidatePaths([destination.fullPath, dirname(destination.fullPath)]);
    console.log(`[ModelManager] Folder created path="${destination.clientPath}"`);
    return json({ success: true, path: destination.clientPath });
  } catch (error: any) {
    console.error('[ModelManager] mkdir error:', error);
    return json({ error: error?.message || 'Mkdir failed' }, 500);
  }
}

async function handleModelManagerFsReveal(req: Request, server?: RequestIpServer): Promise<Response> {
  try {
    const requestUrl = new URL(req.url);
    if (isRemoteRequest(req, requestUrl, server)) {
      return json({ error: 'Opening File Explorer is only available from the host PC.' }, 403);
    }
    const body = await req.json() as { path?: string };
    const pathRaw = String(body.path || '').trim();
    if (!pathRaw) return json({ error: 'Missing path' }, 400);
    const resolved = await resolveModelManagerPath(pathRaw);
    if (!resolved) return json({ error: 'Invalid path' }, 400);
    return await revealValidatedHostPath(resolved.fullPath);
  } catch (error: any) {
    console.error('[ModelManager] reveal error:', error);
    return json({ error: error?.message || 'Reveal failed' }, 500);
  }
}

const modelMedia = new ModelManagerMediaCache(
  MODEL_MANAGER_MEDIA_CACHE_DIR, modelManagerStateDb, getModelManagerCivitaiToken,
  (path, options) => thumbnailService.generateGridPreview(path, options),
);

function maskCivitaiToken(token: string): string {
  const normalized = String(token || '').trim();
  if (!normalized) return '';
  if (normalized.length <= 8) return '*'.repeat(normalized.length);
  return `${normalized.slice(0, 4)}...${normalized.slice(-4)}`;
}

async function getModelManagerCivitaiToken(): Promise<string> {
  const config = await loadStoredApiKeys();
  return String(config.civitai?.apiToken || config.civitai?.apiKey || '').trim();
}

async function buildModelManagerCivitaiHeaders(accept = 'application/json'): Promise<Headers> {
  const headers = new Headers();
  headers.set('User-Agent', 'UmbraStudio/0.8');
  headers.set('Accept', accept);
  const token = await getModelManagerCivitaiToken();
  if (token) headers.set('Authorization', `Bearer ${token}`);
  return headers;
}

async function handleModelManagerCivitaiAuthGet(): Promise<Response> {
  try {
    const token = await getModelManagerCivitaiToken();
    return json({
      success: true,
      hasToken: Boolean(token),
      maskedToken: maskCivitaiToken(token),
    });
  } catch (error: any) {
    return json({ error: error?.message || 'Failed to read CivitAI account token' }, 500);
  }
}

async function handleModelManagerCivitaiAuthPost(req: Request): Promise<Response> {
  try {
    const body = await req.json().catch(() => ({})) as { apiToken?: unknown; token?: unknown; apiKey?: unknown };
    const token = String(body.apiToken || body.token || body.apiKey || '').trim();
    if (!token) return json({ error: 'Missing CivitAI API token' }, 400);
    await updateStoredApiKeys(config => ({ ...config, civitai: { apiToken: token } }));
    return json({
      success: true,
      hasToken: true,
      maskedToken: maskCivitaiToken(token),
    });
  } catch (error: any) {
    return json({ error: error?.message || 'Failed to save CivitAI account token' }, 500);
  }
}

async function handleModelManagerCivitaiAuthDelete(): Promise<Response> {
  try {
    await updateStoredApiKeys(config => {
      delete config.civitai;
      return config;
    });
    return json({ success: true, hasToken: false, maskedToken: '' });
  } catch (error: any) {
    return json({ error: error?.message || 'Failed to remove CivitAI account token' }, 500);
  }
}

async function handleModelManagerCivitaiSearch(url: URL): Promise<Response> {
  try {
    const attempts = await modelSearchAttempts(url.searchParams);

    const headers = await buildModelManagerCivitaiHeaders('application/json');
    headers.set('Content-Type', 'application/json');

    const pageSignal = AbortSignal.timeout(catalogTimeout('search'));
    return json(await searchCatalogPages(attempts, pageSignal, (target, signal) =>
      requestCivitaiPage<Record<string, unknown>>(target, headers, { signal })));
  } catch (error: any) {
    console.error('[ModelManager] CivitAI search error:', error);
    return json({
      items: [],
      metadata: { nextPage: null },
      warning: civitaiPageError(error),
    });
  }
}

async function loadCivitaiCatalogModel(rawId: string, slim: boolean): Promise<{
  payload: Record<string, unknown>; status: number;
}> {
  try {
    const lookup = await catalogLookup('model', rawId);
    if (lookup.status !== 200) return { payload: { error: lookup.message }, status: lookup.status };
    const target = new URL(`https://civitai.com/api/v1/models/${encodeURIComponent(lookup.name)}`);
    const headers = await buildModelManagerCivitaiHeaders('application/json');
    headers.set('Content-Type', 'application/json');
    const response = await requestCivitaiPage<Record<string, unknown>>(target, headers);
    if (!response.ok) {
      return {
        payload: { error: `CivitAI model request failed (${response.status})`, details: response.details.slice(0, catalogPrefix('detail')) },
        status: catalogStatus(response.status),
      };
    }
    const signal = AbortSignal.timeout(catalogTimeout('metadata'));
    const payload = await prepareCatalogModel(response.data, slim, signal, async versionId => {
      const imagesTarget = catalogImageTarget(versionId);
      const imagesResponse = await fetch(imagesTarget, { headers, signal });
      if (signal.aborted || !imagesResponse.ok) {
        void imagesResponse.body?.cancel().catch(() => {});
        return [];
      }
      const images = await imagesResponse.json() as { items?: Array<Record<string, unknown>> };
      return !signal.aborted && Array.isArray(images.items) ? images.items : [];
    });
    return { payload, status: 200 };
  } catch (error: any) {
    console.error('[ModelManager] CivitAI model error:', error);
    return { payload: { error: civitaiPageError(error) }, status: 502 };
  }
}

async function handleModelManagerCivitaiModel(url: URL): Promise<Response> {
  const { payload, status } = await loadCivitaiCatalogModel(url.searchParams.get('id') || '', url.searchParams.get('slim') === '1');
  return json(payload, status);
}

async function handleModelManagerCivitaiPreviewMetadata(url: URL): Promise<Response> {
  try {
    const lookup = await catalogLookup('preview', '', url.searchParams.get('versionId'));
    if (lookup.status !== 200) return json({ error: lookup.message }, lookup.status);
    const versionId = lookup.value;
    const headers = await buildModelManagerCivitaiHeaders('application/json');
    const target = catalogImageTarget(versionId);
    const result = await requestCivitaiPage<{ items?: Array<Record<string, unknown>> }>(target, headers, {
      timeoutMs: catalogTimeout('metadata'),
    });
    if (!result.ok) return json({ error: 'Preview metadata unavailable' }, result.status);
    return json({ items: (Array.isArray(result.data.items) ? result.data.items : []).map(item => ({
      id: item.id, url: item.url, meta: item.meta,
    })) });
  } catch {
    return json({ error: 'Preview metadata unavailable' }, 502);
  }
}

async function handleModelManagerCivitaiVersion(url: URL): Promise<Response> {
  try {
    const id = url.searchParams.get('id') || '';
    const lookup = await catalogLookup('version', id, id);
    if (lookup.status !== 200) return json({ error: lookup.message }, lookup.status);
    const versionId = lookup.value;

    const headers = await buildModelManagerCivitaiHeaders('application/json');
    headers.set('Content-Type', 'application/json');
    const targetBase = new URL(`https://civitai.com/api/v1/model-versions/${encodeURIComponent(String(versionId))}`);
    const response = await requestCivitaiPage<Record<string, unknown>>(targetBase, headers);
    if (!response.ok) {
      return json({ error: `CivitAI model version request failed (${response.status})`, details: response.details.slice(0, catalogPrefix('detail')) }, catalogStatus(response.status));
    }
    const payload = response.data;
    const parent = await catalogLookup('parent', String(payload?.name || ''), payload?.modelId);
    if (parent.status !== 200) return json({ error: parent.message }, parent.status);
    return json({ modelId: parent.value, versionId, name: parent.name });
  } catch (error: any) {
    console.error('[ModelManager] CivitAI version error:', error);
    return json({ error: civitaiPageError(error) }, 502);
  }
}

async function handleModelManagerCivitaiDownload(req: Request): Promise<Response> {
  try {
    // Snapshots are forwarded to the download worker and retained for queued jobs.
    // Bound the request before parsing so one remote request cannot pin a large
    // copy in both server and worker memory.
    const request = intakeRequest(await readJsonObject(req, false, intakeBodyLimit()), isCivitaiModelDownloadUrl);
    if (request.error) return json({ error: request.error }, 400);
    const { downloadUrl, fileName, modelType, requested, suppliedId, snapshot } = request;
    const modelRoots = await getModelManagerRootsResolved();
    const userRoot = modelRoots.find(root => root.key === 'user');
    if (userRoot) await fs.mkdir(userRoot.fullPath, { recursive: true });
    // Preserve the host-only authorization boundary while avoiding synchronous
    // realpath calls for each configured model root on a request thread.
    const candidate = intakeAllowFolder(requested, !!currentGalleryPathPolicy())
      ? resolvePath(requested, { allowOutsideRoot: true }) : null;
    const exact = candidate && await resolveAllowedGalleryPath(candidate.fullPath, modelRoots.map(root => root.fullPath))
      ? candidate.fullPath : '';
    const stat = exact ? await fs.stat(exact).catch(() => null) : null;
    const plan = await catalogDownload(
      modelRoots.map(root => ({ key: normalizePathForCompare(root.fullPath), user: root.key === 'user' })),
      Boolean(requested), exact ? normalizePathForCompare(exact) : '', Boolean(stat?.isDirectory()),
      fileName, modelType, suppliedId,
    );
    if (plan.status !== 200) return json({ error: plan.message }, plan.status);
    const selectedRoot = modelRoots[plan.index];
    const selection = intakeDestination(selectedRoot?.fullPath, exact, isPathInsideDirectory);
    if (!selection) {
      return json({ error: 'Download destination is outside model roots' }, 400);
    }
    const allowedRootRealPath = await fs.realpath(selectedRoot.fullPath);
    const jobId = suppliedId || `model-download-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
    const workerResult = await modelDownloadWorkerService.startDownload({
      jobId,
      downloadUrl,
      fileName: plan.fileName,
      modelType: plan.modelType,
      destinationRoot: selection === 2 ? exact : selectedRoot.fullPath,
      allowedRootRealPath,
      useExactDestination: selection === 2,
      civitaiToken: await getModelManagerCivitaiToken(),
      snapshot,
    }) as { job?: unknown };
    return json({
      success: true,
      jobId,
      destinationFolder: selection === 2 ? toClientPath(exact) : `User/Models/${plan.folder}`,
      ...(workerResult || {}),
    });
  } catch (error: any) {
    console.error('[ModelManager] CivitAI download error:', error);
    return json({ error: error?.message || 'Failed to start download' },
      intakeFailure(error instanceof RequestBodyTooLargeError, error?.message));
  }
}

async function handleModelManagerDownloadStatus(jobId: string): Promise<Response> {
  try {
    const result = await modelDownloadWorkerService.getStatus(jobId) as {
      job?: {
        status?: string;
        generation?: string;
        createdAt?: number;
        destinationPath?: string;
        destinationRoot?: string;
      } | null;
    };
    const job = result?.job;
    const status = intakeStatus(job);
    if (status !== 200) return json({ success: true, job: null }, status);
    await modelDownloadChanges.observe(jobId.trim(), job!);
    return json({ success: true, ...(result || {}) }, status);
  } catch (error: any) {
    console.error('[ModelManager] download status error:', error);
    return json({ error: error?.message || 'Failed to read download status' }, 500);
  }
}

async function handleModelManagerDownloadHistory(req: Request): Promise<Response> {
  try {
    if (req.method === 'GET') return json({ success: true, ...await modelDownloadWorkerService.list() });
    const body = await readJsonObject(req, false, intakeBodyLimit());
    if (!await validCatalogHistory(body?.jobIds)) return json({ error: 'Expected up to 512 download job IDs' }, 400);
    return json({ success: true, ...await modelDownloadWorkerService.dismiss(body!.jobIds as string[]) });
  } catch (error: any) {
    return json({ error: error?.message || 'Failed to read or clear download history' },
      intakeFailure(error instanceof RequestBodyTooLargeError));
  }
}

async function handleModelManagerDownloadCancel(jobId: string): Promise<Response> {
  try {
    const result = await modelDownloadWorkerService.cancel(jobId);
    return json({ success: true, ...(result as any) });
  } catch (error: any) {
    console.error('[ModelManager] download cancel error:', error);
    return json({ error: error?.message || 'Failed to cancel download job' }, 500);
  }
}

async function handleModelManagerOpenedModelsGet(): Promise<Response> {
  try {
    const state = await modelManagerStateDb.getState();
    return json({
      success: true,
      openedModelIds: state.openedModelIds,
      civitaiClipboard: state.civitaiClipboard.map((entry) => entry.model),
    });
  } catch (error: any) {
    return json({ error: error?.message || 'Failed to read saved models' }, error instanceof CoreError ? error.status : 500);
  }
}

async function handleModelManagerOpenedModelsPost(req: Request): Promise<Response> {
  try {
    const body = await req.json() as {
      openedModelIds?: unknown;
      addModelId?: unknown;
      modelSnapshot?: unknown;
    };
    if (!body || typeof body !== 'object' || Array.isArray(body)) return json({ error: 'Invalid saved model update' }, 400);
    const hasAddModelId = Object.prototype.hasOwnProperty.call(body, 'addModelId');
    const hasOpenedModelIds = Object.prototype.hasOwnProperty.call(body, 'openedModelIds');
    const change = await catalogLookup('edit', '', body.addModelId, { add: hasAddModelId, replace: hasOpenedModelIds });
    if (change.status !== 200) return json({ error: change.message }, change.status);
    const nextState = await modelManagerStateDb.editState({
      addModelId: hasAddModelId ? change.value : undefined,
      openedModelIds: hasOpenedModelIds ? body.openedModelIds : undefined,
      model: body.modelSnapshot,
    });
    const entry = nextState.civitaiClipboard.find(item => item.id === nextState.savedId);
    if (entry) void modelMedia.prewarm(entry.model);
    return json({
      success: true,
      openedModelIds: nextState.openedModelIds,
      civitaiClipboard: nextState.civitaiClipboard.map((entry) => entry.model),
    });
  } catch (error: any) {
    console.error('[ModelManager] opened model ids update error:', error);
    return json({ error: error?.message || 'Failed to update opened model ids' }, error instanceof CoreError ? error.status : 500);
  }
}

async function handleModelManagerOpenedModelsRefresh(req: Request): Promise<Response> {
  try {
    const body = await req.json() as { modelId?: unknown };
    const change = await catalogLookup('saved', '', body.modelId);
    if (change.status !== 200) return json({ error: change.message }, change.status);
    const modelId = change.value;
    // Reuse the catalog object directly. A response round trip would
    // serialize and reparse the full model before publication.
    const { payload: modelPayload, status } = await loadCivitaiCatalogModel(String(modelId), false);
    if (status !== 200) return json({ error: String(modelPayload.error || `Failed to refresh model (${status})`) }, status);
    const identity = await catalogLookup('refresh', '', modelPayload.id, { expected: modelId });
    if (identity.status !== 200) return json({ error: identity.message }, identity.status);

    const nextState = await modelManagerStateDb.editState({ addModelId: modelId, id: modelId, model: modelPayload });
    const entry = nextState.civitaiClipboard.find(item => item.id === nextState.savedId);
    if (!entry) return json({ error: 'Invalid model response from CivitAI' }, 502);
    void modelMedia.prewarm(entry.model);
    return json({
      success: true,
      model: entry.model,
      openedModelIds: nextState.openedModelIds,
      civitaiClipboard: nextState.civitaiClipboard.map((item) => item.model),
    });
  } catch (error: any) {
    console.error('[ModelManager] opened model refresh error:', error);
    return json({ error: error?.message || 'Failed to refresh saved model' }, error instanceof CoreError ? error.status : 500);
  }
}

async function handleModelManagerOpenedModelsDelete(req: Request): Promise<Response> {
  try {
    const body = await req.json() as { modelId?: unknown };
    const change = await catalogLookup('saved', '', body.modelId);
    if (change.status !== 200) return json({ error: change.message }, change.status);
    const modelId = change.value;
    const nextState = await modelManagerStateDb.editState({ deleteModelId: modelId });
    if (nextState.removed) await modelMedia.evict(nextState.removed.model);

    return json({
      success: true,
      removedModelId: modelId,
      openedModelIds: nextState.openedModelIds,
      civitaiClipboard: nextState.civitaiClipboard.map((item) => item.model),
    });
  } catch (error: any) {
    console.error('[ModelManager] opened model delete error:', error);
    return json({ error: error?.message || 'Failed to delete saved model' }, error instanceof CoreError ? error.status : 500);
  }
}

async function handleEditorSearch(url: URL, signal?: AbortSignal): Promise<Response> {
  signal?.throwIfAborted();
  const rawQuery = (url.searchParams.get('q') || '').trim();
  const requestedRoot = (url.searchParams.get('root') || getDefaultOutputRootPath()).trim();
  const rootPath = normalizeOutputPathInput(requestedRoot);
  const { limit, folderLimit, imageLimit } = editorAlbumSearchPlan(url.searchParams);

  if (!rawQuery) return json({ error: 'Search query required' }, 400);

  const query = rawQuery.toLowerCase();
  const resolvedRoot = resolvePath(rootPath);
  if (!resolvedRoot) return json({ error: 'Invalid root path' }, 400);

  const normalizedRoot = resolvedRoot.relativePath === '.' ? '' : resolvedRoot.relativePath.replace(/\\/g, '/');
  const authorize = await createGalleryPathAuthorizer([resolvedRoot.fullPath]);
  const discovery = await discoverFolders({
    roots: [{ fullPath: resolvedRoot.fullPath, clientRootPath: normalizedRoot }],
    query, folderLimit, authorize, signal,
  });
  signal?.throwIfAborted();
  await EditorDb.initDatabase();
  signal?.throwIfAborted();
  const tagged = await EditorDb.searchImagesUnderRoot(query, imageLimit, normalizedRoot);
  const visible = await existingTaggedPaths(tagged, path => resolvePath(path)?.fullPath, authorize, signal);
  const page = await editorSearchPage(discovery.folders, visible, limit, EditorDb.searchTagNames, signal);
  return json({ query: rawQuery, root: normalizedRoot, ...page });
}

async function handleFsTree(url: URL): Promise<Response> {
  const { path, key: normalizedPath, flat, force, maxDepth } = fsNavigation(
    url.searchParams, true, normalizeOutputPathInput, normalizeFsListPathKey, TRASH_ROOT, getDefaultOutputRootPath);
  if (flat) return json({ folders: [] });

  try {
    const resolved = resolveRuntimePath(path);
    if (!resolved) return json({ error: 'Invalid path' }, 400);

    const fullPath = await resolveAllowedGalleryPath(resolved.fullPath, getGalleryTransferAllowedRoots());
    if (!fullPath) return json({ error: 'Access denied' }, 403);
    if (!(await statListingFolder(fullPath))) return json({ folders: [], missing: true, path: normalizedPath });

    const result = await fsWorkerService.tree({ fullPath, targetPath: path, maxDepth, force });
    return json(result);
  } catch (error: any) {
    const code = String(error?.code || '').trim().toUpperCase();
    if (code === 'ENOENT' || code === 'ENOTDIR') {
      return json({
        folders: [],
        missing: true,
        path: normalizedPath,
      });
    }
    console.error('[FS Tree] Error:', error);
    return json({ error: error.message, folders: [] }, 500);
  }
}

async function handleFsFolderSummary(url: URL): Promise<Response> {
  const { path, key: normalizedPath, missing, flat, force } = fsNavigation(
    url.searchParams, false, normalizeOutputPathInput, normalizeFsListPathKey, TRASH_ROOT, getDefaultOutputRootPath);
  if (missing) return json({ error: 'Missing path' }, 400);
  const empty = () => ({ path: normalizedPath, subfolderCount: 0, imageCount: 0, videoCount: 0, totalMediaCount: 0 });
  if (flat) return json(empty());

  try {
    const resolved = resolveRuntimePath(path);
    if (!resolved) return json({ error: 'Invalid path' }, 400);
    const fullPath = await resolveAllowedGalleryPath(resolved.fullPath, getGalleryTransferAllowedRoots());
    if (!fullPath) return json({ error: 'Access denied' }, 403);
    if (force) invalidateFsFolderSummaryForPaths([normalizedPath]);
    const resolvedSummary = await fsFolderSummaries.get(normalizedPath, fullPath, async () => {
      const stat = await statListingFolder(fullPath);
      if (!stat) return empty();
      if (!stat.isDirectory()) return null;
      const summary = await fsWorkerService.folderSummary({ fullPath, targetPath: path, force });
      return fsSummaryCounts(summary, normalizedPath, normalizeOutputPathInput);
    });
    if (!resolvedSummary) return json({ error: 'Path is not a directory' }, 400);
    return json(resolvedSummary);
  } catch (error: any) {
    console.error('[FS Folder Summary] Error:', error);
    return json({ error: error.message }, 500);
  }
}

async function handleFsMkdir(req: Request): Promise<Response> {
  try {
    const { path } = await req.json() as { path: string };
    if (!path) return json({ error: 'Path required' }, 400);

    const resolved = resolveRuntimePath(path);
    if (!resolved) return json({ error: 'Invalid path' }, 400);
    if (!(await resolveAllowedGalleryPath(resolved.fullPath, getGalleryTransferAllowedRoots()))) {
      return json({ error: 'Access denied' }, 403);
    }

    await fsWorkerService.mkdir({ fullPath: resolved.fullPath });
    invalidateFsListCacheForPaths([path, dirname(path)], 'mkdir');
    return json({ success: true, path });
  } catch (error: any) {
    console.error('[Mkdir] Error:', error);
    return json({ error: error.message }, 500);
  }
}

async function handleFsRename(req: Request): Promise<Response> {
  try {
    const body = await req.json() as {
      oldPath?: string;
      name?: string;
      path?: string;
      newName?: string;
    };
    const oldPath = (body.oldPath || body.path || '').trim();
    const name = (body.name || body.newName || '').trim();
    if (!oldPath || !name) return json({ error: 'Missing parameters' }, 400);

    const resolved = resolveRuntimePath(oldPath);
    if (!resolved) return json({ error: 'Invalid path' }, 400);

    if (name.includes('/') || name.includes('\\') || name === '.' || name === '..') {
      return json({ error: 'Invalid folder or file name' }, 400);
    }

    const newPath = resolve(dirname(resolved.fullPath), name);
    if (!isPathInsideAllowedRoots(newPath)) return json({ error: 'Access denied' }, 403);
    const authorize = await createGalleryPathAuthorizer(getGalleryTransferAllowedRoots());
    const approved = await Promise.all([authorize(resolved.fullPath), authorize(newPath)]);
    if (!approved[0] || !approved[1]) {
      return json({ error: 'Access denied' }, 403);
    }

    if (resolve(resolved.fullPath) !== resolve(newPath)) {
      try {
        const targetStat = await fs.lstat(newPath);
        const caseChange = process.platform === 'win32'
          && resolve(resolved.fullPath).toLowerCase() === newPath.toLowerCase();
        const sourceStat = caseChange ? await fs.lstat(resolved.fullPath) : null;
        if (!sourceStat || sourceStat.ino === 0 || sourceStat.ino !== targetStat.ino || sourceStat.dev !== targetStat.dev) {
          return json({ error: 'A file or folder with that name already exists' }, 409);
        }
      } catch (error: any) {
        if (error?.code !== 'ENOENT') throw error;
      }
    }

    const latest = await Promise.all([authorize(resolved.fullPath), authorize(newPath)]);
    if (latest[0] !== approved[0] || latest[1] !== approved[1]) return json({ error: 'Access denied' }, 403);
    await fsWorkerService.rename({
      oldFullPath: resolved.fullPath,
      newFullPath: newPath,
    });
    const warnings = await syncGalleryDbAfterRename([{ path: oldPath, newPath: toClientPath(newPath), success: true }]);
    invalidateFsListCacheForPaths([
      oldPath,
      toClientPath(newPath),
      dirname(oldPath),
      toClientPath(dirname(newPath)),
    ], 'rename');
    return json({ success: true, path: oldPath, newPath: toClientPath(newPath), ...(warnings.length ? { warnings } : {}) });
  } catch (error: any) {
    console.error('[Rename] Error:', error);
    return json({ error: error.message }, 500);
  }
}

async function handleFsRenameBatch(req: Request): Promise<Response> {
  try {
    const body = await req.json() as {
      items?: Array<{
        oldPath?: string;
        path?: string;
        name?: string;
        newName?: string;
      }>;
    };
    const rawItems = Array.isArray(body?.items) ? body.items : [];
    if (rawItems.length === 0) return json({ error: 'Missing items' }, 400);
    const authorize = await createGalleryPathAuthorizer(getGalleryTransferAllowedRoots());

    const results: Array<{
      path: string;
      newPath?: string;
      success: boolean;
      error?: string;
    }> = [];
    const invalidatePaths = new Set<string>();
    for await (const item of planRenameBatch(rawItems, {
      normalizeOutputPathInput, resolvePath: resolveRuntimePath, isPathInsideAllowedRoots, authorize,
    })) {
      const { oldPath } = item;
      if ('error' in item) {
        results.push({ path: oldPath, success: false, error: item.error });
        continue;
      }
      const { resolved, newPath } = item;
      try {
        await fsWorkerService.rename({
          oldFullPath: resolved.fullPath,
          newFullPath: newPath,
        });
        const clientNewPath = toClientPath(newPath);
        results.push({
          path: oldPath,
          newPath: clientNewPath,
          success: true,
        });
        invalidatePaths.add(oldPath);
        invalidatePaths.add(clientNewPath);
        invalidatePaths.add(dirname(oldPath));
        invalidatePaths.add(toClientPath(dirname(newPath)));
      } catch (error: any) {
        results.push({
          path: oldPath,
          success: false,
          error: String(error?.message || 'Rename failed'),
        });
      }
    }

    const warnings = await syncGalleryDbAfterRename(results);
    if (invalidatePaths.size > 0) {
      invalidateFsListCacheForPaths(Array.from(invalidatePaths), 'rename-batch');
    }

    const renamed = results.filter((entry) => entry.success).length;
    return json({
      success: renamed > 0,
      renamed,
      failed: results.length - renamed,
      total: results.length,
      results,
      ...(warnings.length ? { warnings } : {}),
    });
  } catch (error: any) {
    console.error('[Rename Batch] Error:', error);
    return json({ error: error.message }, 500);
  }
}

type MoveTransferMode = 'default' | 'cloud';
type FsMoveResult = { path: string; success: boolean; error?: string; newPath?: string };
type FsMoveJobStatus = 'running' | 'completed' | 'failed';
type FsCopyResult = { path: string; success: boolean; error?: string; newPath?: string };
type FsCopyJobStatus = 'running' | 'completed' | 'failed';

interface FsTransferDetails {
  cancelRequested?: boolean;
  phase?: string;
  fileBytes?: number;
  fileTotalBytes?: number;
  lastProgressAt?: number;
}

interface FsMoveJob extends FsTransferDetails {
  id: string;
  status: FsMoveJobStatus;
  transferMode: MoveTransferMode;
  destination: string;
  paths: string[];
  totalUnits: number;
  completedUnits: number;
  currentPath: string;
  startedAt: number;
  finishedAt?: number;
  error?: string;
  results: FsMoveResult[];
  undoOf?: string;
  undoJobId?: string;
  undonePaths?: string[];
  restoreTargets?: Record<string, string>;
}

interface FsCopyJob extends FsTransferDetails {
  id: string;
  status: FsCopyJobStatus;
  destination: string;
  paths: string[];
  totalUnits: number;
  completedUnits: number;
  currentPath: string;
  startedAt: number;
  finishedAt?: number;
  error?: string;
  results: FsCopyResult[];
}

type ModelManagerFsTransferMode = 'copy' | 'move';
type ModelManagerFsTransferStatus = 'running' | 'completed' | 'failed';

interface ModelManagerFsTransferJob {
  id: string;
  mode: ModelManagerFsTransferMode;
  status: ModelManagerFsTransferStatus;
  destination: string;
  destinationFullPath: string;
  paths: string[];
  items: ModelManagerTransferItem[];
  confirmed: number;
  successfulPaths: number;
  totalUnits: number;
  completedUnits: number;
  currentPath: string;
  startedAt: number;
  finishedAt?: number;
  error?: string;
  results: Array<FsMoveResult | FsCopyResult>;
}

const fsMoveJobs = new Map<string, FsMoveJob>();
const fsCopyJobs = new Map<string, FsCopyJob>();
const galleryTransferControllers = new Map<string, AbortController>();
const galleryTransferJournal = new GalleryTransferJournal(join(ROOT_DIR, 'User', 'Config', 'GalleryTransfers'));
const modelManagerFsTransferJobs = new Map<string, ModelManagerFsTransferJob>();
const FS_MOVE_JOB_TTL_MS = 10 * 60 * 1000;

function createFsMoveJob(paths: string[], destination: string, transferMode: MoveTransferMode): FsMoveJob {
  const id = `fsmove-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  const job: FsMoveJob = {
    id,
    status: 'running',
    transferMode,
    destination,
    paths: [...paths],
    totalUnits: 0,
    completedUnits: 0,
    currentPath: '',
    startedAt: Date.now(),
    results: [],
  };
  fsMoveJobs.set(id, job);
  return job;
}

function createFsCopyJob(paths: string[], destination: string): FsCopyJob {
  const id = `fscopy-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  const job: FsCopyJob = {
    id,
    status: 'running',
    destination,
    paths: [...paths],
    totalUnits: 0,
    completedUnits: 0,
    currentPath: '',
    startedAt: Date.now(),
    results: [],
  };
  fsCopyJobs.set(id, job);
  return job;
}

function createModelManagerFsTransferJob(
  mode: ModelManagerFsTransferMode,
  paths: string[],
  destination: string,
  destinationFullPath: string,
  items: ModelManagerTransferItem[],
): ModelManagerFsTransferJob {
  const id = `mmfs-${mode}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  const job: ModelManagerFsTransferJob = {
    id,
    mode,
    status: 'running',
    destination,
    destinationFullPath,
    paths: [...paths],
    items: items.map((item) => ({ ...item })),
    confirmed: 0,
    successfulPaths: 0,
    totalUnits: 0,
    completedUnits: 0,
    currentPath: '',
    startedAt: Date.now(),
    results: [],
  };
  modelManagerFsTransferJobs.set(id, job);
  return job;
}

const moveJobCache = galleryJobCache(fsMoveJobs, FS_MOVE_JOB_TTL_MS);
const copyJobCache = galleryJobCache(fsCopyJobs, FS_MOVE_JOB_TTL_MS);

const modelTransferCache = galleryJobCache(modelManagerFsTransferJobs, FS_MOVE_JOB_TTL_MS);

function normalizeFsTransferResultPath(value: unknown): string {
  const raw = String(value || '').trim();
  if (!raw) return '';
  try {
    return normalizeOutputPathInput(isAbsolute(raw) ? toClientPath(raw) : raw);
  } catch {
    return normalizeOutputPathInput(raw);
  }
}

async function syncGalleryDbAfterTransfer(
  results: Array<Record<string, unknown>>, mode: 'move' | 'copy',
  pairs = galleryTransferPairs(results, normalizeFsTransferResultPath).pairs,
) {
  if (pairs.length === 0) return;
  await fsWorkerService.reconcileGallery({ mode, pairs });
}

async function syncGalleryDbAfterRename(results: Array<Record<string, unknown>>): Promise<string[]> {
  try {
    await syncGalleryDbAfterTransfer(results, 'move');
    return [];
  } catch (error) {
    console.warn('[Gallery] Rename completed but metadata reconciliation failed:', error);
    return ['Renamed, but Gallery metadata could not be updated. Manual tags may not appear at the new path. Do not repeat the rename.'];
  }
}

async function syncGallerySidecarsAfterTransfer(prepared: GalleryPairs, mode: 'move' | 'copy') {
  let pairs = prepared.map(entry => ({
    source: resolveRuntimePath(entry.sourcePath)?.fullPath,
    target: resolveRuntimePath(entry.targetPath)?.fullPath,
  })).filter((pair): pair is { source: string; target: string } => Boolean(pair.source && pair.target && pair.source !== pair.target));
  if (currentGalleryPathPolicy()) {
    const permitted = await authorizeRemotePaths(pairs.flatMap(pair => [pair.source, pair.target]));
    pairs = pairs.filter((_, i) => permitted[i * 2] && permitted[i * 2 + 1]);
  }
  return transferGalleryMediaSidecars(pairs, mode, await getGalleryTransferPathAuthorizer());
}

function getGalleryTransferAllowedRoots(): string[] {
  return scopedGalleryRoots([ROOT_DIR, getResolvedTrashStorageDir(), ...getConfiguredExternalRoots().map(resolvePathCandidate)]);
}

async function getGalleryTransferPathAuthorizer(): Promise<(fullPath: string) => Promise<boolean>> {
  const authorize = await createGalleryPathAuthorizer(getGalleryTransferAllowedRoots());
  return async fullPath => Boolean(await authorize(fullPath));
}

async function indexGalleryTransfer(job: FsMoveJob | FsCopyJob, mode: 'move' | 'copy', pairs?: GalleryPairs) {
  // Obtain the terminal action before committing. Losing a native session
  // after the database commit must not make a committed job look retryable.
  const done = await galleryIndexDecision('indexed', job);
  await syncGalleryDbAfterTransfer(job.results, mode, pairs);
  Object.assign(job, done, { finishedAt: Date.now() });
}

async function runGalleryTransfer(job: FsMoveJob | FsCopyJob) {
  const moving = 'transferMode' in job;
  const mode = moving ? 'move' : 'copy';
  const controller = new AbortController();
  galleryTransferControllers.set(job.id, controller);
  const owns = () => galleryTransferControllers.get(job.id) === controller
    && (moving ? fsMoveJobs : fsCopyJobs).get(job.id) === job;
  const release = () => {
    if (galleryTransferControllers.get(job.id) === controller) galleryTransferControllers.delete(job.id);
  };
  try {
    job.phase = 'queued';
    await galleryTransferJournal.save(job);
    const isAllowed = await getGalleryTransferPathAuthorizer();
    const destination = resolveRuntimePath(job.destination);
    if (!destination) throw new Error('Invalid destination path');
    if (!(await isAllowed(destination.fullPath))) throw new Error('Transfer destination resolves outside allowed roots');
    job.phase = 'validating';
    const { items, invalid: rejected } = await prepareGalleryTransfer(job.paths, resolveRuntimePath, isAllowed, false, {
      moving, restoreTargets: moving ? job.restoreTargets : undefined, signal: controller.signal,
      progress(path) { if (owns()) job.currentPath = path; },
    });
    job.phase = 'preparing';
    job.results = rejected;
    const invalid = rejected.map(row => row.path);
    const route = galleryExecutionRoute(controller.signal.aborted, items.length, moving);
    if (route === 1) throw new Error('No valid source paths');

    const payload = { items, destination: job.destination, destinationFullPath: destination.fullPath };
    const progress = trackTransferProgress(job, owns);
    const options = { signal: controller.signal, onProgress: progress.onProgress };
    let execution;
    let events: unknown[];
    try {
      // Accepted cancellation during validation must still reach settlement,
      // without giving an incomplete or unauthorized plan to the worker.
      if (!route) {
        execution = { totalUnits: job.paths.length, results: job.paths.map(path => ({
          path, success: false, error: 'Transfer cancelled; unfinished source retained',
        })) };
      } else {
        execution = moving
          ? await fsWorkerService.move({ ...payload, transferMode: job.transferMode, restoreExact: Boolean(job.undoOf) }, options)
          : await fsWorkerService.copy(payload, options);
      }
    } finally {
      // No cancellation may claim success after the worker has returned,
      // including while the final native reduction is in flight.
      release();
      events = progress.close();
    }
    const outcome = await settleGalleryTransfer(job.paths, invalid, execution, job, events);
    Object.assign(job, outcome.progress);
    job.results = outcome.results;
    await galleryTransferJournal.save(job);
    const { pairs } = galleryTransferPairs(job.results, normalizeFsTransferResultPath);
    const warnings = await syncGallerySidecarsAfterTransfer(pairs, mode);
    job.phase = 'indexing';
    await galleryTransferJournal.save(job);
    try {
      await indexGalleryTransfer(job, mode, pairs);
    } catch (error) {
      throw new Error('Files transferred, but Gallery indexing failed. Do not repeat the file transfer. ' + String(error));
    }
    if (warnings.length) job.error = warnings.join('\n');
  } catch (error: any) {
    job.status = 'failed';
    job.error = error?.message || (moving ? 'Move job failed' : 'Copy job failed');
    job.finishedAt = Date.now();
  } finally {
    release();
    invalidateFsListCacheForPaths([job.destination, ...job.paths, ...job.results.flatMap(result => result.newPath ? [result.newPath] : [])], mode);
    await galleryTransferJournal.save(job).catch((error) => { job.error = 'Transfer history could not be saved: ' + String(error); });
    if (moving) moveJobCache.finish(job);
    else copyJobCache.finish(job);
  }
}

const recoverGalleryTransfer = createGalleryRecovery(galleryTransferJournal);
async function readArchivedGalleryTransfer(id: string, kind: 'move'): Promise<FsMoveJob | null>;
async function readArchivedGalleryTransfer(id: string, kind: 'copy'): Promise<FsCopyJob | null>;
async function readArchivedGalleryTransfer(id: string): Promise<FsMoveJob | FsCopyJob | null>;
async function readArchivedGalleryTransfer(id: string, kind?: 'move' | 'copy'): Promise<FsMoveJob | FsCopyJob | null> {
  if (!/^fs(move|copy)-[\w-]+$/.test(id)) return null;
  if (kind && !id.startsWith('fs' + kind + '-')) return null;
  return await recoverGalleryTransfer(id) as FsMoveJob | FsCopyJob | null;
}

// Hold ownership synchronously until the plan has either failed or been
// published in the live map. Status reads and controller aborts stay immediate.
const galleryTransferDecisions = new Set<string>();
async function handleGalleryTransferReconcile(req: Request): Promise<Response> {
  const { jobId } = await req.json() as { jobId?: string };
  const id = String(jobId || '');
  if (galleryTransferDecisions.has(id)) return json({ error: 'Transfer update in progress' }, 409);
  galleryTransferDecisions.add(id);
  try {
    const job = fsMoveJobs.get(id) || fsCopyJobs.get(id) || await readArchivedGalleryTransfer(id);
    if (!job) return json({ error: 'Transfer not found' }, 404);
    const patch = await galleryIndexDecision('reconcile', job);
    const mode = id.startsWith('fscopy-') ? 'copy' : 'move';
    Object.assign(job, patch, { error: undefined });
    if (mode === 'copy') fsCopyJobs.set(id, job);
    else fsMoveJobs.set(id, job as FsMoveJob);
    void (async () => {
      try {
        await galleryTransferJournal.save(job);
        await indexGalleryTransfer(job, mode);
        invalidateFsListCacheForPaths([job.destination, ...job.paths], mode);
      } catch (error) {
        job.status = 'failed';
        job.error = 'Gallery indexing still needs attention: ' + String(error);
        job.finishedAt = Date.now();
      } finally {
        await galleryTransferJournal.save(job).catch(error => console.warn('[Gallery] Transfer journal:', error));
        if (mode === 'move') moveJobCache.finish(job as FsMoveJob);
        else copyJobCache.finish(job);
      }
    })();
    return json({ success: true, jobId: id });
  } catch (error) {
    if (error instanceof CoreError) return json({ error: error.message }, error.status);
    throw error;
  } finally {
    galleryTransferDecisions.delete(id);
  }
}

async function handleGalleryTransferCancel(req: Request): Promise<Response> {
  const { jobId } = await req.json() as { jobId?: string };
  const id = String(jobId || '');
  const job = fsMoveJobs.get(id) || fsCopyJobs.get(id);
  if (!job) return json({ error: 'Active transfer not found' }, 404);
  if (job.status !== 'running') return json({ success: true });
  const controller = galleryTransferControllers.get(id);
  if (!controller || job.phase === 'indexing' || job.phase === 'sidecars') {
    return json({ error: 'Files have transferred; Gallery is finishing updates' }, 409);
  }
  job.cancelRequested = true;
  controller.abort();
  await galleryTransferJournal.save(job);
  return json({ success: true });
}

async function handleFsMoveStatus(url: URL): Promise<Response> {
  const report = await galleryJobStatus('move', url, moveJobCache,
    id => readArchivedGalleryTransfer(id, 'move'), normalizeFsTransferResultPath);
  return json(report.body, report.status);
}

async function handleFsCopyStatus(url: URL): Promise<Response> {
  const report = await galleryJobStatus('copy', url, copyJobCache,
    id => readArchivedGalleryTransfer(id, 'copy'), normalizeFsTransferResultPath);
  return json(report.body, report.status);
}

async function handleFsUndoMove(req: Request): Promise<Response> {
  let lockedId = '';
  let prepared: FsMoveJob | null = null;
  try {
    const { jobId } = await req.json() as { jobId?: string };
    if (typeof jobId !== 'string' || !/^fsmove-[\w-]+$/.test(jobId)) return json({ error: 'Valid move jobId required' }, 400);
    if (galleryTransferDecisions.has(jobId)) return json({ error: 'Undo is already being prepared' }, 409);
    lockedId = jobId;
    galleryTransferDecisions.add(jobId);
    const original = fsMoveJobs.get(jobId) || await readArchivedGalleryTransfer(jobId, 'move');
    if (!original) return json({ error: 'Move history is unavailable' }, 404);
    const previous = original.undoJobId
      ? fsMoveJobs.get(original.undoJobId) || await readArchivedGalleryTransfer(original.undoJobId, 'move')
      : null;
    const plan = await planGalleryUndo(original, previous);
    if (plan.reuse) {
      if (plan.undonePaths.length > (original.undonePaths?.length ?? 0)) {
        const updated = { ...original, undonePaths: plan.undonePaths };
        await galleryTransferJournal.save(updated);
        fsMoveJobs.set(original.id, updated);
        moveJobCache.finish(updated);
      }
      return json({ success: true, jobId: plan.reuse });
    }
    // The plan contains only result positions. Resolve both paths under the
    // live caller policy, then recheck them before the worker is dispatched.
    const targets: Record<string, string> = Object.create(null);
    for (const index of plan.pending) {
      const result = original.results[index];
      const source = await resolveRequestPath(result.newPath!);
      const target = await resolveRequestPath(result.path);
      if (!source || !target || !isPathInsideAllowedRoots(source.fullPath) || !isPathInsideAllowedRoots(target.fullPath)) {
        return json({ error: 'A recorded move path is no longer accessible' }, 403);
      }
      targets[result.newPath!] = target.fullPath;
    }
    const undo = createFsMoveJob(Object.keys(targets), dirname(Object.values(targets)[0]), 'default');
    prepared = undo;
    undo.undoOf = original.id;
    undo.restoreTargets = targets;
    await galleryTransferJournal.save(undo);
    const updated = { ...original, undonePaths: plan.undonePaths, undoJobId: undo.id };
    await galleryTransferJournal.save(updated);
    fsMoveJobs.set(original.id, updated);
    moveJobCache.finish(updated);
    void runGalleryTransfer(undo);
    return json({ success: true, jobId: undo.id });
  } catch (error) {
    if (prepared) {
      prepared.status = 'failed';
      prepared.error = 'Undo could not start because its transfer history could not be saved. No files were restored.';
      prepared.finishedAt = Date.now();
      await galleryTransferJournal.save(prepared).catch(() => undefined);
      moveJobCache.finish(prepared);
    }
    return json({ error: error instanceof Error ? error.message : 'Unable to undo move' }, error instanceof CoreError ? error.status : 500);
  } finally {
    if (lockedId) galleryTransferDecisions.delete(lockedId);
  }
}

async function handleFsTransfer(req: Request, mode: 'move' | 'copy'): Promise<Response> {
  try {
    const { paths, destination, trackProgress } = await req.json() as { paths: string[]; destination: string; trackProgress?: boolean };
    const remote = !!currentGalleryPathPolicy();
    const route = galleryTransferRoute(paths, destination, trackProgress, remote);
    if (!route) return json({ error: 'Missing parameters' }, 400);
    const authorize = await getGalleryTransferPathAuthorizer().catch(() => null);
    if (!authorize) return json({ error: 'Transfer path authorization is unavailable' }, 403);
    const resolved = resolveRuntimePath(destination);
    if (!resolved) return json({ error: 'Invalid destination path' }, 403);
    if (!await authorize(resolved.fullPath)) return json({ error: 'Transfer destination resolves outside allowed roots' }, 403);

    // Remote background requests validate here and again at execution.
    const prepared = route === 3 ? null : await prepareGalleryTransfer(paths, resolveRuntimePath, authorize, remote);
    if (route !== 1 || !prepared) {
      // HTTP moves always use the default mode. Cloud moves are internal.
      const job = mode === 'move' ? createFsMoveJob(paths, destination, 'default') : createFsCopyJob(paths, destination);
      invalidateFsListCacheForPaths([destination, ...paths], mode);
      void runGalleryTransfer(job);
      return json({ success: true, jobId: job.id });
    }
    const { items, invalid } = prepared;
    if (!items.length) return json({ error: 'No valid source paths' }, 400);
    if (currentGalleryPathPolicy()) {
      const permitted = await authorizeRemotePaths([resolved.fullPath, ...items.map(item => item.sourceFullPath)]);
      if (!permitted.every(Boolean)) return json({ error: 'Access denied' }, 403);
    }
    const payload = { items, destination, destinationFullPath: resolved.fullPath };
    const execution = mode === 'move'
      ? await fsWorkerService.move({ ...payload, transferMode: 'default' })
      : await fsWorkerService.copy(payload);
    const { results, confirmed } = await settleGalleryTransfer(paths, invalid.map(row => row.path), execution);
    const { pairs, targets } = galleryTransferPairs(results, normalizeFsTransferResultPath);
    await syncGallerySidecarsAfterTransfer(pairs, mode);
    await syncGalleryDbAfterTransfer(results, mode, pairs);
    invalidateFsListCacheForPaths([destination, ...paths, ...(mode === 'copy' ? targets.map(path => toClientPath(path)) : targets)], mode);
    return json({ success: true, results, [mode === 'move' ? 'moved' : 'copied']: confirmed, total: paths.length });
  } catch (error: any) {
    if (error instanceof TransferAccessError) return json({ error: error.message }, 403);
    console.error('[FS Transfer] Error:', error);
    return json({ error: error.message }, 500);
  }
}

async function handleFsUpload(req: Request): Promise<Response> {
  try {
    const formData = await req.formData();
    const destinationPart = formData.get('destination');
    const rawDestination = typeof destinationPart === 'string' ? destinationPart.trim() : '';
    const dest = generationRules().fsUploadStep(0, +(destinationPart !== null && typeof destinationPart !== 'string')
      | (+(rawDestination === 'Library') << 1), rawDestination.length, 0);
    if (!dest) return json({ error: 'Invalid upload destination' }, 400);
    const destination = dest === 1 ? getDefaultOutputRootPath() : normalizeOutputPathInput(rawDestination);
    const checkDuplicates = formData.get('checkDuplicates') === 'true';

    let files: Awaited<ReturnType<typeof planGalleryUploads>>;
    try { files = await planGalleryUploads(formData, req.signal); }
    catch (error: any) {
      if (error.status === 400) return json({ error: error.message }, 400);
      throw error;
    }
    if (!files.length) return json({ error: 'No files provided' }, 400);

    const resolved = resolveRuntimePath(destination);
    if (!resolved) return json({ error: 'Invalid target path' }, 400);
    if (!isPathInsideAllowedRoots(resolved.fullPath)) {
      return json({ error: 'Upload destination is outside allowed roots' }, 403);
    }

    const uploadRoots = [
      getDefaultOutputRootPath(),
      COMFY_OUTPUT_ROOT,
      LEGACY_OUTPUT_ROOT,
      join(USER_DIR, 'Temp', 'ImageInspector'),
      ...getConfiguredExternalRoots(),
    ].map(resolvePathCandidate);
    let uploadDirectory: string;
    try {
      uploadDirectory = await prepareGalleryUploadDirectory(resolved.fullPath, uploadRoots);
    } catch (error: any) {
      return json({ error: error?.message || 'Upload destination is unavailable' }, 400);
    }

    if (checkDuplicates) {
      try {
        const duplicates = await checkGalleryUploads(uploadDirectory, files, req.signal);
        if (duplicates.length) return json({ duplicates, needsConfirmation: true }, 409);
        return json({ noDuplicates: true, checked: files.length }, 200);
      } catch (error: any) {
        if (error.status === 400) return json({ error: error.message }, 400);
        return json({ error: 'Could not check upload duplicates' }, 500);
      }
    }

    const { results, targets, uploaded } = await publishGalleryUploads(
      uploadDirectory, resolved.fullPath, files, packet => fsWorkerService.upload(packet), req.signal,
    );
    invalidateFsListCacheForPaths([destination, ...targets.map(path => toClientPath(path))], 'upload');
    return json({ success: true, results, uploaded, total: files.length });
  } catch (error: any) {
    console.error('[Upload] Error:', error);
    return json({ error: error.message }, 500);
  }
}

// ============================================
// IMAGE EDITOR
// ============================================

async function handleEditorSave(req: Request): Promise<Response> {
  try {
    const { path: relativePath } = await req.json() as { path: string };

    if (!relativePath) {
      return json({ error: 'No path provided' }, 400);
    }

    const resolved = resolvePath(relativePath);
    if (!resolved) {
      return json({ error: 'Invalid path' }, 400);
    }

    const { fullPath } = resolved;

    if (!await pathAccessible(fullPath)) {
      return json({ error: 'File not found' }, 404);
    }

    // Check if it's an image
    const ext = extname(fullPath).toLowerCase();
    if (!['.jpg', '.jpeg', '.png', '.webp', '.bmp', '.tiff'].includes(ext)) {
      return json({ error: 'Only image files can be edited' }, 400);
    }

    // Simplified server mode: server-side editor output is disabled.
    return json({ error: 'Image editing disabled in simplified mode' }, 501);
  } catch (error: any) {
    console.error('[Editor Save] Error:', error);
    return json({ error: error.message }, 500);
  }
}

// ============================================
// MAIN SERVER
// ============================================

// Initialize Editor Database after the server binds so SQLite contention cannot
// make startup look dead.

/** Embed AI generation metadata from source image into exported buffer */
async function embedMetadataIntoBuffer(buffer: Buffer, sourcePath: string, filename: string): Promise<Buffer> {
  try {
    const resolved = resolvePath(sourcePath, { allowOutsideRoot: true });
    let fullSourcePath = resolved?.fullPath || '';
    let available = !!fullSourcePath && await pathAccessible(fullSourcePath);
    if (!available && !isAbsolutePathInput(sourcePath)) {
      // Older editor clients supplied paths relative to User rather than the runtime root.
      fullSourcePath = resolvePath(join(USER_DIR, sourcePath), { allowOutsideRoot: true })?.fullPath || '';
      available = !!fullSourcePath && await pathAccessible(fullSourcePath);
    }
    if (!available) {
      throw new Error('The source image for metadata was not found. Restore the source or turn off Embed Metadata.');
    }

    const metadata = await MetadataParser.parse(fullSourcePath, { throwOnReadError: /\.(png|jpe?g)$/i.test(fullSourcePath) });
    const chunks = generationMetadataChunks(metadata);
    if (!Object.keys(chunks).length) return buffer;

    const metaText = chunks.parameters || '';

    const sharp = (await import('sharp')).default;
    const ext = filename.split('.').pop()?.toLowerCase();

    if (ext === 'png') {
      // iTXt preserves non-Latin prompts; tEXt is limited to Latin-1.
      return await sharp(buffer)
        .withMetadata({})
        .png()
        .toBuffer()
        .then(async (buf: Buffer) => {
          return embedPngGenerationMetadata(buf, chunks);
        });
    } else if (ext === 'jpg' || ext === 'jpeg') {
      const encoded = await sharp(buffer)
        .withMetadata(metaText ? { exif: { IFD0: { ImageDescription: metaText } } } : {})
        .jpeg()
        .toBuffer();
      return embedJpegGenerationMetadata(encoded, chunks);
    } else {
      if (!metaText) return buffer;
      // Other formats retain the existing EXIF ImageDescription export.
      return await sharp(buffer)
        .withMetadata({
          exif: {
            IFD0: { ImageDescription: metaText },
          },
        })
        .toBuffer();
    }
  } catch (err) {
    console.error('[Export] Metadata embedding failed:', err);
    throw err;
  }
}

type UmbraSocketData = ProxySocketState & {
  targetUrl?: string;
  proxyCookieHeader?: string;
  proxyWsProtocol?: string;
  remoteClient?: boolean;
  remoteSessionHash?: string;
  remoteSessionExpiresAt?: number;
};

const mainActionLogger = createActionLogger({ process: 'Umbra main', diagnostics: isBackendDiagnosticLoggingEnabled, suppressed: req => isReturnedMainAction(req, GALLERY_BRIDGE_TOKEN) });

// Track short interactive saves through parsing, native work and commit.
// A database barrier alone misses a handler still reading its request body.
const pendingSaves = new Set<Promise<void>>();
function trackSave(path: string, method: string) {
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') return;
  if (!/^\/api\/(?:editor\/|settings(?:\/|$)|dataset\/save-caption$|powerprompter\/(?:settings|session|queues|queue-history)(?:\/|$)|(?:gallery-bridge\/)?fs\/(?:reorder$|tags\/))/.test(path)) return;
  let finish!: () => void;
  const save = new Promise<void>(resolve => { finish = resolve; });
  pendingSaves.add(save);
  return () => { pendingSaves.delete(save); finish(); };
}

async function waitForAcceptedSaves() {
  if (!pendingSaves.size) return;
  // A disconnected client can leave a body unfinished. Keep shutdown bounded.
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      Promise.all(pendingSaves),
      new Promise<void>(resolve => { timer = setTimeout(resolve, 6_000); }),
    ]);
    if (pendingSaves.size) console.warn('[Shutdown] Timed out waiting for unfinished save requests:', pendingSaves.size);
  } finally {
    clearTimeout(timer);
  }
}

// Keep root discovery inside the guarded promise. Any lookup failure
// must reject the request rather than entering an unscoped handler.
async function prepareRemoteFilesystemPolicy(req: Request) {
  const path = new URL(req.url).pathname;
  const previews = req.method === 'GET' && ['/api/fs/image', '/api/fs/thumbnail', '/api/gallery-bridge/fs/image', '/api/gallery-bridge/fs/thumbnail'].includes(path)
    || req.method === 'POST' && ['/api/comfy/copy-image', '/api/comfy/copy-media', '/api/comfy/ensure-media'].includes(path);
  const mediaPreviewRoots = previews ? await modelRootPaths() : undefined;
  const roots = () => [getResolvedTrashStorageDir(), ...getConfiguredExternalRoots().map(resolvePathCandidate)];
  const extraRoots = roots();
  const comfyRoot = getComfyToolRootFast();
  const policy = await createRemoteFilesystemPolicy(ROOT_DIR, SOURCE_DIR, extraRoots, { comfyRoot, mediaPreviewRoots });
  // A slow inventory must not publish a grant removed during the lookup.
  const current = roots();
  if (current.length !== extraRoots.length || current.some((path, i) => extraRoots[i] !== path)
    || comfyRoot !== getComfyToolRootFast()) throw new Error('Filesystem settings changed during authorization.');
  return policy;
}

const server = Bun.serve<UmbraSocketData>({
  port: PORT,
  hostname: HOST,
  idleTimeout: 120,

  fetch: mainActionLogger.wrap((req: Request, server: Bun.Server<UmbraSocketData>) => withRemoteFilesystemPolicy(
    isRemoteFilesystemRoute(new URL(req.url).pathname) && !isHostRequest(req, new URL(req.url), server)
      ? prepareRemoteFilesystemPolicy(req)
      : undefined,
    async () => {
    const requestStartedAt = Date.now();
    let responseStatus = 0;
    const url = new URL(req.url);
    const path = url.pathname;
    const method = req.method;
    const rawOrigin = req.headers.get('origin');
    const resolvedOrigin = resolveCorsOrigin(rawOrigin, req);

    if (rawOrigin != null && requiresQueueControlBrowserOrigin(path)
      && !await isAllowedQueueControlBrowserOriginWithDiscovery({
        origin: rawOrigin,
        host: req.headers.get('host'),
        listenerPort: PORT,
        localHosts: [
          ...getLocalNetworkAddressSet(),
          os.hostname(),
          `${os.hostname()}.local`,
        ],
        remoteOrigins: getRemoteConfiguredCorsOrigins(),
      }, async () => {
        if (!isTailscaleHostname(rawOrigin)) return [];
        // Read the local daemon, never trust an address merely because it was
        // supplied in Host/Origin/forwarded headers. HTTPS URLs are returned
        // only when Serve targets this exact Umbra listener.
        const access = await tailscaleDiscovery.info(PORT, HOST);
        return access.connected ? [...access.httpUrls, ...access.httpsUrls] : [];
      })) {
      return new Response('Queue control origin denied', {
        status: 403,
        headers: createCorsHeadersForOrigin(DEFAULT_CORS_ORIGIN),
      });
    }

    if (rawOrigin && !resolvedOrigin) {
      return new Response('CORS origin denied', {
        status: 403,
        headers: createCorsHeadersForOrigin(DEFAULT_CORS_ORIGIN),
      });
    }

    if (isShuttingDown && !['GET', 'HEAD', 'OPTIONS'].includes(method)) {
      return json({ error: 'Studio is shutting down. Retry after restarting.' }, 503);
    }
    const finishSave = trackSave(path, method);
    try {
      const response = await corsOriginContext.run(resolvedOrigin || DEFAULT_CORS_ORIGIN, async () => {
      try {
        // CORS preflight
        if (method === 'OPTIONS') return new Response(null, { headers: getCorsHeaders() });

        const hostRequest = isHostRequest(req, url, server);
        const sessionMutationIssue = officialComfySession ? await officialComfySessionMutationIssue(path, method, isComfyRootProxyPath(path)) : null;
        if (sessionMutationIssue) return json({ success: false, error: sessionMutationIssue }, 409);
        // Ordinary host routes need neither remote file. Remote requests,
        // status, setup and upgrades always get a fresh snapshot. Session
        // pruning stays with those reads, never on the gallery hot path.
        const route = proxyRoute(path, hostRequest, method, req.headers.has('upgrade'));
        const settingsSnapshot = route.readRemoteState ? await remoteSettingsFile.read() : null;
        const admissionRevision = remoteSettingsFile.version();
        const remoteConnectionSettings = settingsSnapshot
          ? remoteSettingsFile.confirm(settingsSnapshot) : defaultRemoteConnectionSettings();
        let tailscaleRequest = !hostRequest && isTailscaleRequest(req, url, remoteConnectionSettings, server);
        if (tailscaleRequest && remoteConnectionSettings.enabled && !IS_UMBRA_DEV_MODE) {
          tailscaleRequest = await isVerifiedPublishedTailscaleRequest(req, url, remoteConnectionSettings, server);
        }
        const remoteAccess = resolveRemoteRequestAccess({
          enabled: remoteConnectionSettings.enabled,
          hostRequest,
          tailscaleRequest,
          tailscaleOnly: isTailscaleOnlyRemoteAccess(
            !IS_UMBRA_DEV_MODE,
            remoteConnectionSettings.preferredMode,
          ),
        });
        if (!remoteAccess.allowed) {
          const error = remoteAccess.reason === 'remote-disabled'
            ? 'Umbra Remote is disabled on this host.'
            : 'Umbra Remote is available through Tailscale only in published builds.';
          return json({
            ok: false,
            remoteDisabled: remoteAccess.reason === 'remote-disabled',
            tailscaleRequired: remoteAccess.reason === 'tailscale-required',
            error,
          }, 403);
        }

        const authSnapshot = route.readRemoteState ? await remoteAuthFile.read() : null;
        if (admissionRevision !== remoteSettingsFile.version()) return remoteSettingsChanged();
        const loadedRemoteAuthConfig = authSnapshot ? remoteAuthFile.confirm(authSnapshot) : null;
        const effectiveRemoteAuthConfig = loadedRemoteAuthConfig ? pruneRemoteSessions(loadedRemoteAuthConfig) : null;
        if (loadedRemoteAuthConfig && effectiveRemoteAuthConfig) {
          if ((loadedRemoteAuthConfig.sessions || []).length !== (effectiveRemoteAuthConfig.sessions || []).length) {
            saveRemoteAuthConfig(effectiveRemoteAuthConfig);
          }
        }

        if (method === 'GET' && path === REMOTE_CONNECTIVITY_PATH) {
          return json(createRemoteConnectivityStatus(
            remoteConnectionSettings.requireRemoteAuth !== false,
            Boolean(effectiveRemoteAuthConfig),
          ), { headers: { 'Cache-Control': 'no-store' } });
        }

        if (method === 'GET' && path === '/api/remote/auth/status') {
          return json(createRemoteAuthStatus(req, url, effectiveRemoteAuthConfig, remoteConnectionSettings, server));
        }

        if (method === 'GET' && path === '/api/remote/metrics/ping') {
          const serverReceivedAt = Date.now();
          return json({
            ok: true,
            clientId: String(url.searchParams.get('clientId') || '').slice(0, 120),
            clientSentAt: Number(url.searchParams.get('sentAt') || 0) || 0,
            serverReceivedAt,
            serverSentAt: Date.now(),
          });
        }

        if (method === 'POST' && path === '/api/remote/auth/setup') {
          if (isRemoteRequest(req, url, server)) {
            return json({ error: 'Remote auth setup is only available from the host browser.' }, 403);
          }
          const body = await readJsonObject(req, false, REMOTE_AUTH_REQUEST_MAX_BYTES);
          if (!body) return json({ error: 'Expected a JSON object.' }, 400);
          const username = String(body?.username || '').trim();
          const password = String(body?.password || '');
          if (username.length < 3) return json({ error: 'Username must be at least 3 characters.' }, 400);
          if (password.length < 8) return json({ error: 'Password must be at least 8 characters.' }, 400);
          return await remoteLogin.run(true, req.signal, async () => {
            const salt = randomBytes(16).toString('hex');
            const passwordHash = await deriveRemotePassword(password, salt, REMOTE_AUTH_PBKDF2_ITERATIONS);
            if (req.signal.aborted || isShuttingDown) return remoteLoginUnavailable(req.signal.aborted);
            const now = Date.now();
            const nextConfig: RemoteAuthConfig = {
              version: 1,
              username,
              salt,
              passwordHash,
              iterations: REMOTE_AUTH_PBKDF2_ITERATIONS,
              createdAt: loadRemoteAuthConfig()?.createdAt || now,
              updatedAt: now,
              sessions: [],
              devices: [],
              pairTokens: [],
            };
            const handshake = createRemoteHandshake(nextConfig, req, body?.deviceLabel, server);
            const session = createRemoteSession(handshake.config, { deviceId: handshake.deviceId });
            saveRemoteAuthConfig(session.config);
            console.log(`[UmbraRemote] Remote login configured for user "${username}"`);
            return json({
              ok: true,
              configured: true,
              username,
              device: { trusted: true },
              storagePath: join('User', 'Config', 'UmbraRemote', 'auth.json'),
            }, {
              headers: {
                'Set-Cookie': [
                  createRemoteDeviceCookie(handshake.deviceToken, req),
                  createRemoteSessionCookie(session.token, req),
                ],
              },
            });
          }, remoteLoginUnavailable);
        }

        if (method === 'POST' && path === '/api/remote/auth/pair-token') {
          const guard = withRemoteAdminGuard(req, url, server);
          if (guard) return guard;
          const body = await readJsonObject(req, true, REMOTE_AUTH_REQUEST_MAX_BYTES);
          if (!body) return json({ error: 'Expected a JSON object.' }, 400);
          const config = loadRemoteAuthConfig();
          if (!config) return json({ error: 'Remote auth is not configured on the host yet.' }, 409);
          const pair = createRemotePairToken(config, body?.deviceLabel || 'Remote device');
          saveRemoteAuthConfig(pair.config);
          console.log(`[UmbraRemote] Pair link created for ${String(body?.deviceLabel || 'Remote device').slice(0, 80)}`);
          return json({
            ok: true,
            token: pair.token,
            expiresAt: pair.expiresAt,
            path: `/api/remote/auth/pair?token=${encodeURIComponent(pair.token)}`,
          });
        }

        if (method === 'GET' && path === '/api/remote/auth/pair') {
          const config = effectiveRemoteAuthConfig;
          if (!config) return json({ error: 'Remote auth is not configured on the host yet.' }, 409);
          const token = String(url.searchParams.get('token') || '').trim();
          if (!token) return json({ error: 'Pair token is missing.' }, 400);
          if (!isUsableRemotePairToken(config, token)) {
            return json({ error: 'Pair link expired or already used.' }, 401);
          }
          return createRemotePairConfirmationPage(token);
        }

        if (method === 'POST' && path === '/api/remote/auth/pair') {
          const mediaType = req.headers.get('content-type')?.split(';', 1)[0]?.trim().toLowerCase();
          if (mediaType !== 'application/x-www-form-urlencoded') return json({ error: 'Expected a pairing form.' }, 415);
          const form = new URLSearchParams(await readRequestTextWithLimit(req, REMOTE_AUTH_REQUEST_MAX_BYTES));
          const token = String(form.get('token') || '').trim();
          if (!token) return json({ error: 'Pair token is missing.' }, 400);
          if (!REMOTE_PAIR_TOKEN_PATTERN.test(token)) return json({ error: 'Pair link expired or already used.' }, 401);
          // No async work may separate this fresh auth snapshot from its save.
          const config = loadRemoteAuthConfig();
          if (!config) return json({ error: 'Remote auth is not configured on the host yet.' }, 409);
          const consumed = consumeRemotePairToken(config, token);
          if (!consumed.ok) {
            if (consumed.changed) saveRemoteAuthConfig(consumed.config);
            console.warn(`[UmbraRemote] Pair link rejected secure=${isSecureRemoteRequest(req)} host="${req.headers.get('host') || ''}" from=${getRemoteRequestAddress(req, server)}`);
            return json({ error: 'Pair link expired or already used.' }, 401);
          }
          const handshake = createRemoteHandshake(consumed.config, req, consumed.label || 'Paired remote device', server);
          const session = createRemoteSession(handshake.config, { deviceId: handshake.deviceId });
          saveRemoteAuthConfig(session.config);
          console.log(`[UmbraRemote] Pair link accepted for "${config.username}" (${getRemoteDeviceLabel(req, consumed.label)})`);
          return createRemoteRedirectWithCookies('/?remotePaired=1', [
            createRemoteDeviceCookie(handshake.deviceToken, req),
            createRemoteSessionCookie(session.token, req),
          ]);
        }

        if (method === 'POST' && path === '/api/remote/auth/login') {
          const before = remoteLogin.retry(getRemoteLoginRateKey(req, server), getRequestSocketAddress(req, server) || 'unknown');
          if (before) return remoteLoginLimited(before);
          const body = await readJsonObject(req, false, REMOTE_AUTH_REQUEST_MAX_BYTES);
          if (!body) return json({ error: 'Expected a JSON object.' }, 400);
          return await remoteLogin.run(false, req.signal, async () => {
            const client = getRemoteLoginRateKey(req, server);
            const socket = getRequestSocketAddress(req, server) || 'unknown';
            const wait = remoteLogin.retry(client, socket);
            if (wait) return remoteLoginLimited(wait);
            if (isShuttingDown || remoteSettingsFile.version() !== admissionRevision) return remoteSettingsChanged();
            const initial = loadRemoteAuthConfig();
            if (!initial) return json({ error: 'Remote auth is not configured on the host yet.' }, 409);
            const username = String(body?.username || '').trim();
            const password = String(body?.password || '');
            const candidate = await deriveRemotePassword(password, initial.salt, initial.iterations || REMOTE_AUTH_PBKDF2_ITERATIONS);
            // Reopen after derivation. Device, token and session changes during
            // the await must survive. Nothing yields from this read to publication.
            const config = loadRemoteAuthConfig();
            const enabled = remoteSettingsFile.version() === admissionRevision && !isShuttingDown
              && (hostRequest || loadRemoteConnectionSettings().enabled);
            const reason = remoteLogin.claim(req.signal.aborted, enabled, initial, config, username, candidate, safeEqualHex);
            if (reason === 'canceled') return remoteLoginUnavailable(true);
            if (reason === 'changed' || !config) return remoteLoginUnavailable(false);
            if (reason !== 'accepted') {
              remoteLogin.failure(client, socket);
              console.warn(
                `[UmbraRemote] Failed login reason=${reason} typedUser="${username || 'empty'}" configuredUser="${config.username}" ` +
                `passwordLength=${password.length} secure=${isSecureRemoteRequest(req)} host="${req.headers.get('host') || ''}" from=${getRemoteRequestAddress(req, server)}`
              );
              return json({
                error: reason === 'username_mismatch'
                  ? `Configured remote account is "${config.username}".`
                  : 'Password did not match the configured remote account.',
                reason,
                username: config.username,
                passwordLength: password.length,
              }, 401);
            }
            remoteLogin.success(client);
            const handshake = createRemoteHandshake(config, req, body?.deviceLabel, server);
            const session = createRemoteSession(handshake.config, { deviceId: handshake.deviceId });
            saveRemoteAuthConfig(session.config);
            console.log(`[UmbraRemote] Trusted device handshake for "${username}" (${getRemoteDeviceLabel(req, body?.deviceLabel)})`);
            return json({
              ok: true,
              authenticated: true,
              username: config.username,
              device: { trusted: true },
            }, {
              headers: {
                'Set-Cookie': [
                  createRemoteDeviceCookie(handshake.deviceToken, req),
                  createRemoteSessionCookie(session.token, req),
                ],
              },
            });
          }, remoteLoginUnavailable);
        }

        if (method === 'POST' && path === '/api/remote/auth/logout') {
          const body = await readJsonObject(req, true, REMOTE_AUTH_REQUEST_MAX_BYTES);
          if (!body) return json({ error: 'Expected a JSON object.' }, 400);
          const config = loadRemoteAuthConfig();
          const forgetDevice = body?.forgetDevice !== false;
          const sessionToken = getRemoteSessionToken(req);
          const sessionHash = sessionToken ? hashRemoteSessionToken(sessionToken) : '';
          const deviceToken = getRemoteDeviceToken(req);
          const deviceId = deviceToken ? hashRemoteSessionToken(deviceToken) : '';
          if (config) {
            const revoked = getRemoteLogoutRevocations(config, sessionHash, deviceId, forgetDevice);
            if (revoked.changed) {
              saveRemoteAuthConfig({ ...config, sessions: revoked.sessions, devices: revoked.devices, updatedAt: Date.now() });
            }
          }
          console.log(`[UmbraRemote] Remote session logged out${forgetDevice ? ' and device forgotten' : ''}`);
          return json({
            ok: true,
            deviceForgotten: forgetDevice,
          }, {
            headers: {
              'Cache-Control': 'no-store',
              'Set-Cookie': [
                clearRemoteSessionCookie(req),
                ...(forgetDevice ? [clearRemoteDeviceCookie(req)] : []),
              ],
            },
          });
        }

        if (method === 'POST' && path === '/api/remote/settings') {
          if (isRemoteRequest(req, url, server)) {
            return json({ error: 'Remote connection settings are only editable from the host browser.' }, 403);
          }
          const body = await readJsonObject(req);
          if (!body) return json({ error: 'Expected a JSON object.' }, 400);
          const now = Date.now();
          const publishedTailscaleOnly = !IS_UMBRA_DEV_MODE;
          const settings = remoteSettingsFromFields(body, now, publishedTailscaleOnly);
          saveRemoteConnectionSettings(settings);
          console.log(`[UmbraRemote] Connection mode set to ${settings.preferredMode}`);
          return json({
            ok: true,
            settings,
            storagePath: join('User', 'Config', 'UmbraRemote', 'settings.json'),
          });
        }

        if (method === 'GET' && path === '/api/remote/devices') {
          const guard = withRemoteAdminGuard(req, url, server);
          if (guard) return guard;
          const config = effectiveRemoteAuthConfig;
          return json({
            ok: true,
            devices: (config?.devices || [])
              .map(sanitizeRemoteDevice)
              .sort((left, right) => (right.lastAuthenticatedAt || right.lastSeenAt || 0) - (left.lastAuthenticatedAt || left.lastSeenAt || 0)),
          });
        }

        if (method === 'POST' && path === '/api/remote/devices/rename') {
          const guard = withRemoteAdminGuard(req, url, server);
          if (guard) return guard;
          const body = await readJsonObject(req);
          if (!body) return json({ error: 'Expected a JSON object.' }, 400);
          const config = loadRemoteAuthConfig();
          if (!config) return json({ error: 'Remote auth is not configured.' }, 409);
          const id = String(body?.id || '').trim();
          const label = String(body?.label || '').trim().slice(0, 80);
          if (!id || !label) return json({ error: 'Device id and label are required.' }, 400);
          const devices = (config.devices || []).map((device) => safeEqualHex(device.id, id) ? { ...device, label, lastSeenAt: Date.now() } : device);
          saveRemoteAuthConfig({ ...config, devices, updatedAt: Date.now() });
          console.log(`[UmbraRemote] Trusted device renamed to "${label}"`);
          return json({ ok: true, devices: devices.map(sanitizeRemoteDevice) });
        }

        if (method === 'POST' && path === '/api/remote/devices/revoke') {
          const guard = withRemoteAdminGuard(req, url, server);
          if (guard) return guard;
          const body = await readJsonObject(req);
          if (!body) return json({ error: 'Expected a JSON object.' }, 400);
          const config = loadRemoteAuthConfig();
          if (!config) return json({ error: 'Remote auth is not configured.' }, 409);
          const id = String(body?.id || '').trim();
          if (!id) return json({ error: 'Device id is required.' }, 400);
          const devices = (config.devices || []).filter((device) => !safeEqualHex(device.id, id));
          const sessions = (config.sessions || []).filter((session) => !session.deviceId || !safeEqualHex(session.deviceId, id));
          saveRemoteAuthConfig({ ...config, devices, sessions, updatedAt: Date.now() });
          console.log('[UmbraRemote] Trusted device revoked');
          return json({ ok: true, devices: devices.map(sanitizeRemoteDevice) });
        }

        if (method === 'POST' && path === '/api/remote/test-url') {
          const guard = withRemoteAdminGuard(req, url, server);
          if (guard) return guard;
          const body = await readJsonObject(req);
          if (!body) return json({ error: 'Expected a JSON object.' }, 400);
          return json(await testRemoteUrl(body?.url));
        }

        if (method === 'POST' && path === '/api/remote/tailscale/serve') {
          const guard = withRemoteAdminGuard(req, url, server);
          if (guard) return guard;
          if (!loadRemoteConnectionSettings().enabled) {
            return json({
              ok: false,
              code: 'REMOTE_DISABLED',
              message: 'Umbra Remote is disabled.',
              details: 'Enable Umbra Remote in Connection Settings, save, and then create the Tailscale route.',
            }, 409);
          }
          const tailscaleAccess = await tailscaleDiscovery.info(PORT, HOST);
          const command = tailscaleAccess.serveCommand || `tailscale serve --bg ${buildTailscaleServeOrigin(HOST, PORT)}`;
          if (!tailscaleAccess.installed) {
            return json({
              ok: false,
              code: 'TAILSCALE_NOT_AVAILABLE',
              command,
              message: 'Tailscale is not available on this host.',
              details: 'Install Tailscale, sign in, and then try again.',
            }, 409);
          }
          if (!tailscaleAccess.connected) {
            return json({
              ok: false,
              code: 'TAILSCALE_OFFLINE',
              command,
              message: 'Tailscale is not connected on this host.',
              details: tailscaleAccess.health[0] || 'Turn on Tailscale, wait for it to connect, and then try again.',
            }, 409);
          }
          try {
            const { stdout, stderr } = await execAsync(command, { timeout: 15000, windowsHide: true });
            tailscaleDiscovery.invalidate();
            console.log(`[UmbraRemote] Tailscale Serve configured for port ${PORT}`);
            return json({ ok: true, command, stdout: stdout.trim(), stderr: stderr.trim() });
          } catch (error: any) {
            const stdout = String(error?.stdout || '').trim();
            const stderr = String(error?.stderr || '').trim();
            const message = String(error?.message || 'Tailscale Serve failed');
            const combined = `${stdout}\n${stderr}\n${message}`;
            const enableUrl = parseTailscaleServeEnableUrl(combined);
            if (enableUrl || /Serve is not enabled/i.test(combined)) {
              return json({
                ok: false,
                code: 'TAILSCALE_SERVE_NOT_ENABLED',
                command,
                enableUrl,
                message: 'Tailscale Serve is not enabled for this tailnet yet.',
                details: 'Open the Tailscale admin link, enable Serve for this host, then run Enable again.',
                stdout,
                stderr,
              }, 409);
            }
            return json({
              ok: false,
              command,
              code: 'TAILSCALE_SERVE_FAILED',
              message: 'Tailscale Serve could not be configured.',
              error: message,
              stdout,
              stderr,
            }, 500);
          }
        }

        if (shouldBlockRemoteRequest(req, url, effectiveRemoteAuthConfig, route.requireSession, remoteConnectionSettings, server)) {
          return json({ error: 'Umbra Remote login required', remoteAuthRequired: true }, 401);
        }

        if (method === 'POST' && path === '/api/remote/metrics') {
          const payload = await readJsonObject(req, false, REMOTE_TELEMETRY_REQUEST_MAX_BYTES);
          if (!payload) return json({ error: 'Expected a JSON object.' }, 400);
          const stats = recordRemoteTelemetryBatch(req, payload, server);
          return json({ ok: true, clientId: stats.clientId, accepted: Array.isArray(payload?.events) ? payload.events.length : 0 });
        }

        if (method === 'GET' && path === '/api/remote/metrics') {
          return json(createRemoteTelemetrySnapshot());
        }

        if (path === '/comfy' && method === 'GET') {
          return new Response(null, {
            status: 302,
            headers: {
              ...getCorsHeaders(),
              Location: '/comfy/',
            },
          });
        }

        if ((path === '/ws' || path === '/comfy/ws') && method === 'GET') {
          let targetUrl: string;
          try {
            if (officialComfySession) await officialComfySession.target(getComfyProxyBaseUrl());
            targetUrl = getComfyProxyWsUrl(url.search);
          }
          catch (error) { return json({ error: error instanceof Error ? error.message : 'Invalid ComfyUI proxy target.' }, 502); }
          if (await isUmbraListenerTarget(new URL(targetUrl))) {
            return json({ error: 'ComfyUI cannot proxy back to Umbra Studio.' }, 502);
          }
          if (officialComfySession) {
            try { await officialComfySession.target(new URL(targetUrl).origin.replace(/^ws:/, 'http:')); }
            catch (error) { return json({ error: error instanceof Error ? error.message : 'Existing runtime identity changed.' }, 409); }
          }
          const upgraded = server.upgrade(req, {
            data: {
              endpoint: '/comfy/ws',
              ...getRemoteWebSocketAuthData(req, url, server, effectiveRemoteAuthConfig, remoteConnectionSettings.requireRemoteAuth),
              targetUrl,
            },
          });
          if (upgraded) return undefined;
          return new Response('ComfyUI websocket upgrade failed', { status: 400 });
        }

        if (path === '/api/video/official-workflows' && method === 'GET') {
          let runtime: Awaited<ReturnType<typeof getOfficialComfyRuntime>> | null = null;
          try { runtime = await getOfficialComfyRuntime(); } catch { /* Catalog retains actionable unavailable state. */ }
          const target = runtime?.target;
          const items = await officialVideoWorkflows.catalog(runtime?.objectInfo || null, !!runtime,
            async () => !!target && sameOfficialComfyTarget(target, await getOfficialComfyExecutionTarget()));
          return json({ success: true, items });
        }
        if (path === '/api/video/official-workflows/bridge.js' && method === 'GET') {
          return new Response(Bun.file(join(SOURCE_DIR, 'backend', 'OfficialWorkflowBridge.js')), { headers: { 'Content-Type': 'application/javascript; charset=utf-8', 'Cache-Control': 'no-store' } });
        }
        if (path.startsWith('/api/video/official-workflows/')) {
          try {
            const officialRoute = officialCatalogRoute(path, method, () => isRemoteRequest(req, url, server));
            if (officialRoute) {
              const { id, action } = officialRoute;
              if (!id) return json({ success: false, error: 'Unknown pinned official workflow.' }, 404);
              if (action === 'remote') return json({ success: false, error: 'Native official captures must be made on this Umbra host.' }, 403);
              if (action === 'source') return new Response(await officialVideoWorkflows.source(id), { headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } });
              if (action === 'capture' || action === 'import') {
                const payload = await req.json();
                const runtime = await getOfficialComfyRuntime();
                const checkOwner = async () => {
                  if (!sameOfficialComfyTarget(runtime.target, await getOfficialComfyExecutionTarget())) {
                    throw new Error('The owned ComfyUI runtime changed during capture. Refresh readiness and capture again.');
                  }
                };
                const capture = action === 'import'
                  ? await officialVideoWorkflows.importNativeExports(id, payload, runtime.objectInfo, checkOwner)
                  : await officialVideoWorkflows.capture(id, payload, runtime.objectInfo, undefined, checkOwner);
                await checkOwner();
                const { document: _document, ...summary } = capture;
                return json({ success: true, ...summary });
              }
              if (action === 'load') {
                const selection = normalizeOfficialVideoWorkflowSelection({ workflowId: id, captureId: officialRoute.captureId, bindings: [] });
                if (!selection) return json({ success: false, error: 'Invalid official capture ID.' }, 400);
                return json({ success: true, captureId: selection.captureId, ...officialVideoWorkflows.describe(await officialVideoWorkflows.load(selection)) });
              }
              return json({ success: false, error: 'Unsupported official workflow operation.' }, 405);
            }
          } catch (error) { return json({ success: false, error: error instanceof Error ? error.message : 'Official workflow readiness is blocked.' }, 409); }
        }
        if (path.startsWith('/comfy/') || isComfyRootProxyPath(path)) {
          const targetPath = path.startsWith('/comfy/')
            ? `/${path.slice('/comfy/'.length)}`
            : path;
          if (method === 'POST' && targetPath.replace(/\/+$/, '') === '/prompt') {
            let body: any;
            try { body = await req.clone().json(); }
            catch { return json({ error: 'Invalid generation prompt JSON.' }, 400); }
            const policyHold = isLongshotSubmission(req.url, req.headers.get('referer'), body?.prompt)
              ? null : videoGraphPolicyIssue(body?.prompt, getVideoRoutePolicy());
            if (policyHold) return json({ error: policyHold, policyHold, policy: getVideoRoutePolicy() }, 409);
          }
          const staticResponse = method === 'GET' || method === 'HEAD'
            ? await serveComfyStaticFile(targetPath, method)
            : null;
          if (staticResponse) return staticResponse;
          return await proxyComfyHttp(req, url, targetPath);
        }

        if (method === 'GET' && path.startsWith('/api/umbra-ui/h3-continuity/session/')) {
          let session: string;
          try { session = decodeURIComponent(path.slice('/api/umbra-ui/h3-continuity/session/'.length)); }
          catch { return json({ error: 'Invalid continuity session ID.' }, 400); }
          const selectedValues = url.searchParams.getAll('selected');
          if (!isH3ContinuityId(session) || session === '_imports' || selectedValues.length > 1
            || (selectedValues.length === 1 && !isH3ContinuityId(selectedValues[0]))) {
            return json({ error: 'Invalid continuity session or selected checkpoint ID.' }, 400);
          }
          try {
            const target = await getOfficialComfyExecutionTarget();
            const data = await getH3ContinuitySession({
              session,
              selected: selectedValues[0],
              comfyBaseUrl: target.baseUrl,
              outputRoot: join(target.toolRoot, 'output'),
              appRoot: ROOT_DIR,
              canReadThumbnailPath: async clientPath => Boolean(await resolveGalleryMediaReadPath(clientPath))
                && await isRemoteMainMediaReadAllowed(req, url, clientPath, server),
            });
            if (!sameOfficialComfyTarget(target, await getOfficialComfyExecutionTarget())) {
              return json({ error: 'The owned ComfyUI runtime changed while loading checkpoints.' }, 409);
            }
            const response = json(data);
            response.headers.set('Cache-Control', 'no-store');
            return response;
          } catch (error) {
            if (error instanceof H3ContinuitySessionError) return json({ error: error.message }, error.status);
            return json({ error: error instanceof Error ? error.message : 'Managed ComfyUI continuity session is unavailable.' }, 409);
          }
        }

        if (method === 'GET' && (path === '/health' || path === '/api/healthz' || path === '/api/healthz/live')) {
          return json({
            ok: true,
            live: true,
            runtimeRoot: ROOT_DIR,
            now: Date.now(),
            uptimeMs: Math.max(0, Math.floor(process.uptime() * 1000)),
          });
        }

      if (path === '/api/local-server-proxy/health' && method === 'GET') {
          const target = parseLocalServerTargetUrl(url.searchParams.get('url'));
          if (target && !await isRemoteLocalServerTargetAllowed(req, url, target, server)) {
            return json({ error: 'This local app must be configured on the host before remote access.' }, 403);
          }
          return await localServerHealth(url.searchParams.get('url'), req.signal);
      }
      if (path === '/api/local-server-apps/open-folder' && method === 'POST') {
          return await handleLocalServerOpenFolder(req, server);
      }
      if (path === '/api/umbra-ui/h3-prompt-forge/model-folder/open' && method === 'POST') {
          return await handleH3PromptForgeModelFolder(req, server);
      }

        if (path.startsWith(LOCAL_SERVER_PROXY_PREFIX) && method === 'GET' && req.headers.get('upgrade')?.toLowerCase() === 'websocket') {
          const parsed = parseLocalServerProxyTarget(url);
          if (!parsed) return new Response('Invalid local server websocket target', { status: 400 });
          const upstream = normalizeLocalServerFetchUrl(parsed.targetUrl);
          upstream.protocol = upstream.protocol === 'https:' ? 'wss:' : 'ws:';
          const targetUrl = upstream.toString();
          if (!await isRemoteLocalServerTargetAllowed(req, url, parsed.targetUrl, server)) {
            return new Response('This local app must be configured on the host before remote access.', { status: 403 });
          }
          // Bun selects the first offered protocol on upgrade; request the same upstream.
          const proxyWsProtocol = req.headers.get('sec-websocket-protocol')?.split(',')[0]?.trim() || '';
          if (proxyWsProtocol && !/^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/.test(proxyWsProtocol)) {
            return new Response('Invalid local server websocket protocol', { status: 400 });
          }
          const upgraded = server.upgrade(req, {
            data: {
              endpoint: '/local-server-proxy/ws',
              ...getRemoteWebSocketAuthData(req, url, server, effectiveRemoteAuthConfig, remoteConnectionSettings.requireRemoteAuth),
              targetUrl,
              proxyCookieHeader: getLocalServerProxyCookieHeader(req.headers.get('cookie'), parsed.token),
              proxyWsProtocol,
            },
          });
          if (upgraded) return undefined;
          return new Response('Local server websocket upgrade failed', { status: 400 });
        }

        if (path.startsWith(LOCAL_SERVER_PROXY_PREFIX)) {
          return await proxyLocalServerHttp(req, url, server);
        }

        if (path === '/api/healthz/ready' && method === 'GET') {
          const controlPlane = getCachedBackendControlPlaneStatus();
          const stats = getCachedSystemStats();
          return json({
            ok: true,
            live: true,
            ready: true,
            runtimeRoot: ROOT_DIR,
            serverPid: process.pid,
            launcherPid: process.env.UMBRA_WEB_LAUNCHER === '1' ? process.ppid : 0,
            ...(process.env.UMBRA_RELAUNCH_ATTEMPT ? { launchAttempt: process.env.UMBRA_RELAUNCH_ATTEMPT } : {}),
            now: Date.now(),
            uptimeMs: Math.max(0, Math.floor(process.uptime() * 1000)),
            controlPlane: {
              sampledAt: controlPlane.sampledAt,
              sampleAgeMs: controlPlane.sampleAgeMs,
              stale: controlPlane.stale,
              refreshing: controlPlane.refreshing,
              backends: controlPlane.backends,
            },
            systemStats: {
              timestamp: stats.timestamp,
              sampleAgeMs: stats.sampleAgeMs,
              stale: stats.stale,
              refreshing: stats.refreshing,
            },
          });
        }

        if (path === '/api/remote/status' && method === 'GET') {
          const remoteSettings = remoteConnectionSettings;
          const publishedTailscaleOnly = !IS_UMBRA_DEV_MODE;
          const tailscaleOnlyAccess = isTailscaleOnlyRemoteAccess(
            publishedTailscaleOnly,
            remoteSettings.preferredMode,
          );
          const remoteStatusRequest = isRemoteRequest(req, url, server);
          if (remoteStatusRequest && remoteSettings.requireRemoteAuth !== false) {
            if (!effectiveRemoteAuthConfig || !isRemoteRequestAuthenticated(req, effectiveRemoteAuthConfig)) {
              return json({ error: 'Umbra Remote login required', remoteAuthRequired: true }, 401);
            }
          }
          const tailscaleAccess = await tailscaleDiscovery.info(PORT, HOST);
          const requestVisibleOrigin = getRequestVisibleOrigin(req, url);
          const currentTailscaleOrigin = isTailscaleHostname(requestVisibleOrigin) ? requestVisibleOrigin : '';
          const {
            allowTailscaleRemote, tailscaleConnected, remoteReady, selectedUrl, urls, lanUrls,
            tailscaleUrls, tailscaleHttpsUrls, suggestedTailscaleHttpsUrls, reverseProxyUrls,
            hideHttpUrls, hiddenHttpUrls, activeTailscaleServe, privateAvailable, lanAvailable, privateLan,
          } = remoteLinks(remoteSettings, tailscaleAccess, currentTailscaleOrigin, IS_LAN_BIND,
            tailscaleOnlyAccess, publishedTailscaleOnly, () => getPrivateLanUrls(PORT, false), pickRemoteConnectionUrl);
          const directRuntimeOverride = process.env.UMBRA_WEB_LAUNCHER !== '1';
          const runtimeOverrides = {
            bindHost: directRuntimeOverride && Boolean(process.env.UMBRA_HOST || process.env.HOST),
            port: directRuntimeOverride && Boolean(process.env.UMBRA_PORT),
          };
          const pendingRestart = shouldRemoteSettingsRequireRestart({
            savedBindHost: resolveRemoteListenerHost(remoteSettings.enabled, remoteSettings.bindHost) || '127.0.0.1',
            savedPort: remoteSettings.port,
            activeBindHost: HOST,
            activePort: PORT,
            runtimeOverrides,
            activeTailscaleServe,
          });
          return json({
            ok: true,
            bindHost: HOST,
            port: PORT,
            localUrl: buildListenerOrigin(HOST, PORT),
            remoteEnabled: remoteSettings.enabled,
            tailscaleDetected: tailscaleAccess.installed,
            tailscaleInstalled: tailscaleAccess.installed,
            tailscaleConnected,
            tailscaleOnline: tailscaleConnected && tailscaleAccess.online,
            tailscaleBackendState: tailscaleAccess.backendState,
            tailscaleHealth: tailscaleAccess.health,
            remoteReady,
            selectedUrl,
            urls,
            lanUrls,
            tailscaleUrls,
            tailscaleHttpsUrls,
            httpUrlsHidden: hideHttpUrls,
            hiddenHttpUrls,
            suggestedTailscaleHttpsUrls,
            tailscaleDnsName: tailscaleAccess.dnsName,
            tailscaleKnownDnsName: tailscaleAccess.knownDnsName,
            tailscaleServeConfigured: tailscaleAccess.serveConfigured,
            tailscaleServeTargets: tailscaleAccess.serveTargets,
            tailscaleServeExpectedTarget: tailscaleAccess.serveExpectedTarget,
            tailscaleServeTargetMatches: tailscaleAccess.serveTargetMatches,
            tailscaleServeEnabled: tailscaleAccess.serveEnabled,
            tailscaleServeCommand: tailscaleAccess.serveCommand,
            reverseProxyUrls,
            settings: {
              ...remoteSettings,
              storagePath: join('User', 'Config', 'UmbraRemote', 'settings.json'),
              active: {
                bindHost: HOST,
                port: PORT,
                runtimeOverrides,
              },
              pendingRestart,
            },
            accessModes: tailscaleOnlyAccess ? [
              {
                id: 'private-vpn',
                label: 'Private VPN',
                available: privateAvailable,
                recommended: true,
                provider: 'tailscale',
              },
            ] : [
              {
                id: 'lan',
                label: 'LAN',
                available: lanAvailable,
                recommended: false,
              },
              {
                id: 'private-vpn',
                label: 'Private VPN',
                available: privateAvailable,
                recommended: true,
                provider: 'tailscale',
              },
              {
                id: 'reverse-proxy',
                label: 'Reverse Proxy / Tunnel',
                available: Boolean(remoteSettings.reverseProxyUrl),
                recommended: false,
              },
            ],
            cors: {
              loopback: true,
              privateLan,
              tailscale: allowTailscaleRemote,
            },
            security: {
              transport: hideHttpUrls ? 'https-front-door' : 'standard-http-websocket',
              recommended: publishedTailscaleOnly
                ? 'Published builds expose Umbra Remote through Tailscale only. Use Tailscale Serve for HTTPS inside your tailnet.'
                : 'Use HTTPS for browser-facing remote access. Tailscale Serve or an authenticated HTTPS reverse proxy can terminate TLS and forward to Umbra locally. Do not expose Umbra HTTP directly to the public internet.',
              appAuthEnabled: Boolean(effectiveRemoteAuthConfig),
            },
            auth: createRemoteAuthStatus(req, url, effectiveRemoteAuthConfig, remoteConnectionSettings, server),
          });
        }

        // WebSocket upgrade
        if (path.startsWith('/ws/')) {
          const upgraded = server.upgrade(req, {
            data: {
              endpoint: path,
              ...getRemoteWebSocketAuthData(req, url, server, effectiveRemoteAuthConfig, remoteConnectionSettings.requireRemoteAuth),
            },
          });
          if (upgraded) return undefined;
          return new Response('WebSocket upgrade failed', { status: 400 });
        }

        // ============================================
        // FILE SYSTEM API
        // ============================================
      const remoteNavigation = method === 'GET'
        ? await remoteFilesystemNavigation(url, resolvePathCandidate, toClientPath, handleFsTree)
        : null;
      if (method === 'GET' && remoteNavigation) return remoteNavigation;
      const galleryRoute = galleryRelayRoute(path, method);
      if (galleryRoute) {
        const { route, target } = galleryRoute;
        const read = (fallback: () => Promise<Response> | Response) =>
          proxyGalleryBridgeFsGet(req, url, target, fallback, server);
        switch (route) {
          case 'changes':
            if (!galleryWatchAllowed(url.searchParams.getAll('path'))) {
              return galleryRelayCache(json({ error: 'Watch between 1 and 64 folder paths' }, 400));
            }
            return read(() => json({ error: 'Gallery folder watch unavailable' }, 503));
          case 'list': return read(() => handleFsListProgressive(url, req.signal));
          case 'tree': return read(() => handleFsTree(url));
          case 'summary': return read(() => handleFsFolderSummary(url));
          case 'search': return read(() => handleFsSearch(url, req.signal));
          case 'metadataSearch': return read(() => handleFsMetadataSearch(url, req.signal));
          case 'suggestions': return read(() => handleFsSearchSuggestions(url, req.signal));
          case 'tags': return read(() => handleFsTagsSummary(url));
          case 'image':
          case 'thumbnail': return read(() => handleFsMedia(route, req, url, server));
          case 'metadata': return read(() => handleFsMetadata(req, url, server));
          case 'add':
          case 'remove':
          case 'set': return handleFsTags(route, req, url, server);
          case 'preview':
          case 'delete': return proxyGalleryBridgeFsPost(req, target, route === 'delete');
        }
      }

      if (path === '/api/fs/list' && method === 'GET') return handleFsList(url, req.signal);
      if (path === '/api/fs/list-progressive' && method === 'GET') return handleFsListProgressive(url, req.signal);
      if (path === '/api/fs/thumbnail' && method === 'GET') return handleFsMedia('thumbnail', req, url, server);
      if (path === '/api/fs/preview' && method === 'GET') return handleFsMedia('preview', req, url, server);
      if (path === '/api/fs/image' && method === 'GET') return handleFsMedia('image', req, url, server);
      if (path === '/api/fs/download-zip' && method === 'POST') {
        server.timeout(req, 0);
        return handleFsDownloadZip(req);
      }
      if (path === '/api/fs/download-archive' && method === 'GET') return getPreparedGalleryDownload(url.searchParams.get('id') || '');
      if (path === '/api/fs/archives' && (method === 'GET' || method === 'POST')) return handleGalleryArchives(req, url);
      if ((path === '/api/fs/archives/status' || path === '/api/fs/archives/download') && method === 'GET') return handleGalleryArchives(req, url);
      if (path === '/api/fs/download-jpeg-zip' && method === 'POST') {
        server.timeout(req, 0);
        return handleFsDownloadZip(req, true);
      }
      if (path === '/api/fs/metadata' && method === 'GET') return handleFsMetadata(req, url, server);
      if (path === '/api/powerprompter/receipt' && method === 'GET') return handlePowerPrompterReceiptLookup(url);
      if (path === '/api/fs/read' && method === 'GET') return handleFsRead(url, req.signal);
      if (path === '/api/fs/tree' && method === 'GET') return handleFsTree(url);
      if (path === '/api/fs/folder-summary' && method === 'GET') return handleFsFolderSummary(url);
      if (path === '/api/fs/generated-media-activity' && method === 'GET') {
        const folders = url.searchParams.getAll('folder').filter(value => value.length <= 4096).slice(0, 256);
        const host = isHostRequest(req, url, server);
        return json(await generatedMediaActivity.availableSnapshot(folders, folder => host || isPathInsideAllowedRoots(folder), toClientPath));
      }
      if (path === '/api/fs/search' && method === 'GET') return handleFsSearch(url, req.signal);
      if (path === '/api/fs/metadata-search' && method === 'GET') return handleFsMetadataSearch(url, req.signal);
      if (path === '/api/fs/search-suggestions' && method === 'GET') return handleFsSearchSuggestions(url, req.signal);
      if (path === '/api/fs/reveal' && method === 'POST') return handleFsReveal(req, server);
      if (path === '/api/fs/mkdir' && method === 'POST') return handleFsMkdir(req);
      if (path === '/api/fs/rename' && method === 'POST') return handleFsRename(req);
      if (path === '/api/fs/rename/batch' && method === 'POST') return handleFsRenameBatch(req);
      if (path === '/api/fs/move' && method === 'POST') return handleFsTransfer(req, 'move');
      if (path === '/api/fs/move/undo' && method === 'POST') return handleFsUndoMove(req);
      if (path === '/api/fs/move/status' && method === 'GET') return handleFsMoveStatus(url);
      if (path === '/api/fs/copy' && method === 'POST') return handleFsTransfer(req, 'copy');
      if (path === '/api/fs/copy/status' && method === 'GET') return handleFsCopyStatus(url);
      if (path === '/api/fs/transfer/reconcile' && method === 'POST') return handleGalleryTransferReconcile(req);
      if (path === '/api/fs/transfer/cancel' && method === 'POST') return handleGalleryTransferCancel(req);
      if (path === '/api/fs/upload' && method === 'POST') return handleFsUpload(req);
      if (path === '/api/fs/write' && method === 'POST') return handleFsWrite(req);
      if (path === '/api/fs/reorder' && method === 'POST') return handleFsReorder(req);
      if (path === '/api/fs/tags/add' && method === 'POST') return handleFsTags('add', req, url, server);
      if (path === '/api/fs/tags/remove' && method === 'POST') return handleFsTags('remove', req, url, server);
      if (path === '/api/fs/tags/set' && method === 'POST') return handleFsTags('set', req, url, server);
      if (path === '/api/fs/tags/summary' && method === 'GET') return handleFsTagsSummary(url);

      // ============================================
      // MODEL MANAGER API
      // ============================================
      if (path === '/api/model-manager/roots' && method === 'GET') return handleModelManagerRoots();
      if (path === '/api/model-manager/tree' && method === 'GET') return handleModelManagerTree(url);
      if (path === '/api/model-manager/list' && method === 'GET') return handleModelManagerList(url);
      if (path === '/api/model-manager/reconcile' && method === 'POST') return handleModelManagerReconcile(req);
      if (path === '/api/model-manager/inspect' && method === 'POST') return handleModelManagerInspect(req);
      if (path === '/api/model-manager/fs/move' && method === 'POST') return handleModelManagerFsMove(req);
      if (path === '/api/model-manager/fs/move/status' && method === 'GET') return handleModelManagerFsTransferStatus(url);
      if (path === '/api/model-manager/fs/copy' && method === 'POST') return handleModelManagerFsCopy(req);
      if (path === '/api/model-manager/fs/copy/status' && method === 'GET') return handleModelManagerFsTransferStatus(url);
      if (path === '/api/model-manager/fs/rename' && method === 'POST') return handleModelManagerFsRename(req);
      if (path === '/api/model-manager/fs/delete' && method === 'POST') return handleModelManagerFsDelete(req);
      if (path === '/api/model-manager/fs/mkdir' && method === 'POST') return handleModelManagerFsMkdir(req);
      if (path === '/api/model-manager/fs/reveal' && method === 'POST') return handleModelManagerFsReveal(req, server);
      if (path === '/api/model-manager/civitai/auth' && method === 'GET') return handleModelManagerCivitaiAuthGet();
      if (path === '/api/model-manager/civitai/auth' && method === 'POST') return handleModelManagerCivitaiAuthPost(req);
      if (path === '/api/model-manager/civitai/auth' && method === 'DELETE') return handleModelManagerCivitaiAuthDelete();
      if (path === '/api/model-manager/civitai/search' && method === 'GET') return handleModelManagerCivitaiSearch(url);
      if (path === '/api/model-manager/civitai/model' && method === 'GET') return handleModelManagerCivitaiModel(url);
      if (path === '/api/model-manager/civitai/preview-metadata' && method === 'GET') return handleModelManagerCivitaiPreviewMetadata(url);
      if (path === '/api/model-manager/civitai/version' && method === 'GET') return handleModelManagerCivitaiVersion(url);
      if (path === '/api/model-manager/civitai/download' && method === 'POST') return handleModelManagerCivitaiDownload(req);
      if (path === '/api/model-manager/media' && method === 'GET') return modelMedia.respond(url, json);
      if (path === '/api/model-manager/opened-models' && method === 'GET') return handleModelManagerOpenedModelsGet();
      if (path === '/api/model-manager/opened-models' && method === 'POST') return handleModelManagerOpenedModelsPost(req);
      if (path === '/api/model-manager/opened-models/refresh' && method === 'POST') return handleModelManagerOpenedModelsRefresh(req);
      if (path === '/api/model-manager/opened-models/delete' && method === 'POST') return handleModelManagerOpenedModelsDelete(req);
      if (path === '/api/model-manager/downloads' && (method === 'GET' || method === 'DELETE')) return handleModelManagerDownloadHistory(req);
      const modelDownloadMatch = path.match(/^\/api\/model-manager\/downloads\/([^/]+)$/);
      if (modelDownloadMatch && method === 'GET') {
        const jobId = decodeURIComponent(modelDownloadMatch[1]);
        return handleModelManagerDownloadStatus(jobId);
      }
      const modelDownloadCancelMatch = path.match(/^\/api\/model-manager\/downloads\/([^/]+)\/cancel$/);
      if (modelDownloadCancelMatch && method === 'POST') {
        const jobId = decodeURIComponent(modelDownloadCancelMatch[1]);
        return handleModelManagerDownloadCancel(jobId);
      }

      // ============================================
      // EXPORT API
      // ============================================
      if (path === '/api/export/save' && method === 'POST') {
        if (!isHostRequest(req, url, server)) {
          return json({ error: 'Saving exports to host folders is only available from the host PC.' }, 403);
        }
        try {
          const formData = await req.formData();
          const file = formData.get('file') as File;
          const outputFolder = formData.get('outputFolder') as string;
          const filename = formData.get('filename') as string;
          const shouldEmbedMeta = formData.get('embedMetadata') === 'true';
          const sourcePath = formData.get('sourcePath') as string | null;

          if (!file || !outputFolder || !filename) {
            return json({ error: 'Missing file, outputFolder, or filename' }, 400);
          }

          // Sanitize filename
          const safeFilename = filename.replace(/[<>:"/\\|?*]/g, '_');

          // Resolve output folder — support both absolute and relative paths
          let targetDir: string;
          if (outputFolder.startsWith('/') || /^[a-zA-Z]:\\/.test(outputFolder)) {
            // Absolute path — use directly
            targetDir = outputFolder;
          } else {
            // Relative path — resolve within ROOT_DIR
            const normalizedFolder = outputFolder.replace(/\.\./g, '');
            const resolved = resolvePath(normalizedFolder);
            if (!resolved) return json({ error: 'Invalid output path' }, 400);
            targetDir = resolved.fullPath;
          }

          // Create directory if needed
          await fs.mkdir(targetDir, { recursive: true });

          const rawBuffer = Buffer.from(await file.arrayBuffer());
          const outputBuffer = shouldEmbedMeta && sourcePath
            ? await embedMetadataIntoBuffer(rawBuffer, sourcePath, safeFilename)
            : rawBuffer;

          // Write file
          const filePath = join(targetDir, safeFilename);
          await Bun.write(filePath, outputBuffer);

          return json({ success: true, path: filePath });
        } catch (err: any) {
          console.error('[Export] Save failed:', err);
          return json({ error: err.message }, 500);
        }
      }

      // Embed metadata and return file (for single-image download export)
      if (path === '/api/export/embed-metadata' && method === 'POST') {
        if (!isHostRequest(req, url, server)) {
          return json({ error: 'Reading host file metadata is only available from the host PC.' }, 403);
        }
        try {
          const formData = await req.formData();
          const file = formData.get('file') as File;
          const sourcePath = formData.get('sourcePath') as string;

          if (!file || !sourcePath) {
            return json({ error: 'Missing file or sourcePath' }, 400);
          }

          const rawBuffer = Buffer.from(await file.arrayBuffer());
          const outputBuffer = await embedMetadataIntoBuffer(rawBuffer, sourcePath, file.name);

          return new Response(new Uint8Array(outputBuffer), {
            headers: {
              'Content-Type': file.type || 'application/octet-stream',
              'Content-Length': String(outputBuffer.length),
            },
          });
        } catch (err: any) {
          console.error('[Export] Embed metadata failed:', err);
          return json({ error: err.message }, 500);
        }
      }

      // POST /api/export/browse-folder — Open native folder picker dialog
      if (path === '/api/export/browse-folder' && method === 'POST') {
        if (!isHostRequest(req, url, server)) {
          return json({ error: 'Native folder selection is only available from the host PC.' }, 403);
        }
        return handleNativeFolderBrowse(req, 'Select Export Folder');
      }

      // POST /api/export/batch-zip — Create a ZIP from multiple exported blobs
      if (path === '/api/export/batch-zip' && method === 'POST') {
        server.timeout(req, 0);
        try {
          const formData = await req.formData();
          const selected = galleryUploadEntries(formData.getAll('files'));
          if (selected.error) return json({ error: selected.error }, 400);
          const archive = await buildGalleryDownloadArchive(join(USER_DIR, 'Temp', 'Downloads'), 'export', selected.entries, req.signal);
          return prepareGalleryDownloadResponse(req, archive, 'export');
        } catch (err: any) {
          console.error('[Export] Batch ZIP failed:', err);
          return json({ error: err.message }, 500);
        }
      }

      // Editor storage, image export and cross-collection search
      if (path.startsWith('/api/editor/')) {
        try { await EditorDb.initDatabase(); }
        catch (error: any) {
          return json({ error: `Editor database is temporarily unavailable. Please retry. ${error?.message || error}` }, 503);
        }
        if (path === '/api/editor/save' && method === 'POST') return handleEditorSave(req);
        if (path === '/api/editor/search' && method === 'GET') {
          try { return await handleEditorSearch(url, req.signal); }
          catch (error) {
            if (req.signal.aborted) return new Response(null, { status: 499 });
            throw error;
          }
        }
        try {
          const reply = await EditorDb.editorRequest(req, path, url.searchParams, resolveEditorLegacy);
          if (reply !== null) return json(reply);
        } catch (err: any) {
          return editorStorageError(err);
        }
      }

      // Thumbnail cache stats and precache progress
      if (path === '/api/cache/stats' && method === 'GET') {
        const stats = await thumbnailService.getCacheStats();
        // Keep the legacy stats field for clients. Thumbnails are generated on demand.
        const precache = { isPrecaching: false, total: 0, completed: 0, skipped: 0 };
        return new Response(JSON.stringify({ ...stats, precache }), {
          headers: { ...getCorsHeaders(), 'Content-Type': 'application/json' }
        });
      }

      // ============================================
      // TRASH API
      // ============================================
      if (path === '/api/trash/delete' && method === 'POST') return handleTrashMutationWithCacheInvalidation(req, url, trashRoutes.deleteToTrash);
      if (path === '/api/fs/trash/move' && method === 'POST') return handleTrashMutationWithCacheInvalidation(req, url, trashRoutes.deleteToTrash); // Alias
      if (path === '/api/trash/list' && method === 'GET') return trashRoutes.listTrash(req, url, routeContext);
      if (path === '/api/trash/retention' && method === 'POST') return handleTrashMutationWithCacheInvalidation(req, url, trashRoutes.updateTrashRetention);
      if (path === '/api/trash/restore' && method === 'POST') return handleTrashMutationWithCacheInvalidation(req, url, trashRoutes.restoreFromTrash);
      if (
        isRemoteRequest(req, url, server)
        && (
          path === '/api/trash/empty'
          || path === '/api/trash/permanent-delete'
          || path === '/api/trash/delete-direct'
          || path === '/api/trash/system'
        )
      ) {
        return json({ error: 'Remote clients can only move files to Umbra Trash or restore them.' }, 403);
      }
      if (path === '/api/trash/empty' && method === 'POST') return handleTrashMutationWithCacheInvalidation(req, url, trashRoutes.emptyTrash);
      if (path === '/api/trash/permanent-delete' && method === 'POST') return handleTrashMutationWithCacheInvalidation(req, url, trashRoutes.permanentlyDelete);
      if (path === '/api/trash/delete-direct' && method === 'POST') return handleTrashMutationWithCacheInvalidation(req, url, trashRoutes.permanentlyDeleteDirect);
      if (path === '/api/trash/system' && method === 'POST') return handleTrashMutationWithCacheInvalidation(req, url, trashRoutes.deleteToSystemTrash);

      // ============================================
      // BACKEND API (ComfyUI)
      // ============================================
      if (path === '/api/umbrabridge/status' && method === 'GET') {
        if (url.searchParams.get('refresh') === 'true') {
          await forceRefreshBackendControlPlaneStatus();
        }
        const controlPlane = getCachedBackendControlPlaneStatus();
        const stats = getCachedSystemStats();
        const gpu = stats.gpus[0];
        return json({
          sampledAt: controlPlane.sampledAt,
          sampleAgeMs: controlPlane.sampleAgeMs,
          stale: controlPlane.stale,
          refreshing: controlPlane.refreshing,
          backends: {
            comfyui: { ...controlPlane.backends.comfyui, startup: comfyStartup.getState() },
            gallery: controlPlane.backends.gallery
          },
          vram: {
            total_gb: gpu ? (gpu.memory.total / 1024) : 0,
            used_gb: gpu ? (gpu.memory.used / 1024) : 0,
            free_gb: gpu ? ((gpu.memory.total - gpu.memory.used) / 1024) : 0,
            percent: gpu ? gpu.memory.percent : 0,
            gpu_name: gpu ? gpu.name : 'Unknown',
            sampledAt: stats.timestamp,
            sampleAgeMs: stats.sampleAgeMs ?? 0,
            stale: stats.stale === true,
            refreshing: stats.refreshing === true
          }
        });
      }

      if (path === '/api/gallery-bridge/status' && method === 'GET') {
        const controlPlane = getCachedBackendControlPlaneStatus();
        return json({
          ...controlPlane.backends.gallery,
          sampledAt: controlPlane.sampledAt,
          sampleAgeMs: controlPlane.sampleAgeMs,
          stale: controlPlane.stale,
          refreshing: controlPlane.refreshing,
        });
      }

      if (path.startsWith('/api/data-forge/fizgig/')) {
        if (isRemoteRequest(req, url, server)) return json({ error: 'Fizgig is available on the host PC. Use its own authenticated remote access separately.' }, 403);
        try {
          if (path === '/api/data-forge/fizgig/status' && method === 'GET') return json(await fizgigService.status());
          if (path === '/api/data-forge/fizgig/launch' && method === 'POST') return json(await fizgigService.launch());
          if (path === '/api/data-forge/fizgig/stop' && method === 'POST') return json(await fizgigService.stop());
        } catch (error) { return json({ error: error instanceof Error ? error.message : String(error) }, 409); }
        return json({ error: 'Unknown Fizgig action.' }, 404);
      }

      if (path === '/api/data-forge/ai-toolkit/status' && method === 'GET') {
        const detected = await detectAIToolkit();
        const config = getAIToolkitTarget();
        const status = await getBackendStatusAsync('aitoolkit', 900);
        const localToolkit = isLoopbackHostname(config.host)
          && (!status.running || (status.ownership === 'owned' && await isAIToolkitListenerOwned(config.port)));
        const handoff = await getAIToolkitDatasetsHandoff(detected.path, join(ROOT_DIR, 'User', 'Datasets'), localToolkit);
        const nodeCapability = await getAIToolkitNodeCapability();
        return json({
          installed: detected.detected,
          detected: detected.detected,
          path: detected.path,
          uiPath: detected.uiPath || '',
          url: config.url,
          port: config.port,
          running: status.running,
          healthy: status.healthy,
          pid: status.pid,
          uptime: status.uptime,
          ownership: status.ownership,
          nodeAvailable: nodeCapability.available,
          nodeVersion: nodeCapability.version,
          uiDependenciesInstalled: Boolean(detected.uiPath && await pathAccessible(join(detected.uiPath, 'node_modules'))),
          ...handoff,
        });
      }

      if (path === '/api/umbrabridge/vram/status' && method === 'GET') {
        const stats = getCachedSystemStats();
        const gpu = stats.gpus[0];
        return json({
          total_vram_gb: gpu ? (gpu.memory.total / 1024) : 0,
          used_vram_gb: gpu ? (gpu.memory.used / 1024) : 0,
          free_vram_gb: gpu ? ((gpu.memory.total - gpu.memory.used) / 1024) : 0,
          percent: gpu ? gpu.memory.percent : 0,
          gpu_name: gpu ? gpu.name : 'Unknown'
        });
      }

      // ============================================
      // TOOLS AUTO-DETECTION API
      // ============================================
      if (path === '/api/healthz' && method === 'GET') {
        return json({
          ok: true,
          runtimeRoot: ROOT_DIR,
          now: Date.now(),
          uptimeMs: Math.max(0, Math.floor(process.uptime() * 1000)),
        });
      }

      if (path === '/api/tools/detect' && method === 'GET') {
        const detected = await detectAllTools();

        return json({
          runtimeRoot: ROOT_DIR,
          comfyui: {
            activeAction: toolOperations.get('comfyui'),
            detected: detected.comfyui.detected,
            launchReady: getComfyLaunchReady(detected.comfyui),
            path: detected.comfyui.path,
            port: getComfyProxyTarget().port,
            status: detected.comfyui.detected ? 'ready' : 'not_installed'
          },
          aitoolkit: {
            activeAction: toolOperations.get('aitoolkit'),
            detected: detected.aitoolkit.detected,
            path: detected.aitoolkit.path,
            port: getAIToolkitTarget().port,
            status: detected.aitoolkit.detected ? 'ready' : 'not_installed'
          },
        });
      }

      // ============================================
      // UPDATE CHECK API
      // ============================================
      if (path === '/api/tools/updates' && method === 'GET') {
        return json(await toolVersions.updates(false, url.searchParams.get('refresh') === 'true'));
      }
      if (path === '/api/tools/updates/summary' && method === 'GET') {
        return json(await toolVersions.updates(true, false));
      }
      if (path === '/api/umbra-ui/h3-director/node-update' && method === 'GET') {
        return json(await toolVersions.director());
      }
      if (path === '/api/umbra-ui/video-setup-readiness' && method === 'GET') {
        const query = url.searchParams;
        const result = await inspectManagedVideoModels(SOURCE_DIR, ROOT_DIR, query.get('family'),
          query.get('reference') === 'true', query.get('promptForge') === 'true');
        return result ? json(result) : json({ error: 'Unsupported managed video family.' }, 400);
      }
      if (path === '/api/tools/comfyui/versions' && method === 'GET') {
        return await toolVersionRequest({ read: true, limit: url.searchParams.get('limit') }, comfyVersions, json);
      }
      if (path === '/api/tools/comfyui/version' && method === 'POST') {
        return await toolVersionRequest({ read: false, host: !isRemoteRequest(req, url, server), body: req }, comfyVersions, json);
      }

      if (path === '/api/frameforge' && ['GET', 'POST', 'DELETE'].includes(method)) {
        if (!isHostRequest(req, url, server)) return json({ error: 'Frame Forge is available on the host PC.' }, 403);
        try {
          if (method === 'POST') {
            const frameForgeUrl = await frameForgeService.start(getComfyHttpBaseUrl(getComfyProxyTarget()));
            return json({ ...frameForgeService.status(), url: frameForgeUrl });
          }
          if (method === 'DELETE') await frameForgeService.stop();
          return json(frameForgeService.status());
        } catch (error) { return json({ error: error instanceof Error ? error.message : String(error) }, 409); }
      }
      if (path === '/api/setup/open' && method === 'POST') {
        return await toolSetup(false, isHostRequest(req, url, server), req, setupLaunch.open, json);
      }
      if (path === '/api/tools/setup' && method === 'POST') {
        return await toolSetup(true, isHostRequest(req, url, server), req, setupLaunch.open, json);
      }
      if (path === '/api/tools/actions' && method === 'POST') {
        return await toolMaintenance(isHostRequest(req, url, server), req, {
          claim: toolOperations.claim, busy: toolBusy, status: getBackendStatusAsync,
          invalidate: toolVersions.invalidate,
          launch: createToolAction,
        }, json);
      }

      if ((path === '/api/tools/actions' || path === '/api/tools/status') && method === 'GET') {
        return json({ activeActions: ['comfyui', 'aitoolkit'].map(tool => toolOperations.get(tool)).filter(Boolean),
          latestByTool: latestToolJobs(toolActionJobs) });
      }

      if (path.match(/^\/api\/tools\/actions\/[^/]+$/) && method === 'GET') {
        const actionId = path.split('/').pop()!;
        const job = toolActionJobs.get(actionId);

        if (!job) {
          return json({ error: 'Action not found' }, 404);
        }

        return json({
          id: job.id,
          action: job.action,
          tool: job.tool,
          status: job.status,
          startedAt: job.startedAt,
          endedAt: job.endedAt,
          exitCode: job.exitCode,
          error: job.error,
          verifyFailure: job.verifyFailure,
          logs: job.logs, actionId: job.id,
          logStart: job.logStart, logEnd: job.logEnd, droppedLogs: job.droppedLogs
        });
      }

      if (path === '/api/umbrabridge/backend/start' && method === 'POST') {
        return await controlBackend('start', req, path, server);
      }

      if (path === '/api/umbrabridge/backend/stop' && method === 'POST') {
        return await controlBackend('stop', req, path, server);
      }

      if (path === '/api/umbrabridge/backend/stop-all' && method === 'POST') {
        return await controlBackend('stopAll', req, path, server);
      }

      // Graceful shutdown endpoint
      if (path === '/api/server/shutdown' && method === 'POST') {
        if (!setupLaunch.reserveShutdown(firstRunService.onboardingBusy)) {
          return json({ success: false, error: 'Studio is already preparing a migration, update or shutdown.' }, 409);
        }
        // Send response before shutting down
        const response = json({ success: true, message: 'Server shutting down...' });

        // Schedule shutdown after response is sent
        setTimeout(() => gracefulShutdown('API'), 100);

        return response;
      }

      // Poll backend until server responds or timeout
      if (path === '/api/umbrabridge/backend/wait-ready' && method === 'POST') {
        server.timeout(req, 0);
        const { backend, timeout = null } = await req.json() as { backend: string; timeout?: number | null };
        const result = await waitForBackend({
          target(tool) {
            if (tool === 'aitoolkit') {
              const { port, url } = getAIToolkitTarget();
              return { port, url };
            }
            const config = getComfyProxyTarget();
            return { port: config.port, url: getComfyHttpBaseUrl(config) + '/queue' };
          },
          gallery: getGalleryStatusAsync,
          startupError: () => comfyStartup.getState().error,
          probe: (tool, signal) => tool === 'aitoolkit'
            ? probeConfiguredAIToolkit(getAIToolkitTarget(), signal) : probeConfiguredComfyUI(1200, signal),
          refresh: forceRefreshBackendControlPlaneStatus,
        }, req.signal, backend, timeout);
        return json(result.data, result.status);
      }

      if (path === '/api/umbrabridge/comfyui/queue' && method === 'GET') {
        try {
          const response = await fetch(`${getComfyProxyBaseUrl()}/queue`);
          if (!response.ok) {
            return json({
              success: false,
              unavailable: true,
              message: 'ComfyUI queue is not available yet',
              queue_running: [],
              queue_pending: [],
            });
          }
          return json(await response.json());
        } catch {
          return json({
            success: false,
            unavailable: true,
            message: 'ComfyUI queue is unreachable or timed out',
            queue_running: [],
            queue_pending: [],
          });
        }
      }

      if (path === '/api/umbrabridge/comfyui/interrupt' && method === 'POST') {
        try {
          const response = await fetch(`${getComfyProxyBaseUrl()}/interrupt`, {
            method: 'POST',
          });
          if (!response.ok) {
            return json({ success: false, error: `ComfyUI interrupt failed (${response.status})` }, 502);
          }
          return json({ success: true });
        } catch (error: any) {
          return json({ success: false, error: error?.message || 'ComfyUI unreachable' }, 502);
        }
      }

      if (path === '/api/umbrabridge/comfyui/queue/clear' && method === 'POST') {
        try {
          const queueUrl = `${getComfyProxyBaseUrl()}/queue`;
          let cleared = false;
          const clearResponse = await fetch(queueUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ clear: true }),
          });
          if (clearResponse.ok) {
            cleared = true;
          } else {
            const snapshotResponse = await fetch(queueUrl, {
              method: 'GET',
            });
            if (!snapshotResponse.ok) {
              return json({ success: false, error: `ComfyUI queue read failed (${snapshotResponse.status})` }, 502);
            }
            const snapshot = await snapshotResponse.json() as any;
            const pendingRows = Array.isArray(snapshot?.queue_pending) ? snapshot.queue_pending : [];
            const pendingPromptIds = pendingRows
              .map((row: any) => {
                if (!Array.isArray(row) || row.length === 0) return '';
                return String(row[1] || row[0] || '').trim();
              })
              .filter((value: string) => value.length > 0);
            if (pendingPromptIds.length > 0) {
              const deleteResponse = await fetch(queueUrl, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ delete: pendingPromptIds }),
              });
              cleared = deleteResponse.ok;
            } else {
              cleared = true;
            }
          }
          if (!cleared) {
            return json({ success: false, error: 'Failed to clear queued prompts.' }, 502);
          }
          return json({ success: true });
        } catch (error: any) {
          return json({ success: false, error: error?.message || 'ComfyUI unreachable' }, 502);
        }
      }

      // List files in a directory
      if (path === '/api/files' && method === 'GET') {
        const relativePath = url.searchParams.get('path') || '';

        // Support both User/ relative paths and absolute paths
        let targetPath = relativePath;
        if (!relativePath.startsWith('/')) {
          targetPath = join(ROOT_DIR, relativePath);
        }

        try {
          const stat = await fs.stat(targetPath).catch(() => null);
          if (!stat) return json({ files: [], error: 'Directory not found' });
          if (!stat.isDirectory()) {
            return json({ files: [], error: 'Not a directory' });
          }

          const entries = await fs.readdir(targetPath, { withFileTypes: true });
          const files = entries
            .filter(e => e.isFile())
            .map(e => ({
              name: e.name,
              path: join(targetPath, e.name),
              isDirectory: false
            }));

          const directories = entries
            .filter(e => e.isDirectory())
            .map(e => ({
              name: e.name,
              path: join(targetPath, e.name),
              isDirectory: true
            }));

          return json({ files, directories, path: targetPath });
        } catch (error: any) {
          return json({ error: error.message }, 500);
        }
      }

      // ============================================
      // BOORU PROXY ENDPOINTS (for CORS)
      // ============================================

      // Booru search proxy
      if (path === '/api/booru/search' && method === 'GET') {
        const startedAt = Date.now();
        const search = booruSearchRequest(url.searchParams);
        if ('error' in search) return json({ error: search.error }, 400);
        const { source, tags, page, limit } = search;
        let hasMore = false;
        const onPageInfo = (info: { hasMore: boolean }) => { hasMore = info.hasMore; };

        console.log(`[Booru] Search started source=${source} tags="${tags}" page=${page} limit=${limit}`);

        try {
          const apiKeys = await loadStoredApiKeys();
          const sourceFetchers: Record<typeof source, () => Promise<unknown[]>> = {
            danbooru: () => fetchDanbooruPosts(tags, limit, page, apiKeys.danbooru, req.signal, onPageInfo),
            gelbooru: () => fetchGelbooruPosts(tags, limit, page, apiKeys.gelbooru, req.signal, onPageInfo),
            rule34: () => fetchRule34Posts(tags, limit, page, apiKeys.rule34, req.signal, onPageInfo),
            e621: () => fetchE621Posts(tags, limit, page, apiKeys.e621, req.signal, onPageInfo),
          };
          const data = await sourceFetchers[source]();

          console.log(`[Booru] Search completed source=${source} results=${Array.isArray(data) ? data.length : 0} ms=${Date.now() - startedAt}`);
          const response = json(data);
          response.headers.set('X-Umbra-Booru-Has-More', String(hasMore));
          return response;
        } catch (error: any) {
          console.error(`[Booru] Search error for ${source}:`, error.message);
          const status = /requires a valid .*api key/i.test(String(error?.message || '')) ? 401 : 502;
          return json({ error: error.message }, status);
        }
      }

      if (path === '/api/booru/corpus/status' && method === 'GET') {
        let status = danbooruTagCorpusService.getStatus();
        try {
          if (!danbooruTagCorpusService.shouldRefreshAvailablePostCount(status)) {
            return json({ ok: true, status });
          }
          const apiKeys = await loadStoredApiKeys();
          const username = String(apiKeys.danbooru?.username || '').trim();
          status = await danbooruTagCorpusService.refreshAvailablePostCount({
            authorization: await getDataForgeDanbooruAuthorization(),
            userAgent: username
              ? `UmbraStudio/1.0 (Data Forge corpus count; Danbooru user ${username})`
              : 'UmbraStudio/1.0 (Data Forge corpus count)',
          });
        } catch {
          // Keep the cached/local status usable while Danbooru is unavailable.
        }
        return json({ ok: true, status });
      }

      if (path === '/api/booru/corpus/start' && method === 'POST') {
        try {
          const body = await readJsonObject(req, false, 32 * 1024) || {};
          const apiKeys = await loadStoredApiKeys();
          const username = String(apiKeys.danbooru?.username || '').trim();
          const status = await danbooruTagCorpusService.start({
            targetPosts: Number(body.targetPosts || 2_000_000),
            allPosts: body.allPosts === true,
            minimumScore: Number(body.minimumScore || 0),
            rebuild: body.rebuild === true,
            authorization: await getDataForgeDanbooruAuthorization(),
            userAgent: username
              ? `UmbraStudio/1.0 (Data Forge corpus; Danbooru user ${username})`
              : 'UmbraStudio/1.0 (Data Forge corpus)',
          });
          return json({ ok: true, status });
        } catch (error: any) {
          return json({ ok: false, error: error?.message || 'Could not start the Danbooru relation corpus.' },
            error instanceof CoreError ? error.status : error instanceof RequestBodyTooLargeError ? 413 : 400);
        }
      }

      if ((path === '/api/booru/corpus/pause' || path === '/api/booru/corpus/reset') && method === 'POST') {
        try {
          const status = path.endsWith('/reset')
            ? await danbooruTagCorpusService.reset()
            : await danbooruTagCorpusService.pause();
          return json({ ok: true, status });
        } catch (error) {
          if (error instanceof CoreError) return json({ ok: false, error: error.message }, error.status);
          throw error;
        }
      }

      if (path === '/api/booru/corpus/related' && method === 'GET') {
        try {
          const tags = String(url.searchParams.get('tags') || '')
            .split(',')
            .map((entry) => entry.trim())
            .filter(Boolean);
          const result = await danbooruRelatedWorkerService.query({
            tags,
            classifier: url.searchParams.get('classifier') || 'smart',
            includeExplicit: url.searchParams.get('includeExplicit') === '1',
            limit: Number(url.searchParams.get('limit') || 80),
            minimumSupport: Number(url.searchParams.get('minimumSupport') || 20),
            sampleLimit: Number(url.searchParams.get('sampleLimit') || 500_000),
          }, req.signal);
          return json({ ok: true, ...result });
        } catch (error: any) {
          return json({ ok: false, error: error?.message || 'Could not calculate related Danbooru tags.' },
            error?.name === 'AbortError' ? 499 : [429, 504].includes(error?.status) ? error.status : 400);
        }
      }

      if (path.startsWith('/api/data-forge/model-merge/')) {
        try {
          if (path.endsWith('/models') && method === 'GET') return json({ models: await animaModelMergeService.catalog() });
          if (path.endsWith('/loras') && method === 'GET') return json({ loras: await animaModelMergeService.loras() });
          if (path.endsWith('/lora-info') && method === 'POST') return json(await animaModelMergeService.loraInfo((await req.json() as { id?: unknown }).id));
          if (path.endsWith('/recipes') && method === 'GET') return json({ recipes: await animaModelMergeService.recipes() });
          if (path.endsWith('/blueprints') && method === 'GET') return json({ blueprints: await animaModelMergeService.blueprints() });
          if (path.endsWith('/blueprints/import') && method === 'POST') return json({ blueprint: await animaModelMergeService.importBlueprint(await req.json()) });
          if (path.endsWith('/blueprint') && method === 'POST') return json({ blueprint: await animaModelMergeService.blueprint((await req.json() as { id?: unknown }).id) });
          if (path.endsWith('/recipes/save') && method === 'POST') return json({ recipe: await animaModelMergeService.saveRecipe(await req.json()) });
          if (path.endsWith('/recipes/delete') && method === 'POST') { await animaModelMergeService.deleteRecipe((await req.json() as { id?: unknown }).id); return json({ success: true }); }
          if (path.endsWith('/status') && method === 'GET') return json({ job: animaModelMergeService.status() });
          if (path.endsWith('/inspect') && method === 'POST') {
            const body = await req.json() as { a?: unknown; b?: unknown; mode?: unknown };
            return json(await animaModelMergeService.inspect(body.a, body.b, body.mode));
          }
          if (path.endsWith('/start') && method === 'POST') return json({ job: await animaModelMergeService.start(await req.json()) });
          if (path.endsWith('/cancel') && method === 'POST') {
            await animaModelMergeService.cancel();
            return json({ success: true });
          }
          return json({ error: 'Unknown model merge operation.' }, 404);
        } catch (error: any) { return json({ error: error?.message || 'Model merge failed.' }, 400); }
      }

      if (path === '/api/data-forge/wildcard-generator/tags' && method === 'GET') {
        try {
          const values = await searchDataForgeWildcardTags({
            csvPath: await resolveDataForgeWildcardTagCsvPath(),
            signal: req.signal,
            query: String(url.searchParams.get('query') || ''),
            limit: Number(url.searchParams.get('limit') || 20),
            category: url.searchParams.has('category') ? Number(url.searchParams.get('category')) : null,
            classifier: url.searchParams.get('classifier'),
            includeExplicit: url.searchParams.get('includeExplicit') !== '0',
            authorization: await getDataForgeDanbooruAuthorization(),
          });
          return json({ ok: true, values });
        } catch (error: any) {
          return json({ ok: false, error: error?.message || 'Wildcard tag search failed.' }, 502);
        }
      }

      if (path === '/api/data-forge/wildcard-generator/classifiers' && method === 'GET') {
        try {
          const values = await listDataForgeWildcardClassifiers({
            csvPath: await resolveDataForgeWildcardTagCsvPath(),
            signal: req.signal,
            includeExplicit: url.searchParams.get('includeExplicit') !== '0',
          });
          return json({ ok: true, values });
        } catch (error: any) {
          return json({ ok: false, error: error?.message || 'Wildcard classifier catalog failed.' }, 502);
        }
      }

      if (path === '/api/data-forge/wildcard-generator/inspect' && method === 'POST') {
        try {
          const body = await readJsonObject(req, false, 128 * 1024) || {};
          const values = await inspectDataForgeWildcardTags({
            csvPath: await resolveDataForgeWildcardTagCsvPath(),
            signal: req.signal,
            tags: body.tags,
            authorization: await getDataForgeDanbooruAuthorization(),
          });
          return json({ ok: true, values });
        } catch (error: any) {
          return json({ ok: false, error: error?.message || 'Wildcard tag inspection failed.' },
            error instanceof RequestBodyTooLargeError ? 413 : 400);
        }
      }

      if (path === '/api/data-forge/wildcard-generator/generate' && method === 'POST') {
        try {
          const body = (await readJsonObject(req, false, 1024 * 1024) || {}) as DataForgeWildcardGenerateRequest;
          const result = await generateDataForgeWildcard({
            csvPath: await resolveDataForgeWildcardTagCsvPath(),
            signal: req.signal,
            request: body,
          });
          return json({ ok: true, ...result });
        } catch (error: any) {
          return json({ ok: false, error: error?.message || 'Wildcard generation failed.' },
            error instanceof RequestBodyTooLargeError ? 413 : 400);
        }
      }

      if (path === '/api/booru/dataset-generator/run' && method === 'POST') {
        return handleBooruDatasetGeneratorRun(req);
      }

      if (path === '/api/booru/dataset-generator/status' && method === 'GET') {
        return handleBooruDatasetGeneratorStatus(url);
      }

      if (path === '/api/booru/dataset-generator/control' && method === 'POST') {
        return handleBooruDatasetGeneratorControl(req);
      }

      // Booru autocomplete proxy
      if (path === '/api/booru/autocomplete' && method === 'GET') {
        const autocomplete = booruAutocompleteRequest(url.searchParams);
        if (!autocomplete) return json([]);
        const { source, query, limit } = autocomplete;

        try {
          const autocompleteUrls: Record<typeof source, string> = {
            danbooru: `https://danbooru.donmai.us/autocomplete.json?search[query]=${encodeURIComponent(query)}&search[type]=tag_query&limit=${limit}`,
            gelbooru: `https://gelbooru.com/index.php?page=autocomplete2&type=tag_query&term=${encodeURIComponent(query)}&limit=${limit}`,
            rule34: `https://api.rule34.xxx/autocomplete.php?q=${encodeURIComponent(query)}`,
            e621: `https://e621.net/tags.json?search[name_matches]=${encodeURIComponent(`${query}*`)}&search[order]=count&limit=${limit}`,
          };
          const autocompleteUrl = autocompleteUrls[source];
          if (!autocompleteUrl) return json([]);

          const res = await fetch(autocompleteUrl, {
            headers: {
              'User-Agent': 'UmbraStudio (Data Forge; local application)',
              Accept: 'application/json',
            },
            signal: AbortSignal.any([req.signal, AbortSignal.timeout(10000)]),
          });
          if (!res.ok) return json([]);
          const data = await res.json() as any;
          const entries = Array.isArray(data) ? data : Array.isArray(data?.tags) ? data.tags : [];
          const values = entries
            .map((entry: any) => String(entry?.value || entry?.name || entry?.label || entry?.tag || entry || '').trim())
            .filter(Boolean)
            .slice(0, limit);
          return json(values);
        } catch (error: any) {
          return json([]);
        }
      }

      if (path === '/api/booru/image-proxy' && method === 'GET') {
        return handleBooruImageProxy(req, url);
      }

      // Booru download to dataset
      if (path === '/api/booru/download' && method === 'POST') {
        try {
          const body = await readJsonObject(req, false, 128 * 1024) as {
            url: string;
            md5: string;
            ext: string;
            tags?: string[];
            dataset: string;
            concept: string;
            source?: string;
            postId?: string;
          } | null;
          if (!body) return json({ error: 'Invalid download request' }, 400);

          if (!body.url || !body.md5 || !body.dataset || !body.concept) {
            return json({ error: 'url, md5, dataset, and concept required' }, 400);
          }

          const datasetName = sanitizeDatasetSegment(body.dataset);
          const conceptName = sanitizeDatasetSegment(body.concept);
          if (!datasetName || !conceptName) {
            return json({ error: 'Invalid dataset or concept path' }, 400);
          }

          const datasetPath = await resolveDatasetPathSafe(datasetName);
          const conceptPath = await resolveDatasetConceptPathSafe(datasetName, conceptName);
          if (!datasetPath || !conceptPath) {
            return json({ error: 'Invalid dataset path' }, 400);
          }

          // Download image
          const md5 = String(body.md5 || '').trim().toLowerCase();
          if (!/^[a-f0-9]{32}$/.test(md5)) {
            return json({ error: 'Invalid md5 value' }, 400);
          }
          const extSafe = String(body.ext || 'jpg').trim().toLowerCase().replace(/[^a-z0-9]/g, '') || 'jpg';
          const filename = `${md5}.${extSafe}`;
          const imagePath = join(conceptPath, filename);

          server.timeout(req, 0);
          return await withDatasetConceptLocks([conceptPath], async () => {
            if (!(await fs.lstat(conceptPath).catch(() => null))?.isDirectory()) {
              return json({ error: 'Concept not found' }, 404);
            }
            const result = await downloadBooruOriginal({
              conceptPath, filename,
              source: { url: body.url, md5, source: body.source, postId: body.postId },
              tags: body.tags, signal: req.signal,
            });
            return json({ success: true, path: imagePath, ...result });
          });
        } catch (error: any) {
          console.error('[Booru] Download error:', error.message);
          return json({ error: error.message }, error instanceof RequestBodyTooLargeError ? 413 : 500);
        }
      }

      // ============================================
      // DATASET ENDPOINTS
      // ============================================

      if (path === '/api/datasets/redownload-image' && method === 'POST') {
        try {
          const body = await readJsonObject(req, false, 4 * 1024) as { dataset?: string; concept?: string; filename?: string } | null;
          if (!body) return json({ error: 'Invalid dataset image path' }, 400);
          const dataset = sanitizeDatasetSegment(body.dataset);
          const concept = sanitizeDatasetSegment(body.concept);
          const filename = sanitizeDatasetSegment(body.filename);
          if (!dataset || !concept || !filename || filename !== body.filename) return json({ error: 'Invalid dataset image path' }, 400);
          const conceptPath = await resolveDatasetConceptPathSafe(dataset, concept);
          if (!conceptPath) return json({ error: 'Concept not found' }, 404);
          server.timeout(req, 0);
          return await withDatasetConceptLocks([conceptPath], async () => {
          if (!await pathAccessible(conceptPath)) return json({ error: 'Concept not found' }, 404);
          const config = await readApiKeys(CONFIG_PATH) || await readApiKeys(LEGACY_CONFIG_PATH) || {};
          const source = await resolveBooruRepairSource(conceptPath, filename, config, req.signal);
          let result;
          try {
            result = await downloadBooruOriginal({ conceptPath, filename, source, replace: true, signal: req.signal });
          } catch (error) {
            if (!(error instanceof BooruSourceUnavailableError) || req.signal.aborted) throw error;
            const refreshed = await resolveBooruRepairSource(conceptPath, filename, config, req.signal, undefined, true);
            result = await downloadBooruOriginal({ conceptPath, filename, source: refreshed, replace: true, signal: req.signal });
          }
          return json({ success: true, ...result });
          });
        } catch (error: any) {
          return json({ error: error?.message || 'Could not re-download the image. The existing file was kept.' },
            error instanceof RequestBodyTooLargeError ? 413 : 400);
        }
      }

      // List datasets with concepts.
      if (path === '/api/datasets' && method === 'GET') {
        const datasetsDir = join(ROOT_DIR, 'User', 'Datasets');
        try {
          // Data Forge needs counts for its tree. Gallery still consumes image names from the default response.
          const datasets = await listDatasetCatalog(datasetsDir, url.searchParams.get('summary') === '1');
          return json({ datasets });
        } catch (error: any) {
          return json({ error: error.message }, 500);
        }
      }

      const datasetEdit = datasetEditRoute(path, method);
      if (datasetEdit && datasetEdit !== 'images') {
        return handleDatasetEdit(req, path, datasetEdit, {
          json, resolveDatasetPathSafe, resolveDatasetConceptPathSafe, pathAccessible,
          normalizePathForCompare, datasetArchiveBuilds,
        });
      }

      // Get images in concept folder
      if (datasetEdit === 'images') {
        const parts = path.split('/');
        const datasetName = sanitizeDatasetSegment(decodeURIComponent(parts[3] || ''));
        const conceptFolder = sanitizeDatasetSegment(decodeURIComponent(parts[5] || ''));
        if (!datasetName || !conceptFolder) return json({ error: 'Invalid dataset or concept path' }, 400);
        const conceptPath = await resolveDatasetConceptPathSafe(datasetName, conceptFolder);
        if (!conceptPath) return json({ error: 'Invalid concept path' }, 400);

        try {
          if (!await pathAccessible(conceptPath)) {
            return json({ error: 'Concept not found' }, 404);
          }

          let rows = await blood.catalog(conceptPath);
          // Only legacy histories need media hashes. Refresh the native index
          // once after recovery so the returned revision describes the saved file.
          if (rows.some(row => row.hasRecord && row.missing && !row.ambiguous)) {
            await withDatasetConceptLocks([conceptPath], async () => {
              for (const row of rows) {
                if (!row.hasRecord || !row.missing || row.ambiguous) continue;
                try {
                  const record = await readCaptionRecord(conceptPath, row.filename);
                  if (!record || record.media.sha256 !== (await captionMediaIdentity(conceptPath, row.filename)).sha256) continue;
                  const recovered = await recoverLegacyDatasetCaption('', record);
                  if (!recovered) continue;
                  // The missing-file revision is distinct from an intentional blank caption.
                  req.signal.throwIfAborted();
                  await blood.saveCaption(conceptPath, row.filename, recovered, row.captionRevision, false);
                } catch (error) {
                  row.captionSourceError = error instanceof Error ? error.message : String(error);
                }
              }
            });
            const errors = new Map(rows.filter(row => row.captionSourceError).map(row => [row.filename, row.captionSourceError]));
            rows = await blood.catalog(conceptPath);
            for (const row of rows) row.captionSourceError ||= errors.get(row.filename) || '';
          }
          const isRoot = conceptPath === await resolveDatasetPathSafe(datasetName);
          const images = await mapBounded(rows, 12, async row => {
            const { filename: f, revision, caption, captionRevision } = row;
            let { captionSourceError } = row;
            let tags: string[] = [];
            let captionSources;
            if (row.hasRecord) {
              try {
                const record = await readCaptionRecord(conceptPath, f);
                if (record) {
                  const natural = record.sources.natural?.at(-1);
                  const tagSource = record.sources.tags?.at(-1);
                  captionSources = {
                    id: record.id,
                    natural: natural && { text: natural.text, error: natural.error, producer: natural.producer },
                    tags: tagSource && { text: tagSource.text, error: tagSource.error, producer: tagSource.producer },
                  };
                  if (tagSource && !tagSource.error) tags = tagSource.text.split(',').map(t => t.trim()).filter(Boolean);
                }
              } catch (error: any) { captionSourceError = error.message; }
            }
            return {
              filename: f, path: datasetConceptImagePath(datasetName, conceptFolder, f, isRoot),
              canRedownload: /^[a-f0-9]{32}\.[a-z0-9]+$/i.test(f) || row.hasSource,
              revision, caption, captionRevision, tags, captionSources, captionSourceError,
            };
          });
          return json({ images });
        } catch (error: any) {
          return json({ error: error.message }, 500);
        }
      }

      // Recover edited captions from the stored per-image records.
      if (path === '/api/datasets/recover-captions' && method === 'POST') {
        try {
          const body = await readJsonObject(req, false, 512 * 1024);
          const dataset = sanitizeDatasetSegment(body.dataset);
          const concept = sanitizeDatasetSegment(body.concept);
          const directory = dataset && concept ? await resolveDatasetConceptPathSafe(dataset, concept) : null;
          if (!directory) return json({ error: 'Invalid dataset folder' }, 400);
          return await withDatasetConceptLocks([directory], async () => {
            const { images: names, siblings } = await datasetSelection(directory, 'recover');
            const snapshots = await captionSnapshots(directory, names);
            const writes: CaptionWrite[] = [];
            const errors: string[] = [];
            for (const filename of names) {
              req.signal.throwIfAborted();
              try {
                const sibling = siblings.get(filename);
                if (sibling) throw new Error(datasetImageStemCollisionMessage(filename, sibling));
                const record = await readCaptionRecord(directory, filename);
                if (!record || record.media.sha256 !== (await captionMediaIdentity(directory, filename)).sha256) throw new Error('Image no longer matches its previous captions.');
                const row = snapshots.get(filename);
                if (!row?.captionRevision) throw new Error(row?.captionSourceError || 'Image not found.');
                const caption = await recoverLegacyDatasetCaption(row.caption, record);
                if (caption !== row.caption) writes.push({ filename, expected: row.captionRevision, caption });
              } catch (error) { errors.push(`${filename}: ${error instanceof Error ? error.message : String(error)}`); }
            }
            const failed = await saveCaptionBatch(directory, writes, req.signal);
            for (const [filename, error] of failed) errors.push(filename + ': ' + error);
            return json({ recovered: writes.length - failed.size, errors });
          });
        } catch (error) { return json({ error: error instanceof Error ? error.message : String(error) }, 500); }
      }

      if (path === '/api/datasets/caption-progress' && method === 'GET') {
        const progress = datasetCaptionProgress.get(url.searchParams.get('id') || '');
        return progress ? json(progress) : json({ error: 'No active caption job' }, 404);
      }

      if (path === '/api/datasets/auto-tag-captions' && method === 'POST') return datasetAutoTagRoutes.tag(req);

      // Import browser/OS dropped image files to dataset concepts
      if (path === '/api/datasets/import-uploaded-image' && method === 'POST') return datasetIntake.upload(req);

      // Import browser dropped image URLs to dataset concepts
      if (path === '/api/datasets/import-image-url' && method === 'POST') {
        try {
          const body = await req.json() as {
            url: string;
            dataset: string;
            concept: string;
          };

          const datasetName = sanitizeDatasetSegment(body.dataset);
          const conceptName = sanitizeDatasetSegment(body.concept);
          if (!body.url || !datasetName || !conceptName) {
            return json({ error: 'url, dataset, and concept required' }, 400);
          }

          const conceptPath = await resolveDatasetConceptPathSafe(datasetName, conceptName);
          if (!conceptPath) return json({ error: 'Invalid concept path' }, 400);
          if (!(await fs.lstat(conceptPath).catch(() => null))?.isDirectory()) {
            return json({ error: 'Concept not found' }, 404);
          }

          let buffer: Buffer;
          try {
            if (body.url.startsWith('data:image/')) {
              ({ bytes: buffer } = decodeDatasetImportDataUrl(body.url));
            } else {
              ({ bytes: buffer } = await fetchDatasetImportImage(body.url, {
                // The host may intentionally import from a local image tool. Remote clients may not pivot through it.
                allowPrivateNetwork: isHostRequest(req, url, server),
                signal: req.signal,
              }));
            }
          } catch (error) {
            return json({ error: error instanceof Error ? error.message : 'Failed to import image URL' }, 400);
          }

          const { extension } = await detectDatasetImportImage(buffer);

          let baseName = 'image';
          try {
            const parsedUrl = new URL(body.url);
            if (parsedUrl.protocol === 'http:' || parsedUrl.protocol === 'https:') {
              const pathBase = decodeURIComponent(basename(parsedUrl.pathname || ''));
              baseName = basename(pathBase, extname(pathBase)) || baseName;
            }
          } catch {
            // Unusable URL filenames keep the default base name.
          }

          const safeBaseName = sanitizeDatasetSegment(baseName) || 'image';
          const filename = await withDatasetConceptLocks([conceptPath], async () => {
            if (!(await fs.lstat(conceptPath).catch(() => null))?.isDirectory()) return null;
            return saveDatasetImportedImage(conceptPath, safeBaseName, extension, buffer);
          });
          if (!filename) return json({ error: 'Concept not found' }, 404);
          return json({ success: true, filename });
        } catch (error: any) {
          return json({ error: error.message }, 500);
        }
      }

      // Import image to dataset (copy from another location)
      if (path === '/api/datasets/import-image' && method === 'POST') {
        try {
          const body = await req.json() as {
            sourcePath: string;
            dataset: string;
            concept: string;
          };

          if (!body.sourcePath || !body.dataset || !body.concept) {
            return json({ error: 'sourcePath, dataset, and concept required' }, 400);
          }

          let sourcePath = resolveDatasetImportSourcePath(body.sourcePath);
          if (!sourcePath || !await pathAccessible(sourcePath)) {
            return json({ error: 'Source file not found' }, 404);
          }
          const allowedSourceRoots = isRemoteRequest(req, url, server) ? getGalleryBridgeAllowedRoots() : undefined;
          if (allowedSourceRoots) {
            sourcePath = await resolveAllowedGalleryPath(sourcePath, allowedSourceRoots);
            if (!sourcePath) return json({ error: 'Source image is outside available Gallery folders' }, 403);
          }

          const datasetName = sanitizeDatasetSegment(body.dataset);
          const conceptName = sanitizeDatasetSegment(body.concept);
          if (!datasetName || !conceptName) {
            return json({ error: 'Invalid dataset or concept path' }, 400);
          }
          const conceptPath = await resolveDatasetConceptPathSafe(datasetName, conceptName);
          if (!conceptPath) return json({ error: 'Invalid concept path' }, 400);
          if (!(await fs.lstat(conceptPath).catch(() => null))?.isDirectory()) {
            return json({ error: 'Concept not found' }, 404);
          }

          const result = await withDatasetConceptLocks([conceptPath], async () =>
            copyLocalImageIntoDatasetConcept(sourcePath, conceptPath, allowedSourceRoots));

          return json({ success: true, ...result });
        } catch (error: any) {
          return json({ error: error.message }, 500);
        }
      }

      // Batch import local gallery images to a dataset concept.
      if (path === '/api/datasets/import-images' && method === 'POST') {
        return datasetIntake.batch(req, () => isRemoteRequest(req, url, server) ? getGalleryBridgeAllowedRoots() : undefined);
      }

      // ============================================
      // WORKSPACE COPY ENDPOINTS
      // Copy images to workspace input folders (COPY action)
      // ============================================

      if (path === '/api/comfy/copy-image' && method === 'POST') return comfyStagingRoutes.post(req, 'image');
      if (path === '/api/comfy/copy-media' && method === 'POST') return comfyStagingRoutes.post(req, 'media');
      if (path === '/api/comfy/ensure-media' && method === 'POST') return comfyStagingRoutes.post(req, 'ensure');
      if (path === '/api/comfy/upload-media' && method === 'POST') return comfyStagingRoutes.post(req, 'upload');
      if (path === '/api/comfy/staged-video-preview' && (method === 'GET' || method === 'HEAD')) {
        return comfyStagingRoutes.preview(req, url);
      }
      if (path === '/api/comfy/staged-video-metadata' && method === 'GET') return comfyStagingRoutes.metadata(url);

      // Singular dataset routes retained for legacy callers.
      if (path === '/api/dataset/save-caption' && method === 'POST') return await legacyDatasets.caption(req);
      if (path === '/api/dataset/list' && method === 'GET') return await legacyDatasets.list();
      if (path === '/api/dataset/create' && method === 'POST') return await legacyDatasets.edit(req, true);
      if (path === '/api/dataset/delete' && method === 'POST') return await legacyDatasets.edit(req, false);

      // Get images in dataset
      if (path === '/api/dataset/images' && method === 'GET') {
        const datasetName = url.searchParams.get('name');
        if (!datasetName) return json({ error: 'Dataset name required' }, 400);

        const safeDatasetName = sanitizeDatasetSegment(datasetName);
        if (!safeDatasetName) return json({ error: 'Invalid dataset name' }, 400);
        const datasetPath = await resolveDatasetPathSafe(safeDatasetName);
        if (!datasetPath) return json({ error: 'Invalid dataset path' }, 400);

        try {
          if (!await pathAccessible(datasetPath)) {
            return json({ error: 'Dataset not found' }, 404);
          }

          const files = await fs.readdir(datasetPath, { withFileTypes: true });
          const names = (datasetImages(files, false).images ?? []).map(entry => entry.filename);
          const sidecars = await flatDatasetSidecars(datasetPath, names);
          const images = names.map((name, i) => ({
            name, path: '/api/files/datasets/' + safeDatasetName + '/' + name, ...sidecars[i],
          }));

          return json({ images });
        } catch (error: any) {
          return json({ error: error.message }, 500);
        }
      }

      // Preview search results (fetch image URLs without downloading)
      if (path === '/api/dataset/preview' && method === 'POST') {
        try {
          const body = await req.json() as { url: string; limit?: number; tags?: string };
          if (!body.url && !body.tags) {
            return json({ error: 'URL or tags required' }, 400);
          }

          const limit = Math.min(body.limit || 24, 100);
          const apiKeys = await loadStoredApiKeys();

          // Detect site from URL and use direct API
          const url = body.url || '';
          let images: BooruImageResult[] = [];

          try {
            if (url.includes('danbooru.donmai.us') || url.includes('danbooru:')) {
              // Extract tags from URL
              const urlMatch = url.match(/tags=([^&]+)/);
              const tags = urlMatch ? decodeURIComponent(urlMatch[1]) : (body.tags || 'solo');
              console.log('[Preview] Fetching from Danbooru:', tags);
              images = await fetchDanbooruPosts(tags.replace(/\+/g, ' '), limit, 1, apiKeys.danbooru);
            }
            else {
              // Unsupported site - return empty result
              console.log('[Preview] Unsupported site:', url);
              return json({ images: [], error: 'Unsupported site. Use Danbooru.' });
            }

            console.log(`[Preview] Found ${images.length} images`);
            return json({ images });
          } catch (err: any) {
            console.error('[Preview] API error:', err.message);
            return json({ images: [], error: err.message });
          }
        } catch (error: any) {
          return json({ error: error.message }, 500);
        }
      }

      if (path === '/api/dataset/api-keys' && (method === 'GET' || method === 'POST' || method === 'DELETE')) {
        return await legacyDatasets.keys(req, method);
      }
      if (path === '/api/dataset/download-selected' && method === 'POST') {
        return await legacyDatasets.download(req, () => isHostRequest(req, url, server));
      }

      // Get available captioning models
      if (path === '/api/dataset/caption-models' && method === 'GET') {
        const models = [];

        // Multi-model captioning options.
        models.push({
          id: 'florence',
          name: 'Florence-2',
          description: 'Microsoft detailed captions',
          type: 'natural',
          color: 'emerald'
        });

        models.push({
          id: 'qwen',
          name: 'Qwen2-VL',
          description: 'Alibaba vision-language model',
          type: 'natural',
          color: 'orange'
        });

        models.push({
          id: 'joycaption',
          name: 'JoyCaption',
          description: 'Detailed creative captions',
          type: 'natural',
          color: 'pink'
        });

        return json({ models });
      }

      if (path === '/api/dataset/auto-caption' && method === 'POST') return datasetAutoTagRoutes.legacy(req);

      // Retired endpoints remain behind remote authentication for old clients.
      if (path === '/api/umbra-ui/mcp') {
        if (isRemoteRequest(req, url, server)) {
          return json({ error: 'Umbra UI MCP is only available on the host machine.' }, 403);
        }
        return json({ success: false, code: 'UMBRA_AGENT_RETIRED', error: 'Umbra Agent Mode has been retired.' }, 410);
      }

      if (path === '/api/umbra-ui/agent' || path.startsWith('/api/umbra-ui/agent/')) {
        const guard = withRemoteAgentGuard(req, url, server);
        if (guard) return guard;
        return json({ success: false, code: 'UMBRA_AGENT_RETIRED', error: 'Umbra Agent Mode has been retired.' }, 410);
      }

      // ============================================
      // APP SETTINGS API
      // ============================================
      if (path === '/api/user-config' && (method === 'GET' || method === 'POST' || method === 'DELETE')) {
        try {
          const action = method === 'GET' ? 'read' : method === 'POST' ? 'write' : 'delete';
          const body = action === 'write' ? await readJsonObject(req) : null;
          const key = action === 'write' ? body?.key : url.searchParams.get('key');
          const reply = await userConfig.request(action, key, body?.value,
            action !== 'read' && isHostRequest(req, url, server));
          return json(reply.body, reply.status ?? 200);
        } catch (error: any) {
          return json({ success: false, error: error?.message || 'Failed to access user config' },
            error instanceof CoreError ? error.status : 500);
        }
      }

      if (path === '/api/onboarding/status' && method === 'GET') {
        const hostActionsAvailable = isHostRequest(req, url, server);
        const language = String(settingsManager.getAppSettings()['ui.language'] || 'en');
        return json({
          success: true,
          required: false,
          state: {
            schemaVersion: 1,
            phase: 'complete',
            language,
            completedAt: null,
            migration: null,
          },
          hostActionsAvailable,
          forceSetupOnLaunch: false,
          launchId: UMBRA_SERVER_LAUNCH_ID,
          runtimeRoot: hostActionsAvailable ? ROOT_DIR : '',
        });
      }

      if (path === '/api/onboarding/browse-source' && method === 'POST') {
        if (!isHostRequest(req, url, server)) {
          return json({ success: false, error: 'Migration can only be started from the Umbra host PC.' }, 403);
        }
        try {
          const body = await req.json().catch(() => ({})) as Record<string, unknown>;
          const selectedPath = await hostSelection.migration(body, dirname(ROOT_DIR), req.signal);
          if (!selectedPath) return json({ success: true, canceled: true });
          return json({
            success: true,
            source: firstRunService.inspectMigrationSource(selectedPath),
          });
        } catch (error: any) {
          return json({ success: false, error: error?.message || 'Failed to select a previous Umbra Studio build.' }, 400);
        }
      }

      if (path === '/api/onboarding/inspect-source' && method === 'POST') {
        if (!isHostRequest(req, url, server)) {
          return json({ success: false, error: 'Migration can only be started from the Umbra host PC.' }, 403);
        }
        try {
          const body = await req.json().catch(() => ({})) as Record<string, unknown>;
          return json({
            success: true,
            source: firstRunService.inspectMigrationSource(body.sourceRoot),
          });
        } catch (error: any) {
          return json({ success: false, error: error?.message || 'The previous Umbra Studio folder is invalid.' }, 400);
        }
      }

      if (path === '/api/onboarding/complete' && method === 'POST') {
        if (!isHostRequest(req, url, server)) {
          return json({ success: false, error: 'First-time setup can only be completed from the Umbra host PC.' }, 403);
        }
        try {
          const body = await req.json().catch(() => ({})) as Record<string, unknown>;
          const state = await firstRunService.finishOnboarding(
            body.language,
            () => updateInternalPreferences({ 'ui.language': normalizeUmbraAppLanguage(body.language) }),
            () => isShuttingDown || req.signal.aborted || setupLaunch.updateBusy(),
          );
          return json({ success: true, state });
        } catch (error: any) {
          return json({ success: false, error: error?.message || 'Failed to complete first-time setup.' },
            error instanceof OnboardingConflict ? 409 : 500);
        }
      }

      if (path === '/api/onboarding/migrate' && method === 'POST') {
        if (!isHostRequest(req, url, server)) {
          return json({ success: false, error: 'Migration can only be started from the Umbra host PC.' }, 403);
        }
        try {
          const body = await req.json().catch(() => ({})) as Record<string, unknown>;
          await firstRunService.startMigration({
            source: body.sourceRoot,
            language: body.language,
            serverPid: process.pid,
            restartOwner: process.env.UMBRA_WEB_LAUNCHER === '1' ? 'launcher' : 'worker',
            blocked: () => isShuttingDown || req.signal.aborted || setupLaunch.updateBusy(),
            launch: launchFirstRunMigrationWorker,
          });
          setTimeout(() => {
            void gracefulShutdown('migration');
          }, 350);
          return json({
            success: true,
            restarting: true,
            state: firstRunService.readState(),
          });
        } catch (error: any) {
          return json({ success: false, error: error?.message || 'Failed to start migration.' },
            error instanceof OnboardingConflict ? 409 : 500);
        }
      }

      if (path === '/api/settings' && method === 'GET') {
        const currentSettings = settingsManager.getAppSettings();
        const portableSettings = normalizeGalleryAppSettingsForStorage(currentSettings);
        return json({ settings: normalizeAppSettingsForClient(portableSettings) });
      }

      if (path === '/api/settings/bundle' && method === 'GET') {
        try {
          const bundle = await loadUserSettingsBundleSnapshot();
          return json({ success: true, bundle, themeRevision: themeRevision(bundle) });
        } catch (error: any) {
          return json({ success: false, error: error?.message || 'Failed to load settings bundle' },
            error instanceof CoreError ? error.status : 500);
        }
      }

      if ((path === '/api/settings' || path === '/api/settings/bundle') && method === 'POST') {
        try {
          const body = await req.json() as Record<string, unknown>;
          if (!body || typeof body !== 'object' || Array.isArray(body)) return json({ error: 'Invalid settings payload' }, 400);
          const importing = path === '/api/settings/bundle';
          const payload = importing
            ? ('bundle' in body ? body.bundle : body)
            : { appSettings: 'settings' in body ? body.settings : body };
          const sections = preferenceSections(payload);
          if (!sections) return json({ error: 'Invalid settings payload' }, 400);
          const changes = payload as Partial<UmbraUserSettingsBundle>;
          const deadline = performance.now() + 4000;
          let storageCurrent: (() => boolean) | undefined;
          if ((sections & 1) && Object.hasOwn(changes.appSettings!, 'library.trashStoragePath')) {
            // Check host access before probing a client-supplied path. The
            // normal checks below run again against the actual commit state.
            const raw = changes.appSettings!['library.trashStoragePath'];
            const denied = validateHostOnlySettingChanges({ 'library.trashStoragePath': raw },
              settingsManager.getAppSettings(), isHostRequest(req, url, server));
            if (denied) return json({ error: denied }, 403);
            storageCurrent = trashSettingsGuard.capture(sections);
            const trashError = await validateRequestedTrashStorageSetting(raw, deadline);
            if (trashError) return json({ error: trashError }, 400);
          }

          const committed = await withPreferences(async current => {
            const currentSettings = current.bundle.appSettings;
            const next: Partial<UmbraUserSettingsBundle> = {};
            let patch: Record<string, unknown> = {};
            if (sections & 1) {
              const host = isHostRequest(req, url, server);
              patch = preserveRemoteComfyUrl(normalizeGalleryAppSettingsForStorage(changes.appSettings!),
                currentSettings, host, process.env.UMBRA_COMFY_PORT?.trim() ? getComfyHttpBaseUrl(getComfyProxyTarget()) : undefined);
              const startError = validateComfyAutoStartSetting(patch, currentSettings, host);
              if (startError) return json({ error: startError }, host ? 400 : 403);
              const serviceError = validateHostOnlyServiceSettings(patch, currentSettings, host);
              if (serviceError) return json({ error: serviceError }, host ? 400 : 403);
              if (storageCurrent && !storageCurrent()) {
                return json({ error: 'Settings changed during Trash validation. Refresh and retry.' }, 409);
              }
              const grantError = validateFilesystemGrantRemoval(patch, currentSettings, body.filesystemSettingsEdited === true);
              if (grantError) return json({ error: grantError }, 409);
              next.appSettings = patch;
            }
            if (sections & 4) {
              if ('themeRevision' in body && body.themeRevision !== themeRevision(current.bundle)) {
                return json({ success: false, error: 'The theme changed in another window.' }, 409);
              }
              next.themeSettings = changes.themeSettings;
            }
            if (sections & 2) next.powerPrompterSettings = normalizePPSettingsPayload(changes.powerPrompterSettings);
            const bundle = await commitPreferences(current, next);
            if (next.appSettings) handleVideoRoutePolicySettingChange(currentSettings);
            // Queue Manager writes in commit order, then release the preference
            // gate before waiting on the independent installation directory.
            const security = Object.hasOwn(patch, 'comfyui.securityLevel') || Object.hasOwn(patch, 'comfyui.path')
              ? applyComfySecurityLevelSetting() : undefined;
            return { bundle, security };
          }, deadline);
          if (committed instanceof Response) return committed;
          const { bundle, security } = committed;
          const comfySecurity = await security;
          return json({
            success: true,
            ...(importing ? { bundle, themeRevision: themeRevision(bundle) } : {}),
            settings: importing ? bundle.appSettings : normalizeAppSettingsForClient(bundle.appSettings),
            ...(comfySecurity ? { comfySecurity } : {}),
          });
        } catch (error: any) {
          return json({ success: false, error: error?.message || 'Failed to save settings' },
            error instanceof CoreError ? error.status : error instanceof SyntaxError ? 400 : 500);
        }
      }

      if (path === '/api/app/releases' && method === 'GET') {
        if (process.env.UMBRA_SKIP_UPDATE_CHECK === '1') {
          return json({ success: false, skipped: true, error: 'Release checks are disabled for this session.' });
        }
        try {
          const refresh = url.searchParams.get('refresh') === 'true';
          const includePrerelease = url.searchParams.get('channel') === 'prerelease';
          const summary = await appUpdateService.listReleases({ refresh, includePrerelease });
          return json({
            success: true,
            ...summary,
            portableUpdaterAvailable: await setupLaunch.available(),
            hostActionsAvailable: isHostRequest(req, url, server),
          });
        } catch (error: any) {
          return json({ success: false, error: error?.message || 'Failed to load Umbra Studio releases.' }, 502);
        }
      }

      if (path === '/api/app/update/state' && method === 'GET') {
        return json({
          success: true,
          state: appUpdateService.readState(),
          portableUpdaterAvailable: await setupLaunch.available(),
          hostActionsAvailable: isHostRequest(req, url, server),
        });
      }

      if ((path === '/api/app/updater/launch' || path === '/api/app/update/start') && method === 'POST') {
        if (!isHostRequest(req, url, server)) {
          return json({ success: false, error: 'Umbra Studio updates can only be started from the host PC.' }, 403);
        }
        try {
          const launch = await setupLaunch.requestUpdate(firstRunService.onboardingBusy);
          if (launch.status !== 202) return json({ success: false, error: launch.error }, launch.status);
          setTimeout(() => {
            void gracefulShutdown('update');
          }, 750);
          return json({
            success: true,
            accepted: true,
            updaterUrl: launch.updaterUrl,
          }, {
            status: 202,
            headers: { Connection: 'close' },
          });
        } catch (error: any) {
          return json({ success: false, error: error?.message || 'Failed to launch Umbra Setup.' }, 500);
        }
      }

      if (path === '/api/app/updater/shutdown' && method === 'POST') {
        if (!isHostRequest(req, url, server)) {
          return json({ success: false, error: 'Umbra Studio can only be closed for updates from the host PC.' }, 403);
        }
        if (!setupLaunch.reserveShutdown(firstRunService.onboardingBusy)) {
          return json({ success: false, error: 'Studio is already preparing a migration, update or shutdown.' }, 409);
        }
        setTimeout(() => {
          void gracefulShutdown('update');
        }, 250);
        return json({ success: true, accepted: true }, {
          status: 202,
          headers: { Connection: 'close' },
        });
      }

      if (path === '/api/app/update/status' && method === 'GET') {
        try {
          const refresh = url.searchParams.get('refresh') === 'true';
          const { status } = await getAppUpdateSnapshot(refresh);
          return json({ success: true, ...status });
        } catch (error: any) {
          return json({ success: false, error: error?.message || 'Failed to check update status' }, 500);
        }
      }

      if (path === '/api/app/update/run' && method === 'POST') {
        return runAppUpdate(isRemoteRequest(req, url, server));
      }

      // ============================================
      // POWER PROMPTER API
      // ============================================
      if (path === '/api/powerprompter/search' && method === 'GET') {
        const q = url.searchParams.get('q') || '';
        const page = parseInt(url.searchParams.get('page') || '0');
        const limit = parseInt(url.searchParams.get('limit') || '100');
        const csvs = (url.searchParams.get('csvs')?.split(',') || [])
          .map((entry) => String(entry || '').trim())
          .filter((entry) => entry.length > 0);
        const scope = url.searchParams.get('scope') || 'scoped';
        const cardType = url.searchParams.get('cardType') || '';
        const fast = url.searchParams.get('fast') || '';
        const browse = url.searchParams.get('browse') || '';
        const sort = url.searchParams.get('sort') || '';
        const category = url.searchParams.get('category') || '';
        const classifier = url.searchParams.get('classifier') || '';
        const includeExplicit = url.searchParams.get('includeExplicit') !== '0';
        if (classifier && !getDanbooruTagClassifierDefinition(classifier)) {
          return json({ error: `Unknown tag classifier: ${classifier}` }, 400);
        }
        if (ppCatalog.index.length === 0) await indexPowerPrompterCSVs();
        return json(await ppCatalog.search(q, page, limit, csvs, {
          scope,
          cardType,
          fast,
          browse,
          sort,
          category,
          classifier,
          includeExplicit,
        }));
      }

      if (path === '/api/powerprompter/classifiers' && method === 'GET') {
        const csvs = (url.searchParams.get('csvs')?.split(',') || [])
          .map((entry) => String(entry || '').trim())
          .filter((entry) => entry.length > 0);
        const includeExplicit = url.searchParams.get('includeExplicit') !== '0';
        if (ppCatalog.index.length === 0) await indexPowerPrompterCSVs();
        return json({ values: await ppCatalog.classifiers(csvs, includeExplicit) });
      }

      if (path === '/api/powerprompter/api-workflows' && method === 'GET') {
        const items = await listPPApiWorkflows();
        return json({ success: true, items });
      }

      if (path === '/api/umbra-ui/pipelines' && method === 'GET') {
        const items = await listBundledUmbraUiWorkflows();
        const pipelines = buildUmbraUiPipelineRegistry(items);
        return json({
          success: true,
          autoPipelineId: UMBRA_UI_AUTO_PIPELINE_ID,
          pipelines,
          items,
        });
      }

      if (path === '/api/umbra-ui/pipelines/resolve' && method === 'GET') {
        try {
          const resolved = await resolveUmbraUiPipeline(
            url.searchParams.get('feature'),
            url.searchParams.get('modelFamily'),
            url.searchParams.get('modelSource'),
          );
          return json({ success: true, pipeline: resolved.pipeline, item: resolved.loaded.item });
        } catch (error: any) {
          return json({ success: false, error: String(error?.message || error || 'Failed to resolve the Umbra UI pipeline.') }, 400);
        }
      }

      if (path === '/api/umbra-ui/video-controls' && method === 'GET') {
        try {
          return json({ success: true, video: await getUmbraUiVideoControlsSession() });
        } catch (error: any) {
          return json({ success: false, error: error?.message || 'Failed to load Umbra UI video controls.' }, 500);
        }
      }

      if (path === '/api/umbra-ui/video-controls' && (method === 'PUT' || method === 'POST')) {
        try {
          const body = await readJsonObject(req);
          if (!body?.video || typeof body.video !== 'object' || Array.isArray(body.video)) {
            return json({ success: false, error: 'Expected a video controls object.' }, 400);
          }
          const video = await saveUmbraUiVideoControlsSession(body.video);
          return json({ success: true, video });
        } catch (error: any) {
          return json({ success: false, error: error?.message || 'Failed to save Umbra UI video controls.' }, 500);
        }
      }

      if (path === '/api/umbra-ui/video-jobs' && method === 'GET') {
        return json({
          success: true,
          jobs: await listUmbraUiVideoReviewJobs(url.searchParams.get('limit')),
        });
      }

      if (path === '/api/umbra-ui/video-jobs' && method === 'DELETE') {
        const id = url.searchParams.get('id');
        if (!id) return json({ success: false, error: 'Video job id is required.' }, 400);
        return json({ success: true, removed: await deleteUmbraUiVideoReviewJob(id) });
      }

      if (path === '/api/umbra-ui/video-jobs/clear' && method === 'POST') {
        return json({ success: true, removed: await clearUmbraUiVideoReviewJobs() });
      }

      if (path === '/api/umbra-ui/catalog' && method === 'GET') {
        return studioCatalog.list(url);
      }

      if (path === '/api/umbra-ui/catalog/info' && method === 'GET') {
        return studioCatalog.info(url);
      }

      if (path === '/api/umbra-ui/upscale' && method === 'POST') {
        return handleUmbraUiUpscaleSubmit(req, isHostRequest(req, url, server));
      }

      if (path === '/api/umbra-ui/media-tools/watermark' && method === 'POST') {
        server.timeout(req, 0);
        const hostRequest = isHostRequest(req, url, server);
        return handleUmbraUiWatermark(req, hostRequest, umbraUiMediaToolCancelOwner(req, hostRequest));
      }

      if (path === '/api/umbra-ui/media-tools/cancel' && method === 'POST') {
        return handleUmbraUiMediaToolCancel(req, umbraUiMediaToolCancelOwner(req, isHostRequest(req, url, server)));
      }

      if (path === '/api/umbra-ui/media-tools/censor' && method === 'POST') {
        return handleUmbraUiImageCensor(req, isHostRequest(req, url, server));
      }

      if (path === '/api/umbra-ui/censor-review/projects' || path.startsWith('/api/umbra-ui/censor-review/projects/')) {
        // CPU detection may legitimately exceed the normal HTTP idle timeout.
        if (method === 'POST' && /\/(detect|render)$/.test(path)) server.timeout(req, 0);
        const host = isHostRequest(req, url, server);
        return handleCensorReviewRoute(req, {
          service: censorReviewService,
          source: value => resolveUmbraUiMediaToolSourcePath(value, UMBRA_UI_MEDIA_TOOL_IMAGE_EXTENSIONS, host),
          overlay: resolveUmbraUiWatermarkAssetPath,
          tags: async source => Array.from((await galleryDb.getTagsForUids(await galleryDb.resolveUidsForPaths([source]))).values()).flat(),
          output: (source, folder, pinned) => resolveUmbraUiMediaToolOutputFolder(folder, host,
            host || isPathInsideAllowedRoots(source) ? source : '', 'Censored', pinned),
          links: outputPath => mediaToolFiles.links(outputPath, host, true),
          register: async (outputPath, censored, protectedMedia) => {
            const stat = await fs.stat(outputPath);
            await galleryDb.upsertFolderFiles(dirname(outputPath), [{
              path: outputPath, folderPath: dirname(outputPath), name: basename(outputPath), type: 'image',
              size: stat.size, createdMs: stat.birthtimeMs, modifiedMs: stat.mtimeMs,
            }], [censored ? 'censored' : 'uncensored', ...(protectedMedia ? ['umbra:manual-nsfw'] : [])]);
            recordGeneratedMediaOutputs([{ path: outputPath }]);
          },
        });
      }

      if (path === '/api/umbra-ui/media-tools/watermark-assets' && method === 'POST') {
        return handleUmbraUiWatermarkAssetUpload(req);
      }

      if (path === '/api/umbra-ui/media-tools/video-to-gif' && method === 'POST') {
        server.timeout(req, 0);
        const hostRequest = isHostRequest(req, url, server);
        return handleUmbraUiVideoToGif(req, hostRequest, umbraUiMediaToolCancelOwner(req, hostRequest));
      }

      if (path.startsWith('/api/umbra-ui/media-tools/file/') && method === 'GET') {
        if (!isHostRequest(req, url, server)) return new Response('Access denied', { status: 403 });
        return mediaToolFiles.serve(req, url);
      }

      if (path === '/api/umbra-ui/media-tools/browse-output-folder' && method === 'POST') {
        if (!isHostRequest(req, url, server)) {
          return json({ error: 'Native folder selection is only available from the host PC.' }, 403);
        }
        return handleNativeFolderBrowse(req, 'Select Extras Output Folder');
      }

      if (path === '/api/umbra-ui/media-tools/browse-source-files' && method === 'POST') {
        if (!isHostRequest(req, url, server)) {
          return json({ error: 'Native file selection is only available from the host PC.' }, 403);
        }
        return handleNativeMediaFileBrowse(req);
      }

      if (path === '/api/umbra-ui/upscale/browse-output-folder' && method === 'POST') {
        if (!isHostRequest(req, url, server)) {
          return json({ error: 'Native folder selection is only available from the host PC.' }, 403);
        }
        return handleNativeFolderBrowse(req, 'Select Upscale Output Folder');
      }

      if (path === '/api/umbra-ui/upscale/stage' && method === 'POST') {
        return handleUmbraUiUpscaleStage(req);
      }

      if (path === '/api/umbra-ui/upscale/stage/cleanup' && method === 'POST') {
        return handleUmbraUiUpscaleStageCleanup(req);
      }

      if (path === '/api/umbra-ui/inpaint' && method === 'POST') {
        return handleUmbraUiInpaintSubmit(req);
      }

      if (path === '/api/umbra-ui/inpaint/control-preprocess' && method === 'POST') {
        return handleUmbraUiControlPreprocess(req);
      }

      if (path === '/api/umbra-ui/inpaint/layer-upscale' && method === 'POST') {
        return handleUmbraUiLayerUpscale(req);
      }

      if (path === '/api/umbra-ui/inpaint/remove-background' && method === 'POST') {
        return handleUmbraUiBackgroundRemoval(req);
      }

      if (path === '/api/umbra-ui/canvas/background-removal/status' && method === 'GET') {
        return json(await canvasBackgroundRemoval.status());
      }

      if (path === '/api/umbra-ui/canvas/background-removal/cancel' && method === 'POST') {
        try {
          const body = await req.json() as { requestId?: string };
          return json({ success: true, ...await canvasBackgroundRemoval.cancel(String(body.requestId || '')) });
        } catch (error) {
          return json({ success: false, error: String((error as Error)?.message || error) }, 400);
        }
      }

      if (path === '/api/umbra-ui/canvas/remove-background' && method === 'POST') {
        return handleUmbraCanvasCpuBackgroundRemoval(req);
      }

      if (path === '/api/umbra-ui/canvas/save' && method === 'POST') {
        return handleUmbraUiCanvasSave(req);
      }

      if (path === '/api/umbra-ui/image/replace-source' && method === 'POST') {
        return handleUmbraUiReplaceImageSource(req);
      }

      if (path === '/api/umbra-ui/image/outputs' && method === 'GET') {
        const receipt = await umbraImageOutputReceipts.get(url.searchParams.get('requestId'), async outputPath => {
          const allowed = await resolveAllowedGalleryPath(outputPath, getGalleryTransferAllowedRoots());
          return allowed && (await fs.stat(allowed).catch(() => null))?.isFile() ? allowed : null;
        }, Math.max(0, Number(url.searchParams.get('after')) || 0));
        return receipt ? json({success:true,receipt}) : json({success:false,error:'No saved image outputs yet.'},404);
      }

      if (path === '/api/umbra-ui/image/completion-receipt' && method === 'GET') {
        const receipt = await umbraUiImg2ImgCompletionReceipts.get(
          url.searchParams.get('requestId'),
          async (outputPath) => {
            const allowedPath = await resolveAllowedGalleryPath(outputPath, getGalleryTransferAllowedRoots());
            if (!allowedPath) return null;
            const outputStat = await fs.stat(allowedPath).catch(() => null);
            return outputStat?.isFile() ? allowedPath : null;
          },
        );
        return receipt
          ? json({ success: true, receipt })
          : json({ success: false, error: 'IMG2IMG completion receipt not found.' }, 404);
      }

      const projectRoute = resolveProjectRoute(path, method, url);
      if (projectRoute) return handleProjectRequest(req, projectRoute);

      if (path === '/api/video/projects' || path.startsWith('/api/video/projects/')) {
        return videoStudioProjectService.handle(req);
      }
      if (path.startsWith('/api/manga/')) return (await mangaStudioFiles.handle(req))!;

      if (path === '/api/umbra-ui/queue/control' && method === 'POST') {
        return handleUmbraQueueJobControl(req);
      }

      if (path.startsWith('/api/umbra-ui/upscale/jobs/') && path.endsWith('/cancel') && method === 'POST') {
        const jobId = decodeURIComponent(path.slice('/api/umbra-ui/upscale/jobs/'.length, -'/cancel'.length));
        const job = umbraUiUpscaleService.cancel(jobId);
        return job ? json({ success: true, job }) : json({ error: 'Upscale job not found.' }, 404);
      }

      if (path === '/api/umbra-ui/inpaint/jobs' && method === 'GET') {
        return json({ success: true, jobs: umbraUiInpaintService.listJobs() });
      }

      if (path.startsWith('/api/umbra-ui/inpaint/jobs/') && method === 'GET') {
        return handleUmbraUiInpaintJob(path);
      }

      if (path.startsWith('/api/umbra-ui/inpaint/jobs/') && path.endsWith('/cancel') && method === 'POST') {
        return handleUmbraUiInpaintJobCancel(path);
      }

      if (path.startsWith('/api/umbra-ui/inpaint/jobs/') && path.endsWith('/skip') && method === 'POST') {
        const jobId = decodeURIComponent(path.slice('/api/umbra-ui/inpaint/jobs/'.length, -'/skip'.length));
        const data = await req.json().catch(() => ({})) as any;
        try {
          const job = await umbraUiInpaintService.skip(jobId, String(data?.promptId || ''));
          return job ? json({ success: true, job }) : json({ error: 'Inpaint job not found.' }, 404);
        } catch (error: any) { return json({ error: String(error?.message || error) }, 409); }
      }

      if (path === '/api/umbra-ui/upscale/jobs' && method === 'GET') {
        return json({ success: true, jobs: umbraUiUpscaleService.listJobs() });
      }

      if (path.startsWith('/api/umbra-ui/upscale/jobs/') && method === 'GET') {
        return handleUmbraUiUpscaleJob(path);
      }

      if (path === '/api/powerprompter/api-workflows/open' && method === 'GET') {
        const workflowId = url.searchParams.get('id') || url.searchParams.get('workflowId') || '';
        let loaded: LoadedPPApiWorkflow | null = null;
        try {
          if (parsePPApiWorkflowId(workflowId) === UMBRA_UI_AUTO_PIPELINE_ID) {
            const resolved = await resolveUmbraUiPipeline(
              url.searchParams.get('feature') || 'txt2img',
              url.searchParams.get('modelFamily'),
              url.searchParams.get('modelSource') || 'checkpoint',
            );
            loaded = resolved.loaded;
          } else {
            loaded = await loadPPApiWorkflowById(workflowId);
          }
        } catch (error: any) {
          return json({ success: false, error: String(error?.message || error || 'Failed to resolve the API workflow.') }, 400);
        }
        if (!loaded) {
          return json({ success: false, error: 'API workflow was not found.' }, 404);
        }
        return json({
          success: true,
          item: loaded.item,
          document: loaded.document,
        });
      }

      if (path === '/api/powerprompter/api-workflows/import' && method === 'POST') {
        try {
          const formData = await req.formData();
          const file = formData.get('file');
          if (!(file instanceof File)) {
            return json({ success: false, error: 'Missing workflow file upload.' }, 400);
          }

          const rawName = String(file.name || 'api-workflow').trim();
          const baseName = sanitizePPApiWorkflowBaseName(rawName);
          const rawText = await file.text();
          let parsed: unknown = null;
          try {
            parsed = JSON.parse(rawText);
          } catch {
            return json({ success: false, error: 'Invalid JSON file.' }, 400);
          }

          const objectInfo = await getPPComfyObjectInfoForValidation();
          const validation = await validatePPApiWorkflowDocument(
            parsed,
            objectInfo ? new Set(Object.keys(objectInfo)) : null,
          );
          if (!validation.ok) {
            return json({
              success: false,
              error: `Workflow is not compatible.${validation.missing.length > 0 ? ` Missing: ${validation.missing.join(', ')}` : ''}`,
            }, 400);
          }

          await ensurePPApiWorkflowDir();
          const finalFileName = await importWorkflowFile(PP_API_WORKFLOWS_DIR, baseName, parsed);

          const loaded = await loadPPApiWorkflowById(finalFileName);
          if (!loaded) {
            return json({ success: false, error: 'Imported workflow could not be loaded.' }, 500);
          }

          return json({
            success: true,
            item: loaded.item,
          });
        } catch (error: any) {
          return json({ success: false, error: error?.message || 'Failed to import API workflow.' }, 500);
        }
      }

      if (path === '/api/powerprompter/settings' && method === 'GET') {
        try { return json(await loadPPSettings()); }
        catch (error: any) { return json({ error: error.message }, error instanceof CoreError ? error.status : 500); }
      }

      if (path === '/api/powerprompter/settings' && (method === 'POST' || method === 'PATCH')) {
        const body = await req.json();
        const patch = method === 'PATCH';
        const changes = patch ? (body as { changes?: unknown })?.changes : body;
        if (patch && (!changes || typeof changes !== 'object' || Array.isArray(changes)
          || ('colors' in changes && (!changes.colors || typeof changes.colors !== 'object' || Array.isArray(changes.colors)))
          || ('autocomplete' in changes && (!changes.autocomplete || typeof changes.autocomplete !== 'object' || Array.isArray(changes.autocomplete))))) {
          return json({ success: false, error: 'Invalid Power Prompter settings patch' }, 400);
        }
        if (!changes || typeof changes !== 'object' || Array.isArray(changes)) {
          return json({ success: false, error: 'Invalid Power Prompter settings' }, 400);
        }
        try {
          const committed = await savePPSettingsWithBundle(changes, patch);
          return json({ success: true, settings: committed });
        } catch (error: any) {
          return json({ success: false, error: error.message }, error instanceof CoreError ? error.status : 500);
        }
      }

      if (path === '/api/powerprompter/resolution-plan' && method === 'POST') {
        try {
          const request = parseResolutionRequest(await readJsonObject(req, false, 4096));
          if (!request) return json({ error: 'Invalid resolution planner request.' }, 400);
          return json(await blood.resolutionPlan(request));
        } catch (error) {
          if (error instanceof RequestBodyTooLargeError) return json({ error: error.message }, 413);
          return error instanceof CoreError
            ? json({ error: error.message }, error.status)
            : json({ error: 'Unable to plan the resolution split.' }, 500);
        }
      }

      if (path === '/api/powerprompter/queue-prompts/build' && method === 'POST') {
        const startedAt = Date.now();
        try {
          const body = await req.json().catch(() => ({})) as {
            file?: unknown;
            document?: unknown;
            mode?: unknown;
            options?: unknown;
          };
          const rawFile = String(body?.file || '').trim().replace(/\\/g, '/');
          const rawMode = String(body?.mode || '').trim();
          const mode: PowerPrompterQueueMode = rawMode === 'prompt' || rawMode === 'variants' ? rawMode : 'selected';

          let document: PowerPrompterCardDocument | null = null;
          if (body?.document && typeof body.document === 'object') {
            const documentFile = String((body.document as any)?.file || rawFile || '').trim().replace(/\\/g, '/') || null;
            document = await normalizePPCardDocument(body.document, documentFile);
          } else if (rawFile) {
            const loaded = await loadPPCardDocumentForFile(rawFile);
            document = loaded.document;
          } else {
            const session = await ensurePowerPrompterDocumentSession(null);
            document = session.document;
          }

          if (!document) {
            return json({ success: false, error: 'No Power Prompter document is open.' }, 400);
          }

          const options = body?.options && typeof body.options === 'object' && !Array.isArray(body.options)
            ? body.options as Record<string, unknown>
            : {};
          const result = await buildQueuePromptsNative(document, mode, options, req.signal);
          return promptBuildResponse(result, Date.now() - startedAt, getCorsHeaders());
        } catch (error: any) {
          return json({
            success: false,
            error: error?.message || 'Failed to build queue prompts.',
            durationMs: Date.now() - startedAt,
          }, 400);
        }
      }

      if (path === '/api/powerprompter/queue-state' && method === 'GET') {
        return json({
          success: false,
          snapshot: null,
          error: 'Power Prompter queue-state snapshots have been removed. Use /api/powerprompter/backend-queue-debug for live backend queue state.',
          revision: ppQueueStateRevision,
        }, 410);
      }

      if (path === '/api/powerprompter/backend-queue-debug' && method === 'GET') {
        return json({
          success: true,
          queuedWork: backendPowerPrompterQueuedWork.map((entry, index) => ({
            index,
            requestId: entry.requestId,
            promptCount: entry.prompts.length,
            apiWorkflowId: entry.loaded.item.id,
            apiWorkflowName: entry.loaded.item.name,
            policyHold: getQueuedVideoPolicyHold(entry),
          })),
          activeTasks: Array.from(backendPowerPrompterQueueTasks.entries()).map(([requestId, task]) => ({
            requestId,
            promptCount: task.prompts.length,
            activePromptIndex: task.activePromptIndex,
            canceled: task.canceled,
            stopAfterCurrent: task.stopAfterCurrent,
          })),
          controller: {
            version: powerPrompterQueueControllerState.version,
            activeRequestId: powerPrompterQueueControllerState.activeRequestId,
            activePromptIndex: powerPrompterQueueControllerState.activePromptIndex,
            paused: powerPrompterQueueControllerState.paused,
            requests: powerPrompterQueueControllerState.requests.map((request) => ({
              requestId: request.requestId,
              status: request.status,
              total: request.total,
              completed: request.completed,
              failed: request.failed,
              canceled: request.canceled,
              activeIndex: request.activeIndex,
              prompts: request.prompts.map((prompt) => ({
                promptIndex: prompt.promptIndex,
                status: prompt.status,
                setId: prompt.setId,
                promptId: prompt.promptId,
              })),
            })),
          },
          updatedAt: Date.now(),
        });
      }

      if (path === '/api/powerprompter/queue-state' && method === 'POST') {
        await savedQueueStore.clearState();
        return json({
          success: false,
          snapshot: null,
          error: 'Power Prompter queue-state snapshots have been removed.',
          revision: ppQueueStateRevision,
        }, 410);
      }

      if (path === '/api/powerprompter/queue-state' && method === 'DELETE') {
        await savedQueueStore.clearState();
        return json({
          success: true,
          snapshot: null,
          deleted: true,
          revision: ppQueueStateRevision,
        });
      }

      if (path === '/api/powerprompter/queue/emergency-cancel' && method === 'POST') {
        try {
          const result = await cancelBackendPowerPrompterQueueForEmergency();
          if (result.remainingRequestIds.length > 0) {
            return json({ success: false, error: 'Some backend Power Prompter jobs could not be canceled.', ...result }, 409);
          }
          return json({ success: true, ...result });
        } catch (error: any) {
          return json({ success: false, error: String(error?.message || error || 'Failed to cancel backend Power Prompter queue.') }, 409);
        }
      }

      if (path === '/api/powerprompter/queue/mutate' && method === 'POST') {
        try {
          const body = await req.json().catch(() => ({})) as {
            op?: unknown;
            promptRemovals?: Array<{ requestId?: unknown; promptIndices?: unknown }>;
            requestId?: unknown;
            replacement?: unknown;
            group?: unknown;
          };
          const op = String(body?.op || '').trim();
          if (op === 'replace_group') {
            const requestId = String(body?.requestId || '').trim();
            if (!requestId) {
              return json({ success: false, error: 'Queue group request id is required.' }, 400);
            }
            const runtimeUpdate = await replacePersistedPPQueueGroup(requestId, body?.replacement, null);
            if (runtimeUpdate.runtimeUpdated) {
              refreshBackendPowerPrompterQueuedWorkFromController(requestId);
              return json({
                success: true,
                snapshot: null,
                requestId,
                replacementRequestId: requestId,
                promptCount: runtimeUpdate.promptCount,
                runtimeUpdated: true,
                lockedPromptCount: runtimeUpdate.lockedPromptCount,
                request: runtimeUpdate.request
                  ? {
                      ...runtimeUpdate.request,
                      prompts: runtimeUpdate.request.prompts.map((prompt) => ({ ...prompt })),
                    }
                  : null,
                revision: ppQueueStateRevision,
              });
            }
            return json({
              success: false,
              error: 'This queue group is no longer available in the backend queue. Reopen the queue editor from the current Queue Manager state.',
              staleQueueEditor: true,
              revision: ppQueueStateRevision,
            }, 409);
          }
          if (op === 'add_group') {
            const requestId = String(body?.requestId || '').trim();
            if (!requestId) {
              return json({ success: false, error: 'Source queue group request id is required.' }, 400);
            }
            const added = await addPowerPrompterQueueControllerGroup(requestId, body?.group, null);
            return json({
              success: true,
              snapshot: null,
              sourceRequestId: requestId,
              requestId: added.request.requestId,
              promptCount: added.promptCount,
              runtimeUpdated: true,
              request: added.request,
              sourceCleanup: added.sourceCleanup,
              revision: ppQueueStateRevision,
            });
          }
          if (op !== 'remove_prompts') {
            return json({ success: false, error: 'Unsupported queue mutation.' }, 400);
          }
          const promptRemovals = normalizeBackendPromptRemovalEntries(body);
          if (promptRemovals.length <= 0) {
            return json({ success: false, error: 'No queue prompts were selected.' }, 400);
          }
          const runtimeResult = await applyNormalizedPromptRemovals(promptRemovals, null);
          if (runtimeResult.error) {
            return json({
              success: false,
              error: runtimeResult.error,
              partial: runtimeResult.partial === true,
              failedRequestId: runtimeResult.failedRequestId,
              applied: runtimeResult.affectedRequestIds.length > 0,
              removedRequestIds: runtimeResult.removedRequestIds,
              promptRemovals: runtimeResult.promptRemovals,
              revision: ppQueueStateRevision,
            }, 409);
          }
          if (runtimeResult.affectedRequestIds.length > 0 || runtimeResult.removedRequestIds.length > 0) {
            return json({
              success: true,
              snapshot: null,
              removedRequestIds: runtimeResult.removedRequestIds,
              promptRemovals: runtimeResult.promptRemovals,
              runtimeUpdated: true,
              revision: ppQueueStateRevision,
            });
          }
          return json({
            success: false,
            error: 'No matching backend queue prompts were available to remove.',
            removedRequestIds: [],
            promptRemovals: [],
            revision: ppQueueStateRevision,
          }, 409);
        } catch (error: any) {
          return json({ success: false, error: error?.message || 'Failed to mutate queue.' }, 400);
        }
      }

      if (path === '/api/powerprompter/queues' && method === 'GET') {
        const id = url.searchParams.get('id') || '';
        if (id) {
          const document = await loadPPSavedQueue(id);
          if (!document) return json({ success: false, error: 'Saved queue not found.' }, 404);
          return json({ success: true, item: document });
        }
        return json({ success: true, items: await listPPSavedQueues() });
      }

      if (path === '/api/powerprompter/queues' && method === 'POST') {
        try {
          const body = await req.json() as { name?: unknown };
          if (!String(body.name || '').trim()) return json({ success: false, error: 'Queue name is required.' }, 400);
          const document = await savePPSavedQueue(body.name, await capturePausedPowerPrompterQueue());
          if (!document) return json({ success: false, error: 'No remaining Power Prompter prompts to save.' }, 409);
          const { snapshot, ...summary } = document;
          return json({ success: true, item: { ...summary, promptCount: snapshot.prompts.length, file: snapshot.file, mode: snapshot.mode, activeSetId: snapshot.activeSetId } });
        } catch (error: any) {
          return json({ success: false, error: error?.message || 'Failed to save the paused queue.' }, error instanceof CoreError ? error.status : 409);
        }
      }

      if (path === '/api/powerprompter/queues/restore' && method === 'POST') {
        try {
          const body = await req.json() as { id?: unknown };
          return json({ success: true, item: await restoreSavedPowerPrompterQueue(body.id) });
        } catch (error: any) {
          return json({ success: false, error: error?.message || 'Failed to load saved queue.' }, error instanceof CoreError ? error.status : 409);
        }
      }

      if (path === '/api/powerprompter/queues' && method === 'DELETE') {
        const id = url.searchParams.get('id') || '';
        if (!id) return json({ success: false, error: 'id is required' }, 400);
        const deleted = await savedQueueStore.delete(await normalizePPSavedQueueId(id));
        return json({ success: true, deleted });
      }

      if (path === '/api/powerprompter/queue-history' && method === 'GET') {
        const id = url.searchParams.get('id') || '';
        if (id) {
          const document = await loadPPQueueHistory(id);
          if (!document) return json({ success: false, error: 'Queue history item not found.' }, 404);
          return json({ success: true, item: document });
        }
        return json({ success: true, items: await listPPQueueHistory() });
      }

      if (path === '/api/powerprompter/queue-history' && method === 'POST') {
        const body = await req.json() as { name?: unknown; snapshot?: unknown; status?: unknown; previewImages?: unknown };
        const document = await savePPQueueHistory(body?.name, body?.snapshot, body?.status, body?.previewImages);
        if (!document) {
          return json({ success: false, error: 'Queue history snapshot did not contain any prompts.' }, 400);
        }
        return json({ success: true, item: url.searchParams.get('summary') === '1' ? await publicQueueHistory(document) : await loadPPQueueHistory(document.id) });
      }

      if (path === '/api/powerprompter/queue-history' && method === 'PATCH') {
        const id = url.searchParams.get('id') || '';
        if (!id) return json({ success: false, error: 'id is required' }, 400);
        const body = await req.json().catch(() => ({}));
        const document = await updatePPQueueHistory(id, body);
        if (!document) return json({ success: false, error: 'Queue history item not found.' }, 404);
        return json({ success: true, item: url.searchParams.get('summary') === '1' ? await publicQueueHistory(document) : await loadPPQueueHistory(document.id) });
      }

      if (path === '/api/powerprompter/queue-history' && method === 'DELETE') {
        const id = url.searchParams.get('id') || '';
        if (!id) return json({ success: false, error: 'id is required' }, 400);
        try {
          const deleted = await deletePPQueueHistory(id);
          return json({ success: true, deleted });
        } catch (error: any) {
          return json({ success: false, error: String(error?.message || error) }, 409);
        }
      }

      if (path === '/api/powerprompter/diagnostics-log' && method === 'POST') {
        if (!isBackendDiagnosticLoggingEnabled()) return json({ success: true, skipped: true });
        const body = await req.json().catch(() => ({})) as {
          event?: unknown;
          seq?: unknown;
          at?: unknown;
          detail?: unknown;
          snapshot?: unknown;
        };
        const eventName = String(body?.event || 'powerprompter:diagnostic').trim().slice(0, 160);
        appendPowerPrompterDiagnosticsLog(eventName || 'powerprompter:diagnostic', {
          seq: Math.max(0, Math.floor(Number(body?.seq) || 0)),
          clientAt: String(body?.at || '').trim(),
          detail: body?.detail && typeof body.detail === 'object' ? body.detail as Record<string, unknown> : {},
          snapshot: body?.snapshot && typeof body.snapshot === 'object' ? body.snapshot as Record<string, unknown> : {},
          userAgent: req.headers.get('user-agent') || '',
        });
        return json({ success: true });
      }

      if (path === '/api/powerprompter/selections' && method === 'GET') {
        return ppListResponse('selection', url.searchParams.get('file') || '');
      }

      if (path === '/api/powerprompter/selections' && method === 'POST') {
        const body = await req.json() as { file?: string; activeIndices?: unknown };
        return ppListResponse('select', String(body?.file || ''), body?.activeIndices);
      }

      if (path === '/api/powerprompter/cards' && method === 'GET') {
        const file = String(url.searchParams.get('file') || '').trim();
        if (!file) return json({ error: 'file is required' }, 400);

        try {
          const loaded = await readPowerPrompterCardForEditor(file);
          return json({
            success: true,
            document: loaded.document,
            fromSidecar: loaded.fromSidecar,
            healed: loaded.healed,
            sessionRevision: loaded.sessionRevision,
            storageRevision: loaded.storageRevision,
            composedPrompt: composePowerPrompterDocumentPrompt(loaded.document),
          });
        } catch (error: any) {
          return json({ success: false, error: error?.message || 'Failed to load card document' }, error instanceof PowerPrompterSessionConflictError ? 409 : 400);
        }
      }

      if (path === '/api/powerprompter/session' && method === 'GET') {
        try {
          const file = String(url.searchParams.get('file') || '').trim();
          const session = await ensurePowerPrompterDocumentSession(file || null);
          return json({ success: true, ...powerPrompterDocumentMessage(file ? 'document_requested' : 'session_requested', session) });
        } catch (error: any) {
          return json({ success: false, error: error?.message || 'Failed to load Power Prompter session' }, error instanceof PowerPrompterSessionConflictError ? 409 : 400);
        }
      }

      if (path === '/api/powerprompter/session/open' && method === 'POST') {
        try {
          const body = await req.json() as { file?: string; clientId?: string };
          const file = String(body?.file || '').trim();
          if (!file) return json({ success: false, error: 'file is required' }, 400);
          const session = await openPowerPrompterDocumentSession(file, {
            sourceClientId: String(body?.clientId || '').trim(),
            reason: 'document_opened',
          });
          return json({ success: true, ...powerPrompterDocumentMessage('document_opened', session) });
        } catch (error: any) {
          return json({ success: false, error: error?.message || 'Failed to open Power Prompter session' }, error instanceof PowerPrompterSessionConflictError ? 409 : 400);
        }
      }

      if (path === '/api/powerprompter/session' && method === 'PATCH') {
        try {
          const body = await req.json() as {
            file?: string;
            document?: unknown;
            save?: boolean;
            expectedRevision?: unknown;
            intent?: string;
            clientId?: string;
            forceOverwrite?: boolean;
          };
          const file = String(body?.file || '').trim();
          if (!file) return json({ success: false, error: 'file is required' }, 400);
          const session = await updatePowerPrompterDocumentSession(file, body?.document, {
            save: body?.save === true,
            expectedRevision: body?.expectedRevision,
            intent: String(body?.intent || (body?.save === true ? 'session-autosave' : 'session-update')).trim(),
            sourceClientId: String(body?.clientId || '').trim(),
            forceOverwrite: body?.forceOverwrite === true,
            reason: body?.save === true ? 'document_saved' : 'document_updated',
          });
          return json({ success: true, ...powerPrompterDocumentMessage(body?.save === true ? 'document_saved' : 'document_updated', session) });
        } catch (error: any) {
          return json({ success: false, error: error?.message || 'Failed to update Power Prompter session' }, error instanceof PowerPrompterSessionConflictError ? 409 : 400);
        }
      }

      if (path === '/api/powerprompter/session' && method === 'DELETE') {
        try {
          const clientId = String(url.searchParams.get('clientId') || '').trim();
          const expectedFile = String(url.searchParams.get('file') || '').trim();
          const expectedRevisionParam = url.searchParams.get('expectedRevision');
          const expectedRevision = expectedRevisionParam === null ? undefined : Number(expectedRevisionParam);
          const session = await clearPowerPrompterDocumentSession({ expectedFile, expectedRevision, sourceClientId: clientId, reason: 'document_cleared' });
          return json({ success: true, ...powerPrompterDocumentMessage('document_cleared', session) });
        } catch (error: any) {
          return json({ success: false, error: error?.message || 'Failed to clear Power Prompter session' }, error instanceof PowerPrompterSessionConflictError ? 409 : 400);
        }
      }

      if (path === '/api/powerprompter/cards' && method === 'POST') {
        const body = await req.json() as { file?: string; document?: unknown; forceOverwrite?: boolean; intent?: string; expectedRevision?: unknown; expectedStorageRevision?: unknown; clientId?: string };
        const file = String(body?.file || '').trim();
        if (!file) return json({ error: 'file is required' }, 400);
        const intent = String(body?.intent || '').trim();
        const allowedIntents = new Set(['editor-save', 'editor-autosave', 'create-card', 'sidebar-card-operation']);
        if (!allowedIntents.has(intent)) {
          return json({
            success: false,
            error: 'Card document saves require an explicit editor/sidebar intent.',
          }, 400);
        }

        try {
          const result = await savePowerPrompterCardFromEditor(file, body?.document, {
            intent,
            expectedRevision: body?.expectedRevision ?? null,
            expectedStorageRevision: body?.expectedStorageRevision,
            forceOverwrite: body?.forceOverwrite === true,
            sourceClientId: String(body?.clientId || '').trim(),
          });
          return json({
            success: true,
            document: result.document,
            sessionRevision: result.sessionRevision,
            composedPrompt: composePowerPrompterDocumentPrompt(result.document),
          });
        } catch (error: any) {
          return json({ success: false, error: error?.message || 'Failed to save card document' }, error instanceof PowerPrompterSessionConflictError ? 409 : 400);
        }
      }

      if (path === '/api/powerprompter/csv/list' && method === 'GET') {
        const [tags, characters] = await Promise.all([
          listPowerPrompterCsvFiles(PP_CSV_TAGS_DIR),
          listPowerPrompterCsvFiles(PP_CSV_CHARS_DIR),
        ]);
        return json({ tags, characters });
      }

      if (path === '/api/powerprompter/wildcards' && method === 'GET') {
        return json({ wildcards: await listPowerPrompterWildcards() });
      }

      if (path === '/api/powerprompter/wildcards' && (method === 'PUT' || method === 'DELETE') ||
          method === 'DELETE' && path.startsWith('/api/powerprompter/wildcards/')) {
        try {
          let edit = {};
          if (method === 'PUT') {
            edit = await ppWildcardFiles.put(await readJsonObject(req, false, 16 * 1024 * 1024) ?? {});
          } else if (path === '/api/powerprompter/wildcards') {
            await ppWildcardFiles.erase(url.searchParams.get('path') ?? '');
          } else {
            await ppWildcardFiles.erase(decodeURIComponent(path.slice('/api/powerprompter/wildcards/'.length)), true);
          }
          return json({ success: true, ...edit, wildcards: await listPowerPrompterWildcards() });
        } catch (error) {
          if (error instanceof RequestBodyTooLargeError) return json({ success: false, error: error.message }, 413);
          if (error instanceof CoreError) return json({ success: false, error: error.message }, error.status);
          throw error;
        }
      }

      if (path === '/api/powerprompter/index' && method === 'POST') {
        await indexPowerPrompterCSVs();
        return json({ success: true, count: ppCatalog.index.length });
      }

      // Favorites endpoints
      if (path === '/api/powerprompter/favorites' && method === 'GET') {
        return ppListResponse('favorites');
      }

      if (path === '/api/powerprompter/favorites' && method === 'POST') {
        const body = await req.json() as PPFavorite;
        return ppListResponse('add', undefined, {
          tag: body?.tag, category: body?.category, extra: body?.extra, type: body?.type, addedAt: Date.now(),
        });
      }

      if (path === '/api/powerprompter/favorites' && method === 'DELETE') {
        const body = await req.json() as { tag: string; type: string };
        return ppListResponse('remove', undefined, { tag: body?.tag, type: body?.type });
      }

      // ============================================
      // METADATA API
      // ============================================
      if (path === '/api/metadata/scan' && method === 'POST') {
        try {
          const body = await req.json() as { path: string };
          if (!body.path) return json({ error: 'Path required' }, 400);

          let fullPath = isAbsolute(body.path) ? body.path : join(USER_DIR, body.path);
          let stats = await fs.stat(fullPath).catch(() => null);
          if (!stats && !isAbsolute(body.path)) {
            fullPath = join(ROOT_DIR, body.path);
            stats = await fs.stat(fullPath).catch(() => null);
          }
          if (!stats) return json({ error: 'File not found', path: fullPath }, 404);
          if (!stats.isFile()) return json({ error: 'Not a file' }, 400);

          const metadata = await MetadataParser.parse(fullPath);
          const mediaType = canReadGalleryMetadata(fullPath, 'video') ? 'video' : 'image';
          return json({ type: mediaType, name: body.path.split('/').pop(), size: stats.size, ...metadata });
        } catch (error: any) {
          return json({ error: error.message }, 500);
        }
      }

      if (path === '/api/metadata/scan-upload' && method === 'POST') {
        let cleanupPath: string | null = null;
        try {
          const form = await req.formData();
          const uploaded = form.get('file') || form.get('image');
          if (!(uploaded instanceof Blob)) {
            return json({ error: 'Image file required' }, 400);
          }

          const uploadName = String((uploaded as any)?.name || 'upload.png').trim() || 'upload.png';
          const uploadExt = extname(uploadName).toLowerCase();
          const allowedExts = new Set(['.png', '.jpg', '.jpeg', '.webp', '.bmp', '.gif', '.mp4', '.webm', '.mov', '.avi', '.mkv', '.m4v', '.flv', '.wmv']);
          const safeExt = allowedExts.has(uploadExt) ? uploadExt : '.png';
          const tempDir = join(os.tmpdir(), 'umbra-metadata-scan');
          await fs.mkdir(tempDir, { recursive: true });
          cleanupPath = join(tempDir, `${Date.now()}-${crypto.randomUUID()}${safeExt}`);
          const fileBuffer = Buffer.from(await uploaded.arrayBuffer());
          await fs.writeFile(cleanupPath, fileBuffer);

          const metadata = await MetadataParser.parse(cleanupPath);
          const mediaType = ['.mp4', '.webm', '.mov', '.avi', '.mkv', '.m4v', '.flv', '.wmv'].includes(safeExt)
            ? 'video'
            : 'image';
          return json({
            type: mediaType,
            name: uploadName,
            size: fileBuffer.length,
            ...metadata,
          });
        } catch (error: any) {
          return json({ error: String(error?.message || 'Failed to parse uploaded metadata') }, 500);
        } finally {
          if (cleanupPath) {
            await fs.unlink(cleanupPath).catch(() => null);
          }
        }
      }

      if (path === '/api/metadata/caption-image' && method === 'POST') {
        return handleMetadataCaption(req, 'natural');
      }

      if (path === '/api/metadata/tag-waifu' && method === 'POST') {
        return handleMetadataCaption(req, 'tag');
      }

      // ============================================
      // DEBUG/LOGS API
      // ============================================
      if (path === '/api/debug/log') return logRoutes.handleConsoleLogs(req, url, routeContext);

      // ============================================
      // SYSTEM API
      // ============================================
      if (path === '/api/system/stats' && method === 'GET') {
        try {
          const stats = await refreshSystemStats();
          return json(stats);
        } catch (error: any) {
          return json({ error: error.message }, 500);
        }
      }

      // ============================================
      // Retain the two legacy registry responses for older clients.
      // Gallery listings and searches use the authorized filesystem routes.
      // ============================================
      if (path === '/api/images' && method === 'GET') {
        const limit = Number(url.searchParams.get('limit') || '100');
        const offset = Number(url.searchParams.get('offset') || '0');
        return json({ images: [], total: 0, limit, offset });
      }

      if (path === '/api/search' && method === 'GET') {
        const q = url.searchParams.get('q');
        if (!q) return json({ error: 'Search query required' }, 400);
        return json({ results: [], total: 0, query: q });
      }

      // ============================================
      // STATIC FILES & SPA FALLBACK
      // ============================================
      if (path.startsWith('/assets/')) {
        return await serveStaticFile(PUBLIC_DIR, path, 'asset', GALLERY_STATIC_MIME_TYPES, req.headers.get('accept-encoding') || '');
      }

      // Serve dataset images
      if (path.startsWith('/api/files/datasets/')) {
        const encodedRelativePath = path.replace('/api/files/datasets/', '');
        const decodedRelativePath = decodeURIComponent(encodedRelativePath);
        const safeRelativePath = sanitizeDatasetRelativePath(decodedRelativePath);
        if (!safeRelativePath) {
          return json({ error: 'Invalid dataset file path' }, 400);
        }
        const filePath = await resolveDatasetPathSafe(...safeRelativePath.split('/'));
        if (!filePath) {
          return json({ error: 'Access denied' }, 403);
        }

        if ((await fs.stat(filePath).catch(() => null))?.isFile()) {
          const ext = filePath.split('.').pop()?.toLowerCase() || '';
          const mimeTypes: Record<string, string> = {
            'jpg': 'image/jpeg',
            'jpeg': 'image/jpeg',
            'png': 'image/png',
            'webp': 'image/webp',
            'bmp': 'image/bmp',
            'gif': 'image/gif',
            'mp4': 'video/mp4',
            'webm': 'video/webm',
            'mov': 'video/quicktime',
            'avi': 'video/x-msvideo',
            'mkv': 'video/x-matroska'
          };
          const contentType = mimeTypes[ext] || 'application/octet-stream';
          return new Response(Bun.file(filePath), {
            headers: { 'Content-Type': contentType, 'Cache-Control': 'public, max-age=3600' }
          });
        }
        return new Response('Not found', { status: 404 });
      }

      if (path === '/gallery' || path.startsWith('/gallery/')) {
        return await serveStaticFile(GALLERY_PUBLIC_DIR, path.slice('/gallery'.length), 'gallery', GALLERY_STATIC_MIME_TYPES);
      }
      if (path.startsWith('/api/')) return json({ error: 'Not found' }, 404);
      return await serveStaticFile(PUBLIC_DIR, '', 'index', GALLERY_STATIC_MIME_TYPES);
      } catch (error: any) {
        if (error instanceof RequestBodyTooLargeError) return json({ error: error.message }, 413);
        if (error instanceof CoreError && path.startsWith('/api/powerprompter/wildcards')) {
          return json({ success: false, error: error.message }, error.status);
        }
        console.error('[Server] Unhandled error in fetch handler:', error);
        return json({ error: 'Internal server error', message: error.message }, 500);
      }
      });
      responseStatus = response?.status ?? 101;
      return response;
    } finally {
      finishSave?.();
      appendBackendRouteTimingLog(method, path, responseStatus, Date.now() - requestStartedAt);
    }
  })),

  websocket: {
    perMessageDeflate: {
      compress: 'shared',
      decompress: 'shared',
    },
    open(ws) {
      if (ws.data.remoteClient) {
        remoteWebSockets.add(ws);
        revalidateRemoteWebSockets();
        if (ws.readyState !== 1) return;
      }
      const endpoint = (ws.data as any)?.endpoint || '/ws/unknown';
      if (endpoint === '/comfy/ws') {
        const targetUrl = String((ws.data as any)?.targetUrl || getComfyProxyWsUrl());
        void (async () => {
          try {
            if (!(await isComfyWsTargetReachable(targetUrl))) {
              logComfyProxyWsError(new Error('ComfyUI websocket target is not ready yet.'), targetUrl);
              try { ws.close(); } catch {}
              return;
            }
            if (ws.readyState !== 1) return;
            if (officialComfySession) await officialComfySession.target(new URL(targetUrl).origin.replace(/^ws:/, 'http:'));
            if (ws.readyState !== 1) return;
            const upstream = new WebSocket(targetUrl, { headers: { 'x-forwarded-for': '0.0.0.0' } });
            attachProxySocket(ws, upstream, recordRemoteTransport);
            upstream.onerror = (error) => {
              logComfyProxyWsError(error, targetUrl);
              try { ws.close(); } catch {}
            };
          } catch (error) {
            logComfyProxyWsError(error, targetUrl);
            try { ws.close(); } catch {}
          }
        })();
        return;
      }
      if (endpoint === '/local-server-proxy/ws') {
        const targetUrl = String((ws.data as any)?.targetUrl || '');
        const proxyCookieHeader = String((ws.data as any)?.proxyCookieHeader || '');
        const proxyWsProtocol = String((ws.data as any)?.proxyWsProtocol || '');
        try {
          if (!targetUrl) {
            ws.close();
            return;
          }
          const upstreamHeaders: Record<string, string> = { 'x-forwarded-for': '0.0.0.0' };
          if (proxyCookieHeader) upstreamHeaders.cookie = proxyCookieHeader;
          const upstream = new WebSocket(targetUrl, proxyWsProtocol
            ? { headers: upstreamHeaders, protocols: [proxyWsProtocol] }
            : { headers: upstreamHeaders });
          attachProxySocket(ws, upstream, recordRemoteTransport);
          upstream.onerror = (error) => {
            console.warn(`[LocalServerProxy] Upstream websocket unavailable at ${targetUrl}:`, error);
            try { ws.close(); } catch {}
          };
        } catch (error) {
          console.warn(`[LocalServerProxy] Failed to open websocket at ${targetUrl}:`, error);
          try { ws.close(); } catch {}
        }
        return;
      }
      handleWsConnection(ws, endpoint);
    },
    close(ws) {
      remoteWebSockets.delete(ws);
      prompterQueueUploads.discard(ws);
      clearPowerPrompterBatchOutcomesForSocket(ws);
      const endpoint = (ws.data as any)?.endpoint || '/ws/unknown';
      if (endpoint === '/comfy/ws' || endpoint === '/local-server-proxy/ws') {
        try { ws.data.upstream?.close(); } catch {}
        return;
      }
      handleWsDisconnection(ws, endpoint);
    },
    message(ws, message) {
      if (ws.data.remoteClient && Date.now() >= (ws.data.remoteSessionExpiresAt ?? 0)) {
        terminateUnauthorizedRemoteWebSocket(ws);
        return;
      }
      const endpoint = (ws.data as any)?.endpoint;
      if (endpoint === '/comfy/ws' || endpoint === '/local-server-proxy/ws') {
        const payload = typeof message === 'string' || Buffer.isBuffer(message) ? message : Buffer.from(message as ArrayBuffer);
        forwardProxyMessage(ws, payload, recordRemoteTransport);
        return;
      }
      try {
        const msgStr = typeof message === 'string'
          ? message
          : Buffer.isBuffer(message)
            ? message.toString('utf-8')
            : new TextDecoder().decode(message as ArrayBuffer);
        recordRemoteTransport(String(endpoint || '/ws/unknown'), 'in', Buffer.byteLength(msgStr));
        const data = JSON.parse(msgStr);

        if (endpoint === '/ws/prompter') {
          handlePrompterMessage(ws, data);
        }
      } catch (err) {
        console.error('[WS] Message parse error:', err);
      }
    }
  }
});

const localUrl = buildListenerOrigin(HOST, PORT);

// A previous process may have been terminated after recording its shutdown
// intent. A successfully bound replacement is authoritative, so clear that
// stale marker before the launcher can supervise this process.
clearUmbraShutdownMarker(ROOT_DIR);

console.log(`
\x1b[36m╔════════════════════════════════════════════════════════════╗
║  \x1b[1mUmbra Studio Server\x1b[0m\x1b[36m                                      ║
╠════════════════════════════════════════════════════════════╣
║  Server: ${localUrl}                            ║
║  Runtime: Bun ${Bun.version.padEnd(44)}║
╚════════════════════════════════════════════════════════════╝\x1b[0m
`);

const lanUrls = IS_LAN_BIND ? getPrivateLanUrls(PORT) : [];
console.log(`[Umbra] Bound to ${HOST}:${PORT}`);
console.log(`[Umbra] Local: ${localUrl}`);
if (!IS_UMBRA_DEV_MODE) {
  console.log('[Umbra] Umbra Remote is enabled for Tailscale/private VPN access only.');
}
if (lanUrls.length > 0) {
  console.log('[Umbra] LAN dev URLs:');
  for (const url of lanUrls) console.log(`  ${url}`);
} else if (IS_LAN_BIND) {
  console.log('[Umbra] LAN dev mode is enabled, but no private IPv4 LAN address was detected.');
}

setTimeout(() => {
  void EditorDb.initDatabase().catch((error) => {
    console.warn('[EditorDb] Database initialization failed:', error);
  });
}, 0);

// SettingsManager loads synchronously before the listener is created. Defer the
// optional managed launch until Umbra is serving, once per server lifetime.
setTimeout(() => {
  if (isShuttingDown) return;
  void comfyStartup.autoStart(settingsManager.getAppSettings()['comfyui.autoStart'])?.catch((error) => {
    console.warn('[ComfyUI] Automatic startup failed:', error);
  });
}, 0);

// Backend status and system stats sampling are intentionally lazy; eager probes
// can block the single Bun event loop when a child process or local service is wedged.

// ============================================
// GRACEFUL SHUTDOWN
// ============================================

async function gracefulShutdown(signal: string) {
  if (isShuttingDown) {
    console.log('\x1b[33m[Shutdown]\x1b[0m Already shutting down...');
    return;
  }
  isShuttingDown = true;
  await frameForgeService.stop();
  await animaModelMergeService.shutdown().catch(error => console.warn('[Shutdown] Merge cancellation failed:', error));

  try {
    writeUmbraShutdownMarker(ROOT_DIR, {
      serverPid: process.pid,
      launcherPid: process.env.UMBRA_WEB_LAUNCHER === '1' ? process.ppid : 0,
      managedProcessPids: uniquePositivePids([
        comfyProcess?.pid,
        aitoolkitProcess?.pid,
        galleryBridgeProcess?.pid,
      ]),
      reason: signal,
    });
  } catch (error) {
    console.warn('[Shutdown] Could not record the shutdown marker:', error);
  }

  console.log(`\n\x1b[36m━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\x1b[0m`);
  console.log(`  \x1b[1mGraceful Shutdown (${signal})\x1b[0m`);
  console.log(`\x1b[36m━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\x1b[0m\n`);

  try {
    await umbraUiInpaintService.flushPersistence();
  } catch (error) {
    console.error('\x1b[31m[Shutdown]\x1b[0m Failed to flush the inpaint recovery ledger:', error);
  }

  // Stop file watchers first
  console.log('\x1b[33m[Shutdown]\x1b[0m Stopping file watchers...');
  stopSystemStatsSampler();
  stopBackendStatusSampler();
  await waitForAcceptedSaves();

  // Release the listener before managed tools are stopped. Keeping it open
  // until immediately before process.exit can strand the port on Bun/Windows.
  console.log('\x1b[33m[Shutdown]\x1b[0m Stopping server listener...');
  await server.stop(true);
  await Promise.all([
    preferenceGate(() => undefined),
    galleryDb.drainWrites(),
    modelManagerStateDb.drain(),
    EditorDb.drainWrites(),
    ppHistoryStore.drain(),
    userConfig.drain(),
    modelDownloadWorkerService.shutdown(),
    danbooruTagCorpusService.pause().catch(error => console.warn('[Shutdown] Tag index pause failed:', error)),
  ]);

  await generatedMediaActivity.flush();
  await drainBloodSessions();

  if (signal === 'update' && setupLaunch.pendingUpdate()) {
    try {
      console.log('\x1b[33m[Shutdown]\x1b[0m Starting standalone updater after listener release...');
      await setupLaunch.launchUpdate();
      console.log('\x1b[32m[Shutdown]\x1b[0m Standalone updater is ready');
    } catch (error) {
      console.error('\x1b[31m[Shutdown]\x1b[0m Failed to start the standalone updater:', error);
    }
  }

  if (signal === 'migration' || signal === 'update') {
    // External maintenance only needs to stop children owned by this process.
    // Avoid normal ownership/port discovery while the app is shutting down.
    galleryBridgeDesired = false;
    clearGalleryBridgeWatchdog();
    const trackedTools = [
      { name: 'ComfyUI', process: comfyProcess },
      { name: 'AI-Toolkit', process: aitoolkitProcess },
      { name: 'Gallery', process: galleryBridgeProcess },
    ];
    for (const tool of trackedTools) {
      if (!isChildProcessAlive(tool.process)) continue;
      console.log(`\x1b[33m[Shutdown]\x1b[0m Stopping tracked ${tool.name} process...`);
      try {
        if (tool.name === 'Gallery') await stopOwnedGalleryChild(tool.process);
        else await stopProcessTree(tool.process, tool.name);
      } catch (err) {
        console.error(`\x1b[31m[Shutdown]\x1b[0m Failed to stop tracked ${tool.name} process:`, err);
      }
    }
    comfyProcess = null;
    comfyStartTime = null;
    comfyOwnership.invalidate();
    clearComfyProcessTelemetry();
    aitoolkitProcess = null;
    aitoolkitLaunchedPort = null;
    aitoolkitStartTime = null;
    setGalleryBridgeOwner(null);
  } else {
    // A missing tracked child cannot authorize stopping a local listener.
    // Live children still go through the full fresh ownership checks.
    const toolsToStop = [
      ...(isChildProcessAlive(comfyProcess) ? [{ name: 'ComfyUI', stop: stopComfyUI }] : []),
      ...(isChildProcessAlive(aitoolkitProcess) ? [{ name: 'AI-Toolkit', stop: stopAIToolkit }] : []),
      { name: 'Gallery', stop: stopGalleryBridge },
    ];

    for (const tool of toolsToStop) {
      console.log(`\x1b[33m[Shutdown]\x1b[0m Stopping ${tool.name}...`);
      try {
        await tool.stop();
        console.log(`\x1b[32m[Shutdown]\x1b[0m ${tool.name} stopped`);
      } catch (err) {
        console.error(`\x1b[31m[Shutdown]\x1b[0m Failed to stop ${tool.name}:`, err);
      }
    }
  }

  // Give processes a moment to fully exit
  await new Promise(resolve => setTimeout(resolve, 500));

  // Close WebSocket connections
  console.log('\x1b[33m[Shutdown]\x1b[0m Closing WebSocket connections...');
  const allSets = [wsClients.system, wsClients.logs, wsClients.generation, wsClients.prompter];
  let closedCount = 0;
  for (const clientSet of allSets) {
    for (const ws of clientSet) {
      try {
        ws.close(1001, 'Server shutting down');
        closedCount++;
      } catch { }
    }
    clientSet.clear();
  }
  console.log(`\x1b[32m[Shutdown]\x1b[0m Closed ${closedCount} WebSocket connections`);
  // Give Bun's native listener a final drain window before process.exit.
  // Best-effort traces drain concurrently during the existing listener window.
  await new Promise((resolveWait) => setTimeout(resolveWait, 2_000));

  console.log(`\n\x1b[32m━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\x1b[0m`);
  console.log(`  \x1b[1m\x1b[32m✓ Umbra Server shut down cleanly\x1b[0m`);
  console.log(`\x1b[32m━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\x1b[0m\n`);

  process.exit(
    signal === 'migration'
      ? UMBRA_MIGRATION_EXIT_CODE
      : signal === 'update'
        ? UMBRA_UPDATE_EXIT_CODE
        : 0,
  );
}

// The launcher owns this child-only pipe. On Windows child.kill() would
// bypass the write drain and terminate Bun immediately.
if (process.env.UMBRA_WEB_LAUNCHER === '1' && process.env.UMBRA_LAUNCHER_PIPE === '1') {
  process.stdin.once('data', chunk => {
    if (chunk.toString() === 'Q') void gracefulShutdown('launcher');
  });
}

// Handle termination signals
process.on('SIGINT', () => gracefulShutdown('SIGINT'));   // Ctrl+C
process.on('SIGTERM', () => gracefulShutdown('SIGTERM')); // kill command

// Windows-specific: handle console close
if (process.platform === 'win32') {
  process.on('SIGHUP', () => gracefulShutdown('SIGHUP'));
}

// Handle uncaught errors gracefully
process.on('uncaughtException', async (err) => {
  console.error('\x1b[31m[Fatal]\x1b[0m Uncaught exception:', err);
  await gracefulShutdown('uncaughtException');
});

process.on('unhandledRejection', async (reason) => {
  console.error('\x1b[31m[Fatal]\x1b[0m Unhandled rejection:', reason);
  // Don't exit on unhandled rejections, just log them
});
