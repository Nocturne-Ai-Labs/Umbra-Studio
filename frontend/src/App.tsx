import { comfyToolActions } from '@/lib/toolActionController';
/**
 * Main App Component
 * Migrated from Next.js app router to standard React + React Router
 */

import { Suspense, useEffect } from 'react';
import { BrowserRouter, Routes, Route } from 'react-router-dom';
import { StudioShell } from '@/components/layout/StudioShell';
import { DebugErrorBoundary } from '@/components/debug/DebugErrorBoundary';
import { ModalProvider } from '@/contexts/ModalContext';
import { DuplicateModalProvider } from '@/components/providers/DuplicateModalProvider';
import { Toaster } from '@/components/ui/Toaster';
import { NotificationCenter } from '@/components/ui/NotificationCenter';
import { ThemeProvider } from '@/components/ui/ThemeProvider';
import { IdleFrameCap } from '@/components/ui/IdleFrameCap';
import { lazyWorkspace } from '@/lib/lazyWorkspace';
import { RemoteAuthGate } from '@/components/layout/RemoteAuthGate';
import { RemoteTelemetryProbe } from '@/components/perf/RemoteTelemetryProbe';

const Workspace = lazyWorkspace('workspace', async () => ({
  default: (await import('@/components/layout/Workspace')).Workspace,
}));
const ConsoleViewer = lazyWorkspace('console-viewer', async () => ({
  default: (await import('@/components/modals/ConsoleViewer')).ConsoleViewer,
}));
const ReactGalleryWorkspace = lazyWorkspace('react-gallery', async () => ({
  default: (await import('@/components/layout/ReactGalleryWorkspace')).ReactGalleryWorkspace,
}));
const MangaStudio = lazyWorkspace('manga-studio', async () => ({
  default: (await import('@/features/manga/MangaStudio')).MangaStudio,
}));
const PowerPrompter = lazyWorkspace('power-prompter', async () => ({
  default: (await import('@/components/layout/PowerPrompter')).PowerPrompter,
}));

const AppLoadingFallback = ({ fullscreen = false }: { fullscreen?: boolean }) => (
  <div className={fullscreen ? 'h-screen w-screen bg-[var(--umbra-bg)]' : 'absolute inset-0 bg-[var(--umbra-bg)]'} />
);

export function App() {
  useEffect(() => comfyToolActions.attach(), []);
  const popoutMode = typeof window !== 'undefined'
    ? new URLSearchParams(window.location.search).get('umbraPopout')
    : null;

  if (popoutMode === 'manga') {
    return (
      <ThemeProvider>
        <DebugErrorBoundary>
          <RemoteAuthGate>
            <Suspense fallback={<AppLoadingFallback fullscreen />}>
              <MangaStudio />
            </Suspense>
          </RemoteAuthGate>
        </DebugErrorBoundary>
      </ThemeProvider>
    );
  }

  if (popoutMode === 'powerprompter') {
    return (
      <ThemeProvider>
        <DebugErrorBoundary>
          <ModalProvider>
            <DuplicateModalProvider>
              <IdleFrameCap />
              <RemoteAuthGate>
                <RemoteTelemetryProbe />
                <div className="h-screen w-screen bg-[var(--umbra-bg)] overflow-hidden">
                  <Suspense fallback={<AppLoadingFallback fullscreen />}>
                    <PowerPrompter />
                  </Suspense>
                </div>
              </RemoteAuthGate>
              <NotificationCenter />
              <Toaster />
            </DuplicateModalProvider>
          </ModalProvider>
        </DebugErrorBoundary>
      </ThemeProvider>
    );
  }

  if (popoutMode === 'library') {
    return (
      <ThemeProvider>
        <DebugErrorBoundary>
          <ModalProvider>
            <DuplicateModalProvider>
              <IdleFrameCap />
              <RemoteAuthGate>
                <RemoteTelemetryProbe />
                <div className="h-screen w-screen bg-[var(--umbra-bg)] overflow-hidden">
                  <Suspense fallback={<AppLoadingFallback fullscreen />}>
                    <ReactGalleryWorkspace />
                  </Suspense>
                </div>
              </RemoteAuthGate>
              <NotificationCenter />
              <Toaster />
            </DuplicateModalProvider>
          </ModalProvider>
        </DebugErrorBoundary>
      </ThemeProvider>
    );
  }

  return (
    <DebugErrorBoundary>
      <ModalProvider>
        <DuplicateModalProvider>
          <IdleFrameCap />
          <RemoteAuthGate>
            <RemoteTelemetryProbe />
            <BrowserRouter>
              <StudioShell>
                <Suspense fallback={<AppLoadingFallback />}>
                  <Routes>
                    {/* Main workspace */}
                    <Route path="/" element={<Workspace />} />

                    {/* Console page */}
                    <Route
                      path="/console"
                      element={
                        <div className="h-screen w-screen bg-[#050508] p-4">
                          <ConsoleViewer />
                        </div>
                      }
                    />
                  </Routes>
                </Suspense>
              </StudioShell>
              <Toaster />
            </BrowserRouter>
          </RemoteAuthGate>
          <NotificationCenter />
        </DuplicateModalProvider>
      </ModalProvider>
    </DebugErrorBoundary>
  );
}
