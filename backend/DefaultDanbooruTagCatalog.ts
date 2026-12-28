import { existsSync } from 'node:fs';
import { withCsvScanner } from './powerPrompterCsv';
import { dirname, join } from 'node:path';

const CATALOG_FILE_NAME = 'UmbraDanbooruTagsv1.csv';

// Only exact stock files are replaced. User-edited catalogs are always preserved.
const LEGACY_STOCK_CATALOG_HASHES = new Set([
  'e4db1b196245bbc7e3e1f361b79a1c350e5814ddeefcde30fa7c3bd9ec4e774f',
  'e93330fa1ef3248aed43e845e4c36888941e964c7e446f46fa52b724c16352f8',
]);
const LEGACY_STOCK_ALIAS_HASHES = new Set([
  'bc393d0d905bdb814b6de25c6e2787d948685ad56ecb4c0760d0d294ff203600',
]);

export type DefaultDanbooruTagCatalogMigration = {
  action: 'installed' | 'replaced-stock' | 'current' | 'preserved-custom' | 'missing-bundled';
  bundledPath: string;
  userPath: string;
  removedLegacyAlias: boolean;
};

function resolveBundledCatalog(sourceDir: string, runtimeRoot: string): string {
  const candidates = [
    join(sourceDir, 'defaults', 'PowerPrompter', 'CSV', 'tags', CATALOG_FILE_NAME),
    join(runtimeRoot, 'resources', 'app', 'defaults', 'PowerPrompter', 'CSV', 'tags', CATALOG_FILE_NAME),
    join(runtimeRoot, 'defaults', 'PowerPrompter', 'CSV', 'tags', CATALOG_FILE_NAME),
  ];
  return candidates.find((candidate) => existsSync(candidate)) || candidates[0];
}

export async function ensureDefaultDanbooruTagCatalog(input: {
  userDir: string;
  sourceDir: string;
  runtimeRoot: string;
  legacyStockCatalogHashes?: ReadonlySet<string>;
  legacyStockAliasHashes?: ReadonlySet<string>;
}): Promise<DefaultDanbooruTagCatalogMigration> {
  const bundledPath = resolveBundledCatalog(input.sourceDir, input.runtimeRoot);
  const userPath = join(input.userDir, 'PowerPrompter', 'CSV', 'tags', CATALOG_FILE_NAME);
  const result = await withCsvScanner(scanner =>
    scanner.request<Pick<DefaultDanbooruTagCatalogMigration, 'action' | 'removedLegacyAlias'>>({
      action: 'install', path: bundledPath, directory: dirname(userPath),
      catalogs: [...(input.legacyStockCatalogHashes ?? LEGACY_STOCK_CATALOG_HASHES)],
      aliases: [...(input.legacyStockAliasHashes ?? LEGACY_STOCK_ALIAS_HASHES)],
    }));
  return { ...result, bundledPath, userPath };
}
