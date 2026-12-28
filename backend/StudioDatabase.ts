import { join, resolve } from 'node:path';

// Keep the installed filename. Gallery, editor, model library, downloads,
// preferences and the Data Forge search index all use this application database.
export const STUDIO_DB_RELATIVE_PATH = join('User', 'Config', 'GalleryDb.db');
export const studioDatabasePath = (root: string) => resolve(root, STUDIO_DB_RELATIVE_PATH);
