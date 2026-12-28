import { applyMiniMaxH3Acceleration } from '../backend/MiniMaxH3Workflow';
import { mkdirSync, writeFileSync } from 'fs';
import { join } from 'path';

type NodeInputs = Record<string, unknown>;
type PromptNode = {
  class_type: string;
  inputs: NodeInputs;
  _meta?: Record<string, unknown>;
};
type PromptGraph = Record<string, PromptNode>;

const ROOT = join(import.meta.dir, '..');
const TARGET_DIRS = [
  join(ROOT, 'defaults', 'PowerPrompter', 'API Workflows'),
  join(ROOT, 'User', 'PowerPrompter', 'API Workflows'),
];

type VideoWorkflowMode = 'text_to_video' | 'image_to_video' | 'reference_to_video';

function meta(title: string, role?: string, descriptor?: { family: 'wan22' | 'ltx23' | 'ltx25' | 'minimax_h3'; mode: VideoWorkflowMode }) {
  return {
    title,
    ...(role ? { umbra_role: role } : {}),
    ...(descriptor ? {
      umbra_media_type: 'video',
      umbra_video_family: descriptor.family,
      umbra_video_mode: descriptor.mode,
    } : {}),
  };
}

function node(classType: string, inputs: NodeInputs, title: string, role?: string, descriptor?: { family: 'wan22' | 'ltx23' | 'ltx25' | 'minimax_h3'; mode: VideoWorkflowMode }): PromptNode {
  return { class_type: classType, inputs, _meta: meta(title, role, descriptor) };
}

function buildWanWorkflow(mode: 'text_to_video' | 'image_to_video'): PromptGraph {
  const i2v = mode === 'image_to_video';
  const familyDescriptor = { family: 'wan22' as const, mode };
  const highModel = i2v ? 'wan2.2_i2v_high_noise_14B_fp8_scaled.safetensors' : 'wan2.2_t2v_high_noise_14B_fp8_scaled.safetensors';
  const lowModel = i2v ? 'wan2.2_i2v_low_noise_14B_fp8_scaled.safetensors' : 'wan2.2_t2v_low_noise_14B_fp8_scaled.safetensors';
  const highLora = i2v ? 'wan2.2_lightx2v_i2v_high_noise_lora.safetensors' : 'wan2.2_lightx2v_t2v_high_noise_lora.safetensors';
  const lowLora = i2v ? 'wan2.2_lightx2v_i2v_low_noise_lora.safetensors' : 'wan2.2_lightx2v_t2v_low_noise_lora.safetensors';
  const graph: PromptGraph = {
    '1': node('UNETLoader', { unet_name: highModel, weight_dtype: 'default' }, 'Wan High Noise Model', 'wan_high_model', familyDescriptor),
    '2': node('LoraLoaderModelOnly', { model: ['1', 0], lora_name: highLora, strength_model: 1 }, 'Wan High Noise LoRA', 'wan_high_lora'),
    '3': node('ModelSamplingSD3', { model: ['2', 0], shift: 5 }, 'Wan High Noise Shift', 'wan_high_shift'),
    '4': node('UNETLoader', { unet_name: lowModel, weight_dtype: 'default' }, 'Wan Low Noise Model', 'wan_low_model'),
    '5': node('LoraLoaderModelOnly', { model: ['4', 0], lora_name: lowLora, strength_model: 1 }, 'Wan Low Noise LoRA', 'wan_low_lora'),
    '6': node('ModelSamplingSD3', { model: ['5', 0], shift: 5 }, 'Wan Low Noise Shift', 'wan_low_shift'),
    '7': node('CLIPLoader', { clip_name: 'umt5_xxl_fp8_e4m3fn_scaled.safetensors', type: 'wan', device: 'default' }, 'Wan Text Encoder', 'wan_text_encoder'),
    '8': node('CLIPTextEncode', { clip: ['7', 0], text: 'A cinematic subject moving naturally through the scene.' }, 'Positive Prompt', 'positive_prompt'),
    '9': node('CLIPTextEncode', { clip: ['7', 0], text: 'low quality, distorted motion, flicker, bad anatomy' }, 'Negative Prompt', 'negative_prompt'),
    '10': node('VAELoader', { vae_name: 'wan_2.1_vae.safetensors' }, 'Wan VAE', 'wan_vae'),
    '12': node('KSamplerAdvanced', {
      model: ['3', 0], add_noise: 'enable', noise_seed: 0, steps: 4, cfg: 1,
      sampler_name: 'euler', scheduler: 'simple', positive: i2v ? ['11', 0] : ['8', 0],
      negative: i2v ? ['11', 1] : ['9', 0], latent_image: i2v ? ['11', 2] : ['11', 0],
      start_at_step: 0, end_at_step: 2, return_with_leftover_noise: 'enable',
    }, 'Wan High Noise Sampler', 'wan_high_sampler'),
    '13': node('KSamplerAdvanced', {
      model: ['6', 0], add_noise: 'disable', noise_seed: 0, steps: 4, cfg: 1,
      sampler_name: 'euler', scheduler: 'simple', positive: i2v ? ['11', 0] : ['8', 0],
      negative: i2v ? ['11', 1] : ['9', 0], latent_image: ['12', 0],
      start_at_step: 2, end_at_step: 4, return_with_leftover_noise: 'disable',
    }, 'Wan Low Noise Sampler', 'wan_low_sampler'),
    '14': node('VAEDecodeTiled', {
      samples: ['13', 0], vae: ['10', 0], tile_size: 768, overlap: 64, temporal_size: 64, temporal_overlap: 8,
    }, 'Wan Video Decode', 'video_decode'),
    '15': node('CreateVideo', { images: ['14', 0], fps: 16 }, 'Create Wan Video', 'video_create'),
    '16': node('SaveVideo', { video: ['15', 0], filename_prefix: 'video/Umbra_Wan', format: 'auto', codec: 'h264' }, 'Save Wan Video', 'video_output'),
  };
  if (i2v) {
    graph['17'] = node('CLIPVisionLoader', { clip_name: 'clip_vision_h.safetensors' }, 'Wan Vision Encoder', 'wan_clip_vision');
    graph['18'] = node('LoadImage', { image: 'example.png' }, 'Source Image', 'source_image');
    graph['19'] = node('CLIPVisionEncode', { clip_vision: ['17', 0], image: ['18', 0], crop: 'center' }, 'Encode Source Image');
    graph['11'] = node('WanImageToVideo', {
      positive: ['8', 0], negative: ['9', 0], vae: ['10', 0], width: 832, height: 480,
      length: 81, batch_size: 1, clip_vision_output: ['19', 0], start_image: ['18', 0],
    }, 'Wan Image to Video Latent', 'wan_video_latent');
  } else {
    graph['11'] = node('EmptyHunyuanLatentVideo', { width: 832, height: 480, length: 81, batch_size: 1 }, 'Wan Video Latent', 'wan_video_latent');
  }
  graph['1']._meta = {
    ...graph['1']._meta,
    umbra_model_family: 'Wan 2.2',
    umbra_ui_pipeline: {
      feature: i2v ? 'img2vid' : 'txt2vid',
      model_family: 'Wan 2.2',
      model_sources: ['unet'],
      priority: 100,
      defaults: {
        modelName: highModel,
        modelNamesBySource: { unet: highModel },
        steps: 4,
        samplerName: 'euler',
        scheduler: 'simple',
        width: 832,
        height: 480,
      },
    },
  };
  return graph;
}

function buildLtxWorkflow(mode: 'text_to_video' | 'image_to_video'): PromptGraph {
  const i2v = mode === 'image_to_video';
  const descriptor = { family: 'ltx23' as const, mode };
  const graph: PromptGraph = {
    '1': node('CheckpointLoaderSimple', { ckpt_name: 'ltx-2.3-22b-dev.safetensors' }, 'LTX-2.3 Checkpoint', 'ltx_checkpoint', descriptor),
    '2': node('LTXAVTextEncoderLoader', {
      text_encoder: 'gemma_3_12B_it_fp8_scaled.safetensors', ckpt_name: 'ltx-2.3-22b-dev.safetensors', device: 'default',
    }, 'LTX-2.3 Text Encoder', 'ltx_text_encoder'),
    '3': node('LoraLoaderModelOnly', {
      model: ['1', 0], lora_name: 'ltx_2.3_22b_distilled_1.1_lora_dynamic_fro09_avg_rank_111_bf16.safetensors', strength_model: 0.5,
    }, 'LTX Distilled Model LoRA', 'ltx_distilled_lora'),
    '4': node('LoraLoader', {
      model: ['3', 0], clip: ['2', 0], lora_name: 'gemma-3-12b-it-abliterated_lora_rank64_bf16.safetensors', strength_model: 1, strength_clip: 1,
    }, 'LTX Prompt LoRA', 'ltx_prompt_lora'),
    '5': node('CLIPTextEncode', { clip: ['4', 1], text: 'A cinematic subject moving naturally through the scene.' }, 'Positive Prompt', 'positive_prompt'),
    '6': node('CLIPTextEncode', { clip: ['4', 1], text: 'low quality, distorted motion, flicker, bad anatomy' }, 'Negative Prompt', 'negative_prompt'),
    '7': node('LTXVConditioning', { positive: ['5', 0], negative: ['6', 0], frame_rate: 25 }, 'LTX Video Conditioning', 'ltx_conditioning'),
    '8': node('EmptyLTXVLatentVideo', { width: 640, height: 360, length: 121, batch_size: 1 }, 'LTX Base Video Latent', i2v ? 'ltx_empty_video_latent' : 'ltx_base_video_latent'),
    '9': node('LTXVAudioVAELoader', { ckpt_name: 'ltx-2.3-22b-dev.safetensors' }, 'LTX Audio VAE', 'ltx_audio_vae'),
    '10': node('LTXVEmptyLatentAudio', { frames_number: 121, frame_rate: 25, batch_size: 1, audio_vae: ['9', 0] }, 'LTX Empty Audio', 'ltx_empty_audio'),
    '11': node('LTXVConcatAVLatent', { video_latent: [i2v ? '33' : '8', 0], audio_latent: ['10', 0] }, 'LTX Base AV Latent', 'ltx_base_concat'),
    '12': node('RandomNoise', { noise_seed: 0 }, 'LTX Base Noise', 'ltx_base_noise'),
    '13': node('CFGGuider', { model: ['4', 0], positive: ['7', 0], negative: ['7', 1], cfg: 1 }, 'LTX Base Guidance', 'ltx_base_cfg'),
    '14': node('KSamplerSelect', { sampler_name: 'euler' }, 'LTX Base Sampler', 'ltx_base_sampler'),
    '15': node('ManualSigmas', { sigmas: '1.0, 0.99375, 0.9875, 0.98125, 0.975, 0.909375, 0.725, 0.421875, 0.0' }, 'LTX Base Sigmas', 'ltx_base_sigmas'),
    '16': node('SamplerCustomAdvanced', { noise: ['12', 0], guider: ['13', 0], sampler: ['14', 0], sigmas: ['15', 0], latent_image: ['11', 0] }, 'LTX Base Sample', 'ltx_base_sample'),
    '17': node('LTXVSeparateAVLatent', { av_latent: ['16', 0] }, 'Separate LTX Base AV', 'ltx_base_separate'),
    '18': node('LatentUpscaleModelLoader', { model_name: 'ltx-2.3-spatial-upscaler-x2-1.1.safetensors' }, 'LTX Latent Upscaler', 'ltx_upscale_model'),
    '19': node('LTXVLatentUpsampler', { samples: ['17', 0], upscale_model: ['18', 0], vae: ['1', 2] }, 'LTX Spatial Upscale', 'ltx_upscale'),
    '20': node('LTXVConcatAVLatent', { video_latent: [i2v ? '34' : '19', 0], audio_latent: ['17', 1] }, 'LTX Refine AV Latent', 'ltx_refine_concat'),
    '21': node('RandomNoise', { noise_seed: 0 }, 'LTX Refine Noise', 'ltx_refine_noise'),
    '22': node('CFGGuider', { model: ['4', 0], positive: ['7', 0], negative: ['7', 1], cfg: 1 }, 'LTX Refine Guidance', 'ltx_refine_cfg'),
    '23': node('KSamplerSelect', { sampler_name: 'euler' }, 'LTX Refine Sampler', 'ltx_refine_sampler'),
    '24': node('ManualSigmas', { sigmas: '0.85, 0.7250, 0.4219, 0.0' }, 'LTX Refine Sigmas', 'ltx_refine_sigmas'),
    '25': node('SamplerCustomAdvanced', { noise: ['21', 0], guider: ['22', 0], sampler: ['23', 0], sigmas: ['24', 0], latent_image: ['20', 0] }, 'LTX Refine Sample', 'ltx_refine_sample'),
    '26': node('LTXVSeparateAVLatent', { av_latent: ['25', 0] }, 'Separate LTX Refined AV', 'ltx_refine_separate'),
    '27': node('VAEDecodeTiled', { samples: ['26', 0], vae: ['1', 2], tile_size: 768, overlap: 64, temporal_size: 64, temporal_overlap: 8 }, 'LTX Video Decode', 'video_decode'),
    '28': node('LTXVAudioVAEDecode', { samples: ['26', 1], audio_vae: ['9', 0] }, 'LTX Audio Decode', 'ltx_audio_decode'),
    '29': node('CreateVideo', { images: ['27', 0], audio: ['28', 0], fps: 25 }, 'Create LTX Video', 'video_create'),
    '30': node('SaveVideo', { video: ['29', 0], filename_prefix: 'video/Umbra_LTX23', format: 'auto', codec: 'h264' }, 'Save LTX Video', 'video_output'),
  };
  if (i2v) {
    graph['31'] = node('LoadImage', { image: 'example.png' }, 'Source Image', 'source_image');
    graph['32'] = node('ImageScale', { image: ['31', 0], upscale_method: 'lanczos', width: 1280, height: 720, crop: 'center' }, 'Scale Source Image', 'source_image_scale');
    graph['35'] = node('LTXVPreprocess', { image: ['32', 0], img_compression: 18 }, 'LTX Source Preprocess', 'ltx_preprocess');
    graph['33'] = node('LTXVImgToVideoInplace', { vae: ['1', 2], image: ['35', 0], latent: ['8', 0], strength: 0.7, bypass: false }, 'LTX Base Image Conditioning', 'ltx_base_video_latent');
    graph['34'] = node('LTXVImgToVideoInplace', { vae: ['1', 2], image: ['35', 0], latent: ['19', 0], strength: 1, bypass: false }, 'LTX Refine Image Conditioning', 'ltx_refine_video_latent');
  }
  graph['1']._meta = {
    ...graph['1']._meta,
    umbra_model_family: 'LTX-2.3',
    umbra_ui_pipeline: {
      feature: i2v ? 'img2vid' : 'txt2vid',
      model_family: 'LTX-2.3',
      model_sources: ['checkpoint'],
      priority: 100,
      defaults: {
        modelName: 'ltx-2.3-22b-dev.safetensors',
        modelNamesBySource: { checkpoint: 'ltx-2.3-22b-dev.safetensors' },
        width: 640,
        height: 360,
      },
    },
  };
  return graph;
}

function buildLtx25Workflow(mode: 'text_to_video' | 'image_to_video'): PromptGraph {
  const descriptor = { family: 'ltx25' as const, mode };
  const i2v = mode === 'image_to_video';
  const baseVideoRef: [string, number] = i2v ? ['44', 0] : ['11', 0];
  const refineVideoRef: [string, number] = i2v ? ['45', 0] : ['21', 0];
  const graph: PromptGraph = {
    '1': node('UNETLoader', {
      unet_name: 'ltx-2.5-22b-distilled-transformer-comfy-int8-convrot.safetensors', weight_dtype: 'default',
    }, 'LTX-2.5 Diffusion Model', 'ltx25_model', descriptor),
    '2': node('VAELoader', { vae_name: 'ltx-2.5-video-vae-bf16.safetensors' }, 'LTX-2.5 Video VAE', 'ltx25_video_vae', descriptor),
    '3': node('VAELoader', { vae_name: 'ltx-2.5-audio-vae-bf16.safetensors' }, 'LTX-2.5 Audio VAE', 'ltx_audio_vae', descriptor),
    '4': node('CLIPLoader', {
      clip_name: 'gemma4-12b-with-proj-ltx-2.5-comfy-int8-convrot.safetensors', type: 'ltxv', device: 'default',
    }, 'LTX-2.5 Text Encoder', 'ltx25_text_encoder', descriptor),
    '5': node('CLIPLoader', {
      clip_name: 'gemma4_e2b_it_bf16.safetensors', type: 'ltxv', device: 'default',
    }, 'LTX-2.5 Prompt Enhancer Model', 'ltx_prompt_enhance_model', descriptor),
    '6': node('TextGenerateLTX2Prompt', {
      clip: ['5', 0], prompt: 'A cinematic subject moving naturally through the scene.', max_length: 600,
      sampling_mode: 'on',
      'sampling_mode.temperature': 0.7,
      'sampling_mode.top_k': 64,
      'sampling_mode.top_p': 0.95,
      'sampling_mode.min_p': 0.05,
      'sampling_mode.repetition_penalty': 1.15,
      'sampling_mode.seed': 0,
      'sampling_mode.presence_penalty': 0,
      thinking: false, use_default_template: true,
    }, 'LTX-2.5 Prompt Enhancer', 'ltx_prompt_enhance', descriptor),
    '8': node('CLIPTextEncode', { clip: ['4', 0], text: 'A cinematic subject moving naturally through the scene.' }, 'Positive Prompt', 'positive_prompt', descriptor),
    '9': node('CLIPTextEncode', {
      clip: ['4', 0], text: 'pc game, console game, video game, cartoon, childish, ugly, blurry, low quality, still frame, watermark, subtitles',
    }, 'Negative Prompt', 'negative_prompt', descriptor),
    '10': node('LTXVConditioning', { positive: ['8', 0], negative: ['9', 0], frame_rate: 24 }, 'LTX-2.5 Conditioning', 'ltx_conditioning', descriptor),
    '11': node('EmptyLTXVLatentVideo', { width: 640, height: 352, length: 121, batch_size: 1 }, 'LTX-2.5 Base Video Latent', i2v ? 'ltx_empty_video_latent' : 'ltx_base_video_latent', descriptor),
    '12': node('LTXVEmptyLatentAudio', { frames_number: 121, frame_rate: 24, batch_size: 1, audio_vae: ['3', 0] }, 'LTX-2.5 Empty Audio', 'ltx_empty_audio', descriptor),
    '13': node('LTXVConcatAVLatent', { video_latent: baseVideoRef, audio_latent: ['12', 0] }, 'LTX-2.5 Base AV Latent', 'ltx_base_concat', descriptor),
    '14': node('RandomNoise', { noise_seed: 0 }, 'LTX-2.5 Base Noise', 'ltx_base_noise', descriptor),
    '15': node('LTXVDualCFGGuider', { model: ['1', 0], positive: ['10', 0], negative: ['10', 1], video_cfg: 1, audio_cfg: 1 }, 'LTX-2.5 Base Guidance', 'ltx_base_cfg', descriptor),
    '16': node('KSamplerSelect', { sampler_name: 'euler_ancestral' }, 'LTX-2.5 Base Sampler', 'ltx_base_sampler', descriptor),
    '17': node('ManualSigmas', { sigmas: '1.0, 0.99375, 0.9875, 0.98125, 0.975, 0.909375, 0.725, 0.421875, 0.0' }, 'LTX-2.5 Base Sigmas', 'ltx_base_sigmas', descriptor),
    '18': node('SamplerCustomAdvanced', { noise: ['14', 0], guider: ['15', 0], sampler: ['16', 0], sigmas: ['17', 0], latent_image: ['13', 0] }, 'LTX-2.5 Base Sample', 'ltx_base_sample', descriptor),
    '19': node('LTXVSeparateAVLatent', { av_latent: ['18', 0] }, 'Separate LTX-2.5 Base AV', 'ltx_base_separate', descriptor),
    '20': node('LatentUpscaleModelLoader', { model_name: 'ltx-2.5-latent-spatial-upscaler-x2-bf16-1.0.safetensors' }, 'LTX-2.5 Latent Upscaler', 'ltx_upscale_model', descriptor),
    '21': node('LTXVLatentUpsampler', { samples: ['19', 0], upscale_model: ['20', 0], vae: ['2', 0] }, 'LTX-2.5 Spatial Upscale', 'ltx_upscale', descriptor),
    '22': node('LTXVConcatAVLatent', { video_latent: refineVideoRef, audio_latent: ['19', 1] }, 'LTX-2.5 Refine AV Latent', 'ltx_refine_concat', descriptor),
    '23': node('RandomNoise', { noise_seed: 0 }, 'LTX-2.5 Refine Noise', 'ltx_refine_noise', descriptor),
    '24': node('LTXVDualCFGGuider', { model: ['1', 0], positive: ['10', 0], negative: ['10', 1], video_cfg: 1, audio_cfg: 1 }, 'LTX-2.5 Refine Guidance', 'ltx_refine_cfg', descriptor),
    '25': node('KSamplerSelect', { sampler_name: 'euler_ancestral' }, 'LTX-2.5 Refine Sampler', 'ltx_refine_sampler', descriptor),
    '26': node('ManualSigmas', { sigmas: '0.85, 0.7250, 0.4219, 0.0' }, 'LTX-2.5 Refine Sigmas', 'ltx_refine_sigmas', descriptor),
    '27': node('SamplerCustomAdvanced', { noise: ['23', 0], guider: ['24', 0], sampler: ['25', 0], sigmas: ['26', 0], latent_image: ['22', 0] }, 'LTX-2.5 Refine Sample', 'ltx_refine_sample', descriptor),
    '28': node('LTXVSeparateAVLatent', { av_latent: ['27', 0] }, 'Separate LTX-2.5 Refined AV', 'ltx_refine_separate', descriptor),
    '29': node('VAEDecodeTiled', { samples: ['28', 0], vae: ['2', 0], tile_size: 512, overlap: 64, temporal_size: 64, temporal_overlap: 16 }, 'LTX-2.5 Pixel Diffusion Decode', 'video_decode', descriptor),
    '30': node('LTXVAudioVAEDecode', { samples: ['28', 1], audio_vae: ['3', 0] }, 'LTX-2.5 Audio Decode', 'ltx_audio_decode', descriptor),
    '31': node('CreateVideo', { images: ['29', 0], audio: ['30', 0], fps: 24 }, 'Create LTX-2.5 Video', 'video_create', descriptor),
    '32': node('SaveVideo', { video: ['31', 0], filename_prefix: 'video/Umbra_LTX25', format: 'auto', codec: 'h264' }, 'Save LTX-2.5 Video', 'video_output', descriptor),
  };
  if (i2v) {
    graph['41'] = node('LoadImage', { image: 'example.png' }, 'Source Image', 'source_image', descriptor);
    graph['42'] = node('ImageScale', { image: ['41', 0], upscale_method: 'lanczos', width: 640, height: 352, crop: 'center' }, 'Scale Source Image', 'source_image_scale', descriptor);
    graph['43'] = node('LTXVPreprocess', { image: ['42', 0], img_compression: 18 }, 'LTX-2.5 Source Preprocess', 'ltx_preprocess', descriptor);
    graph['6'].inputs.image = ['43', 0];
    graph['44'] = node('LTXVImgToVideoInplace', { vae: ['2', 0], image: ['43', 0], latent: ['11', 0], strength: 0.7, bypass: false }, 'LTX-2.5 Base Image Conditioning', 'ltx_base_video_latent', descriptor);
    graph['45'] = node('LTXVImgToVideoInplace', { vae: ['2', 0], image: ['43', 0], latent: ['21', 0], strength: 1, bypass: false }, 'LTX-2.5 Refine Image Conditioning', 'ltx_refine_video_latent', descriptor);
  }
  graph['1']._meta = {
    ...graph['1']._meta,
    umbra_model_family: 'LTX-2.5',
    umbra_ui_pipeline: {
      feature: i2v ? 'img2vid' : 'txt2vid',
      model_family: 'LTX-2.5',
      model_sources: ['unet'],
      priority: 110,
      defaults: {
        modelName: 'ltx-2.5-22b-distilled-transformer-comfy-int8-convrot.safetensors',
        modelNamesBySource: { unet: 'ltx-2.5-22b-distilled-transformer-comfy-int8-convrot.safetensors' },
        width: 640,
        height: 352,
      },
    },
  };
  return graph;
}

function buildMiniMaxH3Workflow(mode: 'text_to_video' | 'image_to_video'): PromptGraph {
  const descriptor = { family: 'minimax_h3' as const, mode };
  const graph: PromptGraph = {
    '1': node('UNETLoader', {
      unet_name: 'minimax_h3_fl2va_pruned_int8_convrot.safetensors', weight_dtype: 'default',
    }, 'MiniMax H3 Diffusion Model', 'minimax_h3_model', descriptor),
    '20': node('PathchSageAttentionKJ', {
      model: ['1', 0], sage_attention: 'auto', allow_compile: true,
    }, 'MiniMax H3 Sage Attention Acceleration', 'minimax_h3_sage_attention', descriptor),
    '22': node('MiniMaxH3SigmaShift', {
      model: ['20', 0], shift_video: 10, shift_audio: 5,
    }, 'MiniMax H3 Video and Audio Shift', 'minimax_h3_sigma_shift', descriptor),
    '21': node('EasyCache', {
      model: ['22', 0], reuse_threshold: 0.2, start_percent: 0.15, end_percent: 0.95, verbose: false,
    }, 'MiniMax H3 EasyCache Acceleration', 'minimax_h3_easycache', descriptor),
    '2': node('CLIPLoader', {
      clip_name: 'qwen3vl_32b_minimax_h3_nvfp4_awq.safetensors', type: 'minimax', device: 'default',
    }, 'MiniMax H3 Text Encoder', 'minimax_h3_text_encoder'),
    '3': node('VAELoader', {
      vae_name: 'minimax_h3_video_vae_int8_convrot.safetensors',
    }, 'MiniMax H3 Video VAE', 'minimax_h3_video_vae'),
    '4': node('VAELoader', {
      vae_name: 'minimax_h3_audio_vae_fp32.safetensors',
    }, 'MiniMax H3 Audio VAE', 'minimax_h3_audio_vae'),
    '5': node('MiniMaxH3ImageToVideo', {
      clip: ['2', 0], vae: ['3', 0], prompt: 'A cinematic subject moving naturally through the scene.',
      width: 1344, height: 768, length: 124,
    }, 'MiniMax H3 Conditioning', 'minimax_h3_conditioning'),
    '6': node('RandomNoise', { noise_seed: 0 }, 'MiniMax H3 Noise', 'minimax_h3_noise'),
    '7': node('BasicGuider', { model: ['21', 0], conditioning: ['5', 0] }, 'MiniMax H3 Guidance', 'minimax_h3_guider'),
    '8': node('KSamplerSelect', { sampler_name: 'res_multistep' }, 'MiniMax H3 Sampler', 'minimax_h3_sampler'),
    '9': node('BasicScheduler', { model: ['21', 0], scheduler: 'simple', steps: 20, denoise: 1 }, 'MiniMax H3 Scheduler', 'minimax_h3_scheduler'),
    '10': node('SamplerCustomAdvanced', {
      noise: ['6', 0], guider: ['7', 0], sampler: ['8', 0], sigmas: ['9', 0], latent_image: ['5', 1],
    }, 'MiniMax H3 Sample', 'minimax_h3_sample'),
    '11': node('VAEDecode', { samples: ['10', 0], vae: ['3', 0] }, 'MiniMax H3 Video Decode', 'video_decode'),
    '12': node('VAEDecodeAudio', { samples: ['10', 0], vae: ['4', 0] }, 'MiniMax H3 Audio Decode', 'minimax_h3_audio_decode'),
    '13': node('CreateVideo', { images: ['11', 0], audio: ['12', 0], fps: 24 }, 'Create MiniMax H3 Video', 'video_create'),
    '14': node('SaveVideo', { video: ['13', 0], filename_prefix: 'video/Umbra_MiniMaxH3', format: 'auto', codec: 'h264' }, 'Save MiniMax H3 Video', 'video_output'),
  };
  if (mode === 'image_to_video') {
    graph['15'] = node('LoadImage', { image: 'example.png' }, 'Source Image', 'source_image');
    graph['5'].inputs.first_frame = ['15', 0];
    graph['16'] = node('LoadImage', { image: 'example-last-frame.png' }, 'Last Frame', 'last_image');
    graph['5'].inputs.last_frame = ['16', 0];
  }
  graph['1']._meta = {
    ...graph['1']._meta,
    umbra_ui_pipeline: {
      feature: mode === 'image_to_video' ? 'img2vid' : 'txt2vid',
      modelFamily: 'MiniMax H3',
      modelSources: ['unet'],
      priority: 100,
      defaults: {
        modelName: 'minimax_h3_fl2va_pruned_int8_convrot.safetensors',
        modelNamesBySource: { unet: 'minimax_h3_fl2va_pruned_int8_convrot.safetensors' },
        steps: 20,
        samplerName: 'res_multistep',
        scheduler: 'simple',
        width: 1344,
        height: 768,
      },
    },
  };
  return graph;
}

function buildMiniMaxH3ReferenceWorkflow(): PromptGraph {
  const descriptor = { family: 'minimax_h3' as const, mode: 'reference_to_video' as const };
  const graph: PromptGraph = {
    '1': node('UNETLoader', {
      unet_name: 'minimax_h3_ref2va_pruned_int8_convrot.safetensors', weight_dtype: 'default',
    }, 'MiniMax H3 Reference Diffusion Model', 'minimax_h3_model', descriptor),
    '2': node('PathchSageAttentionKJ', {
      model: ['1', 0], sage_attention: 'auto', allow_compile: true,
    }, 'MiniMax H3 Sage Attention Acceleration', 'minimax_h3_sage_attention', descriptor),
    '20': node('MiniMaxH3SigmaShift', {
      model: ['2', 0], shift_video: 10, shift_audio: 5,
    }, 'MiniMax H3 Video and Audio Shift', 'minimax_h3_sigma_shift', descriptor),
    '19': node('EasyCache', {
      model: ['20', 0], reuse_threshold: 0.2, start_percent: 0.15, end_percent: 0.95, verbose: false,
    }, 'MiniMax H3 EasyCache Acceleration', 'minimax_h3_easycache', descriptor),
    '3': node('CLIPLoader', {
      clip_name: 'qwen3vl_32b_minimax_h3_nvfp4_awq.safetensors', type: 'minimax', device: 'default',
    }, 'MiniMax H3 Text Encoder', 'minimax_h3_text_encoder', descriptor),
    '4': node('VAELoader', { vae_name: 'minimax_h3_video_vae_int8_convrot.safetensors' }, 'MiniMax H3 Video VAE', 'minimax_h3_video_vae', descriptor),
    '5': node('VAELoader', { vae_name: 'minimax_h3_audio_vae_fp32.safetensors' }, 'MiniMax H3 Audio VAE', 'minimax_h3_audio_vae', descriptor),
    '6': node('LoadImage', { image: 'reference-1.png' }, 'Reference Image 1', 'reference_image_0', descriptor),
    '7': node('LoadImage', { image: 'reference-2.png' }, 'Reference Image 2', 'reference_image_1', descriptor),
    '8': node('LoadImage', { image: 'reference-3.png' }, 'Reference Image 3', 'reference_image_2', descriptor),
    '9': node('MiniMaxH3ReferenceToVideo', {
      clip: ['3', 0], vae: ['4', 0], audio_vae: ['5', 0], prompt: 'A cinematic continuous shot with consistent subjects and environment.',
      width: 1344, height: 768, length: 124, ref_image_size: 'match',
      ref_images: { ref_image_0: ['6', 0] },
    }, 'MiniMax H3 Reference Conditioning', 'minimax_h3_conditioning', descriptor),
    '10': node('RandomNoise', { noise_seed: 0 }, 'MiniMax H3 Noise', 'minimax_h3_noise', descriptor),
    '11': node('BasicGuider', { model: ['19', 0], conditioning: ['9', 0] }, 'MiniMax H3 Guidance', 'minimax_h3_guider', descriptor),
    '12': node('KSamplerSelect', { sampler_name: 'res_multistep' }, 'MiniMax H3 Sampler', 'minimax_h3_sampler', descriptor),
    '13': node('BasicScheduler', { model: ['19', 0], scheduler: 'simple', steps: 20, denoise: 1 }, 'MiniMax H3 Scheduler', 'minimax_h3_scheduler', descriptor),
    '14': node('SamplerCustomAdvanced', { noise: ['10', 0], guider: ['11', 0], sampler: ['12', 0], sigmas: ['13', 0], latent_image: ['9', 1] }, 'MiniMax H3 Sample', 'minimax_h3_sample', descriptor),
    '15': node('VAEDecode', { samples: ['14', 0], vae: ['4', 0] }, 'MiniMax H3 Video Decode', 'video_decode', descriptor),
    '16': node('VAEDecodeAudio', { samples: ['14', 0], vae: ['5', 0] }, 'MiniMax H3 Audio Decode', 'minimax_h3_audio_decode', descriptor),
    '17': node('CreateVideo', { images: ['15', 0], audio: ['16', 0], fps: 24 }, 'Create MiniMax H3 Reference Video', 'video_create', descriptor),
    '18': node('SaveVideo', { video: ['17', 0], filename_prefix: 'video/Umbra_MiniMaxH3_Reference', format: 'auto', codec: 'h264' }, 'Save MiniMax H3 Reference Video', 'video_output', descriptor),
  };
  graph['1']._meta = {
    ...graph['1']._meta,
    umbra_ui_pipeline: {
      feature: 'ref2vid', modelFamily: 'MiniMax H3', modelSources: ['unet'], priority: 100,
      defaults: {
        modelName: 'minimax_h3_ref2va_pruned_int8_convrot.safetensors',
        modelNamesBySource: { unet: 'minimax_h3_ref2va_pruned_int8_convrot.safetensors' },
        steps: 20, samplerName: 'res_multistep', scheduler: 'simple', width: 1344, height: 768,
      },
    },
  };
  return graph;
}

const workflows: Array<[string, PromptGraph]> = [
  ['[Umbra UI] WAN 2.2 Text to Video.json', buildWanWorkflow('text_to_video')],
  ['[Umbra UI] WAN 2.2 Image to Video.json', buildWanWorkflow('image_to_video')],
  ['[Umbra UI] LTX-2.3 Text to Video.json', buildLtxWorkflow('text_to_video')],
  ['[Umbra UI] LTX-2.3 Image to Video.json', buildLtxWorkflow('image_to_video')],
  ['[Umbra UI] LTX-2.5 Text to Video.json', buildLtx25Workflow('text_to_video')],
  ['[Umbra UI] LTX-2.5 Image to Video.json', buildLtx25Workflow('image_to_video')],
  ['[Umbra UI] MiniMax H3 Text to Video.json', buildMiniMaxH3Workflow('text_to_video')],
  ['[Umbra UI] MiniMax H3 Image to Video.json', buildMiniMaxH3Workflow('image_to_video')],
  ['[Umbra UI] MiniMax H3 Reference to Video.json', buildMiniMaxH3ReferenceWorkflow()],
];

// Ship standard-mode graphs; acceleration nodes are added only when requested.
for (const [, graph] of workflows) await applyMiniMaxH3Acceleration(graph);

for (const targetDir of TARGET_DIRS) {
  mkdirSync(targetDir, { recursive: true });
  for (const [fileName, graph] of workflows) {
    writeFileSync(join(targetDir, fileName), `${JSON.stringify(graph, null, 2)}\n`, 'utf8');
  }
}

console.log(`Generated ${workflows.length} Umbra UI video workflows in ${TARGET_DIRS.length} locations.`);
