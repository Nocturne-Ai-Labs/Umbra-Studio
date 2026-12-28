import { generationRules } from './native/GenerationRules';
import { outputSegment } from './native/OutputName';

export const UMBRA_UI_TXT2IMG_OUTPUT_FOLDER = 'Umbra UI/txt2img';

export interface UmbraUiPrompterOutputLayout {
  outputFolder: string;
  saveToDateFolder: true;
  saveToSetSubfolder: true;
  setSubfolder: string;
  styleSubfolder: string;
  saveImageFilenamePrefix: string;
}

export function resolveUmbraUiPrompterOutputLayout(options: {
  queueOrigin: unknown;
  outputMode: unknown;
  promptSetId: unknown;
  outputSubfolder: unknown;
  dateFolder: string;
  pinnedOutputFolder?: string;
}): UmbraUiPrompterOutputLayout | null {
  const prompter = String(options.queueOrigin || '').trim() === 'power_prompter';
  const image = prompter && String(options.outputMode || '').trim().toLowerCase() === 'txt2img';
  const promptSetId = generationRules().outputLayout(+prompter, +image, image ? Number(options.promptSetId) : 0);
  if (!promptSetId) return null;
  const setSubfolder = `Set ${promptSetId}`;
  const styleSubfolder = outputSegment(String(options.outputSubfolder || '').trim(), 'style');
  const dateFolder = outputSegment(String(options.dateFolder || '').trim(), 'style');
  // The caller validates pinned roots against Gallery settings before compiling.
  const outputFolder = options.pinnedOutputFolder || UMBRA_UI_TXT2IMG_OUTPUT_FOLDER;
  const relativeParts = [outputFolder.replace(/\\/g, '/').replace(/\/$/, ''), dateFolder, setSubfolder, styleSubfolder].filter(Boolean);

  return {
    outputFolder,
    saveToDateFolder: true,
    saveToSetSubfolder: true,
    setSubfolder,
    styleSubfolder,
    saveImageFilenamePrefix: `${relativeParts.join('/')}/UmbraUI_txt2img_%date%`,
  };
}
