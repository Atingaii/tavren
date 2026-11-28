import process from "node:process";

declare const ETA_HOST_BRAND: string | undefined;

export const tavren =
  (typeof ETA_HOST_BRAND === "string"
    ? ETA_HOST_BRAND
    : process.env.ETA_HOST_BRAND) === "tavren";

export const hostProgram = tavren ? "tavren" : "eta-host";
