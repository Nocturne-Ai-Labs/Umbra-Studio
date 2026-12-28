import { generationRules } from './GenerationRules';
import type { Ltx23DirectorInputs, Ltx23OmniForgeControls } from '../../shared/umbra-ui/ltx23OmniForge';

export interface DirectorPlan {
  issue: string;
  main: boolean;
  audio: boolean;
  motion: boolean;
  audioOverride: boolean;
  order: number[];
  guides: number[];
  lengths: number[];
  retakePosition: number;
}

const scalar = (n: unknown) => n == null || n === '' ? NaN : Number(n);

export function officialDirectorRequest(controls: Ltx23OmniForgeControls, frames: number) {
  const duration = generationRules().omniValue(12, scalar(frames), 120);
  const { retake } = controls;
  return {
    duration, main: controls.mainTrackEnabled, retake: retake.enabled, pipe: retake.prompt.includes('|'),
    file: retake.video?.imageFile || '', frames: retake.video?.videoDurationFrames || 0, start: retake.start, length: retake.length,
    audio: controls.audioTrackEnabled, customAudio: controls.useCustomAudio, motion: controls.motionTrackEnabled,
    customMotion: controls.useCustomMotion, audioOverride: controls.overrideAudio,
    segments: controls.segments.map((s, index) => ({ index, start: s.start, length: s.length, image: s.type === 'image',
      file: s.sourceImageName || '', pipe: s.prompt.includes('|') })),
    sounds: controls.audioSegments.map(s => ({ start: s.start, length: s.length, file: s.audioFile, frames: s.audioDurationFrames, trim: s.trimStart })),
    videos: controls.motionSegments.map(s => ({ start: s.start, length: s.length, file: s.videoFile, frames: s.videoDurationFrames, trim: s.trimStart })),
  };
}

// Emit widgets from the native plan with exact JSON property order,
// JS decimal formatting and full frame-rate precision.
export function serializeOfficialDirector(controls: Ltx23OmniForgeControls, frameRate: number, duration: number,
  globalPrompt: string, plan: DirectorPlan): Ltx23DirectorInputs {
  const fps = generationRules().omniValue(30, scalar(frameRate), 24);
  const { retake } = controls;
  const retakeActive = retake.enabled;
  if (plan.issue) throw new Error(plan.issue);
  const { lengths, audio: activeAudio, motion: activeMotion, audioOverride: overrideAudio } = plan;
  const audioSegments = activeAudio ? controls.audioSegments : [];
  const motionSegments = activeMotion ? controls.motionSegments : [];
  const segments = plan.order.map(i => controls.segments[i]);
  const prompts = retakeActive
    ? lengths.map((_, i) => (i === plan.retakePosition ? retake.prompt : globalPrompt) || 'video')
    : segments.map(s => s.prompt);
  const strengths = retakeActive
    ? lengths.map((_, i) => i === plan.retakePosition ? retake.strength.toFixed(2) : '0.00')
    : plan.guides.map(i => controls.segments[i].guideStrength.toFixed(2));
  const timelineSegments = segments.map((segment) => ({
    id: segment.id,
    start: segment.start,
    length: segment.length,
    prompt: segment.prompt,
    type: segment.type,
    ...(segment.type === 'image' ? {
      imageFile: segment.sourceImageName, guideStrength: segment.guideStrength, isEndFrame: segment.isEndFrame,
    } : {}),
  }));
  return {
    timeline_data: JSON.stringify({
      mainTrackEnabled: plan.main,
      audioTrackEnabled: activeAudio,
      motionTrackEnabled: activeMotion,
      global_prompt: globalPrompt,
      retake_global_prompt: globalPrompt,
      overrideAudio,
      inpaint_audio: controls.inpaintAudio,
      retakeMode: retakeActive,
      retakeStart: controls.retake.start,
      retakeLength: controls.retake.length,
      retakePrompt: controls.retake.prompt,
      retakeStrength: controls.retake.strength,
      retakeVideo: retakeActive ? {
        imageFile: controls.retake.video!.imageFile,
        videoDurationFrames: controls.retake.video!.videoDurationFrames,
      } : null,
      normalStartFrame: 0,
      normalDurationFrames: duration,
      segments: timelineSegments,
      audioSegments: audioSegments.map((segment) => ({
        id: segment.id, type: 'audio', start: segment.start, length: segment.length,
        trimStart: segment.trimStart, audioDurationFrames: segment.audioDurationFrames, audioFile: segment.audioFile,
      })),
      motionSegments: motionSegments.map((segment) => ({
        id: segment.id, type: 'motion_video', start: segment.start, length: segment.length,
        trimStart: segment.trimStart, videoDurationFrames: segment.videoDurationFrames, videoFile: segment.videoFile,
        videoStrength: segment.videoStrength, videoAttentionStrength: segment.videoAttentionStrength,
        resampleMode: segment.resampleMode,
      })),
    }),
    local_prompts: prompts.join(' | '),
    segment_lengths: lengths.join(','),
    guide_strength: strengths.join(','),
    global_prompt: globalPrompt,
    start_frame: 0,
    end_frame: duration,
    duration_frames: duration,
    start_second: 0,
    end_second: duration / fps,
    duration_seconds: duration / fps,
    frame_rate: fps,
    resize_method: controls.directorOptions.resizeMethod,
    img_compression: controls.directorOptions.imageCompression,
    epsilon: controls.directorOptions.epsilon,
    use_custom_audio: activeAudio,
    use_custom_motion: activeMotion,
    override_audio: overrideAudio,
    inpaint_audio: controls.inpaintAudio,
  };
}
