import { stat } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { generationRules } from './GenerationRules';

const enum Platform { Windows, Mac, Unix }
const enum Mode { Folder, Image, Video, Media, Open, Reveal, Kind }
const enum Step { Start, Picker, Explorer, Probes, Title, Diagnostic }
const enum Result { Cancel, Accept, Retry, Fail, Highlight }
const enum Flag { Failed = 1, MacCancel = 2, Aborted = 4, Retried = 8 }
const enum Field { Title, Filter, Extensions }

// One bounded synchronous workspace. Pages are unpacked before yielding to
// the filesystem, and no view survives an allocation by another adapter.
const capacity = 32768;
const spanSlots = capacity / 2;
let address: number | undefined;
function page() {
  const api = generationRules();
  address ??= api.blood_alloc(capacity * 2 + spanSlots * 4, 16);
  return { api, text: address, spans: address + capacity * 2 };
}

function field(mode: Mode, name: Field) {
  const { api, text } = page();
  const size = api.hostSelectionField(text, 256, mode, name);
  if (!size || size > 256) throw new Error('Invalid system picker field.');
  return Buffer.from(api.memory.buffer, text, size).toString('ascii');
}

export function mediaSourceExtensions() {
  return {
    images: new Set(field(Mode.Image, Field.Extensions).split(' ')),
    videos: new Set(field(Mode.Video, Field.Extensions).split(' ')),
  };
}

function limit(step: Step) {
  return generationRules().hostSelectionStep(step, 0, 0, 0, 0);
}
export const selectionProbeLimit = () => limit(Step.Probes);

function scan(value: string, platform: Platform, mode: Mode) {
  const { api, text, spans } = page();
  if (value.length > capacity) throw new Error('System picker path too long.');
  const input = new Uint16Array(api.memory.buffer, text, value.length);
  for (let i = 0; i < value.length; i++) input[i] = value.charCodeAt(i);
  const count = api.hostSelectionPage(text, value.length, spans, spanSlots, platform, mode);
  return { api, spans, count };
}

function requestedKind(value: unknown): Mode {
  // A media kind is an exact, case-sensitive string. Never coerce objects.
  const kind = typeof value === 'string' && value.length <= 5 ? value : '';
  return scan(kind, Platform.Unix, Mode.Kind).count;
}

function unpack(value: string, platform: Platform, mode: Mode) {
  const { api, spans, count } = scan(value, platform, mode);
  if (count < 0 || count > spanSlots || count % 2) throw new Error('The selected output folder is no longer available.');
  const offsets = new Uint32Array(api.memory.buffer, spans, count);
  const paths: string[] = [];
  for (let i = 0; i < count; i += 2) paths.push(value.slice(offsets[i], offsets[i + 1]));
  return paths;
}

function* selectionPages(output: string, platform: Platform, mode: Mode) {
  for (let from = 0; from < output.length;) {
    let end = Math.min(output.length, from + capacity);
    if (end < output.length) end = output.lastIndexOf('\n', end - 1) + 1;
    if (end <= from) {
      // One malformed row cannot consume the next page or be interpreted
      // as two separate paths. A genuine OS path fits in 32K UTF-16 units.
      end = output.indexOf('\n', from);
      if (end < 0) end = output.length;
      const row = output.slice(from, end).trim();
      if (row.length <= capacity) yield unpack(row, platform, mode);
      from = end + 1;
    } else {
      yield unpack(output.slice(from, end), platform, mode);
      from = end;
    }
  }
}

// Fixed scripts only. Titles, filters and paths are process-local data,
// including quotes, punctuation and newlines supplied by the user.
const windowsFolder = `Add-Type -AssemblyName System.Windows.Forms
$dialog = New-Object System.Windows.Forms.FolderBrowserDialog
try {
  $dialog.Description = $env:UMBRA_PICKER_TITLE
  $dialog.ShowNewFolderButton = $true
  $dialog.SelectedPath = $env:UMBRA_PICKER_START
  if ($dialog.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) {
    [Console]::OutputEncoding = [System.Text.Encoding]::UTF8
    Write-Output $dialog.SelectedPath
  }
} finally { $dialog.Dispose() }`;

const windowsFiles = `Add-Type -AssemblyName System.Windows.Forms
$owner = New-Object System.Windows.Forms.Form
$dialog = New-Object System.Windows.Forms.OpenFileDialog
try {
  $owner.TopMost = $true
  $owner.ShowInTaskbar = $false
  $owner.StartPosition = [System.Windows.Forms.FormStartPosition]::CenterScreen
  $owner.Size = New-Object System.Drawing.Size(1, 1)
  $owner.Show()
  $dialog.Title = $env:UMBRA_PICKER_TITLE
  $dialog.InitialDirectory = $env:UMBRA_PICKER_START
  $dialog.Filter = $env:UMBRA_PICKER_FILTER
  $dialog.Multiselect = $true
  $dialog.CheckFileExists = $true
  $owner.Activate()
  if ($dialog.ShowDialog($owner) -eq [System.Windows.Forms.DialogResult]::OK) {
    [Console]::OutputEncoding = [System.Text.Encoding]::UTF8
    $dialog.FileNames | ForEach-Object { Write-Output $_ }
  }
} finally {
  $dialog.Dispose()
  $owner.Close()
  $owner.Dispose()
}`;

const macStart = `set pickerTitle to system attribute "UMBRA_PICKER_TITLE"
set startDir to system attribute "UMBRA_PICKER_START"
`;
const macFolder = macStart + 'POSIX path of (choose folder with prompt pickerTitle default location POSIX file startDir)';
const macFiles = macStart + `set chosenFiles to choose file with prompt pickerTitle default location POSIX file startDir with multiple selections allowed
set selectedPaths to ""
repeat with chosenFile in chosenFiles
  set selectedPaths to selectedPaths & (POSIX path of chosenFile) & linefeed
end repeat
return selectedPaths`;

type PickerProcess = Pick<Bun.Subprocess<'ignore', 'pipe', 'pipe'>, 'exited' | 'stdout' | 'stderr'>;
export type SelectionHost = {
  platform: string;
  resolve(path: string): string;
  dirname(path: string): string;
  stat(path: string): Promise<{ isDirectory(): boolean; isFile(): boolean }>;
  picker(args: string[], data?: Record<string, string>): PickerProcess;
  open(args: string[]): Promise<number>;
};

const desktop: SelectionHost = {
  platform: process.platform, resolve, dirname, stat,
  picker: (args, data) => Bun.spawn(args, {
    stdin: 'ignore', stdout: 'pipe', stderr: 'pipe',
    ...(data && { env: { ...process.env, ...data } }),
  }),
  open: args => Bun.spawn(args, { stdout: 'ignore', stderr: 'ignore' }).exited,
};

function command(platform: Platform, mode: Mode, retry: boolean, path: string, title = '', folder = '') {
  const { api, text } = page();
  const size = api.hostSelectionCommand(text, 256, platform, mode, +retry);
  if (!size || size > 256) throw new Error('Invalid system picker command.');
  const plan = Buffer.from(api.memory.buffer, text, size).toString('ascii').split('|');
  let data: Record<string, string> | undefined;
  const args = plan.map(word => {
    switch (word) {
      case '@path': return path;
      case '@title': return title;
      case '@folder': return folder;
      case '@winFile': return path.replace(/\//g, '\\');
      case '@winFolder': return folder.replace(/\//g, '\\');
      case '@prompt': return `--title=${title}`;
      case '@location': return `--filename=${path}/`;
      case '@uri': return `array:string:${pathToFileURL(path)}`;
      case '@script': {
        data = { UMBRA_PICKER_TITLE: title, UMBRA_PICKER_START: path };
        if (platform === Platform.Mac) return mode === Mode.Folder ? macFolder : macFiles;
        if (mode === Mode.Folder) return windowsFolder;
        data.UMBRA_PICKER_FILTER = field(mode, Field.Filter);
        return windowsFiles;
      }
      default: return word;
    }
  });
  return { args, data };
}

export class HostSelection {
  private readonly platform: Platform;

  constructor(private readonly host: SelectionHost = desktop) {
    this.platform = host.platform === 'win32' ? Platform.Windows : host.platform === 'darwin' ? Platform.Mac : Platform.Unix;
  }

  private async start(mode: Mode, requested: string | undefined, fallback: string) {
    const target = requested ? await this.host.stat(requested).catch(() => null) : null;
    const flags = +!!target | (+!!target?.isDirectory() << 1);
    switch (generationRules().hostSelectionStep(Step.Start, this.platform, mode, flags, 0)) {
      case 1: return requested!;
      case 2: return this.host.dirname(requested!);
      default: return fallback;
    }
  }

  private async pick(mode: Mode, start: string, title: string, signal?: AbortSignal) {
    const step = generationRules().hostSelectionStep;
    if (signal?.aborted) return '';
    if (start.includes('\0') || title.includes('\0')) throw new Error('Invalid system picker argument.');
    for (const retry of [false, true]) {
      const { args, data } = command(this.platform, mode, retry, start, title);
      const flags = retry ? Flag.Retried : 0;
      let proc: PickerProcess;
      try {
        proc = this.host.picker(args, data);
      } catch (error) {
        if (step(Step.Picker, this.platform, mode, flags | Flag.Failed, 0) === Result.Retry) continue;
        throw error;
      }
      const [exit, output, diagnostic] = await Promise.all([
        proc.exited, new Response(proc.stdout).text(), new Response(proc.stderr).text(),
      ]);
      const evidence = flags | (diagnostic.includes('(-128)') ? Flag.MacCancel : 0) | (signal?.aborted ? Flag.Aborted : 0);
      const decision = step(Step.Picker, this.platform, mode, evidence, exit);
      if (decision === Result.Cancel) return '';
      if (decision === Result.Accept) return output;
      const reason = diagnostic.trim().slice(0, limit(Step.Diagnostic)) || 'No diagnostic output.';
      throw new Error(`System picker failed (${exit}): ${reason}`);
    }
    return '';
  }

  async files(body: Record<string, unknown>, fallback: string, signal?: AbortSignal): Promise<string[]> {
    if (signal?.aborted) return [];
    const mode = requestedKind(body.kind);
    const requested = String(body.startDir || '').trim();
    const start = await this.start(mode, requested ? this.host.resolve(requested) : '', fallback);
    const output = await this.pick(mode, start, field(mode, Field.Title), signal);
    const files: string[] = [];
    const width = selectionProbeLimit();
    for (const paths of selectionPages(output, this.platform, mode)) {
      for (let offset = 0; offset < paths.length; offset += width) {
        if (signal?.aborted) return [];
        const chunk = paths.slice(offset, offset + width);
        const stats = await Promise.all(chunk.map(path => this.host.stat(path).catch(() => null)));
        for (let i = 0; i < chunk.length; i++) if (stats[i]?.isFile()) files.push(chunk[i]);
      }
    }
    return signal?.aborted ? [] : files;
  }

  private async chooseFolder(start: string, title: string, signal?: AbortSignal) {
    const output = await this.pick(Mode.Folder, start, title, signal);
    if (!output) return null;
    const [selected] = unpack(output.length > capacity ? output.trim() : output, this.platform, Mode.Folder);
    if (!selected) return null;
    const fullPath = this.host.resolve(selected);
    const folder = await this.host.stat(fullPath).catch(() => null);
    if (signal?.aborted) return null;
    if (!folder?.isDirectory()) throw new Error('The selected output folder is no longer available.');
    return fullPath;
  }

  async folder(body: Record<string, unknown>, defaultTitle: string, fallback: string,
    resolveStart: (path: string) => string | undefined, signal?: AbortSignal) {
    if (signal?.aborted) return null;
    const requested = String(body.startDir || '').trim();
    const title = String(body.title || defaultTitle).trim().slice(0, limit(Step.Title)) || defaultTitle;
    const start = await this.start(Mode.Folder, requested ? resolveStart(requested) : '', fallback);
    return this.chooseFolder(start, title, signal);
  }

  // Migration accepts a portable path verbatim. Only the result is
  // resolved and checked, then the onboarding service verifies the source.
  migration(body: Record<string, unknown>, fallback: string, signal?: AbortSignal) {
    const start = String(body.startDir || fallback).trim() || fallback;
    return this.chooseFolder(start, 'Select Previous Umbra Studio Folder', signal);
  }

  async reveal(path: string, target: { isDirectory(): boolean }) {
    const mode = target.isDirectory() ? Mode.Open : Mode.Reveal;
    const folder = mode === Mode.Open ? path : this.host.dirname(path);
    for (const retry of [false, true]) {
      const { args } = command(this.platform, mode, retry, path, '', folder);
      let flags = retry ? Flag.Retried : 0;
      let exit = 0;
      try { exit = await this.host.open(args); } catch { flags |= Flag.Failed; }
      const decision = generationRules().hostSelectionStep(Step.Explorer, this.platform, mode, flags, exit);
      if (decision === Result.Retry) continue;
      return { opened: decision !== Result.Cancel, highlighted: decision === Result.Highlight };
    }
    return { opened: false, highlighted: false };
  }
}

export const hostSelection = new HostSelection();
