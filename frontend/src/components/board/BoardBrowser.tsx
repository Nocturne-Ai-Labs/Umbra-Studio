import { UmbraSelectControl } from '@/components/ui/UmbraSelectControl';
import { useEffect, useState } from 'react';
import { BarChart3, Combine, Database, Search, Download, FolderOpen, GraduationCap, WandSparkles } from 'lucide-react';
import { SearchTab } from './SearchTab';
import { DownloadsTab } from './DownloadsTab';
import { DatasetsTab } from './DatasetsTab';
import { TagCorpusTab } from './TagCorpusTab';
import { DanbooruDatasetGeneratorTab } from './DanbooruDatasetGeneratorTab';
import { WildcardGeneratorTab } from './WildcardGeneratorTab';
import { TrainingWorkspace } from './TrainingWorkspace';
import { ModelMergeTab } from './ModelMergeTab';
import { useBoardStore } from './hooks/useBoardStore';
import type { BooruPost } from './types';
import { logDiagnostic } from '@/lib/diagnostics';

type Tab = 'search' | 'corpus' | 'wildcards' | 'generator' | 'downloads' | 'datasets' | 'aitoolkit' | 'merge';

export function BoardBrowser({ isActive: workspaceActive }: { isActive: boolean }) {
  const [activeTab, setActiveTab] = useState<Tab>(() => {
    try {
      const requestedTab = window.sessionStorage.getItem('umbra:data-forge-tab');
      if (requestedTab === 'corpus' || requestedTab === 'research') {
        window.sessionStorage.removeItem('umbra:data-forge-tab');
        return 'corpus';
      }
    } catch {
      // Default to search when session storage is unavailable.
    }
    return 'search';
  });
  const [aitoolkitVisited, setAIToolkitVisited] = useState(false);
  const { addToDownloadQueue, downloadQueue } = useBoardStore();

  // Handle download from search - now supports multiple concepts
  const handleDownload = (posts: BooruPost[], dataset: string, concepts: string[]) => {
    logDiagnostic('[Board] handleDownload called:', { posts: posts.length, dataset, concepts }, 'log');

    // Create download items for each post to each enabled concept
    const items: { post: BooruPost; dataset: string; concept: string }[] = [];
    for (const post of posts) {
      for (const concept of concepts) {
        items.push({ post, dataset, concept });
      }
    }

    logDiagnostic('[Board] Adding to queue:', { items: items.length }, 'log');
    addToDownloadQueue(items);
    setActiveTab('downloads');
  };

  // Badge count for downloads
  const pendingDownloads = downloadQueue.filter(
    i => i.status === 'queued' || i.status === 'downloading'
  ).length;

  useEffect(() => {
    if (activeTab === 'aitoolkit') setAIToolkitVisited(true);
  }, [activeTab]);

  useEffect(() => {
    const handleOpenTab = (event: Event) => {
      const requestedTab = (event as CustomEvent<{ tab?: string }>).detail?.tab;
      if (requestedTab === 'corpus' || requestedTab === 'research') setActiveTab('corpus');
    };
    window.addEventListener('umbra:data-forge-open-tab', handleOpenTab);
    return () => window.removeEventListener('umbra:data-forge-open-tab', handleOpenTab);
  }, []);

  const tabs: { id: Tab; label: string; icon: typeof Search; badge?: number }[] = [
    { id: 'search', label: 'Booru downloader', icon: Search },
    { id: 'downloads', label: 'Downloads', icon: Download, badge: pendingDownloads },
    { id: 'datasets', label: 'Datasets', icon: FolderOpen },
    { id: 'aitoolkit', label: 'Training', icon: GraduationCap },
    { id: 'corpus', label: 'Tag Corpus', icon: BarChart3 },
    { id: 'wildcards', label: 'Wildcard Generator', icon: WandSparkles },
    { id: 'merge', label: 'Model Merge', icon: Combine },
    { id: 'generator', label: 'Danbooru Dataset Generator', icon: Database },
  ];

  return (
    <div
      data-umbra-data-forge-root
      className="h-full min-h-0 min-w-0 flex flex-col bg-[var(--umbra-bg)] text-[var(--umbra-text)]"
      style={{ fontFamily: 'var(--font-family)' }}
    >
      <div data-umbra-data-forge-mobile-tabs>
        <UmbraSelectControl
          value={activeTab}
          onChange={(event) => setActiveTab(event.target.value as Tab)}
          aria-label="Data Forge workspace"
        >
          {tabs.map(tab => (
            <option key={tab.id} value={tab.id}>
              {tab.label}{tab.badge ? ` (${tab.badge})` : ''}
            </option>
          ))}
        </UmbraSelectControl>
      </div>

      {/* Tab bar */}
      <div
        data-umbra-data-forge-tabs
        className="glass-panel flex-shrink-0 flex items-center gap-1 overflow-x-auto rounded-none border-x-0 border-t-0 px-2.5 py-1.5"
      >
        {tabs.map(tab => {
          const Icon = tab.icon;
          const isActive = activeTab === tab.id;

          return (
            <button
              key={tab.id}
              type="button"
              aria-pressed={isActive}
              onClick={() => setActiveTab(tab.id)}
              className="forge-button whitespace-nowrap"
            >
              <Icon className="w-3.5 h-3.5" />
              {tab.label}
              {tab.badge !== undefined && tab.badge > 0 && (
                <span className={`ml-1 rounded border px-1.5 py-0.5 text-[10px] ${
                  isActive ? 'border-[var(--umbra-accent)] bg-[var(--umbra-accent-glow)]' : 'border-white/15 bg-white/5 text-zinc-300'
                }`}>
                  {tab.badge}
                </span>
              )}
            </button>
          );
        })}

        <div className="flex-1" />
      </div>

      {/* Tab content */}
      <div className="relative flex-1 min-h-0">
        {activeTab === 'search' && <SearchTab onDownload={handleDownload} />}
        {activeTab === 'corpus' && <TagCorpusTab />}
        {activeTab === 'wildcards' && <WildcardGeneratorTab onOpenCorpus={() => setActiveTab('corpus')} />}
        {activeTab === 'merge' && <ModelMergeTab />}
        {activeTab === 'generator' && <DanbooruDatasetGeneratorTab />}
        {activeTab === 'downloads' && <DownloadsTab />}
        {activeTab === 'datasets' && <DatasetsTab />}
        {aitoolkitVisited && (
          <div
            className="absolute inset-0"
            aria-hidden={activeTab !== 'aitoolkit'}
            style={{
              visibility: activeTab === 'aitoolkit' ? 'visible' : 'hidden',
              pointerEvents: activeTab === 'aitoolkit' ? 'auto' : 'none',
            }}
          >
            <TrainingWorkspace isActive={workspaceActive && activeTab === 'aitoolkit'} />
          </div>
        )}
      </div>
    </div>
  );
}

// Re-export for convenience
export { useBoardStore } from './hooks/useBoardStore';
export type { BooruPost, Dataset, Concept, DatasetImage } from './types';
