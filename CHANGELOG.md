# Changelog

## v0.92.0-Blood-Rewrite - 2026-12-28

> [!WARNING]
> **0.92.000-Blood_Rewrite requires a fresh install.** Do not use the in-app updater or extract the ZIP over your existing installation. **Back up both `User` and `Tools` before migrating.** You must transfer both folders manually before the first launch.

### TL;DR - Setup After Updating

**Umbra Remote mobile is supported in Beta. Further usability and device-compatibility improvements are ongoing.**

**Canvas is experimental on desktop and tablet and is not ready for feedback. Phone Remote does not expose Canvas. Background removal runs exclusively on CPU and was checked on illustrated fixtures with soft alpha and request-scoped cancellation. Photographic subjects, fresh GPU generation, physical touch interaction, and complete localization remain unqualified.**

**Video generation is in beta and is not ready for feedback. MiniMax H3 is somewhat usable; other video models remain experimental and less reliable.**

1. Finish active jobs. Close Umbra Studio, ComfyUI, Fizgig and AI Toolkit. Make a separate backup of your existing `User` and `Tools` folders, including your models and outputs. Keep that backup until you have checked the new installation.
2. Download the **Fresh-Install** ZIP for your platform. Extract the entire archive to a new, empty location outside the old installation. Leave the old launchers, `resources` and `Runtime` behind.
3. **Returning users** — Before opening Studio or Setup, copy the old `User` and `Tools` folders into the new `Umbra Studio` folder. Merge them with the supplied folders. Check that you have `Umbra Studio/User/Config` and your tools directly under `Umbra Studio/Tools`. Avoid nested folders such as `User/User`. Setup does not transfer these files for you. First-time users can skip this step.
4. Check any shortcuts, symbolic links or junctions that point into the old installation. If tools report missing Python environments, use **Advanced → Tools** in `UmbraSetup.bat` on Windows or `./umbra-setup.sh` on Linux to repair them. This can download dependencies again. Restart ComfyUI after changing its environment or nodes.
5. Launch the new copy with `UmbraStudio.bat` on Windows or `./start-umbra.sh` on Linux. Verify your settings, gallery, models and tools before removing the old copy. If migration fails, keep both installations and your backup intact.

### What changed

The Blood rewrite moves core database operations and workflow rules into native code while retaining the existing Studio interface. Gallery, Editor, model records and other Studio data now share `User/Config/GalleryDb.db`. The first launch can take longer while existing records are imported. Leave Studio running until it finishes.

The archives include Studio's runtime. Models and optional trainers are separate downloads. Existing users can bring their installed tools and models forward through migration.

### Fixes And Quality-of-Life Recap

- Improved how Studio handles competing database writes by limiting how long routine saves wait for a lock.
- Fixed queue checks so a cancellation or removal rechecks the intended item after a reorder.
- Improved managed tool startup and shutdown checks so Studio can identify which processes it owns.

## v0.91.15 - 2026-12-09

### TL;DR - Setup After Updating

**Umbra Remote mobile is supported in Beta. Further usability and device-compatibility improvements are ongoing.**

**Canvas is experimental on desktop and tablet and is not ready for feedback. Phone Remote does not expose Canvas. Background removal runs exclusively on CPU and was checked on illustrated fixtures with soft alpha and request-scoped cancellation. Photographic subjects, fresh GPU generation, physical touch interaction, and complete localization remain unqualified.**

**Video generation is in beta and is not ready for feedback. MiniMax H3 is somewhat usable; other video models remain experimental and less reliable.**

Update through Umbra Setup, then refresh any open Umbra Remote tabs. Starting with the next image you generate, a reconnecting device can recover the latest saved preview. This update requires no new models or custom nodes.

### Generation preview and queue

- The last saved image stays visible while the next image generates. Remote can recover it even if the phone was asleep when generation finished.
- Deleting the latest output leaves the preview blank. Restoring the original brings it back. An older image or a different image at the same path cannot take its place.
- Consecutive generations share ComfyUI node catalog requests, reducing spurious availability errors when ComfyUI responds slowly. Umbra still reports missing required nodes.

## v0.91.14 - 2026-12-06

### Generation preview

- The image preview follows the current queue item from its first sampling frame to its saved output. Late frames, retried prompts, and clearing queue history no longer switch the viewport back to an earlier image.
- Deleting a displayed output clears the desktop viewport and mobile thumbnail. Undo Trash restores the preview when the original file returns. IMG2IMG, Inpaint, Batch, and Upscale check that the displayed output is still available before opening it.

### Video Studio

- Updated the bundled MiniMax H3 MythicAlchemy workflow to C-MMH3-35 and DaSiWa node support to 0.5.72. Fixed native workflow capture when ComfyUI reorders named inputs and repaired Prompt Forge setup for this node version.
- To update the nodes, open **Umbra Setup → Advanced → Tools**, update the official DaSiWa bundle, then restart ComfyUI once its queue is idle. Optional **Hi-Res Regenerate** is under **Mid-generation → Upscaling** and requires a compatible native H3 refiner LoRA.

## v0.91.13 - 2026-11-21

### TL;DR - Setup After Updating

**Umbra Remote mobile is supported in Beta. Further usability and device-compatibility improvements are ongoing.**

**Canvas is experimental on desktop and tablet and is not ready for feedback. Phone Remote does not expose Canvas. Background removal runs exclusively on CPU and was checked on illustrated fixtures with soft alpha and request-scoped cancellation. Photographic subjects, fresh GPU generation, physical touch interaction, and complete localization remain unqualified.**

**Video generation is in beta and is not ready for feedback. MiniMax H3 is somewhat usable; other video models remain experimental and less reliable.**

- Update with `UmbraSetup.bat` on Windows or `./umbra-setup.sh` on Linux. In Video Studio, follow the Umbra Setup link to update the DaSiWa requirements and restart ComfyUI when its queue is idle. Recreate existing LTX captures for OmniForge C-LTX23-51. H3 Enhanced Upscale offers optional 2D (about 364 MB) and 3D (about 691 MB) upscalers.
- New character CSV collections save in the folder Tag Catalog scans. For an older export in `User/PowerPrompter/CSV/Characters`, copy the desired CSV into `User/PowerPrompter/CSV/character tags`. Open **Tag Catalog → Sources → Reindex**, then enable the file.

### Data Forge and Tag Catalog

- Collect character profiles, tag lists, or a combined catalog. The collector can reuse matching tag corpus records and saved public post samples. Combined collections save their progress in batches and can resume with matching settings.
- Character profiles use repeated standard-outfit evidence for hair, eyes, markings such as shaped pupils, clothing, and distinctive traits. The export records eligible sample counts and flags uncertain outfits for review. Character rows are grouped alphabetically by copyright and ranked by post count within each group.
- Browse or search saved CSV rows in 100-row pages. The progress panel shows the collection stage, request speed, and sample reuse. All Tags adds catalog-wide sorting, including post count.

### Video Studio

- Updated the bundled LTX workflow to OmniForge C-LTX23-51 and the reviewed DaSiWa node requirements to 0.5.51. Setup lists the H3 upscalers and Video Studio exposes the applicable workflow controls. Optional RTX processing requires supported hardware.

### Fixes And Quality-of-Life Recap

- Fixed: The Windows package build can prepare the bundled runtime on runners that cannot use PowerShell's Expand-Archive command.
- Fixed: Clearing or quickly changing a Tag Catalog search could leave results loading indefinitely.
- Fixed: New character-only CSVs could finish successfully but be missing from the catalog source list.
- Improved: Collection progress reconnects after navigation. CSV checkpoint writes retry temporary Windows file locks.
- Improved: The collection tracker follows the selected theme and shows saved samples and local corpus hits separately.

## v0.91.12 - 2026-11-08

### TL;DR - Setup After Updating

**Umbra Remote mobile is supported in Beta. Further usability and device-compatibility improvements are ongoing.**

**Canvas is experimental on desktop and tablet and is not ready for feedback. Phone Remote does not expose Canvas. Background removal runs exclusively on CPU and was checked on illustrated fixtures with soft alpha and request-scoped cancellation. Photographic subjects, fresh GPU generation, physical touch interaction, and complete localization remain unqualified.**

**Video generation is in beta and is not ready for feedback. MiniMax H3 is somewhat usable; other video models remain experimental and less reliable.**

- Update through `UmbraSetup.bat` on Windows or `./umbra-setup.sh` on Linux, then refresh Studio. Use Setup to update the DaSiWa and community-video requirements you use; restart ComfyUI after its queue finishes.
- The new **H3 REF2VA Turbo + Sparse Attention (Experimental)** workflow is optional. Install its Setup prerequisites and the standard DaSiWa H3 requirements. It requires both the four-step Turbo LoRA and VSA gate weights (about 5.81 GB total), plus your existing H3 REF2VA checkpoint, text encoder and VAEs.
- Sparse attention requires compatible NVIDIA CUDA hardware, BF16, and a comfy-kitchen CUDA backend exposing `sol_attn`. Keep other attention overrides and H3 caching disabled. Model licenses are separate from the VSA node's Apache-2.0 license; review the linked model terms before downloading.
- MOSS adaptive soft inpaint requires the existing Umbra soft-inpaint node. No additional MOSS model download is needed for this fix.

### Video workflows and community tools

- Added a separate experimental REF2VA workflow with four-step Turbo defaults, adjustable sparse attention, reference media handoffs and saved-project support. Standard DaSiWa H3 and LTX workflows remain available. The experimental option does not expose unqualified continuity or RefMod combinations and is not shown in the simplified phone video selector.
- Updated reviewed DaSiWa requirements and Longshot Studio, H3 Longshot and H3 Motion Context versions. FrameForge's reviewed upstream revision is current; its latest change is documentation-only.
- Longshot reloads its embedded interface after the connection recovers. FrameForge refreshes managed process status, handles stale lifecycle requests, and provides an explicit iframe Reload button.
- Real short reference-video tests completed in Longshot, FrameForge and the experimental DaSiWa Director workflow on an RTX 4090. These are compatibility checks, not general performance or quality guarantees. Native ComfyUI TAESD previews failed in the tested environment; selecting Auto live previews allowed the experimental test to complete.

### Inpainting

- Enabled adaptive soft-inpaint compositing for MOSS's native inpaint provider, preserving its source image and mask controls.
- Replaced the misleading universal restart message with separate explanations for an unsupported provider, a disconnected backend, pending capability checks, or a missing node.

### Compatibility

- Optional AI Toolkit requires host Git and Node.js 20 or newer.
- Linux managed node installations may require python3-dev, build-essential, libgl1, and libglib2.0-0 or distribution equivalents.

### Fixes And Quality-of-Life Recap

- Fixed: MOSS soft inpaint being rejected despite its installed compositing node.
- Fixed: Experimental workflow capture failing because of missing bridge recognition or conflicting native link IDs.
- Improved: Community-video connection recovery and FrameForge launch status feedback.
- Improved: Explicit Turbo LoRA, sparse-attention and CUDA prerequisite labels and Setup selections.

## v0.91.11 - 2026-11-01

### TL;DR - Setup After Updating

**Umbra Remote mobile is supported in Beta. Further usability and device-compatibility improvements are ongoing.**

**Canvas is experimental on desktop and tablet and is not ready for feedback. Phone Remote does not expose Canvas. Background removal runs exclusively on CPU and was checked on illustrated fixtures with soft alpha and request-scoped cancellation. Photographic subjects, fresh GPU generation, physical touch interaction, and complete localization remain unqualified.**

**Video generation is in beta and is not ready for feedback. MiniMax H3 is somewhat usable; other video models remain experimental and less reliable.**

- Update through Umbra Setup, then refresh open Studio and Remote tabs. No model downloads or ComfyUI reinstall are required for these fixes.
- Existing Fizgig installations regain their official updater when prepared through Setup or launched through Studio. Only recognized legacy Umbra modifications are restored; unrelated local edits are preserved.
- MOSS Reference2IMG still requires its vision encoder extension. If it is missing, install the MOSS reference prerequisites through Setup and restart ComfyUI after its queue finishes.

### MOSS prompts and image handoffs

- Gallery, filmstrip, and the lightbox header now restore readable prompts when sending MOSS images to image workflows, including older enhanced-JSON metadata.
- Saved original prompt fields retain their labels, order, blank fields, paragraph spacing, and supported field settings. LoRA directives are removed from editable prompt text while the separate LoRA stack remains available.
- Power Prompter identifiers, saved cards, and output receipts retain original prompt information alongside the generated prompt. Older images without saved originals receive a readable fallback; missing original layout cannot be reconstructed.
- Gallery and metadata views can switch between generated prompt data and the recovered original or readable prompt.

### Fizgig and sizing

- Restored official Fizgig updater code and prepared the managed environment and Git tracking for native updates.
- Fixed Windows recognition of Fizgig's managed Python child process when reconnecting to an existing server.
- Megapixel controls display the selected MP target alongside the actual dimensions, avoiding confusing rounded values such as 0.99 or 1.01 MP. Pipeline dimension alignment remains in effect.

### Compatibility

- Optional AI Toolkit requires host Git and Node.js 20 or newer.
- Linux managed node installations may require python3-dev, build-essential, libgl1, and libglib2.0-0 or distribution equivalents.

### Fixes And Quality-of-Life Recap

- Fixed: MOSS image transfers inserting enhanced JSON instead of reusable prompt fields.
- Fixed: Prompt restoration losing field layout or reintroducing LoRA syntax.
- Fixed: Legacy Umbra overrides replacing Fizgig's official updater.
- Improved: Fizgig process recognition and MP target clarity.

## v0.91.10 - 2026-10-29

### Image sizing and Latest folder repair

- Added MP budgets and aspect ratios across image workflows, including Power Prompter and its resolution distribution targets, Canvas/Edit, and Manga. Video Studio is unchanged.
- Presets: 1, 1.25, 1.5, 2, 3, and 4 MP. The image-generation 1 MP baseline is 1024 x 1024, with other sizes scaled from that area and aligned to pipeline requirements. Custom budgets and dimensions remain available.
- Existing saved dimensions are preserved until a new size is selected. Manga can retain its budget while following panel proportions.
- Fixed Latest staying on old folders when save nodes return a temporary preview alongside the saved original path. Originals now update activity; actual previews and inputs remain excluded.
- Refresh Studio and Remote tabs after updating. No model downloads or ComfyUI reinstall required. Latest follows newly completed outputs; previously skipped activity is not reconstructed.

### Validation

- Passed all 72 preset/aspect combinations, Power Prompter dimension checks, Manga persistence/panel changes, legacy-project compatibility, and custom-budget checks.
- Browser checks verified TXT2IMG sizing and refresh persistence, and Power Prompter aspect changes.
- Reproduced the Latest failure with synthetic save-node responses and verified the correction. Frontend typecheck, lint, frontend build, and backend bundle passed.

## v0.91.9 - 2026-10-29

### Gallery folder access and settings hotfix

- Fixed settings bundles writing back older, unrelated preferences. Bundle saves now apply only submitted app-setting fields.
- Added server-side protection against stale browser saves silently removing saved Gallery folder roots, disabling their access, or clearing an existing external output path.
- Intentional Storage changes, resets, and settings imports still work. Rejected stale writes explain that the tab needs refreshing.
- After updating through Umbra Setup, refresh all open Studio and Remote tabs. If an earlier release already lost an added folder root, add it again in Settings > Storage.
- No model downloads or ComfyUI reinstall are required. Folder contents are not modified by this fix.

### Validation

- Reproduced a stale save clearing a root before the fix; verified both settings endpoints reject it afterward and retain the root.
- Five targeted regression tests passed. Actual browser checks covered saving, navigating a synthetic subfolder, reloading, and intentionally replacing a root.
- Frontend type checks, lint, frontend build, and backend bundle build passed. After applying the repair, 58 personal-build directory navigation checks passed without viewing media.

## v0.91.8 - 2026-10-29

### Settings persistence hotfix

- Fixed unrelated preference changes overwriting saved settings with stale browser values. Added Gallery folder roots now survive filmstrip, privacy, and other preference changes.
- The Settings dialog saves only edited preferences and reloads the server-confirmed settings after saving.
- Removed a redundant full-settings save when pinning a Power Prompter output folder.
- After updating through Umbra Setup, refresh all open Studio and Remote tabs so they load the corrected save behavior. If an added folder root was already lost, add it again once after refreshing.
- No new models, dependency downloads, or ComfyUI reinstall are needed.

### Validation

- Four targeted settings regressions passed, including retaining folder roots and explicitly removing them.
- Direct preference and Settings bundle save/reload checks passed against the isolated dev server.
- Frontend type checks, lint, and production build passed. This hotfix does not change generation pipelines.

## v0.91.7 - 2026-10-29

### TL;DR - Setup After Updating

**Umbra Remote mobile is supported in Beta. Further usability and device-compatibility improvements are ongoing.**

**Canvas is experimental on desktop and tablet and is not ready for feedback. Phone Remote does not expose Canvas. Background removal runs exclusively on CPU and was checked on illustrated fixtures with soft alpha and request-scoped cancellation. Photographic subjects, fresh GPU generation, physical touch interaction, and complete localization remain unqualified.**

**Video generation is in beta and is not ready for feedback. MiniMax H3 is somewhat usable; other video models remain experimental and less reliable.**

- Update through Umbra Setup, then refresh Studio. No new model downloads or ComfyUI reinstall are needed.
- Workflow prompt fields automatically expand and shrink to fit their text. Power Prompter is unchanged.
- WD dataset taggers now load once per batch and release their process memory after the batch finishes, matching PixAI and natural-language captioning.
- Fizgig control can reconnect after Studio restarts. A Fizgig session launched before this fix needs one normal relaunch to establish recoverable control; do not interrupt training to do this.
- Optional AI Toolkit requires host Git and Node.js 20 or newer. Linux managed extensions may require `python3-dev`, `build-essential`, `libgl1`, `libglib2.0-0` and `lsof`, or distribution equivalents.

### Workflow Usability And Trainer Recovery

- Positive, negative, segmented, MOSS, Canvas/Edit, Manga generation and video prompt editors resize for typing, pasted/restored text, and available width. Existing shortcuts and text editing remain available.
- WD batching preserves device selection, thresholds, MCUT, per-image progress, and error isolation. Caption output remains matching plain `.txt` files.
- Fizgig recovery verifies the running process and its saved local control key. Close still refuses when training is active or process ownership/authentication cannot be verified. Reopening Studio does not start a second trainer.
- Gallery refreshes external-root authorization when settings change instead of retaining stale permissions for five seconds. Removing or disabling roots also takes effect on the next check; folder containment checks remain enforced.

### Validation

- Focused Fizgig recovery, WD batch, and Gallery root-permission regressions passed. Prompt expansion/shrinking was checked in the browser with the production renderer, including narrow widths and hidden fields.
- The maintainer confirmed Gallery navigation works in the updated isolated dev build. No personal media or captions were viewed.
- Fresh GPU inference and a live training restart were not run for this update.

### Fixes And Quality-of-Life Recap

- Fixed: Stale external-folder permissions immediately after changing Gallery roots.
- Fixed: Lost Fizgig stop control after restarting Studio for newly launched managed sessions.
- Improved: Automatic prompt sizing across workflow editors, excluding Power Prompter.
- Improved: WD tagging keeps its model loaded for the batch rather than reloading per image.

## v0.91.6 - 2026-10-29

### TL;DR - Setup After Updating

**Umbra Remote mobile is supported in Beta. Further usability and device-compatibility improvements are ongoing.**

**Canvas is experimental on desktop and tablet and is not ready for feedback. Phone Remote does not expose Canvas. Background removal runs exclusively on CPU and was checked on illustrated fixtures with soft alpha and request-scoped cancellation. Photographic subjects, fresh GPU generation, physical touch interaction, and complete localization remain unqualified.**

**Video generation is in beta and is not ready for feedback. MiniMax H3 is somewhat usable; other video models remain experimental and less reliable.**

- Update with `UmbraSetup.bat` on Windows or `./umbra-setup.sh` on Linux, then refresh Studio. No model downloads or ComfyUI reinstall are required.
- Dataset tagging now saves training captions directly beside the image as matching `.txt` files. Tags and descriptions share one file, separated by a blank line. No caption JSON sidecar or Training export step is required.
- Previously generated captions are preserved: missing `.txt` captions recover from valid old source records when opening the folder. If a caption already exists, use **Datasets > Recover previous captions** to append recovered text without overwriting your edits. Original legacy records remain intact. Recovery checks that the image still matches its saved record.
- Optional AI Toolkit requires host Git and Node.js 20 or newer. Linux managed extensions may require `python3-dev`, `build-essential`, `libgl1`, `libglib2.0-0` and `lsof`, or distribution equivalents.

### Direct Dataset Captions

- Tags and descriptions write directly to the training caption and appear in the caption editor immediately after completion.
- Regenerating tags retains the description section; regenerating descriptions retains the leading tag paragraph.
- Failed generation leaves the existing caption unchanged. Images sharing the same filename stem must be renamed before generation so their captions cannot overwrite one another.
- The previous JSON-source writer and caption-export API have been removed. Legacy records are read only for recovery.
- Build/type/lint checks and focused plain-caption merge/recovery tests passed. Fresh model inference remains deferred to the maintainer.

### Fixes And Quality-of-Life Recap

- Fixed: Generated captions now go directly into matching training `.txt` files.
- Improved: Tags and prose can be used together without an export step.
- Improved: Existing generated captions can be recovered while preserving edited text.

## v0.91.5 - 2026-10-29

### TL;DR - Setup After Updating

**Umbra Remote mobile is supported in Beta. Further usability and device-compatibility improvements are ongoing.**

**Canvas is experimental on desktop and tablet and is not ready for feedback. Phone Remote does not expose Canvas. Background removal runs exclusively on CPU and was checked on illustrated fixtures with soft alpha and request-scoped cancellation. Photographic subjects, fresh GPU generation, physical touch interaction, and complete localization remain unqualified.**

**Video generation is in beta and is not ready for feedback. MiniMax H3 is somewhat usable; other video models remain experimental and less reliable.**

- Update with `UmbraSetup.bat` on Windows or `./umbra-setup.sh` on Linux, then refresh Studio. No new model downloads are required if your caption models are already installed.
- Open **Data Forge > Datasets > Caption tools** to choose **Auto**, **CPU**, or **GPU (CUDA)**. The selection is saved per dataset folder, separately for tag lists and descriptions.
- GPU tagging requires a compatible NVIDIA CUDA runtime: WD taggers need CUDA-enabled ONNX Runtime, while PixAI and descriptions need CUDA-enabled PyTorch. Explicit GPU selection reports unavailable GPU support instead of silently running on CPU. CPU remains available.
- Optional AI Toolkit requires host Git and Node.js 20 or newer. Linux managed extensions may require `python3-dev`, `build-essential`, `libgl1`, `libglib2.0-0` and `lsof`, or distribution equivalents.

### Dataset Tagging Feedback

- Caption tools now show a progress bar, processed/total files, failure counts and the current file, with preparation, model-loading and saving stages.
- PixAI and description batches report per-image progress while retaining their existing batch processing.
- Processing-device selection is available beside the caption model for both tag lists and descriptions.
- Source build, lint, type checks and focused device/progress checks passed. Hands-on model inference is left to the maintainer for this release; no fresh CPU/GPU inference qualification is claimed.

### Fixes And Quality-of-Life Recap

- Improved: Dataset tagging now provides visible progress and completion/error counts.
- Improved: CPU/GPU selection is saved with dataset caption settings.
- Fixed: Explicit CUDA selection in WD tagging no longer silently falls back to CPU when CUDA initialization fails.

## v0.91.4 - 2026-10-29

### TL;DR - Setup After Updating

**Umbra Remote mobile is supported in Beta. Further usability and device-compatibility improvements are ongoing.**

**Canvas is experimental on desktop and tablet and is not ready for feedback. Phone Remote does not expose Canvas. Background removal runs exclusively on CPU and was checked on illustrated fixtures with soft alpha and request-scoped cancellation. Photographic subjects, fresh GPU generation, physical touch interaction, and complete localization remain unqualified.**

**Video generation is in beta and is not ready for feedback. MiniMax H3 is somewhat usable; other video models remain experimental and less reliable.**

- Update Umbra normally using `UmbraSetup.bat` on Windows or `./umbra-setup.sh` on Linux, then refresh open Studio pages. No new models or ComfyUI reinstall are required.
- Already have Fizgig? After training finishes, close it and launch it again through **Data Forge > Training**, or use **Umbra Setup > Advanced > Tools > Fizgig > Update**. The managed-update protection is applied automatically; reinstalling Fizgig is unnecessary. An already-running training session is not interrupted.
- Update managed Fizgig through Setup. Its standalone updater scripts now explain the safe update path instead of changing the managed environment. Setup installs Umbra's reviewed Fizgig revision, which may differ from the newest upstream release.
- Optional AI Toolkit requires host Git and Node.js 20 or newer. Linux managed extensions may require `python3-dev`, `build-essential`, `libgl1`, `libglib2.0-0` and `lsof`, or distribution equivalents. Fizgig uses the reviewed NVIDIA CUDA dependency recipe.

### Fizgig Maintenance and Launch Experience

- Clear ready, starting, missing-dependency and connection states, with direct Setup access and a compact workspace toolbar.
- Reload or open the trainer separately while keeping its embedded session available when switching workspaces. Launch errors remain visible until retried.
- About and desktop update instructions direct managed installations to Setup. Windows, Python and shell updater entry points recognize Umbra-managed installations and stop before changing code or dependencies.
- Setup recognizes its own update protections while retaining safeguards for genuine local modifications. Existing environments and user data are retained.

### Gallery and Latest Folder

- Gallery measures its grid when it actually opens, preventing the intermittent single-column startup layout. Resizing and returning to Gallery update the layout correctly.
- Latest skips missing or inaccessible folders, finds the next available output folder, and refreshes when another generation lands in the same folder. Unavailable folder history is retained so reconnected drives can be used again.

### Fixes And Quality-of-Life Recap

- Fixed: Standalone Fizgig updaters cannot alter an Umbra-managed installation after protection is applied.
- Fixed: Gallery no longer remains in its initial single-column layout after opening from another workspace.
- Fixed: Latest-folder navigation avoids unavailable historical folders and notices new outputs in the current folder.
- Improved: Fizgig launch, connection and repair feedback matches the rest of Data Forge.

## v0.91.3 - 2026-10-27

### TL;DR - Setup After Updating

**Umbra Remote mobile is supported in Beta. Further usability and device-compatibility improvements are ongoing.**

**Canvas is experimental on desktop and tablet and is not ready for feedback. Phone Remote does not expose Canvas. Background removal runs exclusively on CPU and was checked on illustrated fixtures with soft alpha and request-scoped cancellation. Photographic subjects, fresh GPU generation, physical touch interaction, and complete localization remain unqualified.**

**Video generation is in beta and is not ready for feedback. MiniMax H3 is somewhat usable; other video models remain experimental and less reliable.**

- Fizgig is optional. Open `UmbraSetup.bat` (Windows) or `./umbra-setup.sh` (Linux), then **Guided Setup > Training** or **Advanced > Tools > Fizgig > Install**. Choose AI Toolkit, Fizgig, or both; AI Toolkit remains supported.
- Fizgig downloads its own Python environment and CUDA dependencies (several GB; the Windows PyTorch wheel alone is about 2.7 GiB). Training models are separate downloads governed by their licenses. No existing model downloads or ComfyUI reinstall are required for this update.
- Open **Data Forge > Training** to choose an installed trainer. Fizgig runs its original upstream interface locally; it is not exposed through Umbra Remote. Finish training before maintaining the trainer. Closing Studio leaves Fizgig running.
- AI Toolkit requires host Git and Node.js 20 or newer. Linux managed extensions may require `python3-dev`, `build-essential`, `libgl1`, `libglib2.0-0` and `lsof`, or distribution equivalents. Fizgig uses the reviewed NVIDIA CUDA dependency recipe; other hardware is not qualified by this integration.

### Fizgig Training Integration

- Managed install and update of the reviewed official Fizgig revision, in a separate Python environment; existing environments and user data are retained.
- Installation-aware trainer selection, launch, native embedded workspace and separate-window link. Empty and incomplete installations direct users to Setup.
- Active-worker and occupied-port checks prevent maintenance from changing a running trainer. Existing independently started trainers are not adopted or stopped.
- Credits: [Fizgig by shootthesound](https://github.com/shootthesound/Fizgig), Apache-2.0. Upstream UI and source remain unchanged.

### Fixes And Quality-of-Life Recap

- Fixed: Setup recognizes equivalent Windows path spellings when checking its running Studio, without accepting a different installation.
- Fixed: Skipping training no longer makes an absent AI Toolkit installation appear ready in the trainer readiness result.
- Improved: Setup offers either trainer or both, while Data Forge shows the trainers actually installed.
- Improved: Fizgig launches are protected against repeated clicks during startup, and temporary status failures preserve the embedded workspace.

## v0.91.2 - 2026-10-27

### TL;DR - Setup After Updating

**Umbra Remote mobile is supported in Beta. Further usability and device-compatibility improvements are ongoing.**

**Canvas is experimental on desktop and tablet and is not ready for feedback. Phone Remote does not expose Canvas. Background removal runs exclusively on CPU and was checked on illustrated fixtures with soft alpha and request-scoped cancellation. Photographic subjects, fresh GPU generation, physical touch interaction, and complete localization remain unqualified.**

**Video generation is in beta and is not ready for feedback. MiniMax H3 is somewhat usable; other video models remain experimental and less reliable.**

Update normally, then reopen UmbraSetup.bat on Windows or ./umbra-setup.sh on Linux. No new models or tool reinstallations are required.

Optional AI Toolkit requires host Git and Node.js 20 or newer. Linux managed extensions may require python3-dev, build-essential, libgl1 and libglib2.0-0, or distribution equivalents.

### Setup First-Use Fix

Saving the language while Setup is still checking the installation now waits for that check and advances to the ComfyUI step. Repeated clicks are prevented while the save is in progress, and a failed initial check can be retried without leaving Setup stuck.

### Fixes And Quality-of-Life Recap

- Fixed: Early Save Language clicks no longer leave Guided Setup stuck until a refresh.
- Improved: The language button reflects its pending save and becomes available again after an error.
## v0.91.1 - 2026-10-27

### TL;DR - Setup After Updating

**Umbra Remote mobile is supported in Beta. Further usability and device-compatibility improvements are ongoing.**

**Canvas is experimental on desktop and tablet and is not ready for feedback. Phone Remote does not expose Canvas. Background removal runs exclusively on CPU and was checked on illustrated fixtures with soft alpha and request-scoped cancellation. Photographic subjects, fresh GPU generation, physical touch interaction, and complete localization remain unqualified.**

**Video generation is in beta and is not ready for feedback. MiniMax H3 is somewhat usable; other video models remain experimental and less reliable.**

Update normally, then reopen UmbraSetup.bat on Windows or ./umbra-setup.sh on Linux. No new models are required.

If Setup reports an occupied port, close Studio and retry. If Studio is already closed, include the reported address in your support request; another application may own that port. Setup preserves its shutdown protection.

For an unsupported Python Helpers installation path, extract Umbra to a short, writable folder such as C:\Umbra and retry. Keep your old installation until the new location works. This patch detects the failure early; it does not change Windows policy or relocate installations automatically.

Optional AI Toolkit requires host Git and Node.js 20 or newer. Linux managed extensions may require python3-dev, build-essential, libgl1 and libglib2.0-0, or distribution equivalents.

### Validation

Targeted checks cover IPv6-only conflicts, closed-port recovery, unknown connection states, actual Python deep/short paths and failure presentation. Changed behavior was exercised through isolated Windows Setup controls. The reported remote user's exact cause remains unconfirmed.

### Fixes And Quality-of-Life Recap

- Fixed: Setup checks IPv4 and IPv6 consistently before installation and identifies the occupied address instead of assuming an unknown listener is Umbra.
- Improved: Python Helpers checks its installation path before package downloads and provides recovery instructions for unsupported folders.
- Fixed: Compact installer errors lead with the reason and recovery steps. Technical details remain in saved logs.

## v0.91.0 - 2026-10-26

### TL;DR - Setup After Updating

**Umbra Remote mobile is supported in Beta. Further usability and device-compatibility improvements are ongoing.**

**Canvas is experimental on desktop and tablet and is not ready for feedback. Phone Remote does not expose Canvas. Background removal runs exclusively on CPU and was checked on illustrated fixtures with soft alpha and request-scoped cancellation. Photographic subjects, fresh GPU generation, physical touch interaction, and complete localization remain unqualified.**

**Video generation is in beta and is not ready for feedback. MiniMax H3 is somewhat usable; other video models remain experimental and less reliable.**

- Open `UmbraSetup.bat` on Windows or `./umbra-setup.sh` on Linux. Use Guided Setup for the essentials, then Tools and Models for the workflows you want. Readiness applies to your selected configuration; it does not promise every optional tool or model is installed.
- Existing installations keep their models, projects, presets and managed tools. Relaunch managed ComfyUI after updating Studio so Umbra can load its updated compatibility and MOSS helper nodes.
- Transparency and Canvas background removal need the CPU cutout model in Setup's core support pack. Setup now installs it automatically; use Models to install or verify missing support files.
- Data Forge's WD taggers and natural-language caption model install through Models. Optional PixAI Tagger 1.0 additionally prepares its own Python dependencies; allow approximately 1.95 GB for its model files.
- For MOSS Reference2IMG, install the MOSS vision encoder node through Setup. Iris and optional MOSS Spectrum have their own reviewed node requirements; use Tools to repair missing dependencies for the workflow you select.
- Male anatomy and paired automatic censor detection require the separately licensed anatomy-v2 model (about 125 MB). Setup > Models links the signed-in Civitai download and shows the exact placement path. Public female anatomy detection downloads its detector automatically; manual masks require no detector.
- Optional AI Toolkit requires host Git and Node.js 20 or newer. On Linux, also install `python3-dev`, `build-essential`, `libgl1`, and `libglib2.0-0`, or their distribution equivalents, for managed Python extensions and OpenCV-backed tools.

### Maintenance Milestone

This release focuses on getting from Setup to usable tools, clearer progress and failure feedback, reliable model discovery, and preserving image workflow settings and metadata. No model weights or personal runtime data are bundled in the portable packages.

### Validation And Known Limits

- Windows qualification exercised managed Setup and tool startup, MOSS structured enhancement, Anima 2.9B TXT2IMG and IMG2IMG, Gallery viewing and handoffs, CPU cutout, tagging/captioning, combined training-caption export, watermark presets and export, and image upscaling.
- A longer MOSS structured prompt exposed an enhancer response-shape failure. The corrected node passed the exact same prompt and seed with enhancement enabled, alongside layout and literal-text regression checks.
- The Gallery browser now stays idle while hidden and has local error containment. The reported intermittent Firefox idle recursion is not confirmed resolved.
- Phone-mode selector and cancellation checks passed in a desktop browser; physical-device testing remains separate. The native Windows file picker remains unverified in automation; image watermarking now offers a browser-upload alternative.
- Video tools and the separately licensed censor detector were not requalified in this maintenance pass. Node registration checks for Iris and Spectrum are separate from generation qualification.

### Fixes And Quality-of-Life Recap

- Fixed: PixAI setup prepares its separate Python environment, and core support installs the CPU cutout model needed by Transparency and Canvas.
- Fixed: Setup registers the advertised MOSS vision encoder and no longer requires that optional extension to finish ordinary MOSS generation setup.
- Improved: Setup groups core tools, optional workflows and node diagnostics, links readiness to further setup, reports checkpoint verification progress, and supports cancellation and rechecking.
- Fixed: Windows managed ComfyUI tolerates interrupted client connections without silently losing its listener; model catalogs refresh when ComfyUI becomes ready.
- Fixed: MOSS enhancement accepts complete JSON fences and harmless echoed caption context while protecting IDs, layout and literal text.
- Fixed: Decimal denoise, Manga numeric inputs and fractional video-shot durations retain typed values. Inpaint saving and Canvas naming give more reliable feedback.
- Fixed: Mosaic censorship preserves transparency and leaves pixels outside the selected mask untouched.
- Improved: Image watermarking offers browser uploads and preserves selected watermark assets in reusable presets.
- Improved: Gallery rendering is contained locally; shared navigation avoids echoing a stale workflow when receiving shell changes. The broader intermittent Firefox report remains under investigation.
- Fixed: Native video metadata reaches Gallery and Metadata Scanner; inpaint output metadata retains layout coordinates and effective denoise.
- Fixed: Power Prompter exposes queue staging on compact desktops and settles previews and terminal-job feedback more reliably. Optional detailer dependencies are checked before execution.
- Fixed: Malformed AI Toolkit addresses cannot replace a working endpoint, and tool launch popups avoid false failure reports.
- Improved: Setup model inspection, dependency repair guidance, Booru credential errors and localized labels use clearer wording.

## v0.90.36-beta - Reliable UI Crash Details

### TL;DR - Setup After Updating

**Umbra Remote mobile is supported in Beta. Further usability and device-compatibility improvements are ongoing.**

**Canvas is experimental on desktop and tablet and is not ready for feedback. Phone Remote does not expose Canvas. Background removal runs exclusively on CPU and was checked on illustrated fixtures with soft alpha and request-scoped cancellation. Photographic subjects, fresh GPU generation, physical touch interaction, and complete localization remain unqualified.**

**Video generation is in beta and is not ready for feedback. MiniMax H3 is somewhat usable; other video models remain experimental and less reliable.**

- Update through **Umbra Setup > Updates**, using `UmbraSetup.bat` on Windows or `./umbra-setup.sh` on Linux. Reopen Studio and reload its browser tabs after updating. No new models, custom nodes or ComfyUI changes are required.
- If the interface crashes, use **Copy error details** before restarting, or expand **Error details** and copy the text manually. This works with optional diagnostic recording turned off.
- This patch improves diagnosis. The reported random idle **too much recursion** crash has not yet been reproduced or fixed.
- Linux requires glibc 2.35+ and `python3-dev`, `build-essential`, `libgl1` and `libglib2.0-0` or distribution equivalents. Optional AI Toolkit requires host Git and Node.js 20 or newer.

### Critical Error Capture

- Critical render failures now retain a bounded error message, JavaScript stack, component stack, timestamp and app version, independently of optional diagnostic recording.
- One report is kept in the current browser tab's session storage. Reports do not export the app session or upload to a server; URL query/fragment values are removed.
- The crash screen exposes expandable details and a copy button with success or manual-copy feedback.
- Unavailable browser storage, an unreadable error stack or a failed optional diagnostics subscriber cannot interrupt report capture.
- Removed the unsupported claim that every crash had already been logged to telemetry.

### Validation Scope

- Synthetic timed render failures verified capture with diagnostics disabled, bounded fields, query-value removal, storage failure, clipboard success and clipboard rejection.
- A bounded isolated Chromium idle check did not reproduce the reported Firefox recursion. This is not a claim that the idle crash is resolved. Generation pipelines and model requirements are unchanged.

### Fixes And Quality-of-Life Recap

- Fixed: Critical render errors could leave no useful console record when optional diagnostics were disabled.
- Improved: The crash screen exposes copyable stack traces and retains one local report for diagnosis.
- Improved: Failure handling tolerates unavailable storage, clipboard access and optional diagnostic logging.

## v0.90.35-beta - Responsive Setup and Visible Studio Launch

### TL;DR - Setup After Updating

**Umbra Remote mobile is supported in Beta. Further usability and device-compatibility improvements are ongoing.**

**Canvas is experimental on desktop and tablet and is not ready for feedback. Phone Remote does not expose Canvas. Background removal runs exclusively on CPU and was checked on illustrated fixtures with soft alpha and request-scoped cancellation. Photographic subjects, fresh GPU generation, physical touch interaction, and complete localization remain unqualified.**

**Video generation is in beta and is not ready for feedback. MiniMax H3 is somewhat usable; other video models remain experimental and less reliable.**

- Update through **Umbra Setup > Updates**, using `UmbraSetup.bat` on Windows or `./umbra-setup.sh` on Linux. Close and reopen Setup after the update so the new interface loads, then launch Studio.
- No new models, custom nodes or ComfyUI update are required. Existing settings, models and datasets are preserved.
- Linux requires glibc 2.35+ and `python3-dev`, `build-essential`, `libgl1` and `libglib2.0-0` or distribution equivalents. Optional AI Toolkit requires host Git and Node.js 20 or newer.

### Setup Responsiveness

- Setup immediately shows a localized checking indicator while it reads the installation, with an inline Retry button if a check fails.
- Guided Setup, Tools and Models load when selected. Opening Updates no longer starts unrelated installation and model scans.
- Heavy installation checks run in an owned background process. Setup's status requests and navigation remain responsive while the checks continue.
- Concurrent requests share an in-progress check, and heavy checks run one at a time. Refresh and completed installations request fresh information; closing Setup stops its inspection process.
- Launching Studio immediately displays its pending status instead of leaving the button apparently idle.

### Windows Studio Terminal

- Launching Studio from Setup now opens an explicit visible console window, including when Setup itself was started in the background.
- The post-update relaunch uses the same console launch path and preserves the selected installation and listener port.

### Validation Scope

- Focused startup, loading, retry, inspection-process and Windows launch regressions passed using synthetic data. Isolated Windows and Linux checks verified that Setup stays responsive during inspection. Windows launch checks verified Studio readiness and a visible console.
- Generation pipelines, model requirements and dependency installation recipes are unchanged; this maintenance release does not requalify GPU generation.

### Fixes And Quality-of-Life Recap

- Fixed: Studio could launch from Setup without a visible terminal window.
- Fixed: Post-update relaunch explicitly requested a hidden Windows console.
- Improved: Setup displays immediate checking and launch feedback.
- Improved: Hidden tabs no longer trigger unnecessary startup scans, and installation checks no longer stall Setup's listener.
- Improved: Failed checks offer Retry, while refreshes continue to inspect current installation state.

## v0.90.34-beta - Data Forge Collection and Dataset Polish

### TL;DR - Setup After Updating

**Umbra Remote mobile is supported in Beta. Further usability and device-compatibility improvements are ongoing.**

**Canvas is experimental on desktop and tablet and is not ready for feedback. Phone Remote does not expose Canvas. Background removal runs exclusively on CPU and was checked on illustrated fixtures with soft alpha and request-scoped cancellation. Photographic subjects, fresh GPU generation, physical touch interaction, and complete localization remain unqualified.**

**Video generation is in beta and is not ready for feedback. MiniMax H3 is somewhat usable; other video models remain experimental and less reliable.**

- Update through **Umbra Setup > Updates**, using `UmbraSetup.bat` on Windows or `./umbra-setup.sh` on Linux, then reopen Studio. This update requires no new models, custom nodes or ComfyUI changes.
- In **Data Forge > Booru downloader**, choose one source, search, select thumbnails, and choose a **Download folder**. Use the magnifier to preview an image; repeated thumbnail clicks only change its selection.
- In **Data Forge > Datasets**, select a folder and drag image files into the workspace, or use **Import images**. Supported formats are PNG, JPEG, WebP, GIF, BMP and AVIF. Images are copied, and existing filenames are protected. Other files and empty files are reported as skipped; importing a directory itself is not supported.
- Existing datasets and captions remain in place. New dataset folders use plain names; legacy nested folders remain usable. Configure training repeats and regularization in your trainer rather than in Data Forge.
- Linux requires glibc 2.35+ and `python3-dev`, `build-essential`, `libgl1`, and `libglib2.0-0` or distribution equivalents. Optional AI Toolkit requires host Git and Node.js 20 or newer.

### Booru Search and Collection

- Reorganized search controls, tag editing, favorites and destination selection into a compact workspace with a download-folder side panel.
- Added source-specific sorting, rating and minimum-score search tools. Only one source is searched at a time; switching sources clears the previous results and selection while retaining the search text and each site's settings.
- Improved multiword tag suggestions with underscore-aware completion while preserving exclusions, quoted search values and existing filters.
- Added collection score filters, download limits and still-image/GIF/video toggles. Collection filters apply to loaded results; site search tools apply to the upstream query. A batch limit keeps additional selections available for the next batch.
- Pagination can continue when a source page contains unavailable media, including a page with no usable images. Results preserve the source's order, later pages are deduplicated, and stale responses cannot replace a changed search.
- Single clicks select or deselect thumbnails. Preview has a separate magnifier, preventing rapid selection clicks from unexpectedly opening it.

### Dataset Organization and Import

- Polished folder navigation, image browsing, caption tools and training-export controls. Legacy trainer-only repeats and regularization editing have been removed from this interface.
- External image drops work across the dataset workspace with a visible destination hint. The Import images button provides a file-picker alternative.
- Imports show progress, skipped files and partial failures. Uploads run in sequence, preserve original image bytes, avoid filename collisions, and retain their original destination if another folder is selected during the batch.
- Folder counts refresh after imports. Missing or renamed download destinations are checked before queueing and require a valid selection rather than silently choosing another folder.

### Validation Scope

- Focused Data Forge regressions and independent review cover search paging, source switching, filters, selection, dataset destinations and imports. Live provider availability, account restrictions and physical Windows Explorer drag gestures were not requalified; test media and requests were synthetic. This update does not change generation pipelines or model requirements.

### Fixes And Quality-of-Life Recap

- Fixed: Unavailable upstream media no longer prematurely ends result pagination.
- Fixed: Switching sources or editing a search cannot mix stale results into the new query.
- Fixed: Rapid thumbnail selection changes no longer trigger an accidental preview.
- Improved: Source-specific search tools, score limits, media toggles and a folder side panel make collection controls easier to reach.
- Improved: Dataset image imports expose their destination, progress and failures while protecting existing filenames and folder selection.
- Improved: Dataset browsing and caption controls use a cleaner layout without legacy trainer settings.

## v0.90.33-beta - MOSS Reference2IMG and Faster Gallery Loading

### TL;DR - Setup After Updating

**Umbra Remote mobile is supported in Beta. Further usability and device-compatibility improvements are ongoing.**

**Canvas is experimental on desktop and tablet and is not ready for feedback. Phone Remote does not expose Canvas. Background removal runs exclusively on CPU and was checked on illustrated fixtures with soft alpha and request-scoped cancellation. Photographic subjects, fresh GPU generation, physical touch interaction, and complete localization remain unqualified.**

**Video generation is in beta and is not ready for feedback. MiniMax H3 is somewhat usable; other video models remain experimental and less reliable.**

- Update through **Umbra Setup > Updates**, using `UmbraSetup.bat` on Windows or `./umbra-setup.sh` on Linux, then reopen Studio and reload Remote. Gallery improvements require no new models.
- To use **IMG2IMG > Reference2IMG**, select **MOSS Image**, install the optional **MOSS Image — Reference2IMG** prerequisites in Setup, and restart ComfyUI when its queue is idle. This installs ThetaCursed's unmodified visual-reference encoder extension. Existing MOSS Base/SFT diffusion weights and the FLUX2 VAE are reused; the Qwen3.5 text encoder must contain working vision weights. Some FP8 encoders need a compatible BF16, FP16 or INT8 alternative; any replacement encoder download depends on the chosen file. No model weights are bundled or automatically replaced.
- Reference2IMG uses the image as visual prompting while generating from an empty latent. It does not preserve or edit source pixels; ordinary IMG2IMG and Edit remain separate.
- MOSS Reference2IMG is released for community testing: graph, persistence and handoff regressions passed, but fresh GPU inference, reference fidelity and GPU memory usage have not been validated for this release.
- Linux requires glibc 2.35+ and `python3-dev`, `build-essential`, `libgl1`, and `libglib2.0-0` or distribution equivalents. Optional AI Toolkit requires host Git and Node.js 20 or newer.

### MOSS Visual Reference Workflow

- Added a dedicated MOSS Reference2IMG pipeline using the text encoder's vision conditioning, including separate reference weight and vision input size controls. Output size remains user-controlled.
- Shared generation settings, LoRAs, sampling, detailers, presets, queue receipts and output metadata remain available. Visual conditioning is validated through detailer stages as well as the base sampler.
- Ordinary IMG2IMG and Reference2IMG preserve separate drafts. Explicit IMG2IMG handoffs select the intended flow rather than inheriting reference routing; reference jobs cannot replace the original image.
- Credits identify ThetaCursed and the optional encoder extension's MIT license. Extension code and weights remain upstream-managed downloads.

### Gallery and Release Build Performance

- Full-resolution media uses a dedicated bounded queue, avoiding delays behind thumbnail decoding and folder scans. Opened images have high fetch priority, and phone neighbor prefetch waits for the selected media to load. Original image bytes, quality, range responses and cache validation are retained.
- Windows and Linux packaging reuse verified, content-addressed native media bundles when their build inputs match. Cold builds and changed media inputs still compile from pinned sources. Licenses, corresponding source, checksums, executable probes and archive validation remain required.
- Release artifact upload avoids recompressing finished ZIPs, and packaging logs individual phase durations. Full warm CI timing will be reported from measured runs rather than inferred from local cache timings.

### Fixes And Quality-of-Life Recap

- Fixed: Original Gallery media no longer waits behind thumbnail work before response headers can be sent.
- Fixed: Switching between IMG2IMG and Reference2IMG no longer mixes their saved prompt/settings drafts or routes explicit handoffs to the wrong variant.
- Fixed: Reference workflow validation detects missing visual conditioning in detailers and incompatible encoder wiring.
- Improved: MOSS can use an image as a visual prompt through a separate Reference2IMG selection.
- Improved: Repeated release builds can reuse verified media tools instead of recompiling them for every application change.

## v0.90.32-beta - Paired Dataset Captions and Training Export

### TL;DR - Setup After Updating

**Umbra Remote mobile is supported in Beta. Further usability and device-compatibility improvements are ongoing.**

**Canvas is experimental on desktop and tablet and is not ready for feedback. Phone Remote does not expose Canvas. Background removal runs exclusively on CPU and was checked on illustrated fixtures with soft alpha and request-scoped cancellation. Photographic subjects, fresh GPU generation, physical touch interaction, and complete localization remain unqualified.**

**Video generation is in beta and is not ready for feedback. MiniMax H3 is somewhat usable; other video models remain experimental and less reliable.**

- Update through **Umbra Setup > Updates**, using `UmbraSetup.bat` on Windows or `./umbra-setup.sh` on Linux, then reopen Studio and reload Remote. No new model downloads are required for pairing or export; generating descriptions/tags still requires the corresponding existing caption/tagger models.
- In **Data Forge > Datasets**, generated descriptions and tags now save as separate sources **without replacing existing `.txt` captions**. Use **Training export**, choose natural-language, tags, or combined content, and review the preview to create a new training folder. Manual caption Save and prefix-only Apply remain explicit actions.
- Point your trainer at the exported **images** folder. For combined prose/tags, disable caption/token shuffling and set token dropout to zero to retain order. Concept folders are flattened; configure repeats/weights in your trainer. Existing jobs and datasets are not automatically migrated or modified.
- Linux requires glibc 2.35+ and `python3-dev`, `build-essential`, `libgl1`, and `libglib2.0-0` or distribution equivalents. Optional AI Toolkit requires host Git and Node.js 20 or newer.

### Paired Caption Sources and Reviewed Training Exports

- Natural-language descriptions and WD/PixAI tags retain separate raw outputs, settings, attempt history and a stable image identity. Running one source does not erase the other; existing unclassified captions are preserved.
- Training export offers natural-only, tags-only, or combined captions, with source order, separator, tag label and tag-only underscore conversion. Every exported image has one matching `.txt`; original image bytes are copied unchanged.
- Preview detects missing/failed sources, changed images and stale selections before exporting. Raw source records and a filename mapping are retained outside the trainer image folder. Interrupted exports stay marked incomplete rather than being reported ready.
- Source records follow image moves and remain in full dataset archives. Imports avoid orphan-record filename collisions. No training configuration or model weights are changed by this feature.

### Validation Scope

- Targeted caption pairing/export regressions, isolated API/UI checks, frontend build/lint, pipeline audit, and Windows/Linux packaged startup and upgrade checks. Caption fixtures are synthetic; this release does not claim fresh caption-model inference, training quality, tokenizer truncation or new GPU generation qualification.

### Fixes And Quality-of-Life Recap

- Fixed: Generating tags or descriptions no longer overwrites the other source or an existing training caption.
- Fixed: Changed images, failed source attempts and stale previews cannot silently produce a ready training export.
- Improved: Caption source status and export content are selectable and reviewable before creating a separate training folder.
- Improved: Export filenames avoid collisions, preserve original media bytes, and retain source provenance and interruption markers.

## v0.90.31-beta - Setup Update Compatibility Hotfix

### TL;DR - Setup After Updating

**Umbra Remote mobile is supported in Beta. Further usability and device-compatibility improvements are ongoing.**

**Canvas is experimental on desktop and tablet and is not ready for feedback. Phone Remote does not expose Canvas. Background removal runs exclusively on CPU and was checked on illustrated fixtures with soft alpha and request-scoped cancellation. Photographic subjects, fresh GPU generation, physical touch interaction, and complete localization remain unqualified.**

**Video generation is in beta and is not ready for feedback. MiniMax H3 is somewhat usable; other video models remain experimental and less reliable.**

- Update through **Umbra Setup > Updates**, using `UmbraSetup.bat` on Windows or `./umbra-setup.sh` on Linux. Close and reopen Setup after the app update, then retry the ComfyUI maintenance operation that was held.
- No new model downloads are needed. Unfamiliar background-removal package versions are preserved instead of failing an otherwise unrelated Umbra or ComfyUI update.
- Background removal keeps its own readiness check. Its dedicated compatibility action can verify existing packages without installing, removing or downgrading them; a failed verification does not claim the feature is ready.
- Linux requires glibc 2.35+ and `python3-dev`, `build-essential`, `libgl1`, and `libglib2.0-0` or distribution equivalents. Optional AI Toolkit requires host Git and Node.js 20 or newer.

### Setup Reliability

- Removed the hard version-whitelist refusal from automatic background-package maintenance. The optional check now reports that existing packages were preserved and allows the requested update to continue.
- All-managed dependency maintenance no longer forces unfamiliar optional background packages into its installation plan. Actual background dependency problems remain visible in the dedicated feature check.
- If another maintenance step changes package versions, Setup preserves the new combination instead of crashing or forcing the old version pins. Existing checksum-pinned repairs remain available for their known package combination.
- Verification of other installed combinations uses synthetic preprocessing and records the matching Python environment, versions and source fingerprint. Changed packages invalidate that evidence. No segmentation model download is required for this check.

### Fixes And Quality-of-Life Recap

- Fixed: Optional background/augmentation version differences no longer fail unrelated updater operations.
- Fixed: Package versions changing during maintenance no longer cause a missing-step crash in the all-managed plan.
- Improved: Existing background packages can be verified without forcing package downgrades or removals.
- Improved: Update completion and optional background-feature readiness are reported separately.

## v0.90.30-beta - MOSS Guidance and Optional Spectrum Acceleration

### TL;DR - Setup After Updating

**Umbra Remote mobile is supported in Beta. Further usability and device-compatibility improvements are ongoing.**

**Canvas is experimental on desktop and tablet and is not ready for feedback. Phone Remote does not expose Canvas. Background removal runs exclusively on CPU and was checked on illustrated fixtures with soft alpha and request-scoped cancellation. Photographic subjects, fresh GPU generation, physical touch interaction, and complete localization remain unqualified.**

**Video generation is in beta and is not ready for feedback. MiniMax H3 is somewhat usable; other video models remain experimental and less reliable.**

- Update through **Umbra Setup > Updates**, using `UmbraSetup.bat` on Windows or `./umbra-setup.sh` on Linux, reopen Studio and reload Remote.
- Existing MOSS sampling is unchanged by default. **Negative-branch skip** exposes the existing layer-22 skip. **Extra guidance** and **Spectrum acceleration** start off; no new model download or Turbo LoRA is required.
- To try Spectrum, install **MOSS Spectrum acceleration (experimental)** in Setup's custom-node prerequisites, then restart ComfyUI through Umbra when ready. Setup downloads the unmodified GPL-3.0-only node from **Rkkss/ComfyUI-Spectrum-MOSS**. Missing prerequisites are reported before submission.
- Extra guidance requires current ComfyUI's built-in `SkipLayerGuidanceDiT`. It adds computation during its active interval. Spectrum forecasts features to reduce transformer work and uses extra cache memory; results and speed vary by job. Neither option guarantees a quality improvement.
- Linux requires glibc 2.35+ and `python3-dev`, `build-essential`, `libgl1`, and `libglib2.0-0` or distribution equivalents. Optional AI Toolkit requires host Git and Node.js 20 or newer.

### Shared MOSS Sampling Controls

- MOSS controls above Detailers now expose negative-branch skipping, extra guidance strength/timing, and optional adaptive Spectrum acceleration with GPU/CPU cache placement.
- Settings persist in presets and projects across Umbra UI, Power Prompter, Manga Studio, Canvas/Edit, inpainting and Remote. Other model families retain their existing graphs.
- Disabling optional patches removes them from the submitted graph. Spectrum is a separate opt-in Setup dependency and is not required for ordinary MOSS generation.

### Fixes And Quality-of-Life Recap

- Fixed: PNG metadata stamping now satisfies its declared return contract, and Inpaint metadata no longer repeats the layout-mode property.
- Improved: MOSS sampling options are visible, editable and saved with projects rather than hidden inside the workflow.
- Improved: Mobile switches keep a compact track with a separate touch target; cache selection uses the shared Umbra menu.
- Improved: Missing optional MOSS nodes report the relevant Setup action before generation.

## v0.90.29-beta - MOSS Prompt Enhancement and Edit Layout Polish

### TL;DR - Setup After Updating

**Umbra Remote mobile is supported in Beta. Further usability and device-compatibility improvements are ongoing.**

**Canvas is experimental on desktop and tablet and is not ready for feedback. Phone Remote does not expose Canvas. Background removal runs exclusively on CPU and was checked on illustrated fixtures with soft alpha and request-scoped cancellation. Photographic subjects, fresh GPU generation, physical touch interaction, and complete localization remain unqualified.**

**Video generation is in beta and is not ready for feedback. MiniMax H3 is somewhat usable; other video models remain experimental and less reliable.**

- Update Studio through **Umbra Setup > Updates**, using `UmbraSetup.bat` on Windows or `./umbra-setup.sh` on Linux, then reopen Studio and reload Remote.
- To use the optional **MOSS prompt enhancer**, install/update **ComfyUI through Umbra Setup**, then restart ComfyUI through Umbra. This installs the bundled Umbra MOSS node; the enhancer also requires ComfyUI's native TextGenerate support. It reuses your MOSS text encoder, needs no additional model download, and starts disabled.
- Existing MOSS generation remains available with enhancement disabled. JSON layout boxes apply only in **Edit**, not regular generation.
- Linux requires glibc 2.35+ and `python3-dev`, `build-essential`, `libgl1`, and `libglib2.0-0` or distribution equivalents. Optional AI Toolkit requires host Git and Node.js 20 or newer.

### MOSS Prompts and Composition

- Shared MOSS image workflow controls now include optional local prompt enhancement, including Manga Studio and supported Canvas/Edit workflows. Enhanced descriptions retain structured labels, exact rendered text and placement metadata.
- Link an Edit JSON subject field to a composition box, locate or redraw its box, and move or resize it directly. Linked subjects retain their identity when fields are reordered; invalid, duplicate or out-of-frame assignments produce actionable feedback.
- Subject cards, compact geometry controls and canvas labels make placement easier to follow. Prompt-only edits, field configuration and linked boxes survive project saves, autosave, copies and portable exports.
- Gallery and Metadata Scanner display JSON prompts with readable formatting. Editing transfers preserve structured prompts instead of flattening them.

### Remote Feedback

- Phone Remote no longer displays routine generation queue/start/complete/cancel popups. Errors and actionable notifications remain visible.

### Fixes And Quality-of-Life Recap

- Fixed: Prompt-only MOSS Edit changes now mark drafts dirty and save correctly across autosave and project transitions.
- Fixed: Draft recovery, copies and exports retain the matching prompt fields and composition links.
- Fixed: Invalid JSON bounding boxes and stale or duplicate subject links are rejected before generation.
- Improved: Structured prompts remain readable in Gallery and Metadata Scanner and intact during editing transfers.
- Improved: MOSS enhancement is optional and reports missing prerequisites with clear Setup guidance.
- Improved: Mobile generation feedback is quieter while retaining errors and actions.

## v0.90.28-beta - Remote Generation Connection Hotfix

**Umbra Remote mobile is supported in Beta. Further usability and device-compatibility improvements are ongoing.**

**Canvas is experimental on desktop and tablet and is not ready for feedback. Phone Remote does not expose Canvas. Background removal runs exclusively on CPU and was checked on illustrated fixtures with soft alpha and request-scoped cancellation. Photographic subjects, fresh GPU generation, physical touch interaction, and complete localization remain unqualified.**

**Video generation is in beta and is not ready for feedback. MiniMax H3 is somewhat usable; other video models remain experimental and less reliable.**

### Update

Update through **Umbra Setup > Updates** using `UmbraSetup.bat` on Windows or `./umbra-setup.sh` on Linux, reopen Studio, then reload Remote. No model downloads or custom-node updates are required.

- Fixes generation queue connections rejected with **Queue control origin denied** when the active Tailscale address was discovered automatically rather than saved in Remote settings.
- Queue controls now also recognize addresses verified from the local Tailscale service. HTTPS discovery requires Serve to target this Umbra listener. Existing origin, peer and session checks remain in place.
- Includes v0.90.27's mobile preview/model-selector fix for users updating from earlier builds.
- Validation: focused origin regression tests and isolated HTTP/WebSocket checks; packaged Windows/Linux startup checks. No fresh GPU or physical-phone qualification is claimed.
- Linux requires glibc 2.35+ and `python3-dev`, `build-essential`, `libgl1`, and `libglib2.0-0` or distribution equivalents. Optional AI Toolkit requires host Git and Node.js 20 or newer.

### Fixes And Quality-of-Life Recap

- Fixed: Recognized Tailscale addresses no longer get rejected by the generation queue's origin check simply because they were not saved in settings.
- Improved: Runtime discovery fails closed when unavailable and does not trust arbitrary forwarded addresses.

## v0.90.27-beta - Mobile Model Selector Hotfix

**Umbra Remote mobile is supported in Beta. Further usability and device-compatibility improvements are ongoing.**

**Canvas is experimental on desktop and tablet and is not ready for feedback. Phone Remote does not expose Canvas. Background removal runs exclusively on CPU and was checked on illustrated fixtures with soft alpha and request-scoped cancellation. Photographic subjects, fresh GPU generation, physical touch interaction, and complete localization remain unqualified.**

**Video generation is in beta and is not ready for feedback. MiniMax H3 is somewhat usable; other video models remain experimental and less reliable.**

### Update

Update through **Umbra Setup > Updates** using `UmbraSetup.bat` on Windows or `./umbra-setup.sh` on Linux, then reopen Studio and reload Remote. No new model downloads or ComfyUI/custom-node updates are required.

- Mobile generation previews temporarily hide while a model or LoRA browser is open across workflows using the shared picker. The browser is placed above workspace overlays so its controls remain accessible.
- Selecting a model, cancelling, or pressing Escape restores the previous preview state. Desktop behavior is unchanged.
- Validation covers browser component interaction, TypeScript, lint, production build and packaged startup. Physical-device touch and fresh GPU generation are not requalified by this UI-only hotfix.
- Linux requires glibc 2.35+ and `python3-dev`, `build-essential`, `libgl1`, and `libglib2.0-0` or distribution equivalents. Optional AI Toolkit requires host Git and Node.js 20 or newer.

### Fixes And Quality-of-Life Recap

- Fixed: Mobile generation previews no longer obstruct model and LoRA selection.
- Fixed: Escape closes the selector without closing the preview underneath it.

## v0.90.26-beta - Image Pipeline Controls and MOSS Prompt Fields

### TL;DR - Setup After Updating

**Umbra Remote mobile is supported in Beta. Further usability and device-compatibility improvements are ongoing.**

**Canvas is experimental on desktop and tablet and is not ready for feedback. Phone Remote does not expose Canvas. Background removal runs exclusively on CPU and was checked on illustrated fixtures with soft alpha and request-scoped cancellation. Photographic subjects, fresh GPU generation, physical touch interaction, and complete localization remain unqualified.**

**Video generation is in beta and is not ready for feedback. MiniMax H3 is somewhat usable; other video models remain experimental and less reliable.**

- Update through **Umbra Setup > Updates** using `UmbraSetup.bat` on Windows or `./umbra-setup.sh` on Linux, then reopen Studio. No new model downloads are required.
- For MOSS TXT2IMG/IMG2IMG, the **{}** button beside Add positive prompt field enables labeled JSON prompting. Scene/Location, Style/Metadata, Character, Object, Text and custom labels describe content. Bounding-box placement stays in **Edit** mode.
- Linux requires glibc 2.35+ and `python3-dev`, `build-essential`, `libgl1`, and `libglib2.0-0` or distribution equivalents. Optional AI Toolkit requires host Git and Node.js 20 or newer.

### Image Pipeline Controls

- Adjust **Flow Shift** above Detailers when the selected workflow supports it. Reset restores the workflow default; model-specific resolution or shift caps are not introduced.
- Choose PNG or JPEG and output quality at the bottom of supported image pipeline controls. PNG is lossless and displays 100%; JPEG starts at 90% and is adjustable.
- Preserve image controls across presets, projects and editing transfers. JPEG outputs retain Umbra generation metadata without re-encoding their pixels during metadata stamping.

### MOSS Prompt Fields

- Toggle structured prompting without losing field descriptions. Purpose labels, exact rendered text and metadata survive save/reload and media handoffs.
- Regular generation JSON contains content descriptions only. It does not send hidden or previously saved bounding-box coordinates.
- MOSS layout prompting remains experimental. Focused tests cover serialization, persistence and Edit-only coordinates; fresh GPU inference with the new content-only JSON mode has not been qualified.

### Fixes And Quality-of-Life Recap

- Improved: Flow Shift and output encoding controls are visible in supported image pipelines.
- Improved: MOSS prompts can be organized by purpose using the Positive Prompt header toggle.
- Fixed: Structured prompt fields no longer expose placement outside Edit mode.
- Improved: JPEG outputs retain generation identifiers and settings metadata.

## v0.90.25-beta - Video Studio Projects and Setup Compatibility

### TL;DR - Setup After Updating

**Umbra Remote mobile is supported in Beta. Further usability and device-compatibility improvements are ongoing.**

**Canvas is experimental on desktop and tablet and is not ready for feedback. Phone Remote does not expose Canvas. Background removal runs exclusively on CPU and was checked on illustrated fixtures with soft alpha and request-scoped cancellation. Photographic subjects, fresh GPU generation, physical touch interaction, and complete localization remain unqualified.**

**Video generation is in beta and is not ready for feedback. MiniMax H3 is somewhat usable; other video models remain experimental and less reliable.**

- Save your work and update through **Umbra Setup > Updates**, using `UmbraSetup.bat` on Windows or `./umbra-setup.sh` on Linux. Reopen Studio after updating. No new model downloads are required.
- If a Python upgrade previously rolled back at **was-node-suite-comfyui**, update Umbra first, then retry **Update Python 3.13** in Setup with ComfyUI stopped. This fixes the dependency guard rejecting three known legacy WAS source packages; unrelated dependency failures still retain the previous environment for recovery.
- Video Studio projects are saved under `User/UmbraUI/VideoStudioProjects`. Back up `User` and keep source media when moving an installation; project files do not embed imported images or videos.
- Linux requires glibc 2.35+ and `python3-dev`, `build-essential`, `libgl1`, and `libglib2.0-0` or distribution equivalents. Optional AI Toolkit requires host Git and Node.js 20 or newer.

### Video Studio Projects

- Organize imported media and shots in saved projects with autosave, explicit save feedback, undo/redo and protection against conflicting edits in another window.
- Drag project media onto shots or the timeline, reorder and duplicate shots, and adjust shot durations. Select the appropriate text, image, first/last-frame, reference or video mode supported by the workflow.
- Edit one shot prompt, optionally refine it with H3 Prompt Forge, and add an overall project prompt. Keep the LoRA stack next to prompting and project selection next to **Workflow & Models**.
- Browse imported media and recorded generated outputs in the larger project picker. Deleted output files are omitted. Output tracking applies to new project generations; older history is not automatically backfilled.
- Group workflow settings into models, sampling, frames, mid-generation and output sections, with upscaling and interpolation separated from advanced tuning. LTX controls show clearer motion, audio and retake states with less repeated text and empty space.
- Continue to use the upstream DaSiWa workflows without changing their node code. The timeline organizes generation shots; it does not automatically render or assemble an entire movie.

### Validation And Limits

- Project persistence, conflict handling, media tracking, mode-specific inputs, continuity isolation and native workflow payloads have focused regression coverage. Browser interaction checks cover editing and layout.
- The legacy WAS dependency guard has positive and negative regression checks; the three source packages install and import in isolated Windows Python 3.13. Full legacy requirements resolve with the wheel guard enabled.
- These checks do not qualify every custom-node combination, physical touch interaction or fresh H3/LTX GPU inference. Video retains its beta/experimental status.

### Fixes And Quality-of-Life Recap

- Fixed: Python migration rejected known legacy WAS Node Suite Git dependencies before attempting installation.
- Improved: Video projects keep media, shot prompts, timing and continuity together with clearer save feedback.
- Improved: H3 and LTX controls use clearer collapsible sections, mode-specific media slots and more compact prompting layouts.

## v0.90.24-beta - DaSiWa H3 Workflow Maintenance

### TL;DR - Setup After Updating

**Umbra Remote mobile is supported in Beta. Further usability and device-compatibility improvements are ongoing.**

**Canvas is experimental on desktop and tablet and is not ready for feedback. Phone Remote does not expose Canvas. Background removal runs exclusively on CPU and was checked on illustrated fixtures with soft alpha and request-scoped cancellation. Photographic subjects, fresh GPU generation, physical touch interaction, and complete localization remain unqualified.**

**Video generation is in beta and is not ready for feedback. MiniMax H3 is somewhat usable; other video models remain experimental and less reliable.**

- Update Studio through **Umbra Setup > Updates**. Open `UmbraSetup.bat` on Windows or `./umbra-setup.sh` on Linux, then update the managed DaSiWa custom nodes through Setup. Stop ComfyUI before maintenance and restart it afterward.
- The official H3 workflow now uses **C-MMH3-33**. Its segment nodes need DaSiWa **0.5.28 or newer**. Existing native captures remain saved, but must be recaptured from the new pinned original before running that revision. Existing model files can be reused; no new model downloads are introduced by this update.
- Linux requires glibc 2.35+ and `python3-dev`, `build-essential`, `libgl1`, and `libglib2.0-0` or distribution equivalents. Optional AI Toolkit requires host Git and Node.js 20 or newer.

### H3 Workflow Compatibility

- Refresh the unmodified upstream H3 graph to C-MMH3-33 with native continuity segment preparation and decoding for full-timeline and segment-only exports.
- Update Setup's class checks and minimum DaSiWa revision to include the sample-exact Opus segment export fixes.
- Keep the existing H3 selection key while updating source hashes, provenance and the displayed revision. Stale captures are held rather than silently running a different graph.
- Preserve the reviewed local Prompt Forge compatibility patch on current DaSiWa nodes, including migration, idempotence and safe refusal of unknown source edits.
- Verify updater ownership through the lightweight runtime identity endpoint. Slow tool-readiness checks no longer misidentify the correct running installation; startup readiness remains a separate gate and unknown listeners are still held.

### Fixes And Quality-of-Life Recap

- Improved: Official H3 workflow and Setup prerequisites match the newer upstream continuity graph.
- Improved: Workflow provenance and revision labels make required recaptures explicit while preserving saved selections.
- Fixed: Updating could stop before replacing files when a correct installation's readiness check exceeded the ownership timeout.

## v0.90.23-beta - Umbra Remote Mobile

### TL;DR - Setup After Updating

**Umbra Remote mobile is supported in Beta. Further usability and device-compatibility improvements are ongoing.**

**Canvas is experimental on desktop and tablet and is not ready for feedback. Phone Remote does not expose Canvas. Background removal runs exclusively on CPU and was checked on illustrated fixtures with soft alpha and request-scoped cancellation. Photographic subjects, fresh GPU generation, physical touch interaction, and complete localization remain unqualified.**

**Video generation is in beta and is not ready for feedback. MiniMax H3 is somewhat usable; other video models remain experimental and less reliable.**

- Save your work and update through **Umbra Setup > Updates**, then reopen Studio. Setup remains the installation and update home following the major setup-flow refactor.
- Update managed DaSiWa nodes through Setup to apply the reviewed Auto Prompt compatibility repair. No new model downloads are required for this update.
- Linux requires glibc 2.35+ and `python3-dev`, `build-essential`, `libgl1`, and `libglib2.0-0` or distribution equivalents. Optional AI Toolkit requires host Git and Node.js 20 or newer.

### Mobile Workspace And Gallery

- TXT2IMG, IMG2IMG, Inpainting and DaSiWa video put prompts first, keep Generate reachable and group other controls into collapsible settings.
- Larger previews, compact toolbars, mobile prompt catalogs, inpainting pan/zoom controls and a top-anchored Extras selector make better use of phone space.
- Gallery combines folders and media in a tap-to-navigate browser. A compact Gallery-only filmstrip retains shared viewing, selection, folder navigation and media actions.
- Touch menus require a fresh press before selecting an action. Nested menus use one panel with Back; Rename, readable inputs and reachable touch targets improve phone and tablet use.
- Visual Analysis uses compact icon controls and gives more space to imported media. Metadata imports no longer wait for optional clipboard copying.
- Phone video focuses on DaSiWa text-to-video and image-to-video with Auto Prompt. Director, FrameForge and Longshot remain desktop/tablet tools; Canvas and Manga retain their existing availability.

### Compatibility And Composition

- MOSS composition controls are available in Edit with bounding-box layout generation, clearly distinguished from instruction-based image editing. Manga remains in Extras.
- DaSiWa Auto Prompt preserves the reviewed local-model response formatting and migrates the previous modular patch safely during managed updates.

### Validation And Limits

- Targeted touch-menu regressions, TypeScript, lint, pipeline audits and frontend builds are checked against the candidate. Responsive layouts were inspected at phone, tablet, landscape and desktop sizes.
- Physical-device Safari/Samsung interaction and native Linux GPU inference remain unqualified. Existing generation qualification is retained where pipeline bytes are unchanged.

### Fixes And Quality-of-Life Recap

- Fixed: opening touch menus could accidentally activate an action; nested menus could overlap on mobile.
- Fixed: metadata import could wait on optional clipboard access, and mobile controls could be cramped or difficult to reach.
- Fixed: fresh Gallery folders could show a ZIP listing error before ComfyUI created its output directory.
- Fixed: DaSiWa Auto Prompt compatibility with the reviewed modular node layout.
- Improved: prompt-first mobile generation, folder navigation, Gallery-only OLED glass filmstrip, compact analysis controls and mobile Beta support status.

## v0.90.22-beta - Startup Readiness Fixes

### TL;DR - Setup After Updating

**Umbra Studio Mobile is experimental and is not ready for feedback.**

**Canvas is experimental on desktop and tablet and is not ready for feedback. Phone Remote does not expose Canvas. Background removal runs exclusively on CPU and was checked on illustrated fixtures with soft alpha and request-scoped cancellation. Photographic subjects, fresh GPU generation, physical touch interaction, and complete localization remain unqualified.**

**Video generation is in beta and is not ready for feedback. MiniMax H3 is
somewhat usable; other video models remain experimental and less reliable.**

- Save your work and update through **Umbra Setup > Updates**, then reopen Studio. Use `UmbraSetup.bat` on Windows or `./umbra-setup.sh` on Linux. This is a maintenance update; no new models, custom nodes or model downloads are required. Setup remains the installation and update home following the major setup-flow refactor.
- If ComfyUI reports an HTTP-listener startup failure, stop it through Studio's managed controls and launch it again. This update reports stalled starts clearly; it does not force-restart processes or change your Python dependencies.
- Linux requires glibc 2.35+ and `python3-dev`, `build-essential`, `libgl1`, and `libglib2.0-0` or distribution equivalents.

### Startup Reliability

- Setup and the update relaunch worker share a 120-second cold-start readiness budget. An owned Studio listener that is still initializing is no longer treated as ready; launcher spawn errors are returned to Setup.
- Managed ComfyUI launch verifies HTTP readiness before reporting success, with a bounded three-minute startup wait. A Python process or an open TCP port alone no longer counts as a healthy backend.
- Known Windows socket-accept startup failures surface an actionable error, and readiness requests stop waiting when startup has failed. Stale child callbacks cannot clear or poison a replacement process. Startup also refreshes the backend status cache.

### Validation And Limits

- Eight focused regression tests, a real isolated Windows managed ComfyUI launch, an actual Setup request delayed beyond 30 seconds, injected live-process/listener-failure recovery, and foreign-listener launch/stop protection checks passed.
- Windows and Linux archives receive isolated packaged startup, Setup and upgrade checks. Existing generation/model qualification is retained from v0.90.21-beta; this maintenance release changes startup handling rather than generation pipelines.
- The original Windows aiohttp crash was not naturally reproduced. Controlled fault injection verifies detection and managed stop/start recovery; it does not establish a fix for the upstream race. Native Linux GPU inference remains unqualified.

### Fixes And Quality-of-Life Recap

- Fixed: Setup could report a 30-second timeout while Studio was still starting normally.
- Fixed: ComfyUI could be reported as started or healthy before its HTTP server accepted requests.
- Fixed: failed ComfyUI startup could leave readiness polling waiting indefinitely.
- Improved: clear socket-failure messages, verified relaunch readiness, launcher error handling and backend status refresh.

## v0.90.21-beta - MOSS Image Support

### TL;DR - Setup After Updating

**Umbra Studio Mobile is experimental and is not ready for feedback.**

**Canvas is experimental on desktop and tablet and is not ready for feedback. Phone Remote does not expose Canvas. Background removal runs exclusively on CPU and was checked on illustrated fixtures with soft alpha and request-scoped cancellation. Photographic subjects, fresh GPU generation, physical touch interaction, and complete localization remain unqualified.**

**Video generation is in beta and is not ready for feedback. MiniMax H3 is
somewhat usable; other video models remain experimental and less reliable.**

- Save your work and update through **Umbra Setup > Updates**. Reopen `UmbraSetup.bat` on Windows or `./umbra-setup.sh` on Linux. Setup remains the installation and update home following the major setup-flow refactor.
- MOSS Image is optional. In **Setup > Models**, select **MOSS Image** (SFT) or **MOSS Image Base**. Either needs about **13.1 GB / 12.2 GiB** for its INT8 model, Qwen 3.5 encoder and shared FLUX.2 VAE; installing both adds about **5.4 GB / 5.0 GiB**. Existing shared files are reused. No model weights are bundled.
- Use **Setup > Advanced > Tools** to install or repair the selected MOSS prerequisites, then restart managed ComfyUI. MOSS requires native ComfyUI commit `e087d8f6cb7c6cdb11b59dc7c9bf17c79f8d877d` or a compatible descendant, plus Umbra Nodes and the declared mask-processing nodes. Setup applies a reviewed Umbra Nodes VAE-scale compatibility patch so MOSS high-resolution refinement uses the requested dimensions.
- Models use the Apache-2.0 license. Public automatic downloads and manual/browser downloads are supported without a Hugging Face token. Setup shows destinations under `Tools/ComfyUI/models/diffusion_models/`, `text_encoders/`, and `vae/` and verifies pinned SHA-256 hashes.
- Linux requires glibc 2.35+ and `python3-dev`, `build-essential`, `libgl1`, and `libglib2.0-0` or distribution equivalents. Optional AI Toolkit also requires host Git and Node.js 20+ with npm.

### MOSS Image

- Dedicated native text-to-image, img2img and masked-inpainting pipelines support both Base and SFT, including Manga Studio and Canvas through the shared generation controls.
- Use native MOSS flow sampling and skip-layer guidance, real negative conditioning, the Qwen 3.5 encoder and 128-channel FLUX.2 VAE latents. MOSS dimensions follow 16-pixel alignment with no model-specific resolution cap.
- Shared LoRA, detailer, high-resolution refinement, tiled VAE and output-upscale controls follow pipeline capabilities. Structured layout prompts are supported. MOSS does not advertise a dedicated instruction-edit model; masked image generation remains available in Canvas.

### Validation And Limits

- Real isolated Windows GPU checks produced images with both Base and SFT and exercised img2img, Manga generation/save, Manga-to-Canvas metadata transfer, masked inpainting, Canvas generation/layer acceptance, structured layout prompting, and high-resolution refinement with tiled VAE.
- Masked tests preserved every pixel outside the mask. A requested 768 x 576 high-resolution output rendered at exactly that size. Twelve targeted tests (43 assertions), 8x/16x VAE geometry checks and the 73-workflow/84-descriptor pipeline audit passed.
- Windows and Linux packages receive isolated startup and Setup checks. Native Linux GPU inference, arbitrary MOSS LoRAs and enabled detector/detailer inference remain unqualified; these checks do not cover every model setting or device.

### Fixes And Quality-of-Life Recap

- Fixed: Canvas native generations could appear in the Inpainting output folder when no pinned Gallery destination was selected.
- Fixed: managed API workflow readiness could be blocked by an unrelated native-video frontend bridge requirement.
- Fixed: high-resolution refinement assumed an 8x VAE and produced incorrect dimensions with MOSS's 16x VAE. Setup installs the reviewed compatibility patch and preserves it across managed node updates.
- Improved: Setup provides pinned MOSS prerequisites, shared-file reuse and verified native ComfyUI requirements.

## v0.90.20-beta - Native Video Input Compatibility Hotfix

### TL;DR - Setup After Updating

**Umbra Studio Mobile is experimental and is not ready for feedback.**

**Canvas is experimental on desktop and tablet and is not ready for feedback. Phone Remote does not expose Canvas. Background removal runs exclusively on CPU and was checked on illustrated fixtures with soft alpha and request-scoped cancellation. Photographic subjects, fresh GPU generation, physical touch interaction, and complete localization remain unqualified.**

**Video generation is in beta and is not ready for feedback. MiniMax H3 is somewhat usable; other video models remain experimental and less reliable.**

- Save your work and update through **Umbra Setup > Updates**, then reopen Studio. This hotfix repairs validation after a ComfyUI update; it does not require reinstalling custom nodes or redownloading models. Setup remains the installation and update home following the major setup-flow refactor.
- Existing video workflows still require their selected models and custom nodes. Linux requires glibc 2.35+ and `python3-dev`, `build-essential`, `libgl1`, and `libglib2.0-0` or distribution equivalents.

### Native Video Compatibility

- Recognize ComfyUI v3 autogrowing inputs such as `values.a` and `values.b`, fixing the false “ComfyMathExpression requires values” error when submitting a native DaSiWa workflow.
- Expand the selected branch of native dynamic selectors while retaining required-input, allowed-option, numeric-range and linked-output validation. Undeclared fields remain rejected.

### Validation And Limits

- Fourteen targeted regression tests reproduce the previous failure against a captured native workflow and verify the repair plus invalid-input rejection. Type checking, frontend lint/build and the shared pipeline audit are checked for this release.
- Real Windows MiniMax H3 checks completed native DaSiWa reference-to-video with cache, interpolation and scaling; FrameForge motion continuation and sequenced export; and Longshot two-shot continuation with saved takes. Resulting videos decoded successfully. These short smoke checks do not qualify every video option, duration or hardware configuration. Native Linux GPU inference remains unqualified.
- Windows and Linux portable archives receive fresh isolated startup checks. Unchanged image-editing and Setup behavior retain the prior release qualification.

### Fixes And Quality-of-Life Recap

- Fixed: native ComfyUI autogrowing inputs were mistaken for missing collection inputs, blocking DaSiWa video submission after updating ComfyUI.
- Improved: native dynamic selector inputs follow the active branch without weakening validation of unsupported inputs.

## v0.90.19-beta - Shared Image Edit And Native Qwen Editing

### TL;DR - Setup After Updating

**Umbra Studio Mobile is experimental and is not ready for feedback.**

**Canvas is experimental on desktop and tablet and is not ready for feedback. Phone Remote does not expose Canvas. Background removal runs exclusively on CPU and was checked on illustrated fixtures with soft alpha and request-scoped cancellation. Photographic subjects, fresh GPU generation, physical touch interaction, and complete localization remain unqualified.**

**Video generation is in beta and is not ready for feedback. MiniMax H3 is somewhat usable; other video models remain experimental and less reliable.**

- Save your work and update through **Umbra Setup > Updates**. Reopen `UmbraSetup.bat` on Windows or `./umbra-setup.sh` on Linux afterward. Setup remains the installation and update home following the major setup-flow refactor.
- **Qwen Image Edit 2511** is an optional Apache-2.0 editing model. In **Setup > Models**, select **Qwen Image Edit 2511** to install the FP8 mixed checkpoint and shared Qwen 2.5 VL encoder/VAE: about **30.2 GB / 28.1 GiB** in total, less when shared files are already installed. Use its managed dependency repair under **Advanced > Tools**, then restart managed ComfyUI.
- **Qwen Image 2.1** uses its existing, separate Setup model pack for generation and editing: about **17.3 GB / 16.1 GiB**. Its Qwen Research License restricts model-material use to non-commercial research/evaluation. Review the [license](https://huggingface.co/Qwen/Qwen-Image-2.1/blob/main/LICENSE) before downloading or using it. The older Qwen encoder and VAE are incompatible with 2.1.
- Qwen 2.1 editing requires native `TextEncodeQwenImage21` support. Setup declares reviewed ComfyUI commit `20b46065ef7f34fa21e8abebe8d0cca90a904d6d` or a compatible descendant and the required Umbra/mask-processing nodes. Generation weights remain separate downloads; no weights or Turbo LoRA are bundled.
- Manual/browser downloads are supported; no Hugging Face token is required. Setup displays exact destinations and verifies SHA-256 hashes. Models belong under `Tools/ComfyUI/models/diffusion_models/`, `text_encoders/`, and `vae/` as listed for the selected pack.
- Optional AI Toolkit requires host Git and Node.js 20+ with npm. Linux requires glibc 2.35+ and `python3-dev`, `build-essential`, `libgl1`, and `libglib2.0-0` or distribution equivalents.

### Shared Image Edit

- The Canvas/Edit selector exposes FLUX3, FLUX.2 Edit, HiDream O1, Qwen Image Edit and Qwen Image 2.1 through their own native pipelines. Shared controls follow the actual capabilities of each selected pipeline; ordinary masked-generation models remain in Canvas.
- Qwen Image Edit defaults to the official 2511 FP8 mixed checkpoint, retaining its paired encoders and source plus two additional reference images.
- Add a distinct Qwen Image 2.1 edit pipeline with its native encoder, dedicated VAE, 64-channel output latent, and source plus nine additional reference slots. Address the source as `<image1>` and subsequent references as `<image2>`, etc.
- Keep model-specific node graphs separate while sharing Canvas layers, masks, project persistence, LoRA controls, generation queue and output metadata. Compatible base/Turbo checkpoints share a pipeline and user-controlled sampling settings. Krea3 remains unavailable pending a verified open-weight editing contract.

### Validation And Limits

- Both Qwen pipelines completed real isolated Windows edits with output metadata retained. Qwen 2.1 used a second image as its color reference; every pixel outside the painted mask remained unchanged. These small illustrative checks do not qualify every edit task, resolution, LoRA or hardware configuration.
- 62 targeted tests (360 assertions), production/frontend TypeScript, frontend lint/build, and the 70-workflow/81-descriptor pipeline audit passed. Packaged startup, Setup and upgrade checks are recorded separately. Native Linux GPU inference remains unqualified.

### Fixes And Quality-of-Life Recap

- Fixed: Image Edit was restricted to FLUX3/Krea3 even when other instruction-editing pipelines were available.
- Fixed: FLUX3-only layout controls and stale layout-box requests could carry into another model's Edit workspace.
- Fixed: the FLUX3 reference limit now matches its declared source-plus-nine contract.
- Improved: Qwen 2.1 reference slots preserve order and discard stale template inputs; source-only edits keep the source binding intact.
- Improved: Setup exposes pinned Qwen 2511 model downloads and separate native Qwen dependency repairs, with shared-file reuse and visible license requirements.

## v0.90.18-beta - FLUX3 Generation And Canvas Editing

### TL;DR - Setup After Updating

**Umbra Studio Mobile is experimental and is not ready for feedback.**

**Canvas is experimental on desktop and tablet and is not ready for feedback. Phone Remote does not expose Canvas. Background removal runs exclusively on CPU and was checked on illustrated fixtures with soft alpha and request-scoped cancellation. Photographic subjects, fresh GPU generation, physical touch interaction, and complete localization remain unqualified.**

**Video generation is in beta and is not ready for feedback. MiniMax H3 is somewhat usable; other video models remain experimental and less reliable.**

- Save your work and update through **Umbra Setup > Updates**. Reopen `UmbraSetup.bat` on Windows or `./umbra-setup.sh` on Linux afterward. Setup remains the installation and update home following the major setup-flow refactor.
- For **FLUX3 Image Klein**, use Setup's **Advanced > Tools** to repair the FLUX3 generation/editing requirements, then restart managed ComfyUI. Native FLUX3 support requires ComfyUI commit `20b46065ef7f34fa21e8abebe8d0cca90a904d6d` or a compatible descendant; stable v0.40.0 alone is insufficient. Setup also installs the required Umbra Nodes and inpaint mask-processing nodes.
- In **Setup > Models**, select **FLUX3 Image Klein**. The three required default files total about **11.0 GB / 10.27 GiB**. Accept access and review the FLUX Kommunity License at the official [Black Forest Labs repository](https://huggingface.co/black-forest-labs/flux-3-image-klein-comfy). Generation weights are separate downloads and are not bundled.
- Browser/manual downloads work without entering a Hugging Face token in Setup. Place `flux3_image_klein_sd_int8_convrot.safetensors` in `Tools/ComfyUI/models/diffusion_models/`, `qwen3vl_4b_int8_convrot.safetensors` in `Tools/ComfyUI/models/text_encoders/`, and rename the downloaded `flux2-vae.safetensors` to `flux3-vae.safetensors` in `Tools/ComfyUI/models/vae/`. Choose **Verify selected** to check the pinned file hashes. Authenticated downloads through Setup remain optional.
- Optional AI Toolkit still requires host Git and Node.js 20+ with npm. Linux requires glibc 2.35+ and `python3-dev`, `build-essential`, `libgl1`, and `libglib2.0-0` or distribution equivalents.

### FLUX3 Generation And Edit

- Add shared FLUX3 text-to-image, image-to-image and native editing pipelines, also available to Power Prompter and Manga Studio through the shared generation catalog.
- The Canvas button now selects **Canvas** or **Edit**. Edit is available for supported native-edit model pipelines; both modes share the Canvas project, layers and generation controls.
- Support the editable source plus nine additional reference images and described layout boxes referenced as `<obj_1>`, `<obj_2>`, and so on in the prompt.
- Keep sampling and resolution user-controlled. Base and step-distilled checkpoints share the same pipeline; no Turbo LoRA is required. The installed distilled default uses 16 steps / CFG 1 with Euler/simple sampling.
- Preserve layout regions and edit-area settings through project save, reopen and restore points. Krea3 stays unavailable until an official open-weight editing contract can be verified; the optional FLUX3 prompt upsampler is not connected in this release.

### Validation And Limits

- Real isolated Windows FLUX3 generation and editing were exercised across portraits, two-person scenes, animals, interiors, landscapes, character style transfer, product materials and manga expressions. Eight before/after pairs completed; seven passed visual review and sunset relighting was partial.
- Targeted manga face edits preserved the dialogue, panel borders, opening scene and final panel. Whole-image editing can alter small details. Layout changes combined with hard mask boundaries can produce seams; exact outside-mask preservation does not guarantee a visually seamless edit.
- Targeted tests, inpaint regressions, source/type checks, frontend build/lint and the shared pipeline audit are qualified separately from packaged Windows/Linux startup and upgrade checks.

### Fixes And Quality-of-Life Recap

- Fixed: ComfyUI interprets literal layout arrays correctly, including empty layouts and compatible existing workflow copies.
- Fixed: FLUX3 uses a distinct portable VAE filename, preserving the existing FLUX.2 VAE and avoiding nested Windows path mismatches.
- Fixed: FLUX3 Setup repair declares native ComfyUI support and all required mask-processing nodes instead of relying on other feature installations.
- Improved: Setup verifies official pinned FLUX3 files and clearly supports browser downloads with exact destination instructions.
- Improved: Canvas and Edit share their selected model and settings while other workflow drafts remain independent.
- Improved: Managed ComfyUI upgrades preserve compatible newer source and local modifications, and Setup retains useful maintenance diagnostics.

## v0.90.17-beta - Community Video Studios And DaSiWa H3 Refresh

### TL;DR - Setup After Updating

**Umbra Studio Mobile is experimental and is not ready for feedback.**

**Canvas is experimental on desktop and tablet and is not ready for feedback. Phone Remote does not expose Canvas. Background removal runs exclusively on CPU and was checked on illustrated fixtures with soft alpha and request-scoped cancellation. Photographic subjects, fresh GPU generation, physical touch interaction, and complete localization remain unqualified.**

**Video generation is in beta and is not ready for feedback. MiniMax H3 is somewhat usable; other video models remain experimental and less reliable.**

- Save your work and update through **Umbra Setup > Updates**. Reopen `UmbraSetup.bat` on Windows or `./umbra-setup.sh` on Linux afterward. Setup remains the installation and update home following the major setup-flow refactor.
- **Longshot Studio** and **Frame Forge** are optional choices under **Umbra UI > Video**. Existing DaSiWa workflows and controls remain available. In Setup's **Advanced > Tools**, install the selected studio's dependency bundle, then restart managed ComfyUI.
- Longshot requires **Longshot Studio**, **H3 Longshot**, and **H3 Prompt Compiler** custom nodes. Setup downloads their original upstream repositories on request; they are not bundled or modified.
- For Frame Forge, install the **Frame Forge** application and **Frame Forge video** dependency bundle (H3 Motion Context). Its original editor runs locally in a separate managed Python 3.12 environment. Existing projects and settings are preserved. Optional speech/LTX and 3D WorldMirror bundles are separate; the 3D dependencies require substantial CUDA/native tooling and are not required for H3 video.
- For the refreshed **DaSiWa H3 C-MMH3-32** workflow, use Setup's official workflow dependency repair to install the reviewed DaSiWa 0.5.16 nodes. Restart ComfyUI and refresh/reconfigure the native workflow capture. The LTX C-LTX23-50 source is unchanged.
- Generation models remain separate downloads. The standard H3 reference model, shared encoder, FP16 video VAE and audio VAE total approximately **42.5 GB / 39.6 GiB**; existing compatible files can be reused. The optional H3 latent upscaler is approximately **691 MB**. Review model licenses and the exact selected files in Setup. No generation weights or Turbo LoRA are bundled.
- Optional AI Toolkit requires host Git and Node.js 20+ with npm. Linux requires glibc 2.35+ and `python3-dev`, `build-essential`, `libgl1`, and `libglib2.0-0` or distribution equivalents.

### Community Video Tools

- Embed Longshot Studio and Frame Forge as additional Video choices while keeping the established DaSiWa layout and workflow selection.
- Show missing prerequisites with a direct Setup action. Optional studio bundles are excluded from ordinary first-install repairs until selected.
- Preserve original upstream interfaces and code so managed updates can follow their reviewed repositories. Credit r34vtraining for Longshot, spacesimeco-hue and contributors for Frame Forge, and NikoDemon80 for H3 Motion Context.
- Keep Frame Forge projects in Umbra's User folder, with managed launch/stop, loopback-only hosting and preserved library settings across restarts.

### DaSiWa Workflow Refresh

- Update the reviewed DaSiWa node baseline to 0.5.16 and the original H3 workflow to C-MMH3-32.
- Wire native tiled latent upscale, RTX frame-generation and memory-budget controls through the existing editor; retain the compatible Prompt Forge compute patch.
- Add the separately selectable, checksum-pinned H3 latent upscaler resource and update dependency/provenance records.

### Validation And Limits

- Seven focused integration tests (52 assertions), frontend build/lint and production-source typecheck passed. Real isolated Linux GPU tests generated an H3 clip and a linked continuation through the original Frame Forge app; both MP4s decoded and registered as project takes, with continuation latents retained.
- Windows installation/launch and Linux installation, lifecycle and project preservation passed. These were short, low-resolution smoke generations, not production-quality render qualification. Longshot generation, optional 3D native builds, larger renders and Windows GPU inference remain unqualified. Archive, packaged startup and upgrade checks are recorded separately before publication.

### Fixes And Quality-of-Life Recap

- Fixed: Umbra Setup could exit with Studio when installation closed its parent process; Setup now survives that shutdown.
- Fixed: newer DaSiWa workflow exports with omitted unconnected widgets could misalign native editor controls.
- Improved: optional community video tools, prerequisite visibility and preserved project state without replacing the existing DaSiWa workflow.
- Improved: H3 upscale, frame-generation and memory controls match the reviewed native workflow and dependency requirements.

## v0.90.16-beta - Iris 3B And Official Turbo

### TL;DR - Setup After Updating

**Umbra Studio Mobile is experimental and is not ready for feedback.**

**Canvas is experimental on desktop and tablet and is not ready for feedback. Phone Remote does not expose Canvas. Background removal runs exclusively on CPU and was checked on illustrated fixtures with soft alpha and request-scoped cancellation. Photographic subjects, fresh GPU generation, physical touch interaction, and complete localization remain unqualified.**

**Video generation is in beta and is not ready for feedback. MiniMax H3 is somewhat usable; other video models remain experimental and less reliable.**

**Umbra Setup remains the home for installation and updates after the major setup-flow refactor.**

- Save your work and install through **Umbra Setup > Updates**. Reopen `UmbraSetup.bat` on Windows or `./umbra-setup.sh` on Linux after updating.
- Iris is optional. In Setup, select **Iris 3B** or **Iris 3B Turbo** under model prerequisites, install the matching custom nodes and models, then restart ComfyUI. Existing installs can repair the native Iris node pack through **Advanced > Tools**. The reviewed native integration requires ComfyUI 0.37+ and Comfy Kitchen 0.2.35+; update ComfyUI through Setup if necessary.
- Base needs approximately **19.40 GiB (20.83 GB)** including its shared encoder; Turbo needs **13.83 GiB (14.85 GB)**. Both together use **24.96 GiB (26.80 GB)** because the encoder is shared. Model weights are downloaded separately. Checkpoints use Apache 2.0; the shared encoder retains the catalog's Krea 2 Community License terms.
- Official Turbo uses its dedicated checkpoint, four Euler steps and the released sigma schedule. **No Turbo LoRA is required or installed.** If an older community Iris node pack conflicts, Setup holds it for review; move that pack out of `custom_nodes` before installing the native integration.
- Optional AI Toolkit requires host Git and Node.js 20+ with npm. Linux requires glibc 2.35+ and `python3-dev`, `build-essential`, `libgl1`, and `libglib2.0-0` or distribution equivalents.

### Iris Workflows

- Added separate base and official Turbo text-to-image and image-to-image pipelines, available through the shared generation controls and Manga Studio.
- Base exposes its native sampler and Iris schedule. Turbo preserves the official four-step, CFG-1, empty-negative contract in execution and saved generation metadata, even when older settings contain conflicting values.
- Pixel-space image-to-image preserves source sizing and denoise controls. Turbo image-to-image uses an experimental partial schedule. Manga keeps the user-selected long-side target with native dimension alignment and no model-specific resolution cap.
- Shared compatible style-LoRA controls and output upscaling remain available. These pixel pipelines do not support latent high-res fix, classic detailers, tiled VAE or Iris inpainting; unsupported controls are not advertised.

### Validation

Five focused control/persistence tests (98 assertions), eighteen native-node tests, and four real Linux GPU queue jobs passed: base and Turbo text-to-image and image-to-image. Output identifiers and Turbo generation metadata were verified. Source, type, lint, frontend build and pipeline audits pass. Packaged startup, archive and upgrade qualification is recorded separately before publication. Windows GPU generation remains unqualified because operating-system application control blocks the test environment; no new Iris style-LoRA or output-upscale GPU run is claimed.

### Fixes And Quality-of-Life Recap

- Fixed: Iris schedules being replaced by generic scheduler defaults during settings normalization.
- Fixed: pixel-space Iris samplers being rejected by generation-readiness checks.
- Fixed: conflicting Turbo settings leaking into saved generation metadata.
- Fixed: Windows release staging failing immediately when a transient file lock follows FFmpeg verification.
- Improved: shared encoder download deduplication, Iris-specific node onboarding and preserved conflicting community node installations.
- Improved: Iris model and sampling controls across shared workflows and Manga Studio.

## v0.90.15-beta - Reliability And Application Audit

### TL;DR - Setup After Updating

**Umbra Studio Mobile is experimental and is not ready for feedback.**

**Canvas is experimental on desktop and tablet and is not ready for feedback. Phone Remote does not expose Canvas. Background removal runs exclusively on CPU and was checked on illustrated fixtures with soft alpha and request-scoped cancellation. Photographic subjects, fresh GPU generation, physical touch interaction, and complete localization remain unqualified.**

**Video generation is in beta and is not ready for feedback. MiniMax H3 is somewhat usable; other video models remain experimental and less reliable.**

**Umbra Setup remains the home for installation and updates after the major setup-flow refactor.**

- Save your work and update through **Umbra Setup > Updates**. Reopen `UmbraSetup.bat` on Windows or `./umbra-setup.sh` on Linux when installation finishes, then launch Studio. A stale Setup session now asks you to reopen it before another installation.
- This patch requires no new generation models or accelerator changes. Existing models, outputs and projects remain preserved. If an installed custom node needs repair, use **Umbra Setup > Advanced > Tools** and restart ComfyUI afterward. Locally modified or divergent node repositories are held for review rather than overwritten.
- Optional AI Toolkit requires host Git and Node.js 20+ with npm. Linux requires glibc 2.35+ and `python3-dev`, `build-essential`, `libgl1`, and `libglib2.0-0` or distribution equivalents.

### Setup And Editing Reliability

- Setup keeps bounded, redacted job logs and history across restarts, improves custom-node repair and Linux compiler detection, and handles interrupted upgrades and obsolete sessions more clearly.
- Gallery transfers and exported images retain generation identifiers, wildcard choices, Unicode prompts and supported PNG/JPEG metadata. Canvas mask edits persist, and dataset moves preserve shared captions and recover cleanly from collisions.
- Manga generation uses your chosen long-side target and the selected workflow's actual dimension requirements. Model recommendations do not impose a separate Manga resolution cap; unsupported workflow dimensions produce an actionable error.
- Phone settings and Gallery menus behave more consistently. Closing a context menu preserves the surrounding editor or viewer, and model reinspection refreshes the visible results.

### Security And Localization

- Tightened authenticated filesystem and settings access, external-root permissions, session handling, bounded metadata decoding and remote dataset downloads. Runtime image processing, routing and HTML sanitization dependencies have been updated.
- Japanese, Simplified Chinese, Korean and German catalogs now cover additional Manga, Canvas and shared controls; standalone Manga windows hydrate the saved language. User project and font names remain unchanged by translation.
- Localization remains incomplete for some dynamic labels and errors. Nine development/build dependency packages remain flagged for follow-up; this release does not claim a complete dependency-security clearance.

### Validation

The reviewed source passed focused API, persistence, security, metadata, localization, generation-contract, source-export, TypeScript, lint and frontend build checks. Native Linux first-use and Anima generation, enhancements and cancellation were exercised. Windows GPU generation remains blocked in the test environment by operating-system application control; security protection was kept enabled. Broader model-family, training, video and physical-device testing remain outstanding. Exact packaged startup and upgrade qualification is recorded separately before publication.

### Fixes And Quality-of-Life Recap

- Fixed: lost image metadata during editing transfers and exports, stale Canvas masks, caption move collisions and numeric tagger defaults.
- Fixed: stale Setup installation attempts, fragile node repair, incomplete progress and refreshed model-state handling.
- Fixed: filesystem permission gaps, malformed authentication settings, oversized metadata and unsafe remote import edge cases.
- Improved: uncapped Manga long-side targets with workflow-aware validation, persistent Setup logs and safer release-source filtering.
- Improved: narrow-screen settings, menu dismissal and translated Manga/Canvas controls.

## v0.90.14-beta - LoRA And Detailer Controls

### TL;DR - Setup After Updating

**Umbra Studio Mobile is experimental and is not ready for feedback.**

**Canvas is experimental on desktop and tablet and is not ready for feedback. Phone Remote does not expose Canvas. Background removal runs exclusively on CPU and was checked on illustrated fixtures with soft alpha and request-scoped cancellation. Photographic subjects, fresh GPU generation, physical touch interaction, and complete localization remain unqualified.**

**Video generation is in beta and is not ready for feedback. MiniMax H3 is somewhat usable; other video models remain experimental and less reliable.**

**Umbra Setup remains the home for installation and updates after the setup-flow refactor.**

- Save work and install through **Umbra Setup > Updates**. Reopen `UmbraSetup.bat` on Windows or `./umbra-setup.sh` on Linux after updating, then launch Studio. This patch requires no new models, ComfyUI installation, custom-node update or accelerator changes.
- Existing LoRA stacks, detailer stages, model files and projects remain preserved. Optional AI Toolkit requires host Git and Node.js 20+ with npm. Linux requires glibc 2.35+ and `python3-dev`, `build-essential`, `libgl1`, and `libglib2.0-0` or distribution equivalents.

### Shared Controls

- Image tools and Power Prompter use a consistent LoRA row with clear strengths, metadata words, copy actions, enablement and removal. Video keeps its family-specific stage/audio controls and native slot ordering while using matching presentation. Narrow layouts retain reachable touch controls.
- Detailer stages and output upscaling now have clearer on/off switches, stage headers and actions across the shared controls, including Manga Studio. Existing settings and processing order retain their established behavior.
- Manga Studio retrieves LoRA trigger/trained-word metadata when a LoRA is selected and retries after catalog refresh or reconnect, while preserving newer project edits.

### Validation

Focused independent component, persistence and browser checks cover the changed controls. Source, TypeScript, lint, frontend build and pipeline audits pass; clean package startup and archive checks are recorded separately. No new GPU generation or managed-tool installation was run for this interface patch.

### Fixes And Quality-of-Life Recap

- Fixed: delayed or refreshed LoRA metadata failing to reach Manga Studio's selected entries.
- Fixed: cramped LoRA strengths and undersized touch actions in narrow layouts, unclear duplicate video slots and removal styling.
- Improved: consistent LoRA presentation across shared image, Power Prompter and video controls.
- Improved: clearer detailer and output-upscale switches and stage actions.

## v0.90.13-beta - Wulver Image Pipelines

### TL;DR - Setup After Updating

**Umbra Studio Mobile is experimental and is not ready for feedback.**

**Canvas is experimental on desktop and tablet and is not ready for feedback. Phone Remote does not expose Canvas. Background removal runs exclusively on CPU and was checked on illustrated fixtures with soft alpha and request-scoped cancellation. Photographic subjects, fresh GPU generation, physical touch interaction, and complete localization remain unqualified.**

**Video generation is in beta and is not ready for feedback. MiniMax H3 is somewhat usable; other video models remain experimental and less reliable.**

**This update continues the massive refactor of Umbra Studio's setup flow. Use Umbra Setup for installation and updates.**

- Save work and install through **Umbra Setup > Updates**. Reopen `UmbraSetup.bat` on Windows or `./umbra-setup.sh` on Linux after the update completes.
- For Wulver, open **Advanced > Models > Generation prerequisites**, select **Wulver Turbo v0.5**, and install the selection. The FP8 Turbo model, Qwen3-VL 4B BF16 encoder and shared Qwen Image VAE total about **21.95 GB (20.44 GiB)**. Existing matching files are verified and reused. Review the linked **Krea 2 Community License** before downloading or using the model.
- **Wulver Non-Turbo v0.5** is optional: its BF16 model plus the same prerequisites total about **34.77 GB (32.38 GiB)**. The optional full-precision Turbo pack uses the same total. Choose the pipeline matching your weights; Turbo defaults to 8 steps/CFG 1, Non-Turbo to 52 steps/CFG 3.5, both Euler/simple. All controls remain editable.
- Update managed ComfyUI and custom nodes through **Umbra Setup > Advanced > Tools**, then restart ComfyUI before generation. Select **Wulver Turbo** or **Wulver Non-Turbo** in Umbra UI, Power Prompter, Canvas or Manga Studio.
- Manual W4A8 Turbo is an optional **7.68 GB** model download, requiring ComfyUI 0.31+, NVIDIA SM 8.0+ and PyTorch cu130+. Place it in `Tools/ComfyUI/models/diffusion_models` and select it explicitly. This quantization is not generation-qualified in this release; INT8 and GGUF variants are not advertised by the new pipelines.
- Existing families need no new downloads. Models, outputs and installed tools remain preserved. Optional AI Toolkit still requires host Node.js 20+ with npm. Linux requires glibc 2.35+ and `python3-dev`, `build-essential`, `libgl1`, and `libglib2.0-0` or distribution equivalents.

### Wulver Shared Image Controls

- Six dedicated workflows cover text-to-image, image-to-image and masked inpainting for Turbo and Non-Turbo, with the shared queue, Power Prompter and Manga scene generation.
- Model-only LoRA stacks preserve the text encoder, resolve extensionless tokens and qualified paths, and reject ambiguous filenames before dispatch. Image identifiers, prompt settings and generation metadata use the existing shared output and editing handoffs.
- Sampling controls, high-res fix, ordered detailer stages, output upscaling and applicable tiled VAE processing follow the shared image pipeline contract. Native masked inpainting retains its standard masked encoder and supports tiled decoding; it does not claim tiled masked encoding.
- Real negative text conditioning remains connected when CFG is raised. At CFG 1, negative prompts have no effect. There is no Wulver-specific resolution cap.

### Fixes And Quality-of-Life Recap

- Fixed: Manga Studio now loads the selected family's recommended sampling settings while preserving the chosen resolution, enhancements, seed and batch settings.
- Improved: Wulver Turbo and Non-Turbo have separate workflows, defaults, model resources and metadata recognition across the shared image tools.
- Improved: Setup resolves Wulver prerequisites, verifies pinned sizes and checksums, and deduplicates the shared VAE.

## v0.90.12-beta - Manga Studio And Setup Regression Repairs

### TL;DR - Setup After Updating

**Umbra Studio Mobile is experimental and is not ready for feedback.**

**Canvas is experimental on desktop and tablet and is not ready for feedback. Phone Remote does not expose Canvas. Background removal runs exclusively on CPU and was checked on illustrated fixtures with soft alpha and request-scoped cancellation. Photographic subjects, fresh GPU generation, physical touch interaction, and complete localization remain unqualified.**

**Video generation is in beta and is not ready for feedback. MiniMax H3 is somewhat usable; other video models remain experimental and less reliable.**

**This update continues repairs after the massive refactor of Umbra Studio's setup flow.**

- Save work, install through **Umbra Setup > Updates**, then close and reopen `UmbraSetup.bat` on Windows or `./umbra-setup.sh` on Linux after active operations finish. Linux users updating from an older Setup should reopen Setup if its old Launch action fails; the repaired launcher is in the new session. Manual app launch remains `UmbraStudio.bat` or `./start-umbra.sh`.
- Open **Umbra UI > Extras > Manga Studio** to try the experimental desktop/tablet editor. Importing still images or GIFs needs no models. Optional scene generation uses your existing managed ComfyUI, pipeline custom nodes and selected model resources; install missing requirements through Setup. Required download sizes depend on the selected family. No additional resources are required for existing tools.
- Save editable manga books under `User/MangaStudio/Projects`; custom fonts belong in `User/Fonts`. PNG/PDF exports are still editions. HTML embeds the book and animations for a browser reader; physical mobile devices and complete localization remain unqualified.
- Reopened Setup removes obsolete Umbra Updater launchers and standalone UI files. Keep using **Umbra Setup** for installation and updates. Small temporary archive stubs preserve compatibility with older cached update workers and are removed after installation or successful Setup startup.
- App updates preserve installed tools, Python environments, models, outputs and datasets. No new model downloads are required for this patch. Custom-node dependency receipts now include nested files; Setup may ask to verify/install custom-node requirements again. Dependency maintenance can download packages.
- Use **Advanced > Tools** for explicit Python, PyTorch/CUDA or SageAttention maintenance. Both tools' Python migrations use their own fresh environment resolution and retained rollback. Explicit accelerator actions can download several GB; they preserve unrelated packages and hold unsupported combinations rather than guessing. Current reviewed Windows Triton mappings include Torch 2.11 through 2.14; Sage installation uses the version matching the installed Torch.
- Git ownership/access failures remain visible holds. Setup preserves local files and commits instead of resetting failed updates or silently changing global Git trust. Review the reported ownership/access issue before retrying; restarting a working tool does not prove its repository can update.
- Windows/Linux packages retain bundled FFmpeg/ffprobe and lightweight CPU helpers, without tagger weights. Optional AI Toolkit requires Node.js 20+ with npm. Linux requires glibc 2.35+ and the host packages in `REQUIREMENTS.md`.

### Manga Studio

- Compose multi-page books with 55 templates, adjustable gutters, diagonal panel clipping, background and character image layers, locking, undo and a page/image filmstrip. Gallery, filmstrip and lightbox image menus can add artwork to a manga project.
- Editable speech, off-screen dialogue, thoughts, telepathy and effects include hand-drawn balloon contours, integrated tails, adjustable spikes, text/balloon fitting, independent lettering rotation and perspective controls. Comic Neue and Bangers fonts ship with OFL notices; users can supply their own fonts.
- Optional scene generation shares Umbra's image queue, model resources, high-res fix, detailer stages, tiled VAE, LoRAs and output upscaling. Panel sizing follows a user-selected long-side target and the shared workflow contract, without model-specific recommendation caps. Results enter the image tray for placement.
- Source-image metadata, image identifiers and resolved wildcard choices survive project saves and editing transfers. Tray and viewer menus send still images/parameters to TXT2IMG, IMG2IMG, Inpainting and Canvas.
- Direct GIF import preserves original bytes, dimensions and timing. Each layer has independent speed, looping and visibility/hover playback. GIFs do not use the still-image editor transfer actions.
- Export individual page PNGs, a PNG ZIP, the whole book as a still PDF, or a self-contained animated HTML reader. HTML has a black surround, no visible page labels, zoom/fit controls, autoplay in view and an optional lettering switch. Preview the reader inside Studio at full, tablet or phone width.
- Manga Studio remains experimental. Browser preview, persistence and metadata checks are distinct from GPU generation and physical touch qualification; see Validation below.

### Update And Maintenance Safety

- Retired standalone Updater source and UI are replaced by Setup’s shared update controller. Cleanup is limited to known regular application files after packaged Setup is available; redirected paths, directories, user data, tool installations and update workspaces are preserved. The main app and update worker no longer require retired updater files.
- Standalone and reused Setup sessions adopt fresh shutdown evidence for the matching installation, including managed-tool descendants, and wait until those processes exit before file replacement. OS process start identity prevents obsolete session PIDs from authorizing termination. Linux process execution changes remain part of the same live process.
- Linux update relaunch uses Bash for the Bash launcher and cleans its own process group on failed attempts. Same-version stale snapshots hold new mutations while status, cancellation and close/reopen recovery stay available. Legacy app update links reuse the unified Setup status route.
- Setup launch waits for the matching application to report ready before handing off. Slow startup responses get a bounded read-only retry; foreign or malformed installation identities still hold immediately. Overlapping launch requests share one startup operation instead of spawning duplicate applications.
- Failed Git pull/fetch or diverged fetched revisions preserve tracked edits and local commits. No automatic global ownership-trust exception is written. Required-node failures retain the useful Git ownership/access explanation.
- Explicit Python migration, ordinary dependency repair and accelerator updates use separate policies for the selected tool. Requested Torch/Sage/Triton changes can proceed without releasing unrelated packages; logs distinguish actual version changes from no-op maintenance.
- Fresh Linux CUDA installation permits PyTorch's required Triton dependency without releasing optional Sage packages. Existing installed accelerator versions remain protected during ordinary repair.
- Reviewed Windows SageAttention combinations download a checksum-pinned stable-ABI wheel while retaining PyTorch. Source builds find the tool's own build entrypoints, recognize 64-bit Visual Studio editions, and preserve PyTorch's compiler dialect. Linux source builds select an available compiler and use C++20 for PyTorch 2.14.
- Linux AI Toolkit verifies SQLite with an actual query and rebuilds the exact installed native addon in an owned temporary directory when its prebuilt binary requires a newer glibc. This supports the documented Ubuntu 22.04 baseline without replacing datasets or the database.
- Ordinary-node verification fingerprints the bounded local requirements/constraints closure. Changing a nested include invalidates its receipt; readiness parses those declarations without treating valid include directives as missing packages.

### Guided Setup

- Model families requiring an externally supplied checkpoint offer **Open Model Manager / import checkpoint**, keep Setup open, and refresh the local checkpoint list on return. Empty automatic packs do not start an installer or close Studio.
- Rapid selection saves are serialized and stale reads cannot replace newer choices. Installation waits for acknowledged selections; a failed save can recover and retry. Same-step refresh preserves keyboard focus, expanded file/license/access details, scroll and entered session tokens.
- Stable readiness recovery instructions use translated issue codes in all five interface languages. Model names, paths, licenses and raw diagnostics stay original. Model Manager opens only after Studio reports ready.

### Release Integrity

- Clean public-source exports reject recognized model-weight files regardless of size; legitimate Python path configuration and non-model binary assets remain allowed. Publishing, updater discovery and migration version-folder checks share the same release-version grammar, including combined prerelease/build metadata.

### Validation

Manga editor/model/persistence checks pass with 33 targeted tests, plus independent checks of source-image identifiers, GIF settings, output receipts, oversized-result recovery and export-library notices. Browser preview checks cover independent animation playback, off-screen pausing, lettering visibility, reader zoom, responsive phone width and still-image editor handoffs. Downloaded HTML offline execution, physical mobile devices, complete Manga localization and all-model/GPU combinations remain unqualified.

Focused Windows and native Ubuntu 22.04 Docker checks cover dependency policy, real local Git preservation, nested requirement verification, owned process shutdown/exec/relaunch, CPU helper imports, FFmpeg encode/decode, Setup state and browser interaction. Fresh managed ComfyUI and AI Toolkit installations also pass real RTX 4090 CUDA checks on both platforms. Windows uses the reviewed Sage wheel; Linux compiles the pinned Sage source. Both pass Triton and Sage numerical kernel checks, Anima Turbo txt2img, and queued two-step training with finite saved LoRA weights. Windows img2img passes through the production UI. Linux generation replays the UI request through Umbra's queue. These are targeted smoke checks, not full production-training or all-model/GPU qualification. Selection browser fixtures and archive qualification are recorded separately.

### Fixes And Quality-of-Life Recap

- Improved: page composition, lettering, source metadata handoffs and independent GIF playback in the new experimental Manga Studio.
- Improved: complete-book PDF/HTML exports with optional lettering and reader zoom controls.
- Improved: obsolete Umbra Updater launchers are removed automatically, with a compatibility bridge for existing installs.
- Fixed: standalone updates bypassing process-exit waits and Linux update relaunch using the wrong shell.
- Fixed: failed Git maintenance discarding local work, hidden ownership errors and automatic global trust changes.
- Fixed: guided AI Toolkit Python repair and explicit accelerator maintenance using inappropriate dependency constraints.
- Fixed: nested dependency receipts and readiness disagreeing with installed requirements.
- Fixed: stale Setup mutation admission, legacy update reuse, empty checkpoint installers and overlapping selection saves.
- Improved: keyboard focus, expanded review details, retry recovery and localized readiness instructions.
- Improved: model exclusion during source export and consistent release-version recognition.
- Fixed: fresh Linux CUDA dependency resolution and AI Toolkit SQLite compatibility on glibc 2.35.
- Fixed: Setup rejecting a slow first startup as an unverified installation or closing before the app reports ready.
- Improved: reviewed Windows Sage downloads and compiler setup for native Linux Sage builds.

## v0.90.11-beta - Setup Release Browser And Safe Installation Handoff

### TL;DR - Setup After Updating

**Umbra Studio Mobile is experimental and is not ready for feedback.**

**Canvas is experimental on desktop and tablet and is not ready for feedback. Phone Remote does not expose Canvas. Background removal runs exclusively on CPU and was checked on illustrated fixtures with soft alpha and request-scoped cancellation. Photographic subjects, fresh GPU generation, physical touch interaction, and complete localization remain unqualified.**

**Video generation is in beta and is not ready for feedback. MiniMax H3 is somewhat usable; other video models remain experimental and less reliable.**

**Recent updates include a massive refactor of Umbra Studio's setup flow.**

- Install through **Umbra Setup > Updates**, then reopen `UmbraSetup.bat` on Windows or `./umbra-setup.sh` on Linux to use the updated interface. Finish active downloads/installations before reopening Setup.
- Save your work before starting an installation. Opening Setup keeps Umbra running; starting installation closes the matching Umbra Studio and its managed tools, waits for them to exit, and holds if generation work is queued or shutdown cannot be verified. Launch Umbra again from Setup after maintenance.
- No additional models, custom nodes, or Python upgrades are required for these repairs. Installed tools, Python environments, models, outputs and datasets remain preserved.
- Damaged Gallery, Remote and Power Prompter UI session JSON is recovered when loaded or saved. The exact damaged file is retained beside the original as a uniquely named `.corrupt-...bak` backup before existing defaults are restored. Valid sessions and non-session data are not reset. Filesystem/permission failures remain visible errors.
- Windows and Linux archives retain bundled FFmpeg/ffprobe and lightweight CPU helpers without tagger weights. Optional AI Toolkit requires host Git and Node.js 20+ with npm. Linux requires glibc 2.35+, `python3-dev`, `build-essential`, `libgl1`, and `libglib2.0-0` or distribution equivalents; see `REQUIREMENTS.md`.

### Setup Updates

- Restored the updater's version sidebar, selected-release details and installed/selected version comparison inside the desktop Setup window. Full compatible release history is paginated; installed and older versions remain selectable for reading notes, while installation requires a newer version.
- Patch notes render GitHub-flavored Markdown with headings, paragraph spacing, nested lists, tables, quotes and code blocks. Remote HTML is sanitized; external links open safely. Long notes scroll separately while installation controls remain visible.
- Download progress shows the actual download percentage. Verification/extraction/application remain in a working state until installation succeeds; a completed download does not prematurely offer launch.
- Setup installers share an owned-runtime shutdown handoff. A foreign listener, unavailable/active generation queue, lingering owned process or occupied listener holds installation before installer files are written. Read-only verification stays read-only.
- The app update worker waits for tracked managed tools even if its server already exited, then rechecks processes and the TCP listener immediately before replacing application files.

### UI Session Recovery

- Recovery is limited to `gallery-ui-session`, `remote-ui-session`, and `powerprompter-ui`. Backup failure prevents a reset; valid files keep their exact contents.
- Reads and saves share the per-file mutation queue, preserving concurrent saves and existing stale-write protection. Atomic configuration writes sync before replacement.

### Validation

Focused Windows checks passed 20 regression tests, 34 isolated backend API assertions, six actual Setup installer-handoff assertions using owned fixture processes and a fixture installer, and 30 browser assertions against the actual Setup page. Browser update responses were simulated; checks covered published note formatting, unsafe HTML filtering, release selection, progress/launch states, responsive layouts and German/Japanese labels. Native packages and archive checks cover Windows and Linux. Fresh GPU generation, full training, real third-party tool installation and local Linux runtime/GPU checks were not rerun for this patch.

### Fixes And Quality-of-Life Recap

- Fixed: damaged UI session JSON repeatedly failing to load or save.
- Fixed: installation proceeding without waiting for tracked managed tool processes to exit.
- Fixed: completed downloads looking like completed installations.
- Improved: restored full compatible version history and release selection.
- Improved: readable GitHub-style patch notes and visible installation controls.
- Improved: owned-runtime shutdown checks, preserved session backups and concurrent settings saves.

## v0.90.10-beta - Image And Prompt Transfers To Video

### TL;DR - Setup After Updating

**Umbra Studio Mobile is experimental and is not ready for feedback.**

**Canvas is experimental on desktop and tablet and is not ready for feedback. Phone Remote does not expose Canvas. Background removal runs exclusively on CPU and was checked on illustrated fixtures with soft alpha and request-scoped cancellation. Photographic subjects, fresh GPU generation, physical touch interaction, and complete localization remain unqualified.**

**Video generation is in beta and is not ready for feedback. MiniMax H3 is somewhat usable; other video models remain experimental and less reliable.**

**Recent updates include a massive refactor of Umbra Studio's setup flow.**

- Install the app update through **Umbra Setup > Updates**, then reopen Umbra Studio. If Setup was already open, finish active installations before closing and reopening `UmbraSetup.bat` on Windows or `./umbra-setup.sh` on Linux.
- No additional model downloads, custom-node updates or Python upgrades are required for this transfer fix. Existing video generation still requires its selected model and managed ComfyUI prerequisites. AI Toolkit remains optional for training.
- From Gallery, the filmstrip or the image viewer, use **Use as First Frame** to send the image and its saved prompt to video generation. Images without prompt metadata retain the destination's current prompt. First/last frames and LTX middle-frame timelines are supported; ordinary video sources select LTX V2V.
- Windows and Linux archives retain bundled FFmpeg/ffprobe and lightweight CPU helpers, without tagger weights. Linux requires glibc 2.35+ and the host packages in `REQUIREMENTS.md`. Updates preserve installed tools, models, outputs and datasets.

### Video Transfer Repairs

- The default official video editor now receives the shared media payload from Gallery, filmstrip and lightbox sends. It waits for the selected workflow to load, stages media into this installation's ComfyUI input folder, and transfers the saved prompt into the video editor.
- First/last images select the matching H3 or LTX mode. LTX first/middle/last guidance preserves its timeline; adding H3 reference images preserves a continuation, while a new primary source exits stale continuation or retake mode.
- Failed copies remain available for retry with a visible error. Generation is held until the transfer completes. A newer send supersedes an older unfinished request.
- Adapted video controls also transfer H3 Director prompts, restore saved controls before applying incoming media, accept prompts stored as separate fields, and clear an old negative prompt when the incoming prompt has an empty negative.

### Validation

Focused checks passed 21 regression tests, 17 isolated browser scenarios and native H3/LTX workflow configuration. Browser scenarios mounted production editors with synthetic API responses and public workflow sources; they covered metadata, delayed loading, pre-mount transfers, copy retry, consecutive sends and frame placement. Native builds and archive checks cover Windows and Linux. Fresh GPU video generation, full Gallery menu interaction, actual ComfyUI capture and local Linux runtime/GPU operation were not rerun for this transfer patch.

### Fixes And Quality-of-Life Recap

- Fixed: the default video editor ignoring images and prompts sent from Gallery, filmstrip and lightbox.
- Fixed: adapted H3 Director dropping transferred prompts and retaining hidden old references.
- Fixed: segment-only prompts being ignored and old negative prompts surviving a new prompt transfer.
- Improved: correct frame slots, pending transfers during loading, visible failures and retry handling.
- Improved: rapid consecutive sends keep the newest image and prompt together.

## v0.90.9-beta - Existing Installation And Dependency Repairs

### TL;DR - Setup After Updating

**Umbra Studio Mobile is experimental and is not ready for feedback.**

**Canvas is experimental on desktop and tablet and is not ready for feedback. Phone Remote does not expose Canvas. Background removal runs exclusively on CPU and was checked on illustrated fixtures with soft alpha and request-scoped cancellation. Photographic subjects, fresh GPU generation, physical touch interaction, and complete localization remain unqualified.**

**Video generation is in beta and is not ready for feedback. MiniMax H3 is somewhat usable; other video models remain experimental and less reliable.**

**This release continues the massive refactor of Umbra Studio's setup flow and repairs upgrade failures affecting existing installations.**

- After updating, close and reopen `UmbraSetup.bat` on Windows or `./umbra-setup.sh` on Linux to use the installed Setup version. Finish active installations or downloads first.
- If ComfyUI still reports a missing Microsoft Store Python or a dependency conflict, stop ComfyUI, then use **Advanced > Tools > ComfyUI > Update Python 3.13**. The rebuild prepares the reviewed background-removal dependencies before custom-node installation. An incompatible explicit node requirement stops the upgrade and restores the previous environment; review the named node's dependency error before retrying.
- AI Toolkit remains optional. Its web UI needs host Node.js 20+ with npm. On Windows, if Node was installed while Umbra was open, retry installation or launch: Umbra now checks the current registered PATH without requiring an app restart or changing the system PATH. Older AI Toolkit checkouts should be updated before **Update Python 3.12**.
- No new model downloads are required. App updates preserve installed tools and Python environments. Explicit Python rebuilds need internet access, several GB of dependency downloads and space for the retained backup. Models, outputs, datasets and custom-node code remain in place. Launch the repaired tool from Umbra after maintenance to verify your workflows.
- Windows and Linux archives include FFmpeg/ffprobe and lightweight CPU helpers; tagger weights remain optional. Linux requires glibc 2.35+ and the host packages described in `REQUIREMENTS.md`.

### Existing Installation Reliability

- ComfyUI Python rebuilds recognize local and nested custom-node requirements for transparent-background and AlbumentationsX. Setup prepares the checksum-verified compatibility recipe first and holds its packages and the installed Torch/CUDA versions through dependency installation.
- Explicit incompatible node requirements remain a compatibility hold. Failed rebuilds restore the previous background-compatibility record along with the old Python environment and setup markers.
- Inactive optional augmentation extras no longer cause false background-removal compatibility warnings; active legacy dependency consumers still require review.
- Setup displays structured dependency and recovery instructions when an installer fails, instead of showing only an exit code.
- AI Toolkit installation and launch share verification of a supported Node executable and its matching npm CLI. Missing npm and unsupported Node versions still show a prerequisite error.

### Validation

Windows checks covered 24 regression tests, real managed Python 3.13.16 dependency rebuilding, pip consistency, a CUDA tensor operation, background preprocessing, incompatible requirement holds, unchanged package inventory on rejected requests, stale-PATH Node discovery, and isolated backend/Setup APIs and browser failure display. The API failure-display check used controlled child installer output; the package resolver checks used real dependencies. Native builds and archive validation cover both platforms. Fresh generation, full training and local Linux runtime/GPU operation remain unqualified for this installer patch.

### Fixes And Quality-of-Life Recap

- Fixed: background-removal dependency conflicts during existing ComfyUI Python upgrades.
- Fixed: inactive optional augmentation extras causing false compatibility warnings.
- Fixed: AI Toolkit failing to discover Node installed after Umbra started on Windows.
- Improved: failed upgrades restore the previous compatibility record.
- Improved: Setup shows dependency reasons and recovery instructions.

## v0.90.8-beta - Desktop Setup Wizard And Session Repairs

### TL;DR - Setup After Updating

**Umbra Studio Mobile is experimental and is not ready for feedback.**

**Canvas is experimental on desktop and tablet and is not ready for feedback. Phone Remote does not expose Canvas. Background removal runs exclusively on CPU and was checked on illustrated fixtures with soft alpha and request-scoped cancellation. Photographic subjects, fresh GPU generation, physical touch interaction, and complete localization remain unqualified.**

**Video generation is in beta and is not ready for feedback. MiniMax H3 is somewhat usable; other video models remain experimental and less reliable.**

**This release continues the massive refactor of Umbra Studio's setup flow. Setup now uses the full desktop window and shows one task at a time.**

- After updating, reopen `UmbraSetup.bat` on Windows or `./umbra-setup.sh` on Linux. Setup replaces an old idle cached session with the installed version. Finish any active installation or download before reopening.
- **Guided setup** starts with language, then ComfyUI, optional AI Toolkit, custom nodes, support models, generation resources and readiness. Existing setups resume at the first incomplete step. A broken ComfyUI Python environment leads with **Update Python 3.13**. The checks do not generate a test image.
- Individual maintenance is under **Advanced > Tools**, including **ComfyUI > Update Python 3.13**, **AI Toolkit > Update Python 3.12**, CUDA/PyTorch and SageAttention. Additional model packs are under **Advanced > Models**. App updates have their own **Updates** screen.
- No additional model downloads are required for this interface update. Existing Python environments remain preserved by app updates; run the explicit repair only when needed. Stop the corresponding tool first. Python repairs can download several GB of dependencies and retain the previous environment for rollback; models, datasets and outputs stay in place.
- AI Toolkit is optional and needs host Node.js 20 or newer with npm. Linux requires glibc 2.35 or newer, `python3-dev`, `build-essential`, `libgl1` and `libglib2.0-0` or equivalents. FFmpeg and lightweight CPU helpers remain bundled; tagger model weights remain optional downloads.

### Focused Desktop Setup

- Full-window navigation shows the seven steps and completion status on the left, one focused task and primary action in the working area, and persistent progress at the bottom.
- Language choices save and advance directly to ComfyUI. Optional training can be skipped; detailed file inventories, access tokens, logs and individual repairs remain collapsed until needed.
- Existing installations show a clear Python repair action. Readiness uses concise checks without generating content. A failed install shows a short visible reason and restores its retry action.
- Guided steps, navigation and new instructions support English, Japanese, Simplified Chinese, Korean and German.

### Setup Launch Reliability

- The sidebar opens unified Setup's Updates tab in a separate tab while Umbra remains running. Installing an app update still closes Umbra and its managed tools cleanly.
- Setup reuse checks the exact cached interface and worker file identity. Old or same-version stale snapshots close through the guarded API before the new interface opens; active jobs are preserved.
- If the default Setup port is occupied, standalone Setup selects a free local port.

### Validation

Isolated Windows browser/runtime checks covered the sidebar, stale and matching sessions, active-operation guards, all five languages, real language persistence, model selections, readiness, and progress/failure states at desktop and laptop resolutions. Installer action targets were checked with controlled UI fixtures; this interface release does not rerun Python migrations, model downloads, full training or generation. Native builds and archive checks cover both platforms; local Linux runtime/GPU testing remains unqualified.

### Fixes And Quality-of-Life Recap

- Fixed: the sidebar using the retired updater shutdown-and-redirect flow.
- Fixed: reopening an old cached Setup after updating, which hid new Python repair controls.
- Fixed: stale same-version Setup sessions and default-port collisions.
- Improved: a full-window desktop wizard with one task and primary action per step.
- Improved: language-first onboarding, optional training, visible Python repairs and concise progress/failure status.
- Improved: maintenance controls and detailed inventories are available under Advanced without overwhelming first use.

## v0.90.7-beta - Managed Tool Python Upgrades

### TL;DR - Setup After Updating

**Umbra Studio Mobile is experimental and is not ready for feedback.**

**Canvas is experimental on desktop and tablet and is not ready for feedback. Phone Remote does not expose Canvas. Background removal runs exclusively on CPU and was checked on illustrated fixtures with soft alpha and request-scoped cancellation. Photographic subjects, fresh GPU generation, physical touch interaction, and complete localization remain unqualified.**

**Video generation is in beta and is not ready for feedback. MiniMax H3 is somewhat usable; other video models remain experimental and less reliable.**

**The massive Setup flow refactor introduced in v0.90.6 continues in this release. Review Umbra Setup after updating.**

- Open `UmbraSetup.bat` on Windows or `./umbra-setup.sh` on Linux. Stop the tool you want to upgrade, then use **Tools > ComfyUI > Update Python 3.13** or **Tools > AI Toolkit > Update Python 3.12**. These explicit actions repair broken Microsoft Store Python references and rebuild each tool's own environment. New installations use managed Python automatically; Microsoft Store Python is unnecessary.
- Updating Umbra alone preserves existing environments. To receive the current managed Python versions, run the appropriate Update Python action. An older AI Toolkit checkout without `manager/spec.py` must first use **Update AI Toolkit**, then **Update Python 3.12**.
- Python runtime and environment rebuilds require internet access, several GB of downloads for CUDA/PyTorch and dependencies, and additional disk space for the retained previous environment. Back up important work first. Models, datasets, outputs, training configurations and custom-node code stay in place. Failed upgrades restore the previous environment; interrupted upgrades hold launching until recovery. Attention packages must pass compatibility checks.
- AI Toolkit remains optional and requires host Node.js 20 or newer with npm. Setup supplies portable Git on Windows when Git is missing. Python Helpers continue using Python 3.11.
- Linux requires glibc 2.35 or newer, `python3-dev`, `build-essential`, `libgl1` and `libglib2.0-0` or distribution equivalents. FFmpeg and lightweight CPU helpers remain bundled; tagger model weights remain separate downloads.

### Managed Python And Dependency Repairs

- New ComfyUI installations use a checksum-verified private Python 3.13 runtime,
  without requiring Microsoft Store Python. AI Toolkit uses its own managed
  Python 3.12 runtime, matching upstream guidance. Python Helpers retain 3.11.
- **Setup > Tools > Update Python 3.13** rebuilds existing or broken ComfyUI
  environments, reinstalls installed custom-node requirements, and checks CUDA,
  attention packages and dependency consistency. Failed upgrades restore the
  previous environment; interrupted upgrades hold launching until recovery.
  Models, outputs and custom-node code stay in place, with the previous
  environment retained for rollback. Guided Setup also exposes the upgrade.
- **Setup > Tools > Update Python 3.12** rebuilds AI Toolkit's Python separately,
  preserving datasets, training configurations and checkpoints. Failed migrations
  restore the previous environment. Installer and PyTorch updates use the toolkit's
  own runtime pins and protect CUDA while resolving training dependencies.
- Compatible SageAttention 2.2 Windows installations use verified stable-ABI
  wheels matching the CUDA major version. Existing Triton and other supported
  attention packages must pass verification before the upgrade completes.
- Setup downloads checksum-verified portable Git on Windows when Git is missing.
  App updates and rollback preserve the managed Python and Git runtimes. Future
  Python patch versions install alongside old bases so retained venv backups remain
  usable; Setup detects patch versions that need updating.

### Validation

Windows qualification covered broken Store-Python migrations for both tools, CUDA and SageAttention checks, dependency consistency, rollback, managed ComfyUI launch, and AI Toolkit UI/worker Python resolution. Native CI builds and validates both portable archives. Full training, fresh model generation and local Linux runtime testing remain unqualified for this Python migration.

### Fixes And Quality-of-Life Recap

- Fixed: broken Microsoft Store interpreter references blocking ComfyUI and AI Toolkit.
- Fixed: Windows long-path failures during CUDA/PyTorch installation.
- Fixed: first-time ComfyUI setup after browsing generation workspaces creates empty input/output folders. Existing files and unknown installations remain protected.
- Fixed: launching tools with interrupted upgrades or incompatible AI Toolkit dependencies.
- Improved: explicit Python upgrades, patch-version detection and separate managed runtimes.
- Improved: rollback preserves old environments and Python bases, and missing Git can be repaired through Setup.

## v0.90.6-beta - Guided Setup, Localization And Bundled Helpers

### TL;DR - Setup After Updating

**Umbra Studio Mobile is experimental and is not ready for feedback.**

**Canvas is experimental on desktop and tablet and is not ready for feedback. Phone Remote does not expose Canvas. Background removal runs exclusively on CPU and was checked on illustrated fixtures with soft alpha and request-scoped cancellation. Photographic subjects, fresh GPU generation, physical touch interaction, and complete localization remain unqualified.**

**Video generation is in beta and is not ready for feedback. MiniMax H3 is somewhat usable; other video models remain experimental and less reliable.**

**Important: This update is a massive refactor of Umbra Studio's setup flow.** Umbra Setup and Updater are now combined in one app, with language-first guided onboarding. ComfyUI and optional AI Toolkit installation/updates, CUDA/PyTorch, SageAttention, custom nodes, support models and generation prerequisites now live in Umbra Setup. **After updating, reopen Umbra Studio and review Umbra Setup before continuing.** Existing user data, installed tools and models are preserved.

- ComfyUI and AI Toolkit install/update controls now live in **Umbra Setup >
  Tools**, including CUDA/PyTorch, SageAttention, custom nodes and ComfyUI version
  switching. Main-app tool panels open Setup; launch, stop and connection checks
  remain in Umbra. Setup keeps installer progress/logs visible and blocks launches
  while a maintenance job owns the tool.

- Update Umbra Studio and reopen it. Windows and Linux release packages now
  include FFmpeg and ffprobe. Fresh installs and app updates receive them
  automatically, with no separate media download or PATH change.
- CPU Python helpers also arrive with the app: pandas, NumPy, Pillow, ONNX
  Runtime, Hugging Face Hub, safetensors and psutil. No system Python installation
  is needed for these bundled dependencies. **Tagger model weights are not
  included**; select the desired models in **Umbra Setup > Models**. Larger
  PyTorch/Transformers, PixAI and natural-language captioning installations remain
  optional managed downloads. Existing Python helper venvs are preserved.
  Windows ONNX helpers require the Microsoft Visual C++ 2019 or newer runtime.
- If video thumbnails or metadata still report missing tools, open
  `UmbraSetup.bat` on Windows or `./umbra-setup.sh` on Linux, use **Guided setup >
  Ready > Install / repair media tools**, or select the same action under **Tools**.
  Guided Setup checks both executables before reporting Ready. Legacy `UmbraUpdater.bat` or `./umbra-updater.sh` shortcuts open
  the same app; switch to **Tools** for dependency repairs.
- The optional repair downloads about **184 MiB on Windows** or **143 MiB on Linux**
  only when the existing executables need repair; normal installs use the bundled pair.
  Downloads are checksum verified and retain the upstream GPL-3.0-or-later
  license notices. Linux requires `tar` and `xz-utils` or equivalents.
- No model download, migration, ComfyUI update, or ComfyUI restart is required
  for this repair. Existing user data, installed tools, and system PATH are
  preserved. Explicit `FFMPEG_PATH` and `FFPROBE_PATH` overrides remain preferred;
  review those paths if executable verification fails.

- Linux packages require glibc 2.35 or newer. FFmpeg includes software AV1 decoding alongside the required image and video codecs; codec libraries are built from pinned sources while the Linux C runtime remains supplied by the host.
- Linux custom-node prerequisites remain `python3-dev`, `build-essential`, `libgl1` and `libglib2.0-0` or distribution equivalents. Optional AI Toolkit requires host Git and Node.js 20 or newer.

### Guided Setup And Localization

- Setup's Tools, Models and guided onboarding now share English, Japanese,
  Simplified Chinese, Korean and German labels and instructions. Main-app
  translation now preserves user prompts, tags, model/file names and preset
  labels, including custom selection menus and file/folder context-menu headings.
  Main-app localization now covers the audited labels, long instructions,
  conditional controls, option descriptions and static notifications. Reviewed
  numeric templates translate Gallery, filmstrip and queue counts; explicit
  keys translate resource readiness and dataset actions without altering values.
  Raw technical diagnostics remain original; audit coverage does not certify
  every arbitrary dynamic backend message.

- Setup now shows the optional Eyes detailer's original CivitAI download link
  and destination folder. The model remains manual and excluded from packages
  and automatic installation; credits no longer point to a mirrored weight file.

- Umbra Setup and Updater now share one local app. Guided setup saves progress
  through language first, ComfyUI, optional AI Toolkit, custom nodes, support
  models, generation prerequisites/checkpoint and integrity verification. The
  final check does not generate an image. Updates show transfer progress and
  preserve existing models and user files; legacy updater shortcuts open the
  same Updates tab. Setup/update operations cannot overlap.

### Media Reliability

- Gallery thumbnails, shared video previews, metadata probes, and extended-video
  exports share media executable discovery. Discovery checks explicit overrides,
  Umbra-managed tools, the release's bundled pair, this instance's imageio FFmpeg, and PATH.
- Build FFmpeg 8.1.3 and its required codec libraries from checksum-pinned sources under `Runtime/FFmpeg`, including
  the complete corresponding source archives, exact build script, configuration and license notices. App updates replace these runtime
  files while preserving users' `Tools` and `User` directories.
- Setup's Tools page and the unified app's Dependencies page show FFmpeg and ffprobe
  verification separately and offer a dedicated install/repair action.
- Repair stages and verifies both binaries, required PNG/WebP encoders, and
  license notices before switching to the new portable tools. A failed download
  or extraction keeps the previous tools available.
- Let slower media repair downloads continue while receiving data. Bound header
  and stalled-response waits separately, with a fresh retry after failure.
- Missing executable errors point directly to the Setup and Updater repair.

### Power Prompter Resources

- Power Prompter now exposes the selected pipeline's text encoder, VAE and other
  workflow resources alongside its existing model and processing controls.
  Resource choices are saved with the card document and queue settings. The
  catalogs refresh when ComfyUI connects and can also be refreshed manually.

### Lightweight Python Dependencies

- Build a fresh portable Python 3.11 CPU environment from checksum-pinned
  upstream archives and wheels; retain package licenses and provenance.
- Include pandas, NumPy, Pillow, ONNX Runtime, Hugging Face Hub, safetensors
  and psutil. No tagger model weights, PyTorch or Transformers are bundled.
- Use bundled dependencies for WD Tagger and the CPU ONNX censor detector,
  while model files and heavier specialist providers remain separate.
- Show dependency verification in Setup and Updater without claiming that
  missing model weights or optional managed tools are installed.
- Preserve existing `Runtime/Python311` and helper venvs during app replacement
  and rollback. Verify bundled dependency hashes before closing the current app.
- Require the helper inventory to cover every actual bundle file, rejecting
  unlisted files and redirected directories. Release validation also rejects
  model weights anywhere in the archive, including files omitted from inventories.

### Updater Progress

- Keep the progress bar beside the launch controls while scrolling release
  notes and dependencies, including narrow windows.
- Show download percentage and received/total bytes. Downloads with unknown
  size and installation/dependency phases show ongoing activity instead of a
  misleading completed download percentage.
- Show **Ready to launch Umbra Studio** when the app update is complete and
  current operations have finished. Launch remains unavailable while updating,
  installing dependencies, or reconnecting to the updater.

### Updater Reliability

- Retrying a failed installation uses fresh download and extraction paths,
  and publishes the new attempt before polling can mistake the earlier failure
  for its result. Existing recovery copies remain available.
- Verify ZIP paths, entry checksums, extraction limits, and required app files
  before requesting shutdown. A malformed package leaves the current app open.
- Verify the configured endpoint belongs to this installation before requesting
  shutdown or launching. A different installation is left running.
- Reuse an already-open Updater and prevent competing sessions from modifying
  the same installation. Keep live worker workspaces during long installers.
- Keep the Updater open until Umbra reports ready. Show startup failures with
  a retry action, and open the app only after verifying its runtime root.
- Clear recovered connection errors and resume status checks after launch
  failure. Launch waits for current operation status to be available.

### Fixes And Quality-of-Life Recap

- Improved: one Setup app for guided onboarding, tool maintenance and updates, with language selection first.
- Improved: audited app labels and dynamic counts in Japanese, Simplified Chinese, Korean and German, while preserving user-entered text.
- Fixed: fresh ComfyUI setup handles pinned Git tags without looking for a
  nonexistent remote branch with the tag's name.
- Fixed: image generation skips disabled output-upscale stages, so they no
  longer require an uninstalled upscale model to validate the workflow.
- Fixed: Windows Impact Pack setup recognizes the official SAM2 source
  requirement while retaining the StringZilla wheel-only installation policy.
- Fixed: missing-PATH video thumbnail failures when the installation already
  has a usable ComfyUI imageio FFmpeg.
- Improved: portable FFmpeg and ffprobe verification and repair through Setup
  and Updater without a ComfyUI reinstall or global PATH edits.
- Improved: FFmpeg and ffprobe arrive with the release and through app updates.
- Improved: portable CPU Python dependencies arrive with the release; tagger
  models remain separate downloads and existing helper environments are kept.
- Improved: video preview errors explain how to install or repair missing tools.
- Fixed: update progress could disappear from view while scrolling, and
  dependency-only installations did not show the progress bar.
- Improved: clear download progress, installation activity, and launch readiness.
- Fixed: failed-update retries, competing Updater sessions, and lost launch errors.
- Improved: archive verification before shutdown and installation ownership checks.

## v0.90.5-beta - ComfyUI Launch Recovery And UI Audit Repairs

### TL;DR - Setup After Updating

**Umbra Studio Mobile is experimental and is not ready for feedback.**

**Canvas is experimental on desktop and tablet and is not ready for feedback. Phone Remote does not expose Canvas. Background removal runs exclusively on CPU and was checked on illustrated fixtures with soft alpha and request-scoped cancellation. Photographic subjects, fresh GPU generation, physical touch interaction, and complete localization remain unqualified.**

**Video generation is in beta and is not ready for feedback. MiniMax H3 is somewhat usable; other video models remain experimental and less reliable.**

- Update using `UmbraUpdater.bat` on Windows or `./umbra-updater.sh` on Linux, then reopen Umbra Studio. **A working ComfyUI installation no longer needs Reinstall simply to create a completion marker after an Umbra update.**
- Launch readiness checks the installed ComfyUI main script and managed Python environment. Launch/Restart remain blocked during an active Umbra-managed setup operation. If startup reports a genuine missing dependency or broken environment, stop managed ComfyUI and use **Neural Hub → ComfyUI → Install** to repair it; wait for setup to finish. Existing models and user data stay in place.
- No additional model downloads or data migration are required for these fixes. Linux custom-node prerequisites remain `python3-dev`, `build-essential`, `libgl1` and `libglib2.0-0` or distribution equivalents. Optional AI Toolkit requires host Git and Node.js 20 or newer.

### ComfyUI Launch

- Remove persistent installation-completion journal, requirements-fingerprint and historical failed-job lockouts. These could reject an existing runtime after an update and cause unnecessary reinstalls.
- Retain active operation exclusion, lost-response protection, installer transcript/reconnect handling, managed process ownership and Windows StringZilla compatible-wheel handling. Actual runtime startup errors remain visible; file detection does not guarantee every custom-node dependency is healthy.

### Umbra UI Repairs

- Canvas saves now persist deliberately emptied prompts and retain the current view while saving.
- Media handoffs preserve authoritative LoRA selections and strengths, including explicit empty selections.
- Extras preserves distinct case-sensitive media identities.
- Video LoRA lookup prefers an exact catalog match, and final-frame extraction uses supported FFmpeg synchronization arguments.

### Gallery Repairs

- Fresh complete refreshes clear vanished selected media, including a retry after a failed partial page. Cached, incomplete and failed replies preserve selection.
- Local-filter Select all, shift ranges and viewer navigation follow visible media.
- POSIX case-distinct paths remain separate across selection, navigation, caches, search, suggestions and optimistic rollback. Windows drive/UNC identities retain case-insensitive handling.
- Modular prompt viewing retains flat positive prompts; LoRA matching distinguishes prefix and dotted model names.
- Export cancellation remains authoritative when a completion receipt arrives late.
- Copying onto a previously indexed destination replaces stale metadata and dimensions.

### Validation And Packaging

- Independent source reviews and focused regression checks passed. Frontend build/lint, root/frontend/setup type checks and isolated Linux source/API/UI checks passed. Readiness fixtures were inert and no personal installation was used.
- Native Windows launcher/runtime, full ComfyUI and AI Toolkit install/update/start, installed core-support verification, fresh GPU generation and Power Prompter hires/detailer graph receipt, and a refreshed curated UI tour remain unqualified. Windows packages are built on Windows CI; packaged candidate results are recorded separately. Both portable ZIPs omit installed tools, user-selected generation weights and the large Data Forge model pack; use **Umbra Setup → Models** for optional pinned model downloads.

### Fixes And Quality-of-Life Recap

- Fixed: completion markers and old failed setup jobs could force unnecessary ComfyUI reinstalls after updates.
- Fixed: Canvas empty saves/view jumps, LoRA handoff identity and strengths, Extras case collisions, Video LoRA selection and FFmpeg final-frame extraction.
- Fixed: Gallery stale selections, hidden-media selection/navigation, case-distinct paths, missing modular prompts, LoRA collisions, late export cancellation and stale copied metadata.
- Improved: existing working installations stay launchable while active setup and missing-file protections remain.

## v0.90.4-beta - Guided Setup And Faster Queue Handoffs

### TL;DR - Setup After Updating

**Umbra Studio Mobile is experimental and is not ready for feedback.**

**Canvas is experimental on desktop and tablet and is not ready for feedback. Phone Remote does not expose Canvas. Background removal runs exclusively on CPU and was checked on illustrated fixtures with soft alpha and request-scoped cancellation. Photographic subjects, fresh GPU generation, physical touch interaction, and complete localization remain unqualified.**

**Video generation is in beta and is not ready for feedback. MiniMax H3 is somewhat usable; other video models remain experimental and less reliable.**

- Update with `UmbraUpdater.bat` on Windows or `./umbra-updater.sh` on Linux, then reopen Umbra Studio.
- Open **UmbraSetup.bat** on Windows or **./umbra-setup.sh** on Linux for the numbered setup guide. Stop managed ComfyUI before dependency installation. The top **Install All Dependencies & Support Models** button installs Python helpers (including pandas), WD/Waifu and PixAI taggers, natural-language tagging/captioning, automatic detailer/masking/upscale support, reference vision models, and declared managed dependencies in one run.
- This shared bundle downloads approximately **12.75 GiB of model files**, plus Python packages. Review the displayed model licenses and allow sufficient disk space. It does not include large generation-model families/checkpoints: choose those separately in **Models**, for the features you want to use.
- If only Python helper imports are missing, use **Tools → Install / Repair Python Helpers**. After dependency repair, launch/restart managed ComfyUI and run runtime preflight; downloaded files alone do not establish runtime readiness.
- **If ComfyUI cannot launch, Launch remains disabled, or automatic startup fails after updating an older/incomplete installation:** use **Neural Hub → ComfyUI → Install** to reinstall/repair, with managed ComfyUI stopped, and wait for all stages to finish. Existing models and user data remain in place. Then Launch, or restart Umbra to retry enabled automatic startup.
- Linux managed-node prerequisites remain `python3-dev`, `build-essential`, `libgl1`, and `libglib2.0-0` or distribution equivalents. Optional AI Toolkit requires host Git and Node.js 20 or newer.

### Guided Setup

- Add a four-step guide: language, shared dependencies/support, separate generation models, and launch/runtime verification. Map features to their required installations, including natural-language captions.
- Probe required Python imports before trusting the helper completion marker, and again after pip installation. A stale marker can no longer hide missing pandas or other helper dependencies.
- Keep authenticated installation, one active installer, managed-process idle checks, current repair-plan validation, and model verification in place.

### Responsiveness And Gallery

- Submit ComfyUI jobs without waiting for preview WebSocket readiness. Preview monitoring connects in parallel; workflow validation, metadata preparation, and configured Power Prompter dispatch delay remain.
- Wake completion checks on ComfyUI events and use a 250 ms polling fallback instead of 1.5 seconds. The authoritative queue response still decides completion, preserving uncertain-submission and outage protections.
- Preserve the Gallery grid and current scroll position during same-folder refreshes, including filmstrip refresh. Reject stale scroll restoration after navigation; intentional folder/sort resets remain.
- Hide fast successful read-request traces in the terminal by default. Writes, errors, slow responses, and important status responses remain visible; diagnostic logging restores full traces. UI polling frequency is unchanged.

### Validation

- 33 focused regressions cover logging, Gallery refresh races, queue activity/fallback behavior, and setup import verification/worker ordering. Actual-source isolated API and desktop/tablet/phone UI checks passed. Combined frontend build/lint, backend/frontend type checks, source export audit, and pipeline audit are required before publication.
- Installer boundary tests used mocked pip/model downloads. The full 12.75 GiB installation, live GPU job timing, physical touch, and Windows runtime execution remain unqualified. Windows packages are built on Windows CI; packaged Linux smoke checks are recorded separately.

### Fixes And Quality-of-Life Recap

- Fixed: Gallery refresh could shrink the image grid and snap scrolling toward the top.
- Fixed: a stale helper completion marker could leave required Python imports missing.
- Improved: job submission no longer waits for preview socket readiness, and completion checks wake sooner between jobs.
- Improved: fast successful polling requests no longer flood the terminal by default.
- Improved: numbered setup, feature-to-install guidance, and one-click shared support installation, including natural-language tagging/captioning.

## v0.90.3-beta - Umbra Remote Setup And Connection Checks

### TL;DR - Setup After Updating

**Umbra Studio Mobile is experimental and is not ready for feedback.**

**Canvas is experimental on desktop and tablet and is not ready for feedback. Phone Remote does not expose Canvas. Background removal runs exclusively on CPU and was checked on illustrated fixtures with soft alpha and request-scoped cancellation. Photographic subjects, fresh GPU generation, physical touch interaction, and complete localization remain unqualified.**

**Video generation is in beta and is not ready for feedback. MiniMax H3 is somewhat usable; other video models remain experimental and less reliable.**

- Update with `UmbraUpdater.bat` on Windows or `./umbra-updater.sh` on Linux, then reopen Umbra Studio. Open **Umbra Remote → Connection** for the new numbered setup checklist.
- **Step 1:** install Tailscale on the Umbra computer and your remote device, connect both to the same Tailscale network, and turn it on. **Get Tailscale** opens the official download page; **Check Tailscale** checks the host without discarding unsaved settings.
- **Step 2:** enable Umbra Remote in **Connection Settings** and save. Open **Security** and create the **Remote Access Account** if Umbra login is required.
- **Step 3:** enable **Tailscale Serve** under **HTTPS Front Door**, approve Serve in Tailscale if prompted, then copy the HTTPS URL or scan its QR on the remote device and sign in. **Test URL** checks reachability; it does not sign you in. No additional Umbra restart is needed solely for a working Serve route; genuine pending port changes still require a restart.
- No model-weight download or ComfyUI reinstall is required for these Remote changes. **If ComfyUI cannot launch, Launch stays disabled, or automatic startup fails after updating an older/incomplete installation:** open **Neural Hub → ComfyUI → Install** to reinstall/repair, stop managed ComfyUI first if running, and wait for every setup stage to succeed. Then Launch, or restart Umbra to retry automatic startup if enabled. Existing models and user data remain in place; dependency repair may download required packages.
- Linux managed-node prerequisites remain `python3-dev`, `build-essential`, `libgl1`, and `libglib2.0-0` or distribution equivalents. Optional AI Toolkit requires host Git and Node.js 20 or newer.

### Umbra Remote

- Put a visible three-step setup checklist on Connection and Guide, with live host/settings/HTTPS status and buttons that open and focus the relevant setup sections. The final step waits for its prerequisites.
- Correct the host-browser restart warning when Tailscale Serve already reaches the active listener. Preserve restart warnings for real pending port changes and intentional launch overrides.
- Replace the cross-origin health test with an identity-checked, minimal connectivity probe. Its host-origin allowance applies only to that read-only probe; administration, authenticated APIs, and filesystem access retain their protections.
- Distinguish reachable routes, missing account setup, login, timeouts, and connection failures. Keep disabled Remote instructions consistent with the saved state.
- Improve URL action layout and feedback on phone/tablet widths.

### Validation

- 53 focused/existing Remote tests and 11 isolated actual-server API checks pass; the old cross-origin health-test 403 is reproduced and the new probe succeeds while protected APIs remain blocked. Build, lint, type checks, and phone/tablet/desktop UI checks pass.
- Tailscale status/Serve responses used isolated fixtures. A real second-device tailnet/HTTPS connection and live Windows runtime execution remain unqualified. Windows packaging runs on Windows CI; Linux packaged-candidate checks are recorded separately.

### Fixes And Quality-of-Life Recap

- Fixed: a working Tailscale Serve route could still show an unnecessary restart warning in the host browser.
- Fixed: URL testing could return a false 403 from the origin check even though the Remote URL worked.
- Fixed: disabled Remote could show misleading route-availability instructions.
- Improved: numbered setup steps, direct setup actions, distinct account/login feedback, and readable phone/tablet URL controls.

## v0.90.2-beta

### TL;DR - Setup After Updating

**Umbra Studio Mobile is experimental and is not ready for feedback.**

**Canvas is experimental on desktop and tablet and is not ready for feedback. Phone Remote does not expose Canvas. Background removal runs exclusively on CPU and was checked on illustrated fixtures with soft alpha and request-scoped cancellation. Photographic subjects, fresh GPU generation, physical touch interaction, and complete localization remain unqualified.**

**Video generation is in beta and is not ready for feedback. MiniMax H3 is somewhat usable; other video models remain experimental and less reliable.**

- Update with `UmbraUpdater.bat` on Windows or `./umbra-updater.sh` on Linux, then reopen Umbra. Power Prompter now lists its card documents when the card directory is a filesystem link. No sharing setup or helper scripts are included.
- **If you cannot launch ComfyUI, the Launch button stays disabled, or ComfyUI does not start automatically after updating: reinstall/repair ComfyUI from Umbra.** Open **Neural Hub → ComfyUI → Install** (the reinstall/repair action), and wait for every setup stage to finish successfully. Stop managed ComfyUI first if it is running. This establishes the completion verification required by this update for older or previously failed installations. Once repair succeeds, select **Launch**, or restart Umbra to retry automatic startup if that setting is enabled. Existing models and user data remain in place; this update adds no required model-weight download. Dependency repairs download the packages required by the selected installation.
- No new model-weight download is required. Linux managed-node prerequisites remain `python3-dev`, `build-essential`, `libgl1`, and `libglib2.0-0` or distribution equivalents. Optional AI Toolkit requires host Git and Node.js 20 or newer.

### Power Prompter Card Browser

- Fix the card sidebar returning Access denied when its Prompts directory or PowerPrompter parent is a filesystem link outside the application directory. Existing card documents remain in place.
- Limit the exception to text listings through the logical Power Prompter Prompts path. Media browsing, unrelated shared folders, and nested links escaping the approved directory retain their existing access restrictions.
- Installation completion guards remain intact. Reinstall/repair is required if an older managed installation has no complete verification record.

### Validation

- Nine path authorization regressions pass, including shared parents, nested folders, broken links, and escape rejection. Isolated Linux folder-list and card-load checks, frontend build/lint, type checks, and pipeline audit pass. Windows packages are built in Windows CI; this is not a new Windows runtime qualification.

### Fixes And Quality-of-Life Recap

- Fixed: Power Prompter card files in linked folders were present but missing from the sidebar because folder listing was denied.
- Improved: Release setup instructions explicitly explain reinstall/repair when ComfyUI cannot launch or automatic startup fails.

## v0.90.1-beta - ComfyUI Installation And Action Console Reliability

### TL;DR - Setup After Updating

**Umbra Studio Mobile is experimental and is not ready for feedback.**

**Canvas is experimental on desktop and tablet and is not ready for feedback. Phone Remote does not expose Canvas. Background removal runs exclusively on CPU and was checked on illustrated fixtures with soft alpha and request-scoped cancellation. Photographic subjects, fresh GPU generation, physical touch interaction, and complete localization remain unqualified.**

**Video generation is in beta and is not ready for feedback. MiniMax H3 is somewhat usable; other video models remain experimental and less reliable.**

- Update Umbra Studio with `UmbraUpdater.bat` on Windows or `./umbra-updater.sh` on Linux, then reopen Umbra.
- If ComfyUI was installed with an older build or an installation failed, stop managed ComfyUI through Umbra and select **Install / Reinstall ComfyUI** in the ComfyUI controls to establish complete installation verification. Launch remains unavailable until all required setup stages finish. Existing model and user-data locations remain in place; this update adds no required model-weight download. Dependency repairs download the packages required by the selected installation.
- On Windows, managed ordinary custom nodes require an available StringZilla wheel instead of silently compiling it. Conflicting binary-policy directives, unsafe source references, or unavailable compatible wheels stop with actionable guidance. Microsoft Visual C++ Build Tools and a Windows SDK may still be required by other source-built dependencies; the VC++ Redistributable alone is not a compiler.
- On Linux, managed tools may require `python3-dev`, `build-essential`, `libgl1`, and `libglib2.0-0` or distribution equivalents. Optional AI Toolkit requires host Git and Node.js 20 or newer. Model-family weights and optional tools remain separate Setup actions.

### ComfyUI Installation And Lifecycle

- Keep Launch, retry, and Restart Connected unavailable during unresolved or incomplete setup. A lost response or missing action history remains uncertain rather than unlocking launch or retrying an installer automatically.
- Record full installation completion separately from the reusable core requirements cache. A later failed setup cannot be cleared by an older install or partial repair. Completion records survive version switching, and a successful full Update can repair an earlier failed Install.
- Reject incomplete managed installations before Python launch diagnostics. Preserve normal Stop and explicitly configured external-runtime behavior.
- Use the same ordinary-node Windows wheel guard in managed install and repair paths, expire outdated Windows verification, and retain raw pip errors with repair guidance.

### Action Logs

- Preserve replayed installer output across reconnects, retain a bounded console transcript with sequence and truncation metadata, and drain partial output before recording completion.
- Group backend API actions in terminal diagnostics while omitting sensitive payloads and retaining main-action ownership across delegated work.

### Validation

- Installer/controller/lifecycle regressions: 191 passing cases and 60 source-boundary assertions, including separate-process Linux completion-record checks. Frontend build, lint, and frontend/backend type checks pass.
- Live Omarchy development checks reject missing/incomplete managed installations before Python diagnostics and show locked launch controls. These checks used an isolated runtime and a controlled incomplete-install fixture. Complete managed ComfyUI install, Update, version switching, connected restart, and Windows runtime behavior have not been qualified end to end.

### Fixes And Quality-of-Life Recap

- Fixed: Launch could become available before all required ComfyUI setup stages succeeded.
- Fixed: Older or partial installer attempts could override a newer failed attempt's completion evidence.
- Fixed: Version switching lost completion evidence, and failed Install history could keep a successful full Update locked.
- Fixed: Managed launch diagnostics and Restart Connected could run before incomplete-install rejection.
- Fixed: Reconnecting action consoles could lose output or accept unrelated completion after an uncertain request.
- Improved: Windows custom-node installation stops safely when its StringZilla wheel policy cannot be verified, with clearer dependency repair guidance.
- Improved: Installer transcripts and grouped backend action logs provide more useful progress and failure diagnostics.

## v0.90.0-beta - Beta Milestone And Background Package Compatibility

### TL;DR - Setup After Updating

**Umbra Studio Mobile is experimental and is not ready for feedback.**

**Canvas is experimental on desktop and tablet and is not ready for feedback. Phone Remote does not expose Canvas. Background removal runs exclusively on CPU and was checked on illustrated fixtures with soft alpha and request-scoped cancellation. Photographic subjects, fresh GPU generation, physical touch interaction, and complete localization remain unqualified.**

**Video generation is in beta and is not ready for feedback. MiniMax H3 is somewhat usable; other video models remain experimental and less reliable.**

- Umbra Studio moves from Alpha into Beta as `0.90.0-beta`. Beta development continues before 1.0; the feature warnings above still apply. This version change requires no dataset, model, project, or settings migration.
- Install with `UmbraUpdater.bat` on Windows or `./umbra-updater.sh` on Linux. Close and reopen an older updater after installing this version to load its new compatibility checks.
- If Setup or Updater reports a background-removal package conflict, finish jobs and stop managed ComfyUI through Umbra, then review **Background removal package compatibility** or **Update dependencies**. The repair downloads two small checksum-verified Python wheels; it does not download segmentation weights, generation models, or CUDA packages. Unknown package versions or other legacy Albumentations consumers remain held for review.
- Restart managed ComfyUI normally after repair and recheck its runtime. No generation queue resumes automatically. Model downloads and optional helper environments retain their separate explicit Setup actions.
- Linux managed tools may require `python3-dev`, `build-essential`, `libgl1`, and `libglib2.0-0` or distribution equivalents. Optional AI Toolkit still requires host Git and Node.js 20 or newer.

### Background Package Compatibility

- Detect the shared Albumentations / AlbumentationsX namespace conflict in managed ComfyUI environments, including background-removal packages outside declared workflow requirements. Show the issue in Setup and Updater instead of treating installed node requirements as complete environment verification.
- Add an explicitly reviewed background-removal compatibility repair to the dependency plan. Verify upstream wheel checksums, preserve Torch/CUDA and model files, remove the overlapping legacy distribution only when no other package requires it, restore the same AlbumentationsX files, and verify package consistency and synthetic preprocessing. Unknown versions or legacy consumers hold for review; no queue resumes automatically.

### Fixes And Quality-of-Life Recap

- Fixed: Overlapping background-removal augmentation packages could break imports and preprocessing despite installed node requirements appearing complete.
- Fixed: Interrupted compatibility repairs could leave missing augmentation files falsely classified as not needing repair; incomplete work now remains unverified and explicitly retryable.
- Improved: Compatibility package installation is isolated from pip target/index and Python environment overrides, preserves reviewed package constraints, and requires the selected installation's ComfyUI process and listener to be verified stopped.
- Improved: Setup and Updater show actionable compatibility status and a reviewed repair plan. Both portable targets require the bundled repair recipe; future version bumps retain the Beta suffix.

## v0.32.46 - Updater Dashboard And Managed Dependency Repair

### TL;DR - Setup After Updating

**Umbra Studio Mobile is experimental and is not ready for feedback.**

**Canvas is experimental on desktop and tablet and is not ready for feedback. Phone Remote does not expose Canvas. Background removal runs exclusively on CPU and was checked on illustrated fixtures with soft alpha and request-scoped cancellation. Photographic subjects, fresh GPU generation, physical touch interaction, and complete localization remain unqualified.**

**Video generation is in beta and is not ready for feedback. MiniMax H3 is somewhat usable; other video models remain experimental and less reliable.**

- Install with `UmbraUpdater.bat` on Windows or `./umbra-updater.sh` on Linux. For the first upgrade from an older updater, close and reopen the updater after installing v0.32.46 so its new dashboard and bulk dependency controls load. No dataset, model, project, or settings migration is required.
- Finish jobs and stop managed ComfyUI before selecting **Update dependencies**. Review the installed build's exact core/frontend minimums and custom-node requirements. The updater uses Umbra Setup's existing managed installers, synchronizes their Python requirements, skips already verified steps, and retains interrupted repair progress. Divergent/local node edits and uncertain process ownership hold installation for review; they are not discarded.
- For future updates started from this dashboard, **Update app and dependencies** first installs the app, then reloads and presents the new build's dependency plan for separate approval. **Update app only** remains available as a recovery path. Restart managed ComfyUI through Umbra and refresh its native frontend before using **Recheck runtime**. No queue resumes automatically.
- Model weights remain separate explicit downloads in `UmbraSetup.bat` or `./umbra-setup.sh` > **Models**. Existing image/video models are preserved; this updater release adds no required model download. Optional AI Toolkit/trainer and Python-helper environments retain their separate Setup actions and are not part of the ComfyUI bulk plan.
- Existing CUDA-tagged Python package builds are held at their exact installed versions. Optional Triton is not installed or changed without a reviewed platform-compatible selection. A dependency requiring an incompatible CUDA package change will hold for explicit review rather than silently replacing it.
- Linux managed tools may require `python3-dev`, `build-essential`, `libgl1`, and `libglib2.0-0` or distribution equivalents. Optional AI Toolkit still requires host Git and Node.js 20 or newer.

### Updater Dashboard

- Add release selection, installed-to-selected version comparison, visible patch notes, and package size/date information. Refresh retains the selected release, and prerelease comparisons agree with backend admission rules.
- Show installed and required ComfyUI, frontend, and custom-node versions or commits together with their status. Distinguish missing or stale Python requirements, verified source files, and owned-runtime registration; successful file installation does not claim GPU generation is qualified.
- Present reviewed dependency installation, serial progress, retained repair logs, explicit retry, restart guidance, and a separate model-download section. Desktop and compact layouts keep the table, review dialog, and action buttons reachable.
- Treat release notes as text rather than executable HTML. Preserve app-only recovery when dependency inspection is unavailable, while dependency mutations remain held until fresh requirements can be reviewed.

### Managed Dependency Repair

- Build one deduplicated plan from every declared managed feature, including inactive optional features, using the highest ComfyUI and frontend minimums and all declared custom-node requirements. Existing individual and official H3/LTX repair plans remain available.
- Inspect live file and Python installation evidence before each step and verify it again afterward. Completed repair records alone cannot skip a subsequently damaged environment. Invalidate only stale generated Setup markers, retaining their old evidence and all user/node source files.
- Bind approvals to the current build requirements, not to stale installed progress. Changed requirements stop the repair before the next installer; interrupted work resumes only after explicit retry and fresh inspection.
- Preserve installed package versions as lower bounds and pin local CUDA builds exactly. Existing custom pip policy is not overridden, and unreviewed optional acceleration distributions remain held.
- Re-read the installed app version after application replacement so the retained updater cannot authorize a second installation using its old startup version. Missing version metadata blocks another update instead of permitting an accidental reinstall or downgrade.

### Fixes And Quality-of-Life Recap

- Fixed: CUDA local-version constraints used an invalid ordered comparison; exact pins now preserve the installed CUDA build and parse correctly in pip.
- Fixed: Runtime recheck omitted its current dependency-plan approval, causing bulk readiness refresh to be rejected.
- Fixed: Missing ComfyUI source files could be displayed as verified when version metadata and Python evidence still existed.
- Fixed: Failed dependency inspection blocked the app-only recovery path even though the app package could still repair the installation.
- Fixed: Failed launch/relaunch states left misleading closing guidance; retry controls and actionable errors are restored.
- Improved: Repeated Git checks for shared custom-node suites are deduplicated within each inspection without retaining stale cross-request results.
- Improved: App and managed-dependency updates share a clear dashboard while preserving separate approval, model downloads, runtime checks, local edits, and explicit queue resume.

## v0.32.45 - Native DaSiWa Video Editor, Continuity, And Workspace Updates

### TL;DR - Setup After Updating

**Umbra Studio Mobile is experimental and is not ready for feedback.**

**Canvas is experimental on desktop and tablet and is not ready for feedback. Phone Remote does not expose Canvas. Background removal runs exclusively on CPU and was checked on illustrated fixtures with soft alpha and request-scoped cancellation. Photographic subjects, fresh GPU generation, physical touch interaction, and complete localization remain unqualified.**

**Video generation is in beta and is not ready for feedback. MiniMax H3 is somewhat usable; other video models remain experimental and less reliable.**

- Update with `UmbraUpdater.bat` on Windows or `./umbra-updater.sh` on Linux, then reopen Umbra Studio and its updater. Existing `User/`, `Tools/`, models, saved controls, cards and projects are preserved. The refreshed Model Manager, Datasets, Extras, Video and Canvas editing layouts need no data migration.
- Video defaults to **DaSiWa only** with the original H3 C-MMH3-26 and LTX C-LTX23-50 workflows. Before using them, finish queued work and stop the selected managed ComfyUI. In **Umbra Updater > Managed dependencies** or **Umbra Setup**, review **Official H3 + LTX workflow dependencies**. This uses the existing installer for ComfyUI 0.38.0/frontend 1.53.6 or compatible newer versions, DaSiWa 0.4.73 and reviewed MMH3 UltimateUpscale, KJNodes, rgthree, GGUF, WhatDreamsCost, LTXVideo and WhiteRabbit suites. Local/divergent changes and unmanaged folders hold repair; review and preserve them before retrying. Restart managed ComfyUI and refresh its native frontend afterward. Queues do not resume automatically.
- Open `UmbraSetup.bat` on Windows or `./umbra-setup.sh` on Linux > **Models** to verify separately selected model resources. Dependency repair does not download generation weights. Existing LTX-2.3 support selections total approximately **18.3 GB / 17.1 GiB**; optional preview TAE is approximately **23.5 MB / 22.4 MiB**. A compatible transformer, chosen LoRAs and H3 model resources remain separate selections. Review Setup's exact file list, shared-file checks and licenses before downloading; these weights are not bundled.
- An enabled native LTX TritonVAE branch requires a Triton build compatible with the installed Torch/platform/GPU. There is no universal or unreviewed automatic Triton installation. Missing or uncertain branch dependencies hold submission. H3 does not require Triton.
- In **Umbra UI > Video**, select the official H3 or LTX workflow, set Director references and prompts, and use **Verify video configuration** before **Generate video**. Umbra configures and captures the original through the managed native ComfyUI frontend in the background; ordinary generation no longer requires editing the node canvas. **Advanced workflow tools** still supports manual native capture or paired Workflow JSON/API JSON imports. Choose **Video routing > All video routes** explicitly to return to legacy routes; saved work remains paused until deliberate **Resume**.
- H3 continuity saves reusable checkpoints when **Save new takes as checkpoints** is enabled. Open **Continuity > Session** or the checkpoint-preview button to browse sessions, choose a saved take, and explicitly select **Continue from checkpoint**. Existing videos are not retroactively converted into latent checkpoints. The session browser needs managed ComfyUI running; a missing exported-video thumbnail does not invalidate a saved latent checkpoint.
- Video output defaults to a separate **Last Frames** subfolder beside each saved video. This is a decoded final-frame PNG, not a latent continuity checkpoint. Missing decoder support reports a warning without deleting the saved video. Required generation weights, LoRAs, custom nodes, and helper environments are not bundled in the portable archives.
- Canvas background removal and Extras **Auto cutout (CPU)** use the installed `isnet-anime` model and helper environment. Missing resources display readiness information without automatic downloads; manual editing remains available. Linux managed tools may need `python3-dev`, `build-essential`, `libgl1` and `libglib2.0-0` or equivalents. Optional AI Toolkit still requires host Git and Node.js 20 or newer.

### Official DaSiWa Workflow Captures

- Default Video to **DaSiWa only**, using the pinned original **C-MMH3-26** and **C-LTX23-50** UI workflows from darksidewalker's official workflow repository at revision `143bd6a47d844ddd7a68175db5c5ff3867f5febb`. Preserve their original bytes, source hashes, GPL-3.0 license, and provenance separately from Umbra's MIT code.
- Explicitly load the original in managed ComfyUI, configure its native controls, and capture through ComfyUI's actual serializer with DaSiWa status-switch and lossless seed hooks. Submit the native API graph through the existing queue without Umbra's adapted graph construction, role overrides, stage injection, or seed coercion. Only explicit existing model/media bindings may change literal resource inputs; history records the native UI/API snapshots and provenance.
- Retain legacy source, saved controls, custom workflows, queue data, history, and results. Unsupported saved work displays **Held**; loading a legacy saved queue keeps its original generation settings paused and held. Cancellation and viewing previous outputs remain available.
- Restore the previous adapted choices through **Video > Video routing > All video routes**. Default mode holds all adapted/manual video jobs, including Umbra's earlier H3/OmniForge adapters. Routing changes do not convert saved settings or resume a live video queue; use **Resume** explicitly after rollback. No dependencies or weights are installed by this switch.
- Missing nodes, native hooks, model selections, or staged media block capture/admission. Accepted official jobs that lose readiness pause with an actionable hold; restored saved official work stays paused. Native capture and real H3/LTX generation passed on an isolated Windows runtime with ComfyUI 0.38.0/frontend 1.53.6. This does not establish compatibility with every installation or optional model branch.
- Import a paired native Workflow JSON/API JSON export without changing either retained text. Validate original topology, native root/subgraph instance IDs and direct executable links; accommodate only the frontend's documented unconnected widget-slot compression. Reject unsafe numeric seeds and changed exports instead of rounding or rebuilding the API graph.
- Add a temporary Windows existing-runtime test binding with pinned PID, creation time, loopback endpoint and physical roots. It uses a separate test data folder, expires, permits one official submission and targeted job cancellation, and holds tool/lifecycle changes, direct Comfy writes and broad queue controls. Normal owned-runtime behavior remains the default.
- Save the newest adapted controls and device prompts before changing routing. Hold editing during the transition; failed or uncertain policy acknowledgement exposes recovery without discarding the latest draft.

### Native Video Editor And Continuity

- Put Director references and timeline controls above the video viewer, with the overall or continuation prompt and local Prompt Forge below. Move generation controls into a slide-out drawer grouped by resolution, sampling, model resources, LoRAs, and output settings. Narrow layouts keep controls and modal actions reachable.
- Configure the pinned official workflow through its actual native widgets and serializer rather than constructing a replacement graph. Preserve the original topology, source hashes, exact seed state, and upstream provenance. Manual capture/import remains available under Advanced workflow tools.
- Restore DaSiWa's native resolution presets, aspect ratios, input scaling, megapixel sizing, and alignment rules. Fixed-pixel LTX requests now retain the requested dimensions rather than silently adopting a visual guide's aspect ratio.
- Expose H3 continuity, checkpoint and uploaded-video sources, source checks, context frames, continuation prompts, REF2VA references, RefMods, and embedded video/audio stream controls. Expose LTX first/last-frame guidance, retake windows, motion and audio lanes, guide strengths, trims, and native IC-LoRA choices. Unsupported pinned branches are held with actionable feedback instead of silently rewriting upstream code.
- Preserve native H3/LTX LoRA rows, enabled state, model strengths, and visual/audio factors. Validate only enabled selected files against the live catalog; preserve zero and negative strengths. LTX ordinary-LoRA and Ingredients IC-LoRA execution were checked with compatible fixtures.
- Add a searchable continuity-session list with a still-image row for each returned checkpoint, including its exported filename, duration, and completion date. Use cached Gallery thumbnails rather than playing or loading every video. Preserve the exact selected checkpoint, including a pinned older take outside the normal recent list.
- Keep browsing separate from the active generation state. Continue from checkpoint applies the chosen session and clip together; New take clears the prior source, and New session uses a validated unique name. Missing preview files retain the checkpoint with an icon fallback; stale session responses cannot replace the currently browsed list.
- Keep DaSiWa / darksidewalker's original workflows, GPL-3.0 license, and attribution visible. Upstream workflow bytes and custom-node source were not modified by these frontend changes; Umbra's UI and compatibility adapters are separate application code.

### Video Output Reliability

- Save a pixel-exact final decoded frame beside each encoded video in Last Frames. Add a managed CPU-only PyAV fallback when bundled FFmpeg cannot decode AV1; cancellation stops only the owned helper and removes its temporary output. Never overwrite a pre-existing frame export.
- Recover completed video outputs through the existing job refresh when a WebSocket completion was missed, deduplicate repeated events, and show newest outputs first in the recent filmstrip. Auxiliary last-frame outputs do not redirect Latest away from the video's folder or consume recent-video slots.
- Load the filmstrip's Latest folder without requiring Gallery to be mounted. Preserve a manually chosen folder while a new video completes. Keep protected or not-yet-indexed output thumbnails shielded until their classification is known; stale normal-placeholder listings cannot downgrade trusted completion privacy.
- Fix Windows managed Python startup when custom nodes log Unicode, isolated ComfyUI URL reporting, official manifest proxy routing, and pinned native export compatibility without accepting foreign nodes or changed executable links.
- Fix continuation queue descriptions, native LTX timeline prompt summaries, failed source-check feedback, and unused-reference validation. Prompt Forge receives the actual continuity and selected stream context. Official H3 uses its native preview decoder rather than forcing an image-only TAESD mode.

### Managed Official Video Dependencies

- Setup and the updater use the existing installer for a combined H3/LTX dependency repair plan. After an app update, review compatible core/frontend versions and reviewed node pins once; repairs run serially, deduplicate shared suites, retain progress, and require explicit retry/resume after interruption.
- Honor declared pins, enable required LTX suites and add the missing MMH3 Ultimate Upscale and rgthree providers. Update normal DaSiWa to reviewed 0.4.73, including its virtual label, native status/seed hooks and refreshed Forge compatibility patch. Retain the prior patch for upgrade migration.
- Preserve newer versions, divergent/local node work, non-Git folders, models, settings and user data. Busy or uncertain processes/queues hold repair. File verification, restart, owned runtime registration, native frontend capture and model readiness are separate states; dependency repair does not download generation weights or resume queues.
- Diagnose Triton only for an enabled LTX TritonVAE branch. No universal or unqualified Triton install pin is assumed. Native exports and ordinary GPU output were checked in the isolated Windows runtime; Triton execution and every clean-install dependency combination remain unqualified.

### Workspace Interface Alignment

- Metadata Viewer and Image Analysis now share an image preview, bottom media strip, compact toolbar, and inspector pane with the existing Extras tools. Pan, zoom, Fit, and panel visibility work independently of metadata and analysis results; narrow layouts stack the inspector below the image.
- Keep embedded workflow/API JSON and original legacy parameter text available for accurate copy and export. Clear or leaving the tool invalidates interrupted imports so late scans cannot restore removed media.
- Preserve Image Analysis tagger and caption models, thresholds, export formatting, presets, per-image results, batch controls, and all four Umbra UI handoffs. Interrupted client requests cannot replace cleared results; this does not guarantee stopping inference already accepted by the server.
- Model Manager and Data Forge Datasets adopt Gallery-style browsing controls, search/filter/sort, selection, context actions, and details. Existing downloads, model management, dataset imports, captions, tagging, archives, and file-operation confirmations remain available. Data Forge keeps its existing Phone Remote restriction.
- Model Merge uses compact OLED glass panels and quieter internal trays while retaining merge/bake controls, source and LoRA stacks, recipes, blueprints, validation, progress, cancellation, and test-preview options. Layout qualification uses mocked model operations; fresh inference and model-file merges remain unqualified.

### Extras Transparency

- Add **Transparency** beside Image Censor in Extras, with a before/after mask editor and checkerboard preview. Import images, erase or restore pixels with size, hardness and strength controls, pan/zoom, and keep independent masks and Undo/Redo histories when switching images.
- Use **Auto cutout · CPU** to seed an editable soft-alpha mask with the existing local model. Cancel, switching images, or leaving Transparency stops only its owned worker. Manual editing works without the model or ComfyUI running.
- Export a separate full-resolution `-transparent.png` with real alpha. Restore and reset preserve the original image's existing transparent pixels; originals are never overwritten. Edits remain in the current app session and are discarded on reload; export PNGs to keep results.

### Canvas Restored On Desktop And Tablet

- Restore the native Canvas workspace with saved projects, image and mask layers, transforms, erasing, mask tools, snapping, crop controls, restore points, and portable project/PNG export. Existing Canvas projects remain in `User/UmbraUI/CanvasProjects`; no project migration or model download is required to use the editing tools.
- Open **Prompt**, **Generation**, or **Layers** from the Canvas toolbar. Close those panels or use **Hide Strip** to free editing space in short windows. See the [Canvas walkthrough](UMBRA_UI_TOUR.md#canvas) for project saves, recovery, tools, and exports.
- Keep Canvas hidden in Phone Remote, including Gallery Send destinations. A saved Canvas navigation state opens TXT2IMG on a phone. Desktop and tablet Gallery handoffs remain available.
- Run Canvas background removal exclusively on CPU using the installed `isnet-anime` model and Python environment, including while ComfyUI is stopped. Show CPU readiness or a missing-dependency explanation. Image/video generation and other surfaces retain their existing execution settings.

### Canvas Reliability

- Preserve newer edits and newly opened projects when an asynchronous crop or merge finishes. Undo/redo and project replacement also invalidate stale edits. Source layers and pre-edit restore points remain recoverable.
- Track autosave by project identity and revision, so a new project still saves when its revision number matches the previous project. Retry the required save after an overlapping older autosave before switching projects.
- Upload a shared temporary image once when duplicate layers are saved, retaining every layer's identity and transforms. Missing sources still block the save; existing request-size limits remain in place for projects with many distinct image payloads.
- Keep failed-save drafts open with **Retry Save**. A conflicting saved revision exposes **Save project as a new copy** and **Reload saved project**, which asks before discarding the local draft.
- Fix missing cutout pixels after Undo → Save → Redo: retain immutable saved image assets for open editing histories until project deletion. Save as Copy includes only current document assets. Repeated pixel edits can increase project storage.
- Preserve the background model's soft alpha rather than thresholding it into a hard mask. Add **Cancel** and stop only the request's isolated CPU worker, including on project changes. Keep original pixels, source alpha, and stale-result/history guards intact. Missing weights or dependencies trigger no automatic download or installation.

### Video Workspace

- Give Video a large central viewer, bottom prompt/reference tray, collapsible settings, and a resizable **Queue / Results** panel while preserving generation controls and queue behavior. Director and OmniForge drafts remain mounted when a result preview is opened or a panel is collapsed.

### Validation And Remaining Gaps

- Local verification covers project create/open/save/reload, asset recovery, transforms and masks, crop/merge undo, PNG and portable archive export/import, corrupt imports, failed saves, conflicts, project-scoped autosave, delayed edit races, and desktop/tablet layouts. A synthetic project with 25 shared 4096-by-4096 raster layers remains editable and saves without coordinate drift.
- Frontend types, lint, production build, pipeline audit, focused persistence/editing tests, and an independent audit pass. The image-upload optimization keeps the existing storage format and generation pipeline contracts.
- Actual CPU-only `isnet-anime` removal passed on illustrated portrait fixtures with ComfyUI stopped: original dimensions and transparency, soft alpha, recoverable cutout layers, Undo/Save/Redo, reopen and identical PNG export, repeated requests, and failure handling. Live Cancel and project-switch tests confirmed worker termination, including the Windows interpreter and wrapper; tablet controls were checked in browser emulation. Inspect cutouts before accepting them; this is limited model-quality qualification.
- **Canvas remains experimental and is not ready for feedback.** Photographic-subject removal and fresh GPU generation remain unqualified. Physical touch and pinch/pen interaction remain unqualified. Complete localization and broader model-specific documentation remain pending.
- Real isolated generation passed for Anima 2.9B scenic TXT2IMG, H3 I2VA and checkpoint continuation, H3 Hybrid REF2VA, LTX first/last-frame and retake smoke runs, production-resolution multipass LTX, motion/audio lanes, ordinary LoRA, and Ingredients IC-LoRA. Saved outputs, playback, requested dimensions, native provenance, final-frame pixels, and Gallery/filmstrip handoffs were checked where recorded. A sixty-second H3 demonstration was assembled from six separately generated shots; it is not proof of a single sixty-second latent continuation.
- The combined video regression suite passes 101 tests with 468 assertions, including native configuration/capture, resolution, LoRA rows, continuity selection, protected filmstrip recovery, and actual AV1 final-frame decoding. Pipeline audit passes 56 workflows and 67 descriptors. Backend/frontend typechecks, lint, production build, and independent review pass.
- **Video generation remains in beta.** The new session browser passed desktop/phone UI and backend/graph contract tests; selecting an older checkpoint through that new browser has not had a fresh GPU rerun. H3 RefMod variants, every IC adapter's semantics, long production continuity chains, all optional interpolators/upscalers, and Triton remain outside the verified coverage. WAN and fresh Anima 3.8B/hires/detailer/inpaint combinations were not requalified in this update. One image smoke run required installed core upscale weights even with output upscale disabled; this is not full optional-stage qualification. Linux GPU rendering and physical mobile touch remain unqualified.

### Fixes And Quality-of-Life Recap

- Fixed: native capture admission rejects foreign node IDs/classes, changed direct wiring, inactive execution nodes and unsafe numeric seeds; original exports retain their exact text and hashes.
- Fixed: official native capture accepts only the reviewed H3 optional slot, empty LTX frontend-only widget, and correctly typed rgthree context links; Windows Unicode node logs no longer break managed startup.
- Fixed: H3 sampling uses the correct preview decoder, continuity skips unused endpoint references, and failed source checks no longer report a successful settings match.
- Fixed: continuation queue prompts, LTX timeline prompt summaries, selected Forge stream context, and isolated ComfyUI URLs reflect the actual submitted configuration.
- Fixed: fixed-pixel LTX sizing keeps the requested aspect and disabled motion/audio clips no longer block a shortened draft. Unsafe pinned first-pass guide exports and retake windows are held with actionable feedback.
- Fixed: AV1 final-frame decoding falls back to the managed CPU helper; existing exports are preserved and cancelled work leaves no staged frame behind.
- Fixed: Latest loads independently of Gallery, recovered video completions are deduplicated and newest-first, auxiliary frames do not change the video folder, and trusted output privacy is preserved.
- Fixed: continuity selection applies the exact saved take instead of silently choosing latest, and confirming an unchanged source does not empty the legacy checkpoint selector.
- Fixed: video route changes preserve the latest controls and prompts, wait for pending media/Forge work and expose recovery after uncertain acknowledgements.
- Fixed: managed repair preserves local/divergent checkouts and interrupted progress, requires idle runtime evidence and separates installed files from native/GPU readiness.
- Fixed: managed ComfyUI repair accepts separate upstream release branches only after verifying the clean installed commit against its official release tag; local commits and file collisions still hold repair.
- Fixed: Canvas autosave, delayed edits, saved cutouts and Undo/Save/Redo preserve newer project state and recoverable assets.
- Improved: Model Manager and Datasets use Gallery-style browsing; Metadata Viewer, Image Analysis and Model Merge share more compact workspace controls.
- Improved: Extras transparency editing exports real alpha PNGs; Canvas and Extras CPU cutouts preserve soft alpha with request-scoped cancellation.
- Improved: Video provides a central viewer, prompt/reference tray and collapsible Queue/Results without discarding mounted drafts.
- Improved: Video uses a native-workflow frontend with categorized settings, DaSiWa resolution controls, per-reference prompts, native LoRA stacks, and expanded Director controls without editing upstream nodes.
- Improved: continuity sessions are searchable and checkpoints have lightweight still previews, explicit continuation selection, and New take/New session actions.

## v0.32.44 - OmniForge, Live Gallery Folders, And Media Workflow Updates

### TL;DR - Setup After Updating

**Umbra Studio Mobile is experimental and is not ready for feedback.**

**Canvas is temporarily disabled and is not ready for feedback.**

**Video generation is in beta and is not ready for feedback. MiniMax H3 is somewhat usable; other video models remain experimental and less reliable.**

- Update with `UmbraUpdater.bat` on Windows or `./umbra-updater.sh` on Linux, then reopen Umbra Studio. Existing `User/`, `Tools/`, models, cards, and projects are preserved. No migration is required for the Gallery, filmstrip, or Image Censor changes.
- For **LTX-2.3 OmniForge**, stop ComfyUI and use **Umbra Updater > Managed dependencies** to install/update ComfyUI and the **LTX-2.3 OmniForge video tools** dependencies: DaSiWa Nodes, WhatDreamsCost/PodJamz Director, and KJNodes. Restart Umbra-managed ComfyUI afterward. The integration checks for ComfyUI 0.37.0 or newer and the required registered nodes before submitting a job.
- Open `UmbraSetup.bat` on Windows or `./umbra-setup.sh` on Linux > **Models > LTX-2.3 Video**, then install or verify the encoder, text projection, separate video/audio VAEs, and x2 latent upscaler. The complete support pack is approximately **18.3 GB / 17.1 GiB**; the newly added projection and VAEs account for approximately **4.1 GB / 3.8 GiB** when the existing encoder and upscaler are already complete. A compatible LTX-2.3 transformer and chosen LoRAs remain separate downloads through Model Manager.
- Optional sampler previews use **Models > LTX-2.3 Preview TAE (Optional)**, approximately **23.5 MB / 22.4 MiB**. Optional spatial/temporal tiled decoding needs the **LTX-2.3 tiled video VAE decode** dependency pack; optional advanced pixel upscaling needs **LTX-2.3 advanced pixel upscale** and a separately supplied upscale model. Experimental Triton VAE patching needs a compatible separately installed Triton runtime; Setup does not install it.
- Review the Gemma Terms of Use and LTX-2 Community License notices in Setup before downloading or using the weights. Generation models are not bundled in either portable archive. Linux managed tools may need `python3-dev`, `build-essential`, `libgl1`, and `libglib2.0-0` or distribution equivalents. Optional AI Toolkit still requires host Git and Node.js 20 or newer.

### LTX-2.3 OmniForge

- Add an Umbra frontend and native graph adapter for DaSiWa's OmniForge workflow techniques, with Director image/text timelines, first/last-frame handoffs, audio and motion guidance, retakes, and one-, two-, or three-pass rendering.
- Carry independent video/audio LoRA strengths, output audio, sampler previews, decoder options, and opt-in post-processing through the existing generation queue and output routing. Reject missing staged files, empty Image-to-Video timelines, incompatible selections, and missing nodes before submission.
- Credit DaSiWa / darksidewalker, WhatDreamsCost, PodJamz, Kijai, Lightricks, and the other upstream node authors. Their custom-node code and the supplied reference workflow are not copied into Umbra's source. Existing MiniMax H3, WAN, and legacy LTX workflows remain available.

### Gallery, Filmstrip, And Image Censor

- Refresh loaded Gallery tree branches and the current folder grid when directories are created, renamed, or deleted. Debounced monitoring runs in the separate Gallery process, with bounded subscriptions and waits, cancellation, replaced-directory recovery, and retry after temporary read failures.
- Add a permanent **Latest** filmstrip folder that follows newly generated output folders while selected. Manual navigation stops following immediately, and the selection survives reloads.
- Clear individual or all folder/history notification badges without removing folders or navigating away. New generated media can create fresh notifications.
- Place **Skip** beside the live generation preview in the filmstrip generation area. Include Canvas/Inpaint previews even when saved recent generations are hidden.
- Gallery **Send to Censor** opens Extras > Image Censor and asks for a new or existing destination project. Cancel preserves the open project; pending selections survive reload, and repeated sends during import are deduplicated.

### Canvas Availability And Experimental Editing

- Hide the Canvas tab for now without removing its implementation or changing its generation logic. Saved Canvas workspace navigation returns to TXT2IMG while Canvas is disabled.
- Retain the experimental Canvas editing improvements behind that disabled tab: collapsible inspectors and results, improved fit-to-view and ruler spacing, layer/group snapping with a magnet toggle and Alt bypass, recoverable background cutouts, transparent PNG export, and non-destructive Ctrl-drag cropping.
- Crops remain attached to saved and duplicated layers. Undo/redo and project replacement invalidate pending background-removal results so they cannot overwrite a restored document.

### Validation And Limits

- Independently reviewed the combined feature integration and corrected stale displayed/saved dimensions when toggling OmniForge. Release qualification includes targeted Canvas, Gallery, filmstrip, LTX, Setup, queue, and package-privacy regressions; frontend/backend type checking; lint; production build; and all 56 bundled workflow audits.
- Gallery create/rename, authorization, cancellation, and long-poll capacity are checked through an isolated Umbra server. Prior isolated browser checks covered Canvas editing/export, filmstrip controls, and Image Censor project imports and recovery.
- Live LTX GPU rendering, advanced video combinations, and model-based Canvas background removal remain unqualified. Filmstrip live-preview/Skip checks used simulated generation events. Linux/network-drive Gallery behavior has not been runtime-tested. These limits are preserved from the accepted development checkpoints; no personal runtime or GPU session is changed.
- Windows and Linux portable archives are validated for required launchers, Setup/model manifests, native runtime dependencies, safe archive paths, and exclusion of personal data and private development sources before publication.

### Fixes And Quality-of-Life Recap

- Fixed: new Gallery folders no longer require repeated manual refreshes; directory replacement, overloaded waits, and transient read failures recover without blocking ordinary Gallery reads.
- Fixed: manual folder navigation stops Latest following immediately, and Canvas/Inpaint live previews reach the filmstrip generation area.
- Fixed: Gallery imports no longer silently append to the previously open Image Censor project; repeated in-flight sends do not duplicate imports.
- Fixed: OmniForge preserves required media/audio handoffs, identifies missing optional node packs, rejects empty Image-to-Video input, and refreshes draft sizing when its mode changes.
- Fixed: experimental Canvas handles short viewports, low-zoom rulers, crop duplication, and stale background-removal results across undo/redo.
- Improved: filmstrip Latest following, notification clearing, and grouped preview/Skip controls make generation outputs easier to follow.
- Improved: Canvas stays hidden while its editing tools remain available for future development; Mobile, Canvas, and Video readiness warnings remain prominent.

## v0.32.43 - Portable Anima Node Sync Hotfix

### TL;DR - Setup After Updating

**Umbra Studio Mobile is experimental and is not ready for feedback.**

- Update with `UmbraUpdater.bat` on Windows or `./umbra-updater.sh` on Linux. Restart Umbra-managed ComfyUI after updating to load the synchronized bundled Anima node. No model download or card migration is required.
- This release includes the Power Prompter queue fixes from v0.32.42. Existing `User/`, `Tools/`, cards, datasets, and model files are preserved.

### Portable Setup

- Resolve the bundled Anima custom node from `resources/app` when setup or managed ComfyUI launch supplies the portable installation root. Direct development-source roots continue to work.
- Correct the misleading missing-bundled-node warning seen during the v0.32.42 update. A genuinely missing source still fails without overwriting an installed node.

### Validation And Limits

- Passed five focused filesystem tests covering development and portable roots, source precedence, and preservation on missing source. The v0.32.42 queue fix passed 26 targeted tests, frontend type checking, lint, build, and all 55 pipeline audits.
- Windows and Linux archives are validated before publication. Live GPU generation was not rerun.
- Linux managed tools may need `python3-dev`, `build-essential`, `libgl1`, and `libglib2.0-0` or distribution equivalents. Optional AI Toolkit still requires host Git and Node.js 20 or newer.

### Fixes And Quality-of-Life Recap

- Fixed: portable node sync no longer searches only the installation root for bundled Anima source.
- Fixed: missing-source errors preserve any installed Anima node.
- Improved: updater and managed ComfyUI startup share the corrected source lookup.

## v0.32.42 - Power Prompter Queue Hotfix

### TL;DR - Setup After Updating

**Umbra Studio Mobile is experimental and is not ready for feedback.**

- Update with `UmbraUpdater.bat` on Windows or `./umbra-updater.sh` on Linux, then reopen Umbra Studio. No new models, custom-node updates, or card migration are required.
- Existing `User/`, `Tools/`, cards, presets, and model files are preserved. There is no need to recreate cards or remove their deleted-card history.

### Power Prompter

- Make card signature comparisons deterministic when older cards or deleted-card history lack a slot ID. Queue preparation no longer invents random identities and falsely reports that an unchanged card was edited.
- Prevent automatic completed-job seed reflection from changing the source card while a new queue is being prepared. Ordinary seed reflection resumes after preparation, and real manual edits or file switches still invalidate a stale build.

### Validation And Limits

- Passed 26 targeted document, queue-building, admission, and Skip tests, frontend type checking, lint, and production build. Windows and Linux archives are validated before publication.
- This is a queue-preparation fix; live GPU generation was not rerun, and no ComfyUI graph or model configuration changed.
- Linux managed tools may need `python3-dev`, `build-essential`, `libgl1`, and `libglib2.0-0` or distribution equivalents. Optional AI Toolkit still requires host Git and Node.js 20 or newer.

### Fixes And Quality-of-Life Recap

- Fixed: unchanged legacy cards no longer fail queue preparation with a false card-changed warning.
- Fixed: background generation seed updates no longer interrupt preparation of another queue.
- Improved: genuine card edits and file changes retain the existing stale-queue protection.

## v0.32.41 - Prompt Forge Setup And Anima Encoder Retention

### TL;DR - Setup After Updating

**Umbra Studio Mobile is experimental and is not ready for feedback.**

- Update with `UmbraUpdater.bat` on Windows or `./umbra-updater.sh` on Linux. Close and reopen the updater after the app update to load its new managed-dependency checks.
- H3 Prompt Forge now uses local **Llama 3.2 3B Instruct through Transformers**, with CPU/GPU selection. Stop ComfyUI, use **Umbra Updater > Managed dependencies > ComfyUI-DaSiWa-Nodes > Install / Update**, then restart ComfyUI. Updating the upstream node alone does not install Umbra's required compatibility patch.
- For Prompt Forge, open `UmbraSetup.bat` or `./umbra-setup.sh` > **Models > DaSiWa H3 Prompt Forge Model (Optional)**. Install or verify its nine files, approximately **6 GiB / 6.4 GB**, then refresh Forge's model list. An existing complete Llama Transformers folder can be reused. The model is text-only: describe image references in your idea or reference notes.
- GGUF/Qwen models are no longer offered by Umbra's H3 Prompt Forge, and managed H3 setup no longer installs or builds llama.cpp. Existing GGUF files and installed Python packages are not deleted; other tools may still use them.
- Anima 3.8B users can enable **Settings > ComfyUI > Anima 3.8B > Keep text encoders loaded between prompts**, then restart Umbra-managed ComfyUI once to load the bundled node. It defaults off, needs more RAM/VRAM, and does not prevent ComfyUI from offloading under memory pressure. No additional Anima model download is needed.
- Review the Llama 3.2 Community License and other model terms in Setup. Existing `User/` and `Tools/` are preserved. Linux managed tools may need `python3-dev`, `build-essential`, `libgl1`, and `libglib2.0-0` or distribution equivalents. Optional AI Toolkit still requires host Git and Node.js 20 or newer.

### Prompt Forge And Setup

- Use the supported local Llama model in both the standalone H3 Prompt Forge modal and Director panel. Preserve the manual CPU/GPU choice and block drafting with an actionable message when the managed node needs updating.
- Surface the model's raw reply when its required segment format is missing. Recover a draft only when the response contains the complete recognizable H3 section structure; incomplete replies and refusals remain errors.
- Ship a pinned, checksum-verified Transformers model pack, including both weight shards, tokenizer, model configuration, and chat template. Keep model weights out of the portable archives.
- Migrate the previous CPU/GPU compatibility patch to the Llama-only patch, restore the previous patch if migration fails, and preserve unrelated custom-node changes.
- Check the required Umbra compatibility patch as well as the upstream Git revision before reporting DaSiWa ready. Expose the optional Llama pack through the updater's model action and direct node-repair messages to Umbra Updater.
- Wrap long dependency paths and stack repair controls in narrow updater windows so labels and actions remain visible.

### Anima 3.8B

- Add opt-in encoder retention across TXT2IMG, IMG2IMG, Power Prompter, inpainting, and Canvas through the shared graph builder and inpaint adapter.
- Keep the normal unload behavior when the setting is off. Report missing retention-node support before submitting a job and synchronize the bundled node during managed setup or launch.

### Validation And Limits

- Passed 23 targeted tests, all 55 bundled workflow audits, normal-shutdown and hung-process updater recovery cycles, desktop/mobile Setup and Forge UI checks with mocked inference, frontend type checking, lint, and build. Verified all nine Llama download sources and built the Setup/updater entrypoints.
- Live Llama inference and Anima repeat-generation encoder retention were not rerun for this release. No personal GPU session or installation was changed. Windows and Linux archive validation runs before release publication.

### Fixes And Quality-of-Life Recap

- Fixed: the updater no longer reports an unpatched or legacy Forge installation as ready.
- Fixed: the updater exposes the optional Llama pack and points node repairs to the correct tool.
- Fixed: long dependency names no longer push updater repair controls out of view on narrow windows.
- Improved: local Prompt Forge uses one supported Transformers model without installing the optional llama.cpp runtime.
- Improved: malformed Forge replies are inspectable, with conservative recovery of complete H3 drafts.
- Improved: Anima 3.8B can retain its encoders between prompts across supported image workflows.

## v0.32.40 - Managed Custom-Node Checkout Hotfix

### TL;DR - Setup After Updating

**Umbra Studio Mobile is experimental and is not ready for feedback.**

- Update with `UmbraUpdater.bat` on Windows or `./umbra-updater.sh` on Linux. Close and reopen the updater after the app update to load its new managed-dependency controls. No model download or data migration is required.
- Stop ComfyUI before retrying a managed custom-node update, then restart ComfyUI. Existing `User/`, `Tools/`, and model files are preserved. Review optional model licenses in Setup before downloading them.

### Setup

- Correct the independent Git-checkout check used by managed ComfyUI custom-node updates. Valid existing DaSiWa installations no longer fail with a misleading ownership warning.

### Fixes And Quality-of-Life Recap

- Fixed: managed custom-node repair recognizes an existing independent Git checkout.
- Improved: DaSiWa H3 CPU/GPU Prompt Forge compatibility patch can be applied through managed setup.

## v0.32.39 - Managed Dependency Update Hotfix

### TL;DR - Setup After Updating

**Umbra Studio Mobile is experimental and is not ready for feedback.**

- Update with `UmbraUpdater.bat` on Windows or `./umbra-updater.sh` on Linux. When the app update completes, close and reopen the updater before using **Managed dependencies**. This reloads the new updater code; no model download or data migration is required.
- Stop ComfyUI before updating the Anima 3.8B LoRA Bridge or DaSiWa H3 custom nodes, then restart ComfyUI. Existing `User/`, `Tools/`, and model files are preserved. Review each model's license in Setup before downloading optional models.

### Updater

- Managed dependency actions and model setup remain available when a fresh updater session is idle, while still blocking them during an active or failed app update.
- This fixes the post-update state reset that disabled custom-node repair after reopening the updater.

### Fixes And Quality-of-Life Recap

- Fixed: reopening the updater no longer locks its managed dependency controls.
- Improved: node and model setup actions stay blocked while an app update is incomplete.

## v0.32.38 - Anima Workflow And Prompt Forge Controls

### TL;DR - Setup After Updating

**Umbra Studio Mobile is experimental and is not ready for feedback.**

- Update with `UmbraUpdater.bat` on Windows or `./umbra-updater.sh` on Linux, then restart Umbra Studio. Stop ComfyUI before using the managed custom-node update action in **Umbra UI > ComfyUI**; update the Anima 3.8B LoRA Bridge and DaSiWa H3 nodes, then restart ComfyUI. Existing model files do not need to be downloaded again.
- For a new Anima 3.8B installation, use `UmbraSetup.bat` or `./umbra-setup.sh` > **Models** to install its approximately 14 GiB model pack. The optional local H3 Prompt Forge model is approximately 11 GiB. GPU Prompt Forge with GGUF needs a compatible GPU-offload llama-cpp-python build; a CPU/GPU toggle cannot repair an incompatible native wheel. Retry managed H3 node setup if the runtime reports an illegal instruction or unavailable GPU offload.
- Anima 3.8B has non-commercial model terms. Review each model's license in Setup. Existing `User/` and `Tools/` content is preserved. Linux custom-node setup may require `python3-dev`, `build-essential`, `libgl1`, and `libglib2.0-0` or equivalents; optional AI Toolkit still requires host Git and Node.js 20 or newer.

### Image And Video Workflows

- Wire Anima 3.8B LoRA loading through TXT2IMG, IMG2IMG, inpainting, Canvas, and Power Prompter, including hires fix and detailer stages where the selected workflow supports them. Missing or ambiguous LoRA files now fail before ComfyUI submission.
- Add a persistent CPU/GPU choice for local H3 Prompt Forge models in both the standalone prompt modal and Director panel. CPU mode disables GGUF model and vision-projector GPU offload; GPU mode reports unavailable offload instead of silently running on CPU. Older DaSiWa nodes request an update rather than ignoring the selection.
- Add an Explorer shortcut beside both H3 Prompt Forge model pickers. The managed DaSiWa update applies Umbra's device-choice compatibility patch without changing user-owned custom-node folders.

### Validation And Limits

- Passed Anima workflow unit tests, backend/frontend TypeScript checks, targeted frontend lint, frontend build, the Umbra UI pipeline audit, and focused CPU/GPU loader and managed-patch checks. Clean Windows and Linux archive validation is performed by the tagged release workflow.
- The isolated app UI opens the H3 Prompt Forge modal; that checkout has no installed H3 model or managed ComfyUI, so this pass did not verify a live GPU prompt draft or new Anima image generation. The managed setup and runtime remain necessary for a full device test.

### Fixes And Quality-of-Life Recap

- Fixed: Anima 3.8B LoRA and optional processing stages are carried through supported image workflows.
- Fixed: local H3 Prompt Forge no longer silently ignores the selected CPU or GPU path.
- Improved: CPU-compatible llama-cpp setup and actionable GPU-offload errors.
- Improved: one-click access to the local Prompt Forge model directory.

## v0.32.37 - Portable Setup Repair

### TL;DR - Setup After Updating

**Umbra Studio Mobile is experimental and is not ready for feedback.**

- Update with `UmbraUpdater.bat` on Windows or `./umbra-updater.sh` on Linux, then restart Umbra Studio and ComfyUI. No new model download is required for an installation that already has its Anima 3.8B and MiniMax H3 files.
- If a custom-node folder was copied without its own Git checkout, back it up outside `custom_nodes` before using the updater to install a managed copy. Existing files are not moved automatically.

### Setup And Updating

- Fix portable custom-node setup locating the bundled Anima CPU encoder source under `resources/app`.
- Report an unversioned custom-node folder as unknown instead of reading the parent ComfyUI Git revision or claiming the node is current.
- Refuse a managed custom-node update against that unversioned folder until the user backs it up, preventing an update of the wrong repository.

### Validation And Limits

- Verified TypeScript checking and the installed personal build's Anima 3.8B and MiniMax H3 node registration, model catalog, and ComfyUI health. No new GPU generation was run for this setup-only patch.
- Existing `User/` and `Tools/` content remains outside the package and is preserved by the updater.

### Fixes And Quality-of-Life Recap

- Fixed: portable setup can install the Anima CPU encoder node after updating.
- Fixed: custom-node readiness and update checks no longer trust a parent ComfyUI Git checkout.

## v0.32.36 - H3 Director And Managed Dependencies

### TL;DR - Setup After Updating

**Umbra Studio Mobile is experimental and is not ready for feedback.**

- Restart with `UmbraStudio.bat` on Windows or `./start-umbra.sh` on Linux. For MiniMax H3, stop ComfyUI, update managed ComfyUI to v0.37.0 or newer from **Umbra UI > ComfyUI**, install/update **H3 Nodes**, then restart ComfyUI. The standalone Updater now shows declared dependencies after an app update and offers separate, confirmed repairs.
- In `UmbraSetup.bat` or `./umbra-setup.sh` > **Models**, install only the families you use: Anima 3.8B v1.1 is about 14 GiB; MiniMax H3 base video is about 37 GiB. H3 Reference Video adds about 20 GiB, and the local DaSiWa Prompt Forge model adds about 11 GiB; those two are optional. PixAI captioning is optional and downloads about 1.8 GiB plus Python dependencies. The updater's model button opens Setup with the affected family preselected.
- Review each model's license in Setup before downloading. Anima 3.8B is non-commercial, and other model terms remain separate from Umbra Studio's license. Existing `User/` and `Tools/` are preserved; no personal models or media are packaged. Linux managed tools need `python3-dev`, `build-essential`, `libgl1`, and `libglib2.0-0` or equivalents. Optional AI Toolkit still needs host Git and Node.js 20 or newer.

### Video And Image Generation

- Add Anima 3.8B v1.1 with its Qwen3 0.6B and Qwen3.5 4B text encoders, Qwen Image VAE, and optional CPU text encoding path.
- Integrate DaSiWa's MiniMax H3 Director workflow for scene authoring, endpoint frames, references, motion guidance, still output, and continuity sessions. Keep image inpainting disabled until its controls are ready.
- Expose local H3 Prompt Forge without requiring Director mode. Send Gallery and filmstrip media directly into Director roles, and hide the image tag catalog while Video is active.
- Show missing video models and ComfyUI nodes in the workspace with a path to the appropriate managed controls.

### Data Forge And Updating

- Add optional PixAI Tagger v1.0 for dataset captions and metadata scanning.
- Extend the external updater with release-declared dependency checks, separate confirmed ComfyUI/node actions, model-family preselection in Umbra Setup, and independent progress/errors. A dependency failure does not roll back a successful Umbra update.
- Keep ComfyUI core, optional custom nodes, and model downloads as distinct actions. Existing users receive in-app readiness guidance even if their older updater cannot read the new declaration until this update is installed.

### Validation And Limits

- Passed backend and frontend TypeScript checks, frontend lint and build, updater and Setup builds, model-manifest checks, and the Umbra UI pipeline audit. Packaged archive checks are run as part of release publication.
- H3 Director generation was exercised in isolated development earlier; this pass did not perform a new GPU generation or install optional models on a user's machine. Prompt Forge and reference-video downloads remain optional.

### Fixes And Quality-of-Life Recap

- Improved: H3 Director scene control, continuity, Gallery/filmstrip handoffs, and local prompt drafting.
- Improved: Anima 3.8B setup and CPU text encoding choice.
- Improved: clear, confirmed updater actions for ComfyUI, H3 nodes, and model requirements.
- Fixed: missing ComfyUI nodes now appear as specific readiness issues instead of a generic check failure.
- Improved: optional PixAI captioning without changing the default tagger.

## v0.32.35 - Data Forge Concept Folders

### TL;DR - Setup After Updating

**Umbra Studio Mobile is experimental and is not ready for feedback.**

- Restart with `UmbraStudio.bat` on Windows or `./start-umbra.sh` on Linux, then refresh open browser tabs. No new model downloads, Umbra Nodes, or ComfyUI update is required.
- New Data Forge concepts are created as separate folders directly under `User/Datasets`, making each folder selectable in AI Toolkit. Existing nested datasets remain readable and are **not moved automatically**. Back up any dataset before manually reorganizing it, and avoid folder-name collisions.
- Preserve existing `User/` and `Tools/` folders during an in-place update. Linux managed tools still require `python3-dev`, `build-essential`, `libgl1`, and `libglib2.0-0` or distribution equivalents. Optional AI Toolkit requires host Git and Node.js 20 or newer.

### Data Forge And AI Toolkit

- Create each new concept as its own top-level dataset folder, including from the Booru search and download workflow, so AI Toolkit can select it directly.
- Keep existing nested concepts accessible for browsing, captioning, imports, downloads, and other dataset actions without migrating their files.
- Show the download destination folder in the queue and allow moving images between concept folders.
- Show a dataset-sharing warning only when AI Toolkit is confirmed to use a different folder; an unavailable verification no longer implies a mismatch.

### Validation And Limits

- Verified targeted dataset tests, isolated API and browser flows, frontend typecheck, lint and build, and backend TypeScript checking.
- Existing dataset migration remains manual. No personal dataset images or captions are included in the release packages.

### Fixes And Quality-of-Life Recap

- Improved: AI Toolkit can select newly created Data Forge concepts as independent datasets.
- Improved: older nested datasets remain accessible while users transition at their own pace.
- Fixed: misleading AI Toolkit dataset-sharing warnings when the folder could not be verified.
- Improved: download destination visibility and cross-concept media moves.

## v0.32.34 - Gallery Explorer And Workspace Polish

### TL;DR - Setup After Updating

**Umbra Studio Mobile is experimental and is not ready for feedback.**

- Restart with `UmbraStudio.bat` on Windows or `./start-umbra.sh` on Linux, then refresh browser tabs. No new model downloads, Umbra Nodes, or ComfyUI update is required.
- Preserve existing `User/` and `Tools/` folders. Agent Mode has been removed throughout the app; saved active generated prompt text is recovered as editable text, with legacy MiniMax output retained in prompt history where necessary.
- Linux managed tools require `python3-dev`, `build-essential`, `libgl1`, and `libglib2.0-0` or distribution equivalents. Optional AI Toolkit requires host Git and Node.js 20 or newer.

### Gallery And Filmstrip

- Default to a single-folder Gallery view, with nested multi-folder previews available through a toggle. Show folders and ZIP archives in their own sections.
- Add clickable folder breadcrumbs, sibling-folder selectors, and folder context actions within those selectors. Promote Rename Folder above New Subfolder.
- Support ZIP archive Trash, restore, and permanent-delete operations.
- Use neutral Gallery media cards with a clearer selection outline. Keep context-menu backgrounds dark at 97% opacity across themes.
- Add thumbnail-anchored filmstrip hover previews, with muted video playback. Add targeted Skip to the generation preview, a clearer separator, and a toggle for recent generations.

### Umbra UI And Sidebar

- Move ComfyUI into an Umbra UI tab after Extras. Remove the sidebar generation preview and show ComfyUI startup/restart status and supported training progress instead.
- Remove Agent Mode panels, settings, automatic enhancement, context polling, queue-time enhancement, and provider execution. Retired endpoints return an explicit retirement response. Manual prompts, wildcards, captioning, and native LTX enhancement remain available.
- Simplify phone TXT2IMG to one positive prompt field while preserving desktop multi-field drafts.
- Improve experimental phone preview docks and Inpaint editing with a larger canvas, collapsible tools, and compact generation actions.

### Validation And Limits

- Checked frontend types, lint, production build, targeted regression suites, and all 52 workflow definitions. Tested mobile layouts using isolated development media.
- Real GPU generation was not run for this release. Mobile remains unfinished and is not ready for feedback. The full interaction audit and previously documented unrelated issues remain separate work.

### Fixes And Quality-of-Life Recap

- Fixed: ZIP archive Trash and recovery support in Gallery.
- Improved: folder navigation, folder context actions, media selection visibility, and context-menu readability.
- Improved: filmstrip hover previews, targeted Skip, recent-generation visibility, and sidebar status signals.
- Improved: simpler manual prompting after Agent Mode removal, with recovery of saved output text.
- Improved: experimental phone preview and Inpaint layouts without changing desktop editing behavior.

## v0.32.33 - Integrated Workflow Reliability Patch

### TL;DR - Setup After Updating

- Restart with `UmbraStudio.bat` on Windows or `./start-umbra.sh` on Linux, then refresh open browser tabs. Restart managed ComfyUI through Umbra so its loopback binding takes effect. No new models, Umbra Nodes, or ComfyUI update is required by this patch.
- Preserve existing `User/` and `Tools/` folders during an in-place update. Linux managed tools continue to require `python3-dev`, `build-essential`, `libgl1`, and `libglib2.0-0` or distribution equivalents.

### Gallery And Filmstrip

- Restore the prompt-search route used by the Gallery grid, fixing the Not Found error. Keep Gallery read aliases available in the pop-out workspace.
- Improve media export and handoff paths, same-parent folder copies, cut clipboard cleanup after moves, folder path reconciliation, and navigation after Trash operations.
- Keep pinned folders and child-folder activity fresh; prune deleted empty-folder shortcuts and activity. Preserve selections after partial operation failures and reconcile filmstrip deletions.
- Bound background indexing and refresh work, recover summary refreshes, and avoid large base64 payloads when staging uploads for the Gallery worker.
- Respect case-distinct Linux paths, refresh source images after inpaint replacement, and sandbox SVG previews.

### Queue Manager And Power Prompter

- Wait for confirmed pause acknowledgments and safe queue-drain state before admitting or saving work. Preserve durable history, group edits, moves, removals, and revisions before accepting dependent operations.
- Release stale group pauses after rendering or group removal, roll back failed history requeues, apply dispatch-delay changes, and improve Clear and emergency controls.
- Remove prompts by identity, keep active progress below 100% until completion, and reduce rendering work for large-queue progress updates.
- Preserve repeated prompt terms in handoffs and history, restore workspace drafts, and allow zero-chance wildcards to be re-enabled.

### Umbra UI

- Preserve generation payloads, zero Hires denoise values, Canvas generation dimensions, and output-folder selections across explicit handoffs.
- Keep video payloads out of image-editor state, validate image inputs and video LoRA selections before generation, and prevent duplicate inpaint submissions.
- Respect LTX guide timing and duration, limit video Auto Prompter to its supported MiniMax workflow, and improve invalid pinned-output feedback.

### Data Forge, Model Manager, Remote, And Extras

- Bound dataset imports, repair requests, caption operations, model-file requests, download collisions, authentication requests, and telemetry work.
- Preserve model reconciliation snapshots and copy targets, improve file-hash reconciliation, and cancel interrupted imports more reliably.
- Require pairing-link confirmation before consuming the link, enforce shared Remote authorization checks, and protect Gallery bridge operations.
- Bind managed ComfyUI to loopback and route remote HTTP and WebSocket access through Umbra's authenticated proxy; support HTTPS ComfyUI endpoints.
- Cancel active video and GIF encoding through an explicit session-bound operation, including behind buffering proxies, without publishing partial outputs.
- Bound watermark uploads and batch UI work, retain completed outputs, clear completed watermark/GIF inputs, and correct disabled preset-save behavior.
- Improve updater settings handling, ComfyUI process ownership, and prerelease version comparisons.

### Validation And Limits

- Passed 512 backend tests, backend and frontend TypeScript checks, frontend lint and production build, and the pipeline audit covering 52 workflows and 59 descriptors.
- Focused isolated checks covered Gallery prompt search, queue persistence and controls, Power Prompter handoffs, CPU video/GIF cancellation, and authenticated ComfyUI proxy behavior with mock endpoints.
- Real GPU image/video generation was not run for this release. The exhaustive feature-interaction audit remains incomplete.
- Known remaining issues: some Windows folder-to-Trash operations can fail with EPERM; filmstrip context-menu Place Before/After can become unavailable after selection changes. An absolute-versus-relative folder index mismatch can also produce empty prompt-search results in some indexing states. These remain separate from the fixed missing search route.

### Fixes And Quality-of-Life Recap

- Fixed: Gallery grid prompt-search Not Found errors and multiple media handoff, export, folder-refresh, and selection problems.
- Fixed: queue pause, persistence, group-edit, recovery, and large-queue progress issues.
- Fixed: generation payload loss, invalid input submission, and duplicate inpaint submission paths.
- Fixed: Remote authorization and managed ComfyUI exposure gaps, plus unreliable video/GIF cancellation.
- Improved: Data Forge and Model Manager request bounds, reconciliation, and recovery; watermark and GIF batch cleanup.

## v0.32.32 - Gallery And Queue Reliability Patch

### TL;DR - Setup After Updating

- Install the new package, restart with `UmbraStudio.bat` on Windows or `./start-umbra.sh` on Linux, and refresh open browser tabs. No new models, Umbra Nodes, or ComfyUI update is required.
- Preserve the portable `User/` and `Tools/` folders during an in-place update. Linux managed tools continue to require `python3-dev`, `build-essential`, `libgl1`, and `libglib2.0-0` or distribution equivalents.

### Changes

- Compare Gallery upload duplicates as streams instead of loading both files into memory, and report filesystem read errors rather than treating them as a missing duplicate.
- Return a retryable error when the Gallery worker times out instead of repeating the expensive scan on the main server process.
- Match Windows Gallery folder-change paths case-insensitively so expanded branches refresh when event casing differs.
- Count failed Power Prompter prompts as settled work in Queue Manager progress and remaining-time estimates.

### Validation And Limits

- Passed 509 backend tests, backend and frontend TypeScript checks, frontend lint and production build, the 52-workflow pipeline audit, and focused Gallery and queue regression tests.
- Isolated browser checks covered Gallery, filmstrip, export and IMG2IMG handoff, expanded-folder stability, 3,500-prompt Queue Manager behavior, Power Prompter smart focus, and targeted Skip on desktop, tablet, and phone.
- Live image or video generation against an isolated development ComfyUI installation was not part of this patch. The broader feature-by-feature interaction audit remains separate.

### Fixes And Quality-of-Life Recap

- Fixed: Gallery duplicate-upload memory spikes and hidden read failures.
- Fixed: main-server rescans after Gallery worker timeouts and delayed Windows folder-tree refreshes.
- Fixed: Queue Manager failure counts and remaining-time estimates after a prompt fails.

## v0.32.31 - Audit Reliability And Security Patch

### TL;DR - Setup After Updating

- Install the new package and restart with `UmbraStudio.bat` on Windows or `./start-umbra.sh` on Linux, then refresh open browser tabs. No new models, Umbra Nodes, or ComfyUI update is required.
- Existing portable `User/` and `Tools/` data should be preserved. Linux managed tools continue to require `python3-dev`, `build-essential`, `libgl1`, and `libglib2.0-0` or distribution equivalents.

### Changes

- Tighten Umbra Remote host authorization against unrecognized hostnames and forwarded proxy headers so remote requests cannot inherit host-only privileges.
- Keep Gallery bulk selections stable across folder reconciliation, retry failed deletion refreshes, and refresh case-distinct Linux folders independently. Track uploads until the filesystem worker confirms completion instead of reporting a premature timeout.
- Preserve Power Prompter clipboard and edited cut sources, saved image seed mode and denoise settings, and the selected dispatch delay. Guard queue ownership, saved-queue admission, and uncertain ComfyUI drain states.
- Keep Model Manager download destinations inside their intended folder, preserve image-specific Data Forge captions during redownload, and use safe fallback names for data URL imports.

### Validation And Limits

- Passed 507 backend tests, backend and frontend TypeScript checks, frontend lint and production build, the 52-workflow pipeline audit, and focused Gallery, queue, and browser regression tests.
- A live image/video generation test against an isolated development ComfyUI installation was not run. The broader feature-by-feature interaction audit remains separate from this release.

### Fixes And Quality-of-Life Recap

- Fixed: Umbra Remote host-privilege authorization gaps.
- Fixed: Gallery selection, deletion refresh, Linux folder refresh, and long-running upload tracking.
- Fixed: Power Prompter queue ownership, save/load admission, dispatch timing, and prompt edit preservation.
- Fixed: model download path safety and Data Forge caption/import handling.
- Improved: saved image generation settings and queue recovery behavior.

## v0.32.30 - Workflow Reliability Patch

### TL;DR - Setup After Updating

- Install the new package, restart with `UmbraStudio.bat` on Windows or `./start-umbra.sh` on Linux, and refresh open browser tabs. No new models, Umbra Nodes, or ComfyUI update is required for these fixes.
- Linux managed tools continue to require `python3-dev`, `build-essential`, `libgl1`, and `libglib2.0-0` or distribution equivalents. Preserve existing portable `User/` and `Tools/` data during an in-place update.

### Changes

- Keep Gallery folder previews, filmstrip selection, and output activity consistent while large folders load or change in the background. Harden Gallery bridge, upload, and split-process recovery paths.
- Keep Power Prompter searches, file opens, prompt edits, LoRA strengths, and workspace drafts responsive and independent. Strengthen queue admission, cancellation, and history persistence.
- Validate video LoRA names against ComfyUI's exact catalog choices before submission, including Windows-style path separators, so supported video workflows do not fail graph validation on a matching installed LoRA.
- Guard Data Forge concept mutations against deletion races, preserve valid repair sources, and improve large dataset and Model Manager list handling. Tighten model download destinations and media URL validation.

### Validation And Limits

- Passed 507 backend tests, backend and frontend TypeScript checks, frontend lint and production build, and the 52-workflow pipeline audit.
- The video LoRA catalog fix was verified with focused graph tests; a live generation against an isolated development ComfyUI instance was not run. Existing models and custom nodes must still match the selected workflow.

### Fixes And Quality-of-Life Recap

- Fixed: Gallery and filmstrip state drift during background loads, folder changes, and media operations.
- Fixed: Power Prompter and queue responsiveness, duplicate admission, and stale control/history transitions.
- Fixed: video LoRA graph rejection caused by a path separator mismatch with ComfyUI's catalog.
- Improved: Data Forge concept safety, model download boundaries, and large-list responsiveness.

## v0.32.29 - Reliability And Security Audit

### TL;DR - Setup After Updating

- Install the new package, restart with `UmbraStudio.bat` on Windows or `./start-umbra.sh` on Linux, and refresh open browser tabs. No additional model, Umbra Nodes, or ComfyUI download is required for the fixes in this release. Video LoRAs still require models and pipelines that support their selected family.
- Linux managed tools continue to require `python3-dev`, `build-essential`, `libgl1`, and `libglib2.0-0` or distribution equivalents. Existing portable `User/` and `Tools/` data should be preserved during an in-place update.

### Changes

- Add family-scoped video LoRA stacks across supported video workflows, including validation of legacy controls before queueing.
- Harden Gallery and filmstrip loading, search, Trash thumbnails, output activity, privacy updates, transfers, and split-process recovery.
- Repair cross-workspace media handoffs and generation state in TXT2IMG, IMG2IMG, Inpaint, Canvas, Video, and Extras.
- Stabilize Power Prompter queue admission, cancellation, saved queues, history, and session recovery.
- Improve Data Forge dataset imports, captions, Booru recovery, and archive filtering; tighten Model Manager and Umbra Remote access checks.
- Strengthen file, upload, output-folder, proxy, and package-source boundaries, including isolation of development ComfyUI processes.

### Validation And Limits

- Passed 505 backend tests, frontend build, lint, root TypeScript check, and the 52-workflow pipeline audit. Targeted browser and split-process checks covered Gallery, filmstrip, saved queues, and responsive queue controls.
- A detailed, user-facing fix inventory is attached to this GitHub release as `Umbra-Studio-v0.32.29-Bug-Fixes.md`, separate from both portable ZIPs.
- The folder-preview pagination interaction remains under investigation; the main Gallery grid loaded all 600 items in an isolated test. Full live GPU qualification of every video pipeline was not part of this audit.

### Fixes And Quality-of-Life Recap

- Fixed: Gallery search, Trash thumbnails, refresh races, transfer acknowledgements, and folder/filmstrip state drift.
- Fixed: stale or invalid generation destinations, media handoffs, source selection, and Video LoRA validation.
- Fixed: Power Prompter queue admission, stop/cancel handling, saved-queue closing, and session persistence races.
- Fixed: Data Forge caption/import/repair edge cases, unsafe model or media paths, and remote access leaks.
- Improved: filmstrip output notices, split-process health checks, development ComfyUI isolation, and release privacy checks.

## v0.32.28 - MiniMax H3 Pipeline Discovery Hotfix

### TL;DR - Setup After Updating

- Install the new Umbra Studio package, restart with `UmbraStudio.bat` on Windows or `./start-umbra.sh` on Linux, and refresh any open browser tab. No new models, Umbra Nodes update, or ComfyUI update is required for this fix.
- Existing MiniMax H3 image-to-video, text-to-video, and reference-to-video model requirements still apply. Linux managed tools require `python3-dev`, `build-essential`, `libgl1`, and `libglib2.0-0` or distribution equivalents.

### Changes

- Include bundled Umbra UI workflows directly in the pipeline catalog sent to the video workspace. This restores MiniMax H3 image-to-video and text-to-video when older user workflow lists lack those entries.
- Prefer the shipped managed workflow over an older user copy with the same ID while preserving unrelated user workflows.

### Validation

- Verified all three MiniMax H3 modes resolve with an empty user workflow catalog. Passed focused regression tests, frontend typechecking, lint, and production build.

### Fixes And Quality-of-Life Recap

- Fixed: the video workspace reporting that an installed MiniMax H3 image-to-video pipeline was missing.
- Improved: bundled workflow discovery after updating an older installation.

## v0.32.27 - MiniMax H3 And Workspace Hotfix

### TL;DR - Setup After Updating

- Restart Umbra with `UmbraStudio.bat` on Windows or `./start-umbra.sh` on Linux. Update managed ComfyUI and its dependencies through Umbra before using the new H3 options, then restart ComfyUI.
- Open `UmbraSetup.bat` or `./umbra-setup.sh`, select **Models**, and install the MiniMax H3 INT8 video VAE (approximately 2.8 GB) for new default configurations. Existing explicit VAE selections are preserved; the FP16 VAE remains an optional fallback.
- Turbo adapters are optional, separately selected downloads with different FL2VA and Ref2VA compatibility. Review their licenses and prerequisites in Setup. Model weights are not bundled in these packages.
- Linux managed tools require `python3-dev`, `build-essential`, `libgl1`, and `libglib2.0-0` or distribution equivalents.

### Changes

- Make H3 acceleration opt-in and validate the actual requested graph, including mixed queue variants and missing dependencies.
- Add optional model-only Turbo adapters with explicit sampling presets and pinned Setup downloads.
- Add timed image and audio guides with frame validation and refreshed media catalogs after staging.
- Use the INT8 ConvRot video VAE for new H3 configurations while preserving saved decoder choices.
- Bound ComfyUI WebSocket reachability checks and avoid querying GPU allocator statistics for connection probing.
- Keep TXT2IMG, IMG2IMG, Inpaint, and Canvas prompt and generation drafts separate during navigation. Explicit image/settings transfers remain available.

### Validation And Limits

- Passed focused regression tests, frontend typechecking, lint, production build, and pipeline validation.
- Verified a short INT8 image/audio-guide generation through the shared queue, output metadata, and Gallery. Full-length INT8 performance, repeated-run stability, and all optional acceleration combinations are not yet qualified; no controlled speedup claim is made.
- Video extension and inpainting are outside this hotfix. Private reports, test media, and local models are excluded from both packages.

### Fixes And Quality-of-Life Recap

- Fixed: optional acceleration dependencies blocking standard H3 workflows.
- Fixed: stale media catalogs rejecting newly staged guide inputs.
- Fixed: unbounded WebSocket reachability probes using heavyweight GPU statistics.
- Fixed: switching image workspaces automatically carrying unrelated prompts and LoRAs across.
- Improved: explicit H3 Turbo presets, timed guides, and Setup-managed INT8 decoder selection with FP16 fallback.

## v0.32.26 - Model Setup Licenses And Required Downloads

### TL;DR - Setup After Updating

- Restart Umbra, then open `UmbraSetup.bat` on Windows or `./umbra-setup.sh` on Linux and select **Models**. Review the displayed files, total download size, and license notices before installing.
- Model licenses are separate from Umbra Studio's license. Users are responsible for complying with each model's terms; application support grants no additional rights.
- Qwen Image 2.1 retains its existing three-file download: diffusion weights, matching text encoder, and dedicated VAE. Its linked notice distinguishes output rights from restrictions on use of the model Materials. This release does not change those license terms or download models automatically.

### Setup Improvements

- Add a general model-license disclaimer and linked per-model notices to the graphical Models tab.
- Resolve declared prerequisites in both Setup and the command-line downloaders. MiniMax H3 Reference includes MiniMax H3 core, and LTX-2.5 Prompt Enhancer includes its LTX-2.5 core profile.
- Include prerequisites in the file review and total size estimate, deduplicating shared files so the review matches the actual download selection.
- Preserve revision-pinned downloads, checksum validation, token handling, and cancellation behavior.

### Validation

- Verified UI/backend selection parity, the exact Qwen three-component bundle, official license link, and checksum metadata with synthetic assertions; passed the pipeline audit and frontend validation.
- No personal models, datasets, training outputs, or private test files are included in Windows or Linux release packages.

### Fixes And Quality-of-Life Recap

- Fixed: dependent model profiles omitting required base components when selected alone.
- Improved: visible model-license responsibilities and links before downloading.
- Improved: prerequisite file lists and size estimates match installation behavior.

## v0.32.25 - Dataset Caption Rewrite Hotfix

### TL;DR - Setup After Updating

- Restart Umbra with `UmbraStudio.bat` on Windows or `./start-umbra.sh` on Linux, then refresh open browser sessions. No new models or ComfyUI updates are required for this hotfix.
- Data Forge **Tag/Caption** now replaces existing captions for the selected images (or all images when none are selected). Back up manually edited captions before regenerating. Updating Umbra alone does not rewrite dataset files.
- Explicit trigger and prepend text remains included. The separate **Apply** action still adds that text without running a caption model or discarding the existing caption.

### Data Forge

- Remove the old caption-merge toggle and prevent legacy saved settings or stale clients from re-enabling merging during caption generation.
- Keep disabled tag categories out of regenerated captions instead of reintroducing old tags from the previous caption.
- Filter legacy uncategorized tagger responses through known catalog categories. Unknown tags in those responses are omitted when category restrictions are active; explicitly supplied trigger/prepend tags remain under user control.
- Load the catalog filter only when a legacy response requires it, avoiding unnecessary indexing for normal categorized tagger output and prefix-only Apply.
- Preserve the existing write-on-success behavior: failed generation does not replace that image's caption.

### Validation

- Passed focused caption-policy and category-filter tests, frontend TypeScript and lint checks, and production frontend/backend builds using synthetic fixtures. No personal dataset images or captions were accessed.
- Windows and Linux packages retain the standard privacy exclusions for private tests, reports, datasets, runtime files, and model weights.

### Fixes And Quality-of-Life Recap

- Fixed: old caption tags bypassing disabled categories during regeneration.
- Fixed: uncategorized tagger fallback ignoring category restrictions.
- Improved: predictable caption replacement with explicit trigger/prepend preservation and a separate non-destructive Apply action.

## v0.32.24 - Qwen Image 2.1 Support

### TL;DR - Setup After Updating

- Restart Umbra with `UmbraStudio.bat` on Windows or `./start-umbra.sh` on Linux, and refresh open browser sessions.
- For Qwen Image 2.1, update ComfyUI through Umbra's managed update controls and restart ComfyUI. The pipeline requires the native `TextEncodeQwenImage21` node; older installations receive an update-required message. Qualification used ComfyUI 0.37.0.
- Open `UmbraSetup.bat` on Windows or `./umbra-setup.sh` on Linux, then **Models > Model Families > Qwen Image 2.1 (Research Only)**. Install the three required files: the INT8 diffusion model, Qwen3 VL 8B INT8 text encoder, and dedicated 2.1 VAE. Total download is approximately 17.3 GB (16.1 GiB). The older Qwen Image encoder and VAE are not substitutes.
- The model weights use the [Qwen Research License](https://huggingface.co/Qwen/Qwen-Image-2.1/blob/main/LICENSE), restricted to non-commercial research/evaluation unless separately licensed. Umbra provides optional model support; weights are not bundled with the application.
- Existing media, models, and settings are retained. No data migration is required.

### Qwen Image 2.1

- Add a separate native TXT2IMG pipeline with model and resource selection, positive/negative conditioning, seed, resolution, sampler controls, normal queue handling, and saved generation metadata.
- Add checksum-verified, revision-pinned downloads to the existing cross-platform Umbra Setup catalog.
- Use 16-pixel resolution increments for the new latent format. Pipeline defaults follow the official template: 25 steps, CFG 1, Euler/simple, 1024 square. Negative conditioning has no effect at CFG 1.
- This first integration supports TXT2IMG only. Qwen 2.1 LoRA, hires-fix, detailer, IMG2IMG, Canvas, and inpainting support are not advertised or qualified.

### Compatibility And Validation

- Supply current ComfyUI's required temporal defaults when converting standard image VAE encode/decode nodes to tiled nodes. This repairs native graph validation failures with the tiled-VAE option enabled.
- Passed four focused regression tests, frontend TypeScript and lint checks, production frontend build, the complete pipeline audit, and independent code review.
- Completed real scenic-image generation through both the Umbra queue and the UI Generate button, including a 1024x768 result with verified saved metadata and Gallery access. The shared-GPU test used CPU text encoding and tiled VAE; it is not a dedicated-GPU performance benchmark.
- Windows and Linux archives exclude private test reports, skill instructions, generated images, runtime data, and downloaded model weights.
- Linux managed-tool prerequisites remain `python3-dev`, `build-essential`, `libgl1`, and `libglib2.0-0` or distribution equivalents. Optional AI Toolkit UI setup requires host Git and Node.js 20 or newer.

### Fixes And Quality-of-Life Recap

- Fixed: tiled image VAE graphs missing required temporal inputs on current ComfyUI.
- Improved: Qwen Image 2.1 setup, native generation support, resolution controls, and actionable ComfyUI update guidance.

## v0.32.23 - Umbra UI Queue Controls Hotfix

### TL;DR - Setup After Updating

- Update through Umbra's updater, then restart with `UmbraStudio.bat` on Windows or `./start-umbra.sh` on Linux. Refresh open browser and Remote sessions to load the corrected controls.
- No new models or custom nodes are required. Existing media, models, and settings are retained. Targeted cancellation still requires a compatible ComfyUI version; unsupported cancellation is reported without falling back to interrupting unrelated work.

### Umbra UI

- Preserve the active ComfyUI prompt ID when reading queue snapshots and include it in Skip requests. This repairs the regression where the backend rejected Umbra UI's request because the required identity was missing.
- Restore Stop All's active-image interruption after pending Umbra UI generations are canceled. Keep cancellation scoped to the selected Umbra UI jobs rather than unrelated Power Prompter work.
- Report partial failure explicitly when pending jobs were stopped but the active generation could not be interrupted. Requests made before a prompt identity is available explain that the queue must update before retrying.

### Validation

- Passed 21 targeted queue regression tests, frontend TypeScript validation, lint, and the production frontend build. Tests cover precise prompt targeting, stale-client protection, pending-only cancellation, partial failures, and mixed-queue isolation.
- The frontend hotfix was deployed to a matching personal installation and confirmed by the user. Windows and Linux packages retain the existing release privacy exclusions.

### Fixes And Quality-of-Life Recap

- Fixed: Umbra UI Skip requests missing the active generation's required identity.
- Fixed: Stop All clearing pending jobs without successfully requesting interruption of the active image.
- Improved: clear partial-stop feedback and safe rejection of unavailable or stale generation targets.

## v0.32.22 - Queue Reliability And Gallery Access Protection

### TL;DR - Setup After Updating

- Update through Umbra's updater, then restart with `UmbraStudio.bat` on Windows or `./start-umbra.sh` on Linux. Refresh open browser and Remote sessions. Back up important projects and settings before updating.
- No new model downloads or custom nodes are required. Existing media, models, and settings are retained.
- Queue Manager Skip now waits for targeted cancellation to succeed. If the connected ComfyUI does not support that operation, Umbra reports the failure and leaves the job running instead of interrupting unrelated work. Use Umbra's managed ComfyUI update controls when an update is needed.
- Remote Gallery access continues to support explicitly configured external folders and linked roots; paths outside permitted roots are rejected. Host-local browsing behavior is preserved.

### Queue Manager And Power Prompter

- Preserve seed-group alignment when replacing queued prompts, including edited groups saved and restored later.
- Target the actual running Power Prompter prompt, wait for ComfyUI's cancellation acknowledgment, and retain the job when cancellation fails. Stale clients cannot accidentally skip the next prompt or an unrelated Umbra UI job.
- Handle priority placement while another prompt is still being submitted. Wait boundedly for its exact identity, stop waiting when ownership changes or incoming work is canceled, and release waiting upscale work on failure.
- Reject duplicate request admissions that finish validation after the original request has already completed. This uses the existing short-lived terminal records; it is not permanent request deduplication, and intentional reruns with new IDs remain available.
- Revalidate regrouping after asynchronous pipeline checks. Canceled or completed source groups cannot be resurrected, concurrent destination IDs cannot overwrite each other, and current queue order is respected.

### Gallery And Remote

- Keep the managed Gallery process on loopback and restrict browser admission and cross-origin responses to trusted app origins. Preserve authenticated Remote access through the main server.
- Refresh Gallery lifecycle status after start and stop, and verify actual worker shutdown rather than reporting a stale cached health result. Other system-status sampling remains unchanged.
- Apply consistent resolved-folder authorization to Remote requests sent through the Gallery worker, including combined search roots, folder summaries, and linked folders.
- Authorize all resolved targets before Remote tag changes. Mixed permitted and forbidden selections fail before any tags are changed; ordinary permitted edits and host-local edits remain available.
- Apply the same allowed-folder boundary to Remote image, thumbnail, preview, and metadata reads served directly by the main process, preserving each route's existing path aliases.
- Remove the unused legacy Gallery iframe component and obsolete global queue-interrupt helper. The active React Gallery and separate Gallery process remain in place.

### Validation And Compatibility

- The final combined regression suites passed 161 tests, backend/frontend TypeScript checks, frontend lint, and the production frontend build.
- Isolated actual-app checks covered Gallery loading, original-image delivery, viewer and IMG2IMG handoff on desktop/tablet/phone, desktop JPEG export, and repeated Gallery start/stop. Remote authorization was exercised with synthetic sessions and media, not a live VPN connection.
- A 3,500-prompt browser fixture checked bounded queue rendering, selection, editing, and cancellation feedback. Power Prompter's longer-list browser check covered search focus, undo/redo, reorder/edit identity, and removal. Queue/session events in these fixtures were simulated; no live GPU throughput improvement is claimed.
- Filmstrip checks covered unread badges, persisted acknowledgments, low-frequency discovery, reduced motion, and stopping inactive UI polling when the strip is hidden. Reopening the strip immediately checks activity again.
- Live GPU generation and every external storage configuration were not requalified by this pass. These fixes do not establish that every possible application or filesystem race is resolved.
- Windows BAT and Linux portable ZIPs remain the only release assets. Private audit reports, internal tests, personal media, installed tools, and model weights are excluded.
- Linux managed-tool prerequisites remain `python3-dev`, `build-essential`, `libgl1`, and `libglib2.0-0` or distribution equivalents. Optional AI Toolkit UI setup still requires host Git and Node.js 20 or newer.

### Fixes And Quality-of-Life Recap

- Fixed: edited queue seed alignment, premature or misdirected Skip behavior, and priority interruption during prompt submission.
- Fixed: duplicate late queue admission and regrouping that could recreate canceled or completed work.
- Fixed: stale Gallery lifecycle status and Remote access gaps across worker requests, tag mutations, and direct media reads.
- Improved: acknowledged queue controls, consistent permitted-folder enforcement, and removal of unused legacy code without changing the active Gallery architecture.

## v0.32.21 - Background Gallery And Headless ComfyUI

### TL;DR - Setup After Updating

- Update through Umbra's updater, then restart with `UmbraStudio.bat` on Windows or `./start-umbra.sh` on Linux. Refresh open browser and Remote sessions after restarting. Back up important projects and settings before updating.
- No new models, custom nodes, or ComfyUI update are required. Existing media, models, and settings are retained.
- The ComfyUI workspace now opens a lightweight launch screen. Use **Open UI** when you need the node editor; built-in Umbra pipelines can generate without loading it. Editor-dependent controls explain when the editor needs to be opened.
- Optional automatic ComfyUI startup is off by default. Enable it from the host's ComfyUI launch screen. Unloading the editor leaves the ComfyUI server running; confirm that unsaved editor changes are no longer needed before unloading it.

### Gallery And Filmstrip

- Keep managed output folders and saved roots fresh in the background without requiring a visit to each folder. Bound directory discovery, filesystem checks, and thumbnail work; prioritize visible requests over speculative previews and back off unavailable storage.
- Detect same-name media replacement, metadata-only sidecar changes, and same-count folder changes. Preserve revision information through listings, thumbnails, viewer metadata, and the filmstrip so stale cached media is refreshed.
- Reuse validated disk thumbnails across restarts, reject damaged cache entries, and prevent obsolete decodes or metadata extraction from publishing over newer sources.
- Keep video thumbnail and metadata work asynchronous and bounded. Improve short-clip and portrait extraction and release decoder ownership only when the process has stopped.
- Cancel abandoned listings and searches across the Gallery process and main-server fallback. Retire obsolete background samples and coalesce shared scans without unhandled failure promises.
- Authorize Gallery exports, archives, uploads, copy/move operations, and undo against resolved allowed roots while retaining explicitly configured linked folders. Large tracked transfers return their progress receipt before bounded source validation instead of waiting on serial preflight work.
- Show pulsing new-media counts in filmstrip folder menus for saved generation outputs, including descendants of pinned folders. Opening a folder acknowledges its count; background refresh does not. Reduced-motion preferences are respected, and empty-state discovery uses a slower polling interval.

### ComfyUI Startup And Umbra UI

- Modernize the ComfyUI launch and management screens for desktop, tablet, and phone. The editor is loaded only when explicitly opened or required by a workflow handoff; navigating between workspaces preserves an intentionally opened editor.
- Add optional host-controlled ComfyUI autostart with shared launch ownership, visible failures, and retry support. Existing Remote management permissions remain unchanged.
- Report unavailable pinned output destinations before accepting generation where possible, and retain actionable Issues entries for failures after queue acknowledgment. Choose another output folder to recover; Umbra does not silently substitute a destination.
- Place Continue in IMG2IMG, Add to Batch, and Upscale Now together in the Inpaint action bar. Transfer accepted full-resolution images with their model resources and metadata while retaining the receiving workspace's output destination.
- Show Inpaint sampling inside its workspace with the submitted region and mask, instead of a separate floating preview window. Remove the redundant floating Canvas preview without changing its existing inline renderer.
- Remove routine successful source-import and replacement toasts while preserving failure feedback. Retire Queue Manager's legacy output feed without removing queue history, live preview, Gallery, or the app filmstrip.
- Preserve paused queue controls after a rejected resume, prevent stale video refreshes from replacing newer results, allow optional references after video mode changes, and retain each Extras tool's explicit automatic output choice.

### Data Forge, Remote, And Recovery

- Publish manual and batch captions atomically, preserve unreadable existing captions instead of overwriting them, and retry missing requested captions without downloading a verified image again. Original-source repair lookups now honor cancellation.
- Move uncached corpus suggestion queries to a bounded read-only worker so expensive searches do not block the main server. Ranking and the ingestion cursor are preserved; this isolates work rather than promising faster query computation.
- Preserve equivalent Model Merge blueprints when JSON object fields are reordered, and keep recipe identity when renaming instead of creating a duplicate.
- Close active Remote sockets when their device/session is revoked, logged out, reset, or disabled, while preserving unrelated sessions and host access. Remote dataset URL imports reject local/private targets and redirect pivots, with bounded downloads; intentional host-local imports remain available.
- Detect stale Canvas project saves with server revisions, retain local drafts on conflicts, and offer reload or save-as-copy recovery. Protect unreadable project documents and treat optional post-save cleanup separately from a successful commit.
- Retain model-download recovery receipts and history across restarts, expose interrupted work for retry, and preserve ambiguous or externally changed files. This does not add HTTP range resume.
- Keep updater file-lock retries asynchronous, serialize state writes, and prevent overlapping update/relaunch admission. Journal migration progress and retain replaced destination files for recovery rather than discarding them during interrupted transfers.

### Validation And Compatibility

- Final combined checks passed 320 focused tests, desktop/tablet/phone browser fixtures, an isolated application startup and Gallery smoke test, backend/frontend TypeScript, frontend lint, and the production frontend build. Earlier focused audit checks also cover thumbnail, migration, download-recovery, Canvas, and updater changes.
- Live GPU generation, physical power-loss recovery, and every external storage configuration were not requalified by this pass. Remaining audit work includes full Inpaint cross-writer revision coordination and complete auxiliary-job cancellation/reconciliation; this is not a claim that all issues are resolved.
- Windows BAT and Linux portable ZIPs remain the only release assets. Private audit reports, internal tests, personal media, installed tools, and model weights are excluded.
- Linux managed-tool prerequisites remain `python3-dev`, `build-essential`, `libgl1`, and `libglib2.0-0` or distribution equivalents. Optional AI Toolkit UI setup still requires host Git and Node.js 20 or newer.

### Fixes And Quality-of-Life Recap

- Fixed: stale Gallery/filmstrip content, obsolete thumbnail and metadata results, abandoned scan work, and long transfer-admission waits.
- Fixed: unavailable pinned outputs failing without recovery guidance, Inpaint resource handoff loss, stale video state, and rejected queue resumes leaving misleading controls.
- Fixed: caption overwrite and repair-cancellation paths, duplicate renamed merge recipes, and equivalent blueprint reimports being rejected.
- Fixed: revoked Remote sessions retaining live sockets and several resolved-path and URL-import authorization gaps.
- Improved: lightweight ComfyUI startup, optional autostart, background folder readiness, unread-media badges, inline sampling, project conflict recovery, and durable transfer/download progress.

## v0.32.20 - Verified Reliability And Save Recovery

### TL;DR - Setup After Updating

- Update through Umbra's updater, then restart with `UmbraStudio.bat` on Windows or `./start-umbra.sh` on Linux. Refresh open browser and Remote sessions after restarting.
- No new models, custom nodes, or ComfyUI update are required. Back up important projects and settings before updating. Existing media and models are retained.
- Data Forge concept settings and editor export/watermark settings now display save failures with Retry controls. If another client changed concept settings, reload them before retrying; reloading discards the local unsaved settings only after confirmation.

### Data Forge And Settings

- Preserve caption edits made while an earlier save is outstanding. Late saves and folder loads cannot overwrite another concept's visible state; failed saves keep the local draft available.
- Serialize and coalesce concept-settings saves, reject stale versioned writes, and keep unreadable settings files intact. Captioning waits for settings to save instead of racing a second settings write.
- Keep failed search pages retryable and discard responses for obsolete queries or closed tabs. Track exhausted sources separately so other selected sources can continue loading.
- Keep the download scheduler running across Data Forge tab navigation, with bounded concurrency and stable pause state. Active downloads remain visible when clearing inactive entries.
- Honor protected-media locking in search, download previews, dataset thumbnails, caption editors, and lightboxes. Changing an existing Locked mode or PIN requires the current PIN.
- Hydrate Gallery/Data Forge preferences before merging early edits, and serialize preference writes. Export and watermark settings load before their controls become editable; failed writes retain the latest snapshot and expose Retry.

### Gallery, Projects, And File Reliability

- Preserve the last good Power Prompter receipt when staging or replacement fails.
- Validate Gallery upload paths and duplicate strategies; keep-both uploads use exclusive publication to avoid concurrent overwrite collisions.
- Preserve multilingual PNG export metadata and resolve supported source-path aliases. Requested metadata failures are reported, and export rendering resources are released on failure.
- Wait asynchronously for short shared-database locks and expose database services only after successful initialization.
- Reject invalid Inpaint project identifiers and missing saved assets. Serialize project mutations, validate recovery candidates, retain damaged alternatives, and avoid replacing unsupported newer documents.
- Report a committed Canvas save as successful even when optional thumbnail or unused-asset cleanup fails.
- Reject migrations between overlapping or physically aliased installations. Stage and verify cross-volume copies before replacing destination files.
- Support exclusive-copy publication when model/blueprint destinations do not support hard links. Full interrupted-copy recovery is not included in this release.

### Request And Output Handling

- Bound Canvas auxiliary output downloads while streaming, including incomplete and oversized responses.
- Bound local-server health probes, proxy header waits, idle streams, and buffered text rewrites. Active binary downloads and event streams retain streaming behavior without a short total-duration limit.
- Classify local IPv4/IPv6 literals accurately instead of treating similarly prefixed public hostnames as local addresses.
- Improve pinned video publication collision handling and verification. Extended-video cancellation terminates its owned processing child and avoids starting a fallback after cancellation.

### Validation And Scope

- The development regression run passed 264 focused tests, frontend/backend TypeScript checks, frontend lint, the production frontend build, isolated browser save/retry checks, and a packaged-layout Gallery/backend smoke test.
- This is a bounded reliability pass, not a claim that every audit finding is resolved. Cross-client Canvas save conflicts, complete auxiliary-job cancellation/reconciliation, and durable migration/interrupted-publication recovery remain follow-up work.
- Windows BAT and Linux portable packages remain the only release assets. Private audit reports, test fixtures, personal media, installed tools, and model weights are excluded.
- Linux managed-tool prerequisites remain `python3-dev`, `build-essential`, `libgl1`, and `libglib2.0-0` or distribution equivalents. Optional AI Toolkit UI setup still requires host Git and Node.js 20 or newer.

### Fixes And Quality-of-Life Recap

- Fixed: lost caption edits, stale concept/search responses, and overlapping concept-settings saves.
- Fixed: protected previews leaking through Data Forge views and Locked-mode changes bypassing the existing PIN.
- Fixed: settings failures being silently treated as defaults or successful saves, and downloads stopping when leaving their tab.
- Fixed: several receipt, project-recovery, upload-collision, metadata-export, and short database-lock failure paths.
- Improved: explicit save retries, bounded stalled requests, verified output publication, and safer migration transfers.

## v0.32.19 - Gallery Health Check Hotfix

### TL;DR - Setup After Updating

- Update through Umbra's updater, then restart with `UmbraStudio.bat` on Windows or `./start-umbra.sh` on Linux. Refresh open browser sessions after restarting.
- No new models, custom nodes, or ComfyUI update are needed. Existing media and settings are unchanged.

### Gallery Service Health

- Use the same asset-directory resolution in Umbra and its Gallery process, including portable packages without the optional standalone Gallery assets.
- Stop reporting a working Gallery process as unhealthy or still starting because the two processes chose different fallback paths.
- Keep installation-root and asset-path identity checks intact; a Gallery process from a different installation is still rejected.

### Fixes And Quality-of-Life Recap

- Fixed: incorrect Gallery service health and readiness reporting in portable installations.
- Improved: consistent Gallery asset-path selection across development and packaged layouts.

## v0.32.18 - Regression Recovery And Dataset Download Repair

### TL;DR - Setup After Updating

- Update through Umbra's updater, then restart with `UmbraStudio.bat` on Windows or `./start-umbra.sh` on Linux. Refresh open browser sessions after the restart.
- No new models, custom nodes, or ComfyUI update are required. Back up important projects before updating; existing images, captions, models, and settings are retained.
- In Data Forge > Datasets, open a concept folder and use **Re-download original** on an image, in its sidebar, or in the full-size viewer. Original files must still be available from the source site. Some sources require credentials under Data Forge > Search > Auth.
- Older booru downloads can be recovered through their original hash filenames. Imported or renamed images without saved source information cannot be recovered automatically.

### Gallery And Media Transfer Regressions

- Correct JPEG archive completion for Sharp image streams, including large images. Reject interrupted or invalid image data instead of reporting an empty or incomplete archive as successful.
- Prepare Gallery downloads without navigating away from Umbra. Export errors remain inside the app, with cancellation available while an archive is prepared. Editor ZIP exports use the bundled archive implementation.
- Reuse bounded directory snapshots across listing pages and cancel obsolete folder requests. A synthetic 10,000-file listing improved from approximately 8.5 seconds to 1.5 seconds in the isolated Windows test; actual storage performance varies.
- Transfer original-resolution source pixels instead of optimized thumbnails. Bound metadata retrieval and prevent an older request from replacing the newest transfer.
- Retain Inpaint and Video transfers until the receiving workspace consumes them. Prevent incoming Inpaint controls from changing the previous document and cancelling the source-image replacement.
- Honor the server's host classification for local controls and retain socket identity in file-reveal actions. Remote clients remain subject to the existing access restrictions.

### Data Forge Download Recovery

- Add per-image re-download controls, including for images that cannot be displayed.
- Check source checksums, response completeness, and full image decoding before atomically publishing downloaded images. Existing corrupt files are no longer silently treated as successful downloads.
- Preserve saved and unsaved captions during image recovery. Failed downloads leave the existing image untouched; concurrent downloads cannot race for the same destination.
- Save recovery source information alongside new downloads, retain it when moving between concepts, and refresh unavailable source URLs when the original can be found again.
- Refresh repaired thumbnails and keep concept tiles large enough for their controls.

### Packaging And Compatibility

- Stop seeding the optional censoring reference document into portable installations. Clean-package validation rejects accidental copies in the application root or packaged application directory. Existing user files are not deleted by this change.
- This patch supersedes the withdrawn v0.32.16 and v0.32.17 packages. Those releases remain unpublished.
- Linux managed-tool prerequisites remain `python3-dev`, `build-essential`, `libgl1`, and `libglib2.0-0` or distribution equivalents. Optional AI Toolkit UI setup still requires host Git and Node.js 20 or newer.

### Fixes And Quality-of-Life Recap

- Fixed: Gallery JPEG exports failing with a premature-close error or replacing the application with an error page.
- Fixed: slow repeated folder scans, stale image transfers, and Inpaint keeping the previous source image.
- Fixed: host-only controls being unavailable on the host and incomplete booru downloads being accepted as successful.
- Improved: per-image dataset recovery, caption preservation, export failure feedback, and portable-package content checks.

## v0.32.17 - Studio Reliability And Data Protection

### TL;DR - Setup After Updating

- Update through Umbra's updater, then restart with `UmbraStudio.bat` on Windows or `./start-umbra.sh` on Linux. Refresh open browser and Remote sessions after updating.
- No additional models, custom nodes, or ComfyUI update are required by this release. Existing pipeline and optional censor-detector requirements are unchanged.
- Back up important projects and configuration before updating. Legacy editor databases are retained when migration cannot complete; do not delete them to work around an error.
- Remote reverse proxies must use explicitly trusted forwarding configuration. Untrusted forwarded identity and localhost headers no longer grant host access.

### Storage, Gallery, And Transfers

- Protect configuration, Canvas projects, credentials, and generated outputs from interrupted writes, overlapping saves, and failed publication. Preserve newer files when cleanup encounters an external replacement.
- Serialize contended SQLite writes and related metadata updates. Correct legacy tag/preset migration collisions and retain recoverable source data after migration errors.
- Make Gallery copy, move, Trash, restore, and Undo reporting reflect confirmed per-file outcomes. Preserve partial successes, report unresolved items, and retain useful cleanup warnings.
- Improve transfer reconnection and cancellation ownership. Reject malformed acknowledgments instead of treating incomplete operations as successful.
- Stream archive inputs rather than retaining all converted images in memory. Handle archive input/output failures without crashing the application or deleting the previous archive.
- Correct media byte-range, cache validation, and conditional preview responses.

### Generation, Extras, And Data Forge

- Validate ComfyUI queue/history responses, bound polling failures, and protect active Inpaint jobs from age-based pruning.
- Correct queue reorder/removal validation and avoid quadratic membership scans in large Power Prompter reorder operations.
- Preserve uncertain upscale submissions and staged inputs for recovery; protect accepted inputs from competing cleanup. Improve terminal-state reporting and queue-release warnings.
- Render watermark, GIF, and direct censor outputs privately before exclusively publishing sequence filenames. Failed renders no longer remove an unrelated destination file.
- Improve Censor Review export ownership, orientation handling, and failure cleanup without changing detector models or confidence defaults.
- Make corpus ingest and cursor updates transactional, improve failed pause/error reporting, and close database statements reliably. Do not reset an existing corpus to install this update.
- Correct model-merge startup/cancellation and completion-state races.

### Model Manager, Setup, And Remote

- Bound model-media downloads, validate redirects and content types, restrict credential forwarding, share duplicate requests, and limit concurrent cache operations.
- Harden model and filesystem worker lifecycle handling against spawn errors, broken pipes, and late events from retired workers.
- Add stalled-download handling and protect completed files from failed download cleanup or destination collisions.
- Preserve credential edits during loading/saving, reject malformed save acknowledgments, synchronize credential status between consumers, and allow failed credential loading to be retried.
- Strengthen Remote peer/identity checks, cookie handling, rate-limit attribution, and settings validation.
- Harden setup admission/cancellation, updater file ownership, and release archive validation. Packages continue to exclude private development files, user data, and installed tools.

### Validation And Compatibility

- Development validation: 1,166 passing regression tests across 106 files, frontend/backend TypeScript checks, frontend lint/build, and the 51-workflow pipeline audit.
- Tests include synthetic filesystem/SQLite failures, request races, and owned test media. This is not a claim of exhaustive GPU, cloud-storage, power-loss, or every-device validation; backups and manual censor review remain important.
- Linux managed-tool prerequisites remain `python3-dev`, `build-essential`, `libgl1`, and `libglib2.0-0` or distribution equivalents. Optional AI Toolkit UI setup still requires host Git and Node.js 20 or newer.

### Fixes And Quality-of-Life Recap

- Fixed: stale saves, incomplete acknowledgments, migration collisions, and cleanup that could remove newer files.
- Fixed: queue polling/reorder failures, archive stream errors, credential edit loss, and premature job completion reporting.
- Improved: Gallery transfer/restore feedback, Model Manager media retrieval, and Extras output publication.
- Improved: Remote access boundaries, resumable corpus persistence, setup/updater reliability, and package privacy checks.

## v0.32.16 - Gallery, Extras, And Generation Reliability

### TL;DR - Setup After Updating

- Update Umbra Studio, restart with `UmbraStudio.bat` on Windows or `./start-umbra.sh` on Linux, and refresh any open remote browser sessions.
- No new model downloads, custom nodes, or ComfyUI updates are required for these fixes. Existing optional censor-detector requirements remain unchanged; see `CENSORING.md`.
- Extras now removes successfully processed inputs from staged batches while retaining failures for retry. Successful Image Censor exports are also removed from the review project; keep original sources and exported files as your archive.

### Gallery And Model Manager

- Added folder Copy, Cut, Paste, Open in File Explorer, and Undo Last Move actions, with cancellation support for gallery transfers.
- Refresh visible expanded folder branches without repeatedly collapsing the tree or requiring a root-folder visit. Improved progressive loading, selection preservation, transfer reporting, and recovery from gallery-service errors.
- Hardened model downloads against destination collisions, incomplete writes, cancellation races, and credentials being forwarded to unrelated download hosts. Thumbnail retrieval is bounded and does not prevent saving model metadata.
- Reduced repeated directory scans and bounded model-index I/O. Improved stale-response handling and reporting of partial model transfers.

### Censor Review And Extras

- Added independent low-confidence review flags and a Needs attention filter. Weak candidates can be flagged without being censored; detector scores are not calibrated accuracy, and missed regions still require human review.
- Added side-by-side Before/After review, configurable mask color, uncensored approval, batch removal, and persistent review preset selection.
- Stabilized preview rendering layout and kept visited Extras tools mounted so tab changes preserve active jobs and controls. Image and video watermark state remains independent.
- Retain failed upscale inputs for retry, correlate completed items to their original batch entries, and recover polling after temporary errors. Missing ComfyUI jobs no longer hold the upscale queue indefinitely.

### Generation Workflow Reliability

- Fixed image handoffs between generation, editing, and Extras tools, including source identity and output settings. Video requeue preserves its pinned destination.
- Protect Canvas and Inpaint work from failed saves, overlapping source changes, and late responses. Existing-project fallback is limited to a confirmed missing project.
- Prevent a late generation acknowledgement from advancing a newly edited seed or generation context. Corrected recovered Inpaint settings synchronization and preservation of zero-valued Canvas settings.
- Tie live-preview privacy to the submitted job rather than later prompt edits. Smooth live preview is now the default.
- Corrected file-import handling and success/failure counts in image analysis tools.

### Fixes And Quality-of-Life Recap

- Fixed: source handoff races, unsaved editor transitions, stale seed updates, and missing-job polling stalls.
- Fixed: partial-transfer reporting, download collisions, and inconsistent Extras batch cleanup.
- Improved: gallery folder navigation, transfer controls, model indexing, and censor review at scale.
- Improved: preview stability, privacy handling, and continuity when switching between tools.

## v0.32.15

### TL;DR - Setup After Updating

Update and restart Umbra Studio, then refresh browser and remote tabs.
Launch with `UmbraStudio.bat` on Windows or `./start-umbra.sh` on Linux.
No additional models, ComfyUI update, Umbra Nodes update or migration is required
for this hotfix. Existing model and pipeline requirements still apply.

### Canvas Native Pipeline Hotfix

- Blank Canvas generation now binds the uploaded source image and mask when
  using a native edit workflow, instead of submitting template filenames.
  This fixes Krea 2 validation failures and the same path in other native edit
  pipelines, while retaining Canvas output routing and mask preservation.
- Canvas disables color matching for native edit pipelines and submits it as
  zero, preventing inherited settings from blocking generation. Switching back
  to a supported pipeline restores the user's saved color-match value.
- This scoped hotfix does not change model weights, sampling defaults or
  existing image-backed inpaint behavior. Windows and Linux packages exclude
  private images, runtime data and internal tests.

### Fixes And Quality-of-Life Recap

- Fixed: Krea 2 blank Canvas jobs no longer submit placeholder source/mask files.
- Fixed: Unsupported inherited color matching no longer blocks native Canvas jobs.
- Improved: Color-match controls reflect native pipeline support without losing preferences.

## v0.32.14

### TL;DR - Setup After Updating

Update and restart Umbra Studio, then refresh browser and remote tabs.
Launch with `UmbraStudio.bat` on Windows or `./start-umbra.sh` on Linux.
In **Umbra UI > Extras > Image Censor**, click **Approve uncensored** to
approve the untouched original and advance to the next unapproved image.
Use **Export approved** to export it alongside your approved censored images.
No additional models, ComfyUI update, Umbra Nodes update or migration is required.

### Uncensored Approval

- Approve images that need no censorship without running detection or rendering
  a preview first, including when automatic detection is unavailable or failed.
- Explicit uncensored approval clears manual masks and disables detected regions
  for that image. The original import is preserved byte-for-byte, including its
  format and dimensions; resize and conversion settings are bypassed for this action.
- Keep uncensored exports tagged as uncensored in Gallery and preserve the
  source's protected-media classification. Approval does not mark media as SFW.
- Name exports with `-uncensored` or `-censored` according to their actual result.
  Existing exports and original files are not renamed or overwritten.
- Later edits still invalidate approval and require a fresh preview before
  ordinary approval. Revision checks and duplicate-safe export handling remain.
- Windows and Linux packages exclude private review data, images and prototypes.
  Linux managed-tool prerequisites remain `python3-dev`, `build-essential`,
  `libgl1` and `libglib2.0-0`, or distribution equivalents. Optional AI Toolkit
  still requires host Git and Node.js 20 or newer.

### Fixes And Quality-of-Life Recap

- Fixed: Uncensored exports no longer receive misleading censored filenames.
- Improved: One-click approval of untouched originals, without detector setup.
- Improved: Approval advances to the next unapproved image, wrapping when needed.

## v0.32.13

### TL;DR - Setup After Updating

Update and restart Umbra Studio, then refresh browser and remote tabs.
Launch with `UmbraStudio.bat` on Windows or `./start-umbra.sh` on Linux.
Open **Umbra UI > Extras > Image Censor** to create or reopen a review project.
Build previews, review each image, then export only the images you approve.
Nothing is automatically approved or exported. Existing images and exports
are not modified or automatically converted into projects.

No additional models, ComfyUI update or Umbra Nodes update is required for
an already configured v0.32.11/12 censor installation. Fully manual masking
does not require detector models. New automatic-censor users should follow
`CENSORING.md`: the separately obtained male specialist is about 125 MB, and
the existing outline models download about 41 MB on first use. Existing
third-party model and helper license requirements remain unchanged.

Review projects store private source copies, edit state and previews under
`User/UmbraUI/CensorReviews/`. Allow disk space for the originals plus working
previews and masks; include this folder when backing up your projects.
Save edits successfully before closing the app.

### Image Censor Review Workspace

- Replace the immediate-output batch screen with a resumable review workflow:
  Pending, Needs review and Approved states, filters and a thumbnail filmstrip.
- Compare original and censored previews with a before/after slider and shared
  pan/zoom. Moving the slider toward After reveals more of the censored result.
- Adjust the current image's cutoff, selected anatomy targets, padding, mosaic
  strength, overlay image and export settings. Rerun just that image when needed.
- Inspect detected-region confidence scores, locate regions and independently
  enable or disable them. Keep the existing paired-contour censor algorithm.
- Draw, move, resize, disable and delete manual rectangles. Paint or erase the
  censor mask, undo/redo edits, combine manual corrections with detection, or
  disable detection for entirely manual processing.
- Remove unwanted censorship from the editable mask without altering the source.
  Render changes before approval; later edits invalidate previous approval.
- Export approved images to the existing source-derived Censored folder, a
  selected output folder or a pinned Gallery destination. Preserve censored
  and uncensored Gallery tags and the source's protected-media classification.
- Retain completed work when stopping a batch after its current image. Reopen
  projects after restarting and continue processing unfinished previews.

### Reliability And Scale

- Preserve immutable source snapshots and use atomic state writes, revision
  checks and per-image operation locks. Detection and rendering are bounded
  rather than running every image concurrently.
- Retry interrupted Gallery registration against the existing export receipt
  instead of creating duplicate output files. Never overwrite originals.
- Virtualize thumbnail lists and avoid repeatedly checking every earlier item
  during import. A 500-image synthetic import benchmark improved from about
  67 seconds to 10 seconds on the same development machine; real workloads vary.
- Keep settings accessible in a narrow-screen drawer, remove tablet clipping
  caused by the old Extras width constraint, and use compact phone controls.
- Keep locked originals and previews out of rendered image elements while
  permitting safe media to remain visible.

### Compatibility And Packaging

- The 50% default cutoff, zero additional padding and 24-pixel mosaic remain
  unchanged. Detection confidence is not an accuracy guarantee. No detections
  means uncensored output, not proof that an image is safe to publish.
- Still-image imports support up to 64 megapixels and 16,384 pixels per side;
  local imports allow 256 MB and browser uploads allow 120 MB.
- Windows and Linux packages exclude private review projects, test images,
  detector weights, development tests and personal runtime data.
- Linux managed-tool prerequisites remain `python3-dev`, `build-essential`,
  `libgl1` and `libglib2.0-0`, or distribution equivalents. Optional AI Toolkit
  still requires host Git and Node.js 20 or newer.

### Fixes And Quality-of-Life Recap

- Fixed: Before/after slider direction now agrees with its labels.
- Fixed: Tablet review controls no longer extend past the workspace edge.
- Improved: Review and correct individual detections or paint masks manually.
- Improved: Explicit approval gates, resumable projects and duplicate-safe exports.
- Improved: Faster large-batch imports, virtual thumbnails and clearer progress.

## v0.32.12

### TL;DR - Setup After Updating

Update and restart Umbra Studio, then refresh browser and remote tabs.
Windows uses `UmbraStudio.bat`; Linux uses `./start-umbra.sh`.
In Extras > Image Censor, use **Censor Cutoff** to choose the minimum
confidence for automatic censorship. For example, 65% excludes detections
below 65%; higher values can also miss real anatomy. Manual regions are
unaffected. The existing 50% default and saved preset values are unchanged.
No additional models, ComfyUI update or Umbra Nodes update are needed when
upgrading from a configured v0.32.11 installation. New users should follow
`CENSORING.md` for the existing paired-detector setup and model license terms.

### Censor Cutoff Control

- Rename Detection Confidence to Censor Cutoff, keeping the selected percentage
  visible and explaining the threshold through its tooltip.
- Expose the backend's full supported 5-95% range in 1% increments, so valid
  saved settings outside the former 10-90% slider range remain adjustable.
- Add an explicit accessible slider name and minimum-confidence value text.
- Preserve the paired-contour algorithm, manual regions, output tagging,
  percentage padding and three-pixel automatic mask edge.
- Verify the 65% sample excludes the lower-confidence false-positive region
  while preserving the upper censor mask and leaving the source unchanged.
  This sample result is not a universal accuracy guarantee.

### Fixes And Quality-of-Life Recap

- Improved: Clearer cutoff naming, visible percentage and accessible value text.
- Fixed: The slider range no longer excludes supported 5-9% and 91-95% presets.
- Improved: Windows and Linux packages include the same control polish without
  private sample images, model weights or test artifacts.

## v0.32.11

### TL;DR - Setup After Updating

Update and restart Umbra Studio, then refresh browser and remote tabs. Launch
with `UmbraStudio.bat` on Windows or `./start-umbra.sh` on Linux.
**Automatic male-anatomy censoring now requires a separate specialist model**:
obtain the author's unmodified v2.0 file (about 125 MB) and place it in
`User/Models/Detectors/anatomy-v2/`. See the included `CENSORING.md` for the
official model link, exact filename/hash, Windows/Linux helper setup and
third-party license notices. These weights and Ultralytics are not bundled or
relicensed by this package. Review their terms before installation or use.
The existing outline models download on first use (about 41 MB); processing
stays local. ComfyUI need not be running, but male detection uses its managed
Python environment. No Umbra Nodes update is required.

### Paired Contour Censoring

- Make the reviewed `paired-contour-supplement-edge-3px` method the automatic
  censor path: specialist male masks, existing female detection with outline
  refinement, and usable supplemental male contours from the existing detector.
- Union automatic masks before rendering and expand their edges by three
  source-image pixels. Use one averaged mosaic grid to avoid inconsistent
  overlapping patches and preserve unmasked clothing/background pixels.
- Default to 50% detection confidence and 0% additional percentage padding.
  The confidence control applies to both detectors. Keep saved preset values,
  adjustable mosaic strength, overlay censorship, and auto plus manual regions.
- Retain female rectangular fallback when its outline is uncertain; exclude
  uncertain male supplemental boxes and show a review warning. Missing or
  mismatched specialist models produce a setup error, never an unannounced
  downgrade to the old male detector.
- Remove nipple targeting. Keep independent male/female selections. No-region
  outputs pass through and are tagged `uncensored`; applied masks are tagged
  `censored`. Neither tag certifies complete coverage or publication compliance.
- Verify production outputs against all seven approved review samples: exact
  decoded-pixel matches, unchanged originals, and unchanged clothed controls.
  This is a focused regression set, not a guarantee for every image.

### Compatibility And Packaging

Both portable ZIPs use the same patch version and include censor setup guidance.
Private review images, model weights, test artifacts, presets and runtime data
are excluded. Existing Linux system prerequisites remain unchanged.

### Fixes And Quality-of-Life Recap

- Fixed: Missed anatomy outlines and clipped mask edges in the reviewed samples.
- Fixed: Overlapping mosaic regions and unrelated colors causing uneven patches.
- Improved: Consistent confidence settings, independent targets and review warnings.
- Improved: Clear separate-model setup instead of silently using weaker detection.

## v0.32.10

### TL;DR - Setup After Updating

Update and restart Umbra Studio, then refresh open browser and remote tabs.
Windows uses `UmbraStudio.bat`; Linux uses `./start-umbra.sh`. Reopen the affected
Gallery folder after updating. No new models, ComfyUI update, Umbra Nodes
update, or gallery database rebuild is required.

### Gallery Pagination Hotfix

- Fix the Gallery stopping at 72 images when the standalone Gallery service
  returns a paginated listing. The shared client now follows continuation
  cursors until the complete folder listing is available.
- Apply the same handling to folder previews so expansion includes files
  beyond the first page. Preserve explicit page requests and the main
  backend's existing complete-list responses.
- Preserve listing parameters and deduplicate overlapping pages. Stop
  cancelled requests, reject invalid or repeated cursors, and surface later
  page errors instead of caching an incomplete listing as complete.
- Verify the real Gallery service and browser with a 600-image fixture,
  including scrolling to later images and expanding folder previews.

### Compatibility And Packaging

Windows BAT and Linux portable ZIPs use the same patch version. Personal
media, models, presets, and settings are not included in either package.
Existing Linux managed-tool prerequisites remain `python3-dev`,
`build-essential`, `libgl1`, and `libglib2.0-0` (or distribution equivalents).
Optional AI Toolkit still requires host Git and Node.js 20 or newer.

### Fixes And Quality-of-Life Recap

- Fixed: Gallery could stop loading after its first 72 images.
- Fixed: Folder-preview expansion could only reveal the first loaded page.
- Improved: Failed or cancelled pagination cannot silently become a cached
  complete folder listing.

## v0.32.9

### TL;DR - Setup After Updating

Update and restart Umbra Studio, then refresh open browser and remote tabs.
Windows uses `UmbraStudio.bat`; Linux uses `./start-umbra.sh`. This Canvas UI
hotfix requires no new models, ComfyUI update, or Umbra Nodes update.

### Canvas Toolbar And Tag Catalog Hotfix

- Move Canvas editing tools from the left rail into a wrapping toolbar above
  the canvas, matching Inpaint's tool placement. Preserve tool actions,
  shortcuts, enabled states, and the bottom generation action bar.
- Place Canvas's Tag Catalog entry at the bottom of Prompt & Inpaint as a
  compact, full-width horizontal button. Remove the separate catalog gutter
  and prevent the floating tab from covering editing tools. Catalog placement
  in other workspaces remains unchanged.
- Adjust normal and collapsed-sidebar grids for the removed tool rail, and
  keep the catalog reachable inside the tablet Prompt & Inpaint panel.

### Compatibility And Packaging

Windows BAT and Linux portable ZIPs use the same patch version. Personal
models, presets, media, and settings are not included or migrated by this
hotfix. Existing Linux managed-tool prerequisites remain `python3-dev`,
`build-essential`, `libgl1`, and `libglib2.0-0` (or distribution equivalents).
Optional AI Toolkit still requires host Git and Node.js 20 or newer.

### Fixes And Quality-of-Life Recap

- Fixed: Canvas's Tag Catalog tab could cover controls in the old tool rail.
- Improved: Canvas and Inpaint place editing tools above the image area.
- Improved: Canvas's catalog button is horizontal and integrated into Prompt
  & Inpaint, without a dedicated empty strip.
- Improved: Desktop and tablet layouts retain accessible generation controls.

## v0.32.8

### TL;DR - Setup After Updating

Update and restart Umbra Studio, then refresh open browser and remote tabs.
Windows uses `UmbraStudio.bat`; Linux uses `./start-umbra.sh`. This patch
requires no new models, ComfyUI update, or Umbra Nodes update. Existing
pipeline, upscaler, and automatic-censor dependencies still apply.

Pin a destination in Gallery, then choose it from the task's **Pinned folder**
selector. Selected pins now receive task-specific subfolders. In particular,
TXT2IMG pinned output uses `txt2img/<date>` instead of placing images directly
in the pin. Existing files are not moved. Default output and replace-source
options retain their existing behavior; Power Prompter retains its date,
set, and style layout. Unavailable pins report an error instead of silently
sending new output elsewhere.

### Consistent Output Destinations And Action Bars

- Share Gallery-pinned output selection across TXT2IMG, IMG2IMG, Inpaint,
  Canvas, Video, Upscale, Image Censor, Image Watermark, Video Watermark,
  and Video to GIF. Remote clients can select approved Gallery pins without
  needing a host operating-system folder dialog.
- Keep outputs separated under the chosen pin by task: `txt2img`, `img2img`,
  `inpainting`, `canvas`, `Video`, `Upscaled`, `Censored`, `Watermarked`, or
  `GIF`. Image-generation and video destinations include their date folders.
- Remember task-specific selections between sessions. Choosing a destination
  for one task does not replace another task's choice.
- Put Generate beside the pinned-folder selector in the IMG2IMG bottom bar.
  Add persistent bottom action bars to Inpaint and Canvas rather than hiding
  generation controls at the bottom of scrolling settings panels.
- Keep relevant result actions alongside generation controls and remove the
  redundant Open Power Prompter shortcut from image generation controls.
- Keep the phone Inpaint Layers control above the footer, including when
  footer controls wrap onto multiple rows.
- Publish completed video copies into the selected pin while preserving
  ComfyUI's original files for history and continuation. This intentionally
  uses additional disk space for the published copy.

### Reusable LoRA Stack Presets

- Save and reload named LoRA stacks from a dedicated preset modal, with an
  optional uploaded thumbnail, rename, and delete controls.
- Retain individual enabled states and model/CLIP strengths. Presets are
  available across pipelines; model compatibility requirements still apply.
- Use revision-checked, atomic preset writes to prevent concurrent edits
  from silently overwriting each other.
- Give desktop generation sidebars more room when the application sidebar
  is collapsed, and improve LoRA syntax and prompt-toolbar layout.

### Queue Controls And Live Inpaint Previews

- Allow supported Umbra UI jobs to be skipped or removed from Queue Manager,
  using their owning generation service rather than editing Power Prompter
  queues as a substitute. Controls reflect job state and cancellation support.
- Show the unfinished queue count on the Queue Manager button.
- Display live sampling previews in both Inpaint and Canvas while retaining
  their editing workspace. Preview visibility follows media privacy settings.

### Unified Alerts And Safer Tag Insertion

- Replace scattered sound controls with shared alert settings: a master
  switch, volume, tone style, sound preview, and separate submission,
  completion, and failure events.
- Coalesce repeated events and coordinate sound playback between tabs.
  Previously loaded queue history does not replay as fresh notifications.
- Remove routine generation-submission toasts and keep errors visible even
  when routine notifications are muted. Notification history remains available.
- Catalog insertion preserves existing prompt text. Insert at the remembered
  cursor, after a selected range without deleting it, or append when no valid
  cursor is available. Add comma separation without consuming existing text.

### Validation And Packaging

- Checked frontend TypeScript, lint, production builds, output-routing and
  request contracts, preset persistence, queue actions, alert behavior,
  non-destructive insertion, and responsive control layouts.
- Output-routing checks include approved remote pins, unavailable pins,
  per-task folders, video-copy retries, and unchanged Power Prompter layouts.
  These checks do not claim a new full-model generation benchmark.
- Windows and Linux releases exclude private prompts, wildcards, datasets,
  model weights, runtime state, and internal test fixtures.
- Linux managed tools still require `python3-dev`, `build-essential`, `libgl1`,
  and `libglib2.0-0`, or distribution equivalents. Optional AI Toolkit setup
  still requires host Git and Node.js 20 or newer.

### Fixes And Quality-of-Life Recap

- Fixed: Missing Generate in the IMG2IMG bottom action bar.
- Fixed: Inpaint and Canvas generation controls hidden in scrolling panels.
- Fixed: Inconsistent pinned output destinations across generation and Extras.
- Fixed: Tag Catalog insertion replacing text that users already entered.
- Fixed: Duplicate or stale alert playback and inconsistent notification controls.
- Improved: Reusable LoRA stacks with thumbnails and safe preset persistence.
- Improved: Queue Manager job actions, queue counts, and inpaint live previews.
- Improved: Desktop spacing and unobstructed phone/tablet generation controls.

## v0.32.7

### TL;DR - Setup After Updating

Update and restart Umbra Studio, then refresh open browser and remote tabs.
Windows uses UmbraStudio.bat; Linux uses ./start-umbra.sh. This patch requires
no new models, ComfyUI update, or Umbra Nodes update. Existing hires-fix and
detailer model/node requirements still apply when those stages are enabled.

Inpaint now exposes Hires Fix and Detailer Pipeline controls for supported
pipelines. Review these controls after importing an image, and disable any
extra passes you do not want before choosing Generate Inpaint.

### Editable Inpaint Post-Processing

- Show imported hires-fix settings in Inpaint, including the on/off switch,
  upscaler, resize mode, scale or dimensions, steps, denoise, CFG, sampler,
  and scheduler where supported by the selected pipeline.
- Expose the existing ordered Detailer Pipeline controls so imported stages
  can be enabled, disabled, adjusted, added, reordered, or removed. Detector
  and SAM model choices use the shared model catalog.
- Use current detailer and hires-fix values when submitting an inpaint job.
  Detailer changes no longer depend on another generation setting changing
  before the submission callback sees the updated stage list.
- Filter unsupported optional stages from frontend submissions and enforce
  the selected pipeline's optional-stage policy again at the backend boundary.
- Retain the final masked composite after optional hires-fix and detailer
  passes. The existing inpaint mask-preservation behavior is unchanged.

### Steadier Live Previews

- Decode incoming image previews into a reusable canvas while keeping the
  last successfully rendered frame visible until the next frame is ready.
- Keep at most one image decode in flight and retain only the latest pending
  frame, avoiding a growing backlog when preview updates arrive quickly.
- Add a pixel/smooth rendering toggle to Queue Manager's main live preview.
  Pixel rendering is the default; video previews retain their existing path.
- Reset previews when the generation changes and release canvas resources
  when the preview unmounts or becomes protected. Locked and blurred media
  continue to follow Umbra's existing privacy controls.
- This changes how Umbra displays received previews, not ComfyUI's preview
  decoder, source resolution, sampling, or final image quality.

### Validation And Packaging

- Inpaint regression checks cover imported settings, edited values, disabled
  stages, stage removal, supported capabilities, and final mask preservation.
  Browser checks inspect actual multipart submissions without generating images.
- Verified control reachability on desktop, tablet, and phone layouts, along
  with frontend TypeScript, lint, and production-build checks.
- Preview checks cover delayed and invalid frames, burst coalescing, job
  changes, privacy transitions, resource cleanup, and responsive layouts.
  One isolated development generation also verified live preview progression;
  this is not a claim of faster model inference or a full pipeline benchmark.
- Windows and Linux packages exclude private prompts, wildcards, datasets,
  model weights, runtime state, and internal test fixtures.
- Linux managed tools still require python3-dev, build-essential, libgl1,
  and libglib2.0-0, or distribution equivalents. Optional AI Toolkit setup
  still requires host Git and Node.js 20 or newer.

### Fixes And Quality-of-Life Recap

- Fixed: Imported detailers running in Inpaint without visible editing controls.
- Fixed: Stale detailer settings reaching subsequent inpaint submissions.
- Fixed: Unsupported optional stages leaking into inpaint requests.
- Improved: Hires Fix and Detailer Pipeline settings are directly accessible in Inpaint.
- Improved: Live image previews retain the last good frame while decoding updates.
- Improved: Queue Manager offers pixel and smooth live-preview rendering.

## v0.32.6

### TL;DR - Setup After Updating

Update and restart Umbra Studio, then refresh open browser and remote tabs.
Windows uses UmbraStudio.bat; Linux uses ./start-umbra.sh. No new models,
ComfyUI update, or Umbra Nodes update is required for this release.

Queue Manager now opens from the top bar beside Skip. To keep a Power Prompter
queue for later, pause it, wait for the current image to finish, and use Saved
Queues. Loading saved work requires an idle queue and leaves the restored work
paused until you choose Resume. Save unfinished work before shutting down;
this is an explicit save/load feature, not automatic crash recovery.

### Readable Queue Prompts

- Compact prompt previews wrap and scroll instead of cutting off the text.
  Expanded card/variant previews have a larger scroll area, and long LoRA and
  trained-token badges wrap without hiding the end of the token.
- Prompt fields support mouse-wheel, touch, and keyboard scrolling. Normal
  queue status updates preserve the current inner scroll position.
- Read-only Umbra UI job details also scroll. Reading or expanding a prompt
  does not alter its generation settings, queue order, or execution.

### Standalone Queue Manager And Saved Queues

- Open Queue Manager directly from the Umbra UI top bar, without navigating
  through Power Prompter's editor tabs. Existing queue controls and read-only
  Umbra UI job visibility remain available.
- Save only the remaining pending Power Prompter work after pausing and
  allowing its active generation to finish. TXT2IMG, IMG2IMG, Inpaint, Canvas,
  Video, and Extras jobs are not included in these saved queues.
- Preserve resolved prompts, seeds, LoRA strengths, pipeline selections, sets,
  styles, output destinations, and editor metadata when restoring work.
  Restoring does not reroll wildcards or repeat already completed images.
- Validate saved pipelines before restoring, reject restore attempts while
  other work is active, and leave loaded work paused for deliberate resumption.

### Queue History Performance And Reliability

- Keep large immutable prompt/settings snapshots separate from small progress
  summaries. Normal completions no longer rewrite the full queue history.
- Backend-owned history continues updating without a connected editor and
  prevents reconnecting clients from overwriting newer progress.
- Serialize history changes and use atomic replacement so concurrent updates,
  deletion, and failed writes cannot leave partially written history files.
  Older history files remain readable and migrate when used.

### Pinned Power Prompter Outputs And Preview Privacy

- Choose a Gallery pinned folder in Power Prompter's generation controls,
  above the LoRA section. Outputs retain Power Prompter's date, set, and style
  subfolder structure beneath that destination.
- The default output location remains unchanged when no pinned folder is
  selected. Missing pins and unsupported output nodes report an error rather
  than silently redirecting files to another directory.
- Locked thumbnail mode now covers protected live previews in the sidebar
  and generation tooltips. Identified safe previews remain visible; unknown
  live frames stay protected until their prompt context can be established.

### Validation And Packaging

- Regression checks cover atomic history updates, legacy history, concurrent
  writes, failed replacement, 3,500- and 10,000-prompt fixtures, paused restore,
  pipeline validation, pinned output layouts, and live-preview privacy.
- Long-prompt scrolling was verified in compact and expanded views, in small
  and virtualized queues, at desktop, tablet, and phone sizes. Tests include
  wheel, keyboard, touch, long-token wrapping, and queue-refresh stability.
- A prior isolated development generation run exercised a large queued workload;
  it did not render every image in the queue. Synthetic fixture counts are not
  claims of thousands of completed image generations or guaranteed throughput.
- Windows and Linux packages exclude private datasets, prompt libraries,
  wildcards, model weights, runtime state, and internal test fixtures.
- Linux managed tools still require python3-dev, build-essential, libgl1, and
  libglib2.0-0, or distribution equivalents. Optional AI Toolkit setup still
  requires host Git and Node.js 20 or newer.

### Fixes And Quality-of-Life Recap

- Fixed: Compact and expanded queue previews hiding the rest of long prompts.
- Fixed: Long LoRA and trained-token badges clipping their contents.
- Fixed: Protected live previews appearing in the sidebar while Locked mode is on.
- Improved: Atomic, backend-owned history avoids repeated large snapshot writes.
- Improved: Queue Manager is directly accessible from the Umbra UI top bar.
- Improved: Paused Power Prompter queues can be saved and deliberately resumed later.
- Improved: Pinned output destinations preserve Power Prompter's set/style folders.

## v0.32.5

### TL;DR - Setup After Updating

Update and restart Umbra Studio, then refresh open browser and remote tabs to
enable compact queue updates. Windows uses UmbraStudio.bat; Linux uses
./start-umbra.sh. No ComfyUI or Umbra Nodes update, model download, or migration
is required. Check Queue Manager before retrying a previous submission to avoid
duplicates. This patch follows the large-upload transport fix in v0.32.4.

### Large Queue Start Performance

- Reuse the ComfyUI resource catalog and workflow graph validation within each
  queue submission instead of rebuilding them for every image. Every prompt's
  resource selections are still validated, including different models and
  optional upscale resources.
- Yield between validation batches so large submissions allow other backend
  work to run during preflight.
- Send repeated generation settings once per queue status snapshot, with
  separate per-prompt seeds and setting references. Updated clients normalize
  shared settings once instead of repeating that work for every prompt.
- Negotiate compact snapshots with updated clients; older clients retain the
  original snapshot format. Queue ordering, prompts, seeds, LoRA strengths,
  wildcard Hold behavior, and generation execution are unchanged.

### Validation And Packaging

- Synthetic 3,500- and 10,000-prompt snapshot tests preserved settings, seeds,
  edits, and progress. The 3,500-prompt fixture fell from about 25 MB to 437 KB
  per snapshot, a 98.3% reduction for that repeated-settings fixture.
- Production preflight tests confirmed one catalog build and one graph check
  for 3,500 inputs while checking all 3,500 resource selections and rejecting
  a missing model in the final prompt. Socket tests cover legacy compatibility.
- Upload regression tests, frontend TypeScript, lint, and builds passed. These
  are isolated tests, not a live 3,500-image generation run or verification of
  every user's Start latency.
- Windows and Linux packages exclude private datasets, wildcard libraries,
  runtime data, and internal test fixtures.

### Fixes And Quality-of-Life Recap

- Improved: Large-queue Start preflight avoids redundant catalog and graph work.
- Improved: Compact queue updates reduce transfer size and repeated processing.
- Improved: Updated and older clients negotiate compatible status formats.

## v0.32.4

### TL;DR - Setup After Updating

Update Umbra Studio normally, restart the app, and refresh any open browser or
remote tabs so the frontend and backend both use the new queue transport.
Windows uses UmbraStudio.bat; Linux uses ./start-umbra.sh. No ComfyUI update,
Umbra Nodes update, model download, or dataset migration is required.

If a previous large submission disconnected, check Queue Manager before retrying
to avoid submitting work that was already accepted. Existing cards, wildcard
Hold selections, LoRA strengths, and generation settings are preserved.

### Large Power Prompter Queue Hotfix

- Fixed large queue submissions exceeding the runtime's default 16 MiB
  WebSocket message limit. The threshold depended on prompt and settings size,
  not a fixed number of images.
- Individual and Queue All submissions now upload bounded chunks with
  backpressure handling and event-loop yields. Concurrent uploads on one socket
  are serialized while ordinary control messages remain independent.
- The backend validates and reassembles a complete request before passing it to
  the existing queue handler. No partial upload starts generation; prompt order,
  per-image settings, seeds, and queue behavior remain unchanged.
- Added interrupted-upload cleanup, ordered-chunk validation, a 60-second upload
  timeout, and an explicit 128 MiB request-size guard. Oversized requests report
  an error instead of silently disconnecting; submit fewer sets at a time if
  that guard is reached.
- WebSocket diagnostic logs now include the close code, reason, and clean-close
  status to make remaining connection problems easier to investigate.

### Validation

- Reproduced the previous disconnect with an 18 MiB single message.
- Passed real local WebSocket transport tests at 1,000, 1,100, 3,500, and 10,000
  synthetic prompts, including a roughly 73 MB request, with exact payload
  preservation and responsive ping traffic.
- Passed Unicode-boundary, concurrent-upload, malformed/incomplete-upload,
  cancellation, timeout, and disconnect-cleanup checks.
- Frontend TypeScript, ESLint, frontend build, and backend bundle checks passed.
  These checks validate transport, not 10,000 live image generations.
- Private prompt libraries, datasets, tests, and personal runtime files are not
  included in the release.

### Fixes And Quality-of-Life Recap

- **Fixed:** Large Power Prompter queue submissions disconnecting the WebSocket.
- **Improved:** Bounded uploads keep control traffic responsive while submitting.
- **Improved:** Interrupted or oversized uploads produce actionable errors.

## v0.32.3

### TL;DR - Setup After Updating

Update Umbra Studio normally on Windows or Linux. Open **Data Forge > Model
Merge > Bake LoRAs**, select one base model, add compatible local LoRAs, and
save with a new filename. No additional model download is required if your
base model and LoRAs are already installed. Baking uses the managed ComfyUI
Python environment; Anima-to-Anima-2.9B compatibility still requires the
existing compatible Umbra Nodes installation. No new custom node is required.

Refresh the model list after saving. When generating with the baked model,
disable the LoRAs already baked into it to avoid applying their effect twice.
Keep any required trigger words: baking weights does not remove learned trigger
dependencies or embed prompts, samplers, seeds, or detailer settings.
Original models are never overwritten. Back up the private merge blueprint
separately from the model to preserve the editable recipe.

### Single-Model LoRA Baking

- Added a dedicated Bake LoRAs operation alongside normal two-model merging.
  It applies the enabled, nonzero LoRA stack directly to one base model without
  requiring a duplicate checkpoint or an artificial blend.
- Bake mode hides Model B and block-blend controls, excludes their retained
  values from submitted jobs, and rejects ambiguous bake requests on the backend.
- Recipes and private blueprints retain the operation, ordered LoRAs, and
  strengths. Existing merge recipes remain compatible.
- Preserved clean metadata, source fingerprinting, finite-weight validation,
  cancellation, output collision protection, and atomic output publication.
- Baking runs on the CPU with a single-source memory estimate. Compatible
  full-precision Safetensors inputs and supported LoRA formats remain required;
  this is weight baking, not dataset-based fine-tuning.

### Platform Notes

Windows uses UmbraStudio.bat; Linux uses ./start-umbra.sh. Linux managed Python
tools require python3-dev, build-essential, libgl1, and libglib2.0-0 or their
distribution equivalents. Private datasets, model weights, and merge blueprints
are not included in either package.

### Fixes And Quality-of-Life Recap

- **Improved:** Bake a compatible LoRA stack into one model without a second source.
- **Improved:** Hidden blend settings cannot affect a bake operation.
- **Improved:** Saved recipes restore the correct merge or bake controls.

## v0.32.2

### TL;DR - Setup After Updating

Update Umbra Studio normally. Use **UmbraSetup.bat > Models** on Windows or
**./umbra-setup.sh > Models** on Linux for model downloads and verification.
The old model-download BAT and shell shortcuts
are retired and removed from the application root by the normal updater.
No model downloads, ComfyUI updates, or settings migration are required for this
hotfix. Existing models and personal data in User and Tools are preserved.

### Model Installer Cleanup

- Removed Install-Data-Forge-Models.bat, Install-Umbra-UI-Models.bat,
  Install-Umbra-UI-Support-Models.bat, and Install-Model-Requirements.bat from
  Windows package generation, plus install-data-forge-models.sh,
  install-umbra-ui-models.sh, install-umbra-ui-support-models.sh, and
  install-model-requirements.sh from Linux packages. Removed their obsolete
  generation code on both platforms.
- Retained UmbraSetup.bat / umbra-setup.sh and their Models tab as the model-setup entry
  point. Internal download scripts remain available to Setup and CLI automation.
  No separate model-download shortcuts are needed on either platform.
- Updated packaging checks to reject retired BAT/shell shortcuts and require the
  internal downloaders. Windows installer-target validation now invokes the
  packaged downloader directly through the bundled Bun runtime.
- Verified that the updater removes obsolete root shortcuts, preserves User and
  Tools, and restores the previous application files during rollback.
- Updated setup and publishing documentation to point to Umbra Setup.

### Fixes And Quality-of-Life Recap

- **Improved:** Windows and Linux packages no longer contain redundant model-download shortcuts.
- **Improved:** Normal updates clean up the old shortcuts without touching user models.
- **Improved:** Model setup instructions and release validation match the new layout.

## v0.32.1

### TL;DR - Setup After Updating

Update Umbra Studio normally. Open **UmbraSetup.bat** on Windows or
**./umbra-setup.sh** on Linux and select **Models**. The model installer
shortcuts also open this tab when launched without command-line arguments.
No model downloads are required just to apply this update. Install managed
ComfyUI before installing its model resources, and restart ComfyUI after adding
models if its catalog needs refreshing. Existing valid files are verified and
retained; no migration or replacement of personal settings is performed.

The new optional LTX-2.3 support selection downloads about 14.2 GB of text-encoder
and spatial-upscaler resources. Its checkpoint and any optional workflow LoRAs
remain separate Model Manager downloads. Review file lists, sizes, and model
licenses before installing any pack; some video packs include generation weights
and are much larger. Gated Hugging Face downloads require accepting the provider's
terms and supplying an authorized read token or an existing supported login.

### Graphical Model Setup

- Added a dedicated Models tab to the standalone Umbra Setup utility, replacing
  numbered CLI menus as the default experience for model installer shortcuts.
- Search model families, select multiple compatible resource packs, and review
  exact files, destinations, sizes, and available license notices before starting.
  Shared files within the selection are counted once.
- Added a Recommended area for Anima, Krea 2, FLUX.2, LTX-2.3, and MiniMax H3 Video.
  Its checkboxes stay synchronized with the full model-family list; selecting
  recommendations does not automatically start downloads.
- Added checksum verification, current-file transfer progress, installer logs,
  and cancellation for family and pipeline-support downloads. Completed files
  are retained; cancellation discards the active incomplete download.
- Added an optional session-only Hugging Face read-token field. Tokens are not
  stored in settings or returned in job status.
- Kept the Data Forge model pack in the same tab. Its existing installer verifies
  files during installation; separate verification and cancellation controls
  apply to family and pipeline-support downloads.
- Preserved explicit CLI arguments for unattended install/check workflows and
  package validation. Windows and Linux shortcuts retain their existing names.

### LTX-2.3 And Packaging

- Added a separate checksum-pinned LTX-2.3 manifest profile for the Gemma 3 FP8
  text encoder and LTX-2.3 spatial upscaler. It does not select LTX-2.5 resources
  or alter existing generation workflows.
- Validated model selection, shared-file counting, destination isolation,
  verification, cancellation, and installer shortcut generation with local
  fixtures; checked the interface at desktop, tablet, and phone sizes.
- Windows and Linux archive checks require the new setup UI asset. Private
  models, wildcards, runtime data, and internal test fixtures remain excluded.
- Optional AI Toolkit still requires Git and Node.js 20 or newer. Linux managed
  tools may require python3-dev, build-essential, libgl1, and libglib2.0-0 or
  distribution equivalents.

### Fixes And Quality-of-Life Recap

- **Improved:** Model setup no longer requires navigating numbered terminal menus.
- **Improved:** Recommended selections and a file review make download choices clearer.
- **Improved:** Visible transfer progress and cancellation keep long downloads manageable.
- **Fixed:** LTX-2.3 support resources are now available separately from LTX-2.5.
- **Improved:** Existing CLI automation and portable-root download destinations are preserved.

## v0.32.0

### TL;DR - Setup After Updating

Update Umbra Studio normally and restart the app. Model Merge uses the managed
ComfyUI Python environment with PyTorch and safetensors. For LoRA baking, keep
managed ComfyUI updated; legacy Anima LoRAs on Anima 2.9B also require the
Umbra-Nodes compatibility helper introduced in v0.31.29. No new checkpoint
downloads are required. Existing models and merge blueprints are preserved.

### Model Merge Beyond Anima

- Removed the Anima-only model restriction. Data Forge can now inspect and merge
  compatible FP16, BF16, and FP32 Safetensors model layouts, including matching
  UNet, transformer, and combined-checkpoint layouts.
- Compatibility is checked before writing: source tensor names, shapes, dtypes,
  block layouts, and shared declared runtime metadata must agree. This does not
  enable cross-architecture merging, such as Anima with SDXL or FLUX.
- Advanced block controls now follow the inspected model's actual tensor groups,
  including layouts beyond Anima's 28/40 blocks. Light, medium, and heavy
  randomization and saved blueprints retain those expanded block selections.
  Models without indexed blocks use the global blend control.
- Added generic diffusion-model LoRA baking through ComfyUI's supported mappings,
  including validated linear and convolutional adapters. Unsupported adapters
  and unmapped targets fail explicitly instead of silently dropping weights.
  This is not a promise of support for every LoRA format.
- Preserve the source checkpoint's tensor naming and output category. Combined
  checkpoint VAE/text-encoder weights follow the global mix, while diffusion
  blocks can use individual overrides.
- Clean metadata removes private descriptive metadata while retaining essential
  declared runtime identifiers. Blueprints remain separate and reloadable;
  review them before sharing because they describe the merge's sources.
- Preview selection recognizes known matching image pipelines. Unknown families
  require an explicit pipeline choice instead of silently defaulting to Anima.
  Video-model merging does not add a video-generation preview.

### Compatibility And Validation

GGUF, quantized/FP8 weights, pickle-based checkpoints, incompatible tensor
layouts, and differing source tensor precisions remain unsupported. Matching
layout is a structural safety check, not a guarantee of artistic quality.
Respect every source model and LoRA license when distributing merged weights.

Validated with numerical Safetensors fixtures for combined UNet checkpoints,
transformer/video layouts, block overrides, LoRA baking, metadata, and blueprint
round trips, plus Anima regressions and desktop/tablet UI checks. Full-size
non-Anima image-generation quality comparisons were not performed.

Windows and Linux portable packages include the new layout inspector and exclude
private models, wildcards, runtime data, and internal tests. Optional AI Toolkit
still requires Git and Node.js 20 or newer. Linux managed tools may require
python3-dev, build-essential, libgl1, and libglib2.0-0 or distribution equivalents.

### Fixes And Quality-of-Life Recap

- **Fixed:** Compatible non-Anima models no longer disappear from Model Merge.
- **Fixed:** Saved merges preserve the correct model category and tensor layout.
- **Improved:** Block controls and blueprints adapt to the inspected architecture.
- **Improved:** Unsupported LoRA targets and incompatible sources report errors
  before a misleading merged output is saved.
- **Improved:** Clean metadata retains runtime identifiers needed by model loaders.

## v0.31.29

### TL;DR - Setup After Updating

Update Umbra Studio normally. For Anima 2.9B legacy LoRA compatibility and
LoRA baking in Model Merge, update your managed ComfyUI and Umbra-Nodes, then
restart ComfyUI. Existing checkpoints and LoRAs are reused; this update does
not download replacement checkpoints or include personal models or wildcards.
Model Merge requires the managed ComfyUI Python environment with PyTorch and
safetensors installed. Back up important merge blueprints alongside your models.

### Data Forge Model Merge

- Added an Anima model-merging workspace with normal and advanced controls,
  separate source LoRA stacks, and generation previews using supported Umbra UI
  pipelines. Model blending is restricted to compatible architectures; original
  Anima and Anima 2.9B checkpoints cannot be blended directly with each other.
- Added per-block A/B sliders and light, medium, and heavy randomization for
  exploring block mixtures. LoRAs can be baked into either source before blending.
- Added clean model metadata output and reusable merge blueprints. Load a saved
  blueprint to restore the merge configuration and continue experimenting.
  Clean metadata is not a license waiver; respect source-model usage terms.
- Added scoped legacy Anima LoRA layer remapping for Anima 2.9B through Umbra's
  loaders. Ambiguous partial-layer LoRAs are rejected instead of silently applied
  to the wrong layers. Trained trigger words may still be necessary.

### Gallery Reliability And Archives

- Added persistent transfer progress with file/byte counts, errors, and indexing
  status. Long transfers no longer fail solely because of a short request timeout.
- Serialized filesystem mutations while keeping read operations responsive;
  shortened database reconciliation work and added retry handling for busy writes.
- Added exclusive streaming copies for cross-drive moves, progress reporting,
  and interrupted-operation records without automatically replaying file moves.
- Kept expanded folder branches stable during navigation, cloud-folder refreshes,
  and transient directory-read failures.
- Added ZIP files to the gallery with download actions, plus Create ZIP on folder
  context menus. Archives are saved inside the selected folder with collision-safe
  names and progress reporting. Original files remain untouched. Archive creation
  needs temporary disk space and may require cloud files to download locally.

### Power Prompter And Agent Reliability

- Unified queue construction between the frontend and backend. Mixed wildcard
  reroll counts now use each variant's count instead of the largest count in a set;
  held prompts and ordinary seed identifiers retain their established behavior.
- Reduced repeated queue traversal and capped unnecessary allocation. Debounced
  count updates, cancelled superseded requests, and stopped hidden queue-editor
  estimation work to improve editing responsiveness.
- Hardened agent output parsing against reasoning blocks, reasoning-only API
  fields, terminal formatting, and incomplete responses. Rejected responses no
  longer replace the original prompt with an empty or truncated answer.
- Kept LoRA syntax, wildcard markers, and prompt weights intact during cleanup.
- Removed Temperature and Max Tokens controls for Hermes because that provider
  does not consume them. Other providers retain their controls; Hermes keeps
  its applicable thinking and timeout settings.

### Interface And Model Loading

- Improved model/LoRA thumbnail loading with lazy media and shared request caching.
- Made Civitai model-page loading less dependent on media preloading, with bounded
  request handling for slow responses.
- Refined phone spacing and protected-thumbnail controls. Tablets use a more
  desktop-like workspace with collapsible controls and preview panels.
- Cleaned up frontend TypeScript errors and obsolete code paths while preserving
  the existing protected-media and strict inpaint-mask fixes.

### Packaging

- Windows BAT and Linux portable ZIP packages include required runtime dependencies
  for gallery archives. Optional large model packs remain separate downloads.
- Private wildcard libraries, authoring scripts, qualification fixtures, credentials,
  databases, and personal runtime folders are excluded from published source.
- Linux users may need `python3-dev`, `build-essential`, `libgl1`, and
  `libglib2.0-0` for optional tools. AI Toolkit additionally needs host Git and Node 20.

### Fixes And Quality-of-Life Recap

- **Fixed:** inconsistent mixed-reroll queue counts and unnecessary background estimates.
- **Fixed:** agent reasoning and response wrappers leaking into generated prompts.
- **Fixed:** disappearing folder expansions and misleading timeouts during large moves.
- **Improved:** model merging, resumable blueprints, gallery ZIP tools, and transfer visibility.
- **Improved:** model loading responsiveness and phone/tablet workspace usability.

## v0.31.28

### TL;DR - Setup After Updating

No additional models, custom nodes, migrations, or manual configuration are
required. Update normally.

### Strict Inpaint Mask Preservation

- Added a final source-and-mask composite immediately before every ordinary
  inpaint output is saved.
- Pixels outside the effective mask now come directly from the original source
  image, even when a native-edit model internally regenerates the whole frame.
- Applied the same protection after detailers, hires fix, upscaling, soft
  inpaint, and other post-processing stages.
- Covered classic conditioning plus the shipped FLUX.2 Edit, HiDream O1,
  Krea 2, Qwen Image Edit, and Z-Image Turbo inpaint pipelines.
- Transparent masked-region-only exports retain their existing behavior.

### Fixes And Quality-of-Life Recap

- **Fixed:** inpainting no longer behaves like IMG2IMG by replacing pixels
  outside the selected mask.

## v0.31.27

### TL;DR - Setup After Updating

No additional models, custom nodes, migrations, or manual configuration are
required. Update normally.

### Protected Media Coverage

- Expanded locked-media detection for explicit prompt metadata, including
  `tentacles`, `cum`, `nipples`, `nsfw`, and related explicit anatomy, action,
  toy, and adult-content terms.
- Added support for nested generation metadata and modular prompt segments so
  imported and Power Prompter-derived media receive the same privacy result.
- Kept SFW media visible unless its prompt metadata or a manual gallery mark
  identifies it as protected.

### Fixes And Quality-of-Life Recap

- **Fixed:** protected media no longer slips through the lock merely because
  its explicit prompt is stored below a nested metadata field.

## v0.31.26

### TL;DR - Setup After Updating

No additional models, custom nodes, migrations, or manual configuration are
required. Update normally; existing media folders, tags, gallery layout, and
privacy settings are preserved.

### Protected Media And Gallery Navigation

- Replaced the browser-native four-digit privacy PIN prompts with Umbra's
  in-app modal, including keyboard-safe cancellation and validation.
- Protected Media mode now classifies prompt metadata and explicit gallery
  NSFW marks consistently across gallery, filmstrip, viewer, queue, and mobile
  surfaces.
- Added gallery context-menu actions to mark media as NSFW or remove a manual
  NSFW mark when metadata is absent.
- Protected Media only shields media identified as NSFW; ordinary SFW media
  remains visible.
- Preserved expanded gallery-folder branches after deleting a folder and across
  gallery remounts, while pruning only the deleted branch from saved state.

### Fixes And Quality-of-Life Recap

- **Fixed:** deleting a gallery folder no longer collapses the entire folder
  tree.
- **Improved:** privacy controls now use a cohesive Umbra modal instead of a
  browser prompt.
- **Improved:** manual NSFW marking works for images and videos that lack
  generation metadata.

## v0.31.25

### TL;DR - Setup After Updating

**Krea 2 inpainting requires ComfyUI 0.34.0 or newer.** Update ComfyUI from
Umbra Studio's managed ComfyUI controls, then restart ComfyUI before using the
new Krea 2 inpaint pipeline. No custom node is required.

- Install the Krea 2 diffusion model, Qwen3-VL 4B text encoder, and Qwen Image
  VAE through Umbra's model requirements installer if they are not already
  installed.
- The model files are not bundled into the portable packages. Existing Krea 2
  model installations remain in place during a normal update.
- On Windows, launch the updated portable build with `UmbraStudio.bat`. On
  Linux, use `start-umbra.sh`; managed Python tooling may require the documented
  system build and graphics libraries before ComfyUI can install its venv.

### Krea 2 Masked Inpainting

- Added a dedicated locked **Krea 2 Inpaint** workflow alongside Krea 2
  text-to-image and image-to-image.
- The workflow uses ComfyUI's mask-aware VAE encoding and sampling path, then
  composites the result back over the original image so unmasked pixels are
  preserved.
- Krea 2 inpaint exposes its verified controls: model source, LoRA stack,
  seed, steps, CFG, sampler, scheduler, resolution, inpaint denoise, detailer
  stages, and final output upscale.
- Canvas control layers, reference layers, and seamless tiling remain disabled
  for Krea 2 because no compatible Krea-specific binding is declared by the
  workflow.

### ComfyUI Development Baseline

- Updated the managed development ComfyUI source baseline to **v0.34.0** and
  refreshed its required Python packages.
- Verified the Krea workflow's required ComfyUI nodes and registered pipeline
  contract against that baseline.

### Verification

- Passed the Umbra UI pipeline audit with the Krea 2 inpaint provider present.
- Passed focused Krea masked-workflow and pipeline-capability tests, frontend
  lint, production frontend build, and live Umbra pipeline resolution.

### Fixes And Quality-of-Life Recap

- **Fixed:** Krea 2 no longer lacks an Umbra UI inpaint pipeline.
- **Improved:** Native masked-edit workflows now correctly advertise their
  adjustable denoise control when the graph wires it to the inpaint sampler.

## v0.31.24

### NSFW Privacy Sidebar Controls

- Added Off, Blur, and Lock modes to the NSFW sidebar control.
- Added four-digit PIN setup and salted PIN verifier storage.
- Added privacy-lock state and minimum-duration settings for personal-build testing.

### Fixes And Quality-of-Life Recap

- **Improved:** NSFW protection settings now expose separate display modes.
- **Improved:** Privacy-lock configuration is available directly from the sidebar.


## v0.31.23

### Tag Catalog Interaction And Motion

- Added smooth slide-in and slide-out animation to the Umbra UI tag catalog.
- Preserved the prompt caret and selection range when inserting a tag by double-click.
- Prevented catalog result buttons from stealing focus from the active prompt field.
- Kept the fixed suggestion rail and preview-side catalog placement stable during interaction.

### Fixes And Quality-of-Life Recap

- **Fixed:** Double-click tag insertion replacing text before the first comma instead of the active prompt token.
- **Improved:** Tag catalog opening and closing motion.
- **Improved:** Prompt focus and caret preservation during catalog use.


## v0.31.22

### Tag Catalog And Umbra UI Prompt Workflow

- Moved the Umbra UI tag catalog into the prompt area so it expands over the prompt region instead of blocking the workspace.
- Stabilized catalog selection by removing the expanding selected-tag strip.
- Added a fixed header insert action so double-click tag insertion remains easy and predictable.

### Fixes And Quality-of-Life Recap

- **Improved:** Umbra UI tag catalog placement and prompt-area focus.
- **Improved:** Catalog selection no longer shifts the result list when tags are selected.
- **Improved:** Double-click insertion remains direct without spawning a moving action bar.


## v0.31.21

### TL;DR - Upscale Output Placement Fix

No additional setup is required. Update Umbra Studio normally.

- Upscaled images now use the source image's folder when creating the automatic `Upscaled` subfolder.
- Packaged builds no longer resolve gallery-relative source paths inside `resources\\app`.

### Fixes And Quality-of-Life Recap

- **Fixed:** Extras upscale output no longer falls back to the packaged ComfyUI output directory.
- **Improved:** Automatic upscale destinations now match the existing Watermark and Censor folder behavior.

## v0.31.20

### TL;DR - Image Censor Pass-Through

No additional setup is required. Update Umbra Studio normally.

- Images with no detected or manually selected censor region now pass through unchanged instead of failing.
- Passed-through outputs are tagged `uncensored` in the Gallery.
- Images with at least one applied censor region are tagged `censored` in the Gallery.

### Fixes And Quality-of-Life Recap

- **Fixed:** Image Censor Batch no longer reports a false failure when there is nothing to censor.
- **Improved:** Censor results now register their Gallery tags immediately and the batch summary reports pass-through images.

## v0.31.19

### TL;DR - Wildcard Save Fix

No additional setup is required. Update Umbra Studio normally.

- Saving an edited wildcard with its existing name now updates the original file.
- Renaming an edited wildcard now creates a new file and preserves the original.
- The editor clearly reports whether it updated an existing wildcard or created a new one.

### Fixes And Quality-of-Life Recap

- **Fixed:** Wildcard edits no longer delete the original file when the wildcard is renamed.
- **Improved:** Wildcard library and generator save feedback now reflects the actual result.

## v0.31.18

### TL;DR - Setup After Updating

Update Umbra Studio normally. No models, ComfyUI update, or custom nodes are
required for this release.

- Wildcard Generator now supports progressive groups, random percentage splits,
  and per-line enable/disable controls.
- Existing wildcard files remain compatible. Empty placeholder groups are
  ignored during preview generation instead of blocking the preview.
- **Output Lines** is the number of wildcard entries to request. The old
  1,000-line cap has been removed, so large requests may use substantially more
  time and memory.

### Wildcard Generator Controls

- Added a **Progressive** group mode that advances through enabled options in
  output order. This is useful for staged prompt content where later lines
  should introduce later-stage options.
- Added **Random Split** beside **Even Split** for quickly assigning varied
  percentages to enabled options.
- Added an enable checkbox to every wildcard line. Disabled lines remain in the
  definition and retain their saved percentage, but are excluded from preview
  generation until enabled again.
- Renamed **Lines** to **Output Lines** and **Max Parts** to **Tags Per Line**
  so the controls describe their actual behavior.

### Compatibility

- Legacy wildcard definitions continue to load. Existing optional-group
  behavior remains supported in saved definitions, while new generator groups
  no longer expose the confusing required toggle.

### Fixes And Quality-of-Life Recap

- **Fixed:** Empty generator groups no longer produce a misleading preview
  failure when other groups contain options.
- **Improved:** Wildcard previews can request more than 1,000 output lines
  without the UI silently reducing the requested count.
- **Improved:** Progressive generation remains isolated to the group where it
  is enabled; other groups keep their existing selection behavior.

## v0.31.16

### TL;DR - Setup After Updating

Update Umbra Studio normally. No models, ComfyUI update, or custom nodes are
required for this release.

- **Tag suggestions are optional:** Open **Data Forge > Tag Corpus** and select
  **Build All** for the complete local relation index or **Build Sample** for a
  smaller index. The ordinary tag catalog continues to work without a corpus.
- The builder downloads and indexes Danbooru post metadata only; it does not
  download images. A complete scan currently covers about 11.95 million posts
  and used approximately 10.6 GiB in our verified build. Sample corpora use
  less disk space.
- Corpus progress is resumable. **Pause** stops cleanly, and **Resume**
  continues from the saved cursor instead of rebuilding completed data.
- The database is stored at
  `User/Config/DataForge/DanbooruTagCorpus.db`. Umbra updates preserve it. Do
  not manually copy the temporary `-wal` or `-shm` files while Umbra is
  running.

### Local Danbooru Relation Corpus

- Replaced the one-tag-at-a-time Dataset Research workspace with **Tag
  Corpus**, a local SQLite and FTS relation index designed for prompt-writing
  suggestions.
- Added complete and sampled corpus modes, minimum-score filtering,
  start/pause/resume/reset controls, saved-cursor recovery, progress and ETA,
  database-size reporting, throughput history, and recent-batch activity.
- Added a live tag matrix that visualizes the most common tags and their
  co-occurrence in each completed ingestion wave while the corpus is built.
- Optimized corpus ingestion and relation queries for the multi-million-post
  dataset while keeping the UI responsive during progress polling.
- Kept explicit-content indexing configurable instead of silently limiting the
  corpus to safe posts.

### Inline Related-Tag Suggestions

- Added a horizontally scrolling suggestion rail directly beneath the shared
  tag catalog in Power Prompter, Umbra UI, and Data Forge's Wildcard Generator.
- Suggestions are derived from tags already selected in the catalog and rank
  real corpus co-occurrence using support, conditional percentage, and lift.
- Clicking a suggestion adds it immediately to the current catalog selection;
  selected suggestions remain visibly marked.
- Added smart and category-focused filtering for expressions, poses, clothing,
  accessories, and explicit tags.
- Multi-tag context now uses every selected seed tag rather than stopping at
  the first five. This lets increasingly specific selections refine the same
  related-tag query.
- Removed the old separate Suggestions view so related tags remain visible
  beside the catalog workflow instead of interrupting it.

### Unified Queue Visibility And Alerts

- Added read-only Umbra UI activity lanes to Power Prompter's Queue Manager for
  text-to-image, image-to-image, inpaint, Canvas, video, upscale, watermark,
  censor, GIF, and other Extras jobs.
- Umbra UI jobs now appear where they actually cut into ComfyUI dispatch order
  without changing Power Prompter queue generation, editing, or cancellation
  behavior.
- Added distinct submitted and completed notification events for Umbra UI jobs
  and Power Prompter queue submissions. Existing volume and sound controls now
  apply consistently instead of only sounding when a job is skipped.
- Preserved expanded queue prompts across ordinary queue updates and clear
  actions, restored scrolling for long prompt blocks, and allowed expanded
  rows to show their full modular prompt.

### Media, Selectors, And Interface Polish

- Image Censor now supports multiple independently movable and resizable manual
  regions per image.
- Automatic detection and manual regions can run together, making it possible
  to add coverage for anatomy or objects the detector does not recognize.
- Updated Chromium range controls with a filled track and correctly centered
  thumb so sliders match their polished Firefox presentation.
- Kept Umbra's custom themed selectors on desktop while phone and tablet
  layouts use native operating-system selectors for reliable touch input.
- Removed the redundant Power Prompter **Browser** button now that the shared
  floating Tag Catalog provides the same discovery workflow.
- Removed the startup animation's oversized **Umbra Studio** wordmark while
  retaining the matrix startup treatment.

### Localization

- Added the latest corpus, catalog, queue, alert, censor, selector, and media
  interface language strings across German, Japanese, Simplified Chinese, and
  Korean catalogs.
- Added a repeatable localization-catalog generation command and updated all
  four localization audits for the new shared UI vocabulary.

### Verification

- Completed and checkpointed a full corpus with **11,949,552 indexed posts**;
  canonical and FTS tables both contain 11,949,552 rows.
- Passed full `PRAGMA integrity_check` with `ok`, then copied the closed database
  and confirmed an identical SHA-256 digest on the portable copy.
- Verified live suggestions for `lying` include `on_back`, `on_side`,
  `on_stomach`, `spread_legs`, and other statistically related tags.
- Verified a six-tag AND query retains all six selected seeds and returns only
  posts matching the complete context.
- Passed full frontend ESLint, the production frontend build, all four
  localization audits, the 50-workflow Umbra UI pipeline audit, media-tools
  image/video/GIF qualification, and a production Bun backend bundle.

### Fixes And Quality-of-Life Recap

- **Fixed:** Related-tag suggestions no longer stop considering context after
  five selected tags.
- **Fixed:** Suggestion results no longer reset whenever corpus progress polling
  updates the indexed-post count.
- **Fixed:** Long expanded Queue Manager prompts can be scrolled and viewed in
  full, and clear actions no longer collapse unrelated queue rows.
- **Fixed:** Queue alert sounds now fire for normal submissions and successful
  completions, not only skip actions.
- **Improved:** The old Dataset Research surface is replaced by one resumable,
  observable corpus workflow built for millions of posts.
- **Improved:** Related tags are clickable inline badges instead of a separate
  catalog tab.
- **Improved:** Image censor batches can combine automatic detection with any
  number of manual regions per source image.
- **Improved:** Desktop sliders and selectors are polished consistently while
  touch devices retain native selector ergonomics.

## v0.31.15

### TL;DR - Setup After Updating

Update Umbra Studio normally. No models need to be downloaded again.

- **Required for Anima 2.9B:** Update ComfyUI from Umbra Studio's ComfyUI tool
  controls before generating, then restart ComfyUI. ComfyUI 0.33.0 or newer
  supports the model's 40-layer architecture natively and does not technically
  require a custom node. Umbra also installs the official
  `ComfyUI-Anima-2.9B` patch as a compatibility fallback for managed ComfyUI
  installations that remain older. Skipping both paths can produce black or
  corrupted images because older loaders detect only 28 of the model's 40
  layers.

### Anima 2.9B Compatibility Hotfix

- Retained and verified the official Apache-2.0 `ComfyUI-Anima-2.9B` loader
  patch in both managed custom-node installation paths as a required fallback.
- Existing installations now retain the patch in their enabled-node config
  when managed custom nodes are installed or updated.
- Strengthened Anima 2.9B runtime qualification so text-to-image and
  image-to-image outputs must decode successfully and pass dimensions,
  brightness, variance, and entropy checks. A black output can no longer be
  reported as a successful qualification merely because a file was created.

### Shared Tag Catalog Drawers

- Replaced Power Prompter's embedded tag-search surface with the same floating
  catalog drawer used by Data Forge's Wildcard Generator.
- Added the floating tag catalog to Umbra UI generation workspaces, excluding
  Extras and the Prompter tab where it would duplicate existing controls.
- Added **Sources** and **Catalog** views to the Wildcard Generator drawer so
  users can choose and refresh tag or character CSV files without leaving the
  workspace.
- Shared enabled CSV sources between Power Prompter, Umbra UI, and the
  Wildcard Generator, including classifiers, source labels, post-count
  metadata, and incomplete-token replacement when inserting a selected tag.
- Split explicit tag-catalog visibility from NSFW thumbnail blurring. Each now
  has its own persisted setting, so browsing explicit tags cannot enable or
  disable blur behavior in Gallery, datasets, or Model Manager.

### Updater Relaunch Reliability

- Updated the Windows relaunch worker to start Umbra through the resolved
  primary launcher instead of bypassing the packaged launch flow.
- The worker now tracks the real launched process, detects an early exit,
  retries when needed, and opens Umbra's terminal normally after the updater
  closes.

### Verification

- Confirmed both managed custom-node setup paths require the official Anima
  2.9B 40-layer loader compatibility patch.
- Verified the managed ComfyUI startup log reports the official patch loading
  and dynamically expands Anima from 28 to 40 blocks, with no rejected
  `blocks.28` through `blocks.39` weights.
- Ran real Anima 2.9B text-to-image and image-to-image jobs at 832x1216. Both
  outputs passed manual visual inspection plus automated decode, dimensions,
  brightness, variance, and entropy validation.
- Confirmed the production frontend build, frontend ESLint, and Bun backend
  bundle pass.
- Verified the shared catalog drawer appears in Power Prompter and supported
  Umbra UI workspaces, with CSV source selection available in Data Forge.
- Confirmed the relaunch worker bundles successfully with its packaged Windows
  launcher and process-health handling.

### Fixes And Quality-of-Life Recap

- **Fixed:** Anima 2.9B no longer loses its final 12 transformer blocks on
  older managed ComfyUI installations.
- **Fixed:** Black or corrupted Anima 2.9B outputs can no longer pass runtime
  qualification merely because an image file was created.
- **Improved:** Anima 2.9B setup instructions now clearly require updating
  ComfyUI and restarting it after managed custom nodes are updated.
- **Improved:** Power Prompter, Umbra UI, and the Wildcard Generator now share
  one floating tag-catalog experience and CSV source configuration.
- **Fixed:** The tag catalog's explicit-content toggle no longer changes the
  global NSFW thumbnail-blur setting.
- **Fixed:** The updater relaunch worker now uses the packaged Umbra launcher,
  tracks the resulting process, and retries premature exits.

## v0.31.14

### TL;DR - Setup After Updating

Update Umbra Studio normally. No models need to be downloaded again.

- **Automatic image censoring:** Install ComfyUI through Umbra Studio if it is
  not already installed. The detector now uses Umbra's managed ComfyUI Python
  environment when the optional helper runtime is absent.
- **Manual image censoring:** Continues to work without ComfyUI or detector
  dependencies.

### Image Censor Hotfix

- Fixed the packaged application looking for the detector script under the
  install root instead of the packaged `resources/app` source directory.
- Added Windows and Linux fallback discovery for the managed ComfyUI Python
  environment when `Runtime/Python311` is not present.
- Automatic detection now reports when none of the selected body parts were
  found instead of silently applying the previous manual rectangle.
- Batch failure notifications now include the first actionable processing
  error instead of only reporting a failed-item count.

### Verification

- Verified the detector against an installed Windows package layout with no
  `Runtime/Python311` directory and a managed ComfyUI virtual environment.
- Verified automatic detection and mosaic output through the real media-tools
  HTTP route with two detected regions.
- Verified no-match detection returns an actionable HTTP 400 response without
  leaving a partial output file.
- Confirmed the production frontend build, frontend ESLint, and Bun backend
  bundle pass.

### Fixes And Quality-of-Life Recap

- **Fixed:** Automatic image censoring works in portable package installs.
- **Fixed:** Packaged detector scripts resolve from the correct source root.
- **Improved:** Censor failures explain the missing dependency or no-match
  condition directly in the notification.

## v0.31.13

### TL;DR - Setup After Updating

Update Umbra Studio normally. Existing image, video, and wildcard workflows do
not require additional setup.

- **Anima 2.9B:** In Umbra's ComfyUI tool controls, install or update the
  managed custom nodes so `ComfyUI-Anima-2.9B` is present. Then run
  `Install-Umbra-UI-Models.bat` on Windows or
  `install-umbra-ui-models.sh` on Linux and select **Anima 2.9B Preview**.
  The complete profile is approximately 7.29 GB and is distributed under a
  non-commercial model license.
- **LTX 2.5:** Update the managed ComfyUI installation before using the new
  pipeline, then select **LTX-2.5 Video** in the Umbra UI model installer. The
  core INT8 ConvRot profile is approximately 39.71 GB. Review and accept the
  Lightricks LTX-2.5 model terms where required.
- **Optional LTX 2.5 prompt enhancer:** Select **LTX-2.5 Prompt Enhancer** in
  the model installer for the official Gemma 4 enhancer. This adds
  approximately 10.28 GB and may require accepting the Gemma terms and using a
  Hugging Face Read token with gated-model access.

Linux users should keep `python3-dev`, `build-essential`, `libgl1`, and
`libglib2.0-0` or their distribution equivalents installed for managed
ComfyUI custom-node dependencies.

### LTX 2.5 Video Pipeline

- Added LTX 2.5 as a separate Umbra UI video family instead of replacing or
  mutating the existing LTX 2.3 pipeline.
- Added dedicated text-to-video, image-to-video, and experimental
  video-to-video API workflows with native audio/video latent handling.
- Added the official two-stage pixel-diffusion path, latent spatial upscaling,
  refinement sampling, tiled VAE decoding, and independent video/audio CFG,
  sampler, and sigma controls.
- Added first-frame image conditioning, source-video duration slicing, frame
  normalization, source-audio preservation, and queue-state persistence.
- Added the official Gemma 4 prompt-enhancement path and preserved its native
  LTX system template. Umbra Agent remains optional and runs before the native
  model-specific enhancement pass rather than replacing it.
- Added sampling, token limit, temperature, top-k, top-p, min-p, repetition,
  presence, and thinking controls. Reasoning output is stripped before the
  enhanced generation prompt is submitted.

### Anima 2.9B Pipeline

- Added Anima 2.9B Preview as its own model family with dedicated
  text-to-image and image-to-image workflows.
- Added the required 40-layer ComfyUI loader integration and immutable,
  checksum-verified model manifest entry.
- Reused the compatible Anima Qwen 3 text encoder and Qwen Image VAE while
  preserving Anima 2.9B as a distinct selectable pipeline.
- Added family detection and media-handoff compatibility for Power Prompter,
  Umbra UI, inpainting, and Canvas workflows.

### Smarter Wildcard Authoring

- Every wildcard combination line can now be edited directly without deleting
  and rebuilding its group option.
- Removed the Danbooru-versus-natural-language mode switch. Users can type
  Danbooru tags, ordinary prose, or a mixture of both in one free-form line.
- Exact catalog tags still receive canonical spelling, classifier metadata,
  post counts, and post-count weighting; unmatched prose is preserved instead
  of being rejected as an unknown tag.
- Corrected generated-line accounting so punctuation and commas inside prose
  do not inflate the configured maximum-parts audit.
- Added **Keep Selection** to the Danbooru Tag Catalog. After adding a bundle,
  users can retain its selected tags, make a small change, and add the next
  related wildcard line without starting over.
- Existing structured wildcard recipes remain loadable while newly saved
  recipes use the expanded free-form definition.

### Verification

- Verified LTX 2.5 text-to-video, image-to-video, and video-to-video workflow
  graph generation and pipeline capability validation.
- Verified the Anima 2.9B workflow generator and runtime qualification paths
  for text-to-image and image-to-image.
- Verified mixed catalog-tag and natural-language wildcard generation,
  per-line editing, post-count scoring, default selection clearing, and the
  Keep Selection workflow in the live Data Forge interface.
- Confirmed the production frontend build and frontend ESLint pass.

### Fixes And Quality-of-Life Recap

- **Fixed:** Wildcard prose no longer fails because it is not an exact Danbooru
  tag.
- **Fixed:** Commas in natural-language wildcard lines no longer corrupt the
  maximum-parts audit.
- **Fixed:** Missing post counts are no longer coerced into zero when wildcard
  combinations are scored.
- **Improved:** Catalog bundles can retain their selected tags for quick,
  incremental prompt variations.
- **Improved:** LTX video-to-video normalizes source duration and frame count
  before generation instead of relying on an incompatible source sequence.
- **Improved:** Gated Hugging Face model downloads now detect local tokens and
  provide actionable access and model-terms guidance for HTTP 401/403 errors.

## v0.31.12

### TL;DR - Setup After Updating

Update normally. The Extras file picker and Gallery handoffs require no manual
configuration. Automatic image censoring downloads one checksum-verified,
MIT-licensed detector of approximately 12 MB the first time it is used, so an
internet connection is required for that first run. Manual-region censoring,
upscaling, watermarking, and video-to-GIF conversion do not require this model.

### Extras File Selection And Gallery Handoffs

- Repaired the desktop **Add Images** and **Add Videos** controls across Extras
  so the Windows file picker opens visibly in front of Umbra Studio instead of
  remaining hidden behind the application.
- Restored the complete Gallery context-menu handoff under **Send to Umbra UI >
  Extras** for Upscale, Image Censor, Image Watermark, Video Watermark, and
  Video to GIF.
- Preserved multi-selection counts and disabled actions that do not match the
  selected media type, preventing images from being sent to video-only tools
  and videos from being sent to image-only tools.

### Automatic Batch Censoring

- Added local automatic detection for female nipples, male genitals, and female
  genitals, with each target independently selectable for a batch.
- Added confidence and censor-padding controls so users can tune detection and
  coverage without changing the source images.
- Added multi-region mosaic and image-overlay compositing so every selected
  target found in an image is censored in a single pass.
- Kept Manual Region mode available for images that need deliberate placement
  or correction beyond automatic detection.
- Added detection-box previews with target labels and confidence after each
  image is processed.
- Included automatic-censor settings in Image Censor presets, alongside the
  existing format, resize, overlay, output, and mosaic controls.
- Downloads the pinned detector into Umbra's user-model storage, verifies its
  SHA-256 checksum before activation, and keeps model binaries out of release
  packages and repository source.

### Verification

- Verified the Windows Add button launches a foreground-owned native picker
  from the packaged application path.
- Verified the Gallery image context menu exposes every compatible Extras
  action and stages Image Censor handoffs correctly.
- Verified detector inference through Umbra's bundled Python helper runtime and
  verified independent target filtering.
- Verified multi-region censor compositing preserves source dimensions and the
  server writes completed files to the automatic `Censored` destination.
- Confirmed the production frontend build, frontend ESLint, and backend Bun
  compilation pass.

### Fixes And Quality-of-Life Recap

- **Fixed:** Extras Add buttons no longer appear unresponsive because a native
  picker opened behind the app.
- **Fixed:** Gallery context menus once again expose the complete set of Extras
  batch workflows.
- **Improved:** Batch censoring can target female nipples, male genitals, and
  female genitals independently instead of relying on one manual rectangle.
- **Improved:** Automatic detection remains local, model integrity is verified,
  and manual censor placement remains available as a fallback.

## v0.31.11

### TL;DR - Setup After Updating

No additional models, custom nodes, migrations, or manual configuration are
required. Update normally. Existing wildcard text files remain compatible and
are identified clearly in the new library; wildcards created with this release
begin storing an editable Umbra Combination Groups recipe automatically.

### Structured Wildcard Authoring

- Added versioned Umbra wildcard metadata that preserves the complete generator
  recipe: fixed and excluded tags, Combination Groups, bundled options,
  percentage weights, line count, seed, maximum tags, and post-count priority.
- Added **Edit Groups** for structured wildcards. It restores the wildcard into
  the normal generator workspace instead of reducing it to raw text lines.
- Saving a loaded structured wildcard updates its existing path, including
  rename or folder changes, without creating an accidental duplicate.
- Kept generated `.txt` files interoperable with ordinary wildcard tools while
  storing Umbra's editable recipe in the adjacent `.umbra.json` sidecar.

### Wildcard Library Workspace

- Replaced the temporary overlay with a full Data Forge workspace divided into
  a nested folder tree, wildcard browser, and editor.
- Added gallery-style folder selection for generator destinations and wildcard
  moves, including nested folders and recursive item counts.
- Added wildcard search across names, folders, and prompt values.
- Added safe editing, rename, move, and two-step deletion for existing wildcard
  files and their WCUID metadata.
- Added visible source badges: **Umbra Structured**, **Umbra Legacy**, and
  **Legacy Text**, so users know which files can return to Combination Groups.
- Preserved raw-line editing for legacy files. Editing generated output lines
  directly invalidates stale structured metadata instead of restoring an
  inaccurate recipe later.

### Umbra Remote And Power Prompter Polish

- Removed Data Forge from phone Remote navigation because its desktop authoring
  tools are not suitable for a narrow touch workspace.
- Increased phone variant-card height, prompt readability, and wildcard active
  roll spacing while keeping cleanup and agent actions at reliable touch sizes.
- Reduced the desktop and tablet Power Prompter Tag Catalog drawer height so it
  covers less of the active card workspace.

### Verification

- Verified a complete structured wildcard round trip: create, identify, load
  into Combination Groups, regenerate, update the same path, and delete.
- Verified nested-folder creation, selection, move, rename, and deletion against
  an isolated QA wildcard with no residual test files.
- Confirmed the production frontend build and frontend ESLint checks pass.

### Fixes And Quality-of-Life Recap

- **Fixed:** Wildcard editing no longer has to happen in a detached overlay.
- **Fixed:** New Umbra wildcards no longer lose their Combination Groups recipe
  after being saved as generated text.
- **Fixed:** Renaming or moving a structured wildcard preserves its recipe when
  the generated values are unchanged.
- **Improved:** Existing wildcard libraries can be browsed through nested
  folders and clearly distinguish structured, older Umbra, and plain-text files.
- **Improved:** Structured wildcard files reopen with their original controls,
  options, weights, and generation settings intact.
- **Improved:** Phone Power Prompter cards and wildcard controls are easier to
  read and operate, while unsupported Data Forge navigation stays hidden.

## v0.31.10

### TL;DR - Setup After Updating

No manual tag generation is required. Umbra Studio now ships the expanded
Danbooru catalog with post counts and smart classifiers as its default CSV.
On startup, an unchanged stock catalog from an older release is upgraded
automatically; customized user CSVs remain untouched. No additional models,
custom nodes, or configuration changes are required.

### Data Forge Wildcard Generator

- Added a dedicated wildcard authoring workspace with configurable prompt
  groups, per-group inclusion percentages, even-distribution defaults, and a
  live output preview.
- Added a searchable Tag Catalog drawer so users can inspect and select the
  available Danbooru vocabulary without leaving the generator.
- Added post-count-aware tag data and reusable smart classifier groups for
  poses, facial expressions, clothing, accessories, and explicit content.
- Kept the built-in examples suitable for general audiences while allowing
  explicit classifiers to be selected deliberately when needed.

### Default Danbooru Catalog Upgrade

- Replaced the previous bundled CSV with the expanded 5.4 MB catalog containing
  `tag`, `category`, `color`, `post_count`, and `classifiers` columns.
- Added a safe startup migration that upgrades only exact, known stock CSV
  files from earlier releases. User-edited catalogs are detected and preserved.
- Removed the obsolete stock `danbooru-tags.csv` alias during migration so
  upgraded installations do not index duplicate tag libraries.

### Power Prompter Tag Catalog

- Replaced the previous search surface with the shared Tag Catalog experience,
  including CSV source selection, classifier filters, favorites, post counts,
  and category-aware browsing.
- Preserved smart prompt insertion: selecting a suggestion replaces the
  incomplete tag being typed, then cleans spacing, commas, and duplicates.
- Added the catalog to the expanded variant workflow so large tag libraries
  remain searchable without crowding the card editor.

### Mobile Set Selection And Variant Defaults

- Added an always-visible active-set selector to Power Prompter on phones so
  users can see which set they are editing and change it without opening the
  desktop controls panel.
- Changed newly created variants to begin with no queue sets enabled. Adding a
  variant no longer silently assigns it to one or more sets; users opt into the
  exact sets they want.
- Preserved existing variants and their current set assignments.

### Verification

- Verified the catalog migration against missing, current, and customized user
  CSV states.
- Verified the Data Forge wildcard generator, Power Prompter Tag Catalog,
  mobile active-set control, and new-variant set behavior in the development
  app.
- Confirmed focused tests, the production frontend build, pipeline audit, and
  frontend ESLint checks complete successfully.

### Fixes And Quality-of-Life Recap

- **Fixed:** Existing users no longer need to regenerate the Danbooru CSV to
  receive post counts and smart classifiers.
- **Fixed:** The retired stock CSV alias no longer causes duplicate tag results
  after an update.
- **Fixed:** Adding a Power Prompter variant no longer enables queue sets
  automatically.
- **Improved:** Data Forge can build weighted wildcard libraries from a visible,
  searchable, post-count-aware tag catalog.
- **Improved:** Power Prompter uses the same richer catalog while retaining its
  source selection and incomplete-tag replacement behavior.
- **Improved:** Mobile users can always identify and switch the active Power
  Prompter set.

## v0.31.9

### TL;DR - Setup After Updating

No additional models, custom nodes, migrations, or manual configuration are
required. Update normally. Existing Power Prompter cards, wildcard libraries,
WCUID selections, queue sets, presets, and Umbra Remote settings remain
compatible.

### Power Prompter Mobile Workspace

- Rebuilt the phone command bar around the actions used during active work:
  Cards, Presets, Queue, the current-set queue count, the all-sets queue count,
  and a compact More sheet for secondary controls.
- Moved Files, tag search, agent access, and queue start/pause controls into the
  mobile More sheet without removing their functionality.
- Removed a duplicated mobile bottom-navigation reservation that left more than
  80 pixels of empty space beneath the Power Prompter card workspace.
- Added a narrow-phone layout for 360-pixel screens that preserves 44-pixel
  touch heights while preventing Cards, Presets, Queue, and queue counts from
  crowding one another.

### Cards And Wildcards On Touch Devices

- Rebuilt the All Cards switcher as a phone and tablet touch dialog with clear
  enabled-variant counts and direct creation actions for Prompt, Style Utility,
  and Wildcard Utility cards.
- Restored reliable card selection on touch devices without exposing misleading
  drag-only behavior.
- Enabled Wildcard Utility rename and Add actions on mobile and reorganized each
  wildcard card into a readable two-row control surface.
- Reworked the wildcard builder so selected sources, the active WCUID roll,
  smart-context controls, resolved preview, and reroll count appear before the
  large wildcard library on phones.
- Added a tablet wildcard layout with folder filters above a two-column library
  and controls workspace, plus larger variant and inline wildcard actions.

### Umbra Remote Mobile And Tablet Polish

- Extended compact remote behavior to tablet Model Manager and Gallery flows.
- Made Gallery folder selection transition into the media view consistently on
  phone and tablet.
- Added Data Forge and Local Servers to the mobile More workspace menu instead
  of redirecting those destinations back to Gallery.
- Added responsive stacking and touch sizing for image-to-image source controls,
  Extras tools, Umbra UI generation panels, preview drawers, dialogs, and common
  mobile actions.
- Preserved scroll access above the fixed phone navigation and prevented modal,
  drawer, and notification surfaces from being hidden beneath it.

### Verification

- Verified populated Power Prompter workflows at 360 by 740 and 390 by 844
  phone viewports and an 834 by 1194 tablet viewport.
- Verified the card switcher, card-type creation actions, Wildcard Utility card,
  wildcard builder, More sheet, model controls, generation drawer, and advanced
  generation settings on touch layouts.
- Confirmed the production frontend build and frontend ESLint checks complete
  successfully.

### Fixes And Quality-of-Life Recap

- **Fixed:** Power Prompter no longer wastes a large empty band above the mobile
  bottom navigation.
- **Fixed:** Mobile card selection, Wildcard Utility rename, and wildcard Add
  actions no longer behave like disabled desktop drag controls.
- **Fixed:** Wildcard configuration controls no longer sit several screens below
  a large wildcard library on phones.
- **Fixed:** Tablet variant actions and wildcard controls no longer use tiny,
  inconsistent desktop hit targets.
- **Improved:** Queue counts and primary Power Prompter navigation remain visible
  in a compact phone command bar.
- **Improved:** Umbra Remote exposes more of the application on phones and uses
  tablet-aware layouts across Gallery, Model Manager, Extras, and Umbra UI.

## v0.31.8

### TL;DR - Umbra Remote Mobile Hotfix

No additional models, custom nodes, migrations, or manual configuration are
required. Update normally. This hotfix restores the Power Prompter card
workspace and repairs Gallery navigation for phone-sized Umbra Remote sessions.

### Power Prompter Mobile Recovery

- Restored the embedded Power Prompter to the full available Umbra UI height
  instead of allowing its wrapper to collapse around the command bar.
- Repaired the phone card lane so the selected card remains visible and usable
  beneath the Cards, Presets, Queue, and wildcard controls.
- Removed the fixed card minimum height that clipped card content on compact
  phone screens and now lets each card fit its available scrollable stage.

### Gallery Mobile Controls

- Rebuilt the Library and Media switcher as a sticky 48-pixel touch bar that
  remains fully clickable on narrow and short phone viewports.
- Increased the touch area for library section toggles, collapse controls,
  root rows, folder rows, and expand buttons.
- Added phone-safe bottom spacing while preserving full vertical scrolling
  through long folder trees above Umbra Remote's navigation bar.

### Fixes And Quality-of-Life Recap

- **Fixed:** Power Prompter no longer opens to a blank mobile workspace while
  its cards render invisibly below a collapsed overflow boundary.
- **Fixed:** Prompt cards no longer extend beyond the usable card stage on
  compact phones.
- **Fixed:** Gallery Library and Media controls no longer use undersized or
  easily clipped mobile hit targets.
- **Improved:** Folder navigation remains scrollable and comfortably tappable
  down to a verified 360 by 640 phone viewport.

## v0.31.7

### TL;DR - Setup After Updating

No additional models, custom nodes, migrations, or manual configuration are
required. Update normally. Existing wildcard files, WCUID selections, Power
Prompter cards, media presets, and user-owned files remain compatible.

### Extras Image Censor Batch

- Added a dedicated **Image Censor** workspace to Umbra UI Extras for preparing
  image releases for platforms or audiences that require censorship.
- Added mosaic censoring with an adjustable pixel-block strength and a movable,
  resizable censor region.
- Added image-overlay censoring so a saved logo, mark, or purpose-built censor
  image can be placed over the selected region.
- Added live placement previews, automatic `Censored` sibling output folders,
  image resize and export-format controls, and reusable presets that retain the
  censor mode, region, strength, overlay asset, destination, and export quality.
- Added bounded batch processing at 25 images per chunk to avoid loading an
  entire large image collection into memory at once.

### Umbra Remote Wildcard Browser

- Rebuilt the wildcard library for phone-sized Umbra Remote sessions with a
  full-height dialog that fits the actual mobile workspace without hiding the
  title, close control, or content behind the bottom navigation.
- Added separate **Browse** and **Create** views on mobile, while preserving the
  desktop two-column layout.
- Added wildcard search by name or folder and horizontally scrollable folder
  filters for large categorized libraries.
- Limited the initial rendered list to 24 wildcard cards with an explicit
  **Load More** control.
- Replaced full wildcard-value DOM payloads with short previews and visible
  value counts, substantially reducing the cost of opening libraries containing
  hundreds or thousands of prompt choices.

### Fixes And Quality-of-Life Recap

- **Fixed:** Wildcard files and controls no longer appear clipped, missing, or
  buried in an oversized desktop layout on Umbra Remote mobile.
- **Fixed:** Large wildcard libraries no longer inject every hidden prompt value
  into the browser DOM when the library opens.
- **Fixed:** Mosaic censoring now performs a true two-stage nearest-neighbor
  reduction and enlargement instead of allowing the image processor to collapse
  both resize operations into an unchanged crop.
- **Improved:** Wildcard folders, search results, insert/edit/delete actions, and
  creation tools are easier to reach on phones.
- **Improved:** Image censorship can be batch configured, previewed, saved as a
  preset, and exported without leaving Umbra Studio.

## v0.31.6

### TL;DR - Wildcard Hold Queue Dispatch Hotfix

No wildcard files or card edits are required. Start a fresh Power Prompter
queue after updating. Wildcard Utility variants set to **Hold** now preserve
their selected WCUID when a staged queue is dispatched to Umbra UI.

### Fixes And Quality-of-Life Recap

- **Fixed:** Restored segmented wildcard metadata during the normal staged
  queue dispatch path. Previously, that handoff could omit the metadata that
  identifies an Outfit or Location variant as **Hold**.
- **Fixed:** Held wildcard choices now remain fixed across newly queued jobs,
  while variants set to **Reroll** continue to vary by their requested count.

## v0.31.5

### TL;DR - Wildcard Hold Hotfix

No wildcard files, cards, or settings need to be changed. Wildcard Utility
variants set to **Hold** now keep one stable result throughout the queue, even
when an earlier wildcard-file edit made the previously saved WCUID unavailable.

### Fixes And Quality-of-Life Recap

- **Fixed:** Prevented invalid or stale held wildcard selections from silently
  falling back to per-job rerolls.
- **Improved:** Kept exact WCUID holds unchanged while giving legacy or stale
  held selections a deterministic stable fallback until the user chooses a new
  active roll.

## v0.31.4

### TL;DR - Wildcard Performance Hotfix

No wildcard files need to be changed. This update removes a Power Prompter
rendering bottleneck that could make the editor sluggish or unresponsive after
adding large wildcard libraries or several Wildcard Utility cards.

### Fixes And Quality-of-Life Recap

- **Fixed:** Stopped rebuilding WCUID choices for every wildcard row during
  each Power Prompter render.
- **Improved:** Cached normalized wildcard libraries and per-variant active-roll previews,
  so ordinary editor updates no longer repeatedly expand the entire library.
- **Improved:** Removed duplicated WCUID choice payload data from the wildcard API response;
  wildcard values are still fully compatible with existing `.txt` libraries.

## v0.31.3

### TL;DR - Setup After Updating

No additional models, custom nodes, migrations, or manual configuration are
required. Update normally. Existing one-prompt-per-line wildcard text files,
Power Prompter cards, queue sets, held choices, and user settings remain
compatible. Legacy wildcard entries receive stable WCUID identities when they
are loaded; users do not need to rewrite or convert their libraries.

### Smart Wildcards And WCUID Identity

- Added Umbra's WCUID system, which gives every wildcard choice a stable
  identity independent of its display text or line position. A held choice can
  now survive refreshes, file reordering, folder organization, and later
  edits without relying on a fragile array index.
- Kept ordinary wildcard `.txt` files fully supported. Umbra derives WCUIDs at
  load time, so existing wildcard collections can be placed in the library and
  used immediately without adopting a new file format.
- Preserved wildcard tokens embedded inside longer authored prompts. Expansion
  replaces only the wildcard-owned token and leaves surrounding fixed tags,
  weights, LoRA syntax, and modular prompt text intact.
- Added bounded nested-wildcard resolution and cycle protection. Wildcards can
  reference another wildcard while malformed recursive loops stop safely
  instead of hanging queue construction.
- Unknown wildcard tokens remain visible in the composed prompt rather than
  silently deleting user-authored text, making missing files and misspelled
  names much easier to diagnose.

### Per-Variant Hold, Reroll, And Active Choices

- Made wildcard behavior unique to each variant inside a Wildcard Utility card.
  One variant can hold an exact choice while another variant in the same card
  continues rerolling independently.
- Added an inline active-roll preview beneath wildcard variants so the exact
  resolved prompt is visible without reopening the configuration modal.
- Added inline **Reroll** and **Hold** controls. Reroll previews another choice
  for that specific variant; Hold pins that exact WCUID for generation without
  changing sibling variants or other Wildcard Utility cards.
- Added a per-variant reroll counter beside the queue-set controls, supporting
  1 through 1,000 requested wildcard outputs. The displayed queue and image
  totals update immediately to match the selected value.
- Kept held variants from inflating output counts. A held location can remain
  stable while an outfit or pose wildcard produces many randomized outputs.
- Made multiple active Wildcard Utility cards share the requested output span
  instead of multiplying reroll counts into an accidental combinatorial queue.
  Ordinary enabled card variants still compose with the wildcard output count
  as expected.
- Isolated reroll counts and held WCUIDs by queue set, allowing the same card to
  behave differently across separate Power Prompter sets.

### Optional Smart Context

- Added an optional Smart Context pass for wildcard-composed prompts. It repairs
  direct contradictions after wildcard expansion while leaving the source
  wildcard files and card text unchanged.
- Added contextual clothing and access-state handling so generated actions do
  not retain incompatible garment states, while explicit through-clothing or
  already-adjusted clothing instructions remain respected.
- Added action compatibility checks for occupied hands, mouth availability,
  mutually exclusive primary actions, solo versus multi-participant framing,
  and participant-count requirements.
- Added camera cleanup that keeps one structural viewing angle and one focus
  target when several wildcard sources contribute competing composition tags.
- Applied context repair only when enabled. Users can keep literal wildcard
  output whenever strict source fidelity is preferred.

### Wildcard Library And Authoring Experience

- Added folder-aware wildcard browsing. The Wildcards modal now presents nested
  categories for outfits, poses, expressions, locations, composition, adult
  libraries, and user-created organizational structures instead of flattening
  every file into one long list.
- Expanded the Wildcard Utility configuration surface with clearer source
  selection, active-choice previews, WCUID visibility, candidate rerolling,
  reroll counts, and Smart Context controls.
- Kept standard-card-to-wildcard authoring compatible with the WCUID system.
  Users can select entire cards or individual variants, name the resulting
  wildcard, and immediately use it as a stable Wildcard Utility source.
- Preserved independently created wildcard, standard, and Style Utility cards
  when they share the same visible name. Renaming a wildcard to `Character`,
  `Style`, or another existing card name no longer merges, replaces, or removes
  either card.
- Kept wildcard identity intact when renaming a Wildcard Utility card, so the
  purple utility card cannot silently turn into a standard variant card.

### Power Prompter Interface And Ordering

- Reworked the Wildcard Utility header so its name, utility identity, and
  Hold/Reroll summary remain visible. **Configure** and **Add** now occupy a
  separate action row instead of crowding the card name.
- Returned the reroll counter to a compact right-aligned position beneath the
  set controls after visual review on desktop and tablet layouts.
- Improved variant move-up and move-down behavior so ordering follows the
  enabled variant list directly and no longer depends on stale positions from
  before a variant was enabled.
- Kept variant ordering unique per queue set and ensured the resulting order is
  the order used by Power Prompter queue composition.
- Improved wildcard-card Add behavior and retained the row-level choices for a
  Standard Variant card, Style Utility card, or Wildcard Utility card.

### Compatibility, Testing, And Release Privacy

- Added focused coverage for held and rerolled cards, repeated wildcard names,
  nested expansion, unknown tokens, recursive cycles, contextual conflicts,
  queue limits, queue-set isolation, ordinary variant composition, and card
  identity collisions.
- Validated wildcard queue construction with continuous prompt-only simulations
  and real managed generation dispatch without requiring batch-size inflation.
- Kept personal wildcard libraries, wildcard-authoring generators, internal
  simulation files, local agent skills, and development tests out of the public
  repository and portable packages.
- Reorganized only the previously public starter wildcard files in the shipped
  defaults. No private wildcard content has been added to this release.

### Fixes And Quality-of-Life Recap

- **Fixed:** Renaming a Wildcard Utility card no longer converts it into a
  standard card or collides with an existing standard or Style Utility card.
- **Fixed:** Per-variant Hold and Reroll controls no longer alter every variant
  in the wildcard card.
- **Fixed:** Held wildcard choices no longer depend on a mutable text-file line
  number and remain addressable through their WCUID.
- **Fixed:** Multiple wildcard reroll counts no longer multiply into an
  unexpectedly huge queue.
- **Fixed:** Blank wildcard variants no longer inflate another active wildcard
  card's output count.
- **Fixed:** Queue limits now cap wildcard rerolls consistently and report the
  truncated total accurately.
- **Fixed:** Wildcard Add controls no longer crowd or hide the utility-card name.
- **Fixed:** Wildcard, standard, and Style Utility cards with matching names no
  longer overwrite or remove one another.
- **Improved:** Active wildcard results can be reviewed, rerolled, and held
  directly on the variant that owns them.
- **Improved:** Folder-aware browsing makes large third-party and user-authored
  wildcard libraries practical to navigate.
- **Improved:** Optional Smart Context produces more coherent combinations from
  independent outfit, pose, action, expression, and camera wildcard sources.
- **Improved:** Existing wildcard text files work immediately without a manual
  conversion step or proprietary source format.

## v0.31.2

### TL;DR - Setup After Updating

No additional models, custom nodes, migrations, or manual configuration are
required. This hotfix repairs the standalone updater so a completed record from
an earlier release cannot hide the Install button for newer builds.

### Updater State Recovery

- Clear a completed update state when a new standalone updater session starts,
  while preserving completion state during the session that actually performed
  the update.
- Keep **Install selected update** visible and enabled whenever the selected
  release is newer than the installed version, even if an older completion
  record is still present.
- Hide stale completion progress when browsing a newer release and reserve the
  **Launch Umbra Studio** action for the release that was actually installed.
- Refresh release badges immediately after installation so the new version is
  marked **Installed** without reopening the updater.

### Fixes And Quality-of-Life Recap

- **Fixed:** Reopening the updater after one successful update no longer leaves
  every future release stuck behind the previous **Update complete** screen.
- **Fixed:** A stale completed version can no longer suppress the Install button
  for a newer selected Windows or Linux package.
- **Fixed:** The release list no longer continues to label the previous version
  as installed after a successful update.
- **Improved:** Completed progress and launch controls now follow the release
  that actually completed instead of whichever release is currently selected.

## v0.31.1

### TL;DR - Setup After Updating

No additional models, custom nodes, migrations, or manual configuration are
required. Update normally. Existing themes, Power Prompter cards, wildcard
utilities, queue sets, and user settings are preserved.

### Theme-Aware Selection Menus

- Updated Umbra's universal selector trigger and dropdown menu to consume the
  active theme engine's accent, panel, text, border, and glow variables.
- Replaced the selector system's fixed cyan borders, highlights, chevrons,
  icons, badges, separators, focus rings, and open-state colors with dynamic
  theme colors across Umbra UI, Power Prompter, Gallery, Data Forge, Model
  Manager, global settings, and remote interfaces.
- Kept destructive context-menu actions red while allowing all ordinary menu
  commands and shared context-menu surfaces to follow the selected theme.
- Confirmed the frontend no longer contains native HTML select controls, so
  app selectors consistently use Umbra's custom selection-menu system.

### Add Card Menu Reliability

- Fixed the Power Prompter card-row **Add** button opening an invisible menu.
  The shared portal previously mounted one render after the positioning effect,
  leaving the menu permanently hidden at its fallback coordinates.
- Mounted the shared context-menu panel directly into the document portal so
  positioning occurs only after the menu element exists.
- Verified Standard Variant Card, Style Utility, and Wildcard Utility creation
  from the repaired menu and restored the original card state after testing.

### Fixes And Quality-of-Life Recap

- **Fixed:** The Power Prompter Add button no longer opens a hidden,
  non-interactive card-type menu.
- **Fixed:** Standard, Style Utility, and Wildcard Utility card choices now
  create the requested card from the row-level Add menu.
- **Improved:** Selectors and their menus now match the user's active Umbra
  theme instead of remaining cyan or dark blue.
- **Improved:** Shared context menus inherit theme-aware borders, highlights,
  icons, badges, separators, and glow treatment.

## v0.31.0

### TL;DR - Setup After Updating

No additional models, custom nodes, migrations, or manual configuration are
required. Update normally. Existing wildcard files, Power Prompter cards,
queue sets, and saved reroll counts are preserved.

### Wildcard Utility Modes

- Replaced the ordinary three-state card traversal control on Wildcard Utility
  cards with two purpose-built modes: **Reroll** and **Hold**.
- **Reroll** resolves a fresh wildcard choice for each configured queue reroll,
  making it suitable for outfits, poses, actions, and other elements that
  should vary throughout a run.
- **Hold** resolves the wildcard once and keeps that choice stable throughout
  the queued run, making it suitable for locations, environments, themes, and
  other context that should remain consistent.
- Kept the established Hold, Cycle, and Fast traversal controls unchanged on
  standard variant and Style Utility cards.
- Added the active wildcard mode to the Wildcard Utility builder and disabled
  reroll-count editing while the card is held, so the relationship between the
  two controls is visible and unambiguous.

### Queue Composition And Resolution

- Made held wildcard cards stop inflating the displayed or generated image
  count, while rerolling wildcard cards continue to multiply the correct
  combination count.
- Added per-card wildcard mode metadata to queue previews and backend dispatch,
  allowing held and rerolling wildcard cards to coexist in the same queue.
- Preserved normal enabled variants while wildcard rerolls are applied. A held
  location, rerolling outfit, and multiple ordinary pose variants now compose
  predictably without changing one another's traversal behavior.
- Added segmented wildcard expansion so the backend replaces only the wildcard
  tokens owned by each utility card and preserves modular prompt segments and
  agent-enhanced text around them.
- Retained compatibility with older unsegmented wildcard prompts and cards that
  predate the new mode metadata.

### Persistence And Release Privacy

- Added wildcard mode and reroll count to Power Prompter's document signature,
  session updates, autosave detection, and server-side PPCard normalization.
  Mode changes now survive app and browser refreshes.
- Strengthened clean-source packaging so private wildcard libraries, authoring
  generators, local agent skills, and internal test files remain outside the
  public repository and release packages.

### Fixes And Quality-of-Life Recap

- **Fixed:** Wildcard Hold no longer reverts to Reroll after refreshing Power
  Prompter or reopening a saved PPCard.
- **Fixed:** Held wildcard cards no longer multiply queue totals using a reroll
  count that is intentionally inactive.
- **Fixed:** Mixed held and rerolling wildcard cards no longer share one global
  wildcard-resolution cadence.
- **Fixed:** Backend PPCard normalization no longer strips the card traversal
  role during session updates and autosaves.
- **Improved:** Wildcard Utility controls now use language that directly matches
  their behavior instead of exposing ordinary card traversal terminology.
- **Improved:** Public-source generation now explicitly rejects private wildcard
  authoring scripts in addition to relying on Git ignore rules.

## v0.30.9

### TL;DR - Setup After Updating

No additional models, custom nodes, migrations, or manual configuration are
required. Update normally. ComfyUI will no longer launch automatically with
Umbra Studio; start it from Umbra's ComfyUI workspace when generation is
needed.

### Updater Launch And Shutdown Reliability

- Added a dedicated **Launch Umbra Studio** action to the completed standalone
  updater so users can start the newly installed build and close the updater in
  one step.
- Moved relaunch ownership into a separate external worker that waits for the
  updater to exit, starts the updated installation, verifies the correct Umbra
  runtime becomes healthy, and retries bounded startup failures.
- Improved updater shutdown sequencing with listener release, process-settle
  time, bounded readiness requests, and retry handling for transient Windows
  file locks while writing updater state.
- Included the relaunch worker in Windows and Linux packages and made updater
  workspace cleanup account for its lifecycle.
- Removed the launcher's intrusive bind probe. Umbra continues to use its
  configured port without changing Remote or proxy routes, while readiness
  checks now fail quickly instead of hanging indefinitely.

### Power Prompter Wildcards

- Added a persisted **Queue rerolls** control to Wildcard Utility cards. A
  wildcard prompt can now generate multiple independently seeded choices
  without increasing the generation batch size.
- Updated queue totals, previews, limits, seed groups, card normalization, and
  backend queue construction to represent wildcard rerolls accurately across
  sets and other enabled card variants.
- Added Standard Variant, Style Utility, and Wildcard Utility choices to the
  add-card menu.
- Added an **Edit** action beside every wildcard's Insert action. The shared
  editor opens a focused modal for updating the wildcard's one-value-per-line
  contents from either Power Prompter or Umbra UI.

### Workflow And Settings Cleanup

- Fixed Gallery parameter handoffs so every restored LoRA receives an
  independent stable identity. Editing, enabling, or deleting one restored
  LoRA no longer changes the entire imported stack.
- Removed the **Launch ComfyUI on startup** setting and backend auto-launch
  behavior from shipping builds. Existing saved values are ignored and removed
  during settings normalization; manual ComfyUI controls remain available.

### Fixes And Quality-of-Life Recap

- **Fixed:** The updater can now launch the updated Umbra Studio installation
  after a successful update without keeping the updater process alive.
- **Fixed:** Windows updater state writes tolerate short antivirus and file-lock
  races instead of failing immediately.
- **Fixed:** Restored LoRA rows no longer share IDs and mutate as one row.
- **Fixed:** Wildcard reroll counts are reflected in the displayed image count,
  queue cap, and generated seed groups.
- **Improved:** Wildcard libraries can be edited directly instead of requiring
  manual file changes or delete-and-recreate workarounds.
- **Improved:** ComfyUI startup is explicit, reducing first-launch confusion and
  unexpected GPU memory use.

## v0.30.8

### TL;DR - Setup After Updating

No additional models, custom nodes, migrations, or manual configuration are
required. Update normally, then new Power Prompter generations will use Umbra
UI's text-to-image output root automatically.

### Unified Prompter Outputs

- Moved Power Prompter's generated images from the legacy
  `Power Prompter Outputs` root to `Umbra UI/txt2img`.
- Preserved the established date, set, and style organization beneath the new
  root: `Umbra UI/txt2img/YYYY-MM-DD/Set N/<Style>`.
- Made the queue origin and selected TXT2IMG pipeline authoritative, preventing
  older saved cards, transferred controls, or pinned Umbra UI destinations from
  flattening or redirecting Power Prompter output.
- Updated the bundled Anima image workflow to use the unified output root.

### Fixes And Quality-of-Life Recap

- **Fixed:** Integrated Power Prompter jobs no longer lose their set and style
  subfolders when their generation controls carry Umbra UI output state.
- **Fixed:** Stale pinned-folder data can no longer override the Prompter's
  structured TXT2IMG destination.
- **Improved:** Power Prompter and Umbra UI now share one predictable image
  library root while retaining Prompter-specific organization.

## v0.30.7

### TL;DR - Setup After Updating

No additional models, custom nodes, migrations, or setup steps are required.
Update or extract the portable package normally. Existing `User` and `Tools`
content remains user-owned and is preserved by the updater.

### Unified Umbra UI Workspace

- Moved Power Prompter into Umbra UI as the dedicated **Prompter** workflow tab,
  positioned between text-to-image and image-to-image.
- Kept Power Prompter's queue, cards, presets, generation controls, and output
  ownership intact while removing the redundant standalone application entry.
- Improved workflow handoffs so prompt work and media refinement remain inside
  one consistent creation workspace.

### Extras Media Workflows

- Added dedicated **Image Watermark** and **Video Watermark** workspaces with
  live placement previews, nine anchor points, free placement, size, opacity,
  automatic output destinations, and serial-safe batch processing.
- Added complete operation presets for upscaling, image watermarking, video
  watermarking, and video-to-GIF conversion. Presets retain the selected
  watermark asset, placement, opacity, scale, export settings, output width,
  and destination where applicable.
- Added image export controls for long-edge resizing, PNG, JPEG, or WebP output,
  and quality selection, making clean public copies possible without PNG
  generation metadata.
- Added video-to-GIF batch conversion using the full source duration and source
  frame timing, with output width as the only conversion control.
- Added automatic `Upscaled`, `Watermarked`, and `GIF` subfolders beside each
  source when no custom destination is selected.
- Added Gallery context-menu routes for multi-selected images and videos to
  Upscale, Image Watermark, Video Watermark, and Video-to-GIF workflows.

### Media Reliability

- Made watermark placement use the source media's true aspect ratio in the
  preview and rendered output.
- Made video watermarking preserve the complete source duration, frame count,
  frame rate, and audio while applying the requested output width.
- Kept video batches strictly serial and image batches capped at 25 concurrent
  items to avoid unnecessary memory pressure.
- Improved missing-source failures so stale Gallery paths report the exact file
  that could not be resolved instead of failing without useful context.

### Fixes And Quality-of-Life Recap

- **Fixed:** Video watermarking no longer truncates clips during FFmpeg overlay
  processing.
- **Fixed:** Video watermark output retains source audio, frame rate, frame
  count, and duration.
- **Fixed:** Watermark placement and anchor previews now follow the true media
  dimensions for portrait, landscape, and video sources.
- **Fixed:** Extras no longer tries to process stale media from a different
  Umbra Studio root without identifying the missing source.
- **Improved:** Power Prompter is now part of the primary Umbra UI workflow bar.
- **Improved:** Every Extras operation can save and restore its complete working
  configuration.
- **Improved:** Gallery selections can be staged directly into the appropriate
  Extras batch workflow.
- **Improved:** Automatic per-source output folders remove repetitive folder
  selection while keeping generated media organized.

## v0.30.6

### TL;DR - Setup After Updating

No additional Umbra support-model download is required. Update or extract the
portable package normally. To use the new **NoobAI XL V-Pred** pipeline, place
a compatible NoobAI/NubeAI XL V-Pred checkpoint in ComfyUI's checkpoint model
folders, then select **NoobAI XL V-Pred** in Umbra UI or Power Prompter.

Umbra seeds the new bundled wildcard libraries into
`User/PowerPrompter/Wildcards` only when a same-named file does not already
exist. Existing custom wildcard files and edits are preserved.

### NoobAI XL V-Pred Pipeline

- Added a dedicated NoobAI XL V-Pred model family instead of reusing the
  Illustrious pipeline identity.
- Added locked text-to-image and image-to-image workflows with native
  `v_prediction` sampling and Zero Terminal SNR.
- Added NoobAI XL V-Pred compatibility across Power Prompter, Umbra UI
  text-to-image, image-to-image, inpainting, and Canvas generation paths.
- Added visible **V-PRED + ZSNR** resource status so the active prediction
  behavior is clear in generation controls.

### Power Prompter Wildcards

- Added seeded prompt wildcard expansion using `__wildcard-name__` tokens, with
  a new wildcard library shared by Power Prompter and Umbra UI prompt fields.
- Added bundled wildcard sources for poses, outfits, expressions, locations,
  cameras, lighting, colors, and optional adult poses and outfits.
- Added dedicated **Style Utility** and **Wildcard Utility** card creation flows.
- Added a visual Wildcard Utility Builder for selecting one or more random
  sources while preserving manually written fixed prompt text.
- Added **Create From Cards**, allowing a named wildcard to be built from
  selected Power Prompter cards or individual variants. Card groups expose
  clear Expand/Collapse controls, partial selection, variant names, and prompt
  previews.
- Made every queued prompt resolve its wildcard choices independently and
  deterministically from its queue seed and position.

### Prompt Agent And Tag Tools

- Added a persisted active-instruction selector to the Power Prompter Agent
  panel and applied it consistently to per-variant and complete-prompt
  enhancement.
- Improved Danbooru CSV grounding with conservative close-tag matching while
  preserving custom triggers, weights, embeddings, and LoRA syntax.
- Added one-click prompt cleanup for underscores, whitespace, commas, and
  duplicate tags in compact and expanded variant editors.

### Workflow Interoperability

- Kept Power Prompter's existing output destination when generation controls
  are transferred from Umbra UI, preventing outputs from being redirected into
  Umbra UI's folder layout.
- Removed the unfinished regional-conditioning experiment and its dormant
  backend, Canvas, inpainting, project, and pipeline capability code. Existing
  Canvas inpaint, outpaint, control-layer, and reference-layer workflows remain
  available.

### Fixes And Quality-of-Life Recap

- **Fixed:** Umbra UI generation-control transfers no longer overwrite Power
  Prompter's save destination.
- **Fixed:** Wildcards now resolve per queued generation instead of remaining
  as literal prompt tokens.
- **Fixed:** Danbooru agent enhancement now follows the instruction explicitly
  selected in Power Prompter.
- **Improved:** Users can create reusable wildcard libraries directly from
  complete cards or carefully selected individual variants.
- **Improved:** Wildcard selection now has visible group state, variant
  previews, and clear Expand/Collapse badges.
- **Improved:** Removed the incomplete regional-conditioning surface rather
  than shipping a misleading or unreliable generation control.

## v0.30.5

### TL;DR - Setup After Updating

**Umbra UI Video is now marked Beta.** It is ready for feedback, but advanced
or production-specific video work may still be better served by a custom
ComfyUI workflow. MiniMax H3 users should update managed ComfyUI from
**Neural Hub**, then run `Install-Umbra-UI-Models.bat` on Windows or
`./install-umbra-ui-models.sh` on Linux and select **MiniMax H3**. Install the
optional RTX video resources only when using NVIDIA RTX VSR or frame
interpolation.

### MiniMax H3 Video Pipeline

- Added explicit MiniMax H3 video and audio sigma-shift controls, defaulting
  to video shift `10` and audio shift `5`.
- Added staged video post-processing: model or Lanczos upscale can run before
  NVIDIA RTX Video Super Resolution, with the requested output size preserved.
- Added the MiniMax H3 image-to-video workflow's accelerated attention and
  cache topology to Umbra-managed pipeline generation.
- Marked the Umbra UI Video workspace with a visible **Beta** tag so its
  current feedback-stage status is clear before entering the workflow.

### Fixes And Quality-of-Life Recap

- **Fixed:** MiniMax H3 video and audio shift settings are now included in the
  dispatched ComfyUI workflow.
- **Fixed:** RTX VSR can follow the selected model/Lanczos video upscale stage
  instead of replacing it.
- **Improved:** Video output sizing now keeps the requested final resolution
  while sampling at the lower post-process base resolution where appropriate.

## v0.30.4 - Hotfix

### TL;DR - Setup After Updating

No additional model downloads are required for this update. **Agent Settings
is still work in progress**: Hermes/Ollama provider selection, model catalogs,
thinking levels, and persistence are present for testing but may still need
polish and should not be treated as a finalized production workflow.

### Agent Settings Work In Progress

- Added provider-aware model catalog refresh for Ollama and Hermes.
- Added selectable thinking levels where the selected provider/model supports
  them.
- Improved preservation of the server-provided model catalog when a refresh is
  unavailable.

### Fixes And Quality-of-Life Recap

- **Fixed:** Switching agent providers now refreshes the selected provider's
  model catalog instead of only refreshing Ollama.
- **Improved:** Agent model selection remains available when a provider refresh
  temporarily returns no models.

## v0.30.2

### TL;DR - Setup After Updating

No additional downloads or model setup are needed. Update normally, then open
**Umbra UI > Canvas**. Canvas Studio is available in every regular portable
installation; no URL flag or developer setting is required.

### Canvas Studio Visibility Hotfix

- Restored Canvas Studio as a permanent Umbra UI workspace tab in portable,
  desktop, tablet, and remote-capable installations.
- Removed the temporary development-only gate that incorrectly required
  `canvas-revival=1` or a browser-local flag to display Canvas.

### Fixes And Quality-of-Life Recap

- **Fixed:** Canvas Studio no longer disappears from normal release builds.

## v0.30.1

### TL;DR - Setup After Updating

MiniMax H3 video generation needs the current managed ComfyUI release and its
official model resources. From the extracted `Umbra Studio` folder, first use
**Neural Hub > Update ComfyUI**. Then run `Install-Umbra-UI-Models.bat` on
Windows or `./install-umbra-ui-models.sh` on Linux and choose **MiniMax H3**.

The optional H3 package is approximately **39.55 GB** and installs the H3 INT8
ConvRot diffusion model, the Qwen3-VL 32B text encoder, and H3 video and audio
VAEs in the correct ComfyUI model folders. It is required only for MiniMax H3
text-to-video or image-to-video, not for existing Umbra video pipelines.

### MiniMax H3 Video

- Added native MiniMax H3 text-to-video and image-to-video pipelines using
  ComfyUI's official H3 nodes and workflow structure.
- Added first-frame and first-plus-last-frame image guidance, including
  native 24 FPS output and duration controls from 5 to 15 seconds.
- Added the official MiniMax H3 INT8 ConvRot profile to the Umbra UI model
  installer, with pinned sources, byte-size validation, and SHA-256 checks for
  all four required H3 resources.
- Kept H3-specific controls honest: LTX Director, chained extension, video
  denoise, tiled VAE, and unsupported guide modes remain unavailable when H3
  is selected.
- Updated the managed ComfyUI integration to the native H3-capable `0.30.0`
  release and refreshed the required `comfy-kitchen` dependency path.

### Fixes And Quality-of-Life Recap

- **Fixed:** MiniMax H3 image-to-video no longer retains an invalid optional
  last-frame path during first-frame-only generations.
- **Fixed:** H3 video graphs now identify their locked Umbra pipeline and
  validate their native H3 conditioning role correctly before dispatch.
- **Improved:** H3 generation outputs preserve the requested aspect ratio,
  duration, frame rate, and audio/video decode flow in a single portable
  Umbra-managed workflow.

## v0.23.0

### TL;DR - Setup After Updating

Canvas Studio can generate with your existing supported checkpoints. Its new
model-specific **Control** and **Reference** layers need optional resources that
are not bundled in the portable ZIP:

1. From the extracted `Umbra Studio` folder, run
   `Install-Umbra-UI-Models.bat` on Windows or
   `./install-umbra-ui-models.sh` on Linux.
2. Select only the Canvas packs for the model families you use:
   - **Canvas Control - Anima:** Anima LLLite inpaint and pose models (~89 MB).
   - **Canvas Control - Qwen Image:** InstantX inpaint ControlNet (~4.23 GB).
   - **Canvas Control - Z-Image Turbo:** Union ControlNet (~6.71 GB).
   - **Canvas Reference - SDXL:** IP-Adapter plus CLIP Vision (~3.23 GB).
   - **Canvas Reference - FLUX.1:** FLUX Redux plus SigLIP (~986 MB).
3. For Anima Control, install or update managed ComfyUI from Umbra's Neural Hub
   so the required latest `ComfyUI-Anima-LLLite` custom node is present.

These downloads are only required for their matching Canvas Control or
Reference workflow. Users who do not use those layers can skip them. Review the
installer's license and large-download notices before confirming a pack.

### Canvas Studio Revival

![Umbra Studio Canvas Studio](https://raw.githubusercontent.com/Nocturne-Ai-Labs/Umbra-Studio/main/.github/screenshots/canvas-studio-v0.23.0.png)

- Reintroduced Canvas Studio as a focused AI compositing workspace backed by
  Umbra UI and ComfyUI, with projects, editable image layers, mask layers,
  control layers, reference layers, and durable per-region generation state.
- Added movable and resizable generation regions for fresh generation,
  inpainting, overlap-aware outpainting, and expanding artwork beyond the
  current image bounds without treating the entire workspace as one flat image.
- Added preset aspect ratios and manual generation-region resolutions, 8-pixel
  grid snapping, alignment assistance, canvas pan and zoom, layer transforms,
  undo and redo, and visible keyboard-shortcut labels.
- Added automatic live sampling previews inside the active generation region so
  progress is visible directly where the result will be composited.
- Added alpha-aware source masking for transparent artwork and logos, including
  an inverted-alpha workflow that preserves the visible source while generating
  around it.
- Added focused dual sidebars for model, prompt, generation, inpaint, Hires Fix,
  and detailer controls while keeping nonessential shape, gradient, polygon,
  and color-picking tools out of the current user-facing scope.

### Canvas Control And Reference Resources

- Added optional Canvas resource profiles to the interactive Umbra UI model
  installer for Anima LLLite inpaint and pose control, Qwen inpaint control,
  Z-Image union control, SDXL IP-Adapter reference conditioning, and FLUX Redux
  reference conditioning.
- Added pinned filenames, sizes, checksums, source links, license labels, and
  large-download notices for every new Canvas control and reference resource.
- Added managed installation and update support for the latest
  `ComfyUI-Anima-LLLite` custom node required by the Anima Canvas adapters.
- Moved the existing SDXL reference resource into the unified requirements
  manifest so every optional Canvas dependency is selected from the same model
  family installer on Windows and Linux.

### Model Selection And Interface Polish

- Unified the Umbra UI and Power Prompter model browsers, including model-folder
  subdirectories, thumbnails, metadata, and consistent selection behavior.
- Model selection now applies the correct checkpoint, diffusion, UNet, or GGUF
  source automatically, removing the separate model-source selector and a
  common source-mismatch failure mode.
- Replaced native select menus across the application with Umbra's consistent
  context-menu-style selector for clearer keyboard, mouse, and touch use.
- Improved Power Prompter's all-cards drag targets and reordering reliability,
  removed the redundant active-prompt handoff control, and increased alert
  playback gain so completion sounds remain audible at normal system volume.

### Packaging And Release Hygiene

- GitHub releases now publish only the Windows BAT and Linux portable ZIPs;
  internal model manifests remain inside each package and are no longer exposed
  as separate JSON download assets.
- Expanded package validation for Canvas model profiles, required custom-node
  integration, portable launchers, and repository-ready source generation.

### Fixes And Quality-of-Life Recap

- **Fixed:** Selecting a model from the browser now applies its actual source
  type automatically, preventing checkpoint, diffusion, UNet, and GGUF source
  mismatches after switching models or pipelines.
- **Fixed:** Power Prompter's all-cards view now has dependable drag activation
  zones, making card reordering respond consistently on the first attempt.
- **Improved:** Umbra UI and Power Prompter now share the same polished model
  browser, including subfolders, thumbnails, metadata, and selection behavior.
- **Improved:** Native drop-downs were replaced app-wide with Umbra's consistent
  context-menu-style selector for clearer mouse, keyboard, and touch use.
- **Improved:** Completion alerts are substantially louder, and the redundant
  active-prompt handoff control was removed from Power Prompter.
- **Improved:** Canvas generation progress appears automatically inside the
  active region, while its focused sidebars keep generation, inpaint, Hires Fix,
  and detailer controls accessible without unrelated drawing-tool clutter.

## v0.22.8

### ComfyUI Auto-Start Hotfix

- Fixed the global `Launch ComfyUI on startup` setting being persisted but never
  dispatched during Umbra Studio startup.
- Added a delayed backend-owned launch after Umbra binds its server, preserving
  responsive startup while using the same managed portable ComfyUI lifecycle as
  the workspace Launch control.
- Added isolated auto-launch handling so a failed optional backend cannot block
  Umbra Studio startup or other configured startup work.

## v0.22.7

### Power Prompter LoRA Handoff Hotfix

- Fixed Gallery and filmstrip `Send parameters to TXT2IMG` handoffs omitting
  LoRAs whose syntax was stored inside individual Power Prompter card segments
  rather than the combined positive prompt.
- Restored the complete Umbra UI LoRA stack with the original model and CLIP
  strengths while keeping modular prompt fields clean and preventing duplicate
  LoRA application.
- Added extension-aware LoRA catalog matching so Power Prompter syntax such as
  `Anima/Styles/model` resolves to installed files such as
  `Anima/Styles/model.safetensors` instead of being silently discarded.
- Preserved unresolved receipt LoRAs in the handoff state so temporarily stale
  model catalogs cannot erase generation metadata.

## v0.22.6

### Updater Recovery Hotfix

- Fixed the standalone updater remaining permanently stuck on `Stopping Umbra
  Studio` after an interrupted update, reboot, or updater crash.
- Added automatic recovery for abandoned active states so a dead update becomes
  a clear, retryable failure instead of disabling the updater indefinitely.
- Moved Umbra shutdown ownership into the detached external update worker. The
  update request and worker now exist before shutdown begins, closing the handoff
  gap that could leave no worker, request, or failure log behind.
- Added session heartbeats for the updater and worker so Windows PID reuse after
  a reboot cannot be mistaken for a still-running update.
- Added exact-process shutdown safeguards. A standalone updater refuses to
  replace application files when an unknown Umbra listener is still active.
- Reduced abandoned updater workspace retention to one minute while preserving
  any session with a live heartbeat, preventing old release archives and bundled
  runtimes from accumulating under `User/Cache/UmbraUpdater`.

## v0.22.5

### Power Prompter Resolution Distribution

- Added an optional weighted resolution distribution for Power Prompter queues
  with up to five independently configurable aspect ratios or custom sizes.
- Added queue-wide and per-batch distribution modes while keeping every mixed
  resolution as its own ComfyUI job, avoiding invalid mixed latent batches.
- Preserved logical prompt totals while assigning deterministic resolution
  targets across prompts, seeds, sets, output folders, and generation controls.

### PPUID Restore And Gallery Metadata

- Added durable, deduplicated Power Prompter receipts under the user's data
  folder so a PPUID can restore the exact cards, sets, pipeline, checkpoint,
  LoRAs, generation controls, style, and utility state used for an image.
- Added a prominent `Load from PPUID` action to Power Prompter's Files panel and
  an API lookup for restoring images even when their original folder is closed.
- Added automatic receipt backfilling when older compatible images are inspected
  in the Gallery.
- Added a copyable PPUID field and combined/modular positive-prompt views to
  Gallery details, including the original card badges and LoRA syntax chips.
- Extended Umbra UI image metadata and handoffs so compatible generations retain
  their modular prompts, LoRA stack, resources, seed, model family, and PPUID.

### Power Prompter Editing And Handoffs

- Added direct generation-control handoff from Power Prompter to Umbra UI
  TXT2IMG, IMG2IMG, or Inpaint.
- Made enabled variant ordering independent per set, with predictable insertion
  and movement instead of inheriting stale positions from another set.
- Fixed expanded-editor suggestions so selecting one replaces the partial token
  currently being typed instead of appending after it.
- Reworked the desktop card navigator to use the full row, summarize enabled
  variants, and retain fast selection and drag reordering for larger card files.

### Inpaint Source Replacement

- Added an optional `Replace original after accept` workflow for Gallery and
  output images, matching IMG2IMG's source-replacement flow.
- The accepted full-resolution inpaint is stitched before replacement, refreshes
  Gallery and filmstrip metadata immediately, and keeps a recovery copy.
- Inpaint outputs now carry complete Umbra/Power Prompter generation metadata for
  later restoration and cross-workspace handoff.

### Queue And Preview Performance

- Separated high-frequency generation progress from the heavier Power Prompter
  editor state so thousand-prompt queues no longer repaint the full editor on
  every progress event.
- Fixed expanded Queue Manager rows overlapping after completed prompts leave a
  running group by remeasuring virtual rows and removing stale expansion state.
- Added a global option to disable live generation frames in the filmstrip while
  keeping completed outputs visible, reducing duplicate preview work during
  large queues.

## v0.22.4

### Umbra UI LoRA Controls

- Aligned Umbra UI LoRA tokens with Power Prompter's complete syntax format:
  `<lora:name:model_strength:clip_strength>`, including when both strengths
  are the same.
- Rebuilt the Umbra UI LoRA stack cards with preview thumbnails, explicit
  model and CLIP strength controls, and precise `0.05` increment buttons.
- Persisted LoRA preview metadata from the model browser so LoRA cards remain
  identifiable across TXT2IMG, IMG2IMG, and Inpaint workflows.

## v0.22.3

### Updater Shutdown Hotfix

- Removed automatic Umbra Studio relaunching after both successful and failed
  update attempts. The updater now finishes independently and asks the user to
  start Umbra Studio manually.
- Removed the post-update health wait that could leave a blank launcher
  terminal, a hung Bun process, or an unavailable application port.
- Replaced the updater's `Open Umbra` action with a clean `Close updater`
  action that cannot interrupt an active installation.
- Added Windows and Linux package gates that reject updater bundles if an
  automatic relaunch path returns.

## v0.22.2

### Model Installer Hotfix

- Fixed the packaged model-requirements installer resolving ComfyUI beneath
  `resources/app/Tools/ComfyUI` instead of the portable installation's root
  `Tools/ComfyUI` folder.
- Added startup diagnostics for missing, quarantined, or non-runnable bundled
  Bun runtimes and missing installer scripts.
- Kept interactively opened Windows installer terminals visible after success,
  cancellation, or failure so errors and exit codes can be read.
- Added a release gate that executes the packaged Windows installer and verifies
  that its resolved model destination is the root ComfyUI installation.

## v0.22.1

### Model Installers

- Made `Install-Umbra-UI-Models.bat` open the complete interactive image-model
  prerequisite selector instead of the separate core support-model downloader.
- Added explicitly named Windows and Linux support-model launchers for the
  detailer, SAM, upscaling, interpolation, and reference-conditioning packs.
- Added bounded remote-source validation for every model requirement without
  downloading the complete weights.
- Made cancellation discard the entire incomplete download instead of retaining
  resumable partial model data. Valid size/hash matches are kept, while invalid
  existing files are replaced from byte zero.

## v0.22.0

### BAT-First Windows Release

- Replaced the Windows EXE release with a BAT-only portable package that starts
  Umbra through the bundled Bun runtime.
- Removed the native Windows launcher compiler and executable from the source,
  package builder, release workflow, and release archive.
- Changed the Windows release asset to
  `Umbra-Studio-v0.22.0-Windows-x64-BAT.zip` so legacy EXE updaters cannot
  mistake the launcher transition for an in-place compatible update.
- Made BAT the preferred launcher when an older executable is also present,
  while retaining EXE detection solely for migration from older portable builds.
- Existing EXE installations require a one-time manual migration: extract the
  v0.22.0 BAT package and move the previous `User` and `Tools` folders into its
  `Umbra Studio` folder. Future BAT releases can then use Umbra Updater normally.

## v0.21.10

### Windows Startup And Updating

- Moved update downloads, extraction, rollback backups, logs, and worker files
  under `User/Cache/UmbraUpdater` inside the Umbra Studio installation.
- Replaced hidden external PowerShell cleanup with Umbra-owned cleanup after
  the standalone updater exits, including recovery of abandoned sessions.
- Replaced the large Bun-compiled Windows launcher with a lightweight native
  bootstrapper that starts Umbra through the verified bundled Bun runtime.
- Preserved the active Umbra listener port across updater-controlled restarts
  instead of silently falling back to the default port.
- Made unattended updater restarts own the real Bun launcher process and
  removed the unreachable terminal pause that could leave Bun running after
  Umbra had shut down.
- Added package guards that prevent the standard Windows release from silently
  regressing to the former packed launcher.

## v0.21.9

### Generation And Pipeline Polish

- Added optional tiled VAE encode/decode controls to TXT2IMG, IMG2IMG, and
  Inpaint for lower-memory image workflows.
- Preserved detailer stages and per-pipeline model/resource selections while
  switching image pipeline families.
- Fixed live generation previews after changing pipelines so progress images
  continue updating before the final output completes.
- Added an explicit Invert Mask action to the Inpaint editor.

### Mobile Umbra UI

- Moved the mobile generation-preview and Inpaint-editor launcher into normal
  scroll flow beneath the generation controls.
- Fixed the preview launcher covering Generate Image and Generate Inpaint near
  the bottom of phone workspaces.

### Packaging

- Added interactive Windows and Linux model-requirement installers for shared
  VAEs and text encoders used by supported image-model families. Downloads are
  verified and placed directly into the appropriate ComfyUI model folders.
- Added the model-requirement manifest to clean portable packages and release
  assets so optional prerequisites can be inspected independently.
- GitHub releases continue to publish the established Windows EXE archive;
  BAT-first packaging remains maintained as an emergency/manual option but is
  no longer uploaded as a normal release asset.

## v0.21.8

### Portable Python Pip Repair Hotfix

- Fixed portable ComfyUI setup when a partially created virtual environment
  contains Python but is missing its `pip` module.
- Umbra now verifies and repairs `pip` with Python's offline `ensurepip`
  bootstrap before installing PyTorch, requirements, custom-node packages, or
  SageAttention dependencies.
- Added the same protection to AI-Toolkit, Umbra's Python helper environment,
  and portable Python runtime provisioning.

## v0.21.7

### Portable ComfyUI Setup Hotfix

- Fixed managed ComfyUI and AI-Toolkit setup when an existing virtual
  environment is named `env` or `.venv` instead of `venv`.
- PyTorch and requirements installation now invoke the discovered virtual
  environment Python executable directly, so a separately installed system
  Python is not required.
- Replaced setup-console glyphs with portable ASCII output to keep Windows
  setup logs readable across console code pages.

## v0.21.6

### German Localization

- Added German (`Deutsch`) as a selectable Umbra Studio language across Global
  Settings, the mobile interface, onboarding, and the standalone setup utility.
- Localized the static interface catalog and dynamic UI labels while preserving
  product names, model identifiers, file paths, prompts, and user-authored data.
- Added German localization coverage and a static catalog audit to help keep
  future interface work ready for translation.

### Reliability And Workflow Polish

- Persisted Umbra UI image controls in the portable User configuration so
  updates keep a creator's selected resources, LoRAs, generation settings,
  detailer pipeline, Hires Fix, and output-upscale preferences intact.
- Improved the Power Prompter card overview so enabled variants remain visible
  and easier to review when a project contains many cards.
- Hardened shutdown supervision for Umbra-owned processes so the launcher and
  updater can recover more reliably when a managed Bun server does not exit
  cleanly.

## v0.21.5

### Mobile Gallery And Notifications

- Made the phone Gallery chrome slide away during a downward media scroll and
  return on an upward scroll or at the top, giving the media grid more usable
  screen space without losing its controls.
- Replaced transient error-only feedback with a persistent session Issues
  center. Desktop exposes it from the sidebar; phone mode keeps errors out of
  the workspace, surfaces an unread badge in More, and adds a restrained
  attention pulse until issues are reviewed.
- Grouped repeated errors in the Issues center so a failing action does not
  stack duplicate notifications over the application.

### Defaults And Repository Hygiene

- Changed the optional Eyes detailer stage to ship disabled, so a fresh setup
  does not report a missing user-supplied model before generation starts.
- Kept existing users' explicitly enabled optional Eyes detailer setting intact
  during default migration.
- Excluded internal test sources from generated repository-ready trees and
  ignored future `.test.*` files in the public repository checkout, including
  removal of test-only commands that would otherwise reference omitted files.

## v0.21.4

### Agent And Prompt Workflows

- Kept Hermes prompt enhancement inside one reusable conversation instead of
  creating a new Hermes chat for every request.
- Added explicit agent model selection, connection guidance, reusable
  instructions, and prompt drafts to the shared Global Settings agent panel.
- Added Power Prompter agent controls for enhancing individual variants or
  complete generated prompts before queue submission.
- Added default Anima and SDXL instructions that ground agent output in the
  user's Danbooru CSV libraries and request valid tag-style prompts.

### Data Forge And Gallery Reliability

- Expanded Data Forge source authentication and validation for Gelbooru,
  Rule34, and e621 while keeping credentials in user-owned configuration.
- Added pause, resume, and stop controls to dataset generation and optional
  Japanese and Simplified Chinese tag localization.
- Improved trash media resolution so Gallery thumbnails and previews continue
  to load from their actual trash locations.
- Hardened missing-file and stale-media handling across Gallery operations.

### Power Prompter Polish

- Restored mobile card creation and improved mobile model-selection behavior.
- Added reusable default detailer prompt concatenation settings to packaged
  Power Prompter cards and generation controls.
- Improved prompt search, agent instructions, CSV grounding, and queue prompt
  construction across editor and generated variants.

### Typography And Packaging

- Normalized typography metrics so System, Serif, Retro, Mono, and Display
  choices render at comparable perceived sizes.
- Added a persistent Text Size stepper in Theme Studio with 85% to 140% sizing
  in five-percent increments, including Gallery theme propagation.
- Updated packaging, credits, localization catalogs, and regression coverage
  for the included agent, Data Forge, Gallery, and Power Prompter changes.

## v0.21.3

### Mobile Settings And Model Selection

- Redesigned Global Settings as a full-screen phone workspace with a compact
  section selector, touch-friendly controls, a stable action footer, and no
  horizontal clipping across General, Storage, Theme Studio, ComfyUI, System
  Monitor, or Advanced settings.
- Reworked Power Prompter checkpoint and LoRA selection for mobile with
  full-screen pickers, responsive model cards, visible confirmation actions,
  and the same thumbnail catalog behavior used by Umbra UI.
- Prevented phone model pickers from summoning the software keyboard until the
  user explicitly selects search.

### Umbra UI Agent Controls

- Rebuilt the Umbra UI agent settings modal for narrow screens with
  phone-native tab scaffolding, stacked configuration panes, larger actions,
  and reliable scrolling.
- Added focused regression coverage for the mobile Global Settings, Power
  Prompter model pickers, shared model catalog, and agent settings layouts.

## v0.21.2

### Umbra Remote Mobile Polish

- Redesigned checkpoint and LoRA selection for phone layouts with full-screen
  pickers, touch-friendly model cards, folder filtering, stable action bars,
  and responsive thumbnail presentation.
- Prevented mobile model pickers from opening the software keyboard
  automatically while preserving search when the user explicitly selects it.
- Fixed the mobile ComfyUI management workspace crash caused by a missing UI
  helper, while keeping ComfyUI itself desktop-only.
- Improved Gallery touch navigation so double-tap and swipe gestures no longer
  fight browser zoom or leave the mobile client in a broken interaction state.

### Power Prompter And Queue Controls

- Restored Power Prompter's mobile card actions, including cycle, shuffle,
  variant creation and deletion, card rename/copy/cut/delete, and set
  randomization controls.
- Added compact mobile sheets for card actions and card controls so the full
  toolset remains available without crowding the active card.
- Changed the mobile Queue Manager header and progress summary to scroll with
  the queue list, reclaiming screen space while keeping them available when
  the user returns to the top.

## v0.21.1

### Standalone Setup

- Replaced the startup-blocking first-run wizard with an optional standalone
  setup utility that runs independently from Umbra Studio on
  `127.0.0.1:8215`.
- Added `UmbraSetup.bat` for Windows and `umbra-setup.sh` for Linux, using the
  bundled Bun runtime without starting Umbra, ComfyUI, AI Toolkit, or the
  Gallery service.
- Added preferred-language selection with atomic settings persistence for
  English, Japanese, Simplified Chinese, and Korean.
- Added guided installation and live output for the Data Forge WD tagger and
  natural-language caption model pack.
- Added guided installation and verification for Umbra UI core support models
  through the managed ComfyUI installation.
- Added launch and close actions so users can finish setup and enter Umbra
  without leaving a background setup service running.

### Startup And Remote Reliability

- Removed the first-run gate from the React application so normal startup and
  browser refreshes open Umbra directly.
- Removed the obsolete global setting that could force the setup wizard on
  every launch.
- Made the compatibility onboarding endpoint always report setup complete so
  stale remote clients cannot be redirected into the retired migration flow.
- Removed the unused in-app first-run wizard component and its startup-time
  network dependency.
- Kept language selection available later from Global Settings.

### Packaging And Documentation

- Added the standalone setup app, page, and platform launchers to Windows,
  Linux, and clean repository-source packaging.
- Added package verification and tests that reject releases missing the setup
  service or launcher.
- Replaced the previous-build migration walkthrough with the standalone setup
  and updater workflow. Umbra Updater remains responsible for preserving the
  active `User/` and `Tools/` directories during upgrades.

## v0.21.0

### Umbra Director

- Added a dedicated LTX multi-shot director for building one generated video
  from individually timed shots with independent prompts and optional reference
  images.
- Added per-shot duration controls in seconds while preserving a separate
  project frame-rate selector and exact frame calculations for LTX.
- Added agent-assisted prompt enhancement for individual shots, shot
  reordering, review details, and drag-and-drop media intake from Gallery and
  the filmstrip.
- Kept Director dispatch distinct from ordinary TXT2VID, IMG2VID, first/last
  frame, and middle-frame generation so incompatible controls are not mixed
  into the graph.
- Added an Umbra-owned storyboard compiler and runtime contract rather than
  depending on a third-party director node or API.

### Extended Video

- Added sequential LTX continuation for one to twelve clips, producing videos
  up to two minutes long from a single reviewed queue submission.
- Added optional IMG2VID starting-frame support while retaining a TXT2VID start
  when no image is selected.
- Made every continuation use the exact decoded last frame from the previous
  clip, with independent prompts and durations for each segment.
- Added backend-owned continuation staging, progress reporting, cancellation,
  failure recovery, final MP4 assembly, and cleanup of temporary handoff media.
- Completed a real twelve-clip acceptance run that produced a valid 120.5
  second, 24 FPS H.264 video with all clips generated and joined successfully.

### Video Workflow Polish

- Added explicit video-model selection and clearer separation between LTX, Wan,
  Director, Extended, and ordinary video generation flows.
- Reworked source sizing so image and video inputs drive the generated aspect
  ratio and target-size calculation without requiring manual width and height.
- Improved the video review queue with correctly contained playback, reference
  media, prompts, generation settings, edit-and-requeue actions, and a clear
  control for completed review entries.
- Added context-aware seconds, frames, FPS, source-media, and post-processing
  controls while keeping unsupported settings disabled for the active flow.

### Prompt And Workflow Handoffs

- Added per-field prompt history and undo/redo behavior so restored history or
  agent output cannot permanently overwrite prompt text being edited.
- Added generation-control transfer from Umbra UI TXT2IMG to Power Prompter.
- Preserved Power Prompter card segments when sending prompts into Umbra UI
  instead of flattening every card into one positive-prompt field.
- Restored prompt search to the main Power Prompter editor and kept searched
  variant highlighting available in both editor and preset modes.
- Replaced legacy LoRA drag insertion with click-to-copy token actions across
  Umbra UI and Power Prompter.

### Media And Remote Access

- Rebuilt Gallery and filmstrip context menus with compact primary actions and
  nested workflow destinations for Umbra UI image and video tools.
- Added Director-aware media drag handling and smarter source-type routing.
- Added a shared remote-access policy that keeps Umbra Remote disabled for new
  installations until the user enables it.
- Corrected Tailscale-only reporting and suppressed public forwarding details
  when private tailnet access is the active remote mode.
- Improved remote workspace status accuracy for connection, bind-address, and
  restart-required states.

## v0.20.9

### Power Prompter Agent Enhancement

- Added per-variant agent enhancement controls so individual card variants can
  be refined without changing unrelated prompt segments.
- Added complete-prompt agent enhancement before queue submission, processing
  each generated prompt independently while preserving the queue's exact
  ordering and group structure.
- Added visible enhancement progress, cancellation, timeout handling, and
  validation so a failed agent request cannot silently queue partial work.
- Preserved Power Prompter prompt metadata and segment boundaries through
  enhancement and queue dispatch.

### Updater Reliability

- Reworked the portable update transaction so the live `User/` and `Tools/`
  directories never move during an update.
- Limited transactional replacement and rollback to application-owned files,
  preventing Windows directory locks from aborting updates while gallery
  databases, models, or tool files are still held open.
- Preserved recovery compatibility with update transactions created by older
  builds.
- Removed the updater's legacy network-based cleanup delay.

### Portable Release Layout

- Wrapped Windows and Linux portable release contents in a single
  `Umbra Studio/` directory so extracting a release no longer scatters files
  into the selected destination.
- Kept the automatic updater compatible with the new wrapped archive layout.
- Added release regression coverage for both platform archives and nested
  updater payload discovery.

## v0.20.8

### Selective Agent Prompt Enhancement

- Added an agent toggle to every Umbra UI positive-prompt field so users can
  enhance only the subject, pose, environment, or other segments they choose.
- Added a single action that processes all enabled fields while preserving
  disabled style prompts, trained tokens, weights, LoRA syntax, and unrelated
  prompt segments.
- Prevented asynchronous agent results from overwriting a field that the user
  edited while enhancement was still running.
- Added field-role and generation context to enhancement requests while keeping
  the agent response limited to the selected field.

### Model And LoRA Browser

- Reworked the Umbra UI model picker into a responsive card browser with
  checkpoint and LoRA previews, trained-token counts, and clearer selection
  state.
- Added lazy preview metadata hydration, multiple rotating previews, video
  preview support, CivitAI thumbnail sizing, and local thumbnail overrides.
- Improved matching across model paths, filenames, extensions, and catalog
  aliases so existing Power Prompter metadata and thumbnails resolve reliably.
- Added regression coverage for model alias matching and preview behavior.

### Umbra UI Queue Controls

- Added `Skip` and `Stop All` controls for Umbra UI image and video queues.
- Kept queue controls scoped to Umbra UI requests so Power Prompter batches are
  not canceled accidentally.
- Made Skip interrupt the active ComfyUI generation after updating backend queue
  state, and made Stop All clear both the active request and remaining Umbra UI
  work.
- Added the same controls to mobile generation-preview drawers and a dedicated
  stop action for active inpainting samples.
- Added queue-target and control-state regression coverage.

### Release And Project Polish

- Added a confirmation step before Umbra Studio hands control to the standalone
  updater, clearly warning that Umbra Studio and ComfyUI will shut down.
- Added the official Ko-fi support button to Global Settings and the project
  README without loading Ko-fi's third-party widget script.

## v0.20.7

### Standalone Umbra Updater

- Replaced the in-app self-update lifecycle with a dedicated localhost updater
  page that remains available while Umbra Studio and its managed tools are
  stopped.
- Added `UmbraUpdater.bat` for Windows and `umbra-updater.sh` for Linux so the
  updater can be launched without starting Umbra Studio.
- Moved release selection, changelogs, package download, progress, failure
  reporting, relaunch, and temporary-workspace cleanup into the external
  updater service.
- Kept the existing transactional application swap, `User/` and `Tools/`
  preservation, rollback, package validation, and Umbra Nodes update checks.
- Reserved fixed local port `8214` for updater sessions and removed the
  in-app blank-page reconnect loop.
### Prompt History

- Added persistent Umbra UI prompt history for TXT2IMG and IMG2IMG submissions.
- Preserved exact multi-field prompt grouping, field labels, metadata, and
  intentionally empty field slots when saving and restoring prompts.
- Added per-entry field-count indicators, individual removal, manual saving,
  and a clear-history action.
- Made prompt restoration update only positive and negative prompt fields
  without changing the selected model, pipeline, seed, resolution, hires fix,
  detailers, or other generation settings.
- Stored shared prompt history in the portable `User/UmbraUI` directory so it
  survives application restarts and remains available to Umbra Remote clients.
- Reused the same normalized, bounded, and duplicate-resistant history model
  for inpainting project prompts.

### Generation Preview Polish

- Removed the sampling progress overlay from the generated image preview.
- Moved sampling progress and step counts into the compact queue status area
  beside the active generation position and prompt.
- Kept the mobile preview status and action controls separated with dedicated
  responsive layout selectors.

## v0.20.6

### Umbra UI Agent MCP

- Fixed legacy Umbra UI agent settings failing to load when they did not yet
  contain a generation timeout.
- Restored MCP authentication and connection setup for existing installations
  while preserving their saved access token.
- Added regression coverage for the default agent generation timeout and
  settings migration path.

## v0.20.5

### Updater Accuracy

- Fixed the sidebar `(+n)` badge so it counts only compatible releases that
  are strictly newer than the installed Umbra Studio build.
- Made portable version detection prefer the canonical packaged manifest in
  `resources/app` over stale root-level manifests.
- Added an independent frontend version check so a malformed backend count
  cannot turn the complete release history into available updates.
- Made unknown versions fail closed with no numeric badge instead of treating
  every published release as newer.

### Portable Root Cleanup

- Removed the `ComfyUI-Models`, `ComfyUI-Output`, and `ComfyUI-Nodes` root
  shortcuts from Windows and Linux packages.
- Removed shortcut creation and repair behavior from managed tool setup and
  backend actions.
- Updated Power Prompter to use the canonical `Tools/ComfyUI/models` paths
  directly.
- Added conservative cleanup for legacy junctions and symlinks while leaving
  ordinary folders untouched.

## v0.20.4

### Windows Self-Updater Recovery Hotfix

- Fixed the Windows launcher waiting for Enter after handing control to the
  external updater.
- Changed the visible Windows terminal wrapper to close with the launcher so it
  cannot keep the Umbra Studio application root locked during replacement.
- Fixed portable builds reporting their installed version as `0.0.0` by reading
  the packaged application manifest from `resources/app`.
- Hardened early rollback so `User/` and `Tools/` are restored immediately when
  the original application-root rename cannot begin.
- Added regression coverage for terminal release, packaged version detection,
  early rollback, and preservation of user data and installed tools.

## v0.20.3

### Umbra Remote Onboarding Hotfix

- Fixed established studios without an `onboarding.json` marker being mistaken
  for brand-new installations when opened through Umbra Remote.
- Added a one-time backend recovery path that recognizes persisted pre-wizard
  app settings and creates the completed onboarding marker for every client.
- Kept first-time setup enabled for genuinely clean installations and preserved
  the host-only boundary for language selection and migration.

## v0.20.2

### Portable Self-Updater

- Turned the version display at the bottom of the sidebar into a large,
  clearly styled updater button.
- Added a `(+x)` indicator showing the number of newer compatible releases
  available for the current platform.
- Added an in-app build browser with GitHub release changelogs, package
  details, manual refresh, download progress, and update status.
- Replaced the legacy configured-feed flow with direct discovery from the
  official Nocturne AI Labs GitHub Releases.
- Added a dedicated external Bun update worker so Umbra, ComfyUI, AI Toolkit,
  Gallery, and the launcher can shut down before application files change.
- Portable updates now install the complete platform package while preserving
  the existing `User/` and `Tools/` trees in the stable Umbra Studio root.
- Added release package version validation, SHA-256 verification when supplied
  by GitHub, ZIP path-traversal protection, and atomic update-state files.
- Added automatic Umbra Nodes synchronization from the public repository when
  a managed ComfyUI installation is present.
- Added automatic launcher restart, browser reconnection, fixed-port health
  validation, and rollback to the previous build when the new build cannot
  start successfully.
- Kept update behavior on Umbra's configured root and port without alternate
  ports, fallback servers, or partial source patches.
- Added cross-platform packaging checks and transaction tests proving that
  application replacement preserves personal data and can restore the previous
  build.

## v0.20.1

### Localization

- Expanded Japanese localization across the application shell, Umbra UI,
  Power Prompter, Gallery, Model Manager, Data Forge, Umbra Remote, onboarding,
  and Global Settings.
- Added app-wide Simplified Chinese localization with persistent first-run and
  Global Settings language selection.
- Added app-wide Korean localization with the same onboarding, settings, core
  workspace, and dynamic legacy-interface coverage.
- Added static localization audits and regression tests for Japanese,
  Simplified Chinese, and Korean while preserving prompts, filenames, model
  names, and other user-authored or technical content.

### Image Inspector

- Added natural-language caption model selection alongside WD Tagger analysis
  so inspected images can produce reusable generation-ready captions.
- Added direct handoff actions from Image Inspector to TXT2IMG, IMG2IMG,
  Inpaint, and IMG2VID while retaining compatible metadata and generation
  parameters.

### Portable Packaging

- Kept the Linux package focused on its native `start-umbra.sh` launcher while
  removing Windows-only launcher artifacts.
- Added packaging regression tests for the platform-specific launcher layouts.

## v0.20.0

### Release Theme

Umbra Studio `0.20.0` is the portable-workspace milestone. It brings the
first-run experience, migration lifecycle, localization foundation, release
updater, versionless install layout, mobile and remote work, and the latest
generation tooling into one clean release line.

This release includes the unreleased work developed after the public
`0.11.2` build. Existing users can migrate their `User` and `Tools` data from
an older portable build during first-run setup.

### First-Run Setup And Migration

- Added a first-run setup wizard with language selection and previous-build
  migration.
- Added English and Japanese localization foundations for onboarding, the
  application shell, navigation, boot status, and core Global Settings.
- Added a persistent language selector in Global Settings so the chosen
  language can be changed after setup.
- Added an Advanced setting to show the startup wizard again without flashing
  the wizard during ordinary reloads.
- Moved migration into a dedicated external Bun worker so the Umbra server and
  managed services can shut down before files move.
- Migration now moves `User` and `Tools` data instead of duplicating large
  models, reports file and byte progress, rewrites stored paths, and returns
  control to the launcher for restart.
- Added atomic migration request/state files, recovery logging, source-build
  validation, and explicit failure reporting under `Runtime/Migration`.
- Excluded stale Umbra Nodes copies during migration and reinstall the latest
  public Umbra Nodes source into migrated ComfyUI installations.

### Portable Layout And Updates

- Removed nested version folders from portable installs. `Umbra Studio` is now
  the stable application root on Windows and Linux.
- Added the current Umbra Studio version above the sidebar collapse control.
- Updated local no-bump and version-bump packaging to preserve `User` and
  `Tools` in the stable application root.
- Added a release-feed updater mode that compares semantic versions, downloads
  the platform package into protected staging, verifies an optional SHA-256,
  records recovery metadata, and preserves `User` and `Tools`.
- Kept source-checkout updating available for development installations.
- Expanded first-run discovery so legacy `v0.x` portable folders remain valid
  migration sources.

### Umbra Remote And Mobile

- Reworked phone layouts across Umbra UI, Power Prompter, Gallery, Model
  Manager, queue editing, presets, and remote administration.
- Added touch-sized controls, compact modal selectors, workspace-specific
  mobile navigation, and dedicated controls/results surfaces for generation.
- Removed desktop-only Data Forge, embedded ComfyUI, and Local Servers
  workspaces from the phone interface while retaining ComfyUI install, update,
  and launch controls.
- Added authenticated remote logout, trusted-device removal, and persistent
  Desktop, Tablet, and Mobile presentation selection.
- Corrected Tailscale online, Serve, restart-required, bind-address, IPv4, and
  IPv6 reporting.
- Reduced remote Gallery transfer overhead and preserved active workspace,
  folder, Power Prompter, and Umbra UI state across browser suspension or
  reload.

### Gallery And Media

- Removed Gallery pagination on desktop, tablet, and phone while retaining
  virtualized rendering.
- Fixed Media Viewer navigation so lazy loading no longer wraps at the first
  loaded window in large folders.
- Added nearby-media preloading and swipe transition feedback for mobile.
- Added consistent Opened-folder badges across presentation modes.
- Hardened thumbnail and full-media cache revisioning after deletion,
  regeneration, inpainting, IMG2IMG replacement, and source replacement.

### Umbra UI And Power Prompter

- Unified Power Prompter and Umbra UI around shared model-family pipeline
  definitions and generation controls.
- Added model-aware hires fix, ordered detailer stages, optional output
  upscaling, and compatible sampling/resource controls to Power Prompter.
- Preserved segmented Power Prompter card prompts when sending work to Umbra
  UI instead of flattening every card into one field.
- Added Umbra Power Prompter identity metadata (`ppuid`) so compatible images
  can restore segmented prompts, generation controls, model family,
  dimensions, and seed.
- Added Gallery and Filmstrip actions to restore Power Prompter state or send
  compatible generation parameters to Umbra UI.
- Added consistent seed increment choices of `+1`, `+100`, and `+1000` across
  TXT2IMG, IMG2IMG, Inpaint, and Video.
- Added configurable Agent Mode providers for Hermes, Ollama, LM Studio, and
  OpenAI-compatible local endpoints.

### Data Forge, Models, And Managed Tools

- Kept Data Forge dataset creation, tagging, captioning, model installation,
  and AI Toolkit integration inside the portable workspace.
- Added packaged manifests and platform installers for Data Forge captioning
  models and Umbra UI support models without committing personal model data.
- Kept AI Toolkit and ComfyUI as managed installations with their own
  environments and user-controlled model libraries.
- Made the public
  [Umbra Nodes repository](https://github.com/Nocturne-Ai-Labs/Umbra-Nodes)
  the single installation and update source for managed ComfyUI.
- Removed bundled Umbra Nodes payloads and duplicate example workflows from
  portable packages.

### Linux And Release Engineering

- Updated Linux portable packages to the official Bun `1.4.0` canary runtime
  and added a release gate that rejects older bundled Bun versions.
- Verified the versionless Linux package lifecycle in Docker, including
  executable permissions, runtime dependencies, clean packaging, and
  preservation of existing `User` and `Tools` data during in-place updates.
- Updated the clean repository builder and release workflow for versionless
  Windows and Linux archives.
- Kept generated checkpoints, LoRAs, VAEs, text encoders, personal datasets,
  API keys, outputs, installed tools, and other user runtime state out of the
  public repository and release source.

## v0.11.3

### First-Run Setup And Migration

- Added a first-run setup wizard with English and Japanese language selection.
- Added a portable-build migration flow that can inspect an older Umbra Studio
  folder and move/merge its `User` and `Tools` data into the current build
  without duplicating same-drive model files.
- Migrations now run in a separate worker after Umbra Studio and its managed
  services shut down, then relaunch the destination build when complete.
- Excluded all existing `Umbra-Nodes` folders from migration and reinstall the
  latest public Umbra Nodes version into migrated ComfyUI installations.
- Added atomic migration state, source-build validation, progress recovery, and
  migration logging under `Runtime/Migration`.
- Simplified migration to one external worker with one shutdown and one
  launcher-owned restart. The worker does not bind Umbra's port or run a port
  probe; the original launcher watches the migration state file, restarts the
  server in place, and lets the browser reconnect after it returns.

### Japanese Localization

- Added the shared localization provider, persistent `ui.language` setting, and
  Japanese translations for first-run setup, the application shell, primary
  navigation, boot status, and core Global Settings controls.
- Added an in-app language selector so users can change languages after setup.
- Added contributor documentation for extending the translation catalog and
  preserving the external migration lifecycle.

## v0.11.2

### Release Theme

Umbra Studio `0.11.2` is a focused remote-workflow and portability update. It
finishes the first serious mobile pass for Umbra Remote, removes Gallery
pagination boundaries, preserves workspace state across browser reloads, and
tightens the installation boundary between Umbra Studio and Umbra Nodes.

### Umbra Remote And Mobile

- Reworked the phone layouts for Umbra UI, Power Prompter, Gallery, and Model
  Manager around touch-sized controls, compact selectors, and vertical
  navigation.
- Added dedicated mobile controls and preview surfaces for Umbra UI workflows,
  including the inverse editor-first arrangement used by Inpaint.
- Replaced Power Prompter's horizontal card and set strips with modal selectors
  so phone gestures do not trigger accidental browser navigation.
- Added mobile-ready Power Prompter Cards, Presets, Queue, and Queue Editor
  views while removing preview/output clutter from the mobile queue.
- Added a focused mobile Model Manager with model/discovery tabs, folder and
  action sheets, touch-sized search, and compact model browsing.
- Kept Data Forge, embedded ComfyUI, and Local Servers out of the phone
  workspace while retaining mobile controls to install, update, and launch
  managed ComfyUI.
- Added remote device logout, device-forget behavior, and desktop/tablet/phone
  presentation switching.
- Corrected Remote status reporting for Tailscale connectivity, bind addresses,
  IPv4/IPv6 addresses, Serve state, and restart-required state.
- Reduced Umbra Remote media transfer overhead so large Gallery folders no
  longer generate excessive background traffic.

### Durable Workspace Resume

- Added per-device, per-presentation local workspace snapshots for desktop,
  tablet, and phone clients.
- Restored the active workspace and selected Local Server app after browser
  suspension or reload.
- Restored Gallery folder, sort, grouping, focus, and mobile Folders/Media mode
  before the first visible render.
- Restored Power Prompter file, panel, target set, search, filters, split,
  collapsed panels, and editor state.
- Restored Umbra UI image controls, prompt segments, model resources, LoRAs,
  seed, sampling, dimensions, hires fix, detailers, upscale, IMG2IMG, video
  prompt, and Inpaint mobile-panel state.

### Gallery And Media Viewer

- Removed Gallery pagination across desktop, tablet, and phone. Folder listings
  now expose the complete media collection while retaining virtualized
  rendering.
- Fixed Media Viewer navigation stopping at the currently lazy-loaded Gallery
  window. Arrow and swipe navigation can now move through the full folder.
- Added previous/next media preloading around the active mobile item for faster
  swipe navigation.
- Added a consistent Opened badge for the active Gallery folder on every
  presentation mode.
- Simplified the phone Gallery to a compact multi-thumbnail grid and improved
  swipe transition feedback.

### Umbra UI And Agent Mode

- Added configurable Agent Mode providers for Hermes, Ollama, LM Studio, and
  OpenAI-compatible local endpoints.
- Added saved provider, endpoint, model, temperature, token limit, timeout, and
  optional API-key settings with an in-app connection test.
- Improved generated-prompt cleanup so agent responses are sent directly to
  image or video pipelines without staging syntax or explanatory text.
- Added consistent seed increment choices of `+1`, `+100`, and `+1000` across
  TXT2IMG, IMG2IMG, Inpaint, and Video generation.
- Improved Power Prompter handoff so card segments remain separate Umbra UI
  prompt fields instead of being flattened into one prompt.

### Power Prompter Metadata

- Added Umbra Power Prompter identity metadata (`ppuid`) to generated media so
  Umbra can associate an image with the exact prompt/card state that produced
  it.
- Added Gallery and Filmstrip restore actions for compatible Umbra images.
- Preserved segmented prompts, generation controls, dimensions, model family,
  and seed when compatible media is sent to Umbra UI workflows.

### Umbra Nodes And Packaging

- Removed bundled Umbra Nodes payloads and duplicate example workflows from
  Windows and Linux portable builds.
- Made the public
  [Umbra Nodes repository](https://github.com/Nocturne-Ai-Labs/Umbra-Nodes)
  the single installation and update source used by managed ComfyUI setup.
- Added package validation that rejects a stale top-level `Umbra-Nodes` folder
  in repository-ready, Windows, or Linux outputs.
- Cleaned the Umbra Nodes repository package so runtime installs exclude tests,
  caches, empty dependency manifests, and development-only workflow examples.
- Kept Umbra UI pipeline definitions inside Umbra Studio instead of duplicating
  them in the custom-node repository.

## v0.11.1

### Hotfix

- Updated ComfyUI setup to install and update Umbra Nodes from the public
  Nocturne AI Labs repository:
  `https://github.com/Nocturne-Ai-Labs/Umbra-Nodes`.
- Fixed published-build ComfyUI verification so Umbra UI support model setup
  can find the packaged installer under `resources/app/scripts`.
- Preserved the bundled Umbra Nodes fallback for offline or failed GitHub
  installs, while preferring the latest public `main` branch during setup.
- Updated requirements documentation to point at the new Umbra Nodes repository.

## v0.11.0

### Release Theme

Umbra Studio `0.11.0` is a major usability and reliability update built on the
creative systems introduced in `0.10.5`. It focuses on making Umbra Remote
trustworthy on phones and tablets, preserving generation intent across the
application, and hardening long-running Gallery and Power Prompter workflows.

Canvas Mode remains a future project. It is intentionally not presented as a
finished feature in this release.

### Umbra Remote

- Reworked the Remote workspace to report live Tailscale state instead of
  stale or placeholder status.
- Corrected Tailscale online, Serve, restart-required, bind-address, IPv4, and
  IPv6 reporting.
- Added authenticated remote-device logout and "forget this device" behavior.
  Logging out revokes the active server session and clears both session and
  trusted-device cookies.
- Added persistent Desktop, Tablet, and Mobile layout selection to the remote
  login flow, regular sidebar, and mobile More menu.
- Hardened remote request classification so a `.ts.net` request forwarded by
  Tailscale Serve cannot inherit localhost trust from the loopback proxy
  connection.
- Improved private Local Server and managed-tool iframe routing for remote
  clients while keeping local apps mounted when switching Umbra workspaces.
- Reduced Umbra Remote transfer overhead through production asset
  minification, code splitting, compressed static assets, and remote-aware
  Gallery media delivery.

### Mobile Experience

- Rebuilt the phone shell around touch-sized controls, compact navigation, and
  an app-wide bottom navigation bar.
- Removed redundant workspace headers on phone layouts to return more vertical
  space to the active tool.
- Added denser Gallery grids designed to show multiple media thumbnails without
  forcing immediate scrolling.
- Added mobile Umbra UI control and result views, including a slide-up result
  surface for previews and completed media.
- Added mobile Power Prompter Cards, Presets, Queue, and Queue Editor layouts.
- Replaced horizontal card and set strips with selector buttons and focused
  single-card navigation, avoiding accidental Android and iOS back gestures.
- Removed generation previews and output clutter from the mobile Queue Manager
  so queued sets and groups remain the primary surface.
- Corrected mobile preset-selector clipping, card viewport sizing, bottom-safe
  spacing, and nested scroll behavior.
- Added touch-friendly Data Forge filters and dataset navigation controls.

### Power Prompter And PPUID

- Added PPUID metadata to Power Prompter PNG outputs. Each compatible image can
  carry a versioned, compressed snapshot of its originating card document,
  exact prompt segments, generation controls, queue identity, and workflow
  context.
- Added a content hash to PPUID snapshots so corrupted or mismatched embedded
  metadata is rejected instead of silently restoring incorrect state.
- Added "Restore Power Prompter State" actions to Gallery and Filmstrip context
  menus. Restore opens the originating document state without overwriting the
  source `.ppcards` file.
- Added structured handoff recovery so Style, Character, Pose, and other prompt
  segments can populate separate Umbra UI prompt fields.
- Added metadata handoff from compatible images into TXT2IMG, IMG2IMG, and
  Inpaint, including prompt, negative prompt, model family, dimensions,
  sampler, scheduler, CFG or guidance, seed, LoRAs, and resource selections.
- Added seed variation controls with `+1`, `+100`, and `+1000` increments.
- Improved atomic queue-group replacement when editing queued work so the
  replacement retains its intended position without leaving stale or duplicate
  groups behind.
- Hardened pause, update, resume, cancellation, requeue, and backend-owned
  remaining-row synchronization for long multi-set queues.
- Continued Power Prompter's transition onto the same capability-aware pipeline
  contracts used by Umbra UI, including shared generation controls, hires fix,
  ordered detailers, and optional final upscale behavior.

### Gallery, Filmstrip, And Media Viewer

- Fixed Media Viewer navigation across lazy-loaded folders. Arrow-key and next
  navigation now request additional pages and can travel from the first image
  to the true end of a large folder instead of wrapping at the initial loaded
  thumbnail batch.
- Hardened media identity and browser-cache invalidation when a file is
  deleted, replaced, regenerated, renamed, or reused at the same path.
- Corrected stale full-size media where the thumbnail was current but Media
  Viewer still displayed the previous file contents.
- Preserved original-source identity through Inpaint and IMG2IMG handoff chains
  so an explicit replace-source action targets the original generated file.
- Improved Filmstrip folder navigation and stabilized history ordering while
  its folder menu is open.
- Extended responsive Filmstrip and Media Viewer behavior for remote phone
  clients.

### Umbra UI Refinements

- Standardized fixed, random, increment, and decrement seed behavior across
  TXT2IMG, IMG2IMG, Inpaint, Video, and Extras.
- Added the `+1`, `+100`, and `+1000` increment selector to image, inpaint, and
  video generation surfaces.
- Added Power Prompter metadata recovery to Umbra UI handoffs so compatible
  images restore editable prompt structure and generation parameters.
- Improved compact submission choices when Power Prompter owns an active
  queue, while keeping ordinary Generate behavior uncluttered when it does not.
- Refined Inpaint result compositing and layer state so completed generations
  remain opaque, reusable, and available for continued IMG2IMG work.
- Improved Inpaint project persistence, source replacement, result handoff,
  mask and image-layer handling, and recovery from interrupted jobs.
- Preserved Umbra UI workspace state more consistently while changing modes or
  moving between Umbra workspaces.

### Runtime And Reliability

- Added explicit IPv4 and IPv6 listener-origin handling throughout launcher and
  remote URL generation.
- Replaced automatic alternate-port behavior with a clear startup failure when
  the configured Umbra port is occupied. Umbra now preserves its configured
  endpoint instead of silently changing ports and breaking Remote assumptions.
- Added a preflight listener check so occupied-port errors are reported before
  the server process is launched.
- Moved Windows recycle-bin operations out of the Bun server process and into
  a bounded filesystem worker, reducing the chance of native shell operations
  destabilizing or locking a long-running server.
- Improved managed ComfyUI iframe readiness, process ownership checks, update
  flow, and cleanup around stale processes.
- Added focused regression coverage for PPUID PNG chunks, restore handoffs,
  Gallery lazy navigation, remote/Tailscale state, IPv6 address formatting,
  seed variation, media handoffs, and inpaint recovery.

### Packaging And Repository

- Updated Windows and Linux portable packaging to `0.11.0`.
- Added an explicit publish-version override for controlled milestone builds.
- Production frontend builds now minify and split JavaScript and CSS, then emit
  Brotli and gzip variants for supported assets.
- Kept portable releases free of personal `User/` data, installed tools,
  checkpoints, LoRAs, API credentials, and local runtime state.
- Retained root-level Windows and Linux installers plus versioned manifests for
  Umbra UI support models and Data Forge caption models.
- Kept optional managed tools and user-selected generation models outside the
  core archive so users can install, update, or migrate them independently.

### Upgrading From v0.10.5

1. Close Umbra Studio, ComfyUI, AI Toolkit, and related terminals.
2. Extract `v0.11.0` into a new folder.
3. Copy only the old `User/` and `Tools/` folders into the new installation.
4. Run `Install-Umbra-UI-Models.bat` on Windows or
   `./install-umbra-ui-models.sh` on Linux to install or verify the current core
   support models.
5. Run `Install-Data-Forge-Models.bat` or
   `./install-data-forge-models.sh` if the Data Forge caption pack is not
   already present under the migrated `User/Models/` folder.
6. Start Umbra Studio and review the selected Umbra UI and Power Prompter model
   pipeline.
7. Remote browsers may need to sign in again if their trusted session was
   intentionally revoked or the old `User/Config/` was not migrated.

Do not copy an older `Runtime/`, `resources/app/`, launcher, or executable over
the new release. Platform-specific virtual environments should be reinstalled
when moving between Windows and Linux. Back up important `User/` data before
any migration.

## v0.10.5

### Release Theme

Umbra Studio `0.10.5` is a polish and release-readiness update built on the
initial `0.10.4` public release. It completes the support-model provisioning,
pipeline defaults, documentation, credits, and portable release flow needed to
use Umbra UI and Power Prompter without manually hunting down every helper
model.

### Added

- Added a checksum-pinned Umbra UI core support pack for face, hand, and person
  detailers, SAM ViT-B mask refinement, Real-ESRGAN x4plus upscaling, and RIFE
  4.26 frame interpolation.
- Added Windows and Linux support-model installers to every portable package.
- Added an optional SDXL reference-conditioning profile for IP-Adapter and CLIP
  Vision models.
- Added machine-readable Data Forge and Umbra UI model manifests to GitHub
  releases so users can inspect exact sources, revisions, sizes, and hashes.

### Improved

- Standardized compatible image and image-to-image pipelines on the
  permissively licensed Real-ESRGAN x4plus upscale model.
- Improved managed ComfyUI setup so the core support pack is installed and
  verified automatically while large generation checkpoints remain
  user-selected.
- Expanded dependency, model, custom-node, and creator credits, including the
  technologies used to build Umbra Studio.
- Clarified first-run requirements, optional AI Toolkit prerequisites, Linux
  native packages, and the latest-branch policy for managed custom nodes.
- Hardened Windows portable ZIP creation for Explorer and duplicate-download
  folder names.
- Updated tagged GitHub releases to publish curated notes from this changelog.

### Upgrading From v0.10.4

1. Close Umbra Studio, ComfyUI, AI Toolkit, and related terminals.
2. Extract `v0.10.5` into a new folder.
3. Copy only the old `User/` and `Tools/` folders into the new installation.
4. Run `Install-Umbra-UI-Models.bat` on Windows or
   `./install-umbra-ui-models.sh` on Linux to install or verify the new core
   support pack for an existing managed ComfyUI installation.

Do not copy an older `Runtime/`, `resources/app/`, launcher, or executable over
the new release. Platform-specific virtual environments should be reinstalled
when moving between Windows and Linux.

## v0.10.4 - Initial Public Release

### Migrating From an Earlier Portable Version

Existing users can migrate their installed tools and personal Umbra data into
the new portable version:

1. Close Umbra Studio, ComfyUI, AI Toolkit, and any related terminals.
2. Back up the existing installation.
3. Extract the new Umbra Studio release into a new folder.
4. Copy the old `User/` folder into the new installation to retain settings,
   datasets, outputs, Power Prompter files, and other user-owned data.
5. Copy the old `Tools/` folder into the new installation to retain managed
   ComfyUI and AI Toolkit installations, models, and tool-local environments.

Only migrate `User/` and `Tools/`. Do not copy an older `Runtime/`,
`resources/app/`, launcher, or executable over the new release. When moving
between Windows and Linux, reinstall platform-specific tools instead of
copying their virtual environments.

### Release Highlights

- Repacked the Windows portable archive with Explorer-compatible ZIP paths.
- Introduced the capability-driven Umbra UI generation pipeline system.
- Added shared Power Prompter pipeline controls, including hires fix,
  configurable detailers, and optional output upscaling.
- Expanded Umbra UI image, video, inpainting, and media handoff workflows.
- Expanded Data Forge dataset, captioning, search, and AI Toolkit integration.
- Added Windows and Linux x64 portable ZIP packages.
