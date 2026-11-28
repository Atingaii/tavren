import { Image, View } from "nsh";
import { Label } from "./text";
import { colors, row } from "./theme";
import { icon, space, weight } from "./tokens";

/** Mark sizes paired with each wordmark lockup scale. */
const markSizes = {
  sm: icon.md,
  md: space[20],
  lg: space[24] + space[4],
} as const;

function markSvg(armColor: string, routeColor: string): string {
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="none">` +
    `<path d="M7 11H17.5L35 28.5H25L14.5 18H7V11ZM7 28.5H35L31.5 32L35 35.5H7V28.5ZM7 46H14.5L25 35.5H35L17.5 53H7V46Z" fill="${armColor}"/>` +
    `<path d="M35 28.5H44L37.5 22L42.5 17L57.5 32L42.5 47L37.5 42L44 35.5H35L31.5 32L35 28.5Z" fill="${routeColor}"/>` +
    `</svg>`
  );
}

/**
 * Original Tavren geometric mark: three forwarding path arms converging into a single
 * decisive junction and forward route. Recognizable from 16px to display sizes in light and dark themes.
 */
export function TavrenMark(props: {
  size?: number;
  tone?: "brand" | "ink" | "muted";
}) {
  const c = colors();
  const size = () => props.size ?? markSizes.md;
  const src = () => {
    const tone = props.tone ?? "brand";
    const arm = tone === "muted" ? c().muted : c().ink;
    const route =
      tone === "muted" ? c().muted : tone === "ink" ? c().ink : c().blue;
    return `data:image/svg+xml,${encodeURIComponent(markSvg(arm, route))}`;
  };
  return (
    <Image
      src={src()}
      fadeDuration={0}
      style={{ width: size(), height: size(), flexShrink: 0 }}
    />
  );
}

/** Brand lockup pairing the Tavren mark with the Tavren wordmark. */
export function TavrenWordmark(props: {
  size?: "sm" | "md" | "lg";
  testID?: string;
  accessibilityLabel?: string;
}) {
  const scale = () => props.size ?? "md";
  const variant = () =>
    scale() === "lg"
      ? ("display" as const)
      : scale() === "sm"
        ? ("small" as const)
        : ("title" as const);
  return (
    <View
      testID={props.testID}
      accessibilityLabel={props.accessibilityLabel ?? "Tavren"}
      style={{
        ...row,
        gap: scale() === "lg" ? space[12] : space[8],
        minWidth: 0,
      }}
    >
      <TavrenMark size={markSizes[scale()]} />
      <Label
        variant={variant()}
        weight={weight.strong}
        tracking="tight"
        lines={1}
      >
        Tavren
      </Label>
    </View>
  );
}
