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
  /** Cool neutral off-white primary pane canvas (zero warm wash). */
  canvas: "#f7f9fc",
  /** Close-elevation cool mineral slate chrome for workspace strip, navigator, and inspector. */
  surface: "#edf1f7",
  selected: "#dfe6f2",
  /** High-contrast deep slate ink. */
  ink: "#0f1520",
  muted: "#5c687c",
  mutedInk: "#364152",
  faint: "#8794a8",
  /** Quiet hairline divider between edge-to-edge panes and high-density rows. */
  border: "#d4dce8",
  /** Control and keycap edge border. */
  strong: "#b3c0d4",
  button: "#141a24",
  buttonInk: "#f7f9fc",
  /** Restrained Tavren Cobalt: reserved strictly for focus, active tab/selection edges, and live work. */
  blue: "#1a62d6",
  blueFill: "#e4eefc",
  green: "#16794b",
  greenFill: "#e2f4eb",
  /** Semantic warning state. */
  warning: "#b26a0c",
  warningInk: "#8a4e05",
  warningFill: "#fbf0da",
  warningLine: "#b26a0c66",
  red: "#c92c38",
  redFill: "#fce8ea",
  /** Keyboard focus ring in Tavren Cobalt. */
  ring: "#1a62d6",
  /** Subtle hover/press wash between canvas and selected. */
  selectedSoft: "#dfe6f288",
  /** Faint foreground overlay wash. */
  overlay: "#0f152008",
  /** Desktop dialog scrim. */
  scrim: "#0f152026",
  /** Phone sheet and tablet drawer scrim. */
  sheetScrim: "#0f15203d",
  /** Search match highlight. */
  highlight: "#f3df98",
};

const dark: typeof light = {
  /** Smoked-obsidian primary pane canvas. */
  canvas: "#0b0d11",
  /** Close-elevation smoked charcoal chrome for workspace strip, navigator, and inspector. */
  surface: "#101319",
  selected: "#181e29",
  ink: "#e6ecf5",
  muted: "#79869b",
  mutedInk: "#b0bccd",
  faint: "#515d70",
  border: "#1f2633",
  strong: "#2f394c",
  button: "#e6ecf5",
  buttonInk: "#0b0d11",
  blue: "#4c9aff",
  blueFill: "#12233d",
  green: "#3cb878",
  greenFill: "#10271c",
  warning: "#d89b2d",
  warningInk: "#eab85e",
  warningFill: "#261e0e",
  warningLine: "#d89b2d66",
  red: "#e6545a",
  redFill: "#2c1316",
  ring: "#4c9aff",
  selectedSoft: "#181e2990",
  overlay: "#e6ecf50a",
  scrim: "#00000066",
  sheetScrim: "#07090db8",
  highlight: "#4d3e14",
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
