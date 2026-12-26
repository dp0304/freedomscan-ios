/** What lies over the camera picture: grid lines, the frame for cards, the outline for portraits. */
import { StyleSheet, View } from "react-native";
import Svg, { Path } from "react-native-svg";
import { camera } from "../theme.ts";

const LINE = "rgba(255,255,255,0.32)";

export function GridLines() {
  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill}>
      {["33.33%", "66.66%"].map((at) => (
        <View key={`v${at}`} style={{ position: "absolute", left: at as `${number}%`, top: 0, bottom: 0, width: StyleSheet.hairlineWidth, backgroundColor: LINE }} />
      ))}
      {["33.33%", "66.66%"].map((at) => (
        <View key={`h${at}`} style={{ position: "absolute", top: at as `${number}%`, left: 0, right: 0, height: StyleSheet.hairlineWidth, backgroundColor: LINE }} />
      ))}
    </View>
  );
}

/** Corners of a frame with the thing's own proportions, as large as fits. */
export function FrameGuide({ width, height, aspect, dim }: { width: number; height: number; /** Width / height. */ aspect: number; dim?: boolean }) {
  const w = Math.min(width * 0.86, height * 0.8 * aspect);
  const h = w / aspect;
  const x = (width - w) / 2;
  const y = (height - h) / 2;
  const a = 30;
  const r = 14;
  const corner = (cx: number, cy: number, sx: number, sy: number) => `M${cx} ${cy + sy * a}V${cy + sy * r}Q${cx} ${cy} ${cx + sx * r} ${cy}H${cx + sx * a}`;
  return (
    <Svg width={width} height={height} style={StyleSheet.absoluteFill} pointerEvents="none" opacity={dim ? 0.35 : 1}>
      <Path d={[corner(x, y, 1, 1), corner(x + w, y, -1, 1), corner(x + w, y + h, -1, -1), corner(x, y + h, 1, -1)].join("")} stroke={camera.frameIdle} strokeWidth={3.5} strokeLinecap="round" fill="none" />
    </Svg>
  );
}

/** Head and shoulders. */
export function PortraitGuide({ width, height }: { width: number; height: number }) {
  const w = Math.min(width * 0.72, height * 0.72 * (35 / 45));
  const h = w * (45 / 35);
  const x = (width - w) / 2;
  const y = (height - h) / 2;
  const cx = width / 2;
  const rx = w * 0.27;
  const ry = h * 0.29;
  const cy = y + h * 0.42;
  return (
    <Svg width={width} height={height} style={StyleSheet.absoluteFill} pointerEvents="none">
      <Path d={`M${cx - rx} ${cy}A${rx} ${ry} 0 1 1 ${cx + rx} ${cy}A${rx} ${ry} 0 1 1 ${cx - rx} ${cy}Z`} stroke={camera.frameIdle} strokeWidth={2.5} strokeDasharray="7 7" fill="none" opacity={0.9} />
      <Path d={`M${x} ${y + h}C${x + w * 0.04} ${y + h * 0.86} ${cx - rx} ${y + h * 0.82} ${cx - rx * 0.5} ${cy + ry * 0.86}M${x + w} ${y + h}C${x + w * 0.96} ${y + h * 0.86} ${cx + rx} ${y + h * 0.82} ${cx + rx * 0.5} ${cy + ry * 0.86}`} stroke={camera.frameIdle} strokeWidth={2.5} strokeDasharray="7 7" fill="none" opacity={0.9} />
    </Svg>
  );
}
