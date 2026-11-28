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
  /** Warm alabaster studio canvas: crisp, low-glare reading surface for long engineering sessions. */
  canvas: "#faf9f7",
  /** Tactile warm stone chrome for workspace bar, rail, navigator, and kanban trays. */
  surface: "#f3f1ed",
  selected: "#e9e5de",
  /** Deep carbon ink with high contrast and zero harsh pure-black edge. */
  ink: "#161514",
  muted: "#78736c",
  mutedInk: "#494641",
  faint: "#a49e96",
  /** Whisper-quiet hairline divider between panes and elevated cards. */
  border: "#e6e2da",
  /** Tactile control and keycap border. */
  strong: "#cfc9bf",
  button: "#181715",
  buttonInk: "#faf9f7",
  /** Precision Tavren Cobalt: reserved for keyboard focus, active destinations, and live execution. */
  blue: "#2358d9",
  blueFill: "#e8effd",
  green: "#157a47",
  greenFill: "#e4f5ec",
  /** Warm ochre semantic warning state. */
  warning: "#b4650a",
  warningInk: "#8c4c06",
  warningFill: "#fcf1db",
  warningLine: "#b4650a52",
  red: "#cc2b36",
  redFill: "#fce9ea",
  /** Keyboard focus ring in Precision Cobalt. */
  ring: "#2358d9",
  /** Subtle hover/press wash between canvas and selected. */
  selectedSoft: "#e9e5de88",
  /** Faint foreground overlay wash. */
  overlay: "#16151408",
  /** Desktop dialog scrim. */
  scrim: "#16151428",
  /** Phone sheet and tablet drawer scrim. */
  sheetScrim: "#16151442",
  /** Search match highlight. */
  highlight: "#f6e29c",
};

const dark: typeof light = {
  /** Neutral smoked-carbon studio canvas (zero blue-navy cast). */
  canvas: "#0e0e10",
  /** Layered charcoal chrome for workspace bar, rail, navigator, and kanban trays. */
  surface: "#151518",
  selected: "#202026",
  ink: "#f1f0ec",
  muted: "#827f78",
  mutedInk: "#b3b0a8",
  faint: "#58554f",
  border: "#24242b",
  strong: "#363640",
  button: "#f1f0ec",
  buttonInk: "#0e0e10",
  blue: "#5c9aff",
  blueFill: "#15243d",
  green: "#3cc984",
  greenFill: "#11281d",
  warning: "#e4a338",
  warningInk: "#f0be67",
  warningFill: "#281f0f",
  warningLine: "#e4a33859",
  red: "#f05c63",
  redFill: "#2e1518",
  ring: "#5c9aff",
  selectedSoft: "#20202699",
  overlay: "#f1f0ec0a",
  scrim: "#00000070",
  sheetScrim: "#08080ac2",
  highlight: "#4e3f16",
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

const defaultFont = `${inter}, ${dwg}, system-ui, sans-serif`;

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
    desktop: face(10, 14, 16),
    tablet: face(10, 14, 16),
    phone: face(11, 15, 16),
  },
  small: {
    desktop: face(12, 16, 18),
    tablet: face(12, 16, 18),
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
