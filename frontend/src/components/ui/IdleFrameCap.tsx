'use client';

import { useEffect } from 'react';

import { useStore } from '@/store/useStore';

// Limit Studio decoration, never the browser's animation clock. Playback,
// preview canvases, live progress indicators and generation keep their timing.
const decorative = new Set([
  'sidebar-glow-pulse', 'sidebar-icon-breathe', 'pulse-subtle', 'folder-pinned-glow',
]);
const activity = ['pointermove', 'pointerdown', 'keydown', 'wheel', 'touchstart', 'input', 'focus'];

export function IdleFrameCap() {
  const enabled = useStore(state => state.appSettings['ui.idleFrameCapEnabled']);
  const fps = useStore(state => state.appSettings['ui.idleFrameCapFps']);
  const seconds = useStore(state => state.appSettings['ui.idleFrameCapIdleTime']);

  useEffect(() => {
    if (!enabled || typeof document.getAnimations !== 'function') return;
    const interval = Math.ceil(1000 / Math.max(1, Math.min(60, Number(fps) || 18)));
    const idleMs = Math.min(2_147_483_647, Math.max(1, Number(seconds) || 3) * 1000);
    const frozen = new Map<Animation, { offset: number; start: number }>();
    const root = document.documentElement;
    let lastActivity = performance.now();
    let idle = false;
    let timer = 0;
    let ticker = 0;
    const track = (animation: Animation, now: number) => {
      if (!('animationName' in animation) || !decorative.has(String(animation.animationName)) ||
          animation.playState !== 'running' || typeof animation.currentTime !== 'number' ||
          animation.effect?.getTiming().iterations !== Infinity || frozen.has(animation)) return;
      frozen.set(animation, { offset: animation.currentTime, start: now });
      animation.pause();
    };
    const tick = () => {
      const now = performance.now();
      for (const [animation, clock] of frozen) {
        if (animation.playState !== 'paused') { frozen.delete(animation); continue; }
        animation.currentTime = clock.offset + (now - clock.start) * animation.playbackRate;
      }
      if (!frozen.size) { window.clearInterval(ticker); ticker = 0; }
    };
    const startTicker = () => {
      if (!ticker && !document.hidden && frozen.size) ticker = window.setInterval(tick, interval);
    };
    const onAnimationStart = (event: AnimationEvent) => {
      if (!idle || !decorative.has(event.animationName) || !(event.target instanceof Element)) return;
      const now = performance.now();
      for (const animation of event.target.getAnimations()) track(animation, now);
      startTicker();
    };
    const checkIdle = () => {
      const now = performance.now();
      const remaining = lastActivity + idleMs - now;
      if (!document.hidden && remaining > 0) {
        timer = window.setTimeout(checkIdle, remaining);
        return;
      }
      idle = true;
      root.setAttribute('data-umbra-idle-fps-cap', String(fps));
      for (const animation of document.getAnimations()) track(animation, now);
      startTicker();
    };
    const restore = () => {
      window.clearTimeout(timer);
      window.clearInterval(ticker);
      ticker = 0;
      idle = false;
      root.removeAttribute('data-umbra-idle-fps-cap');
      for (const animation of frozen.keys()) {
        if (animation.playState === 'paused') animation.play();
      }
      frozen.clear();
    };
    const wake = () => {
      if (document.hidden) return;
      lastActivity = performance.now();
      if (!idle) return;
      restore();
      timer = window.setTimeout(checkIdle, idleMs);
    };
    const visibility = () => {
      if (!document.hidden) { wake(); return; }
      window.clearTimeout(timer);
      window.clearInterval(ticker);
      ticker = 0;
      checkIdle();
    };
    for (const event of activity) window.addEventListener(event, wake, { capture: true, passive: true });
    document.addEventListener('animationstart', onAnimationStart, true);
    document.addEventListener('visibilitychange', visibility);
    checkIdle();
    return () => {
      for (const event of activity) window.removeEventListener(event, wake, true);
      document.removeEventListener('animationstart', onAnimationStart, true);
      document.removeEventListener('visibilitychange', visibility);
      restore();
    };
  }, [enabled, fps, seconds]);

  return null;
}
