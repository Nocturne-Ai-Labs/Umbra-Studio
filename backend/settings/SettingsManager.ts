import { constants, readFileSync, writeFileSync, existsSync, mkdirSync, copyFileSync } from 'fs';
import { join, resolve } from 'path';
import { generationRules } from '../native/GenerationRules';

const ROOT = '${PROJECT_ROOT}';
const sections = ['app', 'paths', 'servers', 'training'];
const shape = (value: unknown) => value === undefined ? 0 : value && typeof value === 'object' && !Array.isArray(value) ? 1 : 2;

export interface UmbraSettings {
    paths: {
        comfyui: string;
        galleryDl: string;
        dreambooth: string;
        datasets: string;
        outputs: string;
        models: string;
    };
    servers: {
        comfyui: { host: string; port: number };
        umbrabridge: { host: string; port: number };
    };
    training: {
        dreamboothPath: string;
    };
    app: Record<string, unknown>;
}

class SettingsManager {
    private settings: UmbraSettings;
    private settingsPath: string;
    private projectRoot: string;
    private bundledProjectRoot: string;
    private bundledSettingsPath: string;
    private settingsLoaded = false;
    private rawFile = '';
    private readonly windowsPrefix?: RegExp;

    constructor() {
        // Bun inlines this module into UmbraServer.js in portable builds.
        // Resolve from the module directory only for the unbundled sources.
        this.bundledProjectRoot = /[\\/]backend[\\/]settings$/i.test(import.meta.dir)
            ? resolve(import.meta.dir, '../..') : import.meta.dir;
        const runtimeRoot = String(process.env.UMBRA_ROOT || '').trim();
        this.projectRoot = runtimeRoot ? resolve(runtimeRoot) : this.bundledProjectRoot;
        if (process.platform === 'win32') {
            this.windowsPrefix = new RegExp('^' + this.projectRoot.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
        }
        this.settingsPath = join(this.projectRoot, 'User', 'Config', 'settings.json');
        this.bundledSettingsPath = join(this.bundledProjectRoot, 'User', 'Config', 'settings.json');
        // Importing runtime paths in an auxiliary worker must never rewrite
        // configuration or create files during recovery.
        this.settings = this.loadSettings();
    }

    initialize(createIfMissing: boolean) {
        const separate = this.projectRoot !== this.bundledProjectRoot;
        const missing = createIfMissing && !existsSync(this.settingsPath);
        const plan = generationRules().settingsBootstrap(+createIfMissing, +!missing, +separate,
            +(missing && separate && existsSync(this.bundledSettingsPath)));
        if (plan) {
            mkdirSync(join(this.projectRoot, 'User', 'Config'), { recursive: true });
            if (plan === 2) {
                try { copyFileSync(this.bundledSettingsPath, this.settingsPath, constants.COPYFILE_EXCL); }
                catch (err) { console.warn('[SettingsManager] Failed to migrate bundled settings:', err); }
            }
            if (!existsSync(this.settingsPath)) {
                const raw = this.serialize(this.buildDefaultSettings());
                try { writeFileSync(this.settingsPath, raw, { encoding: 'utf8', flag: 'wx' }); }
                catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; }
            }
        }
        this.settings = this.loadSettings();
    }

    private serialize(settings: UmbraSettings, original: Record<string, unknown> = {}) {
        const document = { ...original, ...settings };
        const root = this.projectRoot, prefix = this.windowsPrefix;
        const { runtimeScope } = generationRules();
        // JSON visits a top-level property before its descendants. Only
        // transform managed sections. Unrecognized sections stay verbatim.
        let managed = false;
        return JSON.stringify(document, function (key, value) {
            if (this === document) managed = Object.hasOwn(settings, key);
            if (!managed || typeof value !== 'string' || value.length < root.length) return value;
            const matches = prefix ? prefix.test(value) : value.startsWith(root);
            return runtimeScope(3, +matches, root.length, value.length, value.charCodeAt(root.length))
                ? ROOT + value.slice(root.length) : value;
        }, 2);
    }

    private buildDefaultSettings(): UmbraSettings {
        return {
            paths: {
                comfyui: join(this.projectRoot, 'Tools', 'ComfyUI'),
                galleryDl: 'gallery-dl',
                dreambooth: join(this.projectRoot, 'Tools', 'dreambooth'),
                datasets: join(this.projectRoot, 'User', 'Datasets'),
                outputs: join(this.projectRoot, 'User', 'Outputs'),
                models: join(this.projectRoot, 'User', 'Models')
            },
            servers: {
                comfyui: { host: '127.0.0.1', port: 8188 },
                umbrabridge: { host: '127.0.0.1', port: 8212 }
            },
            training: {
                dreamboothPath: join(this.projectRoot, 'Tools', 'dreambooth')
            },
            app: {}
        };
    }

    private mergeWithDefaults(settings: Partial<UmbraSettings>): UmbraSettings {
        const defaults = this.buildDefaultSettings();
        return {
            paths: {
                ...defaults.paths,
                ...(settings.paths || {})
            },
            servers: {
                comfyui: {
                    ...defaults.servers.comfyui,
                    ...(settings.servers?.comfyui || {})
                },
                umbrabridge: {
                    ...defaults.servers.umbrabridge,
                    ...(settings.servers?.umbrabridge || {})
                }
            },
            training: {
                ...defaults.training,
                ...(settings.training || {})
            },
            app: {
                ...defaults.app,
                ...settings.app
            }
        };
    }

    private loadSettings(): UmbraSettings {
        try {
            if (!existsSync(this.settingsPath)) {
                this.rawFile = '';
                this.settingsLoaded = true;
                return this.buildDefaultSettings();
            }

            const raw = readFileSync(this.settingsPath, 'utf-8');
            const parsed = JSON.parse(raw.replace(/^\uFEFF/, ''), (_, value) =>
                typeof value === 'string' && value.includes(ROOT)
                    ? value.replaceAll(ROOT, () => this.projectRoot) : value);
            const issue = generationRules().settingsDocument(shape(parsed), shape(parsed?.app),
                shape(parsed?.paths), shape(parsed?.servers), shape(parsed?.training));
            if (issue === 1) throw new Error('Settings must contain a JSON object.');
            if (issue) throw new Error('Invalid settings section ' + sections[issue - 2] + '.');
            this.rawFile = raw;
            const merged = this.mergeWithDefaults(parsed);
            this.settingsLoaded = true;
            return merged;
        } catch (err) {
            this.settingsLoaded = false;
            console.error('[SettingsManager] Failed to load settings:', err);
            // Preserve unreadable settings for recovery instead of overwriting them.
            return this.buildDefaultSettings();
        }
    }

    // A staged patch has no visible side effects. Only publish the in-memory
    // values after Blood confirms both the database and portable files.
    prepareAppSettings(patch: Record<string, unknown>, expected: string) {
        this.assertCurrent(expected);
        const next = { ...this.settings, app: { ...this.settings.app, ...patch } };
        const original = expected ? JSON.parse(expected.replace(/^\uFEFF/, '')) : {};
        const raw = this.serialize(next, original);
        return {
            app: next.app,
            raw,
            publish: () => {
                this.settings = next;
                this.rawFile = raw;
            },
        };
    }

    assertCurrent(expected: string) {
        if (!this.settingsLoaded || expected.replace(/^\uFEFF/, '') !== this.rawFile.replace(/^\uFEFF/, '')) {
            throw new Error('settings.json changed outside Studio. Restart Studio to load the saved configuration.');
        }
    }

    getSettings(): UmbraSettings {
        return this.settings;
    }

    getAppSettings(): Record<string, unknown> {
        return { ...(this.settings.app || {}) };
    }

}

export const settingsManager = new SettingsManager();
