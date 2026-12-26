/**
 * The scanning camera.
 *
 * The local Expo module `modules/fs-camera` (CameraX on Android, AVFoundation on the iPhone, and one
 * page finder in C++) draws the page outline over the preview, says when to hold still, asks for the
 * shot when the page is steady and sharp, and takes full-resolution photos.
 *
 * Where that module is missing (Expo Go), the same component shows expo-camera's `CameraView`: preview,
 * flash, zoom, photos and barcodes work, but there is no outline and `onQuad` / `onAutoCapture`
 * never fire. `liveScan` tells which one is running, e.g. to hide the "auto" switch.
 *
 *   const cam = useRef<ScanCameraRef>(null);
 *   <ScanCamera ref={cam} style={{ flex: 1 }} detect="page" autoCapture flash="auto"
 *     onQuad={(e) => setHint(e.hint)} onAutoCapture={shoot} onCameraReady={() => setReady(true)} />
 *   const photo = await cam.current!.takePicture({ quality: 0.92, shutterSound: true });
 */
import type { Point, Quad } from "@freedomscan/imaging";
import { requireNativeView, requireOptionalNativeModule } from "expo";
import { type BarcodeType, CameraView } from "expo-camera";
import { type ComponentType, type Ref, useImperativeHandle, useMemo, useRef } from "react";
import { type NativeSyntheticEvent, processColor, type ViewProps } from "react-native";

// Public types ------------------------------------------------------------------------------

/** "torch" keeps the light on while the camera runs; the others only concern the shot. */
export type ScanFlash = "off" | "on" | "auto" | "torch";

/** What to look for. "card" favours the ID-1 shape (85.6 × 54 mm); "none" turns the finder off. */
export type ScanDetect = "page" | "card" | "none";

/**
 * The one thing to tell the user now, most useful first:
 * - "searching": no page in view
 * - "too_dark": not enough light (suggest the torch)
 * - "move_back": the page runs out of the frame; "move_closer": it is small in the frame
 * - "tilt": seen at a steep angle, hold the phone parallel to the page
 * - "hold_still": good framing, but the page or the phone moves, or the picture is not sharp yet
 * - "ready": steady, sharp and well framed (auto-capture is counting down, see `progress`)
 */
export type ScanHint = "searching" | "too_dark" | "move_back" | "move_closer" | "tilt" | "hold_still" | "ready";

export interface QuadEvent {
  /**
   * Corners as fractions of this view (0,0 top left … 1,1 bottom right): top-left, top-right,
   * bottom-right, bottom-left. The preview fills the view, so a corner can lie a little outside
   * 0..1. `null` when nothing is found.
   */
  view: Quad | null;
  /** The same corners as fractions of the whole camera picture, upright as shown. */
  image: Quad | null;
  /** 0..1: how sure the finder is. */
  confidence: number;
  /** 0..1: how still the outline is (1 = steady). */
  stability: number;
  /** 0..1: how far the auto-capture countdown is; 0 when `autoCapture` is off. */
  progress: number;
  hint: ScanHint;
}

/** Barcode kinds, named as in expo-camera. The iPhone reads all but "maxicode". */
export type ScanBarcodeType =
  | "qr"
  | "aztec"
  | "datamatrix"
  | "pdf417"
  | "maxicode"
  | "code128"
  | "code39"
  | "code93"
  | "codabar"
  | "itf14"
  | "ean13"
  | "ean8"
  | "upc_a"
  | "upc_e";

export interface ScannedBarcode {
  type: ScanBarcodeType;
  /** The decoded text. */
  text: string;
  /** Corners as fractions of this view, or null when the platform gives none. */
  view: Quad | null;
}

export interface ScanPhoto {
  /** JPEG in the app's cache folder (`scan-camera/`); nobody deletes it but the app. */
  uri: string;
  /** Size of the upright picture (after applying its EXIF orientation). */
  width: number;
  height: number;
  /**
   * The live outline in pixels of the upright picture, or null. It starts at the top left of that
   * picture, also when the phone was held sideways. A good starting point for the corner detection
   * on the photo, not a replacement: it comes from a small preview frame.
   */
  quad: Quad | null;
  /** The finder's confidence in `quad`. */
  confidence: number;
}

export interface TakePictureOptions {
  /**
   * JPEG quality 0..1. From 0.9 up (the default) the camera's own file is returned untouched, the
   * fastest way; lower values compress it again to save space.
   */
  quality?: number;
  /** Play the shutter sound (muted with the ringer). Default true. */
  shutterSound?: boolean;
}

export type CameraErrorCode =
  /** The camera permission is missing or was taken away. */
  | "permission"
  /** The device has no such camera. */
  | "no_camera"
  /** Another app has the camera. The view goes on by itself when it is free again. */
  | "in_use"
  /** Cameras are switched off by a policy or by the system's privacy toggle. */
  | "disabled"
  | "failed";

export interface CameraReadyEvent {
  hasFlash: boolean;
  /** Zoom ratio at `zoom` = 0 and = 1. */
  minZoom: number;
  maxZoom: number;
  /** Size of the photos, upright. 0 when unknown (fallback camera). */
  photoWidth: number;
  photoHeight: number;
  /** The photo is the frame the user saw when pressing, not one a moment later. */
  zeroShutterLag: boolean;
}

export interface ScanCameraRef {
  takePicture(options?: TakePictureOptions): Promise<ScanPhoto>;
  /** Focus and meter at a point of the view (fractions 0..1). Taps on the view do this already. */
  focusAt(x: number, y: number): Promise<void>;
}

export interface ScanCameraProps extends ViewProps {
  ref?: Ref<ScanCameraRef>;
  /** Run the camera. `false` lets go of it and keeps the last frame on screen. Default true. */
  active?: boolean;
  /** Default "back". */
  facing?: "back" | "front";
  /** Default "off". */
  flash?: ScanFlash;
  /**
   * 0 (main lens, 1×) … 1 (closest, 8× at most), even in how much of the scene is seen, as in
   * expo-camera: 1 / ratio = 1 / minZoom - zoom × (1 / minZoom - 1 / maxZoom). Pinching changes it
   * too; follow `onZoom` to keep yours in step.
   */
  zoom?: number;
  /** Pinch to zoom. Default true. */
  pinchToZoom?: boolean;
  /** Focus where the user taps, with a ring. Default true. */
  tapToFocus?: boolean;
  /** "max": best picture; "balanced" (default): about 12 megapixels and the shortest shutter lag. */
  quality?: "max" | "balanced";
  /** Shape of the picture. Default "4:3" (the whole sensor on nearly every phone). */
  aspect?: "4:3" | "16:9";
  /** What to outline. Default "page". */
  detect?: ScanDetect;
  /** Count down while the page is steady, sharp, bright and big enough, then call `onAutoCapture`. */
  autoCapture?: boolean;
  /** Colour of the outline. Default: the camera's locked-frame blue. */
  overlayColor?: string;
  /** Expected width ÷ height of the paper (either way round), e.g. 210 / 297. Favours that shape. */
  guide?: number | null;
  /** Freeze the frame for a moment when taking a picture. Default true. */
  animateShutter?: boolean;
  /** Read barcodes: true for all kinds, or the kinds wanted. Works offline. */
  barcodes?: boolean | ScanBarcodeType[];
  /**
   * The first picture is there. Comes again after every change of `facing`, `quality`, `aspect` or
   * `barcodes`, and when the camera is back after an error, with what it can do now.
   */
  onCameraReady?: (event: CameraReadyEvent) => void;
  /** The camera cannot run. It keeps trying by itself where that makes sense (see the codes). */
  onMountError?: (event: { code: CameraErrorCode; message: string }) => void;
  /** At most ten times a second, and only when something changed. */
  onQuad?: (event: QuadEvent) => void;
  /** The moment to call `takePicture`. Fires once per page: again only after the scene changed. */
  onAutoCapture?: (event: QuadEvent) => void;
  /** Codes in view; called when the set changes or a code has moved, with [] when they are gone. */
  onBarcodes?: (codes: ScannedBarcode[]) => void;
  /** Zoom position and ratio (1 = main lens) while pinching. */
  onZoom?: (event: { zoom: number; ratio: number }) => void;
  /** Where the whole camera picture lies relative to the view, in dp (it can stick out). */
  onPreviewLayout?: (rect: { x: number; y: number; width: number; height: number }) => void;
}

// The module --------------------------------------------------------------------------------

/** Corner list x0,y0 … x3,y3 as the native side sends it. */
type Corners = number[];

interface NativeQuadEvent extends Omit<QuadEvent, "view" | "image"> {
  view: Corners | null;
  image: Corners | null;
}

interface NativeViewRef {
  takePicture(options: { quality: number; shutterSound: boolean }): Promise<Omit<ScanPhoto, "quad"> & { quad: Corners | null }>;
  focusAt(x: number, y: number): Promise<void>;
}

type NativeEvent<T> = (event: NativeSyntheticEvent<T>) => void;

interface NativeProps extends Omit<ScanCameraProps, "ref" | "overlayColor" | "barcodes" | "onCameraReady" | "onMountError" | "onQuad" | "onAutoCapture" | "onBarcodes" | "onZoom" | "onPreviewLayout"> {
  ref?: Ref<NativeViewRef>;
  overlayColor?: ReturnType<typeof processColor>;
  barcodes: string[];
  onCameraReady?: NativeEvent<CameraReadyEvent>;
  onMountError?: NativeEvent<{ code: CameraErrorCode; message: string }>;
  onQuad?: NativeEvent<NativeQuadEvent>;
  onAutoCapture?: NativeEvent<NativeQuadEvent>;
  onBarcodes?: NativeEvent<{ codes: { type: ScanBarcodeType; text: string; view: Corners | null }[] }>;
  onZoom?: NativeEvent<{ zoom: number; ratio: number }>;
  onPreviewLayout?: NativeEvent<{ x: number; y: number; width: number; height: number }>;
}

/** What the finder saw in one picture file (dev route, tests on a device). */
export interface FrameAnalysis {
  /** Corners as fractions of the upright picture. */
  image: Quad | null;
  confidence: number;
  /** Edge evidence per side: top, right, bottom, left. */
  support: number[];
  /** Mean brightness 0..255 and focus measure of the frame. */
  luma: number;
  sharpness: number;
  /** Finder time per frame in ms, and the size of the frame it ran on. */
  ms: number;
  width: number;
  height: number;
}

interface NativeModule {
  analyzeFile(uri: string, options: { detect: ScanDetect; guide: number; repeat: number }): Promise<Omit<FrameAnalysis, "image"> & { image: Corners | null }>;
  stats(): Record<string, number>;
}

const native = requireOptionalNativeModule<NativeModule>("FsCamera");
const NativeScanView: ComponentType<NativeProps> | null = native ? requireNativeView<NativeProps>("FsCamera") : null;

/** The live finder is here: outline, hints and auto-capture work. False with the fallback camera. */
export const liveScan: boolean = NativeScanView !== null;

const ALL_BARCODES: ScanBarcodeType[] = ["qr", "aztec", "datamatrix", "pdf417", "maxicode", "code128", "code39", "code93", "codabar", "itf14", "ean13", "ean8", "upc_a", "upc_e"];

/** x0,y0 … x3,y3 → points. */
function toQuad(c: Corners | null | undefined): Quad | null {
  if (!c || c.length !== 8) return null;
  const at = (i: number): Point => ({ x: c[2 * i]!, y: c[2 * i + 1]! });
  return [at(0), at(1), at(2), at(3)];
}

const quadEvent = (e: NativeQuadEvent): QuadEvent => ({
  view: toQuad(e.view),
  image: toQuad(e.image),
  confidence: e.confidence,
  stability: e.stability,
  progress: e.progress,
  hint: e.hint,
});

function wantedBarcodes(barcodes: ScanCameraProps["barcodes"]): ScanBarcodeType[] {
  return barcodes === true ? ALL_BARCODES : barcodes || [];
}

function NativeScanCamera({ ref, overlayColor, barcodes, onCameraReady, onMountError, onQuad, onAutoCapture, onBarcodes, onZoom, onPreviewLayout, ...rest }: ScanCameraProps) {
  const View = NativeScanView!;
  const view = useRef<NativeViewRef>(null);
  useImperativeHandle(
    ref,
    () => ({
      async takePicture(options = {}) {
        if (!view.current) throw new Error("The camera is not on screen");
        const p = await view.current.takePicture({ quality: options.quality ?? 1, shutterSound: options.shutterSound ?? true });
        return { ...p, quad: toQuad(p.quad) };
      },
      async focusAt(x, y) {
        await view.current?.focusAt(x, y);
      },
    }),
    [],
  );
  const kinds = wantedBarcodes(barcodes).join(",");
  const barcodeList = useMemo(() => (kinds ? kinds.split(",") : []), [kinds]);
  return (
    <View
      {...rest}
      ref={view}
      overlayColor={overlayColor ? processColor(overlayColor) : undefined}
      barcodes={barcodeList}
      onCameraReady={onCameraReady && ((e) => onCameraReady(e.nativeEvent))}
      onMountError={onMountError && ((e) => onMountError(e.nativeEvent))}
      onQuad={onQuad && ((e) => onQuad(quadEvent(e.nativeEvent)))}
      onAutoCapture={onAutoCapture && ((e) => onAutoCapture(quadEvent(e.nativeEvent)))}
      onBarcodes={onBarcodes && ((e) => onBarcodes(e.nativeEvent.codes.map((c) => ({ type: c.type, text: c.text, view: toQuad(c.view) }))))}
      onZoom={onZoom && ((e) => onZoom(e.nativeEvent))}
      onPreviewLayout={onPreviewLayout && ((e) => onPreviewLayout(e.nativeEvent))}
    />
  );
}

// Fallback: expo-camera -----------------------------------------------------------------------

const EXPO_BARCODES = new Set<ScanBarcodeType>(ALL_BARCODES.filter((t) => t !== "maxicode"));

function FallbackCamera({
  ref,
  active,
  facing = "back",
  flash = "off",
  zoom = 0,
  animateShutter = true,
  barcodes,
  onCameraReady,
  onMountError,
  onBarcodes,
  // The live finder's props mean nothing here.
  pinchToZoom: _pinch,
  tapToFocus: _tap,
  quality: _quality,
  aspect: _aspect,
  detect: _detect,
  autoCapture: _auto,
  overlayColor: _color,
  guide: _guide,
  onQuad: _onQuad,
  onAutoCapture: _onAuto,
  onZoom: _onZoom,
  onPreviewLayout: _onLayout,
  ...rest
}: ScanCameraProps) {
  const view = useRef<CameraView>(null);
  useImperativeHandle(
    ref,
    () => ({
      async takePicture(options = {}) {
        if (!view.current) throw new Error("The camera is not on screen");
        const p = await view.current.takePictureAsync({ quality: options.quality ?? 0.95, shutterSound: options.shutterSound ?? true });
        return { uri: p.uri, width: p.width, height: p.height, quad: null, confidence: 0 };
      },
      focusAt: async () => undefined,
    }),
    [],
  );
  const kinds = wantedBarcodes(barcodes).filter((t) => EXPO_BARCODES.has(t));
  return (
    <CameraView
      {...rest}
      ref={view}
      active={active}
      facing={facing}
      flash={flash === "torch" ? "off" : flash}
      enableTorch={flash === "torch"}
      zoom={zoom}
      animateShutter={animateShutter}
      barcodeScannerSettings={kinds.length ? { barcodeTypes: kinds as BarcodeType[] } : undefined}
      onBarcodeScanned={kinds.length && onBarcodes ? (r) => onBarcodes([{ type: r.type as ScanBarcodeType, text: r.data, view: null }]) : undefined}
      onCameraReady={onCameraReady && (() => onCameraReady({ hasFlash: true, minZoom: 1, maxZoom: 1, photoWidth: 0, photoHeight: 0, zeroShutterLag: false }))}
      onMountError={onMountError && ((e) => onMountError({ code: "failed", message: e.message }))}
    />
  );
}

export const ScanCamera: ComponentType<ScanCameraProps> = NativeScanView ? NativeScanCamera : FallbackCamera;

// Development ---------------------------------------------------------------------------------

/** Run the live finder on a picture file, `repeat` times for timing. Null without the module. */
export async function analyzeFrame(uri: string, options: { detect?: ScanDetect; guide?: number | null; repeat?: number } = {}): Promise<FrameAnalysis | null> {
  if (!native) return null;
  const r = await native.analyzeFile(uri, { detect: options.detect ?? "page", guide: options.guide ?? 0, repeat: options.repeat ?? 1 });
  return { ...r, image: toQuad(r.image) };
}

/** Frame times, detection rate and shutter lag of the running camera (see `app/dev/camera.tsx`). */
export function cameraStats(): Record<string, number> | null {
  return native?.stats() ?? null;
}
