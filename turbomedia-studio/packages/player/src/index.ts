export { SceneRenderer, type AssetUrlResolver, type ClipPreview, type LayerClipEnd, type RendererOptions } from './renderer';
export { DeformSurface, DEFORM_BACKENDS, WebGLMeshRasterizer, shelfLayout, drawMeshCanvas2D, triangleAffine, type DeformBackend, type DeformRenderPath, type DeformStats } from './deform';
export { FULL_RECT_SHAPE, shapeClipPath, shapeVertices } from './shape';
export { panelGeometry, scalePercentPath, type PanelGeometry } from './panel';
export { renderRough, roughStrokeGeometry, roughStrokeStyle, type RenderRoughOptions, type RoughShape, type RoughStrokeGeometry, type RoughStrokeStyle } from './rough';
export { HINOIA_LOGO_DATA_URI } from './brand';
export { COMIC_FONT_FAMILIES, EMBEDDED_FONT_ID_PREFIX, fontStackFamilies, isEmbeddedComicFont, usedComicFamilies } from './comicFontFamilies';
export { ASSET_TIMEOUT_MS, criticalAssets, criticalWindowEnd, ImagePreloader, MediaPreloader, MEDIA_PRELOAD_TIMEOUT_MS, IMAGE_CONCURRENCY, type CriticalAsset } from './preload';
export { Splash, SPLASH_MESSAGE, splashMessage, type SplashContent } from './splash';
export { isAutoplayRefusal, needsWebAudio, webAudioCanRead } from './mediaPolicy';
export { isPlayerTheme, PLAYER_THEMES, resolveTheme, type PlayerTheme, type ResolvedTheme } from './theme';
export { blendModeCss, needsInvertSandwich } from './blend';
export { blinkMultiplier, nativeGradeFilterParts, shakeOffset, type ShakeOffset } from './effects';
export { isCapturableKind, layerCaptureBounds, type CaptureBounds } from './capture';
export { describeRecordingAudio, SPLASH_MIN_MS, MAX_FRAME_STEP_MS, MEDIA_LOAD_TIMEOUT_MS, SEQUENCE_LOAD_TIMEOUT_MS, TurboMediaPlayer, type LayerClipState, type PlayerOptions, type PlayerState, type PlayerEvent, type PlaybackMode } from './player';
export {
  AnnotationLayer,
  AnnotationToolbar,
  ANNOTATION_COLORS,
  ANNOTATION_SIZES,
  ANNOTATION_TOOLS,
  annotationShape,
  arrowPath,
  baseStrokeWidth,
  composeScreenshot,
  freehandPath,
  rectBetween,
  screenshotFileName,
  type Annotation,
  type AnnotationPoint,
  type AnnotationTool,
} from './annotate';
export {
  AudioMixer,
  formatRecordingTime,
  frameTrack,
  openMicrophone,
  pickRecordingMimeType,
  probeFrames,
  recordingExtension,
  recordingFileName,
  recordingSupported,
  RECORDING_MIME_TYPES,
  ScreenRecorder,
  STOP_TIMEOUT_MS,
  type FrameProbe,
  type RecordingAudio,
  type RecordingFraming,
  type RecordingResult,
  type ScreenRecorderOptions,
} from './record';
export { effectiveOrientation, frameGeometry, isReadingOrientation, needsQuarterTurn, nextOrientation, ORIENTATION_ICONS, ORIENTATION_LABELS, toFrameLocal } from './orientation';
export { injectPlayerStyles, injectCatalogStyles, PLAYER_CSS, CATALOG_CSS } from './styles';
export { mount, autoInit, getPlayer, getCatalog, readDatasetOptions } from './embed';
export { catalog, TurboMediaCatalog, type CatalogEvent, type CatalogManifest, type CatalogOptions, type CatalogProject } from './catalog';
