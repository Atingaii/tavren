import type { TextStyle, ViewStyle } from "nsh";
import type { Flavor, PaletteId } from "./palettes";
import type { DensityName } from "./tokens";
import { context } from "nsh";
import dwg from "../../assets/AKRDWGSCNFM-Regular.woff2";
import inter from "../../assets/InterVariable.woff2";
import { catppuccin, shared } from "./palettes";
import { densities, focus } from "./tokens";
// One family, three real faces: an imported font registers under the family name and the weight
// inside its file, so these add Light (300) and Bold (700) to the Regular above, and a `fontWeight`
// of 600 or 700 draws Bold instead of a bold the platform synthesizes (THIRD_PARTY_NOTICES.md).
import "../../assets/AKRDWGSCNFM-Light.woff2";
import "../../assets/AKRDWGSCNFM-Bold.woff2";

export const light = {
  /** Pure crisp workspace canvas (Multica / T3 Code achromatic precision). */
  canvas: "#ffffff",
  /** Quiet Zinc-50 ambient chrome for sidebar, rail, workspace bar, and kanban trays. */
  surface: "#fafafa",
  /** Crisp Zinc-100 hover, pill, and user message surface. */
  selected: "#f4f4f5",
  /** High-contrast Zinc-900 ink. */
  ink: "#18181b",
  muted: "#71717b",
  mutedInk: "#52525b",
  faint: "#a1a1aa",
  /** Razor-clean Zinc-200 hairline divider. */
  border: "#e4e4e7",
  /** Crisp Zinc-300 control and active border. */
  strong: "#d4d4d8",
  button: "#18181b",
  buttonInk: "#ffffff",
  /** T3 Code / Multica precision cobalt accent for focus, active indicators, and live work. */
  blue: "#1b4ed8",
  blueFill: "#e8eefc",
  green: "#16a34a",
  greenFill: "#eafaf0",
  /** Crisp amber semantic warning state. */
  warning: "#d97706",
  warningInk: "#92400e",
  warningFill: "#fef3c7",
  warningLine: "#d9770652",
  red: "#dc2626",
  redFill: "#fee2e2",
  /** Keyboard focus ring in precision cobalt. */
  ring: "#1b4ed8",
  /** Subtle hover/press wash between canvas and selected. */
  selectedSoft: "#f4f4f599",
  /** Faint foreground overlay wash. */
  overlay: "#18181b08",
  /** Desktop dialog scrim. */
  scrim: "#18181b26",
  /** Phone sheet and tablet drawer scrim. */
  sheetScrim: "#18181b40",
  /** Search match highlight. */
  highlight: "#ffde8b",
};

const dark: typeof light = {
  /** Elevated deep carbon workspace sheet floating inside the true-black OLED shell (T3 Code). */
  canvas: "#0a0a0a",
  /** True-black ambient chrome for sidebar, rail, workspace bar, and kanban trays. */
  surface: "#000000",
  /** Crisp stealth graphite hover, pill, and user message surface. */
  selected: "#141414",
  ink: "#f5f5f5",
  muted: "#818181",
  mutedInk: "#a3a3a3",
  faint: "#525252",
  border: "#1f1f1f",
  strong: "#2e2e2e",
  button: "#f5f5f5",
  buttonInk: "#0a0a0a",
  blue: "#346bf1",
  blueFill: "#121b34",
  green: "#22c55e",
  greenFill: "#0f291a",
  warning: "#f59e0b",
  warningInk: "#fbbf24",
  warningFill: "#2a1d08",
  warningLine: "#f59e0b59",
  red: "#fb414a",
  redFill: "#301214",
  ring: "#346bf1",
  selectedSoft: "#14141499",
  overlay: "#f5f5f50a",
  scrim: "#00000080",
  sheetScrim: "#000000cc",
  highlight: "#8c6c1f",
};

export const Palette = context<() => typeof light>(() => light);

/** The colors of `mode` in a palette: `default` is the app's own; Catppuccin is Latte in light and
 * the chosen `flavor` in dark; the other palettes have one light and one dark. */
export const palette = (
  mode: "light" | "dark",
  paletteId: PaletteId = "default",
  flavor: Flavor = "mocha",
) =>
  paletteId === "catppuccin"
    ? mode === "dark"
      ? catppuccin.dark[flavor]
      : catppuccin.light
    : paletteId === "default"
      ? mode === "dark"
        ? dark
        : light
      : shared[paletteId][mode];

export function colors() {
  return Palette();
}

/** The design's keyboard focus, in `ring`: 2px outside the view, or `inset` 1px inside it for a
 * row against an edge that would cut a ring outside it off (tokens.ts `focus`).
 * Only keyboard focus shows it (`focusVisibleStyle`); a press shows none. */
export function focusRing(
  c: typeof light,
  kind: "ring" | "inset" = "ring",
): ViewStyle {
  return {
    ...(kind === "inset" ? focus.ringInset : focus.ring),
    outlineColor: c.ring,
  };
}

export const row: ViewStyle = { flexDirection: "row", alignItems: "center" };

export const grow: ViewStyle = { flex: 1, minWidth: 0, minHeight: 0 };

export const fill: ViewStyle = {
  position: "absolute",
  top: 0,
  right: 0,
  bottom: 0,
  left: 0,
};

/** The monospace face the app ships, AKR DWG SC NFM (THIRD_PARTY_NOTICES.md), used for code,
 * identifiers, and tabular telemetry. Interface text leads with InterVariable for crisp prose
 * readability and falls back to AKR DWG SC NFM for CJK coverage. */
export const appFont = dwg;

const defaultFont = `${inter}, -apple-system, BlinkMacSystemFont, "PingFang SC", "Hiragino Sans", "Microsoft YaHei", "Noto Sans CJK SC", system-ui, sans-serif`;

/** The fallback of every monospace surface: the shipped face, then the system's monospace. */
const defaultMonoFont = `${dwg}, ui-monospace, monospace`;

export const Fonts = context<() => { interface: string; mono: string }>(() => ({
  interface: "",
  mono: "",
}));

export function fontFamily(family: string, fallback = defaultFont) {
  if (!family.trim()) return fallback;
  return `${JSON.stringify(family.trim())}, ${fallback}`;
}

/** A monospace surface's stack: the monospace font chosen in Appearance, then the interface font
 * (an empty monospace setting follows it, as Settings says and as the web app does), then
 * `defaultMonoFont`. */
export function monoFontFamily(fonts: { interface: string; mono: string }) {
  return fontFamily(fonts.mono, fontFamily(fonts.interface, defaultMonoFont));
}

export type Layout = "desktop" | "tablet" | "phone";

/** The layout the app is drawn in, for what follows it everywhere (the type scale). */
export const Screen = context<() => Layout>(() => "desktop");

/**
 * How tightly the part of the app around is drawn (tokens.ts `densities`): `regular` unless a
 * part says `compact` at its root. `Label`, `Button`, `Icon`, `AgentFace` and the editors take
 * their defaults from it.
 * @public
 */
export const Density = context<() => DensityName>(() => "regular");

/** The defaults of the density around, inside a reactive scope: `const d = densityDefaults();`
 * then `props.size ?? d().icon`. */
export function densityDefaults() {
  const density = Density();
  return () => densities[density()];
}

/** A role of text. Text takes one of these, never a number: each role's size
 * and line height per layout are set once, in `typeScale`. */
export type TextVariant =
  | "caption"
  | "small"
  | "body"
  | "subtitle"
  | "title"
  | "display";

/** `line` is the line height of interface text (labels, rows, buttons);
 * `prose` the roomier one of running text (Markdown: messages, descriptions). */
export interface TextFace {
  size: number;
  line: number;
  prose: number;
}

const face = (size: number, line: number, prose: number): TextFace => ({
  size,
  line,
  prose,
});

/** The type scale. Phones read one step larger in the three smallest roles.
 * - caption: times, counts, badges, metadata
 * - small: list rows, secondary text, help
 * - body: running text, buttons, inputs
 * - subtitle: section and dialog titles, Markdown headings
 * - title: page and detail titles
 * - display: only the connection page's and empty states' artwork */
const typeScale: Record<TextVariant, Record<Layout, TextFace>> = {
  caption: {
    desktop: face(11, 15, 16),
    tablet: face(11, 15, 16),
    phone: face(11, 15, 16),
  },
  small: {
    desktop: face(13, 18, 20),
    tablet: face(13, 18, 20),
    phone: face(13, 18, 20),
  },
  body: {
    desktop: face(14, 20, 22),
    tablet: face(14, 20, 22),
    phone: face(15, 21, 22),
  },
  subtitle: {
    desktop: face(16, 22, 24),
    tablet: face(16, 22, 24),
    phone: face(16, 22, 24),
  },
  title: {
    desktop: face(20, 26, 28),
    tablet: face(20, 26, 28),
    phone: face(20, 26, 28),
  },
  display: {
    desktop: face(30, 36, 36),
    tablet: face(30, 36, 36),
    phone: face(30, 36, 36),
  },
};

/** Whether the part of the app around is compact, inside a reactive scope, for a component whose
 * regular look is not the regular defaults (a 28px control): `const compact = inCompact();`. */
export function inCompact() {
  const density = Density();
  return () => density() === "compact";
}

/** The type scale in the current layout: `const type = textFaces();` then
 * `fontSize: type("small").size`, inside a reactive scope. */
export function textFaces() {
  const layout = Screen();
  return (variant: TextVariant): TextFace => typeScale[variant][layout()];
}

/** `{ fontSize, lineHeight }` of a role, for a style that is not a `Label`
 * (a text input, a TextView's styles). */
export function textStyle(face: TextFace, leading: "line" | "prose" = "line") {
  return { fontSize: face.size, lineHeight: face[leading] };
}

/** The text style of a grouped `Select`'s group header. NSH draws its own text there, so without
 * the style it falls back to the platform default font; this gives a group title the client's
 * interface font and a section label's colour and size (`Label variant="caption" tone="muted"`).
 * Shared by `LayoutSelect` and `ModelSelect` so every grouped select inherits it. */
export function groupHeaderStyle(
  face: TextFace,
  fonts: { interface: string; mono: string },
  c: typeof light,
): TextStyle {
  return {
    fontFamily: fontFamily(fonts.interface),
    color: c.muted,
    fontSize: face.size,
    lineHeight: face.line,
  };
}
